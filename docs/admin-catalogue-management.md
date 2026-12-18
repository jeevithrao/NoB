# Footnotes Admin Studio — simplified walk management

This candidate extends the admin photo branch with a unified route editor and
multi-file narration selection. It does not move or initialize the database;
existing draft details, hidden narrative text, uploaded media and past bookings
are retained. Do not use the disposable phone/password-preview database for
real content. Back up the existing persistent development database and media
before rebuilding. Never run a seed or delete Docker volumes to update the UI.

## Walks

The list shows name, status, active stop count, price and Edit/Remove actions.
Click the status or price to edit a draft, or the count to open Walk route.
Use + Add walk to create an unpublished draft. Clicking Remove archives the
listing, preserving purchased content. Include archived to restore it.
Published or historical content remains read-only; create a separate editable
draft to prepare a replacement. Publish/withdraw is deliberately guarded
through Preview. Draft and Coming soon are selectable in Walk details; Coming
soon is public but not bookable. Existing published walks are not changed.

## Walk details

Edit name, description, price/free status, duration, distance, starting point
and recommended hours. Location and additional details retains neighbourhood,
city, theme, difficulty, language and access notes. Manage photos inside Walk
details opens the cover/gallery manager. Save changes before switching views.
Use the existing admin server on loopback, http://localhost:4174, with the
persistent backend on http://localhost:8000.

## Walk route

1. Select a stop count from 0 to 200 and press Set stops. Fill the name and choose either the visible latitude and longitude fields
   or the Google Maps link field. Valid pin links automatically fill both
   coordinates; check the numbered map before saving. The URL is optional,
   and an unresolved URL does not block valid displayed coordinates. Standard
   coordinate search URLs and expanded place links with a single encoded pin
   are supported. Short share links must be opened manually; paste their full
   address-bar URL or copy the exact pin’s coordinates. Map viewport centers
   and ambiguous locations are never guessed. Both location methods remain visible in each row; changing a manual field
   clears the pasted URL so the displayed coordinates are authoritative. Pasted URLs are not sent to a server or saved; only
   the confirmed coordinates are stored. New stops use the existing 30 m default trigger
   radius; existing hidden radius, icon, blurb and narration text are preserved.
2. Reorder using the drag handle or arrow buttons. Remove stages archival.
   Archived stops can be restored from the expandable list.
3. Choose one MP3 beside each stop, or select up to 20 files using Upload multiple
   MP3s and explicitly assign them to rows. Each file must be nonempty and at
   most 25 MB. Preview local selections or saved narration; replacing or
   detaching leaves old media on disk. Existing recorded audio is not removed
   unless you choose Remove audio and save. Filename order is never assumed.
4. The map fits the entered coordinates automatically. Numbered pins match the
   current row order. The dashed preview joins stops approximately; it is not
   pedestrian directions and never gets saved as a route. Show street map
   explicitly requests only current-view OpenStreetMap tiles, with attribution
   and browser caching; no offline prefetch. Location and route geometry remain
   visible without tiles. See https://operations.osmfoundation.org/policies/tiles/.
5. Import a reviewed continuous GPX track (max 5 MB, 5000 points) in the same
   editor. The solid line represents the candidate or stored path. Automatic
   pedestrian generation is optional, disabled until a team-approved HTTPS
   OSRM-compatible **foot** endpoint is set in `admin/src/config.js` as
   `ADMIN_PEDESTRIAN_ROUTER_URL`. No default routing provider or API key is
   embedded. The button explicitly confirms sending curated stop coordinates;
   inspect the candidate in person before saving. Recheck saved route after
   stop order/location changes. Never treat a generated route as verified.
6. Save walk route validates all rows/files first. Each server mutation is
   version guarded and confirmed with a fresh detail response before proceeding.
   This is a sequence, not an atomic transaction: if any request fails, confirmed
   changes remain; inspect by closing/reopening before retrying missing changes.
   Selected local files are not persisted across reload; keep originals.
   Empty rows cannot be submitted, and no automatic publishing occurs.
7. Review actual path, audio, price and access in Preview. A stored route is
   required for first publication through this UI in addition to existing server
   blockers. Separate field verification remains necessary.

## Validation and deployment
Run `npm test --prefix admin` plus the admin browser and backend PostgreSQL CI
suites. The new audio detach endpoint requires an updated backend build;
no database migration was introduced by this change. Keep the admin service
private. Do not merge this or any dependency branch to main before owner
review and green CI.
