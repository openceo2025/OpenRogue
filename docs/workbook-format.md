# Open Rogue Workbook Format

Format version 4. This is the reference for everyone who edits game data: people using a spreadsheet application and AI agents editing the files directly.

## Files

| File | Role |
| --- | --- |
| `public/content/default/default.fods` | The built-in game. It must be completely valid; the game refuses to start otherwise. |
| `public/content/override/override.fods` | Your changes. Optional. Problems in this file never stop the game. |

Both files are flat OpenDocument spreadsheets (Flat XML ODF Spreadsheet, `.fods`). LibreOffice Calc opens and saves them directly. Microsoft Excel cannot open `.fods` files.

While `npm run dev` is running, saving either file reloads the game.

## Sheets

Records whose data fits in a row are rows of a list sheet that scrolls down. Only data that is two-dimensional, such as a hand-drawn map or an animated drawing, gets a sheet of its own.

| Sheet | Holds |
| --- | --- |
| `workbook` | The format and version. |
| `game` | Title, start scenario, and sounds, as fields. |
| `scenarios` | One row per scenario. |
| `floors` | One row per floor of every scenario, with the enemies and items the floor draws random spawns from written across the row. |
| `maps` | One row per map. |
| `map-NNN` | The hand-drawn layout of map NNN, such as `map-001`. |
| `players`, `enemies`, `items`, `tiles` | One row per record. |
| `traps`, `music`, `sounds` | Numbered traps, chip scores, and synthesized sound effects. |
| `palette` | The keys and colors every drawing uses. |
| `player-art`, `enemy-art`, `item-art`, `tile-art` | Still drawings of that record type, stacked one below another. |
| `portraits` | Optional full-size illustrations for players and friends, enemies and items. Each numbered record has one independent picture. |
| `player-art-NNN`, `enemy-art-NNN`, `item-art-NNN`, `tile-art-NNN` | One drawing, usually animated, with its frames side by side. |

- **Numbers:** each numbered table uses unsigned 8-bit numbers 1 through 255. Zero is reserved for absence (leave optional cells blank). All nine numbered lists contain a usable default at every number. Copy a record into your override and edit it. Deleting the override restores its default.
- **Notes:** `README`, `notes`, `help`, and sheet names starting with `_` or `#` are ignored, so use them for your own notes.
- **Other names:** any other sheet name is reported and ignored. A sheet named like `enemy-001` comes from format version 3; see Changes From Version 3.
- **Names:** sheet names are not case-sensitive, and the number may be written as `map-1`, `map_001`, or `map 001`.

## The royal expedition (format 4, optional extensions)

Older version 4 override files keep their numbers and need no migration. Each table has its own number space. Numeric table references fit in one unsigned byte. FODS uses spreadsheet numbers and saves keep versioned string IDs.
A scenario may have 1 to 255 consecutive floors. A floor may mix random spawns with the following columns.

- `zone` and `depth` label a region and local depth. `story` and `ending` are each at most 300 characters. `depth` and `scale` are optional integers from 1 to 255.
  `peace` suspends combat and hunger. `court` is a peaceful starting area with hero selection.
- `npc`, `npc2`, `npc3` and `npc4` refer to players. `boss` refers to an enemy that guards the way.
  `trap` selects a traps row and `traps` gives a count from 1 to 32. `hazard` is the chance of triggering in percent. `scale` sets encounter strength. `music` is a music row.
- `key` and `prize` are paired item numbers for an optional cache. A key cannot be required by the exit.
- Players have optional `role`, `job`, `sex`, `rank` (1–4), `trait`, `bonus`, `next`, `speech`, `stock` (up to eight comma-separated item numbers) and `gift`.
- Enemies may use `family`, `lineage` (line, single, unique), `rank`, `ability`, `chance`, `power`, `trap` and `flesh` (an item whose source becomes the defeated enemy).
- Items may have a display `group`, `price`, `sound`, `charges`, `sourceNo` (enemy), `trapNo` and a `program`. The same item number can hold different source numbers. The token `{enemy}` in its name uses that instance's source.
- A program is one to four blocks separated by |. Each block is trigger/target/verb/value/chance, e.g. `hit/front/slow/3/40` or `use/self/shape/20/100`. Use `effect=invoke` for a programmed consumable. The workshop and loader use the allowlists in `src/core/adventure.ts`. No evaluation, variables naming arbitrary fields, jumps, recursion, loops or file operations.
- `traps` has no, name, hazard, amount and optional sound. `music` has no, name, tempo (50–220), pulse, bass, drums. Each track is a string of 16, 32, 48 or 64 steps with . for rest, 0–7 for pitches or 0–2 for drums. `sounds` has no, name, wave, from, to and ms. Wave is sine, triangle, square or sawtooth. Frequencies range from 40 to 4000 Hz, duration from 20 to 1200 ms. Rows fall back independently.

The browser workshop accepts up to 3,000,000 bytes of source Flat ODS to account for spreadsheet styles and up to 2,000,000 bytes when serialized as compact data. Its 300,000-cell limit applies before stripping formatting.

### dialogues

An optional sheet with four named columns. Use one row per speaker on one floor. The first three cells are numbers from 1 through 255. `scenario` and `floor` identify an existing floor, `speaker` is one of that floor's `npc` through `npc4`, `shop` or `assistant` player numbers. Put the entire branch in the multiline text cell `script`. Extra `note` and `#...` columns are ignored. A second row for the same scene, invalid action, missing item or broken link rejects just that scene. An omitted row inherits the default. A literal `-` replaces the scene with the character's ordinary speech.

```text
1 旅の支度はできたか？
> 食べ物がほしい | 2 | item 16
> 道を教えて | 3
2 焼きたてのパンを持っていくといい。
3 城門を出たら南へ。森の先に村がある。
> 宿はある？ | 4 | gold 30
4 村の青い屋根だ。宿代を渡しておこう。
```

A numbered line begins with a decimal ID, a space and up to 200 characters of speech. Begin at 1. Attach up to four distinct replies to a line with `> label | next | action`. A reply label fits in 40 characters and excludes the separator. Only the action is optional. Use IDs 1–32, and a strictly larger target number for every reply. Every line must be reachable. Blank lines and lines beginning with # are ignored. A script fits in 12,000 characters. No expressions, markup, variable substitution or executable code are supported.

| Action | Result |
| --- | --- |
| `item 16` | Give one instance of item 16 (1–255). A full bag keeps the choice pending. |
| `gold 30` | Give 30 gold (1–9999). |
| `heal 10` | Restore up to 10 HP (1–9999). |
| `feed 25` | Restore up to 25 fullness (1–255). |

Talking still applies the character's usual first-visit benefits. A reply costs no turn and advances the line saved for that speaker number on this floor. Multiple keepers using the same number share one conversation. Reopening, revisiting and suspending never repeat a reward. Lines without replies end the branch. The workshop can edit either the choices or the text of this same cell.

