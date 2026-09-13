# Open Rogue Workbook Format

Format version 1. This is the reference for everyone who edits game data: people using a spreadsheet application and AI agents editing the files directly.

## Files

| File | Role |
| --- | --- |
| `public/content/default/default.fods` | The built-in game. It must be completely valid; the game refuses to start otherwise. |
| `public/content/override/override.fods` | Your changes. Optional. Problems in this file never stop the game. |

Both files are flat OpenDocument spreadsheets (Flat XML ODF Spreadsheet, `.fods`). LibreOffice Calc opens and saves them directly. Microsoft Excel cannot open `.fods` files.

While `npm run dev` is running, saving either file reloads the game.

## Sheets

Each record is one sheet named `<type>-<number>`:

| Type | Purpose |
| --- | --- |
| `game` | Title, start scenario, and sounds. Only `game-001` is used. |
| `scenario` | A playable scenario: its map, player, goal, and random spawns. |
| `map` | A tile grid with the player start and fixed placements. |
| `board` | A weighted table of enemies or items for random spawns. |
| `player` | A player character. |
| `enemy` | An enemy. |
| `item` | An item that takes effect when the player steps on it. |
| `tile` | A map tile. |

Every record type is numbered from 1 to 100, and only `game-001` is used. By convention numbers are written with three digits (`enemy-001`), but `enemy-1`, `enemy_001`, and `Enemy-001` all mean enemy 1. A sheet with a number outside 1 to 100 is reported and ignored.

The default workbook has a sheet for every number from 001 to 100 of every type. Records the built-in game does not use are placeholder slots: their first row is a `# Unused` comment, and they use the images in `assets/placeholders/`. To add your own enemy, item, map, or scenario, copy a placeholder slot into the override workbook and fill it in. Other sheets can then refer to it by its number.

Other sheets:

- `workbook` declares the format and version.
- `README`, `notes`, `help`, and names starting with `_` or `#` are ignored, so use them for your own notes.
- Any other sheet name is reported and ignored.

## Record Sheet Layout

| | A | B | C |
| --- | --- | --- | --- |
| 1 | name | Rustling | Anything in column C or later is a note |
| 2 | image | assets/characters/rustling.svg | |
| 3 | maxHp | 7 | |
| 4 | # rows starting with # are comments | | |
| 5 | [entries] | | |
| 6 | type | no | weight |
| 7 | enemy | 1 | 3 |

- **Field rows:** column A holds the field name (not case-sensitive) and column B holds the value.
- **Comments:** a row whose column A starts with `#` is ignored. Blank rows are also ignored.
- **Sections:** a row whose column A is `[name]` starts a section. The other cells of that row are ignored, and every following row belongs to the section until the next section marker.
- **Tables:** in a table section (`[entries]`, `[placements]`, `[spawns]`), the first row names the columns, in any order. A column named `note` or starting with `#` is ignored.

## Values

| Kind | Accepted |
| --- | --- |
| Whole number | A number cell, or text containing only digits. |
| TRUE/FALSE | A TRUE/FALSE cell, or the text `TRUE`, `FALSE`, `yes`, `no`, `1`, or `0`. |
| Choice | One of the listed words, not case-sensitive. |
| Text | Any text. Leading and trailing spaces are removed. |
| Image path | A path relative to the workbook's folder ending in `.svg`, `.png`, `.jpg`, `.jpeg`, `.webp`, or `.gif`. |
| Audio path | A path relative to the workbook's folder ending in `.wav`, `.ogg`, or `.mp3`. |

Paths cannot be absolute, cannot be URLs, and cannot contain `..`. Formula cells are read as the value they had when the file was saved.

## Record Types

### game-001

| Field | Required | Value |
| --- | --- | --- |
| `title` | yes | Text, up to 80 characters |
| `startScenario` | yes | Scenario number |
| `systemPortrait` | yes | Image path for system messages |
| `bgm` | no | Audio path for looping background music |
| `seMessage`, `seAttack`, `seHit`, `seItem`, `seDefeat`, `seClear`, `seGameOver` | no | Audio paths for sound effects |

### scenario-NNN

| Field | Required | Value |
| --- | --- | --- |
| `name` | yes | Text, up to 60 characters |
| `objective` | yes | Text, up to 300 characters |
| `map` | yes | Map number |
| `player` | yes | Player number |
| `goalTile` | yes | Tile number. Stepping onto any tile with this number clears the scenario. |

Optional `[spawns]` table with the columns `board` (board number) and `count` (0–100). When the scenario starts, each row places `count` entries drawn from the board. Each entry goes on a random tile that is walkable, empty, not a goal tile, and at least 4 steps from the player start. Spawning stops when no such tile is left.

### map-NNN

