<div align="center">

# Wenmoor: a single-player RSPS that runs in your browser

**A RuneScape 2004 private server (Lost City / 2004Scape engine) turned into a mobile game with its own island.**<br>
The whole server runs inside the browser, so it needs no hosting, no database and no login server.
Fork it and you have your own RSPS live on GitHub Pages in minutes.

<a href="https://hiveona.github.io/Server/"><img alt="Play now in your browser" src="https://img.shields.io/badge/%E2%96%B6%20Play%20now-in%20your%20browser-e8b04a?style=for-the-badge&labelColor=1d2733"></a>
<a href="#make-it-yours"><img alt="Fork it" src="https://img.shields.io/badge/Fork%20it-start%20your%20own%20RSPS-4fa36b?style=for-the-badge&logo=github&labelColor=1d2733"></a>
<a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-6b8cae?style=for-the-badge&labelColor=1d2733"></a>

<br><br>

<img src="docs/media/island-tour.webp" alt="A short tour of Wenmoor: the start cove, the hearth camp, the waterfall and sailing the boat" width="720">

<br>

<img src="docs/media/phone-hearth-camp.jpg" width="19%" alt="The hearth camp on a phone">
<img src="docs/media/phone-cove-waterfall.jpg" width="19%" alt="The cove waterfall">
<img src="docs/media/phone-redwood-vale.jpg" width="19%" alt="Redwood Vale">
<img src="docs/media/phone-capwood.jpg" width="19%" alt="The Capwood, a giant mushroom grove">
<img src="docs/media/phone-hud.jpg" width="19%" alt="The phone HUD">

</div>

## What is it?

You wash up on Driftwood Cove with nothing. Gather by hand, build up your camp, then open the rest of the island
one area at a time. Wenmoor is made to be played in portrait on a phone, a few minutes at a time, and it keeps
working while you're away.

- **One handmade island, ten areas.** From the start cove to Redwood Vale, Thornwood, Gull Bay, the Highland Moors,
  Spore Marsh, Greyspine and the Ash Fields. Each area opens with an island project (saw through the fallen tree,
  build a rope bridge, burn back the thorns...).
- **Start with nothing.** Chop and mine bare-handed, then earn real tools. Your hearth camp starts bare and grows
  a smelter, an anvil, a craft corner and a trader as you build them.
- **A dozen skills**, from woodcutting, mining and fishing to smithing, fletching, herblore and magic with original
  runestone spells, plus melee, ranged and magic gear ladders.
- **Idle friendly.** Tap a task ("Chop oaks", "Mine iron", "Fight cows") and your character plays it, banks when full
  and stops to tell you why when it's stuck. Progress keeps going while the game is closed.
- **A party of three** characters sharing one bank, working side by side.
- **Sail a boat**, tend campfires for warmth buffs, and take on two bosses: the Sporewyrm in its mushroom grove and
  the Hollow King at the end of the island.
- **Modern look on a 2004 engine**: a WebGL2 renderer with smooth terrain, water with foam and shallows, swaying
  trees and a far view of the whole island.

<p align="center">
  <img src="docs/media/sporewyrm.webp" width="49%" alt="Fighting the Sporewyrm and its caplings">
  <img src="docs/media/hollow-king.webp" width="49%" alt="The Hollow King throwing fire">
</p>
<p align="center">
  <img src="docs/media/sea-stacks-and-boat.jpg" width="49%" alt="Sea stacks and the boat at Driftwood Cove">
  <img src="docs/media/redwood-vale.jpg" width="49%" alt="Redwood Vale">
  <img src="docs/media/capwood.jpg" width="49%" alt="The Capwood">
  <img src="docs/media/moors-river.jpg" width="49%" alt="A river on the Highland Moors">
</p>

## Why RSPS developers fork this

- **No server to host.** The full 2004 game server (world, NPCs, combat, skills, RuneScript runtime) runs in a Web
  Worker. The unmodified 2004 client talks to it through a stand-in WebSocket. Your private server is just static
  files: GitHub Pages hosts it for free, and saves live in the browser (IndexedDB).
- **Plays on phones.** A touch HUD built for portrait screens (bag, bank, shops, dialogues, world map), on top of the
  real 2004 client.
- **A modern renderer for the 2004 client.** Optional WebGL2 world renderer: smooth terrain, water with foam,
  swaying trees, far view, colour grading. Switch back to the classic software look in the options.
- **A seeded island generator.** Terrain, areas, gates, camps and skill spots come from `tools/worldgen/Generate.ts`.
  Change the seed and you have a new map.
- **Bots and idle play built in.** Auto-play scripts for every skill and monster, offline progress while the tab is
  closed, and a party of three characters with a shared bank.
- **Plain RuneScript content.** New items, NPCs, shops, skills and bosses are `.rs2` scripts and config files in
  `data/src/scripts/`, compiled by the usual Lost City pack tools.
- **TypeScript all the way down**: engine (`src/engine/`), client (`webclient/`), tools (`tools/`).

## How it works

The 2004 client thinks it is talking to a game server over a WebSocket, but that socket is a local stand-in for a
world running in a Web Worker in the same page. Built on the open source [Lost City](https://github.com/LostCityRS)
engine and web client (the 2004Scape project). The island, its places, names and content are original.

## Make it yours

### 1. Fork and get your own playable copy (no coding)

1. Press **Fork** at the top of this page.
2. In your fork, open the **Actions** tab and press **"I understand my workflows, go ahead and enable them"**.
3. Open **Actions > Deploy > Run workflow**. It builds the game (about 5 minutes) and publishes it to a `gh-pages` branch.
4. Open **Settings > Pages**, set the source to **Deploy from a branch**, branch **`gh-pages`**, folder **`/ (root)`**.

Your island is now live at `https://<your-name>.github.io/<repo-name>/`, and every push to `main` updates it.

### 2. Build and play it on your computer

Needs Node 22, Java 17 and [Bun](https://bun.sh).

```sh
npm i
npm run build        # pack the game data (~17 s)
npm run build:web    # write the static site to dist/web/
npx serve dist/web   # play it at http://localhost:3000
```

### 3. Ideas for your own version

- **A new island**: `npm run worldgen -- --seed 1234` grows different terrain from the same rules
  (`tools/worldgen/Generate.ts`). Use `--seed 2004` to get this island back.
- **New items, monsters and skill spots**: plain config files and RuneScript in `data/src/scripts/`.
- **New tasks for the auto-play**: `src/engine/AutoPlay.ts`.
- **Go back to multiplayer**: the original Lost City server entry points (`src/app.ts`, `login.ts`, `friend.ts`) are
  still in the repo next to the browser build.
- **A different HUD or look**: `web/hud.js`, `web/hud.css` and the renderer in `web/fx.js`.

The full map of where things live, the commands and the house rules is in [CLAUDE.md](CLAUDE.md) (it doubles as a
guide for AI coding agents, which work well on this repo). How the web build and phone HUD fit together:
[web/README.md](web/README.md).

## Contributing

Pull requests and forks are welcome. Keep the world original (our own places, names and art), keep the phone
portrait layout first, and keep PRs small. Every PR is type checked, built and booted by
[the Check workflow](.github/workflows/check.yml) before it can merge.

## License

MIT, see [LICENSE](LICENSE). Based on [Lost City](https://github.com/LostCityRS) (MIT).

Wenmoor is an unofficial fan project for learning and preservation. It is not affiliated with or endorsed by Jagex.
RuneScape is a trademark of Jagex Ltd.
