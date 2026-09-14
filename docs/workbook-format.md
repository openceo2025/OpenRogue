# Open Rogue Workbook Format

Format version 3. This is the reference for everyone who edits game data: people using a spreadsheet application and AI agents editing the files directly.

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
| `scenario` | A playable run: its player, goal tile, and the stack of floors to descend. |
| `map` | A floor layout, either drawn by hand or generated as rooms and corridors. |
| `board` | A weighted table of enemies or items that floors draw random spawns from. |
| `player` | A player character, with its pixel art and starting equipment. |
| `enemy` | An enemy, with its pixel art and the item it may leave behind. |
| `item` | A consumable, weapon, or armor item, with its pixel art. |
| `tile` | A map tile, with its pixel art. |

Every record type is numbered from 1 to 100, and only `game-001` is used. By convention numbers are written with three digits (`enemy-001`), but `enemy-1`, `enemy_001`, and `Enemy-001` all mean enemy 1. A sheet with a number outside 1 to 100 is reported and ignored.

The default workbook has a sheet for every number from 001 to 100 of every type. Records the built-in game does not use are placeholder slots: their first row is a `# Unused` comment, and players, enemies, items, and tiles among them have no pixel art, so the game draws a question mark for them. To add your own enemy, item, map, or scenario, copy a placeholder slot into the override workbook and fill it in. Other sheets can then refer to it by its number.

Other sheets:

- `workbook` declares the format and version.
- `README`, `notes`, `help`, and names starting with `_` or `#` are ignored, so use them for your own notes.
- Any other sheet name is reported and ignored.

## Record Sheet Layout

| | A | B | C | D | E |
| --- | --- | --- | --- | --- | --- |
| 1 | name | Blue Slime | Anything in column C or later is a note | | |
| 2 | maxHp | 14 | | | |
| 3 | # rows starting with # are comments | | | | |
| 4 | [palette] | | | | |
| 5 | key | color | | | |
| 6 | b | #3b5dc9 | | | |
| 7 | [frame] | | | | |
| 8 | 0 | | k | b | b |

- **Field rows:** column A holds the field name (not case-sensitive) and column B holds the value.
- **Comments:** a row whose column A starts with `#` is ignored. Blank rows are also ignored.
- **Sections:** a row whose column A is `[name]` starts a section. The other cells of that row are ignored, and every following row belongs to the section until the next section marker. Only `[frame]` may appear more than once.
- **Tables:** in a table section (`[floors]`, `[entries]`, `[placements]`, `[palette]`), the first row names the columns, in any order. A column named `note` or starting with `#` is ignored.

## Values

| Kind | Accepted |
| --- | --- |
| Whole number | A number cell, or text containing only digits. |
| TRUE/FALSE | A TRUE/FALSE cell, or the text `TRUE`, `FALSE`, `yes`, `no`, `1`, or `0`. |
| Choice | One of the listed words, not case-sensitive. |
| Text | Any text. Leading and trailing spaces are removed. |
| Color | `#` followed by six hexadecimal digits (`#3b5dc9`) or three (`#35c`). |
| Audio path | A path relative to the workbook's folder ending in `.wav`, `.ogg`, or `.mp3`. |

Paths cannot be absolute, cannot be URLs, and cannot contain `..`. Formula cells are read as the value they had when the file was saved.

## Pixel Art

Players, enemies, items, and tiles are drawn in their own sheet, so a record and its look travel together.

| Field | Required | Value |
| --- | --- | --- |
| `size` | no | Width and height of every frame in pixels, 4–32. Empty means 16. |
| `frameRate` | no | Frames shown per second, 1–30. Empty means every frame is shown once per second. |

- **Palette:** a `[palette]` table with the columns `key` and `color`. A key is 1 to 3 characters and is case-sensitive; every key needs its own row.
- **Frames:** each `[frame]` section is one animation frame, played in sheet order. The rows below the marker are pixel rows from the top; in each row, column C is the leftmost pixel. Put a palette key in a pixel's cell, or leave it empty for a transparent pixel. Columns A and B of a frame row are free for row labels, and column B must stay empty. A frame may have at most `size` rows and columns of pixels, and blank rows between frames are fine. At most 16 frames.
- **Animation:** one frame never animates. Several frames loop; without `frameRate`, two frames play at 2 per second, four frames at 4 per second, and so on. The game plays a character's frames faster while it walks.
- **Facing:** draw characters facing right. The game mirrors them when they face left.
- **No art:** a sheet without `[frame]` sections is drawn as a placeholder question mark. It is not an error.
- **Mistakes:** an unknown key, a pixel outside the frame, or a bad color is a mistake in the sheet, so an override sheet with one is not used and the default record, art included, is used instead.

