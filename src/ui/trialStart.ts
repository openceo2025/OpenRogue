import { GameEngine } from "../core/GameEngine";
import { decodeCommands } from "../core/commandCode";
import { weaponPattern } from "../core/armory";
import type { ContentCatalog } from "../core/content";
import { slotOfIndex, underfoot } from "../core/inventory";
import { counter, priceTag } from "../core/market";
import { nearCache, neighbors } from "./kingdom";

export const SHOP_TRIAL_SEED = 245;
export const DOORS_TRIAL_SEED = 1383;
export const APPRAISAL_TRIAL_SEED = 16;
const QUIVER_TRIAL_SEED = 3;

export function trialSeed(at: string | null): string {
  if (at === "appraise") return String(APPRAISAL_TRIAL_SEED);
  if (at === "doors") return String(DOORS_TRIAL_SEED);
  if (at === "dungeon") return String(SHOP_TRIAL_SEED);
  if (at === "forge") return "1";
  if (at === "quiver") return String(QUIVER_TRIAL_SEED);
  return "";
}

/** These short demonstrations take the same steps as a player. An edited map
 * or inventory may invalidate a route. In that case leave the original trial
 * at its own start. Never accept an arbitrary command sequence from a link. */
export function trialStart(catalog: ContentCatalog, id: string, seed: number, hero: number | undefined, at: string) {
  if (id === "scenario-004" && at === "quiver" && seed === QUIVER_TRIAL_SEED && !hero) {
    // Pick up a quiver, then arrows. Combat can be tested on the adjacent enemies.
    const run = new GameEngine(catalog, id, { seed });
    for (const c of decodeCommands("1:V00022222>22222>21122666"+"6".repeat(14)+"3")) {
      if (run.dispatch(c).snapshot.status !== "playing") return;
    }
    const bag = run.snapshot().inventory;
    return bag.some(i => i.storage === "arrows") && bag.some(i => i.category === "ammo") ? run : undefined;
  }
  if (id === "scenario-004" && at === "appraise" && seed === APPRAISAL_TRIAL_SEED && !hero) {
    const run = new GameEngine(catalog, id, { seed });
    // Find a scroll on the way to the first forest shop.
    for (const c of decodeCommands("1:V00022222>22222>6669211222633332221>4444448888")) {
      if (run.dispatch(c).snapshot.status !== "playing") return;
    }
    const s = run.snapshot();
    return s.floor === 4 && s.journey?.shop && counter(s.journey.shop, s.player.position) &&
      !s.journey.debt && s.inventory.some(item => item.unknown) ? run : undefined;
  }
  if (id === "scenario-003" && at === "forge") {
    const run = new GameEngine(catalog, id, { seed });
    for (const c of decodeCommands("1:44466666642264444444")) {
      if (run.dispatch(c).snapshot.status !== "playing") return;
    }
    const s = run.snapshot();
    const i = s.inventory.findIndex(item => weaponPattern(item) === "spear");
    if (i < 0 || !s.inventory.some(item => item.effect?.type === "fuse") ||
      !s.inventory.some(item => weaponPattern(item) === "circle")) return;
    const ready = run.dispatch({ type: "UseItem", slot: slotOfIndex(s, i) }).snapshot;
    return ready.status === "playing" && weaponPattern(ready.equipment.weapon) === "spear" ? run : undefined;
  }
  const multi = (at === "doors" || at === "dungeon") && seed === DOORS_TRIAL_SEED;
  if (id === "scenario-004" && (multi || (at === "dungeon" && seed === SHOP_TRIAL_SEED)) && !hero) {
    // Speak to the king, cross the town and walk through the forest to the
    // bread display in a normal generated room. Never inject a custom map.
    const run = new GameEngine(catalog, id, { seed });
    const route = multi ? "1:V00022222>22222>44144484444444122222222222>98888" : "1:V00022222>22222>4444474444442244744444>44478888";
    for (const command of decodeCommands(route)) {
      if (run.dispatch(command).snapshot.status !== "playing") return;
    }
    const s = run.snapshot(),
      shop = s.journey?.shop;
    if (s.floor !== 4 || !shop || s.journey?.area.peace || !priceTag(s.journey, underfoot(s))) return;
    return run;
  }
  if (id === "scenario-004" && (at === "shop" || at === "chest")) {
    const run = new GameEngine(catalog, id, { seed });
    if (hero) run.dispatch({ type: "ChooseHero", no: hero });
    const opening = run.snapshot();
    if (!opening.journey?.area.court) return;
    const king = neighbors(opening).find(({ index }) => opening.journey!.local[index].role === "king");
    if (!king) return;
    run.dispatch({ type: "Visit", index: king.index, action: "talk", slot: 0 });
    for (let i = 0; i < 5; i++) run.movePlayer("south");
    const town = run.dispatch({ type: "Descend" }).snapshot;
    if (town.status !== "playing" || town.floor !== 2 || !town.journey?.area.peace) return;
    if (at === "shop") {
      run.movePlayer("north");
      run.movePlayer("north");
      run.movePlayer("north");
      // The keeper waits beside the inside threshold. Begin with two consecutive blind turns.
      for (let i = 0; i < 71; ++i) run.wait();
      const s = run.snapshot();
      return priceTag(s.journey, underfoot(s)) ? run : undefined;
    }
    if (town.journey.lockpick) run.movePlayer("southeast");
    else {
      run.movePlayer("southwest");
      run.movePlayer("east");
      run.movePlayer("east");
    }
    return nearCache(run.snapshot()) ? run : undefined;
  }
  if (id === "scenario-003" && ["pit","warp","stairs"].includes(at)) {
    const run = new GameEngine(catalog, id, { seed });
    // Carry the sword under the hero's left hand to one step short of the requested tile.
    const steps = at === "pit" ? "4444" : at === "warp" ? "666666" : "6888";
    for (const c of decodeCommands("1:Z94Z0"+steps)) run.dispatch(c);
    const s = run.snapshot(), p = s.player.position;
    if (s.journey?.hand && catalog.tiles.get(s.map.cells[p.y-1]?.[p.x])?.terrain === at) return run;
  }
  if (id === "scenario-003" && (at === "spear" || at === "hand")) {
    const run = new GameEngine(catalog, id, { seed });
    if (at === "hand") {
      run.dispatch({ type: "FootMode" });
      run.movePlayer("west");
      run.dispatch({ type: "Lift" });
      const s = run.movePlayer("west").snapshot;
      return s.journey?.hand && underfoot(s) && s.status === "playing" ? run : undefined;
    }
    for (let i = 0; i < 3; i++) run.movePlayer("west");
    const s = run.snapshot();
    const i = s.inventory.findIndex((item) => item.category === "weapon" && weaponPattern(item) === "spear");
    if (i < 0) return;
    run.dispatch({ type: "UseItem", slot: slotOfIndex(s, i) });
    // Return from the narrow corridor to the open floor so all eight facings are visible.
    for (let i = 0; i < 3; i++) run.movePlayer("east");
    const ready = run.turn("north").snapshot;
    return ready.status === "playing" && weaponPattern(ready.equipment.weapon) === "spear" ? run : undefined;
  }
}
