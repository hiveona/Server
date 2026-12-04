# Wenmoor

A single-player browser game (played on a phone) built on the Lost City 2004 engine and client. The whole
world runs in a Web Worker; there is no server. Deployed as a static site to GitHub Pages
(https://hiveona.github.io/Server/).

## Rules

- **The world must be original.** No RuneScape maps, towns, buildings, names or art on the island, even renamed.
  Our content is the `wm_*` / worldgen configs and the island map.
- The phone HUD (`web/hud.js`) is the only interface. Portrait first. Don't bring back removed buttons (chat log,
  tab bar, map button, classic layout).
- Bots (auto-play) never buy things, use only bag + bank (or storage chests), and stop and say why when stuck.
  Offline progress exists (`src/engine/Offline.ts`): scripts keep earning while the game is closed.
- Only map squares 20-25 x 30-35 exist. `data/src/scripts/areas/`, `quests/` and `minigames/` hold only the leftover
  2004 scripts that live content still calls, plus configs other content refers to by name. Don't build on them.
  Random events are removed (only configs other content names remain in `macro events/configs`) and clue scroll
  drops are switched off (they sent players to the old map).
- About 3,600 unused 2004 scenery/NPC/item/animation configs were removed; their names stay in `_unpack/removed.*` as
  empty stubs so ids never shift. Give new things new names instead of reusing those.
- Music: one track per island map square (`music/configs/musicregion.dbrow`, triggers in `music/scripts/move.rs2`).
  A track's name is its file name in `data/src/songs/` (spaces become `_`).
- Several threads work at once. Keep PRs small and don't reformat files you aren't changing.

## Commands

```sh
npm i                    # ~25s
npm run build            # clean pack of data/src -> data/pack (Java 17, ~17s). Always clean, so no stale .dat files
npm run build:web        # builds the client (bun) + engine bundle into dist/web (~5s)
npm run shot -- --size portrait --cmd "::tele 0,23,33,10,10" --out shot.png   # headless phone screenshot
npm run shot -- --check  # smoke test: game loads and logs in with no page errors
npm run check            # type check + lint
npm run worldgen -- --seed 2004   # regenerate the island. ALWAYS pass --seed 2004 or the island changes
```

Useful cheats (typed by `--cmd`, dev build only): `::tele level,mx,mz,lx,lz` (Brackenford centre `0,23,33,0,0`,
Gullhaven `0,22,31,50,44`), `::give <obj> <n>`, `::setvar <varp> <n>`, `::~<debugproc>`.
From the page: `window.gameClient` (the client), `window.singlePlayerBot(cmd)`, `window.singlePlayerParty(cmd)`.

## Where things live

| What | Where |
| --- | --- |
| Game content (RuneScript `.rs2` + configs `.obj .npc .loc .enum .dbrow .if ...`) | `data/src/scripts/<area>/{scripts,configs}` |
| Skills | `data/src/scripts/skill_<name>/` (XP values are in their `.dbrow`/configs). Magic runestones: `skill_magic/scripts/runestones.rs2` |
| Our own content (villages, town jobs, farming, skill spots, shops) | `data/src/scripts/worldgen/` |
| Items | `*.obj` configs next to the skill/feature that uses them; icons are drawn from 3D models in `data/src/models/obj/` |
| Name -> id tables | `data/src/pack/*.pack` (and `*.order`). **New config names must be added here by hand** or the compiler says "could not be resolved" |
| Island generator (terrain, villages, buildings, map symbols, skill spots) | `tools/worldgen/Generate.ts` -> `data/src/maps/m2*_3*.jm2`, `worldgen.constant`, `web/worldmap/island.{png,json}` |
| Model generators (logs, fish, herbs icons) | `tools/models/*.mjs` |
| Engine (TypeScript) | `src/engine/` (`World.ts` main loop, `entity/Player.ts`, `script/` RuneScript runtime and opcodes) |
| Colony work (survivors pick jobs from priorities + storage targets; Work sheet) | `src/engine/Colony.ts`, `renderWork` in `web/hud.js` |
| Needs (food, rest, mood) and the day/night clock | `src/engine/Needs.ts` (run by Colony), night wash + clock in `web/hud.js` |
| Building (blueprints placed from the colony view, survivors put them up; beds, walls, fires, chests) | `src/engine/Build.ts` (run by Colony), `renderBuild` in `web/hud.js`, outline `drawBuildGhost` in `Client.ts`. The page saves what's built in localStorage |
| Bots / auto-play, one-off tasks | `src/engine/AutoPlay.ts` (+ `AutoPlayRecipes.ts`, `AutoPlayKnowledge.ts`, `AutoPlayRoute.ts`); page side `web/bot.js` |
| Party (3 characters, shared bank) | `src/engine/Party.ts`, `web/party.js` |
| Phone HUD (bag, menu, sheets, shops, bank, dialogues, map) | `web/hud.js`, `web/hud.css` |
| Rendering (GPU renderer, colour grading) | `web/fx.js`, `webclient/src/graphics/GpuWorld.ts` |
| Web build, worker startup, browser shims | `web/build.ts`, `web/bootstrap.js`, `web/entry/world.ts`, `web/shims/` |
| Game client (2004 client, TypeScript) | `webclient/src/` (`client/Client.ts` has our `hud*` helpers). Built into `public/client/client.js` by `npm run build:client`; that file is not committed |
| Cache packer | `tools/pack/` |

More detail on the web build and HUD: `web/README.md`. Mobile controls: `webclient/MOBILE.md`.

## Gotchas

- `AutoPlay` must be imported last in `World.ts` (then `Party`, then `Colony`), and after World in `web/entry/world.ts`, or the worker breaks.
- A new model id needs entries in both `data/src/pack/model.pack` and `model.order`.
- New floor/underlay types must be added to `flo.pack` by hand.
- `npc_death` runs as an npc script: varps written there need `protect=no`.
- Headless Chromium only has software WebGL, so the GPU renderer is slow in screenshots. That's expected.
- The cloud proxy blocks hiveona.github.io: test against a local build, not the live site.

## Deploy

Merging to main deploys: `.github/workflows/deploy.yml` builds, boots the game, and force-pushes `dist/web/` to the
`gh-pages` branch that GitHub Pages serves. So a merge is a release. Don't push to `gh-pages` by hand.
PRs run `.github/workflows/check.yml` (check, build, build:web, smoke test).
