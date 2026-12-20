'use strict';
// Color palettes. Each palette is a 256-entry lookup table indexed by t in 0..1.
// On the glasses black is transparent, so every palette stays bright and saturated.
(function () {
  const AV = (window.AV = window.AV || {});

  function fromStops(stops) {
    const lut = new Array(256);
    for (let i = 0; i < 256; i++) {
      const p = (i / 255) * (stops.length - 1);
      const k = Math.min(stops.length - 2, Math.floor(p)), f = p - k;
      const a = stops[k], b = stops[k + 1];
      lut[i] = [0, 1, 2].map((c) => Math.round(a[c] + (b[c] - a[c]) * f));
    }
    return lut;
  }

  function hslToRgb(h, s, l) {
    const a = s * Math.min(l, 1 - l);
    const f = (n) => {
      const k = (n + h / 30) % 12;
      return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
    };
    return [f(0), f(8), f(4)];
  }

  const rainbow = new Array(256);
  for (let i = 0; i < 256; i++) rainbow[i] = hslToRgb((i / 255) * 300, 1, 0.58);

  const defs = [
    { name: 'Neon', lut: fromStops([[0, 229, 255], [124, 92, 255], [255, 64, 200]]) },
    { name: 'Sunset', lut: fromStops([[255, 200, 70], [255, 100, 90], [190, 70, 220]]) },
    { name: 'Ocean', lut: fromStops([[60, 255, 200], [0, 170, 255], [90, 100, 255]]) },
    { name: 'Lime', lut: fromStops([[220, 255, 90], [60, 230, 120], [0, 210, 220]]) },
    { name: 'Ember', lut: fromStops([[255, 240, 190], [255, 150, 40], [235, 50, 30]]) },
    { name: 'Rainbow', lut: rainbow },
    { name: 'Ice', lut: fromStops([[255, 255, 255], [180, 220, 255], [120, 170, 255]]) },
  ];

  class Palette {
    constructor(def) { this.name = def.name; this.lut = def.lut; }
    rgb(t) {
      const i = t <= 0 ? 0 : t >= 1 ? 255 : (t * 255) | 0;
      return this.lut[i];
    }
    // css color at t with alpha a, optionally mixed toward white by w (0..1)
    css(t, a, w) {
      const c = this.rgb(t);
      let r = c[0], g = c[1], b = c[2];
      if (w) { r += (255 - r) * w; g += (255 - g) * w; b += (255 - b) * w; }
      return 'rgba(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ',' + (a < 0 ? 0 : a > 1 ? 1 : a).toFixed(3) + ')';
    }
    // t wrapped back and forth, for colors that drift over time
    cyc(t) { const x = ((t % 1) + 1) % 1; return 1 - Math.abs(2 * x - 1); }
  }

  AV.PALETTES = defs.map((d) => new Palette(d));
})();
