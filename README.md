<div align="center">

# Wenmoor

**A cosy island survival-and-skilling game that runs entirely in your phone's browser.**<br>
No install, no account, no server. Fork it and you have your own island.

<a href="https://hiveona.github.io/Server/"><img alt="Play now in your browser" src="https://img.shields.io/badge/%E2%96%B6%20Play%20now-in%20your%20browser-e8b04a?style=for-the-badge&labelColor=1d2733"></a>
<a href="#make-it-yours"><img alt="Fork it" src="https://img.shields.io/badge/Fork%20it-make%20your%20own%20island-4fa36b?style=for-the-badge&logo=github&labelColor=1d2733"></a>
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

## How it works

The whole game world runs inside your browser, in a Web Worker. The 2004 client thinks it is talking to a server
over a WebSocket, but that socket is a local stand-in. So the game is just static files: GitHub Pages hosts it for
free, and saves live in your browser (IndexedDB).

It is built on the open source [Lost City](https://github.com/LostCityRS) engine and web client (TypeScript), with
content written in RuneScript. The island itself (terrain, areas, gates, camps and skill spots) comes from a seeded
generator, so you can grow a whole new island from a different seed.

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
