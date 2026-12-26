# Footnotes quest and stamp foundation

## Scope of this first slice

- Migration 0016 adds internal quest drafts to tours and a per-session quest outcome table.
- Immutable content manifests capture quest definitions along with routes and stops.
- The rules module validates checkpoint membership, question options, and unique quest IDs.
- Quiz answers are checked server-side. Observation/reflection are self-attested; they do not prove physical presence.
- Skipping is permitted and does not reveal a piece. An empty quest list never unlocks a stamp.
- Private photo quests accept consented, normalized uploads. Historical-photo quests require an uploaded reference with curator-attested provenance.
- Authenticated walker quest endpoints are implemented. Admin draft editor, connected walker quests, durable offline attempts, and achievement postcard export are implemented; private photo uploads and historical comparison are implemented; passport achievement history is implemented.

## Next slices

1. Admin draft editor (implemented): tour-row lock, draft version guard, active-stop validation, audit log, publication checks; stop archives must resolve attached quests explicitly.
2. Authenticated walker API (implemented; CI verification pending): session ownership, entitlement/device binding, pinned-version check, stop eligibility and idempotent outcome writes under session lock. Only safe quest projections are returned. Wrong answers retry; skipped quests can be completed before walk closure; completion never downgrades.
3. Walker UI and offline queue (implemented): completion independent of tour playback, accessible skip/hints, per-quest stamp pieces and resume after reload. Quiz validation happens on sync, not by exposing answer keys offline.
4. Stamp art and postcard export (implemented for confirmed full quest stamps): original commissioned/licensed assets, actual or clearly estimated distance and duration, preview and explicit share confirmation.
5. Photo upload (implemented, CI pending): database-backed private photo storage, explicit upload consent, EXIF removal, size/type validation, ownership checks and deletion. Historical references require explicit provenance and display/resize rights.
6. Future: community memories, moderation, time capsules and curated support.

## Compatibility

Old tours have zero quests and existing manifests are never rewritten. Legacy sessions cannot be silently assigned a new version. This migration must pass the repository's real PostgreSQL migration and drift checks before merging. No additional paid services are needed for this slice.

## Tests

Local pure rules: from repository root, run
`PYTHONPATH=backend python -m unittest discover -s backend/tests -p test_quest_rules.py -v`
(Pydantic 2 required). The PostgreSQL suite additionally tests immutable quest pinning, private answers, and outcome uniqueness using the existing disposable DB harness. Never run that suite against a live database.

## Walker API

- `GET /sessions/{session_id}/quests`: bearer-authenticated list of safe quest prompts, stop visit flags, outcomes, support flags and aggregate stamp progress. Legacy unpinned sessions return an empty locked list.
- `POST /sessions/{session_id}/quests/{quest_id}/attempt`: requires the pinned `content_version`, `action` ("complete" or "skip"), and either `choice_index` for a quiz or `acknowledged: true` for self-attested observation/reflection. Successful responses report completed, skipped or incorrect.
- Sync arrival events before completion attempts. The existing client-reported arrival event is an eligibility signal, not independently verified GPS proof. Skip works without arrival and never reveals a piece. Queued attempts must be synchronized before closing the session.
- Closed walks permit only harmless retries of recorded outcomes. A completed quest cannot regress. No new progress can be created after closure.
- Paid walks require a valid completed purchase; active device mismatch and pending refunds block access. Completed history remains readable by the owner on another device when the purchase is valid.
- Ordinary photo completion requires the dedicated multipart upload endpoint. No original image, original filename, or correct answer key appears in responses. Historical photo completion requires an attached reference.

The API snapshot includes the two new endpoints. Five real PostgreSQL/ASGI regression tests cover access controls, answer privacy, version pins, concurrency, closure, photo gating and paid entitlement. 

## Admin Studio authoring

Open a walk in the Admin Studio and select **Quests**. Add quiz, observation or reflection prompts, choose an active checkpoint, optionally set a hint, and reorder the list to define stamp-piece order. Quiz answer keys are visible only in the authenticated admin interface. Save explicitly; concurrent writes and unconfirmed saves require reopening the walk. Ordinary photo quests can be published (maximum ten per walk); historical-photo drafts block publication until a licensed reference is attached. Live, archived and historical drafts are read-only; copying creates new quest and checkpoint IDs. A stop with quests cannot be archived until the quests are moved or removed. The audit trail records counts rather than prompts or answers.

The admin API uses GET and PUT /admin/tours/{tour_id}/quests; replacement requires the exact draft_version query parameter. New tests cover admin permissions, invalid definitions, concurrent saves, copy/publish/history guards, UI form validation and a mocked browser workflow.

## Connected walker experience

For a pinned, authenticated walk, the player synchronizes existing arrival events and reads the session quest endpoint. The quest card appears only when quests exist or a service error needs attention. It lists the current checkpoint first, supports hints, quiz retries, self-attested observation/reflection, and optional skipping. A confirmed completion reveals exactly the corresponding segment of the original neighbourhood mark. A partial stamp stays partial. Completion of a walk and its existing neighbourhood passport stamp remain independent; the completion screen displays the server-confirmed quest stamp separately.

