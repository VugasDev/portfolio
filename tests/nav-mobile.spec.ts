import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Handy-Navigation: Logo, Lebenslauf, Sprachumschalter und Aufklappmenü müssen in die Leiste passen.
for (const width of [320, 360, 390]) for (const prefix of ['', '/en']) {
  test(`Handy-Menü ${prefix || '/'} bei ${width} px: passt in die Leiste, öffnet und schließt`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${prefix}/`);
    const menu = page.locator('[data-nav-menu]');
    const summary = menu.locator('summary');

    // Jedes sichtbare Element der Leiste liegt innerhalb des Bildschirms und überdeckt kein anderes.
    const boxes = await page.locator('nav').first().locator('a:visible, summary:visible').evaluateAll(els =>
      els.map(e => e.getBoundingClientRect()).map(r => ({ left: r.left, right: r.right })));
    expect(boxes).toHaveLength(4);
    for (const b of boxes) {
      expect(b.left).toBeGreaterThanOrEqual(0);
      expect(b.right).toBeLessThanOrEqual(width);
    }
    boxes.sort((a, b) => a.left - b.left);
    for (let i = 1; i < boxes.length; i++) expect(boxes[i].left - boxes[i - 1].right).toBeGreaterThanOrEqual(8);

    const link = menu.locator(`a[href="${prefix}/blog"]`);
    await expect(link).toBeHidden();
    await summary.click();
    await expect(menu.locator('a')).toHaveCount(5);
    for (const a of await menu.locator('a').all()) await expect(a).toBeInViewport({ ratio: 1 });

    const blocking = (await new AxeBuilder({ page }).include('nav').analyze()).violations
      .filter(v => v.impact === 'critical' || v.impact === 'serious');
    expect(blocking.map(v => v.id)).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(link).toBeHidden();
    await expect(summary).toBeFocused();

    await summary.click();
    await page.mouse.click(5, 780); // neben dem Menü, im Seitenrand
    await expect(link).toBeHidden();

    await summary.click();
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${prefix}/blog/?$`));
  });
}

test('Handy-Menü bleibt bei geringer Höhe bis zum letzten Eintrag erreichbar', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 256 });
  await page.goto('/blog');
  await page.locator('[data-nav-menu] summary').click();
  const last = page.locator('[data-nav-menu] a').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
});

test('Lebenslauf ist am Handy ohne Menü erreichbar', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/blog');
  await page.locator('nav').first().getByRole('link', { name: 'Lebenslauf' }).click();
  await expect(page).toHaveURL(/\/cv\/?$/);
});

test.describe('ohne JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('Handy-Menü lässt sich trotzdem öffnen', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/');
    await page.locator('[data-nav-menu] summary').click();
    await expect(page.locator('[data-nav-menu] a[href="/projects"]')).toBeVisible();
  });
});
