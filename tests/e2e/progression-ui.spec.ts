import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function openQuickMatch(page: Page): Promise<void> {
  await page.goto('/');
  await page.click('#quick-button');
  await expect(page.locator('#game-viewport canvas')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(250);
}

async function validPlacementPoint(page: Page): Promise<{ x: number; y: number }> {
  const viewport = await page.locator('#game-viewport').boundingBox();
  if (!viewport) throw new Error('Missing game viewport bounds');
  const offsets = [
    [120, 0], [-120, 0], [0, 120], [0, -120], [160, 80], [-160, -80],
    [200, 0], [-200, 0], [0, 200], [0, -200], [220, 120], [-220, -120],
    [260, 0], [-260, 0], [0, 260], [0, -260],
  ];
  let lastHint = '';
  for (const [offsetX, offsetY] of offsets) {
    const point = {
      x: viewport.x + viewport.width / 2 + offsetX,
      y: viewport.y + viewport.height / 2 + offsetY,
    };
    await page.mouse.move(point.x, point.y);
    await page.waitForTimeout(50);
    lastHint = await page.locator('#placement-hint').textContent() ?? '';
    if (lastHint.includes('Click to place')) return point;
  }
  throw new Error(`No valid placement preview found. Last hint: ${lastHint}`);
}

async function advanceAndPlaceCurrent(page: Page, ticks: number): Promise<void> {
  await page.evaluate((amount) => window.__BEASTS_DEV__!.session.simulation.advance(amount), ticks);
  await expect(page.locator('[data-action="place"]').first()).toBeVisible();
  await page.locator('[data-action="place"]').first().click();
  const point = await validPlacementPoint(page);
  await page.mouse.click(point.x, point.y);
}

async function enqueueAndPlace(page: Page, buildingId: string, ticks: number): Promise<void> {
  await page.click(`[data-action="enqueue"][data-id="${buildingId}"]`);
  await advanceAndPlaceCurrent(page, ticks);
}

test('shows the rendered build range, raises the House cap and displays unit stats', async ({ page }) => {
  await openQuickMatch(page);
  await page.click('[data-action="enqueue"][data-id="house"]');
  await page.evaluate(() => window.__BEASTS_DEV__!.session.simulation.advance(181));
  await expect(page.locator('[data-action="place"]').first()).toBeVisible();
  await page.locator('[data-action="place"]').first().click();
  const point = await validPlacementPoint(page);
  await page.waitForTimeout(100);

  const preview = await page.evaluate(() => {
    const session = window.__BEASTS_DEV__!.session;
    const renderer = session['renderer'];
    const keep = session.simulation.state.buildings.find((building) => (
      building.ownerId === 0 && session.simulation.registry.getBuilding(building.typeId)?.role === 'keep'
    ))!;
    const bounds = renderer['placementGraphics'].getBounds();
    return {
      ranges: renderer['placement']?.buildRanges ?? [],
      keepCenter: { x: keep.x + (keep.width - 1) / 2, y: keep.y + (keep.height - 1) / 2 },
      keepScreen: renderer.projectRenderedEntity(keep),
      keepRadius: session.simulation.registry.getBuilding(keep.typeId)!.buildRadius,
      bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
    };
  });
  expect(preview.ranges).toHaveLength(1);
  expect(preview.ranges[0].center).toEqual(preview.keepCenter);
  expect(preview.ranges[0].radius).toBe(preview.keepRadius);
  expect(preview.bounds.width).toBeGreaterThan(200);
  expect(preview.bounds.height).toBeGreaterThan(100);
  expect(Math.abs(preview.bounds.x + preview.bounds.width / 2 - preview.keepScreen.x)).toBeLessThan(8);
  expect(Math.abs(preview.bounds.y + preview.bounds.height / 2 - preview.keepScreen.y)).toBeLessThan(8);

  await page.mouse.click(point.x, point.y);
  await expect(page.locator('#population-value')).toContainText('2 / 15');
  await enqueueAndPlace(page, 'barracks', 241);
  await page.click('[data-tab="train"]');
  const producer = page.locator('#producer-select option').filter({ hasText: 'Barracks' }).first();
  const producerId = await producer.getAttribute('value');
  if (!producerId) throw new Error('Missing Barracks producer');
  await page.locator('#producer-select').selectOption(producerId);
  const firepot = page.locator('[data-action="train"][data-id="firepot-company"]');
  await expect(firepot).toBeVisible();
  await expect(firepot.locator('.unit-stats')).toContainText('Speed');
  await expect(firepot.locator('.unit-stats')).toContainText('Defense');
  await expect(firepot.locator('.unit-stats')).toContainText('Attack');
  await firepot.click();
  await page.evaluate(() => window.__BEASTS_DEV__!.session.simulation.advance(270));
  await expect.poll(() => page.evaluate(() => window.__BEASTS_DEV__!.session.simulation.state.units.some((unit) => (
    unit.ownerId === 0 && unit.typeId === 'firepot-company' && unit.members === 10
  )))).toBe(true);
  await expect(page.locator('#population-value')).toContainText('3 / 15');
});

test('requires another Treasury when finite gold storage is full', async ({ page }) => {
  test.setTimeout(90_000);
  await openQuickMatch(page);
  await enqueueAndPlace(page, 'gold-yard', 301);
  await enqueueAndPlace(page, 'treasury', 301);

  const filled = await page.evaluate(async () => {
    const modulePath = '/src/simulation/progression.ts';
    const progression = await import(modulePath);
    const session = window.__BEASTS_DEV__!.session;
    const { state, registry } = session.simulation;
    progression.addGold(state, registry, 0, 10_000);
    return {
      gold: state.players[0].gold,
      capacity: progression.getTotalGoldCapacity(state, registry, 0),
      stored: progression.getStoredGold(state, registry, 0),
    };
  });
  expect(filled.capacity).toBe(3000);
  expect(filled.gold).toBe(3000);
  expect(filled.stored).toBe(1500);
  await expect(page.locator('#gold-storage-value')).toContainText('FULL');
  await expect(page.locator('#gold-storage-value')).toContainText('1500 stored');

  await page.click('[data-action="enqueue"][data-id="treasury"]');
  await advanceAndPlaceCurrent(page, 301);
  const expanded = await page.evaluate(async () => {
    const modulePath = '/src/simulation/progression.ts';
    const progression = await import(modulePath);
    const session = window.__BEASTS_DEV__!.session;
    const { state, registry } = session.simulation;
    const capacity = progression.getTotalGoldCapacity(state, registry, 0);
    progression.addGold(state, registry, 0, 10_000);
    return {
      capacity,
      gold: state.players[0].gold,
      stored: progression.getStoredGold(state, registry, 0),
      treasuries: state.buildings.filter((building) => building.ownerId === 0 && building.typeId === 'treasury').length,
    };
  });
  expect(expanded.treasuries).toBe(2);
  expect(expanded.capacity).toBe(4500);
  expect(expanded.gold).toBe(4500);
  expect(expanded.stored).toBe(3000);
  await expect(page.locator('#gold-storage-value')).toContainText('FULL');
  await expect(page.locator('#gold-storage-value')).toContainText('3000 stored');
});

test('shows a conserved pending refund after storage destruction', async ({ page }) => {
  await openQuickMatch(page);
  await page.click('[data-action="enqueue"][data-id="house"]');
  // Start the order deliberately so its 75% refund cannot change during the
  // fixture. The unit suite covers the unstarted 100% refund as well.
  await page.evaluate(() => window.__BEASTS_DEV__!.session.simulation.tick());
  await expect(page.locator('[data-action="cancel-build"]')).toBeVisible();
  const result = await page.evaluate(async () => {
    const statePath = '/src/simulation/state.ts';
    const combatPath = '/src/simulation/combat.ts';
    const progressionPath = '/src/simulation/progression.ts';
    const stateModule = await import(statePath);
    const combat = await import(combatPath);
    const progression = await import(progressionPath);
    const session = window.__BEASTS_DEV__!.session;
    const { state, registry } = session.simulation;
    stateModule.createBuilding(state, registry, 0, 'gold-yard', { x: 6, y: 7 });
    const vault = stateModule.createBuilding(state, registry, 0, 'treasury', { x: 1, y: 1 });
    vault.storedGold = 300;
    state.players[0].gold = 1800;
    const order = state.players[0].buildQueue[0];
    const refund = progression.getRefundAmount(registry, order.cost, order.started);
    combat.damageEntity(state, registry, 1, vault, 10_000);
    const beforeCancel = {
      gold: state.players[0].gold,
      capacity: progression.getTotalGoldCapacity(state, registry, 0),
      reserve: progression.getRefundReserve(state, registry, 0),
    };
    // Query and activate the real sidebar button in this same JavaScript task;
    // no render frame can detach it between destruction and cancellation.
    const button = document.querySelector<HTMLButtonElement>('[data-action="cancel-build"]');
    if (!button) throw new Error('Missing Cancel button');
    button.click();
    return {
      beforeCancel,
      refund,
      afterCancel: {
        gold: state.players[0].gold,
        pending: state.players[0].pendingRefund,
        queuedOrders: state.players[0].buildQueue.length,
      },
    };
  });
  expect(result.beforeCancel).toEqual({ gold: 1500, capacity: 1500, reserve: result.refund });
  expect(result.afterCancel).toEqual({ gold: 1500, pending: result.refund, queuedOrders: 0 });
  await expect(page.locator('#gold-storage-value')).toContainText(`${result.refund} refund pending`);
});
