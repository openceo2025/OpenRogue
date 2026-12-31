import { doorsOf, guardCell, sidePosts } from "./shopRoom";
import { iconPrice, type Journey, type Look, type Market, type Resident, type Stall } from "./adventure";
import { addToBag, carriedItem, removeFromBag } from "./inventory";
import { chebyshevDistance, DIRECTION_DELTAS, positionsEqual } from "./geometry";
import { inside, shopLayout } from "./shopRoom";
import { deriveSeed } from "./seededRandom";
import type { World } from "./expedition";
import type { EntityInstance, FloorMap, InventoryItem, Position } from "./types";
import type { GameEvent } from "./gameProtocol";

export const LOOKS: Look[] = ["north", "east", "south", "west"];
const id = (kind: "player" | "item", n: number) => kind + "-" + String(n).padStart(3, "0");
export { inside } from "./shopRoom";
export const nextToDoor = (r: Stall, p: Position) => doorsOf(r).some(d=>Math.abs(d.x-p.x)+Math.abs(d.y-p.y)<=1);
export const counter = (shop: Market, p: Position) => inside(shop, p) || nextToDoor(shop, p);
export const reserved = (j: Journey | undefined, p: Position) => !!j?.shop?.goods.some((g) => positionsEqual(g, p));
export const priceTag = (j: Journey | undefined, object?: { id: string }) =>
  object && j?.shop?.goods.find((g) => g.id === object.id);

/** The boundary rays (+/-45 degrees behind the keeper) are part of the blind sector. */
export function behind(p: Position, keeper: Pick<Resident, "x" | "y" | "facing">) {
  if (!keeper.facing) return false;
  const d = DIRECTION_DELTAS[keeper.facing];
  const x = p.x - keeper.x,
    y = p.y - keeper.y;
  const depth = -(d.x * x + d.y * y);
  return depth > 0 && Math.abs(x * d.y - y * d.x) <= depth;
}
export function unseen(j: Journey, p: Position) {
  return !!j.shop?.staff.length && j.shop.staff.every((i) => j.people[i] && behind(p, j.people[i]));
}

/** One independent cardinal draw per keeper and world turn. Waiting and returning
 * to the game cannot redraw that turn. There is no forced direction change. */
export function faceMarket(w: World) {
  const { journey: j, turn, floor, random } = w.state;
  if (!j?.shop) return;
  const seed = deriveSeed(deriveSeed(random.seed, floor + 2088), turn);
  j.shop.staff.forEach((i, n) => {
    j.people[i].facing = LOOKS[deriveSeed(seed, n) % 4];
  });
}

function extend(map: FloorMap, dx: number, dy: number, wall: string) {
  if (dx) for (const row of map.cells) row.push(...Array(dx).fill(wall));
  map.width += dx;
  for (let i = 0; i < dy; i++) map.cells.push(Array(map.width).fill(wall));
  map.height += dy;
}

