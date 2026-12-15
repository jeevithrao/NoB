#!/usr/bin/env python3
"""Prepare a *candidate* walking route from a stop ledger and one source.
Never modifies database, published content, or user location. Standard library only.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import math
import re
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import date, datetime, timezone
from pathlib import Path

MAX_BYTES = 5 * 1024 * 1024
MAX_POINTS = 5000
FIELDS = ("order", "stop_name", "entrance", "latitude", "longitude", "source_url", "source_date", "confidence", "public_access", "opening_hours", "accessibility", "field_status", "field_verified_by", "field_verified_date", "notes")
EARTH_R = 6371000


class CandidateError(ValueError):
    pass


def read_bounded(path: Path) -> bytes:
    with path.open("rb") as f:
        data = f.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise CandidateError(f"{path.name}: exceeds 5 MiB limit")
    return data


def coord(lng, lat, *, strings=False):
    if strings:
        try:
            lng, lat = float(lng), float(lat)
        except (ValueError, TypeError):
            raise CandidateError("coordinates must be decimal longitude/latitude") from None
    if isinstance(lng, bool) or isinstance(lat, bool) or not isinstance(lng, (int, float)) or not isinstance(lat, (int, float)) or not math.isfinite(lng) or not math.isfinite(lat) or not -180 <= lng <= 180 or not -90 <= lat <= 90:
        raise CandidateError("coordinate outside longitude/latitude bounds")
    return (float(lng), float(lat))


def iso_date(value, field):
    try:
        if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value): raise ValueError()
        return date.fromisoformat(value).isoformat()
    except (TypeError, ValueError):
        raise CandidateError(f"{field} must be YYYY-MM-DD") from None


def valid_source(value):
    try:
        url = urllib.parse.urlsplit(value)
        return url.scheme in ("https", "http") and bool(url.hostname) and url.username is None and url.password is None
    except ValueError:
        return False


def read_ledger(data: bytes, expected_stops=None):
    try:
        rows = csv.DictReader(io.StringIO(data.decode("utf-8-sig"), newline=""), strict=True)
        if rows.fieldnames != list(FIELDS):
            raise CandidateError("ledger header must match the template exactly")
        stops = []
        for row in rows:
            if None in row or any(v is None for v in row.values()):
                raise CandidateError("ledger row has missing/extra columns")
            row = {k: v.strip() for k, v in row.items()}
            n = len(stops) + 1
            if row["order"] != str(n):
                raise CandidateError(f"ledger stop {n}: order must be consecutive and start at 1")
            if not row["stop_name"] or not row["entrance"] or not row["opening_hours"] or not row["accessibility"]:
                raise CandidateError(f"ledger stop {n}: name, entrance, hours and accessibility required (use 'unknown' for unresolved details)")
            if not valid_source(row["source_url"]):
                raise CandidateError(f"ledger stop {n}: valid source URL required")
            row["source_date"] = iso_date(row["source_date"], "source_date")
            if row["confidence"] not in ("high", "medium", "low") or row["public_access"] not in ("yes", "no", "unknown") or row["field_status"] not in ("pending", "verified"):
                raise CandidateError(f"ledger stop {n}: invalid confidence, access or field status")
            if row["field_status"] == "verified":
                if not row["field_verified_by"]:
                    raise CandidateError(f"ledger stop {n}: reviewer required for verified status")
                row["field_verified_date"] = iso_date(row["field_verified_date"], "field_verified_date")
            elif row["field_verified_by"] or row["field_verified_date"]:
                raise CandidateError(f"ledger stop {n}: pending status cannot assert a completed review")
            lng, lat = coord(row.pop("longitude"), row.pop("latitude"), strings=True)
            stops.append({**row, "order": n, "coordinates": (lng, lat)})
            if len(stops) > 200:
                raise CandidateError("ledger exceeds 200 stops")
    except (UnicodeError, csv.Error) as e:
        raise CandidateError("invalid UTF-8 CSV ledger") from e
    if len(stops) < 2 or (expected_stops is not None and len(stops) != expected_stops):
        raise CandidateError(f"ledger stop count {len(stops)} does not match required count {expected_stops or 'of at least 2'}")
    if len({s['coordinates'] for s in stops}) != len(stops):
        raise CandidateError("duplicate stop coordinates: verify entrances and ordering before generating a route")
    return stops


def distance(a, b):
    ax, ay, bx, by = map(math.radians, (*a, *b))
    h = math.sin((by - ay) / 2) ** 2 + math.cos(ay) * math.cos(by) * math.sin((bx - ax) / 2) ** 2
    return 2 * EARTH_R * math.asin(math.sqrt(min(1, max(0, h))))


def line_points(raw):
    if not isinstance(raw, list) or not 2 <= len(raw) <= MAX_POINTS:
        raise CandidateError("route needs 2–5000 points")
    points = []
    for p in raw:
        if not isinstance(p, (list, tuple)) or len(p) != 2:
            raise CandidateError("route coordinate is not [longitude, latitude]")
        points.append(coord(*p))
    if len(set(points)) < 2:
        raise CandidateError("route is degenerate")
    return points


def parse_gpx(data):
    if re.search(rb"<!\s*(DOCTYPE|ENTITY)", data, re.I) or b"\x00" in data:
        raise CandidateError("GPX must be UTF-8 plain XML without DTDs or entities")
    try:
        root = ET.fromstring(data.decode("utf-8-sig"))
    except (ET.ParseError, UnicodeError) as e:
        raise CandidateError("invalid GPX") from e
    def local(tag):
        return tag.rsplit("}", 1)[-1]
    def children(node, name):
        return [child for child in node if local(child.tag) == name]
    if local(root.tag) != "gpx":
        raise CandidateError("expected GPX root")
    tracks, routes = children(root, "trk"), children(root, "rte")
    if len(tracks) + len(routes) != 1:
        raise CandidateError("provide exactly one track or route")
    if tracks:
        segments = children(tracks[0], "trkseg")
        if len(segments) != 1:
            raise CandidateError("discontinuous GPX: provide one deliberately joined/reviewed track segment")
        nodes = children(segments[0], "trkpt")
    else:
        nodes = children(routes[0], "rtept")
    return line_points([coord(n.get("lon"), n.get("lat"), strings=True) for n in nodes])


def positive_number(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) and x > 0


def parse_router(data, stops, max_snap):
    try:
        payload = json.loads(data)
    except (ValueError, UnicodeError) as e:
        raise CandidateError("invalid router JSON") from e
    if not isinstance(payload, dict) or payload.get("code") != "Ok":
        raise CandidateError("routing service did not return Ok; no route created")
    waypoints = payload.get("waypoints")
    if not isinstance(waypoints, list) or len(waypoints) != len(stops):
        raise CandidateError("router waypoint count differs from ledger")
    for stop, wp in zip(stops, waypoints):
        if not isinstance(wp, dict) or not isinstance(wp.get("location"), list) or len(wp["location"]) != 2:
            raise CandidateError("router waypoint location invalid")
        if distance(stop["coordinates"], coord(*wp["location"])) > max_snap:
            raise CandidateError(f"router snapped stop {stop['order']} too far away or reordered stops")
    routes = payload.get("routes")
    if not isinstance(routes, list) or not routes or not isinstance(routes[0], dict):
        raise CandidateError("router returned no route")
    route = routes[0]
    geometry = route.get("geometry")
    if not isinstance(geometry, dict) or geometry.get("type") != "LineString":
        raise CandidateError("router did not return a GeoJSON LineString")
    points = line_points(geometry.get("coordinates"))
    legs = route.get("legs")
    if not isinstance(legs, list) or len(legs) != len(stops) - 1 or any(not isinstance(leg, dict) or not positive_number(leg.get("distance")) or not positive_number(leg.get("duration")) for leg in legs):
        raise CandidateError("router leg count or metrics invalid")
    total, duration = route.get("distance"), route.get("duration")
    if not positive_number(total) or not positive_number(duration):
        raise CandidateError("router total distance/duration invalid")
    if abs(sum(leg["distance"] for leg in legs) - total) > max(5, total * .05) or abs(sum(leg["duration"] for leg in legs) - duration) > max(5, duration * .05):
        raise CandidateError("router totals inconsistent with legs")
    if abs(sum(distance(a,b) for a,b in zip(points,points[1:])) - total) > max(100, total * .25):
        raise CandidateError("router distance inconsistent with geometry")
    return points, {"reported_distance_m": total, "reported_duration_s": duration}


def projections(stop, points):
    # Local planar projection around each neighbourhood stop. Distances and
    # cumulative progress come from the stored polyline, not a routing call.
    lon, lat = stop
    scale = math.cos(math.radians(lat))
    def xy(p):
        return (EARTH_R * math.radians((p[0] - lon + 540) % 360 - 180) * scale, EARTH_R * math.radians(p[1] - lat))
    along = 0.0
    for a,b in zip(points,points[1:]):
        ax,ay=xy(a);bx,by=xy(b);dx,dy=bx-ax,by-ay
        length=distance(a,b); denom=dx*dx+dy*dy
        t=min(1,max(0,-(ax*dx+ay*dy)/denom)) if denom else 0
        yield (along+t*length,math.hypot(ax+t*dx,ay+t*dy))
        along+=length


def verify_order(stops, points, max_snap):
    if distance(stops[0]["coordinates"], points[0]) > max_snap or distance(stops[-1]["coordinates"], points[-1]) > max_snap:
        raise CandidateError("route endpoints do not align with the first/last stop")
    previous = -1.0
    checks = []
    for stop in stops:
        options = [(s,d) for s,d in projections(stop["coordinates"],points) if d <= max_snap and s > previous + .5]
        if not options:
            raise CandidateError(f"route misses stop {stop['order']} or reaches it out of order")
        progress, gap = min(options, key=lambda x:x[0])
        # Earliest valid encounter preserves order, but crossings/loops still
        # require human review; do not present this as a verified footpath.
        previous = progress
        checks.append({"order":stop["order"],"along_m":round(progress,1),"snap_m":round(gap,1)})
    return checks


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise CandidateError("router redirected; refusing to send coordinates to a different URL")


def fetch_router(url, stops):
    try:
        parsed=urllib.parse.urlsplit(url)
        if parsed.scheme != "https" or not parsed.hostname or parsed.username is not None or parsed.password is not None or parsed.query or parsed.fragment:
            raise CandidateError("explicit HTTPS router base URL without credentials/query/fragment required")
    except ValueError as e:
        raise CandidateError("invalid HTTPS router URL") from e
    path=";".join(f"{s['coordinates'][0]},{s['coordinates'][1]}" for s in stops)
    request=urllib.request.Request(url.rstrip("/")+"/"+path+"?overview=full&geometries=geojson&steps=false", headers={"Accept":"application/json","User-Agent":"Footnotes-RouteCandidate/1.0"})
    try:
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=20) as response:
            data=response.read(MAX_BYTES+1)
    except (urllib.error.URLError, TimeoutError) as e:
        raise CandidateError("routing service unavailable; no route created") from e
    if len(data)>MAX_BYTES:
        raise CandidateError("router response exceeds 5 MiB")
    return data


def output_candidate(dest, walk, stops, points, checks, source, source_data, ledger_data, metrics):
    # Refuse overwrite; staging temp must be on the same filesystem. No output
    # is created until all validation has passed.
    if dest.exists():
        raise CandidateError("output directory already exists; choose a new candidate directory")
    dest.parent.mkdir(parents=True, exist_ok=True)
    geometry={"type":"LineString","coordinates":points}
    blockers=[]
    for stop in stops:
        n=stop["order"]
        if stop["field_status"] != "verified": blockers.append(f"Stop {n}: field verification pending")
        if stop["public_access"] != "yes": blockers.append(f"Stop {n}: public access unconfirmed or restricted")
        if stop["confidence"] != "high": blockers.append(f"Stop {n}: coordinate confidence needs review")
        if stop["opening_hours"].lower() == "unknown" or stop["accessibility"].lower() == "unknown": blockers.append(f"Stop {n}: opening hours or accessibility unresolved")
    blockers.append("Owner must walk and review the full route, crossings, sidewalks, closures and timings before publication")
    review={"walk":walk,"status":"candidate_only","requires_owner_approval":True,"generated_at":datetime.now(timezone.utc).isoformat(),"source":source,"source_sha256":hashlib.sha256(source_data).hexdigest(),"ledger_sha256":hashlib.sha256(ledger_data).hexdigest(),"approximate_geometry_distance_m":round(sum(distance(a,b) for a,b in zip(points,points[1:])),1),"provider_metrics":metrics,"stops":stops,"stop_route_checks":checks,"review_blockers":blockers}
    root=ET.Element("gpx",{"version":"1.1","creator":"Footnotes route candidate","xmlns":"http://www.topografix.com/GPX/1/1"})
    trk=ET.SubElement(root,"trk");ET.SubElement(trk,"name").text=walk+" — candidate, not verified";seg=ET.SubElement(trk,"trkseg")
    for lng,lat in points:ET.SubElement(seg,"trkpt",{"lat":str(lat),"lon":str(lng)})
    with tempfile.TemporaryDirectory(prefix=".candidate-",dir=dest.parent) as tmp:
        stage=Path(tmp)/"files";stage.mkdir()
        (stage/"route.geojson").write_text(json.dumps(geometry,indent=2)+"\n",encoding="utf-8")
        (stage/"review.json").write_text(json.dumps(review,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
        ET.ElementTree(root).write(stage/"route.gpx",encoding="utf-8",xml_declaration=True)
        # mkdir exclusive means a concurrent job cannot silently overwrite an
        # existing candidate. All three files have already been validated.
        dest.mkdir(exist_ok=False)
        moved=[]
        try:
            for item in stage.iterdir():
                target=dest/item.name;item.rename(target);moved.append(target)
        except OSError:
            for target in moved: target.unlink()
            dest.rmdir()
            raise
    return review


def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--walk",required=True);parser.add_argument("--ledger",type=Path,required=True);parser.add_argument("--output",type=Path,required=True)
    source=parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--gpx",type=Path);source.add_argument("--router-response",type=Path);source.add_argument("--router-url")
    parser.add_argument("--response-source",help="provider or source description for a locally saved router response")
    parser.add_argument("--allow-network",action="store_true",help="explicit approval to send CURATED STOP coordinates to the selected provider")
    parser.add_argument("--expected-stops",type=int);parser.add_argument("--max-snap-m",type=float,default=40)
    args=parser.parse_args(argv)
    try:
        if not args.walk.strip() or not math.isfinite(args.max_snap_m) or not 5<=args.max_snap_m<=100 or (args.expected_stops is not None and not 2<=args.expected_stops<=200):
            raise CandidateError("invalid walk name, stop count or max snap (5–100 m)")
        if args.router_url and not args.allow_network: raise CandidateError("remote router requires --allow-network after provider approval")
        if args.router_response and not (args.response_source or "").strip(): raise CandidateError("record the original provider via --response-source")
        if args.output.exists(): raise CandidateError("output directory already exists")
        ledger=read_bounded(args.ledger);stops=read_ledger(ledger,args.expected_stops)
        if args.gpx:
            raw=read_bounded(args.gpx);points=parse_gpx(raw);origin={"kind":"gpx","filename":args.gpx.name};metrics=None
        else:
            raw=fetch_router(args.router_url,stops) if args.router_url else read_bounded(args.router_response)
            points,metrics=parse_router(raw,stops,args.max_snap_m)
            origin={"kind":"router_candidate","provider":args.router_url} if args.router_url else {"kind":"router_response_file","filename":args.router_response.name,"source":args.response_source.strip()}
        checks=verify_order(stops,points,args.max_snap_m)
        review=output_candidate(args.output,args.walk.strip(),stops,points,checks,origin,raw,ledger,metrics)
        print(f"CANDIDATE ONLY: {len(stops)} stops, ~{review['approximate_geometry_distance_m']:.0f} m; {len(review['review_blockers'])} review items. See {args.output / 'review.json'}.")
        return 0
    except (CandidateError,OSError,OverflowError) as e:
        print(f"Route candidate refused: {e}",file=sys.stderr);return 2


if __name__ == "__main__":
    sys.exit(main())
