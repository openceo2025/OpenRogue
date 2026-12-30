import { describe, expect, it } from "vitest";
import { GameEngine } from "../core/GameEngine";
import { enemy, loadTestContent, smallGrid, withChanges } from "../core/fixtures/testWorkbooks";
import { criticalDamage, strikeRange } from "../core/melee";
import { attackPreview, contacts, nextTarget } from "./field";

function game() {
  const defaults = withChanges((book) => {
    book.enemies.set(1, enemy({ maxHp: 12, attack: 6, speed: 2 }));
    book.grids.set(1, smallGrid({ placements: [["enemy", 1, 2, 1], ["enemy", 1, 1, 2]] }));
  });
  return new GameEngine(loadTestContent({ defaults }).catalog, "scenario-001", { seed: 11 });
}

describe("field contacts", () => {
  it("lights the actual floor squares in reach, never a wall or a remembered square", () => {
    const s=game().snapshot();
    s.equipment.weapon={id:"w",definitionId:"item-037",artKey:"item-037",name:"槍",plus:0,category:"weapon",pattern:"spear"};
    expect(attackPreview(s,"east").map(t=>t.at)).toEqual([{x:2,y:1},{x:3,y:1}]);
    s.visible[1]="01100";
    expect(attackPreview(s,"east").map(t=>t.at)).toEqual([{x:2,y:1}]);
    s.map.cells[1][2]="tile-002";
    expect(attackPreview(s,"east")).toEqual([]);
    s.equipment.weapon.pattern="circle";
    expect(attackPreview(s).map(t=>t.at)).toEqual([{x:1,y:2}]);
  });

  it("cycles only adjacent targets with free turns, without rolling attacks", () => {
    const engine = game();
    const before = engine.snapshot();
    const random = engine.serializableState().random;
    const visible = contacts(before);
    expect(visible.find((contact) => contact.targeted)?.direction).toBe("south");
    expect(visible[0]).toMatchObject({ danger: true, incoming: { min: 4, max: 6 }, outgoing: { min: 3, max: 5 } });
    const next = nextTarget(visible)!;
    expect(next.direction).toBe("east");
    const result = engine.dispatch({ type: "Turn", direction: next.direction });
    expect(result.snapshot.turn).toBe(before.turn);
    expect(nextTarget(contacts(result.snapshot))?.direction).toBe("south");
    expect(engine.serializableState().random).toEqual(random);
    expect(result.events.some((event) => event.type === "AttackMade")).toBe(false);
  });

  it("does not describe remembered enemies or offer to face through a wall corner", () => {
    const snapshot = game().snapshot();
    const right = snapshot.entities.find((entity) => entity.kind === "enemy" && entity.position.x === 2)!;
    right.position = { x: 2, y: 2 };
    snapshot.map.cells[1][2] = "tile-002";
    snapshot.visible[2] = "00100";
    expect(contacts(snapshot)).toMatchObject([{ direction: "southeast", reachable: false, targeted: false }]);
    expect(nextTarget(contacts(snapshot))).toBeUndefined();
    snapshot.visible[2] = "00000";
    expect(contacts(snapshot)).toEqual([]);
  });

  it("offers a free turn for a clear shot, never through fog, corners or a nearer enemy", () => {
    const defaults = withChanges(book => {
      book.items.set(1, { name: "Arrow", category: "ammo", attack: 3, count: 4 });
      book.grids.set(1, smallGrid({ placements: [["enemy", 1, 3, 1], ["item", 1, 1, 2]] }));
    });
    const engine = new GameEngine(loadTestContent({ defaults }).catalog, "scenario-001", { seed: 11 });
    const snapshot = engine.snapshot();
    expect(nextTarget(contacts(snapshot))).toBeUndefined();
    snapshot.inventory = engine.movePlayer("south").snapshot.inventory;
    const [right] = contacts(snapshot);
    expect(right).toMatchObject({ distance: 2, direction: "east", reachable: false, aimable: true, inLine: false });
    expect(nextTarget(contacts(snapshot))?.direction).toBe("east");
    snapshot.player.facing = "east";
    expect(contacts(snapshot)[0].inLine).toBe(true);
    expect(nextTarget(contacts(snapshot))).toBeUndefined();
    snapshot.player.facing = "south";
    snapshot.visible[1] = "01010";
    expect(nextTarget(contacts(snapshot))).toBeUndefined();
    snapshot.visible[1] = "01110";
    snapshot.entities.push({ ...right.enemy, id: "nearby", position: { x: 2, y: 1 } });
    expect(contacts(snapshot).find(e => e.distance === 2)?.aimable).toBe(false);
    expect(nextTarget(contacts(snapshot))?.enemy.id).toBe("nearby");
  });

  it("accounts for defensive marks after criticals and for surviving one full-HP blow", () => {
    const s=game().snapshot();
    s.combat.defense=0;
    const worst=criticalDamage(strikeRange(6,0).max)-2;
    s.equipment.armor={id:"a",definitionId:"item-015",artKey:"item-015",name:"盾",plus:0,category:"armor",seal:"guard"};
    s.player.stats!.hp=worst*2;
    expect(contacts(s)[0].danger).toBe(true);
    s.player.stats!.hp++;
    expect(contacts(s)[0].danger).toBe(false);
    s.equipment.armor.seal="sturdy";
    s.player.stats!.hp=s.player.stats!.maxHp=3;
    expect(contacts(s)[0].danger).toBe(true);
    for(const e of s.entities)if(e.kind==="enemy")e.speed=1;
    expect(contacts(s)[0].danger).toBe(false);
  });

  it("does not turn to a lone enemy that is already targeted", () => {
    const snapshot = game().snapshot();
    snapshot.visible[1] = "01000";
    expect(contacts(snapshot)).toMatchObject([{ targeted: true }]);
    expect(nextTarget(contacts(snapshot))).toBeUndefined();
  });

  it("reports the engine's inclusive range, not the upcoming random roll or the critical amount", () => {
    expect(strikeRange(2, 100)).toEqual({ min: 1, max: 1 });
    expect(strikeRange(5, 2)).toEqual({ min: 3, max: 3 });
    expect(strikeRange(14, 2)).toEqual({ min: 9, max: 15 });
    expect(criticalDamage(5)).toBe(8);
    const engine = game();
    const target = contacts(engine.snapshot()).find((contact) => contact.targeted)!;
    const hit = engine.attack().events.find((event) => event.type === "DamageDealt");
    if (hit?.type !== "DamageDealt") throw new Error("No melee damage");
    const scale = hit.critical ? criticalDamage : (value: number) => value;
    expect(hit.defenderId).toBe(target.enemy.id);
    expect(hit.amount).toBeGreaterThanOrEqual(scale(target.outgoing.min));
    expect(hit.amount).toBeLessThanOrEqual(scale(target.outgoing.max));
  });

  it("shows hit chances from the enemy row, and counts attacks as certain without it", () => {
    const defaults = withChanges((book) => {
      book.enemies.set(1, enemy({ maxHp: 12, accuracy: 85, evasion: 15 }));
      book.grids.set(1, smallGrid({ placements: [["enemy", 1, 1, 2]] }));
    });
    const { catalog } = loadTestContent({ defaults });
    const snapshot = new GameEngine(catalog, "scenario-001", { seed: 11 }).snapshot();
    expect(contacts(snapshot, catalog.entities)).toMatchObject([{ outgoingChance: 85, incomingChance: 85 }]);
    expect(contacts(snapshot)).toMatchObject([{ outgoingChance: 100, incomingChance: 100 }]);
  });
});
