// Settings shared by the viewer and the background worker. chrome.storage when running as the extension,
// localStorage when the viewer runs as a plain web page.
export const DEFAULTS = {
  openLinks: true,       // clicking a .ply/.sog/.las/.laz link on a website opens it in the viewer
  openLocalFiles: true,  // opening a local file in Chrome (double-click) opens it in the viewer
  units: 'm',            // 'm' or 'ft'
  upByType: {},          // the last up axis chosen for each file type
};

const area = globalThis.chrome?.storage?.local;

export async function getSettings() {
  if (area) return { ...DEFAULTS, ...(await area.get(Object.keys(DEFAULTS))) };
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('splat-viewer') || '{}') }; } catch { return { ...DEFAULTS }; }
}

export async function setSettings(patch) {
  if (area) return area.set(patch);
  const now = await getSettings();
  localStorage.setItem('splat-viewer', JSON.stringify({ ...now, ...patch }));
}
