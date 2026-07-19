import { describe, expect, it } from "vitest";
import { ContentCatalog } from "./content";
import { GameEngine } from "./GameEngine";
import type { ContentPack } from "./types";

const pack: ContentPack = {
  schemaVersion: 1,
  engineVersion: "0.1.0",
  id: "test-pack",
  name: "Test Pack",
  entryScenarioId: "scenario",
  assets: {
    images: {
      floor: "/floor.svg",
      wall: "/wall.svg",
      portal: "/portal.svg",
      hero: "/hero.svg",
      slime: "/slime.svg",
      herb: "/herb.svg",
    },
  },
  tiles: [
    { id: "floor", name: "Floor", symbol: ".", blocks: false, assetKey: "floor" },
    { id: "wall", name: "Wall", symbol: "#", blocks: true, assetKey: "wall" },
    { id: "portal", name: "Portal", symbol: "X", blocks: false, assetKey: "portal" },
  ],
  entities: [
    {
      id: "hero",
      name: "Player",
      kind: "player",
      glyph: "@",
      assetKey: "hero",
      blocks: true,
      stats: { hp: 10, maxHp: 10, attack: 4, defense: 1 },
    },
    {
      id: "slime",
      name: "Slime",
      kind: "enemy",
      glyph: "s",
      assetKey: "slime",
      blocks: true,
      ai: "chaser",
      stats: { hp: 3, maxHp: 3, attack: 2, defense: 0 },
    },
    {
      id: "herb",
      name: "Herb",
      kind: "item",
      glyph: "!",
      assetKey: "herb",
      blocks: false,
      itemEffectId: "heal-small",
    },
  ],
  maps: [
    {
      id: "test-map",
      name: "Test Map",
      width: 5,
      height: 5,
      playerStart: { x: 1, y: 1 },
      tiles: ["#####", "#...#", "#...#", "#..X#", "#####"],
      placements: [
        { definitionId: "slime", x: 2, y: 1 },
        { definitionId: "herb", x: 1, y: 2 },
      ],
    },
  ],
  scenarios: [
    {
      id: "scenario",
      name: "Scenario",
      mapId: "test-map",
      playerDefinitionId: "hero",
      objective: "Exit",
      winCondition: { type: "reachTile", tileId: "portal" },
    },
  ],
};

describe("GameEngine", () => {
  it("keeps rules independent from the renderer", () => {
    const engine = new GameEngine(new ContentCatalog(pack), "scenario");
    expect(engine.snapshot().player.position).toEqual({ x: 1, y: 1 });

    engine.movePlayer("east");
    expect(engine.snapshot().entities.find((entity) => entity.definitionId === "slime")).toBeUndefined();

    engine.movePlayer("south");
    engine.movePlayer("west");
    expect(engine.snapshot().player.stats?.hp).toBe(10);
  });

  it("wins when the player reaches an exit tile", () => {
    const exitPack: ContentPack = {
      ...pack,
      maps: [{ ...pack.maps[0], placements: [] }],
    };
    const engine = new GameEngine(new ContentCatalog(exitPack), "scenario");
    engine.movePlayer("south");
    engine.movePlayer("east");
    engine.movePlayer("east");
    engine.movePlayer("south");
    expect(engine.snapshot().status).toBe("won");
  });

  it("enters game over without removing the player", () => {
    const lethalPack: ContentPack = {
      ...pack,
      entities: pack.entities.map((entity) =>
        entity.id === "slime" && entity.stats ? { ...entity, stats: { ...entity.stats, attack: 20 } } : entity,
      ),
      maps: [{ ...pack.maps[0], placements: [{ definitionId: "slime", x: 1, y: 2 }] }],
    };
    const engine = new GameEngine(new ContentCatalog(lethalPack), "scenario");
    engine.movePlayer("west");
    expect(engine.snapshot().status).toBe("lost");
    expect(engine.snapshot().player.stats?.hp).toBe(0);
    expect(engine.snapshot().latestMessage.text).toContain("Press R");
  });
});
