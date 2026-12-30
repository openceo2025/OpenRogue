import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { GROUPS, readProgram } from "./adventure";
import { decodeCommands, encodeCommands } from "./commandCode";
import { ContentCatalog, loadGameContent } from "./content";
import { escapeChance, idOf } from "./expedition";
import { GameEngine } from "./GameEngine";
import { contentHash, parseGameReplay } from "./gameSerialization";
import { verifyRun } from "./verifyRun";
import { playRun } from "./playtestBot";
import { DISCOVERY, FIELD, priorCatalog } from "./priorRules";
import { setFloor, setRow } from "./workbook/edit";
import { parseFods, writeFods } from "./workbook/fods";
import { commitRecord, commitScore, entityCells, exportProject, startProject } from "./studio";
import type { EntityDefinition, FloorDefinition } from "./types";

const source = (name: string) => ({
  text: readFileSync(`public/content/${name}/${name}.fods`, "utf8"),
  source: name + ".fods",
  baseUrl: "content/" + name + "/",
});
const defaults = source("default");
const override = source("override");
const campaign = "scenario-004";
let catalog: ContentCatalog;
beforeAll(() => {
  catalog = loadGameContent(defaults, override).catalog;
}, 20_000);

function run(code: string, seed = 1, content = catalog) {
  return GameEngine.resume(content, { scenarioId: campaign, seed, commands: decodeCommands("1:" + code) });
}
function assertRestores(game: GameEngine, content = catalog) {
  const history = game.commandHistory();
  expect(decodeCommands(encodeCommands(history))).toEqual(history);
  expect(parseGameReplay(game.serializeReplay()).commands).toEqual(history);
  expect(GameEngine.restore(content, game.serialize()).snapshot()).toEqual(game.snapshot());
}

