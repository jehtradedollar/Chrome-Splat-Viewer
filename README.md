# Splat Viewer for Chrome

A Chrome extension that opens 3D scans in a browser tab:

- **Gaussian splats:** `.ply`, `.sog` (PlayCanvas), `.spz`, `.splat`, `.ksplat`, drawn with [Spark](https://sparkjs.dev) on three.js.
  Splat `.ply` files are recognised in all the common layouts: standard 3DGS, PlayCanvas compressed, linear opacity
  (`opacity_linear`, as some mip-splatting exporters write), 2D Gaussian splats, plain RGB colour, `scaling_*`/`rotation_*`
  names, and big-endian, ASCII or double-precision data. Anything with scales and rotations opens as splats; a `.ply`
  without them opens as a point cloud.
- **Point clouds:** `.las` and `.laz` (LAS 1.0 to 1.4, decompressed with laz-perf), and plain `.ply` point clouds
- **3D models:** `.obj` (with its `.mtl` materials and textures), `.stl`, and `.step` / `.stp` CAD files (read with OpenCascade through occt-import-js)

What's in the viewer:

- the number of splats, points or triangles, and the file size
- **Orbit**, **Fly** (W A S D, Q and E) and **Top** camera modes
- **Home** to go back to the opening view
- **90°** to turn the scan a quarter turn about the vertical
- an **up axis** menu: Z up, Y up, −Y up or −Z up. A scan opens with the up axis its shape shows (aerial scans are
  wide and flat, with ground at the bottom and trees and poles rising from it), which also catches files whose header
  names the wrong axis. LAS files are always Z up, `.stl` and `.step` default to Z up and `.obj` to Y up.
  A choice you make is remembered for that file.
- **model units** for `.stl` and `.obj` (they don't record units): millimetres, centimetres, metres, inches or feet.
  STEP files carry their units and are converted to metres.
- **Measure**: click two points to get the distance, with its horizontal and vertical parts, in metres or feet
- point size for point clouds, and double-click to orbit around a point

## Textured .obj models

An `.obj` names its `.mtl` file, which names its texture images. The viewer finds them when you:

- double-click the `.obj` on your computer or open it from a website: files beside it are found on their own,
- pick just the `.obj` in **Open**: if its textures are missing, select **Find textures** and confirm the model's
  folder (Chrome asks once, because a page can't look in a folder without permission; the folder picker starts there),
- pick the `.obj`, `.mtl` and images together, or drop them or their whole folder on the tab.

An `.obj` with texture coordinates but no `.mtl` gets the image that came with it, or one beside it with the same
name (`scan.obj` and `scan.png`). PNG, JPEG, WebP, BMP, GIF and TGA textures load.
If files are still missing, the model opens without them and the viewer lists what it couldn't find.

## Ways to open a file

1. Click the extension's toolbar button, then drop a file on the tab or select **Choose a file**.
2. Click a link to a `.ply`, `.sog`, `.las` or `.laz` file on a website. The viewer opens it instead of downloading it.
   Links to `.obj`, `.stl` and `.step` files still download, as those are often saved to keep; right-click one and
   choose **Open in Splat Viewer** to view it.
3. Double-click a file on your computer, once Chrome is the default app for those files (below).

### Double-click to open

Chrome only lets an extension read local files once you allow it, so this takes two one-time steps:

1. Go to `chrome://extensions`, select **Details** on Splat Viewer and turn on **Allow access to file URLs**.
2. Make Chrome the default app for each file type:
   - **Windows:** right-click a `.ply` file, choose **Open with**, then **Choose another app**. Pick Google Chrome (or browse to `chrome.exe`) and tick **Always**.
   - **macOS:** select a `.ply` file in Finder, choose **File**, then **Get Info**. Under **Open with**, pick Google Chrome and select **Change All**.
   - Repeat for `.sog`, `.las`, `.laz`, `.obj`, `.stl`, `.step` and `.stp`.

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
(not committed, as they are large): `pole.ply`, `pine.ply`, `pole.sog`, `pole_rgb.las`, `pole_rgb.laz`, `pole_v14.laz`,
`cloud.ply`, `bracket.obj`, `bracket.stl`, `bracket.step`, `textured/crate.obj` (with `crate.mtl` and `crate_diffuse.png`) and the
splat layout variants `variant_*.ply` (made from `pole.ply`; see the test file for the list).

## Publishing to the Chrome Web Store

See [store/LISTING.md](store/LISTING.md) for the listing text, permission justifications and images,
and [PRIVACY.md](PRIVACY.md) for the privacy policy.

## Layout

| Path | What it is |
| --- | --- |
| `public/manifest.json` | the extension manifest (Manifest V3) |
| `viewer.html`, `src/main.js`, `src/styles.css` | the viewer page and its controls |
| `src/viewer.js`, `src/fly.js`, `src/measure.js` | the 3D view, fly mode and measuring |
| `src/loaders/` | LAS/LAZ, PLY point cloud and OBJ/STL/STEP readers |
| `public/occt/` | the sandboxed page that reads STEP files (OpenCascade needs runtime code generation, which only sandboxed extension pages allow) |
| `src/background.js` | opens the viewer from the toolbar, links and downloads |
| `tests/run.mjs` | end-to-end checks |
| `tools/store-assets.mjs`, `store/` | Chrome Web Store images and listing |

## Licences of bundled libraries

three.js and Spark (MIT), laz-perf (Apache 2.0), Barlow fonts (SIL OFL), and occt-import-js with OpenCascade
(LGPL 2.1 with the OCCT exception; the licence texts ship in `dist/occt/`).
