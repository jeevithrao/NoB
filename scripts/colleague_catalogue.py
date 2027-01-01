"""Transfer only the publishable catalogue and its referenced media, never users.
Run in the source container (export) and a fresh, guarded demo container (import).
"""
import json
import os
import re
import shutil
import sys
import tarfile
from io import BytesIO
from pathlib import Path, PurePosixPath

import psycopg2
from sqlalchemy.engine import make_url
from app.config import settings

TABLES = ("neighbourhoods", "tours", "stops", "quest_references")
PHOTO = re.compile(r"tours/[0-9a-f-]{36}/[0-9a-f]{32}\.(jpg|webp)\Z")


def connect():
    url = make_url(settings.DATABASE_URL_SYNC)
    return psycopg2.connect(dbname=url.database, user=url.username,
                           password=url.password, host=url.host, port=url.port)


def rows(cur, query, params=()):
    # psycopg2 treats literal percent signs in LIKE as formatting when args are passed.
    if params:
        cur.execute(query, params)
    else:
        cur.execute(query)
    return [row[0] for row in cur.fetchall()]


def relative(value):
    p = PurePosixPath(value)
    if not value or value.startswith("/") or "\\" in value or any(x in ("", ".", "..") for x in value.split("/")) or p.is_absolute():
        raise ValueError("Invalid catalogue media path")
    return p


def media_refs(data):
    refs = set()
    for stop in data["stops"]:
        if not stop["audio_filename"]:
            raise ValueError("Published stop has no audio: " + stop["name"])
        refs.add(("audio", str(relative(stop["audio_filename"]))))
    for tour in data["tours"]:
        if tour.get("preview_audio_filename"):
            refs.add(("audio", str(relative(tour["preview_audio_filename"]))))
        for photo in [tour.get("cover_image"), *tour.get("gallery_images", [])]:
            if isinstance(photo, str) and PHOTO.fullmatch(photo):
                refs.add(("images", photo))
    for hood in data["neighbourhoods"]:
        photo = hood.get("cover_image")
        if isinstance(photo, str) and PHOTO.fullmatch(photo):
            refs.add(("images", photo))
    return sorted(refs)


def media_path(kind, value):
    root = Path(settings.AUDIO_DIR if kind == "audio" else settings.IMAGE_DIR).resolve()
    result = (root / relative(value)).resolve()
    if not result.is_relative_to(root):
        raise ValueError("Media path escapes its storage root")
    return result


def active_catalogue(cur):
    # Real Basavanagudi only; other already visible Coming soon entries retain
    # public metadata, but their unpublished stops/quests/audio stay private.
    tours = rows(cur, """
        SELECT row_to_json(t) FROM tours t LEFT JOIN neighbourhoods n ON n.id=t.neighbourhood_id
        WHERE t.archived_at IS NULL AND (
            (t.is_published AND (lower(t.name) LIKE '%basavanagudi%' OR lower(n.slug)='basavanagudi'))
            OR (t.coming_soon AND NOT t.is_published))
        ORDER BY t.name
    """)
    published = [t for t in tours if t["is_published"]]
    if not published:
        raise ValueError("No published Basavanagudi walk found. Publish it in Admin Studio first.")
    for t in tours:
        if not t["is_published"]:
            t.update(route_geojson=None, quest_definitions=[], preview_audio_filename=None, preview_audio_title=None)
    hids = sorted({t["neighbourhood_id"] for t in tours if t["neighbourhood_id"]})
    tids = [t["id"] for t in published]
    hoods = rows(cur, "SELECT row_to_json(n) FROM neighbourhoods n WHERE n.id=ANY(%s::uuid[])", (hids,))
    stops = rows(cur, """SELECT row_to_json(s) FROM stops s
        WHERE s.tour_id=ANY(%s::uuid[]) AND s.archived_at IS NULL ORDER BY s.tour_id,s.order_index""", (tids,))
    for t in published:
        pts = (t.get("route_geojson") or {}).get("coordinates") or []
        own_stops = [s for s in stops if s["tour_id"] == t["id"]]
        if len(pts) < 2 or not own_stops:
            raise ValueError("Published walk has no saved path or stops: " + t["name"])
    ids = sorted({q["historical_reference"]["image_id"] for t in published for q in (t.get("quest_definitions") or []) if q.get("historical_reference")})
    references = rows(cur, "SELECT row_to_json(q) FROM quest_references q WHERE q.id=ANY(%s::uuid[])", (ids,)) if ids else []
    if len(references) != len(ids):
        raise ValueError("A published quest reference is missing")
    return dict(neighbourhoods=hoods, tours=tours, stops=stops, quest_references=references)


