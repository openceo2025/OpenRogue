import { findContentProblems, scenarioPlayabilityProblems } from "./contentRules";
import type {
  BoardDefinition,
  ContentPack,
  EntityDefinition,
  MapDefinition,
  ScenarioDefinition,
  TileDefinition,
} from "./types";
import { resolveWorkbooks, type WorkbookReport, type WorkbookSource } from "./workbook/resolve";

export class ContentIntegrityError extends Error {
  constructor(readonly problems: string[]) {
    super(`Game content is inconsistent:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    this.name = "ContentIntegrityError";
  }
}

export class ContentCatalog {
  readonly entities = new Map<string, EntityDefinition>();
  readonly tiles = new Map<string, TileDefinition>();
  readonly boards = new Map<string, BoardDefinition>();
  readonly maps = new Map<string, MapDefinition>();
  readonly scenarios = new Map<string, ScenarioDefinition>();

  constructor(readonly pack: ContentPack) {
    const problems = findContentProblems(pack);
    if (problems.length > 0) throw new ContentIntegrityError(problems);
    for (const entity of pack.entities) this.entities.set(entity.id, entity);
    for (const tile of pack.tiles) this.tiles.set(tile.id, tile);
    for (const board of pack.boards) this.boards.set(board.id, board);
    for (const map of pack.maps) this.maps.set(map.id, map);
    for (const scenario of pack.scenarios) this.scenarios.set(scenario.id, scenario);
  }

  /** Problems that would stop a scenario, and the map it is played on, from being played. */
  playabilityProblems(scenarioId: string): string[] {
    const scenario = this.scenarios.get(scenarioId);
    if (!scenario) return [`Scenario ${scenarioId} does not exist.`];
    return scenarioPlayabilityProblems(scenario, { tile: (id) => this.tiles.get(id), map: (id) => this.maps.get(id) });
  }

  /** Image keys the play surface needs for a scenario: its map tiles and every entity it can place. */
  sceneImageKeys(scenarioId: string): string[] {
    const scenario = this.scenarios.get(scenarioId);
    const map = scenario && this.maps.get(scenario.mapId);
    if (!scenario || !map) return [];
    const entityIds = new Set([
      scenario.playerDefinitionId,
      ...map.placements.map((placement) => placement.definitionId),
      ...scenario.spawns.flatMap((spawn) => this.boards.get(spawn.boardId)?.entries.map((entry) => entry.definitionId) ?? []),
    ]);
    const keys = new Set<string>();
    for (const tileId of new Set(map.cells.flat())) {
      const tile = this.tiles.get(tileId);
      if (tile) keys.add(tile.assetKey);
    }
    for (const id of entityIds) {
      const entity = this.entities.get(id);
      if (entity) keys.add(entity.assetKey);
    }
    return [...keys].sort();
  }
}

export interface LoadedGameContent {
  catalog: ContentCatalog;
  report: WorkbookReport;
}

/** Loads game content from the default workbook and an optional override workbook. */
export function loadGameContent(defaults: WorkbookSource, override?: WorkbookSource): LoadedGameContent {
  const { pack, report } = resolveWorkbooks(defaults, override);
  return { catalog: new ContentCatalog(pack), report };
}
