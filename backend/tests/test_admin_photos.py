"""Managed photo uploads are normalized, private until advertised, and version-guarded."""
import io
from uuid import UUID, uuid4
from urllib.parse import urlsplit

import pytest
from PIL import Image

from app.config import settings
from app.models import Tour
from app.services.images import MAX_PHOTO_BYTES, MAX_WEBP_BYTES, managed_photo, managed_photo_type, normalize_photo
from app.services.uploads import UploadRejected
from tests.helpers import auth, signup
from tests.test_admin_draft_editor import admin_headers, detail, make_draft


def png(size=(32, 24)):
    file = io.BytesIO()
    Image.new("RGBA", size, (30, 120, 80, 120)).save(file, format="PNG")
    return file.getvalue()


def test_photo_normalization():
    photo = normalize_photo(png((2000, 1000)))
    with Image.open(io.BytesIO(photo)) as image:
        assert image.format == "WEBP" and image.mode == "RGB"
        assert len(photo) <= MAX_WEBP_BYTES
        assert image.size == (1600, 800)
        assert not image.getexif()
    # EXIF orientation is applied, but identifying metadata is discarded.
    source = Image.new("RGB", (800, 400), "red")
    exif = source.getexif(); exif[274] = 6; exif[270] = "private camera details"
    original = io.BytesIO(); source.save(original, "JPEG", exif=exif)
    with Image.open(io.BytesIO(normalize_photo(original.getvalue()))) as image:
        assert image.size == (400, 800) and not image.getexif()
    for bad in (b"<svg/>", b"", b"x" * (MAX_PHOTO_BYTES + 1), png((4001, 4000))):
        with pytest.raises(UploadRejected):
            normalize_photo(bad)


async def test_photo_management(client, monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "IMAGE_DIR", str(tmp_path))
    headers = await admin_headers(client)
    tid = await make_draft(client, headers)
    base = f"/admin/tours/{tid}/photos"
    v = (await detail(client, headers, tid))["content_version"]
    image = {"file": ("../../ignored.png", png(), "image/png")}
    user = await signup(client)
    denied = await client.put(f"{base}/cover?draft_version={v}", headers=auth(user["access_token"]), files=image)
    assert denied.status_code == 403
    assert (await client.put(f"{base}/cover?draft_version={v}", headers=headers, files={"file":("bad.jpg", b"<svg/>","image/jpeg")})).status_code == 415
    assert (await client.put(f"{base}/gallery-2?draft_version={v}", headers=headers, files=image)).status_code == 422
    result = await client.put(f"{base}/cover?draft_version={v}", headers=headers, files=image)
    assert result.status_code == 200, result.text
    saved = result.json()
    assert saved["content_version"] == v + 1
    key = saved["cover_image"]
    assert key.startswith(f"tours/{tid}/") and key.endswith(".webp")
    assert (tmp_path / key).is_file()
    assert (await client.get(f"/tours/{tid}")).status_code == 404
    assert (await client.get(f"{base}/cover")).status_code == 401
    preview = await client.get(f"{base}/cover", headers=headers)
    assert preview.status_code == 200 and preview.headers["content-type"] == "image/webp"
    assert preview.headers["cache-control"] == "private, no-store"
    assert (await client.put(f"{base}/cover?draft_version={v}", headers=headers, files=image)).status_code == 409
    v += 1
    result = await client.put(f"{base}/gallery-1?draft_version={v}", headers=headers, files=image)
    assert result.status_code == 200, result.text
    assert len(result.json()["gallery_images"]) == 1
    v += 1
    # Explicitly advertise the editable draft; the signed photos are now public, not its route/audio.
    r = await client.put(f"/admin/tours/{tid}?draft_version={v}", headers=headers, json={"coming_soon": True})
    assert r.status_code == 200, r.text
    v += 1
    public = (await client.get(f"/tours/{tid}")).json()
    listing = (await client.get("/tours")).json()
    assert next(t for t in listing if t["id"] == tid)["cover_image"].startswith(settings.BASE_URL.rstrip("/") + "/media/images/")
    for url in [public["cover_image"], *public["gallery_images"]]:
        signed = urlsplit(url)
        media = await client.get(f"{signed.path}?{signed.query}")
        assert media.status_code == 200 and media.headers["content-type"] == "image/webp"
        assert media.content[:4] == b"RIFF"
        assert (await client.get(signed.path)).status_code == 422
    removed = await client.delete(f"{base}/cover?draft_version={v}", headers=headers)
    assert removed.status_code == 200, removed.text
    assert removed.json()["cover_image"] is None and removed.json()["content_version"] == v+1
    assert (tmp_path/key).exists()  # copies/old signed links may reference immutable files
    assert (await client.get(f"/tours/{tid}")).json()["cover_image"] is None
    archived = await client.post(f"/admin/tours/{tid}/archive?draft_version={v+1}", headers=headers)
    assert archived.status_code == 200, archived.text
    assert (await client.put(f"{base}/cover?draft_version={archived.json()['content_version']}", headers=headers, files=image)).status_code == 409


async def test_legacy_jpeg_preview_and_signed_catalogue_remain_compatible(client, monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "IMAGE_DIR", str(tmp_path))
    headers = await admin_headers(client)
    tid = await make_draft(client, headers)
    previous = f"tours/{tid}/{uuid4().hex}.jpg"
    path = tmp_path / previous
    path.parent.mkdir(parents=True)
    Image.new("RGB", (30, 20), "orange").save(path, "JPEG")
    async with client.session_factory() as db:
        tour = await db.get(Tour, UUID(tid))
        tour.cover_image = previous
        await db.commit()
    assert managed_photo(previous) and managed_photo_type(previous) == "image/jpeg"
    assert managed_photo_type(previous.replace(".jpg", ".webp")) == "image/webp"
    assert not managed_photo(previous + "/../file.webp")
    base = f"/admin/tours/{tid}/photos/cover"
    preview = await client.get(base, headers=headers)
    assert preview.status_code == 200 and preview.headers["content-type"] == "image/jpeg"
    version = (await detail(client, headers, tid))["content_version"]
    advertised = await client.put(f"/admin/tours/{tid}?draft_version={version}", headers=headers, json={"coming_soon": True})
    assert advertised.status_code == 200, advertised.text
    public = (await client.get(f"/tours/{tid}")).json()
    signed = urlsplit(public["cover_image"])
    media = await client.get(f"{signed.path}?{signed.query}")
    assert media.status_code == 200 and media.headers["content-type"] == "image/jpeg"
    assert media.content == path.read_bytes()
    # Replacing a legacy photo writes a new WebP key, never mutates old bytes.
    result = await client.put(f"{base}?draft_version={version+1}", headers=headers,
                              files={"file":("new.png",png(),"image/png")})
    assert result.status_code == 200, result.text
    assert result.json()["cover_image"].endswith(".webp")
    assert path.is_file() and (await client.get(f"{signed.path}?{signed.query}")).content == media.content
