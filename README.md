# Open Rogue

Open Rogue is a browser-playable roguelike whose game data lives in spreadsheets. Every enemy, item, tile, map, spawn board, and scenario is a sheet in a flat OpenDocument spreadsheet (`.fods`). Rules live in renderer-independent TypeScript, and Phaser only draws the world.

## Game Data

- **Default workbook:** `public/content/default/default.fods` defines the built-in game.
- **Override workbook:** `public/content/override/override.fods` holds your changes. A sheet in it replaces the sheet with the same name in the default workbook.
- **Numbers:** records are numbered sheets such as `enemy-001`, `item-002`, and `map-001`. Scenarios, maps, and boards refer to other records by number.
- **Fallback:** if an override sheet has a mistake, the game uses the default record with the same number and lists the problem in the Workbook panel. An override can never stop the game.
- **Slots 1–100:** the default workbook has sheets numbered 001 to 100 for every record type. Records the built-in game does not use are placeholder slots marked `# Unused`; fill them through the override workbook. Numbers outside 1–100 are ignored.

Edit the workbooks in a spreadsheet application that saves Flat XML ODF Spreadsheet (`.fods`), such as LibreOffice Calc, or have an AI coding agent edit the XML. To change a record, copy its sheet from `default.fods` into `override.fods`, keep the sheet name, and edit the copy.

The complete sheet reference is [docs/workbook-format.md](docs/workbook-format.md).

## Play

1. Run `npm run dev -- --port 5180 --strictPort` and open the printed URL.
2. Move with the arrow keys or WASD, and press R to restart with a new random layout.
3. Bump enemies to attack them and step onto items to use them.
4. Reach the scenario's goal tile to clear it.
5. Save a workbook; the page reloads with the change.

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

- **Commands and events:** player input enters the core as typed commands and returns ordered, numbered domain events. The renderer uses those events for feedback instead of comparing snapshots.
- **Recorded state:** a run records its seed, random-generator state, commands, messages, entities, turn, and status, without depending on the DOM or Phaser. Random spawns come from the same seed.
- **Saves and replays:** `GameEngine.serialize()` produces a versioned save, and `GameEngine.serializeReplay()` produces a smaller seed-and-command replay.
- **Restoring:** `GameEngine.restore(...)` and `GameEngine.replay(...)` validate the document, the engine version, and a hash of the resolved workbook content before rebuilding the run. Restoring a save also replays its commands and rejects the file if the reproduced state differs from the stored state.
