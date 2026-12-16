# Temporary basic-login preview

The verified-email authentication work remains in its separate draft PR.
This preview starts from the integrated beta candidate. It enables normal
email/password signup and login; guest browsing, refresh/logout and mock
payments remain available. OTP sign-in, OTP recovery and Google sign-in are
disabled in both the UI and API by the development-only preview settings.
The backend refuses to enable this setting in staging/production, with real
payments, or with development OTP echo. The normal beta configuration remains
unchanged.

## Local Windows test

Open Docker Desktop. In PowerShell at the repository root, with all older
preview servers stopped, run these commands. Choose a unique new test project
name rather than touching real or existing content containers.

```powershell
$env:NOB_PHONE_SECRET = (New-Guid).ToString() + (New-Guid).ToString()
docker compose -p footnotes-password-test -f compose.foundation.yml -f compose.password-preview.yml up -d --build --wait
docker compose -p footnotes-password-test -f compose.foundation.yml -f compose.password-preview.yml exec -T backend python -m app.seed_beta
docker compose -p footnotes-password-test -f compose.foundation.yml -f compose.password-preview.yml exec -T backend python -m app.seed_password_preview
Invoke-RestMethod http://127.0.0.1:18000/health/ready
cd frontend
$env:VITE_API_URL = "/api"
$env:VITE_PASSWORD_ONLY_AUTH = "true"
npm.cmd ci
npm.cmd run build
npm.cmd exec -- vite preview --config vite.password-preview.config.js
```

Open http://localhost:5173 and test registration and password login. All content
and accounts belong to a disposable development database, not an existing
catalogue; the explicitly guarded demo initializer fills the empty Malleshwaram (free)
and Basavanagudi (mock-paid) placeholders with sample stops and audible WAV
tones. RT Nagar remains coming soon. No actual payment is taken. Locations
and audio are dummy content; never use them for real navigation or upload
final recordings to this temporary database.

If the backend is already running, pull the updated branch and use
`docker cp backend/app/seed_password_preview.py footnotes-password-test-backend-1:/app/app/seed_password_preview.py`
followed by `docker exec footnotes-password-test-backend-1 python -m app.seed_password_preview`.
This does not restart the database or change the signing key.

For a temporary phone check, first ensure the laptop page works, then run in
a separate PowerShell window:

```powershell
cloudflared tunnel --url http://127.0.0.1:5173 --http-host-header localhost
```

Do not use the Cloudflare allowed-mail flag. The URL opens the app without an
entry PIN. The built frontend's preview proxy exposes only walker API/media
routes, never Admin Studio or API docs. The development backend is loopback-only.
Use a made-up test email and unique test password, not real user credentials.
Do not share the tunnel or leave it running unattended. Stop preview and tunnel
with Ctrl+C. Stop this disposable Compose project from the repository root
when finished using the same options with `down`; do not delete or reset any
other project or DB.
