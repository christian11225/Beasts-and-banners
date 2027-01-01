import './styles.css';
import { createGameRegistry, isMapId, listSimulationMaps, toSimulationMap } from '../game-data/adapter';
import type { SkirmishConfig } from '../simulation/types';
import { GameSession } from './game';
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

function destroyGame(): void {
  activeGame?.destroy();
  activeGame = undefined;
}

function showMenu(): void {
  destroyGame();
  showMainMenu(root, maps, {
    onStart: (config, setup) => void startGame(config, setup),
    onBack: showMenu,
    onHelp: () => showHelp(root, showMenu),
  });
}

function showSetup(): void {
  destroyGame();
  lastSetup = loadSetup(maps);
  showSkirmishSetup(root, maps, lastSetup, {
    onStart: (config, setup) => void startGame(config, setup),
    onBack: showMenu,
  });
}

async function startGame(config: SkirmishConfig, setup: SkirmishSetup): Promise<void> {
  destroyGame();
  lastSetup = setup;
  saveSetup(setup);
  if (!isMapId(config.mapId)) {
    showSetup();
    return;
  }
  root.innerHTML = '<main class="screen"><div class="menu-shell"><div class="menu-panel"><h1 class="game-title" style="font-size:42px">Loading The Stonewild</h1><p class="title-subtitle">Preparing the battlefield and original procedural sprites…</p></div></div></main>';
  const game = new GameSession(root, config, toSimulationMap(config.mapId), registry, {
    onExit: showSetup,
    onRematch: (rematchConfig) => void startGame(rematchConfig, lastSetup),
  });
  activeGame = game;
  try {
    await game.start();
  } catch (error) {
    console.error(error);
    game.destroy();
    activeGame = undefined;
    root.innerHTML = `<main class="screen"><div class="menu-shell"><div class="dialog-panel"><h2>Unable to Start the Match</h2><p class="error-text">${error instanceof Error ? error.message : 'The WebGL renderer could not be initialized.'}</p><p>Beasts &amp; Banners requires WebGL in a current desktop browser. No match was started.</p><button class="primary-button" id="error-back">Back to Skirmish</button></div></div></main>`;
    root.querySelector('#error-back')?.addEventListener('click', showSetup);
  }
}

showMainMenu(root, maps, {
  onStart: (config, setup) => void startGame(config, setup),
  onBack: showMenu,
  onHelp: () => showHelp(root, showMenu),
});

window.addEventListener('beforeunload', () => destroyGame());
