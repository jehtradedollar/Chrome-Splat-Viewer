// The viewer page: opening files, the plate, the toolbar, settings and keys.
import './styles.css';
import * as THREE from 'three';
import { Viewer, UP_AXES } from './viewer.js';
import { Measure } from './measure.js';
import { SPLAT_TYPES, POINT_TYPES, MESH_TYPES, EXTENSIONS, extOf } from './formats.js';
import { readFile, readUrl, FileAccessError } from './source.js';
import { readPlyHeader, parsePointPly } from './loaders/ply.js';
import { classifyPly, normalizeSplatPly } from './loaders/splatply.js';
import { getSettings, setSettings } from './settings.js';

const $ = (id) => document.getElementById(id);
const isExtension = !!globalThis.chrome?.runtime?.id;
const canvas = $('view');
const viewer = new Viewer(canvas);
const measure = new Measure(viewer, { svg: $('overlay'), list: $('measure-list'), panel: $('measures') });
let settings = await getSettings();
let current = null;   // { name, ext, kind }
let loading = false;

// scans and models, plus the files an .obj brings with it (its .mtl and texture images)
const COMPANIONS = ['mtl', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'tga'];
$('file-input').accept = [...EXTENSIONS, ...COMPANIONS].map((e) => '.' + e).join(',');

// ---------- messages ----------
let toastTimer;
function toast(text, ms = 2200) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

function notice(title, html, actions = [], kind = 'error') {
  $('notice').className = 'notice ' + kind;
  $('notice-title').textContent = title;
  $('notice-text').innerHTML = html;
  $('notice-actions').replaceChildren(...actions.map(([label, fn, primary]) => {
    const b = document.createElement('button');
    b.className = primary ? 'btn primary' : 'btn small';
    b.textContent = label;
    b.onclick = fn;
    return b;
  }));
  $('notice').hidden = false;
  $('empty').hidden = true;
}
const hideNotice = () => ($('notice').hidden = true);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function progress(f) {
  const bar = $('loadbar');
  bar.hidden = f == null;
  bar.classList.toggle('busy', Number.isNaN(f));
  if (f != null && !Number.isNaN(f)) bar.firstElementChild.style.width = Math.round(f * 100) + '%';
}

const fmtBytes = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');

// ---------- opening ----------
async function openSource(getBytes, label) {
  if (loading) return;
  loading = true;
  hideNotice();
  $('empty').hidden = true;
  $('plate').hidden = false;
  $('file-name').textContent = label;
  $('count').textContent = '';
  $('count-label').textContent = 'Reading the file';
  $('file-size').textContent = '';
  $('file-note').hidden = true;
  $('pointsize-row').hidden = true;
  progress(0);
  try {
    const file = await getBytes((f) => progress(f * 0.7));
    await show(file);
  } catch (err) {
    console.error(err);
    if (current) restorePlate();
    else $('plate').hidden = true;
    if (err instanceof FileAccessError) fileAccessNotice();
    else notice("Couldn't open this file", esc(err.message || err), [['Choose another file', chooseFiles]]);
  } finally {
    progress(null);
    loading = false;
  }
}

