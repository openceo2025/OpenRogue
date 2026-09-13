import { describe, expect, it } from "vitest";
import {
  boardSheet,
  defaultTestSheets,
  enemySheet,
  loadTestContent,
  mapSheet,
  scenarioSheet,
  sheet,
  sideRoomSheets,
  withSheets,
} from "./fixtures/testWorkbooks";
import { GameEngine } from "./GameEngine";

/** A 9×5 room with the start at (1, 1) and the goal at (7, 3). */
const WIDE_GRID = [
  [2, 2, 2, 2, 2, 2, 2, 2, 2],
  [2, 1, 1, 1, 1, 1, 1, 1, 2],
  [2, 1, 1, 1, 1, 1, 1, 1, 2],
  [2, 1, 1, 1, 1, 1, 1, 3, 2],
  [2, 2, 2, 2, 2, 2, 2, 2, 2],
];

function spawnContent(count: number) {
  return loadTestContent({
    defaults: withSheets(
      defaultTestSheets(),
      mapSheet({ grid: WIDE_GRID, placements: [] }),
      boardSheet(1, [
        ["enemy", 1, 2],
        ["item", 1, 1],
      ]),
      scenarioSheet([[1, count]]),
    ),
  });
}

describe("GameEngine", () => {
  it("refuses to start a scenario whose map cannot be played", () => {
    const { catalog, report } = loadTestContent({
      defaults: [...defaultTestSheets(), ...sideRoomSheets()],
      override: [sideRoomSheets({ startX: 0 })[1]],
    });

    expect(report.overrides).toEqual(["map-002"]);
    expect(() => new GameEngine(catalog, "scenario-002")).toThrow(/scenario-002 cannot be played/);
  });

  it("keeps rules independent from the renderer", () => {
    const engine = new GameEngine(loadTestContent().catalog, "scenario-001");
    expect(engine.snapshot().player.position).toEqual({ x: 1, y: 1 });

    engine.movePlayer("east");
    expect(engine.snapshot().entities.find((entity) => entity.definitionId === "enemy-001")).toBeUndefined();

    engine.movePlayer("south");
    engine.movePlayer("west");
    expect(engine.snapshot().player.stats?.hp).toBe(10);
  });

  it("wins when the player reaches the goal tile", () => {
    const { catalog } = loadTestContent({ defaults: withSheets(defaultTestSheets(), mapSheet({ placements: [] })) });
    const engine = new GameEngine(catalog, "scenario-001");

    engine.movePlayer("south");
    engine.movePlayer("east");
    engine.movePlayer("east");
    const result = engine.movePlayer("south");

    expect(result.snapshot.status).toBe("won");
    expect(result.events.map((event) => event.type)).toContain("ScenarioCompleted");
  });

  it("enters game over without removing the player", () => {
    const { catalog } = loadTestContent({
      defaults: withSheets(defaultTestSheets(), enemySheet({ attack: 20 }), mapSheet({ placements: [["enemy", 1, 1, 2]] })),
    });
    const engine = new GameEngine(catalog, "scenario-001");

    engine.movePlayer("west");

    expect(engine.snapshot().status).toBe("lost");
    expect(engine.snapshot().player.stats?.hp).toBe(0);
    expect(engine.snapshot().latestMessage.text).toContain("Press R");
  });

  it("blocks enemies behind other enemies instead of letting them fight", () => {
    const { catalog } = loadTestContent({
      defaults: withSheets(
        defaultTestSheets(),
        mapSheet({
          placements: [
            ["enemy", 1, 1, 2],
            ["enemy", 1, 1, 3],
          ],
        }),
      ),
    });
    const engine = new GameEngine(catalog, "scenario-001");
    const [front, back] = engine.snapshot().entities.filter((entity) => entity.kind === "enemy");

    const result = engine.movePlayer("west");

    expect(result.events.filter((event) => event.type === "DamageDealt")).toEqual([
      expect.objectContaining({ attackerId: front.id, defenderId: result.snapshot.player.id }),
    ]);
    expect(result.events).toContainEqual(
      expect.objectContaining({ type: "MovementBlocked", actorId: back.id, reason: "entity", blockerId: front.id }),
    );
    expect(result.snapshot.entities.find((entity) => entity.id === front.id)?.stats?.hp).toBe(3);
  });

  it("applies each item effect from the workbook", () => {
    const effects = [
      ["attackUp", 2, { attack: 6 }],
      ["defenseUp", 3, { defense: 4 }],
      ["maxHpUp", 5, { hp: 15, maxHp: 15 }],
    ] as const;
    for (const [effect, amount, expected] of effects) {
      const { catalog } = loadTestContent({
        defaults: withSheets(
          defaultTestSheets(),
          sheet("item-001", [
            ["name", "Charm"],
            ["image", "charm.svg"],
            ["effect", effect],
            ["amount", amount],
          ]),
          mapSheet({ placements: [["item", 1, 1, 2]] }),
        ),
      });
      const engine = new GameEngine(catalog, "scenario-001");

      const result = engine.movePlayer("south");

      expect(result.snapshot.player.stats).toMatchObject(expected);
      expect(result.snapshot.entities.some((entity) => entity.kind === "item")).toBe(false);
      expect(result.snapshot.latestMessage.speakerName).toBe("Charm");
    }
  });

  it("spawns board entries from the same seed at the same places, away from the start", () => {
    const { catalog } = spawnContent(4);

    const first = new GameEngine(catalog, "scenario-001", { seed: 2024 }).snapshot().entities;
    const second = new GameEngine(catalog, "scenario-001", { seed: 2024 }).snapshot().entities;

    expect(first).toEqual(second);
    const spawned = first.filter((entity) => entity.kind !== "player");
    expect(spawned).toHaveLength(4);
    expect(new Set(spawned.map((entity) => `${entity.position.x},${entity.position.y}`)).size).toBe(4);
    for (const entity of spawned) {
      const { x, y } = entity.position;
      expect(WIDE_GRID[y][x]).toBe(1);
      expect(Math.abs(x - 1) + Math.abs(y - 1)).toBeGreaterThanOrEqual(4);
    }
    const layouts = new Set(
      [1, 2, 3, 4, 5, 6].map((seed) =>
        JSON.stringify(new GameEngine(catalog, "scenario-001", { seed }).snapshot().entities.map((entity) => entity.id)),
      ),
    );
    expect(layouts.size).toBeGreaterThan(1);
  });

  it("stops spawning when no suitable floor tile is left", () => {
    const { catalog } = spawnContent(100);

    const entities = new GameEngine(catalog, "scenario-001", { seed: 7 }).snapshot().entities;

    // 20 walkable non-goal floor tiles, minus the 9 within 3 steps of the start.
    expect(entities.filter((entity) => entity.kind !== "player")).toHaveLength(11);
  });
});
