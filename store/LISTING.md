# Chrome Web Store listing

Copy these into the Chrome Web Store developer dashboard when you submit the extension.

## Store listing

**Name:** Splat Viewer

**Summary (132 characters max):**
Open Gaussian splats (.ply, .sog) and point clouds (.las, .laz) in a tab. Orbit, fly, look from the top and measure.

**Description:**

Splat Viewer opens 3D scans right in Chrome.

Gaussian splats: .ply, .sog, .spz and .splat
Point clouds: .las, .laz and .ply

Open a scan by dropping it on the viewer tab, by clicking a link to one on a website, or by double-clicking it on your computer once Chrome is the default app for those files.

In the viewer:
• See how many splats or points the scan has
• Orbit around it, fly through it with W A S D, or look straight down from the top
• Go back to the opening view with Home
• Turn the scan 90° and choose which axis points up (Z up, Y up, −Y up or −Z up)
• Measure between two points, with the horizontal and vertical distance, in metres or feet

Files you open from your computer stay on your computer. Nothing is uploaded and nothing is tracked.

To open files by double-clicking them, turn on "Allow access to file URLs" on the extension's details page. The viewer shows you how the first time it opens.

**Category:** Tools (or Productivity)
**Language:** English

## Images (in this folder)

| Asset | File | Size |
| --- | --- | --- |
| Store icon | `../public/icons/icon128.png` | 128 × 128 |
| Screenshots | `screenshot-1-measure.png` to `screenshot-4-orientation.png` | 1280 × 800 |
| Small promo tile | `promo-tile-440x280.png` | 440 × 280 |

Regenerate them with `npm run build && npm run store-images`.

## Privacy practices tab

**Single purpose:** View 3D scan files (Gaussian splats and point clouds) in the browser.

**Permission justifications:**

- `downloads`: when you click a link to a scan file, or Chrome opens a local scan file, the extension cancels that download and opens the file in the viewer instead.
- `contextMenus`: adds "Open in Splat Viewer" to the right-click menu on links to scan files.
- `storage`: keeps your settings (units, up axis for each file type, and whether links and local files open in the viewer).
- Host permission `<all_urls>`: scan files can be hosted on any website. The viewer needs to download the file you clicked from that site to show it. The extension does not read or change web pages.

**Remote code:** No. All code is packaged in the extension.

**Data usage:** The extension does not collect or use any user data. Tick none of the data types, and certify the three disclosures.

**Privacy policy URL:** link to `PRIVACY.md` in this repository (or host it on your website).

## Before you submit

1. Pay the one-time $5 developer registration fee at https://chrome.google.com/webstore/devconsole.
2. `npm run zip`, then upload `splat-viewer.zip`.
3. Fill in the listing, privacy and distribution tabs from this file. Choose Public (or Unlisted for a quiet first release).
