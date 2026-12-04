# Web client source (Lost City Client-TS, branch 225 @ 3c6d999) with mobile controls

This is the TypeScript source of `public/client/client.js`. Edit here; `npm run build:web` (or
`npm run build:client` from the repo root) rebuilds it. The built file is not committed.

## Mobile controls (custom)
- Tap: left click (walk / default action)
- Hold ~0.3s: options menu opens while your finger is still down (short buzz on Android)
- One-finger drag on the game view: turn and tilt the camera, following your finger (in colony view: pan over the ground)
- Flick and let go: camera keeps gliding, then slows down
- Pinch: zoom in and out (saved between sessions); mouse wheel zooms on desktop
- Colony view (Colony/Follow button under the minimap, on by default): the camera looks down from above and stays
  with a survivor until you pan; tapping a portrait moves it to them (`Client.hudColonyView`, `hudLookAt`)
- Tap or click the compass: camera turns to face north
- Drag in inventory and other panels: drag and drop, as before

Code: `src/client/GameShell.ts` (gestures), `Client.updateOrbitCamera` / `drawScene` (camera),
`World3D.init` (visibility precomputed for the whole zoom range so zooming out shows no gaps).
Page: `view/client.ejs` scales the game to fit the phone screen.
