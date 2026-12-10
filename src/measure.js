// Measuring: click two points on the scan. Each measurement is drawn on an SVG layer over the view and listed
// with its straight-line distance and its horizontal and vertical parts.
const NS = 'http://www.w3.org/2000/svg';
const FT = 3.280839895;

export class Measure {
  constructor(viewer, { svg, list, panel, onChange }) {
    this.viewer = viewer;
    this.svg = svg;
    this.list = list;
    this.panel = panel;
    this.onChange = onChange || (() => {});
    this.items = [];       // { a, b, tag } world points
    this.pending = null;   // the first point of a measurement being made
    this.cursor = null;
    this.active = false;
    this.units = 'm';
    this.nextTag = 1;
    viewer.onFrame(() => this.draw());
  }

  setActive(on) {
    this.active = on;
    if (!on) this.pending = null;
    this.draw();
  }

  setUnits(u) { this.units = u; this.renderList(); }

  // a click on the view (client pixels); returns a message when nothing was under the cursor
  click(x, y) {
    const p = this.viewer.pick(x, y);
    if (!p) return 'Nothing to measure there. Click on the scan itself.';
    if (!this.pending) { this.pending = p; this.cursor = { x, y }; }
    else {
      this.items.push({ a: this.pending, b: p, tag: this.nextTag++ });
      this.pending = null;
      this.renderList();
    }
    this.draw();
    return null;
  }

  hover(x, y) { this.cursor = { x, y }; }

  cancel() { if (this.pending) { this.pending = null; return true; } return false; }
  removeLast() { if (this.items.pop()) this.renderList(); }
  remove(tag) { this.items = this.items.filter((m) => m.tag !== tag); this.renderList(); }
  clear() { this.items = []; this.pending = null; this.nextTag = 1; this.renderList(); }

  // the scan has been turned: carry the points with it
  transform(matrix) {
    for (const m of this.items) { m.a.applyMatrix4(matrix); m.b.applyMatrix4(matrix); }
    if (this.pending) this.pending.applyMatrix4(matrix);
  }

  parts(m) {
    const d = m.b.clone().sub(m.a);
    const v = d.dot(this.viewer.vertical);
    const h = Math.sqrt(Math.max(0, d.lengthSq() - v * v));
    return { dist: d.length(), h, v };
  }

  fmt(meters, signed = false) {
    const val = this.units === 'ft' ? meters * FT : meters;
    const abs = Math.abs(val);
    const digits = abs >= 1000 ? 0 : abs >= 100 ? 1 : 2;
    const s = abs.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
    return `${signed ? (val < 0 ? '−' : '+') : ''}${s} ${this.units}`;
  }

  renderList() {
    this.panel.hidden = this.items.length === 0;
    this.list.replaceChildren(...this.items.map((m) => {
      const { dist, h, v } = this.parts(m);
      const li = document.createElement('li');
      li.innerHTML = `<span class="tag"></span><span class="dist"></span><button title="Remove" aria-label="Remove measurement">×</button>
        <span class="parts"><span>Horizontal <b></b></span><span>Vertical <b></b></span></span>`;
      li.querySelector('.tag').textContent = m.tag;
      li.querySelector('.dist').textContent = this.fmt(dist);
      const [hb, vb] = li.querySelectorAll('.parts b');
      hb.textContent = this.fmt(h);
      vb.textContent = this.fmt(v, true);
      li.querySelector('button').onclick = () => this.remove(m.tag);
      return li;
    }));
    this.onChange(this.items.length);
    this.draw();
  }

  draw() {
    const frag = [];
    const el = (name, attrs, text) => {
      const e = document.createElementNS(NS, name);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      if (text != null) e.textContent = text;
      return e;
    };
    const line = (p, q, cls = '') => {
      frag.push(el('line', { x1: p.x, y1: p.y, x2: q.x, y2: q.y, class: 'shadow' }));
      frag.push(el('line', { x1: p.x, y1: p.y, x2: q.x, y2: q.y, class: cls }));
    };
    const dot = (p) => frag.push(el('circle', { cx: p.x, cy: p.y, r: 4.5 }));
    // the distance on a yellow plate, with the measurement's number in a dark box at its left
    const label = (p, tag, text) => {
      const tw = 18, w = tw + 12 + text.length * 7.2, x = p.x - w / 2, y = p.y - 26;
      const g = el('g', { class: 'label' });
      g.append(
        el('rect', { x, y, width: w, height: 21, rx: 3 }),
        el('rect', { class: 'tagbox', x: x + 2, y: y + 2, width: tw, height: 17, rx: 2 }),
        el('text', { class: 'tagtext', x: x + 2 + tw / 2, y: y + 15, 'text-anchor': 'middle' }, tag),
        el('text', { x: x + tw + 8, y: y + 15 }, text),
      );
      frag.push(g);
    };
    for (const m of this.items) {
      const a = this.viewer.toScreen(m.a), b = this.viewer.toScreen(m.b);
      if (!a || !b) continue;
      line(a, b);
      dot(a); dot(b);
      label({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, String(m.tag), this.fmt(this.parts(m).dist));
    }
    if (this.pending) {
      const a = this.viewer.toScreen(this.pending);
      if (a) {
        if (this.active && this.cursor) line(a, this.cursor, 'rubber');
        dot(a);
      }
    }
    this.svg.replaceChildren(...frag);
  }
}
