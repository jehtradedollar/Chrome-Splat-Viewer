// End-to-end check of the built extension in Chromium: loads dist/ as an unpacked extension, opens each sample
// through the file picker, a web link and a file:// address, and saves screenshots to tests/out/.
// Samples: put pole.ply, pole.sog, pole_rgb.las, pole_rgb.laz, pole_v14.laz in tests/samples/ (not committed).
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dist = join(root, 'dist');
const samples = join(root, 'tests/samples');
const out = join(root, 'tests/out');
mkdirSync(out, { recursive: true });
const only = process.argv.slice(2);

const server = createServer((req, res) => {
  const name = decodeURIComponent(req.url.split('?')[0].slice(1));
  if (name === 'page.html') {
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end('<a id="ply" href="/pole.ply">pole.ply</a> <a id="laz" href="/pole_rgb.laz">pole_rgb.laz</a>');
  }
  const p = join(samples, name);
  if (!existsSync(p)) { res.writeHead(404); return res.end(); }
  const data = readFileSync(p);
  res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': data.length });
  res.end(data);
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}`;

const profile = join(root, 'tests/out/profile');
rmSync(profile, { recursive: true, force: true });
const ctx = await chromium.launchPersistentContext(profile, {
  headless: true,
  channel: 'chromium',
  viewport: { width: 1360, height: 820 },
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
let [worker] = ctx.serviceWorkers();
if (!worker) worker = await ctx.waitForEvent('serviceworker');
const id = new URL(worker.url()).host;
const viewerUrl = `chrome-extension://${id}/viewer.html`;
// the first-run page opens on install; check it, then close it so it doesn't get in the way
{
  const deadline = Date.now() + 10000;
  let welcome;
  while (!(welcome = ctx.pages().find((p) => p.url().includes('welcome') || p.url().startsWith(viewerUrl))) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
  if (welcome) { await welcome.waitForTimeout(800); await welcome.screenshot({ path: join(out, 'welcome.png') }); await welcome.close(); }
  var welcomeOpened = !!welcome;
}
const results = [];
const log = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const want = (n) => !only.length || only.some((o) => n.includes(o));

async function waitLoaded(page, timeout = 120000) {
  await page.waitForFunction(() => window.splatViewer?.current || !document.getElementById('notice').hidden, null, { timeout, polling: 250 });
  await page.waitForTimeout(2500);   // let splats sort and draw
  if (!(await page.locator('#notice').isHidden())) return { error: await page.locator('#notice').innerText() };
  return page.evaluate(() => ({ ...window.splatViewer.current, up: window.splatViewer.viewer.up }));
}

function watch(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return errors;
}

log('first-run page opens on install', welcomeOpened);

// 1. empty state
if (want('empty')) {
  const page = await ctx.newPage();
  const errors = watch(page);
  await page.goto(viewerUrl);
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(out, 'empty.png') });
  log('empty state', (await page.locator('#empty').isVisible()) && !errors.length, errors.join(' | '));
  await page.close();
}

// 2. each sample through the file picker
// the up axis each sample should open with (pole.ply's header says z up, but the scan is -Y up)
const UP = { 'variant_linear_opacity.ply': '-y', 'variant_2dgs.ply': '-y', 'variant_rgb.ply': '-y', 'variant_double_be.ply': '-y', 'variant_compressed.compressed.ply': '-y', 'scene.ply': null, 'pole.ply': '-y', 'pole.sog': '-y', 'pine.ply': 'z', 'pole_rgb.las': 'z', 'pole_rgb.laz': 'z', 'pole_v14.laz': 'z', 'cloud.ply': 'z', 'bracket.obj': 'y', 'bracket.stl': 'z', 'bracket.step': 'z' };
for (const file of Object.keys(UP)) {
  if (!want(file) || !existsSync(join(samples, file))) continue;
  const page = await ctx.newPage();
  const errors = watch(page);
  await page.goto(viewerUrl);
  await page.locator('#file-input').setInputFiles(join(samples, file));
  const r = await waitLoaded(page);
  await page.screenshot({ path: join(out, `open-${file}.png`) });
  // every splat layout must open as splats, not as a point cloud
  const kindOk = !file.startsWith('variant_') && file !== 'scene.ply' || r.kind === 'splats';
  log(`open ${file}`, !r.error && r.count > 0 && !errors.length && kindOk && (UP[file] === null || r.up === UP[file]), r.error || `${r.count} ${r.kind}, up ${r.up}${errors.length ? ' errors: ' + errors.join(' | ') : ''}`);
  await page.close();
}

