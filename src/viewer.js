// The 3D side: renderer, the loaded scan, its orientation, the three camera modes, home view and picking.
// The world is Y up. A scan's own up axis and the 90° turns are applied to the scan, so the cameras never change.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';
import { FlyControls } from './fly.js';

const UP_ROTATIONS = {
  y: new THREE.Quaternion(),
  z: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2),
  '-y': new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI),
  '-z': new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2),
};
export const UP_AXES = Object.keys(UP_ROTATIONS);
const Y = new THREE.Vector3(0, 1, 0);
const FIELD = 0x3a3c3f;

export class Viewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(FIELD, 1);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.01, 10000);
    this.camera.position.set(4, 3, 4);
    this.spark = new SparkRenderer({ renderer: this.renderer });
    this.scene.add(this.spark);

    // light for models (splats and points carry their own colour): soft sky and ground, and a lamp on the camera
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x50545a, 1.9));
    this.lamp = new THREE.DirectionalLight(0xffffff, 1.5);
    this.lamp.position.set(0.4, 0.6, 1);
    this.camera.add(this.lamp);
    this.scene.add(this.camera);

    this.holder = new THREE.Group();   // carries the orientation
    this.scene.add(this.holder);
    this.object = null;
    this.kind = null;
    this.up = 'z';
    this.turns = 0;
    this.samples = null;               // a sample of the scan's points, in its own coordinates, for framing
    this.bounds = { center: new THREE.Vector3(), size: new THREE.Vector3(1, 1, 1), radius: 1 };

    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.14;
    this.orbit.screenSpacePanning = true;
    this.orbit.zoomToCursor = true;
    this.orbit.keys = {};   // arrow keys stay free
    this.fly = new FlyControls(this.camera, canvas);
    this.mode = 'orbit';
    this.listeners = new Set();

    this.clock = new THREE.Clock();
    this.renderer.setAnimationLoop(() => this.frame());
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  onFrame(fn) { this.listeners.add(fn); }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  frame() {
    const dt = Math.min(0.1, this.clock.getDelta());
    if (document.hidden) return;
    if (this.glide) this.stepGlide(dt);
    if (this.mode === 'fly') this.fly.update(dt);
    else this.orbit.update();
    this.renderer.render(this.scene, this.camera);
    for (const fn of this.listeners) fn();
  }

  clear() {
    if (this.object) {
      this.holder.remove(this.object);
      for (const u of this.object.userData?.blobUrls || []) URL.revokeObjectURL(u);
      this.object.dispose?.();
      this.object.traverse?.((o) => {
        if (o === this.object && o.dispose) return;
        o.geometry?.dispose();
        [].concat(o.material || []).forEach((m) => { m.map?.dispose(); m.dispose(); });
      });
    }
    this.object = null;
    this.kind = null;
    this.samples = null;
  }

  // a Gaussian splat file, through Spark
  async showSplats({ bytes, fileType, name }) {
    this.clear();
    const mesh = new SplatMesh({ fileBytes: bytes, fileType, fileName: name });
    mesh.minRaycastOpacity = 0.04;
    await mesh.initialized;
    this.holder.add(mesh);
    this.object = mesh;
    this.kind = 'splats';
    // sample centres of the more solid splats, for framing
    const total = mesh.packedSplats?.numSplats ?? mesh.extSplats?.numSplats ?? 0;
    const step = Math.max(1, Math.floor(total / 150000));
    const pts = [];
    mesh.forEachSplat((i, c, _s, _q, opacity) => {
      if (i % step === 0 && opacity > 0.2) pts.push(c.x, c.y, c.z);
    });
    this.samples = new Float32Array(pts);
    return total;
  }

  // a point cloud: positions and 8-bit colours
  showPoints({ positions, colors, count }) {
    this.clear();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3, true));
    geo.computeBoundingSphere();
    const mat = new THREE.PointsMaterial({ size: 2, sizeAttenuation: false, vertexColors: true });
    const pts = new THREE.Points(geo, mat);
    this.holder.add(pts);
    this.object = pts;
    this.kind = 'points';
    const step = Math.max(1, Math.floor(count / 150000));
    const s = new Float32Array(Math.ceil(count / step) * 3);
    for (let i = 0, k = 0; i < count; i += step, k += 3) { s[k] = positions[i * 3]; s[k + 1] = positions[i * 3 + 1]; s[k + 2] = positions[i * 3 + 2]; }
    this.samples = s;
    return count;
  }

  // a model: a three.js group of meshes
  showMesh({ object, count }) {
    this.clear();
    this.holder.add(object);
    this.object = object;
    this.kind = 'mesh';
    object.updateMatrixWorld(true);
    let total = 0;
    object.traverse((o) => { if (o.isMesh) total += o.geometry.attributes.position.count; });
    const step = Math.max(1, Math.floor(total / 150000)), pts = [], v = new THREE.Vector3();
    object.traverse((o) => {
      if (!o.isMesh) return;
      const pos = o.geometry.attributes.position;
      for (let i = 0; i < pos.count; i += step) { v.fromBufferAttribute(pos, i).applyMatrix4(o.matrix); pts.push(v.x, v.y, v.z); }
    });
    this.samples = new Float32Array(pts);
    return count;
  }

  // a model's units: the scale that turns them into metres
  setUnitScale(s) {
    if (this.kind !== 'mesh') return;
    this.object.scale.setScalar(s);
    this.object.updateMatrixWorld(true);
    this.measureBounds();
  }

  // which way is up, judged from the scan's shape: aerial scans are much wider than they are tall, and they have
  // ground at the bottom with trees, poles and buildings rising from it, so the long tail of points points up.
  // Returns 'z', '-z', 'y' or '-y', or null when the shape doesn't say clearly.
  detectUp() {
    const s = this.samples;
    if (!s || s.length < 300) return null;
    const n = s.length / 3, stats = [];
    for (let axis = 0; axis < 3; axis++) {
      const a = new Float32Array(n);
      for (let i = 0; i < n; i++) a[i] = s[i * 3 + axis];
      a.sort();
      const lo = a[Math.floor((n - 1) * 0.02)], mid = a[Math.floor((n - 1) * 0.5)], hi = a[Math.ceil((n - 1) * 0.98)];
      stats.push({ axis, range: hi - lo, above: hi - mid, below: mid - lo });
    }
    const [flat, next] = [...stats].sort((a, b) => a.range - b.range);
    if (flat.axis === 0 || flat.range > next.range * 0.6) return null;
    const name = flat.axis === 1 ? 'y' : 'z';
    if (flat.above > flat.below * 1.3) return name;
    if (flat.below > flat.above * 1.3) return '-' + name;
    return null;
  }

  setPointSize(px) { if (this.kind === 'points') this.object.material.size = px; }

  // orientation: which of the scan's axes points up, then quarter turns about the vertical
  setOrientation(up = this.up, turns = this.turns) {
    this.up = up;
    this.turns = ((turns % 4) + 4) % 4;
    const q = new THREE.Quaternion().setFromAxisAngle(Y, (this.turns * Math.PI) / 2).multiply(UP_ROTATIONS[up]);
    this.holder.quaternion.copy(q);
    this.holder.updateMatrixWorld(true);
    this.measureBounds();
  }

  // a box around the bulk of the scan (2nd to 98th percentile on each axis), so stray splats far away don't
  // push the home view out
  measureBounds() {
    const s = this.samples;
    if (!s || s.length < 3) return;
    const n = s.length / 3, q = this.holder.quaternion, v = new THREE.Vector3(), k = this.object?.scale.x ?? 1;
    const xs = new Float32Array(n), ys = new Float32Array(n), zs = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      v.set(s[i * 3] * k, s[i * 3 + 1] * k, s[i * 3 + 2] * k).applyQuaternion(q);
      xs[i] = v.x; ys[i] = v.y; zs[i] = v.z;
    }
    const range = (a) => { a.sort(); return [a[Math.floor((n - 1) * 0.02)], a[Math.ceil((n - 1) * 0.98)]]; };
    const [x0, x1] = range(xs), [y0, y1] = range(ys), [z0, z1] = range(zs);
    const min = new THREE.Vector3(x0, y0, z0), max = new THREE.Vector3(x1, y1, z1);
    const center = min.clone().add(max).multiplyScalar(0.5);
    const size = max.clone().sub(min);
    const radius = Math.max(0.05, size.length() / 2);
    this.bounds = { center, size, radius, min, max };
    this.camera.near = Math.max(radius / 2000, 0.001);
    this.camera.far = radius * 200;
    this.camera.updateProjectionMatrix();
    this.fly.speed = Math.max(0.2, radius * 0.35);
  }

  // the opening view: three-quarters from above, the whole scan in frame
  home() {
    const { center, size, radius } = this.bounds;
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const fit = Math.max(radius / Math.sin(fov / 2), (Math.max(size.x, size.z) / 2) / Math.tan((fov * Math.min(1, this.camera.aspect)) / 2)) * (this.kind === 'mesh' ? 1.25 : 0.92);   // models have hard edges, scans fuzzy ones
    const az = Math.PI / 4, el = THREE.MathUtils.degToRad(this.mode === 'top' ? 89.9 : 28);
    const dir = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    if (this.mode === 'top') dir.set(0, 1, 0.0001);
    this.flyTo(center.clone().addScaledVector(dir, fit), center.clone());
  }

  // a short eased move of the camera and the orbit centre
  flyTo(position, target, ms = 450) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) ms = 0;
    this.glide = { from: this.camera.position.clone(), fromT: this.orbit.target.clone(), to: position, toT: target, t: 0, ms };
    if (ms === 0) this.stepGlide(1);
  }

  stepGlide(dt) {
    const g = this.glide;
    g.t = g.ms ? Math.min(1, g.t + (dt * 1000) / g.ms) : 1;
    const e = 1 - Math.pow(1 - g.t, 3);
    this.camera.position.lerpVectors(g.from, g.to, e);
    this.orbit.target.lerpVectors(g.fromT, g.toT, e);
    if (this.mode === 'fly') { this.camera.lookAt(this.orbit.target); this.fly.syncFromCamera(); }
    if (g.t >= 1) this.glide = null;
  }

  setMode(mode) {
    if (mode === this.mode) return;
    const was = this.mode;
    this.glide = null;
    const forward = this.camera.getWorldDirection(new THREE.Vector3());
    if (mode === 'fly') {
      this.orbit.enabled = false;
      this.fly.enabled = true;
      this.fly.syncFromCamera();
    } else {
      this.fly.enabled = false;
      this.orbit.enabled = true;
      if (was === 'fly') {
        const d = Math.max(this.bounds.radius * 0.5, this.camera.position.distanceTo(this.bounds.center) * 0.6);
        this.orbit.target.copy(this.camera.position).addScaledVector(forward, d);
      }
    }
    const o = this.orbit;
    if (mode === 'top') {
      o.minPolarAngle = 0; o.maxPolarAngle = 0;
      o.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
      o.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
      const h = Math.max(this.camera.position.distanceTo(o.target), this.bounds.radius * 1.2);
      this.mode = mode;
      this.flyTo(o.target.clone().add(new THREE.Vector3(0, h, 0.0001)), o.target.clone());
      return;
    }
    o.minPolarAngle = 0; o.maxPolarAngle = Math.PI;
    o.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    o.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.mode = mode;
    if (mode === 'orbit' && was === 'top') {
      // tip back from straight down to a three-quarter view around the same point
      const d = this.camera.position.distanceTo(o.target);
      const az = o.getAzimuthalAngle();
      const el = THREE.MathUtils.degToRad(35);
      this.flyTo(o.target.clone().add(new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).multiplyScalar(d)), o.target.clone());
    }
  }

  // the scan's surface under a screen point (client pixels), or null
  pick(clientX, clientY) {
    if (!this.object) return null;
    const r = this.canvas.getBoundingClientRect();
    const ndc = (x, y) => new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    if (this.kind === 'mesh') {
      ray.setFromCamera(ndc(clientX, clientY), this.camera);
      const hit = ray.intersectObject(this.object, true).find((h) => h.object.isMesh);
      return hit ? hit.point.clone() : null;
    }
    if (this.kind === 'points') {
      ray.setFromCamera(ndc(clientX, clientY), this.camera);
      // a few pixels' worth of space around the ray, at the distance of the orbit centre
      const d = this.camera.position.distanceTo(this.orbit.target);
      ray.params.Points.threshold = (d * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * 2 * 5) / r.height;
      const hits = ray.intersectObject(this.object, false);
      if (!hits.length) return null;
      // among the nearest few hits, the one closest to the ray, so a stray point in front doesn't win
      const near = hits[0].distance, best = hits.filter((h) => h.distance < near * 1.03).sort((a, b) => a.distanceToRay - b.distanceToRay)[0];
      return best.point.clone();
    }
    // splats: a small bundle of rays (the point and a ring 4 px round it), taking the depth most of them agree on.
    // Thin and faint splats let one exact ray slip through.
    const depths = [];
    for (let k = -1; k < 8; k++) {
      const a = (k * Math.PI) / 4, ox = k < 0 ? 0 : 4 * Math.cos(a), oy = k < 0 ? 0 : 4 * Math.sin(a);
      ray.setFromCamera(ndc(clientX + ox, clientY + oy), this.camera);
      const hits = [];
      try { this.object.raycast(ray, hits); } catch {}
      let best = Infinity;
      for (const h of hits) if (h.distance > this.camera.near && h.distance < best) best = h.distance;
      if (best < Infinity) depths.push(best);
    }
    if (depths.length < 3) return null;
    depths.sort((a, b) => a - b);
    ray.setFromCamera(ndc(clientX, clientY), this.camera);
    return ray.ray.at(depths[Math.floor((depths.length - 1) * 0.3)], new THREE.Vector3());
  }

  // screen position of a world point, or null when it is behind the camera
  toScreen(p) {
    const v = p.clone().project(this.camera);
    if (v.z > 1 || v.z < -1) return null;
    const r = this.canvas.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }

  // the vertical axis, for splitting a measurement into horizontal and vertical parts
  get vertical() { return Y; }
}
