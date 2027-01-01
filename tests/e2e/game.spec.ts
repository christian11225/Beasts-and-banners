import { expect, test, type Page } from '@playwright/test';
import { placeReadyBuilding } from './placement';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('beasts-test-cleared')) return;
    localStorage.clear();
    sessionStorage.setItem('beasts-test-cleared', '1');
  });
});

async function unitClip(page: Page, unitId: number) {
  const viewport = await page.locator('#game-viewport').boundingBox();
  if (!viewport) throw new Error('Missing game viewport bounds');
  const point = await page.evaluate((id) => {
    const session = window.__BEASTS_DEV__!.session;
    const unit = session.simulation.state.units.find((candidate) => candidate.id === id)!;
    return session['renderer'].projectEntity(unit);
  }, unitId);
  return {
    x: viewport.x + point.x - 80,
    y: viewport.y + point.y - 80,
    width: 160,
    height: 160,
  };
}

test('skirmish setup persists per-AI difficulty and supports team presets', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Beasts & Banners' })).toBeVisible();
  await page.click('#skirmish-button');
  await expect(page.getByRole('heading', { name: 'Skirmish Setup' })).toBeVisible();
  await expect(page.locator('.map-card')).toHaveCount(3);
  await expect(page.locator('[data-map="ember-crossing"]')).toContainText('96×96');
  await expect(page.locator('[data-map="hollowwood-basin"]')).toContainText('128×128');
  await expect(page.locator('[data-map="the-broken-march"]')).toContainText('160×160');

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
  await expect(page.locator('#population-value')).toContainText('2 / 10');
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
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?seed=12345');
  await page.click('#skirmish-button');
  await page.click('[data-map="ember-crossing"]');
  await page.locator('[data-row="0"][data-row-field="startPositionId"]').selectOption('start-0');
  await page.locator('[data-row="1"][data-row-field="startPositionId"]').selectOption('start-1');
  await page.click('#start-button');
  await expect(page.locator('#game-viewport canvas')).toBeVisible({ timeout: 30_000 });
  const initial = await page.evaluate(() => {
    const session = window.__BEASTS_DEV__!.session;
    for (const player of session.simulation.state.players) {
      if (player.control !== 'ai') continue;
      player.ai.nextThinkTick = Number.MAX_SAFE_INTEGER;
      player.ai.nextScoutTick = Number.MAX_SAFE_INTEGER;
      player.ai.nextProductionTick = Number.MAX_SAFE_INTEGER;
      player.ai.attackTick = Number.MAX_SAFE_INTEGER;
    }
    return {
      seed: session['config'].seed,
      mapId: session['config'].mapId,
      starts: session['config'].players.map((player) => player.startPositionId),
    };
  });
  expect(initial).toEqual({ seed: 12345, mapId: 'ember-crossing', starts: ['start-0', 'start-1'] });

  const advanceToPlacement = async (buildingTypeId: string): Promise<void> => {
    const transition = await page.evaluate((typeId) => {
      const simulation = window.__BEASTS_DEV__!.session.simulation;
      const player = simulation.state.players[0];
      for (let ticks = 0; ticks < 2000; ticks += 1) {
        const order = player.buildQueue.find((candidate) => candidate.buildingTypeId === typeId);
        if (!order) return { ok: false, reason: `${typeId} order disappeared before placement`, ticks, status: 'missing' };
        if (order.status === 'awaitingPlacement') return { ok: true, reason: '', ticks, status: order.status };
        simulation.tick();
      }
      const order = player.buildQueue.find((candidate) => candidate.buildingTypeId === typeId);
      return {
        ok: false,
        reason: `${typeId} did not reach awaitingPlacement within 2000 ticks`,
        ticks: 2000,
        status: order?.status ?? 'missing',
      };
    }, buildingTypeId);
    expect(transition.ok, `${transition.reason} (status: ${transition.status})`).toBe(true);
    await expect(page.locator('[data-action="place"]').first()).toBeVisible();
  };

  await page.click('[data-action="enqueue"][data-id="gold-yard"]');
  await expect(page.locator('#gold-value')).toHaveText('450');
  await advanceToPlacement('gold-yard');
  await placeReadyBuilding(page);
  await expect.poll(() => page.evaluate(() => window.__BEASTS_DEV__!.session.simulation.state.buildings.some((building) => building.ownerId === 0 && building.typeId === 'gold-yard')), {
    message: 'Gold Yard placement did not complete',
  }).toBe(true);

  const mining = await page.evaluate(() => {
    const simulation = window.__BEASTS_DEV__!.session.simulation;
    for (let ticks = 0; ticks < 2000 && simulation.state.players[0].stats.goldMined <= 0; ticks += 1) simulation.tick();
    const cart = simulation.state.units.find((unit) => unit.ownerId === 0 && unit.typeId === 'gold-cart');
    return {
      goldMined: simulation.state.players[0].stats.goldMined,
      tick: simulation.state.tick,
      cart: cart ? { state: cart.state, phase: cart.harvestPhase, orders: cart.orders.map((order) => order.type) } : null,
    };
  });
  expect(mining.goldMined, `Gold mining did not start: ${JSON.stringify(mining)}`).toBeGreaterThan(0);

  await page.click('[data-action="enqueue"][data-id="barracks"]');
  await advanceToPlacement('barracks');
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
  expect(trainingTicks, 'Shieldguard training order was not queued').toBeGreaterThan(0);
  const training = await page.evaluate(({ buildingId, existing, ticks }) => {
    const simulation = window.__BEASTS_DEV__!.session.simulation;
    const trainedBefore = simulation.state.players[0].stats.companiesTrained;
    for (let tick = 0; tick < ticks + 20 && simulation.state.players[0].stats.companiesTrained === trainedBefore; tick += 1) simulation.tick();
    const building = simulation.state.buildings.find((candidate) => candidate.id === buildingId);
    return {
      trainedBefore,
      trainedAfter: simulation.state.players[0].stats.companiesTrained,
      queue: building?.queue.map((order) => ({ unitTypeId: order.unitTypeId, remaining: order.remainingTicks, started: order.started })) ?? [],
      members: simulation.state.units
        .filter((unit) => unit.ownerId === 0 && unit.typeId === 'shieldguard' && !existing.includes(unit.id))
        .map((unit) => unit.members),
    };
  }, { buildingId: Number(producerId), existing: existingIds, ticks: trainingTicks });
  expect(training.trainedAfter, `Training did not complete: ${JSON.stringify(training)}`).toBe(training.trainedBefore + 1);
  expect(training.members).toEqual([10]);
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
      const point = renderer.projectRenderedEntity(unit);
      return { id: unit.id, typeId: unit.typeId, x: bounds.left + point.x, y: bounds.top + point.y };
    });
  });
  const scout = points.find((point) => point.typeId === 'scout-rider');
  if (!scout) throw new Error('Starting Scout Rider is missing');
  await page.keyboard.down('Shift');
  await page.mouse.click(scout.x - 15, scout.y - 25);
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
  // Isolate the result/Rematch UI from AI pacing with a real, lethal combat
  // action. The separate production-integration test covers a full AI Conquest.
  await page.evaluate(() => {
    const simulation = window.__BEASTS_DEV__!.session.simulation;
    const state = simulation.state;
    const humanKeep = state.buildings.find((building) => building.ownerId === 0 && building.typeId === 'keep')!;
    const attacker = state.units.find((unit) => unit.ownerId === 1 && unit.maxMembers > 1)!;
    const center = { x: humanKeep.x + (humanKeep.width - 1) / 2, y: humanKeep.y + (humanKeep.height - 1) / 2 };
    attacker.x = center.x + 1;
    attacker.y = center.y;
    attacker.previousX = attacker.x;
    attacker.previousY = attacker.y;
    humanKeep.health = 1;
    state.players[1].ai.nextThinkTick = Number.MAX_SAFE_INTEGER;
    state.players[1].visible.fill(1);
    const result = simulation.issue({ type: 'attack', playerId: 1, unitIds: [attacker.id], targetId: humanKeep.id });
    if (!result.ok) throw new Error(result.reason ?? 'Could not issue the test attack');
    simulation.tick();
  });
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

