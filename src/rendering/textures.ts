import { Texture } from 'pixi.js';
import type { BuildingRules, UnitRules } from '../simulation/rules';
import type { PlayerState } from '../simulation/types';

const cache = new Map<string, Texture>();

/** Alpha channel per procedural texture, used for pixel-accurate picking. */
const alphaMasks = new WeakMap<Texture, { width: number; height: number; data: Uint8Array }>();

type Canvas = HTMLCanvasElement;
type Context = CanvasRenderingContext2D;

function canvasTexture(key: string, width: number, height: number, draw: (context: Context) => void): Texture {
  const cached = cache.get(key);
  if (cached) return cached;
  const canvas: Canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D is unavailable for procedural textures.');
  draw(context);
  const texture = Texture.from(canvas);
  const image = context.getImageData(0, 0, width, height);
  const alpha = new Uint8Array(width * height);
  for (let index = 0; index < alpha.length; index += 1) alpha[index] = image.data[index * 4 + 3];
  alphaMasks.set(texture, { width, height, data: alpha });
  cache.set(key, texture);
  return texture;
}

/**
 * Alpha (0-255) of a procedural texture at pixel (x, y). Returns 0 outside
 * the texture and 255 for textures without a recorded mask, so unknown
 * textures keep the old rectangle hit behavior.
 */
export function textureAlphaAt(texture: Texture, x: number, y: number): number {
  const mask = alphaMasks.get(texture);
  if (!mask) return 255;
  const px = Math.floor(x);
  const py = Math.floor(y);
  if (px < 0 || py < 0 || px >= mask.width || py >= mask.height) return 0;
  return mask.data[py * mask.width + px];
}

/** Wall/gate colors for the procedural connector rendering. */
export interface WallPalette {
  body: number;
  top: number;
  team: number;
}

/** Faction-flavored wall colors matching the building textures. */
export function wallPalette(rules: BuildingRules, teamColor: string): WallPalette {
  const team = Number.parseInt(teamColor.replace('#', ''), 16);
  if (rules.role === 'gate') {
    if (rules.faction === 'orcs') return { body: 0x55585a, top: 0x6e7173, team };
    if (rules.faction === 'elves') return { body: 0xa7b8a2, top: 0xc2cdbd, team };
    return { body: 0xb8bec2, top: 0xd0c5a5, team };
  }
  if (rules.faction === 'orcs') return { body: 0x65462f, top: 0x7d5a3d, team };
  if (rules.faction === 'elves') return { body: 0x3f5b3c, top: 0x58734a, team };
  return { body: 0x777b76, top: 0x8b8e86, team };
}

function ellipse(context: Context, x: number, y: number, rx: number, ry: number, color: string): void {
  context.beginPath();
  context.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  context.fillStyle = color;
  context.fill();
}

function rectangle(context: Context, x: number, y: number, width: number, height: number, color: string): void {
  context.fillStyle = color;
  context.fillRect(x, y, width, height);
}

function line(context: Context, points: number[][], color: string, width = 3): void {
  context.beginPath();
  context.moveTo(points[0][0], points[0][1]);
  for (const point of points.slice(1)) context.lineTo(point[0], point[1]);
  context.strokeStyle = color;
  context.lineWidth = width;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.stroke();
}

function polygon(context: Context, points: number[][], color: string): void {
  context.beginPath();
  context.moveTo(points[0][0], points[0][1]);
  for (const point of points.slice(1)) context.lineTo(point[0], point[1]);
  context.closePath();
  context.fillStyle = color;
  context.fill();
}

function shadow(context: Context, width = 22): void {
  ellipse(context, 32, 55, width, 6, 'rgba(0,0,0,0.28)');
}

function factionPalette(faction: string): { cloth: string; metal: string; accent: string; beast: string } {
  if (faction === 'orcs') return { cloth: '#65453a', metal: '#55585a', accent: '#b86b45', beast: '#4c5b45' };
  if (faction === 'elves') return { cloth: '#36583f', metal: '#a7b8a2', accent: '#d2bd72', beast: '#8b6f4c' };
  return { cloth: '#405d78', metal: '#b8bec2', accent: '#e0cf9c', beast: '#76568a' };
}

