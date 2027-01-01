import { expect, test, type Page } from '@playwright/test';

test.setTimeout(90_000);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('beasts-report-test-cleared')) return;
    localStorage.clear();
    sessionStorage.setItem('beasts-report-test-cleared', '1');
  });
});

async function openQuickMatch(page: Page): Promise<void> {
  await page.goto('/');
  await page.click('#quick-button');
  await expect(page.locator('#game-viewport canvas')).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => window.__BEASTS_DEV__?.session.simulation.state.status === 'playing');
}

async function forceDefeat(page: Page): Promise<void> {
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
}

test('cancels a ready building after Escape and releases the shared queue with the normal refund', async ({ page }) => {
  await openQuickMatch(page);
  await page.click('[data-action="enqueue"][data-id="gold-yard"]');
  await page.evaluate(() => window.__BEASTS_DEV__!.session.simulation.advance(301));
  const row = page.locator('.queue-item').filter({ hasText: 'Gold Yard' });
  await expect(row).toBeVisible();
  await row.locator('[data-action="place"]').click();
  await page.keyboard.press('Escape');
  await expect(row.locator('[data-action="place"]')).toBeVisible();
  await expect(row.locator('[data-action="cancel-build"]')).toBeVisible();

  const before = await page.evaluate(async () => {
    const modulePath = '/src/simulation/progression.ts';
    const progression = await import(modulePath);
    const session = window.__BEASTS_DEV__!.session;
    const { state, registry } = session.simulation;
    const order = state.players[0].buildQueue[0];
    return {
      gold: state.players[0].gold,
      refund: progression.getRefundAmount(registry, order.cost, order.started),
    };
  });
  await row.locator('[data-action="cancel-build"]').click();
  await expect(page.locator('.queue-item')).toHaveCount(0);
  await expect(page.locator('#gold-value')).toHaveText(String(before.gold + before.refund));

  await page.click('[data-action="enqueue"][data-id="house"]');
  const next = await page.evaluate(() => {
    const simulation = window.__BEASTS_DEV__!.session.simulation;
    simulation.tick();
    const order = simulation.state.players[0].buildQueue[0];
    return { started: order.started, remaining: order.remainingTicks, total: order.totalTicks };
  });
  expect(next.started).toBe(true);
  expect(next.remaining).toBeLessThan(next.total);
});

test('Quick Start and Rematch preserve the saved custom Skirmish setup', async ({ page }) => {
  await page.goto('/');
  await page.click('#skirmish-button');
  await page.click('[data-map="hollowwood-basin"]');
  await page.click('[data-preset="2v2"]');
  await page.click('#save-button');
  const saved = await page.evaluate(() => localStorage.getItem('beasts-and-banners.skirmish.v1'));
  expect(saved).toContain('hollowwood-basin');

  await page.click('#back-button');
  await page.click('#quick-button');
  await expect(page.locator('#game-viewport canvas')).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => localStorage.getItem('beasts-and-banners.skirmish.v1'))).toBe(saved);

  await forceDefeat(page);
  await page.click('[data-modal="rematch"]');
  await expect(page.locator('#game-viewport canvas')).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => window.__BEASTS_DEV__?.session.simulation.state.status === 'playing');
  const rematch = await page.evaluate(() => ({
    mapId: window.__BEASTS_DEV__!.session['config'].mapId,
    players: window.__BEASTS_DEV__!.session.simulation.state.players.length,
    saved: localStorage.getItem('beasts-and-banners.skirmish.v1'),
  }));
  expect(rematch.mapId).toBe('ember-crossing');
  expect(rematch.players).toBe(2);
  expect(rematch.saved).toBe(saved);

  await page.click('#pause-button');
  await page.click('[data-modal="exit"]');
  await expect(page.getByRole('heading', { name: 'Skirmish Setup' })).toBeVisible();
  await expect(page.locator('[data-map="hollowwood-basin"]')).toHaveClass(/selected/);
  await expect(page.locator('.slot-row')).toHaveCount(4);
  expect(await page.evaluate(() => localStorage.getItem('beasts-and-banners.skirmish.v1'))).toBe(saved);
});

test('shrinking a map retains one human, an opponent and distinct teams', async ({ page }) => {
  await page.goto('/');
  await page.click('#skirmish-button');
  await page.click('[data-map="the-broken-march"]');
  await page.click('[data-preset="4v4"]');
  await page.locator('[data-row="7"][data-row-field="control"]').selectOption('human');
  await page.click('[data-map="ember-crossing"]');

  const rows = await page.locator('[data-row-field="control"]').evaluateAll((elements) => elements.map((element) => ({
    control: (element as HTMLSelectElement).value,
    slot: Number((element as HTMLSelectElement).dataset.row),
  })));
  expect(rows.filter((row) => row.control === 'human')).toHaveLength(1);
  expect(rows.some((row) => row.control === 'ai')).toBe(true);
  const teams = await page.locator('[data-row-field="team"]:not([disabled])').evaluateAll((elements) => elements.map((element) => (element as HTMLSelectElement).value));
  expect(new Set(teams).size).toBeGreaterThanOrEqual(2);
  await expect(page.locator('#setup-error')).toHaveText('');
  await page.click('#start-button');
  await expect(page.locator('#game-viewport canvas')).toBeVisible({ timeout: 30_000 });
});

