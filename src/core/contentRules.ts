import { reachableCells, positionsEqual } from "./geometry";
import { linkOf, travelTo, isPortal, isHazard } from "./terrain";
import { ITEM_KINDS } from "./itemRules";
import { DEFAULT_BAG_SIZE } from "./gameProtocol";
import type {
  ContentPack,
  EntityDefinition,
  FixedMapDefinition,
  MapDefinition,
  PixelArt,
  Position,
  ScenarioDefinition,
  TileDefinition,
} from "./types";

/** A playability problem, tied to the record field that should be changed. */
export interface RuleIssue {
  field: string;
  /** If a passage itself was edited, point at its destination, not the unrelated map or floors. */
  destinationTile?: string;
  message: string;
  suggestion: string;
}

export interface ContentLookup {
  tile(id: string): TileDefinition | undefined;
  map(id: string): MapDefinition | undefined;
  entity(id: string): EntityDefinition | undefined;
}

export function checkMapRules(map: MapDefinition, lookup: ContentLookup): RuleIssue[] {
  return map.kind === "rooms" ? checkRoomsMapRules(map, lookup) : checkFixedMapRules(map, lookup);
}

function checkRoomsMapRules(map: Extract<MapDefinition, { kind: "rooms" }>, lookup: ContentLookup): RuleIssue[] {
  const issues: RuleIssue[] = [];
  const floor = lookup.tile(map.floorTileId);
  const wall = lookup.tile(map.wallTileId);
  if (!floor) {
    issues.push({ field: "floorTile", message: `Tile ${map.floorTileId} does not exist.`, suggestion: "Use an existing tile number." });
  } else if (isPortal(floor.terrain) || isHazard(floor.terrain)) {
    issues.push({field: "floorTile", message: "A room's entire walkable floor cannot be a passage or hazard.",
      suggestion: "Use an ordinary floor and add special tiles in floors.features."});
  } else if (floor.blocks) {
    issues.push({
      field: "floorTile",
      message: `The floor tile "${floor.name}" blocks movement, so nobody could walk on this map.`,
      suggestion: "Choose a tile whose blocks value is FALSE.",
    });
  }
  if (!wall) {
    issues.push({ field: "wallTile", message: `Tile ${map.wallTileId} does not exist.`, suggestion: "Use an existing tile number." });
  } else if (!wall.blocks) {
    issues.push({
      field: "wallTile",
      message: `The wall tile "${wall.name}" does not block movement, so the rooms would have no walls.`,
      suggestion: "Choose a tile whose blocks value is TRUE.",
    });
  }
  return issues;
}

function checkFixedMapRules(map: FixedMapDefinition, lookup: ContentLookup): RuleIssue[] {
  const issues: RuleIssue[] = [];
  const start = map.playerStart;
  if (!isInsideMap(map, start)) {
    issues.push({
      field: "startX",
      message: `The player start (${start.x}, ${start.y}) is outside the ${map.width}×${map.height} grid.`,
      suggestion: `Use a startX from 0 to ${map.width - 1} and a startY from 0 to ${map.height - 1}.`,
    });
  } else if (isBlocked(map, start, lookup)) {
    issues.push({
      field: "startX",
      message: `The player start (${start.x}, ${start.y}) is on ${tileName(map, start, lookup)}, which blocks movement.`,
      suggestion: "Move the start onto a walkable tile.",
    });
  }
  const occupied = new Set([positionKey(start)]);
  map.placements.forEach((placement, index) => {
    const field = `placements.${index}`;
    if (!isInsideMap(map, placement)) {
      issues.push({
        field,
        message: `The ${placement.definitionId} placement (${placement.x}, ${placement.y}) is outside the ${map.width}×${map.height} grid.`,
        suggestion: `Use an x from 0 to ${map.width - 1} and a y from 0 to ${map.height - 1}.`,
      });
    } else if (isBlocked(map, placement, lookup)) {
      issues.push({
        field,
        message: `The ${placement.definitionId} placement (${placement.x}, ${placement.y}) is on ${tileName(map, placement, lookup)}, which blocks movement.`,
        suggestion: "Move the placement onto a walkable tile.",
      });
    } else if (occupied.has(positionKey(placement))) {
      issues.push({
        field,
        message: `The ${placement.definitionId} placement (${placement.x}, ${placement.y}) overlaps the player start or another placement.`,
        suggestion: "Move the placement to an empty tile.",
      });
    }
    occupied.add(positionKey(placement));
  });
  return issues;
}

