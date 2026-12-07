# Open Rogue

Open Rogue is a browser-playable roguelike whose game data lives in spreadsheets. Every enemy, item, tile, map, spawn board, and scenario is a sheet in a flat OpenDocument spreadsheet (`.fods`), and even the pixel art is drawn in those sheets, one cell per pixel. Rules live in renderer-independent TypeScript, and Phaser only draws the world.

## The Game

The game's text is in Japanese. The built-in scenario, はじまりの迷宮 (First Delving), is a five-floor descent:

- **Floors 1–4** are generated anew every run as rooms and corridors: two floors of 上層の回廊 (Upper Halls), then two of 深層の洞窟 (Deep Caves).
- **Floor 5** is the hand-drawn 鋳造所への道 (Foundry Approach), where 扉の番人 (the Door Warden) guards the way out.
- **Face, then strike:** walking into an enemy only turns you toward it. The attack button swings at the tile you face, and a swing always passes a turn, so you can let an enemy step in and strike first.
- **Sight:** you only see what is in your line of sight, and explored areas stay on the map.
- **Enemies:** they hunt you once they spot you. Some patrol erratically, some wait on guard, and fast ones act twice per turn. Some leave items behind.
- **Growth:** defeating enemies earns experience, and each level raises your HP, attack, and defense.
- **Equipment and items:** equip a weapon and armor, sharpen them with whetstones and iron shards, and carry herbs and scrolls in a twenty-slot bag (the players sheet sets its size). Inspecting an item shows exactly what it does and how it would change your stats.

## Play

1. Run `npm run dev -- --port 5180 --strictPort` and open the printed URL. The layout adapts to desktop windows, tablets, and phones in portrait or landscape. Every screen shows the same 17 × 11 tiles around you, so a phone sees exactly as much of the dungeon as a computer.
2. Press Enter or tap Start.
3. Use these controls:

| Action | Keyboard | Touch |
| --- | --- | --- |
| Move | Arrow keys, WASD, or the numeric keypad | Pad |
| Move diagonally | Two direction keys pressed together (such as ↑ and →) or one pressed while the other is held; Q, E, Z, C; or the numeric keypad | Diagonal pad buttons |
| Face a spot, then step toward it | — | Touch the map to face that way, slide to aim, and let go to step |
| Turn without moving | Shift + direction, or T to lock turning | TURN in the center of the pad locks turning |
| Attack the tile you face | F or Enter | ATTACK |
| Wait a turn | Space or Numpad 5 | WAIT |
| Take the stairs you stand on | Enter when asked, or > or G later | Go down, in the question or on the map |
| Inspect a bag item, then use, equip, or drop it | 1–9 and 0 for the first ten slots, then Enter or X | BAG, then tap the item |
| Settings, map, menu, controls | O, M, Esc, ? | ⚙ and ☰ buttons |
| New dungeon | R twice | Menu |

An enemy that attacks you turns you toward it, so your next attack strikes back. Find the stairs on each floor; stepping onto them asks whether to go down. Settings (⚙ or O, also on the title screen) adjust music and sound volume, the stairs question, the map, how long arrow keys wait to make a diagonal, and tapping the map. Your best run is remembered in the browser.

Every run shows its seed in the menu. Open the game with `?seed=<number>` in the URL, such as `http://127.0.0.1:5180/?seed=12345`, to play that same dungeon again.

## Game Data

- **Default workbook:** `public/content/default/default.fods` defines the built-in game.
- **Override workbook:** `public/content/override/override.fods` holds your changes. Its rows and drawings replace the ones with the same number in the default workbook.
- **List sheets:** enemies, items, players, tiles, maps, and scenarios are rows of one sheet each, numbered 1 to 100, so you scroll down to compare them. Rows the built-in game does not use are noted as unused slots; fill them through the override workbook.
- **Floors:** the `floors` sheet has one row per floor of each scenario, with the enemies and items that floor spawns, and their weights, written across the row.
- **Sheets of their own:** a hand-drawn map layout (`map-001`) and an animated drawing (`enemy-art-004`, frames side by side). Still drawings of items and tiles are stacked in `item-art` and `tile-art`, and every drawing uses the keys of the `palette` sheet. One frame stays still; two frames play at 2 frames per second unless `frameRate` says otherwise.
- **Fallback:** if an override row, drawing, or layout has a mistake, the game uses the default one with the same number and lists the problem in the menu. An override can never stop the game.
- **Guards:** headers are locked and rows and columns cannot be inserted or deleted in the shipped workbooks, so the layout stays readable; the game still validates everything.

Edit the workbooks in a spreadsheet application that saves Flat XML ODF Spreadsheet (`.fods`), such as LibreOffice Calc, where the drawings show as colored cells, or have an AI coding agent edit the XML. To change a record, copy its row from a sheet of `default.fods`, paste it below the header of the same sheet in `override.fods`, and edit the copy. `npm run migrate:workbook` converts workbooks of format version 3.

The complete sheet reference, including the fixed game rules, is [docs/workbook-format.md](docs/workbook-format.md).

## Commands

```sh
npm install
npm run dev -- --port 5180 --strictPort
npm run validate:content
npm run playtest
npm test
npm run build
```

- **Validate:** `npm run validate:content` loads both workbooks the same way the game does. It lists every override sheet that falls back to default data, with the cell to fix, and reports missing sound files. It exits with an error when anything needs fixing, so agents can run it after editing. Pass `--default <file>`, `--override <file>`, or `--no-override` to check other files.
- **Playtest:** `npm run playtest` plays the start scenario headlessly with a simple bot over many seeds and reports how often it escapes and where it falls. Pass `--runs`, `--seed`, and the same workbook options.

## Deterministic Sessions

- **Commands and events:** player input enters the core as typed commands (move, turn, attack, wait, use, drop, unequip) and returns ordered, numbered domain events. The renderer animates those events instead of comparing snapshots.
- **Seeded runs:** each run is built from a seed. Generated floors, spawns, combat rolls, drops, and enemy wandering all come from it, so the same seed and commands reproduce the same run.
- **Saves and replays:** `GameEngine.serialize()` produces a versioned save, and `GameEngine.serializeReplay()` produces a smaller seed-and-command replay.
- **Restoring:** `GameEngine.restore(...)` and `GameEngine.replay(...)` validate the document, the engine version, and a hash of the resolved workbook content before rebuilding the run. Restoring a save also replays its commands and rejects the file if the reproduced state differs from the stored state.
