import tempfile
import json
import unittest
from pathlib import Path
from unittest.mock import patch
import staging_monitor as monitor

class MonitorTests(unittest.TestCase):
    def test_thresholds(self):
        for value, expected in [(0,"healthy"),(79.9,"healthy"),(80,"degraded"),(89.9,"degraded"),(90,"critical"),(100,"critical")]:
            self.assertEqual(monitor.usage(value), expected)
        for value in [-1,101,float("nan")]:
            with self.assertRaises(ValueError):
                monitor.usage(value)

    def test_missing_backup(self):
        with tempfile.TemporaryDirectory() as root:
            self.assertEqual(monitor.backup_status(Path(root),"nob-staging")["reason"],"backup_missing")

    def test_failed_checks_are_sanitized(self):
        with tempfile.TemporaryDirectory() as root, patch.object(monitor,"run",side_effect=RuntimeError("private secret")), patch.object(monitor.urllib.request,"build_opener",side_effect=RuntimeError("private secret")):
            report=monitor.snapshot("nob-staging",Path(root),Path(root)/"missing.pem")
            self.assertEqual(report["status"],"critical")
            self.assertEqual(report["checks"]["database_query"]["reason"],"check_failed")
            self.assertNotIn("private secret",str(report))

    def test_latency_thresholds_and_health_exclusion(self):
        def logs(count, ms, route="/tours"):
            return "\n".join("backend | " + json.dumps({"event": "http_request",
                "method": "GET", "route": route, "duration_ms": ms, "status": 200}) for _ in range(count))
        self.assertEqual(monitor.latency_status(logs(19, 3000))["reason"], "insufficient_samples")
        self.assertEqual(monitor.latency_status(logs(20, 499))["status"], "healthy")
        self.assertEqual(monitor.latency_status(logs(20, 500))["status"], "degraded")
        self.assertEqual(monitor.latency_status(logs(20, 2000))["status"], "critical")
        self.assertEqual(monitor.latency_status(logs(20, 3000, "/health"))["routes"], [])
        sample = monitor.latency_status(logs(monitor.LATENCY_MAX_LINES + 1, 10))
        self.assertTrue(sample["sample_truncated"])
        self.assertEqual(sample["status"], "degraded")
        self.assertEqual(sample["routes"][0]["count"], monitor.LATENCY_MAX_LINES)

    def test_invalid_project(self):
        with self.assertRaises(ValueError):
            monitor.snapshot("production",Path("/tmp"),Path("/tmp/cert"))

if __name__ == "__main__":
    unittest.main()
