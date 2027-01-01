import './styles.css';
import { createGameRegistry, isMapId, listSimulationMaps, toSimulationMap } from '../game-data/adapter';
import type { SkirmishConfig } from '../simulation/types';
import type { GameSession } from './game';
import {
  loadSetup,
  saveSetup,
  showHelp,
  showMainMenu,
  showSkirmishSetup,
  type SkirmishSetup,
} from './menu';

const rootElement = document.querySelector<HTMLElement>('#app');
if (!rootElement) throw new Error('Missing #app root element.');
const root: HTMLElement = rootElement;

const maps = listSimulationMaps();
const registry = createGameRegistry();
let activeGame: GameSession | undefined;
let lastSetup: SkirmishSetup = loadSetup(maps);
let gameGeneration = 0;

function destroyGame(): void {
  gameGeneration += 1;
  activeGame?.destroy();
  activeGame = undefined;
}

function showMenu(): void {
  destroyGame();
  showMainMenu(root, maps, {
    onStart: (config, setup, options) => void startGame(config, setup, options?.persistSetup ?? true),
    onBack: showMenu,
    onHelp: () => showHelp(root, showMenu),
  });
}

function showSetup(): void {
  destroyGame();
  lastSetup = loadSetup(maps);
  showSkirmishSetup(root, maps, lastSetup, {
    onStart: (config, setup, options) => void startGame(config, setup, options?.persistSetup ?? true),
    onBack: showMenu,
  });
}

async function startGame(config: SkirmishConfig, setup: SkirmishSetup, persistSetup = true): Promise<void> {
  destroyGame();
  const generation = gameGeneration;
  lastSetup = setup;
  if (!isMapId(config.mapId)) {
    showSetup();
    return;
  }
  if (persistSetup) saveSetup(setup);
  root.innerHTML = '<main class="screen"><div class="menu-shell"><div class="menu-panel"><h1 class="game-title" style="font-size:42px">Loading The Stonewild</h1><p class="title-subtitle">Preparing the battlefield and original procedural sprites…</p></div></div></main>';
  let game: GameSession | undefined;
  try {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (generation !== gameGeneration) return;
    const { GameSession: GameSessionConstructor } = await import('./game');
    if (generation !== gameGeneration) return;
    game = new GameSessionConstructor(root, config, toSimulationMap(config.mapId), registry, {
      onExit: showSetup,
      onRematch: (rematchConfig) => void startGame(rematchConfig, setup, false),
    });
    activeGame = game;
    await game.start();
    if (generation !== gameGeneration) {
      game.destroy();
      if (activeGame === game) activeGame = undefined;
    }
  } catch (error) {
    if (generation !== gameGeneration) {
      game?.destroy();
      return;
    }
    console.error(error);
    game?.destroy();
    if (activeGame === game) activeGame = undefined;
    root.innerHTML = `<main class="screen"><div class="menu-shell"><div class="dialog-panel"><h2>Unable to Start the Match</h2><p class="error-text">${error instanceof Error ? error.message : 'The WebGL renderer could not be initialized.'}</p><p>Beasts &amp; Banners requires WebGL in a current desktop browser. No match was started.</p><button class="primary-button" id="error-back">Back to Skirmish</button></div></div></main>`;
    root.querySelector('#error-back')?.addEventListener('click', showSetup);
  }
}

showMainMenu(root, maps, {
  onStart: (config, setup, options) => void startGame(config, setup, options?.persistSetup ?? true),
  onBack: showMenu,
  onHelp: () => showHelp(root, showMenu),
});

window.addEventListener('beforeunload', () => destroyGame());
