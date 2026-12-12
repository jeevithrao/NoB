"""Maintenance-window local backup of the isolated staging Compose project.
Linux operator with Docker access; no service stop/start or production restore.
"""
import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import tarfile
import tempfile
import uuid

ROOT = Path(__file__).resolve().parents[1]
DB_USER = DB_NAME = "nob_staging"
NAMES = {"database.dump", "media.tar.gz"}
EXPORT_MEDIA = """
import pathlib,sys,tarfile
root=pathlib.Path('/app/media')
with tarfile.open(fileobj=sys.stdout.buffer,mode='w|gz') as tar:
    for p in sorted(root.rglob('*')):
        if p.is_symlink() or not (p.is_file() or p.is_dir()):
            raise RuntimeError('Unsupported media entry')
        tar.add(p,arcname=p.relative_to(root).as_posix(),recursive=False)
"""

def command(*args, **kwargs):
    return subprocess.run(args, check=True, timeout=600, **kwargs)

def capture(*args):
    return subprocess.check_output(args, timeout=60, text=True).strip()

def compose(project):
    if not re.fullmatch(r"nob-staging(?:-[a-z0-9]+)*", project):
        raise ValueError("Explicit nob-staging project name required")
    return ["docker", "compose", "-f", str(ROOT/"compose.staging.yml"), "-p", project]

def inspect_container(cid, project, service):
    if not cid or "\n" in cid:
        raise RuntimeError("Expected exactly one container for " + service)
    info = json.loads(capture("docker", "inspect", cid))[0]
    labels = info["Config"]["Labels"]
    if labels.get("com.docker.compose.project") != project or labels.get("com.docker.compose.service") != service:
        raise RuntimeError("Unexpected container identity")
    return info

def source(project):
    cmd = compose(project)
    running = set(capture(*cmd, "ps", "--services", "--status", "running").splitlines())
    if running != {"db"}:
        raise RuntimeError("Stop gateway/backend and all other writers first; only db may run")
    ids = capture("docker", "ps", "-q", "--filter", "label=com.docker.compose.project="+project).splitlines()
    if len(ids) != 1:
        raise RuntimeError("Unexpected running containers in backup project")
    db = inspect_container(ids[0], project, "db")
    if db["State"].get("Health", {}).get("Status") != "healthy":
        raise RuntimeError("Database is not healthy")
    backend = inspect_container(capture(*cmd, "ps", "-a", "-q", "backend"), project, "backend")
    if backend["State"]["Running"]:
        raise RuntimeError("Backend must be stopped")
    mounts = [m for m in backend["Mounts"] if m["Destination"] == "/app/media" and m["Type"] == "volume"]
    if len(mounts) != 1:
        raise RuntimeError("Expected one named media volume")
    volume = mounts[0]["Name"]
    v = json.loads(capture("docker", "volume", "inspect", volume))[0]
    if v["Labels"].get("com.docker.compose.project") != project or v["Labels"].get("com.docker.compose.volume") != "media-data":
        raise RuntimeError("Unexpected media volume")
    for m in db["Mounts"] + mounts:
        if m["Type"] == "volume":
            attached = capture("docker", "ps", "-q", "--filter", "volume="+m["Name"]).splitlines()
            if any(not db["Id"].startswith(cid) for cid in attached):
                raise RuntimeError("Another container is using a source volume")
    return cmd, db, backend, volume

def sha(path):
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024*1024), b""):
            digest.update(block)
    return digest.hexdigest()

def media_inventory(path):
    result = {}
    seen = set()
    with tarfile.open(path, "r:gz") as tar:
        for entry in tar:
            p = PurePosixPath(entry.name)
            if (p.is_absolute() or not p.parts or any(x in ("", ".", "..") for x in p.parts)
                or entry.name != p.as_posix() or p.parts[0] not in ("audio", "images")
                or entry.name in seen or not (entry.isfile() or entry.isdir())):
                raise ValueError("Unsafe or duplicate media archive entry")
            seen.add(entry.name)
            if entry.isfile():
                h = hashlib.sha256()
                with tar.extractfile(entry) as f:
                    for block in iter(lambda: f.read(1024*1024), b""):
                        h.update(block)
                result[entry.name] = {"bytes": entry.size, "sha256": h.hexdigest()}
    for name in seen:
        for parent in PurePosixPath(name).parents:
            if parent.as_posix() in result:
                raise ValueError("Media entry has a file as parent")
    return result