In the default workbook, pixel cells are colored by conditional formatting, so the art is visible in LibreOffice Calc. The coloring covers the default palette keys; the game reads only the keys and the `[palette]` table.

## Record Types

### game-001

| Field | Required | Value |
| --- | --- | --- |
| `title` | yes | Text, up to 80 characters |
| `startScenario` | yes | Scenario number |
| `bgm` | no | Audio path for looping background music |
| `seMessage`, `seAttack`, `seSwing`, `seHit`, `seItem`, `seEquip`, `sePickup`, `seDefeat`, `seLevelUp`, `seStairs`, `seClear`, `seGameOver` | no | Audio paths for sound effects. `seAttack` plays when the player hits, `seSwing` when an attack hits nothing, and `seHit` when an enemy hits the player. |

### scenario-NNN

| Field | Required | Value |
| --- | --- | --- |
| `name` | yes | Text, up to 60 characters |
| `objective` | yes | Text, up to 300 characters |
| `player` | yes | Player number |
| `goalTile` | yes | Tile number. Stepping onto it descends to the next floor, or clears the scenario on the last floor. |

Required `[floors]` table with 1 to 20 rows, one per floor from the top. Its columns are:

| Column | Value |
| --- | --- |
| `map` | Map number for the floor |
| `enemyBoard` | Board number that random enemies are drawn from |
| `enemies` | How many random enemies to place, 0 to 100 |
| `itemBoard` | Board number that random items are drawn from |
| `items` | How many random items to place, 0 to 100 |

Random spawns go on walkable, empty tiles that are not goal tiles and are at least 5 steps from the player start. Spawning stops when no such tile is left. The player keeps HP, level, bag, and equipment between floors.

### map-NNN

| Field | Required | Value |
| --- | --- | --- |
| `name` | yes | Text, up to 60 characters |
| `generator` | no | `fixed` (the default) to draw the map by hand, or `rooms` to generate it |

**Fixed maps** add these fields:

| Field | Required | Value |
| --- | --- | --- |
| `startX` | yes | Player start column, from 0 |
| `startY` | yes | Player start row, from 0 |

- **Grid:** a required `[grid]` section holds one sheet row per map row, with tile numbers from column B rightward. Column A is free for row labels. The first grid row sets the width, every row must have the same width, blank rows cannot appear inside the grid, and the largest map is 200×200. Coordinates start at (0, 0) in the top-left grid cell.
- **Placements:** an optional `[placements]` table with the columns `type` (`enemy` or `item`), `no`, `x`, and `y` places fixed enemies and items.
- **Rules:** the player start and every placement must be inside the grid, on a walkable tile, and on a tile of its own. A fixed map used by a floor must contain the scenario's goal tile, reachable from the start.

**Rooms maps** are generated again every time a floor is entered, so no two runs look the same. They add these fields and have no sections:

| Field | Required | Value |
| --- | --- | --- |
| `width` | yes | 20 to 120 tiles |
| `height` | yes | 15 to 80 tiles |
| `rooms` | yes | How many rooms to try to place, 2 to 30 |
| `floorTile` | yes | Tile number for room and corridor floors; must not block |
| `wallTile` | yes | Tile number for walls; must block |

Every room is connected by corridors. The player starts in a random room, and the scenario's goal tile is placed in the room farthest from the start.

### board-NNN

| Field | Required | Value |
| --- | --- | --- |
| `name` | yes | Text, up to 60 characters |

Required `[entries]` table with at least one row and the columns `type` (`enemy` or `item`), `no`, and `weight` (1–10000). An entry's chance of being drawn is its weight divided by the total weight.

### player-NNN

