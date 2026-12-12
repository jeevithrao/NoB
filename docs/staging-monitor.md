# Local staging monitoring (CP5.3b candidate)

Run on the Linux Docker host with the existing staging Compose environment configured. Use the exact staging project, a dedicated private backup directory for that project, and the trusted staging TLS certificate. Both staging hostnames must resolve to loopback.

```sh
python scripts/test_staging_monitor.py
python scripts/staging_monitor.py --project nob-staging --backup-root "$HOME/nob-private-backups" --cert "$NOB_CERT_DIR/cert.pem"
```

JSON output contains check status and numeric measurements, not raw log lines or exception messages. Exit codes: 0 healthy, 1 degraded, 2 critical. Investigate critical results immediately; never automatically restart or restore from this report.

Memory and disk thresholds are 80/90 percent; database roundtrip 500/2000 ms includes Docker exec overhead; backup age 24/48 hours. Missing or invalid backups are critical. Integrity verification reads the latest archive in full and may be expensive. Keep the backup directory dedicated to one project. Host root and backup filesystems are measured, not every Docker volume. Error counts are heuristic matches in at most 200 recent lines per service, not comprehensive error tracking. HTTPS probes check status and certificate, not application functionality. Maintenance downtime will appear critical. No external notification or scheduler is installed. A host outage cannot be detected by a monitor running on that same host.

For a degraded or critical result, inspect the affected service locally using authorized operator access, review resource pressure, and verify backup availability before considering recovery. Never share raw logs or backup contents. Do not expose monitoring output publicly.

Candidate status: automated unit tests are present; CI integration and live validation remain pending. No production deployment or paid resources.