async function show({ name, bytes, size, resolve }) {
  const ext = extOf(name) || sniff(bytes);
  if (!EXTENSIONS.includes(ext)) throw new Error(`${name} isn't a file type this viewer opens. It opens .ply, .sog, .spz, .splat, .las, .laz, .obj, .stl, .step and .stp.`);
  $('count-label').textContent = 'Preparing the scan';
  progress(NaN);
  await new Promise((r) => setTimeout(r, 30));   // let the bar paint before the heavy work

  measure.clear();
  let count, kind, up, note = '', unit = null, fixedUnit = false, trustUp = false, showFolderButton = false;
  if (MESH_TYPES.includes(ext)) {
    const { loadObj, loadStl, loadStep } = await import('./loaders/mesh.js');
    const model = ext === 'obj' ? await loadObj(bytes, resolve, name) : ext === 'stl' ? loadStl(bytes) : await loadStep(bytes);
    if (model.missing?.length) {
      const list = model.missing.slice(0, 4).join(', ') + (model.missing.length > 4 ? ` and ${model.missing.length - 4} more` : '');
      const canAsk = !!lastLocal && !!window.showDirectoryPicker && !resolve?.fromUrl;
      note = canAsk
        ? `Couldn't find ${list}, so the model shows without ${model.textured ? 'some of its textures' : 'its materials'}. Select Find textures and choose the model's folder.`
        : `Couldn't find ${list}, so the model shows without ${model.textured ? 'some of its textures' : 'its materials'}. Check they're in the same folder as the model.`;
      showFolderButton = canAsk;
    }
    count = viewer.showMesh(model);
    kind = 'mesh';
    up = model.up;
    unit = settings.unitByType[ext] || model.unit;
    fixedUnit = !!model.fixedUnit;
    if (fixedUnit) unit = model.unit;
  } else if (POINT_TYPES.includes(ext)) {
    const { loadLas } = await import('./loaders/las.js');
    const cloud = await loadLas(bytes, (f) => progress(0.7 + f * 0.3));
    count = viewer.showPoints(cloud);
    kind = 'points';
    up = 'z';
    trustUp = true;   // LAS is Z up by definition
    if (cloud.stride > 1) note = `Showing every ${cloud.stride === 2 ? 'second' : cloud.stride + 'th'} point of ${cloud.totalInFile.toLocaleString('en-US')}, to keep the tab responsive.`;
    if (!cloud.hasColor) note = (note ? note + ' ' : '') + 'No colour in this file, so points are shaded by height.';
  } else if (ext === 'ply') {
    const header = readPlyHeader(bytes);
    up = header.up;
    const plyKind = classifyPly(header);
    if (plyKind !== 'points') {
      const ready = plyKind === 'splat' ? normalizeSplatPly(bytes, header).bytes : bytes;
      count = await viewer.showSplats({ bytes: ready, fileType: SPLAT_TYPES.ply, name });
      kind = 'splats';
    } else {
      const cloud = parsePointPly(bytes, header);
      count = viewer.showPoints(cloud);
      kind = 'points';
      if (!cloud.hasColor) note = 'No colour in this file, so points are shaded by height.';
    }
  } else {
    count = await viewer.showSplats({ bytes, fileType: SPLAT_TYPES[ext], name });
    kind = 'splats';
  }

  // the up axis, in order: what you chose for this file before; for scans, what the scan's shape shows (a header can
  // be wrong, as when an exporter writes "z up" over -Y-up data); what the file says; the last choice for this type
  const fileKey = `${name}|${size}`;
  const fromFile = UP_AXES.includes(up) ? up : null;
  const detected = kind === 'mesh' || trustUp ? null : viewer.detectUp();
  up = settings.upByFile[fileKey] || detected || fromFile || settings.upByType[ext] || (kind === 'points' ? 'z' : '-y');
  current = { name, ext, kind, count, size, fileKey, unit, fixedUnit };
  if (kind === 'mesh') viewer.setUnitScale(UNIT_SCALE[unit]);
  viewer.setOrientation(up, 0);
  updateUpLabel();
  viewer.home();
  restorePlate();
  $('file-note').textContent = note;
  $('file-note').hidden = !note;
  $('folder-btn').hidden = !showFolderButton;
  document.title = `${name} – Splat Viewer`;
  $('toolbar').classList.remove('idle');
}

function restorePlate() {
  if (!current) return;
  $('plate').hidden = false;
  $('file-name').textContent = current.name;
  $('count').textContent = current.count.toLocaleString('en-US');
  $('count-label').textContent = { splats: 'splats', points: 'points', mesh: 'triangles' }[current.kind];
  $('file-size').textContent = fmtBytes(current.size);
  $('pointsize-row').hidden = current.kind !== 'points';
  $('units-row').hidden = current.kind !== 'mesh' || current.fixedUnit;
  if (current.unit) $('model-units').value = current.unit;
}

// a file without a usable name: tell the type from its first bytes
function sniff(bytes) {
  const b = bytes.subarray(0, 4);
  const s = String.fromCharCode(...b);
  if (s === 'ply\n' || s === 'ply\r') return 'ply';
  if (s === 'LASF') return 'las';
  if (b[0] === 0x50 && b[1] === 0x4b) return 'sog';   // a zip
  if (s === 'ISO-') return 'step';
  return '';
}

// one or more files: the scan or model among them opens, and the rest (an .obj's .mtl and textures) come along
// the last file opened from this computer, and its handle when Chrome gave one, so its folder can be searched
let lastLocal = null;
function openFiles(files, handles = []) {
  files = [...files];
  const i = Math.max(0, files.findIndex((f) => EXTENSIONS.includes(extOf(f.name))));
  const file = files[i];
  if (!file) return;
  lastLocal = { file, handle: handles[i] || null, files };
  if (location.search) history.replaceState(null, '', location.pathname);
  openSource((p) => readFile(file, p, files), file.name);
}
const openFile = (file) => file && openFiles([file]);

