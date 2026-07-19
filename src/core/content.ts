import { itemEffects } from "./itemEffects";
import {
  ContentValidationError,
  SUPPORTED_ENGINE_VERSION,
  validateContentPackDocument,
  type ContentValidationIssue,
} from "./contentSchema";
import type { ContentPack, EntityDefinition, MapDefinition, Position, ScenarioDefinition, TileDefinition } from "./types";

export class ContentCatalog {
  readonly entities = new Map<string, EntityDefinition>();
  readonly tiles = new Map<string, TileDefinition>();
  readonly tilesBySymbol = new Map<string, TileDefinition>();
  readonly maps = new Map<string, MapDefinition>();
  readonly scenarios = new Map<string, ScenarioDefinition>();
  readonly pack: ContentPack;

  constructor(document: unknown, source = "content pack") {
    this.pack = validateContentPackDocument(document, source);
    const issues = validateContentSemantics(this.pack);
    if (issues.length > 0) throw new ContentValidationError(source, issues);

    for (const entity of this.pack.entities) this.entities.set(entity.id, entity);
    for (const tile of this.pack.tiles) {
      this.tiles.set(tile.id, tile);
      this.tilesBySymbol.set(tile.symbol, tile);
    }
    for (const map of this.pack.maps) this.maps.set(map.id, map);
    for (const scenario of this.pack.scenarios) this.scenarios.set(scenario.id, scenario);
  }
}

