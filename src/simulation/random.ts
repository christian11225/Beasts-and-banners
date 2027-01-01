import type { GameState } from './types';

/** Deterministic 32-bit LCG. Only simulation code may advance this generator. */
export function nextRandom(state: Pick<GameState, 'rngState'>): number {
  state.rngState = (Math.imul(state.rngState, 1_664_525) + 1_013_904_223) >>> 0;
  return state.rngState;
}

export function randomFloat(state: Pick<GameState, 'rngState'>): number {
  return nextRandom(state) / 0x1_0000_0000;
}

export function randomInt(state: Pick<GameState, 'rngState'>, minimum: number, maximumExclusive: number): number {
  if (maximumExclusive <= minimum) return minimum;
  return minimum + Math.floor(randomFloat(state) * (maximumExclusive - minimum));
}

export function normalizeSeed(seed: number): number {
  const normalized = seed >>> 0;
  return normalized === 0 ? 0x6d2b79f5 : normalized;
}

export function hashString(value: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return hash >>> 0;
}
