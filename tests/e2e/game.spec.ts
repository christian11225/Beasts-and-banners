import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('beasts-test-cleared')) return;
    localStorage.clear();
    sessionStorage.setItem('beasts-test-cleared', '1');
  });
});

async function placeReadyBuilding(page: Page): Promise<void> {
  await page.locator('[data-action="place"]').first().click();
  const viewport = await page.locator('#game-viewport').boundingBox();
  if (!viewport) throw new Error('Missing game viewport bounds');
  const offsets = [
    [120, 0], [-120, 0], [0, 120], [0, -120], [160, 80], [-160, -80],
    [200, 0], [-200, 0], [0, 200], [0, -200], [220, 120], [-220, -120],
  ];
  let lastHint = '';
  for (const [offsetX, offsetY] of offsets) {
    const x = viewport.x + viewport.width / 2 + offsetX;
    const y = viewport.y + viewport.height / 2 + offsetY;
    await page.mouse.move(x, y);
    await page.waitForTimeout(60);
    lastHint = await page.locator('#placement-hint').textContent() ?? '';
    if (lastHint.includes('Click to place')) {
      await page.mouse.click(x, y);
      return;
    }
  }
  throw new Error(`No valid placement preview found. Last hint: ${lastHint}`);
}

test('skirmish setup persists per-AI difficulty and supports team presets', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Beasts & Banners' })).toBeVisible();
  await page.click('#skirmish-button');
  await expect(page.getByRole('heading', { name: 'Skirmish Setup' })).toBeVisible();
  await expect(page.locator('.map-card')).toHaveCount(3);

  const difficulty = page.locator('[data-row="1"][data-row-field="difficulty"]');
  await expect(difficulty).toBeEnabled();
  await difficulty.selectOption('hard');
  await page.click('#save-button');
  await page.reload();
  await page.click('#skirmish-button');
  await expect(page.locator('[data-row="1"][data-row-field="difficulty"]')).toHaveValue('hard');

  await page.click('[data-map="hollowwood-basin"]');
  await page.click('[data-preset="2v2"]');
  await expect(page.locator('.slot-row')).toHaveCount(4);
  const controls = await page.locator('[data-row-field="control"]').evaluateAll((elements) => elements.map((element) => (element as HTMLSelectElement).value));
  expect(controls).toEqual(['human', 'ai', 'ai', 'ai']);
  await expect(page.locator('[data-row-field="difficulty"]:enabled')).toHaveCount(3);
  await page.locator('[data-row="3"][data-row-field="difficulty"]').selectOption('hard');
  expect(errors).toEqual([]);
});

test('quick match renders WebGL, selects a company, issues an order and pauses the simulation', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text());
  });
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  await page.goto('/');
  await page.click('#quick-button');
  await expect(page.locator('.game-screen')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#game-viewport canvas')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1000);
  await expect(page.locator('#gold-value')).toHaveText('700');
  await expect(page.locator('#population-value')).toContainText('2 / 20');
  await expect(page.locator('.selection-card').first()).toContainText('Shieldguard');
  await page.screenshot({ path: testInfo.outputPath('quick-match.png'), fullPage: true });

  const viewport = await page.locator('#game-viewport').boundingBox();
  if (!viewport) throw new Error('Missing game viewport bounds');
  await page.mouse.click(viewport.x + viewport.width / 2 + 120, viewport.y + viewport.height / 2 + 40, { button: 'right' });
  await page.waitForTimeout(250);
  await expect(page.locator('#selection-summary')).toContainText('move');

  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Paused' })).toBeVisible();
  const pausedTime = await page.locator('#time-value').textContent();
  await page.waitForTimeout(600);
  await expect(page.locator('#time-value')).toHaveText(pausedTime ?? '');
  await page.click('[data-modal="resume"]');
  await expect(page.locator('#modal-root')).toBeHidden();
  expect(errors).toEqual([]);
});

