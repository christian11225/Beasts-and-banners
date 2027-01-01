import { expect, test } from '@playwright/test';

/**
 * A + click used to be plain Attack Move: the clicked enemy was only a
 * destination and companies engaged whichever enemy they saw first. Now A +
 * click on a visible enemy issues an explicit attack order on that exact
 * target for every selected company.
 */
test('A + click on an enemy attacks that exact target, not the closest building', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.click('#quick-button');
  await expect(page.locator('#game-viewport canvas')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(300);

  const setup = await page.evaluate(() => {
    const session = window.__BEASTS_DEV__!.session;
    const simulation = session.simulation;
    const state = simulation.state;
    const registry = simulation.registry;
    const human = state.units.find((unit) => unit.ownerId === 0 && unit.maxMembers > 1)!;
    const enemyCompany = state.units.find((unit) => unit.ownerId === 1 && unit.maxMembers > 1)!;
    const enemyKeep = state.buildings.find((building) => building.ownerId === 1
      && registry.getBuilding(building.typeId)?.role === 'keep')!;
    // A hostile building closer to the human company, and the hostile company
    // the player will click farther away. Positions keep the rendered sprites
    // clearly separated so each click hits the intended entity.
    enemyKeep.x = Math.round(human.x) + 4;
    enemyKeep.y = Math.round(human.y) + 3;
    // Within the human Keep's 10-tile sight so the company stays in the view
    // after visibility recomputes (a manual visible.fill would be wiped).
    enemyCompany.x = human.x + 8;
    enemyCompany.y = human.y + 1;
    enemyCompany.previousX = enemyCompany.x;
    enemyCompany.previousY = enemyCompany.y;
    state.players[1].ai.nextThinkTick = Number.MAX_SAFE_INTEGER;
    state.players[0].visible.fill(1);
    state.players[0].explored.fill(1);
    return { humanId: human.id, enemyCompanyId: enemyCompany.id, enemyKeepId: enemyKeep.id };
  });

  const viewport = await page.locator('#game-viewport').boundingBox();
  if (!viewport) throw new Error('Missing viewport');
  const humanPoint = await page.evaluate((humanId) => {
    const session = window.__BEASTS_DEV__!.session;
    const unit = session.simulation.getView(0).units.find((candidate) => candidate.id === humanId)!;
    return session['renderer'].projectRenderedEntity(unit);
  }, setup.humanId);
  // Click a rendered member at the company edge, like the selection tests, so
  // the click cannot land on the Keep sprite behind the formation.
  await page.mouse.click(viewport.x + humanPoint.x + 32, viewport.y + humanPoint.y - 15);
  await expect(page.locator('.selection-card').first()).toContainText('Shieldguard');

  await page.keyboard.press('a');
  const enemyPoint = await page.evaluate((enemyId) => {
    const session = window.__BEASTS_DEV__!.session;
    const unit = session.simulation.getView(0).units.find((candidate) => candidate.id === enemyId)!;
    return session['renderer'].projectRenderedEntity(unit);
  }, setup.enemyCompanyId);
  await page.mouse.click(viewport.x + enemyPoint.x, viewport.y + enemyPoint.y - 20);

  const order = await page.evaluate((humanId) => {
    const unit = window.__BEASTS_DEV__!.session.simulation.state.units.find((candidate) => candidate.id === humanId)!;
    return { type: unit.orders[0]?.type, targetId: unit.orders[0]?.targetId };
  }, setup.humanId);
  expect(order.type).toBe('attack');
  expect(order.targetId).toBe(setup.enemyCompanyId);
  expect(order.targetId).not.toBe(setup.enemyKeepId);
  expect(errors).toEqual([]);
});
