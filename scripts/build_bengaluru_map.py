"""Build a bounded pilot archive from the licensed Protomaps v4 daily build.

No public raster tiles, no production credentials, no uploads to a live host.
Run with Docker and Python 3.12 from the repository root.
"""
import argparse
import datetime as dt
import gzip
import hashlib
import json
import math
import os
import re
from pathlib import Path
import runpy
import struct
import subprocess
import tempfile
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
IMAGE = "ghcr.io/protomaps/go-pmtiles:v1.31.2@sha256:a52c195560a656b8309311a7d591b90eb2c5ae55ec9111f26049371d86a22a69"
SOURCE_HOST = "https://build.protomaps.com"
RECENT_DAYS = 7
HEADER_BYTES = 127
MAX_BYTES = 64 * 1024 * 1024
REQUIRED = {"roads", "buildings", "water", "landuse", "places"}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def build_date(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{8}", value):
        raise ValueError("Build date must be YYYYMMDD.")
    return dt.datetime.strptime(value, "%Y%m%d").date()


def source_url(build):
    build_date(build)  # no arbitrary URLs, no path injection
    return f"{SOURCE_HOST}/{build}.pmtiles"


def available_build(build, opener=None):
    """Read just the PMTiles header. A missing date is the only fallback signal."""
    source = source_url(build)
    opener = opener or build_opener(NoRedirect())
    request = Request(source, headers={"Range": "bytes=0-126", "Accept-Encoding": "identity",
                                       "User-Agent": "Footnotes-of-Bangalore-map-builder/1"})
    try:
        with opener.open(request, timeout=15) as response:
            if response.status != 206 or not re.fullmatch(r"bytes 0-126/[0-9]+", response.headers.get("Content-Range", "")):
                raise ValueError(f"Upstream did not return the requested bounded header for {build}.")
            header = response.read(HEADER_BYTES + 1)
            if len(header) != HEADER_BYTES or header[:8] != b"PMTiles\x03" or header[99] != 1:
                raise ValueError(f"Upstream {build} did not return a PMTiles v3 MVT header.")
            return True
    except HTTPError as exc:
        status = exc.code
        exc.close()
        if status in (404, 410):
            return False
        raise RuntimeError(f"Protomaps HTTP {status} for {build}; refusing to switch sources.") from exc
    except (URLError, TimeoutError) as exc:
        raise RuntimeError(f"Cannot reach Protomaps for {build}; retry when connectivity is restored.") from exc


def select_build(requested=None, *, today=None, probe=available_build):
    """Pin one recent UTC build, or fail on an unavailable explicitly pinned date."""
    if requested is not None:
        build_date(requested)
        if probe(requested):
            return requested
        raise RuntimeError(f"Pinned Protomaps build {requested} is no longer available. Use --recent for a new release or restore the previously validated artifact.")
    today = today or dt.datetime.now(dt.timezone.utc).date()
    for age in range(RECENT_DAYS):
        candidate = (today - dt.timedelta(days=age)).strftime("%Y%m%d")
        if probe(candidate):
            return candidate
    raise RuntimeError("No Protomaps daily build available in the recent seven-day window. Retry or restore a previously validated map release.")


def pilot_points():
    tours = runpy.run_path(str(ROOT / "backend/app/seed_data.py"))["TOURS"]
    points = []
    for tour in tours:
        points.extend((float(s["lng"]), float(s["lat"])) for s in tour["stops"])
        route = tour.get("route_geojson")
        if route:
            if route["type"] != "LineString":
                raise ValueError("Unsupported seed route")
            points.extend(tuple(p) for p in route["coordinates"])
    if not points or any(not (77.3 <= x <= 78 and 12.6 <= y <= 13.4) for x,y in points):
        raise ValueError("Seed tour outside Bengaluru pilot area")
    return points, len(tours)


def pilot_bounds(points):
    xs,ys = zip(*points)
    buffer = .025
    return [math.floor((min(xs)-buffer)*100)/100,
            math.floor((min(ys)-buffer)*100)/100,
            math.ceil((max(xs)+buffer)*100)/100,
            math.ceil((max(ys)+buffer)*100)/100]


def extraction_bounds(bbox):
    """Pad outward by two E7 units to survive the CLI's float-to-int truncation.

    go-pmtiles v1.31.2 writes int32(bound * 1e7), not rounded E7 bounds.
    Keep the original pilot coverage requirement strict; only enlarge the
    requested extraction by approximately two centimetres per side.
    """
    w,s,e,n = bbox
    margin = 2 / 1e7
    return [w-margin,s-margin,e+margin,n+margin]


def covers(bounds,points):
    w,s,e,n = bounds
    return all(w <= x <= e and s <= y <= n for x,y in points)


def inspect_header(path):
    size = path.stat().st_size
    if not 127 <= size <= MAX_BYTES:
        raise ValueError(f"Archive size {size} exceeds pilot contract (64 MiB maximum)")
    with path.open("rb") as f:
        h = f.read(127)
    # PMTiles v3 fixed header, zero-based offsets:
    # https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md
    if len(h) != 127 or h[:8] != b"PMTiles\x03":
        raise ValueError("Expected PMTiles v3 header")
    if h[99] != 1:
        raise ValueError(f"Expected MVT tile type 1; found {h[99]}")
    offsets = struct.unpack_from("<8Q",h,8)
    for offset,length in zip(offsets[::2],offsets[1::2]):
        if length and (offset < 127 or offset + length > size):
            raise ValueError("Archive section outside file")
    minimum,maximum = h[100:102]
    bounds = [x/1e7 for x in struct.unpack_from("<4i",h,102)]
    if not (-180<=bounds[0]<bounds[2]<=180 and -85.051129<=bounds[1]<bounds[3]<=85.051129):
        raise ValueError("Invalid archive bounds")
    if minimum > 12 or maximum != 15:
        raise ValueError(f"Unexpected archive zooms {minimum}..{maximum}")
    return bounds,minimum,maximum


def tile_xy(lng,lat,z=15):
    scale = 1 << z
    return int((lng+180)/360*scale), int((1-math.asinh(math.tan(math.radians(lat)))/math.pi)/2*scale)


def varint(data,pos):
    result=0
    for shift in range(0,70,7):
        if pos>=len(data):
            raise ValueError("Truncated MVT varint")
        b=data[pos];pos+=1
        result |= (b&127)<<shift
        if not b&128:
            return result,pos
    raise ValueError("Invalid MVT varint")


def fields(data):
    pos=0
    while pos<len(data):
        key,pos=varint(data,pos)
        number,wire=key>>3,key&7
        if not number:
            raise ValueError("Invalid MVT field")
        if wire==0:
            value,pos=varint(data,pos)
        elif wire==2:
            size,pos=varint(data,pos)
            if pos+size>len(data):
                raise ValueError("Truncated MVT field")
            value=data[pos:pos+size];pos+=size
        elif wire in (1,5):
            size=8 if wire==1 else 4
            if pos+size>len(data):
                raise ValueError("Truncated MVT field")
            value=data[pos:pos+size];pos+=size
        else:
            raise ValueError("Unsupported MVT wire type")
        yield number,wire,value


def tile_layers(data):
    if data[:2]==b"\x1f\x8b":
        data=gzip.decompress(data)
    result={}
    for field,wire,layer in fields(data):
        if field!=3 or wire!=2:
            continue
        name=None;count=0
        for key,typ,val in fields(layer):
            if key==1 and typ==2:
                name=val.decode("utf-8")
            if key==2 and typ==2:
                count+=1
        if name:
            result[name]=count
    return result


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--output",type=Path,required=True)
    source_group=parser.add_mutually_exclusive_group()
    source_group.add_argument("--recent",action="store_true",help="Select the newest available daily build (default).")
    source_group.add_argument("--build",help="Require this exact YYYYMMDD build; never fall back.")
    args=parser.parse_args()
    output=args.output.resolve()
    if output.exists():
        raise SystemExit("Use a new output directory; never overwrite an existing release.")
    build=select_build(args.build)
    source=source_url(build)
    revision=f"pilot-{build}"
    print("Selected source:",source,flush=True)
    points,count=pilot_points()
    bbox=pilot_bounds(points)
    extract_bbox=extraction_bounds(bbox)
    print("Pilot seed walks:",count,"stops/vertices:",len(points),"bbox:",bbox,
          "extraction bbox:",extract_bbox,flush=True)
    with tempfile.TemporaryDirectory(prefix="nob-map-") as tmp:
        work=Path(tmp)
        def pm(*argv,remote=False,capture=False):
            command=["docker","run","--rm","--user",f"{os.getuid()}:{os.getgid()}",
                     "--network","bridge" if remote else "none",
                     "-v",f"{work}:/work","-w","/work",IMAGE,*argv]
            return subprocess.run(command,check=True,stdout=subprocess.PIPE if capture else None,
                                  timeout=360 if remote else 60).stdout
        subprocess.run(["docker","pull",IMAGE],check=True,timeout=180)
        pm("extract",source,"pilot.pmtiles","--bbox="+",".join(f"{x:.7f}" for x in extract_bbox),"--maxzoom=15",remote=True)
        archive=work/"pilot.pmtiles"
        bounds,minimum,maximum=inspect_header(archive)
        print("Extracted header bounds:",bounds,"zooms:",minimum,maximum,flush=True)
        if not covers(bounds,points) or not covers(bounds,[(bbox[0],bbox[1]),(bbox[2],bbox[3])]):
            raise ValueError(f"Archive bounds {bounds} do not cover requested pilot bounds {bbox}")
        pm("verify","pilot.pmtiles")
        meta=json.loads(pm("show","pilot.pmtiles","--metadata",capture=True))
        if not str(meta.get("version","")).startswith("4.") or "protomaps" not in str(meta.get("name","")).lower():
            raise ValueError("Upstream archive is not confirmed Protomaps v4")
        if "openstreetmap" not in str(meta.get("attribution","")).lower():
            raise ValueError("Missing upstream attribution")
        stamp=dt.datetime.fromisoformat(meta["planetiler:osm:osmosisreplicationtime"].replace("Z","+00:00"))
        source_date=stamp.date().isoformat()
        if not 0 <= (build_date(build)-stamp.date()).days <= 3:
            raise ValueError("Unexpected source replication date")
        layers={item["id"] for item in meta["vector_layers"]}
        if not REQUIRED <= layers:
            raise ValueError(f"Missing required layer declarations: {REQUIRED-layers}")
        samples={}
        totals={}
        for x,y in sorted({tile_xy(*p) for p in points}):
            layer_counts=tile_layers(pm("tile","pilot.pmtiles","15",str(x),str(y),capture=True))
            if not any(layer_counts.values()):
                raise ValueError(f"No sample features at 15/{x}/{y}")
            samples[f"15/{x}/{y}"]=layer_counts
            for name,num in layer_counts.items():
                totals[name]=totals.get(name,0)+num
        if not totals.get("roads") or not totals.get("buildings"):
            raise ValueError("No roads or buildings in walking-zoom samples")
        digest=hashlib.file_digest(archive.open("rb"),"sha256").hexdigest()
        size=archive.stat().st_size
        manifest={"schema":1,"region":"bengaluru","revision":revision,
                  "format":"pmtiles-v3-mvt","layerSchema":"protomaps-v4",
                  "bounds":bounds,"minZoom":minimum,"maxZoom":maximum,
                  "bytes":size,"sha256":digest,
                  "path":f"/maps/bengaluru/{revision}/{digest}.pmtiles",
                  "attribution":"© OpenStreetMap contributors","license":"ODbL-1.0",
                  "sourceDate":source_date}
        target=output/manifest["path"].lstrip("/")
        target.parent.mkdir(parents=True)
        archive.replace(target) if archive.stat().st_dev==target.parent.stat().st_dev else __import__("shutil").copyfile(archive,target)
        (output/"maps/bengaluru/manifest.json").write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        report={"source":source,"source_build":build,"tool":IMAGE,"source_metadata":meta,"requested_bounds":bbox,"extraction_bounds":extract_bbox,"seed_walk_count":count,
                "seed_point_count":len(points),"sample_tile_counts":samples,"sample_feature_totals":totals,"manifest":manifest}
        (output/"validation.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        (output/"NOTICE.txt").write_text("Pilot map, not verified walking directions.\n"
          "© OpenStreetMap contributors https://www.openstreetmap.org/copyright\n"
          "Protomaps Basemap (OSM and Natural Earth), ODbL Produced Work: https://docs.protomaps.com/basemaps/downloads\n"
          "ODbL 1.0: https://opendatacommons.org/licenses/odbl/1-0/\n"
          f"Source: {source}\nSource data date: {source_date}\n"
          "Modified by regional extraction; source metadata retained in validation.json.\n",encoding="utf-8")
        print(json.dumps({"bytes":size,"sha256":digest,"bounds":bounds,"sourceDate":source_date,
                          "seedWalks":count,"sampleTiles":len(samples),"sampleFeatures":totals}),flush=True)


if __name__=="__main__":
    main()
