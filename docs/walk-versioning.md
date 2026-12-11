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