describe("the complete override tables", () => {
  it("ships a working fallback for each byte value 1..255 in all nine tables", () => {
    const pack = catalog.pack;
    const of = (kind: string) => pack.entities.filter((e) => e.kind === kind);
    const groups = [
      pack.scenarios,
      pack.maps,
      of("player"),
      of("enemy"),
      of("item"),
      pack.tiles,
      pack.traps!,
      pack.music!,
      pack.sounds!,
    ];
    const numbers = Array.from({ length: 255 }, (_, index) => index + 1);
    for (const rows of groups) {
      expect(rows.map((r) => Number(r.id.slice(-3)))).toEqual(numbers);
      expect(rows.some((r) => !r.name.trim() || r.name.includes("空き枠"))).toBe(false);
    }
    expect(pack.scenarios.every((s) => s.floors.length && !catalog.playabilityProblems(s.id).length)).toBe(true);
    expect(new Set(pack.music!.map((m) => JSON.stringify(m.score))).size).toBe(255);
    expect(pack.tiles.every((t) => pack.art[t.artKey])).toBe(true);
    expect(
      pack.entities.every((e) => (e.kind === "item" ? !!pack.art[e.artKey] : pack.art[e.artKey]?.frames.length === 16)),
    ).toBe(true);
    expect(Object.keys(GROUPS).map((g) => of("item").filter((i) => i.item?.group === g).length)).toEqual([
      28, 24, 16, 32, 12, 51, 24, 24, 16, 12, 6, 1, 9,
    ]);
    const families = new Map<string, number[]>();
    for (const monster of of("enemy").map((e) => e.monster!)) {
      if (monster.type === "line") {
        families.set(monster.family, [...(families.get(monster.family) ?? []), monster.rank]);
      }
    }
    expect(families.size).toBe(48);
    for (const ranks of families.values()) expect(ranks.sort()).toEqual([1, 2, 3, 4]);
    expect(of("enemy").filter((e) => e.monster!.type === "unique")).toHaveLength(15);
    expect(of("enemy").filter((e) => e.monster!.type === "single")).toHaveLength(48);
    const heroes = of("player").filter((p) => p.person?.role === "hero");
    expect(heroes).toHaveLength(192);
    const careers = new Set(heroes.map((p) => p.person!.job));
    expect(careers.size).toBe(24);
    for (const job of careers)
      for (const sex of ["male", "female"]) {
        const line = heroes.filter((e) => e.person!.job === job && e.person!.sex === sex);
        expect(line.map((p) => p.person!.rank)).toEqual([1, 2, 3, 4]);
        expect(new Set(line.map((p) => p.person!.bonus)).size).toBe(4);
        expect(new Set(line.map((p) => JSON.stringify(pack.art[p.artKey].frames))).size).toBe(4);
      }
    expect(
      of("player")
        .filter((p) => p.person?.role === "merchant")
        .map((p) => p.person!.rank),
    ).toEqual([1, 2, 3, 4]);
  });

  it("counts peaceful scenes as floors and ends with an uninterrupted 99-floor castle", () => {
    const floors = catalog.scenarios.get(campaign)!.floors;
    expect(floors).toHaveLength(255);
    expect(floors[0]).toMatchObject({ peace: true, court: true, npc: 199 });
    expect(floors.filter((f) => f.peace)).toHaveLength(16);
    expect(
      floors.some((f) => !f.peace && f.npc && catalog.entities.get(idOf("player", f.npc))?.person?.role === "lost"),
    ).toBe(true);
    expect(
      floors.some((f) => !f.peace && f.npc && catalog.entities.get(idOf("player", f.npc))?.person?.role === "peddler"),
    ).toBe(true);
    expect(floors.slice(-99).every((f, i) => f.zone === "魔王城" && f.depth === i + 1 && !f.peace)).toBe(true);
    expect(floors.slice(-2).map((f) => f.boss)).toEqual([254, 255]);
    expect(floors[254].ending).toContain("朝");
  });

  it("supports a creator's own 255-floor dungeon with no court or towns", () => {
    const book = parseFods(override.text);
    for (let n = 1; n <= 255; n++) {
      setFloor(book, 4, n, { cells: { map: 255, items: 0, enemies: 0, zone: "星の迷宮", depth: n, music: n } });
    }
    const { catalog: custom, report } = loadGameContent(defaults, { ...override, text: writeFods(book) });
    expect(report.fallbacks).toHaveLength(0);
    const floors = custom.scenarios.get(campaign)!.floors;
    expect(floors).toHaveLength(255);
    expect(floors.every((f) => !f.peace && f.mapId === "map-255" && f.zone === "星の迷宮")).toBe(true);
    expect(floors.at(-1)).toMatchObject({ depth: 255, music: 255 });
    expect(custom.playabilityProblems(campaign)).toEqual([]);
  });

  it("keeps a valid sibling edit while rejecting a broken effect, promotion, score, sound, trap and route", () => {
    const book = parseFods(override.text);
    setRow(book, "items", 112, {
      name: "{enemy}の肉",
      category: "consumable",
      effect: "invoke",
      program: "use/self/shape/24",
      sourceNo: 256,
    });
    setRow(book, "players", 3, { name: "循環", maxHp: 15, attack: 3, defense: 1, role: "hero", rank: 1, next: 195 });
    setRow(book, "music", 255, { name: "壊れた楽譜", tempo: 119, pulse: "!", bass: "!", drums: "!" });
    setRow(book, "sounds", 255, { name: "異音", wave: "unknown", from: 40, to: 100, ms: 60 });
    setRow(book, "traps", 255, { name: "罠", hazard: "bad", amount: 1 });
    setRow(book, "items", 255, {
      name: "古い王冠",
      category: "consumable",
      group: "key",
      effect: "invoke",
      program: "use/self/unlock/1",
    });
    setFloor(book, 4, 1, { cells: { map: 16, items: 0, enemies: 0, key: 255 } });
    const { catalog: custom, report } = loadGameContent(defaults, { ...override, text: writeFods(book) });
    const ids = report.fallbacks.map((f) => f.id);
    expect(ids).toEqual(
      expect.arrayContaining(["item-112", "player-003", "music-255", "sound-255", "trap-255", "scenario-004-floors"]),
    );
    expect(custom.entities.get("item-255")!.name).toBe("古い王冠");
    expect(custom.entities.get("item-112")).toEqual(catalog.entities.get("item-112"));
    expect(custom.scenarios.get(campaign)!.floors).toHaveLength(255);
    expect(custom.pack.music!.at(-1)).toEqual(catalog.pack.music!.at(-1));
    expect(run("H03V000", 1, custom).snapshot().journey?.gold).toBe(180);
  });
});