export async function loadContentPack(url: string): Promise<ContentCatalog> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load content pack: ${response.status}`);
  return new ContentCatalog(await response.json(), url);
}

function validateContentSemantics(pack: ContentPack): ContentValidationIssue[] {
  const issues: ContentValidationIssue[] = [];
  collectDuplicateIds(pack.tiles, "/tiles", issues);
  collectDuplicateIds(pack.entities, "/entities", issues);
  collectDuplicateIds(pack.maps, "/maps", issues);
  collectDuplicateIds(pack.scenarios, "/scenarios", issues);

  if (pack.engineVersion !== SUPPORTED_ENGINE_VERSION) {
    issues.push({
      path: "/engineVersion",
      message: `Engine version ${pack.engineVersion} is not supported by this build.`,
      value: pack.engineVersion,
      suggestion: `Use engineVersion "${SUPPORTED_ENGINE_VERSION}" or migrate the pack with a compatible tool.`,
    });
  }

  const images = new Set(Object.keys(pack.assets.images));
  const tiles = new Map(pack.tiles.map((tile) => [tile.id, tile]));
  const tilesBySymbol = new Map<string, TileDefinition>();
  for (const [index, tile] of pack.tiles.entries()) {
    if (tilesBySymbol.has(tile.symbol)) {
      issues.push({
        path: `/tiles/${index}/symbol`,
        message: `Tile symbol ${JSON.stringify(tile.symbol)} is already in use.`,
        value: tile.symbol,
        suggestion: "Give every tile a unique one-character symbol.",
      });
    } else {
      tilesBySymbol.set(tile.symbol, tile);
    }
    if (!images.has(tile.assetKey)) {
      issues.push(unknownReference(`/tiles/${index}/assetKey`, "image asset", tile.assetKey));
    }
  }

  const entities = new Map(pack.entities.map((entity) => [entity.id, entity]));
  for (const [index, entity] of pack.entities.entries()) {
    if (!images.has(entity.assetKey)) {
      issues.push(unknownReference(`/entities/${index}/assetKey`, "image asset", entity.assetKey));
    }
    if (entity.portraitKey && !images.has(entity.portraitKey)) {
      issues.push(unknownReference(`/entities/${index}/portraitKey`, "image asset", entity.portraitKey));
    }
    if ((entity.kind === "player" || entity.kind === "enemy") && !entity.stats) {
      issues.push({
        path: `/entities/${index}/stats`,
        message: `${entity.kind} entities require combat stats.`,
        suggestion: "Add hp, maxHp, attack, and defense values.",
      });
    }
    if (entity.stats && entity.stats.hp > entity.stats.maxHp) {
      issues.push({
        path: `/entities/${index}/stats/hp`,
        message: "Current HP exceeds max HP.",
        value: entity.stats.hp,
        suggestion: `Use an hp value no greater than ${entity.stats.maxHp}.`,
      });
    }
    if (entity.kind === "item" && !entity.itemEffectId) {
      issues.push({
        path: `/entities/${index}/itemEffectId`,
        message: "Item entities require an effect.",
        suggestion: `Use a registered effect: ${Object.keys(itemEffects).join(", ")}.`,
      });
    }
    if (entity.itemEffectId && !itemEffects[entity.itemEffectId]) {
      issues.push({
        path: `/entities/${index}/itemEffectId`,
        message: `Unknown item effect "${entity.itemEffectId}".`,
        value: entity.itemEffectId,
        suggestion: `Use a registered effect: ${Object.keys(itemEffects).join(", ")}.`,
      });
    }
  }

  const maps = new Map(pack.maps.map((map) => [map.id, map]));
  for (const [mapIndex, map] of pack.maps.entries()) {
    validateMap(map, mapIndex, entities, tilesBySymbol, issues);
  }

  const scenarios = new Map(pack.scenarios.map((scenario) => [scenario.id, scenario]));
  for (const [scenarioIndex, scenario] of pack.scenarios.entries()) {
    const map = maps.get(scenario.mapId);
    const player = entities.get(scenario.playerDefinitionId);
    const targetTile = tiles.get(scenario.winCondition.tileId);

    if (!map) issues.push(unknownReference(`/scenarios/${scenarioIndex}/mapId`, "map", scenario.mapId));
    if (!player) {
      issues.push(unknownReference(`/scenarios/${scenarioIndex}/playerDefinitionId`, "entity", scenario.playerDefinitionId));
    } else if (player.kind !== "player") {
      issues.push({
        path: `/scenarios/${scenarioIndex}/playerDefinitionId`,
        message: `Entity "${player.id}" is ${player.kind}, not a player.`,
        value: player.id,
        suggestion: "Reference an entity whose kind is \"player\".",
      });
    }
    if (!targetTile) {
      issues.push(unknownReference(`/scenarios/${scenarioIndex}/winCondition/tileId`, "tile", scenario.winCondition.tileId));
    } else if (targetTile.blocks) {
      issues.push({
        path: `/scenarios/${scenarioIndex}/winCondition/tileId`,
        message: `Win-condition tile "${targetTile.id}" blocks movement.`,
        value: targetTile.id,
        suggestion: "Use a non-blocking tile that the player can reach.",
      });
    }

    if (map && targetTile && !targetTile.blocks) {
      const targetExists = map.tiles.some((row) => Array.from(row).some((symbol) => tilesBySymbol.get(symbol)?.id === targetTile.id));
      if (!targetExists) {
        issues.push({
          path: `/scenarios/${scenarioIndex}/winCondition/tileId`,
          message: `Map "${map.id}" does not contain tile "${targetTile.id}".`,
          value: targetTile.id,
          suggestion: "Place the target tile on the scenario map or choose a tile that is present.",
        });
      } else if (!canReachTile(map, targetTile.id, tilesBySymbol)) {
        issues.push({
          path: `/scenarios/${scenarioIndex}/winCondition/tileId`,
          message: `Tile "${targetTile.id}" is not reachable from the player start on map "${map.id}".`,
          value: targetTile.id,
          suggestion: "Open a walkable route from playerStart to at least one target tile.",
        });
      }
    }
  }

  if (!scenarios.has(pack.entryScenarioId)) {
    issues.push(unknownReference("/entryScenarioId", "scenario", pack.entryScenarioId));
  }
  return issues;
}

function validateMap(
  map: MapDefinition,
  mapIndex: number,
  entities: Map<string, EntityDefinition>,
  tilesBySymbol: Map<string, TileDefinition>,
  issues: ContentValidationIssue[],
): void {
  if (map.tiles.length !== map.height) {
    issues.push({
      path: `/maps/${mapIndex}/tiles`,
      message: `Map height is ${map.height}, but ${map.tiles.length} tile rows were provided.`,
      value: map.tiles.length,
      suggestion: `Provide exactly ${map.height} tile rows or update height.`,
    });
  }

  for (const [rowIndex, row] of map.tiles.entries()) {
    const symbols = Array.from(row);
    if (symbols.length !== map.width) {
      issues.push({
        path: `/maps/${mapIndex}/tiles/${rowIndex}`,
        message: `Map width is ${map.width}, but this row contains ${symbols.length} symbols.`,
        value: row,
        suggestion: `Use exactly ${map.width} tile symbols in every row or update width.`,
      });
    }
    for (const [columnIndex, symbol] of symbols.entries()) {
      if (!tilesBySymbol.has(symbol)) {
        issues.push({
          path: `/maps/${mapIndex}/tiles/${rowIndex}`,
          message: `Unknown tile symbol ${JSON.stringify(symbol)} at x=${columnIndex}.`,
          value: symbol,
          suggestion: "Add a tile definition for this symbol or replace it with a defined symbol.",
        });
      }
    }
  }

  validateWalkablePosition(map, map.playerStart, `/maps/${mapIndex}/playerStart`, tilesBySymbol, issues);
  const occupied = new Map<string, string>([[positionKey(map.playerStart), "playerStart"]]);
  for (const [placementIndex, placement] of map.placements.entries()) {
    const path = `/maps/${mapIndex}/placements/${placementIndex}`;
    const definition = entities.get(placement.definitionId);
    if (!definition) {
      issues.push(unknownReference(`${path}/definitionId`, "entity", placement.definitionId));
    } else if (definition.kind === "player") {
      issues.push({
        path: `${path}/definitionId`,
        message: "Player entities must be supplied by the scenario, not map placements.",
        value: definition.id,
        suggestion: "Remove this placement and reference the player from playerDefinitionId in the scenario.",
      });
    }
    validateWalkablePosition(map, placement, path, tilesBySymbol, issues);
    const key = positionKey(placement);
    const previous = occupied.get(key);
    if (previous) {
      issues.push({
        path,
        message: `This position overlaps ${previous}.`,
        value: { x: placement.x, y: placement.y },
        suggestion: "Move the placement to an unoccupied walkable tile.",
      });
    } else {
      occupied.set(key, `placement ${placementIndex}`);
    }
  }
}

function validateWalkablePosition(
  map: MapDefinition,
  position: Position,
  path: string,
  tilesBySymbol: Map<string, TileDefinition>,
  issues: ContentValidationIssue[],
): void {
  if (!isInsideMap(map, position)) {
    issues.push({
      path,
      message: `Position (${position.x}, ${position.y}) is outside map "${map.id}".`,
      value: position,
      suggestion: `Use x from 0-${map.width - 1} and y from 0-${map.height - 1}.`,
    });
    return;
  }
  const tile = tileAt(map, position, tilesBySymbol);
  if (tile?.blocks) {
    issues.push({
      path,
      message: `Position (${position.x}, ${position.y}) is on blocking tile "${tile.id}".`,
      value: position,
      suggestion: "Move it to a non-blocking tile.",
    });
  }
}

function canReachTile(map: MapDefinition, targetTileId: string, tilesBySymbol: Map<string, TileDefinition>): boolean {
  if (!isInsideMap(map, map.playerStart)) return false;
  const queue: Position[] = [{ ...map.playerStart }];
  const visited = new Set([positionKey(map.playerStart)]);
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    const currentTile = tileAt(map, current, tilesBySymbol);
    if (currentTile?.id === targetTileId) return true;
    for (const next of neighbors(current)) {
      const key = positionKey(next);
      if (visited.has(key) || !isInsideMap(map, next)) continue;
      const tile = tileAt(map, next, tilesBySymbol);
      if (!tile || tile.blocks) continue;
      visited.add(key);
      queue.push(next);
    }
  }
  return false;
}

function collectDuplicateIds(items: Array<{ id: string }>, path: string, issues: ContentValidationIssue[]): void {
  const firstIndex = new Map<string, number>();
  for (const [index, item] of items.entries()) {
    const previous = firstIndex.get(item.id);
    if (previous === undefined) {
      firstIndex.set(item.id, index);
      continue;
    }
    issues.push({
      path: `${path}/${index}/id`,
      message: `ID "${item.id}" duplicates ${path}/${previous}/id.`,
      value: item.id,
      suggestion: "Give every definition in this collection a unique stable ID.",
    });
  }
}

function unknownReference(path: string, kind: string, value: string): ContentValidationIssue {
  return {
    path,
    message: `Unknown ${kind} reference "${value}".`,
    value,
    suggestion: `Reference an existing ${kind} ID or add the missing definition.`,
  };
}

function tileAt(
  map: MapDefinition,
  position: Position,
  tilesBySymbol: Map<string, TileDefinition>,
): TileDefinition | undefined {
  return tilesBySymbol.get(Array.from(map.tiles[position.y] ?? "")[position.x]);
}

function isInsideMap(map: MapDefinition, position: Position): boolean {
  return position.x >= 0 && position.y >= 0 && position.x < map.width && position.y < map.height;
}

function neighbors(position: Position): Position[] {
  return [
    { x: position.x, y: position.y - 1 },
    { x: position.x, y: position.y + 1 },
    { x: position.x - 1, y: position.y },
    { x: position.x + 1, y: position.y },
  ];
}

function positionKey(position: Position): string {
  return `${position.x},${position.y}`;
}