| Field | Required | Value |
| --- | --- | --- |
| `name` | yes | Text, up to 60 characters |
| `startX` | yes | Player start column, from 0 |
| `startY` | yes | Player start row, from 0 |

Required `[grid]` section: one sheet row per map row, with tile numbers from column B rightward. Column A is free for row labels.

- **Size:** the first grid row sets the width. Every row must have the same width, blank rows cannot appear inside the grid, and the largest map is 200×200.
- **Coordinates:** they start at (0, 0) in the top-left grid cell.

Optional `[placements]` table with the columns `type` (`enemy` or `item`), `no`, `x`, and `y`.

The player start and every placement must be inside the grid, on a walkable tile, and on a tile of its own.

### board-NNN

| Field | Required | Value |
| --- | --- | --- |
| `name` | yes | Text, up to 60 characters |

Required `[entries]` table with at least one row and the columns `type` (`enemy` or `item`), `no`, and `weight` (1–10000). An entry's chance of being drawn is its weight divided by the total weight.

### player-NNN

| Field | Required | Value |
| --- | --- | --- |
| `name` | yes | Text, up to 60 characters |
| `image` | yes | Image path, drawn at 64×64 |
| `portrait` | no | Image path for messages |
| `maxHp` | yes | 1–9999. The player starts at full HP. |
| `attack` | yes | 0–999 |
| `defense` | yes | 0–999 |

### enemy-NNN

The same fields as a player, plus:

| Field | Required | Value |
| --- | --- | --- |
| `ai` | yes | `chaser` (walks toward the player) or `wander` (walks randomly) |

An attack deals `attack − defense` damage, and always at least 1.

### item-NNN

| Field | Required | Value |
| --- | --- | --- |
| `name` | yes | Text, up to 60 characters |
| `image` | yes | Image path, drawn at 64×64 |
| `portrait` | no | Image path for messages |
| `effect` | yes | `heal`, `attackUp`, `defenseUp`, or `maxHpUp` |
| `amount` | yes | 1–999 |

### tile-NNN

| Field | Required | Value |
| --- | --- | --- |
| `name` | yes | Text, up to 60 characters |
| `image` | yes | Image path, drawn at 64×64 |
| `blocks` | yes | TRUE if nothing can walk onto the tile |

### workbook

| Field | Required | Value |
| --- | --- | --- |
| `format` | yes | `open-rogue-workbook` |
| `version` | yes | `1` |

The default workbook must have this sheet. In the override workbook it is optional, but if it names another format or version, the whole override workbook is ignored.

## How the Override Workbook Is Applied

1. **Each sheet is checked on its own.** A sheet with any mistake is not used.
2. **Numbers must already exist.** Every number a sheet refers to must exist in the default workbook. The override workbook replaces records; it cannot add new numbers, so a sheet with a new number is ignored.
3. **The scenario the game starts with must stay playable.** The scenario named by `startScenario` in `game-001`, and the map it is played on, are checked with the overrides applied.
   - If an override map or scenario is not playable, it is not used.
   - If the default map or scenario becomes unplayable because of override sheets it uses, such as a tile that now blocks movement, those override sheets are not used.
   - Other maps and scenarios, such as placeholder slots, are not checked. Overriding a tile that only they use never disables the override.
4. **Records are replaced whole.** When an override sheet is not used, the default record with the same number is used in full. A record never mixes override and default fields.
5. **Files fall back too.** If an override image or sound file cannot be loaded, the game uses the default record's file.

Every problem names the workbook, the sheet, and the cell, followed by a suggested fix:

```text
override.fods › enemy-001!B4: "attack" must be a whole number from 0 to 999 (found "strong"). Enter a whole number from 0 to 999.
```

The game lists these problems in its Workbook panel. `npm run validate:content` prints them, reports missing files, and exits with an error when anything needs fixing.

## Editing the XML Directly

A `.fods` file is plain XML, so an AI agent or a script can edit it without a spreadsheet application. Keep the XML well formed and use this cell markup:

```xml
<table:table table:name="enemy-001">
 <table:table-row>
  <table:table-cell office:value-type="string"><text:p>maxHp</text:p></table:table-cell>
  <table:table-cell office:value-type="float" office:value="7"><text:p>7</text:p></table:table-cell>
 </table:table-row>
</table:table>
```

- **Numbers:** `office:value-type="float"` with `office:value`.
- **Text:** `office:value-type="string"` with the text in `<text:p>`. Escape `&`, `<`, and `>`.
- **Repeats:** `table:number-rows-repeated` repeats a row and `table:number-columns-repeated` repeats a cell. LibreOffice uses both to compress identical rows and cells.
- **Adding an override:** copy the whole `<table:table>` element from `default.fods` into `override.fods`, inside `<office:spreadsheet>`, then change it.
- **Checking:** run `npm run validate:content` after every edit.
