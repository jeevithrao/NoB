# Revim maintenance follow-up

The originally reported duplicate API and geolocation code has been consolidated rather than merely hidden from the analyzer.

## Changes
- `shared/geo.ts`: one typed Haversine calculation for the walker PWA, web alternative and native app. It clamps floating-point roundoff at antipodal points and rejects invalid coordinate pairs without accidentally triggering a checkpoint. The route trigger-radius and arrival rules are otherwise unchanged. The existing mobile/web entry modules forward to this shared source.
- Frontend and web Vite configs allow the narrow shared directory in development; the staging image copies the shared module with the correct directory layout. Native Metro watches the shared folder and uses the regular file map for Expo SDK 57 exports.
- `docs/frontend-kit/api.js` now re-exports the canonical `frontend/src/api.js`. Standalone users should copy the canonical dependency-free file, as the updated integration guide explains. Smoke tests and examples therefore exercise the same query serialization, error envelope, refresh behavior, request timeout and endpoints as the production PWA.
- Reused the real price, distance, duration, metadata and rating helpers in the PWA, preserving its existing display spacing. Removed unused internal `slugOf`.
- **Retained:** `parseGpx` and `parseGpxWaypoints` are actively called by the admin UI. `savedToursApi` is an intentionally retained native client contract for a future Saved screen; its authenticated endpoints already exist on the backend. Do not delete them based on Revim's export heuristic.

## Validation
- Frontend unit suite: 73 passed, including 8 new regression tests (distance reference values, geofence boundary, invalid inputs, antipodal points, canonical API identity, repeated query parameters, error envelopes and mutation timeout/no-retry, and formatting).
- Admin unit suite: 65 passed.
- Production PWA build: passed.
- Separate web Vite bundle: passed.
- Native Expo Android JavaScript/Hermes export: passed (not a signed APK or a physical-device test).
- Full web TypeScript build and native TypeScript check are still blocked by 2 and 10 **pre-existing** diagnostics respectively. Verified against a clean archive of the parent commit with identical dependencies; no new diagnostics from this patch. They involve request headers/device identifiers, native playback/event handling, navigation and styling. Address these separately with native/web runtime tests.
- Revim re-inspection: three findings, all reviewed and retained; zero duplicate-code or circular-loading findings. Static analysis is not a security assessment or runtime proof.
- Docker staging image and actual physical GPS were not exercised locally.
