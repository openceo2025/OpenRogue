# Open Rogue Project Guide

## Purpose Of This Document

This file is the product and engineering authority for future work in this workspace. `README.md` should explain how to run the current build; this file explains what Open Rogue is becoming, what to build next, and which tradeoffs to make.

The current proof of concept is evidence and reusable scaffolding, not a finished product specification. If code and this direction disagree, preserve user data and working behavior, then move the code toward this direction in small, tested steps.

The roadmap, its tasks, and the notes an implementer needs live in `docs/plan/` (written in Japanese). Start with `docs/plan/README.md`.

## Product Definition

Open Rogue is a spreadsheet-driven roguelike with an immediately playable runtime. Its built-in game is a turn-based dungeon crawl in the tradition of Japanese mystery-dungeon games, and it comes first: it must be worth playing for its own sake, because it is both what people play and the template creators start from (see the 2026-12-07 decision). Creators define the whole game in spreadsheet workbooks, and people and external AI coding agents work on the same workbook files.

Its first customer is a creator who has characters, enemies, items, and scenario ideas but does not want to learn a general-purpose game engine before trying those ideas. The product must help that creator go from an idea to a short, shareable roguelike scenario, then revise it through play.

In one sentence:

> Open Rogue lets a person—working in a spreadsheet or through an external AI agent such as Codex—create a small roguelike, safely test each change, and share the playable result.

The initial promise is deliberately narrow:

> A new creator can make a distinct 5-10 minute roguelike scenario, play it, revise it, and export or share it without writing code.

Open Rogue is not:

- a closed game: the built-in dungeons are the flagship, and every enemy, item, floor, and drawing in them stays workbook data that an override can replace;
- a general-purpose 2D or 3D game engine;
- a chat wrapper that produces uninspectable game code;
- an AI client: Open Rogue itself does not call AI models or embed an assistant (see Decision Record);
- a general-purpose data editor: the browser's small entity workshop writes the same .fods format (see Decision Record);
- an asset generator with a weak game attached;
- a Pyxel or Phaser product whose identity depends on one renderer;
- a marketplace, social network, or multiplayer platform before the authoring loop works.

## Decision Record

Owner decisions recorded here override conflicting guidance elsewhere in this file. Changing one requires a new explicit decision from the project owner.

### 2026-12-31: Branching conversations, interconnected floors and shop entrances

- Let the author set a different conversation for each speaker and floor. Replies lead to further lines and can prompt gifts or other actions. Store the instructions as bounded text in the override workbook. Make the same branches easy to author as choices in the workshop. Keep conversation progress across travel and suspension.
- Within the scenario's 255 floor numbers, towns and dungeon floors can lead to one another in either direction. Allow multiple stairways per floor, including four usable starting examples. Let tile records define relative and absolute destinations, cargo limits, character and projectile collisions, waterways, chasms, spikes, magma and poison. Throwing or pushing an actor uses the projectile mask in flight. The workshop may edit these tile rules and add special tiles to individual floors.
- Overhead items prevent stair travel. Falling or warping normally carries the overhead item along. Authors can also require an empty bag on an individual passage.
- Select a sufficiently large ordinary room for a shop. Its size varies with the dungeon. Assign one keeper per corridor. Each stands one square to the side when idle and blocks the last square inside the shop before the corridor when goods are unpaid. This replaces the single-entrance requirement of December 30.
- Design discussions are separate and documentation-only. Consolidate any implementation in the main conversation. The possibility of a paid carry-over mode after defeat, future multiplayer and earning publication rights belongs in planning. This decision authorizes no billing, account or hosted service.

### 2026-12-30: Desktop text and configurable keyboard play

- Make desktop text easy to read, including the letters drawn over the map. Preserve the workbook pixel art, the fixed view, mouse input and touch controls.
- The full game must be playable from the keyboard alone. Default to J for attack and confirm, K for dash and cancel, L for shooting, O for diagonals, U for facing in the field and sorting in the bag, Space for the exploration map, and holding J and K together for stationary steps. Let the player reassign these controls in settings.

### 2026-12-30: Phone feedback, single-use pockets and detail art

- Keep a clear aisle between merchandise and the shop door. Keep gold visible in the status bar. Show temporary ground-item hints, allow direct use and suppress map movement during dialogs. Inspect items before selling. Offer talk beside friendly residents and a deliberate way to attack. Damaging one resident angers everyone on that floor.
- Each removed stack retires one container pocket. A container unravels with its last pocket. Let players name unknown items for one run and explicitly reveal their identity on use or appraisal. Merge equipment patterns and powers on fusion. Show their icons and rarity stars.
- Preserve the workbook sprites on the map. Add overrideable, per-record detailed pictures for every player, resident, monster and item in the optional `portraits` sheet. Conversations show the hero on the left and the other speaker on the right. The workshop may import and export these local pictures.

### 2026-12-30: Owner's five-phase diagram

- Clockwise from the top, arrange 火・土・金・水・木. The blue star deals ×2 along 火→金→木→土→水→火. The orange rim deals ×1.5 along 火→木→水→金→土→火. Reverse directions are reciprocal. See `docs/plan/2026-12-30-rooms.md` for the updated chart.

### 2026-12-30: Shops inside dungeons and five reciprocal elements

- A dungeon shop occupies an actual generated room with one entrance. Keep shops off the starting point, exit and through routes. Preserve prepared town shops. Keep keeper facing visible, and leave the player's current visibility and the blind sector unmarked.
- Use five elements. Each has one matchup each at ×2, ×1.5, ×2/3 and ×1/2. A reversed pairing has reciprocal damage. Matching and untyped attacks are neutral. Keep the workbook, monsters, items, diagrams, damage previews and workshop in agreement. See `docs/plan/2026-12-30-rooms.md`.

### 2026-12-30: Weapon reach, valuables and floor shops

