import type { EntityInstance } from "./types";

export interface ItemEffectContext {
  player: EntityInstance;
  item: EntityInstance;
  removeItem: () => void;
  log: (message: string, soundKey?: string) => void;
}

export type ItemEffect = (context: ItemEffectContext) => void;

export const itemEffects: Record<string, ItemEffect> = {
  "heal-small": ({ player, removeItem, log }) => {
    if (!player.stats) return;
    const before = player.stats.hp;
    player.stats.hp = Math.min(player.stats.maxHp, player.stats.hp + 4);
    log(`Used a herb and recovered ${player.stats.hp - before} HP.`, "se.item");
    removeItem();
  },
  "sharpen-blade": ({ player, removeItem, log }) => {
    if (!player.stats) return;
    player.stats.attack += 1;
    log("The whetstone raises attack by 1.", "se.item");
    removeItem();
  },
};
