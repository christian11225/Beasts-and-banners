/**
 * Central balance constants for Beasts & Banners.
 *
 * Every tunable game-wide value lives here so playtests can adjust balance in
 * one place. Unit/building specific values live in `units.ts` and
 * `buildings.ts`; faction modifiers live in `factions.ts`.
 */

import type { ArmorClass, DamageType } from './types';

export const BALANCE = {
  /** Simulation ticks per second. All tick values in game data use this rate. */
  ticksPerSecond: 20,

  /** Standard starting gold per player. */
  startingGold: 700,

  /** Starting forces: one Keep (building), one basic company and one scout. */
  startingForces: {
    basicCompanies: 1,
    scouts: 1,
  },

  /** Base combat population per player. Active Houses raise it up to the max. */
  populationCap: 10,
  maxPopulationCap: 30,
  housingPopulationBonus: 5,

  /** Liquid gold capacity before overflow moves into active storage buildings. */
  liquidGoldCapacity: 1500,
  storageCapacityPerBuilding: 1500,

  /** Visible soldiers in every regular infantry/ranged/cavalry company order. */
  companySize: 10,

  /** Refund rates when cancelling a production order. */
  refundRates: {
    /** Order has not started yet: full refund. */
    notStarted: 1,
    /** Order is in progress: 75% refund. */
    inProgress: 0.75,
  },

  /** Repair rules. Faction bonuses modify speed only, never the gold price. */
  repair: {
    /** Gold paid per restored hit point (identical for all factions). */
    goldPerHp: 0.25,
    /** Base repair speed in hit points per tick. */
    baseHpPerTick: 4,
  },

  /** Gold Cart economy. Identical for all three faction cart variants. */
  goldCart: {
    /** Price of a replacement cart (the first cart comes with a Gold Yard). */
    replacementPrice: 200,
    /** Free carts included when a Gold Yard completes. */
    includedWithGoldYard: 1,
    /** Gold carried per trip. Smaller loads make expansion and raiding matter. */
    cargoCapacity: 75,
    /** Ticks spent harvesting at a vein per trip. */
    harvestTicks: 100,
    /** Ticks spent unloading at a Gold Yard per trip. */
    unloadTicks: 40,
  },

  /** Fixed queue limits; reservations are checked across every queue. */
  queueLimits: {
    sharedBuildOrders: 5,
    productionOrdersPerBuilding: 5,
  },

  /**
   * Playtest target for a Normal match length in minutes.
   * This is a design target, not a timer that ends the match.
   */
  matchTargetMinutes: {
    min: 15,
    max: 25,
  },

  /**
   * Central damage matrix: multiplier applied when a damage type hits an
   * armor class. Weapon `bonusVs` multipliers and defender
   * `incomingDamageMultipliers` are applied on top of this matrix.
   */
  damageTypeVsArmor: {
    melee: { unarmored: 1, light: 1, heavy: 0.85, structure: 0.5 },
    piercing: { unarmored: 1, light: 1, heavy: 1.25, structure: 0.75 },
    ranged: { unarmored: 1.15, light: 1, heavy: 0.7, structure: 0.4 },
    siege: { unarmored: 1, light: 1, heavy: 1, structure: 1.5 },
  },

  /**
   * Extra multiplier applied to a weapon's wall/gate bonus when the attacker
   * is NOT a siege unit (no 'siege' tag). Regular companies barely scratch
   * fortifications; only siege engines demolish them quickly. The adapter
   * folds this into the mapped weapon's damageVs entries.
   */
  nonSiegeVsPassage: { wall: 0.15, gate: 0.35 },
} as const;

/**
 * AI-only pacing limits. These do not change unit stats, resources or vision:
 * every difficulty plays by the same rules, but Easy deliberately keeps a
 * small defensive force and Normal/Hard cannot endlessly queue an army.
 */
export const AI_BALANCE = {
  thinkTicks: { easy: 90, normal: 35, hard: 25 },
  productionTicks: { easy: 360, normal: 200, hard: 180 },
  initialProductionTicks: { easy: 600, normal: 240, hard: 180 },
  attackTicks: { easy: 1800, normal: 600, hard: 480 },
  initialAttackTicks: { easy: 1800, normal: 450, hard: 300 },
  armyThreshold: { easy: 2, normal: 3, hard: 3 },
  populationCap: { easy: 8, normal: 14, hard: 16 },
  maxQueuedOrders: { easy: 1, normal: 2, hard: 3 },
  attackGroupSize: { easy: 1, normal: 6, hard: 7 },
  easy: {
    raidRangeTiles: 14,
    defenseLeashTiles: 8,
  },
  /** Defensive wall ring around the home anchor: base radius per difficulty. */
  wallRadius: { easy: 4, normal: 5, hard: 6 },
  /** Upper bounds for the ring search so a walled village stays affordable. */
  wallMaxRadius: 8,
  wallMaxShift: 4,
  wallCooldownTicks: { easy: 1200, normal: 900, hard: 700 },
} as const;

export type BalanceConfig = typeof BALANCE;

/**
 * Returns the central damage-matrix multiplier for a damage type hitting an
 * armor class. Always a positive finite number.
 */
export function getDamageTypeMultiplier(damageType: DamageType, armorClass: ArmorClass): number {
  return BALANCE.damageTypeVsArmor[damageType][armorClass];
}

/**
 * Returns the gold cost to repair the given amount of hit points.
 * Identical for all factions; faction bonuses only change repair speed.
 */
export function getRepairGoldCost(hitPoints: number): number {
  return hitPoints * BALANCE.repair.goldPerHp;
}