### People and promotions

The `players` list serves playable forms and friendly actors. A starting court offers every row with `role=hero` and `rank=1`. Other scenarios use the designated player.

| Columns | Values and behavior |
| --- | --- |
| `role` | `hero`, `king`, `merchant`, `villager`, `lost`, `healer`, `peddler`. Legacy players can leave the extensions blank. |
| `job`, `sex`, `rank` | Job label up to 32 characters. Sex is `male` or `female`. Rank is 1–4. Each form has its own stats and drawing. |
| `next`, `promoteAt` | Advance one rank to another hero with at least the same bag size. Set an experience level of 2–999 or use the thresholds 5, 12 and 22. Leave both blank on the final form. |
| `trait`, `bonus` | Choose `force`, `guard`, `magic`, `prayer`, `stealth`, `dance`, `frenzy`, `bow`, `luck`, `lore`, `wild` or `vigor`. Bonus is 1–99. |
| `speech`, `gift`, `gold` | Up to 240 characters of dialogue. An item number for the initial kit or a one-time gift. A king or lost traveller may give 0–99999 gold. |
| `stock`, `pass`, `special` | Merchants and peddlers can add a restricted offer by filling both `pass` and `special`. This leaves up to seven ordinary stock entries. The customer keeps the pass. |
| `lockpick` | Optional boolean for `role=hero`. Each form of the built-in thief has this permission. |

On a peaceful floor set `enemies` to zero and clear `spawnTurns`, `traps` and `boss`. Hand-placed enemies are suppressed. Leaving with an unpaid bill can still provoke the shopkeeper. A traditional travelling vendor checks credit at a distance of three tiles or on departure. A floor shop uses its doorway and a sight check as described below.

A matching `key` and `prize` create an optional cache. Opening a chest or vault consumes one matching key on success unless the hero has `lockpick`. Stairs never inspect the key. A `boss` guards a reachable exit when there is room. Standing on sealed stairs draws the guardian back. Without a reachable placement, the stairs stay open.

### Item groups and effect blocks

`group` accepts `weapon`, `armor`, `missile`, `medicine`, `food`, `scroll`, `staff`, `accessory`, `craft`, `storage`, `device` or `key`. Keep `category` for the base behavior. A `price` is 1–99999. With `effect=invoke`, leave `amount` empty. Optional `charges` of 1–99 set the number of uses. Worn accessories cannot have charges.

| Part | Choices |
| --- | --- |
| When | `use` for an invoked tool, `hit`, `guard` or `step` for worn equipment, `throw` for a projectile |
| Target | `self`, `front`, `friend`, `line`, `nearby`, `room`, `attacker` (guard only), `floor` |
| Action | `damage`, `heal`, `sleep`, `confuse`, `slow`, `haste`, `paralyze`, `push`, `pull`, `swap`, `warp`, `shape`, `lure`, `trap`, `reveal`, `detect`, `eat`, `cleanse`, `silence`, `unlock`, `dread`, `dismiss`, `morph`, `siphon`, `butcher`, `banish`, `findFood`, `sense`, `alarm`, `summon`, `sober`, `curse`, `confuseTouch`, `proof`, `recharge`, `enchant`, `fortify`, `dispel`, `light`, `amnesia`, `sanctuary`, `dig`, `blank`, `slayer`, `findMagic`, `blind`, `weaken`, `grow` |
| Amount | 1–999 for damage, healing and food, 1–10 for pushing and pulling, 1–99 otherwise. Use 1 for actions without a magnitude. |
| Chance | 1–100 percent, defaults to 100 when omitted. |

The workshop offers the legal verbs for the selected trigger and target. `friend` heals the friendly actor in front. `floor` accepts lure or trap. A trap requires `trapNo`. A key has only `use/self/unlock/1`. Omit whitespace. See `SELF_ACTIONS`, `ENEMY_ACTIONS` and `NO_AMOUNT` in [adventure.ts](../src/core/adventure.ts) for the exact constraints. For instance `use/line/butcher/1/65` targets the first enemy on a ray with a 65% meat effect. Use `use/self/slayer/1` facing a monster to mark the wielded weapon against its family. Bosses cannot be removed by meat conversion, polymorph or a family ban.

- `hit/front/slow/3/40` gives a weapon a 40% chance to slow the struck enemy for three turns.
- `guard/attacker/damage/5/30` gives a shield a 30% retaliation chance. Reflected damage cannot trigger recursive retaliation.
- `use/self/eat/30|use/self/shape/24` on item 112 feeds and transforms the player. Set a starting `sourceNo` and put `{enemy}` in the name. A monster dropping meat supplies its own number. The instance keeps its source separately from its upgrades and charges.

### Identification, affinities and storage

These optional format 4 columns are read by header name. A missing or empty column keeps the earlier behavior. An invalid value rejects the affected row. The workshop and spreadsheet use the same keys.

- Set `scenarios.unidentified` to `TRUE` to shuffle the names and art of items with an `alias`. Each group (or category without a group) gets a separate shuffle based on the adventure seed. This consumes no combat or floor rolls. A new seed can give the same name to a different item. Identification is per record for the rest of the adventure, including copies on the floor or in storage. The built-in campaign and shaft enable this option.
- An actual use identifies the item, including a discharged wand that found no target. Merely aiming or cancelling costs nothing and reveals nothing. A merchant can appraise one for 30 gold while the account is settled. The `identify` effect and the `identify` storage power reveal one selected unknown type.
- `NameItem` assigns a temporary nickname to the unknown type, including copies underfoot, in a container and found later. The name is at most 16 UTF-16 code units, trimmed and free of control characters or directional formatting. An empty string restores the original disguise. The command costs no turn. The run records the nickname and clears it on identification. The large picture is a sealed package until the reveal. The nickname and knowledge last for this adventure only.
- Valid values of `element`, `weak` and `resist` are `fire`, `earth`, `metal`, `water` and `wood` (clockwise from the top). Older overrides using `grass` or `storm` are read as `wood` or `metal` respectively. An empty field is untyped. Matching elements and untyped pairings deal normal damage. A shield supplies the hero's defensive element and a weapon supplies the attack element. A transformation uses the monster's element for both. Items that deal damage supply their own element. Round down after applying the multiplier with a minimum of one for positive damage.
  - ×2, reverse ×1/2 — `fire → metal → wood → earth → water → fire`.
  - ×1.5, reverse ×2/3 — `fire → wood → water → metal → earth → fire`.
  - A monster with either explicit `weak` or `resist` uses its custom defensive table (1.5 for weakness, 0.5 for resistance and 1 otherwise). No built-in monster uses these exceptions.
  - When adapting a 0.19 override, choose one of the five values or clear fields using `wind`, `holy`, `shadow` or `ice`. A retired key triggers row fallback. To create holy water, set `category=herb`, `effect=heal` and `purify=TRUE`. This works with any element and bypasses evasion against undead enemies.
