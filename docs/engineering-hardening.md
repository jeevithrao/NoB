# Engineering hardening checklist (25 Dec 2026)

This pass targets the Footnotes of Bangalore pilot. Changes are on the quest feature branch, not yet deployed. Existing protections were reviewed in the repository; the table does not imply a production infrastructure audit.

| # | Requested improvement | Status / action |
|---|---|---|
| 1 | Redis caching | Deferred: catalogue aggregation is already batched in PostgreSQL. No extra service until profiling shows repeated hot reads; personalized and signed-media responses must not be globally cached. |
| 2 | Debounce search | Implemented 180 ms local search debounce, immediate clear, and 24-card incremental rendering. |
| 3 | Lazy images | Implemented native lazy loading and async decoding; detail hero retains eager high-priority loading. |
| 4 | WebP | Implemented new admin photo output as bounded WebP (maximum 1600 px and 1 MiB), metadata removed. Existing JPEG paths/previews and signed links remain supported; private quest and historical photos also use WebP. Existing files are not bulk-transcoded. |
| 5 | API pagination | Existing catalogue endpoint has stable limit/offset; client now fetches pages rather than silently stopping at the default 50. Explore progressively renders. |
| 6 | N+1 | Backend catalogue uses batched likes/ratings/purchases/session reads; the newest session is now selected in PostgreSQL rather than loading all matching history. Local rehearsal batches stops; account export fetches only referenced tour names in bounded chunks. Removed client-side per-tour detail fan-out at boot. Query-count regressions cover these paths; broader profiling still required. |
| 7 | Brotli | Infrastructure-dependent; enable and verify on the actual production edge for public static assets, not sensitive auth responses or audio/range downloads. |
| 8 | Skeleton loaders | Implemented real detail-loading skeleton and existing photo placeholders. |
| 9 | Optimistic UI | Offline quest answers are durably marked pending, never optimistically awarded; payment, refund and publishing must stay confirmed-only. |
| 10 | Layout shifts | Existing fixed photo slots retained; postcard dimensions reserved. No measured CLS audit yet. |
| 11 | Responsive layout | Existing responsive phone layout retained; mobile quest browser regression extended. |
| 12 | Empty states | Existing catalogue/no-result states retained; selected-detail failure has retry/back; no-quest walks remain normal. |
| 13 | Page transitions | Existing per-screen stage transitions and reduced-motion handling retained; no new animation dependency. |
| 14 | Argon2id | Implemented new Argon2id (19 MiB memory, 2 iterations, parallelism 1) passwords; successful legacy bcrypt login upgrades hash in the same login transaction. Existing accounts remain compatible. |
| 15 | Server API keys | Existing payment/signing/secret settings live server-side; frontend public Google client ID and Razorpay public checkout identifiers are not secret keys. No new secrets introduced. |
| 16 | RBAC | Existing admin dependency, user role, dedicated admin login, comprehensive guard tests; new quest routes covered. |
| 17 | SQL injection | Existing SQLAlchemy typed statements and bound parameters in rate-limit SQL; continue using parameterized statements. No comprehensive penetration test claimed. |
| 18 | Rate limiting | Existing memory(dev) and shared PostgreSQL(prod) limiter; quest attempts throttled. Preserve Retry-After headers in HTTP exception handler. |
| 19 | Secure cookies | Current bearer-token architecture is not cookie auth. HttpOnly/Secure/SameSite refresh cookies need coordinated auth/CSRF migration; don't add a misleading cookie setting. Browser token storage remains a security concern for later design review. |
| 20 | Horizontal scaling | Deferred pending shared private media object storage, load tests and deployment design. PostgreSQL counter is already shared. |
| 21 | Job queue | Deferred until asynchronous photo/media processing, email delivery or other heavy work needs it; existing bounded image processing uses a worker thread. |
| 22 | Stateless servers | Not fully: persistent DB-backed sessions help, but media files use local volumes. Shared object storage first. |
| 23 | Load balancing | Hosting configuration task; no multi-instance deployment is active from this change. |
| 24 | Circuit breakers | Implemented a per-worker read-only Razorpay breaker (five consecutive transport/429/5xx failures, 30-second cooldown, single recovery probe). Writes are never automatically retried or blocked by the read breaker; existing refund reconciliation remains authoritative. Shared breaker state is deferred until multi-instance deployment. |
| 25 | Idempotency | Existing walk event IDs, quest outcome idempotency, payment-event dedupe and refund reconciliation. Offline quest outbox now retains attempts until acknowledged and drains before closure. Do not add blanket retry of arbitrary writes. |
| 26 | Automated backups | Existing staging backup and monitor/watchdog scripts; actual off-host scheduled execution and restore verification still need deployment evidence. |
| 27 | Structured logging | Added server-generated request ID, method, templated route, status and response-start duration as JSON; no new logging of bodies, headers, query strings or user IDs. Existing access-log configuration is separate. |
| 28 | OpenTelemetry | Deferred until a trace collector and retention policy are selected. Request IDs and timing logs are a lightweight first step. |
| 29 | Timeouts | Implemented default 20-second walker JSON/API deadline, abort signal support, and no blind mutation retries. Explicit quest deadlines preserved. Razorpay HTTP additionally has a 20-second wall-clock request deadline; ambiguous mutation outcomes are not retried. |
| 30 | Integration tests | Existing real PostgreSQL and browser tests; added bcrypt-to-Argon2id login test, catalogue/page and deadline tests, offline quest ordering/recovery tests and postcard browser download test. |
| 31 | Automated rollbacks | Deployment-dependent; use immutable releases plus staging checks and schema-compatible rollback plan. Do not automatically reverse stateful migrations. |
| 32 | p95 latency | Existing structured timings and report script integrated into scheduled staging snapshots: per-route p95, 15-minute 2,000-line sample, minimum 20 requests, 500/2,000 ms provisional thresholds. Host scheduling, off-host notification, dashboards and streaming-end latency remain deployment work. |

