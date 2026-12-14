# FootNote / NoB — private beta implementation plan

Date: 2026-12-13 (IST). Goal: an invitation-only beta with real testers, not commercial production. No paid provisioning, live checkout, live email credentials, public admin exposure, or main merges without owner approval.

## Verified starting point
- Shared branch: `feat/cp0-cp1-admin-foundation`, HEAD `90d79389a09e00743c13678fce0f7a1645592075`; draft PR #2 to main, open and unmerged.
- PR #2 base SHA: `7e563a523b434cb97080336ef9ac0986bef46438`. All six reported Actions workflows at the starting HEAD concluded success (backend-ci, frontend-ci, backend-security-candidate, staging-candidate, bengaluru-map-candidate, map-dependency-candidate).
- Handover reports local backend 348 pass/2 fail; known OTP expiry timing and Windows encoding failures must be addressed despite green CI.
- Implementation branch: `fix/private-beta-stabilization` (branched from the shared feature HEAD, not main, to preserve unmerged work). Alternate ownership; fetch latest branch and inspect open PRs before each session. Review draft PRs into the shared feature branch first, never directly into main. No force pushes or destructive DB resets.

## Gated roadmap

| Phase | Scope | Acceptance / dependency |
|---|---|---|
| 1 / CP5.4 | Stabilize OTP, OpenAPI encoding, auth/replay regression; inspect refund edge cases and payment entitlement consistency | Disposable PostgreSQL, expiry boundary and concurrent replay tests, OpenAPI export/check, full backend and relevant CI green. No live payment. Policy changes require approval. |
| 2 / CP6.1–6.2 | Audit offline-first map initialization, attribution/cache policy; create candidate-only pedestrian route tooling and stop verification ledger | No network map requests while offline lookup pending; no straight-line fallback labelled verified. All 18 public entrances and four routes field-reviewed by owner before publication; sources, access, crossings, distance, accessibility and route provenance recorded. |
| 3 / CP6.3 | Licensed offline Bengaluru PMTiles archive, release/checksum metadata, versioning and resilient download | Mobile airplane-mode flight test, offline restart, cache eviction/quota/range requests, recovery from interrupted download; no bulk public OSM tiles. |
| 4 / CP6.4 | Audit existing Admin Studio; build missing role-protected write UI (tours, stops, route, audio, drafts, publish, audits) | Existing API contracts, separate admin authentication/authorization, user forbidden, draft validation, immutable old packages; confirm expanded scope with owner. |
| 5 / CP6.5 | Founder-provided researched tour copy, narration, transcripts, images and rights | Verify content, pronunciation, licences, audio length, signed/range/offline playback and immutable content versions. No overwriting real media with generators. |
| 6 / CP6.6 | Walker end-to-end polish | Responsive mobile test, accessible UI, location denied/revoked, offline resume/reconnect/sync, quota, purchase/mock refund, stale packages, safe fallbacks, service worker update. |
| 7 / CP5.6 | Restricted beta staging and operations | Owner-approved access control, HTTPS, separate protected admin origin, no dev OTP echo, test payment policy, privacy/consent, backup restore drill, monitoring and operational runbook; separate provider acceptance and approved costs. |
| 8 | Invitation-only supervised beta | Invite list and expectations, validated routes/content, real-device field testing, feedback and bug triage, go/no-go owner sign-off. Never interpret successful CI alone as live safety/security assurance. |

## First development checkpoint
1. Read source and verify current CI / branch.
2. Reproduce OTP expiry and snapshot failures on an isolated test database if available; correct consistent clock and concurrent consumption, deterministic regression tests, explicit UTF-8 snapshot read/write.
3. Run syntax checks and actual database-backed tests; run full suite in CI. Investigate and resolve any failures before expanding scope.
4. Open draft PR into shared feature branch. Record changed files, commit, tests and limitations. No merge without review.
5. Once approved, take on offline map initialization race and route tooling on a separate branch.

## Local setup for the teammate (Windows)
Install Git, Docker Desktop with Compose, Python 3.12 and repository-compatible Node LTS. Clone and switch to the branch (if already cloned, fetch instead):
```powershell
git clone https://github.com/jeevithrao/NoB.git
cd NoB
git fetch origin
git switch fix/private-beta-stabilization
git status --short --branch
```
Read current repo setup instructions and examples; generate local-only secrets and isolated DB config. Never commit .env. Do not reuse or delete the founder's database. For full regression, set TEST_DATABASE_URL and TEST_DATABASE_URL_SYNC to a confirmed disposable database only: the fixtures drop the public schema and truncate tables. Backend CI already creates disposable PostgreSQL 16 and runs migration roundtrip/drift plus pytest. Run frontend npm ci, npm test and npm run build from frontend/. Verify the health endpoint and browser workflow before any remote sharing. Use the handover's proxy/base URL configuration only for local development. Keep credentials and actual test data out of GitHub.

## Ownership / pending decisions
- Joint ownership, alternate sessions, one owner per checkpoint; communicate branch/HEAD, tests and blockers.
- Founder/team handles field route verification, actual narration and media rights.
- Confirm beta invite count, free/mock versus authorized test-payment flow, email delivery strategy, staging host and budget, target devices and admin access policy before beta exposure. No assumption of paid/live providers or automatic public publishing.
- Existing Admin Studio scope must be confirmed from source (PR description reports read-only candidate; handover reports dashboard missing).
