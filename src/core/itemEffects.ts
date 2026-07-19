import type { GameStat } from "./gameProtocol";

export interface ItemEffectContext {
  readStat: (stat: GameStat) => number | undefined;
  writeStat: (stat: GameStat, value: number) => void;
  removeItem: () => void;
  log: (message: string, soundKey?: string) => void;
}

export type ItemEffect = (context: ItemEffectContext) => void;

export const itemEffects: Record<string, ItemEffect> = {
  "heal-small": ({ readStat, writeStat, removeItem, log }) => {
    const hp = readStat("hp");
    const maxHp = readStat("maxHp");
    if (hp === undefined || maxHp === undefined) return;
    const nextHp = Math.min(maxHp, hp + 4);
    writeStat("hp", nextHp);
    log(`Used a herb and recovered ${nextHp - hp} HP.`, "se.item");
    removeItem();
  },
  "sharpen-blade": ({ readStat, writeStat, removeItem, log }) => {
    const attack = readStat("attack");
    if (attack === undefined) return;
    writeStat("attack", attack + 1);
    log("The whetstone raises attack by 1.", "se.item");
    removeItem();
  },
};
