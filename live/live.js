/* What's The Price? Live (Dan, 22 Dec 2026): a party game for up to 15 people.
 * The big screen (/live/) hosts a room; phones scan the QR, open /live/join/?r=CODE (or type /join, /play), enter a name and
 * answer each round. Three kinds of round, mixed:
 *   more  - Which costs more? Car A or car B.
 *   hilo  - Higher or Lower? Is the car's price higher or lower than the one shown?
 *   price - Type the price. The closest wins.
 *   order - Put four cars in order on the phone, with clues after a wrong try.
 *   race  - Race day (28 Dec): one 60 second car race on the big screen, every phone steers its own car.
 * Everything lives at pi/live/<CODE> in the Realtime Database (rules in DanSellsCars,
 * database.rules.json): the host's browser runs the game and does the scoring; a phone may only
 * write its own name and one answer per round while the clock is running.
 * The voice is the team board's: the British Google voice from the office worker's /tts, with the
 * browser's own voice as the fallback.
 */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js';
import { getDatabase, ref, get, set, update, remove, onValue, onChildAdded, onChildChanged, serverTimestamp, connectDatabaseEmulator } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js';
import { ensureSignedIn } from '/staff-auth.js';
import { STOCK, loadStock, details } from '/price-it-stock.js';
import { QUIZ, CREDIT } from '/live/trivia.js?v=1';
import { MUSIC } from '/live/music.js?v=1';

const FB_CONFIG = { apiKey: 'AIzaSyB3OT3aCyLYlQ3STi94HrgSHUZzf6v8T3E', authDomain: 'forecourt-1b6bc.firebaseapp.com', databaseURL: 'https://forecourt-1b6bc-default-rtdb.europe-west1.firebasedatabase.app', projectId: 'forecourt-1b6bc' };
const EMU = /[?&]emu=1/.test(location.search) && /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
const MAX_PLAYERS = 15;
const SECS = { more: 20, hilo: 20, price: 30, quiz: 20, tap: 8, order: 40, race: 60 };
/* Race day (Dan, 28 Dec 2026): every game has one car race, at a random point. The big screen runs the race
   (Powder Drift, copied into /live/race/) in a full screen frame; each phone is a steering slider, a 5 second
   BOOST (once a race) and an item button, with their own car in their colour drawn above the controls.
   Steering goes through pi/livesteer/<CODE>/<uid> (not the room, so 15 phones steering don't redraw every screen);
   the big screen answers each phone through pi/livefeed/<CODE>/<uid> (position, item, boost, bumps).
   Qualifying (Dan): the tap round sets the starting grid, most taps on pole, so the tap round always comes
   before the race, with at least one other round in between. With the tap round off, the leaderboard sets it.
   Points: 1st 1000 down to 200 for last, +100 for the win. */
const RACE_COUNT = 4000, RACE_PTS = [200, 1000];
const COLOURS = [['Red', '#e8352e'], ['Blue', '#1e7be0'], ['Green', '#2fa84f'], ['Yellow', '#f7c51e'], ['Orange', '#ff7a12'], ['Purple', '#8e3fc4'], ['Teal', '#12b5c9'], ['Pink', '#f05a9d'],
  ['White', '#f4f6f8'], ['Black', '#23262b'], ['Bronze', '#9a6a3c'], ['Lime', '#a7d129'], ['Navy', '#2c3e9e'], ['Silver', '#a9b4bf'], ['Mint', '#3ad6a0']];   /* same order as the race's PALETTE */
const ITEM_NAMES = { nitro: '\ud83d\udd25 Nitro', snowball: '\u2744\ufe0f Snowball', slick: '\ud83e\uddca Ice slick', plough: '\ud83d\ude9c Plough' };
/* Put them in order (Dan, 25 Dec 2026): four cars, drag them cheapest to dearest on the phone. Up to three
   tries with clues: after a wrong try the right ones lock green and say how many; after the second, one more
   hint. Solved first time 1000 (+ up to 200 for speed), second 700, third 450; otherwise 100 per car in the
   right place. Phones check tries themselves against a hashed answer (pub.h), so there's no waiting. */
const ORDER = ['a', 'b', 'c', 'd'], ORDER_PTS = [1000, 700, 450], ORDER_TRIES = 3;
function oHash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
/* Tap bonus (Dan, 23 Dec): mid-game, a 3 second countdown then 5 seconds of tapping one big button.
   Dan asked for 5s over 10s. Thumbs manage about 5-9 taps a second, so 5s is roughly 25-45 taps; at 20 points a
   tap that is 500-900, worth about the same as a right answer elsewhere, so it is a real bonus without deciding the game.
   Taps are counted on the phone and sent once at the end, capped at 15 a second so nobody can cheat past it. */
const TAP_READY = 3000, TAP_SECS = 5, TAP_PTS = 20, TAP_MAX = 75;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';   /* no I or O: they read as 1 and 0 */
const TTS = 'https://dansells-office-alerts.danielcane1992.workers.dev/tts';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const gbp = (n) => '\u00a3' + Math.round(n).toLocaleString('en-GB');
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const ord = (n) => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');

/* ---------------- Firebase ---------------- */
let db = null, uid = null, offset = 0;
async function connect() {
  const app = initializeApp(FB_CONFIG, 'live');
  db = getDatabase(app);
  if (EMU) {
    connectDatabaseEmulator(db, '127.0.0.1', 9000);
    const A = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js');
    A.connectAuthEmulator(A.getAuth(app), 'http://127.0.0.1:9099', { disableWarnings: true });
  }
  onValue(ref(db, '.info/serverTimeOffset'), (s) => { offset = s.val() || 0; });
  const u = await within(ensureSignedIn(app), 12000, 'sign-in');
  uid = u && u.uid;
  if (!uid) throw new Error('no sign-in');
}
/* nothing waits forever (Dan's laptop sat on "Setting up the room" on 22 Dec) */
function within(p, ms, what) {
  return Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(what + ' took too long')), ms))]);
}
const now = () => Date.now() + offset;
const R = (code, path) => ref(db, 'pi/live/' + code + (path ? '/' + path : ''));

function playersList(room) {
  return Object.entries((room && room.players) || {}).map(([id, p]) => ({ id, name: p.name, ts: p.ts || 0, c: typeof p.c === 'number' ? p.c : null }))
    .sort((a, b) => a.ts - b.ts).slice(0, MAX_PLAYERS);
}
/* each player's car colour: their own pick, or the first free one for anyone who joined without one (or picked
   the same colour as someone who joined earlier, at the same moment) */
function colours(room) {
  const out = {}, used = new Set();
  playersList(room).forEach((p) => { if (p.c != null && p.c >= 0 && p.c < COLOURS.length && !used.has(p.c)) { out[p.id] = p.c; used.add(p.c); } });
  playersList(room).forEach((p) => { if (out[p.id] == null) { let c = 0; while (used.has(c) && c < COLOURS.length - 1) c++; out[p.id] = c; used.add(c); } });
  return out;
}
function standings(room) {
  const sc = (room && room.scores) || {}, last = (room && room.last) || {};
  return playersList(room).map((p) => ({ ...p, score: sc[p.id] || 0, last: last[p.id] || 0 }))
    .sort((a, b) => b.score - a.score || a.ts - b.ts);
}

/* ---------------- the voice ---------------- */
let actx = null, voiceOn = true, voiceChain = Promise.resolve(), brokenTts = false;
function audio() { if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} } if (actx && actx.state === 'suspended') actx.resume(); return actx; }
function beep(f, at, dur, type, vol) {
  const a = audio(); if (!a || !voiceOn) return;
  const o = a.createOscillator(), g = a.createGain(), t = a.currentTime + (at || 0);
  o.type = type || 'sine'; o.frequency.value = f;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol || 0.15, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur + 0.05);
}
const SFX = {
  join() { beep(660, 0, 0.12, 'triangle'); beep(990, 0.08, 0.16, 'triangle'); },
  tick(n) { beep(n <= 3 ? 880 : 660, 0, 0.08, 'square', 0.06); },
  start() { [523, 659, 784].forEach((f, i) => beep(f, i * 0.09, 0.2, 'triangle', 0.12)); },
  reveal() { [392, 523, 659, 1047].forEach((f, i) => beep(f, i * 0.1, 0.3, 'sine', 0.14)); },
  fanfare() { [523, 523, 523, 659, 587, 659, 784].forEach((f, i) => beep(f, [0, .15, .3, .5, .8, .95, 1.15][i], 0.35, 'triangle', 0.13)); }
};
async function ttsClips(line) {
  if (brokenTts) return null;
  try {
    const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 9000);
    const r = await fetch(TTS + '?q=' + encodeURIComponent(line.slice(0, 180)), { signal: ctrl.signal });
    clearTimeout(tm);
    if (!r.ok) { if (r.status === 403) brokenTts = true; return null; }
    const j = await r.json();
    return j && j.clips && j.clips.length ? j.clips : null;
  } catch (e) { return null; }
}
async function playClips(clips) {
  const a = audio(); if (!a) return false;
  for (const b64 of clips) {
    const bin = atob(b64), buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    const audioBuf = await a.decodeAudioData(buf.buffer);
    await new Promise((res) => { const s = a.createBufferSource(); s.buffer = audioBuf; s.connect(a.destination); s.onended = res; s.start(); });
  }
  return true;
}
function browserSay(line) {
  return new Promise((res) => {
    try {
      const S = window.speechSynthesis; if (!S) return res();
      const u = new SpeechSynthesisUtterance(line);
      const v = S.getVoices().find((x) => /en-GB/i.test(x.lang) && /google|male|daniel|george|ryan/i.test(x.name)) || S.getVoices().find((x) => /en-GB/i.test(x.lang));
      if (v) u.voice = v; u.lang = 'en-GB'; u.rate = 1.02;
      u.onend = u.onerror = () => res();
      S.speak(u); setTimeout(res, 12000);
    } catch (e) { res(); }
  });
}
/* Lines queue up and are spoken one after another. Resolves when this line has been said. */
function say(line) {
  if (!voiceOn || !line) return Promise.resolve();
  const clipsP = ttsClips(line);   /* fetch now, while earlier lines are still being spoken */
  voiceChain = voiceChain.then(async () => {
    if (!voiceOn) return;
    const clips = await clipsP;
    MUSIC.duck(true);
    try { if (clips && await playClips(clips)) { MUSIC.duck(false); return; } } catch (e) {}
    await browserSay(line);
    MUSIC.duck(false);
  });
  return voiceChain;
}

/* ---------------- funny lines (Dan: "appropriate humour but funny") ---------------- */
const LINES = {
  round: {
    more: ['Which one costs more? Pick A or B.', 'Two cars, one price tag worth bragging about. A or B?', 'Which costs more? No phoning a friend.'],
    hilo: ['Higher or lower? Trust your gut.', 'Higher or lower than that price? Go on.', 'Higher or lower. Choose wisely.'],
    quiz: ['Trivia time.', 'Bonus question. No Googling.', 'Trivia! Read it carefully.'],
    tap: ['Bonus round! Press the button as many times as you can in five seconds.', 'Bonus round! Get your thumbs ready. Tap as fast as you can for five seconds.'],
    tapQual: ['Bonus round, and it\u2019s qualifying for the race! Tap as fast as you can for five seconds. Most taps starts on pole.', 'Qualifying time! Tap the button as fast as you can for five seconds. The more you tap, the further up the grid you start the race.'],
    race: ['Race day! Grab your phones. Slide to steer, and save your boost for when it matters.', 'It\u2019s race day! Phones out. Slide to steer, one boost each, use it wisely.'],
    jr1: ['Three races, and the grid flips every time. Win one and you start the next from the back. Phones out, slide to steer.', 'Welcome to the championship. Three races, reverse grids. Slide to steer, one boost a race.'],
    jr2: ['Race two. Reverse grid! {W} won the last one, so they start at the back.', 'Race two, and the grid is flipped. {W}, off you go to the back of the queue.'],
    jr3: ['Final race! Reverse grid again. {W} starts at the back.', 'Last race, everything to play for. {W} won the last one, so they start from the back.'],
    order: ['Put them in order, cheapest first. Drag them on your phone.', 'Four cars. Cheapest at the top, dearest at the bottom. Go!'],
    price: ['Type the price. Closest wins.', 'What\u2019s the price? Get your thumbs out. Closest wins.', 'Name your price. Nearest one takes it.']
  },
  champ: ['{1} is the race champion! Pop the champagne.', 'And the champion of the day is {1}! Take a lap of honour.'],
  allRight: ['Everyone got it. Too easy, I\u2019ll make the next one harder.', 'A clean sweep. Are you lot cheating?'],
  noneRight: ['Nobody got that one. Not one of you. Brilliant.', 'Zero. Absolutely nobody. I\u2019m speechless.'],
  win1: [
    '{1} wins! Somebody check their pockets for a price list.',
    'And the champion is {1}! Honestly, have you been working at a dealership?',
    '{1} takes the crown! The forecourt is not safe.',
    'Your winner is {1}! Absolute car pricing machine.'
  ],
  win2: ['{2} comes second. First loser, but a very well priced one.', 'Silver for {2}. So close you could smell the new car.', '{2} in second. Respectable. Very respectable.'],
  win3: ['{3} grabs third. A podium is a podium.', 'Bronze for {3}. Not bad at all.', '{3} sneaks onto the podium. Nicely done.'],
  last: ['And bottom of the table, {L}. Please never value my car.', '{L} finishes last. Still, it\u2019s the taking part that counts. Apparently.', 'Last place, {L}. We\u2019ll keep you away from the trade-ins.'],
  solo: ['{1} wins! To be fair, you were the only one playing. Still counts.'],
  tie: 'It\u2019s a tie at the top! Nobody storm off.'
};
const fill = (s, map) => s.replace(/\{(\w)\}/g, (_, k) => map[k] || '');

