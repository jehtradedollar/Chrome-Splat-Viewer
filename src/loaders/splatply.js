// Gaussian splat .ply files come in several layouts. This tells splats from plain point clouds, and rewrites any
// layout Spark doesn't read directly into the standard 3DGS one (float32, little-endian, opacity as a logit,
// log scales, rotation w-first, colour as SH DC), so every variant draws the same way.
//
// Layouts handled:
// - standard 3DGS (Inria and most trainers): passed through untouched
// - PlayCanvas / SuperSplat compressed .ply (a "chunk" element and packed vertex fields): passed through to Spark
// - linear opacity ("opacity_linear" or "alpha", 0 to 1, as some mip-splatting exporters write)
// - 2D Gaussian splats (only scale_0 and scale_1): given a thin third axis
// - plain 8-bit or float red/green/blue instead of SH colour
// - "scaling_*" and "rotation_*" property names
// - big-endian, ASCII, or other number types (double, half-width ints)

const TYPES = {
  char: ['Int8', 1], int8: ['Int8', 1], uchar: ['Uint8', 1], uint8: ['Uint8', 1],
  short: ['Int16', 2], int16: ['Int16', 2], ushort: ['Uint16', 2], uint16: ['Uint16', 2],
  int: ['Int32', 4], int32: ['Int32', 4], uint: ['Uint32', 4], uint32: ['Uint32', 4],
  float: ['Float32', 4], float32: ['Float32', 4], double: ['Float64', 8], float64: ['Float64', 8],
};
const SH_C0 = 0.28209479177387814;
const SH_REST = [0, 9, 24, 45];   // f_rest_* counts for SH degree 0 to 3

const first = (names, list) => list.find((n) => names.has(n));

// 'splat', 'compressed' or 'points'
export function classifyPly(header) {
  if (header.elements.some((e) => e.name === 'chunk') && header.vertex?.props.some((p) => p.name.startsWith('packed_'))) return 'compressed';
  const names = new Set(header.vertex?.props.map((p) => p.name));
  const scale = first(names, ['scale_0', 'scaling_0']);
  const rot = first(names, ['rot_0', 'rotation_0']);
  return scale && rot ? 'splat' : 'points';
}