test('builds a Gold Yard and Barracks through the UI, mines gold and trains ten soldiers', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.click('#quick-button');
  await expect(page.locator('#game-viewport canvas')).toBeVisible({ timeout: 30_000 });

  await page.click('[data-action="enqueue"][data-id="gold-yard"]');
  await expect(page.locator('#gold-value')).toHaveText('450');
  await page.evaluate(() => window.__BEASTS_DEV__!.session.simulation.advance(301));
  await expect(page.locator('[data-action="place"]').first()).toBeVisible();
  await placeReadyBuilding(page);
  await expect.poll(() => page.evaluate(() => window.__BEASTS_DEV__!.session.simulation.state.buildings.some((building) => building.ownerId === 0 && building.typeId === 'gold-yard'))).toBe(true);

  await page.evaluate(() => window.__BEASTS_DEV__!.session.simulation.advance(600));
  expect(await page.evaluate(() => window.__BEASTS_DEV__!.session.simulation.state.players[0].stats.goldMined)).toBeGreaterThan(0);

  await page.click('[data-action="enqueue"][data-id="barracks"]');
  await page.evaluate(() => window.__BEASTS_DEV__!.session.simulation.advance(241));
  await expect(page.locator('[data-action="place"]').first()).toBeVisible();
  await placeReadyBuilding(page);
  await page.click('[data-tab="train"]');
  const barracksOption = page.locator('#producer-select option').filter({ hasText: 'Barracks' }).first();
  const producerId = await barracksOption.getAttribute('value');
  if (!producerId) throw new Error('Barracks producer option is missing');
  await page.locator('#producer-select').selectOption(producerId);
  const existingIds = await page.evaluate(() => window.__BEASTS_DEV__!.session.simulation.state.units.map((unit) => unit.id));
  await page.click('[data-action="train"][data-id="shieldguard"]');
  const trainingTicks = await page.evaluate((buildingId) => {
    const session = window.__BEASTS_DEV__!.session;
    const building = session.simulation.state.buildings.find((candidate) => candidate.id === buildingId);
    return building?.queue.find((order) => order.unitTypeId === 'shieldguard')?.totalTicks ?? 0;
  }, Number(producerId));
  expect(trainingTicks).toBeGreaterThan(0);
  await page.evaluate((ticks) => {
    const simulation = window.__BEASTS_DEV__!.session.simulation;
    const trainedBefore = simulation.state.players[0].stats.companiesTrained;
    for (let tick = 0; tick < ticks + 2 && simulation.state.players[0].stats.companiesTrained === trainedBefore; tick += 1) simulation.tick();
  }, trainingTicks);
  const trainedMembers = await page.evaluate((existing) => window.__BEASTS_DEV__!.session.simulation.state.units
    .filter((unit) => unit.ownerId === 0 && unit.typeId === 'shieldguard' && !existing.includes(unit.id))
    .map((unit) => unit.members), existingIds);
  expect(trainedMembers).toEqual([10]);
  expect(errors).toEqual([]);
});

test('starts a 2v2 match with independent AI difficulties', async ({ page }) => {
  await page.goto('/');
  await page.click('#skirmish-button');
  await page.click('[data-map="hollowwood-basin"]');
  await page.click('[data-preset="2v2"]');
  await page.locator('[data-row="1"][data-row-field="difficulty"]').selectOption('easy');
  await page.locator('[data-row="2"][data-row-field="difficulty"]').selectOption('normal');
  await page.locator('[data-row="3"][data-row-field="difficulty"]').selectOption('hard');
  await page.click('#start-button');
  await expect(page.locator('#game-viewport canvas')).toBeVisible({ timeout: 30_000 });
  const players = await page.evaluate(() => window.__BEASTS_DEV__!.session.simulation.state.players.map((player) => ({
    team: player.team,
    control: player.control,
    difficulty: player.difficulty,
  })));
  expect(players).toEqual([
    { team: 0, control: 'human', difficulty: 'normal' },
    { team: 0, control: 'ai', difficulty: 'easy' },
    { team: 1, control: 'ai', difficulty: 'normal' },
    { team: 1, control: 'ai', difficulty: 'hard' },
  ]);
});

