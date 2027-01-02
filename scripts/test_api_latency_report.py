import json
import unittest
from api_latency_report import report


class LatencyReportTests(unittest.TestCase):
    def test_nearest_rank_and_unmatched_lines(self):
        rows = ["not json", "prefix {broken", json.dumps({"event": "debug"})]
        rows += ["backend | INFO: " + json.dumps({"event": "http_request", "method": "GET",
                  "route": "/tours", "duration_ms": n, "status": 500 if n == 20 else 200})
                 for n in range(1, 21)]
        rows += [json.dumps({"event": "http_request", "method": "GET", "route": "/health",
                            "duration_ms": 1, "status": 200})]
        self.assertEqual(report(rows), [{"route": "GET /tours", "count": 20, "server_errors": 1,
                                         "p50_ms": 10.0, "p95_ms": 19.0}])


if __name__ == "__main__":
    unittest.main()
