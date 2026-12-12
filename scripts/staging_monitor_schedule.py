"""Run one local monitoring cycle; schedule externally on the Linux host."""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import stat
import tempfile
from staging_monitor import snapshot, LEVEL

def publish(directory, report):
    directory = Path(directory)
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    if directory.is_symlink() or directory.stat().st_uid != os.getuid() or stat.S_IMODE(directory.stat().st_mode) & 0o077:
        raise ValueError("private operator-owned directory required")
    fd, name = tempfile.mkstemp(dir=directory, prefix=".monitor-")
    try:
        with os.fdopen(fd, "w") as stream:
            json.dump(report, stream, sort_keys=True)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, directory / "latest.json")
    finally:
        if os.path.exists(name):
            os.unlink(name)

def alert_key(report):
    return (report["status"], tuple(sorted((name, check["status"], check.get("reason", "")) for name, check in report.get("checks", {}).items() if check["status"] != "healthy")))

def previous_report(directory):
    try:
        path = directory / "latest.json"
        if path.is_symlink():
            return None
        with path.open() as stream:
            return json.load(stream)
    except (OSError, ValueError):
        return None

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("backup-root", "cert", "report-dir"):
        parser.add_argument("--"+name, required=True, type=Path)
    parser.add_argument("--project", required=True)
    args = parser.parse_args()
    try:
        report = snapshot(args.project, args.backup_root, args.cert)
        report["checked_utc"] = dt.datetime.now(dt.timezone.utc).isoformat()
        previous = previous_report(args.report_dir)
        try:
            changed = previous is None or alert_key(previous) != alert_key(report)
        except (KeyError, TypeError, AttributeError):
            changed = True
        publish(args.report_dir, report)
        if changed:
            print("NoB monitoring:", report["status"])
        return LEVEL[report["status"]]
    except Exception:
        print("NoB monitoring: critical (runner failed)")
        return 2

if __name__ == "__main__":
    raise SystemExit(main())
