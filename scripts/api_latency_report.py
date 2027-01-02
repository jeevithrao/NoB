"""Summarize structured API request-start latency logs from stdin (bounded time window)."""
import argparse
from collections import defaultdict
import json
import math
import sys


def report(lines):
    groups = defaultdict(list)
    failures = defaultdict(int)
    for line in lines:
        # Docker/uvicorn may prefix the JSON with a service name or timestamp.
        start = line.find("{")
        if start < 0:
            continue
        try:
            row = json.loads(line[start:])
            if row.get("event") != "http_request":
                continue
            route = row["method"] + " " + row["route"]
            duration = float(row["duration_ms"])
            status = int(row["status"])
            if not math.isfinite(duration) or duration < 0:
                continue
        except (KeyError, ValueError, TypeError, AttributeError):
            continue
        if row["route"] in ("/health", "/health/ready"):
            continue
        groups[route].append(duration)
        failures[route] += int(status >= 500)
    result = []
    for route, values in sorted(groups.items()):
        values.sort()
        result.append({
            "route": route, "count": len(values), "server_errors": failures[route],
            "p50_ms": values[max(0, math.ceil(len(values) * .50) - 1)],
            "p95_ms": values[max(0, math.ceil(len(values) * .95) - 1)],
        })
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--warn-ms", type=float, default=500)
    opts = parser.parse_args()
    rows = report(sys.stdin)
    print(json.dumps({"routes": rows, "above_threshold": [
        r["route"] for r in rows if r["p95_ms"] > opts.warn_ms
    ]}, indent=2))


if __name__ == "__main__":
    main()
