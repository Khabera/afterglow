'use strict';
// The visualizations. Each scene draws one eye's view into a transparent canvas.
//
//   fade:  1 clears the canvas every frame; less than 1 leaves trails
//          (the share of the previous frame removed per 60 Hz frame).
//   init(w, h)   called when the scene starts and when the canvas size changes
//   draw(g, S)   S = { w, h, u, t, dt, A, P }
//                u: line-width scale (1 at 480 px tall), A: Analyzer, P: Palette
(function () {
  const AV = (window.AV = window.AV || {});
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

  function dot(g, x, y, r) { g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); }

  const Spectrum = {
    name: 'Spectrum',
    fade: 1,
    draw(g, S) {
      const { w, h, u, A, P } = S;
      const n = 40, margin = w * 0.1, gap = (w - margin * 2) / n, bw = gap * 0.6;
      const cy = h * 0.5, maxH = h * 0.36;
      g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < n; i++) {
        const x01 = i / (n - 1);
        const v = A.sample(A.bands, x01), pk = A.sample(A.peaks, x01);
        const x = margin + i * gap + (gap - bw) / 2;
        const hh = Math.max(1.5 * u, v * maxH);
        g.fillStyle = P.css(x01, 0.14 + 0.2 * v);
        g.fillRect(x - bw * 0.35, cy - hh - 3 * u, bw * 1.7, hh * 2 + 6 * u);
        g.fillStyle = P.css(x01, 0.92);
        g.fillRect(x, cy - hh, bw, hh * 2);
        g.fillStyle = P.css(x01, 0.95, 0.55);
        g.fillRect(x, cy - hh, bw, Math.min(hh, 2 * u));
        g.fillRect(x, cy + hh - Math.min(hh, 2 * u), bw, Math.min(hh, 2 * u));
        const py = pk * maxH + 5 * u;
        g.fillStyle = P.css(x01, 0.8, 0.3);
        g.fillRect(x, cy - py - 2 * u, bw, 2 * u);
        g.fillRect(x, cy + py, bw, 2 * u);
      }
    },
  };

  const Halo = {
    name: 'Halo',
    fade: 0.3,
    init() { this.rot = 0; },
    draw(g, S) {
      const { w, h, u, A, P, dt, t } = S;
      const cx = w / 2, cy = h / 2, R = Math.min(w, h);
      this.rot += dt * (0.05 + A.level * 0.35);
      const r0 = R * (0.16 + A.bass * 0.035 + A.beat * 0.02), len = R * 0.2;
      const spokes = 120;
      g.globalCompositeOperation = 'lighter';
      g.lineCap = 'round';
      g.lineWidth = 2.2 * u;
      const tips = [];
      for (let i = 0; i < spokes; i++) {
        const q = i / spokes, m = q < 0.5 ? q * 2 : (1 - q) * 2; // mirrored: lows at top, highs at bottom
        const v = A.sample(A.bands, m * 0.92);
        const a = this.rot + q * TAU - Math.PI / 2;
        const ca = Math.cos(a), sa = Math.sin(a), r1 = r0 + 3 * u + v * len;
        g.strokeStyle = P.css(m, 0.85);
        g.beginPath();
        g.moveTo(cx + ca * r0, cy + sa * r0);
        g.lineTo(cx + ca * r1, cy + sa * r1);
        g.stroke();
        tips.push(cx + ca * (r1 + 7 * u), cy + sa * (r1 + 7 * u));
      }
      g.strokeStyle = P.css(P.cyc(t * 0.05), 0.35);
      g.lineWidth = 1.3 * u;
      g.beginPath();
      for (let i = 0; i < tips.length; i += 2) i ? g.lineTo(tips[i], tips[i + 1]) : g.moveTo(tips[i], tips[i + 1]);
      g.closePath();
      g.stroke();
      g.strokeStyle = P.css(0.15, 0.35 + 0.6 * A.beat, 0.3);
      g.lineWidth = (1.2 + A.beat * 3) * u;
      g.beginPath(); g.arc(cx, cy, r0 - 7 * u, 0, TAU); g.stroke();
      g.fillStyle = P.css(0.1, 0.02 + 0.05 * A.beat);
      dot(g, cx, cy, r0 * (0.3 + 0.25 * A.bass));
    },
  };

  const Scope = {
    name: 'Scope',
    fade: 0.24,
    draw(g, S) {
      const { w, h, u, A, P, t } = S;
      const wv = A.wave;
      let start = 0;
      for (let i = 1; i < 256; i++) if (wv[i - 1] < 0 && wv[i] >= 0) { start = i; break; }
      const N = 256, x0 = w * 0.08, span = w * 0.84, cy = h / 2, amp = h * 0.27;
      const pts = new Float32Array((N + 1) * 2);
      for (let i = 0; i <= N; i++) {
        const env = Math.pow(Math.sin((Math.PI * i) / N), 0.6);
        pts[i * 2] = x0 + (span * i) / N;
        pts[i * 2 + 1] = cy + wv[start + i] * amp * env;
      }
      const c = P.cyc(t * 0.04 + A.centroid * 0.5);
      const path = () => {
        g.beginPath();
        g.moveTo(pts[0], pts[1]);
        for (let i = 1; i <= N; i++) g.lineTo(pts[i * 2], pts[i * 2 + 1]);
      };
      g.globalCompositeOperation = 'lighter';
      g.lineJoin = 'round';
      g.lineCap = 'round';
      path();
      g.strokeStyle = P.css(c, 0.1 + 0.1 * A.level); g.lineWidth = 9 * u; g.stroke();
      g.strokeStyle = P.css(c, 0.35); g.lineWidth = 3.5 * u; g.stroke();
      g.strokeStyle = P.css(c, 0.95, 0.45); g.lineWidth = 1.3 * u; g.stroke();
      // a faint mirrored echo that follows the bass
      g.save();
      g.translate(0, cy * 2);
      g.scale(1, -1);
      path();
      g.restore();
      g.strokeStyle = P.css(P.cyc(c + 0.35), 0.12 + 0.35 * A.bass);
      g.lineWidth = 1.2 * u;
      g.stroke();
    },
  };

  const Warp = {
    name: 'Warp',
    fade: 1,
    init() {
      this.stars = [];
      for (let i = 0; i < 260; i++) this.stars.push(this.spawn({}, true));
    },
    spawn(s, anyDepth) {
      do { s.x = Math.random() * 2 - 1; s.y = Math.random() * 2 - 1; } while (s.x * s.x + s.y * s.y < 0.01);
      s.z = anyDepth ? 0.05 + Math.random() * 0.95 : 1;
      s.pz = s.z;
      s.c = Math.random();
      return s;
    },
    draw(g, S) {
      const { w, h, u, A, P, dt } = S;
      const cx = w / 2, cy = h / 2, f = Math.min(w, h) * 0.5;
      const speed = 0.1 + A.level * 0.6 + A.bass * 0.3 + A.beat * 0.9;
      g.globalCompositeOperation = 'lighter';
      g.lineCap = 'round';
      for (const s of this.stars) {
        s.pz = s.z;
        s.z -= speed * dt;
        if (s.z <= 0.03) { this.spawn(s, false); continue; }
        const x1 = cx + (s.x / s.z) * f, y1 = cy + (s.y / s.z) * f;
        if (x1 < -30 || x1 > w + 30 || y1 < -30 || y1 > h + 30) { this.spawn(s, false); continue; }
        const x0 = cx + (s.x / s.pz) * f, y0 = cy + (s.y / s.pz) * f;
        const near = 1 - s.z;
        const b = clamp(near * (0.45 + A.sample(A.bands, s.c)), 0, 1);
        g.strokeStyle = P.css(s.c, b, 0.2);
        g.lineWidth = (0.6 + near * 2.4) * u;
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x1 + 0.01, y1);
        g.stroke();
      }
      g.strokeStyle = P.css(0.5, 0.08 + 0.35 * A.beat);
      g.lineWidth = 1.5 * u;
      g.beginPath(); g.arc(cx, cy, f * (0.08 + 0.05 * A.beat), 0, TAU); g.stroke();
    },
  };

  const Ripples = {
    name: 'Ripples',
    fade: 1,
    init() { this.rings = []; this.seen = -1; this.idle = 0; },
    draw(g, S) {
      const { w, h, u, A, P, dt, t } = S;
      const cx = w / 2, cy = h / 2, R = Math.hypot(w, h) * 0.5;
      if (this.seen < 0) this.seen = A.beatCount;
      if (A.beatCount !== this.seen) {
        this.seen = A.beatCount;
        this.idle = 0;
        this.rings.push({ r: R * 0.05, c: clamp(A.centroid + (Math.random() - 0.5) * 0.3, 0, 1), lw: 1.5 + A.bass * 4, a: 1 });
      } else {
        this.idle += dt;
        if (this.idle > 0.8 && A.level > 0.08) {
          this.idle = 0;
          this.rings.push({ r: R * 0.05, c: Math.random(), lw: 1, a: 0.5 });
        }
      }
      g.globalCompositeOperation = 'lighter';
      for (const ring of this.rings) {
        ring.r += dt * R * 0.3 * (0.6 + A.level);
        ring.a -= dt * 0.4;
        const a = ring.a * (1 - ring.r / R);
        if (a <= 0) continue;
        g.beginPath(); g.arc(cx, cy, ring.r, 0, TAU);
        g.strokeStyle = P.css(ring.c, a * 0.18); g.lineWidth = ring.lw * 5 * u; g.stroke();
        g.strokeStyle = P.css(ring.c, a * 0.9, 0.2); g.lineWidth = ring.lw * u; g.stroke();
      }
      this.rings = this.rings.filter((r) => r.a > 0 && r.r < R);
      // a slowly turning ring that wobbles with the spectrum
      const base = Math.min(w, h) * (0.12 + 0.05 * A.energy), pts = 90;
      g.beginPath();
      for (let i = 0; i <= pts; i++) {
        const q = i / pts, m = q < 0.5 ? q * 2 : (1 - q) * 2;
        const a = q * TAU + t * 0.2;
        const r = base + A.sample(A.bands, m) * base * 0.5;
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.strokeStyle = P.css(A.centroid, 0.55);
      g.lineWidth = 1.4 * u;
      g.stroke();
      g.fillStyle = P.css(A.centroid, 0.5 + 0.4 * A.beat, 0.4);
      dot(g, cx, cy, (3 + A.bass * 6 + A.beat * 5) * u);
    },
  };

  const Aurora = {
    name: 'Aurora',
    fade: 0.16,
    draw(g, S) {
      const { w, h, u, A, P, t } = S;
      const layers = 5, steps = 48, x0 = w * 0.05, span = w * 0.9;
      g.globalCompositeOperation = 'lighter';
      g.lineJoin = 'round';
      for (let k = 0; k < layers; k++) {
        const q = k / (layers - 1);
        const e = A.sample(A.bands, 0.04 + q * 0.75);
        const baseY = h * (0.32 + q * 0.36), amp = h * (0.03 + e * 0.11), sp = 0.25 + q * 0.2;
        g.beginPath();
        for (let i = 0; i <= steps; i++) {
          const xx = i / steps, x = x0 + span * xx;
          const y = baseY + amp * (
            Math.sin(xx * TAU * 1.1 + t * sp + k * 1.7) +
            0.5 * Math.sin(xx * TAU * 2.3 - t * sp * 1.6 + k) +
            0.25 * Math.sin(xx * TAU * 4.7 + t * sp * 2.4)) * Math.sin(Math.PI * xx);
          i ? g.lineTo(x, y) : g.moveTo(x, y);
        }
        g.strokeStyle = P.css(q, 0.05 + 0.09 * e); g.lineWidth = (16 + e * 26) * u; g.stroke();
        g.strokeStyle = P.css(q, 0.3 + 0.55 * e, 0.15); g.lineWidth = (1.2 + e * 2) * u; g.stroke();
      }
    },
  };

  const Fireflies = {
    name: 'Fireflies',
    fade: 0.28,
    init(w, h) {
      this.ps = [];
      for (let i = 0; i < 150; i++) {
        this.ps.push({ x: Math.random() * w, y: Math.random() * h, vx: 0, vy: 0, b: Math.random(), ph: Math.random() * TAU, c: Math.random() });
      }
      this.seen = -1;
    },
    draw(g, S) {
      const { w, h, u, A, P, dt, t } = S;
      const cx = w / 2, cy = h / 2;
      const kick = this.seen >= 0 && A.beatCount !== this.seen;
      this.seen = A.beatCount;
      const flow = (15 + A.mid * 80) * u, ease = Math.min(1, dt * 1.5);
      g.globalCompositeOperation = 'lighter';
      for (const p of this.ps) {
        const ang = Math.sin(p.x * 0.008 / u + t * 0.3) * 2 + Math.cos(p.y * 0.01 / u - t * 0.23) * 2;
        p.vx += (Math.cos(ang) * flow - p.vx) * ease;
        p.vy += (Math.sin(ang) * flow - p.vy) * ease;
        if (kick) {
          const dx = p.x - cx, dy = p.y - cy, d = Math.hypot(dx, dy) + 1, push = (60 + A.bass * 160) * u;
          p.vx += (dx / d) * push; p.vy += (dy / d) * push;
        }
        p.vx -= (p.x - cx) * 0.08 * dt;
        p.vy -= (p.y - cy) * 0.08 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
        const m = 20 * u;
        if (p.x < -m) p.x = w + m; else if (p.x > w + m) p.x = -m;
        if (p.y < -m) p.y = h + m; else if (p.y > h + m) p.y = -m;
        const e = A.sample(A.bands, p.b), fl = 0.5 + 0.5 * Math.sin(t * (2 + p.b * 6) + p.ph);
        const br = clamp(0.12 + e * 0.9 * (0.6 + 0.4 * fl), 0, 1), r = (1.2 + br * 2.6) * u;
        g.fillStyle = P.css(p.c, br * 0.16); dot(g, p.x, p.y, r * 3.5);
        g.fillStyle = P.css(p.c, br, 0.4); dot(g, p.x, p.y, r);
      }
    },
  };

  const Tunnel = {
    name: 'Tunnel',
    fade: 0.45,
    init() { this.z = 0; this.rot = 0; },
    draw(g, S) {
      const { w, h, u, A, P, dt } = S;
      const cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.75;
      this.z += dt * (0.22 + A.level * 0.8 + A.beat * 0.7);
      this.rot += dt * (0.1 + A.bass * 0.5);
      const rings = 10, sides = 6, frac = this.z % 1;
      g.globalCompositeOperation = 'lighter';
      g.lineJoin = 'round';
      let prev = null;
      for (let k = rings - 1; k >= 0; k--) {
        const d = (k + 1 - frac) / rings; // 1 = far, 0 = at the viewer
        const r = R * (0.07 / (d + 0.07));
        const id = (Math.floor(this.z) + rings - k) % rings; // stays with the ring as it moves
        const v = A.sample(A.bands, (id / rings) * 0.9);
        const alpha = smooth(1, 0.82, d) * smooth(0.02, 0.18, d);
        const a0 = this.rot + d * 1.6, pts = [];
        for (let s = 0; s < sides; s++) {
          const a = a0 + (s / sides) * TAU, rr = r * (1 + v * 0.22);
          pts.push(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
        }
        g.beginPath();
        for (let s = 0; s < sides; s++) s ? g.lineTo(pts[s * 2], pts[s * 2 + 1]) : g.moveTo(pts[0], pts[1]);
        g.closePath();
        g.strokeStyle = P.css(id / rings, alpha * (0.45 + 0.55 * v), 0.15 * v);
        g.lineWidth = (0.8 + (1 - d) * 2.5) * u;
        g.stroke();
        if (prev) {
          g.beginPath();
          for (let s = 0; s < sides; s++) { g.moveTo(prev[s * 2], prev[s * 2 + 1]); g.lineTo(pts[s * 2], pts[s * 2 + 1]); }
          g.strokeStyle = P.css(id / rings, alpha * 0.25);
          g.lineWidth = 0.8 * u;
          g.stroke();
        }
        prev = pts;
      }
    },
  };

  AV.SCENES = [Spectrum, Halo, Scope, Warp, Ripples, Aurora, Fireflies, Tunnel];
})();
