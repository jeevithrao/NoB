# CP3.1 — Offline basemap architecture and dependency gate

## Decision
Use MapLibre GL JS with a PMTiles v3 MVT archive, derived from a pinned Protomaps basemap release (OSM + Natural Earth), hosted by NoB on immutable first-party paths. Candidate versions: maplibre-gl 6.21.0 and pmtiles 4.5.0, both BSD-3-Clause per npm. Do not adopt the candidate lock until security, build and browser checks pass. Current Leaflet UI stays operational; no renderer switch in this checkpoint.

Sources reviewed 2026-12-11:
- https://maplibre.org/maplibre-gl-js/docs/examples/pmtiles-source-and-protocol/
- https://docs.protomaps.com/pmtiles/maplibre
- https://pmtiles.io/typedoc/interfaces/Source.html
- https://docs.protomaps.com/basemaps/downloads
- https://docs.protomaps.com/basemaps/layers
- https://operations.osmfoundation.org/policies/tiles/
- https://www.npmjs.com/package/maplibre-gl?activeTab=versions
- https://www.npmjs.com/package/pmtiles?activeTab=versions

Public OSM tile service must not be prefetched or scraped for offline maps. Use a licensed extract; retain OSM attribution in online and offline rendering, provenance and ODbL notices. Verify source release and layer schema before extraction; inspect actual footpaths, roads, water, buildings, parks and local labels at walking zooms. No claim that map data is a verified pedestrian route. Existing CP2 route geometry is authoritative.

## Release contract
A schema-1 manifest gives region, revision, source date, bounds [west,south,east,north], zoom range, exact byte size, SHA-256, format and layer schema. Archive path is /maps/bengaluru/<revision>/<sha256>.pmtiles on the same origin. Deploy through same-origin hosting or reverse proxy; no arbitrary URLs. 64 MiB provisional per-archive cap, not a measured city extract size. If coverage/size fails, split into neighbourhood packs in a later schema rather than quietly omit routes. Reject unsupported schemas, malformed coordinates or metadata. Test coverage against every route vertex and stop, not just start point. Map data is public and separate from paid audio/route/session data.

## Offline storage and rendering
CP3.2: generate pinned Bengaluru extract with pmtiles CLI from a permitted upstream archive or licensed OSM extract, run archive verify, inspect actual bounds and schema, compute hash/size; add release manifest and local first-party distribution. Do not commit a giant binary to Git. Initial extent and zoom range must be measured against actual published tours plus buffer. CP3.3: explicitly download full archive (not a tile prefetch loop), verify size, digest and PMTiles header, stage in IndexedDB/OPFS as a Blob/File, atomically switch verified metadata and preserve older verified archive on failure. Do not claim the storage estimate guarantees space; handle quota and eviction. Local Source reads byte ranges via Blob.slice, never networks. Persist archive separately from walk content. Self-host all style assets, fonts/glyphs and sprites used by offline layers; no hidden CDN fetches. Use a minimalist style preserving NoB palette; label fallback if glyphs unavailable. Never fetch remote maps automatically when an offline archive is missing/corrupt; route-only fallback. CP3.4: feature-gated MapLibre renderer behind current map area, preserve fit route, numbered stops, live GPS, accessibility, reduced motion and audio layout. Keep Leaflet route-only fallback for WebGL failure. Start-gate online directions remain separate; routing service policy/privacy review before production. CP3.5: settings size, download/remove/update, coverage and status. CP3.6: real archive render, offline/reconnect, cache eviction, Android/iOS, WebGL disabled, actual walking test, performance and migration review.

## Candidate gate
Isolated workflow resolves exact package versions, runs existing unit tests and security gate, builds a temporary Vite entry with actual imports and exercises WebGL load, PMTiles registration and local byte-range adapter in Chromium. This is NOT a real map render test: the synthetic blob is not a valid PMTiles archive and no tiles are read by the renderer. No production dependencies, lockfile, Vite config, service worker, map UI or hosting changed. The artifact contains candidate package/lock and audit results; adopt only after inspection. No external basemap downloads in CI. Local range adapter requires caller-side SHA-256 and header verification before use; it cannot authenticate a release itself. Full cold-start offline, immutable audio bytes, concurrent multi-tab outbox writes and physical-device validation remain outstanding from CP2.
