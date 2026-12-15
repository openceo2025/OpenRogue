import { describe, expect, it } from "vitest";
import { ContentCatalog } from "./content";
import {
  addSideRoom,
  armor,
  defaultTestBook,
  emptyBook,
  enemy,
  herb,
  loadTestContent,
  player,
  roomsMap,
  smallGrid,
  type GridSpec,
  type Row,
  type TestBook,
  weapon,
  withChanges,
} from "./fixtures/testWorkbooks";
import { experienceForLevel, GameEngine } from "./GameEngine";
import { DEFAULT_BAG_SIZE } from "./gameProtocol";

/** A walled room three tiles tall with the start at (1, 1) and the goal in the bottom-right corner. */
function room(width: number): number[][] {
  const wall = Array.from({ length: width }, () => 2);
  const floor = (goal: boolean) => Array.from({ length: width }, (_, x) => (x === 0 || x === width - 1 ? 2 : goal && x === width - 2 ? 3 : 1));
  return [wall, floor(false), floor(false), floor(true), wall];
}

/** A 12×5 room with the start at (1, 1) and the goal at (10, 3). */
const LONG_ROOM = room(12);

function engineFor(changes: (book: TestBook) => void = () => undefined, seed?: number): GameEngine {
  const { catalog } = loadTestContent({ defaults: withChanges(changes) });
  return new GameEngine(catalog, "scenario-001", { seed });
}

/** Replaces the layout of map 1. */
function layout(book: TestBook, spec: GridSpec): void {
  book.grids.set(1, smallGrid(spec));
}