/* ---------------- round building (host) ---------------- */
let POOL = [], USED = new Set();
async function loadPool() {
  await loadStock();
  await details();
  const ok = STOCK.filter((c) => c.price > 3000 && c.images && /^https:\/\//.test(c.images[0] || ''));
  /* cars with a full gallery: the rest often show an "in preparation" placeholder */
  const shot = ok.filter((c) => c.images.length > 5);
  POOL = shot.length >= 30 ? shot : ok;
}
function freshCar(test) {
  for (let i = 0; i < 300; i++) { const c = pick(POOL); if (!USED.has(c.key) && (!test || test(c))) return c; }
  return pick(POOL);
}
const sub = (c) => [c.year, (c.mileage || 0).toLocaleString('en-GB') + ' miles', c.fuel].filter(Boolean).join(' \u00b7 ');
const card = (c) => ({ t: (c.year ? c.year + ' ' : '') + c.title, sub: sub(c).slice(0, 80), img: c.images[0] });
let USED_Q = new Set();
function buildQuiz() {
  let left = QUIZ.map((q, i) => i).filter((i) => !USED_Q.has(i));
  if (!left.length) { USED_Q = new Set(); left = QUIZ.map((q, i) => i); }
  const i = pick(left); USED_Q.add(i);
  const q = QUIZ[i], swap = !q.img && Math.random() < 0.5;   /* mix up which side is right */
  const a = swap ? q.b : q.a, b = swap ? q.a : q.b, ans = swap ? (q.ans === 'a' ? 'b' : 'a') : q.ans;
  const side = (o) => { const x = { t: o.t }; if (o.sub) x.sub = o.sub; if (o.img) x.img = o.img; return x; };
  const pub = { k: 'quiz', q: q.q, a: side(a), b: side(b) };
  if (q.img) pub.img = q.img;
  return { pub, prices: { ans, fact: q.fact } };
}
function buildRound(k) {
  if (k === 'quiz') return buildQuiz();
  if (k === 'tap' || k === 'race') return { pub: { k }, prices: {} };
  if (k === 'order') {
    let cars;
    for (let i = 0; i < 400; i++) {
      cars = []; while (cars.length < 4) { const c = freshCar((x) => !cars.some((y) => y.key === x.key)); cars.push(c); }
      const v = cars.map((c) => c.price).sort((x, y) => x - y);
      if (v.every((x, j) => j === 0 || x / v[j - 1] >= 1.08) && v[3] / v[0] <= 3.5) break;
    }
    cars.forEach((c) => USED.add(c.key));
    const pub = { k }, prices = {};
    ORDER.forEach((s, j) => { pub[s] = card(cars[j]); prices[s] = cars[j].price; });
    prices.o = ORDER.slice().sort((x, y) => prices[x] - prices[y]).join('');
    const nonce = Math.random().toString(36).slice(2, 8);
    pub.h = nonce + ':' + [...prices.o].map((s, i) => oHash(nonce + i + s)).join('.');
    return { pub, prices };
  }
  if (k === 'more') {
    let a, b;
    for (let i = 0; i < 400; i++) {
      a = freshCar(); b = freshCar((c) => c.key !== a.key);
      const gap = Math.abs(a.price - b.price) / Math.min(a.price, b.price);
      if (gap >= 0.06 && gap <= 0.6) break;
    }
    USED.add(a.key); USED.add(b.key);
    return { pub: { k, a: card(a), b: card(b) }, prices: { a: a.price, b: b.price } };
  }
  const c = freshCar(); USED.add(c.key);
  if (k === 'hilo') {
    const f = (0.07 + Math.random() * 0.23) * (Math.random() < 0.5 ? -1 : 1);
    const ask = Math.max(1000, Math.round(c.price * (1 + f) / 250) * 250);
    return { pub: { k, ask, a: card(c) }, prices: { a: c.price } };
  }
  return { pub: { k, a: card(c) }, prices: { a: c.price } };
}
function plan(n, kinds) {
  const out = [];
  while (out.length < n) out.push(...shuffle(kinds.slice()));
  return out.slice(0, n);
}

/* ---------------- scoring (host) ---------------- */
function score(round, prices, answers, secs, endsAt) {
  const pts = {}, total = secs * 1000;
  const speed = (t) => Math.max(0, Math.min(1, (endsAt - t) / total));
  if (round.k === 'tap') {
    const list = Object.entries(answers).filter(([, a]) => typeof a.v === 'number')
      .map(([id, a]) => ({ id, v: Math.max(0, Math.min(TAP_MAX, Math.round(a.v))) })).sort((x, y) => y.v - x.v);
    list.forEach((x) => { pts[x.id] = x.v * TAP_PTS; });
    const top = list[0] && list[0].v > 0 ? list[0] : null;
    if (top) pts[top.id] += FAST_BONUS;   /* the top tapper gets the fastest fingers bonus */
    return { pts, list, right: null, ...(top ? { fast: top.id, ft: top.v } : {}) };
  }
  if (round.k === 'order') {
    const list = Object.entries(answers).filter(([, a]) => typeof a.o === 'string').map(([id, a]) => {
      const right = [...a.o].filter((s, i) => s === prices.o[i]).length, ok = a.o === prices.o;
      const n = Math.max(1, Math.min(ORDER_TRIES, a.n || 1));
      pts[id] = ok ? ORDER_PTS[n - 1] + Math.round(200 * speed(a.t)) : right * 100;
      return { id, ok, n, right };
    });
    return { pts, list, right: prices.o, ...fastest(answers, (id) => answers[id].o === prices.o, pts, endsAt, total) };
  }
  if (round.k === 'price') {
    const p = prices.a, list = Object.entries(answers).filter(([, a]) => typeof a.v === 'number')
      .map(([id, a]) => ({ id, v: a.v, d: Math.abs(a.v - p) / p })).sort((x, y) => x.d - y.d);
    list.forEach((x, i) => { pts[x.id] = Math.round(1000 * Math.max(0, 1 - x.d / 0.4)) + (i === 0 || x.d === list[0].d ? 250 : 0); });
    return { pts, list, right: null, ...fastest(answers, (id) => list.some((x) => x.id === id && x.d <= 0.1), pts, endsAt, total) };
  }
  const right = round.k === 'quiz' ? prices.ans : round.k === 'more' ? (prices.a >= prices.b ? 'a' : 'b') : (prices.a >= round.ask ? 'h' : 'l');
  Object.entries(answers).forEach(([id, a]) => { pts[id] = a.p === right ? 500 + Math.round(500 * speed(a.t)) : 0; });
  return { pts, right, ...fastest(answers, (id) => answers[id].p === right, pts, endsAt, total) };
}
/* Fastest fingers (Dan, 22 Dec): +100 to the quickest right answer (Type the price: quickest within 10%) */
const FAST_BONUS = 100;
/* Dan, 22 Dec: a 2 second title card before each round, then the cars */
const INTRO = 2200;
const TITLES = { more: 'Which costs more?', hilo: 'Higher or Lower?', price: 'What\u2019s the price?', quiz: 'Trivia time!', tap: 'Bonus round!', order: 'Put them in order!', race: 'Race day! \ud83c\udfc1' };
function fastest(answers, good, pts, endsAt, total) {
  const ok = Object.entries(answers).filter(([id, a]) => good(id) && typeof a.t === 'number').sort((x, y) => x[1].t - y[1].t);
  if (!ok.length) return {};
  const [id, a] = ok[0];
  pts[id] = (pts[id] || 0) + FAST_BONUS;
  return { fast: id, ft: Math.max(0, Math.min(60000, Math.round(a.t - (endsAt - total)))) };   /* from when the cars appeared */
}

/* =======================================================================================
   THE BIG SCREEN
   ======================================================================================= */
/* Keep the big screen awake (Dan, 23 Dec: the laptop locked while sitting on the lobby). The browser
   asks Windows not to sleep or start the screensaver while this tab is showing; it is dropped when
   the tab is hidden, so it is asked for again whenever the tab comes back, and on any click. */
let wake = null;
async function keepAwake() {
  if (wake || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  try { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } catch (e) { wake = null; }
}
document.addEventListener('visibilitychange', keepAwake);
document.addEventListener('pointerdown', keepAwake);
setInterval(keepAwake, 60000);

export async function host() {
  keepAwake();
  document.body.className = 'tv';
  const main = $('main');
  const retry = (why) => {
    main.innerHTML = '';
    main.appendChild(el('p', 'sub', why + ' Trying again in a few seconds\u2026')).style.fontSize = '26px';
    const b = el('button', 'btn', 'Try now'); b.type = 'button'; b.onclick = () => location.reload(); main.appendChild(b);
    setTimeout(() => location.reload(), 8000);
  };
  main.innerHTML = '<p class="sub" style="font-size:26px">Setting up the room\u2026</p>';
  try { await connect(); } catch (e) { console.warn('Live:', e); return retry('Couldn\u2019t connect (' + e.message + ').'); }
  const poolP = loadPool();

  /* a room code: kept for this tab so a refresh carries on with the same room */
  let code = sessionStorage.getItem('liveCode');
  if (code) {
    try { const r = (await within(get(R(code)), 8000, 'room check')).val(); if (!r || r.host !== uid) code = null; } catch (e) { code = null; }
  }
  if (!code) {
    for (let i = 0; i < 20 && !code; i++) {
      const c = Array.from({ length: 4 }, () => pick(LETTERS.split(''))).join('');
      try {
        const r = (await within(get(R(c)), 8000, 'room check')).val();
        if (r && r.ts > now() - 6 * 3600e3) continue;
        await within(set(R(c), { host: uid, ts: serverTimestamp(), state: { phase: 'lobby', r: 0 } }), 8000, 'opening the room');
        code = c;
      } catch (e) { console.warn('Live:', e); if (/took too long/.test(e.message)) break; }
    }
    if (!code) return retry('Couldn\u2019t open a room.');
    sessionStorage.setItem('liveCode', code);
  }
  $('code').innerHTML = 'Join at <b>whatstheprice.co.uk/join</b> &nbsp;\u00b7&nbsp; code <b>' + code + '</b>';
  /* under /live/: work WiFi filters let /live/ through but block /play/ (Dan, 22 Dec) */
  const joinUrl = 'https://whatstheprice.co.uk/live/join/?r=' + code;
  const localJoin = location.origin + '/live/join/?r=' + code + (EMU ? '&emu=1' : '');

  const G = { room: null, rounds: 10, tap: true, race: true, jr: false, lastRace: null, feedClr: null, rf: null, rfReady: false, raceOn: false, raceRes: null, raceOff: [], qual: null, kinds: ['more', 'hilo', 'price', 'quiz', 'order'], plan: [], prices: {}, timer: null, auto: null, paused: false, seen: new Set(), revealing: false };
  onValue(R(code), (s) => {
    const prev = G.room; G.room = s.val() || {};
    if (!s.exists()) return;
    const ph = G.room.state && G.room.state.phase;
    if (ph === 'lobby') drawLobby(prev);
    if (ph === 'q') drawAnswered();
  });

  /* music: browsers only allow sound after a click, so it starts on the first one */
  const startMusic = () => { MUSIC.start(audio()); const h = $('musicHint'); if (h) h.remove(); };
  document.addEventListener('pointerdown', startMusic);
  document.addEventListener('keydown', startMusic);
  $('musicBtn').onclick = () => { startMusic(); $('musicBtn').textContent = MUSIC.toggle() ? 'Music on' : 'Music off'; };

  /* ---- lobby ---- */
  function drawLobby() {
    MUSIC.mode('lift');
    const ps = playersList(G.room);
    if (!$('lobby')) {
      main.innerHTML = '';
      const L = el('div', 'lobby'); L.id = 'lobby';
      const q = el('div', 'qrbox');
      const qr = window.qrcode(0, 'M'); qr.addData(joinUrl); qr.make();
      q.innerHTML = qr.createSvgTag({ cellSize: 8, margin: 1, scalable: true });
      q.appendChild(el('p', null, 'Scan with your phone camera'));
      q.appendChild(el('p', 'muted', 'or go to whatstheprice.co.uk/join'));
      q.appendChild(el('p', 'big', code));
      q.appendChild(el('p', 'wifi', '\ud83d\udcf6 Not loading? You may need to turn your WiFi off to join the game!'));   /* Dan, 22 Dec: work WiFi blocks the new domain */
      L.appendChild(q);
      const r = el('div');
      r.innerHTML = '<span class="tag">Live party game</span><h1>What\u2019s The <em>Price?</em></h1>' +
        '<p class="sub">Which costs more, Higher or Lower, Type the price, Put them in order, and a car race where your phone is the steering wheel. Up to ' + MAX_PLAYERS + ' players. Fastest right answers score most.</p>';
      const chips = el('div', 'chips'); chips.id = 'chips'; r.appendChild(chips);
      const setup = el('div', 'setup');
      setup.appendChild(el('span', null, 'Rounds'));
      const seg = el('div', 'seg');
      [6, 10, 15].forEach((n) => { const b = el('button', n === G.rounds ? 'on' : '', String(n)); b.type = 'button'; b.onclick = () => { G.rounds = n; [...seg.children].forEach((x) => x.classList.toggle('on', x === b)); }; seg.appendChild(b); });
      setup.appendChild(seg);
      [['more', 'Which costs more?'], ['hilo', 'Higher or Lower'], ['price', 'Type the price'], ['quiz', 'Trivia'], ['order', 'Put in order']].forEach(([k, t]) => {
        const lab = el('label'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = G.kinds.includes(k); cb.dataset.k = k;
        cb.onchange = () => { const on = [...setup.querySelectorAll('input[data-k]')].filter((x) => x.checked).map((x) => x.dataset.k); if (!on.length) { cb.checked = true; return; } G.kinds = on; };
        lab.appendChild(cb); lab.appendChild(document.createTextNode(t)); setup.appendChild(lab);
      });
      { const lab = el('label'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = G.tap; cb.onchange = () => { G.tap = cb.checked; };
        lab.appendChild(cb); lab.appendChild(document.createTextNode('Tap bonus')); setup.appendChild(lab); }
      { const lab = el('label'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = G.race; cb.onchange = () => { G.race = cb.checked; };
        lab.appendChild(cb); lab.appendChild(document.createTextNode('Race \ud83c\udfc1')); setup.appendChild(lab); }
      r.appendChild(setup);
      const go = el('div', 'go');
      const start = el('button', 'btn', 'Start the game'); start.id = 'start'; start.type = 'button';
      start.onclick = () => startGame();
      go.appendChild(start);
      /* Dan, 29 Dec: a race-only game. Three races; each race's grid is the last one's finishing order flipped */
      const jr = el('button', 'btn ghost', 'Just race \ud83c\udfc1'); jr.id = 'jrace'; jr.type = 'button'; jr.appendChild(el('small', null, '3 races \u00b7 reverse grids'));
      jr.onclick = () => startGame(true);
      go.appendChild(jr);
      const cnt = el('span', 'sub'); cnt.id = 'count'; cnt.style.margin = '0'; go.appendChild(cnt);
      r.appendChild(go);
      if (!MUSIC.started) { const mh = el('p', 'sub', '\ud83c\udfb5 Click anywhere to start the music'); mh.id = 'musicHint'; mh.style.margin = '14px 0 0'; mh.style.fontSize = '18px'; r.appendChild(mh); }
      if (EMU) { const a = el('a', null, 'local phone link'); a.href = localJoin; a.target = '_blank'; a.id = 'localJoin'; r.appendChild(a); }
      L.appendChild(r); main.appendChild(L);
    }
    const chips = $('chips'); chips.innerHTML = ''; const cols = colours(G.room);
    if (!ps.length) chips.appendChild(el('span', 'wait', 'Waiting for players\u2026'));
    ps.forEach((p) => {
      const c = el('button', 'chip', p.name); c.type = 'button'; c.title = 'Remove ' + p.name;
      const dot = el('i', 'dot'); dot.style.background = COLOURS[cols[p.id]][1]; c.prepend(dot);
      c.onclick = () => { if (confirm('Remove ' + p.name + ' from the game?')) remove(R(code, 'players/' + p.id)); };
      chips.appendChild(c);
      if (!G.seen.has(p.id)) { G.seen.add(p.id); SFX.join(); }
    });
    $('count').textContent = ps.length + ' of ' + MAX_PLAYERS + ' players';
    $('start').disabled = !ps.length; $('jrace').disabled = !ps.length;
  }

  /* ---- game ---- */
  async function startGame(jr) {
    audio(); SFX.start();
    G.jr = !!jr; G.lastRace = null;
    if (G.jr) {   /* Just race: three races, nothing else */
      G.plan = ['race', 'race', 'race']; G.prices = {}; G.qual = null; raceFrame();
      await update(R(code), { scores: null, last: null, answers: null, rounds: null });
      say('Right then, let\u2019s race!');
      return nextRound(1);
    }
    await poolP;
    if (POOL.length < 10) { toast('The cars haven\u2019t loaded. Refresh and try again.'); return; }
    USED = new Set(); USED_Q = new Set(); G.plan = plan(G.rounds, G.kinds); G.prices = {}; G.qual = null;
    /* the tap bonus somewhere after the first round; the race (one per game) at a random point after it, never
       straight after it (Dan, 28 Dec: the tap round is qualifying, but they shouldn't follow one after the other) */
    const N = G.plan.length; let tapAt = -1;
    if (G.tap && N >= 2) { tapAt = 1 + Math.floor(Math.random() * Math.max(1, N - 2)); G.plan.splice(tapAt, 0, 'tap'); }
    if (G.race) { const lo = tapAt >= 0 ? tapAt + 2 : 1, hi = G.plan.length; G.plan.splice(lo + Math.floor(Math.random() * (hi - lo + 1)), 0, 'race'); raceFrame(); }
    if (EMU && /[?&]plan=/.test(location.search)) { G.plan = new URLSearchParams(location.search).get('plan').split(',').filter((k) => SECS[k]); if (G.plan.includes('race')) raceFrame(); }   /* local testing only */
    await update(R(code), { scores: null, last: null, answers: null, rounds: null });
    say('Right then, let\u2019s play What\u2019s The Price!');
    nextRound(1);
  }
  async function nextRound(n) {
    clearTimers();
    if (n > G.plan.length) return finish();
    const k = G.plan[n - 1], built = buildRound(k), secs = SECS[k];
    G.prices['r' + n] = built.prices;
    /* show it, give the voice a moment, then start the clock (the race has its own 3-2-1 first) */
    const endsAt = Math.round(now() + INTRO + (k === 'race' ? RACE_COUNT : 0) + secs * 1000);
    if (k === 'race') { G.raceRes = null; G.raceAsked = false; try { await remove(ref(db, 'pi/livesteer/' + code)); await remove(ref(db, 'pi/livefeed/' + code)); } catch (e) {} }
    await update(R(code), { state: { phase: 'q', r: n, of: G.plan.length, secs, endsAt }, ['rounds/r' + n]: built.pub, last: null });
    drawQuestion(n, built.pub, secs, endsAt);
    if (G.jr) say(fill(pick(LINES.round[n === 1 ? 'jr1' : n === G.plan.length ? 'jr3' : 'jr2']), { W: lastWinner() }));
    else say(pick(LINES.round[k === 'tap' && G.plan.includes('race') ? 'tapQual' : k]));
    if (k === 'quiz') say(built.pub.q);
    const tick = () => {
      const left = (endsAt - now()) / 1000;
      if (k === 'race' && left <= -3 && G.raceOn && !G.raceAsked) { G.raceAsked = true; toRace({ pd: 'finish' }); }   /* a slow screen: wrap the race up */
      if (left <= (k === 'tap' ? -2.2 : k === 'race' ? -14 : -0.8)) return reveal(n);   /* a moment for answers sent on the buzzer (taps are all sent at the end; the race says when it's done, this is only a backstop) */
      G.timer = setTimeout(tick, 200);
    };
    tick();
  }
  function introCard(n, k, showAt) {
    const intro = el('div', 'intro');
    intro.innerHTML = '<span class="tag">' + roundTag(n) + '</span>';
    intro.appendChild(el('h1', null, TITLES[k]));
    document.body.appendChild(intro);
    setTimeout(() => { intro.classList.add('out'); setTimeout(() => intro.remove(), 400); }, Math.max(0, showAt - now()));
  }
  function drawTap(n, pub, secs, endsAt) {
    main.innerHTML = '';
    MUSIC.mode('party');
    const showAt = endsAt - secs * 1000, goAt = showAt + TAP_READY;
    const h = el('div', 'qhead');
    h.appendChild(el('span', 'tag', roundTag(n)));
    h.appendChild(el('h2', null, 'Bonus round'));
    const ans = el('div', 'answered'); ans.id = 'answered'; h.appendChild(ans);
    const clock = el('div', 'clock num', String(TAP_SECS)); clock.id = 'clock'; h.appendChild(clock);
    main.appendChild(h);
    const bar = el('div', 'bar timer'); bar.innerHTML = '<u></u>'; bar.id = 'tbar'; main.appendChild(bar);
    const box = el('div', 'tapbig'); box.id = 'tapbig';
    box.appendChild(el('h1', null, 'Press the button as many times as you can in ' + TAP_SECS + ' seconds!'));
    box.appendChild(el('p', 'sub', '\ud83d\udc46 ' + TAP_PTS + ' points a tap \u00b7 the top tapper gets +' + FAST_BONUS));
    const cd = el('div', 'tapcd num', ''); cd.id = 'tapcd'; box.appendChild(cd);
    main.appendChild(box);
    introCard(n, 'tap', showAt);
    let last = null;
    const draw = () => {
      if (!$('tapcd')) return;
      const t = now();
      let label, low = false;
      if (t < goAt) label = String(Math.max(1, Math.ceil((goAt - t) / 1000)));
      else label = 'GO! \ud83d\udc46';
      const leftMs = Math.max(0, Math.min(TAP_SECS * 1000, endsAt - t)), left = Math.ceil(leftMs / 1000);
      $('clock').textContent = t < goAt ? TAP_SECS : left; low = t >= goAt && left <= 2;
      $('clock').classList.toggle('low', low); $('tbar').classList.toggle('low', low);
      $('tbar').querySelector('u').style.transform = 'scaleX(' + (t < goAt ? 1 : leftMs / (TAP_SECS * 1000)) + ')';
      if (t >= endsAt) label = 'Stop! \u270b';
      if (label !== last) {
        if (t >= showAt) { if (/^\d$/.test(label)) SFX.tick(1); else if (label.startsWith('GO')) SFX.start(); else SFX.reveal(); }
        cd.textContent = label; cd.classList.remove('bump'); void cd.offsetWidth; cd.classList.add('bump'); last = label;
      }
      if (t < endsAt + 300 && G.room.state && G.room.state.phase === 'q') requestAnimationFrame(draw);
    };
    draw();
    drawAnswered();
  }
  /* ---- race day ---- */
  function raceFrame() {   /* loaded at the start of the game, hidden, so the race starts straight away when its turn comes */
    if (G.rf) return;
    const f = el('iframe', 'raceframe'); f.src = '/live/race/?race&v=2'; f.title = 'Race'; f.allow = 'autoplay'; f.setAttribute('aria-hidden', 'true');
    document.body.appendChild(f); G.rf = f;
  }
  const toRace = (m) => { try { G.rf && G.rf.contentWindow.postMessage(m, location.origin); } catch (e) {} };
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || !G.rf || e.source !== G.rf.contentWindow || !e.data || !e.data.pd) return;
    const m = e.data;
    if (m.pd === 'ready') G.rfReady = true;
    else if (m.pd === 'feed' && G.raceOn && typeof m.id === 'string') {
      const fb = { p: Math.max(1, Math.min(15, m.p | 0)), n: Math.max(1, Math.min(15, m.n | 0)), it: String(m.it || '').slice(0, 12), bo: Math.max(0, Math.min(2, m.bo | 0)), bz: Math.max(0, Math.min(1000, m.buzz | 0)), c: G.raceCols[m.id] || 0 };
      set(ref(db, 'pi/livefeed/' + code + '/' + m.id), fb).catch(() => {});
    } else if (m.pd === 'done' && G.raceOn) { G.raceRes = Array.isArray(m.results) ? m.results : []; const st = G.room.state || {}; if (st.phase === 'q') reveal(st.r); }
  });
  const roundTag = (n) => (G.jr ? 'Race ' : 'Round ') + n + ' of ' + G.plan.length;
  function lastWinner() { const id = G.lastRace && G.lastRace[0]; return (playersList(G.room).find((p) => p.id === id) || {}).name || 'The winner'; }
  function raceGrid() {   /* qualifying: tap round order (most taps on pole), then everyone else by the leaderboard */
    if (G.jr) {   /* Just race: race 1 is a random grid; after that the last race's finishing order flipped, so its winner starts at the back (anyone without a result goes up front) */
      const ps = playersList(G.room).map((p) => [Math.random(), p]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
      const fin = G.lastRace || [], at = (p) => fin.indexOf(p.id);
      return ps.sort((a, b) => at(b) - at(a)).sort((a, b) => (at(a) < 0 ? 0 : 1) - (at(b) < 0 ? 0 : 1));
    }
    const rows = standings(G.room), q = G.qual || [];
    const rank = (p) => { const i = q.indexOf(p.id); return i >= 0 ? i : 100 + rows.findIndex((r) => r.id === p.id); };
    return rows.slice().sort((a, b) => rank(a) - rank(b));
  }
  function drawRace(n, pub, secs, endsAt) {
    main.innerHTML = '';
    MUSIC.mode('party');
    const h = el('div', 'qhead');
    h.appendChild(el('span', 'tag', roundTag(n)));
    h.appendChild(el('h2', null, 'Race day'));
    main.appendChild(h);
    const box = el('div', 'tapbig'); box.id = 'racebox'; box.appendChild(el('h1', null, 'Starting the race\u2026')); main.appendChild(box);
    introCard(n, 'race', endsAt - secs * 1000 - RACE_COUNT);
    raceFrame();
    const grid = raceGrid(), cols = colours(G.room); G.raceCols = cols;
    const qualTap = !!(G.qual && G.qual.length);
    G.raceOn = true; clearTimeout(G.feedClr);
    const start = () => {
      if (!G.raceOn) return;
      if (!G.rfReady) return setTimeout(start, 250);   /* still loading (it was started at the beginning of the game, so this is rare) */
      G.rf.classList.add('on');
      toRace({ pd: 'setup', secs, players: grid.map((p) => ({ id: p.id, name: p.name, c: cols[p.id] })) });
      const sref = ref(db, 'pi/livesteer/' + code);
      const fwd = (s) => { const v = s.val() || {}; toRace({ pd: 'input', id: s.key, s: v.s, i: v.i, b: v.b }); };
      G.raceOff = [onChildAdded(sref, fwd), onChildChanged(sref, fwd)];
      if (grid[0]) {
        const pole = el('div', 'polebar'); pole.id = 'polebar';
        pole.textContent = '\ud83c\udfc1 ' + (G.jr ? (G.lastRace ? 'Reverse grid: ' + lastWinner() + ' starts at the back. ' : 'Random grid: ') : qualTap ? 'Grid set by the tap round: ' : 'Grid set by the leaderboard: ') + grid[0].name + ' starts on pole';
        document.body.appendChild(pole); setTimeout(() => pole.remove(), 6500);
        say(grid[0].name + ' starts on pole.');
      }
    };
    setTimeout(start, Math.max(0, endsAt - secs * 1000 - RACE_COUNT - now()));
  }
  function raceStop() {
    G.raceOn = false;
    G.raceOff.forEach((f) => { try { f(); } catch (e) {} }); G.raceOff = [];
    if (G.rf) { G.rf.classList.remove('on'); toRace({ pd: 'stop' }); }
    const pb = $('polebar'); if (pb) pb.remove();
    remove(ref(db, 'pi/livesteer/' + code)).catch(() => {});
    clearTimeout(G.feedClr); G.feedClr = setTimeout(() => remove(ref(db, 'pi/livefeed/' + code)).catch(() => {}), 12000);   /* the phones show their finishing place from it first */
  }
  function raceScore(results, ps) {
    const ids = new Set(ps.map((p) => p.id)), list = (results || []).filter((x) => ids.has(x.id)).sort((a, b) => a.pos - b.pos), pts = {}, n = list.length;
    list.forEach((x, i) => { pts[x.id] = n === 1 ? RACE_PTS[1] : Math.round(RACE_PTS[0] + (RACE_PTS[1] - RACE_PTS[0]) * (n - 1 - i) / (n - 1)); });
    if (list[0]) pts[list[0].id] += FAST_BONUS;
    return { pts, list, right: null, ...(list[0] ? { fast: list[0].id } : {}) };
  }
  function drawQuestion(n, pub, secs, endsAt) {
    if (pub.k === 'tap') return drawTap(n, pub, secs, endsAt);
    if (pub.k === 'race') return drawRace(n, pub, secs, endsAt);
    main.innerHTML = '';
    MUSIC.mode('think');
    const title = pub.k === 'quiz' ? 'Trivia' : TITLES[pub.k];
    const h = el('div', 'qhead');
    h.appendChild(el('span', 'tag', roundTag(n)));
    h.appendChild(el('h2', null, title));
    const ans = el('div', 'answered'); ans.id = 'answered'; h.appendChild(ans);
    const clock = el('div', 'clock num', String(secs)); clock.id = 'clock'; h.appendChild(clock);
    main.appendChild(h);
    const bar = el('div', 'bar timer'); bar.innerHTML = '<u></u>'; bar.id = 'tbar'; main.appendChild(bar);
    const carEl = (c, side) => {
      const box = el('div', 'car ' + side); box.id = 'car-' + side;
      if (c.img) {
        const ph = el('div', 'ph'); ph.style.setProperty('--bg', 'url("' + c.img.replace(/"/g, '%22') + '")');
        const im = el('img'); im.src = c.img; im.alt = ''; ph.appendChild(im); box.appendChild(ph);
      } else { box.classList.add('txtonly'); box.appendChild(el('div', 'big', c.t)); }
      const pr = el('div', 'price num'); pr.id = 'price-' + side; box.appendChild(pr);
      const t = el('div', 'txt');
      if (pub.k === 'more' || pub.k === 'quiz' || pub.k === 'order') t.appendChild(el('div', 'letter', side.toUpperCase()));
      const tt = el('div'); if (c.img || pub.k !== 'quiz') tt.appendChild(el('b', null, c.t)); tt.appendChild(el('span', null, c.sub || '')); t.appendChild(tt);
      if (c.t || c.sub) box.appendChild(t);
      return box;
    };
    if (pub.k === 'quiz' && pub.img) {
      const s = el('div', 'solo'); s.appendChild(carEl({ img: pub.img }, 'q'));
      const side = el('div', 'side'); side.id = 'side';
      side.appendChild(el('div', 'quizq', pub.q));
      ['a', 'b'].forEach((k) => { const o = el('div', 'qopt ' + k); o.id = 'qo-' + k; o.innerHTML = '<span class="letter">' + k.toUpperCase() + '</span>'; o.appendChild(el('b', null, pub[k].t)); o.appendChild(el('small')); side.appendChild(o); });
      s.appendChild(side); main.appendChild(s);
    } else if (pub.k === 'order') {
      main.appendChild(el('div', 'quizq top', 'Cheapest to dearest. Drag them into order on your phone \ud83d\udc46'));
      const q = el('div', 'quad'); q.id = 'quad'; ORDER.forEach((s) => q.appendChild(carEl(pub[s], s))); main.appendChild(q);
    } else if (pub.k === 'more' || pub.k === 'quiz') {
      if (pub.k === 'quiz') main.appendChild(el('div', 'quizq top', pub.q));
      const p = el('div', 'pair'); p.appendChild(carEl(pub.a, 'a')); p.appendChild(carEl(pub.b, 'b')); main.appendChild(p);
    } else {
      const s = el('div', 'solo'); s.appendChild(carEl(pub.a, 'a'));
      const side = el('div', 'side'); side.id = 'side';
      if (pub.k === 'hilo') {
        side.innerHTML = '<div class="ask"><p>Is it higher or lower than</p><div class="v num">' + gbp(pub.ask) + '</div></div>' +
          '<div class="hl"><div class="h" id="hl-h">\u2191 Higher<small id="hv-h"></small></div><div class="l" id="hl-l">\u2193 Lower<small id="hv-l"></small></div></div>';
      } else {
        side.innerHTML = '<div class="ask"><p>Type your guess on your phone</p><div class="v num" id="realPrice">\u00a3???</div></div>';
      }
      s.appendChild(side); main.appendChild(s);
    }
    if (pub.k === 'quiz' && (pub.img || pub.a.img || pub.b.img)) main.appendChild(el('div', 'credit', CREDIT));
    drawAnswered();
    introCard(n, pub.k, endsAt - secs * 1000);
    let last = null;
    const draw = () => {
      if (!$('clock')) return;
      const leftMs = Math.max(0, endsAt - now()), left = Math.min(secs, Math.ceil(leftMs / 1000));
      $('clock').textContent = left; $('clock').classList.toggle('low', left <= 5);
      $('tbar').querySelector('u').style.transform = 'scaleX(' + Math.min(1, leftMs / (secs * 1000)) + ')';
      $('tbar').classList.toggle('low', left <= 5);
      if (left !== last) { if (last != null && left <= 5 && left > 0) SFX.tick(left); last = left; }
      if (leftMs > 0 && G.room.state && G.room.state.phase === 'q') requestAnimationFrame(draw);
    };
    draw();
  }
  function drawAnswered() {
    const st = G.room.state || {}, a = $('answered'); if (!a || st.phase !== 'q') return;
    const ps = playersList(G.room), ans = (G.room.answers && G.room.answers['r' + st.r]) || {};
    const n = ps.filter((p) => ans[p.id]).length;
    a.innerHTML = '<span>' + n + '</span> of ' + ps.length + ' ' + (st.r && (G.room.rounds || {})['r' + st.r] && G.room.rounds['r' + st.r].k === 'tap' ? 'in' : 'answered');
    if (ps.length && n >= ps.length && !G.revealing) { clearTimers(); setTimeout(() => reveal(st.r), 600); }
  }
  async function reveal(n) {
    if (G.revealing) return; G.revealing = true;
    clearTimers();
    const st = G.room.state || {}, pub = (G.room.rounds || {})['r' + n], prices = G.prices['r' + n];
    if (!pub || !prices) { G.revealing = false; return; }
    const ps = playersList(G.room), ids = new Set(ps.map((p) => p.id));
    const answers = Object.fromEntries(Object.entries((G.room.answers || {})['r' + n] || {}).filter(([id]) => ids.has(id)));
    if (pub.k === 'race') raceStop();
    const res = pub.k === 'race' ? raceScore(G.raceRes, ps) : score(pub, prices, answers, st.secs, st.endsAt);
    if (pub.k === 'tap') G.qual = res.list.map((x) => x.id);
    if (pub.k === 'race' && res.list.length) G.lastRace = res.list.map((x) => x.id);
    const scores = { ...(G.room.scores || {}) }, last = {};
    ps.forEach((p) => { last[p.id] = res.pts[p.id] || 0; scores[p.id] = (scores[p.id] || 0) + last[p.id]; });
    const upd = { 'state/phase': 'reveal', scores, last };
    if (pub.k === 'quiz') { upd['rounds/r' + n + '/ans'] = prices.ans; upd['rounds/r' + n + '/fact'] = prices.fact.slice(0, 240); }
    else if (pub.k === 'order') ORDER.forEach((s) => { upd['rounds/r' + n + '/' + s + '/p'] = prices[s]; });
    else if (pub.k !== 'tap' && pub.k !== 'race') upd['rounds/r' + n + '/a/p'] = prices.a;
    if (res.fast) { upd['rounds/r' + n + '/f'] = res.fast; if (typeof res.ft === 'number') upd['rounds/r' + n + '/ft'] = res.ft; }   /* the race has a winner but no time */
    if (pub.k === 'more') upd['rounds/r' + n + '/b/p'] = prices.b;
    try { await update(R(code), upd); } catch (e) { console.warn('Live: reveal write failed', e); toast('Couldn\u2019t save the scores for that round.'); }
    SFX.reveal(); MUSIC.mode('party');
    drawReveal(pub, prices, answers, res, ps);
    if (res.fast && pub.k !== 'tap' && pub.k !== 'race') {
      const who = (ps.find((p) => p.id === res.fast) || {}).name || '';
      const f = el('div', 'fast', '\u26a1 Fastest fingers: ' + who + ' \u00b7 ' + (res.ft / 1000).toFixed(1) + 's \u00b7 +' + FAST_BONUS);
      main.appendChild(f);
      if (Math.random() < 0.5) say(pick(['Fastest fingers goes to ' + who + '.', who + ' was quickest on the buzzer.', 'Lightning fingers from ' + who + '.']));
    }
    G.revealing = false;
    schedule(() => showBoard(n), pub.k === 'race' ? 11000 : pub.k === 'price' || pub.k === 'quiz' || pub.k === 'tap' ? 9000 : 7500);
  }
  function drawReveal(pub, prices, answers, res, ps) {
    const name = Object.fromEntries(ps.map((p) => [p.id, p.name]));
    $('clock') && $('clock').remove();
    $('tbar') && $('tbar').remove();
    const answered = Object.keys(answers).length;
    if (pub.k === 'race') {
      const box = $('racebox'); if (!box) return; box.innerHTML = '';
      const cols = G.raceCols || colours(G.room);
      box.appendChild(el('h1', null, res.list.length ? 'Race results \ud83c\udfc1' : 'The race didn\u2019t finish'));
      const ul = el('ol', 'closest taps race');
      res.list.slice(0, 6).forEach((x, i) => {
        const li = el('li'); li.style.animationDelay = (i * 0.08) + 's';
        const d = el('i', 'dot'); d.style.background = COLOURS[cols[x.id] || 0][1]; li.appendChild(d);
        li.appendChild(document.createTextNode((['\ud83e\udd47 ', '\ud83e\udd48 ', '\ud83e\udd49 '][i] || ord(i + 1) + ' ') + name[x.id]));
        li.appendChild(el('i', null, x.m + ' m \u00b7 +' + res.pts[x.id])); ul.appendChild(li);
      });
      box.appendChild(ul);
      if (res.list.length > 6) box.appendChild(el('p', 'sub', '\u2026and ' + (res.list.length - 6) + ' more. Everyone scores.'));
      if (res.fast) say(name[res.fast] + ' wins the race! ' + pick(['Get the champagne.', 'Somebody check that car for an engine swap.', 'Lewis who?', 'Absolutely flying.']));
      else say('The race didn\u2019t finish. No points this time.');
      return;
    }
    if (pub.k === 'tap') {
      const box = $('tapbig'); box.innerHTML = '';
      box.appendChild(el('h1', null, res.list.length ? 'Tap totals' : 'Nobody tapped!'));
      const ul = el('ol', 'closest taps');
      res.list.slice(0, 6).forEach((x, i) => {
        const li = el('li'); li.appendChild(document.createTextNode((i === 0 && x.v ? '\ud83d\udc46 ' : '') + name[x.id] + ' \u00b7 ' + x.v + ' tap' + (x.v === 1 ? '' : 's')));
        li.appendChild(el('i', null, '+' + res.pts[x.id])); ul.appendChild(li);
      });
      box.appendChild(ul);
      const a = $('answered'); if (a) { a.className = 'result'; a.textContent = res.fast ? 'Top tapper: ' + name[res.fast] : 'Tap frenzy!'; }
      if (res.fast) say(name[res.fast] + ' tapped ' + res.ft + ' times! ' + pick(['Calm down.', 'Somebody get that phone a cold drink.', 'That thumb needs a rest.', 'Impressive. Slightly worrying.']));
      else say('Nobody tapped a thing. Are your phones on?');
      return;
    }
    if (pub.k === 'order') {
      [...prices.o].forEach((s, i) => {
        const box = $('car-' + s); box.classList.add('show'); box.style.order = i;
        $('price-' + s).textContent = gbp(prices[s]);
        box.appendChild(el('div', 'rank', ['Cheapest', '2nd', '3rd', 'Dearest'][i]));
      });
      const q = main.querySelector('.quizq.top'); if (q) q.textContent = 'Cheapest to dearest: ' + [...prices.o].map((x) => x.toUpperCase()).join(' \u2192 ');
      const ok = res.list.filter((x) => x.ok).length;
      const a = $('answered'); if (a) { a.className = 'result'; a.textContent = !answered ? 'Nobody answered!' : ok ? ok + ' of ' + ps.length + ' got it perfect' : 'Nobody got it perfect! \ud83d\ude2c'; }
      const first = res.list.filter((x) => x.ok && x.n === 1).map((x) => name[x.id]);
      if (first.length === 1) say(first[0] + ' got it first time. Show off.');
      else if (first.length > 1) say(first.length + ' of you got it first time. Impressive.');
      else if (ok) say(ok === 1 ? 'Only one of you got there in the end.' : ok + ' of you got there in the end.');
      else if (answered) say('Nobody got the order right. Not one.');
      return;
    }
    if (pub.k === 'more') {
      const va = Object.values(answers).filter((a) => a.p === 'a').length, vb = Object.values(answers).filter((a) => a.p === 'b').length;
      ['a', 'b'].forEach((s) => {
        const box = $('car-' + s); box.classList.add('show', s === res.right ? 'win' : 'lose');
        $('price-' + s).textContent = gbp(prices[s]);
        const v = el('div', 'votes', (s === 'a' ? va : vb) + ' vote' + ((s === 'a' ? va : vb) === 1 ? '' : 's')); box.appendChild(v);
      });
    } else if (pub.k === 'quiz') {
      const va = Object.values(answers).filter((a) => a.p === 'a').length, vb = Object.values(answers).filter((a) => a.p === 'b').length;
      ['a', 'b'].forEach((s) => {
        const v = (s === 'a' ? va : vb) + ' vote' + ((s === 'a' ? va : vb) === 1 ? '' : 's');
        if ($('qo-' + s)) { $('qo-' + s).classList.add(s === res.right ? 'win' : 'lose'); $('qo-' + s).querySelector('small').textContent = v; }
        else { const box = $('car-' + s); box.classList.add(s === res.right ? 'win' : 'lose'); box.appendChild(el('div', 'votes', v)); }
      });
      const fb = el('div', 'factbar', prices.fact);
      if ($('side')) $('side').appendChild(fb); else { const q = main.querySelector('.quizq.top'); if (q) q.after(fb); else main.appendChild(fb); }
    } else if (pub.k === 'hilo') {
      $('car-a').classList.add('show'); $('price-a').textContent = gbp(prices.a);
      const vh = Object.values(answers).filter((a) => a.p === 'h').length, vl = Object.values(answers).filter((a) => a.p === 'l').length;
      $('hv-h').textContent = vh + ' vote' + (vh === 1 ? '' : 's'); $('hv-l').textContent = vl + ' vote' + (vl === 1 ? '' : 's');
      $('hl-' + res.right).classList.add('win');
    } else {
      $('car-a').classList.add('show'); $('price-a').textContent = gbp(prices.a);
      $('realPrice').textContent = gbp(prices.a);
      $('realPrice').previousElementSibling.textContent = 'The price';
      const ul = el('ol', 'closest');
      res.list.slice(0, 3).forEach((x, i) => {
        const li = el('li'); li.appendChild(document.createTextNode((i === 0 ? '\ud83c\udfc6 ' : '') + name[x.id] + ' \u00b7 ' + gbp(x.v)));
        li.appendChild(el('i', null, x.d < 0.005 ? 'spot on!' : (x.d * 100).toFixed(x.d < 0.1 ? 1 : 0) + '% off'));
        ul.appendChild(li);
      });
      $('side').appendChild(ul);
      const a = $('answered'); if (a) { a.className = 'result'; a.textContent = res.list.length ? 'Closest wins!' : 'Nobody answered!'; }
      if (res.list.length) say(name[res.list[0].id] + ' was closest' + (res.list[0].d < 0.02 ? '. Scary good.' : '.'));
      else say('Nobody typed anything. Shy bunch.');
      return;
    }
    const right = Object.values(answers).filter((a) => a.p === res.right).length;
    const msg = !answered ? 'Nobody answered!' : right === ps.length && ps.length > 1 ? 'Everyone got it! \ud83c\udf89' : right === 0 ? 'Nobody got it! \ud83d\ude2c' : right + ' of ' + ps.length + ' got it right';
    const a = $('answered'); if (a) { a.className = 'result'; a.textContent = msg; }
    if (pub.k === 'quiz') { say(prices.fact); return; }
    if (right === ps.length && ps.length > 1) say(pick(LINES.allRight));
    else if (answered && right === 0) say(pick(LINES.noneRight));
    else say(right + ' of you got it right.');
  }
  function showBoard(n) {
    clearTimers();
    update(R(code, 'state'), { phase: 'board' });
    const rows = standings(G.room);
    main.innerHTML = '';
    const b = el('div', 'board');
    b.appendChild(el('h2', null, n >= G.plan.length ? 'Final scores coming up\u2026' : G.jr ? 'Championship standings' : 'Leaderboard'));
    const list = el('div', 'rows');
    rows.slice(0, 8).forEach((p, i) => {
      const r = el('div', 'row'); r.style.animationDelay = (i * 0.07) + 's';
      r.appendChild(el('span', 'pos', String(i + 1)));
      r.appendChild(el('span', null, p.name));
      r.appendChild(el('span', 'plus num', p.last ? '+' + p.last : ''));
      r.appendChild(el('span', 'num', p.score.toLocaleString('en-GB')));
      list.appendChild(r);
    });
    b.appendChild(list); main.appendChild(b);
    schedule(() => nextRound(n + 1), 4000);   /* Dan: a little shorter */
  }
  async function finish() {
    clearTimers();
    await update(R(code, 'state'), { phase: 'end' });
    const rows = standings(G.room);
    main.innerHTML = '';
    const b = el('div', 'board');
    b.appendChild(el('h2', null, 'The podium'));
    const pod = el('div', 'podium');
    [[1, '\ud83e\udd48', 'p2'], [0, '\ud83c\udfc6', 'p1'], [2, '\ud83e\udd49', 'p3']].forEach(([i, em, cls]) => {
      const p = rows[i]; if (!p) return;
      const d = el('div', cls); d.innerHTML = '<em>' + em + '</em>';
      d.appendChild(el('b', null, p.name)); d.appendChild(el('span', 'num', p.score.toLocaleString('en-GB') + ' pts'));
      pod.appendChild(d);
    });
    b.appendChild(pod);
    const rest = el('div', 'rows rest');
    rows.slice(3, 10).forEach((p, i) => {
      const r = el('div', 'row'); r.style.animationDelay = (1.4 + i * 0.07) + 's';
      r.appendChild(el('span', 'pos', String(i + 4))); r.appendChild(el('span', null, p.name)); r.appendChild(el('span')); r.appendChild(el('span', 'num', p.score.toLocaleString('en-GB')));
      rest.appendChild(r);
    });
    b.appendChild(rest);
    const again = el('div', 'go'); again.style.justifyContent = 'center';
    const btn = el('button', 'btn', 'Play again'); btn.type = 'button';
    btn.onclick = toLobby;
    again.appendChild(btn); b.appendChild(again);
    main.appendChild(b);
    setTimeout(() => { SFX.fanfare(); confetti(); }, 900);
    /* the read-out */
    const map = { 1: rows[0] && rows[0].name, 2: rows[1] && rows[1].name, 3: rows[2] && rows[2].name, L: rows[rows.length - 1] && rows[rows.length - 1].name };
    say('And the results are in.');
    if (rows.length === 1) { say(fill(pick(LINES.solo), map)); return; }
    if (rows[1] && rows[1].score === rows[0].score) say(LINES.tie);
    if (rows[2]) say(fill(pick(LINES.win3), map));
    if (rows[1]) say(fill(pick(LINES.win2), map));
    say(fill(pick(G.jr ? LINES.champ : LINES.win1), map));
    if (rows.length >= 5) say(fill(pick(LINES.last), map));
  }
  function confetti() {
    const cols = ['#ff5a1f', '#ffd23f', '#14120e', '#1f9d55', '#fffdf8'];
    for (let i = 0; i < 140; i++) {
      const c = el('i'); const s = 8 + Math.random() * 10;
      Object.assign(c.style, { position: 'fixed', left: Math.random() * 100 + 'vw', top: '-20px', width: s + 'px', height: s * 0.5 + 'px', background: pick(cols), zIndex: 50, transform: 'rotate(' + Math.random() * 360 + 'deg)', transition: 'transform 3.5s ease-in, top 3.5s ease-in', pointerEvents: 'none', borderRadius: '2px' });
      document.body.appendChild(c);
      setTimeout(() => { c.style.top = '105vh'; c.style.transform = 'rotate(' + (720 + Math.random() * 720) + 'deg) translateX(' + (Math.random() * 200 - 100) + 'px)'; }, 30 + Math.random() * 900);
      setTimeout(() => c.remove(), 5200);
    }
  }
  /* timers that the controls can pause or skip */
  function schedule(fn, ms) { G.next = fn; if (!G.paused) G.auto = setTimeout(() => { G.next = null; fn(); }, ms); }
  function clearTimers() { clearTimeout(G.timer); clearTimeout(G.auto); G.next = null; }
  $('nextBtn').onclick = () => { const st = G.room.state || {}; if (st.phase === 'q' && G.raceOn && G.rfReady) return toRace({ pd: 'finish' }); if (st.phase === 'q') return reveal(st.r); if (G.next) { const f = G.next; clearTimers(); f(); } };
  $('pauseBtn').onclick = () => { G.paused = !G.paused; $('pauseBtn').textContent = G.paused ? 'Resume' : 'Pause'; if (!G.paused && G.next) { const f = G.next; clearTimers(); f(); } else clearTimeout(G.auto); };
  $('voiceBtn').onclick = () => { voiceOn = !voiceOn; $('voiceBtn').textContent = voiceOn ? 'Voice on' : 'Voice off'; if (!voiceOn) try { speechSynthesis.cancel(); } catch (e) {} };
  /* Dan, 29 Dec: straight back to the lobby from anywhere, same room code, everyone stays joined */
  async function toLobby() {
    clearTimers(); G.revealing = false;
    if (G.raceOn) raceStop();
    document.querySelectorAll('.intro, .polebar, .fast, .toast').forEach((x) => x.remove());
    try { speechSynthesis.cancel(); } catch (e) {}
    await update(R(code), { state: { phase: 'lobby', r: 0 }, scores: null, last: null, answers: null, rounds: null });
    main.innerHTML = ''; drawLobby();
  }
  $('lobbyBtn').onclick = () => { const ph = (G.room.state || {}).phase; if (ph && ph !== 'lobby' && ph !== 'end' && !confirm('End this game and go back to the lobby? Everyone stays in the room.')) return; toLobby(); };
  $('newBtn').onclick = async () => { if (!confirm('Close this room and start a new one?')) return; clearTimers(); sessionStorage.removeItem('liveCode'); try { await remove(R(code)); } catch (e) {} location.reload(); };
  document.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'ArrowRight') { e.preventDefault(); $('nextBtn').click(); } });
  function toast(t) { const d = el('div', 'toast', t); document.body.appendChild(d); setTimeout(() => d.remove(), 4000); }

  /* a refresh mid-game: back to the lobby with the same players and scores kept */
  const st0 = (await get(R(code, 'state'))).val();
  if (st0 && st0.phase !== 'lobby') await update(R(code), { state: { phase: 'lobby', r: 0 } });
}

/* =======================================================================================
   THE PHONES
   ======================================================================================= */
export async function phone() {
  document.body.className = 'ph';
  const main = $('main');
  const params = new URLSearchParams(location.search);
  let code = (params.get('r') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  main.innerHTML = '<p class="muted" style="text-align:center;margin-top:40px">Connecting\u2026</p>';
  try { await connect(); } catch (e) { main.innerHTML = '<div class="panel"><p>Couldn\u2019t connect. Check your signal and refresh.</p></div>'; return; }

  let room = null, off = null, offCols = null, myAns = {};
  const savedName = localStorage.getItem('liveName') || '';
  let myCol = +(localStorage.getItem('liveColour') || -1);

  function joinForm(msg) {
    if (off) { off(); off = null; }
    raceEnd();
    main.innerHTML = '';
    const p = el('div', 'panel');
    p.innerHTML = '<h1>Join the <em>game</em></h1><p class="muted">Enter the code on the big screen and your name.</p>';
    const f = el('form');
    f.innerHTML = '<label class="field">Game code<input class="code" id="jCode" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>' +
      '<label class="field">Your name<input id="jName" maxlength="16" autocomplete="nickname" enterkeyhint="go"></label>' +
      '<div class="field">Pick your colour <span class="muted" id="jColName"></span><small class="muted">It\u2019s your car in the race</small><div class="swatches" id="jCol" role="radiogroup" aria-label="Your colour"></div></div>' +
      '<button class="btn" type="submit">Join</button><p class="err" id="jErr"></p>';
    p.appendChild(f); main.appendChild(p);
    $('jCode').value = code; $('jName').value = savedName;
    /* colours: the ones other players already have are greyed out, live, as people join */
    let taken = {};
    const drawCols = () => {
      const box = $('jCol'); if (!box) return;
      if (myCol >= 0 && taken[myCol]) myCol = -1;
      if (myCol < 0) { myCol = COLOURS.findIndex((_, i) => !taken[i]); }
      box.innerHTML = '';
      COLOURS.forEach(([nm, hex], i) => {
        const b = el('button', 'sw' + (i === myCol ? ' on' : '') + (taken[i] ? ' taken' : '')); b.type = 'button'; b.style.background = hex;
        b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', i === myCol); b.setAttribute('aria-label', nm + (taken[i] ? ', taken by ' + taken[i] : ''));
        b.disabled = !!taken[i]; b.onclick = () => { myCol = i; drawCols(); if (navigator.vibrate) navigator.vibrate(8); };
        box.appendChild(b);
      });
      $('jColName').textContent = myCol >= 0 ? '\u00b7 ' + COLOURS[myCol][0] : '';
    };
    let watching = '';
    const watchCols = () => {
      const c = $('jCode').value.toUpperCase().replace(/[^A-Z]/g, '');
      if (c === watching) return; watching = c;
      if (offCols) { offCols(); offCols = null; }
      taken = {}; drawCols();
      if (c.length !== 4) return;
      offCols = onValue(R(c, 'players'), (snap) => { taken = {}; Object.entries(snap.val() || {}).forEach(([id, pl]) => { if (id !== uid && typeof pl.c === 'number') taken[pl.c] = pl.name; }); drawCols(); }, () => {});
    };
    $('jCode').addEventListener('input', watchCols); watchCols();
    if (msg) $('jErr').textContent = msg;
    (code ? $('jName') : $('jCode')).focus();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const c = $('jCode').value.toUpperCase().replace(/[^A-Z]/g, ''), n = $('jName').value.replace(/\s+/g, ' ').trim().slice(0, 16);
      if (c.length !== 4) return ($('jErr').textContent = 'The code is 4 letters, on the big screen.');
      if (!n) return ($('jErr').textContent = 'Pop your name in.');
      $('jErr').textContent = 'Joining\u2026';
      const r = (await get(R(c))).val();
      if (!r || !r.host) return ($('jErr').textContent = 'No game with that code. Check the big screen.');
      const taken = playersList(r).some((p) => p.id !== uid && p.name.toLowerCase() === n.toLowerCase());
      if (taken) return ($('jErr').textContent = 'Someone\u2019s already called ' + n + '. Add an initial?');
      if (playersList(r).length >= MAX_PLAYERS && !(r.players || {})[uid]) return ($('jErr').textContent = 'Sorry, this game is full (' + MAX_PLAYERS + ' players).');
      if (myCol < 0) return ($('jErr').textContent = 'Pick a colour for your car.');
      if (playersList(r).some((p) => p.id !== uid && p.c === myCol)) return ($('jErr').textContent = 'Someone just took ' + COLOURS[myCol][0] + '. Pick another colour.');
      try { await set(R(c, 'players/' + uid), { name: n, ts: serverTimestamp(), c: myCol }); }
      catch (err) { return ($('jErr').textContent = 'Couldn\u2019t join. Try again.'); }
      if (offCols) { offCols(); offCols = null; }
      localStorage.setItem('liveName', n); localStorage.setItem('liveColour', String(myCol));
      code = c; history.replaceState(null, '', location.pathname + '?r=' + c + (EMU ? '&emu=1' : ''));
      listen();
    };
  }

  let joined = false, lastKey = '';
  function listen() {
    joined = false;
    off = onValue(R(code), (s) => {
      room = s.val();
      if (!room) return joinForm('That game has finished.');
      const mine = (room.players || {})[uid];
      if (!mine) { if (joined) return joinForm('You were removed from the game.'); return; }
      joined = true;
      const inList = playersList(room).some((p) => p.id === uid);
      if (!inList) { remove(R(code, 'players/' + uid)); return joinForm('Sorry, this game is full.'); }
      $('me').hidden = false; $('me').textContent = mine.name; $('me').style.setProperty('--c', COLOURS[colours(room)[uid] || 0][1]); $('me').classList.add('hasdot');
      render();
    });
  }
  function render() {
    const st = room.state || {}, sc = (room.scores || {})[uid] || 0, ls = (room.last || {})[uid] || 0;
    const key = st.phase + ':' + st.r + ':' + st.endsAt + ':' + (st.phase === 'q' && ((room.answers || {})['r' + st.r] || {})[uid] ? 'done' : '') + (st.phase === 'reveal' || st.phase === 'board' ? ':' + sc + ':' + ls + ':' + playersList(room).length : '');
    if (key === lastKey) return;
    lastKey = key;
    const racing = st.phase === 'q' && ((room.rounds || {})['r' + st.r] || {}).k === 'race';
    if (!racing) raceEnd();
    main.innerHTML = '';
    if (st.phase === 'lobby') {
      waitScreen('\ud83d\ude97', 'You\u2019re in, ' + room.players[uid].name + '!', 'Watch the big screen. The game starts soon.');
      const ci = colours(room)[uid] || 0, cl = el('p', 'mycol'); const d = el('i', 'dot'); d.style.background = COLOURS[ci][1];
      cl.appendChild(d); cl.appendChild(document.createTextNode('Your car is ' + COLOURS[ci][0])); main.querySelector('.panel').appendChild(cl);
      return;
    }
    if (st.phase === 'q') return question(st);
    if (st.phase === 'reveal') return result(st);
    if (st.phase === 'board') return result(st, true);
    if (st.phase === 'end') return endScreen();
  }
  function waitScreen(em, title, text) {
    const w = el('div', 'panel wait'); w.innerHTML = '<div class="em">' + em + '</div>';
    w.appendChild(el('h1', null, title)); w.appendChild(el('p', 'muted', text)); main.appendChild(w);
  }
  function question(st) {
    const pub = (room.rounds || {})['r' + st.r]; if (!pub) return waitScreen('\u23f3', 'Get ready\u2026', '');
    if (pub.k === 'race') return racePad(st);
    const done = ((room.answers || {})['r' + st.r] || {})[uid] || myAns['r' + st.r + ':' + st.endsAt];
    const showAt = st.endsAt - st.secs * 1000;
    if (!done && now() < showAt - 100) {
      const w = el('div', 'panel wait introph'); w.appendChild(el('span', 'tag', 'Round ' + st.r + ' of ' + (st.of || '?')));
      w.appendChild(el('h1', null, TITLES[pub.k])); w.appendChild(el('p', 'muted', 'Get ready\u2026'));
      main.appendChild(w);
      setTimeout(() => { lastKey = ''; render(); }, showAt - now());
      return;
    }
    const head = el('div', 'qt'); head.appendChild(el('span', null, 'Round ' + st.r + ' of ' + (st.of || '?')));
    head.appendChild(el('span', null, { more: 'Which costs more?', hilo: 'Higher or Lower?', price: 'Type the price', quiz: 'Trivia', tap: 'Bonus round', order: 'Put them in order' }[pub.k]));
    main.appendChild(head);
    const bar = el('div', 'bar timer'); bar.innerHTML = '<u></u>'; main.appendChild(bar);
    const runBar = () => {
      if (!bar.isConnected) return;
      const left = Math.max(0, st.endsAt - now()), frac = Math.min(1, left / (st.secs * 1000));
      bar.querySelector('u').style.transform = 'scaleX(' + frac + ')'; bar.classList.toggle('low', left < 5000);
      if (left > 0) requestAnimationFrame(runBar);
    };
    runBar();
    if (done) {
      const lab = done.p ? { a: 'A', b: 'B', h: 'Higher', l: 'Lower' }[done.p] : pub.k === 'tap' ? done.v + ' taps' : pub.k === 'order' ? [...done.o].map((x) => x.toUpperCase()).join(' \u2192 ') : gbp(done.v);
      const l = el('div', 'panel locked'); l.innerHTML = '<div class="em">\ud83d\udd12</div>';
      l.appendChild(el('b', null, 'Locked in: ' + lab)); l.appendChild(el('p', 'muted', 'Eyes on the big screen\u2026'));
      main.appendChild(l); return;
    }
    const send = async (ans) => {
      if (now() > st.endsAt + 1500) return;
      myAns['r' + st.r + ':' + st.endsAt] = ans;
      lastKey = ''; render();
      if (navigator.vibrate) navigator.vibrate(30);
      try { await set(R(code, 'answers/r' + st.r + '/' + uid), { ...ans, t: serverTimestamp() }); }
      catch (e) { delete myAns['r' + st.r + ':' + st.endsAt]; lastKey = ''; render(); }
    };
    if (pub.k === 'tap') return tapPad(st, send);
    if (pub.k === 'order') return orderPad(st, pub, send);
    const box = el('div', 'pick');
    if (pub.k === 'quiz') { const ask = el('div', 'askph'); ask.appendChild(el('b', 'qtext', pub.q)); main.appendChild(ask); }
    if (pub.k === 'more' || pub.k === 'quiz') {
      ['a', 'b'].forEach((s) => {
        const b = el('button', s); b.type = 'button';
        b.appendChild(el('span', 'letter', s.toUpperCase())); b.appendChild(el('b', null, pub[s].t));
        b.addEventListener('pointerdown', (e) => { e.preventDefault(); send({ p: s }); }); box.appendChild(b);
      });
    } else if (pub.k === 'hilo') {
      const ask = el('div', 'askph'); ask.appendChild(el('span', 'muted', pub.a.t + ': higher or lower than')); ask.appendChild(el('b', 'num', gbp(pub.ask)));
      main.appendChild(ask);
      [['h', '\u2191 Higher'], ['l', '\u2193 Lower']].forEach(([s, t]) => {
        const b = el('button', s); b.type = 'button'; b.appendChild(el('span', 'big', t));
        b.addEventListener('pointerdown', (e) => { e.preventDefault(); send({ p: s }); }); box.appendChild(b);
      });
    } else {
      const ask = el('div', 'askph'); ask.appendChild(el('span', 'muted', 'What\u2019s the price of the ' + pub.a.t + '?')); main.appendChild(ask);
      /* our own number pad (Dan, 22 Dec: the phone keyboard was clunky) */
      let digits = '';
      const shown = el('div', 'pricein'); shown.innerHTML = '<span>\u00a3</span><b class="num" id="pv">0</b>';
      main.appendChild(shown);
      const pad = el('div', 'kpad');
      const draw = () => { $('pv').textContent = digits ? (+digits).toLocaleString('en-GB') : '0'; lock.disabled = !digits; };
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '000', '0', '\u232b'].forEach((k) => {
        const b = el('button', k === '\u232b' ? 'del' : '', k); b.type = 'button';
        b.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          if (k === '\u232b') digits = digits.slice(0, -1);
          else if (!(k.startsWith('0') && !digits)) digits = (digits + k).slice(0, 7);
          if (navigator.vibrate) navigator.vibrate(8);
          draw();
        });
        pad.appendChild(b);
      });
      main.appendChild(pad);
      const lock = el('button', 'btn lockin', 'Lock it in'); lock.type = 'button';
      lock.onclick = () => { if (digits) send({ v: +digits }); };
      main.appendChild(lock); draw();
      return;
    }
    main.appendChild(box);
  }
  /* the tap bonus: countdown, then one big button for 5 seconds; the count is sent once, at the end */
  let tapState = { key: '', n: 0, sent: false };
  function tapPad(st, send) {
    const key = st.r + ':' + st.endsAt;
    if (tapState.key !== key) tapState = { key, n: 0, sent: false };
    const goAt = st.endsAt - st.secs * 1000 + TAP_READY;
    const ask = el('div', 'askph'); ask.appendChild(el('b', 'qtext', 'Tap the button as many times as you can in ' + TAP_SECS + ' seconds!')); main.appendChild(ask);
    const btn = el('button', 'tapbtn'); btn.type = 'button';
    const big = el('b', 'num', ''); const small = el('span', null, ''); btn.appendChild(big); btn.appendChild(small);
    main.appendChild(btn);
    const finish = () => { if (tapState.sent) return; tapState.sent = true; send({ v: Math.min(TAP_MAX, tapState.n) }); };
    const draw = () => {
      if (!btn.isConnected) return;
      const t = now();
      if (t < goAt) { btn.disabled = true; big.textContent = String(Math.max(1, Math.ceil((goAt - t) / 1000))); small.textContent = 'Get ready\u2026'; }
      else if (t < st.endsAt) { btn.disabled = false; btn.classList.add('go'); big.textContent = String(tapState.n); small.textContent = 'TAP! TAP! TAP!'; }
      else { btn.disabled = true; btn.classList.remove('go'); big.textContent = String(tapState.n); small.textContent = 'Time\u2019s up!'; return finish(); }
      if (!tapState.raf) { tapState.raf = true; requestAnimationFrame(() => { tapState.raf = false; draw(); }); }
    };
    /* timers as well as animation frames, so the count is still sent if the screen stops drawing */
    setTimeout(draw, Math.max(0, goAt - now()) + 20);
    setTimeout(() => { if (!tapState.sent) { finish(); draw(); } }, Math.max(0, st.endsAt - now()) + 30);
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const t = now(); if (t < goAt || t >= st.endsAt) return;
      tapState.n++; big.textContent = String(tapState.n);
      btn.classList.remove('hit'); void btn.offsetWidth; btn.classList.add('hit');
      if (navigator.vibrate) navigator.vibrate(5);
    });
    draw();
  }
  /* Race day: your car on top (drawn by the race itself, in its showroom mode), the item and BOOST buttons, and a
     steering slider along the bottom: where your thumb is on the slider is where your car goes on the road.
     Steering is sent up to 15 times a second, only when it changes; the big screen sends back your position. */
  let RS = { key: '' };
  function raceEnd() {
    if (RS.iv) clearInterval(RS.iv);
    if (RS.offFeed) { try { RS.offFeed(); } catch (e) {} }
    if (RS.clock) cancelAnimationFrame(RS.clock);
    if (RS.onMsg) window.removeEventListener('message', RS.onMsg);
    RS.iv = RS.offFeed = RS.clock = RS.onMsg = null;
  }
  function racePad(st) {
    const key = st.r + ':' + st.endsAt;
    if (RS.key !== key) { raceEnd(); RS = { key, s: 0, i: 0, b: 0, sent: '', touched: false, feed: {}, bz: 0, hit: 0, used: false, boostT: 0 }; }
    raceEnd();
    const goAt = st.endsAt - st.secs * 1000, ci = colours(room)[uid] || 0;
    const w = el('div', 'race');
    const top = el('div', 'rtop');
    const pos = el('div', 'rpos'); pos.innerHTML = '<b class="num">\u2013</b><small></small>'; top.appendChild(pos);
    const clk = el('div', 'rclock num', String(st.secs)); top.appendChild(clk);
    w.appendChild(top);
    const view = el('div', 'rview');
    const fr = el('iframe'); fr.title = 'Your car'; fr.setAttribute('aria-hidden', 'true'); fr.src = '/live/race/?show=' + ci + '&bg=%2310203a&v=2';
    const ph = el('div', 'rph'); ph.innerHTML = '<i class="dot"></i><b>Your car</b><small>' + COLOURS[ci][0] + '</small>'; ph.querySelector('i').style.background = COLOURS[ci][1];
    view.appendChild(ph); view.appendChild(fr);   /* the 3D car fades in once it has loaded; the placeholder covers the gap (and a phone that can't draw 3D) */
    RS.onMsg = (e) => { if (e.source === fr.contentWindow && e.data && e.data.pd === 'showready') view.classList.add('ready'); };
    window.addEventListener('message', RS.onMsg);
    const msg = el('div', 'rmsg'); view.appendChild(msg);
    w.appendChild(view);
    const btns = el('div', 'rbtns');
    const item = el('button', 'ritem'); item.type = 'button'; btns.appendChild(item);
    const boost = el('button', 'rboost'); boost.type = 'button'; btns.appendChild(boost);
    w.appendChild(btns);
    const steer = el('div', 'rsteer'); steer.innerHTML = '<div class="rtrack"><span>\u25c0</span><span>\u25b6</span><i class="rknob"></i></div><p>Slide to steer</p>';
    w.appendChild(steer);
    main.appendChild(w);
    const knob = steer.querySelector('.rknob'), track = steer.querySelector('.rtrack');
    knob.style.background = COLOURS[ci][1];
    const toShow = () => { try { fr.contentWindow.postMessage({ pd: 'show', s: RS.s, boost: RS.feed.bo === 2 || now() < RS.boostT, hit: RS.hit }, location.origin); } catch (e) {} };
    const drawKnob = () => { knob.style.left = 'calc(42px + (100% - 84px) * ' + ((RS.s + 1) / 2).toFixed(3) + ')'; };
    const drawBtns = () => {
      const it = RS.feed.it || '';
      item.disabled = !it; item.innerHTML = it ? '<b>' + (ITEM_NAMES[it] || it) + '</b><small>Tap to use</small>' : '<b>No item</b><small>Drive through \u00a3 tags</small>';
      item.classList.toggle('has', !!it);
      const on = RS.feed.bo === 2 || now() < RS.boostT;
      boost.disabled = RS.used && !on; boost.classList.toggle('on', on); boost.classList.toggle('used', RS.used && !on);
      boost.innerHTML = on ? '<b>\ud83d\ude80 BOOST!</b><small>Hold on\u2026</small>' : RS.used ? '<b>Boost used</b><small>One a race</small>' : '<b>\ud83d\ude80 BOOST</b><small>5 seconds \u00b7 once</small>';
    };
    const send = () => {
      const k = RS.s.toFixed(2) + '|' + RS.i + '|' + RS.b;
      if (k === RS.sent || !RS.touched) return; RS.sent = k; RS.sentAt = now();
      set(ref(db, 'pi/livesteer/' + code + '/' + uid), { s: +RS.s.toFixed(2), i: RS.i, b: RS.b }).catch(() => {});
    };
    const setS = (e) => { const r = track.getBoundingClientRect(); RS.s = Math.max(-1, Math.min(1, ((e.clientX - r.left - 42) / Math.max(1, r.width - 84)) * 2 - 1)); RS.touched = true; drawKnob(); toShow(); };
    steer.addEventListener('pointerdown', (e) => { e.preventDefault(); try { steer.setPointerCapture(e.pointerId); } catch (x) {} setS(e); send(); });
    steer.addEventListener('pointermove', (e) => { if (e.buttons || e.pointerType === 'touch') { setS(e); if (now() - (RS.sentAt || 0) >= 40) send(); } });   /* straight away, at most 25 a second; the timer catches the last move */
    item.addEventListener('pointerdown', (e) => { e.preventDefault(); if (!RS.feed.it || now() < goAt) return; RS.i++; RS.touched = true; RS.feed.it = ''; drawBtns(); send(); if (navigator.vibrate) navigator.vibrate(25); });
    boost.addEventListener('pointerdown', (e) => { e.preventDefault(); if (RS.used || now() < goAt) return; RS.used = true; RS.b++; RS.touched = true; RS.boostT = now() + 5000; drawBtns(); send(); toShow(); if (navigator.vibrate) navigator.vibrate([40, 30, 80]); });
    RS.iv = setInterval(() => { if (!w.isConnected) return raceEnd(); send(); }, 40);
    RS.offFeed = onValue(ref(db, 'pi/livefeed/' + code + '/' + uid), (snap) => {
      const f = snap.val(); if (!f) return;
      const bumped = f.bz && f.bz !== RS.bz; RS.bz = f.bz || 0; RS.feed = f;
      if (bumped) { RS.hit++; if (navigator.vibrate) navigator.vibrate(Math.min(200, f.bz)); }
      pos.querySelector('b').textContent = ord(f.p); pos.querySelector('small').textContent = 'of ' + f.n;
      pos.classList.toggle('lead', f.p === 1);
      if (typeof f.c === 'number' && f.c !== ci) { /* the big screen gave this phone a different colour (two people picked the same one at once) */ knob.style.background = COLOURS[f.c][1]; if (!RS.recol) { RS.recol = true; view.classList.remove('ready'); ph.querySelector('i').style.background = COLOURS[f.c][1]; ph.querySelector('small').textContent = COLOURS[f.c][0]; fr.src = '/live/race/?show=' + f.c + '&bg=%2310203a'; } }
      drawBtns(); toShow();
    }, () => {});
    let lastLab = '';
    const tick = () => {
      if (!w.isConnected) return;
      const t = now(), left = Math.max(0, Math.ceil((st.endsAt - t) / 1000));
      clk.textContent = t < goAt ? st.secs : left; clk.classList.toggle('low', t >= goAt && left <= 10);
      const lab = t < goAt ? (t < goAt - RACE_COUNT ? 'Get ready\u2026 pick your lane' : String(Math.max(1, Math.ceil((goAt - t) / 1000)))) : t < goAt + 900 ? 'GO!' : t >= st.endsAt ? 'Finish! \ud83c\udfc1' : '';
      if (lab !== lastLab) { msg.textContent = lab; msg.classList.toggle('show', !!lab); lastLab = lab; if (lab === 'GO!' && navigator.vibrate) navigator.vibrate(60); }
      if (RS.boostT && t > RS.boostT && !boost.classList.contains('used')) { drawBtns(); toShow(); }
      RS.clock = requestAnimationFrame(tick);
    };
    drawKnob(); drawBtns(); tick();
    fr.addEventListener('load', () => setTimeout(toShow, 300));
  }
  /* Put them in order: drag the rows (or use the arrows), Check, clues after a wrong try */
  let ordState = { key: '' };
  function orderPad(st, pub, send) {
    const key = st.r + ':' + st.endsAt;
    if (ordState.key !== key) ordState = { key, order: ORDER.slice(), tries: 0, lock: [false, false, false, false], clue: '', sent: false };
    const S = ordState, [nonce, hs] = pub.h.split(':'), H = hs.split('.');
    const rightAt = (i, s) => oHash(nonce + i + s) === H[i];
    const finish = () => { if (S.sent) return; S.sent = true; send({ o: S.order.join(''), n: Math.min(ORDER_TRIES, Math.max(1, S.tries)) }); };
    const ask = el('div', 'askph'); ask.appendChild(el('b', 'qtext', 'Drag them into order: cheapest at the top')); main.appendChild(ask);
    const wrap = el('div', 'olist'); main.appendChild(wrap);
    const clue = el('p', 'oclue'); main.appendChild(clue);
    const btn = el('button', 'btn lockin', ''); btn.type = 'button'; main.appendChild(btn);
    const draw = () => {
      wrap.innerHTML = '';
      wrap.appendChild(el('div', 'oend', '\u2b06 Cheapest'));
      S.order.forEach((s, i) => {
        const row = el('div', 'orow' + (S.lock[i] ? ' ok' : '')); row.dataset.i = i;
        const im = el('img'); im.src = pub[s].img || ''; im.alt = ''; row.appendChild(im);
        const t = el('div', 'ot'); t.appendChild(el('span', 'letter', s.toUpperCase())); t.appendChild(el('b', null, pub[s].t)); row.appendChild(t);
        if (S.lock[i]) row.appendChild(el('span', 'otick', '\u2705'));
        else {
          const arr = el('div', 'oarr');
          [['\u25b2', -1], ['\u25bc', 1]].forEach(([lab, dir]) => { const b = el('button', null, lab); b.type = 'button'; b.onclick = (e) => { e.stopPropagation(); move(i, i + dir); }; arr.appendChild(b); });
          row.appendChild(arr); drag(row, i);
        }
        wrap.appendChild(row);
      });
      wrap.appendChild(el('div', 'oend', '\u2b07 Dearest'));
      clue.textContent = S.clue;
      btn.textContent = S.tries ? 'Check again (' + (ORDER_TRIES - S.tries) + ' left)' : 'Check my order';
    };
    const move = (from, to) => {
      if (to < 0 || to > 3 || S.lock[from]) return;
      while (to >= 0 && to <= 3 && S.lock[to]) to += to > from ? 1 : -1;   /* hop over the locked (right) ones */
      if (to < 0 || to > 3) return;
      const x = S.order[from]; S.order[from] = S.order[to]; S.order[to] = x;
      if (navigator.vibrate) navigator.vibrate(8); draw();
    };
    const drag = (row, i) => {
      let y0 = null, id = null;
      row.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) return; y0 = e.clientY; id = e.pointerId; row.setPointerCapture(id); row.classList.add('lift'); });
      row.addEventListener('pointermove', (e) => { if (y0 == null) return; row.style.transform = 'translateY(' + (e.clientY - y0) + 'px)'; });
      const end = (e) => {
        if (y0 == null) return;
        const dy = e.clientY - y0, h = row.offsetHeight + 8; y0 = null; row.classList.remove('lift'); row.style.transform = '';
        const to = Math.max(0, Math.min(3, i + Math.round(dy / h)));
        if (to !== i) { const x = S.order.splice(i, 1)[0]; S.order.splice(to, 0, x);
          /* keep the locked ones where they are */
          const fixed = S.order.slice(); [0, 1, 2, 3].forEach((j) => { if (S.lock[j] && !rightAt(j, fixed[j])) { const k = fixed.findIndex((v, m) => rightAt(j, v) && m !== j); if (k >= 0) { const t = fixed[j]; fixed[j] = fixed[k]; fixed[k] = t; } } });
          S.order = fixed; if (navigator.vibrate) navigator.vibrate(8); }
        draw();
      };
      row.addEventListener('pointerup', end); row.addEventListener('pointercancel', end);
    };
    btn.onclick = () => {
      if (S.sent) return;
      S.tries++;
      const ok = S.order.map((s, i) => rightAt(i, s)), n = ok.filter(Boolean).length;
      if (n === 4) { S.clue = ''; if (navigator.vibrate) navigator.vibrate([20, 40, 20]); return finish(); }
      if (S.tries >= ORDER_TRIES) return finish();
      S.lock = ok;
      if (S.tries === 1) S.clue = (n ? n + ' of 4 in the right place. They\u2019re locked green \u2705' : 'None in the right place yet! \ud83d\ude05') + ' Try again.';
      else {
        /* second clue: name the right spot for one car that's still wrong */
        const j = [0, 3, 1, 2].find((p) => !ok[p]); const s = ORDER.find((x) => rightAt(j, x));
        S.clue = n + ' of 4 right. Clue: ' + pub[s].t + ' is the ' + ['cheapest', '2nd cheapest', '2nd dearest', 'dearest'][j] + ' \ud83d\udc40';
      }
      if (navigator.vibrate) navigator.vibrate(60); draw();
    };
    /* time's up: whatever order is showing counts */
    setTimeout(() => { if (!S.sent && btn.isConnected) { S.tries = Math.max(1, S.tries); finish(); } }, Math.max(0, st.endsAt - now() - 400));
    draw();
  }
  function result(st, board) {
    const pub = (room.rounds || {})['r' + st.r] || {}, ans = ((room.answers || {})['r' + st.r] || {})[uid];
    const pts = ((room.last || {})[uid]) || 0, rows = standings(room), pos = rows.findIndex((p) => p.id === uid) + 1, total = ((room.scores || {})[uid]) || 0;
    const w = el('div', 'panel res');
    let em, title, line = '';
    if (pub.k === 'race') {
      const p = RS.feed && RS.feed.p, n = RS.feed && RS.feed.n;
      em = p === 1 ? '\ud83c\udfc6' : p && p <= 3 ? '\ud83c\udfc1' : '\ud83d\ude97'; title = p ? 'You finished ' + ord(p) + '!' : 'Race over!';
      line = p === 1 ? 'Winner winner. Nobody could catch you.' : p && n && p === n && n > 2 ? 'Last, but you looked good doing it.' : 'Points for everyone, more the higher you finish.';
    }
    else if (!ans) { em = '\u23f0'; title = 'Too slow!'; line = 'No answer this round.'; }
    else if (pub.k === 'order') {
      const o = ORDER.filter((s) => pub[s] && pub[s].p).sort((x, y) => pub[x].p - pub[y].p).join('');
      const right = o.length === 4 ? [...ans.o].filter((s, i) => s === o[i]).length : 0, perfect = right === 4;
      em = perfect ? '\ud83c\udfaf' : right >= 2 ? '\ud83d\udc4c' : '\ud83d\ude05';
      title = perfect ? (ans.n === 1 ? 'Perfect, first time!' : 'Got there in ' + ans.n + ' tries!') : right + ' of 4 in the right place';
      if (o.length === 4) { const ol = el('ol', 'oans'); [...o].forEach((s, i) => { const li = el('li', ans.o[i] === s ? 'ok' : ''); li.appendChild(el('span', null, pub[s].t)); li.appendChild(el('b', 'num', gbp(pub[s].p))); ol.appendChild(li); }); w.oans = ol; }
    }
    else if (pub.k === 'tap') { em = '\ud83d\udc46'; title = ans.v + ' tap' + (ans.v === 1 ? '' : 's') + '!'; line = TAP_PTS + ' points a tap.'; }
    else if (pub.k === 'price') {
      const p = pub.a && pub.a.p, d = p ? Math.abs(ans.v - p) / p : null;
      em = d != null && d < 0.05 ? '\ud83c\udfaf' : d != null && d < 0.15 ? '\ud83d\udc4c' : '\ud83d\ude05';
      title = d == null ? 'Locked in' : d < 0.005 ? 'Spot on!' : (d * 100).toFixed(d < 0.1 ? 1 : 0) + '% off';
      line = 'You said ' + gbp(ans.v) + (p ? ', it was ' + gbp(p) : '') + '.';
    } else if (pts > 0) { em = '\u2705'; title = pick(['Correct!', 'Nailed it!', 'Get in!']); }
    else { em = '\u274c'; title = pick(['Not this time', 'Unlucky!', 'Nope!']); }
    w.innerHTML = '<div class="em">' + em + '</div>';
    w.appendChild(el('b', null, title));
    if (pub.k === 'quiz' && pub.fact) line = pub.fact;
    if (line) w.appendChild(el('p', 'muted', line));
    if (w.oans) w.appendChild(w.oans);
    w.appendChild(el('div', 'pts num', '+' + pts + ' pts'));
    if (pub.f === uid && pub.k === 'race') w.appendChild(el('div', 'fastme', '\ud83c\udfc6 Race winner! (+' + FAST_BONUS + ' included)'));
    else if (pub.f === uid) w.appendChild(el('div', 'fastme', pub.k === 'tap' ? '\ud83d\udc46 Top tapper! (+' + FAST_BONUS + ' included)' : '\u26a1 Fastest fingers! (+' + FAST_BONUS + ' included)'));
    const s = el('div', 'stat');
    s.innerHTML = '<div class="num">' + total.toLocaleString('en-GB') + '<small>Points</small></div><div class="num">' + (pos ? ord(pos) : '-') + '<small>of ' + rows.length + '</small></div>';
    w.appendChild(s);
    main.appendChild(w);
  }
  function endScreen() {
    const rows = standings(room), pos = rows.findIndex((p) => p.id === uid) + 1, me = rows[pos - 1] || { score: 0 };
    const em = pos === 1 ? '\ud83c\udfc6' : pos === 2 ? '\ud83e\udd48' : pos === 3 ? '\ud83e\udd49' : pos === rows.length && rows.length > 3 ? '\ud83e\udd61' : '\ud83d\ude97';
    const msg = pos === 1 ? 'You won! Car pricing legend.' : pos <= 3 ? 'On the podium!' : pos === rows.length && rows.length > 3 ? 'Last place. Someone had to be.' : 'Good effort!';
    waitScreen(em, ord(pos) + ' of ' + rows.length, msg + ' ' + me.score.toLocaleString('en-GB') + ' points.');
    const a = el('a', 'btn ghost', 'Play the daily game'); a.href = '/?utm_source=live&utm_medium=party'; a.style.display = 'block'; a.style.textAlign = 'center'; a.style.textDecoration = 'none'; a.style.marginTop = '14px';
    main.appendChild(a);
  }

  if (code) {
    const r = (await get(R(code))).val();
    if (r && (r.players || {})[uid]) { listen(); return; }
  }
  joinForm(code && !(await get(R(code, 'host'))).exists() ? 'No game with that code. Check the big screen.' : '');
}