## Inspect p95 locally

From PowerShell inside the repository:

```powershell
docker compose logs --no-color --since 15m backend | python scripts/api_latency_report.py --warn-ms 500
```

Only parsed JSON HTTP request records are aggregated. Health routes are excluded. A 500ms threshold is a starting diagnostic suggestion, not a measured service-level objective. Collect representative load before defining targets.

## Verification and release

Run frontend unit tests, admin regression, backend migration/drift + PostgreSQL tests, browser tests, dependency/security checks, and a staging smoke test before merging. The expired Protomaps daily source was replaced with a bounded recent-source selector; map validation and full browser/staging gates are retained. Durable first-party storage of validated releases is still a deployment requirement. Do not skip those tests to get a green merge.

New cover/gallery photos use immutable `.webp` paths. The backup/restore drill now seeds both JPEG and WebP fixtures and verifies their restored bytes and signed MIME types. Existing JPEG files are retained, including replaced keys used by old signed links or draft copies. Full staging restore remains a CI/release gate.

## Dependency security gate: CVE-2026-137940

Pillow 13.0.0 is flagged by the installed-runtime audit. Upstream identifies 13.1.0 as the patched version (https://github.com/python-pillow/Pillow/security/advisories/GHSA-rr9w-vmjp-9cg9), but as of 26 Dec 2026 the PyPI release list still ends at 13.0.0 (https://pypi.org/project/Pillow/). Do not downgrade, invent a package version or ignore the audit. The vulnerable ImageMath arithmetic is not used by the application; all normalizers already constrain formats, and now also reject integer/float and unexpected source modes before loading pixels. Regression tests exercise the two normalizers and prohibit direct ImageMath imports. This is exposure mitigation, not removal of the vulnerable dependency. Public exposure remains blocked by the audit until a published patched version is pinned in both runtime and candidate requirements and the full gates pass. High-bit-depth PNGs are intentionally rejected; use standard JPEG/PNG/WebP instead.

Signed JPEG, PNG and WebP MIME types are now explicit, independent of the OS MIME database. The staging restore drill must still verify bytes and content types of both legacy and optimized images.