describe("the two example workbooks", () => {
  function importExample(file: string) {
    const p = startProject({ defaults, override }, readFileSync(`docs/examples/${file}.fods`, "utf8"));
    expect(p.content.report.fallbacks).toHaveLength(0);
    return p.content.catalog;
  }

  it("shows the same monster on the meat, in battle and after resuming a trial", () => {
    const custom = importExample("obsidian-dragon");
    const game = run("H53", 1, custom);
    expect(game.snapshot().inventory[0]).toMatchObject({ sourceNo: 254, name: "黒曜竜レイの肉" });
    const s = game.useItem(0).snapshot;
    expect(s.player.name).toBe("黒曜竜レイ");
    expect(s.journey!.formUntil! - s.turn + 1).toBe(34);
    expect(custom.entities.get("item-037")?.item?.program).toBe("hit/front/slow/3/40");
    assertRestores(game, custom);
  }, 20_000);

  it("imports 255 consecutive dungeon floors without taking away the main adventure", () => {
    const custom = importExample("starfall-255");
    const floors = custom.scenarios.get("scenario-005")!.floors;
    expect(floors).toHaveLength(255);
    expect(floors.every((f, i) => f.depth === i + 1 && f.zone === "星喰いの大穴" && !f.peace && !f.court)).toBe(true);
    expect(custom.playabilityProblems("scenario-005")).toEqual([]);
    expect(custom.scenarios.get(campaign)).toEqual(catalog.scenarios.get(campaign));
    expect(new GameEngine(custom, "scenario-005", { seed: 1 }).snapshot().journey?.area.zone).toBe("星喰いの大穴");
  }, 20_000);
});

const city = "H03V00022222>";

// Exercise the old, three-square counters as real 0.18 saves. Current floor shops
// and returning the physical stock are covered separately in market.test.ts.
function oldCounter(code:string) {
  const commands=decodeCommands("1:"+code);
  return GameEngine.resume(catalog,{scenarioId:campaign,seed:1,commands,prior:{hash:DISCOVERY,count:commands.length}});
}

