// 3D models: .obj and .stl through three.js, .step and .stp through OpenCascade (occt-import-js, WebAssembly) in a
// sandboxed frame. Each returns a three.js group, its triangle count and default up axis.
import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

const BASE = 0xd5d8dc;   // a light neutral for models without their own colours

const material = (color = BASE, vertexColors = false) =>
  new THREE.MeshStandardMaterial({ color, vertexColors, roughness: 0.62, metalness: 0.04, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });

function triangles(group) {
  let n = 0;
  group.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    n += (g.index ? g.index.count : g.attributes.position.count) / 3;
  });
  return Math.round(n);
}

// thin dark lines along sharp edges, which make machined parts readable; skipped on very large meshes
function addEdges(group) {
  if (triangles(group) > 600000) return;
  const lines = [];
  group.traverse((o) => {
    if (!o.isMesh) return;
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, 32), new THREE.LineBasicMaterial({ color: 0x1e2125, transparent: true, opacity: 0.55 }));
    e.raycast = () => {};
    lines.push([o, e]);
  });
  for (const [o, e] of lines) o.add(e);
}

export function loadObj(bytes) {
  const text = new TextDecoder().decode(bytes);
  const group = new OBJLoader().parse(text);
  group.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    if (!g.attributes.normal) g.computeVertexNormals();
    const hasColor = !!g.attributes.color;
    o.material = material(hasColor ? 0xffffff : BASE, hasColor);
  });
  addEdges(group);
  return { kind: 'mesh', object: group, count: triangles(group), up: 'y', unit: 'm', info: 'OBJ model' };
}

export function loadStl(bytes) {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const geometry = new STLLoader().parse(buf);
  const hasColor = !!geometry.attributes.color;
  const mesh = new THREE.Mesh(geometry, material(hasColor ? 0xffffff : BASE, hasColor));
  const group = new THREE.Group();
  group.add(mesh);
  addEdges(group);
  return { kind: 'mesh', object: group, count: triangles(group), up: 'z', unit: 'mm', info: 'STL model' };
}

// STEP files are read in a sandboxed frame (see public/occt/sandbox.html)
let frame, ready, wasm, nextId = 0;
const pending = new Map();
function stepReader() {
  if (ready) return ready;
  ready = new Promise((resolve, reject) => {
    addEventListener('message', (e) => {
      if (e.source !== frame?.contentWindow) return;
      if (e.data?.type === 'step-reader-ready') return resolve();
      const p = pending.get(e.data?.id);
      if (!p) return;
      pending.delete(e.data.id);
      e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data.result);
    });
    frame = document.createElement('iframe');
    frame.hidden = true;
    frame.src = new URL('occt/sandbox.html', location.href).href;
    frame.onerror = () => reject(new Error("The STEP reader couldn't start."));
    document.body.append(frame);
  });
  return ready;
}

// STEP comes back in metres, coloured face by face where the file has colours
export async function loadStep(bytes) {
  await stepReader();
  wasm ??= await (await fetch(new URL('occt/occt-import-js.wasm', location.href))).arrayBuffer();
  const id = nextId++;
  const result = await new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    const copy = bytes.slice();
    frame.contentWindow.postMessage({ type: 'read-step', id, bytes: copy.buffer, wasm }, '*', [copy.buffer]);
  });
  if (!result.success || !result.meshes.length) throw new Error("This STEP file has no solid shapes the viewer can show, or it couldn't be read.");
  const group = new THREE.Group();
  for (const m of result.meshes) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
    if (m.normal) g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3));
    g.setIndex(new THREE.BufferAttribute(m.index, 1));
    if (!m.normal) g.computeVertexNormals();
    const base = m.color ? new THREE.Color(...m.color) : new THREE.Color(BASE);
    const faces = (m.brep_faces || []).filter((f) => f.color);
    let mat;
    if (faces.length) {
      // one material per colour, and a geometry group for each face
      const mats = [material(base)], byColor = new Map();
      for (const f of m.brep_faces) {
        let mi = 0;
        if (f.color) {
          const key = f.color.join(',');
          if (!byColor.has(key)) { byColor.set(key, mats.length); mats.push(material(new THREE.Color(...f.color))); }
          mi = byColor.get(key);
        }
        g.addGroup(f.first * 3, (f.last - f.first + 1) * 3, mi);
      }
      mat = mats;
    } else mat = material(base);
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = m.name || '';
    group.add(mesh);
  }
  addEdges(group);
  return { kind: 'mesh', object: group, count: triangles(group), up: 'z', unit: 'm', fixedUnit: true, info: 'STEP model' };
}
