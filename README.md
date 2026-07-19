# Open Rogue

Open Rogue is a browser-playable roguelike authoring prototype. Content lives in validated, editable files, rules live in renderer-independent TypeScript, and Phaser only draws the world.

## Core Loop

1. Validate a versioned content pack and load its declared entry scenario.
2. Explore a turn-based grid map with arrow keys or WASD.
3. Bump blocking enemies to attack them.
4. Step onto items to trigger registered item effects.
5. Fulfill the scenario's declared win condition.
6. Edit content files or assets, reload the browser, and try the changed scenario.

## Editable Content

- Content pack: `public/content/default-pack/pack.json`
- Content-pack v1 JSON Schema: `schemas/content-pack-v1.schema.json`
- Save/replay JSON Schemas: `schemas/game-save-v1.schema.json`, `schemas/game-replay-v1.schema.json`
- Character and enemy assets: `public/content/default-pack/assets/characters/`
- Item assets: `public/content/default-pack/assets/items/`
- Map and tile assets: `public/content/default-pack/assets/environment/`
- Face portraits: `public/content/default-pack/assets/portraits/`
- BGM and sound effects: `public/content/default-pack/assets/audio/`
- Item behavior registry: `src/core/itemEffects.ts`
- Renderer-independent game rules: `src/core/GameEngine.ts`

To add a new item effect, add a function to `itemEffects` and reference its key with `itemEffectId` in the content pack. This keeps data files stable while allowing code-backed behavior to grow.

Every pack declares `schemaVersion`, `engineVersion`, `entryScenarioId`, tile symbols, and scenario entry/win data. Runtime, tests, and the validation CLI all use the same schema and semantic validator. Invalid content is rejected with field paths, received values, and suggested repairs.

Images and audio are resolved through the `assets.images` and `assets.audio` sections in `pack.json`. Keep the manifest keys stable and replace the file paths or files when swapping art, portraits, BGM, or SE.

World sprites and tiles are authored around a 64px tile size. The browser viewport shows a local window into a larger floor, and the camera scrolls around the player instead of showing the whole map at once.

## Deterministic Sessions

Player input now enters the core as typed commands and returns ordered, numbered domain events. The renderer consumes those events for feedback instead of inferring results from snapshot differences. A run records its seed, random-generator state, commands, messages, entities, turn, and status without depending on the DOM or Phaser.

`GameEngine.serialize()` produces a versioned save. `GameEngine.serializeReplay()` produces a smaller seed-and-command replay. `GameEngine.restore(...)` and `GameEngine.replay(...)` validate the document, engine/content compatibility, and content hash before rebuilding the run. Save restoration also replays the command history and rejects the file if the reproduced state differs from the stored state.

## Commands

```sh
npm install
npm run validate:content
npm run dev -- --host 127.0.0.1 --port 5180 --strictPort
npm test
npm run build
```

Pass one or more pack files after `--` to validate them explicitly:

```sh
npm run validate:content -- path/to/pack.json
```