/** Only a vault or an exact replay of a 0.19 shop may extend a map. */
function sideRoom(w: World, vault: boolean): Stall | undefined {
  const { map } = w.state,
    p = map.playerStart;
  const tile = (x: number, y: number) => w.catalog.tiles.get(map.cells[y]?.[x]);
  const clear = (x: number, y: number) => tile(x, y)?.blocks === false;
  const def = w.catalog.maps.get(map.mapId);
  const ground = def?.kind === "rooms" ? def.floorTileId : map.cells[p.y][p.x];
  const wall = def?.kind === "rooms" ? def.wallTileId : w.catalog.pack.tiles.find((t) => t.blocks)?.id;
  if (!ground || ground === w.goal || !wall) return;
  if (!vault && w.area.peace && p.x >= 4 && p.x + 4 < map.width && p.y >= 6) {
    const r = { x: p.x - 3, y: p.y - 5, width: 7, height: 4, door: { x: p.x, y: p.y - 1 } };
    let fitted = true;
    for (let y = r.y - 1; y <= r.y + 4; y++)
      for (let x = r.x - 1; x <= r.x + 7; x++) {
        if (
          clear(x, y) !== (inside(r, { x, y }) || positionsEqual(r.door, { x, y })) ||
          tile(x, y)?.id === w.goal ||
          w.state.entities.some((e) => positionsEqual(e.position, { x, y }))
        )
          fitted = false;
      }
    if (fitted) return r;
  }
  const width = vault ? 3 : 6,
    height = vault ? 3 : 5;
  const end = vault ? map.height : map.width,
    across = vault ? map.width : map.height;
  if (end + (vault ? height : width) + 1 > 200) return;
  const half = Math.floor((vault ? width : height) / 2);
  const cell = (u: number, v: number) => (vault ? { x: v, y: u } : { x: u, y: v });
  let best: { u: number; v: number; cost: number } | undefined;
  for (let v = half + 1; v < across - 1 - half; v++) {
    for (let u = end - 2; u > 0; u--) {
      const at = cell(u, v);
      if (!clear(at.x, at.y)) continue;
      const shop = w.state.journey?.shop;
      if (
        !w.beforeRooms &&
        shop &&
        vault &&
        at.x >= shop.x - 1 &&
        at.x <= shop.x + shop.width &&
        at.y < shop.y + shop.height
      )
        break;
      if (w.reachable(at) && !w.resident(at) && !(w.state.journey?.shop && inside(w.state.journey.shop, at))) {
        const cost = chebyshevDistance(p, at) + end - u + Math.abs((vault ? p.x : p.y) - v) / across;
        if (!best || cost < best.cost) best = { u, v, cost };
      }
      break;
    }
  }
  if (!best) return;
  const corner = cell(end, best.v - half);
  const room = { ...corner, width, height, door: cell(end - 1, best.v) };
  extend(map, vault ? 0 : width + 1, vault ? height + 1 : 0, wall);
  for (let u = best.u + 1; u < end; u++) {
    const at = cell(u, best.v);
    map.cells[at.y][at.x] = ground;
  }
  for (let y = room.y; y < room.y + height; y++) for (let x = room.x; x < room.x + width; x++) map.cells[y][x] = ground;
  return room;
}

export function layMarket(w: World, room?: Stall) {
  const { state, area, catalog } = w,
    j = state.journey!;
  delete j.shop;
  delete j.vault;
  const keeper = area.shop && catalog.entities.get(id("player", area.shop));
  if (
    keeper &&
    (area.wares?.length || keeper.person?.stock?.length) &&
    keeper.person &&
    ["merchant", "peddler"].includes(keeper.person.role)
  ) {
    const r = w.beforeRooms ? sideRoom(w, false) : room;
    if (r) {
      const stock = area.wares ?? [
        ...(keeper.person.stock ?? []),
        ...(keeper.person.special ? [keeper.person.special] : []),
      ];
      const shop: Market = { ...r, posts: [], staff: [], goods: [], unpaid: [] };
      j.shop = shop;
      const layout = shopLayout(r,w.beforeFolio);
      const sellers = r.doors ? r.doors.map((_,i) => i && area.assistant ? area.assistant : area.shop) : [area.shop, area.assistant];
      for (const [i, no] of sellers.entries()) {
        if (!no) continue;
        const seller = catalog.entities.get(id("player", no));
        if (!seller?.stats || !seller.person || !["merchant", "peddler"].includes(seller.person.role)) continue;
        const post = layout.posts[i];
        shop.posts.push(post);
        shop.staff.push(j.people.length);
        j.people.push({ ...post, no, hp: seller.stats.hp, stock: i ? [] : [...stock] });
      }
      stock.forEach((no, i) => {
        const pos = layout.shelves[i];
        const product = w.spawn(id("item", no), pos);
        state.entities.push(product);
        shop.goods.push({ ...pos, id: product.id, no, price: iconPrice(product.item!) });
      });
      faceMarket(w);
    }
  }
  if (area.vault && area.key && area.prize) j.vault = sideRoom(w, true);
}

export const atThreshold = (shop: Market, p: Position) => shop.doors?.some(d => positionsEqual(guardCell(shop,d),p));

