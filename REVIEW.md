# NoB — CP0 + CP1.1 review candidate

Prepared for review only. No GitHub branch, commit, pull request, merge, deployment, or production account was touched. Existing walker source, local Vite configuration, backend files, dependency lockfile, legal features and legacy clients are unchanged.

## What to review

- `admin/`: separate read-only admin application using the current NoB cream/brown/rust tokens. Native browser ES modules, HTML and CSS are intentional for this initial slice to avoid introducing unverified npm dependencies. React/TypeScript remains an option for later editors; no new dependency/toolchain commitment is made for this candidate.
- The login calls `/auth/login`, checks returned role, and probes `/admin/tours` before accepting the access token. Access token stays in a closure, refresh token is discarded, no browser storage. Reload clears local access; expired or forbidden responses clear state. Existing `/auth/logout` is used with an explicit warning if server logout cannot be confirmed. Login/logout modify auth session state; all content operations are read-only.
- **Important:** the existing backend login endpoint issues sessions for all account roles before the admin UI can reject a non-admin. The backend protects all `/admin/*` routes, but this is not yet a true admin-only server-side login. Non-admin attempts against a real backend could invalidate existing walker sessions. Use dedicated disposable admin credentials only. A dedicated admin-only login endpoint, real integration tests, session separation assessment and MFA/Access are required before production. No production deployment intended.
- Walks list with page-local search and live/draft filter, prices in rupees, version, active stop count, server-reported publishing blockers on individual walk detail, active/archived stops and audio attachment status, saved route point count. Totals explicitly refer to the current API page, not the whole catalogue. No editor or publishing action exists yet.
- Read-only purchases and audit logs with pagination; no refund, reset, data export or account-modification actions.
- `.github/workflows/frontend-ci.yml`: proposed frontend production build, browser suites, npm audit gate, backend regression/migrations and Docker smoke jobs. Existing workflow untouched. New workflow is not run yet.
- `scripts/ci-browser.sh`: separate local CI services; now checks both database URLs, checks occupied ports, checks process liveness, and includes a live admin smoke test. Requires disposable CI credentials, not existing dev services.
- `compose.foundation.yml`: local-only ephemeral backend and PostgreSQL smoke environment. Does not replace existing Compose or production Nginx.
- `scripts/audit_gate.py`, `tests/test_audit_gate.py`: fail-closed security audit validation. Actual npm audit and dependency upgrades still pending.

## Approval and safe application

Do not extract over the existing repository without reviewing file collisions. No root README or existing source file is included in the candidate. On approval, create a separate feature branch from current main, inspect the exact files and stage only the new reviewed paths. Never stage or discard the user's local `frontend/vite.config.js` change. If a target path already exists, compare instead of overwriting. Do not merge until CI and live backend tests pass. Do not use production credentials.

## Local testing (only after approved and applied)

Open Docker Desktop and ensure `docker info` succeeds. The missing host psql executable is unnecessary for Docker. The dependency-free admin unit suite uses installed Node:

```powershell
npm test --prefix admin
```

For the browser suite, in a Python 3.12 environment with Playwright installed:

```powershell
python -m pip install playwright
python -m playwright install chromium
python admin/tests/browser_test.py
python admin/tests/inline_browser_test.py
```

To run the admin UI locally with a disposable backend running at `http://localhost:8000`, allow `http://localhost:4174` in that backend's CORS origins, preserving other origins. Do not edit real production configuration. Serve only the admin directory:

```powershell
python -m http.server 4174 --bind 127.0.0.1 --directory admin
```

Open `http://localhost:4174/`. Use a dedicated admin on a disposable test database. On non-local hosts the public config requires HTTPS and assumes a same-origin `/api/` reverse proxy; production routing/security headers are not implemented yet.

## Exit criteria still pending

- Actual GitHub Actions execution, fresh npm audit and compatible dependency upgrades, real walker build, backend migrations and regression tests, Docker startup, HTTP/browser integration and full payment/GPS/offline tests.
- Dedicated admin-only server authentication and complete admin edit/reorder/archive/restore/audio/GPX/publish flow. New admin UI does not implement these yet.
- Physical iPhone and Android GPS tests, real content, hosting, legal requirements. The previous walker design concepts are unchanged; this candidate only adds subtle atmospheric styling to the admin login screen.
