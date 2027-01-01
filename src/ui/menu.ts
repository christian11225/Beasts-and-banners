import { validateSkirmishConfig, TEAM_COLORS } from '../simulation/state';
import type { AiDifficulty, FactionId, SimulationMap, SkirmishConfig } from '../simulation/types';

export type RowControl = 'human' | 'ai' | 'closed';

export interface SkirmishRow {
  slot: number;
  control: RowControl;
  faction: FactionId;
  team: number;
  startPositionId: string;
  difficulty: AiDifficulty;
}

export interface SkirmishSetup {
  mapId: string;
  rows: SkirmishRow[];
}

interface SetupCallbacks {
  onStart(config: SkirmishConfig, setup: SkirmishSetup, options?: { persistSetup?: boolean }): void;
  onBack(): void;
}

const STORAGE_KEY = 'beasts-and-banners.skirmish.v1';
const FACTIONS: Array<{ id: FactionId; name: string }> = [
  { id: 'humans', name: 'The Ironbound Crown' },
  { id: 'orcs', name: 'The Ashvein Clans' },
  { id: 'elves', name: 'The Thornveil Enclave' },
];

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  })[character] ?? character);
}

function defaultRow(slot: number): SkirmishRow {
  return {
    slot,
    control: slot === 0 ? 'human' : slot === 1 ? 'ai' : 'closed',
    faction: slot === 1 ? 'orcs' : 'humans',
    team: slot === 0 ? 0 : slot === 1 ? 1 : slot,
    startPositionId: 'auto',
    difficulty: 'normal',
  };
}

export function defaultSetup(map: SimulationMap): SkirmishSetup {
  return { mapId: map.id, rows: Array.from({ length: map.starts.length }, (_, slot) => defaultRow(slot)) };
}

export function loadSetup(maps: SimulationMap[]): SkirmishSetup {
  const fallback = defaultSetup(maps[0]);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as SkirmishSetup;
    const map = maps.find((candidate) => candidate.id === parsed.mapId) ?? maps[0];
    if (!Array.isArray(parsed.rows)) return defaultSetup(map);
    const rows = Array.from({ length: map.starts.length }, (_, slot) => {
      const saved = parsed.rows.find((row) => row.slot === slot);
      const row = { ...defaultRow(slot), ...saved, slot };
      if (!['human', 'ai', 'closed'].includes(row.control)) row.control = defaultRow(slot).control;
      if (!['humans', 'orcs', 'elves'].includes(row.faction)) row.faction = 'humans';
      if (!['easy', 'normal', 'hard'].includes(row.difficulty)) row.difficulty = 'normal';
      if (row.startPositionId !== 'auto' && !map.starts.some((start) => start.id === row.startPositionId)) row.startPositionId = 'auto';
      row.team = Math.max(0, Math.min(7, Math.round(Number(row.team) || 0)));
      return row;
    });
    return { mapId: map.id, rows: ensurePlayableRows(rows) };
  } catch {
    return fallback;
  }
}

export function saveSetup(setup: SkirmishSetup): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(setup));
  } catch {
    // The game remains playable when storage is blocked.
  }
}

export function setupToConfig(setup: SkirmishSetup, map: SimulationMap, seed = createSeed()): SkirmishConfig {
  return {
    mapId: map.id,
    seed,
    players: setup.rows
      .filter((row) => row.control !== 'closed')
      .map((row) => ({
        slot: row.slot,
        faction: row.faction,
        team: row.team,
        control: row.control === 'human' ? 'human' : 'ai',
        difficulty: row.difficulty,
        startPositionId: row.startPositionId === 'auto' ? undefined : row.startPositionId,
        name: row.control === 'human' ? 'Commander' : `AI ${row.slot + 1}`,
      })),
  };
}

export function createSeed(): number {
  if (import.meta.env.DEV && typeof window !== 'undefined') {
    const requested = Number(new URLSearchParams(window.location.search).get('seed'));
    if (Number.isInteger(requested) && requested > 0 && requested <= 0xffffffff) return requested;
  }
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);
  return values[0] || 1;
}

