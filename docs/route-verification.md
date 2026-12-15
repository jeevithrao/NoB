# CP6.2 — Route verification and candidate generation

This workflow is independent of narration and payment integration. It creates
review-only local files; it does not create or publish any tour, modify a database,
request a customer's GPS, or invent actual stops. The three approved neighbourhoods
are Malleshwaram, Basavanagudi and RT Nagar. Start with Basavanagudi (13 actual
stops supplied by the content owners), then the others once their routes exist.

## 1. Fill the stop verification ledger

Copy `docs/stop-ledger-template.csv` to a private working directory (not Git) and
edit it in a spreadsheet or text editor. Fill one row per actual stop, in narration
order. Save as UTF-8 CSV; the header must be unchanged. The supplied template has
no example coordinates or placeholder walk content. Required columns:

| Column | Meaning |
|---|---|
| order | Consecutive 1–13 for Basavanagudi |
| stop_name, entrance | Actual stop name and precise entrance or meeting place; avoid building-centroid guesses |
| latitude, longitude | Verified decimal coordinates; separately supplied, not GeoJSON order |
| source_url, source_date | Evidence URL and date checked (YYYY-MM-DD) |
| confidence | high, medium, or low |
| public_access | yes, no, or unknown; do not assume restricted premises are public |
| opening_hours, accessibility | Actual hours, exceptions, access/steps/crossings, or explicitly `unknown` |
| field_status | pending or verified |
| field_verified_by, field_verified_date | Leave both empty while pending. Required for verified. Record the real reviewer and date. |
| notes | Closures, crosswalks, route issues, recording filename/order, permissions, uncertainties |

The ledger is evidence for the team, not permission to publish; never commit real
reviewer names or private media/notes without owner agreement. Draft route import
must use an actually inspected walking path, not simply connect stop dots.

## 2. Generate a route candidate

Prefer an actual recorded continuous GPX track of the walk. Copy it and the filled
ledger into a private directory outside the repository. From the repo root in
PowerShell (substitute your own paths):

```powershell
python scripts/route_candidate.py --walk Basavanagudi --expected-stops 13 --ledger "$env:USERPROFILE\Footnotes-content\basavanagudi-stops.csv" --gpx "$env:USERPROFILE\Footnotes-content\basavanagudi-track.gpx" --output "$env:USERPROFILE\Footnotes-content\basavanagudi-review-01"
```

Alternatively use a previously obtained OSRM-compatible pedestrian response JSON
with `--router-response PATH --response-source "provider and date"` instead of
`--gpx`. If a provider has been explicitly approved under its terms/privacy policy,
you may replace `--gpx` with `--router-url HTTPS_FOOT_ROUTE_BASE --allow-network`.
That opt-in sends *only curated stop coordinates*, not customer GPS, to the chosen
provider. No default network endpoint, redirects, auto-publish or automatic
straight-line route fallback. Do not invoke a public routing service before that
approval; use the GPX workflow for now.

The validator checks contiguous order and count, evidence fields, finite/range
coordinates, distinct stop entrances, one continuous GPX track/route, 2–5000 route
vertices, route endpoint proximity and ordered stop proximity. For router responses
it also checks success, waypoint count/order and snapping, positive leg metrics,
leg/total consistency and geometry length. A provisional 40 m maximum snapping
tolerance can be explicitly adjusted from 5 to 100 m; this is not a safety or GPS
accuracy guarantee. Repeated/crossing routes can be ambiguous; human review is
required. Failure exits nonzero without creating a candidate. Results never
replace an existing candidate directory.

Outputs:
- `route.geojson`: GeoJSON LineString in backend `[longitude, latitude]` order.
- `route.gpx`: compatible with the Admin Studio GPX importer.
- `review.json`: source and ledger checksums, stop evidence, approximate route
  length, per-stop proximity/order checks, provider metrics (when applicable),
  and outstanding review items. Status always `candidate_only`.

## 3. Verify before saving/publishing

1. Review map geometry, exact entrances, crossings/sidewalks, barriers, restricted
   gates, accessibility, hours/closures and actual walking time in person.
2. Add/update the actual ordered stops in the appropriate admin draft; match the
   audio files to the same stop order when content is ready.
3. In **Edit draft route**, import `route.gpx`, inspect the displayed stop positions
   and path, then save the versioned draft. No direct SQL or publication bypass.
4. Review publication checks, distance/time, description and audio; only publish
   when both owners approve actual content and physical route. Never use the
   candidate validator as proof that pedestrian access is safe or legal.
5. Re-download a new package for a new walk and check older authorized saved
   packages still render their own immutable route; test online/offline on a phone.

Run the no-network, no-database synthetic regression tests:

```powershell
python scripts/test_route_candidate.py
```
