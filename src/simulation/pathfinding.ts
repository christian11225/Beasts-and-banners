import type { Point } from './types';

export interface PathGrid {
  width: number;
  height: number;
  isPassable(x: number, y: number): boolean;
  /** True when destructible structures, rather than terrain alone, block tiles. */
  hasDynamicBlockers?: boolean;
}

interface HeapNode {
  index: number;
  score: number;
}

class MinHeap {
  private readonly nodes: HeapNode[] = [];

  get size(): number {
    return this.nodes.length;
  }

  push(node: HeapNode): void {
    this.nodes.push(node);
    let index = this.nodes.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.nodes[parent].score <= node.score) break;
      this.nodes[index] = this.nodes[parent];
      index = parent;
    }
    this.nodes[index] = node;
  }

  pop(): HeapNode | undefined {
    if (this.nodes.length === 0) return undefined;
    const root = this.nodes[0];
    const tail = this.nodes.pop()!;
    if (this.nodes.length === 0) return root;
    let index = 0;
    while (true) {
      const left = index * 2 + 1;
      if (left >= this.nodes.length) break;
      const right = left + 1;
      const child = right < this.nodes.length && this.nodes[right].score < this.nodes[left].score ? right : left;
      if (this.nodes[child].score >= tail.score) break;
      this.nodes[index] = this.nodes[child];
      index = child;
    }
    this.nodes[index] = tail;
    return root;
  }
}

const DIRECTIONS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
] as const;

/**
 * One shared corner-step rule for A* and smoothing: a diagonal step from
 * (x, y) by (dx, dy) is allowed only when both orthogonal cells are passable,
 * so no path may cut a blocked corner.
 */
function diagonalStepPassable(grid: PathGrid, x: number, y: number, dx: number, dy: number): boolean {
  return grid.isPassable(x + dx, y) && grid.isPassable(x, y + dy);
}

function heuristic(a: number, b: number, width: number): number {
  const ax = a % width;
  const ay = Math.floor(a / width);
  const bx = b % width;
  const by = Math.floor(b / width);
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
}

export function nearestPassable(grid: PathGrid, point: Point, maximumRadius = 10): Point | undefined {
  const startX = Math.max(0, Math.min(grid.width - 1, Math.round(point.x)));
  const startY = Math.max(0, Math.min(grid.height - 1, Math.round(point.y)));
  if (grid.isPassable(startX, startY)) return { x: startX, y: startY };
  for (let radius = 1; radius <= maximumRadius; radius += 1) {
    let best: Point | undefined;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let y = startY - radius; y <= startY + radius; y += 1) {
      for (let x = startX - radius; x <= startX + radius; x += 1) {
        if (x < 0 || y < 0 || x >= grid.width || y >= grid.height) continue;
        if (Math.max(Math.abs(x - startX), Math.abs(y - startY)) !== radius) continue;
        if (!grid.isPassable(x, y)) continue;
        const candidateDistance = Math.hypot(x - point.x, y - point.y);
        if (candidateDistance < bestDistance) {
          best = { x, y };
          bestDistance = candidateDistance;
        }
      }
    }
    if (best) return best;
  }
  return undefined;
}

/** A* for one tactical entity, never for individual company members. */
export function findPath(
  grid: PathGrid,
  startPoint: Point,
  goalPoint: Point,
  maximumNodes = Math.max(6000, grid.width * grid.height),
): Point[] {
  const start = nearestPassable(grid, startPoint, 3);
  const goal = nearestPassable(grid, goalPoint);
  if (!start || !goal) return [];
  const startIndex = start.y * grid.width + start.x;
  const goalIndex = goal.y * grid.width + goal.x;
  if (startIndex === goalIndex) return [{ ...goal }];

  const size = grid.width * grid.height;
  const costs = new Float64Array(size);
  costs.fill(Number.POSITIVE_INFINITY);
  const cameFrom = new Int32Array(size);
  cameFrom.fill(-1);
  const closed = new Uint8Array(size);
  const open = new MinHeap();
  costs[startIndex] = 0;
  open.push({ index: startIndex, score: heuristic(startIndex, goalIndex, grid.width) });
  let visited = 0;
  let found = false;

  while (open.size > 0 && visited < maximumNodes) {
    const current = open.pop()!;
    if (closed[current.index]) continue;
    if (current.index === goalIndex) {
      found = true;
      break;
    }
    closed[current.index] = 1;
    visited += 1;
    const x = current.index % grid.width;
    const y = Math.floor(current.index / grid.width);

    for (const [dx, dy, moveCost] of DIRECTIONS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= grid.width || ny >= grid.height) continue;
      if (!grid.isPassable(nx, ny)) continue;
      if (dx !== 0 && dy !== 0 && !diagonalStepPassable(grid, x, y, dx, dy)) continue;
      const nextIndex = ny * grid.width + nx;
      if (closed[nextIndex]) continue;
      const nextCost = costs[current.index] + moveCost;
      if (nextCost >= costs[nextIndex]) continue;
      costs[nextIndex] = nextCost;
      cameFrom[nextIndex] = current.index;
      open.push({ index: nextIndex, score: nextCost + heuristic(nextIndex, goalIndex, grid.width) });
    }
  }

  if (!found) return [];
  const reversed: Point[] = [];
  let current = goalIndex;
  while (current !== startIndex && current >= 0) {
    reversed.push({ x: current % grid.width, y: Math.floor(current / grid.width) });
    current = cameFrom[current];
  }
  reversed.reverse();
  return smoothPath(grid, start, reversed);
}

function smoothPath(grid: PathGrid, start: Point, path: Point[]): Point[] {
  if (path.length < 3) return path;
  const result: Point[] = [];
  let anchor = start;
  let index = 0;
  while (index < path.length) {
    let furthest = index;
    for (let candidate = path.length - 1; candidate > index; candidate -= 1) {
      if (linePassable(grid, anchor, path[candidate])) {
        furthest = candidate;
        break;
      }
    }
    result.push(path[furthest]);
    anchor = path[furthest];
    index = furthest + 1;
  }
  return result;
}

function linePassable(grid: PathGrid, from: Point, to: Point): boolean {
  let x = Math.round(from.x);
  let y = Math.round(from.y);
  const targetX = Math.round(to.x);
  const targetY = Math.round(to.y);
  const dx = Math.abs(targetX - x);
  const dy = Math.abs(targetY - y);
  const sx = x < targetX ? 1 : -1;
  const sy = y < targetY ? 1 : -1;
  let error = dx - dy;
  while (true) {
    if (!grid.isPassable(x, y)) return false;
    if (x === targetX && y === targetY) return true;
    const doubled = error * 2;
    const stepX = doubled > -dy;
    const stepY = doubled < dx;
    // Same corner rule as A*: a diagonal step may not cut a blocked corner.
    if (stepX && stepY && !diagonalStepPassable(grid, x, y, sx, sy)) return false;
    if (stepX) { error -= dy; x += sx; }
    if (stepY) { error += dx; y += sy; }
  }
}