- Visual choices are `scan`, `atlas`, `bolt`, `nova`, `ember`, `frost`, `breeze`, `sleep`, `haste`, `slow`, `confusion`, `seal`, `quake`, `tide`, `heal`, `blessing`, `warp` and `sight`. A visual changes presentation only. For example, `use/self/detect/8` searches for traps and `visual=scan` displays rings, even if there is nothing new to find. The workshop previews the same animation as the field.

| `items.storage` for `effect=store` | On insertion | `fuel` |
| --- | --- | --- |
| empty or `keep` | Store the item unchanged | empty |
| `identify` | Reveal an unknown type | empty |
| `sort` | Merge ammunition and sort the contents | empty |
| `change` | Replace the item with another random record, excluding keys and containers. The interface asks first. | 1–99 |
| `heal`, `meal` | Restore up to 30 HP or 20 fullness respectively | 1–99 |
| `arrows`, `recharge` | Add 5 projectiles or 2 charges respectively, up to 99 | 1–99 |
| `forge`, `master` | Upgrade a weapon or armor by 1 or 2 respectively | 1–99 |
| `copy` | Duplicate an uncharged herb, scroll or food if there is another free space. Keys are excluded. | 1–99 |

The container spends one unit of fuel only when its power works. Once the power runs out the remaining pockets can still hold items. Each pocket is single-use. Removing an object, consuming its last charge or firing its final projectile reduces capacity by one. The last pocket releases its item and the container unravels. A failed removal, partial shot or swap that leaves the pocket occupied does not reduce capacity. The final carried pocket can be emptied into a full bag because the container frees a slot. Taking an object out never invokes its power.

`UseStored` can act on an entry in a carried or underfoot container, with optional target and material positions for tools. Swapping a weapon or armor returns the previous gear to that entry. An accessory must occupy a bag slot to be worn. Selling the container pays the sum of its own sale price and its contents. The player confirms packed sales and removal of a worn accessory.

## What an Override Replaces

An override workbook uses the same sheet names. Each of these parts replaces the part with the same number in the default workbook on its own:

| Part | Replaces |
| --- | --- |
| A row of `scenarios`, `maps`, `players`, `enemies`, `items`, `tiles`, `traps`, `music` or `sounds` | That record's row |
| All `floors` rows of one scenario | That scenario's floors |
| A `map-NNN` sheet | That map's layout |
| A drawing, in a stacked sheet or a sheet of its own | That record's drawing |
| A `palette` row | That key's color |
| The `game` sheet | The game settings |

Parts are independent. An override `enemies` row that only changes stats keeps the default drawing of that enemy, and an override drawing keeps the default stats.

## Sheet Layout

### List Sheets

`scenarios`, `floors`, `maps`, `players`, `enemies`, `items`, `tiles`, and `palette` are list sheets.

| | A | B | C | D |
| --- | --- | --- | --- | --- |
| 1 | no | name | maxHp | attack |
| 2 | 1 | ガサゴソ | 7 | 4 |
| 3 | 2 | 扉の番人 | 60 | 13 |

- **Header row:** the first row that is not blank and does not start with `#` names the columns, in any order and not case-sensitive. A column named `note` or starting with `#` is ignored.
- **Header mistakes:** an unknown column name or a missing required column makes the whole sheet unreadable, so none of its rows are used. The problem names the header cell and suggests the intended column.
- **Rows:** one row per record, with its number in the `no` column. Blank rows and rows starting with `#` are ignored. A row without a number is reported and ignored, and so is a second row for the same number.

### Field Sheets

`game`, `map-NNN`, and drawing sheets such as `enemy-art-004` are field sheets.

- **Fields:** column A holds the field name (not case-sensitive), column B the value, and column C or later a note.
- **Comments:** a row whose column A starts with `#` is ignored. Blank rows are also ignored.
- **Sections:** a row whose column A is `[name]` starts a section. The other cells of that row are ignored, and every following row belongs to the section until the next section marker.

### Guards in the Shipped Workbooks

The shipped workbooks protect their layout in a spreadsheet application:

- header rows and the field names of the `game` sheet are locked, and every other cell can be edited;
- rows and columns cannot be inserted or deleted, so a slip cannot shift a sheet;
- in the default workbook, sheets cannot be added, deleted, or renamed;
- the `ai`, `generator`, `category`, and `effect` columns offer lists of their values;
- pixel cells, map layout cells, and palette colors show their colors, and list sheets keep their header row in view.

The protection has no password, and the game never relies on it: it reads a workbook the same way whether or not it is protected, and anything unreadable falls back to the default. Pasting ignores the value lists, and an AI agent editing the XML is not limited by any of this.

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

## game

A field sheet.

| Field | Required | Value |
| --- | --- | --- |
| `title` | yes | Text, up to 80 characters. Names the browser tab; the game shows the name of the scenario being played. |
| `startScenario` | yes | Scenario number |
| `bgm` | no | Audio path for looping background music |
| `seMessage`, `seAttack`, `seSwing`, `seHit`, `seItem`, `seEquip`, `sePickup`, `seDefeat`, `seLevelUp`, `seStairs`, `seClear`, `seGameOver` | no | Audio paths for sound effects. `seAttack` plays when the player hits, `seSwing` when an attack hits nothing, and `seHit` when an enemy hits the player. |

## scenarios

| Column | Required | Value |
| --- | --- | --- |
| `no` | yes | Scenario number |
| `name` | yes | Text, up to 60 characters |
| `objective` | yes | Text, up to 300 characters |
| `player` | yes | Player number |
| `goalTile` | yes | Fallback stair tile number. A blank destination advances one floor and clears on the last. Other passage tiles may coexist. |
| `listed` | no | `TRUE` offers the scenario on the title screen. Empty means `FALSE`. The `startScenario` of the game sheet is always offered as a main choice. An opening court takes priority in the interface. |
| `unidentified` | no | `TRUE` enables per-run disguises on rows with an `alias`. Defaults to `FALSE`. |

Every scenario needs its floors in the `floors` sheet.

The title screen prioritizes a listed opening court. The start scenario and other listed scenarios appear as main choices. When there is a listed opening court, all remaining scenarios appear in the anthology. Every listed scenario is checked like the start scenario: its floors, maps, layouts, and player must be playable with overrides applied, and an override that would make one unplayable is not used.

## floors

