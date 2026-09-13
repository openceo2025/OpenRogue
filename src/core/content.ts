import { findContentProblems } from "./contentRules";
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
