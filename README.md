# Open Rogue

Open Rogue is a browser-playable roguelike creation engine prototype. The current build focuses on a decoupled runtime: content lives in editable files, rules live in renderer-independent TypeScript, and Phaser only draws the world.

## Core Loop

1. Load a scenario from a content pack.
2. Explore a turn-based grid map with arrow keys or WASD.
3. Bump blocking enemies to attack them.
4. Step onto items to trigger registered item effects.
5. Reach the exit tile to clear the scenario.
6. Edit content files or assets, reload the browser, and try the changed scenario.

## Editable Content

- Content pack: `public/content/default-pack/pack.json`
- Character and enemy assets: `public/content/default-pack/assets/characters/`
- Item assets: `public/content/default-pack/assets/items/`
- Map and tile assets: `public/content/default-pack/assets/environment/`
- Face portraits: `public/content/default-pack/assets/portraits/`
- BGM and sound effects: `public/content/default-pack/assets/audio/`
- Item behavior registry: `src/core/itemEffects.ts`
- Renderer-independent game rules: `src/core/GameEngine.ts`

To add a new item effect, add a function to `itemEffects` and reference its key with `itemEffectId` in the content pack. This keeps data files stable while allowing code-backed behavior to grow.

Images and audio are resolved through the `assets.images` and `assets.audio` sections in `pack.json`. Keep the manifest keys stable and replace the file paths or files when swapping art, portraits, BGM, or SE.

World sprites and tiles are authored around a 64px tile size. The browser viewport shows a local window into a larger floor, and the camera scrolls around the player instead of showing the whole map at once.

## Commands

```sh
npm install
npm run dev -- --host 127.0.0.1 --port 5180 --strictPort
npm test
npm run build
```

The development server is currently running at `http://127.0.0.1:5180`.
