// Makes the Chrome Web Store images in store/: four 1280x800 screenshots of the built extension and the
// 440x280 promo tile. Needs `npm run build` first and the samples in tests/samples/.
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { rmSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');

const root = resolve(import.meta.dirname, '..');
const dist = join(root, 'dist'), samples = join(root, 'tests/samples'), store = join(root, 'store');
const profile = join(root, 'tests/out/store-profile');
rmSync(profile, { recursive: true, force: true });
const ctx = await chromium.launchPersistentContext(profile, {
  headless: true, channel: 'chromium', viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
let [worker] = ctx.serviceWorkers();
if (!worker) worker = await ctx.waitForEvent('serviceworker');
ctx.setDefaultTimeout(180000);
const viewer = `chrome-extension://${new URL(worker.url()).host}/viewer.html`;
await new Promise((r) => setTimeout(r, 1500));
for (const p of ctx.pages()) if (p.url().startsWith(viewer)) await p.close();

async function open(file) {
  const page = await ctx.newPage();
  await page.goto(viewer);
  await page.locator('#file-input').setInputFiles(join(samples, file));
  await page.waitForFunction(() => window.splatViewer?.current, null, { timeout: 120000 });
  await page.waitForTimeout(2500);
  return page;
}
const settle = (page) => page.waitForTimeout(2200);

// 1. a splat with two measurements
{
  const page = await open('pole.ply');
  await page.click('#up-btn'); await page.click('[data-up="-y"]'); await settle(page);
  await page.evaluate(() => {
    const { viewer: v } = window.splatViewer;
    const c = v.bounds.center;
    v.flyTo(c.clone().add({ x: v.bounds.radius * 0.45, y: v.bounds.radius * 0.28, z: v.bounds.radius * 0.5 }), c.clone(), 0);
  });
  await settle(page);
  await page.click('#measure-btn');
  const c = await page.evaluate(() => window.splatViewer.viewer.toScreen(window.splatViewer.viewer.bounds.center));
  const tryPair = async (a, b) => {
    const ok = await page.evaluate(([a, b]) => !!(window.splatViewer.viewer.pick(a.x, a.y) && window.splatViewer.viewer.pick(b.x, b.y)), [a, b]);
    if (ok) { await page.mouse.click(a.x, a.y); await page.mouse.click(b.x, b.y); }
  };
  await tryPair({ x: c.x - 180, y: c.y + 40 }, { x: c.x + 60, y: c.y + 90 });
  await tryPair({ x: c.x + 140, y: c.y - 60 }, { x: c.x + 150, y: c.y + 60 });
  await page.mouse.move(10, 400);
  await settle(page);
  await page.screenshot({ path: join(store, 'screenshot-1-measure.png') });
  // 2. the same scan from the top
  await page.click('#measure-btn');
  await page.click('[data-mode="top"]');
  await settle(page);
  await page.screenshot({ path: join(store, 'screenshot-2-top.png') });
  await page.close();
}
// 3. a LAZ point cloud
{
  const page = await open('pole_rgb.laz');
  await page.locator('#pointsize').fill('3');
  await page.locator('#pointsize').blur();
  await page.evaluate(() => { const v = window.splatViewer.viewer; v.setPointSize(3); });
  await settle(page);
  await page.screenshot({ path: join(store, 'screenshot-3-pointcloud.png') });
  await page.close();
}
// 4. the up-axis menu
{
  const page = await open('pole.sog');
  await page.click('#up-btn');
  await settle(page);
  await page.screenshot({ path: join(store, 'screenshot-4-orientation.png') });
  await page.close();
}
// promo tile
{
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 440, height: 280 });
  await page.goto('file://' + join(root, 'store/tile.html'));
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(store, 'promo-tile-440x280.png') });
  await page.close();
}
await ctx.close();
console.log('store images written');
