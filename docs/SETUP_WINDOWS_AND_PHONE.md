# Run NoB on Windows and on a phone (tested 8 Dec 2026)

Everything needed from a clean machine to the app working on a real phone. Commands are PowerShell.

## 0. Install once
- Git, Node 18+ (LTS), **Python 3.12** (not 3.13: some packages have no wheels), PostgreSQL 16.
- In the Postgres installer, **untick Stack Builder** at the end (nothing from it is needed).
- Cloudflare tunnel tool: `winget install --id Cloudflare.cloudflared` (reopen PowerShell afterwards).
- If `psql` is "not recognized", call it by full path: `& "C:\Program Files\PostgreSQL\16\bin\psql.exe"` (or add that folder to PATH).

## 1. Get the code
```
git clone https://github.com/jeevithrao/NoB.git
cd NoB
python -m venv venv          # use py -3.12 -m venv venv if python is 3.13
venv\Scripts\Activate.ps1
pip install -r backend\requirements.txt
cd frontend; npm install; cd ..
```

## 2. Database
Several Postgres versions can be installed at once and fight over port 5432. Check: `Get-Service *postgres*` and `Get-NetTCPConnection -State Listen -LocalPort 5432,5433`. Use one version. Find its port: `Select-String -Path "C:\Program Files\PostgreSQL\16\data\postgresql.conf" -Pattern "^\s*port"` (in our case 16 used **5433**).

Create the role and databases (as the `postgres` superuser, using that port):
```
& "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U postgres -h 127.0.0.1 -p 5433
```
```sql
CREATE ROLE nob_user LOGIN PASSWORD 'your-local-password';
CREATE DATABASE nob_dev OWNER nob_user;
CREATE DATABASE nob_test OWNER nob_user;   -- tests only; wiped on every run
\q
```
If the SQL Shell (psql) launcher asks Server/Database/Port/Username, press Enter for the defaults, then type the commands at the `postgres=#` prompt (not at the launcher prompts).

## 3. Backend settings: `backend\.env` (copy from `.env.example`)
```
DATABASE_URL=postgresql+asyncpg://nob_user:your-local-password@127.0.0.1:5433/nob_dev
DATABASE_URL_SYNC=postgresql://nob_user:your-local-password@127.0.0.1:5433/nob_dev
SECRET_KEY=<long random value>
ADMIN_PASSWORD=<strong password>
MOCK_PAYMENTS=true
EXPOSE_DEV_OTP=true
ALLOWED_ORIGINS=http://localhost:5173
```
Use `127.0.0.1`, not `localhost` (avoids IPv6 surprises). Special characters in the password must be URL-encoded (`@` = `%40`). The file must be named `.env` (not `.env.txt`). Real environment variables override `.env`: `echo $env:DATABASE_URL` should print nothing.

## 4. Start the backend (terminal 1)
```
cd backend
alembic upgrade head                 # migrations 0001..0012
python -m app.seed                   # demo walks + admin user (ADMIN_EMAIL / ADMIN_PASSWORD)
python -m app.generate_audio         # placeholder narration audio
uvicorn app.main:app --reload --port 8000
```
Check: http://127.0.0.1:8000/health/ready and http://127.0.0.1:8000/docs (docs exist only in development).

## 5. Start the frontend (terminal 2)
`frontend\.env`: `VITE_API_URL=http://localhost:8000`
```
cd frontend
npm run dev                          # http://localhost:5173 (use "localhost", not 127.0.0.1)
```
Done when you can sign up, accept consent, buy a walk (mock payment), walk it and finish it. The sign-in code shows in the backend terminal while `EXPOSE_DEV_OTP=true`.

## 6. On a real phone (two HTTPS tunnels)
GPS, install and offline mode need HTTPS. Four windows:
1. **A**: backend running (step 4).
2. **B**: `cloudflared tunnel --url http://localhost:8000` -> copy the API address `https://<api>.trycloudflare.com`.
3. Put it in `frontend\.env`: `VITE_API_URL=https://<api>.trycloudflare.com` (no trailing slash). The address is **baked in at build time**, so rebuild: `npm run build`.
4. **C**: `npm run preview -- --host --port 4173` (in `frontend`).
5. **D**: `cloudflared tunnel --url http://localhost:4173` -> copy the frontend address `https://<web>.trycloudflare.com`. This is the one you open on the phone.
6. `backend\.env`: `ALLOWED_ORIGINS=http://localhost:5173,https://<web>.trycloudflare.com`, then restart uvicorn.
7. `frontend\vite.config.js` must allow the tunnel host names, or Vite answers "Blocked request. This host is not allowed":
   ```js
   export default defineConfig({
     preview: { allowedHosts: ['.trycloudflare.com'] },
     server:  { allowedHosts: ['.trycloudflare.com'] },
     plugins: [ ...
   ```
8. Open the frontend address on the phone (Incognito the first time; the service worker caches old builds). Android Chrome: menu -> Install app. iPhone Safari: Share -> Add to Home Screen.

Tunnel addresses change every time a tunnel restarts: then repeat steps 3 (rebuild) and 6 (restart uvicorn).

### Troubleshooting map
| Symptom | Cause | Fix |
|---|---|---|
| `password authentication failed` / `connection refused` on 5432 | wrong role, or another Postgres version owns 5432 | steps 2-3; check port and `.env` |
| Console: CORS blocked, requests go to `localhost:8000` | old build with the wrong API address | set `VITE_API_URL`, `npm run build`, restart preview, clear phone cache |
| CORS blocked, requests go to the tunnel | frontend address missing in `ALLOWED_ORIGINS` | add it, restart uvicorn |
| "Blocked request. This host is not allowed" | Vite host check | `allowedHosts` (step 7) |
| App shows "Can't reach the server" at `<web>/health/ready` | that path is the app, not the API | test the API address from window B instead |
| Phone cannot open `trycloudflare.com` | network or private DNS blocks it | switch Wi-Fi/mobile data, disable Private DNS/VPN, or try ngrok |

## 7. Tests
`cd backend; pytest -q` (310 tests, about 3 minutes; needs `nob_test`; set `TEST_DATABASE_URL` and `TEST_DATABASE_URL_SYNC` if not on port 5432). Browser tests: `frontend\e2e\*.py` (`pip install playwright`).
