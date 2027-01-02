import { expect, test } from '@playwright/test';

async function openQuickMatch(page: import('@playwright/test').Page) {
  await page.goto('/');
  await page.click('#quick-button');
  await expect(page.locator('#game-viewport canvas')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(300);
}

async function clickRenderedUnit(page: import('@playwright/test').Page, role: 'scout' | 'infantry', offset: { x: number; y: number }) {
  const viewport = await page.locator('#game-viewport').boundingBox();
  if (!viewport) throw new Error('Missing viewport');
  const point = await page.evaluate((wantedRole) => {
    const session = window.__BEASTS_DEV__!.session;
    const unit = session.simulation.getView(0).units.find((candidate) => (
      candidate.ownerId === 0 && session.simulation.registry.getUnit(candidate.typeId)?.role === wantedRole
    ));
    if (!unit) throw new Error(`Missing ${wantedRole}`);
    return session['renderer'].projectRenderedEntity(unit);
  }, role);
  await page.mouse.click(viewport.x + point.x + offset.x, viewport.y + point.y + offset.y);
}

test('clicks the rendered scout body and company edge instead of only the ground center', async ({ page }) => {
  await openQuickMatch(page);
  await clickRenderedUnit(page, 'scout', { x: -15, y: -25 });
  await expect(page.locator('.selection-card').first()).toContainText('Scout Rider');

  await clickRenderedUnit(page, 'infantry', { x: 32, y: -15 });
  await expect(page.locator('.selection-card').first()).toContainText('Shieldguard');
});

test('selection rectangle is drawn at the cursor inside the viewport', async ({ page }) => {
  await openQuickMatch(page);
  const viewport = await page.locator('#game-viewport').boundingBox();
  if (!viewport) throw new Error('Missing viewport');
  const start = { x: viewport.x + 40, y: viewport.y + 40 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 120, start.y + 100, { steps: 8 });
  const box = await page.locator('#selection-box').boundingBox();
  expect(box).not.toBeNull();
  expect(Math.abs(box!.x - start.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(box!.y - start.y)).toBeLessThanOrEqual(2);
  expect(Math.abs(box!.width - 120)).toBeLessThanOrEqual(2);
  expect(Math.abs(box!.height - 100)).toBeLessThanOrEqual(2);
  await page.mouse.up();
});

test.describe('high-DPI selection', () => {
  test.use({ deviceScaleFactor: 2 });

  test('rendered sprite hit testing remains aligned at deviceScaleFactor 2', async ({ page }) => {
    await openQuickMatch(page);
    const dimensions = await page.evaluate(() => {
      const viewport = document.querySelector('#game-viewport')!.getBoundingClientRect();
      const canvas = document.querySelector('#game-viewport canvas')!.getBoundingClientRect();
      return { viewport: { width: viewport.width, height: viewport.height }, canvas: { width: canvas.width, height: canvas.height } };
    });
    expect(dimensions.canvas).toEqual(dimensions.viewport);
    await clickRenderedUnit(page, 'scout', { x: -15, y: -25 });
    await expect(page.locator('.selection-card').first()).toContainText('Scout Rider');
  });
});

test('clicks the whole rendered building sprite instead of only its tip', async ({ page }) => {
  await openQuickMatch(page);
  const viewport = await page.locator('#game-viewport').boundingBox();
  if (!viewport) throw new Error('Missing viewport');
  const points = await page.evaluate(() => {
    const session = window.__BEASTS_DEV__!.session;
    const renderer = session['renderer'];
    const view = session.simulation.getView(0);
    const keep = view.buildings.find((building) => (
      building.ownerId === 0 && session.simulation.registry.getBuilding(building.typeId)?.role === 'keep'
    ))!;
    const center = renderer.projectRenderedEntity(keep);
    const sprite = renderer['visuals'].get(keep.id)!.sprites[0];
    const bounds = sprite.getBounds();
    return {
      center,
      corner: { x: bounds.minX + 2, y: bounds.minY + 2 },
    };
  });
  // The bottom of the visible keep body, near the ground center.
  await page.mouse.click(viewport.x + points.center.x, viewport.y + points.center.y - 5);
  await expect(page.locator('.selection-card').first()).toContainText('Keep');
  // The middle of the visible body.
  await page.mouse.click(viewport.x + points.center.x, viewport.y + points.center.y - 40);
  await expect(page.locator('.selection-card').first()).toContainText('Keep');
  // The transparent texture corner must not steal the click: nothing (or
  // whatever is behind) is selected, but never the Keep through thin air.
  await page.mouse.click(viewport.x + points.corner.x, viewport.y + points.corner.y);
  await expect(page.locator('#selection-cards')).not.toContainText('Keep');
});