// 2b. a textured .obj: picked together with its .mtl and image, picked alone, and opened from disk (textures found beside it)
if (want('textured')) {
  const dir = join(samples, 'textured');
  const texturedState = (page) => page.evaluate(() => {
    let maps = 0;
    window.splatViewer.viewer.object.traverse((o) => { if (o.isMesh) [].concat(o.material).forEach((m) => { if (m.map?.image) maps++; }); });
    return { maps, note: document.getElementById('file-note').hidden ? '' : document.getElementById('file-note').textContent };
  });
  for (const [label, files] of [['with its files', ['crate.obj', 'crate.mtl', 'crate_diffuse.png']], ['alone', ['crate.obj']]]) {
    const page = await ctx.newPage();
    const errors = watch(page);
    await page.goto(viewerUrl);
    await page.locator('#file-input').setInputFiles(files.map((f) => join(dir, f)));
    const r = await waitLoaded(page);
    const t = r.error ? {} : await texturedState(page);
    await page.screenshot({ path: join(out, `textured-${label.replace(/\W+/g, '-')}.png`) });
    const ok = label === 'alone' ? t.maps === 0 && /crate\.mtl/.test(t.note) : t.maps > 0 && !t.note;
    log(`textured obj ${label}`, !r.error && ok && !errors.length, r.error || `${t.maps} textures${t.note ? ', note: ' + t.note.slice(0, 50) : ''}${errors.length ? ' errors: ' + errors.join(' | ') : ''}`);
    await page.close();
  }
  // an .obj picked by itself: Find textures asks for its folder (the folder picker is stood in for here, as a
  // headless browser can't show it) and the model opens again with its textures
  {
    const page = await ctx.newPage();
    await page.goto(viewerUrl);
    await page.locator('#file-input').setInputFiles(join(dir, 'crate.obj'));
    await waitLoaded(page);
    const before = await texturedState(page);
    const buttonShown = await page.locator('#folder-btn').isVisible();
    const folder = ['crate.obj', 'crate.mtl', 'crate_diffuse.png'].map((f) => [f, readFileSync(join(dir, f)).toString('base64')]);
    await page.evaluate((folder) => {
      const files = folder.map(([name, b64]) => new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name));
      window.showDirectoryPicker = async () => ({ async *values() { for (const f of files) yield { kind: 'file', getFile: async () => f }; } });
    }, folder);
    await page.click('#folder-btn');
    await page.waitForTimeout(3000);
    const after = await texturedState(page);
    await page.screenshot({ path: join(out, 'textured-find-in-folder.png') });
    log('obj picked alone finds textures in its folder', before.maps === 0 && buttonShown && after.maps > 0 && !after.note, `button ${buttonShown}, textures ${before.maps} then ${after.maps}`);
    await page.close();
  }
  // an .obj with no .mtl and a .png beside it with the same name, opened through the Open dialog and from disk
  {
    const page = await ctx.newPage();
    await page.goto(viewerUrl);
    const accept = await page.locator('#file-input').getAttribute('accept');
    await page.locator('#file-input').setInputFiles(['scan.obj', 'scan.png'].map((f) => join(samples, 'textured_nomtl', f)));
    const r = await waitLoaded(page);
    const t = r.error ? {} : await texturedState(page);
    log('obj with a png and no mtl', !r.error && t.maps > 0 && /\.png/.test(accept) && /\.mtl/.test(accept), r.error || `${t.maps} textures, dialog allows png and mtl: ${/\.png/.test(accept) && /\.mtl/.test(accept)}`);
    await page.screenshot({ path: join(out, 'textured-png-no-mtl.png') });
    await page.goto(`${viewerUrl}?src=${encodeURIComponent('file://' + join(samples, 'textured_nomtl', 'scan.obj'))}`);
    const r2 = await waitLoaded(page);
    const t2 = r2.error ? {} : await texturedState(page);
    log('obj from disk finds the png beside it', !r2.error && t2.maps > 0, r2.error || `${t2.maps} textures`);
    await page.close();
  }
  const page = await ctx.newPage();
  await page.goto(`${viewerUrl}?src=${encodeURIComponent('file://' + join(dir, 'crate.obj'))}`);
  const r = await waitLoaded(page);
  const t = r.error ? {} : await texturedState(page);
  log('textured obj from disk finds its textures', !r.error && t.maps > 0, r.error || `${t.maps} textures`);
  await page.close();
}