/** A player's starting weapon must be a weapon item, and its starting armor an armor item. */
export function checkPlayerRules(player: EntityDefinition, lookup: ContentLookup): RuleIssue[] {
  const issues: RuleIssue[] = [];
  if (player.person?.next) {
    const id = "player-" + String(player.person.next).padStart(3, "0");
    const next = lookup.entity(id);
    if (player.person.role !== "hero" || next?.person?.role !== "hero" ||
        next.person.rank !== player.person.rank + 1 || (next.bagSize ?? DEFAULT_BAG_SIZE) < (player.bagSize ?? DEFAULT_BAG_SIZE)) {
      issues.push({
        field: "next",
        message: `Promotion to ${id} must advance one hero rank without shrinking the bag.`,
        suggestion: "Choose the next hero rank with at least the same bag size, or clear next.",
      });
    }
  }
  const slots = [
    ["weapon", player.weaponId, "a weapon"],
    ["armor", player.armorId, "armor"],
  ] as const;
  for (const [field, itemId, label] of slots) {
    if (!itemId) continue;
    const item = lookup.entity(itemId);
    if (!item || item.kind !== "item") {
      issues.push({ field, message: `Item ${itemId} does not exist.`, suggestion: "Use an existing item number." });
    } else if (item.item?.category !== field) {
      issues.push({
        field,
        message: `"${item.name}" is not ${label}, so the player cannot start with it equipped.`,
        suggestion: `Use an item whose category is ${field}, or clear the cell.`,
      });
    }
  }
  return issues;
}

export function checkScenarioRules(scenario: ScenarioDefinition, lookup: ContentLookup): RuleIssue[] {
  const goal = lookup.tile(scenario.goalTileId);
  if (!goal) {
    return [{ field: "goalTile", message: `Tile ${scenario.goalTileId} does not exist.`, suggestion: "Use an existing tile number." }];
  }
  if (goal.blocks) {
    return [
      {
        field: "goalTile",
        message: `The goal tile "${goal.name}" blocks movement, so the player can never reach it.`,
        suggestion: "Choose a walkable tile as the goal.",
      },
    ];
  }
  const issues: RuleIssue[] = [];
  const incoming = new Map<number, Set<number>>();
  scenario.floors.forEach((floor, index) => {
    const field = `floors.${index}`;
    const map = lookup.map(floor.mapId);
    if (!map) {
      issues.push({ field, message: `Floor ${index + 1} uses map ${floor.mapId}, which does not exist.`, suggestion: "Use an existing map number." });
      return;
    }
    const problem = (message: string, suggestion: string, destinationTile?: string) => issues.push({
      ...(destinationTile && {destinationTile}), field: floor.features ? field + ".features" : field, message: "Floor " + (index + 1) + ": " + message, suggestion
    });
    const passages = new Set<string>();
    if (map.kind === "rooms") {
      passages.add(goal.id);
      for (const mark of floor.features ?? []) {
        const tile = lookup.tile(mark.tileId);
        if (!tile || mark.at || (!isPortal(tile.terrain) && !isHazard(tile.terrain) && !["water","abyss"].includes(tile.terrain ?? "") && tile.id !== goal.id))
          problem("Invalid generated-room feature.", "List special tile numbers without coordinates, separated by semicolons.");
        else if (linkOf(tile, goal.id)) passages.add(tile.id);
      }
    } else {
      const cells = floor.features ? map.cells.map(row => [...row]) : map.cells;
      const used = new Set<string>();
      for (const {tileId, at} of floor.features ?? []) {
        if (!at || !isInsideMap(map, at) || positionsEqual(at, map.playerStart) ||
            map.placements.some(p => positionsEqual(p, at)) || used.has(positionKey(at)) || !lookup.tile(tileId)) {
          problem("Invalid fixed-map feature.", "Use tile@x,y on a different free cell for each feature.");
          continue;
        }
        used.add(positionKey(at));
        cells[at.y][at.x] = tileId;
      }
      const reachable = reachableCells(map.playerStart, ({x,y}) => {
        const tile = lookup.tile(cells[y]?.[x]);
        return !!tile && !tile.blocks && tile.terrain !== "warp" && tile.terrain !== "pit";
      });
      const ids = new Set(cells.flat());
      for (const id of ids) {
        const tile = lookup.tile(id);
        if (!tile) { problem("Unknown tile " + id + ".", "Choose an existing tile."); continue; }
        const link = linkOf(tile, goal.id);
        if (!link) continue;
        const found = cells.some((row,y) => row.some((n,x) => n === id &&
          (reachable.has(x + "," + y) || (link.kind !== "stairs" && [
            (x-1) + "," + y, (x+1) + "," + y, x + "," + (y-1), x + "," + (y+1)
          ].some(key => reachable.has(key))))));
        if (found) passages.add(id);
        else if (isPortal(tile.terrain)) problem("An exit is unreachable.", "Keep an open path from the entrance to " + tile.name + ".");
      }
      if (!passages.size) {
        if (!ids.has(goal.id)) problem('Map "' + map.name + '" has no "' + goal.name + '" tile.', "Place stairs or another passage on the map.");
        else problem('No "' + goal.name + '" tile on map "' + map.name + '" can be reached from the player start.', "Open a walkable path from the start to a goal tile.");
      }
    }
    for (const id of passages) {
      const link = linkOf(lookup.tile(id), goal.id)!;
      const next = travelTo(link.to, index + 1, scenario.floors.length);
      if (next === undefined) {
        problem("Invalid destination " + link.to + " on " + id + ".", "Choose another floor within the scenario or exit.", id);
        continue;
      }
      if (!incoming.has(next)) incoming.set(next, new Set());
      incoming.get(next)!.add(index + 1);
    }
  });
  // Reverse flood from the scenario exit. Cycles with an escape are legal, closed cycles are not.
  if (!issues.length) {
    const canFinish = new Set([0]);
    for (const target of canFinish) for (const from of incoming.get(target) ?? []) canFinish.add(from);
    const trapped = scenario.floors.findIndex((_,i) => !canFinish.has(i+1));
    if (trapped >= 0) issues.push({field: "floors." + trapped + (scenario.floors[trapped].features ? ".features" : ""),
      message: "Floor " + (trapped+1) + " has no route to an exit.", suggestion: "Break the closed loop by adding a passage toward an exit."});
  }
  return issues;
}

