import { BUILDINGS, UNITS, getBuildingTooltip, getUnitTooltip } from '../game-data/index';
import type { BuildingId, UnitId } from '../game-data/types';
import { buildBlockReason, productionBlockReason, validatePlacement } from '../simulation/economy';
import { getArmyLimit, getFreeGoldCapacity, getLiquidGold, getRefundReserve, getStoredGold, getTotalGoldCapacity } from '../simulation/progression';
import type { RulesRegistry } from '../simulation/rules';
import { Simulation } from '../simulation/simulation';
import type { CommandResult, GameCommand, GameEvent, GameView, Point, SimulationMap, SkirmishConfig } from '../simulation/types';
import { GameRenderer, type PlacementPreview } from '../rendering/renderer';
import { SoundManager } from './audio';
import { drawMinimap, minimapToTile } from './minimap';

declare global {
  interface Window {
    /** Development-only deterministic test hook; removed from production builds. */
    __BEASTS_DEV__?: { session: GameSession };
  }
}

interface GameSessionCallbacks {
  onExit(): void;
  onRematch(config: SkirmishConfig): void;
}

interface ViewSettings {
  volume: number;
  reduceMotion: boolean;
  resolution: number;
}

type TargetMode = 'none' | 'attackMove' | 'patrol' | 'place' | 'wall' | 'gate';
type SidebarTab = 'build' | 'train' | 'orders';

interface DragState {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  shift: boolean;
  moved: boolean;
}

const SETTINGS_KEY = 'beasts-and-banners.view.v1';

function loadSettings(): ViewSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<ViewSettings>;
    return {
      volume: typeof saved.volume === 'number' ? Math.max(0, Math.min(1, saved.volume)) : 0.35,
      reduceMotion: saved.reduceMotion === true,
      resolution: typeof saved.resolution === 'number' ? Math.max(0.75, Math.min(1.5, saved.resolution)) : 1,
    };
  } catch {
    return { volume: 0.35, reduceMotion: false, resolution: 1 };
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  })[character] ?? character);
}

function formatGold(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0$/, '');
}