- Support a forward fan, front and rear, a full circle and a two-cell thrust alongside a single forward strike. Show the elemental relationships and the actual patterns in the guide. Give classic consumables, projectiles, shields, accessories and tools distinct effects. The common fusion tool is one weighted record. Meat from a weapon or wand remembers the original monster.
- Limit the built-in keys to one kind for optional chests and locked side rooms. A thief can open both without spending a key. Base rarity on numeric spawn weights and put rare rewards there. Offer high-value elemental treasures and a way to recover traps with a bracelet.
- Offer a single overhead carry position, independent of the bag. Lift from underfoot only. Support carrying, setting down, exchanging with the floor and throwing. The carrier cannot attack.
- Display actual stock on the shop floor. A purchase on credit blocks the exit. A lifted item can cross unnoticed only through every keeper's 90-degree rear sector. Draw each keeper's cardinal facing independently every turn, repeats included. If spotted inside, offer payment or automatic return to the original position. See `docs/plan/2026-12-30-market.md` for the implementation choices and checks.

### 2026-12-30: Every update includes a phone release

- The owner wants to test each completed Open Rogue update on a phone. Each update request is standing authorization to commit the requested changes, push them to the existing `openceo2025/OpenRogue` main branch and publish through its existing GitHub Pages workflow. Do this without asking for release confirmation again. Follow an explicit local-only instruction if given for a particular task.
- Keep unrelated changes private. Run the project checks, verify the exact commit and both GitHub Actions workflows, then open the public game and exercise the updated behavior at phone size. Give the owner a playable URL, including a version query for cache refresh, and state the effect on saved adventures. Investigate and resolve release failures before claiming success.
- This supersedes the per-release approval and batching instructions dated December 15. It covers the existing Open Rogue site. It conveys no authority to rewrite history, release a creator's unrelated local work or start another service.

### 2026-12-30: Exploration, identification and item effects

- Palace and town residents occupy their own tiles. On dungeon floors friendly actors exchange places with a moving hero. Tapping a visible enemy within reach sends a normal attack at it. Preserve separate directional movement and attack commands.
- Make the status and log areas usable for vertical travel. Keep settings and journey details in the menu. Show the area and floor together on arrival.
- A transformed hero can collect, drop and exchange items, and can revert for free. Require reverting before using items. Support merging arrows, acting directly on container contents, selling loaded bags and selling worn accessories with confirmation.
- Start the standard hungry heroes at 100 fullness. Maximum fullness may grow to 255. Let creators choose item disguises, elemental affinities, storage powers and spell visuals independently in workbook rows. The flagship campaign and shaft use unidentified items.

### 2026-12-29: The kingdom, full byte tables and item sentences

- The owner replaces the old 100-slot limit and the practice of leaving slots unused. Number each of scenarios, maps, players, enemies, items, tiles, traps, music and sounds independently from 1 to 255. Zero means absent. Provide a working built-in record at every number. A user changes a numbered record through the override workbook and broken changes fall back. A scenario can have 1–255 floors.
- The built-in RPG begins with a royal summons, crosses peaceful towns and hostile floors and ends with a 99-floor castle within the 255-floor campaign. A creator may use all 255 floors as a single dungeon. Player and friendly records share one table. Each profession has two sexes and four forms. Merchants have four ranks and pursue thieves.
- キーアイテム unlock optional rewards or merchant offers. Losing one must never strand the player. Only a reachable guardian can seal an exit, and waiting at that exit draws the guardian back.
- Use bounded, editable effect sentences for items and equipment, including a selection-based workshop UI. Per-instance provenance can drive both transformation and names. Keep the workbook as the source.
- Local editing stays available to all. Prepare for asynchronous seasonal competitions with independently replayable results. The owner envisages winning publication rights by rank and ruleset. No public service, access control or season is launched by this decision. See `docs/plan/2026-12-29-kingdom.md`.

### 2026-12-28: Follow-up After Phone Play

- This follow-up supersedes the earlier fixed-arrow collision decision. Both on-screen pads slide along walls on a blocked diagonal. The lower controls can start a floating pad too. A turn-only input lasts for one direction. A tap on an inaccessible destination approaches the closest reachable explored floor. Stop after one step when enemies are visible.
- The practice bag has the same capacity as the ordinary bag. Equipping, unequipping and exchanging items leave the bag open and cost no action. Drag a tool onto a compatible target to apply it. Mark the selected bundle of arrows with E in its existing slot.
- Draw eight directions for the built-in characters. Aim for about two drops when clearing a floor. Include a tool to combine weapons or shields and an original portable storage item.

### 2026-12-28: Touch Exploration, Inventory And Suspension

- The owner's three movement gestures supersede the September 15 lift-to-step gesture. Keep the 17 × 11 play view. Put the minimap at the top. The fixed arrows stay exact, including diagonal collisions. Dragging anywhere on the play view creates a floating directional pad that walks and slides along walls. Tapping a destination runs along a shortest explored path, one normal command at a time.
- Running is an on/off toggle for the fixed arrows. Holding wait rests in place and is faster with running on. Keep the bag as easy to reach as attack. Allow a tap on the backdrop to close menus. The stairs prompt has only the action and cancel buttons.
- Players can sort by kind and strength, arrange the bag, change equipment, and use or exchange items underfoot. Dropping costs an action. Drag up to throw, either aiming within the same gesture or releasing to choose a direction with another tap. Close the menu after spending an action.
- Keep one current autosave per adventure in this browser. Show whether it was saved and offer explicit save and suspend. Committing an action must precede showing its outcome. No selectable earlier states or undo on reopening.

### 2026-09-13: No Built-In AI

- Open Rogue does not embed, call, proxy, or bill for AI models. There is no in-app chat assistant, AI provider interface, AI credential storage, or AI usage metering, locally or in any hosted service.
- "Co-creating with AI" means the creator runs an external coding agent (Codex, Claude Code, or similar) against the project workspace. The agent reads the documentation, edits the workbooks, and runs validation and headless playtests.
- Open Rogue's job is to make that work safe and legible: a documented format, actionable validation, CLI checks for agents, and a game that reloads saved changes and shows every problem.

### 2026-09-13: Spreadsheet Workbooks Are The Game Data

This restates the owner's original concept. The original specification document was lost, and the JSON content pack built before this decision diverged from it.