function drawMount(context: Context, faction: string, palette: ReturnType<typeof factionPalette>): void {
  const color = faction === 'orcs' ? '#5b4638' : faction === 'elves' ? '#a58a64' : palette.beast;
  ellipse(context, 31, 40, 17, 9, color);
  rectangle(context, 20, 43, 4, 11, color);
  rectangle(context, 39, 43, 4, 11, color);
  if (faction === 'orcs') {
    polygon(context, [[43, 35], [53, 38], [48, 44], [40, 42]], color);
    line(context, [[47, 40], [52, 34]], '#e7d8b4', 2);
  } else if (faction === 'elves') {
    polygon(context, [[42, 35], [50, 26], [52, 29], [47, 40]], color);
    line(context, [[48, 28], [45, 20]], '#6d5138', 2);
    line(context, [[50, 28], [54, 20]], '#6d5138', 2);
  } else {
    polygon(context, [[43, 34], [50, 25], [54, 28], [48, 41]], color);
    line(context, [[48, 27], [47, 20]], color, 3);
  }
}

function drawSoldier(context: Context, unit: UnitRules, teamColor: string, variant: number): void {
  const palette = factionPalette(unit.faction);
  shadow(context, unit.role === 'cavalry' ? 25 : 16);
  if (unit.role === 'cavalry' || unit.role === 'scout') drawMount(context, unit.faction, palette);
  const offset = (variant - 1) * 1.5;
  const riderY = unit.role === 'cavalry' || unit.role === 'scout' ? 17 : 25;
  ellipse(context, 32 + offset, riderY, 5, 5, unit.faction === 'orcs' ? '#7d8b62' : '#d2b294');
  polygon(context, [[26 + offset, riderY + 5], [38 + offset, riderY + 5], [41 + offset, riderY + 20], [24 + offset, riderY + 20]], palette.cloth);
  rectangle(context, 25 + offset, riderY + 18, 5, 10, '#272b2a');
  rectangle(context, 35 + offset, riderY + 18, 5, 10, '#272b2a');
  rectangle(context, 25 + offset, riderY + 7, 14, 3, teamColor);
  if (unit.role === 'ranged') {
    context.beginPath();
    context.arc(43 + offset, riderY + 11, 10, -Math.PI / 2, Math.PI / 2);
    context.strokeStyle = palette.accent;
    context.lineWidth = 2;
    context.stroke();
    line(context, [[43 + offset, riderY + 1], [43 + offset, riderY + 21]], '#d8d1b8', 1);
    line(context, [[34 + offset, riderY + 11], [52 + offset, riderY + 11]], '#d8d1b8', 1);
  } else {
    line(context, [[40 + offset, riderY + 8], [49 + offset, riderY - 5]], palette.metal, 2);
    ellipse(context, 23 + offset, riderY + 13, 6, 9, palette.metal);
    ellipse(context, 23 + offset, riderY + 13, 3, 5, teamColor);
  }
  if (unit.id.includes('pike') || unit.id.includes('spear') || unit.id.includes('warden')) {
    line(context, [[45 + offset, riderY + 22], [45 + offset, riderY - 15]], '#b8a67c', 2);
    polygon(context, [[45 + offset, riderY - 18], [42 + offset, riderY - 12], [48 + offset, riderY - 12]], palette.metal);
  }
}

function drawSiege(context: Context, unit: UnitRules, teamColor: string): void {
  const palette = factionPalette(unit.faction);
  shadow(context, 27);
  if (unit.id.includes('ram')) {
    rectangle(context, 12, 32, 40, 17, palette.cloth);
    polygon(context, [[10, 33], [32, 18], [54, 33]], palette.metal);
    line(context, [[7, 43], [58, 43]], '#6e4c2f', 5);
    polygon(context, [[54, 39], [63, 43], [54, 47]], palette.metal);
    ellipse(context, 20, 51, 6, 6, '#292d2c');
    ellipse(context, 44, 51, 6, 6, '#292d2c');
  } else if (unit.id.includes('trebuchet')) {
    rectangle(context, 15, 45, 36, 7, '#6b4a30');
    line(context, [[22, 47], [32, 20], [43, 47]], '#7b5936', 4);
    line(context, [[18, 28], [50, 12]], '#a88a55', 4);
    ellipse(context, 51, 13, 5, 5, '#4a4d4c');
    ellipse(context, 21, 52, 6, 6, '#292d2c');
    ellipse(context, 45, 52, 6, 6, '#292d2c');
  } else {
    rectangle(context, 13, 42, 40, 8, '#65472f');
    line(context, [[18, 45], [32, 24], [48, 45]], '#806143', 4);
    line(context, [[17, 26], [52, 26]], palette.metal, 3);
    line(context, [[32, 26], [55, 15]], '#d5c49a', 2);
    ellipse(context, 20, 52, 6, 6, '#292d2c');
    ellipse(context, 45, 52, 6, 6, '#292d2c');
  }
  rectangle(context, 28, 35, 10, 3, teamColor);
}

