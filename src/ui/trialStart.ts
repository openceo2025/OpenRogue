import { GameEngine } from "../core/GameEngine";
import { decodeCommands } from "../core/commandCode";
import { weaponPattern } from "../core/armory";
import type { ContentCatalog } from "../core/content";
import { slotOfIndex, underfoot } from "../core/inventory";
import { priceTag } from "../core/market";
import { nearCache, neighbors } from "./kingdom";

export const SHOP_TRIAL_SEED = 1383;

/** These short demonstrations take the same steps as a player. An edited map
 * or inventory may invalidate a route. In that case leave the original trial
 * at its own start. Never accept an arbitrary command sequence from a link. */
export function trialStart(catalog: ContentCatalog, id: string, seed: number, hero: number | undefined, at: string) {
  if (id === "scenario-004" && at === "dungeon" && seed === SHOP_TRIAL_SEED && !hero) {
    // Speak to the king, cross the town and walk through the forest to the
    // bread display in a normal generated room. Never inject a custom map.
    const run = new GameEngine(catalog, id, { seed });
    const route = "1:V00022222>22222>44144484444444122222222222>9888888";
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
      const s = run.movePlayer("north").snapshot;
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
