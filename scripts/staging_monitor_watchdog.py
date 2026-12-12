"""Read-only local watchdog; run independently of the monitoring timer."""
import argparse
import datetime as dt
import json
from pathlib import Path

def assess(path, max_age=45, now=None):
    try:
        now = now or dt.datetime.now(dt.timezone.utc)
        if path.is_symlink() or not path.is_file():
            raise ValueError("invalid report")
        with path.open() as stream:
            report = json.load(stream)
        stamp = dt.datetime.fromisoformat(report["checked_utc"])
        age = (now - stamp).total_seconds()/60
        if not 0 <= age <= max_age:
            return "critical", "stale_or_future_report"
        status = report["status"]
        if status not in ("healthy", "degraded", "critical"):
            raise ValueError("invalid status")
        return status, "fresh_report"
    except Exception:
        return "critical", "missing_or_invalid_report"

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report-dir", type=Path, required=True)
    parser.add_argument("--max-age", type=int, default=45)
    args = parser.parse_args()
    if args.max_age <= 0:
        parser.error("max-age must be positive")
    status, reason = assess(args.report_dir/"latest.json", args.max_age)
    print(json.dumps({"status":status,"reason":reason}))
    return {"healthy":0,"degraded":1,"critical":2}[status]

if __name__ == "__main__":
    raise SystemExit(main())
