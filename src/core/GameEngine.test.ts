import { describe, expect, it } from "vitest";
import { ContentCatalog } from "./content";
import {
  armorSheet,
  boardSheet,
  defaultTestSheets,
  enemySheet,
  itemSheet,
  loadTestContent,
  mapSheet,
  playerSheet,
  roomsMapSheet,
  scenarioSheet,
  sideRoomSheets,
  type Row,
  weaponSheet,
  withSheets,
} from "./fixtures/testWorkbooks";
import { experienceForLevel, GameEngine } from "./GameEngine";
import { INVENTORY_SIZE } from "./gameProtocol";

/** A walled room three tiles tall with the start at (1, 1) and the goal in the bottom-right corner. */
function room(width: number): number[][] {
  const wall = Array.from({ length: width }, () => 2);
  const floor = (goal: boolean) => Array.from({ length: width }, (_, x) => (x === 0 || x === width - 1 ? 2 : goal && x === width - 2 ? 3 : 1));
  return [wall, floor(false), floor(false), floor(true), wall];
}

/** A 12×5 room with the start at (1, 1) and the goal at (10, 3). */
const LONG_ROOM = room(12);

function engineFor(sheets: Parameters<typeof withSheets>[1][], seed?: number): GameEngine {
  const { catalog } = loadTestContent({ defaults: withSheets(defaultTestSheets(), ...sheets) });
  return new GameEngine(catalog, "scenario-001", { seed });
}