test('commands multiple companies through the canvas and recalls a control group', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.click('#quick-button');
  await expect(page.locator('#game-viewport canvas')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(300);

  const points = await page.evaluate(() => {
    const session = window.__BEASTS_DEV__!.session;
    const renderer = session['renderer'];
    const bounds = session['viewport'].getBoundingClientRect();
    return session.simulation.state.units.filter((unit) => unit.ownerId === 0).map((unit) => {
      const point = renderer.projectEntity(unit);
      return { id: unit.id, typeId: unit.typeId, x: bounds.left + point.x, y: bounds.top + point.y };
    });
  });
  const scout = points.find((point) => point.typeId === 'scout-rider');
  if (!scout) throw new Error('Starting Scout Rider is missing');
  await page.keyboard.down('Shift');
  await page.mouse.click(scout.x, scout.y);
  await page.keyboard.up('Shift');
  await expect(page.locator('#selection-summary')).toContainText('2 units selected');

  const viewport = await page.locator('#game-viewport').boundingBox();
  if (!viewport) throw new Error('Missing game viewport bounds');
  const destination = { x: viewport.x + viewport.width / 2 + 170, y: viewport.y + viewport.height / 2 + 90 };
  await page.mouse.click(destination.x, destination.y, { button: 'right' });
  const moveOrders = await page.evaluate(() => window.__BEASTS_DEV__!.session.simulation.state.units
    .filter((unit) => unit.ownerId === 0)
    .map((unit) => unit.orders[0]));
  expect(moveOrders).toHaveLength(2);
  expect(moveOrders.every((order) => order?.type === 'move')).toBe(true);
  expect(new Set(moveOrders.map((order) => `${order?.point?.x},${order?.point?.y}`)).size).toBe(2);

  await page.click('[data-order-action="patrol"]');
  await page.mouse.click(destination.x, destination.y);
  const patrolOrders = await page.evaluate(() => window.__BEASTS_DEV__!.session.simulation.state.units
    .filter((unit) => unit.ownerId === 0)
    .map((unit) => unit.orders[0]?.type));
  expect(patrolOrders).toEqual(['patrol', 'patrol']);

  await page.locator('[data-group="1"]').click({ modifiers: ['Shift'] });
  await page.mouse.click(viewport.x + 30, viewport.y + 100);
  await page.locator('[data-group="1"]').click();
  await expect(page.locator('#selection-summary')).toContainText('2 units selected');

  const beforeMinimap = await page.evaluate(() => {
    const session = window.__BEASTS_DEV__!.session;
    const unit = session.simulation.state.units.find((candidate) => candidate.ownerId === 0)!;
    return session['renderer'].projectEntity(unit);
  });
  const minimap = await page.locator('#minimap').boundingBox();
  if (!minimap) throw new Error('Missing minimap bounds');
  await page.mouse.click(minimap.x + minimap.width * 0.8, minimap.y + minimap.height * 0.7);
  const afterMinimap = await page.evaluate(() => {
    const session = window.__BEASTS_DEV__!.session;
    const unit = session.simulation.state.units.find((candidate) => candidate.ownerId === 0)!;
    return session['renderer'].projectEntity(unit);
  });
  expect(afterMinimap).not.toEqual(beforeMinimap);
  expect(errors).toEqual([]);
});

test('reaches a real defeat result and supports Rematch and Back to Skirmish', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.click('#quick-button');
  await expect(page.locator('#game-viewport canvas')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => window.__BEASTS_DEV__!.session.simulation.advance(8000));
  await expect(page.getByRole('heading', { name: 'Defeat' })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-modal="rematch"]')).toBeVisible();
  await page.click('[data-modal="rematch"]');
  await expect(page.locator('#game-viewport canvas')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#gold-value')).toHaveText('700');
  await page.click('#pause-button');
  await page.click('[data-modal="exit"]');
  await expect(page.getByRole('heading', { name: 'Skirmish Setup' })).toBeVisible();
  expect(errors).toEqual([]);
});