export function keepDoor(w: World, blocked: boolean) {
  const j = w.state.journey;
  if (!j?.shop) return;
  const shop = j.shop;
  if (shop.doors) {
    const thresholds = shop.doors.map(d => guardCell(shop,d));
    const free = (p: Position) => inside(shop,p) && !w.blocker(p) && !w.resident(p) && !reserved(j,p) &&
      !thresholds.some(t=>positionsEqual(t,p));
    for (const [n,i] of shop.staff.entries()) {
      const guard = j.people[i];
      const target = thresholds[n];
      if (blocked) {
        if (positionsEqual(guard,target)) continue;
        const displaced = w.blocker(target);
        if (displaced?.kind === "enemy") displaced.position = {x:guard.x,y:guard.y};
        Object.assign(guard,target);
      } else {
        // If the hero paid on the keeper's post, try the opposite side of the same door.
        const lateral = [shop.posts[n],...sidePosts(shop,shop.doors[n])];
        if (lateral.some(p=>positionsEqual(guard,p))) continue;
        let post = lateral.find(free);
        if (!post) {
          // The normal spawn pool deliberately excludes the shop interior.
          for (let y=shop.y; y<shop.y+shop.height; y++) for (let x=shop.x; x<shop.x+shop.width; x++) {
            const p={x,y};
            if (free(p) && (!post || chebyshevDistance(p,target)<chebyshevDistance(post,target))) post=p;
          }
        }
        if (post) Object.assign(guard,post);
      }
    }
    return;
  }
  const guard = j.people[shop.staff[0]];
  if (blocked) {
    const inWay = w.blocker(shop.door);
    if (inWay?.kind === "enemy") inWay.position = { x: guard.x, y: guard.y };
    Object.assign(guard, shop.door);
  } else {
    const post = shop.posts[0];
    // Paying while on the old post must never stack the merchant on the player.
    const free = (p: Position) => inside(shop, p) && !w.blocker(p) && !w.resident(p) && !reserved(j, p);
    let spot = free(post) ? post : undefined;
    for (let y = shop.y; y < shop.y + shop.height && !spot; y++)
      for (let x = shop.x; x < shop.x + shop.width; x++) {
        if (free({ x, y })) {
          spot = { x, y };
          break;
        }
      }
    if (spot) Object.assign(guard, spot);
  }
}

/** A paid item has no tag. The debt is tied to its immutable physical ID, never a bag index. */
export function settle(w: World) {
  const j = w.state.journey,
    shop = j?.shop;
  if (!shop || !j) return;
  for (const item of w.state.inventory) if (shop.unpaid.includes(item.id)) w.identify(item);
  shop.goods = shop.goods.filter((g) => !shop.unpaid.includes(g.id));
  shop.unpaid = [];
  delete j.debt;
  delete j.keeper;
  keepDoor(w, false);
}

export function removeOffer(j: Journey, object: { id: string }) {
  const product = priceTag(j, object);
  if (!j.shop || !product) return;
  const index = j.people[j.shop.staff[0]].stock.indexOf(product.no);
  if (index >= 0) j.people[j.shop.staff[0]].stock.splice(index, 1);
}

export function bill(w: World, product: InventoryItem, events: GameEvent[]) {
  const j = w.state.journey!,
    shop = j.shop!,
    tag = priceTag(j, product)!;
  removeOffer(j, product);
  shop.unpaid.push(product.id);
  j.debt = (j.debt ?? 0) + tag.price;
  j.keeper = shop.staff[0];
  keepDoor(w, true);
  w.say("店主が出口をふさいだ。未払い " + j.debt + "G。精算するか返品しよう。", events, "danger");
}

export function detectHand(w: World, events: GameEvent[]) {
  const j = w.state.journey;
  if (!j?.shop || j.shop.question || !priceTag(j, j.hand) || !inside(j.shop, w.player.position)) return;
  if (!unseen(j, w.player.position)) {
    j.shop.question = true;
    w.say("「その商品をどうするおつもりですか？　買いますか？」", events, "danger");
  }
}

