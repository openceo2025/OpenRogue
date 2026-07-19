import type { ContentPack, EntityDefinition, MapDefinition, ScenarioDefinition, TileDefinition } from "./types";

export class ContentCatalog {
  readonly entities = new Map<string, EntityDefinition>();
  readonly tiles = new Map<string, TileDefinition>();
  readonly maps = new Map<string, MapDefinition>();
  readonly scenarios = new Map<string, ScenarioDefinition>();

  constructor(readonly pack: ContentPack) {
    for (const entity of pack.entities) this.entities.set(entity.id, entity);
    for (const tile of pack.tiles) this.tiles.set(tile.id, tile);
    for (const map of pack.maps) this.maps.set(map.id, map);
    for (const scenario of pack.scenarios) this.scenarios.set(scenario.id, scenario);
    this.validate();
  }

  validate(): void {
    for (const map of this.maps.values()) {
      if (map.tiles.length !== map.height) throw new Error(`Map ${map.id} height does not match tile rows.`);
      for (const row of map.tiles) {
        if (row.length !== map.width) throw new Error(`Map ${map.id} width does not match tile rows.`);
      }
      for (const placement of map.placements) {
        if (!this.entities.has(placement.definitionId)) {
          throw new Error(`Map ${map.id} references unknown entity ${placement.definitionId}.`);
        }
      }
    }
    for (const scenario of this.scenarios.values()) {
      if (!this.maps.has(scenario.mapId)) throw new Error(`Scenario ${scenario.id} references unknown map.`);
    }
  }
}

export async function loadContentPack(url: string): Promise<ContentCatalog> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load content pack: ${response.status}`);
  return new ContentCatalog((await response.json()) as ContentPack);
}
