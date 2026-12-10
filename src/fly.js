// Fly mode: drag to look, W A S D to move, Q and E to go down and up, scroll to change speed, Shift for faster.
import * as THREE from 'three';

const KEYS = {
  KeyW: [0, 0, -1], ArrowUp: [0, 0, -1], KeyS: [0, 0, 1], ArrowDown: [0, 0, 1],
  KeyA: [-1, 0, 0], ArrowLeft: [-1, 0, 0], KeyD: [1, 0, 0], ArrowRight: [1, 0, 0],
  KeyQ: [0, -1, 0], KeyE: [0, 1, 0],
};

export class FlyControls {
  constructor(camera, canvas) {
    this.camera = camera;
    this.canvas = canvas;
    this.enabled = false;
    this.speed = 1;           // metres a second, set from the scan's size
    this.onSpeed = null;      // called when scrolling changes the speed
    this.yaw = 0;
    this.pitch = 0;
    this.held = new Set();
    this.drag = null;
    this.velocity = new THREE.Vector3();

    canvas.addEventListener('pointerdown', (e) => {
      if (!this.enabled || e.button !== 0) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.drag || e.pointerId !== this.drag.id) return;
      const k = 2.4 / canvas.clientHeight;
      this.yaw -= (e.clientX - this.drag.x) * k;
      this.pitch = THREE.MathUtils.clamp(this.pitch - (e.clientY - this.drag.y) * k, -1.55, 1.55);
      this.drag.x = e.clientX; this.drag.y = e.clientY;
    });
    const end = (e) => { if (this.drag && e.pointerId === this.drag.id) this.drag = null; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('wheel', (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      this.speed *= Math.pow(1.18, -Math.sign(e.deltaY));
      this.onSpeed?.(this.speed);
    }, { passive: false });
    addEventListener('keydown', (e) => {
      if (!this.enabled || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea')) return;
      if (KEYS[e.code]) { this.held.add(e.code); e.preventDefault(); }
    });
    addEventListener('keyup', (e) => this.held.delete(e.code));
    addEventListener('blur', () => this.held.clear());
    this.shift = false;
    addEventListener('keydown', (e) => { this.shift = e.shiftKey; });
    addEventListener('keyup', (e) => { this.shift = e.shiftKey; });
  }

  syncFromCamera() {
    const e = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
    this.yaw = e.y;
    this.pitch = e.x;
    this.velocity.set(0, 0, 0);
  }

  update(dt) {
    if (!this.enabled) return;
    this.camera.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
    const want = new THREE.Vector3();
    for (const code of this.held) want.add(new THREE.Vector3(...KEYS[code]));
    if (want.lengthSq()) want.normalize();
    // move along the view for forward and sideways, and straight up or down for Q and E
    const up = want.y;
    want.y = 0;
    want.applyQuaternion(this.camera.quaternion).multiplyScalar(this.speed * (this.shift ? 4 : 1));
    want.y += up * this.speed * (this.shift ? 4 : 1);
    this.velocity.lerp(want, 1 - Math.exp(-dt / 0.08));
    this.camera.position.addScaledVector(this.velocity, dt);
  }
}