describe("the court and the market", () => {
  it("makes an oath once and never requires it or a key to advance", () => {
    const s = run("H0fV000V000H03").snapshot();
    expect(s.journey).toMatchObject({ gold: 180, hero: 15, oath: true, rank: 1 });
    expect(s.player.definitionId).toBe("player-015");
    expect(s.inventory[0]).toMatchObject({ definitionId: "item-147", charges: 4 });
    expect(s.turn).toBe(1);
    expect(run("22222>22222>").snapshot().floor).toBe(3);
    const locked = run(city + "32C").snapshot();
    expect(locked.journey?.opened).toBeFalsy();
    expect(locked.latestMessage?.text).toContain("進める");
    const opened = run(city + "166CC");
    expect(opened.snapshot().journey?.opened).toBe(true);
    expect(opened.snapshot().inventory.map((i) => i.definitionId)).toEqual(["item-002", "item-037"]);
    assertRestores(opened);
    expect(run(city + "166C42222>").snapshot().floor).toBe(3);
  });

  it("resumes old friendly floors peaceful, bills the right counter and pursues an unpaid departure", () => {
    const normal = oldCounter(city + "V010V041" + "w".repeat(60));
    expect(normal.snapshot().entities.filter((e) => e.kind === "enemy")).toHaveLength(0);
    expect(normal.snapshot().journey?.people[0].stock).toHaveLength(7);
    expect(normal.snapshot().inventory.map((i) => i.definitionId)).toEqual(["item-002"]);
    const credit = oldCounter(city + "V026");
    expect(credit.snapshot().journey).toMatchObject({ gold: 180, debt: 85, keeper: 0 });
    assertRestores(credit);
    const paid = oldCounter(city + "V026V030222");
    expect(paid.snapshot().journey?.gold).toBe(95);
    expect(paid.snapshot().journey?.wanted).toBeFalsy();
    const chased = oldCounter(city + "V026222");
    expect(chased.snapshot().journey).toMatchObject({ wanted: true, thefts: 1 });
    const pursuer = chased.snapshot().entities.find((e) => e.kind === "enemy")!;
    expect(pursuer).toMatchObject({ definitionId: "player-195", speed: 2, ai: "chaser" });
    expect(pursuer.stats!.maxHp).toBeGreaterThan(250);
    expect(escapeChance(1, 16)).toBeGreaterThan(escapeChance(1, 0));
    expect(escapeChance(4, 0)).toBeLessThan(escapeChance(1, 0));
    assertRestores(chased);
  });

  it("replays older towns that require a pass for the optional shelf, shows it without consuming it, and sells no duplicate", () => {
    const denied = oldCounter(city + "V017V027");
    expect(denied.snapshot().journey?.gold).toBe(180);
    expect(denied.snapshot().journey?.debt).toBeUndefined();
    expect(denied.snapshot().journey?.local[0].offers.at(-1)?.locked).toBe(true);
    const offered = oldCounter(city + "19");
    expect(offered.snapshot().journey?.local[0].offers.at(-1)?.locked).toBe(false);
    const purchase = oldCounter(city + "19V017V017");
    expect(purchase.snapshot().inventory.map((i) => i.definitionId)).toEqual(["item-002", "item-241", "item-158"]);
    expect(purchase.snapshot().journey?.gold).toBe(33);
    assertRestores(purchase);
  });

  it("keeps the picked career and charges in saves and restores the original form after a meal", () => {
    const staff = run("H0bV00022222>u0");
    expect(staff.snapshot().inventory[0].charges).toBe(3);
    assertRestores(staff);
    const changed = run("H53V00022222>u0");
    const s = changed.snapshot();
    expect(s.journey).toMatchObject({ hero: 83, form: 4 });
    expect(s.journey!.formUntil! - s.turn + 1).toBe(32);
    expect(s.player.name).toBe(catalog.entities.get("enemy-004")!.name);
    expect(s.player.artKey).toBe("enemy-004");
    assertRestores(changed);
    const original = catalog.entities.get("player-083")!;
    for (const suffix of ["R", "w".repeat(32)]) {
      const after = run("H53V00022222>u0" + suffix).snapshot();
      expect(after.player).toMatchObject({ definitionId: original.id, name: original.name, artKey: original.artKey });
      expect(after.journey?.form).toBeUndefined();
    }
  });
});

/** A sealed tile and a sealed exit sit above a walkable room with another exit. */
function arena(player: number, changes: Partial<FloorDefinition> = {}, tune = (e: EntityDefinition) => e) {
  const pack = catalog.pack;
  const grid = ["###########", "#>.......##", "###########", "#........>#", "#.........#", "#.........#", "###########"];
  const map = {
    id: "map-016",
    name: "試練の間",
    kind: "fixed" as const,
    width: grid[0].length,
    height: grid.length,
    cells: grid.map((r) => Array.from(r, (k) => (k === "#" ? "tile-002" : k === ">" ? "tile-003" : "tile-001"))),
    playerStart: { x: 2, y: 4 },
    placements: [],
  };
  const floor: FloorDefinition = {
    mapId: map.id,
    enemies: 0,
    items: 0,
    itemSpawns: [],
    enemySpawns: [],
    zone: map.name,
    ...changes,
  };
  const scenario = { ...catalog.scenarios.get(campaign)!, playerDefinitionId: idOf("player", player), floors: [floor] };
  return new ContentCatalog({
    ...pack,
    entities: pack.entities.map(tune),
    maps: [...pack.maps.filter((m) => m.id !== map.id), map],
    scenarios: [...pack.scenarios.filter((s) => s.id !== scenario.id), scenario],
  });
}

