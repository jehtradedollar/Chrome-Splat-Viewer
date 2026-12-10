# Splat Viewer for Chrome

A Chrome extension that opens 3D scans in a browser tab:

- **Gaussian splats:** `.ply`, `.sog` (PlayCanvas), `.spz`, `.splat`, `.ksplat`, drawn with [Spark](https://sparkjs.dev) on three.js
- **Point clouds:** `.las` and `.laz` (LAS 1.0 to 1.4, decompressed with laz-perf), and plain `.ply` point clouds

What's in the viewer:

- the number of splats or points, and the file size
- **Orbit**, **Fly** (W A S D, Q and E) and **Top** camera modes
- **Home** to go back to the opening view
- **90°** to turn the scan a quarter turn about the vertical
- an **up axis** menu: Z up, Y up, −Y up or −Z up, remembered for each file type
- **Measure**: click two points to get the distance, with its horizontal and vertical parts, in metres or feet
- point size for point clouds, and double-click to orbit around a point

## Ways to open a file

1. Click the extension's toolbar button, then drop a file on the tab or select **Choose a file**.
2. Click a link to a `.ply`, `.sog`, `.las` or `.laz` file on a website. The viewer opens it instead of downloading it.
   You can also right-click a link and choose **Open in Splat Viewer**.
3. Double-click a file on your computer, once Chrome is the default app for those files (below).

### Double-click to open

Chrome only lets an extension read local files once you allow it, so this takes two one-time steps:

1. Go to `chrome://extensions`, select **Details** on Splat Viewer and turn on **Allow access to file URLs**.
2. Make Chrome the default app for each file type:
   - **Windows:** right-click a `.ply` file, choose **Open with**, then **Choose another app**. Pick Google Chrome (or browse to `chrome.exe`) and tick **Always**.
   - **macOS:** select a `.ply` file in Finder, choose **File**, then **Get Info**. Under **Open with**, pick Google Chrome and select **Change All**.
   - Repeat for `.sog`, `.las` and `.laz`.

When Chrome opens a scan file it treats it as a download. The extension cancels that download and shows the file in the viewer instead.
Both settings (website links and local files) can be switched off in the viewer's settings.

## Build and load it

```sh
npm install
npm run build          # writes the extension to dist/
```

In Chrome, open `chrome://extensions`, turn on **Developer mode**, select **Load unpacked** and choose the `dist` folder.
After pulling changes, run `npm run build` again and select the reload button on the extension's card.

`npm run zip` builds and packs `splat-viewer.zip`, which is what you upload to the Chrome Web Store.

## Tests

`npm test` loads the built extension in Chromium (Playwright) and checks each format, the toolbar, measuring,
website links and local file opening, saving screenshots to `tests/out/`. It needs sample files in `tests/samples/`
(not committed, as they are large): `pole.ply`, `pole.sog`, `pole_rgb.las`, `pole_rgb.laz`, `pole_v14.laz` and `cloud.ply`.

## Publishing to the Chrome Web Store

See [store/LISTING.md](store/LISTING.md) for the listing text, permission justifications and images,
and [PRIVACY.md](PRIVACY.md) for the privacy policy.

## Layout

| Path | What it is |
| --- | --- |
| `public/manifest.json` | the extension manifest (Manifest V3) |
| `viewer.html`, `src/main.js`, `src/styles.css` | the viewer page and its controls |
| `src/viewer.js`, `src/fly.js`, `src/measure.js` | the 3D view, fly mode and measuring |
| `src/loaders/` | LAS/LAZ and PLY point cloud readers |
| `src/background.js` | opens the viewer from the toolbar, links and downloads |
| `tests/run.mjs` | end-to-end checks |
| `tools/store-assets.mjs`, `store/` | Chrome Web Store images and listing |
