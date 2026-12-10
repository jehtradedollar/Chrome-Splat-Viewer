// PLY files hold either Gaussian splats (Spark draws those) or plain point clouds (x, y, z and maybe colour),
// which Spark can't draw. This reads the header to tell them apart, and parses the point cloud kind.
import { heightColors } from './las.js';

const TYPES = {
  char: ['Int8', 1], int8: ['Int8', 1], uchar: ['Uint8', 1], uint8: ['Uint8', 1],
  short: ['Int16', 2], int16: ['Int16', 2], ushort: ['Uint16', 2], uint16: ['Uint16', 2],
  int: ['Int32', 4], int32: ['Int32', 4], uint: ['Uint32', 4], uint32: ['Uint32', 4],
  float: ['Float32', 4], float32: ['Float32', 4], double: ['Float64', 8], float64: ['Float64', 8],
};

export function readPlyHeader(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const head = new TextDecoder().decode(buf.subarray(0, Math.min(buf.length, 65536)));
  const end = head.indexOf('end_header');
  if (!head.startsWith('ply') || end < 0) throw new Error('This .ply file has no readable header.');
  const lines = head.slice(0, end).split(/\r?\n/);
  const header = { format: 'binary_little_endian', elements: [], comments: [], dataStart: 0 };
  let el = null;
  for (const line of lines) {
    const [word, ...rest] = line.trim().split(/\s+/);
    if (word === 'format') header.format = rest[0];
    else if (word === 'comment' || word === 'obj_info') header.comments.push(rest.join(' '));
    else if (word === 'element') header.elements.push((el = { name: rest[0], count: Number(rest[1]), props: [] }));
    else if (word === 'property' && el) {
      if (rest[0] === 'list') el.props.push({ name: rest[3], list: true, countType: rest[1], type: rest[2] });
      else el.props.push({ name: rest[1], type: rest[0] });
    }
  }
  const nl = head.indexOf('\n', end);
  header.dataStart = new TextEncoder().encode(head.slice(0, nl + 1)).length;
  header.vertex = header.elements.find((e) => e.name === 'vertex');
  const names = new Set(header.vertex?.props.map((p) => p.name));
  header.isSplat = names.has('scale_0') && names.has('opacity') && names.has('rot_0');
  // an up axis named in a comment, such as "z up" or "y-up"
  const m = header.comments.join(' ').toLowerCase().match(/\b([-+]?)([xyz])[\s-]?up\b/);
  header.up = m ? (m[1] === '-' ? '-' : '') + m[2] : null;
  return header;
}

export function parsePointPly(bytes, header) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const v = header.vertex;
  if (!v) throw new Error('This .ply file has no vertex data to show.');
  const n = v.count;
  const positions = new Float32Array(n * 3);
  const colors = new Uint8Array(n * 3);
  const want = { x: 0, y: 1, z: 2 };
  const colorProps = { red: 0, green: 1, blue: 2, r: 0, g: 1, b: 2, diffuse_red: 0, diffuse_green: 1, diffuse_blue: 2 };
  let hasColor = false;

  // vertex comes first in nearly every file; skip any element before it in binary files
  if (header.format === 'ascii') {
    const text = new TextDecoder().decode(buf.subarray(header.dataStart));
    const rows = text.split(/\r?\n/);
    let row = header.elements.slice(0, header.elements.indexOf(v)).reduce((s, e) => s + e.count, 0);
    for (let i = 0; i < n; i++, row++) {
      const vals = rows[row].trim().split(/\s+/).map(Number);
      v.props.forEach((p, j) => {
        if (p.name in want) positions[i * 3 + want[p.name]] = vals[j];
        else if (p.name in colorProps) { hasColor = true; colors[i * 3 + colorProps[p.name]] = p.type.includes('float') ? vals[j] * 255 : vals[j]; }
      });
    }
  } else {
    const little = header.format === 'binary_little_endian';
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    if (v.props.some((p) => p.list)) throw new Error('This .ply point cloud uses list properties on its vertices, which the viewer does not read.');
    const layout = v.props.map((p) => ({ ...p, get: 'get' + TYPES[p.type][0], size: TYPES[p.type][1] }));
    const stride = layout.reduce((s, p) => s + p.size, 0);
    let off = header.dataStart;
    for (const e of header.elements) {
      if (e === v) break;
      if (e.props.some((p) => p.list)) throw new Error('This .ply file stores other data before its points, which the viewer does not read.');
      off += e.count * e.props.reduce((s, p) => s + TYPES[p.type][1], 0);
    }
    for (let i = 0; i < n; i++) {
      let o = off + i * stride;
      for (const p of layout) {
        if (p.name in want) positions[i * 3 + want[p.name]] = view[p.get](o, little);
        else if (p.name in colorProps) {
          hasColor = true;
          const val = view[p.get](o, little);
          colors[i * 3 + colorProps[p.name]] = p.type.startsWith('float') || p.type === 'double' ? val * 255 : p.size === 2 ? val >> 8 : val;
        }
        o += p.size;
      }
    }
  }
  if (!hasColor) heightColors(positions, n, header.up?.endsWith('y') ? 1 : 2, colors);
  return { kind: 'points', positions, colors, count: n, totalInFile: n, stride: 1, up: header.up, hasColor, info: 'PLY point cloud' };
}
