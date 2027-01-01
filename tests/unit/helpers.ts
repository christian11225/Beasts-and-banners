import type { BalanceRules, BuildingRules, FactionRules, RulesRegistry, UnitRules } from '../../src/simulation/rules';
import { Simulation } from '../../src/simulation/simulation';
import type { FactionId, SimulationMap, SkirmishConfig } from '../../src/simulation/types';

export const testBalance: BalanceRules = {
  ticksPerSecond: 20,
  startGold: 700,
  armyLimit: 10,
  maxArmyLimit: 30,
  liquidGoldCapacity: 1500,
  cartCapacity: 50,
  cartLoadTicks: 2,
  cartUnloadTicks: 2,
  replacementCartCost: 100,
  startedRefundRatio: 0.75,
  repairGoldPerHealth: 1,
  repairHealthPerTick: 2,
  maxBuildQueue: 5,
  maxProductionQueue: 5,
};

const weapon = (overrides: Partial<UnitRules['weapon']> = {}): NonNullable<UnitRules['weapon']> => ({
  range: 0.9,
  damage: 10,
  attackTicks: 5,
  targets: ['unit'],
  kind: 'melee',
  ...overrides,
});

const unit = (overrides: Partial<UnitRules> & Pick<UnitRules, 'id' | 'name' | 'faction' | 'role' | 'cost' | 'producer'>): UnitRules => ({
  description: `${overrides.name} test unit`,
  counter: 'Test counter',
  buildTicks: 10,
  maxHealth: 100,
  speed: 2,
  sight: 6,
  radius: 0.35,
  armor: 'light',
  population: 1,
  members: 10,
  ...overrides,
});

export const testUnits: UnitRules[] = [
  unit({ id: 'shieldguard', name: 'Shieldguard', faction: 'humans', role: 'infantry', cost: 130, producer: 'barracks', armor: 'armored', weapon: weapon() }),
  unit({ id: 'royal-pikemen', name: 'Royal Pikemen', faction: 'humans', role: 'infantry', cost: 120, producer: 'barracks', weapon: weapon({ damageVs: { cavalry: 2, beast: 2 } }) }),
  unit({ id: 'crossbow', name: 'Crossbow Company', faction: 'humans', role: 'ranged', cost: 150, producer: 'barracks', weapon: weapon({ range: 4, kind: 'bolt', targets: ['unit', 'building'] }) }),
  unit({ id: 'iron-knights', name: 'Iron Knights', faction: 'humans', role: 'cavalry', cost: 260, producer: 'heavy', armor: 'cavalry', requires: 'barracks', weapon: weapon({ damage: 16 }) }),
  unit({ id: 'scout-rider', name: 'Scout Rider', faction: 'humans', role: 'scout', cost: 70, producer: 'barracks', members: 1, maxHealth: 40, speed: 4, sight: 8, weapon: weapon({ damage: 2, storageRaidAmount: 45 }) }),
  unit({ id: 'siege-ram', name: 'Siege Ram', faction: 'humans', role: 'siege', cost: 210, producer: 'siegeWorkshop', members: 1, armor: 'siege', requires: 'barracks', weapon: weapon({ damage: 50, attackTicks: 20, targets: ['wall', 'gate'], kind: 'siege' }) }),
  unit({ id: 'field-trebuchet', name: 'Field Trebuchet', faction: 'humans', role: 'siege', cost: 320, producer: 'siegeWorkshop', members: 1, armor: 'siege', requires: 'barracks', weapon: weapon({ range: 8, minimumRange: 2, damage: 40, attackTicks: 40, targets: ['unit', 'building', 'wall', 'gate'], kind: 'siege', setupTicks: 3 }) }),
  unit({ id: 'gold-cart', name: 'Gold Cart', faction: 'shared', role: 'economy', cost: 100, producer: 'goldYard', members: 1, population: 0, maxHealth: 60, canHarvest: true }),
  unit({ id: 'axe-mob', name: 'Axe Mob', faction: 'orcs', role: 'infantry', cost: 105, producer: 'barracks', weapon: weapon() }),
  unit({ id: 'wolf-scout', name: 'Wolf Scout', faction: 'orcs', role: 'scout', cost: 65, producer: 'barracks', members: 1, weapon: weapon({ damage: 2, storageRaidAmount: 60 }) }),
  unit({ id: 'grove-blades', name: 'Grove Blades', faction: 'elves', role: 'infantry', cost: 115, producer: 'barracks', weapon: weapon() }),
  unit({ id: 'glade-scout', name: 'Glade Scout', faction: 'elves', role: 'scout', cost: 75, producer: 'barracks', members: 1, weapon: weapon({ damage: 2, storageRaidAmount: 40 }) }),
  unit({ id: 'spoils-cart', name: 'Spoils Cart', faction: 'orcs', role: 'economy', cost: 100, producer: 'goldYard', members: 1, population: 0, maxHealth: 60, canHarvest: true }),
  unit({ id: 'gold-wain', name: 'Gold Wain', faction: 'elves', role: 'economy', cost: 100, producer: 'goldYard', members: 1, population: 0, maxHealth: 60, canHarvest: true }),
];