- All game data—game settings, scenarios, maps, spawn boards, players, enemies, items, and tiles—is defined in spreadsheet workbooks saved as flat OpenDocument spreadsheets (`.fods`), not a Microsoft Excel format.
- There are two workbooks: a default workbook shipped with Open Rogue and an override workbook owned by the user. The game reads the default workbook with the override workbook layered on top.
- Each record occupies exactly one sheet, named by type and number, such as `enemy-001`. Every record type is numbered from 1 to 100.
- The default workbook defines every number from 1 to 100 for every record type. Records the built-in game does not use are placeholder slots that creators fill through the override workbook.
- The override workbook replaces a record by defining a sheet with the same name. It cannot add numbers that the default workbook does not define.
- A broken override never breaks the game. If an override sheet is invalid, or would make a map or scenario unplayable, the whole record falls back to the default record with the same number.
- Scenarios, random spawn boards, and maps refer to other records only by number. Maps are drawn as tile numbers in cells.
- Either workbook may be edited in any spreadsheet application or by an external AI agent (see No Built-In AI).
- This supersedes conflicting guidance below, including JSON as the canonical content format, string IDs, and rejecting all content when any part is invalid.

### 2026-12-17: Gamepad-Based Authoring

- The owner also requested pad-first creation of entity data, tile art, floor encounter weights, and music. The workshop may edit these narrowly scoped records. It is not a free-form map layout or engine scripting tool.
- Tile art and encounter rows remain native override workbook data. A versioned portable workshop bundle adds a bounded chip score beside the workbook; WAV is synthesized for isolated test play. Ordinary games still use their original workbook/audio and save keys.

### 2026-12-17: In-Browser Workshop For Characters, Enemies And Items

- At the owner's explicit request, the title screen also offers a browser editor for player, enemy, and item records and their drawings. This is a narrow exception to the September decision below. The spreadsheet remains the full editor for scenarios, maps, and other data.
- The browser workshop edits a local copy of an override .fods. It never rewrites a source file, mutates the normal game, or keeps test runs in normal save/record slots. Export stays interoperable with the canonical workbook loader.
- The project may choose built-in encounter tables or a fixed practice room to try entities. Neither option introduces an alternate engine, content format, or AI integration.

### 2026-09-13: The Spreadsheet Application Is The Editor

- The full authoring workflow is in a spreadsheet application such as LibreOffice Calc; see the December 17 exception for entity records. Open Rogue does not have a map editor or general-purpose workbook editor.
- The game never overwrites a creator's workbook file. It reads workbooks, reports problems by workbook, sheet, and cell, and reloads when they are saved. The workshop explicitly exports a separate override file.
- Authoring work goes into the workbook format, its documentation and in-sheet guidance, diagnostics, and the save-and-play loop.
- This supersedes the earlier plans for editor operations, editor screens, and in-app undo/redo.

### 2026-09-14: Art Is Pixel Art Drawn In The Workbook

- Players, enemies, items, and tiles are drawn as pixel art inside their own record sheet: a `[palette]` of keys and colors, then one `[frame]` section per animation frame with a key in each pixel cell. A record and its look travel together.
- One frame is a still image. Several frames animate; without a frame rate, every frame is shown once per second, so two frames play at two frames per second.
- Art mistakes are record mistakes, so an override with broken art falls back with the rest of its record. A sheet without art is drawn as a placeholder.
- Sounds remain files referenced by relative path.

### 2026-09-14: Attacks Use An Attack Command, On Every Screen

- Walking into an enemy or a wall only turns the player to face it and spends no turn. An explicit attack command swings at the faced tile and always spends a turn, so swinging at empty air lets the player time an approaching enemy.
- An enemy's attack turns the player to face that enemy (the last attacker, when several strike in one turn), so the attack command strikes back without a manual turn.
- The game must be playable in desktop browsers, on tablets, and on phones in portrait and landscape. Touch controls are adapters over the same commands as the keyboard.

### 2026-09-15: Records Are Rows In List Sheets

This supersedes "Each record occupies exactly one sheet" and the spawn boards of the workbook decision above.

- Records whose data fits in a row are rows of list sheets that scroll down: scenarios, maps, players, enemies, items, and tiles, one row per number from 1 to 100.
- The floors sheet lists every floor of every scenario, one row per floor, with the enemies and items the floor draws random spawns from written across the row. Spawn boards no longer exist.
- Data that is two-dimensional gets its own sheet: a hand-drawn map layout (`map-NNN`) and an animated drawing (such as `enemy-art-004`, frames side by side). Still drawings, such as items and most tiles, are stacked in one sheet per record type. All drawings share the palette sheet.
- Different records never sit side by side, so an inserted or deleted row or column can break at most one record. Whatever cannot be read falls back to the default, part by part: a row, the floors of a scenario, a layout, a drawing, or a palette key.
- Spreadsheet protection is a guard, not a guarantee. The shipped workbooks lock headers, block inserting and deleting rows and columns, and offer lists for choice columns, but the game validates every workbook as if it were unprotected.

### 2026-09-15: Every Screen Shows The Same View

- The play view always shows 17 × 11 tiles around the player (`VIEW_COLUMNS` and `VIEW_ROWS` in `src/scene/RogueScene.ts`): 17 columns cover the sight radius on both sides, and 11 rows match what computer screens showed before. Screen size changes how large the tiles are drawn, never how much of the dungeon is visible, so a run is equally hard on a phone and a computer. Spare space goes to the interface, not to more map.
- On touch screens, touching the map faces the player toward the touch without spending a turn, sliding re-aims, and lifting the finger steps one tile that way. The touch pad remains.

### 2026-09-17: Stairs Are Taken On Purpose, And Settings Are Preferences

- Stepping onto the stairs only stops there. A `Descend` command takes them, and the interface asks first unless the player turns the question off.
- Bag size is player data: the `bagSize` column of the players sheet, 20 when empty and at most 40.
- The settings screen (sound, the stairs question, the map, the diagonal key wait, tapping the map) holds presentation and input preferences kept in the browser. Settings never change rules or difficulty; anything that would belongs in the workbooks.