function formatTime(ticks: number, ticksPerSecond: number): string {
  const seconds = Math.floor(ticks / ticksPerSecond);
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function unitTooltip(id: string, fallback: string): string {
  const definition = UNITS[id as UnitId];
  return definition ? getUnitTooltip(definition) : fallback;
}

function buildingTooltip(id: string, fallback: string): string {
  const definition = BUILDINGS[id as BuildingId];
  return definition ? getBuildingTooltip(definition) : fallback;
}

export class GameSession {
  readonly simulation: Simulation;
  private readonly root: HTMLElement;
  private readonly config: SkirmishConfig;
  private readonly registry: RulesRegistry;
  private readonly callbacks: GameSessionCallbacks;
  private readonly renderer: GameRenderer;
  private readonly sound = new SoundManager();
  private readonly viewport: HTMLElement;
  private readonly sidebar: HTMLElement;
  private readonly minimap: HTMLCanvasElement;
  private readonly notifications: HTMLElement;
  private readonly selectionCards: HTMLElement;
  private readonly selectionSummary: HTMLElement;
  private readonly modal: HTMLElement;
  private readonly placementHint: HTMLElement;
  private readonly selectionBox: HTMLElement;
  private readonly abort = new AbortController();
  private readonly humanId: number;
  private viewPlayerId: number;
  private readonly settings = loadSettings();
  private selected = new Set<number>();
  private selectedProducerId?: number;
  private readonly controlGroups = new Map<number, number[]>();
  private activeTab: SidebarTab = 'build';
  private mode: TargetMode = 'none';
  private pendingBuildOrder?: number;
  private passageType?: string;
  private wallStart?: Point;
  private wallPoints: Point[] = [];
  private hover?: Point;
  private leftDrag?: DragState;
  private middleDrag?: { x: number; y: number };
  private readonly pressedKeys = new Set<string>();
  private paused = false;
  private spectating = false;
  private resultsShown = false;
  private eliminationShown = false;
  private destroyed = false;
  private raf = 0;
  private lastFrame = 0;
  private accumulator = 0;
  private lastHudUpdate = 0;
  private lastMinimapUpdate = 0;
  private sidebarSignature = '';
  private selectionCardsHtml = '';
  private selectionSummaryHtml = '';
  private sidebarDirty = true;
  private lastDigit = { digit: 0, time: 0 };
  private modalReturnFocus?: HTMLElement;
  private modalKind?: 'pause' | 'elimination' | 'results';

  constructor(root: HTMLElement, config: SkirmishConfig, map: SimulationMap, registry: RulesRegistry, callbacks: GameSessionCallbacks) {
    this.root = root;
    this.config = config;
    this.registry = registry;
    this.callbacks = callbacks;
    this.simulation = new Simulation(config, map, registry);
    const human = this.simulation.state.players.find((player) => player.control === 'human');
    if (!human) throw new Error('Exactly one human player is required.');
    this.humanId = human.id;
    this.viewPlayerId = human.id;
    this.root.innerHTML = this.gameHtml(human.name, human.faction, human.color, human.emblem);
    this.viewport = this.element<HTMLElement>('game-viewport');
    this.sidebar = this.element<HTMLElement>('sidebar-content');
    this.minimap = this.element<HTMLCanvasElement>('minimap');
    this.notifications = this.element<HTMLElement>('notifications');
    this.selectionCards = this.element<HTMLElement>('selection-cards');
    this.selectionSummary = this.element<HTMLElement>('selection-summary');
    this.modal = this.element<HTMLElement>('modal-root');
    this.placementHint = this.element<HTMLElement>('placement-hint');
    this.selectionBox = this.element<HTMLElement>('selection-box');
    this.renderer = new GameRenderer(this.viewport, registry);
    this.renderer.reduceMotion.value = this.settings.reduceMotion;
    this.sound.setVolume(this.settings.volume);
    const startingCompany = this.simulation.state.units.find((unit) => unit.ownerId === human.id && unit.maxMembers > 1);
    if (startingCompany) this.selected.add(startingCompany.id);
    this.bindEvents();
  }

  async start(): Promise<void> {
    await this.renderer.init();
    if (import.meta.env.DEV) window.__BEASTS_DEV__ = { session: this };
    this.renderer.setResolution(this.settings.resolution);
    this.lastFrame = performance.now();
    this.updateHud(true);
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.abort.abort();
    if (window.__BEASTS_DEV__?.session === this) delete window.__BEASTS_DEV__;
    this.renderer.destroy();
    this.sound.destroy();
    this.root.innerHTML = '';
  }

  private element<T extends HTMLElement>(id: string): T {
    const element = this.root.querySelector<T>(`#${id}`);
    if (!element) throw new Error(`Missing game element #${id}`);
    return element;
  }

  private gameHtml(name: string, faction: string, color: string, emblem: string): string {
    const factionName = this.registry.getFaction(faction as typeof this.simulation.state.players[number]['faction']).name;
    return `<div class="game-screen">
      <header class="topbar">
        <div class="brand-small">Beasts &amp; Banners</div>
        <div class="resource"><span class="resource-icon">◆</span><div><small>Gold · <span id="gold-storage-value">0 stored</span></small><strong id="gold-value">0</strong></div></div>
        <div class="resource"><span class="resource-icon">♟</span><div><small>Army places</small><strong id="population-value">0 / 10</strong></div></div>
        <div class="resource"><div><small>Match time</small><strong id="time-value">00:00</strong></div></div>
        <div class="topbar-spacer"></div>
        <div class="team-badge"><span class="team-emblem" style="background:${color}">${escapeHtml(emblem)}</span><span>${escapeHtml(name)}<br><small class="muted">${escapeHtml(factionName)}</small></span></div>
        <label class="volume-control">Volume <input id="volume-slider" type="range" min="0" max="1" step="0.05" value="${this.settings.volume}"></label>
        <button class="icon-button" id="pause-button" title="Pause (Esc)">Ⅱ</button>
      </header>
      <div class="game-viewport" id="game-viewport"><div class="selection-box" id="selection-box"></div></div>
      <div class="notifications" id="notifications" aria-live="polite"></div>
      <div class="placement-hint hidden" id="placement-hint"></div>
      <details class="quick-start"><summary>Quick Start</summary><div>Build a <strong>Gold Yard</strong> and place it near your Keep. Its cart harvests automatically. Build a <strong>Barracks</strong>, train companies, and scout with your rider. Right click to move or attack; A + click attacks while moving.</div></details>
      <div class="control-groups" id="control-groups">${Array.from({ length: 9 }, (_, index) => `<button class="icon-button" data-group="${index + 1}" title="Click to recall; Shift+click to assign; double-click to center">${index + 1}</button>`).join('')}</div>
      <div class="minimap-wrap"><canvas class="minimap" id="minimap" width="176" height="176"></canvas><div class="minimap-label">The Stonewild</div></div>
      <aside class="sidebar">
        <div class="sidebar-tabs">
          <button class="sidebar-tab active" data-tab="build">Build</button>
          <button class="sidebar-tab" data-tab="train">Train</button>
          <button class="sidebar-tab" data-tab="orders">Orders</button>
        </div>
        <div class="sidebar-content" id="sidebar-content"></div>
      </aside>
      <section class="selection-bar">
        <div class="selection-cards" id="selection-cards"></div>
        <div class="selection-summary" id="selection-summary"></div>
      </section>
      <div class="modal-backdrop hidden" id="modal-root"></div>
      <div class="touch-warning"><p>The current version requires a keyboard and mouse. Please open Beasts &amp; Banners on a desktop browser.</p></div>
    </div>`;
  }

  private readonly frame = (now: number): void => {
    if (this.destroyed) return;
    const delta = Math.min(0.25, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    const step = 1 / this.registry.balance.ticksPerSecond;
    if (!this.paused && !this.resultsShown) {
      this.accumulator += delta;
      let ticks = 0;
      while (this.accumulator >= step && ticks < 5 && this.simulation.state.status === 'playing') {
        this.simulation.tick();
        this.accumulator -= step;
        ticks += 1;
      }
      if (ticks === 5 && this.accumulator > step) this.accumulator = 0;
      this.handleEvents(this.simulation.consumeEvents(this.viewPlayerId));
    } else {
      this.accumulator = 0;
    }
    const panSpeed = 18;
    if (this.pressedKeys.has('ArrowLeft')) this.renderer.panBy(panSpeed, 0);
    if (this.pressedKeys.has('ArrowRight')) this.renderer.panBy(-panSpeed, 0);
    if (this.pressedKeys.has('ArrowUp')) this.renderer.panBy(0, panSpeed);
    if (this.pressedKeys.has('ArrowDown')) this.renderer.panBy(0, -panSpeed);
    const view = this.simulation.getView(this.viewPlayerId);
    this.renderer.render(view, Math.max(0, Math.min(1, this.accumulator / step)), this.selected);
    if (now - this.lastHudUpdate > 150) {
      this.lastHudUpdate = now;
      this.updateHud();
    }
    if (now - this.lastMinimapUpdate > 250) {
      this.lastMinimapUpdate = now;
      drawMinimap(this.minimap, view, this.renderer.getVisibleTileBounds());
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  private handleEvents(events: GameEvent[]): void {
    if (events.length === 0) return;
    this.sound.handleEvents(events);
    this.renderer.handleEvents(events);
    const view = this.simulation.getView(this.viewPlayerId);
    for (const event of events) {
      if (event.type === 'notice') this.notify(event.message, event.tone);
      else if (event.type === 'gold') this.notify(`+${event.amount} gold delivered`, 'good');
      else if (event.type === 'unitReady') {
        const name = this.registry.getUnit(event.unitTypeId)?.name ?? 'Unit';
        this.notify(`${name} is ready.`, 'good');
      } else if (event.type === 'buildingReady') {
        const name = this.registry.getBuilding(event.buildingTypeId)?.name ?? 'Building';
        this.notify(`${name} is ready to place. Open Build → Place.`, 'good');
        this.sidebarDirty = true;
      } else if (event.type === 'eliminated') {
        const player = view.players.find((candidate) => candidate.id === event.playerId);
        if (event.playerId === this.humanId && !this.eliminationShown) this.showElimination();
        else this.notify(`${player?.name ?? 'A player'} has been eliminated.`, 'info');
      } else if (event.type === 'keepLost') {
        if (event.playerId === this.humanId) {
          this.notify('Your Keep has fallen! Fight on from your other buildings and Base Camps — you are only eliminated when every building except walls and gates is destroyed.', 'error');
        }
      } else if (event.type === 'matchEnd') this.showResults();
    }
    this.sidebarDirty = true;
  }

  private notify(message: string, tone: 'info' | 'good' | 'error' = 'info'): void {
    const element = document.createElement('div');
    element.className = `notification ${tone}`;
    element.textContent = message;
    this.notifications.appendChild(element);
    while (this.notifications.children.length > 5) this.notifications.firstElementChild?.remove();
    setTimeout(() => element.remove(), 4500);
  }

  private issue(command: GameCommand): CommandResult {
    if (this.spectating) return { ok: false, reason: 'Spectators cannot issue orders.' };
    const result = this.simulation.issue(command);
    if (!result.ok && result.reason) this.notify(result.reason, 'error');
    else if (result.ok) this.sound.click();
    this.sidebarDirty = true;
    return result;
  }

  private updateHud(force = false): void {
    const view = this.simulation.getView(this.viewPlayerId);
    const player = view.player;
    const armyLimit = getArmyLimit(this.simulation.state, this.registry, player.id);
    const storedGold = getStoredGold(this.simulation.state, this.registry, player.id);
    const goldCapacity = getTotalGoldCapacity(this.simulation.state, this.registry, player.id);
    const refundReserve = getRefundReserve(this.simulation.state, this.registry, player.id);
    const pendingRefund = player.pendingRefund;
    const freeGoldCapacity = getFreeGoldCapacity(this.simulation.state, this.registry, player.id);
    this.root.querySelector('#gold-value')!.textContent = formatGold(player.gold);
    this.root.querySelector<HTMLElement>('#gold-value')!.title = `${formatGold(getLiquidGold(this.simulation.state, this.registry, player.id))} liquid gold${refundReserve > 0 ? ` · ${formatGold(refundReserve)} reserved for refunds` : ''}${pendingRefund > 0 ? ` · ${formatGold(pendingRefund)} pending refund` : ''}`;
    const storageLabel = this.root.querySelector('#gold-storage-value')!;
    storageLabel.textContent = pendingRefund > 0
      ? `${formatGold(pendingRefund)} refund pending · ${formatGold(storedGold)} stored`
      : freeGoldCapacity <= 0
        ? `FULL · ${formatGold(storedGold)} stored${refundReserve > 0 ? ' · refunds reserved' : ''}`
        : `${formatGold(storedGold)} stored · ${formatGold(freeGoldCapacity)} free`;
    storageLabel.classList.toggle('storage-full', freeGoldCapacity <= 0 || pendingRefund > 0);
    this.root.querySelector('#population-value')!.textContent = `${player.usedPopulation} / ${armyLimit}  (+${player.reservedPopulation} reserved)`;
    this.root.querySelector('#time-value')!.textContent = formatTime(view.tick, this.registry.balance.ticksPerSecond);
    this.renderSelection(view);
    const signature = [
      this.activeTab, this.selectedProducerId, player.gold, pendingRefund, storedGold, goldCapacity, refundReserve, armyLimit, player.usedPopulation, player.reservedPopulation,
      player.buildQueue.map((order) => `${order.id}:${order.status}:${Math.ceil(order.remainingTicks / 20)}`).join(','),
      view.buildings.filter((building) => building.ownerId === player.id).map((building) => `${building.id}:${building.queue.length}:${building.queue[0]?.remainingTicks ?? 0}`).join(','),
      [...this.selected].join(','), this.mode, this.sidebarDirty, force,
    ].join('|');
    if (signature !== this.sidebarSignature) {
      this.sidebarSignature = signature;
      this.sidebarDirty = false;
      this.renderSidebar(view);
    }
    this.root.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((button) => button.classList.toggle('active', button.dataset.tab === this.activeTab));
  }

  private renderSidebar(view: GameView): void {
    if (this.activeTab === 'build') this.renderBuildTab(view);
    else if (this.activeTab === 'train') this.renderTrainTab(view);
    else this.renderOrdersTab(view);
  }

  private renderBuildTab(view: GameView): void {
    const player = view.player;
    const queue = player.buildQueue.length > 0 ? `<div class="sidebar-section-title"><h2>Shared Build Queue</h2><small>${player.buildQueue.length}</small></div><div class="queue-list">${player.buildQueue.map((order) => {
      const rules = this.registry.getBuilding(order.buildingTypeId);
      const progress = order.totalTicks > 0 ? (1 - order.remainingTicks / order.totalTicks) * 100 : 100;
      const actions = order.status === 'awaitingPlacement'
        ? `<button data-action="place" data-order="${order.id}">Place</button><button data-action="cancel-build" data-order="${order.id}">Cancel</button>`
        : `<button data-action="cancel-build" data-order="${order.id}">Cancel</button>`;
      return `<div class="queue-item"><span>${escapeHtml(rules?.name ?? order.buildingTypeId)}</span><span class="queue-actions">${actions}</span><div class="mini-progress"><span style="width:${progress}%"></span></div></div>`;
    }).join('')}</div>` : '';
    const buildings = this.registry.buildingsForFaction(player.faction).filter((building) => !['keep', 'wall', 'gate'].includes(building.role));
    const passages = this.registry.buildingsForFaction(player.faction).filter((building) => building.role === 'wall' || building.role === 'gate');
    this.sidebar.innerHTML = `${queue}
      <div class="sidebar-section-title"><h2>Structures</h2><small>one shared queue</small></div>
      <div class="command-grid">${buildings.map((building) => {
        const reason = buildBlockReason(this.simulation.state, this.registry, player.id, building.id);
        return `<button class="command-button" data-action="enqueue" data-id="${building.id}" title="${escapeHtml(buildingTooltip(building.id, building.description))}"><strong>${escapeHtml(building.name)}</strong><small>${building.cost} gold</small><span class="muted" style="font-size:10px">${escapeHtml(reason ?? building.role)}</span></button>`;
      }).join('')}</div>
      <div class="sidebar-section-title"><h2>Walls & Gates</h2><small>direct placement</small></div>
      <div class="command-grid">${passages.map((building) => `<button class="command-button" data-action="passage" data-id="${building.id}" title="${escapeHtml(buildingTooltip(building.id, building.description))}"><strong>${escapeHtml(building.name)}</strong><small>${building.cost} gold / segment</small><span class="muted" style="font-size:10px">${building.role === 'wall' ? 'Drag a straight line' : 'Click one tile'}</span></button>`).join('')}</div>
      <p class="empty-state">Place inside visible territory and the shown Keep/Base Camp ranges. Houses add 5 army places; each storage building adds 1,500 gold capacity. Allied vision grants no building rights.</p>`;
  }

  private renderTrainTab(view: GameView): void {
    const player = view.player;
    const producers = view.buildings.filter((building) => {
      if (building.ownerId !== player.id || !building.active || building.constructionRemaining > 0) return false;
      return (this.registry.getBuilding(building.typeId)?.produces?.length ?? 0) > 0;
    });
    if (!producers.some((building) => building.id === this.selectedProducerId)) this.selectedProducerId = producers[0]?.id;
    const producer = producers.find((building) => building.id === this.selectedProducerId);
    if (!producer) {
      this.sidebar.innerHTML = '<div class="empty-state">No active producer. Build a Barracks, Gold Yard, heavy producer or Siege Workshop first.</div>';
      return;
    }
    const producerRules = this.registry.getBuilding(producer.typeId)!;
    const units = this.registry.unitsForFaction(player.faction).filter((unit) => unit.producer === producerRules.role);
    const first = producer.queue[0];
    const progress = first && first.totalTicks > 0 ? (1 - first.remainingTicks / first.totalTicks) * 100 : 0;
    this.sidebar.innerHTML = `
      <div class="sidebar-section-title"><h2>Producer</h2><small>${producer.queue.length} orders</small></div>
      <select id="producer-select" style="width:100%;background:#151a16;color:#eee8d8;border:1px solid #545b4e;padding:8px;margin-bottom:10px">
        ${producers.map((building) => `<option value="${building.id}" ${building.id === producer.id ? 'selected' : ''}>${escapeHtml(this.registry.getBuilding(building.typeId)?.name ?? building.typeId)} (${building.queue.length})</option>`).join('')}
      </select>
      ${first ? `<div class="command-detail">${escapeHtml(this.registry.getUnit(first.unitTypeId)?.name ?? first.unitTypeId)} · ${first.remainingTicks} ticks${first.blocked ? ' · EXIT BLOCKED' : ''}<div class="mini-progress"><span style="width:${progress}%"></span></div></div>` : ''}
      <div class="command-grid">${units.map((unit) => {
        const reason = productionBlockReason(this.simulation.state, this.registry, player.id, producer.id, unit.id);
        const count = producer.queue.filter((order) => order.unitTypeId === unit.id).length;
        const attack = unit.weapon
          ? `${unit.weapon.damage} / ${(unit.weapon.attackTicks / this.registry.balance.ticksPerSecond).toFixed(1)}s · range ${unit.weapon.range}`
          : 'None';
        const stats = `Speed ${unit.speed} · Defense ${unit.damageArmor ?? 'light'} ${unit.maxHealth} HP · Attack ${attack}`;
        return `<button class="command-button" data-action="train" data-id="${unit.id}" title="${escapeHtml(unitTooltip(unit.id, `${unit.description} ${unit.counter}`))}"><strong>${escapeHtml(unit.name)}</strong><small>${unit.cost} gold · ${unit.members > 1 ? `${unit.members} soldiers` : '1 unit'}</small><span class="unit-stats">${escapeHtml(stats)}</span><span class="muted" style="font-size:10px">${escapeHtml(reason ?? `${unit.population} army place${unit.population === 1 ? '' : 's'}`)}</span>${count > 0 ? `<span class="queue-count">${count}</span>` : ''}</button>`;
      }).join('')}</div>
      <div class="sidebar-section-title"><h2>Production Queue</h2><small>75% after start</small></div>
      <div class="queue-list">${producer.queue.map((order) => `<div class="queue-item"><span>${escapeHtml(this.registry.getUnit(order.unitTypeId)?.name ?? order.unitTypeId)}</span><button data-action="cancel-production" data-building="${producer.id}" data-order="${order.id}">Cancel</button><div class="mini-progress"><span style="width:${(1 - order.remainingTicks / order.totalTicks) * 100}%"></span></div></div>`).join('') || '<div class="empty-state">No orders. One click trains one full company.</div>'}</div>
      <p class="empty-state">Right click with this producer selected to set its rally point. Reserved army places are included in the cap check.</p>`;
  }

  private renderOrdersTab(view: GameView): void {
    const selectedBuilding = view.buildings.find((building) => this.selected.has(building.id) && building.ownerId === view.player.id);
    this.sidebar.innerHTML = `
      <div class="sidebar-section-title"><h2>Company Orders</h2><small>clickable alternatives</small></div>
      <div class="command-grid">
        <button class="command-button ${this.mode === 'attackMove' ? 'active' : ''}" data-action="mode" data-mode="attackMove"><strong>Attack Move</strong><small>A + click</small></button>
        <button class="command-button ${this.mode === 'patrol' ? 'active' : ''}" data-action="mode" data-mode="patrol"><strong>Patrol</strong><small>P + click · Shift adds</small></button>
        <button class="command-button" data-action="stop"><strong>Stop</strong><small>S · clear orders</small></button>
        <button class="command-button" data-action="hold"><strong>Hold Position</strong><small>H · no chasing</small></button>
      </div>
      ${selectedBuilding ? `<div class="sidebar-section-title"><h2>Selected Building</h2></div><div class="command-detail">${escapeHtml(this.registry.getBuilding(selectedBuilding.typeId)?.description ?? '')}</div><button class="secondary-button" style="width:100%" data-action="repair" data-building="${selectedBuilding.id}">${selectedBuilding.repairActive ? 'Stop Repairs' : 'Repair for Gold'}</button>` : ''}
      <div class="sidebar-section-title"><h2>Control Groups</h2><small>1–9</small></div>
      <p class="empty-state">Ctrl + number or Alt + number assigns. Number recalls; double number centers. You can also Shift+click the numbered buttons below the battlefield to assign.</p>
      <div class="command-detail"><strong>Queue orders</strong><br>Hold Shift while issuing an order. Patrol clicks with Shift add waypoints to the loop.</div>`;
  }

  private renderSelection(view: GameView): void {
    const entities = [...view.units, ...view.buildings].filter((entity) => this.selected.has(entity.id));
    const cardsHtml = entities.map((entity) => {
      const owner = view.players.find((player) => player.id === entity.ownerId);
      const rules = entity.kind === 'unit' ? this.registry.getUnit(entity.typeId) : this.registry.getBuilding(entity.typeId);
      const ratio = entity.kind === 'building' && entity.lastSeen ? 0 : Math.max(0, entity.health / entity.maxHealth);
      const detail = entity.kind === 'unit' ? `${entity.members}/${entity.maxMembers} ${entity.maxMembers > 1 ? 'soldiers' : 'unit'}` : entity.lastSeen ? 'Last seen' : entity.constructionRemaining > 0 ? 'Constructing' : entity.active ? 'Active' : 'Inactive';
      return `<div class="selection-card ${this.selected.has(entity.id) ? 'selected' : ''}" data-entity="${entity.id}" style="--team-color:${owner?.color ?? '#d7b56d'}"><span class="unit-glyph">${entity.kind === 'unit' ? '♟' : '⌂'}</span><strong>${escapeHtml(rules?.name ?? entity.typeId)}</strong><small>${escapeHtml(detail)}</small><div class="health-track"><span style="width:${ratio * 100}%"></span></div><span class="member-count">${entity.kind === 'unit' ? `HP ${Math.ceil(entity.health)}` : `HP ${entity.lastSeen ? '?' : Math.ceil(entity.health)}`}</span></div>`;
    }).join('') || '<div class="empty-state">Select a company, cart, machine or building.</div>';
    if (cardsHtml !== this.selectionCardsHtml) {
      this.selectionCardsHtml = cardsHtml;
      this.selectionCards.innerHTML = cardsHtml;
    }
    const units = entities.filter((entity) => entity.kind === 'unit');
    const building = entities.find((entity) => entity.kind === 'building');
    const firstUnit = units[0];
    const orders = firstUnit?.orders.map((order) => order.type).join(' → ') || 'Idle';
    const buildingRules = building ? this.registry.getBuilding(building.typeId) : undefined;
    const storageDetail = building && buildingRules?.role === 'storage'
      ? `<br>Stored gold: ${building.lastSeen && building.ownerId !== view.player.id ? '?' : `${formatGold(building.storedGold)} / ${buildingRules.storageCapacity}`}`
      : '';
    const summaryHtml = `<strong>${units.length} unit${units.length === 1 ? '' : 's'} selected</strong><br>${units.reduce((sum, unit) => sum + unit.members, 0)} visible soldiers<br>Orders: ${escapeHtml(orders)}${building ? `<br><br><strong>${escapeHtml(buildingRules?.name ?? building.typeId)}</strong>${storageDetail}<br>${escapeHtml(buildingRules?.description ?? '')}` : ''}<div class="order-buttons"><button class="secondary-button" data-order-action="stop">Stop</button><button class="secondary-button" data-order-action="hold">Hold</button><button class="secondary-button" data-order-action="attackMove">Attack Move</button><button class="secondary-button" data-order-action="patrol">Patrol</button></div>`;
    if (summaryHtml !== this.selectionSummaryHtml) {
      this.selectionSummaryHtml = summaryHtml;
      this.selectionSummary.innerHTML = summaryHtml;
    }
  }

  private bindEvents(): void {
    const signal = this.abort.signal;
    this.viewport.addEventListener('contextmenu', (event) => event.preventDefault(), { signal });
    this.viewport.addEventListener('pointerdown', (event) => this.onPointerDown(event), { signal });
    this.viewport.addEventListener('pointermove', (event) => this.onPointerMove(event), { signal });
    this.viewport.addEventListener('pointerup', (event) => this.onPointerUp(event), { signal });
    this.viewport.addEventListener('pointercancel', () => { this.leftDrag = undefined; this.middleDrag = undefined; this.selectionBox.style.display = 'none'; }, { signal });
    this.viewport.addEventListener('dblclick', (event) => this.onDoubleClick(event), { signal });
    this.viewport.addEventListener('wheel', (event) => {
      event.preventDefault();
      this.renderer.zoomAt(Math.exp(-event.deltaY * 0.001), event.clientX, event.clientY);
    }, { passive: false, signal });
    document.addEventListener('keydown', (event) => this.onKeyDown(event), { signal });
    document.addEventListener('keyup', (event) => this.pressedKeys.delete(event.key), { signal });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && !this.paused && !this.resultsShown) {
        this.paused = true;
        this.accumulator = 0;
        this.showPause();
      }
    }, { signal });
    this.root.querySelector('#pause-button')?.addEventListener('click', () => this.togglePause(), { signal });
    this.root.querySelector('#volume-slider')?.addEventListener('input', (event) => {
      const value = Number((event.target as HTMLInputElement).value);
      this.settings.volume = value;
      this.sound.setVolume(value);
      this.sound.unlock();
      this.saveSettings();
    }, { signal });
    this.root.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((button) => button.addEventListener('click', () => {
      this.activeTab = button.dataset.tab as SidebarTab;
      this.sidebarDirty = true;
      this.updateHud(true);
    }, { signal }));
    this.sidebar.addEventListener('click', (event) => this.onSidebarClick(event), { signal });
    this.sidebar.addEventListener('change', (event) => {
      if ((event.target as HTMLElement).id === 'producer-select') {
        this.selectedProducerId = Number((event.target as HTMLSelectElement).value);
        this.sidebarDirty = true;
      }
    }, { signal });
    this.selectionCards.addEventListener('click', (event) => {
      const card = (event.target as HTMLElement).closest<HTMLElement>('[data-entity]');
      if (!card) return;
      const id = Number(card.dataset.entity);
      this.selected = new Set([id]);
      const entity = this.simulation.getView(this.viewPlayerId).buildings.find((building) => building.id === id);
      if (entity) this.selectedProducerId = id;
      this.sidebarDirty = true;
    }, { signal });
    this.selectionCards.addEventListener('dblclick', (event) => {
      const card = (event.target as HTMLElement).closest<HTMLElement>('[data-entity]');
      if (!card) return;
      const id = Number(card.dataset.entity);
      const entity = [...this.simulation.getView(this.viewPlayerId).units, ...this.simulation.getView(this.viewPlayerId).buildings].find((candidate) => candidate.id === id);
      if (entity) this.renderer.centerOn(entity.kind === 'building' ? { x: entity.x + (entity.width - 1) / 2, y: entity.y + (entity.height - 1) / 2 } : entity);
    }, { signal });
    this.selectionSummary.addEventListener('click', (event) => {
      const action = (event.target as HTMLElement).dataset.orderAction;
      if (action) this.onOrderAction(action);
    }, { signal });
    this.root.querySelector('#control-groups')?.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-group]');
      if (!button) return;
      const group = Number(button.dataset.group);
      if ((event as MouseEvent).shiftKey) this.assignGroup(group);
      else this.recallGroup(group, false);
    }, { signal });
    this.root.querySelector('#control-groups')?.addEventListener('dblclick', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-group]');
      if (button) this.recallGroup(Number(button.dataset.group), true);
    }, { signal });
    this.minimap.addEventListener('pointerdown', (event) => {
      const view = this.simulation.getView(this.viewPlayerId);
      this.renderer.centerOn(minimapToTile(this.minimap, event.clientX, event.clientY, view.map));
    }, { signal });
    this.modal.addEventListener('click', (event) => this.onModalClick(event), { signal });
    this.modal.addEventListener('change', (event) => this.onModalChange(event), { signal });
  }

  private localPoint(event: PointerEvent | MouseEvent): Point {
    const bounds = this.viewport.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  private onPointerDown(event: PointerEvent): void {
    this.sound.unlock();
    if (event.button === 1) {
      event.preventDefault();
      this.middleDrag = { x: event.clientX, y: event.clientY };
      this.viewport.setPointerCapture(event.pointerId);
      return;
    }
    if (event.button === 2) {
      event.preventDefault();
      this.onRightClick(event);
      return;
    }
    if (event.button !== 0) return;
    const point = this.renderer.screenToTile(event.clientX, event.clientY);
    if (this.mode === 'place' && !this.spectating) {
      this.confirmBuildingPlacement(point);
      return;
    }
    if ((this.mode === 'wall' || this.mode === 'gate') && !this.spectating) {
      this.wallStart = { x: Math.round(point.x), y: Math.round(point.y) };
      this.wallPoints = [this.wallStart];
      this.updatePlacementPreview();
      return;
    }
    if ((this.mode === 'attackMove' || this.mode === 'patrol') && !this.spectating) {
      // A + click on a visible enemy is an explicit attack order for every
      // selected company, not an attack-move destination: the clicked target
      // is retained instead of whichever enemy the companies happen to see first.
      if (this.mode === 'attackMove') {
        const view = this.simulation.getView(this.viewPlayerId);
        const target = this.renderer.pickEntity(view, event.clientX, event.clientY);
        const targetOwner = target ? view.players.find((player) => player.id === target.ownerId) : undefined;
        const ownTeam = view.players.find((player) => player.id === this.humanId)?.team;
        if (target && targetOwner && targetOwner.team !== ownTeam && !view.selectedLastSeen.has(target.id)) {
          const unitIds = view.units.filter((unit) => unit.ownerId === this.humanId && this.selected.has(unit.id)).map((unit) => unit.id);
          this.issue({ type: 'attack', playerId: this.humanId, unitIds, targetId: target.id, queued: event.shiftKey });
          this.cancelModes();
          return;
        }
      }
      this.issueGroupOrder(this.mode, point, event.shiftKey);
      if (this.mode === 'attackMove' || !event.shiftKey) this.cancelModes();
      return;
    }
    const local = this.localPoint(event);
    this.leftDrag = { startX: local.x, startY: local.y, currentX: local.x, currentY: local.y, shift: event.shiftKey, moved: false };
    this.viewport.setPointerCapture(event.pointerId);
  }

  private onPointerMove(event: PointerEvent): void {
    if (this.middleDrag) {
      this.renderer.panBy(event.clientX - this.middleDrag.x, event.clientY - this.middleDrag.y);
      this.middleDrag = { x: event.clientX, y: event.clientY };
      return;
    }
    this.hover = this.renderer.screenToTile(event.clientX, event.clientY);
    this.renderer.setHover(this.hover);
    this.updateHoverTarget(event);
    if (this.leftDrag) {
      const local = this.localPoint(event);
      this.leftDrag.currentX = local.x;
      this.leftDrag.currentY = local.y;
      this.leftDrag.moved ||= Math.hypot(local.x - this.leftDrag.startX, local.y - this.leftDrag.startY) > 5;
      if (this.leftDrag.moved) {
        this.selectionBox.style.display = 'block';
        this.selectionBox.style.left = `${Math.min(this.leftDrag.startX, local.x)}px`;
        this.selectionBox.style.top = `${Math.min(this.leftDrag.startY, local.y)}px`;
        this.selectionBox.style.width = `${Math.abs(local.x - this.leftDrag.startX)}px`;
        this.selectionBox.style.height = `${Math.abs(local.y - this.leftDrag.startY)}px`;
      }
    }
    if (this.wallStart && (this.mode === 'wall' || this.mode === 'gate')) {
      this.wallPoints = this.mode === 'gate' ? [this.wallStart] : this.straightWallLine(this.wallStart, { x: Math.round(this.hover.x), y: Math.round(this.hover.y) }).points;
    }
    this.updatePlacementPreview();
  }

  /** Highlights the hostile entity under the cursor while in Attack Move mode. */
  private updateHoverTarget(event: PointerEvent): void {
    if (this.mode !== 'attackMove' || this.spectating) {
      this.renderer.setHoverTarget(undefined);
      return;
    }
    const view = this.simulation.getView(this.viewPlayerId);
    const entity = this.renderer.pickEntity(view, event.clientX, event.clientY);
    const owner = entity ? view.players.find((player) => player.id === entity.ownerId) : undefined;
    const ownTeam = view.players.find((player) => player.id === this.humanId)?.team;
    const hostile = entity && owner && owner.team !== ownTeam && !view.selectedLastSeen.has(entity.id);
    this.renderer.setHoverTarget(hostile ? entity.id : undefined);
  }

  private onPointerUp(event: PointerEvent): void {
    if (event.button === 1) {
      this.middleDrag = undefined;
      return;
    }
    if (event.button !== 0) return;
    if (this.wallStart && (this.mode === 'wall' || this.mode === 'gate') && !this.spectating) {
      this.confirmPassage();
      this.wallStart = undefined;
      return;
    }
    if (!this.leftDrag) return;
    const drag = this.leftDrag;
    this.leftDrag = undefined;
    this.selectionBox.style.display = 'none';
    if (drag.moved) this.selectRectangle(drag);
    else this.selectAt(event, drag.shift);
  }

  private onDoubleClick(event: MouseEvent): void {
    const view = this.simulation.getView(this.viewPlayerId);
    const entity = this.renderer.pickEntity(view, event.clientX, event.clientY);
    if (!entity || entity.kind !== 'unit' || entity.ownerId !== view.player.id) return;
    const bounds = this.viewport.getBoundingClientRect();
    const ids = view.units.filter((unit) => {
      if (unit.ownerId !== view.player.id || unit.typeId !== entity.typeId) return false;
      const point = this.renderer.projectRenderedEntity(unit);
      return point.x >= 0 && point.y >= 0 && point.x <= bounds.width && point.y <= bounds.height;
    }).map((unit) => unit.id);
    this.selected = new Set(ids);
    this.sidebarDirty = true;
  }

  private onRightClick(event: PointerEvent): void {
    if (this.spectating) return;
    const view = this.simulation.getView(this.viewPlayerId);
    const point = this.renderer.screenToTile(event.clientX, event.clientY);
    const unitIds = view.units.filter((unit) => unit.ownerId === this.humanId && this.selected.has(unit.id)).map((unit) => unit.id);
    const selectedBuilding = view.buildings.find((building) => building.ownerId === this.humanId && this.selected.has(building.id));
    if (unitIds.length === 0 && selectedBuilding) {
      this.issue({ type: 'setRally', playerId: this.humanId, buildingId: selectedBuilding.id, point });
      return;
    }
    if (unitIds.length === 0) return;
    const target = this.renderer.pickEntity(view, event.clientX, event.clientY);
    if (target) {
      const targetOwner = view.players.find((player) => player.id === target.ownerId);
      const ownTeam = view.players.find((player) => player.id === this.humanId)?.team;
      if (targetOwner && targetOwner.team !== ownTeam && !view.selectedLastSeen.has(target.id)) {
        this.issue({ type: 'attack', playerId: this.humanId, unitIds, targetId: target.id, queued: event.shiftKey });
        return;
      }
      if (target.kind === 'building' && target.ownerId === this.humanId && this.registry.getBuilding(target.typeId)?.role === 'goldYard'
        && unitIds.some((id) => this.registry.getUnit(view.units.find((unit) => unit.id === id)?.typeId ?? '')?.canHarvest)) {
        this.issue({ type: 'harvest', playerId: this.humanId, unitIds, yardId: target.id, queued: event.shiftKey });
        return;
      }
    }
    const vein = view.map.goldVeins.find((candidate) => Math.hypot(candidate.x - point.x, candidate.y - point.y) < 1);
    const hasCart = unitIds.some((id) => this.registry.getUnit(view.units.find((unit) => unit.id === id)?.typeId ?? '')?.canHarvest);
    if (vein && hasCart) {
      if (vein.amount <= 0) {
        this.notify(
          vein.amount === 0 ? 'That gold vein is depleted. Expand to a new vein.' : 'That is only a last-seen vein marker. Scout it again before assigning a cart.',
          'error',
        );
      } else {
        this.issue({ type: 'harvest', playerId: this.humanId, unitIds, veinId: vein.id, queued: event.shiftKey });
      }
      return;
    }
    this.issueGroupOrder('move', point, event.shiftKey);
  }

  private issueGroupOrder(type: 'move' | 'attackMove' | 'patrol', point: Point, queued = false): void {
    const view = this.simulation.getView(this.viewPlayerId);
    const unitIds = view.units.filter((unit) => unit.ownerId === this.humanId && this.selected.has(unit.id)).map((unit) => unit.id);
    if (unitIds.length === 0) {
      this.notify('Select at least one of your own units first.', 'error');
      return;
    }
    this.issue({ type, playerId: this.humanId, unitIds, point, queued });
  }

  private selectAt(event: PointerEvent, additive: boolean): void {
    const view = this.simulation.getView(this.viewPlayerId);
    const entity = this.renderer.pickEntity(view, event.clientX, event.clientY);
    if (!entity) {
      if (!additive) this.selected.clear();
      this.sidebarDirty = true;
      return;
    }
    if (additive) {
      if (this.selected.has(entity.id)) this.selected.delete(entity.id);
      else this.selected.add(entity.id);
    } else this.selected = new Set([entity.id]);
    if (entity.kind === 'building' && entity.ownerId === view.player.id) {
      this.selectedProducerId = entity.id;
      if ((this.registry.getBuilding(entity.typeId)?.produces?.length ?? 0) > 0) this.activeTab = 'train';
    }
    this.sidebarDirty = true;
  }

  private selectRectangle(drag: DragState): void {
    const view = this.simulation.getView(this.viewPlayerId);
    const minimumX = Math.min(drag.startX, drag.currentX);
    const maximumX = Math.max(drag.startX, drag.currentX);
    const minimumY = Math.min(drag.startY, drag.currentY);
    const maximumY = Math.max(drag.startY, drag.currentY);
    const ids = view.units.filter((unit) => {
      if (unit.ownerId !== view.player.id) return false;
      const point = this.renderer.projectRenderedEntity(unit);
      return point.x >= minimumX && point.x <= maximumX && point.y >= minimumY && point.y <= maximumY;
    }).map((unit) => unit.id);
    if (!drag.shift) this.selected.clear();
    for (const id of ids) {
      if (drag.shift && this.selected.has(id)) this.selected.delete(id);
      else this.selected.add(id);
    }
    this.sidebarDirty = true;
  }

  private onKeyDown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement;
    if (event.key === 'Tab' && !this.modal.classList.contains('hidden')) {
      this.trapModalFocus(event);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      if (this.mode !== 'none') {
        this.cancelModes();
        return;
      }
      if (!this.modal.classList.contains('hidden')) {
        if (this.modalKind === 'pause') this.togglePause();
        return;
      }
      this.togglePause();
      return;
    }
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
    if (event.key.startsWith('Arrow')) {
      this.pressedKeys.add(event.key);
      event.preventDefault();
      return;
    }
    if (/^[1-9]$/.test(event.key)) {
      const digit = Number(event.key);
      if (event.ctrlKey || event.altKey) {
        this.assignGroup(digit);
        event.preventDefault();
        return;
      }
      const now = performance.now();
      const center = this.lastDigit.digit === digit && now - this.lastDigit.time < 350;
      this.recallGroup(digit, center);
      this.lastDigit = { digit, time: now };
      event.preventDefault();
      return;
    }
    if (this.paused || this.spectating) return;
    const key = event.key.toLowerCase();
    if (key === 'a') this.setMode('attackMove');
    else if (key === 'p') this.setMode('patrol');
    else if (key === 's') this.onOrderAction('stop');
    else if (key === 'h') this.onOrderAction('hold');
  }

  private onOrderAction(action: string): void {
    if (action === 'attackMove' || action === 'patrol') {
      this.setMode(action);
      return;
    }
    const view = this.simulation.getView(this.viewPlayerId);
    const unitIds = view.units.filter((unit) => unit.ownerId === this.humanId && this.selected.has(unit.id)).map((unit) => unit.id);
    if (unitIds.length === 0) return;
    this.issue({ type: action === 'hold' ? 'hold' : 'stop', playerId: this.humanId, unitIds });
  }

  private onSidebarClick(event: MouseEvent): void {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    const view = this.simulation.getView(this.viewPlayerId);
    if (action === 'enqueue') this.issue({ type: 'enqueueBuilding', playerId: view.player.id, buildingTypeId: button.dataset.id! });
    else if (action === 'place') this.beginBuildingPlacement(Number(button.dataset.order));
    else if (action === 'cancel-build') this.issue({ type: 'cancelBuilding', playerId: view.player.id, orderId: Number(button.dataset.order) });
    else if (action === 'passage') this.beginPassage(button.dataset.id!);
    else if (action === 'train' && this.selectedProducerId) this.issue({ type: 'trainUnit', playerId: view.player.id, buildingId: this.selectedProducerId, unitTypeId: button.dataset.id! });
    else if (action === 'cancel-production') this.issue({ type: 'cancelProduction', playerId: view.player.id, buildingId: Number(button.dataset.building), orderId: Number(button.dataset.order) });
    else if (action === 'mode') this.setMode(button.dataset.mode as TargetMode);
    else if (action === 'stop' || action === 'hold') this.onOrderAction(action);
    else if (action === 'repair') this.issue({ type: 'repair', playerId: view.player.id, buildingId: Number(button.dataset.building) });
  }

  private setMode(mode: TargetMode): void {
    if (this.spectating) return;
    if ((mode === 'attackMove' || mode === 'patrol')) {
      const view = this.simulation.getView(this.viewPlayerId);
      if (!view.units.some((unit) => unit.ownerId === this.humanId && this.selected.has(unit.id))) {
        this.notify('Select at least one company first.', 'error');
        return;
      }
    }
    this.mode = mode;
    this.viewport.classList.toggle('targeting', mode !== 'none');
    this.placementHint.classList.toggle('hidden', mode === 'none');
    if (mode === 'attackMove') this.placementHint.textContent = 'Attack Move: click a destination, or click an enemy to attack that exact target with all selected companies. Shift queues the order.';
    else if (mode === 'patrol') this.placementHint.textContent = 'Patrol: click a waypoint. Shift+click adds waypoints to the loop.';
    this.sidebarDirty = true;
  }

  private cancelModes(): void {
    this.mode = 'none';
    this.pendingBuildOrder = undefined;
    this.passageType = undefined;
    this.wallStart = undefined;
    this.wallPoints = [];
    this.viewport.classList.remove('targeting');
    this.placementHint.classList.add('hidden');
    this.renderer.setPlacement(undefined);
    this.renderer.setHoverTarget(undefined);
    this.sidebarDirty = true;
  }

  private beginBuildingPlacement(orderId: number): void {
    if (this.spectating) return;
    const order = this.simulation.state.players[this.humanId].buildQueue.find((candidate) => candidate.id === orderId);
    if (!order || order.status !== 'awaitingPlacement') {
      this.notify('This building is not ready for placement.', 'error');
      return;
    }
    this.pendingBuildOrder = orderId;
    this.mode = 'place';
    this.viewport.classList.add('targeting');
    this.placementHint.classList.remove('hidden');
    this.placementHint.textContent = `Place ${this.registry.getBuilding(order.buildingTypeId)?.name ?? 'building'}: click a valid tile. Esc cancels.`;
    this.updatePlacementPreview();
  }

  private beginPassage(typeId: string): void {
    if (this.spectating) return;
    const rules = this.registry.getBuilding(typeId);
    if (!rules) return;
    this.passageType = typeId;
    this.mode = rules.role === 'gate' ? 'gate' : 'wall';
    this.wallStart = undefined;
    this.wallPoints = [];
    this.viewport.classList.add('targeting');
    this.placementHint.classList.remove('hidden');
    this.placementHint.textContent = rules.role === 'gate' ? 'Gate: click one tile. Esc cancels.' : 'Wall: drag a straight line. The full price is shown before placement.';
  }

  private confirmBuildingPlacement(point: Point): void {
    if (this.pendingBuildOrder === undefined) return;
    const order = this.simulation.state.players[this.humanId].buildQueue.find((candidate) => candidate.id === this.pendingBuildOrder);
    if (!order) {
      this.cancelModes();
      return;
    }
    const rules = this.registry.getBuilding(order.buildingTypeId)!;
    const placement = { x: Math.round(point.x - (rules.width - 1) / 2), y: Math.round(point.y - (rules.height - 1) / 2) };
    const result = this.issue({ type: 'placeBuilding', playerId: this.humanId, orderId: order.id, point: placement });
    if (result.ok) this.cancelModes();
  }

  private confirmPassage(): void {
    if (!this.passageType || this.wallPoints.length === 0) return;
    const result = this.issue({ type: 'constructPassage', playerId: this.humanId, buildingTypeId: this.passageType, points: this.wallPoints });
    if (result.ok) this.cancelModes();
  }

  private straightWallLine(start: Point, end: Point): { points: Point[]; error?: string } {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const absoluteX = Math.abs(dx);
    const absoluteY = Math.abs(dy);
    let points: Point[] = [];
    if (absoluteX === 0 && absoluteY === 0) points = [start];
    else if (absoluteX >= absoluteY * 2) {
      const step = Math.sign(dx);
      for (let x = start.x; step > 0 ? x <= end.x : x >= end.x; x += step) points.push({ x, y: start.y });
    } else if (absoluteY >= absoluteX * 2) {
      const step = Math.sign(dy);
      for (let y = start.y; step > 0 ? y <= end.y : y >= end.y; y += step) points.push({ x: start.x, y });
    } else if (absoluteX === absoluteY) {
      const stepX = Math.sign(dx);
      const stepY = Math.sign(dy);
      for (let index = 0; index <= absoluteX; index += 1) points.push({ x: start.x + index * stepX, y: start.y + index * stepY });
    } else return { points: [start], error: 'Drag horizontally, vertically, or exactly diagonally.' };
    if (points.length > 128) return { points: points.slice(0, 128), error: 'A single drag is limited to 128 segments.' };
    return { points };
  }

  private buildRanges(view: GameView): Array<{ center: Point; radius: number }> {
    return view.buildings.flatMap((building) => {
      if (building.ownerId !== view.player.id || !building.active || building.constructionRemaining > 0) return [];
      const rules = this.registry.getBuilding(building.typeId);
      if (!rules || rules.buildRadius <= 0) return [];
      return [{
        center: { x: building.x + (building.width - 1) / 2, y: building.y + (building.height - 1) / 2 },
        radius: rules.buildRadius,
      }];
    });
  }

  private updatePlacementPreview(): void {
    if (!this.hover || this.mode === 'none' || this.mode === 'attackMove' || this.mode === 'patrol') {
      this.renderer.setPlacement(undefined);
      return;
    }
    const view = this.simulation.getView(this.viewPlayerId);
    let preview: PlacementPreview | undefined;
    if (this.mode === 'place' && this.pendingBuildOrder !== undefined) {
      const order = view.player.buildQueue.find((candidate) => candidate.id === this.pendingBuildOrder);
      const rules = order ? this.registry.getBuilding(order.buildingTypeId) : undefined;
      if (order && rules) {
        const point = { x: Math.round(this.hover.x - (rules.width - 1) / 2), y: Math.round(this.hover.y - (rules.height - 1) / 2) };
        const reason = validatePlacement(this.simulation.state, this.registry, view.player.id, rules, point);
        preview = { points: [point], width: rules.width, height: rules.height, valid: !reason, buildRanges: this.buildRanges(view) };
        this.placementHint.textContent = `${rules.name} · ${rules.cost} gold${reason ? ` · ${reason}` : ' · Click to place'}`;
      }
    } else if ((this.mode === 'wall' || this.mode === 'gate') && this.passageType) {
      const rules = this.registry.getBuilding(this.passageType)!;
      const line = this.wallStart && this.mode === 'wall'
        ? this.straightWallLine(this.wallStart, { x: Math.round(this.hover.x), y: Math.round(this.hover.y) })
        : { points: this.wallPoints.length > 0 ? this.wallPoints : [{ x: Math.round(this.hover.x), y: Math.round(this.hover.y) }] };
      const points = line.points;
      let reason = line.error;
      for (const point of points) reason ??= validatePlacement(this.simulation.state, this.registry, view.player.id, rules, point) ?? undefined;
      const total = rules.cost * points.length;
      if (view.player.gold < total) reason ??= `Not enough gold (${total} required).`;
      preview = { points, width: rules.width, height: rules.height, valid: !reason, buildRanges: this.buildRanges(view) };
      this.placementHint.textContent = `${rules.name} · ${points.length} segment${points.length === 1 ? '' : 's'} · ${total} gold${reason ? ` · ${reason}` : ' · Release to build'}`;
    }
    this.renderer.setPlacement(preview);
  }

  private assignGroup(group: number): void {
    const view = this.simulation.getView(this.viewPlayerId);
    const ids = view.units.filter((unit) => unit.ownerId === this.humanId && this.selected.has(unit.id)).map((unit) => unit.id);
    if (ids.length === 0) {
      this.notify('Select units before assigning a control group.', 'error');
      return;
    }
    this.controlGroups.set(group, ids);
    this.notify(`Control group ${group} assigned (${ids.length} units).`, 'good');
  }

  private recallGroup(group: number, center: boolean): void {
    const view = this.simulation.getView(this.viewPlayerId);
    const ids = (this.controlGroups.get(group) ?? []).filter((id) => view.units.some((unit) => unit.id === id && unit.ownerId === this.humanId));
    if (ids.length === 0) return;
    this.selected = new Set(ids);
    if (center) {
      const units = view.units.filter((unit) => ids.includes(unit.id));
      this.renderer.centerOn({ x: units.reduce((sum, unit) => sum + unit.x / units.length, 0), y: units.reduce((sum, unit) => sum + unit.y / units.length, 0) });
    }
    this.sidebarDirty = true;
  }

  private togglePause(): void {
    if (this.resultsShown) return;
    this.paused = !this.paused;
    this.accumulator = 0;
    this.lastFrame = performance.now();
    if (this.paused) this.showPause();
    else this.closeModal();
  }

  private openModal(content: string, kind: NonNullable<GameSession['modalKind']>, label: string): void {
    if (this.modal.classList.contains('hidden')) {
      const active = document.activeElement;
      this.modalReturnFocus = active instanceof HTMLElement && active !== document.body && this.root.contains(active)
        ? active
        : this.root.querySelector<HTMLElement>('#pause-button') ?? undefined;
    }
    this.modalKind = kind;
    this.modal.innerHTML = content;
    this.modal.setAttribute('role', 'dialog');
    this.modal.setAttribute('aria-modal', 'true');
    this.modal.setAttribute('aria-label', label);
    this.modal.setAttribute('tabindex', '-1');
    for (const sibling of Array.from(this.modal.parentElement?.children ?? [])) {
      if (sibling !== this.modal && sibling instanceof HTMLElement) sibling.inert = true;
    }
    this.modal.classList.remove('hidden');
    const target = this.modal.querySelector<HTMLElement>('[data-autofocus]')
      ?? this.modal.querySelector<HTMLElement>('button, input, select, [tabindex="0"]')
      ?? this.modal;
    target.focus({ preventScroll: true });
  }

  private trapModalFocus(event: KeyboardEvent): void {
    const focusable = Array.from(this.modal.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]',
    )).filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0);
    if (focusable.length === 0) {
      event.preventDefault();
      this.modal.focus();
      return;
    }
    const activeIndex = focusable.indexOf(document.activeElement as HTMLElement);
    if (activeIndex < 0) {
      event.preventDefault();
      (event.shiftKey ? focusable[focusable.length - 1] : focusable[0]).focus();
    } else if (event.shiftKey && activeIndex === 0) {
      event.preventDefault();
      focusable[focusable.length - 1].focus();
    } else if (!event.shiftKey && activeIndex === focusable.length - 1) {
      event.preventDefault();
      focusable[0].focus();
    }
  }

  private showPause(): void {
    this.openModal(`<div class="dialog-panel"><h2>Paused</h2><p>The simulation is stopped. No match time passes while this menu is open.</p>
      <div class="settings-row"><label for="pause-volume">Volume</label><input id="pause-volume" data-setting="volume" type="range" min="0" max="1" step="0.05" value="${this.settings.volume}"></div>
      <div class="settings-row"><label for="reduce-motion">Reduce screen shake</label><input id="reduce-motion" data-setting="reduceMotion" type="checkbox" ${this.settings.reduceMotion ? 'checked' : ''}></div>
      <div class="settings-row"><label for="render-resolution">Render resolution</label><select id="render-resolution" data-setting="resolution">${[0.75, 1, 1.25, 1.5].map((value) => `<option value="${value}" ${value === this.settings.resolution ? 'selected' : ''}>${value}×</option>`).join('')}</select></div>
      <div class="button-row"><button class="primary-button" data-modal="resume" data-autofocus>Resume</button><button class="secondary-button" data-modal="exit">Back to Skirmish</button></div></div>`, 'pause', 'Paused');
  }

  private showElimination(): void {
    this.eliminationShown = true;
    this.paused = true;
    const allies = this.simulation.state.players.filter((player) => player.team === this.simulation.state.players[this.humanId].team && player.id !== this.humanId && !player.eliminated);
    const actions = allies.length > 0
      ? '<button class="primary-button" data-modal="spectate" data-autofocus>Spectate Allies</button><button class="secondary-button" data-modal="exit">Back to Skirmish</button>'
      : '<button class="secondary-button" data-modal="exit" data-autofocus>Back to Skirmish</button>';
    this.openModal(`<div class="dialog-panel"><h2>Eliminated</h2><p>All your buildings have been destroyed. Your production and troops are removed. Your team can still win through its remaining allies.</p><div class="button-row">${actions}</div></div>`, 'elimination', 'Eliminated');
  }

  private showResults(): void {
    if (this.resultsShown) return;
    this.resultsShown = true;
    this.paused = true;
    const summary = this.simulation.getMatchSummary();
    const human = summary.players.find((player) => player.playerId === this.humanId)!;
    const won = summary.winningTeam !== 'draw' && summary.winningTeam === this.simulation.state.players[this.humanId].team;
    const title = summary.winningTeam === 'draw' ? 'Draw' : won ? 'Victory' : 'Defeat';
    this.openModal(`<div class="dialog-panel"><div class="title-kicker">Conquest Result</div><h2>${title}</h2><p>${summary.winningTeam === 'draw' ? 'All remaining teams fell in the same simulation tick.' : `Team ${Number(summary.winningTeam) + 1} destroyed every opposing building.`}</p>
      <div class="result-stats"><div class="result-stat"><small>Match duration</small><strong>${formatTime(summary.tick, this.registry.balance.ticksPerSecond)}</strong></div><div class="result-stat"><small>Gold mined</small><strong>${formatGold(human.stats.goldMined)}</strong></div><div class="result-stat"><small>Companies trained / lost</small><strong>${human.stats.companiesTrained} / ${human.stats.companiesLost}</strong></div><div class="result-stat"><small>Buildings destroyed / lost</small><strong>${human.stats.buildingsDestroyed} / ${human.stats.buildingsLost}</strong></div></div>
      <div class="button-row"><button class="primary-button" data-modal="rematch" data-autofocus>Rematch</button><button class="secondary-button" data-modal="exit">Back to Skirmish</button></div></div>`, 'results', title);
  }

  private closeModal(): void {
    this.modal.classList.add('hidden');
    this.modal.innerHTML = '';
    this.modal.removeAttribute('role');
    this.modal.removeAttribute('aria-modal');
    this.modal.removeAttribute('aria-label');
    this.modal.removeAttribute('tabindex');
    for (const sibling of Array.from(this.modal.parentElement?.children ?? [])) {
      if (sibling !== this.modal && sibling instanceof HTMLElement) sibling.inert = false;
    }
    const returnFocus = this.modalReturnFocus;
    this.modalReturnFocus = undefined;
    this.modalKind = undefined;
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  }

  private onModalClick(event: MouseEvent): void {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-modal]');
    if (!button) return;
    const action = button.dataset.modal;
    if (action === 'resume') {
      this.paused = false;
      this.lastFrame = performance.now();
      this.closeModal();
    } else if (action === 'exit') this.callbacks.onExit();
    else if (action === 'rematch') this.callbacks.onRematch(this.config);
    else if (action === 'spectate') {
      const ally = this.simulation.state.players.find((player) => player.team === this.simulation.state.players[this.humanId].team && player.id !== this.humanId && !player.eliminated);
      if (!ally) return;
      this.simulation.consumeEvents(ally.id);
      this.viewPlayerId = ally.id;
      this.spectating = true;
      this.selected.clear();
      this.paused = false;
      this.lastFrame = performance.now();
      this.closeModal();
      this.renderer.centerOn(ally.start);
      this.notify(`Spectating ${ally.name}. Orders are disabled.`, 'info');
    }
  }

  private onModalChange(event: Event): void {
    const input = event.target as HTMLInputElement | HTMLSelectElement;
    const setting = input.dataset.setting;
    if (setting === 'volume') {
      this.settings.volume = Number(input.value);
      this.sound.setVolume(this.settings.volume);
      const slider = this.root.querySelector<HTMLInputElement>('#volume-slider');
      if (slider) slider.value = input.value;
    } else if (setting === 'reduceMotion') {
      this.settings.reduceMotion = (input as HTMLInputElement).checked;
      this.renderer.reduceMotion.value = this.settings.reduceMotion;
    } else if (setting === 'resolution') {
      this.settings.resolution = Number(input.value);
      this.renderer.setResolution(this.settings.resolution);
    }
    this.saveSettings();
  }

  private saveSettings(): void {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // Storage is optional.
    }
  }
}
