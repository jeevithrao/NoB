"""Read-only, operator-local staging health snapshot. Linux Docker host only."""
import argparse
import datetime as dt
import json
import math
import re
import shutil
import subprocess
import time
import ssl
import urllib.request
from pathlib import Path
from staging_backup import compose, verify

LEVEL = {"healthy": 0, "degraded": 1, "critical": 2}

def usage(value):
    if not math.isfinite(value) or not 0 <= value <= 100:
        raise ValueError("invalid percentage")
    return "critical" if value >= 90 else "degraded" if value >= 80 else "healthy"

def run(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True, timeout=15).stdout.strip()

def backup_status(root, project):
    candidates = sorted(p for p in root.iterdir() if re.fullmatch(r"nob-\d{8}T\d{6}Z-[0-9a-f]{12}", p.name))
    if not candidates:
        return {"status": "critical", "reason": "backup_missing"}
    manifest = verify(candidates[-1])
    if manifest["project"] != project:
        raise ValueError("backup project mismatch")
    age = (dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(manifest["created_utc"])).total_seconds()/3600
    if age < 0:
        raise ValueError("future backup")
    return {"status": "critical" if age >= 48 else "degraded" if age >= 24 else "healthy", "age_hours": round(age, 2), "integrity": "verified"}

def snapshot(project, root, cert):
    cmd = compose(project)
    checks = {}
    def check(name, fn):
        try:
            checks[name] = fn()
        except Exception:
            checks[name] = {"status": "critical", "reason": "check_failed"}
    def service(name):
        cid = run(*cmd, "ps", "-q", name)
        if not re.fullmatch(r"[0-9a-f]{12,64}", cid):
            raise ValueError("missing container")
        state = json.loads(run("docker", "inspect", "--format", "{{json .State}}", cid))
        healthy = state["Running"] and state.get("Health", {}).get("Status", "healthy") == "healthy"
        return {"status": "healthy" if healthy else "critical"}
    def https(host, port):
        context = ssl.create_default_context(cafile=str(cert))
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPSHandler(context=context))
        with opener.open(f"https://{host}:{port}/", timeout=5) as response:
            if response.status != 200 or response.geturl() != f"https://{host}:{port}/":
                raise ValueError("unexpected response")
        return {"status": "healthy"}
    def database():
        start = time.monotonic()
        result = run(*cmd, "exec", "-T", "db", "psql", "-U", "nob_staging", "-d", "nob_staging", "-Atqc", "SELECT 1")
        if result != "1":
            raise ValueError("query failed")
        ms = (time.monotonic()-start)*1000
        return {"status": "critical" if ms >= 2000 else "degraded" if ms >= 500 else "healthy", "roundtrip_ms": round(ms)}
    def memory():
        values = dict((line.split(":")[0], int(line.split()[1])) for line in Path("/proc/meminfo").read_text().splitlines() if line.startswith(("MemTotal:", "MemAvailable:")))
        pct = 100*(1-values["MemAvailable"]/values["MemTotal"])
        return {"status": usage(pct), "percent": round(pct, 2)}
    def disk(path):
        d = shutil.disk_usage(path)
        pct = 100*d.used/d.total
        return {"status": usage(pct), "percent": round(pct, 2)}
    def errors():
        logs = run(*cmd, "logs", "--no-color", "--since", "15m", "--tail", "200", "backend", "gateway")
        count = sum(bool(re.search(r"\b(?:ERROR|CRITICAL|FATAL)\b|\[error\]", line)) for line in logs.splitlines())
        return {"status": "degraded" if count else "healthy", "matching_lines": count, "window_minutes": 15}
    for name in ("db", "backend", "gateway"):
        check(name, lambda name=name: service(name))
    check("walker_https", lambda: https("walker.nob.test", 8443))
    check("admin_https", lambda: https("admin.nob.test", 9443))
    check("database_query", database)
    check("host_memory", memory)
    check("host_disk", lambda: disk("/"))
    check("backup_disk", lambda: disk(root))
    check("backup", lambda: backup_status(root, project))
    check("recent_errors", errors)
    return {"status": max((v["status"] for v in checks.values()), key=LEVEL.get), "checks": checks}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--backup-root", required=True, type=Path)
    parser.add_argument("--cert", required=True, type=Path)
    args = parser.parse_args()
    try:
        report = snapshot(args.project, args.backup_root, args.cert)
    except Exception:
        report = {"status": "critical", "reason": "monitor_failed"}
    print(json.dumps(report, sort_keys=True))
    return LEVEL[report["status"]]

if __name__ == "__main__":
    raise SystemExit(main())
