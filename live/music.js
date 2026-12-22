/* Background music for What's The Price? Live (Dan, 22 Dec 2026: "an eclectic lift/party vibe").
 * Made live in the browser with Web Audio, so there are no recordings and no licences:
 *   lift  - bossa nova lift music for the lobby
 *   think - a quiet ticking groove while people answer
 *   party - four-to-the-floor disco for reveals, leaderboards and the podium
 * MUSIC.start(ctx) once after a click; MUSIC.mode(name); MUSIC.duck(true/false) while the voice
 * talks; MUSIC.toggle() for the on/off button.
 */
const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

const STYLES = {
  lift: {
    bpm: 104,
    chords: [[62, 65, 69, 72, 76], [55, 59, 65, 69, 76], [60, 64, 67, 71, 74], [57, 61, 64, 67, 70]],   /* Dm9 G13 Cmaj9 A7b9 */
    bass: [50, 43, 48, 45],
    step(s, bar, i, t, d) {
      const ch = this.chords[bar % 4], root = this.bass[bar % 4];
      if (i === 0) s.bass(midi(root), t, d * 3);
      if (i === 6) s.bass(midi(root + 7), t, d * 2);
      if (i === 8) s.bass(midi(root + 12), t, d * 3);
      if (i === 14) s.bass(midi(root + 7), t, d * 2);
      if ([0, 3, 6, 10, 12].includes(i)) s.rim(t, 0.05);        /* bossa clave */
      if (i % 2 === 0) s.hat(t, i % 4 === 0 ? 0.018 : 0.03);
      if (i === 2 || i === 7 || i === 11) s.keys(ch.map(midi), t, d * 3, 0.035);
      if (i === 15 && bar % 2 === 1) s.bell(midi(ch[4] + 12), t, 0.025);
    }
  },
  think: {
    bpm: 112,
    chords: [[57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 65], [52, 55, 59, 62]],   /* Am7 Fmaj7 G7 Em7 */
    bass: [45, 41, 43, 40],
    step(s, bar, i, t, d) {
      const ch = this.chords[bar % 4], root = this.bass[bar % 4];
      if (i % 2 === 0) s.bass(midi(root), t, d * 0.9, 0.09);
      s.hat(t, i % 4 === 2 ? 0.02 : 0.009);
      if (i === 0) s.pad(ch.map(midi), t, d * 16, 0.02);
      if (i === 4 || i === 12) s.rim(t, 0.025);
    }
  },
  party: {
    bpm: 122,
    chords: [[57, 60, 64, 67], [62, 65, 69, 72], [55, 59, 62, 65], [60, 64, 67, 71]],   /* Am7 Dm7 G7 Cmaj7 */
    bass: [45, 50, 43, 48],
    step(s, bar, i, t, d) {
      const ch = this.chords[bar % 4], root = this.bass[bar % 4];
      if (i % 4 === 0) s.kick(t, 0.22);
      if (i % 4 === 2) s.hat(t, 0.05, true);
      else s.hat(t, 0.012);
      if (i === 4 || i === 12) s.clap(t, 0.07);
      if (i % 2 === 0) s.bass(midi(i % 4 === 0 ? root : root + 12), t, d * 0.9, 0.11);
      if (i === 2 || i === 6 || i === 10 || i === 14) s.keys(ch.map((n) => midi(n + 12)), t, d * 0.8, 0.03);
      if (i === 0 && bar % 4 === 3) s.bell(midi(ch[3] + 12), t, 0.03);
    }
  }
};

export const MUSIC = (() => {
  let ctx = null, bus = null, noise = null, style = 'lift', on = true, ducked = false, timer = null;
  let nextT = 0, i = 0, bar = 0;
  const LEVEL = 0.55, DUCK = 0.18;

  function voice(type, f, t, dur, vol, filt) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let last = g;
    if (filt) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = filt; g.connect(lp); last = lp; }
    o.connect(g); last.connect(bus); o.start(t); o.stop(t + dur + 0.05);
  }
  function burst(t, dur, vol, type, freq) {
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = noise; f.type = type; f.frequency.value = freq;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(bus); src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.02);
  }
  const S = {
    keys(fs, t, dur, vol) { fs.forEach((f) => { voice('sine', f, t, dur, vol); voice('triangle', f * 2, t, dur * 0.5, vol * 0.25, 2500); }); },
    pad(fs, t, dur, vol) { fs.forEach((f) => voice('triangle', f, t, dur, vol, 1200)); },
    bass(f, t, dur, vol) { voice('triangle', f, t, dur, vol || 0.12, 700); voice('sine', f / 2, t, dur, (vol || 0.12) * 0.6); },
    bell(f, t, vol) { voice('sine', f, t, 1.2, vol); voice('sine', f * 3, t, 0.4, vol * 0.3); },
    hat(t, vol, open) { burst(t, open ? 0.14 : 0.035, vol, 'highpass', 7500); },
    rim(t, vol) { burst(t, 0.03, vol, 'bandpass', 2200); },
    clap(t, vol) { burst(t, 0.12, vol, 'bandpass', 1500); burst(t + 0.012, 0.1, vol * 0.7, 'bandpass', 1300); },
    kick(t, vol) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      o.connect(g).connect(bus); o.start(t); o.stop(t + 0.3);
    }
  };
  function level() { return on ? (ducked ? DUCK : LEVEL) : 0.0001; }
  function tick() {
    const st = STYLES[style], d = 60 / st.bpm / 4;
    while (nextT < ctx.currentTime + 0.15) {
      try { st.step(S, bar, i, nextT, d); } catch (e) {}
      nextT += d; i++; if (i === 16) { i = 0; bar++; }
    }
  }
  return {
    start(c) {
      if (ctx || !c) return; ctx = c;
      bus = ctx.createGain(); bus.gain.value = 0.0001;
      const comp = ctx.createDynamicsCompressor(); bus.connect(comp).connect(ctx.destination);
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const ch = noise.getChannelData(0); for (let k = 0; k < ch.length; k++) ch[k] = Math.random() * 2 - 1;
      nextT = ctx.currentTime + 0.1;
      bus.gain.setTargetAtTime(level(), ctx.currentTime, 0.8);
      timer = setInterval(tick, 40);
    },
    mode(name) {
      if (!STYLES[name] || name === style) return;
      style = name; i = 0; bar = 0;
      if (ctx) nextT = Math.max(nextT, ctx.currentTime + 0.05);
    },
    duck(v) { ducked = v; if (ctx) bus.gain.setTargetAtTime(level(), ctx.currentTime, 0.12); },
    toggle() { on = !on; if (ctx) bus.gain.setTargetAtTime(level(), ctx.currentTime, 0.2); return on; },
    get on() { return on; },
    get started() { return !!ctx; }
  };
})();
