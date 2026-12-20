'use strict';
// Audio sources and the analyzer that turns raw spectrum/waveform bytes into
// the values the scenes draw from.
//
// Every source exposes the same raw frame:
//   freq: Uint8Array(512)  spectrum, dB mapped to 0..255 (like AnalyserNode.getByteFrequencyData)
//   wave: Uint8Array(512)  waveform, 128 = silence
(function () {
  const AV = (window.AV = window.AV || {});
  const BINS = 512;
  AV.BINS = BINS;

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);

  // Android shell: AndroidAudio.frame() returns 1024 bytes as base64,
  // 512 spectrum bytes followed by 512 waveform bytes.
  class NativeSource {
    constructor(bridge) {
      this.bridge = bridge;
      this.freq = new Uint8Array(BINS);
      this.wave = new Uint8Array(BINS).fill(128);
    }
    read() {
      let s = '';
      try { s = this.bridge.frame(); } catch (e) { return; }
      if (!s) return;
      const bin = atob(s);
      if (bin.length < BINS * 2) return;
      for (let i = 0; i < BINS; i++) {
        this.freq[i] = bin.charCodeAt(i);
        this.wave[i] = bin.charCodeAt(BINS + i);
      }
    }
    status() {
      try { return JSON.parse(this.bridge.status()); } catch (e) { return null; }
    }
    stop() {}
  }

  // Browser preview: microphone through Web Audio.
  class MicSource {
    constructor() {
      this.freq = new Uint8Array(BINS);
      this.wave = new Uint8Array(BINS).fill(128);
      this.td = new Uint8Array(1024);
      this.err = null;
      this.ready = false;
      this.start();
    }
    async start() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        });
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === 'suspended') ctx.resume();
        const an = ctx.createAnalyser();
        an.fftSize = 1024;
        an.smoothingTimeConstant = 0;
        an.minDecibels = -100;
        an.maxDecibels = -30;
        ctx.createMediaStreamSource(stream).connect(an);
        this.ctx = ctx; this.an = an; this.stream = stream; this.ready = true;
      } catch (e) {
        this.err = 'Microphone is not available (' + (e.name || 'error') + ').';
      }
    }
    read() {
      if (!this.ready) return;
      this.an.getByteFrequencyData(this.freq);
      this.an.getByteTimeDomainData(this.td);
      for (let i = 0; i < BINS; i++) this.wave[i] = this.td[i];
    }
    status() {
      return this.err ? { state: 'error', message: this.err } : { state: this.ready ? 'ok' : 'starting' };
    }
    stop() {
      if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
      if (this.ctx) this.ctx.close();
    }
  }

  // Browser preview: a synthetic 118 BPM groove, so scenes can be checked without audio.
  const gauss = (f, mu, sigma) => { const d = (f - mu) / sigma; return Math.exp(-0.5 * d * d); };
  const BIN_HZ = 44100 / 1024;
  function harmonics(f, f0, n, decay) {
    let s = 0, a = 1;
    for (let k = 1; k <= n; k++) { s += a * gauss(f, f0 * k, Math.max(BIN_HZ * 0.8, f0 * k * 0.025)); a *= decay; }
    return s;
  }
  const band = (f, lo, hi) => (f < lo ? Math.pow(f / lo, 4) : f > hi ? Math.pow(hi / f, 4) : 1);

  class DemoSource {
    constructor() {
      this.freq = new Uint8Array(BINS);
      this.wave = new Uint8Array(BINS).fill(128);
      this.t0 = performance.now();
      this.floor = new Float32Array(BINS).map(() => 0.5 + Math.random());
    }
    read() {
      const t = (performance.now() - this.t0) / 1000;
      const beat = (t * 118) / 60, bp = beat % 1, bar = Math.floor(beat / 4);
      const kick = Math.exp(-bp * 7);
      const eighth = (beat * 2) % 1, step = Math.floor(beat * 2) % 8;
      const snare = Math.floor(beat) % 2 === 1 ? Math.exp(-bp * 9) : 0;
      const hat = Math.exp(-eighth * 14) * (step % 2 ? 1 : 0.5);
      const root = [55, 43.65, 49, 65.41][bar % 4];
      const swell = 0.5 + 0.5 * Math.sin(t * 0.21);
      for (let i = 0; i < BINS; i++) {
        const f = (i + 0.5) * BIN_HZ;
        let e = kick * gauss(f, 58, 28);
        e += 0.45 * (0.3 + 0.7 * Math.exp(-eighth * 3)) * harmonics(f, root, 6, 0.6);
        e += (0.2 + 0.25 * swell) * harmonics(f, root * 4, 6, 0.75) * (0.6 + 0.4 * Math.sin(t * 1.3 + i * 0.02));
        e += (0.15 + 0.2 * swell) * harmonics(f, root * 6, 5, 0.8);
        e += snare * 0.3 * band(f, 180, 7000);
        e += hat * 0.16 * band(f, 6000, 16000);
        e += 0.004 * this.floor[i];
        const db = 20 * Math.log10(e * (0.85 + 0.3 * Math.random()) + 1e-6);
        this.freq[i] = clamp255(((db + 70) / 70) * 255);
      }
      for (let i = 0; i < BINS; i++) {
        const tt = t + i / 44100;
        const s =
          0.5 * kick * Math.sin(2 * Math.PI * 55 * tt * (1 + kick)) +
          0.35 * Math.sin(2 * Math.PI * root * 2 * tt) +
          0.15 * swell * Math.sin(2 * Math.PI * root * 8 * tt) +
          (0.12 * hat + 0.15 * snare) * (Math.random() * 2 - 1);
        this.wave[i] = clamp255(128 + s * 100);
      }
    }
    status() { return { state: 'ok' }; }
    stop() {}
  }

  // Turns raw bytes into smoothed log-spaced bands, energies, beats and a normalized waveform.
  class Analyzer {
    constructor(nBands = 64, sampleRate = 44100) {
      this.n = nBands;
      this.raw = new Float32Array(nBands);
      this.norm = new Float32Array(nBands);
      this.bands = new Float32Array(nBands);
      this.peaks = new Float32Array(nBands);
      this.centers = new Float32Array(nBands);
      this.wave = new Float32Array(BINS);
      this.edges = [];
      const binHz = sampleRate / 1024, fLo = 35, fHi = 16000;
      for (let i = 0; i < nBands; i++) {
        const a = fLo * Math.pow(fHi / fLo, i / nBands);
        const b = fLo * Math.pow(fHi / fLo, (i + 1) / nBands);
        this.edges.push([a / binHz, b / binHz]);
        this.centers[i] = Math.sqrt(a * b);
      }
      this.ceil = 0.5;
      this.wavePeak = 0.1;
      this.bass = this.mid = this.treble = this.level = this.energy = 0;
      this.centroid = 0.3;
      this.beat = 0; this.beatCount = 0; this.lastBeat = -1;
      this.bassAvg = 0; this.bassVar = 0;
      this.silentTime = 0;
      this.time = 0;
      this.setMode('full');
    }

    // Which bands count as bass and carry the beat. 'full' suits a direct capture of the
    // music. 'mic' suits a microphone near small speakers (such as glasses), which give
    // almost nothing below about 150 Hz: bass and beats are then read from 150-450 Hz.
    setMode(mode) {
      this.mode = mode;
      this.ranges = mode === 'mic'
        ? { lo: 150, bassHi: 400, beatHi: 450 }
        : { lo: 0, bassHi: 250, beatHi: 160 };
      // How much each band is judged against its own recent range rather than the
      // loudest band (see update). A microphone hears the speakers' and room's fixed
      // coloring on top of the music, which this removes.
      this.contrast = mode === 'mic' ? 0.6 : 0;
      this.prevRaw = null;
      this.bandLo = null;
      this.bassAvg = 0; this.bassVar = 0; this.fluxAcc = 0;
    }

    update(src, dt, sens) {
      this.time += dt;
      const f = src.freq, n = this.n;
      let mx = 0, fsum = 0, wdev = 0;
      for (let k = 0; k < BINS; k++) {
        fsum += f[k];
        const d = Math.abs(src.wave[k] - 128);
        if (d > wdev) wdev = d;
      }
      const silent = fsum / BINS < 2 && wdev < 3;
      this.silentTime = silent ? this.silentTime + dt : 0;

      for (let i = 0; i < n; i++) {
        const [a, b] = this.edges[i];
        let v;
        if (b - a < 1.5) {
          const x = (a + b) / 2, k = Math.floor(x), fr = x - k;
          v = (f[k] * (1 - fr) + f[Math.min(BINS - 1, k + 1)] * fr) / 255;
        } else {
          v = 0;
          const i1 = Math.min(BINS - 1, Math.ceil(b));
          for (let k = Math.floor(a); k <= i1; k++) if (f[k] > v) v = f[k];
          v /= 255;
        }
        v += 0.035 * Math.log2(this.centers[i] / 500); // lift the quieter highs a little
        this.raw[i] = v;
        if (v > mx) mx = v;
      }

      // Automatic gain: the loudest band sets a ceiling that falls slowly,
      // with a little headroom so bars do not sit at the top.
      this.ceil = Math.max(mx, this.ceil - dt * 0.04, 0.25);
      const range = 0.48 / sens, floor = this.ceil + 0.05 - range;

      // Per-band contrast: each band keeps a low mark (follows drops quickly, rises over
      // several seconds) and a high mark (follows rises quickly, falls over a few seconds),
      // and is read as its position between them. A band lights up when something new
      // happens in it, such as a voice or a note, rather than for being loud all the time.
      const ct = this.contrast;
      if (ct > 0) {
        if (!this.bandLo) { this.bandLo = new Float32Array(this.raw); this.bandHi = new Float32Array(this.raw); }
        const loDown = 1 - Math.exp(-dt / 0.25), loUp = 1 - Math.exp(-dt / 10);
        const hiUp = 1 - Math.exp(-dt / 0.05), hiDown = 1 - Math.exp(-dt / 3);
        const minSpan = 0.1 / sens;
        for (let i = 0; i < n; i++) {
          const r = this.raw[i];
          let lo = this.bandLo[i], hi = this.bandHi[i];
          lo += (r - lo) * (r < lo ? loDown : loUp);
          hi += (r - hi) * (r > hi ? hiUp : hiDown);
          if (hi < lo + minSpan) hi = lo + minSpan;
          this.bandLo[i] = lo; this.bandHi[i] = hi;
        }
      }
      const att = 1 - Math.exp(-dt / 0.035), rel = 1 - Math.exp(-dt / 0.22);
      const R = this.ranges;
      let bass = 0, nb = 0, mid = 0, nm = 0, tre = 0, nt = 0, sum = 0, csum = 0, bassRaw = 0;
      for (let i = 0; i < n; i++) {
        let v = silent ? 0 : clamp01((this.raw[i] - floor) / range);
        if (ct > 0 && !silent) {
          const local = clamp01((this.raw[i] - this.bandLo[i]) / (this.bandHi[i] - this.bandLo[i]));
          v = ct * local * (0.4 + 0.6 * v) + (1 - ct) * v;
          v = Math.pow(v, 1.6);
        } else {
          v = Math.pow(v, 1.3);
        }
        this.norm[i] = v;
        let s = this.bands[i];
        s += (v - s) * (v > s ? att : rel);
        this.bands[i] = s;
        this.peaks[i] = Math.max(s, this.peaks[i] - dt * 0.35);
        const c = this.centers[i];
        if (c < R.bassHi) {
          if (c >= R.lo) { bass += s; nb++; }
          if (c >= R.lo && c < R.beatHi) bassRaw += v;
        } else if (c < 2500) { mid += s; nm++; }
        else { tre += s; nt++; }
        sum += s; csum += s * i;
      }
      this.bass = bass / Math.max(1, nb); this.mid = mid / nm; this.treble = tre / nt;
      this.level = sum / n;
      if (sum > 0.01) this.centroid += (csum / sum / (n - 1) - this.centroid) * (1 - Math.exp(-dt / 0.4));
      this.energy += (this.level - this.energy) * (1 - Math.exp(-dt / 1.5));

      // Beats: spectral flux in the low bands (how much they rose since the last frame),
      // compared with its recent average. Two measures are taken and the larger is used:
      //  - absolute: the low bands' own rise;
      //  - relative: the rise against the mean of all bands, so a gain change that moves the
      //    whole spectrum (Android's normalized Visualizer, microphone AGC) cancels out.
      // The relative one misses kicks that land with a snare (which lifts the mean); the
      // absolute one misses kicks when every capture is rescaled to full scale.
      // Rises are spread over a few frames, so the flux is summed over about 50 ms.
      let meanRaw = 0;
      for (let i = 0; i < n; i++) meanRaw += this.raw[i];
      meanRaw /= n;
      if (!this.prevRaw) { this.prevRaw = new Float32Array(this.raw); this.prevMean = meanRaw; }
      let fluxAbs = 0, fluxRel = 0, nLow = 0;
      for (let i = 0; i < n; i++) {
        const c = this.centers[i];
        if (c >= R.beatHi) break;
        if (c < R.lo) continue;
        nLow++;
        const dAbs = this.raw[i] - this.prevRaw[i];
        const dRel = dAbs - (meanRaw - this.prevMean);
        if (dAbs > 0) fluxAbs += dAbs;
        if (dRel > 0) fluxRel += dRel;
      }
      this.prevRaw.set(this.raw);
      this.prevMean = meanRaw;
      let flux = Math.max(fluxAbs, fluxRel);
      flux /= Math.max(1, nLow);
      this.fluxAcc = (this.fluxAcc || 0) * Math.exp(-dt / 0.05) + flux;
      const fx = this.fluxAcc;
      const k = 1 - Math.exp(-dt / 0.8), diff = fx - this.bassAvg;
      this.bassAvg += diff * k;
      this.bassVar += (diff * diff - this.bassVar) * k;
      const lowLevel = bassRaw / Math.max(1, nLow);
      if (!silent && diff > Math.max(0.04, 2.2 * Math.sqrt(this.bassVar)) && lowLevel > 0.2 && this.time - this.lastBeat > 0.28) {
        this.beat = 1; this.beatCount++; this.lastBeat = this.time;
      } else {
        this.beat *= Math.exp(-dt / 0.16);
      }

      // Waveform, scaled so its recent peak sits near 0.85.
      let pk = 0;
      for (let i = 0; i < BINS; i++) {
        const w = (src.wave[i] - 128) / 128;
        this.wave[i] = w;
        if (Math.abs(w) > pk) pk = Math.abs(w);
      }
      this.wavePeak = Math.max(pk, this.wavePeak - dt * 0.15, 0.02);
      const g = Math.min(8, 0.85 / this.wavePeak);
      for (let i = 0; i < BINS; i++) this.wave[i] *= g;
    }

    // Band value at position x in 0..1, linearly interpolated.
    sample(arr, x) {
      const p = clamp01(x) * (this.n - 1), i = Math.floor(p), fr = p - i;
      return arr[i] * (1 - fr) + arr[Math.min(this.n - 1, i + 1)] * fr;
    }
  }

  AV.NativeSource = NativeSource;
  AV.MicSource = MicSource;
  AV.DemoSource = DemoSource;
  AV.Analyzer = Analyzer;
})();