| Column | Required | Value |
| --- | --- | --- |
| `scenario` | yes | Scenario number |
| `floor` | yes | Floor number, 1–255. A scenario's floors are numbered from 1 without gaps; rows may be in any order. |
| `map` | yes | Map number for the floor |
| `dropRate` | no | Percent chance of a drop on this floor, 0–100. Empty uses each enemy’s `dropChance`. Only enemies with a `drop` item take part. |
| `shop`, `assistant` | no | Use a `merchant` or `peddler` player number. The first opening uses `shop`. Further openings use `assistant` if given, otherwise `shop`. All keepers share the same store. A floor can hold four ordinary residents plus four keepers. |
| `wares` | no | 1–8 **distinct** comma-separated item numbers for a floor shop. With no wares the first keeper must supply stock. The ordinary vendor's pass check applies only to a separate vendor, outside floor shops. |
| `key`, `prize`, `vault` | no | Pair two item numbers for an optional chest. Set `vault=TRUE` to put the prize in a side room behind a locked door. The engine falls back to a chest if no annex fits. The built-in key number is 241. |
| `spawnTurns` | no | Every this many turns on the floor, one more enemy drawn from the floor's enemy list appears, 1–10000. Empty: no enemy appears after the floor is entered. |
| `spawnCap` | no | Enemies stop appearing while this many are on the floor, 0–100. Empty: the same as `enemies`. Used only with `spawnTurns`. |
| `enemies` | yes | How many random enemies to place, 0–100 |
| `enemy`, `weight` | no | Repeated pairs after `enemies`: an enemy number and how often it is drawn, 1–10000 |
| `items` | yes | How many random items to place, 0–100 |
| `features` | no | Up to 16 additional tiles. Use `246@3,5; 248@6,2` for zero-based x,y positions on a fixed map. Use tile numbers alone, e.g. `246; 251`, for automatic placement in generated rooms. |
| `item`, `weight` | no | Repeated pairs after `items`: an item number and its weight |

A dungeon shop occupies a randomly chosen room created by the ordinary generator. The interior is at least 4 × 4. It must accommodate eight display positions and 1–4 separate corridor mouths, with distinct interior thresholds and a free square alongside each one. Neither the start nor a passage may be inside the shop. Staff must leave the room connected when idle. A bounded sequence of layouts from the floor seed is tried if necessary. An unsuitable layout skips the optional shop.

A fixed layout can supply an empty rectangular shop with the same size and doorway rules. Keep a solid border around the shop except for the approaches, leaving the first step outside each opening free. Only a vault can add a 3 × 3 room to the south. Leave 4 rows below the 200-cell dimension limit and a reachable approach for a vault. Random placements and warps exclude locked vault cells.

Rarity uses the scenario's random floor-item slots. For each floor multiply `items` by the selected record's share of the total item weight. Sum those expected counts, divide by the number of random slots in the itinerary and multiply by 100. Rank 5 is (0, 0.08] percent, 4 through 0.20, 3 through 0.40, 2 through 1, and 1 above 1. Zero is unranked. Percentages for the current floor use its weights only. Fixed placements, enemy drops, shop stock, chests and vaults are independent.

- **Pairs:** every `enemy` or `item` column must be followed right away by its `weight` column. A floor may leave pairs empty; a pair with only one of its cells filled is a mistake.
- **Spawn lists:** an entry's chance of being drawn is its weight divided by the total weight of its list. A floor that places enemies or items needs at least one pair of that kind.
- **Placement:** random spawns go on walkable, empty tiles that are not goal tiles and are at least 5 steps from the player start. Spawning stops when no such tile is left.
- **Enemies over time:** with `spawnTurns`, an enemy appears at the end of every `spawnTurns`-th turn the player spends on the floor, on a walkable, empty tile that is not a goal tile, at least 5 steps from the player, and out of the player's sight. It needs an enemy list, and `spawnCap` (or `enemies`, when `spawnCap` is empty) must be at least 1.
- **Between floors:** the player keeps HP, level, bag, and equipment.
- **Size:** each workbook may have up to 32,000,000 characters, 2,000 sheets, 2,000 rows per sheet and 1,024 columns per row. The 255-floor limit applies to each scenario separately, within that shared row budget.

## maps

| Column | Required | Value |
| --- | --- | --- |
| `no` | yes | Map number |
| `name` | yes | Text, up to 60 characters |
| `generator` | yes | `fixed` to draw the map by hand in its `map-NNN` sheet, or `rooms` to generate it |
| `width` | rooms | 20 to 120 tiles |
| `height` | rooms | 15 to 80 tiles |
| `rooms` | rooms | How many rooms to try to place, 2 to 30 |
| `floorTile` | rooms | Tile number for room and corridor floors; must not block |
| `wallTile` | rooms | Tile number for walls; must block |

- **Rooms maps** use a seed when first entered. Returning restores the same floor, including explored cells, local residents, shop stock and remaining items. Every room is connected by corridors, the player starts in a random room, and the scenario's goal tile is placed in the room farthest from the start. A fixed map cannot fill in the rooms columns.
- **Fixed maps** need a `map-NNN` sheet in either workbook. A `map-NNN` sheet for a rooms map is not used.

## map-NNN

A field sheet with the hand-drawn layout of a map.

| Field | Required | Value |
| --- | --- | --- |
| `startX` | yes | Player start column, from 0 |
| `startY` | yes | Player start row, from 0 |

- **Grid:** a required `[grid]` section holds one sheet row per map row, with tile numbers from column B rightward. Column A is free for row labels. The first grid row sets the width, every row must have the same width, blank rows cannot appear inside the grid, and the largest map is 200×200. Coordinates start at (0, 0) in the top-left grid cell.
- **Placements:** an optional `[placements]` table with the columns `type` (`enemy` or `item`), `no`, `x`, and `y` places fixed enemies and items.
- **Rules:** the player start and every placement must be inside the grid, on a walkable tile, and on a tile of its own. After any floor overlays, a map needs a reachable goal or passage and a route to an exit. Automatic transfers cannot serve as walk-through cells to reach an exit behind them.

## players

