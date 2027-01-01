# Temporary colleague preview (no entry PIN)
 
This is a test copy on your Windows laptop, not a production deployment.
Open Docker Desktop and make sure the original `footnotes_local_db` and
`footnotes_local_backend` containers are healthy. Open the NoB-ui checkout,
update the feature branch, then run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-colleague-preview.ps1
```

The script exports the published Basavanagudi catalogue, its active stops,
saved route, referenced narrations and curator reference images, plus already
public coming-soon listings. It does not copy account, booking, session, audit,
OTP, or user quest-photo tables; the source database transaction is read-only.
A separate disposable PostgreSQL database, media volume and random signing keys
are created. The script refuses to import over any existing demo records.
Mock payments mean no charge. Actual email and Google/OTP login are not supported
on the test link; use a new made-up test email and unique test password.

When the built customer app starts, open http://127.0.0.1:5175 and test a
walk before sharing. In another PowerShell window:

```powershell
cloudflared tunnel --url http://127.0.0.1:5175 --http-host-header localhost
```

Copy the printed HTTPS URL. Anyone with it can access the demo; send only to
intended colleagues, use non-personal test data, and do not leave it running
unattended. The proxy denies Admin Studio API, docs, OTP and local draft
rehearsal, and does not expose the original backend. Signed media is proxied
through the same public origin. Do not tunnel port 8000, 18001 or 4174.

Stop the tunnel first (Ctrl+C), then stop the colleague-preview script (Ctrl+C).
Its finally block removes only that named disposable project and temporary
files. Do not run global Docker prune or remove the original containers/volumes.
The temporary URL, demo accounts and progress are not durable.
