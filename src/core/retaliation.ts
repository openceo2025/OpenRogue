import type { World } from "./expedition";
import type { GameEvent } from "./gameProtocol";
import type { EntityInstance, GameSnapshot, Position } from "./types";
import { positionsEqual } from "./geometry";

/** A friendly bystander stops a ray, but never becomes a monster just because
 * the player aimed, missed, healed them or turned to speak. */
export function residentTarget(w: World, at: Position): EntityInstance | undefined {
  if (w.beforeFolio) return;
  const j = w.state.journey;
  const index = j?.people.findIndex(p => positionsEqual(p,at)) ?? -1;
  const p = j?.people[index];
  if (!p) return;
  const definitionId = "player-" + String(p.no).padStart(3,"0");
  const row = w.catalog.entities.get(definitionId);
  if (!row?.stats) return;
  return {
    id: definitionId + "#" + (w.state.nextEntitySerial + index), definitionId, kind: "enemy",
    name: row.name, artKey: row.artKey, blocks: true, facing: p.facing ?? "south",
    position: {x:p.x,y:p.y}, stats: {...row.stats, hp: p.hp},
  };
}

/** Include peaceful characters in the prediction without leaking unexplored tiles. */
export function visibleResident(s: GameSnapshot, at: Position): EntityInstance | undefined {
  if (!s.journey || s.visible[at.y]?.[at.x] !== "1") return;
  const index = s.journey.people.findIndex(p => positionsEqual(p,at));
  const p = s.journey.people[index], row = s.journey.local[index];
  if (!p || !row) return;
  return {
    id: "resident-" + index, definitionId: "player-" + String(p.no).padStart(3,"0"),
    name:row.name, artKey:row.artKey, kind:"player", blocks:true, facing:p.facing ?? "south",position:at,
  };
}

/** Replace each individual in place, once, before resolving the actual hit.
 * A lethal first strike still alerts all survivors. Never close the exit. */
export function retaliate(w: World, struck: EntityInstance, events: GameEvent[]) {
  const {state,player} = w;
  const j = state.journey;
  if (w.beforeFolio || !j?.people.length || !struck.definitionId.startsWith("player-") ||
      state.entities.includes(struck)) return;
  const victim = j.people.findIndex(p => positionsEqual(p,struck.position));
  if (victim < 0) return;
  const people = j.people.splice(0);
  if (j.debt || (j.hand && j.shop?.goods.some(g=>g.id===j.hand!.id))) j.thefts=(j.thefts??0)+1;
  delete j.shop;
  delete j.keeper;
  delete j.debt;
  j.wanted = true;
  for (const [index,p] of people.entries()) {
    const id = "player-" + String(p.no).padStart(3,"0");
    const row = w.catalog.entities.get(id)!;
    const merchant = row.person?.role==="merchant" || row.person?.role==="peddler";
    const enemy = w.spawn(id,{x:p.x,y:p.y});
    enemy.kind = "enemy";
    enemy.blocks = true;
    enemy.ai = "chaser";
    enemy.exp = 0;
    enemy.speed = merchant ? 2 : 1;
    enemy.name = "激怒した"+row.name;
    enemy.facing = p.facing ?? "south";
    enemy.target = {...player.position};
    enemy.stats = {...row.stats!,hp:p.hp};
    if (merchant) {
      enemy.stats.attack += Math.floor(state.progress.level * 1.25);
      enemy.stats.defense += Math.floor(state.progress.level / 2);
    }
    const actor = index===victim ? Object.assign(struck,enemy) : enemy;
    state.entities.push(actor);
    w.emit(events,{type:"EntitySpawned", entityId:actor.id,definitionId:id,at:{...actor.position}});
  }
  w.say("この階の住人全員が敵に回った！",events,"danger",struck);
}