test('animates melee sword swings during real combat', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.click('#quick-button');
  await expect(page.locator('#game-viewport canvas')).toBeVisible({ timeout: 30_000 });
  const attackerId = await page.evaluate(() => {
    const session = window.__BEASTS_DEV__!.session;
    const simulation = session.simulation;
    const state = simulation.state;
    const attacker = state.units.find((unit) => unit.ownerId === 0 && unit.maxMembers > 1)!;
    const defender = state.units.find((unit) => unit.ownerId === 1 && unit.maxMembers > 1)!;
    const origin = { x: attacker.x, y: attacker.y };
    defender.x = origin.x + 1; defender.y = origin.y;
    defender.previousX = defender.x; defender.previousY = defender.y;
    state.players[1].ai.nextThinkTick = Number.MAX_SAFE_INTEGER;
    state.players[0].visible.fill(1);
    state.players[1].visible.fill(1);
    const result = simulation.issue({ type: 'attack', playerId: 0, unitIds: [attacker.id], targetId: defender.id });
    if (!result.ok) throw new Error(result.reason ?? 'Could not start the melee test');
    session['renderer'].centerOn(attacker);
    return attacker.id;
  });
  await page.waitForFunction(() => {
    const session = window.__BEASTS_DEV__!.session;
    return session['renderer']['effects'].some((effect) => effect.kind === 'melee');
  }, undefined, { timeout: 5000 });
  const clip = await unitClip(page, attackerId);
  const first = await page.screenshot({ path: testInfo.outputPath('melee-swing-a.png'), clip });
  await page.waitForTimeout(90);
  const second = await page.screenshot({ path: testInfo.outputPath('melee-swing-b.png'), clip });
  expect(first.equals(second)).toBe(false);
  expect(errors).toEqual([]);
});

