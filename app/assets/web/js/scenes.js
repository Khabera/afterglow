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

  // Warp: a flight through a starfield laid out like a spectrum, with one effect for each
  // part of the music.
  //   loudness        speed, how many stars show, brightness, streak length
  //   beat            a shockwave ring (doubled on the strongest beat of the bar) and a pulse
  //   kick            a speed surge
  //   snare           the nearest stars flare white and the camera rolls
  //   hi-hat          sparks thrown from the core
  //   melody / voice  two ribbons orbiting the core; brighter with the melody, higher
  //                   orbit for a higher pitch
  //   section change  the colors move on and the roll reverses
  //   drop            a hyperjump
  // Each star belongs to a frequency band by its angle (lows at the bottom, highs at the
  // top), so an active instrument also brightens and speeds up its own sector.
  const Warp = {
    name: 'Warp',
    fade: 0.38,
    SECTORS: 14,
    init() {
      this.stars = [];
      for (let i = 0; i < 340; i++) { const s = this.spawn({}, true); s.id = i / 340; this.stars.push(s); }
      this.speed = 0.15; this.surge = 0; this.jump = 0; this.flare = 0; this.pulse = 0; this.flash = 0;
      this.roll = 0; this.rollV = 0; this.rollDir = 1; this.time = 0;
      this.hue = 0; this.hueTarget = 0;
      this.seen = null;
      this.rings = []; this.sparks = [];
      this.ribbons = [{ ph: 0, pts: [] }, { ph: Math.PI, pts: [] }];
      this.buckets = [];
      for (let i = 0; i < this.SECTORS * 3; i++) this.buckets.push([]);
    },
    spawn(s, anyDepth) {
      const a = Math.random() * TAU, r = 0.06 + Math.sqrt(Math.random()) * 1.15;
      s.x = Math.cos(a) * r; s.y = Math.sin(a) * r;
      s.q = Math.acos(clamp(s.y / r, -1, 1)) / Math.PI; // 0 at the bottom, 1 at the top
      s.b = 0.02 + s.q * 0.86;
      s.k = Math.min(this.SECTORS - 1, Math.floor(s.q * this.SECTORS));
      s.z = anyDepth ? 0.05 + Math.random() * 1.1 : 1.15;
      return s;
    },
    draw(g, S) {
      const { w, h, u, A, P, dt } = S;
      this.time += dt;
      const t = this.time, f = Math.min(w, h) * 0.55;
      const loud = A.loud ?? A.level, loudSlow = A.loudSlow ?? A.energy;
      const col = (q) => P.cyc(q * 0.85 + this.hue);

      // ---- events ----
      const now = { beat: A.beatCount, snare: A.snareCount ?? 0, hat: A.hatCount ?? 0, section: A.section ?? 0 };
      if (!this.seen) this.seen = { ...now };
      if (now.beat !== this.seen.beat) {
        const st = clamp(A.beat, 0.2, 1), down = A.downbeat;
        if (this.rings.length < 7) {
          this.rings.push({ z: 1.1, c: clamp(A.centroid * 1.4, 0, 1), wgt: st * (down ? 1.4 : 0.8), hot: down ? 0.6 : 0 });
          if (down && this.rings.length < 7) this.rings.push({ z: 1.25, c: clamp(A.centroid * 1.4, 0, 1), wgt: st * 0.7, hot: 0.3 });
        }
        this.pulse = st;
      }
      this.surge = Math.min(2, this.surge + (A.kick ?? 0) * dt * 14);
      if (now.snare !== this.seen.snare) {
        this.flare = Math.max(this.flare, 0.5 + 0.5 * (A.snare ?? 0.5));
        this.rollV += this.rollDir * (0.3 + 0.5 * (A.snare ?? 0.5));
      }
      if (now.hat !== this.seen.hat && this.sparks.length < 90) {
        const n = 3 + Math.round((A.hat ?? 0.5) * 7);
        for (let i = 0; i < n; i++) {
          const a = Math.random() * TAU, v = (0.5 + Math.random()) * f * (1.1 + loud);
          this.sparks.push({ x: 0, y: 0, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.3 + Math.random() * 0.3, c: 0.7 + Math.random() * 0.3 });
        }
      }
      if (now.section !== this.seen.section) {
        this.hueTarget += 0.3 + Math.random() * 0.2;
        this.rollDir = -this.rollDir;
        this.flash = Math.max(this.flash, 0.5);
      }
      if ((A.drop ?? 0) > 0.95 && this.jump < 0.5) { this.jump = 1; this.flash = 1; }
      this.seen = now;

      this.surge *= Math.exp(-dt / 0.4);
      this.jump *= Math.exp(-dt / 1.3);
      this.flare *= Math.exp(-dt / 0.12);
      this.pulse *= Math.exp(-dt / 0.2);
      this.flash *= Math.exp(-dt / 0.5);
      this.hue += (this.hueTarget - this.hue) * (1 - Math.exp(-dt / 1.2));

      // ---- motion ----
      const target = 0.06 + loud * 0.55 + loudSlow * 0.35 + this.surge * 0.8 + this.jump * 2.6;
      this.speed += (target - this.speed) * (1 - Math.exp(-dt / (target > this.speed ? 0.08 : 0.6)));
      this.rollV *= Math.exp(-dt / 0.7);
      this.roll += dt * (this.rollDir * (0.03 + A.treble * 0.2 + loudSlow * 0.08) + this.rollV);
      const cr = Math.cos(this.roll), sr = Math.sin(this.roll);
      const cx = w / 2 + Math.sin(t * 0.13) * w * 0.05 + Math.sin(t * 0.31) * w * 0.015;
      const cy = h / 2 + Math.sin(t * 0.17 + 1) * h * 0.06;

      // ---- stars, grouped by sector and depth so each group is one stroke ----
      const B = this.buckets;
      for (const b of B) b.length = 0;
      const tail = 0.04 + 0.05 * loud + 0.06 * this.surge + 0.22 * this.jump;
      const shown = 0.3 + 0.7 * Math.max(loudSlow, loud * 0.8, this.jump);
      for (const s of this.stars) {
        const e = A.bands[Math.min(A.n - 1, Math.floor(s.b * A.n))];
        const v = this.speed * (0.55 + 1.1 * e);
        s.z -= v * dt;
        if (s.z <= 0.04) { this.spawn(s, false); continue; }
        if (s.id > shown) continue;
        const xr = s.x * cr - s.y * sr, yr = s.x * sr + s.y * cr;
        const x1 = cx + (xr / s.z) * f, y1 = cy + (yr / s.z) * f;
        if (x1 < -40 || x1 > w + 40 || y1 < -40 || y1 > h + 40) { this.spawn(s, false); continue; }
        const zt = s.z + v * tail * (0.6 + e);
        const x0 = cx + (xr / zt) * f, y0 = cy + (yr / zt) * f;
        const near = clamp(1.1 - s.z, 0, 1);
        const layer = near < 0.45 ? 0 : near < 0.78 ? 1 : 2;
        B[layer * this.SECTORS + s.k].push(x0, y0, x1, y1);
      }
      g.globalCompositeOperation = 'lighter';
      g.lineCap = 'butt'; // round caps cost about 10 fps on the glasses
      const hot = this.jump * 0.7, lift = 0.55 + 0.45 * loud + 0.25 * this.pulse;
      for (let layer = 0; layer < 3; layer++) {
        const la = [0.35, 0.65, 1][layer], lw = [0.7, 1.4, 2.4][layer] * u;
        const fl = layer === 2 ? this.flare : layer === 1 ? this.flare * 0.4 : 0;
        for (let k = 0; k < this.SECTORS; k++) {
          const seg = B[layer * this.SECTORS + k];
          if (!seg.length) continue;
          const q = (k + 0.5) / this.SECTORS, e = A.sample(A.bands, 0.02 + q * 0.86);
          g.strokeStyle = P.css(col(q), clamp(la * lift * (0.25 + 0.95 * e) + hot + fl * 0.5, 0, 1), clamp(e * 0.35 + hot + fl, 0, 1));
          g.lineWidth = lw * (0.75 + 0.7 * e + hot + fl * 0.6);
          g.beginPath();
          for (let i = 0; i < seg.length; i += 4) { g.moveTo(seg[i], seg[i + 1]); g.lineTo(seg[i + 2] + 0.01, seg[i + 3]); }
          g.stroke();
        }
      }

      // ---- melody ribbons ----
      const voice = A.voice ?? 0, pitch = A.pitch ?? 0.5;
      for (const rb of this.ribbons) {
        rb.ph += dt * (0.9 + 1.6 * voice + 0.6 * loud) * this.rollDir;
        const rad = f * (0.18 + 0.5 * pitch) * (1 + 0.08 * this.pulse);
        const a = rb.ph + this.roll;
        rb.pts.push(cx + Math.cos(a) * rad * 1.25, cy + Math.sin(a) * rad * 0.8);
        if (rb.pts.length > 56) rb.pts.splice(0, 2);
      }
      if (voice > 0.05) {
        g.lineJoin = 'round';
        for (let r = 0; r < 2; r++) {
          const pts = this.ribbons[r].pts, n = pts.length / 2;
          if (n < 3) continue;
          const c = col(0.55 + 0.35 * pitch + r * 0.12);
          // drawn in three pieces so the tail fades
          for (let part = 0; part < 3; part++) {
            const i0 = Math.floor((part * (n - 1)) / 3), i1 = Math.floor(((part + 1) * (n - 1)) / 3);
            const al = voice * (0.25 + 0.375 * part);
            g.beginPath();
            g.moveTo(pts[i0 * 2], pts[i0 * 2 + 1]);
            for (let i = i0 + 1; i <= i1; i++) g.lineTo(pts[i * 2], pts[i * 2 + 1]);
            g.strokeStyle = P.css(c, al * 0.2); g.lineWidth = (5 + 8 * voice) * u; g.stroke();
            g.strokeStyle = P.css(c, al, 0.35); g.lineWidth = (1 + 1.6 * voice) * u; g.stroke();
          }
          g.fillStyle = P.css(c, voice, 0.6);
          dot(g, pts[pts.length - 2], pts[pts.length - 1], (1.5 + 2.5 * voice) * u);
        }
      }

      // ---- shockwaves: rings flying toward the viewer, shaped by the spectrum ----
      const pts = 64;
      for (const r of this.rings) {
        r.z -= dt * (0.6 + this.speed * 1.4);
        if (r.z <= 0.06) continue;
        const rad = (0.22 / r.z) * f * 0.35, al = smooth(0.06, 0.35, r.z) * smooth(1.25, 0.9, r.z);
        g.beginPath();
        for (let i = 0; i <= pts; i++) {
          const a = (i / pts) * TAU, q = Math.acos(Math.cos(a)) / Math.PI;
          const rr = rad * (1 + 0.45 * A.sample(A.bands, 0.02 + q * 0.86));
          const lx = Math.sin(a) * rr, ly = Math.cos(a) * rr;
          const x = cx + lx * cr - ly * sr, y = cy + lx * sr + ly * cr;
          i ? g.lineTo(x, y) : g.moveTo(x, y);
        }
        const c = col(r.c);
        g.strokeStyle = P.css(c, al * 0.18 * lift); g.lineWidth = (6 + 10 * r.wgt) * u * (1.25 - r.z); g.stroke();
        g.strokeStyle = P.css(c, clamp(al * (0.5 + 0.5 * r.wgt), 0, 1), 0.25 + r.hot); g.lineWidth = (1 + 1.5 * r.wgt) * u; g.stroke();
      }
      this.rings = this.rings.filter((r) => r.z > 0.06);

      // ---- sparks ----
      for (const p of this.sparks) {
        p.life -= dt;
        const px = p.x, py = p.y;
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.vx *= 1 + dt * 1.5; p.vy *= 1 + dt * 1.5;
        g.strokeStyle = P.css(col(p.c), clamp(p.life * 2.5, 0, 1), 0.5);
        g.lineWidth = 1.3 * u;
        g.beginPath(); g.moveTo(cx + px, cy + py); g.lineTo(cx + p.x, cy + p.y); g.stroke();
      }
      this.sparks = this.sparks.filter((p) => p.life > 0);

      // ---- the core, and the flash of a section change or drop ----
      const core = f * (0.03 + 0.05 * A.bass + 0.03 * this.pulse + 0.03 * this.surge + 0.12 * this.jump + 0.1 * this.flash);
      const grad = g.createRadialGradient(cx, cy, 0, cx, cy, core * 3);
      grad.addColorStop(0, P.css(col(0.15), clamp(0.3 + 0.35 * loud + 0.3 * this.pulse + this.flash, 0, 1), clamp(0.5 + this.flash * 0.5, 0, 1)));
      grad.addColorStop(0.3, P.css(col(0.3), 0.1 + 0.15 * loud + 0.2 * this.flash));
      grad.addColorStop(1, P.css(col(0.5), 0));
      g.fillStyle = grad;
      dot(g, cx, cy, core * 3);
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

  AV.SCENES = [Spectrum, Warp, Fireflies];
})();