// Opened from the Open dialog or a drop, a page only gets the file itself, not its folder. When a model's
// .mtl or textures are missing, one click asks Chrome for read access to the folder (the folder picker starts in
// the model's own folder), and the model opens again with everything in it and its subfolders.
async function findInFolder() {
  if (!lastLocal || !window.showDirectoryPicker) return;
  let dir;
  try {
    dir = await window.showDirectoryPicker({ id: 'model-folder', mode: 'read', ...(lastLocal.handle ? { startIn: lastLocal.handle } : {}) });
  } catch { return; }   // closed without choosing
  const found = [];
  const walk = async (d, depth) => {
    for await (const entry of d.values()) {
      if (found.length > 5000) return;
      if (entry.kind === 'file') found.push(await entry.getFile());
      else if (depth < 3) await walk(entry, depth + 1);
    }
  };
  await walk(dir, 0);
  const { file, handle, files } = lastLocal;
  openFiles([file, ...files.filter((f) => f !== file), ...found], [handle]);
}
$('folder-btn').onclick = findInFolder;

// a dropped folder: every file in it and its subfolders
async function filesFromDrop(dt) {
  const entries = [...(dt.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.some((e) => e.isDirectory)) return [...(dt.files || [])];
  const out = [];
  const walk = async (entry) => {
    if (entry.isFile) out.push(await new Promise((res, rej) => entry.file(res, rej)));
    else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e);
      }
    }
  };
  for (const e of entries) await walk(e);
  return out;
}

function openUrl(src) {
  const name = decodeURIComponent(/#name=([^&]+)/.exec(src)?.[1] || '') || decodeURIComponent(src.split(/[?#]/)[0].split('/').pop() || src);
  openSource((p) => readUrl(src, p), name);
}

// how to make a double-click open files here: the file access switch, then Chrome as the default app
async function doubleClickNotice(welcome) {
  const allowed = isExtension ? await chrome.extension.isAllowedFileSchemeAccess() : true;
  const mac = /Mac/.test(navigator.platform);
  const os = mac
    ? 'In Finder, select a .ply file, choose File, then Get Info. Under Open with, pick Google Chrome and select Change All. Repeat for .sog, .las and .laz.'
    : 'In File Explorer, right-click a .ply file and choose Open with, then Choose another app. Pick Google Chrome (or browse to chrome.exe) and tick Always. Repeat for .sog, .las and .laz.';
  const steps = [
    allowed ? null : 'Open the extension settings below and turn on <strong>Allow access to file URLs</strong>.',
    os,
    'Double-click a file. It opens in a new tab here.',
  ].filter(Boolean);
  notice(welcome ? 'Splat Viewer is ready' : 'Open files by double-clicking them',
    `${welcome ? 'Drop a scan on this tab, or click the Splat Viewer button in the toolbar any time. ' : ''}To open scans straight from your computer:
     <ol>${steps.map((s) => `<li>${s}</li>`).join('')}</ol>`,
    [...(allowed ? [] : [['Open extension settings', () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` }), true]]),
     ['Choose a file', chooseFiles, allowed],
     ['Close', () => { hideNotice(); if (!current) $('empty').hidden = false; }]], 'info');
}

function fileAccessNotice() {
  const id = chrome.runtime.id;
  notice('Allow this extension to open local files',
    `Chrome keeps extensions away from files on your computer until you switch this on. It's a one-time setting.
     <ol><li>Open the extension settings below.</li><li>Turn on <strong>Allow access to file URLs</strong>.</li><li>Come back to this tab and select Try again.</li></ol>`,
    [['Open extension settings', () => chrome.tabs.create({ url: `chrome://extensions/?id=${id}` }), true],
     ['Try again', () => location.reload()],
     ['Choose the file instead', chooseFiles]], 'info');
}

// the Open dialog: Chrome's file picker where it's available, as it hands back a handle that lets the folder
// prompt start in the model's folder; the plain file input otherwise
async function chooseFiles() {
  if (!window.showOpenFilePicker) return $('file-input').click();
  let handles;
  try {
    handles = await window.showOpenFilePicker({
      id: 'open-scan', multiple: true,
      types: [{ description: 'Scans, models and textures', accept: { 'application/octet-stream': [...EXTENSIONS, ...COMPANIONS].map((e) => '.' + e) } }],
    });
  } catch { return; }   // closed without choosing
  openFiles(await Promise.all(handles.map((h) => h.getFile())), handles);
}
$('open-btn').onclick = $('choose-btn').onclick = chooseFiles;
$('file-input').multiple = true;
$('file-input').onchange = (e) => { openFiles(e.target.files); e.target.value = ''; };

// drag and drop anywhere
let dragDepth = 0;
addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { dragDepth++; $('dropzone').hidden = false; } });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('dropzone').hidden = true; } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('dropzone').hidden = true;
  const dt = e.dataTransfer;
  const url = dt?.getData('text/uri-list') || dt?.getData('text/plain');
  const handles = dt && dt.items.length === 1 && dt.items[0].getAsFileSystemHandle ? [await dt.items[0].getAsFileSystemHandle().catch(() => null)] : [];
  const files = dt ? await filesFromDrop(dt) : [];
  if (files.length) openFiles(files, handles[0]?.kind === 'file' ? handles : []);
  else {
    if (url && /^(https?|file):/i.test(url.trim())) openUrl(url.trim());
  }
});

