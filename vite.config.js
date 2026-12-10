import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { copyFileSync, mkdirSync } from 'node:fs';

// Builds the extension into dist/: the viewer page, the background service worker and the static files in public/.
// OpenCascade's script, WebAssembly and licences go to dist/occt/ as they are, for the sandboxed STEP reader
const copyOcct = {
  name: 'copy-occt',
  writeBundle() {
    const from = resolve(import.meta.dirname, 'node_modules/occt-import-js/dist');
    const to = resolve(import.meta.dirname, 'dist/occt');
    mkdirSync(to, { recursive: true });
    for (const f of ['occt-import-js.js', 'occt-import-js.wasm', 'license.occt.txt', 'license.occt-import-js.txt']) copyFileSync(resolve(from, f), resolve(to, f));
  },
};

export default defineConfig({
  plugins: [copyOcct],
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 6000,
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: {
        viewer: resolve(import.meta.dirname, 'viewer.html'),
        background: resolve(import.meta.dirname, 'src/background.js'),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
});