export function showMainMenu(root: HTMLElement, maps: SimulationMap[], callbacks: SetupCallbacks & { onHelp(): void }): void {
  const setup = loadSetup(maps);
  root.innerHTML = `
    <main class="screen">
      <div class="menu-shell">
        <header class="title-lockup">
          <div class="title-kicker">A company-scale RTS in The Stonewild</div>
          <h1 class="game-title">Beasts <span>&</span> Banners</h1>
          <p class="title-subtitle">Train ten soldiers with one click. Command the whole company with one order. Hold the line, raid the gold road, and break the enemy Keep.</p>
        </header>
        <div class="menu-panel">
          <button class="menu-button" id="skirmish-button">Skirmish<small>Local singleplayer with AI allies and opponents</small></button>
          <button class="menu-button" id="quick-button">Quick Start<small>Human vs Normal AI on Ember Crossing</small></button>
          <button class="menu-button" id="help-button">How to Play<small>Controls, economy, companies and counters</small></button>
        </div>
        <p class="muted" style="text-align:center;font-size:12px;margin-top:18px">Original world · Original procedural artwork · No account required</p>
      </div>
      <div class="touch-warning"><p>The current version requires a keyboard and mouse. Please open Beasts &amp; Banners on a desktop browser.</p></div>
    </main>`;
  root.querySelector('#skirmish-button')?.addEventListener('click', () => showSkirmishSetup(root, maps, setup, callbacks));
  root.querySelector('#help-button')?.addEventListener('click', callbacks.onHelp);
  root.querySelector('#quick-button')?.addEventListener('click', () => {
    const map = maps.find((candidate) => candidate.size === 'small') ?? maps[0];
    const quick = defaultSetup(map);
    quick.rows.forEach((row, index) => {
      row.control = index === 0 ? 'human' : index === 1 ? 'ai' : 'closed';
      row.team = index;
      row.difficulty = 'normal';
    });
    callbacks.onStart(setupToConfig(quick, map), quick, { persistSetup: false });
  });
}

