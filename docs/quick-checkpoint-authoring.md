# Quick checkpoint authoring

Open Admin Studio, select a draft walk, and choose **Walk route**. Existing drafts,
saved checkpoint IDs, audio selections, quest associations, and read-only published
versions retain their existing save and versioning rules.

## Choose a workflow

- **Map:** Turn on **Show street map** (opt-in; sends visible map tile requests to
  OpenStreetMap). Select **Add checkpoints by click** under Map action. Use zoom,
  pan and Fit pins to navigate. Click each actual entrance, in walking order.
  A numbered checkpoint is created automatically. Rename it in the table.
  Select **Move [checkpoint]** to revise only that checkpoint. Focus the map
  and press Enter to place at its centre if using keyboard navigation.
- **Field capture:** Choose Add or Move, then Use my GPS. On localhost or HTTPS,
  explicitly allow the browser's location prompt. The device's accuracy estimate
  must be 50 m or better; review the actual entrance before saving.
  The coordinate is staged in the draft, not transmitted until Save.
- **Paste a list:** Expand Import checkpoints in bulk. Paste one line per stop,
  e.g. from Excel, WhatsApp or a field notebook:

  ```text
  Name,Latitude,Longitude
  Water tank,12.942026,77.569701
  DVG umbrella,12.942164,77.569875
  ```

  Tab-separated spreadsheet rows, quoted CSV names, and
  `7. Watch tower - 12.943047/77.569151` also work. Coordinates must use up to
  seven decimal places. All lines are validated before any are added.
- **GPX:** Import GPX checkpoint waypoints from a file containing explicit
  `<wpt>` elements. Import the route geometry separately using the verified GPX
  route control. Track/route vertices are never silently converted to checkpoints.

All imports append to the draft, up to 200 checkpoints. These tools do not
automatically alter the stored route geometry, assign audio, publish, or
change existing quest rules. Check the ordered pin list, actual walking path,
audio and names; then Save walk route. If the route no longer matches updated
checkpoints, import a reviewed GPX path or use the configured routing provider.

No paid geocoder, API key or new backend dependency is needed. Street tiles
are optional and limited to the visible viewport; use a suitable approved
tile provider before high-volume production usage. GPS is permission-gated;
camera and microphone remain disabled.

## Splash animation

The existing brand wordmark is assembled in original CSS layers: initial
letter reveal, two staggered footprint stamps, remaining letters, subtitle,
and a complete motionless logo. 3.2-second maximum animation delay after
initial splash render for normal motion; reduced-motion users see the complete
static logo with a 250 ms delay. The animation runs from the existing local
wordmark; no video or additional network request is needed. Replay and normal
boot/session routing are preserved.

## Guide walkers along a specific path

A checkpoint is a named stop with its own location, audio and quests. A route
point is only a vertex in the ordered walking path; it has no audio or quest.
Use as many route points as necessary (2–5000) to follow actual bends, crossings
and entrances. Include the start, checkpoint entrances and finish in order.

- Under **Map action**, select **Draw route points**. Use **Start new path** to
  replace an existing path, click each bend in walking order, or use **Use my
  GPS** when physically there. Undo the last vertex or restore the saved path
  if needed. The orange dots are editing aids, not extra checkpoints.
- Expand **Paste ordered route coordinates** and paste latitude then longitude,
  one per line. Names are optional and ignored here. For example:

  ```text
  12.942205,77.570371
  12.942026,77.569701
  12.942251,77.569782
  12.942164,77.569875
  ```

  Numbered slash-separated field notes also work. Choose **Replace path from
  list**, inspect the preview, then save. The above coordinates are only an
  example excerpt, not a complete verified walk.
- Import a continuous GPX route/track recorded on a field walk. GPX checkpoint
  waypoints can be imported independently in the checkpoint section.
- If an approved pedestrian routing provider is configured, **Generate walking
  route** offers a route through the checkpoint coordinates. Review every
  segment before saving; it may not know local entrances or restricted paths.

Manual vertices are joined with straight segments, not snapped to streets.
The PWA displays numbered checkpoint pins and small direction arrows along
saved geometry (online and offline), instead of generating a marker for every
vertex. This is a route guide, not turn-by-turn navigation. Verify the path
on a real walk before publishing. Other clients do not gain the PWA's map
arrows automatically.
