'use strict';
// Main loop: reads audio, draws the current scene into an eye canvas, and copies it
// to both halves of the screen when the display is side by side (RayNeo X3 Pro: 1280x480).
(function () {
  const AV = window.AV;
  const bridge = window.AndroidAudio || null;
  const isNative = !!bridge;
  const STORE = 'afterglow.settings.v1';

  const SOURCES = isNative
    ? [{ id: 'music', label: 'Built-in music' }, { id: 'playback', label: 'Media playback' }, { id: 'mic', label: 'Microphone' }]
    : [{ id: 'demo', label: 'Demo signal' }, { id: 'mic', label: 'Microphone' }];
  const SENS = [{ v: 0.7, label: 'Low' }, { v: 1, label: 'Normal' }, { v: 1.4, label: 'High' }];
  const BRIGHT = [{ v: 0.4, label: '40%' }, { v: 0.6, label: '60%' }, { v: 0.8, label: '80%' }, { v: 1, label: '100%' }];
  const AUTO = [{ v: 0, label: 'Off' }, { v: 60, label: 'Every minute' }, { v: 180, label: 'Every 3 minutes' }, { v: 300, label: 'Every 5 minutes' }];
  const DISPLAY = [{ v: 'auto', label: 'Automatic' }, { v: 'both', label: 'Side by side' }, { v: 'single', label: 'Single image' }];
  const DEPTH = [{ v: 0, label: 'Off' }, { v: 4, label: 'Low' }, { v: 8, label: 'Medium' }, { v: 14, label: 'High' }];

  const defaults = { scene: 0, palette: 0, source: 0, sens: 1, bright: 3, auto: 0, display: 0, depth: 0, helpSeen: false };
  let settings = Object.assign({}, defaults);
  try { Object.assign(settings, JSON.parse(localStorage.getItem(STORE) || '{}')); } catch (e) { /* first run */ }
  // Version 2 added built-in music as the first audio source; start there once.
  if (settings.srcV !== 2) { settings.source = 0; settings.srcV = 2; }
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(settings)); } catch (e) { /* ignore */ } };
  const wrap = (i, n) => ((i % n) + n) % n;
  settings.scene = wrap(settings.scene, AV.SCENES.length);
  settings.palette = wrap(settings.palette, AV.PALETTES.length);
  settings.source = wrap(settings.source, SOURCES.length);

  // ---- audio ----
  const analyzer = new AV.Analyzer(64);
  let source = null;
  function selectSource() {
    const id = SOURCES[settings.source].id;
    analyzer.setMode(id === 'mic' ? 'mic' : id === 'music' ? 'music' : 'full');
    lastTrack = -1;
    if (isNative) {
      if (!source) source = new AV.NativeSource(bridge);
      bridge.setSource(id);
    } else {
      if (source) source.stop();
      source = id === 'mic' ? new AV.MicSource() : new AV.DemoSource();
    }
    status = null;
  }
  let status = null, statusAge = 99, lastTrack = -1;
  const isMusic = () => SOURCES[settings.source].id === 'music';
  function musicCall(name, arg) {
    try { bridge[name](arg); } catch (e) { return; }
    statusAge = 0.85; // read the new state soon
  }

  // ---- canvases ----
  const canvas = document.getElementById('screen');
  const ctx = canvas.getContext('2d');
  const eye = document.createElement('canvas');
  const g = eye.getContext('2d');
  let W = 0, H = 0, EW = 0, EH = 0, sbs = false;

  function layout() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.round(window.innerWidth * dpr);
    H = Math.round(window.innerHeight * dpr);
    canvas.width = W;
    canvas.height = H;
    const mode = DISPLAY[settings.display].v;
    sbs = mode === 'both' || (mode === 'auto' && W / H >= 2.2);
    EW = sbs ? Math.floor(W / 2) : W;
    EH = H;
    const scale = Math.min(1, 900 / EW, 600 / EH);
    eye.width = Math.max(1, Math.round(EW * scale));
    eye.height = Math.max(1, Math.round(EH * scale));
    startScene();
  }

  function startScene() {
    g.clearRect(0, 0, eye.width, eye.height);
    const sc = AV.SCENES[settings.scene];
    if (sc.init) sc.init(eye.width, eye.height);
  }

  // ---- scene changes with a short fade ----
  let fadeOut = 0, pendingScene = -1, fadeIn = 1, autoTimer = 0;
  function goScene(delta) {
    const target = wrap((pendingScene >= 0 ? pendingScene : settings.scene) + delta, AV.SCENES.length);
    pendingScene = target;
    fadeOut = fadeOut || 0.0001;
    autoTimer = 0;
    toast(AV.SCENES[target].name);
  }

  // ---- on-screen text ----
  let toastText = '', toastTime = 0, toastSize = 1, helpTime = 0;
  function toast(text, size, secs) { toastText = text; toastSize = size || 1; toastTime = secs || 2; }

  const menu = {
    open: false,
    sel: 0,
    items: [
      { label: 'Visual', get: () => AV.SCENES[settings.scene].name, change: (d) => goScene(d) },
      { label: 'Colors', get: () => AV.PALETTES[settings.palette].name, change: (d) => { settings.palette = wrap(settings.palette + d, AV.PALETTES.length); } },
      { label: 'Audio', get: () => SOURCES[settings.source].label, change: (d) => { settings.source = wrap(settings.source + d, SOURCES.length); selectSource(); } },
      { label: 'Track', show: isMusic,
        get: () => (status && status.trackCount ? (status.trackIndex + 1) + ' of ' + status.trackCount : ''),
        change: (d) => musicCall('musicSkip', d) },
      { label: 'Music', show: isMusic,
        get: () => (status && status.paused ? 'Paused' : 'Playing'),
        change: () => musicCall('musicTogglePause') },
      { label: 'Sensitivity', get: () => SENS[settings.sens].label, change: (d) => { settings.sens = wrap(settings.sens + d, SENS.length); } },
      { label: 'Brightness', get: () => BRIGHT[settings.bright].label, change: (d) => { settings.bright = wrap(settings.bright + d, BRIGHT.length); } },
      { label: 'Change visual', get: () => AUTO[settings.auto].label, change: (d) => { settings.auto = wrap(settings.auto + d, AUTO.length); autoTimer = 0; } },
      { label: 'Display', get: () => DISPLAY[settings.display].label, change: (d) => { settings.display = wrap(settings.display + d, DISPLAY.length); layout(); } },
      { label: 'Depth', get: () => DEPTH[settings.depth].label, change: (d) => { settings.depth = wrap(settings.depth + d, DEPTH.length); } },
      { label: 'Close', get: () => '', change: () => setMenu(false) },
    ],
  };
  const shown = () => menu.items.filter((it) => !it.show || it.show());
  function setMenu(open) {
    menu.open = open;
    if (open) menu.sel = 0;
    if (isNative) { try { bridge.setMenuOpen(open); } catch (e) { /* older shell */ } }
  }

  // ---- input: next, prev, tap, long, back ----
  function input(name) {
    helpTime = Math.min(helpTime, 0.4);
    if (menu.open) {
      const items = shown();
      menu.sel = Math.min(menu.sel, items.length - 1);
      if (name === 'next') menu.sel = wrap(menu.sel + 1, items.length);
      else if (name === 'prev') menu.sel = wrap(menu.sel - 1, items.length);
      else if (name === 'tap') items[menu.sel].change(1);
      else if (name === 'long' || name === 'back') setMenu(false);
      save();
      return;
    }
    if (name === 'next') goScene(1);
    else if (name === 'prev') goScene(-1);
    else if (name === 'tap') {
      settings.palette = wrap(settings.palette + 1, AV.PALETTES.length);
      toast(AV.PALETTES[settings.palette].name);
    } else if (name === 'long') setMenu(true);
    save();
  }
  window.viz = { input, analyzer };

  window.addEventListener('keydown', (e) => {
    const map = { ArrowRight: 'next', ArrowDown: 'next', ArrowLeft: 'prev', ArrowUp: 'prev', Enter: 'tap', ' ': 'tap', m: 'long', M: 'long', Escape: 'back' };
    if (map[e.key]) { e.preventDefault(); input(map[e.key]); }
  });
  canvas.addEventListener('click', () => input('tap'));
  canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); input('long'); });
  window.addEventListener('resize', layout);

  // ---- drawing helpers for text, drawn once per eye ----
  function eyes(fn) {
    if (sbs) { fn(0); fn(EW); } else fn(0);
  }
  function text(str, x, y, size, alpha, align, weight) {
    ctx.font = (weight || 500) + ' ' + Math.round(size) + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = align || 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,' + alpha.toFixed(3) + ')';
    ctx.fillText(str, x, y);
  }

  function drawMenu(x0) {
    const fs = EH * 0.04, row = fs * 1.7;
    const items = shown();
    const bw = Math.min(EW * 0.7, fs * 17), bh = row * (items.length + 1.6);
    const bx = x0 + (EW - bw) / 2, by = (EH - bh) / 2;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = Math.max(1, EH / 480);
    ctx.strokeRect(bx, by, bw, bh);
    text('Settings', bx + bw / 2, by + row * 0.75, fs * 1.05, 0.95, 'center', 600);
    items.forEach((it, i) => {
      const y = by + row * (i + 1.75), on = i === menu.sel;
      if (on) {
        ctx.fillStyle = 'rgba(255,255,255,0.14)';
        ctx.fillRect(bx + fs * 0.4, y - row * 0.45, bw - fs * 0.8, row * 0.9);
      }
      text((on ? '› ' : '  ') + it.label, bx + fs * 0.8, y, fs, on ? 1 : 0.6, 'left', on ? 600 : 400);
      text(it.get(), bx + bw - fs * 0.8, y, fs, on ? 1 : 0.6, 'right', on ? 600 : 400);
    });
    text('Swipe to move · Tap to change · Long press to close', x0 + EW / 2, by + bh + fs * 1.1, fs * 0.7, 0.6);
  }

  function hintLines() {
    if (status && status.state === 'error') return [status.message || 'Audio is not available.', 'Long press to open settings.'];
    if (status && status.state === 'no_permission') return [status.message || 'Microphone access is needed to read audio.', 'Allow it, then reopen the app.'];
    if (isMusic() && status && status.paused) return ['Music paused.', 'Long press to open settings.'];
    if (analyzer.silentTime > 5) {
      if (isMusic()) return ['No sound from the music player.', 'Pause any music your phone is streaming to the glasses.'];
      return SOURCES[settings.source].id === 'mic'
        ? ['No sound from the microphone.', 'Long press to open settings.']
        : ['No sound detected. Play some music,', 'or switch Audio to Microphone in settings.'];
    }
    return null;
  }

  function drawUI(dt) {
    const fs = EH * 0.05;
    if (menu.open) { eyes(drawMenu); return; }
    if (helpTime > 0) {
      const a = Math.min(1, helpTime / 0.6) * 0.9;
      eyes((x0) => {
        const cx = x0 + EW / 2;
        text('Afterglow', cx, EH * 0.36, fs * 1.4, a, 'center', 600);
        text('Swipe: change visual', cx, EH * 0.5, fs * 0.85, a * 0.85);
        text('Tap: change colors', cx, EH * 0.58, fs * 0.85, a * 0.85);
        text('Long press: settings', cx, EH * 0.66, fs * 0.85, a * 0.85);
      });
      helpTime -= dt;
      return;
    }
    if (toastTime > 0) {
      const a = Math.min(1, toastTime / 0.5) * 0.9;
      eyes((x0) => text(toastText, x0 + EW / 2, EH * 0.84, fs * toastSize, a, 'center', 600));
      toastTime -= dt;
    }
    const lines = hintLines();
    if (lines) {
      eyes((x0) => {
        text(lines[0], x0 + EW / 2, EH * 0.12, fs * 0.72, 0.8);
        text(lines[1], x0 + EW / 2, EH * 0.12 + fs * 0.95, fs * 0.72, 0.8);
      });
    }
  }

  // ---- main loop ----
  let last = performance.now(), t = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
    last = now;
    t += dt;

    source.read();
    analyzer.update(source, dt, SENS[settings.sens].v);
    statusAge += dt;
    if (statusAge > 1) {
      statusAge = 0;
      status = source.status();
      if (status && status.source === 'music' && status.trackCount && status.trackIndex !== lastTrack) {
        lastTrack = status.trackIndex;
        if (status.track) toast(status.track, 0.62, 4);
      }
    }

    const autoSecs = AUTO[settings.auto].v;
    if (autoSecs && !menu.open) {
      autoTimer += dt;
      if (autoTimer > autoSecs) goScene(1);
    }

    // fade between scenes: out over 0.25 s, switch, in over 0.35 s
    let trans = 1;
    if (pendingScene >= 0) {
      fadeOut += dt / 0.25;
      trans = Math.max(0, 1 - fadeOut);
      if (fadeOut >= 1) {
        settings.scene = pendingScene;
        pendingScene = -1;
        fadeOut = 0;
        fadeIn = 0;
        save();
        startScene();
      }
    } else if (fadeIn < 1) {
      fadeIn = Math.min(1, fadeIn + dt / 0.35);
      trans = fadeIn;
    }

    const sc = AV.SCENES[settings.scene];
    const ew = eye.width, eh = eye.height;
    g.globalAlpha = 1;
    if (sc.fade >= 1) {
      g.clearRect(0, 0, ew, eh);
    } else {
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = 'rgba(0,0,0,' + (1 - Math.pow(1 - sc.fade, dt * 60)).toFixed(4) + ')';
      g.fillRect(0, 0, ew, eh);
    }
    g.globalCompositeOperation = 'source-over';
    sc.draw(g, { w: ew, h: eh, u: Math.min(ew, eh) / 480, t, dt, A: analyzer, P: AV.PALETTES[settings.palette] });
    g.globalCompositeOperation = 'source-over';

    ctx.clearRect(0, 0, W, H);
    ctx.globalAlpha = BRIGHT[settings.bright].v * trans * (menu.open ? 0.35 : helpTime > 0 ? 0.3 : 1);
    if (sbs) {
      // Depth moves the two images apart so the scene sits a little farther away.
      const d = DEPTH[settings.depth].v * (EH / 480);
      for (const [x0, dx] of [[0, -d], [EW, d]]) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x0, 0, EW, EH);
        ctx.clip();
        ctx.drawImage(eye, x0 + dx, 0, EW, EH);
        ctx.restore();
      }
    } else {
      ctx.drawImage(eye, 0, 0, W, H);
    }
    ctx.globalAlpha = 1;
    drawUI(dt);
  }

  selectSource();
  layout();
  if (!settings.helpSeen) {
    helpTime = 7;
    settings.helpSeen = true;
    save();
  } else {
    toast(AV.SCENES[settings.scene].name);
  }
  requestAnimationFrame(frame);
})();
