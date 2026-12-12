import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from staging_monitor_schedule import publish, alert_key

@unittest.skipUnless(os.name == "posix", "Linux operator filesystem required")
class ReportTests(unittest.TestCase):
    def test_publish_and_replace(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)/"reports"
            publish(root, {"status":"healthy"})
            publish(root, {"status":"critical"})
            self.assertEqual(json.loads((root/"latest.json").read_text()), {"status":"critical"})
            self.assertEqual((root/"latest.json").stat().st_mode & 0o777, 0o600)
            self.assertEqual(list(root.iterdir()), [root/"latest.json"])

    def test_public_directory_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)/"reports"
            root.mkdir()
            root.chmod(0o755)
            with self.assertRaises(ValueError):
                publish(root, {})

    def test_failed_replace_preserves_previous(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)/"reports"
            publish(root, {"status":"healthy"})
            with patch("staging_monitor_schedule.os.replace", side_effect=OSError):
                with self.assertRaises(OSError):
                    publish(root, {"status":"critical"})
            self.assertEqual(json.loads((root/"latest.json").read_text())["status"], "healthy")
            self.assertEqual(len(list(root.iterdir())), 1)

class AlertTests(unittest.TestCase):
    def test_unchanged_measurements(self):
        a = {"status":"degraded","checks":{"disk":{"status":"degraded","percent":81}}}
        b = {"status":"degraded","checks":{"disk":{"status":"degraded","percent":85}}}
        self.assertEqual(alert_key(a), alert_key(b))
        b["checks"]["disk"]["status"] = "critical"
        b["status"] = "critical"
        self.assertNotEqual(alert_key(a), alert_key(b))

    def test_recovery_and_changed_check(self):
        a = {"status":"critical","checks":{"db":{"status":"critical"}}}
        b = {"status":"critical","checks":{"gateway":{"status":"critical"}}}
        self.assertNotEqual(alert_key(a), alert_key(b))
        self.assertNotEqual(alert_key(a), alert_key({"status":"healthy"}))

if __name__ == "__main__":
    unittest.main()
