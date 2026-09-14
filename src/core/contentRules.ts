import type {
  ContentPack,
  FixedMapDefinition,
  MapDefinition,
  Position,
  ScenarioDefinition,
  TileDefinition,
} from "./types";

/** A playability problem, tied to the record field that should be changed. */
export interface RuleIssue {
  field: string;
  message: string;
  suggestion: string;
}

export interface ContentLookup {
  tile(id: string): TileDefinition | undefined;
  map(id: string): MapDefinition | undefined;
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
  scenario.floors.forEach((floor, index) => {
    const field = `floors.${index}`;
    const map = lookup.map(floor.mapId);
    if (!map) {
      issues.push({ field, message: `Floor ${index + 1} uses map ${floor.mapId}, which does not exist.`, suggestion: "Use an existing map number." });
      return;
    }
    if (map.kind !== "fixed") return;
    if (!mapTileIds(map).includes(goal.id)) {
      issues.push({
        field,
        message: `Floor ${index + 1} uses map "${map.name}", which has no "${goal.name}" tile.`,
        suggestion: "Put the goal tile on the map grid, or use a map with generator rooms.",
      });
    } else if (!canReachTile(map, goal.id, lookup)) {
      issues.push({
        field,
        message: `On floor ${index + 1}, no "${goal.name}" tile on map "${map.name}" can be reached from the player start.`,
        suggestion: "Open a walkable path from the start to a goal tile.",
      });
    }
  });
  return issues;
}

/** Problems that would stop a scenario, and the maps its floors use, from being played. */
export function scenarioPlayabilityProblems(scenario: ScenarioDefinition, lookup: ContentLookup): string[] {
  const problems: string[] = [];
  for (const mapId of new Set(scenario.floors.map((floor) => floor.mapId))) {
    const map = lookup.map(mapId);
    if (map) problems.push(...checkMapRules(map, lookup).map((issue) => `Map ${map.id}: ${issue.message}`));
  }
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
  const boards = index(pack.boards, "Board");
  const maps = index(pack.maps, "Map");
  const scenarios = index(pack.scenarios, "Scenario");
  const lookup: ContentLookup = { tile: (id) => tiles.get(id), map: (id) => maps.get(id) };
  const missingImage = (key: string | undefined) => key !== undefined && pack.assets.images[key] === undefined;
  const isPlaceable = (id: string) => {
    const kind = entities.get(id)?.kind;
    return kind === "enemy" || kind === "item";
  };

  for (const tile of pack.tiles) {
    if (missingImage(tile.assetKey)) problems.push(`Tile ${tile.id} uses the missing image ${tile.assetKey}.`);
  }
  for (const entity of pack.entities) {
    if (missingImage(entity.assetKey) || missingImage(entity.portraitKey)) problems.push(`${entity.id} uses a missing image.`);
    if (entity.kind !== "item" && !entity.stats) problems.push(`${entity.id} needs combat stats.`);
    if (entity.stats && (entity.stats.hp < 0 || entity.stats.hp > entity.stats.maxHp)) {
      problems.push(`${entity.id} has hp outside 0 to maxHp.`);
    }
    if (entity.kind === "item" && !entity.effect) problems.push(`${entity.id} needs an effect.`);
  }
  for (const board of pack.boards) {
    if (board.entries.length === 0) problems.push(`Board ${board.id} has no entries.`);
    for (const entry of board.entries) {
      if (!isPlaceable(entry.definitionId)) problems.push(`Board ${board.id} draws unknown enemy or item ${entry.definitionId}.`);
      if (!Number.isInteger(entry.weight) || entry.weight < 1) problems.push(`Board ${board.id} has a weight below 1.`);
    }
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
      for (const boardId of [floor.enemyBoardId, floor.itemBoardId]) {
        if (!boards.has(boardId)) problems.push(`Scenario ${scenario.id} uses unknown board ${boardId}.`);
      }
    }
  }
  const startScenario = scenarios.get(pack.entryScenarioId);
  if (!startScenario) problems.push(`The start scenario ${pack.entryScenarioId} does not exist.`);
  else problems.push(...scenarioPlayabilityProblems(startScenario, lookup));
  if (missingImage(pack.systemPortraitKey)) problems.push("The system portrait image is missing.");
  if (pack.bgmKey && !pack.assets.audio[pack.bgmKey]) problems.push("The background music file is missing.");
  return problems;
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

function canReachTile(map: FixedMapDefinition, targetTileId: string, lookup: ContentLookup): boolean {
  if (isBlocked(map, map.playerStart, lookup)) return false;
  const queue: Position[] = [{ ...map.playerStart }];
  const visited = new Set([positionKey(map.playerStart)]);
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    if (map.cells[current.y]?.[current.x] === targetTileId) return true;
    for (const next of [
      { x: current.x, y: current.y - 1 },
      { x: current.x, y: current.y + 1 },
      { x: current.x - 1, y: current.y },
      { x: current.x + 1, y: current.y },
    ]) {
      const key = positionKey(next);
      if (visited.has(key) || isBlocked(map, next, lookup)) continue;
      visited.add(key);
      queue.push(next);
    }
  }
  return false;
}

function positionKey(position: Position): string {
  return `${position.x},${position.y}`;
}