function drawBeast(context: Context, unit: UnitRules, teamColor: string): void {
  const palette = factionPalette(unit.faction);
  shadow(context, 29);
  if (unit.id.includes('golem')) {
    polygon(context, [[18, 48], [14, 30], [24, 12], [40, 10], [50, 28], [46, 49]], '#666b68');
    polygon(context, [[24, 12], [40, 10], [36, 25], [20, 28]], '#7d827d');
    rectangle(context, 20, 47, 10, 9, '#555b58');
    rectangle(context, 36, 47, 10, 9, '#555b58');
    line(context, [[16, 29], [5, 43]], '#666b68', 8);
    line(context, [[48, 28], [59, 42]], '#666b68', 8);
    rectangle(context, 25, 20, 5, 3, teamColor);
    rectangle(context, 36, 20, 5, 3, teamColor);
  } else {
    ellipse(context, 31, 36, 24, 15, palette.beast);
    ellipse(context, 49, 30, 11, 11, palette.beast);
    line(context, [[55, 34], [60, 48], [54, 52]], palette.beast, 6);
    line(context, [[53, 38], [63, 40]], '#e8ddbd', 2);
    rectangle(context, 15, 44, 6, 12, palette.beast);
    rectangle(context, 40, 44, 6, 12, palette.beast);
    polygon(context, [[20, 24], [43, 24], [40, 34], [23, 34]], palette.cloth);
    rectangle(context, 22, 25, 20, 3, teamColor);
    ellipse(context, 28, 20, 3, 3, '#d2b294');
    ellipse(context, 38, 20, 3, 3, '#d2b294');
    line(context, [[25, 22], [20, 12]], '#d2bd72', 1);
    line(context, [[40, 22], [47, 12]], '#d2bd72', 1);
  }
}

export function unitTexture(unit: UnitRules, player: Pick<PlayerState, 'color' | 'faction'>, variant = 0): Texture {
  const key = `unit:${unit.id}:${player.color}:${variant % 3}`;
  return canvasTexture(key, 64, 64, (context) => {
    if (unit.role === 'beast') drawBeast(context, unit, player.color);
    else if (unit.role === 'siege') drawSiege(context, unit, player.color);
    else if (unit.canHarvest) {
      const palette = factionPalette(unit.faction === 'shared' ? player.faction : unit.faction);
      shadow(context, 25);
      drawMount(context, player.faction, palette);
      rectangle(context, 12, 30, 30, 17, '#75512f');
      rectangle(context, 15, 27, 24, 5, player.color);
      ellipse(context, 18, 50, 6, 6, '#292d2c');
      ellipse(context, 38, 50, 6, 6, '#292d2c');
      polygon(context, [[20, 28], [25, 20], [30, 28]], '#e2bd58');
      polygon(context, [[28, 28], [34, 18], [39, 28]], '#f0d47a');
    } else drawSoldier(context, unit, player.color, variant);
  });
}

function drawKeep(context: Context, rules: BuildingRules, teamColor: string): void {
  const palette = factionPalette(rules.faction);
  ellipse(context, 64, 104, 52, 13, 'rgba(0,0,0,0.28)');
  polygon(context, [[20, 88], [64, 108], [108, 88], [64, 68]], '#555c58');
  rectangle(context, 35, 38, 58, 55, palette.metal);
  polygon(context, [[35, 38], [64, 20], [93, 38], [64, 54]], '#d0c5a5');
  rectangle(context, 57, 62, 16, 31, '#343b39');
  for (const x of [35, 49, 77, 86]) rectangle(context, x, 29, 8, 15, palette.metal);
  rectangle(context, 61, 12, 4, 35, '#6d4c2e');
  polygon(context, [[65, 13], [88, 20], [65, 29]], teamColor);
  rectangle(context, 42, 48, 8, 12, '#27313a');
  rectangle(context, 79, 48, 8, 12, '#27313a');
}

