# Footnotes Admin Studio — local catalogue
This feature branch is for testing, not production. It introduces migration 0015 and updated admin assets and API.
The customer app must run with its live API URL; the offline prototype intentionally retains mock content.

From a clean checkout, with the existing local Docker settings:
```powershell
docker compose -p footnotes-local -f docker-compose.yml -f .git/footnotes-local.yml up -d --build db backend
Invoke-RestMethod http://localhost:8000/health/ready
docker compose -p footnotes-local -f docker-compose.yml -f .git/footnotes-local.yml exec backend python -m app.seed_beta
```
Back up the local DB before migrations; do not delete volumes. Run the initializer once on the existing development database.
It archives four unmodified demo listings and creates Malleshwaram, Basavanagudi and RT Nagar as coming soon. If a demo has been edited (content version differs), the initializer warns and leaves it for review. Existing bookings and audio remain intact. Rerunning does not overwrite an existing matching listing; don't rerun after renaming listings because their original names may be created again.
The original `app.seed` is for disposable demo/test databases, not for the actual catalogue.

Open the Admin Studio on the existing local server (`http://127.0.0.1:4174`, or use the configured admin origin).
- Choose a walk, select Edit draft details, and save description, price, duration, distance, recommended windows, timing note, languages, theme, difficulty and starting point.
- Coming soon is public but cannot be purchased. Draft with that checkbox off is private.
- Manage draft stops: add verified names/coordinates; reorder, edit, archive or restore stops. Use Audio to upload or replace an MP3 (25 MB maximum per file).
- Edit draft route: import a continuous GPX or enter actual route coordinates.
- Preview and publication: confirm the route, timings, price and audio before publishing. Coming-soon walks require a stored route and practical metadata in addition to playable narration.
- Remove walk (archive) hides it from discovery and new purchases. Include archived to find and restore it. Sold or published content is protected; create an editable draft to prepare a replacement, then review/publish it and archive the old listing deliberately. Archived purchases retain access.
- **Upload multiple MP3s:** open Manage draft stops, select Upload multiple MP3s, choose up to 20 nonempty MP3 files (25 MB each; up to the number of active stops), and assign every file to its actual stop. Preview the local file if needed, then confirm the assignments and any replacements. Filenames are not interpreted as stop order. Each attachment increments the draft version and is checked against the server before the next upload. You can upload a subset and return to the single-stop audio preview or rehearsal.
- If one upload fails, the batch stops. Confirmed attachments remain saved and the attempted file may have been committed if the response was lost. Close and reopen the draft to inspect each stop before selecting only the missing or incorrectly attached narrations; do not automatically retry the whole batch. The server still applies its upload rate limit. No automatic publishing, no deletion of previous media, and no local storage of file selections.
- Image/media library, in-place versioned replacement of live tours, and production catalogue bootstrap are separate future work.