export function showSkirmishSetup(root: HTMLElement, maps: SimulationMap[], initial: SkirmishSetup, callbacks: SetupCallbacks): void {
  let setup = normalizeSetup(initial, maps);
  const render = (message = ''): void => {
    const active = document.activeElement instanceof HTMLElement && root.contains(document.activeElement)
      ? document.activeElement
      : undefined;
    const focusSelector = active?.dataset.row && active.dataset.rowField
      ? `[data-row="${CSS.escape(active.dataset.row)}"][data-row-field="${CSS.escape(active.dataset.rowField)}"]`
      : active?.dataset.map
        ? `[data-map="${CSS.escape(active.dataset.map)}"]`
        : active?.dataset.preset
          ? `[data-preset="${CSS.escape(active.dataset.preset)}"]`
          : active?.id
            ? `#${CSS.escape(active.id)}`
            : undefined;
    const map = maps.find((candidate) => candidate.id === setup.mapId) ?? maps[0];
    setup.mapId = map.id;
    root.innerHTML = `
      <main class="screen">
        <div class="setup-shell">
          <header class="setup-header">
            <div><div class="title-kicker">Local singleplayer</div><h1>Skirmish Setup</h1></div>
            <button class="secondary-button" id="back-button">Back</button>
          </header>
          <div class="setup-layout">
            <section class="setup-panel">
              <h2>1. Choose a battlefield</h2>
              <div class="map-grid">${maps.map((candidate) => mapCard(candidate, setup.mapId)).join('')}</div>
              <p class="map-description" id="map-description">${escapeHtml(map.description)}</p>
              <h2 style="margin-top:18px">2. Choose a preset</h2>
              <div class="preset-row">
                ${presetButton('1v1', 2, map.starts.length)}
                ${presetButton('2v2', 4, map.starts.length)}
                ${presetButton('4v4', 8, map.starts.length)}
                ${presetButton('ffa', map.starts.length, map.starts.length, 'Free-for-All')}
              </div>
              <h2>3. Configure each slot</h2>
              <div class="slot-list">${setup.rows.map((row) => slotRow(row, map)).join('')}</div>
            </section>
            <aside class="setup-panel">
              <h2>Match Orders</h2>
              <p class="setup-note">Conquest is the only victory condition. Destroy every enemy building except walls and gates; a fallen Keep alone no longer eliminates its owner. Exactly one human is required; all other active slots are AI.</p>
              <div class="command-detail"><strong>AI difficulty</strong><br>Easy builds a defensive force with towers, cavalry and a wall line, and only sends an occasional single-company raid at visible nearby enemies. Normal uses slower production and army limits. Hard reacts faster, builds counters and withdraws from fortified gates to prepare siege. Every difficulty builds a defensive wall line with a gate once its army is established. All AI players use the same fog of war as you.</div>
              <div class="command-detail"><strong>Start positions</strong><br>Auto prevents duplicate spawns and keeps allies reasonably close. You can also choose a specific position per row.</div>
              <p class="error-text" id="setup-error" role="alert">${escapeHtml(message)}</p>
              <div class="setup-actions">
                <button class="primary-button" id="start-button">Start Match</button>
                <button class="secondary-button" id="save-button">Save Setup</button>
              </div>
              <p class="setup-note" id="save-status">Settings and the last setup are stored only in this browser.</p>
            </aside>
          </div>
        </div>
      </main>`;
    drawPreviews(root, maps);
    bind();
    if (focusSelector) root.querySelector<HTMLElement>(focusSelector)?.focus({ preventScroll: true });
  };

  const bind = (): void => {
    root.querySelector('#back-button')?.addEventListener('click', callbacks.onBack);
    root.querySelectorAll<HTMLButtonElement>('[data-map]').forEach((button) => button.addEventListener('click', () => {
      const map = maps.find((candidate) => candidate.id === button.dataset.map)!;
      setup = normalizeSetup({ ...setup, mapId: map.id, rows: resizeRows(setup.rows, map.starts.length) }, maps);
      saveSetup(setup);
      render();
    }));
    root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((button) => button.addEventListener('click', () => {
      applyPreset(setup, button.dataset.preset!);
      saveSetup(setup);
      render();
    }));
    root.querySelectorAll<HTMLSelectElement>('[data-row-field]').forEach((select) => select.addEventListener('change', () => {
      const slot = Number(select.dataset.row);
      const row = setup.rows[slot];
      const field = select.dataset.rowField as keyof SkirmishRow;
      const previousHuman = setup.rows.find((candidate) => candidate.control === 'human');
      if (field === 'control' && select.value !== 'human' && previousHuman?.slot === slot) {
        render('Exactly one human player is required. Make another row Human first.');
        return;
      }
      if (field === 'control' && select.value === 'human') {
        for (const candidate of setup.rows) if (candidate.control === 'human') candidate.control = 'ai';
      }
      const value = field === 'team' || field === 'slot' ? Number(select.value) : select.value;
      (row[field] as string | number) = value;
      if (field === 'startPositionId' && row.startPositionId !== 'auto') {
        for (const candidate of setup.rows) {
          if (candidate.slot !== slot && candidate.startPositionId === row.startPositionId) candidate.startPositionId = 'auto';
        }
      }
      saveSetup(setup);
      render();
    }));
    root.querySelector('#save-button')?.addEventListener('click', () => {
      saveSetup(setup);
      const status = root.querySelector('#save-status');
      if (status) status.textContent = 'Setup saved in this browser.';
    });
    root.querySelector('#start-button')?.addEventListener('click', () => {
      const map = maps.find((candidate) => candidate.id === setup.mapId) ?? maps[0];
      const config = setupToConfig(setup, map);
      const error = validateSkirmishConfig(config, map);
      if (error) {
        render(error);
        return;
      }
      saveSetup(setup);
      callbacks.onStart(config, setup);
    });
  };
  render();
}