export function buildingTexture(rules: BuildingRules, player: Pick<PlayerState, 'color' | 'faction'>): Texture {
  const key = `building:${rules.id}:${player.color}`;
  return canvasTexture(key, 128, 128, (context) => {
    const palette = factionPalette(rules.faction === 'shared' ? player.faction : rules.faction);
    if (rules.role === 'keep') {
      drawKeep(context, rules, player.color);
      return;
    }
    ellipse(context, 64, 104, rules.role === 'gate' ? 30 : 45, 11, 'rgba(0,0,0,0.28)');
    if (rules.role === 'gate') {
      rectangle(context, 25, 35, 16, 65, palette.metal);
      rectangle(context, 87, 35, 16, 65, palette.metal);
      rectangle(context, 41, 48, 46, 52, '#5d412b');
      for (const x of [47, 57, 67, 77]) rectangle(context, x, 48, 3, 52, '#342a22');
      rectangle(context, 38, 30, 52, 8, player.color);
    } else if (rules.role === 'lightTower' || rules.role === 'heavyTower') {
      const height = rules.role === 'heavyTower' ? 70 : 52;
      rectangle(context, 48, 94 - height, 32, height, palette.metal);
      polygon(context, [[40, 94 - height], [64, 70 - height], [88, 94 - height], [64, 104 - height]], player.color);
      rectangle(context, 58, 66, 12, 28, '#2d3431');
      if (rules.role === 'heavyTower') line(context, [[30, 40], [96, 40]], palette.accent, 4);
    } else if (rules.role === 'housing') {
      rectangle(context, 35, 58, 58, 38, palette.metal);
      polygon(context, [[27, 60], [64, 30], [101, 60]], player.color);
      rectangle(context, 57, 72, 16, 24, '#302a23');
      rectangle(context, 78, 34, 10, 22, '#655b4d');
      ellipse(context, 46, 76, 6, 6, '#e2bd58');
    } else if (rules.role === 'storage') {
      rectangle(context, 30, 48, 68, 50, '#596059');
      polygon(context, [[30, 48], [64, 30], [98, 48]], '#858b7d');
      rectangle(context, 52, 62, 24, 36, '#303733');
      for (const x of [58, 66, 74]) rectangle(context, x, 64, 3, 32, '#b49a67');
      ellipse(context, 43, 88, 8, 5, '#e2bd58');
      ellipse(context, 85, 88, 8, 5, '#f0d47a');
      rectangle(context, 59, 40, 10, 8, '#d7b56d');
    } else if (rules.role === 'outpost') {
      rectangle(context, 50, 45, 28, 55, '#6d5a40');
      polygon(context, [[42, 48], [64, 24], [86, 48]], palette.cloth);
      rectangle(context, 61, 15, 3, 25, '#5c422c');
      polygon(context, [[64, 15], [82, 20], [64, 27]], player.color);
    } else if (rules.role === 'goldYard') {
      polygon(context, [[20, 55], [64, 28], [108, 55], [64, 78]], palette.cloth);
      rectangle(context, 28, 55, 72, 40, '#6a4c31');
      rectangle(context, 55, 65, 20, 30, '#302a23');
      polygon(context, [[36, 91], [45, 74], [54, 91]], '#e2bd58');
      polygon(context, [[74, 91], [84, 70], [94, 91]], '#f0d47a');
    } else {
      polygon(context, [[18, 58], [64, 30], [110, 58], [64, 84]], palette.cloth);
      rectangle(context, 28, 58, 72, 38, rules.role === 'barracks' ? '#65513b' : palette.metal);
      polygon(context, [[18, 58], [64, 30], [110, 58], [64, 76]], player.color);
      rectangle(context, 55, 68, 20, 28, '#2d302c');
      if (rules.role === 'siegeWorkshop') line(context, [[30, 45], [92, 20]], '#b49a67', 5);
      if (rules.role === 'heavy') {
        ellipse(context, 35, 88, 12, 8, palette.beast);
        ellipse(context, 93, 88, 12, 8, palette.beast);
      }
    }
    rectangle(context, 54, 88, 20, 4, player.color);
  });
}

export function emblemTexture(color: string, emblem: string): Texture {
  return canvasTexture(`emblem:${color}:${emblem}`, 32, 32, (context) => {
    polygon(context, [[16, 1], [30, 7], [26, 29], [6, 29], [2, 7]], color);
    context.fillStyle = '#fff7df';
    context.font = 'bold 12px Georgia';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(emblem, 16, 16, 24);
  });
}

export function selectionTexture(color = '#f2d48a'): Texture {
  return canvasTexture(`selection:${color}`, 64, 32, (context) => {
    context.beginPath();
    context.ellipse(32, 16, 28, 12, 0, 0, Math.PI * 2);
    context.strokeStyle = color;
    context.lineWidth = 3;
    context.stroke();
  });
}

export function clearTextureCache(): void {
  for (const texture of cache.values()) texture.destroy(true);
  cache.clear();
}