export function giveBack(w: World, item: InventoryItem, events: GameEvent[]) {
  const j = w.state.journey!,
    shop = j.shop!,
    tag = priceTag(j, item);
  if (!tag) return false;
  const open = (p: Position) => (w.beforeFolio || doorsOf(shop).every(d=>chebyshevDistance(p,d)>1)) &&
    !w.state.entities.some((e) => e.item && positionsEqual(e.position, p));
  let place: Position | undefined = { x: tag.x, y: tag.y };
  if (!open(place)) {
    place = undefined;
    for (let y = shop.y; y < shop.y + shop.height && !place; y++)
      for (let x = shop.x; x < shop.x + shop.width; x++) {
        if (open({ x, y }) && !reserved(j, { x, y }) && !w.resident({ x, y })) {
          place = { x, y };
          break;
        }
      }
    if (!place) return false;
    Object.assign(tag, place);
  }
  w.place(item, place, events);
  // A lifted item is still in the catalogue. Only a bag purchase removed a
  // listing. A keeper's own stock may intentionally include duplicate rows.
  if (shop.unpaid.includes(item.id)) j.people[shop.staff[0]].stock.push(tag.no);
  delete shop.question;
  w.say("「元の場所に戻してくださいね」" + item.name + "を売り場に戻した。", events, "loot");
  return true;
}

export function refund(w: World, events: GameEvent[]) {
  const j = w.state.journey,
    shop = j?.shop;
  if (!shop?.unpaid.length || !j) return false;
  for (const key of [...shop.unpaid]) {
    const index = w.state.inventory.findIndex((i) => i.id === key);
    if (index < 0 || !giveBack(w, w.state.inventory[index], events)) return false;
    removeFromBag(w.state, index);
    shop.unpaid.splice(shop.unpaid.indexOf(key), 1);
    j.debt = (j.debt ?? 0) - shop.goods.find((g) => g.id === key)!.price;
  }
  delete j.debt;
  delete j.keeper;
  keepDoor(w, false);
  return true;
}

export function purchaseHand(w: World, events: GameEvent[]) {
  const j = w.state.journey,
    tag = priceTag(j, j?.hand);
  if (!j?.shop || !j.hand || !tag || !inside(j.shop, w.player.position)) return false;
  if (j.gold < tag.price) {
    w.say("金貨が足りない。返品しよう。", events, "danger");
    return false;
  }
  j.gold -= tag.price;
  removeOffer(j, j.hand);
  j.shop.goods = j.shop.goods.filter((g) => g !== tag);
  delete j.shop.question;
  w.identify(j.hand, events);
  w.say(j.hand.name + "を" + tag.price + "Gで買った。", events, "loot");
  return true;
}

export function buyDisplay(w: World, no: number, credit: boolean, events: GameEvent[]) {
  const j = w.state.journey!,
    shop = j.shop!;
  const tag = shop.goods.find((g) => g.no === no && !shop.unpaid.includes(g.id));
  const entity = tag && w.state.entities.find((e) => e.id === tag.id);
  if (!tag || !entity?.item || (credit && !inside(shop, w.player.position))) return false;
  if (credit && atThreshold(shop, w.player.position)) {
    w.say("店の中へもう一歩入ってから、品物を受け取ってください。",events);
    return false;
  }
  if (!credit && j.gold < tag.price) {
    w.say("金貨が足りないよ。", events, "danger");
    return false;
  }
  const product = carriedItem(entity);
  w.state.entities = w.state.entities.filter((e) => e !== entity);
  w.emit(events, { type: "EntityRemoved", entityId: entity.id, reason: "picked-up" });
  addToBag(w.state, product);
  if (credit) bill(w, product, events);
  else {
    w.identify(product, events);
    removeOffer(j, product);
    shop.goods = shop.goods.filter((g) => g !== tag);
    j.gold -= tag.price;
    w.say(product.name + "を買った。", events, "loot");
  }
  return true;
}

export function lockedAway(j: Journey | undefined, p: Position) {
  return j?.vault && !j.vault.opened && (inside(j.vault, p) || positionsEqual(j.vault.door, p));
}