const building = (overrides: Partial<BuildingRules> & Pick<BuildingRules, 'id' | 'name' | 'faction' | 'role' | 'cost'>): BuildingRules => ({
  description: `${overrides.name} test building`,
  buildTicks: 5,
  maxHealth: 500,
  sight: 7,
  buildRadius: 0,
  ignoresBuildRange: false,
  width: 3,
  height: 3,
  blocksMovement: true,
  includedHarvesters: 0,
  populationBonus: 0,
  storageCapacity: 0,
  ...overrides,
});

export const testBuildings: BuildingRules[] = [
  building({ id: 'keep', name: 'Keep', faction: 'humans', role: 'keep', cost: 0, buildTicks: 0, maxHealth: 1200, sight: 8, buildRadius: 8 }),
  building({ id: 'gold-yard', name: 'Gold Yard', faction: 'humans', role: 'goldYard', cost: 250 }),
  building({ id: 'barracks', name: 'Barracks', faction: 'humans', role: 'barracks', cost: 180, requiresRoles: ['keep'] }),
  building({ id: 'barracks-even', name: 'Even Barracks', faction: 'humans', role: 'barracks', cost: 180, width: 2, height: 2 }),
  building({ id: 'stables', name: 'Royal Stables', faction: 'humans', role: 'heavy', cost: 300, requires: 'barracks' }),
  building({ id: 'siege-workshop', name: 'Siege Workshop', faction: 'humans', role: 'siegeWorkshop', cost: 320, requires: 'barracks' }),
  building({ id: 'outpost', name: 'Base Camp', faction: 'humans', role: 'outpost', cost: 300, width: 1, height: 1, buildRadius: 8, ignoresBuildRange: true }),
  building({ id: 'house', name: 'House', faction: 'humans', role: 'housing', cost: 100, width: 2, height: 2, populationBonus: 5 }),
  building({ id: 'treasury', name: 'Treasury', faction: 'humans', role: 'storage', cost: 225, width: 3, height: 2, storageCapacity: 1500, requires: 'goldYard' }),
  building({ id: 'bone-hut', name: 'Bone Hut', faction: 'orcs', role: 'housing', cost: 100, width: 2, height: 2, populationBonus: 5 }),
  building({ id: 'spoils-hoard', name: 'Spoils Hoard', faction: 'orcs', role: 'storage', cost: 225, width: 3, height: 2, storageCapacity: 1500, requires: 'goldYard' }),
  building({ id: 'grove-home', name: 'Grove Home', faction: 'elves', role: 'housing', cost: 100, width: 2, height: 2, populationBonus: 5 }),
  building({ id: 'gold-vault', name: 'Gold Vault', faction: 'elves', role: 'storage', cost: 225, width: 3, height: 2, storageCapacity: 1500, requires: 'goldYard' }),
  building({ id: 'arrow-tower', name: 'Arrow Tower', faction: 'humans', role: 'lightTower', cost: 150, width: 1, height: 1, weapon: weapon({ range: 5, damage: 5, kind: 'arrow' }) }),
  building({ id: 'bolt-tower', name: 'Bolt Tower', faction: 'humans', role: 'heavyTower', cost: 280, width: 1, height: 1, requires: 'siegeWorkshop', weapon: weapon({ range: 7, damage: 20, attackTicks: 30, kind: 'bolt' }) }),
  building({ id: 'stone-wall', name: 'Stone Wall', faction: 'humans', role: 'wall', cost: 20, width: 1, height: 1, maxHealth: 300 }),
  building({ id: 'stone-gate', name: 'Stone Gate', faction: 'humans', role: 'gate', cost: 100, width: 1, height: 1, maxHealth: 400 }),
  building({ id: 'warhold', name: 'Warhold', faction: 'orcs', role: 'keep', cost: 0, buildTicks: 0, maxHealth: 1200, sight: 8, buildRadius: 8 }),
  building({ id: 'orc-yard', name: 'Spoils Yard', faction: 'orcs', role: 'goldYard', cost: 250 }),
  building({ id: 'war-camp', name: 'War Camp', faction: 'orcs', role: 'barracks', cost: 180 }),
  building({ id: 'highgrove', name: 'Highgrove', faction: 'elves', role: 'keep', cost: 0, buildTicks: 0, maxHealth: 1200, sight: 8, buildRadius: 8 }),
  building({ id: 'elf-yard', name: 'Gold Exchange', faction: 'elves', role: 'goldYard', cost: 250 }),
  building({ id: 'warden-hall', name: 'Warden Hall', faction: 'elves', role: 'barracks', cost: 180 }),
];