describe("the shared rules for editable effects and actors", () => {
  it("never moves guardians, teleports, traps, caches or people into sealed rooms", () => {
    const content = arena(11, { boss: 254, npc: 201, traps: 8, trap: 1, key: 241, prize: 25 }, (d) =>
      d.id === "item-147" ? { ...d, item: { ...d.item!, program: "use/self/warp/1" } } : d,
    );
    for (let seed = 1; seed <= 10; seed++) {
      const s = run("u0", seed, content).serializableState();
      const j = s.journey!;
      expect(s.entities.find((e) => e.id === j.bossId)!.position.y).toBeGreaterThan(2);
      expect(s.entities.find((e) => e.kind === "player")!.position.y).toBeGreaterThan(2);
      expect([...j.traps, ...j.people, j.cache!].every((p) => p.y > 2)).toBe(true);
    }
  });

  it("applies a caster's bonus to the target in the line and refuses descent before the guardian falls", () => {
    const content = arena(11, { boss: 254 });
    const game = run("8t6", 1, content);
    const before = game.snapshot();
    const result = game.useItem(0);
    expect(result.events).toContainEqual(
      // The black dragon resists fire. Apply the caster bonus before halving damage.
      expect.objectContaining({ type: "DamageDealt", defenderId: before.journey!.bossId, amount: (20 + 6) / 2 }),
    );
    expect(result.snapshot.inventory[0].charges).toBe(3);
    const bypass = arena(11, { boss: 254 }, (d) =>
      d.id === "item-147" ? { ...d, item: { ...d.item!, program: "use/line/swap/1" } } : d,
    );
    // Face the guardian before its first turn, while it is still on the stairs.
    const fixed = bypass.maps.get("map-016")!;
    if (fixed.kind === "fixed") fixed.playerStart.y = 3;
    const end = run("t6u0>", 1, bypass).snapshot();
    expect(end.onStairs).toBe(true);
    expect(end.status).toBe("playing");
    expect(end.latestMessage?.text).toContain("主を倒して");
  });

  it("uses equipped sentences on hit and on guard without triggering an endless counterattack", () => {
    const custom = arena(3, { boss: 254 }, (d) => {
      if (d.id === "player-003") return { ...d, weaponId: "item-037", armorId: "item-058" };
      if (d.id === "item-037") return { ...d, item: { ...d.item!, program: "hit/front/damage/12/100|hit/self/heal/3" } };
      if (d.id === "item-058") return { ...d, item: { ...d.item!, program: "guard/attacker/damage/9" } };
      if (d.id === "enemy-254")
        return {
          ...d,
          stats: { maxHp: 999, hp: 999, attack: 12, defense: 0 },
          speed: 1,
          monster: undefined,
          ai: "chaser",
          accuracy: 100,
          evasion: 0,
        };
      return d;
    });
    const fixed = custom.maps.get("map-016")!;
    if (fixed.kind === "fixed") fixed.playerStart = { x: 8, y: 3 };
    const game = run("t6", 1, custom);
    const s = game.snapshot();
    const { events } = game.attack();
    const hits = events.filter((e) => e.type === "DamageDealt" && e.defenderId === s.journey!.bossId);
    expect(hits).toHaveLength(3);
    expect(hits.slice(1)).toMatchObject([{ amount: 12 }, { amount: 9 }]);
    assertRestores(game, custom);
  });

  it("lets a healer target a friendly actor and keeps the spell out of a bystander's cell", () => {
    const custom = arena(19, { peace: true, npc: 201 }, (d) =>
      d.id === "player-019" ? { ...d, person: { ...d.person!, gift: 158 } } : d,
    );
    const game = run("t8", 1, custom);
    const before = game.snapshot().journey!.people[0].hp;
    const healed = game.useItem(0).snapshot;
    expect(healed.journey!.people[0].hp).toBeGreaterThan(before);
    game.turn("south");
    const missed = game.useItem(0).snapshot;
    expect(missed.journey!.people[0].hp).toBe(healed.journey!.people[0].hp);
    expect(missed.latestMessage.text).toContain("効果を発揮しなかった");
    assertRestores(game, custom);
  });

  it("stores the monster number on the drop and never changes the template", () => {
    const custom = arena(11, { boss: 254, dropRate: 100 }, (d) =>
      d.id === "enemy-254"
        ? {
            ...d,
            name: "時の番人",
            stats: { ...d.stats!, hp: 1, maxHp: 1 },
            ai: "guard",
            drop: { itemId: "item-112", chance: 100 },
            exp: 2000,
          }
        : d,
    );
    const game = run("8t6u0", 1, custom);
    const s = game.snapshot();
    const meat = s.entities.find((i) => i.definitionId === "item-112")!;
    expect(meat.name).toBe("時の番人の肉");
    expect(meat.item?.sourceNo).toBe(254);
    expect(custom.entities.get("item-112")!.item?.sourceNo).toBe(4);
    expect(s.journey!.bossId).toBeUndefined();
    expect(s.journey).toMatchObject({ hero: 14, rank: 4, bonus: 24 });
    expect(s.player.artKey).toBe("player-014");
    assertRestores(game, custom);
  });

  it("rejects arbitrary or unbounded code and invalid target/verb combinations", () => {
    expect(readProgram("guard/attacker/slow/3/40|guard/self/heal/2")).toHaveLength(2);
    for (const code of [
      "",
      "alert(1)",
      "use/attacker/damage/1",
      "use/friend/damage/4",
      " use/self/unlock/1",
      "use/self/unlock/1 ",
      "use/line/shape/5",
      "use/self/shape/0",
      "use/self/shape/100",
      "hit/front/damage/2/101",
      "use/floor/heal/6",
      "use/self/unlock/1|use/self/warp/1",
      Array(5).fill("hit/front/damage/1").join("|"),
    ]) {
      expect(() => readProgram(code)).toThrow();
    }
  });

  it("edits a numbered soundtrack through the same override without changing gameplay rules", () => {
    const sources = { defaults, override };
    const project = startProject(sources);
    const last = catalog.pack.music![254];
    const selected = { ...last.score, bpm: 174 };
    const saved = commitScore(project, 255, "夜明けの祝典", selected);
    const edited = startProject(sources, exportProject(saved)).content.catalog;
    expect(edited.pack.music![254]).toMatchObject({ name: "夜明けの祝典", score: selected });
    expect(edited.pack.music![253]).toEqual(catalog.pack.music![253]);
    expect(contentHash(edited.pack)).toBe(contentHash(catalog.pack));
    expect(last.name).not.toBe("夜明けの祝典");
  }, 20_000);

  it("exports an edited shape block and uses the renamed source monster in play", () => {
    const sources = { defaults, override };
    let project = startProject(sources);
    for (const [kind, number, patch] of [
      ["enemy", 254, { name: "黒曜竜" }],
      ["item", 112, { sourceNo: 254, program: "use/self/eat/30|use/self/shape/26" }],
    ] as const) {
      const entity = project.content.catalog.entities.get(idOf(kind, number))!;
      project = commitRecord(project, { kind, number, cells: { ...entityCells(entity), ...patch } });
    }
    const edited = startProject(sources, exportProject(project)).content.catalog;
    const game = run("H53", 1, edited);
    expect(game.snapshot().inventory[0]).toMatchObject({ sourceNo: 254, name: "黒曜竜の肉" });
    const s = game.useItem(0).snapshot;
    expect(s.journey?.form).toBe(254);
    expect(s.journey!.formUntil! - s.turn + 1).toBe(34);
    expect(s.player.name).toBe("黒曜竜");
    assertRestores(game, edited);
    expect(catalog.entities.get("item-112")!.item!.sourceNo).toBe(4);
  }, 20_000);
});