function openRoom(placements: Row[] = []) {
  return mapSheet({ grid: LONG_ROOM, placements });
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

  it("moves in eight directions and only turns, without spending a turn, when walking into walls", () => {
    const engine = engineFor([mapSheet({ placements: [] })]);

    const blocked = engine.movePlayer("northwest");
    expect(blocked.events.map((event) => event.type)).toEqual(["ActorTurned", "MovementBlocked"]);
    expect(blocked.snapshot.turn).toBe(1);
    expect(blocked.snapshot.player.facing).toBe("northwest");

    const moved = engine.movePlayer("southeast");
    expect(moved.snapshot.player.position).toEqual({ x: 2, y: 2 });
    expect(moved.snapshot.player.facing).toBe("southeast");
    expect(moved.snapshot.turn).toBe(2);
  });

  it("does not let diagonal steps cut past wall corners", () => {
    const grid = [
      [2, 2, 2, 2],
      [2, 1, 2, 2],
      [2, 1, 3, 2],
      [2, 2, 2, 2],
    ];
    const engine = engineFor([mapSheet({ grid, placements: [] })]);

    expect(engine.movePlayer("southeast").snapshot.player.position).toEqual({ x: 1, y: 1 });
    engine.movePlayer("south");
    expect(engine.movePlayer("east").snapshot.status).toBe("won");
  });

  it("only turns toward an enemy that is bumped into, and attacks with the attack command", () => {
    const engine = engineFor([]);

    const bumped = engine.movePlayer("east");
    expect(bumped.events.map((event) => event.type)).toEqual(["ActorTurned", "MovementBlocked"]);
    expect(bumped.snapshot.turn).toBe(1);
    expect(bumped.snapshot.entities.find((entity) => entity.kind === "enemy")?.stats?.hp).toBe(3);

    const attacked = engine.attack();
    expect(attacked.events[0]).toMatchObject({ type: "AttackMade", outcome: "hit", direction: "east", at: { x: 2, y: 1 } });
    expect(attacked.events.map((event) => event.type)).toContain("ActorDefeated");
    expect(attacked.snapshot.turn).toBe(2);
  });

  it("spends a turn swinging at empty air, so an approaching enemy steps in without striking first", () => {
    const engine = engineFor([enemySheet({ maxHp: 20 }), openRoom([["enemy", 1, 3, 1]])]);
    engine.turn("east");

    const swing = engine.attack();
    expect(swing.events[0]).toMatchObject({ type: "AttackMade", outcome: "miss", at: { x: 2, y: 1 } });
    expect(swing.snapshot.turn).toBe(2);
    expect(swing.snapshot.entities.find((entity) => entity.kind === "enemy")?.position).toEqual({ x: 2, y: 1 });
    expect(swing.snapshot.player.stats?.hp).toBe(10);

    const hit = engine.attack();
    expect(hit.events[0]).toMatchObject({ type: "AttackMade", outcome: "hit" });
    expect(hit.events.find((event) => event.type === "DamageDealt")).toMatchObject({ attackerId: hit.snapshot.player.id });
  });

  it("cannot attack past a wall corner", () => {
    const grid = [
      [2, 2, 2, 2, 2],
      [2, 1, 2, 1, 2],
      [2, 1, 1, 1, 2],
      [2, 1, 1, 3, 2],
      [2, 2, 2, 2, 2],
    ];
    const engine = engineFor([mapSheet({ grid, placements: [["enemy", 1, 2, 2]] })]);
    engine.turn("southeast");

    const result = engine.attack();

    expect(result.events[0]).toMatchObject({ type: "AttackMade", outcome: "wall" });
    expect(result.events.some((event) => event.type === "DamageDealt" && event.attackerId === result.snapshot.player.id)).toBe(false);
  });

  it("descends through every floor before the scenario is cleared", () => {
    const engine = engineFor([
      mapSheet({ placements: [] }),
      scenarioSheet([
        [1, 1, 0, 2, 0],
        [1, 1, 0, 2, 0],
      ]),
    ]);

    engine.movePlayer("southeast");
    const descended = engine.movePlayer("southeast");
    expect(descended.events.map((event) => event.type)).toContain("FloorChanged");
    expect(descended.snapshot).toMatchObject({ floor: 2, floorCount: 2, status: "playing", player: { position: { x: 1, y: 1 } } });

    engine.movePlayer("southeast");
    expect(engine.movePlayer("southeast").snapshot.status).toBe("won");
  });

  it("generates connected rooms maps from the seed", () => {
    const sheets = [roomsMapSheet(2, { width: 40, height: 24, rooms: 6 }), scenarioSheet([[2, 1, 3, 2, 2]])];
    const first = engineFor(sheets, 99).snapshot();
    const second = engineFor(sheets, 99).snapshot();
    const other = engineFor(sheets, 100).snapshot();

    expect(first.map).toEqual(second.map);
    expect(first.entities).toEqual(second.entities);
    expect(other.map.cells).not.toEqual(first.map.cells);
    const goals = first.map.cells.flat().filter((tile) => tile === "tile-003");
    expect(goals).toHaveLength(1);
    expect(first.map.cells[first.map.playerStart.y][first.map.playerStart.x]).toBe("tile-001");
    expect(first.entities.filter((entity) => entity.kind === "enemy")).toHaveLength(3);
  });

  it("enters game over without removing the player", () => {
    const engine = engineFor([enemySheet({ attack: 20 }), mapSheet({ placements: [["enemy", 1, 1, 2]] })]);

    const result = engine.wait();

    expect(result.snapshot.status).toBe("lost");
    expect(result.snapshot.player.stats?.hp).toBe(0);
    expect(result.snapshot.latestMessage.text).toContain("has fallen");
  });

  it("never lets enemies attack each other", () => {
    const engine = engineFor([
      mapSheet({
        placements: [
          ["enemy", 1, 1, 2],
          ["enemy", 1, 1, 3],
        ],
      }),
    ]);

    for (let turn = 0; turn < 4; turn += 1) {
      const result = engine.wait();
      for (const event of result.events) {
        if (event.type === "DamageDealt") expect(event.defenderId).toBe(result.snapshot.player.id);
      }
      if (result.snapshot.status !== "playing") break;
    }
  });

  it("keeps guards still until they see the player, then hunts", () => {
    const engine = engineFor([enemySheet({ ai: "guard" }), openRoom([["enemy", 1, 10, 3]])]);
    const guard = () => engine.snapshot().entities.find((entity) => entity.kind === "enemy");

    engine.wait();
    engine.wait();
    expect(guard()?.position).toEqual({ x: 10, y: 3 });

    engine.movePlayer("east");
    engine.movePlayer("east");
    engine.wait();
    expect(guard()?.position.x).toBeLessThan(10);
  });

  it("picks items up into the bag and uses them later", () => {
    const engine = engineFor([itemSheet({ name: "Whetstone", effect: "attackUp", amount: 2 }), mapSheet({ placements: [["item", 1, 1, 2]] })]);

    const picked = engine.movePlayer("south");
    expect(picked.events.map((event) => event.type)).toContain("ItemPickedUp");
    expect(picked.snapshot.inventory.map((item) => item.name)).toEqual(["Whetstone"]);
    expect(picked.snapshot.player.stats?.attack).toBe(4);

    const ignored = engine.useItem(3);
    expect(ignored.events).toEqual([expect.objectContaining({ type: "CommandIgnored", reason: "no-item" })]);

    const used = engine.useItem(0);
    expect(used.snapshot.player.stats?.attack).toBe(6);
    expect(used.snapshot.combat.attack).toBe(6);
    expect(used.snapshot.inventory).toEqual([]);
  });

  it("stops picking items up when the bag is full", () => {
    const grid = [[2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2], [2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 3, 2], [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2]];
    const placements = Array.from({ length: INVENTORY_SIZE + 1 }, (_, index): Row => ["item", 1, index + 2, 1]);
    const engine = engineFor([mapSheet({ grid, placements })]);

    let last = engine.snapshot();
    for (let step = 0; step <= INVENTORY_SIZE; step += 1) {
      const result = engine.movePlayer("east");
      last = result.snapshot;
      if (step === INVENTORY_SIZE) expect(result.events.map((event) => event.type)).toContain("InventoryFull");
    }
    expect(last.inventory).toHaveLength(INVENTORY_SIZE);
    expect(last.entities.filter((entity) => entity.kind === "item")).toHaveLength(1);
  });

  it("drops a bag item where the player stands and picks it up again", () => {
    const engine = engineFor([mapSheet({ placements: [["item", 1, 1, 2]] })]);
    engine.movePlayer("south");

    const dropped = engine.dropItem(0);
    expect(dropped.events.map((event) => event.type)).toContain("ItemDropped");
    expect(dropped.snapshot.inventory).toEqual([]);
    expect(dropped.snapshot.entities.find((entity) => entity.kind === "item")?.position).toEqual({ x: 1, y: 2 });
    expect(dropped.snapshot.turn).toBe(3);

    engine.movePlayer("north");
    expect(engine.movePlayer("south").snapshot.inventory.map((item) => item.name)).toEqual(["Herb"]);
  });

  it("equips weapons and armor from the bag, swapping out what was equipped", () => {
    const engine = engineFor([
      weaponSheet(2, 3, { critical: 5 }),
      armorSheet(3, 2),
      weaponSheet(4, 6),
      mapSheet({
        placements: [
          ["item", 2, 1, 2],
          ["item", 3, 2, 2],
          ["item", 4, 2, 1],
        ],
      }),
    ]);
    engine.movePlayer("south");
    engine.movePlayer("east");
    engine.movePlayer("north");
    expect(engine.snapshot().inventory.map((item) => item.name)).toEqual(["Sword 2", "Shield 3", "Sword 4"]);

    const equipped = engine.useItem(0);
    expect(equipped.events.map((event) => event.type)).toContain("ItemEquipped");
    expect(equipped.snapshot.equipment.weapon?.name).toBe("Sword 2");
    expect(equipped.snapshot.combat).toEqual({ attack: 7, defense: 1, critical: 13 });
    expect(equipped.snapshot.inventory.map((item) => item.name)).toEqual(["Shield 3", "Sword 4"]);

    expect(engine.useItem(0).snapshot.combat.defense).toBe(3);
    const swapped = engine.useItem(0);
    expect(swapped.snapshot.equipment.weapon?.name).toBe("Sword 4");
    expect(swapped.snapshot.inventory.map((item) => item.name)).toEqual(["Sword 2"]);
    expect(swapped.snapshot.combat.attack).toBe(10);

    const removed = engine.unequip("weapon");
    expect(removed.snapshot.equipment.weapon).toBeUndefined();
    expect(removed.snapshot.combat.attack).toBe(4);
    expect(removed.snapshot.inventory.map((item) => item.name)).toEqual(["Sword 2", "Sword 4"]);
  });

  it("starts with the player's equipment and adds it to every hit", () => {
    const engine = engineFor([weaponSheet(2, 40), armorSheet(3, 5), playerSheet({ weapon: 2, armor: 3 }), enemySheet({ maxHp: 30 })]);

    expect(engine.snapshot().equipment).toMatchObject({ weapon: { name: "Sword 2", plus: 0 }, armor: { name: "Shield 3" } });
    expect(engine.snapshot().combat).toMatchObject({ attack: 44, defense: 6 });
    engine.turn("east");
    const result = engine.attack();
    expect(result.events.find((event) => event.type === "DamageDealt")).toMatchObject({ remainingHp: 0 });
  });

  it("upgrades equipped gear with whetstones, which cannot be used without it", () => {
    const engine = engineFor([
      itemSheet({ name: "Whetstone", effect: "weaponUp", amount: 2 }),
      weaponSheet(2, 3),
      mapSheet({
        placements: [
          ["item", 1, 1, 2],
          ["item", 2, 2, 2],
        ],
      }),
    ]);
    engine.movePlayer("south");
    engine.movePlayer("east");

    const refused = engine.useItem(0);
    expect(refused.events.map((event) => event.type)).toEqual(["CommandIgnored", "MessageAdded"]);
    expect(refused.snapshot.inventory).toHaveLength(2);
    expect(refused.snapshot.turn).toBe(3);

    engine.useItem(1);
    const upgraded = engine.useItem(0);
    expect(upgraded.events.find((event) => event.type === "ItemUpgraded")).toMatchObject({ slot: "weapon", plus: 2 });
    expect(upgraded.snapshot.equipment.weapon).toMatchObject({ name: "Sword 2", plus: 2 });
    expect(upgraded.snapshot.combat.attack).toBe(9);
  });

  it("lets defeated enemies leave their drop item behind", () => {
    const engine = engineFor([weaponSheet(2, 3), enemySheet({ drop: 2, dropChance: 100 })]);
    engine.turn("east");

    const result = engine.attack();

    expect(result.events.find((event) => event.type === "ItemDropped")).toMatchObject({ definitionId: "item-002", at: { x: 2, y: 1 } });
    expect(result.snapshot.entities.find((entity) => entity.definitionId === "item-002")?.position).toEqual({ x: 2, y: 1 });
  });

  it("teleports, reveals the map, and blasts every enemy in sight", () => {
    const sheets = [
      itemSheet({ name: "Blink", effect: "teleport" }, "item-001"),
      itemSheet({ name: "Map", effect: "reveal" }, "item-002"),
      itemSheet({ name: "Thunder", effect: "blast", amount: 10 }, "item-003"),
      mapSheet({
        grid: room(20),
        placements: [
          ["item", 1, 2, 1],
          ["item", 2, 3, 1],
          ["item", 3, 4, 1],
          ["enemy", 1, 8, 2],
        ],
      }),
    ];
    const engine = engineFor(sheets, 5);
    engine.movePlayer("east");
    engine.movePlayer("east");
    const collected = engine.movePlayer("east").snapshot;
    expect(collected.inventory.map((item) => item.name)).toEqual(["Blink", "Map", "Thunder"]);

    const blast = engine.useItem(2);
    expect(blast.events.filter((event) => event.type === "DamageDealt")).toHaveLength(1);
    expect(blast.snapshot.entities.some((entity) => entity.kind === "enemy")).toBe(false);
    expect(blast.snapshot.progress.kills).toBe(1);

    const revealed = engine.useItem(1);
    expect(revealed.snapshot.explored.every((row) => /^1+$/.test(row))).toBe(true);

    const before = revealed.snapshot.player.position;
    const teleported = engine.useItem(0);
    const after = teleported.snapshot.player.position;
    expect(teleported.events.map((event) => event.type)).toContain("Teleported");
    expect(Math.abs(after.x - before.x) + Math.abs(after.y - before.y)).toBeGreaterThanOrEqual(8);
  });

  it("gains experience from defeated enemies and grows each level", () => {
    const engine = engineFor([enemySheet({ exp: experienceForLevel(1) + 1 })]);
    engine.turn("east");

    const result = engine.attack();

    expect(result.events.map((event) => event.type)).toContain("LevelGained");
    expect(result.snapshot.progress).toMatchObject({ level: 2, exp: 1, expToNext: experienceForLevel(2), kills: 1 });
    expect(result.snapshot.player.stats).toMatchObject({ maxHp: 13, attack: 5 });
  });

  it("regenerates HP over turns", () => {
    const { catalog } = loadTestContent({
      defaults: withSheets(defaultTestSheets(), playerSheet({ regen: 2 }), mapSheet({ placements: [] })),
    });
    const pack = structuredClone(catalog.pack);
    const player = pack.entities.find((entity) => entity.kind === "player");
    if (!player?.stats) throw new Error("Fixture player is missing stats.");
    player.stats.hp = 5;
    const engine = new GameEngine(new ContentCatalog(pack), "scenario-001");

    for (let turn = 0; turn < 4; turn += 1) engine.wait();

    expect(engine.snapshot().player.stats?.hp).toBe(7);
  });

  it("spawns board entries from the same seed at the same places, away from the start", () => {
    const sheets = [
      openRoom(),
      boardSheet(1, [
        ["enemy", 1, 2],
        ["item", 1, 1],
      ]),
      scenarioSheet([[1, 1, 4, 2, 0]]),
    ];

    const first = engineFor(sheets, 2024).snapshot().entities;
    const second = engineFor(sheets, 2024).snapshot().entities;

    expect(first).toEqual(second);
    const spawned = first.filter((entity) => entity.kind !== "player");
    expect(spawned).toHaveLength(4);
    expect(new Set(spawned.map((entity) => `${entity.position.x},${entity.position.y}`)).size).toBe(4);
    for (const entity of spawned) {
      const { x, y } = entity.position;
      expect(LONG_ROOM[y][x]).toBe(1);
      expect(Math.abs(x - 1) + Math.abs(y - 1)).toBeGreaterThanOrEqual(5);
    }
    const layouts = new Set(
      [1, 2, 3, 4, 5, 6].map((seed) => JSON.stringify(engineFor(sheets, seed).snapshot().entities.map((entity) => entity.position))),
    );
    expect(layouts.size).toBeGreaterThan(1);
  });

  it("shows only what the player can see and remembers explored cells", () => {
    const engine = engineFor([openRoom()]);
    const start = engine.snapshot();

    expect(start.visible[1][1]).toBe("1");
    expect(start.visible[1][11]).toBe("0");
    expect(start.explored[1][11]).toBe("0");

    for (let step = 0; step < 6; step += 1) engine.movePlayer("east");
    const moved = engine.snapshot();
    expect(moved.visible[1][11]).toBe("1");
    expect(moved.explored[1][1]).toBe("1");
  });
});