describe("GameEngine", () => {
  it("refuses to start a scenario whose map cannot be played", () => {
    const override = withChanges((book) => {
      book.grids.set(2, { ...addSideRoom(defaultTestBook()).grids.get(2), startX: 0 });
    }, emptyBook());
    const { catalog, report } = loadTestContent({ defaults: addSideRoom(defaultTestBook()), override });

    expect(report.overrides).toEqual(["map-002-grid"]);
    expect(() => new GameEngine(catalog, "scenario-002")).toThrow(/scenario-002 cannot be played/);
  });

  it("moves in eight directions and only turns, without spending a turn, when walking into walls", () => {
    const engine = engineFor((book) => layout(book, { placements: [] }));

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
    const engine = engineFor((book) => layout(book, { grid, placements: [] }));

    expect(engine.movePlayer("southeast").snapshot.player.position).toEqual({ x: 1, y: 1 });
    engine.movePlayer("south");
    expect(engine.movePlayer("east").snapshot.onStairs).toBe(true);
    expect(engine.descend().snapshot.status).toBe("won");
  });

  it("only turns toward an enemy that is bumped into, and attacks with the attack command", () => {
    const engine = engineFor();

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
    const engine = engineFor((book) => {
      book.enemies.set(1, enemy({ maxHp: 20 }));
      layout(book, { grid: LONG_ROOM, placements: [["enemy", 1, 3, 1]] });
    });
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

  it("turns the player toward an enemy that attacks, so the next attack strikes back", () => {
    const engine = engineFor((book) => {
      book.enemies.set(1, enemy({ maxHp: 20 }));
      layout(book, { grid: LONG_ROOM, placements: [["enemy", 1, 2, 2]] });
    });
    engine.turn("north");

    const waited = engine.wait();
    const types = waited.events.map((event) => event.type);
    expect(types.indexOf("ActorTurned")).toBeGreaterThan(types.indexOf("AttackMade"));
    expect(waited.events.find((event) => event.type === "ActorTurned")).toMatchObject({
      actorId: waited.snapshot.player.id,
      facing: "southeast",
    });
    expect(waited.snapshot.player.facing).toBe("southeast");

    const struck = engine.attack();
    expect(struck.events[0]).toMatchObject({ type: "AttackMade", outcome: "hit", at: { x: 2, y: 2 } });
  });

  it("misses enemies by their evasion and is missed by their accuracy, with a message and no damage", () => {
    const engine = engineFor((book) => {
      book.enemies.set(1, enemy({ maxHp: 20, accuracy: 1, evasion: 99 }));
      layout(book, { grid: LONG_ROOM, placements: [["enemy", 1, 2, 1]] });
    }, 5);
    engine.turn("east");

    const swing = engine.attack();
    const attacks = swing.events.filter((event) => event.type === "AttackMade");
    expect(attacks.map((event) => event.outcome)).toEqual(["evaded", "evaded"]);
    expect(swing.events.filter((event) => event.type === "RandomDrawn").map((event) => event.purpose)).toEqual(
      expect.arrayContaining(["hit"]),
    );
    expect(swing.events.some((event) => event.type === "DamageDealt")).toBe(false);
    expect(swing.snapshot.entities.find((entity) => entity.kind === "enemy")?.stats?.hp).toBe(20);
    expect(swing.snapshot.player.stats?.hp).toBe(10);
    const texts = swing.snapshot.messages.map((message) => message.text);
    expect(texts).toContain(`${swing.snapshot.player.name}の攻撃は外れた。`);
    expect(texts).toContain("Slimeの攻撃は外れた。");
  });

  it("draws nothing to decide hits when the enemy row has no accuracy or evasion", () => {
    const engine = engineFor((book) => {
      book.enemies.set(1, enemy({ maxHp: 20 }));
      layout(book, { grid: LONG_ROOM, placements: [["enemy", 1, 2, 1]] });
    });
    engine.turn("east");

    const swing = engine.attack();
    expect(swing.events.filter((event) => event.type === "AttackMade").map((event) => event.outcome)).toEqual(["hit", "hit"]);
    expect(swing.events.some((event) => event.type === "RandomDrawn" && event.purpose === "hit")).toBe(false);
  });

  it("decides hits from the seed, so the same commands replay to the same state", () => {
    const { catalog } = loadTestContent({
      defaults: withChanges((book) => {
        book.enemies.set(1, enemy({ maxHp: 60, accuracy: 50, evasion: 50 }));
        layout(book, { grid: LONG_ROOM, placements: [["enemy", 1, 2, 1]] });
      }),
    });
    const play = () => {
      const engine = new GameEngine(catalog, "scenario-001", { seed: 11 });
      engine.turn("east");
      for (let swing = 0; swing < 8; swing += 1) engine.attack();
      return engine;
    };
    const first = play();
    const outcomes = first.serialize();
    expect(play().serialize()).toEqual(outcomes);
    const texts = first.snapshot().messages.map((message) => message.text);
    expect(texts.some((text) => text.endsWith("の攻撃は外れた。"))).toBe(true);
    expect(texts.some((text) => text.includes("のダメージを与えた"))).toBe(true);
    expect(GameEngine.restore(catalog, outcomes).snapshot()).toEqual(first.snapshot());
  });

  it("cannot attack past a wall corner", () => {
    const grid = [
      [2, 2, 2, 2, 2],
      [2, 1, 2, 1, 2],
      [2, 1, 1, 1, 2],
      [2, 1, 1, 3, 2],
      [2, 2, 2, 2, 2],
    ];
    const engine = engineFor((book) => layout(book, { grid, placements: [["enemy", 1, 2, 2]] }));
    engine.turn("southeast");

    const result = engine.attack();

    expect(result.events[0]).toMatchObject({ type: "AttackMade", outcome: "wall" });
    expect(result.events.some((event) => event.type === "DamageDealt" && event.attackerId === result.snapshot.player.id)).toBe(false);
  });

  it("stops on the stairs and takes them only with the descend command, through every floor", () => {
    const engine = engineFor((book) => {
      layout(book, { placements: [] });
      book.floors = [
        { scenario: 1, floor: 1, map: 1 },
        { scenario: 1, floor: 2, map: 1 },
      ];
    });

    const early = engine.descend();
    expect(early.events).toEqual([expect.objectContaining({ type: "CommandIgnored", reason: "not-on-stairs" })]);

    engine.movePlayer("southeast");
    const arrived = engine.movePlayer("southeast");
    expect(arrived.events.map((event) => event.type)).toContain("StairsReached");
    expect(arrived.events.map((event) => event.type)).not.toContain("FloorChanged");
    expect(arrived.snapshot).toMatchObject({ floor: 1, onStairs: true, status: "playing", turn: 3 });

    const descended = engine.descend();
    expect(descended.events.map((event) => event.type)).toContain("FloorChanged");
    expect(descended.snapshot).toMatchObject({ floor: 2, floorCount: 2, onStairs: false, status: "playing", player: { position: { x: 1, y: 1 } } });

    engine.movePlayer("southeast");
    expect(engine.movePlayer("southeast").snapshot).toMatchObject({ status: "playing", onStairs: true });
    expect(engine.descend().snapshot).toMatchObject({ status: "won", onStairs: false });
  });

  it("lays out every floor from the seed and the floor number alone, whatever the player did before", () => {
    // A wandering enemy shut in a pocket draws from the run's random numbers every turn.
    const grid = [...room(12).slice(0, 4), [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2], [2, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2], [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2]];
    const { catalog } = loadTestContent({
      defaults: withChanges((book) => {
        book.enemies.set(1, enemy({ ai: "wander" }));
        layout(book, { grid, placements: [["enemy", 1, 1, 5]] });
        book.maps.set(2, roomsMap({ width: 30, height: 20, rooms: 5 }));
        book.floors = [
          { scenario: 1, floor: 1, map: 1 },
          { scenario: 1, floor: 2, map: 2, enemies: 3, enemySpawns: [[1, 1]], items: 3, itemSpawns: [[1, 1]] },
        ];
      }),
    });
    const secondFloor = (waits: number) => {
      const engine = new GameEngine(catalog, "scenario-001", { seed: 4242 });
      for (let wait = 0; wait < waits; wait += 1) engine.wait();
      engine.movePlayer("southeast");
      engine.movePlayer("southeast");
      for (let step = 0; step < 7; step += 1) engine.movePlayer("east");
      const snapshot = engine.descend().snapshot;
      expect(snapshot.floor).toBe(2);
      return {
        cells: snapshot.map.cells,
        start: snapshot.map.playerStart,
        placed: snapshot.entities.filter((entity) => entity.kind !== "player").map((entity) => [entity.definitionId, entity.position]),
        draws: engine.serializableState().random.draws,
      };
    };

    const direct = secondFloor(0);
    const delayed = secondFloor(3);

    expect(delayed.draws).toBeGreaterThan(direct.draws);
    expect(delayed.cells).toEqual(direct.cells);
    expect(delayed.start).toEqual(direct.start);
    expect(delayed.placed).toEqual(direct.placed);
  });

  it("generates connected rooms maps from the seed", () => {
    const changes = (book: TestBook) => {
      book.maps.set(2, roomsMap({ width: 40, height: 24, rooms: 6 }));
      book.floors = [{ scenario: 1, floor: 1, map: 2, enemies: 3, enemySpawns: [[1, 1]], items: 2, itemSpawns: [[1, 1]] }];
    };
    const first = engineFor(changes, 99).snapshot();
    const second = engineFor(changes, 99).snapshot();
    const other = engineFor(changes, 100).snapshot();

    expect(first.map).toEqual(second.map);
    expect(first.entities).toEqual(second.entities);
    expect(other.map.cells).not.toEqual(first.map.cells);
    const goals = first.map.cells.flat().filter((tile) => tile === "tile-003");
    expect(goals).toHaveLength(1);
    expect(first.map.cells[first.map.playerStart.y][first.map.playerStart.x]).toBe("tile-001");
    expect(first.entities.filter((entity) => entity.kind === "enemy")).toHaveLength(3);
    expect(first.entities.filter((entity) => entity.kind === "item")).toHaveLength(2);
  });

  it("enters game over without removing the player", () => {
    const engine = engineFor((book) => {
      book.enemies.set(1, enemy({ attack: 20 }));
      layout(book, { placements: [["enemy", 1, 1, 2]] });
    });

    const result = engine.wait();

    expect(result.snapshot.status).toBe("lost");
    expect(result.snapshot.player.stats?.hp).toBe(0);
    expect(result.snapshot.latestMessage.text).toContain("力尽きた");
  });

  it("never lets enemies attack each other", () => {
    const engine = engineFor((book) =>
      layout(book, {
        placements: [
          ["enemy", 1, 1, 2],
          ["enemy", 1, 1, 3],
        ],
      }),
    );

    for (let turn = 0; turn < 4; turn += 1) {
      const result = engine.wait();
      for (const event of result.events) {
        if (event.type === "DamageDealt") expect(event.defenderId).toBe(result.snapshot.player.id);
      }
      if (result.snapshot.status !== "playing") break;
    }
  });

  it("keeps guards still until they see the player, then hunts", () => {
    const engine = engineFor((book) => {
      book.enemies.set(1, enemy({ ai: "guard" }));
      layout(book, { grid: LONG_ROOM, placements: [["enemy", 1, 10, 3]] });
    });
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
    const engine = engineFor((book) => {
      book.items.set(1, herb({ name: "Whetstone", effect: "attackUp", amount: 2 }));
      layout(book, { placements: [["item", 1, 1, 2]] });
    });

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

  it("stops picking items up when the bag, sized by the player record, is full", () => {
    expect(engineFor().snapshot().bagSize).toBe(DEFAULT_BAG_SIZE);

    const grid = [[2, 2, 2, 2, 2, 2, 2, 2], [2, 1, 1, 1, 1, 1, 3, 2], [2, 2, 2, 2, 2, 2, 2, 2]];
    const placements = Array.from({ length: 4 }, (_, index): Row => ["item", 1, index + 2, 1]);
    const engine = engineFor((book) => {
      book.players.set(1, player({ bagSize: 3 }));
      layout(book, { grid, placements });
    });
    expect(engine.snapshot().bagSize).toBe(3);

    let last = engine.snapshot();
    for (let step = 0; step < 4; step += 1) {
      const result = engine.movePlayer("east");
      last = result.snapshot;
      if (step === 3) expect(result.events.map((event) => event.type)).toContain("InventoryFull");
    }
    expect(last.inventory).toHaveLength(3);
    expect(last.entities.filter((entity) => entity.kind === "item")).toHaveLength(1);
  });

  it("drops a bag item where the player stands and picks it up again", () => {
    const engine = engineFor((book) => layout(book, { placements: [["item", 1, 1, 2]] }));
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
    const engine = engineFor((book) => {
      book.items.set(2, weapon(3, { name: "Sword 2", critical: 5 }));
      book.items.set(3, armor(2, { name: "Shield 3" }));
      book.items.set(4, weapon(6, { name: "Sword 4" }));
      layout(book, {
        placements: [
          ["item", 2, 1, 2],
          ["item", 3, 2, 2],
          ["item", 4, 2, 1],
        ],
      });
    });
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
    const engine = engineFor((book) => {
      book.items.set(2, weapon(40, { name: "Sword 2" }));
      book.items.set(3, armor(5, { name: "Shield 3" }));
      book.players.set(1, player({ weapon: 2, armor: 3 }));
      book.enemies.set(1, enemy({ maxHp: 30 }));
    });

    expect(engine.snapshot().equipment).toMatchObject({ weapon: { name: "Sword 2", plus: 0 }, armor: { name: "Shield 3" } });
    expect(engine.snapshot().combat).toMatchObject({ attack: 44, defense: 6 });
    engine.turn("east");
    const result = engine.attack();
    expect(result.events.find((event) => event.type === "DamageDealt")).toMatchObject({ remainingHp: 0 });
  });

  it("upgrades equipped gear with whetstones, which cannot be used without it", () => {
    const engine = engineFor((book) => {
      book.items.set(1, herb({ name: "Whetstone", effect: "weaponUp", amount: 2 }));
      book.items.set(2, weapon(3, { name: "Sword 2" }));
      layout(book, {
        placements: [
          ["item", 1, 1, 2],
          ["item", 2, 2, 2],
        ],
      });
    });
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
    const engine = engineFor((book) => {
      book.items.set(2, weapon(3));
      book.enemies.set(1, enemy({ drop: 2, dropChance: 100 }));
    });
    engine.turn("east");

    const result = engine.attack();

    expect(result.events.find((event) => event.type === "ItemDropped")).toMatchObject({ definitionId: "item-002", at: { x: 2, y: 1 } });
    expect(result.snapshot.entities.find((entity) => entity.definitionId === "item-002")?.position).toEqual({ x: 2, y: 1 });
  });

  it("teleports, reveals the map, and blasts every enemy in sight", () => {
    const engine = engineFor((book) => {
      book.items.set(1, { name: "Blink", effect: "teleport" });
      book.items.set(2, { name: "Map", effect: "reveal" });
      book.items.set(3, { name: "Thunder", effect: "blast", amount: 10 });
      layout(book, {
        grid: room(20),
        placements: [
          ["item", 1, 2, 1],
          ["item", 2, 3, 1],
          ["item", 3, 4, 1],
          ["enemy", 1, 8, 2],
        ],
      });
    }, 5);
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
    const engine = engineFor((book) => book.enemies.set(1, enemy({ exp: experienceForLevel(1) + 1 })));
    engine.turn("east");

    const result = engine.attack();

    expect(result.events.map((event) => event.type)).toContain("LevelGained");
    expect(result.snapshot.progress).toMatchObject({ level: 2, exp: 1, expToNext: experienceForLevel(2), kills: 1 });
    expect(result.snapshot.player.stats).toMatchObject({ maxHp: 13, attack: 5 });
  });

  it("regenerates HP over turns", () => {
    const { catalog } = loadTestContent({
      defaults: withChanges((book) => {
        book.players.set(1, player({ regen: 2 }));
        layout(book, { placements: [] });
      }),
    });
    const pack = structuredClone(catalog.pack);
    const hero = pack.entities.find((entity) => entity.kind === "player");
    if (!hero?.stats) throw new Error("Fixture player is missing stats.");
    hero.stats.hp = 5;
    const engine = new GameEngine(new ContentCatalog(pack), "scenario-001");

    for (let turn = 0; turn < 4; turn += 1) engine.wait();

    expect(engine.snapshot().player.stats?.hp).toBe(7);
  });

  it("spawns from each floor's lists with the same seed at the same places, away from the start", () => {
    const changes = (book: TestBook) => {
      layout(book, { grid: LONG_ROOM, placements: [] });
      book.floors = [{ scenario: 1, floor: 1, map: 1, enemies: 3, enemySpawns: [[1, 2]], items: 1, itemSpawns: [[1, 1]] }];
    };

    const first = engineFor(changes, 2024).snapshot().entities;
    const second = engineFor(changes, 2024).snapshot().entities;

    expect(first).toEqual(second);
    const spawned = first.filter((entity) => entity.kind !== "player");
    expect(spawned.map((entity) => entity.kind).sort()).toEqual(["enemy", "enemy", "enemy", "item"]);
    expect(new Set(spawned.map((entity) => `${entity.position.x},${entity.position.y}`)).size).toBe(4);
    for (const entity of spawned) {
      const { x, y } = entity.position;
      expect(LONG_ROOM[y][x]).toBe(1);
      expect(Math.abs(x - 1) + Math.abs(y - 1)).toBeGreaterThanOrEqual(5);
    }
    const layouts = new Set(
      [1, 2, 3, 4, 5, 6].map((seed) => JSON.stringify(engineFor(changes, seed).snapshot().entities.map((entity) => entity.position))),
    );
    expect(layouts.size).toBeGreaterThan(1);
  });

  it("brings in an enemy every spawnTurns turns on a floor, out of sight, until spawnCap enemies are there", () => {
    const changes = (spawnCap: number) => (book: TestBook) => {
      book.enemies.set(1, enemy({ ai: "guard" }));
      layout(book, { grid: room(18), placements: [] });
      book.floors = [{ scenario: 1, floor: 1, map: 1, spawnTurns: 3, spawnCap, enemySpawns: [[1, 1]] }];
    };
    const engine = engineFor(changes(2), 7);
    const enemies = () => engine.snapshot().entities.filter((entity) => entity.kind === "enemy");

    engine.wait();
    engine.wait();
    expect(enemies()).toHaveLength(0);
    const third = engine.wait();
    const spawned = third.events.filter((event) => event.type === "EntitySpawned");
    expect(spawned).toHaveLength(1);
    const [first] = enemies();
    expect(third.snapshot.visible[first.position.y][first.position.x]).toBe("0");
    expect(Math.abs(first.position.x - 1) + Math.abs(first.position.y - 1)).toBeGreaterThanOrEqual(5);

    for (let turn = 0; turn < 3; turn += 1) engine.wait();
    expect(enemies()).toHaveLength(2);
    const twoSpawned = engine.snapshot().entities;
    for (let turn = 0; turn < 30; turn += 1) engine.wait();
    expect(enemies()).toHaveLength(2);

    const again = engineFor(changes(2), 7);
    for (let turn = 0; turn < 6; turn += 1) again.wait();
    expect(again.snapshot().entities).toEqual(twoSpawned);
  });

  it("loses a point of fullness every hungerTurns turns and warns as it runs low", () => {
    const engine = engineFor((book) => {
      book.players.set(1, player({ fullness: 10, hungerTurns: 2 }));
      layout(book, { placements: [] });
    });
    expect(engine.snapshot().fullness).toEqual({ value: 10, max: 10 });

    const changes = [];
    for (let turn = 0; turn < 20; turn += 1) changes.push(...engine.wait().events.filter((event) => event.type === "FullnessChanged"));
    expect(changes.map((event) => (event.type === "FullnessChanged" ? event.value : -1))).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
    const texts = engine.snapshot().messages.map((message) => message.text);
    expect(texts).toContain("おなかが減ってきた。");
    expect(texts).toContain("早く何か食べないと…");
    expect(texts.at(-1)).toContain("ぺこぺこ");
  });

  it("starves at no fullness: loses 1 HP every turn, stops regenerating, and can fall", () => {
    const engine = engineFor((book) => {
      book.players.set(1, player({ maxHp: 3, regen: 1, fullness: 1, hungerTurns: 1 }));
      layout(book, { placements: [] });
    });
    engine.wait();
    expect(engine.snapshot().fullness?.value).toBe(0);
    expect(engine.wait().snapshot.player.stats?.hp).toBe(2);
    expect(engine.wait().snapshot.player.stats?.hp).toBe(1);
    const last = engine.wait();

    expect(last.snapshot.status).toBe("lost");
    expect(last.events.map((event) => event.type)).toEqual(expect.arrayContaining(["ActorDefeated", "ScenarioCompleted"]));
    expect(last.snapshot.latestMessage.text).toContain("飢えて倒れた");
  });

  it("restores fullness with food, up to the most, and saves it with the run", () => {
    const { catalog } = loadTestContent({
      defaults: withChanges((book) => {
        book.players.set(1, player({ fullness: 10, hungerTurns: 1 }));
        book.items.set(1, herb({ name: "Bread", effect: "food", amount: 8 }));
        layout(book, { placements: [["item", 1, 1, 2], ["item", 1, 2, 2]] });
      }),
    });
    const engine = new GameEngine(catalog, "scenario-001", { seed: 3 });
    engine.movePlayer("south");
    engine.movePlayer("east");
    for (let turn = 0; turn < 5; turn += 1) engine.wait();
    expect(engine.snapshot().fullness?.value).toBe(3);

    const first = engine.useItem(0);
    expect(first.events.find((event) => event.type === "FullnessChanged")).toMatchObject({ previousValue: 3, value: 10, reason: "item:item-001" });
    expect(first.snapshot.messages.map((message) => message.text)).toContain("Breadを食べた。満腹度が7回復した。");
    expect(first.snapshot.fullness?.value).toBe(9);
    expect(engine.useItem(0).snapshot.messages.map((message) => message.text)).toContain("Breadを食べた。満腹度が1回復した。");

    const restored = GameEngine.restore(catalog, engine.serialize(), "food save");
    expect(restored.snapshot()).toEqual(engine.snapshot());
  });

  it("has no hunger when the player record has no fullness", () => {
    const engine = engineFor((book) => {
      book.items.set(1, herb({ name: "Bread", effect: "food", amount: 8 }));
      layout(book, { placements: [["item", 1, 1, 2]] });
    });
    engine.movePlayer("south");
    for (let turn = 0; turn < 300; turn += 1) engine.wait();
    expect(engine.snapshot().fullness).toBeUndefined();
    expect(engine.snapshot().status).toBe("playing");
    expect(engine.useItem(0).snapshot.latestMessage.text).toBe("Breadを食べた。おいしい。");
  });

  it("brings in no enemies when the floor has no spawnTurns", () => {
    const engine = engineFor((book) => {
      layout(book, { grid: room(18), placements: [] });
      book.floors = [{ scenario: 1, floor: 1, map: 1, enemySpawns: [[1, 1]] }];
    });
    for (let turn = 0; turn < 60; turn += 1) engine.wait();
    expect(engine.snapshot().entities.filter((entity) => entity.kind === "enemy")).toHaveLength(0);
  });

  it("shows only what the player can see and remembers explored cells", () => {
    const engine = engineFor((book) => layout(book, { grid: LONG_ROOM, placements: [] }));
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