export function showHelp(root: HTMLElement, onBack: () => void): void {
  root.innerHTML = `
    <main class="screen"><div class="setup-shell">
      <header class="setup-header"><div><div class="title-kicker">Field Manual</div><h1>How to Play</h1></div><button class="secondary-button" id="help-back">Back</button></header>
      <div class="help-grid">
        <section><h3>Quick Start</h3><ol><li>Select your starting company and scout.</li><li>Open <strong>Build</strong>, choose <strong>Gold Yard</strong>, wait for fabrication, then place it near your Keep.</li><li>The included Gold Cart automatically finds a known reachable vein. Protect its route.</li><li>Build a Barracks. One training order produces ten visible soldiers.</li><li>Scout a second vein, expand with a Base Camp (placeable anywhere visible), and destroy every enemy building except walls and gates.</li></ol></section>
        <section><h3>Selection & Camera</h3><p><strong>Left click / drag</strong> selects companies. <strong>Shift</strong> adds or removes them. <strong>Double click</strong> selects the same type on screen.</p><p><strong>Middle drag</strong> or arrow keys pans. The wheel zooms around the pointer. Click the minimap to jump. <strong>Ctrl + 1–9</strong> assigns a control group; press the number to recall it.</p></section>
        <section><h3>Orders</h3><p><strong>Right click</strong> moves or attacks. <strong>A + click</strong> is Attack Move; click directly on an enemy to attack that exact target with all selected companies (marked with a red target ring). <strong>P + click</strong> sets Patrol. <strong>S</strong> stops and <strong>H</strong> holds position.</p><p><strong>Shift + order</strong> queues the order. <strong>Esc</strong> cancels placement/targeting first, then opens pause.</p></section>
        <section><h3>Economy & Counters</h3><p>Gold is the only resource. Carts load and unload automatically; veins are finite. Companies share health, lose visible members, and deal less damage as survivors fall.</p><p>Pikes stop cavalry and beasts. Rams break gates and walls. Trebuchets and ballistas need space and setup. Towers support an army but do not win a match alone.</p></section>
      </div>
    </div></main>`;
  root.querySelector('#help-back')?.addEventListener('click', onBack);
}

function normalizeSetup(setup: SkirmishSetup, maps: SimulationMap[]): SkirmishSetup {
  const map = maps.find((candidate) => candidate.id === setup.mapId) ?? maps[0];
  return { mapId: map.id, rows: ensurePlayableRows(resizeRows(setup.rows, map.starts.length)) };
}

function resizeRows(rows: SkirmishRow[], length: number): SkirmishRow[] {
  return Array.from({ length }, (_, slot) => ({ ...defaultRow(slot), ...rows.find((row) => row.slot === slot), slot }));
}

function ensurePlayableRows(rows: SkirmishRow[]): SkirmishRow[] {
  const humans = rows.filter((row) => row.control === 'human');
  const retainedHuman = humans[0];
  for (const row of humans.slice(1)) row.control = 'ai';
  if (!retainedHuman) {
    const promoted = rows.find((row) => row.control !== 'closed') ?? rows[0];
    if (promoted) promoted.control = 'human';
  }
  const human = rows.find((row) => row.control === 'human');
  if (!human) return rows;

  let opponent = rows.find((row) => row.slot !== human.slot && row.control === 'ai');
  if (!opponent) {
    opponent = rows.find((row) => row.slot !== human.slot);
    if (opponent) opponent.control = 'ai';
  }
  const active = rows.filter((row) => row.control !== 'closed');
  if (active.length > 1 && new Set(active.map((row) => row.team)).size === 1) {
    const other = active.find((row) => row.slot !== human.slot);
    if (other) other.team = (human.team + 1) % 8;
  }
  return rows;
}

function mapCard(map: SimulationMap, selected: string): string {
  return `<button class="map-card ${map.id === selected ? 'selected' : ''}" data-map="${escapeHtml(map.id)}">
    <canvas class="map-preview" width="256" height="128" data-preview="${escapeHtml(map.id)}"></canvas>
    <span class="map-card-copy"><strong>${escapeHtml(map.name)}</strong><small>${map.size === 'small' ? 'Small' : map.size === 'medium' ? 'Medium' : 'Large'} · ${map.starts.length} slots · ${map.width}×${map.height}</small></span>
  </button>`;
}

function presetButton(preset: string, required: number, available: number, label = preset.toUpperCase()): string {
  return `<button class="secondary-button" data-preset="${preset}" ${required > available ? 'disabled title="This map has too few slots"' : ''}>${label}</button>`;
}

