# Open Rogue Project Guide

## Purpose Of This Document

This file is the product and engineering authority for future work in this workspace. `README.md` should explain how to run the current build; this file explains what Open Rogue is becoming, what to build next, and which tradeoffs to make.

The current proof of concept is evidence and reusable scaffolding, not a finished product specification. If code and this direction disagree, preserve user data and working behavior, then move the code toward this direction in small, tested steps.

## Product Definition

Open Rogue is a spreadsheet-driven roguelike with an immediately playable runtime. Creators define the whole game in spreadsheet workbooks, and people and external AI coding agents work on the same workbook files.

Its first customer is a creator who has characters, enemies, items, and scenario ideas but does not want to learn a general-purpose game engine before trying those ideas. The product must help that creator go from an idea to a short, shareable roguelike scenario, then revise it through play.

In one sentence:

> Open Rogue lets a person—working in a spreadsheet or through an external AI agent such as Codex—create a small roguelike, safely test each change, and share the playable result.

The initial promise is deliberately narrow:

> A new creator can make a distinct 5-10 minute roguelike scenario, play it, revise it, and export or share it without writing code.

Open Rogue is not:

- a single roguelike whose content happens to be configurable;
- a general-purpose 2D or 3D game engine;
- a chat wrapper that produces uninspectable game code;
- an AI client: Open Rogue itself does not call AI models or embed an assistant (see Decision Record);
- a data editor: the spreadsheet application is the editor (see Decision Record);
- an asset generator with a weak game attached;
- a Pyxel or Phaser product whose identity depends on one renderer;
- a marketplace, social network, or multiplayer platform before the authoring loop works.

## Decision Record

Owner decisions recorded here override conflicting guidance elsewhere in this file. Changing one requires a new explicit decision from the project owner.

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

### 2026-09-13: The Spreadsheet Application Is The Editor

- Creators edit the workbooks in a spreadsheet application such as LibreOffice Calc. Open Rogue does not build its own form, map, or data editor, and has no in-app undo/redo; the spreadsheet application and version control provide editing history.
- The game never writes to a creator's workbooks. It reads them, reports problems by workbook, sheet, and cell, and reloads when they are saved.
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

As of September 2026, the useful foundation is:

- TypeScript, Vite, and Phaser provide a browser-playable prototype.
- All game data, including pixel art, is read from `public/content/default/default.fods` and `public/content/override/override.fods` in workbook format version 4: list sheets with one row per record, a floors sheet with spawn lists across each row, `map-NNN` layout sheets, a shared palette, stacked still drawings, and one sheet per animated drawing. `docs/workbook-format.md` documents every sheet and the override rules.
- `src/core/workbook/` reads and writes flat ODS without a DOM or third-party XML parser. `records.ts` parses list rows, floors, layouts, and drawings with cell-level diagnostics; `resolve.ts` replaces each part (a row, a scenario's floors, a layout, a drawing, a palette key) independently and falls back part by part; `presentation.ts` writes the locked headers, row and column protection, value lists, and cell colors of the shipped workbooks; `migrate.ts` and `npm run migrate:workbook` convert format version 3 workbooks.
- The game refuses to start when the default workbook is invalid; override problems are shown in the in-game menu and never stop the game.
- `npm run validate:content` runs the same resolution for people and agents, reports missing sound files, and notes records drawn with placeholder art.
- The Vite dev server reloads the page when a workbook or content file is saved.
- `src/core/GameEngine.ts` contains renderer-independent turn-based rules: eight-direction movement with facing, an attack command whose swings always spend a turn, field of view with explored memory, enemy AI with pathfinding (chaser, wander, guard, and two-action speed), combat with variance and critical hits, experience and levels, weapon and armor equipment with upgrades, enemy drops, dropping items, an eight-slot bag with declarative item effects, and multi-floor scenarios with seeded rooms-and-corridors generation (`src/core/mapGenerator.ts`). `src/core/itemText.ts` explains items in plain sentences.
- The Phaser scene (`src/scene/RogueScene.ts`) turns workbook pixel art into textures and animations and animates domain events: walking with a bob, swings, hits and critical hits, deaths, drops, pickups, item effects, level-ups, and floor transitions, with fog of war, enemy HP bars, and a facing marker.
- The HTML interface (`src/ui/`, wired up in `src/main.ts`) adapts to desktop, tablet, and phone portrait and landscape layouts around a fixed 17 × 11 tile view: a sidebar or status bar, a touch pad and touch-to-step on the map that send the same commands as the keyboard, a bag with item details and equipment comparisons, a minimap, a log, a menu, and title and result screens.
- `npm run playtest` plays the start scenario headlessly with a simple bot over many seeds and reports how often it escapes and where it falls.
- `GameEngine` accepts typed commands, emits ordered domain events, records seeded randomness, and supports versioned save/restore and replay documents.
- Save restoration verifies engine and content compatibility and reproduces the saved state from its command history before accepting it.
- Vitest covers the `.fods` reader and writer (including a LibreOffice-saved fixture), list sheets and header problems, floors and spawn lists, layouts, stacked and animated drawings, the palette, part-by-part override resolution and fallback, version 3 migration, number ranges, movement, facing and attacks, combat, equipment and upgrades, drops, spawns, item effects, win/loss, save/restore, replay, and corrupt-session rejection. The tests and production build pass.
- The workspace is a Git repository.
- There is no AI integration in the codebase, by decision (see Decision Record).

This is a playable prototype, not yet a finished authoring product. Important gaps include:

- the built-in First Delving uses 1 scenario, 3 maps, 7 boards, 1 player, 8 enemies, 15 items, and 5 tiles; every other 1–100 slot is a deliberately plain placeholder;
- item effects are limited to heal, attackUp, defenseUp, maxHpUp, weaponUp, armorUp, teleport, blast, and reveal, and enemy AI to chaser, wander, and guard; there are no status effects, ranged attacks, thrown items, or shops;
- balance has been checked with the headless playtest bot (`npm run playtest`), not yet by observing players, and the bot times its swings better than a new player;
- there is no in-game save UI, no export of a playable package, and no way to load a different override workbook without replacing the file;
- the HUD is rebuilt as HTML after each turn, and every floor change rebuilds all tile images;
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

Do not build editor screens (see Decision Record). Introduce a component UI framework only if the game's own UI outgrows plain DOM rendering. Consider a desktop wrapper only after real users demonstrate a need for deeper filesystem integration or offline packaging. Do not move the core model into Phaser, React, Electron, Tauri, Godot, or another framework.

### Workbook Contract

`docs/workbook-format.md` is the format reference for people and agents. Keep it, the reader and resolver in `src/core/workbook/`, the tests, and the shipped workbooks in agreement.

- **One source format.** Flat ODS (`.fods`) is the only source format for game data. Do not add JSON, YAML, CSV, or `.ods` copies of the same data; convert other inputs into `.fods`.
- **Readable files.** Write workbooks as readable XML so agents can edit them and version control shows useful diffs.
- **A valid default.** The default workbook must pass validation in tests. When it does not, the game refuses to start and the diagnostics name the sheet and cell.
- **Overrides never break the game.** Report every override problem with the workbook, sheet, cell, and a suggested repair, and use the default record for anything affected.
- **Validation per part.** Read list sheets by header name and drawings by marker row, never by fixed position. Check headers, record numbers from 1 to 100, value ranges, and references to numbers that the default workbook defines; a broken header makes its whole sheet unused, and a broken row, floors group, layout, drawing, or palette row falls back on its own. Every default map, player, and scenario must be playable. With overrides applied, check the playability of the start scenario, its floors, maps, layouts, and player only, so unused slots never block overrides; when overrides make a default record unplayable, disable those overrides.
- **Layout that survives edits.** Never place different records side by side in one sheet. Rows of different records stack downward, and data that is two-dimensional (map layouts, animated drawings) gets its own sheet, so inserting or deleting a row or column breaks at most one record.
- **Art in the workbook.** Drawings use the keys of the palette sheet: still drawings stacked under marker rows, animated drawings in their own sheet with frames side by side. Validate every key, color, and pixel position, and treat drawing mistakes like any other mistake.
- **Guards are not validation.** Shipped workbooks may lock headers, block row and column insertion, and offer value lists, but the reader must never depend on them.
- **Safe sound paths.** Sound paths are relative to the workbook's folder; reject absolute paths, URLs, `..`, and unsupported file types. When an override sound cannot be loaded at runtime, use the default record's file.
- **Safe reading.** Treat workbooks as hostile input: allow no document type declarations or custom entity expansion, and cap the file size, sheets, rows, and columns.
- **Format changes.** When the format changes, bump the workbook `version`, document the change, and provide a migration for existing workbooks.

### Authoring Contract

The spreadsheet application is the editor. Open Rogue supports it with:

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

Track asset origin, author, license, and AI-generation status. Before public publishing, implement reporting, unpublish/takedown, moderation state, blocklists where appropriate, and an operator audit trail. Establish terms, privacy handling, age assumptions, and a copyright process before accepting public user content or payment.

## Development Roadmap And Gates

The dates are less important than the exit criteria. Do not advance a phase because a checklist looks busy; advance when the user outcome is demonstrated.

### Phase 0: Make The Foundation Safe To Extend

Completed so far:

- Git was initialized on `main` with the original PoC as a baseline commit.
- Typed commands, ordered domain events, seeded randomness, versioned save/restore, and replay were added without changing the visible play loop.
- Save and replay JSON Schemas plus deterministic, corruption, and compatibility tests were added.
- Game data moved from a JSON content pack to default and override `.fods` workbooks with per-record fallback, cell-level diagnostics, a validation CLI, and reload on save.

Build next:

1. Add continuous checks for workbook validation, tests, and the production build.
2. Add migration tooling when the workbook format version changes.
3. Establish asset provenance and an explicit project/content license decision before external distribution.

Exit gate:

- the default workbook passes validation and loads through the versioned workbook format;
- invalid default data never reaches the renderer, invalid override data falls back, and both receive actionable diagnostics;
- the same resolution runs in tests, the CLI, and the game;
- a recorded headless run is deterministic;
- core tests cover movement, collision, combat, enemy turns, items, objectives, win/loss, save/load, and malformed workbooks.

### Phase 1: Prove The Creator Loop

Build next:

1. A polished starter workbook whose sheets explain themselves, and a first-override tutorial.
2. Placeholder slots that are easy to find and fill, with guidance on which sheets to copy for a new enemy, item, map, or scenario.
3. Loading a chosen override workbook and its assets in the browser without a development server.
4. Problem reports that a non-programmer can act on, refined by observing real users.
5. Lossless export of a playable package with both workbooks and all assets.
6. CLI checks for external agents: workbook validation and headless playtest runs.

Exit gate:

- at least five target users can make a distinct playable scenario without developer intervention;
- median time from a fresh copy to first successful playtest of a change is at most 15 minutes;
- at least 80% of observed testers finish the core flow;
- no test session loses creator data;
- every workbook change, including one made by an external agent, is validated before play, and every problem can be traced to a sheet and cell.

### Phase 2: Private Alpha And Sharing

Build only after Phase 1 evidence:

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

### Phase 3: Paid Beta

The free product should retain local creation, playtesting, export, and basic public play. Charge for recurring service value such as:

- hosted private projects and larger storage;
- longer version history and recovery;
- collaboration and team permissions;
- higher publishing, analytics, or customization limits;
- curated commercial asset or template workbooks with clear licenses.

Do not use export lock-in, data recovery, or essential bug fixes as monetization pressure.

Before calling the product commercially validated, observe repeated use and willingness to pay. A useful early gate is at least five unrelated paying customers who have each completed the create -> playtest -> keep/share loop. Revenue without creator activation is not sufficient evidence.

### Phase 4: Ecosystem, Only After Retention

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

Prefer a small number of polished, composable primitives over many unfinished systems. Do not add multiplayer, 3D, procedural world generation, native mobile apps, a public marketplace, or arbitrary scripting before the Phase 1 creator loop passes its gate.

## First Implementation Order

Workbook-based game data with per-record fallback and the deterministic command/event/save/replay engine have landed. Unless current evidence reveals a more urgent data-loss or security defect, continue with:

1. Grow the default workbook into a polished starter game within the 1–100 number ranges.
2. Improve in-sheet guidance and the Workbook panel by observing creators make a first override.
3. Load a chosen override workbook and its assets in the browser without a development server.
4. Export a playable package with both workbooks and all assets.
5. Extend declarative content (item effects, enemy behaviors, scenario rules) through the workbook format.
6. Add headless playtest commands for external agents.
7. Add optional hosted publishing and measure the activation funnel.

Do not begin by expanding combat depth or generating many assets. Those can make the demo look busier without proving that people can finish creations.

## Codex Working Rules

Before changing code:

- read this file, `README.md`, `package.json`, and the files governing the affected layer;
- inspect the actual workspace state and do not assume Git exists or the worktree is clean;
- identify which phase and exit criterion the change advances;
- preserve unrelated user work and do not initialize, commit, publish, or deploy unless requested.

While changing code:

- keep `src/core` free of Phaser, DOM, storage, network, and UI-framework dependencies;
- do not add built-in AI features, AI provider SDKs, or AI credentials (see Decision Record);
- do not build in-app data editors (see Decision Record);
- make content changes through the canonical workbooks under `public/content`, never by editing `dist`;
- extend the workbook parser, `docs/workbook-format.md`, and tests before relying on new content fields;
- never write to a creator's workbooks from the game, and make tools that write workbooks preserve content they do not understand;
- preserve backwards compatibility or provide an explicit migration;
- add tests proportional to the risk;
- keep error messages actionable for a non-programmer;
- avoid unrelated rewrites and speculative abstractions.

Baseline verification is:

```sh
npm test
npm run validate:content
npm run build
```

Add relevant integration, browser, export, or security checks as those surfaces appear. Report bundle warnings and other degraded checks; do not hide them by weakening thresholds without measurement.

When choosing between tasks, ask in order:

1. Does this help a target creator reach a shareable playable result faster?
2. Does it make a creator's project safer, clearer, more portable, or more recoverable?
3. Does it improve the quality of the thing they can make, not just the tool's feature count?
4. Does it produce evidence about activation, retention, willingness to pay, reliability, or cost?

If the answer to all four is no, keep the task out of the near-term roadmap.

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