// installed as a web app and chosen to open a file
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    const handle = params.files?.[0];
    if (handle) openFile(await handle.getFile());
  });
}

// ---------- toolbar ----------
const modeButtons = [...document.querySelectorAll('[data-mode]')];
function setMode(mode) {
  viewer.setMode(mode);
  modeButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  canvas.classList.toggle('flying', mode === 'fly');
  if (mode === 'fly') toast('Drag to look. W A S D to move, Q and E for down and up.', 3200);
}
modeButtons.forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
viewer.fly.onSpeed = (s) => toast(`Speed ${s < 10 ? s.toFixed(1) : Math.round(s)} m/s`, 1000);

$('home-btn').onclick = () => viewer.home();

function orient(up, turns) {
  if (!current) return;
  const before = viewer.holder.quaternion.clone();
  viewer.setOrientation(up, turns);
  const delta = new THREE.Matrix4().makeRotationFromQuaternion(viewer.holder.quaternion.clone().multiply(before.invert()));
  measure.transform(delta);
  measure.renderList();
  updateUpLabel();
  viewer.home();
}
$('turn-btn').onclick = () => orient(viewer.up, viewer.turns + 1);

const upNames = { z: 'Z up', y: 'Y up', '-y': '−Y up', '-z': '−Z up' };
function updateUpLabel() {
  $('up-label').textContent = upNames[viewer.up];
  document.querySelectorAll('[data-up]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.up === viewer.up)));
}
function chooseUp(up) {
  if (!current) return;
  orient(up, 0);
  // remembered for this file, and as the fallback for others of its type; the last 300 files are kept
  const byFile = Object.entries({ ...settings.upByFile, [current.fileKey]: up }).slice(-300);
  settings.upByFile = Object.fromEntries(byFile);
  settings.upByType = { ...settings.upByType, [current.ext]: up };
  setSettings({ upByFile: settings.upByFile, upByType: settings.upByType });
}
const upMenu = $('up-menu');
const setMenu = (open) => { upMenu.hidden = !open; $('up-btn').setAttribute('aria-expanded', String(open)); };
$('up-btn').onclick = (e) => { e.stopPropagation(); setMenu(upMenu.hidden); };
document.querySelectorAll('[data-up]').forEach((b) => (b.onclick = () => { chooseUp(b.dataset.up); setMenu(false); }));

function setMeasuring(on) {
  measure.setActive(on);
  $('measure-btn').setAttribute('aria-pressed', String(on));
  canvas.classList.toggle('measuring', on);
  if (on && !measure.items.length) toast('Click two points on the scan.');
}
$('measure-btn').onclick = () => setMeasuring(!measure.active);
$('clear-measures').onclick = () => measure.clear();
const unitButtons = [...document.querySelectorAll('[data-units]')];
function setUnits(u) {
  measure.setUnits(u);
  unitButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.units === u)));
}
unitButtons.forEach((b) => (b.onclick = () => { setUnits(b.dataset.units); setSettings({ units: b.dataset.units }); }));
setUnits(settings.units);

$('pointsize').oninput = (e) => viewer.setPointSize(Number(e.target.value));