/** Problems that would stop a scenario, its player, and the maps its floors use from being played. */
export function scenarioPlayabilityProblems(scenario: ScenarioDefinition, lookup: ContentLookup): string[] {
  const problems: string[] = [];
  for (const mapId of new Set(scenario.floors.map((floor) => floor.mapId))) {
    const map = lookup.map(mapId);
    if (map) problems.push(...checkMapRules(map, lookup).map((issue) => `Map ${map.id}: ${issue.message}`));
  }
  const player = lookup.entity(scenario.playerDefinitionId);
  if (player) problems.push(...checkPlayerRules(player, lookup).map((issue) => `Player ${player.id}: ${issue.message}`));
  problems.push(...checkScenarioRules(scenario, lookup).map((issue) => `Scenario ${scenario.id}: ${issue.message}`));
  return problems;
}

/** Checks that resolved content is internally consistent before the engine uses it. */
export function findContentProblems(pack: ContentPack): string[] {
  const problems: string[] = [];
  const index = <T extends { id: string }>(items: T[], label: string): Map<string, T> => {
    const byId = new Map<string, T>();
    for (const item of items) {
      if (byId.has(item.id)) problems.push(`${label} ${item.id} is defined more than once.`);
      byId.set(item.id, item);
    }
    return byId;
  };
  const tiles = index(pack.tiles, "Tile");
  const entities = index(pack.entities, "Entity");
  const maps = index(pack.maps, "Map");
  const scenarios = index(pack.scenarios, "Scenario");
  const lookup: ContentLookup = { tile: (id) => tiles.get(id), map: (id) => maps.get(id), entity: (id) => entities.get(id) };
  const isPlaceable = (id: string) => {
    const kind = entities.get(id)?.kind;
    return kind === "enemy" || kind === "item";
  };

  for (const entity of pack.entities) {
    if (entity.kind !== "item" && !entity.stats) problems.push(`${entity.id} needs combat stats.`);
    if (entity.stats && (entity.stats.hp < 0 || entity.stats.hp > entity.stats.maxHp)) {
      problems.push(`${entity.id} has hp outside 0 to maxHp.`);
    }
    if (entity.kind === "item") {
      const item = entity.item;
      if (!item) problems.push(`${entity.id} needs item properties.`);
      else if (ITEM_KINDS[item.category].effect && !item.effect) problems.push(`${entity.id} needs an effect.`);
      else if (item.category === "ammo" && (!item.attack || !item.count)) problems.push(`${entity.id} needs damage and an ammunition count.`);
      else if (item.category === "weapon" && item.attack === undefined) problems.push(`${entity.id} needs an attack bonus.`);
      else if (item.category === "armor" && item.defense === undefined) problems.push(`${entity.id} needs a defense bonus.`);
    }
    if (entity.drop && entities.get(entity.drop.itemId)?.kind !== "item") {
      problems.push(`${entity.id} drops unknown item ${entity.drop.itemId}.`);
    }
  }
  for (const [key, art] of Object.entries(pack.art)) {
    const problem = pixelArtProblem(art);
    if (problem) problems.push(`Art ${key} ${problem}`);
  }
  for (const map of pack.maps) {
    for (const tileId of mapTileIds(map)) {
      if (!tiles.has(tileId)) problems.push(`Map ${map.id} uses unknown tile ${tileId}.`);
    }
    if (map.kind === "rooms") continue;
    if (map.cells.length !== map.height || map.cells.some((row) => row.length !== map.width)) {
      problems.push(`Map ${map.id} cells do not match its ${map.width}×${map.height} size.`);
    }
    for (const placement of map.placements) {
      if (!isPlaceable(placement.definitionId)) problems.push(`Map ${map.id} places unknown enemy or item ${placement.definitionId}.`);
    }
  }
  for (const scenario of pack.scenarios) {
    if (scenario.floors.length === 0) problems.push(`Scenario ${scenario.id} has no floors.`);
    if (!tiles.has(scenario.goalTileId)) problems.push(`Scenario ${scenario.id} uses unknown goal tile ${scenario.goalTileId}.`);
    if (entities.get(scenario.playerDefinitionId)?.kind !== "player") {
      problems.push(`Scenario ${scenario.id} needs an existing player, not ${scenario.playerDefinitionId}.`);
    }
    for (const floor of scenario.floors) {
      if (!maps.has(floor.mapId)) problems.push(`Scenario ${scenario.id} uses unknown map ${floor.mapId}.`);
      const lists = [
        ["enemy", floor.enemySpawns, floor.enemies],
        ["item", floor.itemSpawns, floor.items],
      ] as const;
      if (floor.dropRate !== undefined && (!Number.isInteger(floor.dropRate) || floor.dropRate < 0 || floor.dropRate > 100)) {
        problems.push(`Scenario ${scenario.id} has a floor whose dropRate is outside 0 to 100.`);
      }
      if (floor.spawnTurns !== undefined) {
        if (!Number.isInteger(floor.spawnTurns) || floor.spawnTurns < 1) problems.push(`Scenario ${scenario.id} has a floor whose spawnTurns is below 1.`);
        if (!Number.isInteger(floor.spawnCap) || (floor.spawnCap ?? -1) < 0) problems.push(`Scenario ${scenario.id} has a floor whose spawnCap is missing or below 0.`);
        if (floor.enemySpawns.length === 0) problems.push(`Scenario ${scenario.id} spawns enemies over time on a floor without an enemy spawn list.`);
      }
      for (const [kind, spawns, count] of lists) {
        if (count > 0 && spawns.length === 0) problems.push(`Scenario ${scenario.id} places ${kind}s on a floor without a ${kind} spawn list.`);
        for (const entry of spawns) {
          if (entities.get(entry.definitionId)?.kind !== kind) problems.push(`Scenario ${scenario.id} spawns unknown ${kind} ${entry.definitionId}.`);
          if (!Number.isInteger(entry.weight) || entry.weight < 1) problems.push(`Scenario ${scenario.id} has a spawn weight below 1.`);
        }
      }
    }
  }
  const startScenario = scenarios.get(pack.entryScenarioId);
  if (!startScenario) problems.push(`The start scenario ${pack.entryScenarioId} does not exist.`);
  else problems.push(...scenarioPlayabilityProblems(startScenario, lookup));
  if (pack.bgmKey && !pack.audio[pack.bgmKey]) problems.push("The background music file is missing.");
  return problems;
}

