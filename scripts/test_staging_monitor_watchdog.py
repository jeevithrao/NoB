import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path
from staging_monitor_watchdog import assess

class WatchdogTests(unittest.TestCase):
    def test_freshness(self):
        now = dt.datetime(2026,1,1,tzinfo=dt.timezone.utc)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/"latest.json"
            for age, status, expected in [(0,"healthy","healthy"),(45,"degraded","degraded"),(46,"healthy","critical"),(-1,"healthy","critical"),(1,"critical","critical")]:
                path.write_text(json.dumps({"checked_utc":(now-dt.timedelta(minutes=age)).isoformat(),"status":status}))
                self.assertEqual(assess(path,45,now)[0],expected)

    def test_invalid(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/"latest.json"
            self.assertEqual(assess(path)[0],"critical")
            for content in ["not json","{}",'{"checked_utc":"2026-01-01","status":"healthy"}']:
                path.write_text(content)
                self.assertEqual(assess(path)[1],"missing_or_invalid_report")

if __name__ == "__main__":
    unittest.main()
