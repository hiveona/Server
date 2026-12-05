# Single-player browser build

Runs the whole game, world included, inside your browser. There's no server: the world runs in a
Web Worker, and the unmodified client talks to it through a fake WebSocket. You can host it
as a static site (for example GitHub Pages) and play it on your phone.

## Build

```sh
npm install
npm run build        # pack the cache (needs Java 17)
npm run build:web    # builds the client (needs Bun) and writes the static site to dist/web/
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
- Renderer: GPU (the default; classic in Menu > Options on phones or the controls row on desktop). The 3D world is drawn by WebGL2 at the
  screen's real resolution (`webclient/src/graphics/GpuWorld.ts`). The client still walks the scene each frame to decide
  what's visible and what's under your finger, but stops painting pixels; it records each tile and model instead,
  and fills its 3D view with magenta. `fx.js` draws the recorded world with a depth buffer, textures and distance fog,
  then lays the client's picture over it with the magenta cut out (names, hitsplats, the interface).
  'Renderer: classic' is the default and keeps the 2004 software picture
- `bot.js` / `bot.css` are auto-play scripts. The HUD's Tasks sheet lists one script per tree, rock, fishing spot and
  monster found on the map ("Chop oaks", "Mine iron", "Net shrimps", "Fight cows"), grouped by skill. Each one shows the
  level it needs, or whether the tool is missing from your bag and bank. Tap one and it starts: it plays live, banks
  when the bag is full, uses only your own tools (bag, then bank), never buys anything, and stops and says why when it
  can't go on. Making scripts (cook, smelt, smith, fletch) take the ingredients from the bank, use them at the
  range, furnace or anvil (opening the door if it's shut) and answer the "what to make" question; spell scripts take
  runestones from the bank and cast Fireball, else Bolt. The Magic list starts with the runestone scripts (carve, soak at
  the Frost spring, fire in a furnace, grow with manaleaf). Fights can pick up drops (the Pick up loot switch) and bank them. The list and the work live in the world (`src/engine/AutoPlay.ts`; `AutoPlayKnowledge.ts` and `AutoPlayRecipes.ts` read the
  game's skill tables). Tapping a symbol or any spot on the world map offers "Walk here": the world finds a route
  across the island around water and walls (`AutoPlayRoute.ts`) and walks it in short legs. Tapping to walk stops it
- `hud.js` / `hud.css` are the game's only interface ("Clean frame"), styled as pixel-art stonework (carved-stone panels,
  gold Pixelify Sans lettering from `fonts/`, 12x12 pixel icons). Only two thin bars (health and run energy; tap
  the energy bar to run), a small button-free round minimap (tap it for the world map, which holds zoom, minimap zoom and
  face-north) and two thumb buttons in the bottom-right corner stay on top of the 3D view, which always fills the screen.
  Bag opens the 7x4 tile inventory lifted off the classic panel; Menu opens a 2x2 grid of icon tiles: Gear
  (Equipment/Combat/Spells), Skills, Tasks (the town job and the bot scripts) and Options (with a Music page). There is
  no chat log: the last three game messages float up at the bottom left and fade. Options and Music
  are HUD sheets too: brightness, music and effect volume, renderer and fullscreen; now playing, area music or my pick,
  and the track list. They press the classic tabs' buttons through the client (Client.hudAction, Client.hudComs). Shops use the bank's phone screen (tap an item for its price, then Buy or Sell 1/5/10). NPC dialogues and
  "what would you like to make?" menus are a card above the thumb buttons, drawn from the chatbox interface's parts
  (Client.hudComs): big answer buttons, item tiles, tap anywhere to continue. Every panel is the same stone card: above the thumb
  buttons in portrait, beside them in landscape. An active town job shows as a strip with its
  progress under the status box (the job varps are transmitted for this). Game messages are a few lines of text that fade.
  XP drops and level-ups use the game's own skill icons, cut out of the Stats tab once after login and kept in
  localStorage. Lighting is fixed to HD daylight. Taps go back to the client, hold = right-click; taps on or just beside
  the HUD never reach the world
- Portrait layout (the phone's main one): no Menu and no minimap. A bar of five buttons along the bottom (Bag, Gear,
  Skills, Island, Options), a card per party character just above it (task, skill level bar, bag fill, a green/amber/red
  light and why it stopped; tap another's card to play it, your own for "what next?": the best task per skill, the ones
  the next island project needs first, what unlocks next), the next island project along the top (tap it for the
  projects, Put in to give what you have), and a small map button with the area's name that opens the world map.
  The party cards' data comes from `Party.list()` (trained skill, level progress, bag slots)
- Party (`party.js` / `party.css`, world side `src/engine/Party.ts`): up to 3 of your characters play in the same world at
  the same time. A column of portraits on the left shows each one and what it's doing; tap one to play it, tap your own
  (or the last button) for the Characters sheet to add or remove one. Switching hands the client's connection to the other
  character (no logout), so the one you left keeps running its script. They share one bank: the first character's. The
  others skip the bank in their own saves while they share it, so nothing is counted twice. Party members never idle out.
  The roster is kept in localStorage (`singleplayer.party`), and the page logs the others in after you
- Offline progress (`src/engine/Offline.ts`): a character whose script was running when the game was closed, or when
  the phone put the tab to sleep, gets what it would have done meanwhile: at 70% of the pace that script had live
  (learned while it runs, banking walks included), for up to 12 hours, only while the bank and bag still hold what it
  uses up (raw fish, ore, bait, runestones), and fights end where health would have run low. Items go into the bank,
  xp through the normal level-ups. The pace and the save time ride in an optional trailer at the end of the save (still
  version 6, older builds skip it). After the tab slept, the world skips the missed ticks instead of racing through them.
  A "While you were away" card (`party.js`) shows each character's xp, levels, items made and used.
  Check it headless with `tools/offline/OfflineCheck.ts`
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
- Every skill can be trained to 99 on the island. The "skills" section of `Generate.ts` places what the wild land
  doesn't give by itself, on free ground with its own random stream (configs and scripts: `worldgen/configs/skills.*`,
  `worldgen/scripts/skills.rs2`):
  - Fishing: the island has its own fishing spots that stay put (the old world's spots wander off to its own waters).
    Spots you can't stand beside are dropped, and each kind is topped up: net and bait by Gullhaven and its jetty,
    cage and harpoon along the coast, big net and sharks off the dangerous shores
  - Mining and Smithing: sure veins of iron, silver, gold and coal (Bracken diggings, the farm quarry, Cragmouth
    mine) and rune and adamant in the Keep's black seam
  - Magic: the runestone quarry below Stonering Hill (rune essence for plain runestones) and the Frost spring on the
    old mind shrine site. The other rune altars are quiet old shrines now (the Magic rework replaced runes with runestones)
  - Crafting, Fletching, Herblore: Hesper's workshop in Brackenford (needles, moulds, spinning wheel, potter's wheel
    and oven), the tannery in Gullhaven, a flax field by Thornby, a sand pit on Gullhaven beach, a knife in the
    general store, and Sorrel the herbalist in Thornby (vials and ingredients); chaos druids at the nature shrine
    drop herbs
  - Magic: the rune shop also sells cosmic, nature and law runes, and the six teleport spells go to Brackenford,
    Gullhaven, Thornby, Cragmouth, Fenmarsh and the Hollow Keep
- Country roads are dirt tracks and village lanes are cobbles; their staircase edges are cut into diagonal half tiles
  and the grass along them is trodden muddy, so paths blend into the ground
- Buildings are stamped from the cache's generic kit (stone, whitewashed and timber walls; slate, tile,
  thatch and plank roofs) by `building(...)`, so moving or adding one is a one-line change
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

## Skills (the 12-skill overhaul)

The game has 12 skills, 10 of them live so far: Woodcutting, Mining, Fishing, Smithing, Crafting, Cooking, Melee,
Defence, Ranged and Magic (Farming and Carpentry come later). The engine still has the 2004 stats underneath, so old
content keeps working: `src/engine/entity/PlayerStat.ts` routes xp from a merged stat to the skill that absorbed it
(Strength to Attack, shown as Melee; Hitpoints to Defence; Fletching to Crafting; Herblore to Cooking; Runecraft to
Magic) and the merged stat mirrors that skill's level. Prayer, Firemaking, Agility and Thieving are cut: they stay at
level 1 and earn nothing. Thieving is gone from the game (no stalls, pickpocketing or its scripts), the island's
agility courses and Brackenford market are no longer built, and there is nothing to pray at. Old saves are converted on login (`Player.applySkillOverhaul`). The HUD draws its own Skills
sheet (Menu > Skills); the spellbook is Menu > Gear > Spells.