function pixelArtProblem(art: PixelArt): string | undefined {
  if (art.frames.length === 0) return "has no frames.";
  if (art.directions !== undefined && (art.directions !== 8 || ![8, 16].includes(art.frames.length))) {
    return "needs one or two frames for each of eight directions.";
  }
  if (!Number.isInteger(art.frameRate) || art.frameRate < 1) return "has a frame rate below 1.";
  for (const frame of art.frames) {
    if (frame.length !== art.size || frame.some((row) => row.length !== art.size)) return `has a frame that is not ${art.size}×${art.size}.`;
    if (frame.some((row) => row.some((pixel) => !Number.isInteger(pixel) || pixel < 0 || pixel > art.palette.length))) {
      return "has a pixel outside its palette.";
    }
  }
  return undefined;
}

/** Tile IDs a map uses: every tile in a fixed grid, or the floor and wall tiles of a generated map. */
export function mapTileIds(map: MapDefinition): string[] {
  return map.kind === "rooms" ? [map.floorTileId, map.wallTileId] : [...new Set(map.cells.flat())];
}

export function isInsideMap(map: { width: number; height: number }, position: Position): boolean {
  return position.x >= 0 && position.y >= 0 && position.x < map.width && position.y < map.height;
}

function isBlocked(map: FixedMapDefinition, position: Position, lookup: ContentLookup): boolean {
  if (!isInsideMap(map, position)) return true;
  const tileId = map.cells[position.y]?.[position.x];
  return tileId === undefined || lookup.tile(tileId)?.blocks !== false;
}

function tileName(map: FixedMapDefinition, position: Position, lookup: ContentLookup): string {
  const tileId = map.cells[position.y]?.[position.x] ?? "an unknown tile";
  const tile = lookup.tile(tileId);
  return tile ? `"${tile.name}"` : tileId;
}

function positionKey(position: Position): string {
  return `${position.x},${position.y}`;
}
