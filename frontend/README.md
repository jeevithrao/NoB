# NoB — Neighbourhoods of Bangalore (React)

React + Vite port of NOB_Final4.html. All 17 screens, the same CSS (copied verbatim), the same data, animations and interactions.

    npm install
    npm run dev

## Place photos
Drop images into `public/images/` (or paste URLs into `src/images.js`):

| Place        | Main photo           | Gallery (detail page)                                   |
|--------------|----------------------|---------------------------------------------------------|
| Malleshwaram | malleshwaram.jpg     | malleshwaram-1.jpg, -2.jpg, -3.jpg                      |
| Basavanagudi | basavanagudi.jpg     | basavanagudi-1.jpg, -2.jpg, -3.jpg                      |
| Cubbon Park  | cubbon-park.jpg      | cubbon-park-1.jpg, -2.jpg, -3.jpg                       |
| MG Road      | mg-road.jpg          | mg-road-1.jpg, -2.jpg, -3.jpg                           |

Photos are loaded from each place's Wikipedia article automatically (no key). Put your own files above to override them. Missing photos fall back to the emoji tile.

## Layout modes
- Desktop: the app is shown inside a 320×680 phone frame with the prototype nav row above it.
- Phones (viewport ≤ 600px wide): the app fills the screen (100dvh), respects safe-area insets, and the frame, notch, caption and prototype nav row are hidden.

## Things to verify before launch
- Stop coordinates (`coords` in `src/data.js`), difficulty labels, audio-sample titles, tags and review counts are placeholders.
- Active Walk uses Leaflet + OpenStreetMap tiles (no API key). Audio playback is simulated.
- Settings → Photo credits lists the Wikipedia article behind each place photo.

## Live mode (backend connected)
Set `VITE_API_URL` (copy `.env.example` to `.env`) and the app loads real data from the API; leave it unset and it runs as the original prototype with `src/data.js`.
- `src/api.js`: API client (tokens, device id, errors). `src/live.js`: loads API data into the arrays the screens already use.
- The backend must allow the dev origin, e.g. `ALLOWED_ORIGINS=http://localhost:5173` (use `localhost`, not `127.0.0.1`).
- Wired: sign up, log in, log out, catalogue, walk detail with real audio sample, buy (mock payments), bookings, cancel, move to this device, passport, notifications, profile, settings (preferences, export, delete).
- Also wired: sign in with an emailed code, forgot/reset password, "Leave review" on past bookings, and Google sign-in (set `VITE_GOOGLE_CLIENT_ID`; without it the button explains it is not set up).
- Not wired yet: Razorpay checkout (pay button works with mock payments only).
- Walking (live): downloads and caches every stop's audio, plays real audio, advances on arriving inside a stop's trigger radius (or "Next stop"), batches `arrived` / `audio_started` / `audio_finished` events, keeps the screen awake, and completes the walk with rating, like and comment on the finish screen. Ending early asks for confirmation, because a completed walk cannot be replayed.
- PWA: installable, offline app shell, cached walk audio. See `../docs/PHONE.md`. The service worker only registers in production builds (`npm run build`).

## Offline walks
The first online start of a walk saves its package (stops, coordinates, audio links) on the phone and the audio in the Cache API. After that the walk can be started and finished with no signal: events and completion are kept in `localStorage` (`nob.pending`) and sent when the connection returns (`online` event or next app start). Limits: the catalogue itself still needs a connection to load after a full page reload, and rating/liking needs a connection. Test: `python3 frontend/e2e/offline_walk.py`.

## Navigation reliability (beta)

The active walk uses the immutable, downloaded route. During a saved-map lookup or renderer load, no online raster layer is created. When lookup fails or the map does not cover the route, a labelled route-only map remains available; configure `VITE_ONLINE_TILE_URL` only for a reviewed, authorized provider with compatible attribution. Online raster tiles are not saved by the service worker; offline maps use the separately downloaded verified PMTiles archive.

The start gate uses a fresh location and the configured stop radius. For automated arrival, the reported uncertainty must fit inside the radius (accuracy at most 25 m, fix age under 20 s). Weak, lost or revoked location offers manual confirmation at the start and manual Next stop during the walk. Overlapping stops require manual advancement. A warning when confidently more than 60 m from recorded geometry is advisory only. Thresholds need real device field testing.

`VITE_ROUTER_URL` is optional and should be set only after reviewing a pedestrian routing provider's terms, attribution and GPS privacy implications. Without it, no GPS coordinates are sent to a routing service automatically: the start gate shows labelled straight-line distance and an explicit Google Maps directions link. A configured provider supplies only transient, cancellable estimates for the starting point. It cannot replace recorded walk geometry. The live start gate also uses the configured raster URL rather than automatically adding public OSM tiles.
