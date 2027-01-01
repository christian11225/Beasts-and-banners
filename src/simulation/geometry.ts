import type { Point, SimulationMap } from './types';

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function distanceSquared(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

export function tileIndex(map: SimulationMap, x: number, y: number): number {
  return y * map.width + x;
}

export function inBounds(map: SimulationMap, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < map.width && y < map.height;
}

export function pointKey(point: Point): string {
  return `${Math.round(point.x)},${Math.round(point.y)}`;
}

export function clampPoint(map: SimulationMap, point: Point): Point {
  return {
    x: Math.max(0, Math.min(map.width - 1, point.x)),
    y: Math.max(0, Math.min(map.height - 1, point.y)),
  };
}

/** Deterministic, spaced destination slots; narrow paths still use local avoidance. */
export function formationDestinations(origin: Point, count: number, spacing = 1.35): Point[] {
  if (count <= 1) return [{ ...origin }];
  const columns = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  return Array.from({ length: count }, (_, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    return {
      x: origin.x + (column - (columns - 1) / 2) * spacing,
      y: origin.y + (row - (rows - 1) / 2) * spacing,
    };
  });
}

export function lerp(a: number, b: number, amount: number): number {
  return a + (b - a) * amount;
}
