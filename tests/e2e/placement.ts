import { expect, type Page } from '@playwright/test';
import type { Entity } from '../../src/simulation/types';

interface PlacementCandidate {
  x: number;
  y: number;
  candidateCount: number;
  freeEdges: number;
  keepDistance: number;
}

/** Finds a deterministic valid tile and verifies the real placement preview. */
export async function validPlacementPoint(page: Page): Promise<PlacementCandidate> {
  const candidate = await page.evaluate(async () => {
    const economyPath = '/src/simulation/economy.ts';
    const statePath = '/src/simulation/state.ts';
    const economy = await import(economyPath);
    const stateModule = await import(statePath);
    const session = window.__BEASTS_DEV__!.session;
    const { state, registry } = session.simulation;
    const order = state.players[0].buildQueue.find((candidate) => candidate.status === 'awaitingPlacement');
    if (!order) throw new Error('No build order is awaiting placement.');
    const rules = registry.getBuilding(order.buildingTypeId);
    if (!rules) throw new Error(`Unknown building type ${order.buildingTypeId}.`);
    const keep = state.buildings.find((building) => (
      building.ownerId === 0 && registry.getBuilding(building.typeId)?.role === 'keep'
    ));
    if (!keep) throw new Error(`Cannot place ${rules.name}: the Keep is missing.`);
    const keepCenter = {
      x: keep.x + (keep.width - 1) / 2,
      y: keep.y + (keep.height - 1) / 2,
    };
    const keepRadius = registry.getBuilding(keep.typeId)?.buildRadius ?? 0;
    const searchRadius = keepRadius + Math.max(rules.width, rules.height) + 2;
    const reasons = new Set<string>();
    const candidates: Array<{
      point: { x: number; y: number };
      screen: { x: number; y: number };
      freeEdges: number;
      keepDistance: number;
    }> = [];

    for (let y = Math.floor(keepCenter.y - searchRadius); y <= Math.ceil(keepCenter.y + searchRadius); y += 1) {
      for (let x = Math.floor(keepCenter.x - searchRadius); x <= Math.ceil(keepCenter.x + searchRadius); x += 1) {
        const point = { x, y };
        const reason = economy.validatePlacement(state, registry, 0, rules, point);
        if (reason) {
          reasons.add(reason);
          continue;
        }
        const center = { x: x + (rules.width - 1) / 2, y: y + (rules.height - 1) / 2 };
        const footprint = new Set<string>();
        for (let tileY = y; tileY < y + rules.height; tileY += 1) {
          for (let tileX = x; tileX < x + rules.width; tileX += 1) footprint.add(`${tileX},${tileY}`);
        }
        let freeEdges = 0;
        const edgeRadius = Math.ceil(Math.max(rules.width, rules.height) / 2) + 1;
        const edgeCenter = { x: Math.floor(center.x), y: Math.floor(center.y) };
        for (let offsetY = -edgeRadius; offsetY <= edgeRadius; offsetY += 1) {
          for (let offsetX = -edgeRadius; offsetX <= edgeRadius; offsetX += 1) {
            const tile = { x: edgeCenter.x + offsetX, y: edgeCenter.y + offsetY };
            if (footprint.has(`${tile.x},${tile.y}`)) continue;
            if (stateModule.isTerrainPassable(state.map, tile.x, tile.y)
              && !stateModule.isTileOccupiedByBuilding(state, tile.x, tile.y)
              && !stateModule.isTileOccupiedByUnit(state, tile.x, tile.y)) freeEdges += 1;
          }
        }
        const projectionEntity = {
          kind: 'building',
          x,
          y,
          width: rules.width,
          height: rules.height,
        } as unknown as Entity;
        const screen = session['renderer'].projectRenderedEntity(projectionEntity);
        candidates.push({
          point,
          screen,
          freeEdges,
          keepDistance: Math.hypot(center.x - keepCenter.x, center.y - keepCenter.y),
        });
      }
    }

    candidates.sort((a, b) => (
      b.freeEdges - a.freeEdges
      || a.keepDistance - b.keepDistance
      || a.point.y - b.point.y
      || a.point.x - b.point.x
    ));
    const selected = candidates[0];
    if (!selected) {
      throw new Error(`No valid placement for ${rules.name} near the Keep: ${[...reasons].slice(0, 4).join('; ')}`);
    }
    const bounds = document.querySelector<HTMLElement>('#game-viewport')!.getBoundingClientRect();
    return {
      x: bounds.left + selected.screen.x,
      y: bounds.top + selected.screen.y,
      candidateCount: candidates.length,
      freeEdges: selected.freeEdges,
      keepDistance: selected.keepDistance,
      buildingTypeId: order.buildingTypeId,
      tile: selected.point,
    };
  });

  await page.mouse.move(candidate.x, candidate.y);
  try {
    await expect(page.locator('#placement-hint')).toContainText('Click to place', { timeout: 5000 });
  } catch (error) {
    throw new Error(`Placement preview rejected deterministic candidate ${JSON.stringify(candidate)}`, { cause: error });
  }
  return candidate;
}

export async function placeReadyBuilding(page: Page): Promise<void> {
  await page.locator('[data-action="place"]').first().click();
  const candidate = await validPlacementPoint(page);
  await page.mouse.click(candidate.x, candidate.y);
}
