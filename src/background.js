// Background worker: opens the viewer from the toolbar button, the link menu, links to splat files on websites,
// and local files opened in Chrome (a double-clicked .ply arrives as a file:// download, which is turned into a viewer tab).
import { isSupported, extOf, EXTENSIONS, TAKEOVER_TYPES } from './formats.js';
import { getSettings } from './settings.js';

const VIEWER = chrome.runtime.getURL('viewer.html');
const openViewer = (src, opts = {}) => {
  const url = src ? `${VIEWER}?src=${encodeURIComponent(src)}` : VIEWER;
  if (opts.tabId != null) return chrome.tabs.update(opts.tabId, { url });
  return chrome.tabs.create({ url, index: opts.index, openerTabId: opts.openerTabId });
};

chrome.action.onClicked.addListener(() => openViewer());

chrome.runtime.onInstalled.addListener(async (details) => {
  // first install: show how to open files by double-clicking them
  if (details.reason === 'install') chrome.tabs.create({ url: `${VIEWER}?welcome=1` });

  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'open-in-viewer',
      title: 'Open in Splat Viewer',
      contexts: ['link'],
      targetUrlPatterns: EXTENSIONS.flatMap((e) => [`*://*/*.${e}`, `*://*/*.${e}?*`, `*://*/*.${e.toUpperCase()}`, `file:///*.${e}`]),
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'open-in-viewer' && info.linkUrl) openViewer(info.linkUrl, { index: tab ? tab.index + 1 : undefined, openerTabId: tab?.id });
});

// Downloads of a supported file: from a website link, or a local file opened in Chrome. The download is cancelled
// and the file opens in the viewer instead. Blob and data downloads (made by pages themselves) are left alone.
const handled = new Set();
async function maybeTakeOver(item) {
  if (!item || handled.has(item.id) || item.state !== 'in_progress') return;
  const url = item.finalUrl || item.url || '';
  const local = url.startsWith('file:');
  if (!local && !/^https?:/i.test(url)) return;
  if (!isSupported(url) && !isSupported(item.filename)) return;
  const ext = isSupported(url) ? extOf(url) : extOf(item.filename);
  if (!local && !TAKEOVER_TYPES.includes(ext)) return;
  const settings = await getSettings();
  if (local ? !settings.openLocalFiles : !settings.openLinks) return;
  handled.add(item.id);
  try { await chrome.downloads.cancel(item.id); } catch {}
  try { await chrome.downloads.erase({ id: item.id }); } catch {}
  // a link that only names the type in the saved file name: keep that name so the viewer knows the type
  const src = !isSupported(url) && item.filename ? `${url}#name=${encodeURIComponent(item.filename.split(/[\\/]/).pop())}` : url;
  openViewer(src);
}

chrome.downloads.onCreated.addListener(maybeTakeOver);
chrome.downloads.onChanged.addListener(async (delta) => {
  if (!delta.filename?.current || handled.has(delta.id)) return;
  if (!isSupported(delta.filename.current)) return;
  const [item] = await chrome.downloads.search({ id: delta.id });
  maybeTakeOver(item);
});