### 2026-09-19: The Game Is In Japanese

- Everything a player sees is Japanese: the interface, game messages, item explanations, and the built-in content and in-sheet guidance of the shipped workbooks.
- Workbook column names, sheet names, and choice values stay English because they are identifiers. Workbook problem messages, command-line tools, and developer documents are still English.

### 2026-12-07: The Game Comes First, In Public

- The target experience is a turn-based dungeon crawl in the tradition of Japanese mystery-dungeon games; the owner's reference is Shiren the Wanderer. This matches the owner's 2025 plans for the earlier Pyxel versions of OpenRogue: an open-source roguelike that anyone can add monsters and items to, mod distribution, turn and time records, replays, and a Shiren-style rescue system.
- Development order: (0) secure the foundation, (1) long dungeons with suspend saves and a 99-floor scenario, (2) mystery-dungeon mechanics, (3) modding and distribution from the browser, (4) records, replays, and rescue. `docs/plan/` is the roadmap, written in Japanese so the owner can steer it. This supersedes the earlier order, which proved the creator loop before adding game depth, and the earlier advice not to expand combat depth first.
- Every new mechanic is workbook data: a column, a row, or a sheet that an override can change, documented and validated like the rest. Game depth and what creators can build grow together.
- Hunger, unidentified items, and shops are all in scope.
- The repository will be public. The license and what happens to the existing history are settled with the owner before publishing (see `docs/plan/stage-0-foundation.md`).
- Hosted accounts, paid plans, and a marketplace stay deferred until creators actually share mods.
- Implementation is delegated to an AI coding agent (Claude Opus 5.5 at the time of this decision); the documents in `docs/plan/` are its brief.

## Commercial Thesis

Generic no-code game creation and generic AI assistance are already crowded categories. Open Rogue should not compete on the number of genres, export targets, or generated asset types. Its advantage must be that a constrained roguelike model makes every edit—in a spreadsheet application or by an external AI agent—understandable, validation strong, playtesting immediate, and completed creations more likely.

Commercial value comes from a reliable closed loop:

1. Express an idea in a spreadsheet application or through an external AI agent.
2. See every problem explained by sheet and cell.
3. Keep the game playable while mistakes fall back to default data.
4. Play the result as soon as the workbook is saved.
5. Undo or refine the result.
6. Export it or publish a link that another person can play.

AI generation is not the product. The product is the creator's confidence that the result—however it was produced—is theirs, works, can be changed, and will not disappear behind a proprietary format.

## Current Repository Reality

As of December 2026, the useful foundation is:

- TypeScript, Vite, and Phaser provide a browser-playable prototype.
- All game data, including pixel art, is read from `public/content/default/default.fods` and `public/content/override/override.fods` in workbook format version 4: list sheets with one row per record, a floors sheet with spawn lists across each row, `map-NNN` layout sheets, a shared palette, stacked still drawings, and one sheet per animated drawing; a row can borrow another record's drawing and swap its palette keys (`art` and `colors`). `docs/workbook-format.md` documents every sheet and the override rules.
- `src/core/workbook/` reads and writes flat ODS without a DOM or third-party XML parser. `records.ts` parses list rows, floors, layouts, and drawings with cell-level diagnostics; `resolve.ts` replaces each part (a row, a scenario's floors, a layout, a drawing, a palette key) independently and falls back part by part; `presentation.ts` writes the locked headers, row and column protection, value lists, and cell colors of the shipped workbooks; `migrate.ts` and `npm run migrate:workbook` convert format version 3 workbooks.
- The game refuses to start when the default workbook is invalid; override problems are shown in the in-game menu and never stop the game.
- `npm run validate:content` runs the same resolution for people and agents, reports missing sound files, and notes records drawn with placeholder art.
- The Vite dev server reloads the page when a workbook or content file is saved.
- `src/core/GameEngine.ts` contains renderer-independent turn-based rules: eight-direction movement with facing, an attack command whose swings always spend an action, field of view with explored memory, enemy AI with pathfinding (chaser, wander, guard, and two-action speed), combat with variance, critical hits, and hit chances set per enemy (`accuracy` and `evasion`), experience and levels, weapon and armor equipment with upgrades, enemy drops, dropping items, a bag sized by the player record with declarative item effects, hunger and food, enemies that appear over time, and multi-floor scenarios whose stairs are taken with a descend command, every floor laid out from the seed and the floor number with rooms-and-corridors generation (`src/core/mapGenerator.ts`). `src/core/itemText.ts` explains items in plain sentences.
- Engine 0.15.0 introduced directed throws and ammunition (`throwing.ts`), physical bag positions and underfoot exchanges (`inventory.ts`), item rules shared with the workshop (`itemRules.ts`), and turn budgets for sleep, paralysis, confusion, slow and haste (`status.ts`). Status durations and arrow bundle counts come from the workbook.
- The desktop interface renders high-resolution text, browser-local key bindings and focus navigation through the same commands as mouse and touch. See `docs/plan/2026-12-30-keyboard.md` for checks. The rules and save format are unchanged.
- Engine 0.23.0 adds per-floor dialogue and rewards, non-linear travel, revisitable rooms, separate walk and projectile collision, hazards and shops with several interior guard positions. The workshop edits the same text and tile rules. See `docs/plan/2026-12-31-crossroads.md` for the override example and verification. Standard 0.22 suspensions, saves and replays cross a verified rules boundary.
- Engine 0.22.0 adds resident hostility, cumulative fusion and marks, single-use pockets and player nicknames for unknown items. The 765 full-size pictures ship as 48 WebP sheets, mapped by the workbook and editable separately from the pixel art. See `docs/plan/2026-12-30-folio.md` for quick trials, test results and release checks.
- Engine 0.21.0 follows the owner's five-phase diagram, reads grass as wood and storm as metal in older overrides, and replays 0.20.0 histories under their original rules.
- Engine 0.20.0 selects existing rooms for shops and uses five elements in combat, the atlas, and the workshop. A healing herb can have `purify` independently of its element. The isolated `?scenario=4&trial=1&at=dungeon` link walks a normal route to the first forest shop.
- Engine 0.19.0 introduced the combat atlas, five weapon shapes, equipment marks, variable crafting, expanded classic magic, recoverable traps, lockpicking, floor shops with keeper vision and one held item. The guide filters all 255 item effects and links to the workshop. The quick trial starts a separate run with no normal save or result writes. Details and checks live in `docs/plan/2026-12-30-market.md`.
- Engine 0.18.0 supports per-adventure identification, affinities and holy water, container powers, packed sales, using stored items, manual arrow consolidation, solid town residents, friendly swaps and touch attacks. `src/core/discovery.ts` defines the common vocabulary. `src/scene/spellArt.ts` provides 18 animations shared with the workshop. See `docs/plan/2026-12-30-discovery.md`.
- Engine 0.17.0 supports professions, friendly characters, merchants, traps, monster abilities, optional caches, effect sentences, transformations, floor scores and a 255-floor campaign. `src/core/adventure.ts` defines the vocabularies. `expedition.ts`, `encounters.ts` and `effects.ts` operate on the engine's turn and event stream. The workshop can play a single chosen floor and edit numbered scores and effect sentences. The title guide browses the effective workbook. `npm run verify:run` checks a completed replay against the selected challenge.
- Engine 0.16.0 supports `fuse` and `store`, explicit upgrade targets, free equipment and floor exchanges, saved ammunition selection and optional `floors.dropRate`. Every active player and enemy uses a directional drawing with two frames per facing. Compact layouts start in Phaser Canvas mode. Losing a rendering context rebuilds the scene from the current snapshot.
- The Phaser scene (`src/scene/RogueScene.ts`) turns workbook pixel art into textures and animations and animates domain events: walking with a bob, swings, hits and critical hits, deaths, drops, pickups, item effects, level-ups, and floor transitions, with fog of war, enemy HP bars, and a facing marker.
- The HTML interface (`src/ui/`, wired up in `src/main.ts`) adapts to desktop, tablet, and phone portrait and landscape layouts around a fixed 17 × 11 tile view: a sidebar or status bar, a fixed pad, floating stick and tap-to-run routes that send the same commands as the keyboard, a dash and a rest that repeat ordinary commands until `src/core/autoMove.ts` says to stop, a sortable bag with drag-and-drop, aiming previews, equipment comparisons and floor actions, a two-button stairs question, a settings screen whose preferences are kept in the browser, a minimap, a log, a menu, and title and result screens; the title screen offers the start scenario and every scenario marked `listed`, with a best record and a suspended run for each.
- `npm run playtest` plays the start scenario, or any scenario with `--scenario`, headlessly with the bot in `src/core/playtestBot.ts` over many seeds and reports how often it escapes, where and to what it falls, how many starve, and the turn and level at milestone floors. The bot picks up items, uses gear and consumables, manages hunger and attacks at range. Human play can differ substantially. Tests play whole runs with the same bot: one must save, restore, and replay to the same state, and five fixed seeds must reach recorded outcomes.
- `npm run workbook` edits the shipped workbooks in place (rows, columns, floors, drawings as text, map layouts as text), checks the result the way the game reads it, and writes nothing when there is a problem; `src/core/workbook/edit.ts` holds its core.
- `npm run make:sounds` synthesizes the background music and eight of the sound effects from waveforms; `docs/asset-provenance.md` records where every drawing, sound, and bundled library comes from.
- GitHub Actions workflows check every push (tests, workbooks, both builds, a short playtest) and publish `main` to GitHub Pages; the build loads everything by relative paths, so it runs from a subfolder.
- `GameEngine` accepts typed commands, emits ordered domain events, records seeded randomness, and supports versioned save/restore and replay documents.
- The version 3 save and replay documents are distinct from the browser's version 2 suspend record. The latter keeps the seed, encoded commands and summary in one synchronous storage write. `src/ui/runCatalog.ts` verifies the engine and content fingerprint, rebuilds standard 0.12.0, 0.15.0, 0.16.0, 0.17.0, 0.18.0, 0.19.0, 0.20.0 and 0.21.0 saves under their historical rules via `src/core/priorRules.ts`, and switches to current rules at the recorded command boundary. Check all pinned fingerprints whenever changing the shipped rules. The checksum detects corruption. The device owner can still edit or clear local storage.
- The four main choices are 王冠と暁の鐘 (scenario 4, 255 floors), はじまりの迷宮 (1, 5 floors), 果てなき縦穴 (2, 99 floors) and 旅人の稽古場 (3, 2 practice floors). A further 251 short courses are selectable. The entry scenario remains 1 for existing CLI scripts. The title prioritizes the court campaign on first launch and accepts `?scenario=4`. Each scenario has a separate local suspend slot.
- The workshop loads and exports override files and tests them apart from regular saves. See `docs/plan/2026-12-28-fieldwork.md` for the phone playtest follow-up, validation and remaining work.
- Vitest covers the `.fods` reader and writer (including a LibreOffice-saved fixture), list sheets and header problems, floors and spawn lists, layouts, stacked and animated drawings, the palette, part-by-part override resolution and fallback, version 3 migration, number ranges, movement, facing and attacks, combat, equipment and upgrades, drops, spawns, item effects, win/loss, save/restore, replay, and corrupt-session rejection. The tests and production build pass.
- The workspace is a Git repository, public at https://github.com/openceo2025/OpenRogue under the MIT license, with a Japanese README for players and modders. The game is published at https://openceo2025.github.io/OpenRogue/ whenever `main` changes.
- There is no AI integration in the codebase, by decision (see Decision Record).

This is a playable prototype, not yet a finished authoring product. Important gaps include:

- enemy AI uses chaser, wander and guard with 27 special abilities. Monster houses remain open. The kingdom’s shops have buying, selling, appraisal, credit, floor stock, blind sectors, refunds and pursuit. There is no online competition or publishing service.
- the 99-floor and 255-floor games and the new items have been balanced with the headless playtest bot. Real phone ergonomics and player difficulty need human testing.
- ordinary runs have no portable save transfer. The workshop exports data and supports isolated trials. Sharing a complete playable mod still needs a dedicated workflow.
- floors may bring in enemies over time (`spawnTurns`) and players may get hungry (`fullness`), but their values are first guesses checked only with the bot;
- the save and replay JSON Schemas list every command, effect, category, and state field, so each addition must be mirrored there; a missing `Descend` entry made multi-floor saves impossible to restore until December 2026, and a whole-run test now catches such omissions;
- workbook problem messages and command-line output are English while the game is Japanese;
- the scripts that once generated `default.fods` are gone, so the workbook is its own only original, and five of the sound effects cannot be regenerated;
- the visible HUD still updates HTML on each turn. Compact layouts now skip the desktop sidebar and reuse unchanged log and pocket markup. Floor changes reuse tile images where possible.
- LibreOffice colors only the default palette keys in pixel cells; keys a creator adds show as plain letters unless they add conditional formatting;
- the production bundle is large for the size of the experience;

Future agents must re-check these statements rather than treating them as permanent facts. When a gap is closed, update this section or remove the stale statement.

## Product Principles

### Optimize For A Completed Creation

The primary outcome is not “the AI returned something.” It is “the creator made a valid change, played it, and kept or shared it.” Prefer a complete narrow workflow over many disconnected content types.

### The Workbooks Are The Single Source Of Truth

Creators in a spreadsheet application, external agents such as Codex, and scripts all edit the same `.fods` workbooks. Do not add a second source of truth such as an in-app project format or a database. A creator must be able to copy the workbooks and assets, inspect them, keep them under version control, and reopen them without a cloud subscription.

### Changes Must Be Explained And Reversible

Every workbook change is untrusted until validated, whether it was made in a spreadsheet application or by an agent; agents get no private format or bypass. Show every problem with its workbook, sheet, cell, and a suggested repair, and keep the game playable by falling back to default data. Reversal comes from the spreadsheet application's undo, from deleting an override sheet, and from version control, so keep the workbook XML readable enough to review in a diff.

### Playtesting Is Part Of Editing

Every supported content edit should be testable in as few interactions as possible: save the workbook and the game reloads. Preserve the edit -> save -> play -> revise loop. Do not design authoring and runtime as separate products that drift apart.

### The Default Experience Must Feel Worth Sharing

Tools are judged by their output. The default workbook must become a polished example of pacing, feedback, visual identity, audio, onboarding, and content variety. Placeholder quality is acceptable for isolated infrastructure work, but not for the creator-facing vertical slice.

### Portability Builds Trust

Use an explicit, documented, versioned format. Support export early. Cloud features may add convenience, collaboration, and publishing, but must not hold a creator's workbooks hostage.

## Technical Direction

### Keep The Browser-First TypeScript Stack For Now

Do not start another framework rewrite merely because the current UI is incomplete. TypeScript plus a browser runtime is easy for agents to inspect, test, automate, and distribute. Keep Vite and Phaser while they serve the first vertical slice. Phaser is a replaceable play-surface adapter, not a domain dependency.

Do not grow the entity workshop into a general editor (see Decision Record). Introduce a component UI framework only if the game's own UI outgrows plain DOM rendering. Consider a desktop wrapper only after real users demonstrate a need for deeper filesystem integration or offline packaging. Do not move the core model into Phaser, React, Electron, Tauri, Godot, or another framework.

### Workbook Contract

`docs/workbook-format.md` is the format reference for people and agents. Keep it, the reader and resolver in `src/core/workbook/`, the tests, and the shipped workbooks in agreement.

- **One source format.** Flat ODS (`.fods`) is the only source format for game data. Do not add JSON, YAML, CSV, or `.ods` copies of the same data; convert other inputs into `.fods`.
- **Readable files.** Write workbooks as readable XML so agents can edit them and version control shows useful diffs.
- **A valid default.** The default workbook must pass validation in tests. When it does not, the game refuses to start and the diagnostics name the sheet and cell.
- **Overrides never break the game.** Report every override problem with the workbook, sheet, cell, and a suggested repair, and use the default record for anything affected.
- **Validation per part.** Read list sheets by header name and drawings by marker row, never by fixed position. Check headers, record numbers from 1 to 255, value ranges, and references to numbers that the default workbook defines; a broken header makes its whole sheet unused, and a broken row, floors group, layout, drawing, or palette row falls back on its own. Every default map, player, and scenario must be playable. With overrides applied, check the start and listed scenarios, all scenarios offered by the court anthology, their dependencies and selectable hero lines. Disable the changes that would break them.
- **Layout that survives edits.** Never place different records side by side in one sheet. Rows of different records stack downward, and data that is two-dimensional (map layouts, animated drawings) gets its own sheet, so inserting or deleting a row or column breaks at most one record.
- **Art in the workbook.** Drawings use the keys of the palette sheet: still drawings stacked under marker rows, animated drawings in their own sheet with frames side by side. Validate every key, color, and pixel position, and treat drawing mistakes like any other mistake.
- **Guards are not validation.** Shipped workbooks may lock headers, block row and column insertion, and offer value lists, but the reader must never depend on them.
- **Safe sound paths.** Sound paths are relative to the workbook's folder; reject absolute paths, URLs, `..`, and unsupported file types. When an override sound cannot be loaded at runtime, use the default record's file.
- **Safe reading.** Treat workbooks as hostile input: allow no document type declarations or custom entity expansion, and cap the file size, sheets, rows, and columns.
- **Format changes.** Add new columns, sheets, and choice values as optional additions that leave existing override workbooks readable; these do not change the workbook `version`. A change that would stop existing override workbooks from being read, such as a renamed or newly required column or a changed meaning, bumps the `version`, is documented, and ships with a migration.

### Authoring Contract

The spreadsheet application is the full editor. Open Rogue's optional workshop covers entity data, and it also supports spreadsheets with:

- a default workbook that doubles as the template, with a note column explaining each field;
- `docs/workbook-format.md` and README sheets inside both workbooks;
- diagnostics that name the workbook, sheet, and cell and suggest a repair, in the game and in `npm run validate:content`;
- a game that reloads when a workbook or asset is saved;
- headless paths, in tests and the CLI, for agents to validate and play-test changes.

These workflows must be excellent:

- change a player character;
- change an enemy's stats and behavior;
- change an item using safe effect primitives;
- redraw a map and its placements;
- change a scenario's objective, goal, and random spawns, and play it immediately;
- understand and repair a mistake from its sheet and cell;
- move a creation to another machine by copying the workbooks and assets.

Tools that write workbooks, such as a future helper that copies a default sheet into the override workbook, must preserve content they do not understand, including styles and formulas, and must never overwrite a creator's file without an explicit command.

### Behavior Contract

Prefer composable, declarative behavior primitives with validated parameters: damage, heal, apply status, move, spawn, grant item, unlock, emit message, and complete objective. A small reviewed code registry may implement those primitives.

Do not allow workbooks to execute arbitrary JavaScript. If extension code is introduced later, give it an explicit capability model, sandbox boundary, version contract, permissions UI, and separate trust level from data-only workbooks.

### Deterministic Core

Evolve `GameEngine` toward a serializable state machine:

- input is a typed command plus current state;
- output is new state plus typed domain events;
- randomness comes from a recorded seed;
- saves include schema and engine versions;
- replays can reproduce a run from initial content, seed, and commands;
- the core does not read the DOM, clock, network, local storage, or renderer state.

Use events such as `ActorMoved`, `DamageDealt`, `ItemUsed`, and `ScenarioCompleted` for rendering, audio, logs, tutorials, analytics, and headless playtest inspection by tests, CLI tools, and external agents. Do not make those consumers infer important results by diffing opaque snapshots.

### Renderer Contract

The play surface consumes game state and domain events and sends typed commands back. Rendering, camera, animation, audio, controls, and HUD must not decide combat, objectives, turns, or content validity. Avoid full-scene reconstruction where a domain event can drive a focused update.

Keyboard, pointer, and touch controls should be adapters over the same commands. The game UI must remain usable with keyboard navigation and readable without relying on color alone.

### Local And Hosted Boundaries

Keep the engine, workbook loading, validation, and export usable without a hosted service. Treat accounts, cloud storage, share links, collaboration, billing, and moderation as a separate application boundary.

Open Rogue does not call AI providers locally or through hosted services, so it holds no AI provider secrets and needs no AI proxy (see Decision Record).

### Security And Content Safety

Treat every workbook and asset as untrusted input, whether it was edited in a spreadsheet application, changed by an external AI agent, or received from someone else. Sanitize rendered text, restrict asset types and URLs, defend archive extraction against path traversal and decompression abuse, cap file and project sizes, and fail closed on executable content.

Open Rogue borrows mechanics, not names: do not use other companies' titles, characters, monster names, or art in the game, its workbooks, or its public pages.

Track asset origin, author, license, and AI-generation status. Before public publishing, implement reporting, unpublish/takedown, moderation state, blocklists where appropriate, and an operator audit trail. Establish terms, privacy handling, age assumptions, and a copyright process before accepting public user content or payment.

## Development Roadmap And Gates

The roadmap is `docs/plan/` (see the 2026-12-07 decision). Its stages, in order:

0. **Foundation.** Commit and publish the repository, add continuous checks and a public URL, and add a tool for editing the default workbook in place.
1. **Long dungeons.** Suspend saves, dungeons that depend only on the seed and the floor number, scenario selection, up to 255 floors, hunger and natural enemy spawns, recolored drawings for enemy tiers, and a first 99-floor scenario.
2. **Mystery-dungeon mechanics.** Throwing and arrows, status effects, staves, enemy abilities, traps, unidentified items, monster houses, and shops, each as workbook data.
3. **Modding and distribution.** Loading an override workbook in the browser, Japanese problem messages, sharing a mod as a file, a link, or a single HTML file, and a first-mod guide tested with real people.
4. **Records, replays, and rescue.** Per-scenario records, a timer, a daily dungeon, replay codes, and rescue by code.

Each stage document lists its tasks and exit criteria. The dates are less important than the exit criteria. Do not advance a stage because a checklist looks busy; advance when its outcome is demonstrated.

### Foundation Already In Place

- Git was initialized on `main` with the original PoC as a baseline commit.
- Typed commands, ordered domain events, seeded randomness, versioned save/restore, and replay were added without changing the visible play loop.
- Save and replay JSON Schemas plus deterministic, corruption, and compatibility tests were added.
- Game data moved from a JSON content pack to default and override `.fods` workbooks with fallback part by part, cell-level diagnostics, a validation CLI, reload on save, and a migration tool for format version 3.

### The Creator Loop Gate

Stage 3 is where the creator loop is proven. Its exit gate:

- at least five target users can make a distinct playable scenario without developer intervention;
- median time from a fresh copy to first successful playtest of a change is at most 15 minutes;
- at least 80% of observed testers finish the core flow;
- no test session loses creator data;
- every workbook change, including one made by an external agent, is validated before play, and every problem can be traced to a sheet and cell.

### Later: Hosted And Commercial Phases

Build these only after the creator loop gate is passed and creators actually share what they make.

#### Private Alpha And Sharing

- stable project IDs and local version history;
- hosted project storage as an optional convenience;
- publish, unpublish, and read-only share links;
- a lightweight player landing page and creator attribution;
- consent-aware funnel and reliability telemetry;
- account recovery, deletion/export, moderation, and operator controls;
- structured feedback attached to a project version or playtest.

Exit gate for an invited cohort of at least 20 target creators:

- at least eight publish or export a creation;
- at least 30% of activated creators return within seven days to edit or create again;
- shared games receive real plays from people other than their authors;
- support issues and hosting cost per activated creator are measurable;
- critical publish, privacy, moderation, and data-recovery paths are tested.

#### Paid Beta

The free product should retain local creation, playtesting, export, and basic public play. Charge for recurring service value such as:

- hosted private projects and larger storage;
- longer version history and recovery;
- collaboration and team permissions;
- higher publishing, analytics, or customization limits;
- curated commercial asset or template workbooks with clear licenses.

Do not use export lock-in, data recovery, or essential bug fixes as monetization pressure.

Before calling the product commercially validated, observe repeated use and willingness to pay. A useful early gate is at least five unrelated paying customers who have each completed the create -> playtest -> keep/share loop. Revenue without creator activation is not sufficient evidence.

#### Ecosystem, Only After Retention

Collaboration, remix graphs, creator profiles, template discovery, marketplace revenue share, and trusted extension APIs may become defensible advantages. Build them only after creators repeatedly finish and share projects. A marketplace with too few good creations creates moderation and operational cost without user value.

## Metrics That Guide Decisions

The north-star product event is an activated creator: someone who makes at least one valid change, successfully playtests it, and then keeps, exports, or publishes that project.

Track the funnel without collecting unnecessary personal data:

- project started;
- first valid content change;
- first successful playtest;
- project exported or published;
- shared game opened and played;
- creator returned to revise or create again.

Watch these measures:

- median time to first successful playtest;
- completion and drop-off rate at each creation step;
- validation-error recovery rate;
- project data-loss and crash rate;
- D1 and D7 activated-creator retention;
- external play sessions per shared creation;
- hosting cost per activated and paying creator;
- free-to-paid conversion and paid retention.

Assets generated, page views, and total projects are diagnostic counts, not success by themselves.

## Quality Bar

A feature is not complete merely because the happy path renders once.

- Domain rules require headless unit tests.
- Workbook format changes require fixtures, migration tests, and round-trip tests, including files saved by LibreOffice Calc.
- Export and workbook loading require hostile-input and lossless round-trip tests.
- Creator-critical flows require browser-level tests.
- Publishing and billing require authorization and failure-path tests.
- New UI must handle loading, empty, invalid, offline, and recovery states.
- User-supplied strings must not be inserted as trusted HTML.
- Performance work should measure workbook loading, playtest startup, and bundle/loading cost on ordinary hardware.
- A changed creation workflow must be tested by actually editing a workbook and playing the result, not only by running the build.

Prefer a small number of polished, composable primitives over many unfinished systems: finish one mechanic through data, documentation, default content, interface, bot, and tests before starting the next. Do not add multiplayer, 3D, native mobile apps, accounts, a public marketplace, or arbitrary scripting before the creator loop gate is passed.

## Implementation Order

Follow the stages of `docs/plan/` in order, unless current evidence reveals a more urgent data-loss or security defect. Within a stage, take one task through its whole path before starting the next: types and engine, workbook parsing, `docs/workbook-format.md`, the default workbook, Japanese text, interface and input, the playtest bot, tests, and the save schemas.

Game depth is welcome (see the 2026-12-07 decision), but only as workbook data and one mechanic at a time. Do not add mechanics that a creator cannot change from a workbook, and do not generate many assets to make a demo look busier.

## Agent Working Rules

Before changing code:

- read this file, `docs/plan/README.md`, `docs/plan/handover.md`, the plan document of the stage you are working on, `README.md`, `package.json`, and the files governing the affected layer;
- inspect the actual workspace state and do not assume Git exists or the worktree is clean;
- identify which stage, task, and exit criterion the change advances;
- preserve unrelated user work and apply the December 30 release decision to each requested Open Rogue update.

While changing code:

- keep `src/core` free of Phaser, DOM, storage, network, and UI-framework dependencies;
- do not add built-in AI features, AI provider SDKs, or AI credentials (see Decision Record);
- keep the workshop limited to the content editing approved in the Decision Record;
- make content changes through the canonical workbooks under `public/content`, never by editing `dist`;
- never regenerate `public/content/default/default.fods` from scratch: read it, change it, and write it back (see `docs/plan/handover.md`);
- extend the workbook parser, `docs/workbook-format.md`, and tests before relying on new content fields;
- never write to a creator's workbooks from the game, and make tools that write workbooks preserve content they do not understand;
- preserve backwards compatibility or provide an explicit migration;
- mirror every new command, effect, category, and state field in the save and replay schemas, and bump `ENGINE_VERSION` when rules, messages, or state change;
- write everything a player sees in Japanese, and keep identifiers in English;
- add tests proportional to the risk;
- keep error messages actionable for a non-programmer;
- avoid unrelated rewrites and speculative abstractions;
- when a task is finished or the plan changes, update the status and the change log in `docs/plan/`.

Baseline verification is:

```sh
npm test
npm run validate:content
npm run build
```

When rules or built-in content change, also run `npm run playtest` before and after and report both results. Add relevant integration, browser, export, or security checks as those surfaces appear. Report bundle warnings and other degraded checks; do not hide them by weakening thresholds without measurement.

When choosing between tasks, ask in order:

1. Does this advance the current stage of `docs/plan/` toward its exit criteria?
2. Does this help a target creator reach a shareable playable result faster?
3. Does it make a creator's project safer, clearer, more portable, or more recoverable?
4. Does it improve the quality of the thing they can make, not just the tool's feature count?
5. Does it produce evidence about activation, retention, willingness to pay, reliability, or cost?

If the answer to all five is no, keep the task out of the near-term roadmap.

## Commercial V1 Definition Of Done

Open Rogue reaches commercial v1 only when all of the following are true:

- a new creator can reach a playable scenario in 15 minutes without code;
- player, enemy, item, map, and objective changes are supported by one coherent workbook workflow;
- edits made in a spreadsheet application or by external agents go through the same validation, fallback, and immediate playtest;
- projects use a versioned, documented, portable format with lossless export;
- the engine is deterministic and important runs can be saved and reproduced;
- at least one starter workbook is polished enough that users want to remix and share it;
- published content has secure hosting, ownership/provenance records, moderation, and deletion/export paths;
- creation, playtesting, publishing, hosting cost, and paid conversion are observable with privacy-respecting metrics;
- real target users demonstrate both repeat creation and willingness to pay.

Until then, call Open Rogue a prototype or alpha honestly. Commercial success is the goal, but evidence from completed creations and returning creators determines whether the product is becoming commercially viable.
