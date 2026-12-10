// File types the viewer opens, by extension. Splats go to Spark; point clouds are drawn as points.
export const SPLAT_TYPES = { ply: 'ply', sog: 'pcsogszip', spz: 'spz', splat: 'splat', ksplat: 'ksplat' };
export const POINT_TYPES = ['las', 'laz'];
export const MESH_TYPES = ['obj', 'stl', 'step', 'stp'];
export const EXTENSIONS = [...Object.keys(SPLAT_TYPES), ...POINT_TYPES, ...MESH_TYPES];
// links to these open in the viewer instead of downloading; models (.obj, .stl, .step) are often downloaded to
// keep, so for those the link menu's "Open in Splat Viewer" is used instead
export const TAKEOVER_TYPES = [...Object.keys(SPLAT_TYPES), ...POINT_TYPES];

// The extension of a file name or URL path, lower case, without the dot ('' when there is none).
export function extOf(nameOrUrl) {
  if (!nameOrUrl) return '';
  let path = String(nameOrUrl);
  try {
    if (/^[a-z][a-z0-9+.-]*:/i.test(path)) path = new URL(path).pathname;
  } catch {}
  path = decodeURIComponent(path.split(/[?#]/)[0]);
  const base = path.split(/[\\/]/).pop() || '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

export const isSupported = (nameOrUrl) => EXTENSIONS.includes(extOf(nameOrUrl));

export function baseName(nameOrUrl) {
  let path = String(nameOrUrl || '');
  try {
    if (/^[a-z][a-z0-9+.-]*:/i.test(path)) path = new URL(path).pathname;
  } catch {}
  try { path = decodeURIComponent(path); } catch {}
  return path.split(/[?#]/)[0].split(/[\\/]/).pop() || 'scan';
}
