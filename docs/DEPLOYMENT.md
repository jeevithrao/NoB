# Deployment (staging)

Status: configuration written; **not run end to end** (no Docker daemon in the build environment). Do a first deploy on a throwaway server and fix what it finds.

## What runs
`docker-compose.yml`: `db` (Postgres 16, private), `backend` (FastAPI; applies migrations on start), `nginx` (80/443, TLS, rate limit, serves `/media/`).

## Before the first start
1. DNS for your domain points at the server.
2. Root `.env` (copy `.env.example`): set `DB_PASSWORD` (compose refuses to start without it).
3. `backend/.env` (copy `backend/.env.example`) with staging values:
   - `ENVIRONMENT=staging`, `DEBUG=false`
   - `SECRET_KEY`: new random value (`python -c "import secrets; print(secrets.token_urlsafe(48))"`). Never reuse a dev key.
   - `MEDIA_SIGNING_KEY`: a different random value.
   - `MOCK_PAYMENTS=false` with `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (test-mode keys are fine for staging).
   - `EMAIL_BACKEND=smtp` with `SMTP_*`, `EXPOSE_DEV_OTP=false`.
   - `ADMIN_PASSWORD`: strong; `ALLOWED_ORIGINS`: your real frontend origin(s) only; `BASE_URL`: the public https URL.
4. TLS certificate: put `cert.pem` and `key.pem` in `./certs` (or set `CERT_DIR`). Let's Encrypt via certbot works; the ACME path is already routed.

   - `TERMS_VERSION`, `PRIVACY_VERSION`: bump when the legal text changes materially; every user is asked to accept again.
   - `TRUSTED_PROXY_HOPS`: `1` with nginx only; `2` if Cloudflare (or a cloud load balancer) sits in front of nginx. A wrong value makes all visitors share one rate-limit bucket (too low) or trusts forged headers (too high).

The app refuses to boot in staging/production if it detects unsafe settings (weak secret, mock payments, dev OTP, console email, debug on).

## Start
```
docker compose up -d --build
docker compose logs -f backend      # migrations run first
curl -k https://localhost/health         # liveness
curl -k https://localhost/health/ready   # readiness: 503 if the database is down. Point uptime monitoring here.
docker compose exec backend python -m app.seed   # demo data, staging only
```
Razorpay webhook URL: `https://<domain>/webhooks/payment`.

## Admin area security
- Every `/admin` route sits behind a router-level admin check (role read from the database each request), is rate limited per admin, and is audited (`GET /admin/audit`).
- nginx gives `/admin/` its own rate zone and a 30 MB body limit (everything else stays 2 MB); the app caps one MP3 at `MAX_AUDIO_UPLOAD_BYTES` (25 MB).
- Docs/OpenAPI are disabled outside development; responses carry `nosniff`, `X-Frame-Options: DENY`, a locked CSP, and `no-store` on `/admin`.
- Serve the future admin web app on its own subdomain and add only that origin to `ALLOWED_ORIGINS`. Before real use: put it behind Cloudflare Access (or add 2FA), use a strong unique admin password, and take nightly backups of the database and `backend/media` first (uploads are not recoverable otherwise).
- Replaced audio files are kept on disk (orphaned) on purpose; clean up manually.

## Media
Audio and images are served by the API only, after it checks the signed, expiring URL. nginx proxies `/media/` to the API with no `alias` on purpose: serving the folder from nginx would give the files to anyone who guesses a path. The API reads `AUDIO_DIR` and `IMAGE_DIR`; in Docker keep the defaults (`./media/audio`, `./media/images` under `/app`, which is the `./backend/media` volume).

## Known gaps
- Media is on local disk (`backend/media`), served by the API. For scale, move audio to object storage + CDN (the signed-URL layer is the seam to change).
- Auth rate limits are shared across workers and containers (Postgres table `rate_limit_hits`, `RATE_LIMIT_BACKEND=auto` → postgres outside development). A fixed window can allow up to 2x the limit across a minute boundary.
- No backups configured: schedule `pg_dump` and back up `backend/media`.
- No monitoring or error tracking yet.
- Placeholder audio and seed data must be replaced with real content.
