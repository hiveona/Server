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
- `fx.js` draws the game through a cheap WebGL shader (one texture read per pixel): color grading, vignette,
  day/night. It only redraws when the game has drawn a new frame
- Renderer: GPU (beta), in More (phones) or the controls row (desktop). The 3D world is then drawn by WebGL2 at the
  screen's real resolution (`webclient/src/graphics/GpuWorld.ts`). The client still walks the scene each frame to decide
  what's visible and what's under your finger, but stops painting pixels; it records each tile and model instead,
  and fills its 3D view with magenta. `fx.js` draws the recorded world with a depth buffer, textures and distance fog,
  then lays the client's picture over it with the magenta cut out (names, hitsplats, the interface).
  'Renderer: classic' is the default and keeps the 2004 software picture
- `bot.js` / `bot.css` are bot scripts: a Scripts button under the status box opens a list (Woodcutter, Miner, Fisher,
  Fighter). Pick a target from what's nearby, set roam size, bank/drop/stop when the bag is full, stop rules and breaks,
  and the character plays it on its own while a small overlay shows runtime, XP/hr and items/hr. The work runs inside the
  world (`src/engine/AutoPlay.ts`), driving the same interactions a tap would, so all skill rules apply. Tapping to walk
  or act stops it, and idle logout is off while a script runs
- `hud.js` / `hud.css` are the mobile HUD, styled as pixel-art stonework (carved-stone panels, gold Pixelify Sans lettering
  from `fonts/`, 12x12 pixel icons, no blur): the 3D view fills the screen (or fits it, from More) with a
  HUD on top: one status box (hitpoints, prayer, run), a round minimap with a compass arrow, a labelled
  tab bar (Bag, Gear, Skills, Menu; a switch on top of the panel picks Equipment/Combat or Stats/Prayer/Magic), a 7x4
  tile inventory (item pictures lifted off the classic panel) and a chat list. The tab bar runs along the bottom in
  portrait and down the right edge in landscape. Other panels and dialogues are live
  copies of the classic layout. Taps go back to the client, hold = right-click. Phones get it by default;
  "Classic layout" in the More menu switches back. Portrait works too: the game fills the screen and the
  controls float along the bottom; the options menu becomes a bottom sheet. The minimap shows your arrow, a
  compass N on its rim, the area name, and a button for the island's world map. Other tabs (prayer, magic,
  stats, equipment...) are the classic panels with their stone background removed
- One character per phone: each browser keeps its own save and logs straight in (no login screen).
  Loading and logging out show a simple cover with "Tap to play" instead
- Saves happen on logout, every 30 seconds, and when the tab is hidden

## The island

The single-player world is a generated island, not the 2004 map. `npm run worldgen -- --seed 1234`
writes it into map squares 20-25 x 30-35 (`data/src/maps/m2*_3*.jm2`, which the original world does
not use) plus `data/src/scripts/worldgen/configs/worldgen.constant`. Then `npm run build && npm run build:web`.
Leave out `--seed` for a random one. It also writes `web/worldmap/island.png` and `island.json`, the
world map and area names the phone HUD shows.

- Layout: the island of Wenmoor is designed, not a random blob. The coast lobes and bays, the
  Greyspine Mountains (with a pass), the rivers (Bracken, Fen, Thorn, and Mirrormere lake), the roads and
  the regions are all set at the top of the terrain section of `Generate.ts`; the seed only adds the
  wiggles, bumps and where each tree and rock goes. Regions: Thornwood (forest, west), Bracken farms and
  Gullhaven bay (south), Fenmarsh (swamp, east), the Greyspine (north) and the Hollow Keep (a headland
  reached by a causeway, north-east)
- Difficulty comes from the region (`PLACES`): trees, ores and monsters are easy round the villages and farms
  and get harder through the forest, the marsh and the mountains, hardest at the Hollow Keep
- Three small villages instead of one town, each a winding lane with a green and a well:
  Brackenford (start; bank, the Bracken Arms inn with a range, general store, smithy with furnace and
  anvils, chapel), Gullhaven (tackle shop, Ned's provisions, harbour bank booths, a jetty) and Thornby
  (bowyer, outfitter, axes, runes and staves). Shopkeepers are in
  `data/src/scripts/worldgen/configs/brackenford.npc`
- Landmarks: standing stones on Stonering Hill, the woodcutter's lodge, the Cragmouth forge past the pass,
  the Fenmarsh ruins and graveyard, and the Hollow Keep
- Modern-day reskin (the `modern` branch): the villages are Bracken Heights (downtown), Gullhaven Docks and
  Thornby Retail Park. Roads are asphalt and village lanes are concrete sidewalk (`asphalt`, `sidewalk` and `tarroof`
  in `data/src/scripts/floors/overlay.flo`). Walls are the plain cache wall retextured as brick, stucco, concrete or
  clapboard siding (`data/src/scripts/worldgen/configs/modern.loc`); the five textures (`m_*.png`) take slots
  that only elf and mummy content used. Shops and offices are two storeys with a flat tar roof (a floor
  laid on the level above, so it hides like any roof when you step inside); houses keep shingle roofs
- Road edges are cut into diagonal half tiles and the grass along them is trodden muddy, so paths blend into the ground
- Buildings are stamped by `building(...)` from a style (wall, window, roof, `flat`, `storeys`), so moving or adding
  one is a one-line change
- Scenery: grass tufts, flowers, ferns, bushes, mushrooms, stumps, boulders and lily pads, by area
- Everyone who logs in outside the island (new characters, old saves) is moved to Brackenford; new
  characters skip the tutorial and get a starter kit. Dying respawns you there
  (`data/src/scripts/worldgen/scripts/worldgen.rs2`, `login.rs2`, `death.rs2`)
- The web build only packs the island's map squares (`WEB_ISLAND_ONLY=false npm run build:web` keeps the
  whole 2004 world). That is ~300 NPCs instead of ~6,000 for the world thread to run, and a smaller download
- Not changed: quests, spells and teleports still point at places in the old world, which the web build no longer loads

## Modding

World settings (XP rate, members, admin commands) are in `WEB_ENV` at the top of `build.ts`.
Content changes in `data/src` take effect after `npm run build && npm run build:web`.