const factions: FactionRules[] = [
  { id: 'humans', name: 'The Ironbound Crown', description: 'Human test faction', bonus: 'Repair bonus', color: '#4f8ec9', emblem: 'C', repairSpeedMultiplier: { lightTower: 1.25, heavyTower: 1.25, gate: 1.25 } },
  { id: 'orcs', name: 'The Ashvein Clans', description: 'Orc test faction', bonus: 'Training bonus', color: '#c85f55', emblem: 'A', trainingTicksMultiplier: { 'axe-mob': 0.85, 'wolf-scout': 0.85 } },
  { id: 'elves', name: 'The Thornveil Enclave', description: 'Elf test faction', bonus: 'Vision bonus', color: '#65a30d', emblem: 'T', sightMultiplier: { 'glade-scout': 1.2 } },
];

export function createTestRegistry(): RulesRegistry {
  return {
    balance: { ...testBalance },
    getUnit: (id) => testUnits.find((unit) => unit.id === id),
    getBuilding: (id) => testBuildings.find((building) => building.id === id),
    getFaction: (id) => {
      const faction = factions.find((candidate) => candidate.id === id);
      if (!faction) throw new Error(`Unknown test faction ${id}`);
      return faction;
    },
    unitsForFaction: (faction) => testUnits.filter((unit) => unit.faction === faction || unit.faction === 'shared'),
    buildingsForFaction: (faction) => testBuildings.filter((building) => building.faction === faction || building.faction === 'shared'),
  };
}

export function createTestMap(): SimulationMap {
  const width = 16;
  const height = 16;
  return {
    id: 'test-map',
    name: 'Test Map',
    size: 'small',
    width,
    height,
    description: 'Open test ground',
    terrain: Array.from({ length: width * height }, () => 'grass' as const),
    starts: [
      { id: 'west', name: 'West', x: 3, y: 8 },
      { id: 'east', name: 'East', x: 12, y: 8 },
    ],
    goldVeins: [
      { id: 9001, x: 5, y: 5, amount: 500, maxAmount: 500 },
      { id: 9002, x: 10, y: 11, amount: 500, maxAmount: 500 },
    ],
  };
}

export function createTestConfig(overrides: Partial<SkirmishConfig> = {}): SkirmishConfig {
  return {
    mapId: 'test-map',
    seed: 12345,
    players: [
      { slot: 0, faction: 'humans', team: 0, control: 'human', difficulty: 'normal', startPositionId: 'west', name: 'Human' },
      { slot: 1, faction: 'humans', team: 1, control: 'ai', difficulty: 'normal', startPositionId: 'east', name: 'AI' },
    ],
    ...overrides,
  };
}

export function createTestSimulation(disableAi = true): Simulation {
  const simulation = new Simulation(createTestConfig(), createTestMap(), createTestRegistry());
  if (disableAi) {
    for (const player of simulation.state.players) {
      if (player.control === 'ai') player.ai.nextThinkTick = Number.MAX_SAFE_INTEGER;
    }
  }
  return simulation;
}

export function factionKeep(faction: FactionId): string {
  return faction === 'humans' ? 'keep' : faction === 'orcs' ? 'warhold' : 'highgrove';
}
