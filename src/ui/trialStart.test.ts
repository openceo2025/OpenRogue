import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContent, type ContentCatalog } from "../core/content";
import { underfoot } from "../core/inventory";
import { GameEngine } from "../core/GameEngine";
import { attackPreview } from "./field";
import { CLOCKWISE } from "../core/armory";
import { trialStart, trialSeed, SHOP_TRIAL_SEED } from "./trialStart";

let catalog: ContentCatalog;
const court = "scenario-004",
  practice = "scenario-003";
beforeAll(() => {
  const source = (name: string) => ({
    source: name + ".fods",
    baseUrl: "content/" + name + "/",
    text: readFileSync(`public/content/${name}/${name}.fods`, "utf8"),
  });
  catalog = loadGameContent(source("default"), source("override")).catalog;
}, 20_000);

describe("shortcuts for phone trials", () => {
  it("finds an unidentified scroll at the counter and gathers weapons for fusion using regular inputs", () => {
    const shop = trialStart(catalog, court, Number(trialSeed("appraise")), undefined, "appraise")!;
    const forge = trialStart(catalog, practice, Number(trialSeed("forge")), undefined, "forge")!;
    expect(shop.snapshot().journey?.gold).toBe(180);
    expect(shop.snapshot().inventory[1]).toMatchObject({ unknown: true, definitionId: "item-125" });
    expect(forge.snapshot().equipment.weapon?.name).toBe("旅立ちの槍");
    expect(forge.snapshot().inventory.filter(item => item.effect?.type === "fuse")).toHaveLength(2);
    expect(forge.snapshot().inventory.some(item => item.name === "炎輪の大剣")).toBe(true);
    const quiver = trialStart(catalog, court, Number(trialSeed("quiver")), undefined, "quiver")!;
    expect(quiver.snapshot().inventory[1]).toMatchObject({ storage: "arrows", fuel: 3, effect: { amount: 3 } });
    expect(quiver.snapshot().inventory[2].category).toBe("ammo");
    for (const trial of [shop, forge, quiver])
      expect(GameEngine.restore(catalog, trial.serialize()).snapshot()).toEqual(trial.snapshot());
    expect(trialStart(catalog, court, 3, undefined, "appraise")).toBeUndefined();
  });

  it("visits a real forest room, with one way out for the hand and an immediate bill for the bag", () => {
    const start = () => trialStart(catalog, court, SHOP_TRIAL_SEED, undefined, "dungeon")!;
    const run = start();
    const s = run.snapshot(),
      room = s.journey!.shop!;
    expect(s.floor).toBe(4);
    expect(s.journey!.area.peace).toBeFalsy();
    expect(s.map.rooms).toContainEqual({ x: room.x, y: room.y, width: room.width, height: room.height });
    expect(underfoot(s)?.name).toBe("パン");
    expect(room.goods).toHaveLength(8);
    expect(room.goods.every((g) => s.visible[g.y][g.x] === "1")).toBe(true);
    expect(run.dispatch({ type: "Lift" }).snapshot.journey!.shop!.question).toBeUndefined();
    expect(run.movePlayer("south").snapshot.journey!.thefts).toBeUndefined();
    expect(run.movePlayer("south").snapshot.journey).toMatchObject({ thefts: 1, hand: { name: "パン" } });
    const shopper = start();
    const billed = shopper.dispatch({ type: "PickUp" }).snapshot.journey!;
    expect(billed.people[room.staff[0]]).toMatchObject(room.door);
    expect(billed.debt).toBe(20);
    expect(shopper.dispatch({ type: "ReturnGoods" }).snapshot.journey!.debt).toBeUndefined();
    expect(trialStart(catalog, court, 77, undefined, "dungeon")).toBeUndefined();
  });

  it("demonstrates the three different outcomes from the same shop square", () => {
    const start = () => trialStart(catalog, court, 1, undefined, "shop")!;
    const a = start();
    expect(underfoot(a.snapshot())?.name).toBe("パン");
    a.dispatch({ type: "Lift" });
    expect(a.movePlayer("south").snapshot.journey!.thefts).toBeUndefined();
    expect(a.movePlayer("south").snapshot.journey).toMatchObject({ thefts: 1, gold: 180, hand: { name: "パン" } });
    const b = start();
    b.dispatch({ type: "Lift" });
    expect(b.wait().snapshot.journey?.shop?.question).toBeUndefined();
    expect(b.wait().snapshot.journey?.shop?.question).toBe(true);
    expect(underfoot(b.dispatch({ type: "ReturnHand" }).snapshot)?.name).toBe("パン");
    expect(start().dispatch({ type: "PickUp" }).snapshot.journey?.debt).toBe(20);
  });
  it("arrives at the same prize via a real key or a thief's skill", () => {
    for (const hero of [3, 27]) {
      const run = trialStart(catalog, court, 1, hero, "chest")!;
      expect(run.snapshot().inventory.some((x) => x.group === "key")).toBe(hero === 3);
      const s = run.dispatch({ type: "OpenCache" }).snapshot;
      expect(s.inventory.some((x) => x.group === "key")).toBe(false);
      expect(s.inventory.some((x) => x.name === "旅立ちの槍")).toBe(true);
    }
  });
  it("replays the ordinary pickup or hand exchange in the practice room", () => {
    const hand = trialStart(catalog, practice, 1, undefined, "hand")!;
    expect(hand.snapshot().journey?.hand?.name).toBe("青銅の剣");
    expect(hand.dispatch({ type: "SetDown" }).snapshot.journey?.hand?.name).toBe("鍛接の印");
    const shaft = trialStart(catalog, practice, 1, undefined, "spear")!;
    for (const direction of CLOCKWISE) expect(attackPreview(shaft.snapshot(), direction)).toHaveLength(2);
    for (const test of [hand, shaft])
      expect(GameEngine.restore(catalog, test.serialize()).snapshot()).toEqual(test.snapshot());
    expect(trialStart(catalog, practice, 1, undefined, "shop")).toBeUndefined();
    expect(trialStart(catalog, court, 1, undefined, "V00022222>")).toBeUndefined();
  });
});