def verify(folder):
    folder = Path(folder)
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError("Invalid backup directory")
    if {p.name for p in folder.iterdir()} != NAMES | {"manifest.json"}:
        raise ValueError("Unexpected backup files")
    for p in folder.iterdir():
        if p.is_symlink() or not p.is_file():
            raise ValueError("Backup contains non-regular file")
    manifest = json.loads((folder/"manifest.json").read_text())
    if manifest.get("schema") != 1 or set(manifest.get("files", {})) != NAMES:
        raise ValueError("Unsupported backup manifest")
    for name in NAMES:
        p = folder/name
        if manifest["files"][name] != {"bytes": p.stat().st_size, "sha256": sha(p)}:
            raise ValueError("Backup checksum mismatch: " + name)
    with (folder/"database.dump").open("rb") as f:
        if f.read(5) != b"PGDMP":
            raise ValueError("Not a PostgreSQL custom dump")
    if media_inventory(folder/"media.tar.gz") != manifest["media"]:
        raise ValueError("Media inventory mismatch")
    return manifest

def backup(project, destination):
    os.umask(0o077)
    destination = Path(destination).expanduser().resolve()
    if destination == ROOT or ROOT in destination.parents:
        raise ValueError("Backup destination must be outside repository")
    destination.mkdir(mode=0o700, parents=True, exist_ok=True)
    if destination.stat().st_uid != os.getuid() or stat.S_IMODE(destination.stat().st_mode) & 0o077:
        raise ValueError("Backup directory must be operator-owned and private (0700)")
    cmd, db, backend, volume = source(project)
    temp = Path(tempfile.mkdtemp(prefix=".incomplete-", dir=destination))
    try:
        with (temp/"database.dump").open("wb") as f:
            command(*cmd, "exec", "-T", "db", "pg_dump", "-U", DB_USER, "-d", DB_NAME,
                    "--format=custom", "--no-owner", "--no-acl", stdout=f)
        with (temp/"media.tar.gz").open("wb") as f:
            command("docker", "run", "--rm", "--network", "none", "--read-only",
                    "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
                    "--user", "10001:10001", "--mount", "type=volume,src="+volume+",dst=/app/media,readonly",
                    backend["Image"], "python", "-c", EXPORT_MEDIA, stdout=f)
        _, after_db, after_backend, after_volume = source(project)
        if (after_db["Id"], after_backend["Id"], after_volume) != (db["Id"], backend["Id"], volume):
            raise RuntimeError("Source changed during backup")
        manifest = {"schema":1, "created_utc":dt.datetime.now(dt.timezone.utc).isoformat(),
                    "project":project, "db_image":db["Image"], "backend_image":backend["Image"],
                    "files":{n:{"bytes":(temp/n).stat().st_size,"sha256":sha(temp/n)} for n in sorted(NAMES)},
                    "media":media_inventory(temp/"media.tar.gz")}
        (temp/"manifest.json").write_text(json.dumps(manifest,indent=2,sort_keys=True)+"\n")
        verify(temp)
        for p in temp.iterdir():
            with p.open("rb") as f: os.fsync(f.fileno())
        fd=os.open(temp,os.O_RDONLY|os.O_DIRECTORY)
        try: os.fsync(fd)
        finally: os.close(fd)
        final=destination/("nob-"+dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")+"-"+uuid.uuid4().hex[:12])
        temp.rename(final)
        fd=os.open(destination,os.O_RDONLY|os.O_DIRECTORY)
        try: os.fsync(fd)
        finally: os.close(fd)
        return final
    finally:
        if temp.exists(): shutil.rmtree(temp)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    sub=parser.add_subparsers(dest="action",required=True)
    create=sub.add_parser("backup")
    create.add_argument("--project",required=True)
    create.add_argument("--destination",required=True,type=Path)
    check=sub.add_parser("verify")
    check.add_argument("folder",type=Path)
    args=parser.parse_args()
    if args.action=="backup": print(backup(args.project,args.destination))
    else:
        m=verify(args.folder)
        print("Verified backup:",len(m["media"]),"media files")

if __name__=="__main__":
    main()
