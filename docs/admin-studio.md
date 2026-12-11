# NoB Admin Studio — CP1.4

This checkpoint is draft-only; no publish, unpublish or live-edit UI is enabled. The prior read-only screens for audit history and purchases are retained.

## Running the admin UI locally

Use an isolated development database. Start the existing FastAPI backend, allow the admin origin in ALLOWED_ORIGINS, and serve the static admin directory on loopback:

    python -m http.server 4174 --bind 127.0.0.1 --directory admin

Open http://localhost:4174 and sign in with a dedicated development administrator. Access tokens are in memory only. Reloading signs out the UI. Do not use production credentials or expose this server to the network.

## Draft editing safety

- New drafts are saved through the existing admin create endpoint; publication is never set by the UI.
- The details endpoint reports draft_editable and metadata. The studio refuses editing live, previously published/unpublished or purchased walks (audit, purchase and session history).
- Updates send draft_version. The server locks the tour row and rejects stale versions and historical/live walks. Other admin content mutations also acquire the tour lock to serialize content version changes.
- Legacy admin endpoints without a version precondition retain their existing behavior; the guard is mandatory for this studio client, not a global replacement of the legacy API.
- A lost or uncertain mutation response is not retried automatically. Return to the list and inspect the server state first.
- No database migration. Existing fields and public walker routes are retained.

## Tests

    npm test --prefix admin
    python admin/tests/browser_test.py
    python admin/tests/inline_browser_test.py
    python admin/tests/draft_browser_test.py

Playwright Chromium must be installed. Mock tests do not prove actual API compatibility; CI runs real PostgreSQL regressions and a live browser test that creates and edits a draft in the disposable database only. Do not deploy until CI and the security gate pass. The remaining moderate npm findings must be assessed before release.

Next: walker preview and publishing. Live modifications remain deferred until immutable walk-version safety is verified.

## Draft stop and audio manager

Open an editable draft, then choose Manage draft stops. Add or edit coordinates, radius, blurb and narration text. Reorder by dragging a handle or using up/down controls, then explicitly save. Archive and restore preserve stop identities. Active stop count is limited to 200 in the guarded studio path.

Every studio stop mutation sends draft_version and is checked inside the tour row lock. Archived stops cannot be edited or receive audio through guarded operations. Existing unguarded legacy admin calls retain their contract. No new migration or public walker changes. Audio uploads use multipart MP3, at most 25 MB in the UI, with server-side validation. Replacement retains old media files. Audio preview requires an admin bearer token, returns private/no-store audio, and is played from a temporary blob URL. Preview decoding has a generated silence fixture; no production audio is used.

Run python admin/tests/stop_browser_test.py for isolated browser tests. The real CI live test creates a disposable draft, exercises stop edits, order, archival, restoration and MP3 upload/decoding. No production writes.

## Draft route editor

The coordinate canvas plots route points and active stops without requesting third-party map tiles. It is not a street basemap and straight-line stop connections are not navigable directions. A basemap and offline map delivery remain CP3 work. Draw by clicking, drag points, or use the exact coordinate controls. Import a single GPX track segment or route (max 5 MB and 5000 points). Reject malformed XML, DTDs, multiple paths, invalid coordinates and degenerate routes; never silently join disconnected tracks. Explicit saves use the current draft version and do not publish. Existing stored routes cannot be deleted from this editor. Run python admin/tests/route_browser_test.py, npm test --prefix admin and backend regression tests. No database migration or walker changes.