test('pause is an accessible modal with trapped focus, working Escape and focus restoration', async ({ page }) => {
  await openQuickMatch(page);
  await page.locator('#pause-button').focus();
  await page.keyboard.press('Enter');
  const modal = page.locator('#modal-root');
  await expect(modal).toBeVisible();
  await expect(modal).toHaveAttribute('role', 'dialog');
  await expect(modal).toHaveAttribute('aria-modal', 'true');
  await expect(page.locator('[data-modal="resume"]')).toBeFocused();
  expect(await page.locator('.topbar').evaluate((element: HTMLElement) => element.inert)).toBe(true);

  await page.locator('[data-modal="exit"]').focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('#pause-volume')).toBeFocused();
  await page.locator('#pause-volume').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('[data-modal="exit"]')).toBeFocused();

  await page.locator('#pause-volume').focus();
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
  await expect(page.locator('#pause-button')).toBeFocused();
  expect(await page.locator('.topbar').evaluate((element: HTMLElement) => element.inert)).toBe(false);
  expect(await page.evaluate(() => window.__BEASTS_DEV__!.session['paused'])).toBe(false);
});

test('lobby re-rendering restores the same control focus', async ({ page }) => {
  await page.goto('/');
  await page.click('#skirmish-button');
  await page.click('[data-map="the-broken-march"]');
  await page.click('[data-preset="4v4"]');
  const control = page.locator('[data-row="7"][data-row-field="control"]');
  await control.focus();
  await control.selectOption('human');
  expect(await page.evaluate(() => ({
    row: (document.activeElement as HTMLElement)?.dataset.row,
    field: (document.activeElement as HTMLElement)?.dataset.rowField,
  }))).toEqual({ row: '7', field: 'control' });

  const map = page.locator('[data-map="ember-crossing"]');
  await map.focus();
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => (document.activeElement as HTMLElement)?.dataset.map)).toBe('ember-crossing');
});

for (const viewport of [{ width: 900, height: 520 }, { width: 1024, height: 576 }]) {
  test(`keeps pause, selection and sidebar usable at ${viewport.width}x${viewport.height}${viewport.width === 1024 ? ' (zoom-equivalent)' : ''}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openQuickMatch(page);
    const pauseBox = await page.locator('#pause-button').boundingBox();
    const selectionBox = await page.locator('.selection-bar').boundingBox();
    expect(pauseBox).not.toBeNull();
    expect(selectionBox).not.toBeNull();
    expect(pauseBox!.x).toBeGreaterThanOrEqual(0);
    expect(pauseBox!.y).toBeGreaterThanOrEqual(0);
    expect(pauseBox!.x + pauseBox!.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(pauseBox!.y + pauseBox!.height).toBeLessThanOrEqual(viewport.height + 1);
    expect(selectionBox!.x).toBeGreaterThanOrEqual(0);
    expect(selectionBox!.y).toBeGreaterThanOrEqual(0);
    expect(selectionBox!.x + selectionBox!.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(selectionBox!.y + selectionBox!.height).toBeLessThanOrEqual(viewport.height + 1);

    const sidebar = await page.locator('#sidebar-content').evaluate((element) => {
      const before = element.scrollTop;
      element.scrollTop = 120;
      return {
        overflowY: getComputedStyle(element).overflowY,
        scrolled: element.scrollTop > before,
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight,
      };
    });
    expect(['auto', 'scroll']).toContain(sidebar.overflowY);
    expect(sidebar.scrollHeight).toBeGreaterThan(sidebar.clientHeight);
    expect(sidebar.scrolled).toBe(true);

    await page.click('#pause-button');
    await expect(page.locator('#modal-root')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#modal-root')).toBeHidden();
  });
}

test('loads match code only after the player starts a match', async ({ page }) => {
  const matchRequests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path === '/src/ui/game.ts' || path.startsWith('/src/rendering/')) matchRequests.push(path);
  });
  await page.goto('/');
  await expect(page.locator('#quick-button')).toBeVisible();
  expect(matchRequests).toEqual([]);
  await page.click('#quick-button');
  await expect(page.locator('#game-viewport canvas')).toBeVisible({ timeout: 30_000 });
  expect(matchRequests).toContain('/src/ui/game.ts');
});
