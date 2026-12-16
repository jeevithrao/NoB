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
catalogue; the three approved walk placeholders are initialized as drafts/coming
soon. Never upload the final recordings to this temporary database. To test a
purchase/route, publish a controlled, explicitly disposable test walk through
the locally served Admin Studio only. No actual payment is taken.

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
