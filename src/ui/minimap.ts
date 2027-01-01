import type { GameView, Point, SimulationMap } from '../simulation/types';

export interface CameraTileBounds {
  minimumX: number;
  maximumX: number;
  minimumY: number;
  maximumY: number;
}

const COLORS: Record<string, string> = {
  unknown: '#050805',
  grass: '#35472f',
  road: '#6b6248',
  forest: '#183321',
  water: '#294b5a',
  rock: '#55564f',
  bridge: '#7a6242',
};

export function drawMinimap(canvas: HTMLCanvasElement, view: GameView, camera?: CameraTileBounds): void {
  const context = canvas.getContext('2d');
  if (!context) return;
  const width = canvas.width;
  const height = canvas.height;
  const scaleX = width / view.map.width;
  const scaleY = height / view.map.height;
  context.clearRect(0, 0, width, height);
  for (let y = 0; y < view.map.height; y += 1) {
    for (let x = 0; x < view.map.width; x += 1) {
      const index = y * view.map.width + x;
      const terrain = view.explored[index] ? view.map.terrain[index] : 'unknown';
      context.fillStyle = COLORS[terrain] ?? COLORS.unknown;
      context.fillRect(x * scaleX, y * scaleY, Math.ceil(scaleX), Math.ceil(scaleY));
      if (view.explored[index] && !view.visible[index]) {
        context.fillStyle = 'rgba(3, 8, 5, 0.48)';
        context.fillRect(x * scaleX, y * scaleY, Math.ceil(scaleX), Math.ceil(scaleY));
      }
    }
  }
  for (const vein of view.map.goldVeins) {
    context.fillStyle = vein.amount < 0 ? '#8f886d' : vein.amount === 0 ? '#55564f' : '#f0d47a';
    context.fillRect(vein.x * scaleX - 1.5, vein.y * scaleY - 1.5, 3, 3);
  }
  for (const building of view.buildings) {
    const owner = view.players.find((player) => player.id === building.ownerId);
    context.fillStyle = building.lastSeen ? '#777777' : owner?.color ?? '#ffffff';
    const size = Math.max(2, building.width * scaleX);
    context.fillRect(building.x * scaleX, building.y * scaleY, size, Math.max(2, building.height * scaleY));
  }
  for (const unit of view.units) {
    const owner = view.players.find((player) => player.id === unit.ownerId);
    context.fillStyle = owner?.color ?? '#ffffff';
    context.beginPath();
    context.arc(unit.x * scaleX, unit.y * scaleY, unit.maxMembers > 1 ? 1.8 : 1.3, 0, Math.PI * 2);
    context.fill();
  }
  if (camera) {
    context.strokeStyle = '#f4ecd8';
    context.lineWidth = 1;
    context.strokeRect(camera.minimumX * scaleX, camera.minimumY * scaleY,
      (camera.maximumX - camera.minimumX) * scaleX, (camera.maximumY - camera.minimumY) * scaleY);
  }
}

export function minimapToTile(canvas: HTMLCanvasElement, clientX: number, clientY: number, map: SimulationMap): Point {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(map.width - 1, (clientX - bounds.left) / bounds.width * map.width)),
    y: Math.max(0, Math.min(map.height - 1, (clientY - bounds.top) / bounds.height * map.height)),
  };
}
