# Open Rogue

Open Rogue is a browser-playable roguelike whose game data lives in spreadsheets. Every enemy, item, tile, map, spawn board, and scenario is a sheet in a flat OpenDocument spreadsheet (`.fods`). Rules live in renderer-independent TypeScript, and Phaser only draws the world.

## The Game

The built-in scenario, First Delving, is a five-floor descent:

- **Floors 1–4** are generated anew every run as rooms and corridors: two floors of Upper Halls, then two of Deep Caves.
- **Floor 5** is the hand-drawn Foundry Approach, where the Door Warden guards the way out.
- **Sight:** you only see what is in your line of sight, and explored areas stay on the map.
- **Enemies:** they hunt you once they spot you. Some patrol erratically, some wait on guard, and fast ones act twice per turn.
- **Growth:** defeating enemies earns experience, and each level raises your HP, attack, and defense.
- **Items:** herbs, stat boosts, and scrolls (teleport, lightning, map) go into an eight-slot bag to use when it matters.

## Play

1. Run `npm run dev -- --port 5180 --strictPort` and open the printed URL.
2. Press Enter to start.
3. Use these keys:

| Action | Keys |
| --- | --- |
| Move | Arrow keys, WASD, or the numeric keypad |
| Move diagonally | Q, E, Z, C, or the numeric keypad |
| Wait a turn | Space or Numpad 5 |
| Use a bag item | 1–8, or click the item |
| Restart with a new dungeon | R |

Walk into an enemy to attack it. Walking into a wall does not use a turn. Find the stairs on each floor to go down. Your best run is remembered in the browser.

Every run shows its seed in the side panel. Open the game with `?seed=<number>` in the URL, such as `http://127.0.0.1:5180/?seed=12345`, to play that same dungeon again.

## Game Data

- **Default workbook:** `public/content/default/default.fods` defines the built-in game.
- **Override workbook:** `public/content/override/override.fods` holds your changes. A sheet in it replaces the sheet with the same name in the default workbook.
- **Numbers:** records are numbered sheets such as `enemy-001`, `item-002`, and `map-001`. Scenarios, maps, and boards refer to other records by number.
- **Slots 1–100:** the default workbook has sheets numbered 001 to 100 for every record type. Records the built-in game does not use are placeholder slots marked `# Unused`; fill them through the override workbook. Numbers outside 1–100 are ignored.
- **Fallback:** if an override sheet has a mistake, the game uses the default record with the same number and lists the problem in the Workbook panel. An override can never stop the game.

Edit the workbooks in a spreadsheet application that saves Flat XML ODF Spreadsheet (`.fods`), such as LibreOffice Calc, or have an AI coding agent edit the XML. To change a record, copy its sheet from `default.fods` into `override.fods`, keep the sheet name, and edit the copy.

The complete sheet reference, including the fixed game rules, is [docs/workbook-format.md](docs/workbook-format.md).

## Commands

```sh
npm install
npm run dev -- --port 5180 --strictPort
npm run validate:content
npm test
npm run build
```

`npm run validate:content` loads both workbooks the same way the game does. It lists every override sheet that falls back to default data, with the cell to fix, and reports missing image and sound files. It exits with an error when anything needs fixing, so agents can run it after editing. Pass `--default <file>`, `--override <file>`, or `--no-override` to check other files.

## Deterministic Sessions

- **Commands and events:** player input enters the core as typed commands (move, wait, use item) and returns ordered, numbered domain events. The renderer animates those events instead of comparing snapshots.
- **Seeded runs:** each run is built from a seed. Generated floors, spawns, combat rolls, and enemy wandering all come from it, so the same seed and commands reproduce the same run.
- **Saves and replays:** `GameEngine.serialize()` produces a versioned save, and `GameEngine.serializeReplay()` produces a smaller seed-and-command replay.
- **Restoring:** `GameEngine.restore(...)` and `GameEngine.replay(...)` validate the document, the engine version, and a hash of the resolved workbook content before rebuilding the run. Restoring a save also replays its commands and rejects the file if the reproduced state differs from the stored state.
