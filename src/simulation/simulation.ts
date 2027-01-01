import { updateAi } from './ai';
import { resetCombatBudget, updateCombat } from './combat';
import { releasePendingRefunds } from './progression';
import { issueCommand } from './commands';
import {
  updateBuildQueue,
  updateConstruction,
  updateHarvest,
  updateProduction,
  updateRepairs,
} from './economy';
import {
  applyLocalSeparation,
  resetMovementBudget,
  updateGates,
  updateMovement,
} from './movement';
import type { RulesRegistry } from './rules';
import { checkMatchEnd, createInitialState, getMatchSummary } from './state';
import type {
  CommandResult,
  GameCommand,
  GameEvent,
  GameState,
  GameView,
  MatchSummary,
  SimulationMap,
  SkirmishConfig,
} from './types';
import { filterGameEvents, getGameView, recomputeVisibility } from './visibility';

export class Simulation {
  readonly state: GameState;
  readonly registry: RulesRegistry;
  private readonly pendingEvents = new Map<number, GameEvent[]>();

  constructor(config: SkirmishConfig, map: SimulationMap, registry: RulesRegistry) {
    this.registry = registry;
    this.state = createInitialState(config, map, registry);
    recomputeVisibility(this.state, registry, true);
    for (const player of this.state.players) this.pendingEvents.set(player.id, []);
  }

  issue(command: GameCommand): CommandResult {
    return issueCommand(this.state, this.registry, command);
  }

  tick(): GameEvent[] {
    const state = this.state;
    if (state.status !== 'playing') return [];
    state.events = [];
    for (const unit of state.units) {
      unit.previousX = unit.x;
      unit.previousY = unit.y;
    }
    resetMovementBudget(state);
    resetCombatBudget(state);

    updateAi(state, this.registry);
    updateBuildQueue(state, this.registry);
    updateConstruction(state, this.registry);
    updateProduction(state, this.registry);
    updateGates(state, this.registry);
    updateHarvest(state, this.registry);
    updateMovement(state, this.registry);
    applyLocalSeparation(state);
    updateCombat(state, this.registry);
    updateRepairs(state, this.registry);
    for (const player of state.players) releasePendingRefunds(state, this.registry, player.id);
    recomputeVisibility(state, this.registry);
    checkMatchEnd(state);
    state.tick += 1;

    for (const player of state.players) {
      const queue = this.pendingEvents.get(player.id) ?? [];
      queue.push(...filterGameEvents(state, player, state.events));
      if (queue.length > 1000) queue.splice(0, queue.length - 1000);
      this.pendingEvents.set(player.id, queue);
    }
    return state.events;
  }

  advance(ticks: number): void {
    for (let index = 0; index < ticks && this.state.status === 'playing'; index += 1) this.tick();
  }

  getView(playerId = 0): GameView {
    return getGameView(this.state, playerId);
  }

  consumeEvents(playerId = 0): GameEvent[] {
    const queue = this.pendingEvents.get(playerId) ?? [];
    this.pendingEvents.set(playerId, []);
    return queue;
  }

  getMatchSummary(): MatchSummary {
    return getMatchSummary(this.state, this.registry.balance.ticksPerSecond);
  }
}

export interface ScheduledCommand {
  tick: number;
  command: GameCommand;
}

export interface ReplayResult {
  state: GameState;
  rejections: Array<{ tick: number; command: GameCommand; reason: string }>;
}

export function runHeadless(
  config: SkirmishConfig,
  map: SimulationMap,
  registry: RulesRegistry,
  schedule: ScheduledCommand[] = [],
  maximumTicks = 20 * 60 * 30,
): ReplayResult {
  const simulation = new Simulation(config, map, registry);
  const ordered = schedule
    .map((entry, index) => ({ ...entry, index }))
    .sort((a, b) => a.tick - b.tick || a.index - b.index);
  const rejections: ReplayResult['rejections'] = [];
  let commandIndex = 0;
  while (simulation.state.status === 'playing' && simulation.state.tick < maximumTicks) {
    while (commandIndex < ordered.length && ordered[commandIndex].tick === simulation.state.tick) {
      const entry = ordered[commandIndex];
      const result = simulation.issue(entry.command);
      if (!result.ok) rejections.push({ tick: entry.tick, command: entry.command, reason: result.reason ?? 'Command rejected.' });
      commandIndex += 1;
    }
    simulation.tick();
  }
  return { state: simulation.state, rejections };
}
