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

  // Morph: a glowing wireframe that melts from one shape into the next.
  // Every shape is sampled on the same grid (NU points around, NV rings from bottom to
  // top), so any two can be blended point by point. Each ring belongs to a frequency
  // band, low at the bottom: an instrument swells its own part of the shape.
  //   loudness    size, brightness, spin speed
  //   beat        a ripple that runs down the shape (stronger on the bar's first beat)
  //   kick        a quick swell
  //   snare       a twist
  //   hi-hat      sparks on the surface
  //   melody      waves around the rings; more of them for a higher pitch
  //   section     melt into the next shape and move the colors on
  //   drop        a fast melt with a burst outward
  const Morph = (() => {
    const NU = 36, NV = 18, NP = NU * NV;

    // Shape functions: (a, b) in 0..1 -> [x, y, z] within about a unit sphere, y up.
    const TA = TAU;
    const shapes = [
      (a, b) => { const th = a * TA, ph = b * Math.PI; return [Math.sin(ph) * Math.cos(th), -Math.cos(ph), Math.sin(ph) * Math.sin(th)]; },
      (a, b) => { const th = a * TA, al = b * TA - Math.PI / 2, R = 0.62, r = 0.32; return [(R + r * Math.cos(al)) * Math.cos(th), r * Math.sin(al) * 1.25, (R + r * Math.cos(al)) * Math.sin(th)]; },
      (a, b) => { // star: a sphere whose radius follows a five-pointed superformula
        const th = a * TA, ph = b * Math.PI;
        const sf = (ang, m, n1, n2, n3) => Math.pow(Math.pow(Math.abs(Math.cos(m * ang / 4)), n2) + Math.pow(Math.abs(Math.sin(m * ang / 4)), n3), -1 / n1);
        const r1 = sf(th, 5, 0.6, 1.2, 1.2), r2 = sf(ph - Math.PI / 2, 5, 0.6, 1.2, 1.2);
        const s = 0.55;
        return [s * r1 * Math.sin(ph) * Math.cos(th) * r2, -s * r2 * Math.cos(ph) * 1.1, s * r1 * Math.sin(ph) * Math.sin(th) * r2];
      },
      (a, b) => { // trefoil knot tube
        const s = a * TA, al = b * TA;
        const c = (t) => [Math.sin(t) + 2 * Math.sin(2 * t), Math.cos(t) - 2 * Math.cos(2 * t), -Math.sin(3 * t)];
        const p = c(s), q = c(s + 0.01);
        const tx = q[0] - p[0], ty = q[1] - p[1], tz = q[2] - p[2], tl = Math.hypot(tx, ty, tz);
        // a frame around the tangent: n = t x z-axis, bi = t x n
        let nx = ty, ny = -tx, nz = 0; const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
        const bx = (ty * nz - tz * ny) / tl, by = (tz * nx - tx * nz) / tl, bz = (tx * ny - ty * nx) / tl;
        const r = 0.55, k = 0.27;
        return [k * (p[0] + r * (Math.cos(al) * nx + Math.sin(al) * bx)), k * (p[1] + r * (Math.cos(al) * ny + Math.sin(al) * by)), k * (p[2] + r * (Math.cos(al) * nz + Math.sin(al) * bz))];
      },
      (a, b) => { // vase: a column whose radius swells and pinches
        const th = a * TA, y = b * 2 - 1, r = 0.28 + 0.42 * Math.pow(Math.sin((b * 1.3 + 0.1) * Math.PI), 2);
        return [r * Math.cos(th), y * 0.95, r * Math.sin(th)];
      },
      (a, b) => { // rounded cube (superquadric)
        const th = a * TA - Math.PI, ph = b * Math.PI - Math.PI / 2, e = 0.35;
        const sp = (x, p) => Math.sign(x) * Math.pow(Math.abs(x), p);
        const s = 0.68;
        return [s * sp(Math.cos(ph), e) * sp(Math.cos(th), e), s * sp(Math.sin(ph), e), s * sp(Math.cos(ph), e) * sp(Math.sin(th), e)];
      },
      (a, b) => { // teardrop: a round bulb narrowing to a point at the top
        const th = a * TA, ph = b * Math.PI, r = Math.sin(ph) * (0.35 + 0.65 * (1 + Math.cos(ph)) / 2);
        return [r * Math.cos(th), -Math.cos(ph) * 1.1, r * Math.sin(th)];
      },
    ];

    // Positions and normals for each shape, sampled once.
    function sample(f) {
      const P = new Float32Array(NP * 3), N = new Float32Array(NP * 3), e = 1e-3;
      for (let j = 0; j < NV; j++) {
        const b = 0.02 + 0.96 * j / (NV - 1);
        for (let i = 0; i < NU; i++) {
          const a = i / NU, k = (j * NU + i) * 3;
          const p = f(a, b), pa = f(a + e, b), pb = f(a, Math.min(1, b + e));
          const ux = pa[0] - p[0], uy = pa[1] - p[1], uz = pa[2] - p[2];
          const vx = pb[0] - p[0], vy = pb[1] - p[1], vz = pb[2] - p[2];
          let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
          let l = Math.hypot(nx, ny, nz);
          if (l < 1e-9) { nx = p[0]; ny = p[1]; nz = p[2]; l = Math.hypot(nx, ny, nz) || 1; }
          // point the normal outward from the centre
          if (nx * p[0] + ny * p[1] + nz * p[2] < 0) l = -l;
          P[k] = p[0]; P[k + 1] = p[1]; P[k + 2] = p[2];
          N[k] = nx / l; N[k + 1] = ny / l; N[k + 2] = nz / l;
        }
      }
      // the same size for every shape: the farthest point at 0.95
      let far = 0;
      for (let k = 0; k < NP * 3; k += 3) far = Math.max(far, Math.hypot(P[k], P[k + 1], P[k + 2]));
      for (let k = 0; k < NP * 3; k++) P[k] *= 0.95 / far;
      return { P, N };
    }
    let cache = null;

    return {
      name: 'Morph',
      fade: 0.42,
      init() {
        if (!cache) cache = shapes.map(sample);
        this.from = 0; this.to = 0; this.mix = 1; this.mixDur = 3;
        this.order = shapes.map((_, i) => i);
        this.sinceMorph = 0;
        this.X = new Float32Array(NP); this.Y = new Float32Array(NP); this.Z = new Float32Array(NP);
        this.ringMax = new Float32Array(NV).fill(0.2);
        this.ringE = new Float32Array(NV);
        this.yaw = 0; this.tilt = 0.35; this.twist = 0; this.twistV = 0;
        this.swell = 0; this.burst = 0; this.flash = 0;
        this.ripples = [];
        this.sparks = [];
        this.hue = 0; this.hueTarget = 0;
        this.seenBeat = -1; this.seenSnare = -1; this.seenHat = -1; this.seenSection = -1; this.dropArmed = true;
        this.wob = 0; this.wobK = 3;
      },
      morph(dur) {
        let next = this.to;
        while (next === this.to) next = (Math.random() * shapes.length) | 0;
        this.from = this.to; this.to = next;
        this.mix = 0; this.mixDur = dur; this.sinceMorph = 0;
      },
      draw(g, S) {
        const { w, h, u, A, P, dt } = S;
        const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
        const loud = num(A.loud, A.level || 0), loudSlow = num(A.loudSlow, loud);
        const energy = Math.max(loudSlow, loud * 0.85);

        // ---- events ----
        const beatCount = num(A.beatCount, 0);
        if (this.seenBeat >= 0 && beatCount !== this.seenBeat) {
          const strong = num(A.downbeat, 0) > 0.5;
          this.ripples.push({ age: 0, amp: (strong ? 0.2 : 0.11) * (0.4 + 0.6 * energy) });
          if (this.ripples.length > 4) this.ripples.shift();
        }
        this.seenBeat = beatCount;
        const snares = num(A.snareCount, 0);
        if (this.seenSnare >= 0 && snares !== this.seenSnare) this.twistV += (Math.random() < 0.5 ? -1 : 1) * (1.2 + 1.5 * energy);
        this.seenSnare = snares;
        const hats = num(A.hatCount, 0);
        if (this.seenHat >= 0 && hats !== this.seenHat) {
          for (let k = 0; k < 5; k++) this.sparks.push({ i: (Math.random() * NP) | 0, life: 1 });
          if (this.sparks.length > 40) this.sparks.splice(0, this.sparks.length - 40);
        }
        this.seenHat = hats;
        const section = num(A.section, 0);
        if (this.seenSection >= 0 && section !== this.seenSection) {
          this.morph(2.8);
          this.hueTarget += 0.25 + Math.random() * 0.25;
        }
        this.seenSection = section;
        const drop = num(A.drop, 0);
        if (drop > 0.95 && this.dropArmed) {
          this.dropArmed = false;
          this.morph(1.1);
          this.burst = 1; this.flash = 1; this.twistV += 3;
          this.hueTarget += 0.4;
        } else if (drop < 0.5) this.dropArmed = true;
        // keep moving through long passages with no section change
        this.sinceMorph += dt;
        if (this.mix >= 1 && this.sinceMorph > 28) this.morph(4);

        // ---- smooth state ----
        this.mix = Math.min(1, this.mix + dt / this.mixDur);
        const m = smooth(0, 1, this.mix);
        this.yaw += dt * (0.12 + 0.55 * energy + 0.8 * this.burst);
        this.tilt = 0.32 + 0.18 * Math.sin(S.t * 0.13);
        this.twist += this.twistV * dt;
        this.twistV *= Math.exp(-dt * 2.5);
        this.twist *= Math.exp(-dt * 0.8);
        this.swell += (num(A.kick, A.beat || 0) - this.swell) * Math.min(1, dt * 18);
        this.burst *= Math.exp(-dt * 1.6);
        this.flash *= Math.exp(-dt * 3);
        this.hue += (this.hueTarget - this.hue) * Math.min(1, dt * 0.8);
        const voice = num(A.voice, 0), pitch = num(A.pitch, 0.4);
        this.wob += (voice - this.wob) * Math.min(1, dt * 3);
        this.wobK += (2 + Math.round(pitch * 5) - this.wobK) * Math.min(1, dt * 1.5);
        for (const r of this.ripples) r.age += dt;
        while (this.ripples.length && this.ripples[0].age > 1.4) this.ripples.shift();

        // each ring's band level, against that ring's own recent peak, so quiet ranges
        // (such as the top of a piano) still move
        for (let j = 0; j < NV; j++) {
          const e = A.sample(A.bands, j / (NV - 1));
          this.ringMax[j] = Math.max(e, this.ringMax[j] - dt * 0.08, 0.12);
          const v = e / this.ringMax[j];
          this.ringE[j] += (v * v - this.ringE[j]) * Math.min(1, dt * 14);
        }

        // ---- vertices ----
        const A0 = cache[this.from], B0 = cache[this.to];
        const R = Math.min(w * 0.27, h * 0.3) * (0.82 + 0.14 * energy + 0.06 * this.swell + 0.22 * this.burst);
        const cx = w / 2, cy = h * 0.47, cam = 3.4;
        const cyw = Math.cos(this.yaw), syw = Math.sin(this.yaw), ct = Math.cos(this.tilt), st = Math.sin(this.tilt);
        const react = 0.06 + 0.16 * (0.4 + 0.6 * energy);
        for (let j = 0; j < NV; j++) {
          const b = j / (NV - 1);
          let rip = 0;
          for (const r of this.ripples) {
            const front = 1 - r.age / 1.1, d = (b - front) / 0.09;
            rip += r.amp * Math.exp(-d * d) * (1 - r.age / 1.4);
          }
          const tw = this.twist * (b - 0.5) * 1.6, ctw = Math.cos(tw), stw = Math.sin(tw);
          const ringD = this.ringE[j] * react + rip + this.burst * 0.25;
          for (let i = 0; i < NU; i++) {
            const k = j * NU + i, k3 = k * 3;
            let x = A0.P[k3] + (B0.P[k3] - A0.P[k3]) * m;
            let y = A0.P[k3 + 1] + (B0.P[k3 + 1] - A0.P[k3 + 1]) * m;
            let z = A0.P[k3 + 2] + (B0.P[k3 + 2] - A0.P[k3 + 2]) * m;
            const nx = A0.N[k3] + (B0.N[k3] - A0.N[k3]) * m;
            const ny = A0.N[k3 + 1] + (B0.N[k3 + 1] - A0.N[k3 + 1]) * m;
            const nz = A0.N[k3 + 2] + (B0.N[k3 + 2] - A0.N[k3 + 2]) * m;
            const d = ringD + this.wob * 0.07 * Math.sin((i / NU) * TAU * Math.round(this.wobK) + S.t * 2.2 + b * 4);
            x += nx * d; y += ny * d; z += nz * d;
            // twist around the vertical axis, then spin and tilt
            const x1 = x * ctw - z * stw, z1 = x * stw + z * ctw;
            const x2 = x1 * cyw - z1 * syw, z2 = x1 * syw + z1 * cyw;
            const y3 = y * ct - z2 * st, z3 = y * st + z2 * ct;
            const s = cam / (cam - z3);
            this.X[k] = cx + x2 * R * s; this.Y[k] = cy - y3 * R * s; this.Z[k] = z3;
          }
        }

        // ---- draw ----
        // Few strokes keep this fast on the glasses: the back of the shape, the meridians
        // and the glow are one path each; only the front of each ring has its own color.
        g.globalCompositeOperation = 'lighter';
        g.lineCap = 'butt'; g.lineJoin = 'bevel';
        const X = this.X, Y = this.Y, Z = this.Z;
        const lift = 0.3 + 0.7 * energy + 0.3 * this.flash;
        const col = (q) => P.cyc(q * 0.8 + this.hue);
        // Continuous runs of segments on the requested side become one polyline each.
        const ring = (j, front) => {
          let open = false;
          for (let i = 0; i <= NU; i++) {
            const p = j * NU + (i % NU), q = j * NU + ((i + 1) % NU);
            if (i < NU && (Z[p] + Z[q] >= 0) === front) {
              if (!open) { g.moveTo(X[p], Y[p]); open = true; }
              g.lineTo(X[q], Y[q]);
            } else open = false;
          }
        };
        const meridians = (front) => {
          for (let i = 0; i < NU; i += 2) {
            let open = false;
            for (let j = 0; j < NV - 1; j++) {
              const p = j * NU + i, q = p + NU;
              if ((Z[p] + Z[q] >= 0) === front) {
                if (!open) { g.moveTo(X[p], Y[p]); open = true; }
                g.lineTo(X[q], Y[q]);
              } else open = false;
            }
          }
        };
        let eSum = 0;
        for (let j = 0; j < NV; j++) eSum += this.ringE[j];
        const eAvg = eSum / NV;
        // back
        g.beginPath();
        for (let j = 0; j < NV; j++) ring(j, false);
        meridians(false);
        g.strokeStyle = P.css(col(0.5), 0.12 * lift);
        g.lineWidth = 1 * u;
        g.stroke();
        // front meridians
        g.beginPath();
        meridians(true);
        g.strokeStyle = P.css(col(0.45), 0.28 * lift, 0.1);
        g.stroke();
        // glow behind the front of the rings whose band is active (the widest lines, so
        // they are kept to the ones that matter)
        g.beginPath();
        for (let j = 0; j < NV; j++) if (this.ringE[j] > 0.4) ring(j, true);
        g.strokeStyle = P.css(col(0.5), (0.15 + 0.25 * eAvg) * lift);
        g.lineWidth = 4 * u;
        g.stroke();
        // front rings, each in its band's color and brightness
        g.lineWidth = 1.4 * u;
        for (let j = 0; j < NV; j++) {
          const e = this.ringE[j];
          g.beginPath();
          ring(j, true);
          g.strokeStyle = P.css(col(j / (NV - 1)), (0.45 + 0.55 * e) * lift, 0.15 + 0.4 * e * this.flash);
          g.stroke();
        }

        // sparks from hi-hats
        for (const sp of this.sparks) {
          sp.life -= dt * 3;
          if (sp.life <= 0 || Z[sp.i] < -0.2) continue;
          g.fillStyle = P.css(col((sp.i / NU | 0) / NV), sp.life * 0.9 * lift, 0.6);
          dot(g, X[sp.i], Y[sp.i], (1.5 + 2.5 * sp.life) * u);
        }
        this.sparks = this.sparks.filter((sp) => sp.life > 0);
      },
    };
  })();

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

  AV.SCENES = [Spectrum, Warp, Morph, Fireflies];
})();