| Field | Required | Value |
| --- | --- | --- |
| `name` | yes | Text, up to 60 characters |
| `maxHp` | yes | 1–9999. The player starts at full HP. |
| `attack` | yes | 0–999, before the weapon's bonus |
| `defense` | yes | 0–999, before the armor's bonus |
| `hpPerLevel` | yes | Max HP gained each level, 0–999. HP rises by the same amount. |
| `attackPerLevel` | yes | Attack gained each level, 0–99 |
| `defensePerLevel` | yes | Defense gained each level, 0–99 |
| `regen` | yes | Turns to regenerate 1 HP, 0–100, or 0 for none |
| `weapon` | no | Item number of the weapon equipped at the start; the item's category must be `weapon` |
| `armor` | no | Item number of the armor equipped at the start; the item's category must be `armor` |

Plus optional pixel art (see Pixel Art).

### enemy-NNN

| Field | Required | Value |
| --- | --- | --- |
| `name` | yes | Text, up to 60 characters |
| `maxHp` | yes | 1–9999 |
| `attack` | yes | 0–999 |
| `defense` | yes | 0–999 |
| `ai` | yes | `chaser` hunts the player once it sees them and wanders otherwise; `wander` moves at random; `guard` stays still until it sees the player, then hunts |
| `speed` | yes | Actions per turn: `1` or `2` |
| `exp` | yes | Experience awarded when defeated, 0–9999 |
| `drop` | no | Item number it may leave where it falls |
| `dropChance` | with `drop` | Chance of leaving the drop, 1–100 percent |

Plus optional pixel art. Every enemy attacks the player when it is next to them and not cut off by a wall corner. Enemies never attack each other. A drop is not left on a tile that already holds an item or on the goal tile.

### item-NNN

| Field | Required | Value |
| --- | --- | --- |
| `name` | yes | Text, up to 60 characters |
| `description` | no | Flavor text shown when the item is inspected, up to 200 characters |
| `category` | no | `consumable` (the default), `weapon`, or `armor` |

Plus optional pixel art, and the fields of the item's category. A field that belongs to another category is a mistake.

**Consumables** are used up. They add:

| Field | Required | Value |
| --- | --- | --- |
| `effect` | yes | One of the effects below |
| `amount` | depends | 1–999; required by every effect except `teleport` and `reveal` |

| Effect | What using the item does |
| --- | --- |
| `heal` | Restores `amount` HP, up to max HP |
| `attackUp` | Raises the player's attack by `amount` for good |
| `defenseUp` | Raises the player's defense by `amount` for good |
| `maxHpUp` | Raises max HP and HP by `amount` |
| `weaponUp` | Adds `amount` to the bonus of the equipped weapon. It cannot be used without a weapon and is kept when refused. |
| `armorUp` | Adds `amount` to the bonus of the equipped armor. It cannot be used without armor and is kept when refused. |
| `teleport` | Moves the player to a random empty tile at least 8 steps away |
| `blast` | Deals `amount` damage to every enemy the player can see, ignoring defense |
| `reveal` | Marks the whole floor as explored |

**Weapons** add to attack while equipped:

| Field | Required | Value |
| --- | --- | --- |
| `attack` | yes | Attack bonus, 0–99 |
| `critical` | no | Extra chance of a critical hit, 0–50 percent |

**Armor** adds to defense while equipped:

| Field | Required | Value |
| --- | --- | --- |
| `defense` | yes | Defense bonus, 0–99 |

Upgrades from `weaponUp` and `armorUp` stay with the item, which shows them after its name, such as `Bronze Sword +2`.

### tile-NNN

| Field | Required | Value |
| --- | --- | --- |
| `name` | yes | Text, up to 60 characters |
| `blocks` | yes | TRUE if nothing can walk onto the tile or see through it |

Plus optional pixel art. Tile art should fill the whole frame. Animated tiles, such as glowing stairs, play like any other art.

### workbook

| Field | Required | Value |
| --- | --- | --- |
| `format` | yes | `open-rogue-workbook` |
| `version` | yes | `3` |

The default workbook must have this sheet. In the override workbook it is optional, but if it names another format or version, the whole override workbook is ignored.

## Game Rules

These rules are fixed in the engine and apply to every workbook:

