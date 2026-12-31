import { findContentProblems, mapTileIds, scenarioPlayabilityProblems } from "./contentRules";
import type { ContentPack, EntityDefinition, MapDefinition, ScenarioDefinition, TileDefinition } from "./types";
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
  readonly maps = new Map<string, MapDefinition>();
  readonly scenarios = new Map<string, ScenarioDefinition>();

  constructor(readonly pack: ContentPack) {
    const problems = findContentProblems(pack);
    if (problems.length > 0) throw new ContentIntegrityError(problems);
    for (const entity of pack.entities) this.entities.set(entity.id, entity);
    for (const tile of pack.tiles) this.tiles.set(tile.id, tile);
    for (const map of pack.maps) this.maps.set(map.id, map);
    for (const scenario of pack.scenarios) this.scenarios.set(scenario.id, scenario);
  }

  /** Problems that would stop a scenario, its player, and the maps its floors use from being played. */
  playabilityProblems(scenarioId: string): string[] {
    const scenario = this.scenarios.get(scenarioId);
    if (!scenario) return [`Scenario ${scenarioId} does not exist.`];
    return scenarioPlayabilityProblems(scenario, {
      tile: (id) => this.tiles.get(id),
      map: (id) => this.maps.get(id),
      entity: (id) => this.entities.get(id),
    });
  }

  /**
   * Art keys a scenario can show: every tile of its maps, its player and starting equipment, and
   * every enemy and item its floors can place, including items enemies leave behind.
   */
  sceneArtKeys(scenarioId: string): string[] {
    const scenario = this.scenarios.get(scenarioId);
    if (!scenario) return [];
    const tileIds = new Set([scenario.goalTileId]);
    const entityIds = new Set([scenario.playerDefinitionId]);
    for (const floor of scenario.floors) {
      for (const mark of floor.features ?? []) tileIds.add(mark.tileId);
      for (const scene of Object.values(floor.dialogues ?? {})) for (const line of scene) for (const {gift} of line.answers) {
        if (gift?.kind === "item") entityIds.add("item-" + String(gift.amount).padStart(3, "0"));
      }
      const map = this.maps.get(floor.mapId);
      if (map) {
        for (const tileId of mapTileIds(map)) tileIds.add(tileId);
        if (map.kind === "fixed") for (const placement of map.placements) entityIds.add(placement.definitionId);
      }
      for (const entry of [...floor.enemySpawns, ...floor.itemSpawns]) entityIds.add(entry.definitionId);
    }
    for (const id of [...entityIds]) {
      const entity = this.entities.get(id);
      for (const related of [entity?.weaponId, entity?.armorId, entity?.drop?.itemId]) if (related) entityIds.add(related);
    }
    const keys = new Set<string>();
    for (const tileId of tileIds) {
      const tile = this.tiles.get(tileId);
      if (tile) keys.add(tile.artKey);
    }
    for (const id of entityIds) {
      const entity = this.entities.get(id);
      if (entity) keys.add(entity.artKey);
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
