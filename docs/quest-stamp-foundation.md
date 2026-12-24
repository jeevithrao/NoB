# Footnotes quest and stamp foundation

## Scope of this first slice

- Migration 0016 adds internal quest drafts to tours and a per-session quest outcome table.
- Immutable content manifests capture quest definitions along with routes and stops.
- The rules module validates checkpoint membership, question options, and unique quest IDs.
- Quiz answers are checked server-side. Observation/reflection are self-attested; they do not prove physical presence.
- Skipping is permitted and does not reveal a piece. An empty quest list never unlocks a stamp.
- Photo and historical-photo definitions are supported, but submissions fail closed until private uploads are implemented.
- No public endpoints, admin editor, user interface, photo uploads, or changes to the existing passport are activated yet.

## Next slices

1. Admin draft editor: tour-row lock, draft version guard, active-stop validation, audit log, publication checks; stop archives must resolve attached quests explicitly.
2. Authenticated walker API: session ownership, entitlement/device binding, pinned-version check, stop eligibility, idempotent outcome writes under session lock. Return only safe quest projections. Wrong answers retry; skipped quests can be completed later; never downgrade completion.
3. Walker UI and offline queue: completion independent of tour playback, accessible skip/hints, per-quest stamp pieces and resume after reload. Quiz validation happens on sync, not by exposing answer keys offline.
4. Stamp art and postcard export: original commissioned/licensed assets, actual or clearly estimated distance and duration, preview and explicit share confirmation.
5. Photo upload: separate private storage, explicit upload/share consent, EXIF removal, size/type validation, ownership checks and deletion. Historical references need provenance and display/reuse rights.
6. Future: community memories, moderation, time capsules and curated support.

## Compatibility

Old tours have zero quests and existing manifests are never rewritten. Legacy sessions cannot be silently assigned a new version. This migration must pass the repository's real PostgreSQL migration and drift checks before merging. No additional paid services are needed for this slice.

## Tests

Local pure rules: from repository root, run
`PYTHONPATH=backend python -m unittest discover -s backend/tests -p test_quest_rules.py -v`
(Pydantic 2 required). The PostgreSQL suite additionally tests immutable quest pinning, private answers, and outcome uniqueness using the existing disposable DB harness. Never run that suite against a live database.
