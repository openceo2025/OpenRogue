import { itemEffects } from "./itemEffects";
import type { ContentCatalog } from "./content";
import type {
  Direction,
  EntityInstance,
  GameMessage,
  GameSnapshot,
  MapDefinition,
  Position,
  ScenarioDefinition,
  TileDefinition,
} from "./types";

const deltas: Record<Direction, Position> = {
  north: { x: 0, y: -1 },
  south: { x: 0, y: 1 },
  west: { x: -1, y: 0 },
  east: { x: 1, y: 0 },
};

export class GameEngine {
  private entities: EntityInstance[] = [];
  private readonly scenario: ScenarioDefinition;
  private map: MapDefinition;
  private messages: GameMessage[] = [];
  private nextMessageId = 1;
  private turn = 1;
  private status: GameSnapshot["status"] = "playing";

  constructor(
    private readonly catalog: ContentCatalog,
    scenarioId: string,
  ) {
    const scenario = catalog.scenarios.get(scenarioId);
    if (!scenario) throw new Error(`Unknown scenario ${scenarioId}`);
    this.scenario = scenario;
    const map = catalog.maps.get(scenario.mapId);
    if (!map) throw new Error(`Unknown map ${scenario.mapId}`);
    this.map = map;
    this.spawnFromMap();
    this.logMessage({
      text: `${scenario.name}: ${scenario.objective}`,
      speakerName: "Open Rogue",
      soundKey: "se.message",
    });
  }

  movePlayer(direction: Direction): void {
    if (this.status !== "playing") return;
    const player = this.player();
    const delta = deltas[direction];
    this.tryMove(player, { x: player.position.x + delta.x, y: player.position.y + delta.y });
    this.resolveItems();
    this.checkExit();
    if (this.status === "playing") this.enemyTurns();
    if (this.status === "playing") this.turn += 1;
  }

  snapshot(): GameSnapshot {
    return {
      scenarioName: this.scenario.name,
      objective: this.scenario.objective,
      map: this.map,
      tiles: [...this.catalog.tiles.values()],
      entities: this.entities.map((entity) => ({ ...entity, position: { ...entity.position }, stats: entity.stats && { ...entity.stats } })),
      player: this.player(),
      messages: this.messages.slice(-6),
      latestMessage: this.messages[this.messages.length - 1],
      turn: this.turn,
      status: this.status,
    };
  }

  private spawnFromMap(): void {
    const playerDefinition = this.catalog.entities.get(this.scenario.playerDefinitionId);
    if (!playerDefinition?.stats || playerDefinition.kind !== "player") {
      throw new Error(`Scenario ${this.scenario.id} must reference a player with stats.`);
    }
    this.entities = [this.instantiate(playerDefinition.id, this.map.playerStart)];
    for (const placement of this.map.placements) {
      this.entities.push(this.instantiate(placement.definitionId, { x: placement.x, y: placement.y }));
    }
  }

  private instantiate(definitionId: string, position: Position): EntityInstance {
    const definition = this.catalog.entities.get(definitionId);
    if (!definition) throw new Error(`Unknown entity ${definitionId}`);
    return {
      id: `${definition.id}-${this.entities.length}-${position.x}-${position.y}`,
      definitionId: definition.id,
      kind: definition.kind,
      name: definition.name,
      assetKey: definition.assetKey,
      portraitKey: definition.portraitKey,
      glyph: definition.glyph,
      position: { ...position },
      stats: definition.stats && { ...definition.stats },
      ai: definition.ai,
      itemEffectId: definition.itemEffectId,
      blocks: definition.blocks ?? definition.kind !== "item",
    };
  }

  private tryMove(entity: EntityInstance, target: Position): void {
    if (this.tileAt(target).blocks) return;
    const blocker = this.entities.find((other) => other.id !== entity.id && other.blocks && positionsEqual(other.position, target));
    if (blocker) {
      this.attack(entity, blocker);
      return;
    }
    entity.position = target;
  }