describe("continuity and local race verification", () => {
  it("can rebuild real 0.16 histories under their original rules, then continue and save", () => {
    const field = priorCatalog(catalog, FIELD)!;
    expect(contentHash(field.pack)).toBe(FIELD);
    const scenarioId = "scenario-003";
    const seed = 12345;
    const commands = decodeCommands("1:2t8aw");
    const old = GameEngine.resume(field, { scenarioId, seed, commands });
    const game = GameEngine.resume(catalog, { scenarioId, seed, commands, prior: { hash: FIELD, count: commands.length } });
    expect(game.serializableState()).toEqual(old.serializableState());
    game.wait();
    expect(game.priorRules()).toEqual({ hash: FIELD, count: commands.length });
    assertRestores(game);
  });

  it("verifies a completed race using assigned rules and rejects unfinished, padded and mismatched runs", () => {
    const { engine } = playRun(catalog, "scenario-003", 3);
    const replay = engine.toReplay();
    const race = { scenarioId: "scenario-003", seed: 3 };
    const score = verifyRun(catalog, replay, race);
    expect(score).toMatchObject({ result: "won", turns: engine.snapshot().turn, commands: replay.commands.length });
    expect(() => verifyRun(catalog, { ...replay, commands: replay.commands.slice(0, -1) }, race)).toThrow(/unfinished/);
    expect(() => verifyRun(catalog, { ...replay, commands: [...replay.commands, { type: "Wait" }] }, race)).toThrow(
      /after game over/,
    );
    expect(() => verifyRun(catalog, replay, { ...race, seed: 2 })).toThrow(/assigned/);
    expect(() => verifyRun(catalog, replay, { ...race, hero: 17 })).toThrow(/hero/);
    expect(() => verifyRun(catalog, { ...replay, contentHash: "00000000" }, race)).toThrow();
    expect(() => verifyRun(catalog, { ...replay, turns: 1 }, race)).toThrow();
  });

  it("lets the CLI exercise a real rank-one choice with the same command budget", () => {
    const { engine } = playRun(catalog, campaign, 13, 1, 31);
    expect(engine.commandHistory()).toEqual([{ type: "ChooseHero", no: 31 }]);
    expect(engine.snapshot().journey?.profession).toBe("シーフ");
    expect(() => playRun(catalog, campaign, 1, 1, 195)).toThrow(/hero/);
    expect(() => playRun(catalog, "scenario-001", 1, 1, 3)).toThrow(/hero/);
  });

  it("plays and verifies the king's entire quest, saving and restoring in the last dungeon", () => {
    const { engine, result } = playRun(catalog, campaign, 1, 30_000);
    expect(result).toMatchObject({ status: "won", floor: 255 });
    expect(result.arrivals).toHaveLength(255);
    const commands = engine.commandHistory();
    const last = commands.map((c) => c.type).lastIndexOf("Descend");
    const run = { scenarioId: campaign, seed: 1, commands: commands.slice(0, last) };
    const finalStairs = GameEngine.resume(catalog, run);
    const restored = GameEngine.restore(catalog, finalStairs.serialize());
    expect(restored.snapshot()).toMatchObject({ status: "playing", onStairs: true, floor: 255, journey: { rank: 4 } });
    expect(restored.descend().snapshot).toEqual(engine.snapshot());
    expect(verifyRun(catalog, engine.serializeReplay(), { scenarioId: campaign, seed: 1, hero: 3 })).toMatchObject({
      result: "won",
      floor: 255,
      turns: result.turns,
      kills: result.kills,
    });
  }, 90_000);
});
