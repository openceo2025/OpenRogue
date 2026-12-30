import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContent, type ContentCatalog } from "../core/content";
import { underfoot } from "../core/inventory";
import { GameEngine } from "../core/GameEngine";
import { attackPreview } from "./field";
import { CLOCKWISE } from "../core/armory";
import { trialStart } from "./trialStart";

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
  it("demonstrates the three different outcomes from the same shop square", () => {
    const start = () => trialStart(catalog, court, 1, undefined, "shop")!;
    const a = start();
    expect(underfoot(a.snapshot())?.name).toBe("パン");
    a.dispatch({ type: "Lift" });
    expect(a.movePlayer("south").snapshot.journey).toMatchObject({ thefts: 1, gold: 180, hand: { name: "パン" } });
    const b = start();
    b.dispatch({ type: "Lift" });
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