Quest writes require connectivity to award pieces. After a successful session quest read, the browser caches the safe prompt/outcome projection scoped to the owner, session and version. Offline answers and skips can be queued in the existing durable walk outbox; arrivals drain first, then attempts, then completion intent. No answer key or unverified completion is saved locally. Reconnect or use Refresh quests to recover authoritative progress. A queued incorrect quiz is acknowledged without revealing a piece. A timeout or malformed response cannot reveal a stamp piece. Existing walks without quests and local rehearsal retain their normal experience. Before ending offline, users are warned that queued answers may be incorrect. Only a confirmed completed walk with all quest pieces unlocked can create a shareable PNG; it includes route distance and guide estimate, not falsely measured GPS distance or elapsed time. Preview, download and supported OS share are explicit user actions, with no upload or identity information in the postcard.

Test coverage: pure session/piece validation, submission payloads, no-store API requests, and a mocked mobile Chromium harness exercising incorrect/correct answers, checkpoint eligibility, hints, offline recovery, and version mismatches. The real full-browser regression still requires a valid licensed pilot map archive.

## Private quest photos

- After a confirmed checkpoint arrival, the walker chooses/takes a JPEG, PNG or WebP, previews it, and explicitly consents to private storage. Uploads require connectivity; they are not queued offline. An image is self-attested evidence, not verified GPS, landmark recognition or anti-cheat proof.
- The server rejects invalid or animated files, limits incoming photos to 8 MiB / 16 megapixels, and stores only a new WebP up to 1280 pixels and 512 KiB without original filenames or metadata. A fresh canvas strips GPS/EXIF; users should still avoid photographing faces, private information or sensitive locations.
- The authenticated multipart POST /sessions/{session_id}/quests/{quest_id}/photo accepts content_version, consent=true and file. Completion and photo insertion commit together. Retries cannot create duplicate photos or restore deleted ones. Only the owner can retrieve or delete the image; no public URL or shared album is created.
- Settings → My quest photos allows viewing, downloading and deleting saved photos. Deletion keeps earned stamp pieces. Account deletion erases live stored photo bytes; the export lists authenticated download paths. Production backup retention and erasure procedures must be confirmed before public launch.
- Pilot storage uses PostgreSQL (up to 50 photos / about 25 MiB per user); no paid object storage is required. Before scaling, migrate to a private object bucket with per-user authorization, lifecycle and cleanup policies. Historical comparison uses curator-supplied images with provenance/credit and safe display. Public galleries or AI recognition are not included.

## Then & now historical-photo quest

1. In Admin Studio, add a Historical photo comparison quest and save it.
2. Attach an image only after confirming permission to display and resize it. Provide title, approximate date or era, creator/collection credit, HTTPS source page, rights basis and public rights details (including applicable license version, link and modification credit). Keep documentary permission separately; the app does not verify copyright ownership automatically or fetch remote images.
3. Preview the normalized reference and publish when the ordinary walk checklist passes. Missing references block publication. References are immutable image records; attaching a replacement to a draft creates a new ID and bumps the draft version. Existing published walks and pinned sessions are protected. Copies can reuse their original reference and credit.
4. Walkers see the source and credit, explicitly load the reference, compare their chosen present-day photo beside it, then consent to private upload. A successfully persisted current photo reveals the piece. No AI recognition or physical-location proof is claimed; the image is not automatically shared.
5. Both reference and user images use bounded WebP; the historical image is loaded only through authenticated, session-version-scoped endpoints and is not sent to remote image hosts. Historical image files are not queued offline. User photos remain in Settings and can be erased independently.

The new `quest_references` table (migration 0018) stores immutable curator assets. Replaced/detached historical assets are retained to avoid breaking copies or pinned sessions. A retention/takedown procedure and safe unreferenced asset cleanup are still needed for public launch. No actual archival image has been sourced or licensed in this implementation; founders must supply approved material. No paid infrastructure is introduced.

Regression tests cover forged reference IDs, stale and unauthorized admin writes, rights metadata validation, pinned reference reading, ownership, comparison upload, and the copy workflow. The browser fixture uses a locally generated synthetic image, not an archival asset.


## Passport achievement archive

- Existing one-per-neighbourhood passport stamps and Profile counts are unchanged. A separate **Quest achievements** section lists completed, version-pinned quest walks with all earned pieces, including partial and zero-piece stamps; active sessions and old walks with no quest manifest are excluded.
- GET /me/quest-achievements returns only the signed-in owner's completed records in descending completion order, with a stable owner-scoped cursor, default 12 and maximum 30 per page. It reads pinned names and planned route metrics and fetches outcomes in one batch; no prompts, answer keys, reference images, or user photo bytes are returned. Neighbourhood labels use the walk's current catalogue association because older manifests do not pin the neighbourhood.
- The session summary now includes a minimal ordered quest stamp after confirmed completion. The client no longer needs an extra quest request when the server provides this projection. Legacy clients and offline completion continue to work.
- A fully unlocked stamp can reopen its shareable postcard at any time from the passport; a partial stamp cannot create a postcard. Distance is the planned route and duration the guide estimate, not measured GPS or elapsed activity. Card creation remains client-side, with explicit download/share only.
- No new migration, storage service or paid dependency is necessary. The archive uses existing immutable manifests and quest outcomes. It does not backfill or infer missing accomplishments.