function slotRow(row: SkirmishRow, map: SimulationMap): string {
  const closed = row.control === 'closed';
  return `<div class="slot-row ${closed ? 'closed' : ''}">
    <div class="slot-number" style="color:${TEAM_COLORS[row.team % TEAM_COLORS.length]}">${row.slot + 1}</div>
    <select data-row="${row.slot}" data-row-field="control" aria-label="Slot ${row.slot + 1} control">
      ${option('human', 'Human', row.control)}${option('ai', 'AI', row.control)}${option('closed', 'Closed', row.control)}
    </select>
    <select data-row="${row.slot}" data-row-field="faction" aria-label="Slot ${row.slot + 1} faction" ${closed ? 'disabled' : ''}>
      ${FACTIONS.map((faction) => option(faction.id, faction.name, row.faction)).join('')}
    </select>
    <select data-row="${row.slot}" data-row-field="team" aria-label="Slot ${row.slot + 1} team" ${closed ? 'disabled' : ''}>
      ${Array.from({ length: 8 }, (_, team) => option(String(team), `Team ${team + 1}`, String(row.team))).join('')}
    </select>
    <select data-row="${row.slot}" data-row-field="startPositionId" aria-label="Slot ${row.slot + 1} start" ${closed ? 'disabled' : ''}>
      ${option('auto', 'Auto', row.startPositionId)}${map.starts.map((start) => option(start.id, start.name, row.startPositionId)).join('')}
    </select>
    <select data-row="${row.slot}" data-row-field="difficulty" aria-label="Slot ${row.slot + 1} AI difficulty" ${row.control !== 'ai' ? 'disabled' : ''}>
      ${option('easy', 'Easy', row.difficulty)}${option('normal', 'Normal', row.difficulty)}${option('hard', 'Hard', row.difficulty)}
    </select>
  </div>`;
}

function option(value: string, label: string, selected: string): string {
  return `<option value="${escapeHtml(value)}" ${value === selected ? 'selected' : ''}>${escapeHtml(label)}</option>`;
}

function applyPreset(setup: SkirmishSetup, preset: string): void {
  const active = preset === '1v1' ? 2 : preset === '2v2' ? 4 : preset === '4v4' ? 8 : setup.rows.length;
  setup.rows.forEach((row, index) => {
    row.control = index === 0 ? 'human' : index < active ? 'ai' : 'closed';
    row.team = preset === 'ffa' ? index : preset === '1v1' ? index : index < active / 2 ? 0 : 1;
    row.startPositionId = 'auto';
    if (row.control === 'ai') row.difficulty = 'normal';
  });
}

function drawPreviews(root: HTMLElement, maps: SimulationMap[]): void {
  for (const map of maps) {
    const canvas = root.querySelector<HTMLCanvasElement>(`[data-preview="${map.id}"]`);
    const context = canvas?.getContext('2d');
    if (!canvas || !context) continue;
    const scale = Math.min(canvas.width / map.width, canvas.height / map.height);
    const offsetX = (canvas.width - map.width * scale) / 2;
    const offsetY = (canvas.height - map.height * scale) / 2;
    const colors: Record<string, string> = { grass: '#35472f', road: '#6b6248', forest: '#183321', water: '#294b5a', rock: '#55564f', bridge: '#7a6242', unknown: '#050805' };
    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        context.fillStyle = colors[map.terrain[y * map.width + x]] ?? colors.unknown;
        context.fillRect(offsetX + x * scale, offsetY + y * scale, Math.ceil(scale), Math.ceil(scale));
      }
    }
    for (const vein of map.goldVeins) {
      context.fillStyle = '#f0d47a';
      context.fillRect(offsetX + vein.x * scale - 2, offsetY + vein.y * scale - 2, 5, 5);
    }
    map.starts.forEach((start, index) => {
      context.beginPath();
      context.arc(offsetX + start.x * scale, offsetY + start.y * scale, 4, 0, Math.PI * 2);
      context.fillStyle = TEAM_COLORS[index % TEAM_COLORS.length];
      context.fill();
      context.strokeStyle = '#fff3d4';
      context.stroke();
    });
  }
}
