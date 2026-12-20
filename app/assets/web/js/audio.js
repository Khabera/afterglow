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
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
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
      this.binHz = binHz;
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
      this.silentTime = 0;
      this.time = 0;
      this.setMode('full');
    }

    // Which bands count as bass and carry the beat. 'full' suits a direct capture of the
    // music, and 'music' the app's own player (a wider dB range in each frame). 'mic' suits a microphone near small speakers (such as glasses), which give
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
      this.bandLo = null;
      this.resetFeatures();
    }

    // ---- musical features ----
    // Computed once per new frame from the raw spectrum (see features()):
    //   loud      0..1 loudness against the song's recent loud parts (about 18 dB of range)
    //   loudSlow  the same over about 3 s
    //   kick, snare, hat   0..1 envelopes that jump on a hit in that range and decay;
    //                      kickCount, snareCount, hatCount count the hits
    //   beat      jumps to the beat's strength on each beat, then decays; beatCount counts
    //             beats. Beats follow the tempo once one is found (tempo, conf), otherwise
    //             they come from kicks. beatIndex counts beats and downbeat is 1 on the
    //             strongest beat of each group of four.
    //   voice     0..1 presence of a melody line (a voice or a lead instrument): strong
    //             harmonic peaks between 250 Hz and 3.5 kHz; pitch 0..1 is its rough height
    //   section   counts changes in the overall sound; sectionChange jumps to 1 on each and
    //             decays; drop jumps to 1 when the new section is clearly louder
    resetFeatures() {
      const bin = (hz) => Math.max(2, Math.min(BINS - 3, Math.round(hz / this.binHz)));
      const R = this.ranges;
      this.F = {
        lowA: bin(Math.max(40, R.lo)), lowB: bin(R.mode === 'mic' ? 450 : Math.max(160, R.beatHi)),
        snA: bin(1500), snB: bin(5000), hatA: bin(6000), hatB: bin(14000),
        allA: bin(Math.max(60, R.lo)), allB: bin(12000), vA: bin(250), vB: bin(3500),
        pA: bin(150), pB: bin(1000),
      };
      this.F.lowB = bin(this.mode === 'mic' ? 450 : 160);
      const mk = () => ({ m: 0, v: 0, last: -9, env: 0, count: 0 });
      this.dKick = mk(); this.dSnare = mk(); this.dHat = mk();
      this.kick = this.snare = this.hat = 0;
      this.kickCount = this.snareCount = this.hatCount = 0;
      this.prevF = null; this.lastCk = -1; this.lastFeat = this.time;
      this.E = new Float32Array(400); this.Etmp = new Float32Array(400); this.acf = new Float32Array(90);
      this.slot = Math.floor(this.time * 50); this.slots = 0; this.lastTempo = this.time;
      this.locked = false; this.lastBeat = -9;
      this.period = 0; this.cand = 0; this.candN = 0; this.tempo = 0; this.conf = 0; this.nextBeat = 0;
      this.beatIndex = 0; this.downbeat = 0; this.barAcc = new Float32Array(4);
      this.Lf = null; this.Lpeak = 0; this.loud = 0; this.loudSlow = 0;
      this.vRaw = 0; this.vLo = 0; this.vHi = 0.3; this.voice = 0; this.pitch = 0.4;
      this.cS = null; this.cL = null; this.dM = 0; this.dV = 0;
      this.section = 0; this.sectionChange = 0; this.drop = 0; this.lastSection = this.time;
    }

    onsetDetect(o, x, fdt, minDb, k, gap) {
      const a = 1 - Math.exp(-fdt / 1.2);
      const d = x - o.m, thr = Math.max(minDb, k * Math.sqrt(o.v));
      let hit = 0;
      if (d > thr && this.time - o.last > gap) {
        hit = clamp01(0.35 + 0.65 * (d - thr) / (thr * 1.5));
        o.last = this.time; o.count++;
        o.env = Math.max(o.env, hit);
      }
      o.m += d * a;
      o.v += (d * d - o.v) * a;
      return hit;
    }

    features(f, fdt, silent) {
      const D = this.mode === 'mic' ? 100 : this.mode === 'music' ? 80 : 60;
      if (this.powD !== D) {
        this.powD = D; this.pow = new Float32Array(256);
        for (let i = 0; i < 256; i++) this.pow[i] = Math.pow(10, ((i / 255) * D) / 10);
      }
      const P = this.pow, F = this.F, dB = D / 255;
      if (!this.prevF) this.prevF = new Uint8Array(f);
      const prev = this.prevF;
      const flux = (a, b) => {
        let s = 0;
        for (let k = a; k <= b; k++) { const d = f[k] - prev[k]; if (d > 0) s += d; }
        return (s * dB) / (b - a + 1);
      };
      const fl = flux(F.lowA, F.lowB), fsn = flux(F.snA, F.snB), fh = flux(F.hatA, F.hatB), fb = flux(F.allA, F.allB);

      // loudness
      let tot = 0;
      for (let k = F.allA; k <= F.allB; k++) tot += P[f[k]];
      const L = 10 * Math.log10(tot + 1e-9);
      if (this.Lf === null) { this.Lf = L; this.Lpeak = L; }
      this.Lf += (L - this.Lf) * (1 - Math.exp(-fdt / (L > this.Lf ? 0.12 : 0.45)));
      if (this.Lf > this.Lpeak) this.Lpeak += (this.Lf - this.Lpeak) * (1 - Math.exp(-fdt / 0.3));
      else this.Lpeak -= fdt * 0.25;
      this.loud = silent ? 0 : clamp01(1 + (this.Lf - this.Lpeak) / 18);
      this.loudSlow += (this.loud - this.loudSlow) * (1 - Math.exp(-fdt / 3));

      // hits in three ranges
      if (!silent) {
        const lowGate = this.loud > 0.15;
        let hk = this.onsetDetect(this.dKick, fl, fdt, 1.2, 1.6, 0.18);
        let hs = this.onsetDetect(this.dSnare, fsn, fdt, 1.0, 1.8, 0.14);
        // a broadband hit trips both detectors: keep the range where it stands out more
        if (hk && hs) { if (hk >= hs) hs = 0; else hk = 0; }
        if (hk && lowGate) { this.kickCount++; this.kick = Math.max(this.kick, hk * (0.5 + 0.5 * this.loud)); }
        if (hs && lowGate) { this.snareCount++; this.snare = Math.max(this.snare, hs * (0.5 + 0.5 * this.loud)); }
        const hh = this.onsetDetect(this.dHat, fh, fdt, 1.0, 1.8, 0.07);
        if (hh && lowGate) { this.hatCount++; this.hat = Math.max(this.hat, hh * (0.5 + 0.5 * this.loud)); }
        // with no tempo, beats come from kicks
        if (hk && lowGate && !this.locked) this.fireBeat(hk);
      }

      // onset envelope for the tempo, 50 slots a second, 8 s kept
      const cur = Math.floor(this.time * 50);
      while (this.slot < cur) { this.slot++; this.slots++; this.E[this.slot % 400] = 0; }
      this.E[cur % 400] += silent ? 0 : fl + 0.6 * fb + 0.4 * fsn;
      if (this.time - this.lastTempo > 0.25 && this.slots > 150) { this.lastTempo = this.time; this.estimateTempo(); }

      // melody: strong harmonic peaks in the voice range
      const pk = 6 / dB;
      let tonal = 0, totV = 0;
      for (let k = F.vA; k <= F.vB; k++) {
        const p = P[f[k]];
        totV += p;
        if (f[k] >= f[k - 1] && f[k] > f[k + 1] && f[k] - Math.min(f[k - 2], f[k + 2]) > pk) tonal += p;
      }
      const ratio = tonal / (totV + 1e-9), Ev = 10 * Math.log10(tonal + 1e-9);
      const vr = silent ? 0 : clamp01(ratio * 1.6) * clamp01(1 + (Ev - this.Lpeak) / 22);
      this.vRaw += (vr - this.vRaw) * (1 - Math.exp(-fdt / 0.15));
      this.vLo += (this.vRaw - this.vLo) * (1 - Math.exp(-fdt / (this.vRaw < this.vLo ? 0.6 : 10)));
      this.vHi += (this.vRaw - this.vHi) * (1 - Math.exp(-fdt / (this.vRaw > this.vHi ? 0.15 : 8)));
      this.voice = clamp01((this.vRaw - this.vLo) / Math.max(this.vHi - this.vLo, 0.12));
      if (this.voice > 0.3) {
        let best = 0, bk = F.pA;
        for (let k = F.pA; k <= F.pB; k++) {
          const s = f[k] + 0.8 * f[Math.min(BINS - 1, 2 * k)] + 0.6 * f[Math.min(BINS - 1, 3 * k)] + 0.4 * f[Math.min(BINS - 1, 4 * k)];
          if (s > best) { best = s; bk = k; }
        }
        const pr = clamp01(Math.log2(bk / F.pA) / Math.log2(F.pB / F.pA));
        this.pitch += (pr - this.pitch) * (1 - Math.exp(-fdt / 0.2));
      }

      // sections: compare the sound over the last second with the last 12 s, and the
      // loudness over the last second with the last 10 s
      const NB = 12;
      if (!this.cS) { this.cS = new Float32Array(NB); this.cL = new Float32Array(NB); this.cInit = false; this.lS = this.loud; this.lL = this.loud; }
      const since = this.time - this.lastSection, settling = since < 4;
      const lo = F.allA, hi = F.allB, aS = 1 - Math.exp(-fdt / 1), aL = 1 - Math.exp(-fdt / (settling ? 1.5 : 12));
      let d = 0;
      for (let j = 0; j < NB; j++) {
        const a = Math.round(lo * Math.pow(hi / lo, j / NB)), b = Math.max(a, Math.round(lo * Math.pow(hi / lo, (j + 1) / NB)) - 1);
        let e = 0;
        for (let k = a; k <= b; k++) e += P[f[k]];
        e = 10 * Math.log10(e / (b - a + 1) + 1e-9);
        if (!this.cInit) { this.cS[j] = e; this.cL[j] = e; }
        this.cS[j] += (e - this.cS[j]) * aS;
        this.cL[j] += (e - this.cL[j]) * aL;
        d += Math.abs(this.cS[j] - this.cL[j]);
      }
      this.cInit = true;
      d /= NB;
      this.lS += (this.loud - this.lS) * (1 - Math.exp(-fdt / 0.8));
      this.lL += (this.loud - this.lL) * (1 - Math.exp(-fdt / (settling ? 1.5 : 10)));
      const thr = Math.max(3, this.dM + 2.5 * Math.sqrt(this.dV));
      const loudJump = this.lS - this.lL;
      // a drop: the loudness jumps up at a section change or within 2 s of one
      if (!this.dropDone && since < 2 && this.lS - this.lRef > 0.25) { this.drop = 1; this.dropDone = true; }
      if (!silent && this.time > 6 && ((since > 8 && d > thr) || (since > 2 && Math.abs(loudJump) > 0.25))) {
        this.section++; this.sectionChange = 1; this.lastSection = this.time;
        this.dropDone = false; this.lRef = this.lL;
        if (loudJump > 0.25) { this.drop = 1; this.dropDone = true; }
      } else if (!settling) {
        const dc = Math.min(d, this.dM + 2 * Math.sqrt(this.dV) + 0.5), dd = dc - this.dM, ka = 1 - Math.exp(-fdt / 20);
        this.dM += dd * ka; this.dV += (dd * dd - this.dV) * ka;
      }
      prev.set(f);
    }

    estimateTempo() {
      const N = 400, E = this.E, cur = this.slot, len = Math.min(N, this.slots);
      const x = this.Etmp;
      let mean = 0;
      for (let i = 0; i < len; i++) { x[i] = E[(cur - len + 1 + i + N * 4) % N]; mean += x[i]; }
      mean /= len;
      let a0 = 0;
      for (let i = 0; i < len; i++) { x[i] -= mean; a0 += x[i] * x[i]; }
      a0 /= len;
      if (a0 < 1e-6) { this.conf *= 0.8; return; }
      const acf = this.acf;
      for (let lag = 12; lag <= 88; lag++) {
        let s = 0;
        for (let i = lag; i < len; i++) s += x[i] * x[i - lag];
        acf[lag] = s / (len - lag);
      }
      // 70-200 BPM, favoring the middle and lags whose double also lines up
      let best = -1, bl = 0;
      for (let lag = 15; lag <= 43; lag++) {
        if (acf[lag] < acf[lag - 1] || acf[lag] < acf[lag + 1]) continue;
        const bpm = 3000 / lag, w = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 115) / 0.6, 2));
        const sc = (acf[lag] + 0.5 * Math.max(0, acf[lag * 2])) * w;
        if (sc > best) { best = sc; bl = lag; }
      }
      if (!bl) { this.conf *= 0.85; return; }
      const y0 = acf[bl - 1], y1 = acf[bl], y2 = acf[bl + 1], den = y0 - 2 * y1 + y2;
      const lagF = bl + (den < 0 ? clamp(0.5 * (y0 - y2) / den, -0.5, 0.5) : 0);
      const Pn = lagF / 50, confN = clamp01(y1 / a0);
      if (!this.period || Math.abs(Pn - this.period) / this.period < 0.06) {
        this.period = this.period ? this.period + (Pn - this.period) * 0.25 : Pn;
        this.cand = 0;
      } else if (this.cand && Math.abs(Pn - this.cand) / this.cand < 0.06) {
        if (++this.candN >= 3) { this.period = Pn; this.cand = 0; }
      } else { this.cand = Pn; this.candN = 1; }
      this.conf += (confN - this.conf) * 0.3;
      this.tempo = 60 / this.period;
      // follow the tempo once it is clear, and let go only when it is clearly lost
      if (this.conf > 0.2) this.locked = true;
      else if (this.conf < 0.1) this.locked = false;

      // phase: where beats line up with onsets over the last four periods
      const Ps = this.period * 50;
      let bph = 0, bs = -1e9;
      for (let ph = 0; ph < Ps; ph += 0.5) {
        let s = 0;
        for (let k = 0; k < 4; k++) {
          const pos = ph + k * Ps;
          if (pos >= len - 2) break;
          const i0 = Math.floor(pos), fr = pos - i0;
          s += (x[len - 1 - i0] * (1 - fr) + x[len - 2 - i0] * fr) * (1 - 0.15 * k);
        }
        if (s > bs) { bs = s; bph = ph; }
      }
      let next = this.time - bph / 50 + this.period;
      while (next < this.time) next += this.period;
      if (!this.nextBeat) { this.nextBeat = next; return; }
      let diff = next - this.nextBeat;
      diff -= Math.round(diff / this.period) * this.period;
      if (Math.abs(diff) < 0.3 * this.period) this.nextBeat += diff * 0.25;
      else this.nextBeat += diff * 0.1;
    }

    fireBeat(strength) {
      if (this.time - this.lastBeat < (this.period ? 0.55 * this.period : 0.25)) return;
      this.beat = Math.max(this.beat, clamp01(strength) * (0.45 + 0.55 * this.loud));
      this.beatCount++; this.lastBeat = this.time;
      const j = this.beatIndex % 4;
      for (let i = 0; i < 4; i++) this.barAcc[i] *= 0.92;
      this.barAcc[j] += this.kick + 0.3 * this.snare;
      let bj = 0;
      for (let i = 1; i < 4; i++) if (this.barAcc[i] > this.barAcc[bj]) bj = i;
      this.downbeat = j === bj ? 1 : 0;
      this.beatIndex++;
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
      this.ceil = Math.max(mx, this.ceil - dt * 0.006, 0.25);
      const range = 0.48 / sens, floor = this.ceil + 0.05 - range;

      // Per-band contrast: each band keeps a low mark (follows drops quickly, rises over
      // several seconds) and a high mark (follows rises quickly, falls over a few seconds),
      // and is read as its position between them. A band lights up when something new
      // happens in it, such as a voice or a note, rather than for being loud all the time.
      const ct = this.contrast;
      if (ct > 0) {
        if (!this.bandLo) { this.bandLo = new Float32Array(this.raw); this.bandHi = new Float32Array(this.raw); }
        const loDown = 1 - Math.exp(-dt / 0.25), loUp = 1 - Math.exp(-dt / 10);
        const hiUp = 1 - Math.exp(-dt / 0.05), hiDown = 1 - Math.exp(-dt / 6);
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
          v = ct * local * (0.15 + 0.85 * v) + (1 - ct) * v;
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

      // Musical features, once per new frame (frames can arrive slower than the page draws).
      let ck = 0;
      for (let k = 0; k < BINS; k += 5) ck = (ck * 31 + f[k]) | 0;
      if (ck !== this.lastCk || this.time - this.lastFeat > 0.1) {
        const fdt = clamp(this.time - this.lastFeat, 0.005, 0.2);
        this.lastCk = ck; this.lastFeat = this.time;
        this.features(f, fdt, silent);
      }
      // tempo-locked beats
      if (this.locked && this.nextBeat && this.time >= this.nextBeat && !silent) {
        this.fireBeat(0.5 + 0.5 * Math.max(this.kick, this.snare * 0.7));
        while (this.nextBeat <= this.time) this.nextBeat += this.period;
      } else if (this.nextBeat && this.time > this.nextBeat + 1) {
        while (this.nextBeat <= this.time) this.nextBeat += this.period || 0.5;
      }
      const dk = Math.exp(-dt / 0.16);
      this.beat *= dk;
      this.kick *= Math.exp(-dt / 0.18); this.snare *= Math.exp(-dt / 0.15); this.hat *= Math.exp(-dt / 0.08);
      this.sectionChange *= Math.exp(-dt / 1.5); this.drop *= Math.exp(-dt / 2.5);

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
