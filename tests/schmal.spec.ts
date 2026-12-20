import { test, expect } from '@playwright/test';

// Keine Seite darf sich seitlich verschieben lassen: sehr schmales Handy (und Rechner bei 400 % Zoom), Tablet hochkant, Tablet quer.
for (const breite of [320, 768, 1024]) for (const [name, gehoertDazu] of [
  ['deutsche Seiten', (pfad: string) => !pfad.startsWith('/en/')],
  ['englische Seiten', (pfad: string) => pfad.startsWith('/en/')],
] as const) {
  test(`${breite} px breit: ${name} passen auf den Bildschirm`, async ({ page, request }) => {
    test.setTimeout(90_000);
    const sitemap = await (await request.get('/sitemap-0.xml')).text();
    const pfade = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => new URL(m[1]).pathname).filter(gehoertDazu);
    expect(pfade.length).toBeGreaterThan(10);

    await page.setViewportSize({ width: breite, height: 800 });
    const zuBreit: string[] = [];
    for (const pfad of pfade) {
      await page.goto(pfad);
      const inhalt = await page.evaluate(() => document.documentElement.scrollWidth);
      if (inhalt > breite) zuBreit.push(`${pfad} ist ${inhalt} px breit`);
    }
    expect(zuBreit).toEqual([]);
  });
}