test('animates Gold Cart loading work', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.click('#quick-button');
  await expect(page.locator('#game-viewport canvas')).toBeVisible({ timeout: 30_000 });
  await page.click('[data-action="enqueue"][data-id="gold-yard"]');
  await page.evaluate(() => window.__BEASTS_DEV__!.session.simulation.advance(301));
  await placeReadyBuilding(page);
  await page.waitForFunction(() => window.__BEASTS_DEV__!.session.simulation.state.units.some((unit) => unit.ownerId === 0 && unit.typeId === 'gold-cart'), undefined, { timeout: 5000 });
  const cartId = await page.evaluate(() => {
    const session = window.__BEASTS_DEV__!.session;
    const state = session.simulation.state;
    const cart = state.units.find((unit) => unit.ownerId === 0 && unit.typeId === 'gold-cart')!;
    const yard = state.buildings.find((building) => building.ownerId === 0 && building.typeId === 'gold-yard')!;
    const vein = state.map.goldVeins[0];
    cart.x = vein.x; cart.y = vein.y; cart.previousX = vein.x; cart.previousY = vein.y;
    cart.harvestPhase = 'loading';
    session['registry'].balance.cartLoadTicks = 6000;
    cart.harvestTimer = 3000;
    cart.state = 'harvesting';
    cart.veinId = vein.id;
    cart.yardId = yard.id;
    cart.orders = [];
    state.players[1].ai.nextThinkTick = Number.MAX_SAFE_INTEGER;
    session['renderer'].centerOn(cart);
    return cart.id;
  });
  await page.waitForTimeout(100);
  const clip = await unitClip(page, cartId);
  const first = await page.screenshot({ path: testInfo.outputPath('cart-work-a.png'), clip });
  await page.waitForTimeout(150);
  const second = await page.screenshot({ path: testInfo.outputPath('cart-work-b.png'), clip });
  expect(first.equals(second)).toBe(false);
  expect(await page.evaluate((id) => window.__BEASTS_DEV__!.session.simulation.state.units.find((unit) => unit.id === id)?.harvestPhase, cartId)).toBe('loading');
  expect(errors).toEqual([]);
});