// 3. tools on the splat: modes, turn, up axis, measure
if (want('tools') && existsSync(join(samples, 'pole.ply'))) {
  const page = await ctx.newPage();
  const errors = watch(page);
  await page.goto(viewerUrl);
  await page.locator('#file-input').setInputFiles(join(samples, 'pole.ply'));
  await waitLoaded(page);
  await page.click('#up-btn');
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(out, 'tools-upmenu.png') });
  await page.click('#up-btn');
  // measure between two points on the scan
  await page.click('#measure-btn');
  const box = await page.locator('#view').boundingBox();
  const pts = await page.evaluate(() => {
    const v = window.splatViewer.viewer;
    const c = v.toScreen(v.bounds.center);
    return [c, { x: c.x + 120, y: c.y + 40 }, { x: c.x - 110, y: c.y + 30 }];
  });
  let hits = [];
  for (const p of pts) hits.push(await page.evaluate(([x, y]) => !!window.splatViewer.viewer.pick(x, y), [p.x, p.y]));
  const good = pts.filter((_, i) => hits[i]);
  if (good.length >= 2) { await page.mouse.click(good[0].x, good[0].y); await page.mouse.click(good[1].x, good[1].y); }
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, 'tools-measure.png') });
  const n = await page.evaluate(() => window.splatViewer.measure.items.length);
  log('measure', n === 1, `picks ${hits.join(',')} measurements ${n}`);
  await page.click('#turn-btn');
  await page.waitForTimeout(900);
  const turns = await page.evaluate(() => window.splatViewer.viewer.turns);
  await page.screenshot({ path: join(out, 'tools-turned.png') });
  log('turn 90', turns === 1);
  await page.click('[data-mode="top"]');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: join(out, 'tools-top.png') });
  await page.click('[data-mode="fly"]');
  await page.keyboard.down('w'); await page.waitForTimeout(500); await page.keyboard.up('w');
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, 'tools-fly.png') });
  await page.click('[data-mode="orbit"]');
  await page.click('#home-btn');
  await page.waitForTimeout(900);
  await page.click('#help-btn');
  await page.screenshot({ path: join(out, 'tools-help.png') });
  await page.click('#settings-btn');
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, 'tools-settings.png') });
  log('tools without errors', !errors.length, errors.join(' | '));
  await page.close();
}

// 4. clicking a link to a splat on a website opens the viewer instead of downloading
if (want('link')) {
  const page = await ctx.newPage();
  await page.goto(`${base}/page.html`);
  const opened = ctx.waitForEvent('page', { timeout: 15000 }).catch(() => null);
  await page.click('#laz');
  const vp = await opened;
  let ok = false, detail = 'no viewer tab opened';
  if (vp) {
    await vp.waitForLoadState();
    const r = await waitLoaded(vp);
    ok = vp.url().startsWith(viewerUrl) && !r.error && r.count > 0;
    detail = r.error || `${r.count} ${r.kind} from ${vp.url().slice(0, 90)}`;
    await vp.screenshot({ path: join(out, 'link-laz.png') });
    await vp.close();
  }
  log('website link opens in viewer', ok, detail);
  await page.close();
}

// 5. a local file opened in Chrome (what a double-click does): first without file access, then with it
if (want('local')) {
  const fileUrl = 'file://' + join(samples, 'pole_rgb.laz');
  const tryOpen = async (label) => {
    const page = await ctx.newPage();
    const opened = ctx.waitForEvent('page', { timeout: 15000 }).catch(() => null);
    await page.goto(fileUrl).catch(() => {});
    const vp = (await opened) || (page.url().startsWith('chrome-extension') ? page : null);
    if (!vp) { log(label, false, 'no viewer tab opened, page at ' + page.url()); return null; }
    await vp.waitForLoadState();
    const r = await waitLoaded(vp);
    await vp.screenshot({ path: join(out, `local-${label.replace(/\W+/g, '-')}.png`) });
    if (vp !== page) await page.close().catch(() => {});
    await vp.close();
    return r;
  };
  // unpacked extensions start with file access on; a Web Store install starts with it off
  const r1 = await tryOpen('local file with access');
  if (r1) log('local file with access opens', !r1.error && r1.count > 0, r1.error || `${r1.count} ${r1.kind}`);
  // a Web Store install starts with file access off: stand in for that, and check the first-run page explains the switch
  const wp = await ctx.newPage();
  await wp.addInitScript(() => { if (globalThis.chrome?.extension) chrome.extension.isAllowedFileSchemeAccess = async () => false; });
  await wp.goto(viewerUrl + '?welcome=1');
  await wp.waitForTimeout(800);
  const text = await wp.locator('#notice').innerText().catch(() => '');
  await wp.screenshot({ path: join(out, 'welcome-no-access.png') });
  log('first-run page explains file access', /Allow access to file URLs/.test(text) && /Change All|Always/.test(text), text.slice(0, 60));
  await wp.close();
}

await ctx.close();
server.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
