# Footnotes beta consolidation

This is the integrated candidate, not a production deployment. The shared foundation
and all feature branches remain under review. Do not merge into main until the team
has accepted the candidate and its checks have passed.

## Baseline (2026-12-14)

- Shared foundation `90d79389a09e00743c13678fce0f7a1645592075`.
- Walker Urban Botanical redesign and Admin Studio catalogue
  `e0e39697248c1a026dc3c7779fd436c616032f0b`.
- OTP and Windows UTF-8 stabilization
  `d1934775a4abedefce8c764a4258c6114eaba3fb`.
- Integrated merge `d5673aacaed6e6f8b2a0eb76ecfd2c6a515b032d`.
  No overlapping files changed relative to the common foundation. The resulting
  tree was checked against BOTH parents, including binary asset hashes.

Both source feature heads passed their individual CI workflows. On the combined
candidate: 41 Admin Studio and 40 walker JS tests passed, Python compilation passed,
and the frontend production build passed using dependencies from the identical
lockfile (existing large-map-chunk warning). This is not a substitute for a
fresh CI install, database-backed tests, real browser tests, or field testing.

## Consolidation acceptance checklist

- [ ] Fresh CI on the integrated PR: backend migrations (including 0015), PostgreSQL
  tests for OTP expiry/concurrency, catalogue/publication/access and payments,
  OpenAPI snapshot, frontend/admin/browser regression, staging/security workflows.
- [ ] Existing development database backed up before rebuild/migration; no reset or
  volume deletion. Do not rerun the demo seed or beta initializer on an already
  initialized catalogue. See [admin catalogue guide](admin-catalogue-management.md).
- [ ] Admin Studio actually displays the Footnotes logo, new palette and fonts in
  the browser; hard refresh or restart correct static server if an old UI is shown.
- [ ] In live API mode, only the three approved beta catalogue entries are present
  after the explicit catalogue initialization: Malleshwaram, Basavanagudi, RT Nagar.
  Drafts and coming-soon entries cannot be purchased or started. Admin edits and
  archive/restore visibly affect live discovery; historical purchases remain intact.
- [ ] One controlled local end-to-end smoke: sign in, edit a draft, verify public
  description/timing, test publication guard, test mock purchase/download and resume
  using a separate disposable test walk. Do not publish synthetic content to beta.
- [ ] Both owners review branch, tests, and open issues. No main merge or live
  email/payment credentials, provisioning or beta invitations before approval.

## Next checkpoints (one isolated feature branch per checkpoint)

| Order | Work | Acceptance / blocker |
|---|---|---|
| 2 | Routes and GPS | Verify route import and stop order, GPS permission denial/revocation, location accuracy handling, progress, off-route and manual controls. Basavanagudi first. Real ordered stops, coordinates and walked route/GPX must be supplied and verified before publication. Malleshwaram and RT Nagar routes are not ready. Approximate stop-to-stop lines must never be presented as verified pedestrian directions. |
| 3 | Offline | Audit cold-start and map-lookup race; verify licensed basemap coverage for actual route, downloads/checksum, interruption, quota, offline audio and offline resume/sync. Real-device airplane mode field test; no prefetching public OSM tiles. |
| 4 | Audio and content | Admin-managed narration and metadata; Basavanagudi's 13 recordings must be matched to their actual stop order. Check MP3 upload/playback, versioned packages and content rights. No fabricated copy, locations, confirmed price or audio. |
| 5 | Admin completion | Existing draft editor, stops, GPX, audio upload, publication guard and archive are implemented. Validate workflow with real content; consider bulk audio upload, image library and versioned replacement as remaining work. Separate admin authorization/production access review. |
| 6 | Authentication and payments | Existing OTP and mock purchase paths plus stabilization are integrated. Test expired/replayed codes, real email policy, entitlement and refund lifecycle; select approved payment mode before any live checkout. |
| 7 | Mobile | Real Android/iOS tests in daylight, small touch targets, accessibility, interrupted network, GPS and audio/background behavior. |
| 8 | Staging and security | Restricted staging, HTTPS, admin access boundary, data backup/restore, monitoring, privacy, test provider credentials and approval. |
| 9 | Private beta | Invite-only pilot with validated Basavanagudi content, route field review, feedback and go/no-go sign-off. |
| 10 | Public launch | Owner-approved readiness after beta evidence and operational acceptance. |

The route and content owner supplies actual walk data. Suggested time windows are
provisional; Basavanagudi is intended for morning before noon or evening 6–8 PM,
subject to verified temple access. No public launch date is assumed. The earlier
four-demo-route assumptions in the original private beta plan are superseded by
the three approved neighbourhoods; only Basavanagudi is the initial content focus.
