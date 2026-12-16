# Footnotes authentication: phone testing

The welcome and discovery pages remain publicly accessible. Registration now
requests a registration-only code, then verifies it on the server before
creating a password account or issuing a session. Existing password login,
email-code login, password recovery, and consent gates remain available.
Verified Gmail and Google Workspace accounts can continue with Google; other
Google mailboxes should use the email-code flow. The admin studio keeps its
separate credentials.

## Local end-to-end testing (disposable development database)

Run the latest backend **and** frontend on the feature branch. The frontend
must be in live API mode, not the prototype. The Vite proxy (or local gateway)
must forward the new POST /api/auth/request-signup-otp endpoint along with the
existing authentication routes. Keep API and media URLs relative to the app's
origin for phone use. Do not expose Admin Studio, the database, development
docs, secrets, or an unrestricted backend via a public tunnel.

Use EMAIL_BACKEND=console and EXPOSE_DEV_OTP=false for the first private local
test; the code is printed to the backend console. The signup request must not
contain an OTP in its response. EXPOSE_DEV_OTP=true is for **isolated automated
tests only**; never run a public tunnel with it enabled.

## Deliver actual email to your test inbox

For a temporary SMTP-based development phone test, set these in the backend's
local, git-ignored environment file. Restart/recreate the backend after updating.
Use a dedicated sender mailbox, not your personal password. If using Gmail,
enable two-step verification and generate an App Password for this local
sender account. Never paste it into the chat or commit it to Git.

```dotenv
EMAIL_BACKEND=smtp
EXPOSE_DEV_OTP=false
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USE_TLS=true
SMTP_USERNAME=YOUR_TEST_SENDER_EMAIL
SMTP_PASSWORD=YOUR_APP_PASSWORD
EMAIL_FROM=Footnotes of Bangalore <YOUR_TEST_SENDER_EMAIL>
SMTP_TEST_RECIPIENTS=YOUR_TEST_RECIPIENT_EMAIL
```

The optional development-only recipient allowlist prevents the test instance
from sending to arbitrary inboxes. Incoming requests are still subject to
rate limits. Keep this restriction enabled for an internet-accessible
development test. Do not use a personal or real-user database. This is not
a production mail service; configure a verified sender and managed email
provider for the beta environment.

## Google Identity Services

Create a Web application OAuth client, register the exact frontend origins
(including the stable HTTPS beta origin, or localhost for local development),
and put the same client ID in the backend GOOGLE_CLIENT_ID and frontend
VITE_GOOGLE_CLIENT_ID. Restart both services. A changing Quick Tunnel URL must
be registered anew; prefer a stable approved test domain for Google testing.
The web client ID is public, but no OAuth client secret belongs in a browser.
No second Footnotes OTP is required for a Google-authoritative verified
mailbox. A separate Google account linking system based on Google's stable
subject ID is a future improvement; the current app identifies accounts by
email.

## Acceptance checklist

- Open the app, browse without signing in: no app-level OTP.
- Sign up with an email: invalid fields and unaccepted terms are rejected.
- Press Send verification code: a mail arrives, but no account/session yet.
- Enter an incorrect code: no access. Enter the correct code: account and
  session are created. Resend invalidates the old code; codes expire and have
  attempt/request limits. Changing email requires a new code.
- Sign in with the password, sign in with an email OTP, and reset a password.
- Google sign-in succeeds with the configured provider, and unauthorized
  Google/OTP requests cannot issue admin sessions.
- Stop the temporary tunnel after testing. Do not merge to main until the
  feature branch's checks and the live phone test pass.

## Windows phone test with the included disposable SMTP profile

On your laptop, open PowerShell at the repository root on this feature branch.
Start Docker Desktop. In one PowerShell session, enter the following commands
one at a time (answer the prompts with values only). Use a dedicated test
sender with Gmail SMTP app password access. Both test sender and recipient may
be the same test mailbox.

```powershell
$env:NOB_PHONE_SECRET = (New-Guid).ToString() + (New-Guid).ToString()
$env:NOB_SMTP_USER = Read-Host "Sender Gmail address"
$env:NOB_TEST_EMAIL = Read-Host "Allowed recipient email"
$pw = Read-Host "SMTP app password" -AsSecureString
$env:NOB_SMTP_PASSWORD = [System.Net.NetworkCredential]::new("", $pw).Password.Replace(" ", "")
docker compose -p footnotes-auth-phone -f compose.foundation.yml -f compose.phone-auth.yml up -d --build --wait
docker compose -p footnotes-auth-phone -f compose.foundation.yml -f compose.phone-auth.yml exec -T backend python -m app.seed
Invoke-RestMethod http://127.0.0.1:18000/health/ready
cd frontend
$env:VITE_API_URL = "/api"
npm.cmd ci
npm.cmd run build
npm.cmd exec -- vite preview --config vite.phone-auth.config.js
```

Leave the first terminal running. Open a second PowerShell and first visit
http://localhost:5173 in your laptop's browser. Once the site loads, run:

```powershell
cloudflared tunnel --url http://127.0.0.1:5173 --http-host-header localhost
```

There is no Cloudflare allowed-mail flag. Use the temporary HTTPS URL on the
phone and test with your allowed test mailbox. The preview proxy forwards only
walker API/media routes; it does not expose Admin Studio, API docs or the DB.
Anyone with the temporary URL can open the test website: do not share it,
add real data, or leave it running unattended. Use mock payments only.
If port 5173 is occupied, stop the earlier frontend, rather than letting
Vite silently choose another port. Stop both tunnel and preview with Ctrl+C.
From the repository root in the original PowerShell session, shut down the
disposable containers using the same compose options with `down`, then clear
the SMTP password from that shell (`Remove-Item Env:NOB_SMTP_PASSWORD`).
The test database is temporary; never upload final narration to this profile.
