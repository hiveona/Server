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
- `client/` is the game client (LostCityRS/Client-TS), with HD changes marked `// [hd]`:
  the 3D view can render at 2x into `HdView`, with a depth buffer (fog, sky) and a list of
  fire/torch positions (firelight). View distance is configurable. Quality is picked under the game.
- Saves happen on logout, every 30 seconds, and when the tab is hidden

## Modding

World settings (XP rate, members, admin commands) are in `WEB_ENV` at the top of `build.ts`.
Content changes in `data/src` take effect after `npm run build && npm run build:web`.