- **Turns:** moving, attacking, waiting, using, equipping, unequipping, and dropping an item each take one turn. Enemies act after the player.
- **Facing:** the player and enemies face the way they last moved, turned, or attacked. Walking into a wall or an enemy only turns the player to face it and takes no turn, and turning in place takes no turn either.
- **Attacking:** the attack command swings at the tile the player faces. A swing takes a turn even when it hits nothing, so the player can let an approaching enemy step in and strike first. A diagonal swing past a wall corner hits the wall.
- **Movement:** the player and enemies move in eight directions. A diagonal step cannot cut past the corner of a blocking tile.
- **Sight:** the player sees 8 tiles in every direction, and blocking tiles hide what is behind them. Seen tiles stay on the map.
- **Combat:** a hit deals attack minus defense (at least 1), varied by up to a quarter either way. The player's attack and defense include the equipped weapon and armor. A hit is critical, for 1.5 times the damage, 8% of the time plus the weapon's `critical` bonus.
- **Levels:** reaching the next level takes 8 experience, plus 7 more for each level after the first.
- **Bag and equipment:** the player carries up to 8 items and has one weapon slot and one armor slot. Items are picked up by walking onto them. Equipping swaps the bag item with whatever was equipped.

## How the Override Workbook Is Applied

1. **Each sheet is checked on its own.** A sheet with any mistake, including a mistake in its pixel art, is not used.
2. **Numbers must already exist.** Every number a sheet refers to must exist in the default workbook. The override workbook replaces records; it cannot add new numbers, so a sheet with a new number is ignored.
3. **The scenario the game starts with must stay playable.** The scenario named by `startScenario` in `game-001`, every map its floors use, and its player's starting equipment are checked with the overrides applied.
   - If an override map, player, or scenario is not playable, it is not used.
   - If a default map, player, or scenario becomes unplayable because of override sheets it uses, such as a floor tile that now blocks movement or a starting weapon that is no longer a weapon, those override sheets are not used.
   - Other maps and scenarios, such as placeholder slots, are not checked. Overriding a tile that only they use never disables the override.
4. **Records are replaced whole.** When an override sheet is not used, the default record with the same number is used in full, art included. A record never mixes override and default fields, so an override sheet without `[frame]` sections is drawn as a placeholder.
5. **Sound files fall back too.** If an override sound file cannot be loaded, the game uses the default record's file.

Every problem names the workbook, the sheet, and the cell, followed by a suggested fix:

```text
override.fods › enemy-001!B3: "attack" must be a whole number from 0 to 999 (found "strong"). Enter a whole number from 0 to 999.
```

The game lists these problems in its menu. `npm run validate:content` prints them, reports missing sound files, and exits with an error when anything needs fixing.

## Changes From Version 2

- Pixel art is drawn in record sheets with `[palette]` and `[frame]` sections. The `image` and `portrait` fields, and `systemPortrait` in `game-001`, were removed.
- Items gained `category`, `description`, and the weapon and armor fields; effects gained `weaponUp` and `armorUp`.
- Players gained `weapon` and `armor`; enemies gained `drop` and `dropChance`.
- `game-001` gained `seSwing` and `seEquip`.
- To update a version 2 override workbook, set `version` to 3, delete the removed fields, and draw or copy pixel art into the sheets.

## Editing the XML Directly

A `.fods` file is plain XML, so an AI agent or a script can edit it without a spreadsheet application. Keep the XML well formed and use this cell markup:

```xml
<table:table table:name="enemy-001">
 <table:table-row>
  <table:table-cell office:value-type="string"><text:p>maxHp</text:p></table:table-cell>
  <table:table-cell office:value-type="float" office:value="7"><text:p>7</text:p></table:table-cell>
 </table:table-row>
 <table:table-row>
  <table:table-cell office:value-type="float" office:value="3"><text:p>3</text:p></table:table-cell>
  <table:table-cell/>
  <table:table-cell office:value-type="string" table:number-columns-repeated="2"><text:p>k</text:p></table:table-cell>
 </table:table-row>
</table:table>
```

- **Numbers:** `office:value-type="float"` with `office:value`.
- **Text:** `office:value-type="string"` with the text in `<text:p>`. Escape `&`, `<`, and `>`.
- **Repeats:** `table:number-rows-repeated` repeats a row and `table:number-columns-repeated` repeats a cell. The second row above is a frame row whose pixels in columns C and D both hold the key `k`.
- **Adding an override:** copy the whole `<table:table>` element from `default.fods` into `override.fods`, inside `<office:spreadsheet>`, then change it.
- **Checking:** run `npm run validate:content` after every edit.
