# Audio stops and navigation checkpoints

In Admin Studio, open a walk's editable draft and select **Walk route**.
Set the number of audio stops (for Basavanagudi, 20). Enter a name,
coordinates or a supported exact-pin Google Maps link, and one audio file
for each stop. Individual and explicit bulk assignment remain available.

Between each pair of adjacent stops, select **Add checkpoint** or expand
**Paste checkpoint coordinates**. Paste one latitude/longitude pair per line,
in walking order. These are navigation vertices only; they do not create Stop
records, audio requirements, quests, group-member progress or visible customer
stop markers. They are saved in the existing GeoJSON LineString together with
the stop locations. They can be reordered within the leg. Reordering/removing
stops requires confirmation if it discards affected navigation checkpoints.

Review the map and save. Geometry connects the provided coordinates directly;
it is not snapped to streets, and every intended bend/crossing needs sufficient
points. A full verified GPX track or ordered route list can still be imported
instead. Existing geometry that does not pass through the exact ordered stop
pins stays in the separate manual path mode; it is not silently replaced.
A route with no checkpoints and no existing authored geometry remains an
approximate preview unless an exact path is deliberately imported/drawn.

Audio inputs: MP3, M4A, MP4 (audio only), AAC, WAV and Ogg, max 25 MB each.
The backend Docker image includes FFmpeg. Non-MP3 inputs must contain exactly
one audio stream and no moving video track; attached still cover art is ignored.
The server converts them to MP3 and retains existing files and the existing
signed delivery/cache contract. Existing MP3 handling and legacy upload remain
unchanged. Local source previews depend on browser codec support; save and
preview the normalized MP3 if necessary.

No database migration or reseeding is required for these changes. The saved
geometry and stop IDs remain in the existing data model. The latest base still
includes the previously delivered quest and party migrations.

## Prepared Basavanagudi walk

Opening **Walk route** for an empty editable Basavanagudi draft populates
the owner-provided 21 named stops, including BS7.5, and all 12 navigation
checkpoints (33 ordered coordinates). This stages information locally; only
**Save walk route** writes it to the existing database. If the draft already
contains stops or a route, the **Load Basavanagudi route** action asks before
staging a replacement. It reuses uniquely matched saved stop IDs by exact BS
code, normalized name or exact coordinates. Unmatched stops are explicitly
identified for archival, not deletion; a draft with quests on unmatched stops
must be reconciled before loading. No automatic publication or seed operation.

Bulk upload suggests assignments from unambiguous BS filenames (BS7.5 and BS7
are distinct). Review and click **Assign files**. Upload at most 20 files in
one save, then wait at least a minute before the remaining recording, to
respect the existing upload rate limit. Existing matched audio is retained
unless explicitly replaced. No names or coordinates need to be typed again.
