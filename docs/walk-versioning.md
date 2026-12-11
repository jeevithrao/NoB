# CP2.1 — Versioned manifest foundation

## Contract
- An authorized package download captures the current route, active stops (including stable stop IDs, order, coordinates, text and audio filenames), name, duration and distance under the tour-row shared lock. Existing version rows are never overwritten. PostgreSQL rejects updates to manifests.
- A new client may send content_version to POST /sessions. A new session must match the current version; an existing pinned session must match its own version. The composite foreign key prevents a pin to a nonexistent manifest.
- An active pinned session receives its original package and accepts events only for the stops in that manifest. The completion summary uses its pinned stop count, name, duration and distance.
- Existing sessions, and clients omitting content_version, retain the legacy path. We do not invent historical versions for existing downloads. Neighbourhood/stamp logic remains current-catalogue based.
- Signed audio URLs are regenerated after entitlement checks; they are never persisted inside the manifest.

## Limits and rollout
This is backend groundwork, not the completed offline protocol. The walker frontend has not yet opted into pins. A stale offline download without a pinned session is not yet supported by this new start contract. A later phase must implement download provenance, cache preservation, pinned resumes and offline event synchronization before enabling it in the walker UI. Audio references are not byte-level immutable: legacy uploads and out-of-band media operations can overwrite files. Resolve that before enabling live content editing. Guarded withdrawal restrictions and legacy admin contracts remain unchanged. No production migration has been applied. The new migration is additive; downgrade removes manifests and session pins, so production rollback requires a tested backup/restore strategy.

CI must pass migration upgrade/downgrade/upgrade, metadata drift, the OpenAPI snapshot, all previous regressions and the new version tests before progressing.

## CP2.2 — Version-aware local downloads

The walker validates package identity, version, coordinates and audio references, and retains the route alongside its downloaded stops. Invalid/missing routes become null for the later straight-line fallback. Versioned audio cache keys are scoped to walker, tour and version (not expiring signed URLs). An unstarted walk refreshes to the current authorized package; an existing saved session or pending walk retains its saved version. A legacy active package is kept as-is rather than relabelled. Downloading new audio does not replace the previous localStorage package until preparation finishes; quota/cancellation failures preserve the previous package and revoke staged blob URLs. Cache eviction and browser storage limitations remain possible. Failed or superseded version audio can remain cached; garbage collection requires a later review. Legacy URL-only audio cache entries are not deleted by version-aware cleanup.

The frontend continues using the legacy session start/event API in this slice. No claim of pinned offline session synchronization yet: CP2.4 must opt in to the new version field, handle starts and pending events without mixing versions, and reconcile legacy sessions. CP2.3 will render the saved route. CP2.2 adds deterministic unit tests to frontend CI without changing dependencies or vite.config.js. Real offline-device testing remains outstanding.

## CP2.3 — Saved route rendering

The active walker map renders the downloaded GeoJSON LineString, converting longitude/latitude to Leaflet latitude/longitude. All route points and stop markers are included in fit bounds, including route bends outside the stop envelope. Invalid, absent or degenerate routes use a dashed straight-line guide in stop order, clearly labelled as not walking directions. A single stop remains a marker without a misleading line. No active-tour request to the public foot router is made. Directions to the first stop retain their existing routing behavior. Map tiles are still external/previously cached, not a guaranteed offline basemap (CP3). Prototype content remains compatible. No changes to backend, migrations, dependencies, or production data.

CI runs route geometry unit tests and an actual walker browser test using disposable free walks, real package downloads, a synthetic MP3 and the actual Leaflet player, with external requests blocked and offline map fit. Full offline resume and session version synchronization remain CP2.4 work.
