import { DEFAULT_GAME_SEED, type RandomState } from "./gameProtocol";

export interface RandomDraw {
  state: RandomState;
  raw: number;
  value: number;
}

export function createRandomState(seed = DEFAULT_GAME_SEED): RandomState {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error(`Game seed must be an integer from 0 to 4294967295. Received ${String(seed)}.`);
  }
  const normalizedSeed = seed === 0 ? DEFAULT_GAME_SEED : seed >>> 0;
  return { seed: seed >>> 0, state: normalizedSeed, draws: 0 };
}

/**
 * A seed for a separate stream of random numbers, mixed from a run seed and a salt such as a floor number,
 * so that what the stream decides depends on nothing else.
 */
export function deriveSeed(seed: number, salt: number): number {
  let hash = (seed ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}

export function drawRandomInt(random: RandomState, range: number): RandomDraw {
  if (!Number.isInteger(range) || range <= 0) {
    throw new Error(`Random range must be a positive integer. Received ${String(range)}.`);
  }
  let next = random.state >>> 0;
  next ^= next << 13;
  next ^= next >>> 17;
  next ^= next << 5;
  const raw = next >>> 0;
  return {
    raw,
    value: raw % range,
    state: {
      seed: random.seed,
      state: raw,
      draws: random.draws + 1,
    },
  };
}