// the standard layout, or null when the file is already in it
function plan(header) {
  const v = header.vertex;
  const names = new Set(v.props.map((p) => p.name));
  const isFloat = (n) => ['float', 'float32'].includes(v.props.find((p) => p.name === n)?.type);
  const restCount = v.props.filter((p) => /^f_rest_\d+$/.test(p.name)).length;
  const standard = ['opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'x', 'y', 'z'];
  const ok = header.format === 'binary_little_endian' && standard.every((n) => names.has(n) && isFloat(n))
    && header.elements[0] === v && SH_REST.includes(restCount) && v.props.every((p) => !p.list);
  return ok ? null : { restCount: SH_REST.includes(restCount) ? restCount : 0 };
}

// returns { bytes, rewritten, note }
export function normalizeSplatPly(bytes, header) {
  const p = plan(header);
  if (!p) return { bytes, rewritten: false };
  const v = header.vertex;
  const n = v.count;
  const names = new Set(v.props.map((q) => q.name));
  const col = readColumns(bytes, header);   // name -> Float64Array-like getter source
  const get = (name) => col.get(name);
  const typeOf = (name) => v.props.find((q) => q.name === name)?.type || 'float';
  const isInt = (name) => !/float|double/.test(typeOf(name));

  const out = new Float32Array(n * (14 + p.restCount));
  const stride = 14 + p.restCount;
  const sx = get(first(names, ['scale_0', 'scaling_0'])), sy = get(first(names, ['scale_1', 'scaling_1']));
  const sz = get(first(names, ['scale_2', 'scaling_2']));
  const r = [0, 1, 2, 3].map((k) => get(first(names, [`rot_${k}`, `rotation_${k}`])));
  const dc = [0, 1, 2].map((k) => get(`f_dc_${k}`));
  const rgbName = [['red', 'r', 'diffuse_red'], ['green', 'g', 'diffuse_green'], ['blue', 'b', 'diffuse_blue']].map((c) => first(names, c));
  const rgb = rgbName.map((c) => (c ? get(c) : null));
  const rgbScale = rgbName.map((c) => (c && isInt(c) ? (/short|16/.test(typeOf(c)) ? 65535 : 255) : 1));
  const opName = first(names, ['opacity', 'opacity_linear', 'alpha']);
  const op = opName ? get(opName) : null;
  const opLinear = opName && opName !== 'opacity';
  const opScale = opName && isInt(opName) ? 255 : 1;
  const rest = Array.from({ length: p.restCount }, (_, k) => get(`f_rest_${k}`));
  const [X, Y, Z] = ['x', 'y', 'z'].map(get);
  const notes = [];
  if (opLinear) notes.push('linear opacity');
  if (!sz) notes.push('2D splats');
  if (!dc[0] && rgb[0]) notes.push('plain RGB colour');

  for (let i = 0; i < n; i++) {
    const o = i * stride;
    out[o] = X[i]; out[o + 1] = Y[i]; out[o + 2] = Z[i];
    for (let c = 0; c < 3; c++) {
      out[o + 3 + c] = dc[c] ? dc[c][i] : rgb[c] ? (rgb[c][i] / rgbScale[c] - 0.5) / SH_C0 : 0;
    }
    let a = op ? op[i] / opScale : 1;
    if (!op || opLinear) { a = Math.min(Math.max(a, 1e-6), 1 - 1e-6); a = Math.log(a / (1 - a)); }
    out[o + 6] = a;
    const s0 = sx[i], s1 = sy[i];
    out[o + 7] = s0; out[o + 8] = s1;
    out[o + 9] = sz ? sz[i] : Math.min(s0, s1) - 3;   // a 2D splat gets a third axis 5% of its smaller one
    for (let k = 0; k < 4; k++) out[o + 10 + k] = r[k][i];
    for (let k = 0; k < p.restCount; k++) out[o + 14 + k] = rest[k][i];
  }

  const props = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3',
    ...Array.from({ length: p.restCount }, (_, k) => `f_rest_${k}`)];
  const head = ['ply', 'format binary_little_endian 1.0', ...header.comments.map((c) => `comment ${c}`), `element vertex ${n}`,
    ...props.map((q) => `property float ${q}`), 'end_header', ''].join('\n');
  const headBytes = new TextEncoder().encode(head);
  const result = new Uint8Array(headBytes.length + out.byteLength);
  result.set(headBytes);
  result.set(new Uint8Array(out.buffer), headBytes.length);
  return { bytes: result, rewritten: true, note: notes.join(', ') };
}

// every vertex property as a typed array of numbers, from binary (either byte order) or ASCII data
function readColumns(bytes, header) {
  const v = header.vertex, n = v.count;
  const cols = new Map(v.props.map((p) => [p.name, new Float64Array(n)]));
  const arrays = v.props.map((p) => cols.get(p.name));
  if (header.format === 'ascii') {
    const lines = new TextDecoder().decode(bytes.subarray(header.dataStart)).split(/\r?\n/);
    let row = header.elements.slice(0, header.elements.indexOf(v)).reduce((s, e) => s + e.count, 0);
    for (let i = 0; i < n; i++, row++) {
      const vals = lines[row].trim().split(/\s+/);
      for (let j = 0; j < arrays.length; j++) arrays[j][i] = Number(vals[j]);
    }
    return cols;
  }
  const little = header.format === 'binary_little_endian';
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.props.some((p) => p.list)) throw new Error('This splat .ply has list properties on its vertices, which the viewer does not read.');
  let off = header.dataStart;
  for (const e of header.elements) {
    if (e === v) break;
    if (e.props.some((p) => p.list)) throw new Error('This .ply file stores other data before its splats, which the viewer does not read.');
    off += e.count * e.props.reduce((s, p) => s + TYPES[p.type][1], 0);
  }
  const layout = v.props.map((p) => ({ get: DataView.prototype['get' + TYPES[p.type][0]], size: TYPES[p.type][1] }));
  const stride = layout.reduce((s, p) => s + p.size, 0);
  if (off + stride * n > bytes.byteLength) throw new Error('This .ply file is shorter than its header says. It may be cut off.');
  for (let i = 0; i < n; i++) {
    let o = off + i * stride;
    for (let j = 0; j < layout.length; j++) {
      arrays[j][i] = layout[j].get.call(view, o, little);
      o += layout[j].size;
    }
  }
  return cols;
}
