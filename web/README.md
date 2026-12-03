# Single-player browser build

Runs the whole game, world included, inside your browser. There's no server: the world runs in a
Web Worker, and the unmodified client talks to it through a fake WebSocket. You can host it
as a static site (for example GitHub Pages) and play it on your phone.

## Build

```sh
npm install
npm run build        # pack the cache (needs Java 17)
npm run build:web    # writes the static site to dist/web/
```

To test locally, serve `dist/web/` with any static file server, e.g. `npx serve dist/web`.

## How it works

- `entry/world.ts` loads the game data and starts the world in a worker
- `shims/` contains browser stand-ins for Node modules. `memfs.ts` is an in-memory `fs` that
  mounts `game.pack.gz` and saves `data/players/*` to IndexedDB
- `bootstrap.js` starts the worker, swaps `window.WebSocket` for a local one and maps
  the client's cache URLs to static files
- `fx.js` draws the game through a WebGL shader: color grading, bloom, vignette, day/night
- `hud.js` / `hud.css` are the mobile HUD: the 3D view fills the screen (or fits it, from More) with a
  modern glass HUD on top: ring orbs, a round minimap with a compass arrow, an icon dock, a 7x4 tile
  inventory (item pictures lifted off the classic panel) and a chat list. Other panels and dialogues are live
  copies of the classic layout. Taps go back to the client, hold = right-click. Phones get it by default;
  "Classic layout" in the More menu switches back
- One character per phone: each browser keeps its own save and logs straight in (no login screen).
  Loading and logging out show a simple cover with "Tap to play" instead
- Saves happen on logout, every 30 seconds, and when the tab is hidden

## Modding

World settings (XP rate, members, admin commands) are in `WEB_ENV` at the top of `build.ts`.
Content changes in `data/src` take effect after `npm run build && npm run build:web`.