  private attack(attacker: EntityInstance, defender: EntityInstance): void {
    if (!attacker.stats || !defender.stats) return;
    const damage = Math.max(1, attacker.stats.attack - defender.stats.defense);
    defender.stats.hp -= damage;
    this.logMessage({
      text: `${attacker.name} hits ${defender.name} for ${damage} damage.`,
      speakerName: attacker.name,
      portraitKey: attacker.portraitKey,
      soundKey: attacker.kind === "player" ? "se.attack" : "se.hit",
    });
    if (defender.stats.hp <= 0) {
      defender.stats.hp = 0;
      this.logMessage({
        text: `${defender.name} falls.`,
        speakerName: defender.name,
        portraitKey: defender.portraitKey,
        soundKey: "se.defeat",
      });
      if (defender.kind === "player") {
        this.status = "lost";
        this.logMessage({
          text: "You collapsed in the dungeon. Press R to try the floor again.",
          speakerName: "Game Over",
          portraitKey: defender.portraitKey,
          soundKey: "se.gameover",
        });
        return;
      }
      this.entities = this.entities.filter((entity) => entity.id !== defender.id);
    }
  }

  private enemyTurns(): void {
    for (const enemy of this.entities.filter((entity) => entity.kind === "enemy")) {
      const player = this.player();
      const step = this.nextEnemyStep(enemy, player);
      this.tryMove(enemy, step);
      if (this.status !== "playing") return;
    }
  }

  private nextEnemyStep(enemy: EntityInstance, player: EntityInstance): Position {
    const dx = Math.sign(player.position.x - enemy.position.x);
    const dy = Math.sign(player.position.y - enemy.position.y);
    if (Math.abs(player.position.x - enemy.position.x) > Math.abs(player.position.y - enemy.position.y)) {
      return { x: enemy.position.x + dx, y: enemy.position.y };
    }
    return { x: enemy.position.x, y: enemy.position.y + dy };
  }

  private resolveItems(): void {
    const player = this.player();
    const item = this.entities.find((entity) => entity.kind === "item" && positionsEqual(entity.position, player.position));
    if (!item?.itemEffectId) return;
    const effect = itemEffects[item.itemEffectId];
    if (!effect) {
      this.logMessage({
        text: `${item.name} has no registered effect.`,
        speakerName: item.name,
        portraitKey: item.portraitKey,
        soundKey: "se.message",
      });
      return;
    }
    effect({
      player,
      item,
      removeItem: () => {
        this.entities = this.entities.filter((entity) => entity.id !== item.id);
      },
      log: (message, soundKey) =>
        this.logMessage({
          text: message,
          speakerName: item.name,
          portraitKey: item.portraitKey,
          soundKey,
        }),
    });
  }

  private checkExit(): void {
    if (this.tileAt(this.player().position).id === this.scenario.winCondition.tileId) {
      this.status = "won";
      this.logMessage({
        text: "You reached the exit.",
        speakerName: this.player().name,
        portraitKey: this.player().portraitKey,
        soundKey: "se.clear",
      });
    }
  }

  private tileAt(position: Position): TileDefinition {
    const char = this.tileCharAt(position);
    const tile = this.catalog.tilesBySymbol.get(char);
    if (!tile) throw new Error(`Missing tile definition for symbol ${JSON.stringify(char)}.`);
    return tile;
  }

  private tileCharAt(position: Position): string {
    if (position.x < 0 || position.y < 0 || position.x >= this.map.width || position.y >= this.map.height) {
      const blockingTile = this.catalog.pack.tiles.find((tile) => tile.blocks);
      if (!blockingTile) throw new Error("Content pack must define a blocking boundary tile.");
      return blockingTile.symbol;
    }
    return Array.from(this.map.tiles[position.y])[position.x];
  }

  private player(): EntityInstance {
    const player = this.entities.find((entity) => entity.kind === "player");
    if (!player) throw new Error("Player is missing.");
    return player;
  }

  private logMessage(message: Omit<GameMessage, "id">): void {
    this.messages.push({ id: this.nextMessageId, ...message });
    this.nextMessageId += 1;
  }
}

function positionsEqual(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y;
}