| Column | Required | Value |
| --- | --- | --- |
| `no` | yes | Player number |
| `name` | yes | Text, up to 60 characters |
| `maxHp` | yes | 1–9999. The player starts at full HP. |
| `attack` | yes | 0–999, before the weapon's bonus |
| `defense` | yes | 0–999, before the armor's bonus |
| `hpPerLevel` | yes | Max HP gained each level, 0–999. HP rises by the same amount. |
| `attackPerLevel` | yes | Attack gained each level, 0–99 |
| `defensePerLevel` | yes | Defense gained each level, 0–99 |
| `regen` | yes | Turns to regenerate 1 HP, 0–100, or 0 for none |
| `bagSize` | no | How many items the bag holds, 1–40, or 20 when empty |
| `weapon` | no | Item number of the weapon equipped at the start; the item's category must be `weapon` |
| `armor` | no | Item number of the armor equipped at the start; the item's category must be `armor` |
| `fullness` | no | Starting fullness and initial maximum, 1–255. Leave empty to disable hunger. |
| `hungerTurns` | no | Turns to lose 1 fullness, 1–1000, or 10 when empty. Used only with `fullness`. |
| `art` | no | Number of another player whose drawing this player uses (see [Borrowed Drawings](#borrowed-drawings)) |
| `colors` | with `art` | Palette key swaps for the borrowed drawing, such as `b>r c>o` |

## enemies

| Column | Required | Value |
| --- | --- | --- |
| `no` | yes | Enemy number |
| `name` | yes | Text, up to 60 characters |
| `maxHp` | yes | 1–9999 |
| `attack` | yes | 0–999 |
| `defense` | yes | 0–999 |
| `ai` | yes | `chaser` hunts the player once it sees them and wanders otherwise; `wander` moves at random; `guard` stays still until it sees the player, then hunts |
| `speed` | yes | Actions per turn: `1` or `2` |
| `exp` | yes | Experience awarded when defeated, 0–9999 |
| `drop` | no | Item number it may leave where it falls |
| `dropChance` | with `drop` | Chance of leaving the drop, 1–100 percent |
| `accuracy` | no | Chance that its attacks hit the player, 1–100 percent, or 100 when empty |
| `evasion` | no | Chance that the player's attacks miss it, 0–99 percent, or 0 when empty |
| `element` | no | Monster attack and defense element. A blank gives neutral damage. |
| `weak`, `resist` | no | One weakness and one resistance. They cannot name the same element. |
| `undead` | no | `TRUE` makes this enemy vulnerable to purification by thrown holy water. |
| `art` | no | Number of another enemy whose drawing this enemy uses (see [Borrowed Drawings](#borrowed-drawings)) |
| `colors` | with `art` | Palette key swaps for the borrowed drawing, such as `b>r c>o` |

Every enemy attacks the player when it is next to them and not cut off by a wall corner. Confused enemies can hit other enemies. An attack that misses does no damage and shows a message; the player still turns toward the enemy that attacked. With `accuracy` and `evasion` both empty, every attack hits, as before these columns existed. When an item or the goal occupies the cell of a defeated enemy, its drop goes to the nearest reachable free floor cell, if one exists.

## items

| Column | Required | Value |
| --- | --- | --- |
| `no` | yes | Item number |
| `name` | yes | Text, up to 60 characters |
| `category` | no | `consumable` (when empty), `herb`, `scroll`, `food`, `ammo`, `weapon`, or `armor` |
| `effect` | consumable, herb, scroll, food | One of the effects below |
| `amount` | depends | 1–99 turns for a status, 1–99 points for `fuse`, 1–8 slots for `store` and 1–999 for other numeric effects. Leave empty for `teleport`, `reveal`, `identify` and `invoke`. |
| `attack` | weapon or ammo | Weapon bonus while equipped (0–99) or damage per projectile (1–99) |
| `critical` | no | Weapons only: extra chance of a critical hit, 0–50 percent |
| `defense` | armor | Defense bonus while equipped, 0–99 |
| `count` | no | Ammo only. 1–99 per bundle, default 1. Older sheets can omit the column. |
| `description` | no | Flavor text shown when the item is inspected, up to 200 characters |
| `element` | no | Attack element for a weapon, projectile or damaging effect. An armor element affects incoming damage. |
| `purify` | no | Set to `TRUE` only for a healing herb. Thrown at an undead enemy, it removes all remaining HP. Drinking it or hitting a living target still heals. |
| `pattern` | no | Weapons only. `point` (default), `fan` (front and both 45° neighbors), `twin` (front and back), `circle` (eight adjacent tiles), `spear` (up to two in line). |
| `seal` | no | Intrinsic trait. The equipment or ammunition must support it. See below. |
| `imprint` | no | Only a `weaponUp` or `armorUp` tool. Choose a seal from the corresponding category. Adds a distinct mark to the target instance. Older marks and its intrinsic seal remain active. |
| `alias` | no | A temporary name of up to 32 characters for a herb, scroll, staff or accessory. Leave blank for targeted tools, storage, names containing `{enemy}` and always-known items. |
| `visual` | no | One visual key from the list above. Scrolls default to `nova`. |
| `storage`, `fuel` | depends | Only with `effect=store`. Choose a power and supply fuel only for limited powers. |
| `capacityGain` | no | Only with `effect=food`. Raise maximum fullness by 1–255 before eating, capped at 255. |
| `art` | no | Number of another item whose drawing this item uses (see [Borrowed Drawings](#borrowed-drawings)) |
| `colors` | with `art` | Palette key swaps for the borrowed drawing, such as `b>r c>o` |

Compatible seals are defined in [armory.ts](../src/core/armory.ts). Each new `imprint` records a mark in `etched`. Earlier distinct marks remain in `inlays`. A shape mark (`reach`, `sweep`) adds its tiles to the base pattern. Fusion merges the distinct patterns, seals, target families and effect clauses of both items. The base keeps its name and element, borrowing the material's element only if untyped. A weapon keeps the higher critical chance. Each occupied tile can be struck only once in a swing. Walls and corners block each ray individually.

The base workbook fields remain single patterns and marks. Extra `patterns`, `inlays`, `morePrey` and `techniques` belong to the resulting physical instance in the run. Its description, icons, aim preview, combat and saved replay use the same combination.

| Category | Seals |
| --- | --- |
| Weapon | `reach`, `sweep`, `drain`, `butcher`, `undead`, `excavate`, `quick`, `true`, `venom` |
| Armor | `reflect`, `ward`, `sturdy`, `shelter`, `guard`, `clarity`, `anchor`, `thorns`, `flight`, `hunger` |
| Ammo | `venom` |
| Accessory | `harvest`, `quiet`, `hunger`, `seek`, `thrower`, `clarity`, `anchor`, `lucky`, `flight`, `ward`, `force`, `sustain`, `aim`, `guard` |

The group `treasure` can carry both a high price and an invoked effect. To make an elemental gem choose an `element`, set `effect=invoke` and use `use/room/damage/60`. The `harvest` seal lets the wearer collect a revealed trap using a compatible `device` row. The instance retains its original `trapNo`.

A cell that belongs to another category, such as `effect` on a weapon, is a mistake.

Throwing costs one action. A projectile travels in one of eight directions, up to 10 cells, stopping
at walls, blocked corners or the first enemy. The enemy's `evasion` applies except when purifying undead with holy water. A hit consumes the object.
An evaded or blocked shot lands at the closest reachable free spot (excluding stairs) if one exists.
An `ammo` shot consumes one unit, deals its `attack` in damage and ignores defense.
Bundles of the same record combine on pickup only when the total fits in 99 units.
A thrown `herb` applies `heal`, `attackUp`, `defenseUp`, `maxHpUp`, `teleport`, `blast` or one of the
five status effects below to the single enemy hit. Other thrown items deal 2 damage, including
ordinary `consumable` records and unread scrolls. Unequip worn gear before throwing it.

| Effect | What using the item does |
| --- | --- |
| `heal` | Restores `amount` HP, up to max HP |
| `attackUp` | Raises the player's attack by `amount` for good |
| `defenseUp` | Raises the player's defense by `amount` for good |
| `maxHpUp` | Raises max HP and HP by `amount` |
| `weaponUp` | Adds `amount` to the chosen weapon in the bag, on the ground or in use. |
| `armorUp` | Adds `amount` to the chosen armor in the bag, on the ground or in use. |
| `fuse` | Combine two weapons or two pieces of armor. Keep the first item's name and apply the combination rules above. Use the higher base attack or defense, both upgrade bonuses and `amount` (1–99). Consume the second item and tool only on confirmation. |
| `store` | Storage with `amount` single-use pockets (1–8). An ammunition bundle uses one space. Storage cannot be nested. A loaded container cannot be thrown. Its contents follow it when dropped, exchanged or carried downstairs. |
| `identify` | Choose an unknown item in the bag or underfoot. Consume the scroll and one action on success. |
| `invoke` | Runs the validated item blocks. See Item groups and effect blocks above. |
| `teleport` | Moves the player to a random empty tile at least 8 steps away |
| `blast` | Deals `amount` damage to every enemy the player can see, ignoring defense |
| `reveal` | Marks the whole floor as explored |
| `food` | Restores `amount` fullness, up to the current maximum. A player without fullness just eats it. |
| `sleep` | No actions, even when hit |
| `paralyze` | No actions until hit for damage or the effect expires. Hunger and misses do not break it. |
| `confuse` | Movement, attacks and throws use a direction chosen by the seeded random stream. A blocked move still costs an action. |
| `slow` | Reduces speed by one step. A normal actor acts only on even-numbered turns. |
| `haste` | Increases speed by one step, up to two actions per turn. |

For the five statuses, `amount` counts affected turns. Using an item affects the player, except
that reading a `scroll` with `sleep`, `paralyze`, `confuse` or `slow` affects all visible enemies.
For example, `category=herb`, `effect=sleep`, `amount=5` puts the drinker to sleep for the next
five turns. Throw the same herb at an enemy to make it miss five turns including its current one.

Status effects carry across floors. Applying a status again can extend its duration. An actor
already asleep or paralyzed cannot receive either of those two effects until it can act again.
Slow and haste cancel each other before speed is limited. A confused enemy may attack another
enemy. The defeated enemy can drop loot, but the player receives no experience for that kill.

Upgrades from `weaponUp` and `armorUp` stay with the item, which shows them after its name, such as `青銅の剣+2`.

## tiles

| Column | Required | Value |
| --- | --- | --- |
| `no` | yes | Tile number |
| `name` | yes | Text, up to 60 characters |
| `blocks` | yes | TRUE blocks walking. |
| `blocksThrow` | no | TRUE blocks projectiles, sight and forced flight. Empty inherits `blocks`. |
| `terrain` | no | Empty, `water`, `abyss`, `spikes`, `magma`, `poison`, `stairs`, `pit`, `warp` |
| `power` | no | 1–255. Spike damage (default 4), magma damage (10) or poison duration in turns (3). |
| `toFloor` | no | For a passage, use `by +1`, `by -1`, `to 4` or `exit`. Empty means `by +1`. |
| `carry` | no | `free` requires a free hand, `empty` also requires an empty bag (equipment excluded). Stairs default to `free`. Pits and warps default to `allow`, which preserves a held object. |
| `art` | no | Number of another tile whose drawing this tile uses (see [Borrowed Drawings](#borrowed-drawings)) |
| `colors` | with `art` | Palette key swaps for the borrowed drawing, such as `b>r c>o` |

Water and abyss take their collision settings from the same two flags as ordinary tiles. The defaults block walking but allow shots across them. A pushed or pulled actor can fly over impassable tiles but lands on the last walkable tile. Passage and damage tiles must be walkable. Spikes and magma deal damage on entry, 4 and 10 respectively unless overridden. Poison defaults to 3 turns. It costs the player 2 HP per turn and monsters 4. A random pit trap drops the hero one floor unless a guardian seals the way or the hero is on the final floor. The original warp trap still moves within a floor. Use a warp tile for travel between floors.

Stair examples are 3 (next), 246 (previous), 247 (skip one) and 248 (floor 2). Tiles 249–255 are water, abyss, spikes, magma, poison, pit and warp. If an older custom map needs the former decorative tiles 246–255, use 182–191 respectively for the original floor and wall themes. Tile rows with their own definitions retain those definitions.

Use as many passages as needed directly in a fixed map grid. The optional floor features overlay the shared map before play. Keep coordinates distinct and clear of the start and fixed placements. Generated placements use free space in rooms, sparing the main route, start, shop and original exit. A crowded generator may omit excess extras. Ordinary generated floor and wall IDs cannot themselves be hazards or portals.

Stepping on stairs gives the player the choice to travel. A pit or warp acts immediately. A guardian must be defeated before travelling. A relative step of +1 on the last floor means completion. Other destinations must be a distinct floor in the same scenario, or the explicit `exit`. Every floor needs a reachable path to completion. An optional detour can return to an earlier floor. Its map, residents, conversations, contents and exploration are preserved for this adventure. Plain floor numbers remain consecutive even on branching routes.

## palette

| Column | Required | Value |
| --- | --- | --- |
| `key` | yes | 1 to 3 characters, case-sensitive, such as `k` or `g` |
| `color` | yes | The key's color |

Every drawing uses these keys. An override palette row changes the color of that key in every drawing, or adds a new key.

## portraits

The optional `portraits` sheet associates detail art with existing numbered records. The shipped workbook contains all 765 rows. The header names are `slot` and `image`, in either order. A third `name` column in the shipped sheet is a reading aid. The slot is authoritative. For example, to give the first enemy another drawing without changing its stats or sprite, add just this row to the override.

| slot | image |
| --- | --- |
| enemy-001 | enemy-01:02 |

- Use `player-001` through `player-255` for heroes and residents, `enemy-001` through `enemy-255` for monsters and `item-001` through `item-255` for items. List a slot only once. The first occurrence counts.
- Each supplied sheet of images contains 4 × 4 cells. The reference `enemy-01:02` takes the second cell of `assets/portraits/enemy-01.webp` in the default content directory. Both numbers run from 01 through 16. Count left to right, top to bottom. Consult the workbook for the actual assignment.
- A custom `image` is a still WebP or PNG in a base64 data URL. The maximum is 512 pixels on either side and 32,000 characters including the prefix. File paths, external URLs, vector markup and animation are unsupported. The existing whole-workbook and workshop project limits still apply.
- The workshop reads a local PNG, JPEG or WebP of up to 12,000,000 bytes. It preserves proportions and exports a bounded raster image in this sheet. The picture travels with the override, with no additional file or server. Reset removes the override for that slot.
- Invalid rows produce a cell diagnostic and fall back independently. A browser decode failure retries the built-in picture and then the small sprite. Old books without the sheet still load. Portraits are presentation data and never affect the save or replay fingerprint.
- Conversations display the hero on the left and the resident on the right over the map. The guide and item details support zoom. The map continues to use the separate pixel drawings below.

## Drawings

Players, enemies, items, and tiles are drawn as pixel art. A record without a drawing is shown as a placeholder question mark; that is not an error.

**Stacked sheets** such as `item-art` hold still drawings, one below another:

| | A | B | C | D | E | F |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | size | 16 | | | | |
| 2 | [item 5] | 大薬草 | 0 | 1 | 2 | 3 |
| 3 | 0 | | | k | k | |
| 4 | 1 | | k | g | g | k |

- **Size:** the optional `size` field above the first drawing sets the width and height of every drawing in the sheet, 4–32 pixels, or 16 when it is empty.
- **Markers:** a marker row such as `[item 5]` starts the drawing of item 5. The other cells of the marker row are free for labels. The marker's type must match the sheet.
- **Pixels:** the rows below the marker are pixel rows from the top, up to `size` of them. In each row, column C is the leftmost pixel. Put a palette key in a pixel's cell, or leave it empty for a transparent pixel. Columns A and B are free for labels, but column B must stay empty. Blank rows between drawings are fine.

**Drawing sheets** such as `enemy-art-004` hold one drawing with its frames side by side:

| Field | Required | Value |
| --- | --- | --- |
| `size` | no | Width and height of every frame, 4–32 pixels, or 16 when empty |
| `frames` | no | How many frames sit side by side, 1–16, or 1 when empty |
| `frameRate` | no | Frames shown per second, 1–30. Empty means every frame of the current facing is shown once per second. |
| `directions` | no | Use `8` for a player or enemy with 8 or 16 frames. Leave blank for a single animation. |

For `directions` = `8`, group frames in this order: south, southwest, west, northwest, north, northeast, east, southeast. With 16 frames each facing has two consecutive frames. The first pair is used for portraits. Borrowed drawings retain these groups. The text drawing editor accepts `directions 8` before the pixel rows. The workshop duplicates or removes the same frame across all eight directions.

A `[frames]` section follows. Its rows are pixel rows, with frame 1 from column C, then one empty column, then frame 2, and so on. The empty column between frames must stay empty.

- **Animation** — Each facing plays its own loop. A single frame per facing is still. Without `frameRate`, two frames per facing play at 2 per second. Without `directions`, all frames form one loop. The game plays a character's frames faster while it walks.
- **Facing** — With eight directions the game uses each drawing as provided. For single-strip characters, draw the character facing right. The game mirrors the strip when facing left.
- **Twice:** a record drawn both in a stacked sheet and in a sheet of its own keeps the drawing that comes first in the workbook; the other is reported and ignored.
- **Mistakes:** a pixel outside the drawing, a filled cell between frames, or a key the palette does not have is a mistake in that drawing, so an override drawing with one is not used and the default drawing is used instead.

### Borrowed Drawings

A player, enemy, item, or tile row can use the drawing of another record of the same kind instead of a drawing of its own, so a stronger enemy, a floor of another color, or a second herb needs no new drawing.

- **`art`** is the number of the record whose drawing to use, such as `1` on enemy 12 to draw it like enemy 1. The drawing is the one in use after overrides, so redrawing enemy 1 in the override workbook redraws enemy 12 too.
- **`colors`** recolors the borrowed drawing. Write palette key swaps separated by spaces, each as the key to replace, `>`, and the key to use instead: `g>r k>b` draws green pixels red and black pixels blue. All swaps apply at once, so `b>r r>b` exchanges two colors. Keys the drawing does not use are fine; both keys of every swap must be in the palette. Empty `colors` shows the drawing unchanged.
- **One step only:** the record named by `art` must have a drawing of its own; it cannot borrow one itself. A drawing that is borrowed with `colors` but does not exist leaves a placeholder.
- **`art` comes first:** a record that sets `art` is never drawn with its own drawing. An override drawing of such a record is reported and not used.
- **Mistakes:** a number that does not exist, the record's own number, a record that borrows its drawing, `colors` without `art`, a swap that cannot be read, a key swapped twice, or a key the palette does not have is a mistake in the row, so an override row with one is not used.

## workbook

| Field | Required | Value |
| --- | --- | --- |
| `format` | yes | `open-rogue-workbook` |
| `version` | yes | `4` |

The default workbook must have this sheet. In the override workbook it is optional, but if it names another format or version, the whole override workbook is ignored.

## Game Rules

These rules are fixed in the engine and apply to every workbook:

- **Turns** — Moving, attacking, waiting, consuming a tool, manually picking up, throwing and dropping each cost one action. Equipment changes, ammunition selection, sorting, rearranging, storage and exchanging with an item on the floor are free. The default `UseItem` and `UseFloor` commands for a whetstone still target worn gear. `ImproveItem` specifies an explicit target. After the player spends all available actions, enemies act, enemies may appear (see `spawnTurns`), the player gets hungrier, then HP regenerates. When the player cannot act, the same sequence runs automatically until the player can act or the run ends.
- **Hunger:** a player with `fullness` loses 1 fullness on every turn whose number is a multiple of `hungerTurns`, and is warned at a fifth and a tenth of the most. At 0 the player starves: every turn takes 1 HP instead and HP does not regenerate, until food is eaten. Starving to 0 HP ends the run.
- **Facing** — Walking into a wall or an enemy normally just turns the player. Confusion is the exception. Turning in place is always free. When an enemy attacks, the player turns toward it.
- **Attacking** — One swing covers the equipped pattern once, even on an empty swing. Resolve the original occupants of the reachable cells in order. Walls and blocked corners cut off a ray. A creature on the nearer spear cell does not stop the second hit.
- **Movement:** the player and enemies move in eight directions. A diagonal step cannot cut past the corner of a blocking tile. Both on-screen pads can turn a blocked diagonal into a legal horizontal or vertical step. Replays store the resulting direction.
- **Sight:** the player sees 8 tiles in every direction, and blocking tiles hide what is behind them. Seen tiles stay on the map.
- **Combat:** a hit deals attack minus defense (at least 1), varied by up to a quarter either way. The player's attack and defense include the equipped weapon and armor. A hit is critical, for 1.5 times the damage, 8% of the time plus the weapon's `critical` bonus.
- **Levels:** reaching the next level takes 8 experience, plus 7 more for each level after the first.
- **Bag and equipment:** the player carries as many items as the player's `bagSize` (20 when empty) and has one weapon slot and one armor slot. Items are picked up by walking onto them. Equipping swaps the bag item with whatever was equipped.
- **Items underfoot** — Floor items follow the same use costs as carried ones. Taking an item into a free slot, consuming it or putting an item down costs one action. Swapping it with a bag item or equipping it costs no time. Equipping from the floor leaves the old gear there.
- **Targeted tools** — `ImproveItem` and `FuseItems` consume the tool on success. Gear can be in the bag, equipped or underfoot. The base stays in place. The other piece is consumed even if equipped. `StoreItem` moves an item into a container in the bag or on the floor. `TakeItem` returns it to the bag, stacking ammunition when possible.
- **Ammunition** — `SelectAmmo` chooses a bundle by its current bag position. The selection follows the item through sorting, rearrangement and suspension. Moving a bundle onto another of the same record and upgrade fills the destination to 99 and leaves excess in the original slot. Sorting consolidates bundles too. When a selected bundle is used up in a merge, selection follows the receiving bundle. When it leaves the bag otherwise, selection goes to the next available bundle.
- **Standing and walking** — On `peace` or `court` floors, residents occupy their tile and walking into one costs no action. On other floors the player swaps places with ordinary friendlies. Floor shopkeepers occupy their tiles. A touch on a reachable enemy sends the normal turn and attack commands.
- **Residents** — An adjacent friendly character can be addressed with the talk button. Attacking from the conversation requires confirmation. Projectiles stop at residents. A damaging hit on one resident turns every resident on the floor into an enemy, including the other shopkeepers. A miss or a healing effect does not. The next floor starts with its own normal residents.
- **Hand** — `FootMode` toggles automatic pickup. `Lift` takes only the item underfoot. The single hand position is independent of bag capacity. While carried it prevents melee and ordinary item use. `BagHand` stows the item, `SetDown` puts it down or swaps it with an object at the player's feet, and `ThrowHand` throws. Lifting and stowing cost no time. Putting down and throwing consume actions.
- **Shop** — Each display position stays at least two cells from every corridor mouth in Chebyshev distance. Bagging a tagged item makes all keepers step sideways onto the interior threshold of their respective openings until payment or `ReturnGoods`. Lifting merchandise reserves its original square. A keeper's rear sector spans ±45° inclusive, and every keeper must miss the player. Check the crossing against the directions visible at the time of the move. Independently draw one cardinal direction per keeper on every new turn, including repeats. A discovery inside the shop requires `BuyHand` or `ReturnHand`. Leaving undetected with the item succeeds, leaving an unpaid bill triggers pursuit. Hand, stock, unpaid IDs, debts and a pending question survive suspension.
- **Forms** — Transformed players may move, collect, exchange, drop and rearrange items or take them from storage. Revert for free to use items, activate powered storage, equip gear or throw.
- **Stairs** — Stepping onto stairs costs an action. `Descend` uses the destination underfoot, advances to the next turn without a separate enemy phase and can complete the adventure. The game asks first unless confirmation is disabled. A carried object always prevents stair travel.

## How the Override Workbook Is Applied

1. **Each part is checked on its own.** A row, floors of a scenario, layout, drawing, or palette row with any mistake is not used. A list sheet with a header mistake is not used at all.
2. **Numbers must already exist.** Every number an override uses, and the number of every part it replaces, must exist in the default workbook. The override workbook replaces records; it cannot add numbers.
3. **Drawings need their keys.** An override drawing, or a row's `colors`, is used only when every key it uses is in the palette, including override palette rows. A row can only borrow the drawing of a record that does not borrow one itself; when a default row borrows from a record that an override makes borrow, that override is not used.
4. **The scenarios on the title screen must stay playable.** The scenario named by `startScenario` and every scenario with `listed` set to `TRUE`, their floors, every map they use with its layout, and their players' starting equipment are checked with the overrides applied.
   - An override row that would make them unplayable is not used, and neither is a hand-drawn override map without a layout.
   - If a default record becomes unplayable because of overrides it uses, such as a floor tile that now blocks movement or a layout whose goal cannot be reached, those overrides are not used.
   - If a listed override scenario cannot be made playable, the default row of that number is used, and the scenario is offered only if that row is listed.
   - A court extends the checks to the entire anthology. Playable hero forms are checked as well. Other maps outside these routes can remain unused.
5. **Sound files fall back too.** If an override sound file cannot be loaded, the game uses the default file.

Every problem names the workbook, the sheet, and the cell, followed by a suggested fix:

```text
override.fods › enemies!D2: "attack" must be a whole number from 0 to 999 (found "strong"). Enter a whole number from 0 to 999.
```

The game lists these problems in its menu. `npm run validate:content` prints them, reports missing sound files, and exits with an error when anything needs fixing.

## Changes From Version 3

- Records moved from one sheet each (`enemy-001`) to rows of list sheets (`enemies`). Scenario floors moved to the `floors` sheet, and spawn boards were removed: each floor lists its enemies and items and their weights across its row.
- A hand-drawn map is a `maps` row with generator `fixed` plus a `map-NNN` sheet holding `startX`, `startY`, `[grid]`, and `[placements]`.
- Drawings moved out of record sheets into stacked sheets and drawing sheets with frames side by side, and every drawing uses the `palette` sheet.
- Rows, floors, layouts, drawings, and palette keys are replaced independently.

Convert a version 3 workbook with:

```sh
npm run migrate:workbook -- old-override.fods new-override.fods --boards old-default.fods
```

`--boards` names the version 3 default workbook, whose boards the floors of an override workbook may use; get it with `git show 8437c41:public/content/default/default.fods > old-default.fods`. Pass `--as default` to convert a default workbook. The command never overwrites its input, refuses to replace an existing file unless `--force` is given, and prints notes about anything it changed, such as a palette key renamed because another drawing used the same key for a different color.

## Editing the XML Directly

A `.fods` file is plain XML, so an AI agent or a script can edit it without a spreadsheet application. Keep the XML well formed and use this cell markup:

```xml
<table:table table:name="enemies" table:protected="true">
 <table:table-row>
  <table:table-cell office:value-type="string"><text:p>no</text:p></table:table-cell>
  <table:table-cell office:value-type="string"><text:p>name</text:p></table:table-cell>
 </table:table-row>
 <table:table-row>
  <table:table-cell office:value-type="float" office:value="1"><text:p>1</text:p></table:table-cell>
  <table:table-cell office:value-type="string"><text:p>ガサゴソ</text:p></table:table-cell>
 </table:table-row>
</table:table>
```

- **Numbers:** `office:value-type="float"` with `office:value`.
- **Text:** `office:value-type="string"` with the text in `<text:p>`. Escape `&`, `<`, and `>`.
- **Repeats:** `table:number-rows-repeated` repeats a row and `table:number-columns-repeated` repeats a cell. LibreOffice uses both to compress identical rows and cells, such as a run of pixels with the same key.
- **Attributes:** style, protection, and validation attributes do not change what the game reads; keep them so the spreadsheet stays guarded.
- **Adding an override:** copy a `<table:table-row>` from a list sheet of `default.fods` into the sheet with the same name in `override.fods`, below its header row, then change it. Copy a whole `<table:table>` for a `map-NNN` or drawing sheet.
- **Checking:** run `npm run validate:content` after every edit.
