# Local monitoring scheduling candidate

Linux only. Use an existing authorized staging operator with Docker access; Docker access is effectively privileged. Do not grant new privileges for this timer. No paid services or automatic backup downtime.

Run the unit tests on Linux before installing anything:
```sh
python3 scripts/test_staging_monitor.py
python3 scripts/test_staging_monitor_schedule.py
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

Local journal records one sanitized status per run; exit 2 marks the service failed, exit 1 is a degraded report but not a systemd failure. Inspect latest.json and its checked_utc timestamp. A missing or stale report is itself an operator incident. No external notification delivery, deduplication or history is implemented yet. Full backup checksum verification every 15 minutes may be too expensive; measure on representative data and increase interval if needed. Timer does not overlap its own running service. A timeout or runner failure may leave an old report, so check timestamp.

Backups remain manual maintenance-window operations under CP5.3a. Set a daily operator reminder, coordinate downtime, verify the archive, restart and verify services. Do not automate stopping services or deleting backups without separate approval. No host installation has been performed.