def export_catalogue(path):
    with connect() as db:
        db.set_session(readonly=True, isolation_level="REPEATABLE READ")
        with db.cursor() as cur:
            data = active_catalogue(cur)
        refs = media_refs(data)
        manifest = json.dumps(data, ensure_ascii=True).encode()
        with tarfile.open(path, "x") as archive:
            member = tarfile.TarInfo("catalogue.json")
            member.size = len(manifest)
            archive.addfile(member, BytesIO(manifest))
            for kind, value in refs:
                source = media_path(kind, value)
                if not source.is_file():
                    raise ValueError("Referenced catalogue file is missing: " + value)
                archive.add(source, arcname=f"media/{kind}/{value}", recursive=False)
    print(f"Exported {len(data['stops'])} audio stops and {len(refs)} referenced media files; no user or booking data.")


def import_catalogue(path):
    url = make_url(settings.DATABASE_URL_SYNC)
    if (os.getenv("NOB_COLLEAGUE_PREVIEW") != "1" or url.database != "nob_colleague"
            or url.username != "nob_colleague" or url.host != "db"
            or not settings.MOCK_PAYMENTS or settings.EXPOSE_DEV_OTP or settings.DEV_WALK_PREVIEW
            or settings.ENVIRONMENT != "development"):
        raise ValueError("Refusing to import outside the isolated colleague preview")
    with connect() as db, db.cursor() as cur, tarfile.open(path, "r") as archive:
        for table in (*TABLES, "users", "purchases", "tour_sessions"):
            cur.execute(f"SELECT EXISTS (SELECT 1 FROM {table})")
            if cur.fetchone()[0]:
                raise ValueError("Demo database is not empty; refusing to overwrite it")
        manifest = archive.getmember("catalogue.json")
        if not manifest.isfile() or manifest.size > 100 * 1024 * 1024:
            raise ValueError("Invalid catalogue manifest")
        data = json.load(archive.extractfile(manifest))
        if set(data) != set(TABLES):
            raise ValueError("Unexpected catalogue tables")
        refs = media_refs(data)
        names = [m.name for m in archive.getmembers()]
        if len(names) != len(set(names)) or set(names) != {"catalogue.json", *(f"media/{k}/{v}" for k, v in refs)}:
            raise ValueError("Unexpected catalogue archive entries")
        for kind, value in refs:
            entry = archive.getmember(f"media/{kind}/{value}")
            if not entry.isfile():
                raise ValueError("Invalid media archive entry")
            dest = media_path(kind, value)
            dest.parent.mkdir(parents=True, exist_ok=True)
            with dest.open("xb") as target, archive.extractfile(entry) as source:
                shutil.copyfileobj(source, target)
        for table in TABLES:
            cur.execute(f"INSERT INTO {table} SELECT * FROM json_populate_recordset(NULL::{table}, %s::json)", (json.dumps(data[table]),))
    print(f"Imported {len(data['stops'])} audio stops into the isolated demo.")


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in {"export", "import"}:
        raise SystemExit("Usage: colleague_catalogue.py export|import archive.tar")
    (export_catalogue if sys.argv[1] == "export" else import_catalogue)(sys.argv[2])
