// LAS and LAZ point clouds (LAS 1.0 to 1.4, point formats 0 to 10). LAZ is decompressed with laz-perf (WebAssembly).
// Returns positions relative to the cloud's own origin (so large UTM coordinates keep their precision in float32),
// plus 8-bit colours: the file's RGB when it has any, otherwise shaded by height.
import createLazPerf from 'laz-perf/lib/web/laz-perf.js';
import lazWasmUrl from 'laz-perf/lib/web/laz-perf.wasm?url';

const MAX_POINTS = 30_000_000;   // beyond this, every Nth point is kept so the tab stays responsive
const RGB_OFFSET = { 2: 20, 3: 28, 5: 28, 7: 30, 8: 30, 10: 30 };

let lazPerf;
const getLazPerf = () => (lazPerf ??= createLazPerf({ locateFile: () => lazWasmUrl }));

function readHeader(buf) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const sig = String.fromCharCode(buf[0], buf[1], buf[2], buf[3]);
  if (sig !== 'LASF') throw new Error('This is not a LAS or LAZ file: it does not start with the LASF signature.');
  const minor = v.getUint8(25);
  const rawFormat = v.getUint8(104);
  const h = {
    minor,
    pointOffset: v.getUint32(96, true),
    format: rawFormat & 0x3f,
    compressed: (rawFormat & 0xc0) !== 0,
    recordLength: v.getUint16(105, true),
    count: v.getUint32(107, true),
    scale: [v.getFloat64(131, true), v.getFloat64(139, true), v.getFloat64(147, true)],
    offset: [v.getFloat64(155, true), v.getFloat64(163, true), v.getFloat64(171, true)],
    max: [v.getFloat64(179, true), v.getFloat64(195, true), v.getFloat64(211, true)],
    min: [v.getFloat64(187, true), v.getFloat64(203, true), v.getFloat64(219, true)],
  };
  if (minor >= 4 && h.count === 0) h.count = Number(v.getBigUint64(247, true));
  return h;
}

export async function loadLas(bytes, onProgress = () => {}) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const h = readHeader(buf);
  const origin = h.min.map((m, i) => (Number.isFinite(m) ? m : h.offset[i]));
  const stride = Math.max(1, Math.ceil(h.count / MAX_POINTS));
  const n = Math.floor((h.count + stride - 1) / stride);
  const positions = new Float32Array(n * 3);
  const rgb16 = new Uint16Array(n * 3);
  const rgbAt = RGB_OFFSET[h.format];
  let k = 0, maxRgb = 0;

  const take = (view, base) => {
    const X = view.getInt32(base, true), Y = view.getInt32(base + 4, true), Z = view.getInt32(base + 8, true);
    positions[k * 3] = X * h.scale[0] + h.offset[0] - origin[0];
    positions[k * 3 + 1] = Y * h.scale[1] + h.offset[1] - origin[1];
    positions[k * 3 + 2] = Z * h.scale[2] + h.offset[2] - origin[2];
    if (rgbAt != null) {
      const r = view.getUint16(base + rgbAt, true), g = view.getUint16(base + rgbAt + 2, true), b = view.getUint16(base + rgbAt + 4, true);
      rgb16[k * 3] = r; rgb16[k * 3 + 1] = g; rgb16[k * 3 + 2] = b;
      if (r > maxRgb) maxRgb = r; if (g > maxRgb) maxRgb = g; if (b > maxRgb) maxRgb = b;
    }
    k++;
  };

  if (!h.compressed) {
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const available = Math.floor((buf.byteLength - h.pointOffset) / h.recordLength);
    const total = Math.min(h.count, available);
    for (let i = 0; i < total && k < n; i += stride) {
      take(view, h.pointOffset + i * h.recordLength);
      if ((i & 0xfffff) === 0) { onProgress(i / total); await pause(); }
    }
  } else {
    const LazPerf = await getLazPerf();
    const filePtr = LazPerf._malloc(buf.byteLength);
    LazPerf.HEAPU8.set(buf, filePtr);
    const laszip = new LazPerf.LASZip();
    let pointPtr = 0;
    try {
      laszip.open(filePtr, buf.byteLength);
      const total = laszip.getCount();
      const len = laszip.getPointLength();
      pointPtr = LazPerf._malloc(len);
      for (let i = 0; i < total; i++) {
        laszip.getPoint(pointPtr);
        if (i % stride === 0 && k < n) take(new DataView(LazPerf.HEAPU8.buffer, pointPtr, len), 0);
        if ((i & 0x3ffff) === 0) { onProgress(i / total); await pause(); }
      }
    } finally {
      laszip.delete();
      if (pointPtr) LazPerf._free(pointPtr);
      LazPerf._free(filePtr);
    }
  }

  const count = k;
  const colors = new Uint8Array(count * 3);
  const hasColor = rgbAt != null && maxRgb > 0;
  if (hasColor) {
    const shift = maxRgb > 255 ? 8 : 0;   // most files store 16-bit colour; a few store 8-bit values in 16-bit fields
    for (let i = 0; i < count * 3; i++) colors[i] = rgb16[i] >> shift;
  } else {
    heightColors(positions, count, 2, colors);
  }
  return {
    kind: 'points',
    positions: positions.subarray(0, count * 3),
    colors,
    count,
    totalInFile: h.count,
    stride,
    up: 'z',
    hasColor,
    info: `LAS 1.${h.minor}, point format ${h.format}${h.compressed ? ', LAZ compressed' : ''}`,
  };
}

// a quiet height ramp, for clouds without colour: deep slate at the bottom to pale sand at the top
export function heightColors(positions, count, axis, out) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < count; i += Math.max(1, Math.floor(count / 200000))) {
    const z = positions[i * 3 + axis];
    if (z < lo) lo = z; if (z > hi) hi = z;
  }
  const stops = [[52, 72, 96], [86, 128, 140], [170, 180, 150], [236, 222, 190]];
  const span = hi - lo || 1;
  for (let i = 0; i < count; i++) {
    const t = Math.min(1, Math.max(0, (positions[i * 3 + axis] - lo) / span)) * (stops.length - 1);
    const a = Math.min(stops.length - 2, Math.floor(t)), f = t - a;
    for (let c = 0; c < 3; c++) out[i * 3 + c] = stops[a][c] + (stops[a + 1][c] - stops[a][c]) * f;
  }
}

const pause = () => new Promise((r) => setTimeout(r, 0));
