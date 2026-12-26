# Local monitoring scheduling candidate

Linux only. Use an existing authorized staging operator with Docker access; Docker access is effectively privileged. Do not grant new privileges for this timer. No paid services or automatic backup downtime.

Run the unit tests on Linux before installing anything:
```sh
python3 scripts/test_staging_monitor.py
python3 scripts/test_staging_monitor_schedule.py
python3 scripts/test_staging_monitor_watchdog.py
```

Example user systemd service (replace all absolute paths; environment file must contain existing Compose configuration, be private, and use systemd EnvironmentFile syntax):
```ini
[Unit]
Description=NoB local staging monitoring

[Service]
Type=oneshot
WorkingDirectory=/absolute/path/NoB
EnvironmentFile=/absolute/private/compose.env
ExecStart=/usr/bin/python3 /absolute/path/NoB/scripts/staging_monitor_schedule.py --project nob-staging --backup-root /absolute/private/backups --cert /absolute/private/certs/cert.pem --report-dir /absolute/private/reports
TimeoutStartSec=300
SuccessExitStatus=1
UMask=0077
```

Example timer:
```ini
[Unit]
Description=NoB periodic local monitoring

[Timer]
OnCalendar=*:0/15
Persistent=true
Unit=nob-monitor.service

[Install]
WantedBy=timers.target
```

After operator review, save as nob-monitor.service and nob-monitor.timer under ~/.config/systemd/user. Run systemctl --user daemon-reload, then systemctl --user start nob-monitor.service and inspect journalctl --user -u nob-monitor.service. Enable the timer only after successful live verification using systemctl --user enable --now nob-monitor.timer. Disable with systemctl --user disable --now nob-monitor.timer. User manager availability after logout depends on host configuration; no linger or privilege changes are authorized here.

Local journal records one sanitized status per run; exit 2 marks the service failed, exit 1 is a degraded report but not a systemd failure. Inspect latest.json and its checked_utc timestamp. A missing or stale report is itself an operator incident. The monitor suppresses unchanged console alerts using the previous report; systemd failure messages are not suppressed. No external notification delivery or history is implemented. Full backup checksum verification every 15 minutes may be too expensive; measure on representative data and increase interval if needed. Timer does not overlap its own running service. A timeout or runner failure may leave an old report, so check timestamp.

Backups remain manual maintenance-window operations under CP5.3a. Set a daily operator reminder, coordinate downtime, verify the archive, restart and verify services. Do not automate stopping services or deleting backups without separate approval. No host installation has been performed.

## Independent watchdog

Example ~/.config/systemd/user/nob-watchdog.service:
```ini
[Unit]
Description=NoB monitoring report watchdog

[Service]
Type=oneshot
ExecStart=/usr/bin/python3 /absolute/path/NoB/scripts/staging_monitor_watchdog.py --report-dir /absolute/private/reports --max-age 45
SuccessExitStatus=1
TimeoutStartSec=30
UMask=0077
```

Example nob-watchdog.timer:
```ini
[Unit]
Description=NoB watchdog timer

[Timer]
OnCalendar=*:5/15
Persistent=true
Unit=nob-watchdog.service

[Install]
WantedBy=timers.target
```

After the monitoring service has published a fresh report, reload the user manager, start nob-watchdog.service manually and inspect its journal. Enable nob-watchdog.timer only after verifying its exit status. The watchdog checks every 15 minutes, offset five minutes from the monitor. It cannot detect total host outages and does not suppress repeated watchdog failures.

## Acceptance gates

Run all three test scripts on Linux (permission tests are skipped on non-POSIX systems). Verify live healthy service checks, report publication and freshness, timer activation and journal output. Test stale and missing reports using a separate temporary report directory rather than altering live reports. Record evidence before declaring operational acceptance. No host installation or external notification setup is implied by this documentation.

## API latency diagnostic

Each scheduled snapshot also reads the latest 15 minutes of backend structured logs (at most 2,000 lines). Routes with at least 20 observed requests trigger degraded status at p95 >= 500 ms or critical at >= 2,000 ms. Health endpoints are excluded. Idle or low-volume routes are explicitly marked insufficient samples; a truncated window is degraded even if the retained samples are fast. This measures response-start latency, not full streaming completion. Reports remain operator-local. The thresholds are provisional until representative load is measured.