// a model's units (STL and OBJ files don't record them), so measurements come out in real lengths
const UNIT_SCALE = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 };
$('model-units').onchange = (e) => {
  if (!current) return;
  current.unit = e.target.value;
  measure.clear();
  viewer.setUnitScale(UNIT_SCALE[current.unit]);
  viewer.home();
  settings.unitByType = { ...settings.unitByType, [current.ext]: current.unit };
  setSettings({ unitByType: settings.unitByType });
};

// clicks on the view (not drags): measuring, and double-click to orbit around a point
let down = null;
canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now(), button: e.button }; closePopovers(); });
canvas.addEventListener('pointermove', (e) => { if (measure.active) measure.hover(e.clientX, e.clientY); });
canvas.addEventListener('pointerup', (e) => {
  if (!down || down.button !== 0) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  if (moved < 5 && performance.now() - down.t < 600 && measure.active) {
    const msg = measure.click(e.clientX, e.clientY);
    if (msg) toast(msg);
  }
  down = null;
});
canvas.addEventListener('dblclick', (e) => {
  if (measure.active || viewer.mode === 'fly') return;
  const p = viewer.pick(e.clientX, e.clientY);
  if (!p) return;
  const offset = viewer.camera.position.clone().sub(viewer.orbit.target);
  viewer.flyTo(p.clone().add(offset), p);
});

// ---------- popovers ----------
function togglePopover(id, btn) {
  const el = $(id), open = el.hidden;
  closePopovers();
  el.hidden = !open;
  $(btn).setAttribute('aria-expanded', String(open));
  if (open && id === 'settings') refreshSettings();
}
function closePopovers() {
  for (const [id, btn] of [['settings', 'settings-btn'], ['help', 'help-btn']]) { $(id).hidden = true; $(btn).setAttribute('aria-expanded', 'false'); }
  setMenu(false);
}
$('settings-btn').onclick = (e) => { e.stopPropagation(); togglePopover('settings', 'settings-btn'); };
$('help-btn').onclick = (e) => { e.stopPropagation(); togglePopover('help', 'help-btn'); };
document.addEventListener('click', (e) => { if (!e.target.closest('.popover, .menu, .menu-wrap')) closePopovers(); });

async function refreshSettings() {
  $('set-links').checked = settings.openLinks;
  $('set-local').checked = settings.openLocalFiles;
  if (!isExtension) {
    $('set-links').closest('label').hidden = $('set-local').closest('label').hidden = true;
    return;
  }
  const allowed = await chrome.extension.isAllowedFileSchemeAccess();
  $('access').hidden = allowed || !settings.openLocalFiles;
  $('access-ok').hidden = !allowed;
}
$('set-links').onchange = (e) => { settings.openLinks = e.target.checked; setSettings({ openLinks: e.target.checked }); };
$('set-local').onchange = (e) => { settings.openLocalFiles = e.target.checked; setSettings({ openLocalFiles: e.target.checked }); refreshSettings(); };
$('dblclick-btn').onclick = () => { closePopovers(); doubleClickNotice(false); };
$('access-btn').onclick = () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });

// ---------- keys ----------
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea')) return;
  const k = e.key.toLowerCase();
  if (viewer.mode === 'fly' && ['w', 'a', 's', 'd', 'q', 'e'].includes(k)) return;
  if (k === 'escape') {
    if (!measure.cancel()) { if (measure.active) setMeasuring(false); closePopovers(); }
    return;
  }
  if (k === '?' || (k === '/' && e.shiftKey)) return togglePopover('help', 'help-btn');
  if (k === 'o') return chooseFiles();
  if (!current) return;
  if (k === '1') setMode('orbit');
  else if (k === '2') setMode('fly');
  else if (k === '3') setMode('top');
  else if (k === 'h') viewer.home();
  else if (k === 'r') orient(viewer.up, viewer.turns + 1);
  else if (k === 'u') chooseUp(UP_AXES[(UP_AXES.indexOf(viewer.up) + 1) % UP_AXES.length]);
  else if (k === 'm') setMeasuring(!measure.active);
  else if (k === 'backspace' || k === 'delete') measure.removeLast();
});

// ---------- start ----------
const params = new URLSearchParams(location.search);
if (params.get('src')) openUrl(params.get('src'));
else if (params.has('welcome')) { history.replaceState(null, '', location.pathname); doubleClickNotice(true); }
window.splatViewer = { viewer, measure, openUrl, get current() { return current; } };   // for tests and the console
