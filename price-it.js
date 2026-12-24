/* price-it.js - Price It, the daily car price challenge (Dan, 19 December 2026).
 *
 * Two kinds of car:
 *   stock ('h' + listing id): a used car for sale on the forecourt. Real retail price to beat.
 *          30 seconds. Today's car is the same for everybody (pickDaily, or Dan's pin at
 *          pi/daily/<date>); Dan's pick of the week (pi/weekly/<ISO week>, otherwise the
 *          wildest M car) has its own slot on the home screen, and any other stock car can be
 *          played from "More from the forecourt".
 *   crowd ('c' + push id): a car the public put up and Dan approved in price-it-admin.html.
 *          No right answer: the crowd is the answer, beside the owner's own figure. 45 seconds,
 *          60 if the owner said it is modified, when you also guess what the mods cost.
 *
 * Firebase (database.rules.json, section "pi") enforces the important parts: one guess per
 * person per car, the clock is the server's (a start time is written when the car appears and a
 * guess after the limit is refused), nobody sees the crowd until they have guessed, and nothing
 * uploaded is public until Dan approves it. If Firebase cannot be reached the stock game still
 * works on this phone alone, it just has no crowd to compare with.
 */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js';
import { getDatabase, ref, get as rawGet, set as rawSet, update as rawUpdate, push, onValue, serverTimestamp, query, orderByChild, limitToLast } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js';
import { ensureSignedIn } from './staff-auth.js';
/* Busy days (adverts): if the database is slow or full, the game carries on rather than wait.
   Every read and write gives up after a few seconds; callers already fall back to playing on
   the phone alone (the guess still counts here, it just isn't shared). */
const within = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timed out')), ms))]);
const get = (r) => within(rawGet(r), 8000);
const set = (r, v) => within(rawSet(r, v), 8000);
const update = (r, v) => within(rawUpdate(r, v), 10000);
import { LIFE as BONUS_LIFE, DUELS as BONUS_DUELS } from './more-bonus.js?v=2';
import { STOCK, STOCK_BY, loadStock, details, pickDaily, rankWeekly, rankStarters, isoWeek, hash, ukDate, forSale, hasPhotos } from './price-it-stock.js';

const FB_CONFIG = { apiKey: 'AIzaSyB3OT3aCyLYlQ3STi94HrgSHUZzf6v8T3E', authDomain: 'forecourt-1b6bc.firebaseapp.com', databaseURL: 'https://forecourt-1b6bc-default-rtdb.europe-west1.firebasedatabase.app', projectId: 'forecourt-1b6bc', storageBucket: 'forecourt-1b6bc.firebasestorage.app', messagingSenderId: '1073459223252', appId: '1:1073459223252:web:d65abed953fc641fc7b941' };
const WA = '447827138197';
const FORMSPREE = 'https://formspree.io/f/xqewleog';
const LAUNCH = '2026-12-19';          /* Price It #1 */
/* TEST VERSION (Dan, 19 December: "a link with some test data in, so I can send to my friend and
   partner to test the concept"). While true, nothing touches Firebase: other players' guesses
   are made up (fakeGuesses), three sample owner cars are shown, an upload goes live on that phone
   only, and the email box signs nobody up. Set to false once database.rules.json is deployed. */
const TEST = false;
/* Moved from dan-sells.co.uk/price-it.html to whatstheprice.co.uk on 21 December 2026. The old
   address forwards here with ?mv=<the player's pi* localStorage>, so points, streaks and the cars
   they've played come with them. Only keys starting "pi" are taken, only into empty slots. */
(function () {
  try {
    const u = new URL(location.href), mv = u.searchParams.get('mv');
    if (!mv) return;
    const o = JSON.parse(decodeURIComponent(escape(atob(mv.replace(/-/g, '+').replace(/_/g, '/')))));
    if (o && typeof o === 'object') Object.keys(o).forEach((k) => { if (/^pi[A-Za-z]{1,20}$/.test(k) && typeof o[k] === 'string' && o[k].length < 50000 && localStorage.getItem(k) == null) localStorage.setItem(k, o[k]); });
    u.searchParams.delete('mv'); history.replaceState(null, '', u.pathname + u.search + u.hash);
  } catch (e) {}
})();
const SECS = { stock: 30, crowd: 45, modded: 60 };
const GBP = '\u00a3';

/* ---------------- small helpers ---------------- */
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const money = (n) => GBP + Math.round(n).toLocaleString('en-GB');
const digits = (s) => parseInt(String(s || '').replace(/[^\d]/g, ''), 10) || 0;
const ga = (name, p) => { try { window.gtag && window.gtag('event', name, p || {}); } catch (e) {} };
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};
function toast(msg, ms) {
  const t = el('div', 'toast', msg); document.body.appendChild(t);
  setTimeout(() => t.remove(), ms || 2600);
}
/* ---------------- sounds (Dan, 19 December: "fun noises when people are close") ----------------
   Made in the browser with Web Audio, so there are no sound files to load. Off with the speaker
   button in the header (remembered). Phones that vibrate also buzz on a close guess. */
const SFX = (() => {
  let ac = null, on = store.get('piSound', true);
  const ctx = () => { if (!on) return null; try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); } catch (e) { return null; } return ac; };
  function tone(f, t0, dur, type, vol, slideTo) {
    const a = ctx(); if (!a) return;
    const o = a.createOscillator(), g = a.createGain(), t = a.currentTime + t0;
    o.type = type || 'sine'; o.frequency.setValueAtTime(f, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol || 0.18, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur + 0.05);
  }
  const buzzPhone = (pattern) => { try { on && navigator.vibrate && navigator.vibrate(pattern); } catch (e) {} };
  const api = {
    go() { tone(523, 0, 0.12, 'triangle', 0.14); tone(784, 0.09, 0.18, 'triangle', 0.14); },
    tick(n) { tone(880 + (5 - n) * 110, 0, 0.07, 'square', 0.06); },
    lock() { tone(220, 0, 0.08, 'square', 0.08); tone(440, 0.05, 0.1, 'triangle', 0.1); },
    buzz() { tone(160, 0, 0.45, 'sawtooth', 0.1, 90); },
    result(blocks, guessed) {
      if (!guessed) return;
      if (blocks >= 5) {           /* bang on: a little fanfare */
        [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.09, 0.3, 'triangle', 0.16));
        tone(1319, 0.4, 0.5, 'sine', 0.12); buzzPhone([60, 40, 60, 40, 140]);
      } else if (blocks >= 3) {    /* close: bright chime */
        [659, 880, 1175].forEach((f, i) => tone(f, i * 0.1, 0.28, 'sine', 0.15)); buzzPhone([50, 40, 80]);
      } else if (blocks >= 1) {    /* in the ballpark: two soft notes */
        tone(440, 0, 0.2, 'sine', 0.13); tone(554, 0.14, 0.26, 'sine', 0.13);
      } else {                     /* miles out: the sad trombone */
        [392, 370, 349].forEach((f, i) => tone(f, i * 0.28, 0.3, 'sawtooth', 0.07));
        tone(330, 0.84, 0.7, 'sawtooth', 0.07, 300);
      }
    },
    get on() { return on; },
    set on(v) { on = !!v; store.set('piSound', on); if (on) api.go(); }
  };
  return api;
})();
function bindSound() {
  const b = $('sndBtn'); if (!b) return;
  const draw = () => { b.setAttribute('aria-pressed', String(SFX.on)); b.setAttribute('aria-label', SFX.on ? 'Sound on' : 'Sound off'); b.innerHTML = SFX.on ? '&#128266;' : '&#128263;'; };
  b.onclick = () => { SFX.on = !SFX.on; draw(); };
  draw();
}

function dayNo(date) { return Math.round((Date.parse(date) - Date.parse(LAUNCH)) / 864e5) + 1; }
function prettyDate(date) { return new Date(date + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); }
function median(a) { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
/* price fields: digits only, shown with commas, caret kept at the end */
function moneyInput(inp) {
  inp.addEventListener('input', () => { const n = digits(inp.value); inp.value = n ? n.toLocaleString('en-GB') : ''; });
}

/* ---- our own number pad on phones (Dan, 21 Dec 2026: "when guessing the price can we make it
   better, without the keyboard going over half the screen immediately?"). On a touch screen the
   price boxes are read-only, so the phone keyboard never opens, and a pad sits under them: 0-9,
   000 for the thousands, delete, and nudges of 250 and 1,000. On a computer you type as before. */
const TOUCH = matchMedia('(pointer: coarse)').matches;
if (TOUCH) document.body.classList.add('touch');
function keypad(inputs, before) {
  if (!TOUCH) return;
  let target = inputs[0];
  const live = () => inputs.filter((i) => i.offsetParent !== null);
  const pick = (inp) => { target = inp; inputs.forEach((i) => i.closest('.price').classList.toggle('kpon', i === inp)); };
  const cur = () => (live().includes(target) ? target : live()[0] || inputs[0]);
  const put = (inp, n) => { n = Math.max(0, Math.min(9999999, Math.round(n))); inp.value = n ? n.toLocaleString('en-GB') : ''; pick(inp); };
  const buzz = () => { try { navigator.vibrate && navigator.vibrate(8); } catch (e) {} };
  inputs.forEach((inp) => {
    inp.readOnly = true; inp.setAttribute('inputmode', 'none');
    inp.addEventListener('focus', () => pick(inp));
    inp.addEventListener('click', () => pick(inp));
  });
  const nud = el('div', 'kpn');
  [[-1000, '\u2212\u00a31k'], [-250, '\u2212\u00a3250'], [250, '+\u00a3250'], [1000, '+\u00a31k']].forEach(([d, t]) => {
    const b = el('button', null, t); b.type = 'button';
    b.onclick = () => { const i = cur(); put(i, digits(i.value) + d); buzz(); };
    nud.appendChild(b);
  });
  const pad = el('div', 'kp');
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '000', '0', 'del'].forEach((k) => {
    const b = el('button', k === '000' ? 'k0' : null, k === 'del' ? '\u232b' : k); b.type = 'button';
    if (k === 'del') b.setAttribute('aria-label', 'Delete');
    b.onclick = () => {
      const i = cur(); let v = String(digits(i.value) || '');
      if (k === 'del') v = v.slice(0, -1);
      else if (v || k !== '000' && k !== '0') v = (v + k).slice(0, 7);
      put(i, Number(v) || 0); buzz();
    };
    pad.appendChild(b);
  });
  before.parentNode.insertBefore(nud, before);
  before.parentNode.insertBefore(pad, before);
}

/* ---------------- Firebase (optional: the stock game works without it) ---------------- */
let app = null, db = null, uid = null, offset = 0, fbReady = null;
function fb() {
  if (TEST) return Promise.resolve(false);
  if (fbReady) return fbReady;
  fbReady = (async () => {
    try {
      app = initializeApp(FB_CONFIG, 'price-it');
      db = getDatabase(app);
      onValue(ref(db, '.info/serverTimeOffset'), (s) => { offset = s.val() || 0; });
      const u = await within(ensureSignedIn(app), 8000);
      uid = u ? u.uid : null;
      return !!uid;
    } catch (e) { console.warn('Price It: playing offline', e); return false; }
  })();
  return fbReady;
}
const serverNow = () => Date.now() + offset;

/* Dan's pick of the week: his pin at pi/weekly/<ISO week>, otherwise the most powerful M car
   on the forecourt (rankWeekly), so the slot is never empty when he forgets. */
let WEEKLY = null, WEEKLY_NOTE = '';
async function weeklyCar() {
  await loadStock();
  if (await fb()) {
    try {
      const pin = (await get(ref(db, 'pi/weekly/' + isoWeek()))).val();
      if (pin && STOCK_BY[pin.id]) { WEEKLY_NOTE = pin.note || ''; return STOCK_BY[pin.id]; }
    } catch (e) {}
  }
  WEEKLY_NOTE = '';
  return (await rankWeekly()).auto;
}
async function todaysCar() {
  await loadStock(); await details();
  const date = ukDate();
  if (await fb()) {
    try {
      const pin = (await get(ref(db, 'pi/daily/' + date))).val();
      if (pin && STOCK_BY[pin.id]) return STOCK_BY[pin.id];
    } catch (e) {}
  }
  if (!WEEKLY) WEEKLY = await weeklyCar();
  return pickDaily(date, WEEKLY && WEEKLY.key);
}

/* ---------------- crowd cars ---------------- */
/* owners who keep their mods figure private (Dan, 21 Dec): players still guess it, but see a
   hint instead of the number. The public card only holds a rounded figure (price-it-admin.html
   and price-it-approve.mjs round it), so the exact spend is never in what browsers download. */
function modsSay(guess, actual, seed) {
  if (!guess) return 'You ran out of time on that one. They\u2019re keeping it quiet anyway \ud83e\udd2b';
  const r = guess / actual;
  const pick = (a) => a[Math.abs(Math.round(seed * 7 + guess)) % a.length];
  if (r >= 0.9 && r <= 1.1) return pick(['Pretty close! \ud83d\udc40', 'Scary close. Have you seen the receipts? \ud83d\ude33', 'Bang on, near enough. Nice eye.', 'That\u2019s about the size of it \ud83d\udc4c']);
  if (r >= 0.75 && r < 0.9) return pick(['Close, but it was a bit more than that.', 'Warm. Add a little bit more \ud83d\udcb8', 'Nearly. The invoices say a bit more.']);
  if (r > 1.1 && r <= 1.35) return pick(['Close, but not quite that much.', 'Warm, just a touch less than that.', 'Nearly! It wasn\u2019t quite that bad.']);
  if (r >= 0.45 && r < 0.75) return pick(['I wish it was that little \ud83d\ude05', 'Ha! If only. Quite a bit more than that.', 'Don\u2019t tell my other half, but it was more than that \ud83e\udd2b']);
  if (r < 0.45) return pick(['Ha! Add a zero and you\u2019re getting warmer \ud83d\ude02', 'Way off. Mods aren\u2019t cheap, mate!', 'Bless you. A lot more than that \ud83d\udcb8\ud83d\udcb8']);
  if (r > 1.35 && r <= 2) return pick(['Steady on, it wasn\u2019t that much!', 'Whoa, I\u2019m not made of money \ud83d\ude05', 'Less than that, thankfully.']);
  return pick(['Whoa! Way less than that, I\u2019m not a millionaire \ud83d\ude02', 'Calm down, it\u2019s not a race car!', 'You think I\u2019m minted? Much less than that.']);
}
/* collab partners (Dan, 21 Dec): an owner can add their Instagram or TikTok handle. Neither
   platform lets a website follow someone in place, so the buttons open the profile (in the app on
   a phone, where they tap Follow) and the game is still here when they come back. */
function handle(h, max) {
  h = String(h || '').trim().replace(/^@/, '');
  return new RegExp('^[A-Za-z0-9._]{1,' + max + '}$').test(h) ? h : '';
}
function followCard(car) {
  const box = $('rFollow'); box.innerHTML = '';
  if (!car || car.kind !== 'crowd' || (!car.ig && !car.tt)) { box.hidden = true; return; }
  const who = el('div', 'who'); who.appendChild(document.createTextNode('This car belongs to'));
  who.appendChild(el('b', null, '@' + (car.ig || car.tt)));
  const fb = el('div', 'fb');
  const btn = (href, label, cls) => {
    const a = el('a', cls, label); a.href = href; a.target = '_blank'; a.rel = 'noopener';
    fb.appendChild(a);
  };
  if (car.ig) btn('https://www.instagram.com/' + encodeURIComponent(car.ig) + '/', 'Follow on Instagram', 'ig');
  if (car.tt) btn('https://www.tiktok.com/@' + encodeURIComponent(car.tt), car.ig ? 'TikTok' : 'Follow on TikTok', 'tt');
  box.appendChild(who); box.appendChild(fb); box.hidden = false;
}
const CROWD_BY = {};
function crowdFromCard(key, c) {
  const car = {
    kind: 'crowd', key, title: [c.make, c.model].filter(Boolean).join(' '), make: c.make, model: c.model,
    year: c.year, mileage: c.mileage, fuel: c.fuel || '', gearbox: c.gearbox || '', colour: c.colour || '',
    owner: c.owner || 0, mods: c.mods || 0, modlist: c.modlist || '', thumb: c.thumb,
    ig: handle(c.ig, 30), tt: handle(c.tt, 24), modsHide: !!c.modsHide,
    bits: String(c.spec || '').split('|').map((s) => s.trim()).filter(Boolean).slice(0, 8),
    images: [c.thumb], ts: c.ts || 0
  };
  CROWD_BY[key] = car;
  return car;
}
/* ---- test data ---- */
function rnd(seed) { let x = hash(seed) || 1; return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return ((x >>> 0) % 100000) / 100000; }; }
/* a believable crowd: most guesses near the price, people lowball a little, a few wild ones */
function fakeGuesses(car) {
  const r = rnd('g' + car.key), centre = car.kind === 'stock' ? car.price : (car.owner || 10000) * (0.88 + r() * 0.2);
  const n = 14 + Math.floor(r() * 40), out = [];
  for (let i = 0; i < n; i++) {
    const g = (r() + r() + r() - 1.5) * 0.28, wild = r() < 0.06 ? (r() < 0.5 ? 0.55 : 1.6) : 1;
    const p = Math.round(centre * (0.96 + g) * wild / 50) * 50;
    const o = { p: Math.max(500, p), m: 0, me: false };
    if (car.mods) o.m = Math.round(car.mods * (0.5 + r() * 0.9) / 50) * 50;
    out.push(o);
  }
  const mine = store.get('piPlays', {})[car.key];
  if (mine && mine.p) out.push({ p: mine.p, m: mine.m || 0, me: true });
  return out;
}
function testCrowd() {
  const picks = [
    { make: 'Volkswagen', model: 'Golf GTI', year: 2017, mileage: 61000, fuel: 'Petrol', gearbox: 'Manual', colour: 'White', owner: 13500, spec: 'Full service history | New tyres | Heated seats', from: 'vw' },
    { make: 'BMW', model: 'M140i', year: 2018, mileage: 48000, fuel: 'Petrol', gearbox: 'Automatic', colour: 'Black', owner: 21000, mods: 4800, modsHide: true, ig: 'instagram', tt: 'tiktok', modlist: 'Stage 2 remap, exhaust, coilovers, 19in wheels', spec: 'Harman Kardon | Heated seats', from: '1' },
    { make: 'BMW', model: '320d M Sport Touring', year: 2019, mileage: 72000, fuel: 'Diesel', gearbox: 'Automatic', colour: 'Grey', owner: 15800, spec: 'One owner | Tow bar | Panoramic roof', from: '3' }
  ];
  /* sample photos: older forecourt cars, so no real member of the public is shown */
  const pool = STOCK.filter((c) => c.card).sort((a, b) => a.year - b.year || a.price - b.price);
  const out = picks.map((c, i) => {
    const src = pool[i * 3] || pool[0] || {}, photo = src.card ? [src.card] : (src.images || ['']);   /* same-site copy, so share pictures can be tested */
    return crowdFromCard('c-Ntest' + i + 'xxxxxxxxxxxxx'.slice(0, 13), Object.assign({}, c, { thumb: photo[0], ts: Date.now() - i * 36e5 }));
  });
  const mine = store.get('piTestCars', {});
  Object.keys(mine).forEach((k) => out.unshift(crowdFromCard(k, mine[k])));
  return out;
}
/* cars this player reported are left out of every list on their phone (reportSheet) */
async function loadCrowd(n) {
  const hidden = store.get('piHidden', {});
  return (await loadCrowdAll(n)).filter((c) => !hidden[c.key]);
}
async function loadCrowdAll(n) {
  if (TEST) { await loadStock(); return testCrowd(); }
  if (!(await fb())) return [];
  try {
    const snap = await get(query(ref(db, 'pi/cards'), orderByChild('ts'), limitToLast(n || 60)));
    const out = [];
    snap.forEach((ch) => { out.push(crowdFromCard(ch.key, ch.val())); });
    return out.reverse();
  } catch (e) { return []; }
}
/* "Report this car" (Dan, 24 Dec 2026: Google Play's user-generated content policy needs a way
   to report what other players upload). Every owner's car has the link, on the guessing screen and
   the results. A report hides the car on this phone straight away, and is saved at
   pi/reports/<car>/<uid> (one per player per car, only Dan can read them, database.rules.json).
   scripts/price-it-mail.js emails Dan within the hour so he can take the car down in
   price-it-admin.html. Live game nicknames are covered by the host's Remove button. */
const REPORT_WHY = [
  ['photo', 'Rude or offensive photo'],
  ['person', 'Shows a person, or someone\u2019s private details'],
  ['wrong', 'Not a real car, or fake details'],
  ['spam', 'Spam or advertising'],
  ['other', 'Something else']
];
function reportLink(box, car) {
  box.innerHTML = '';
  if (!car || car.kind !== 'crowd') { box.hidden = true; return; }
  const b = el('button', 'reportlink', '\u2691 Report this car'); b.type = 'button';
  b.onclick = () => reportSheet(car);
  box.appendChild(b); box.hidden = false;
}
function reportSheet(car) {
  const back = el('div', 'rsheet');
  back.setAttribute('role', 'dialog'); back.setAttribute('aria-modal', 'true'); back.setAttribute('aria-label', 'Report this car');
  const box = el('div', 'rbox');
  box.appendChild(el('h3', null, 'Report this car'));
  box.appendChild(el('p', 'carsub', 'What\u2019s wrong with it? We\u2019ll check it, and you won\u2019t see it again.'));
  let why = '';
  const list = el('div', 'rwhy');
  const note = el('textarea', 'rnote'); note.maxLength = 200; note.rows = 2; note.placeholder = 'Tell us a bit more (optional)'; note.hidden = true;
  const row = el('div', 'row');
  const cancel = el('button', 'btn', 'Cancel'); cancel.type = 'button';
  const send = el('button', 'btn primary', 'Send report'); send.type = 'button'; send.disabled = true;
  REPORT_WHY.forEach(([k, label]) => {
    const o = el('button', 'ropt', label); o.type = 'button'; o.setAttribute('aria-pressed', 'false');
    o.onclick = () => {
      why = k; send.disabled = false; note.hidden = k !== 'other';
      list.querySelectorAll('.ropt').forEach((x) => x.setAttribute('aria-pressed', String(x === o)));
      if (k === 'other') note.focus();
    };
    list.appendChild(o);
  });
  box.appendChild(list); box.appendChild(note);
  row.appendChild(cancel); row.appendChild(send); box.appendChild(row);
  back.appendChild(box); document.body.appendChild(back);
  const close = () => { back.remove(); document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc);
  cancel.onclick = close;
  back.onclick = (e) => { if (e.target === back) close(); };
  send.onclick = async () => {
    send.disabled = true; send.textContent = 'Sending\u2026';
    const hidden = store.get('piHidden', {}); hidden[car.key] = Date.now(); store.set('piHidden', hidden);
    let ok = !!TEST;
    if (!TEST && await fb()) {
      const rec = { why, ts: serverTimestamp() };
      const n = note.value.trim().slice(0, 200);
      if (why === 'other' && n) rec.note = n;
      try { await set(ref(db, 'pi/reports/' + car.key + '/' + uid), rec); ok = true; }
      catch (e) { ok = /permission/i.test(String(e && e.message)); /* already reported from this phone */ }
    }
    ga('report_car', { why });
    close();
    toast(ok ? 'Thanks. We\u2019ll check it, and you won\u2019t see that car again.' : 'Couldn\u2019t send that just now, but you won\u2019t see that car again.', 4200);
    go('home');
  };
}
async function crowdCar(key) {
  if (CROWD_BY[key]) return CROWD_BY[key];
  if (TEST) { await loadCrowd(); return CROWD_BY[key] || null; }
  if (!(await fb())) return null;
  const c = (await get(ref(db, 'pi/cards/' + key))).val();
  return c ? crowdFromCard(key, c) : null;
}
async function fullPhotos(car) {
  if (car.kind !== 'crowd' || car.photosLoaded || TEST) return;
  try {
    const p = (await get(ref(db, 'pi/photos/' + car.key))).val();
    const list = p ? Object.keys(p).sort().map((k) => p[k]) : [];
    if (list.length) car.images = list;
    car.photosLoaded = true;
  } catch (e) {}
}

/* ---------------- routing ---------------- */
const SCREENS = ['home', 'intro', 'play', 'reveal', 'crowd', 'upload', 'sent', 'mine', 'beat', 'spot', 'more', 'hilo'];
let timer = null;
function show(name) {
  SCREENS.forEach((s) => { $('s-' + s).hidden = s !== name; });
  document.body.classList.toggle('on-play', name === 'play');
  document.body.classList.toggle('on-reveal', name === 'reveal');
  document.querySelectorAll('[data-go]').forEach((b) => {
    if (b.tagName === 'BUTTON') b.setAttribute('aria-current', b.dataset.go === name ? 'page' : 'false');
  });
  if (name !== 'play' && timer) { cancelAnimationFrame(timer); timer = null; }
  if (name !== 'spot' && SPOT) spotStop();
  if (name !== 'more' && MORE) moreStop();
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}
function go(name) {
  BEAT = null;
  if (name === 'home') return home();
  if (name === 'crowd') return crowdScreen();
  if (name === 'upload') return uploadScreen();
  if (name === 'mine') return mineScreen();
  if (name === 'spot') return spotScreen();
  if (name === 'more') return moreScreen(false);
  if (name === 'hilo') return hiloScreen();
  show(name);
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-go]');
  if (!b) return;
  e.preventDefault();
  history.pushState({}, '', b.dataset.go === 'home' ? '/' : '/#' + b.dataset.go);
  go(b.dataset.go);
});
window.addEventListener('popstate', route);

/* ---------------- stats on this phone ---------------- */
function stats() { return store.get('piStats', { played: 0, best: null, streak: 0, lastDaily: '', total: 0 }); }
function recordPlay(car, p, isDaily) {
  const plays = store.get('piPlays', {});
  plays[car.key] = { p, at: Date.now() };
  store.set('piPlays', plays);
  const s = stats();
  s.played++;
  if (car.kind === 'stock' && p > 0) {
    const d = Math.abs(p - car.price) / car.price;
    if (s.best == null || d < s.best) s.best = d;
    s.total += points(d);
  }
  if (isDaily) {
    const today = ukDate(), y = ukDate(new Date(Date.now() - 864e5));
    if (s.lastDaily !== today) { s.streak = s.lastDaily === y ? s.streak + 1 : 1; s.lastDaily = today; }
  }
  store.set('piStats', s);
}
/* running points on this phone: forecourt cars up to 1000 (recordPlay), owners' cars up to 500 */
function addPoints(n) { const s = stats(); s.total = (s.total || 0) + n; store.set('piStats', s); drawPoints(true); }
function drawPoints(bump) {
  const b = $('ptsBadge'), t = stats().total || 0;
  if (!b) return; b.hidden = !t; b.textContent = t.toLocaleString('en-GB') + ' pts';
  if (bump) { b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }
}
function totLine(got, after) {
  const old = document.getElementById('rTot'); if (old) old.remove();
  const s = stats(), p = el('p', 'totline'); p.id = 'rTot';
  const t = titleFor(s.total || 0);
  p.innerHTML = (got ? '+' + got.toLocaleString('en-GB') + ' this time. ' : '') + 'You\u2019re on <b>' + (s.total || 0).toLocaleString('en-GB') + ' points</b> from ' + s.played + (s.played === 1 ? ' car' : ' cars') + '. ' +
    'You\u2019re a <span class="ttl">' + t.name + '</span>' + (t.next ? ', ' + (t.next[0] - (s.total || 0)).toLocaleString('en-GB') + ' to ' + t.next[1] + '.' : '. Top of the tree.');
  after.after(p);
  drawPoints(got > 0);
  /* level up: once per title, on this phone */
  if (got > 0 && t.i > store.get('piTitle', 0)) { store.set('piTitle', t.i); toast('\ud83c\udf89 Level up! You\u2019re now a ' + t.name, 3500); ga('pi_level_up', { title: t.name }); }
  else if (t.i > store.get('piTitle', 0)) store.set('piTitle', t.i);
}

/* Titles that go up with your points (Dan, 21 December: engagement ideas, "keep people clicking").
   Forecourt cars are worth up to 1,000 each, so the first step comes after about five cars. */
const TITLES = [[0, 'Tyre Kicker'], [2000, 'Window Shopper'], [5000, 'Forecourt Regular'], [10000, 'Trade Buyer'], [20000, 'Auction Shark'], [40000, 'Dan\u2019s job is at risk']];
function titleFor(total) {
  let i = 0; while (i + 1 < TITLES.length && total >= TITLES[i + 1][0]) i++;
  return { i, name: TITLES[i][1], next: TITLES[i + 1] || null };
}
/* Time left until the next daily car (UK midnight), e.g. "6h 12m" */
function untilTomorrow() {
  const o = {}; new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' })
    .formatToParts(new Date()).forEach((x) => { o[x.type] = +x.value; });
  return ((23 - o.hour) * 3600 + (59 - o.minute) * 60 + (60 - o.second)) * 1000;
}
function leftText(ms) { const m = Math.max(1, Math.round(ms / 60000)), h = Math.floor(m / 60); return h ? h + 'h ' + (m % 60) + 'm' : m + 'm'; }
/* Your day on this phone: every car you priced today, for the "Your day" card and its share */
function myDay() { const d = store.get('piDay', null); return d && d.date === ukDate() ? d : { date: ukDate(), cars: [], rank: null }; }
function dayAdd(car, blocks, pts, timedOut) {
  const d = myDay(); if (d.cars.some((c) => c.key === car.key)) return;
  d.cars.push({ key: car.key, b: blocks, pts: pts || 0, out: !!timedOut, kind: car.kind });
  store.set('piDay', d);
}
const SQ = (b, out) => out ? '\u23f1\ufe0f\u2b1b\u2b1b\u2b1b\u2b1b' : '\ud83d\udfe9'.repeat(b) + '\u2b1b'.repeat(5 - b);
function drawDay() {
  const box = $('rDay'), d = myDay();
  if (d.cars.length < 2) { box.hidden = true; return; }
  const total = sum(d.cars.map((c) => c.pts)), s = stats();
  box.innerHTML = '';
  box.appendChild(el('h3', null, 'Your day so far'));
  const g = el('div', 'sq'); g.textContent = d.cars.map((c) => SQ(c.b, c.out)).join('\n'); box.appendChild(g);
  const bits = [d.cars.length + ' cars', total.toLocaleString('en-GB') + ' pts'];
  if (d.rank) bits.push('#' + d.rank.r + ' of ' + d.rank.of + ' on today\u2019s car');
  if (s.streak > 1 && s.lastDaily === ukDate()) bits.push('\ud83d\udd25 ' + s.streak + '-day streak');
  box.appendChild(el('p', 'dsum', bits.join(' \u00b7 ')));
  const b = el('button', 'btn gold', 'Share my day'); b.type = 'button';
  b.onclick = async () => {
    const text = 'What\u2019s The Price? #' + dayNo(ukDate()) + ' \ud83d\ude97\n' + d.cars.map((c) => SQ(c.b, c.out)).join('\n') + '\n' +
      total.toLocaleString('en-GB') + ' pts' + (d.rank ? ' \u00b7 #' + d.rank.r + ' of ' + d.rank.of + ' on today\u2019s car' : '') + '\nI\u2019m a ' + titleFor(s.total || 0).name + '. Can you beat me?';
    const url = 'https://whatstheprice.co.uk';
    ga('pi_share_day', { cars: d.cars.length });
    try { if (navigator.share) { await navigator.share({ text, url }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text + '\n' + url); toast('Copied. Paste it anywhere.'); } catch (e) { toast('Could not copy on this browser'); }
  };
  box.appendChild(b);
  box.hidden = false;
}
/* Which way the crowd got it wrong: needs a decent number of guesses to mean anything */
const MIN_CROWD = 10;
const BIAS = {
  low: ['This one fools everyone.', 'It\u2019s worth more than it looks.', 'People always undersell this kind of car.'],
  high: ['It\u2019s easy to overrate this one.', 'It looks dearer than it is.', 'Plenty of people would have overpaid.']
};
function biasLine(car, vals, actual) {
  const under = vals.filter((v) => v < actual).length / vals.length, n = Math.round(under * 10);
  if (under >= 0.65) return n + ' in 10 people guessed too low. ' + BIAS.low[hash(car.key) % 3] + ' ';
  if (under <= 0.35) return (10 - n) + ' in 10 people guessed too high. ' + BIAS.high[hash(car.key) % 3] + ' ';
  return 'The crowd was split down the middle on this one. ';
}
function beatLine(pct, rank, of, crowdCar) {
  const b = el('div', 'beatline');
  if (pct < 20) {   /* no big 0% in their face: a nudge instead */
    b.classList.add('soft');
    b.appendChild(el('b', null, '\ud83c\udfaf'));
    const t = el('span', null, 'A tough one for you. ' + (rank - 1) + ' of ' + (of - 1) + ' people got closer.');
    t.appendChild(el('em', null, 'Most people find the next one easier. Go on.'));
    b.appendChild(t); return b;
  }
  b.appendChild(el('b', 'num', pct + '%'));
  const t = el('span', null, crowdCar ? 'You were closer to the crowd than ' + pct + '% of people on this car.' : 'You were closer than ' + pct + '% of people on this car.');
  t.appendChild(el('em', null, (rank === 1 ? '\ud83e\udd47 ' : '') + '#' + rank + ' of ' + of + (rank === 1 ? '. Nobody\u2019s been closer.' : '')));
  b.appendChild(t);
  return b;
}
/* Share your own car on your socials (Dan, 20 December: "when people add their car, give them
   the chance to share it for their friends to guess", then "make the shareable more interesting,
   suitable for all socials"). Drawn on the phone from the car's approved, plate blurred photo, in
   two sizes: story (9:16, Instagram, TikTok, Snapchat, WhatsApp status) and post (4:5, Instagram
   feed, Facebook, X, LinkedIn). The photo sits like a taped up print with a price tag hanging off
   it showing £???, and the footer asks whoever sees it to put their own car up. Both pictures are
   made when the share sheet opens, so the share itself happens straight from the tap (iPhones
   refuse a share that starts too long after the tap). */
const TAG_PATH = 'M18 13.5h20.5a3 3 0 0 1 3 3v19a3 3 0 0 1-3 3H18L8.2 26 18 13.5Z';
const Q_PATH = 'M26.2 22.4c.3-2.3 2.1-3.7 4.4-3.7 2.5 0 4.3 1.6 4.3 3.8 0 1.9-1.1 2.8-2.4 3.6-1.2.8-1.8 1.4-1.8 3v.6';
const STRING_PATH = 'M10.6 22.6c-3.4-2.8-5-7.4-3.2-11.6 1-2.3 3-3.7 5.4-4.4';
function drawMark(x, cx, cy, size) {
  x.save(); x.translate(cx - size / 2, cy - size / 2); x.scale(size / 48, size / 48);
  x.lineCap = 'round'; x.lineJoin = 'round';
  x.strokeStyle = '#14120e'; x.lineWidth = 1.6; x.stroke(new Path2D(STRING_PATH));
  x.translate(26, 26); x.rotate(-16 * Math.PI / 180); x.translate(-26, -26);
  x.fillStyle = '#ff5a1f'; x.fill(new Path2D(TAG_PATH));
  x.strokeStyle = '#14120e'; x.lineWidth = 2.4; x.stroke(new Path2D(TAG_PATH));
  x.fillStyle = '#f3efe6'; x.beginPath(); x.arc(15.6, 26, 2.1, 0, Math.PI * 2); x.fill(); x.lineWidth = 1.8; x.stroke();
  x.strokeStyle = '#ffffff'; x.lineWidth = 2.4; x.stroke(new Path2D(Q_PATH));
  x.fillStyle = '#ffffff'; x.beginPath(); x.arc(30.7, 33.2, 1.5, 0, Math.PI * 2); x.fill();
  x.restore();
}
function loadImg(src) {
  return new Promise((res, rej) => { const i = new Image(); if (!/^data:|^blob:/.test(src)) i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = rej; i.src = src; });
}
async function shareImage(car, fmt, n) {
  await fullPhotos(car);
  const img = await loadImg((car.images && car.images[0]) || car.thumb);
  try { await Promise.all(['850 90px Archivo', '900 90px Archivo', '500 40px Archivo', '700 40px Archivo'].map((f) => document.fonts.load(f))); } catch (e) {}
  const story = fmt === 'story', W = 1080, H = story ? 1920 : 1350;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'), serif = '"Archivo", system-ui, sans-serif', sans = '"Archivo", system-ui, sans-serif';
  const L = story
    ? { mark: 160, head1: 340, head2: 442, hs: 98, pw: 880, top: 540, chips: 1420, secs: 1530, foot: 1650, url: 1700 }
    : { mark: 92, head1: 228, head2: 0, hs: 66, pw: 700, top: 300, chips: 1028, secs: 1108, foot: 1196, url: 1222 };
  /* background: ink with a soft blue light and a fine hairline frame */
  x.fillStyle = '#f3efe6'; x.fillRect(0, 0, W, H);
  const g = x.createRadialGradient(W * 0.78, L.top + 200, 40, W * 0.78, L.top + 200, 900);
  g.addColorStop(0, 'rgba(255,210,63,0)'); g.addColorStop(1, 'rgba(255,210,63,0)'); x.fillStyle = g; x.fillRect(0, 0, W, H);
  x.strokeStyle = '#14120e'; x.lineWidth = 5; x.strokeRect(36, 36, W - 72, H - 72);
  /* header: the logo mark, the name, by Dan Sells */
  x.textAlign = 'left'; x.textBaseline = 'middle';
  x.font = '900 50px ' + serif; const nameW = x.measureText('WHAT\u2019S THE PRICE?').width;
  const mx = (W - (86 + nameW)) / 2;
  drawMark(x, mx + 36, L.mark, 78);
  x.fillStyle = '#14120e'; x.fillText('WHAT\u2019S THE PRICE?', mx + 86, L.mark - 8);
  x.fillStyle = '#6f695d'; x.font = '500 20px ' + sans; x.fillText('D A N   S E L L S', mx + 88, L.mark + 30);
  /* the question */
  x.textAlign = 'center'; x.textBaseline = 'alphabetic'; x.fillStyle = '#14120e';
  /* with n, the results version: how many have guessed, never what they said, so friends still guess */
  const h1 = n ? n.toLocaleString('en-GB') + (n === 1 ? ' person has' : ' people have') : 'Guess what my', h2 = n ? 'priced my car' : 'car is worth';
  if (story) {
    x.font = '850 ' + L.hs + 'px ' + serif; x.fillText(h1, W / 2, L.head1);
    x.fillStyle = '#ff5a1f'; x.font = '850 ' + L.hs + 'px ' + serif; x.fillText(h2, W / 2, L.head2);
  } else {
    x.font = '850 ' + L.hs + 'px ' + serif; const a = n ? n.toLocaleString('en-GB') + ' guesses. ' : 'Guess what my ', b = n ? 'Your go?' : 'car is worth';
    const aw = x.measureText(a).width; const bw = x.measureText(b).width;
    x.textAlign = 'left'; x.fillText(a, (W - aw - bw) / 2, L.head1);
    x.fillStyle = '#ff5a1f'; x.fillText(b, (W - aw - bw) / 2 + aw, L.head1); x.textAlign = 'center';
  }
  /* the print: ivory border, photo, caption, tape, tipped a touch */
  const pw = L.pw, ph = Math.round(pw * 0.66), pad = 24, cap = story ? 104 : 90, cw = pw + pad * 2, chh = ph + pad + cap;
  const cx = W / 2, cy = L.top + chh / 2;
  x.save(); x.translate(cx, cy); x.rotate(-2.6 * Math.PI / 180);
  x.shadowColor = 'rgba(20,18,14,.22)'; x.shadowBlur = 50; x.shadowOffsetY = 24;
  x.fillStyle = '#ffffff'; x.fillRect(-cw / 2, -chh / 2, cw, chh); x.shadowColor = 'transparent';
  const sc = Math.max(pw / img.width, ph / img.height), dw = img.width * sc, dh = img.height * sc;
  x.save(); x.beginPath(); x.rect(-pw / 2, -chh / 2 + pad, pw, ph); x.clip();
  x.drawImage(img, -dw / 2, -chh / 2 + pad + (ph - dh) / 2, dw, dh); x.restore();
  x.fillStyle = '#14181d'; x.textAlign = 'left'; x.font = (story ? '700 42px ' : '700 36px ') + serif;
  let capText = car.year + ' ' + car.title; while (x.measureText(capText).width > pw - 260 && capText.length > 8) capText = capText.slice(0, -2).trim() + '\u2026';
  /* the owner's Instagram or TikTok under the title (Dan, 21 Dec: "include their handle in the share image") */
  const hand = car.kind === 'crowd' && (car.ig ? '@' + car.ig + ' on Instagram' : car.tt ? '@' + car.tt + ' on TikTok' : '');
  if (hand) {
    x.fillText(capText, -pw / 2 + 6, chh / 2 - cap + (story ? 46 : 40));
    x.fillStyle = '#ff5a1f'; x.font = (story ? '800 34px ' : '800 29px ') + serif;
    let ht = hand; while (x.measureText(ht).width > pw - 260 && ht.length > 8) ht = ht.slice(0, -2).trim() + '\u2026';
    x.fillText(ht, -pw / 2 + 6, chh / 2 - (story ? 20 : 16));
  } else x.fillText(capText, -pw / 2 + 6, chh / 2 - cap / 2 + 14);
  /* tape on the top corners */
  x.fillStyle = 'rgba(255,210,63,.9)';
  [[-cw / 2 + 40, -chh / 2 - 6, -38], [cw / 2 - 40, -chh / 2 - 6, 36]].forEach(([tx, ty, r]) => {
    x.save(); x.translate(tx, ty); x.rotate(r * Math.PI / 180); x.fillRect(-70, -20, 140, 40); x.restore();
  });
  /* the price tag hanging off the bottom right corner */
  const tw = story ? 300 : 250, th = story ? 140 : 116, tx0 = cw / 2 - tw + 60, ty0 = chh / 2 - th / 2 - 10;
  x.strokeStyle = '#14120e'; x.lineWidth = 4; x.beginPath();
  x.moveTo(cw / 2 - 120, chh / 2 - cap + 20); x.bezierCurveTo(cw / 2 - 200, chh / 2 - 40, tx0 - 40, ty0 + 40, tx0 + th * 0.42, ty0 + th / 2); x.stroke();
  x.save(); x.translate(tx0, ty0 + th / 2); x.rotate(10 * Math.PI / 180);
  x.shadowColor = 'rgba(20,18,14,.25)'; x.shadowBlur = 24; x.shadowOffsetY = 10;
  x.fillStyle = '#ff5a1f'; x.beginPath(); x.moveTo(0, 0); x.lineTo(th * 0.45, -th / 2); x.lineTo(tw, -th / 2); x.lineTo(tw, th / 2); x.lineTo(th * 0.45, th / 2); x.closePath(); x.fill();
  x.shadowColor = 'transparent';
  x.fillStyle = '#f3efe6'; x.beginPath(); x.arc(th * 0.36, 0, 11, 0, Math.PI * 2); x.fill(); x.fillStyle = '#ffffff';
  x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = '900 ' + (story ? 76 : 64) + 'px ' + serif;
  x.fillText('\u00a3???', th * 0.45 + (tw - th * 0.45) / 2 + 6, 4); x.restore();
  x.restore();
  /* the facts as little chips */
  const chips = [String(car.year), (car.mileage || 0).toLocaleString('en-GB') + ' miles'];
  if (car.mods) chips.push('Modified \u00b7 \u00a3??? spent');   /* never the amount: people guess it (Dan, 20 Dec) */
  x.font = '500 ' + (story ? 34 : 30) + 'px ' + sans; x.textBaseline = 'middle'; x.textAlign = 'center';
  const cpad = 26, gap = 16, widths = chips.map((t) => x.measureText(t).width + cpad * 2), total = widths.reduce((a, b) => a + b, 0) + gap * (chips.length - 1);
  let px = (W - total) / 2, chH = story ? 70 : 62;
  chips.forEach((t, i) => {
    x.strokeStyle = '#14120e'; x.lineWidth = 2; x.strokeRect(px, L.chips - chH / 2, widths[i], chH);
    x.fillStyle = '#14120e'; x.fillText(t, px + widths[i] / 2, L.chips + 2); px += widths[i] + gap;
  });
  x.fillStyle = '#ff5a1f'; x.font = '700 ' + (story ? 46 : 38) + 'px ' + sans;
  x.fillText((n ? 'Think you know better? ' : 'You\u2019ve got ') + (car.mods ? 60 : 45) + ' seconds. Go.', W / 2, L.secs);
  /* the invite to everyone else, and where to go */
  x.fillStyle = '#4f4a40'; x.font = '500 ' + (story ? 38 : 32) + 'px ' + sans;
  x.fillText('Post your car and see what people value it at \ud83d\udc40', W / 2, L.foot);
  const bw = story ? 620 : 540, bh = story ? 100 : 84, by = L.url + (story ? 30 : 20);
  x.fillStyle = '#14120e'; x.fillRect((W - bw) / 2, by, bw, bh);
  x.fillStyle = '#ffffff'; x.font = '700 ' + (story ? 40 : 34) + 'px ' + sans; x.fillText('whatstheprice.co.uk', W / 2, by + bh / 2 + 2);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
}
function carShareText(car) {
  return 'Guess what my ' + car.year + ' ' + car.title + ' is worth. You\u2019ve got ' + (car.mods ? 60 : 45) + ' seconds \ud83d\udc40';
}
/* One share sheet for both pictures (an owner's car, and "Can you beat my score?"): Story or
   Post, a preview, Share it, Copy the link. o = { title, ev, text, url, fname, make(fmt), extra } */
function openShareSheet(o) {
  const sheet = el('div', 'sheet'), card = el('div', 'sheetcard');
  const prev = el('img', 'sheetprev'); prev.alt = 'Your share picture';
  const tabs = el('div', 'sheettabs'), hint = el('p', 'sheethint');
  const go = el('button', 'btn primary', 'Getting your picture ready\u2026'); go.type = 'button'; go.disabled = true;
  const copy = el('button', 'btn', 'Copy the link'); copy.type = 'button';
  const close = el('button', 'sheetx', '\u00d7'); close.type = 'button'; close.setAttribute('aria-label', 'Close');
  let files = {}, urls = {}, fmt = 'story', gen = 0;
  const HINT = { story: 'For Instagram, TikTok and Snapchat stories, and WhatsApp status.', post: 'For your Instagram feed, Facebook, X and WhatsApp.' };
  const tab = (f, label) => { const b = el('button', 'sheettab', label); b.type = 'button'; b.onclick = () => pick(f); b.dataset.f = f; tabs.appendChild(b); };
  tab('story', 'Story'); tab('post', 'Post');
  function pick(f) {
    fmt = f; tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.f === f));
    hint.textContent = HINT[f]; prev.className = 'sheetprev ' + f;
    if (urls[f]) prev.src = urls[f];
  }
  const shut = () => { sheet.remove(); Object.values(urls).forEach((u) => URL.revokeObjectURL(u)); };
  close.onclick = shut; sheet.onclick = (e) => { if (e.target === sheet) shut(); };
  const txt = () => (typeof o.text === 'function' ? o.text() : o.text), link = () => (typeof o.url === 'function' ? o.url() : o.url);
  copy.onclick = async () => { try { await navigator.clipboard.writeText(txt() + ' ' + link()); toast('Link copied'); } catch (e) {} };
  go.onclick = async () => {
    const file = files[fmt]; if (!file) return;
    ga(o.ev + '_' + fmt);
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      /* stories take the link as a sticker, so it's copied ready to paste */
      try { await navigator.clipboard.writeText(link()); } catch (e) {}
      try { await navigator.share({ files: [file], text: txt() + ' ' + link() }); toast(fmt === 'story' ? 'Your link is copied. Add it with the link sticker.' : 'Shared. Good luck!', 5000); }
      catch (e) { if (!e || e.name !== 'AbortError') toast('That didn\u2019t share. Press and hold the picture to save it instead.'); }
      return;
    }
    /* computers: save the picture and copy the link */
    const a = document.createElement('a'); a.href = urls[fmt]; a.download = file.name; a.click();
    try { await navigator.clipboard.writeText(txt() + ' ' + link()); } catch (e) {}
    toast('Picture saved and link copied.', 4000);
  };
  function make() {
    const me = ++gen; go.disabled = true; go.textContent = 'Getting your picture ready\u2026';
    const nf = {}, nu = {};
    Promise.all(['story', 'post'].map(async (f) => {
      const blob = await o.make(f);
      nf[f] = new File([blob], o.fname + '-' + f + '.jpg', { type: 'image/jpeg' }); nu[f] = URL.createObjectURL(blob);
    })).then(() => {
      if (me !== gen) return Object.values(nu).forEach((u) => URL.revokeObjectURL(u));
      Object.values(urls).forEach((u) => URL.revokeObjectURL(u)); files = nf; urls = nu; prev.src = urls[fmt];
      go.disabled = false; go.textContent = 'Share it';
    }).catch(() => { if (me === gen) { go.hidden = true; hint.textContent = 'The picture couldn\u2019t be made on this phone, but you can still share the link.'; } });
  }
  card.append(close, el('h3', null, o.title));
  if (o.extra) card.appendChild(o.extra);
  card.append(tabs, prev, hint, go, copy);
  sheet.appendChild(card); document.body.appendChild(sheet); pick('story'); make();
  return { remake: make };
}
function shareCar(car, n) {
  ga(n ? 'pi_share_results' : 'pi_share_mine');
  openShareSheet({
    title: n ? n.toLocaleString('en-GB') + (n === 1 ? ' person has' : ' people have') + ' priced your car. Get more guesses' : 'Share your car', ev: n ? 'pi_share_results' : 'pi_share_mine', fname: 'my-car-whats-the-price',
    text: n ? n + ' people have guessed what my ' + car.year + ' ' + car.title + ' is worth. Think you know better? \ud83d\udc40' : carShareText(car),
    url: 'https://whatstheprice.co.uk/?car=' + car.key + '&utm_source=share&utm_medium=' + (n ? 'results' : 'owner'),
    make: (f) => shareImage(car, f, n)
  });
}

/* ---------------- "Can you beat my score?" ----------------
   Dan, 20 December: "a 'can you beat my score?' shareable page with multiple cars and £??? on
   them, guess the car prices, the nearer you are the more points you score". A challenge is the
   last five forecourt cars you priced (three at least) and your points on each, carried in the
   link itself (dan-sells.co.uk/beat/?c=...), so nothing is stored. Whoever opens it sees the
   cars with £??? on them and your score, plays the same cars (30 seconds each, up to 1,000
   points a car), then sees who won, car by car, and can send it straight back. */
const BEAT_MAX = 5;
function b64e(s) { return btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function b64d(s) { return decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))); }
const cleanName = (s) => String(s || '').replace(/[<>"{}\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 18);
function carPoints(car) {
  const pl = store.get('piPlays', {})[car.key];
  if (!pl) return null;
  return pl.p ? points(Math.abs(pl.p - car.price) / car.price) : 0;
}
async function myBeatCars() {
  await loadStock();
  const plays = store.get('piPlays', {});
  return Object.keys(plays).filter((k) => k[0] === 'h' && STOCK_BY[k])
    .sort((a, b) => (plays[b].at || 0) - (plays[a].at || 0)).slice(0, BEAT_MAX).map((k) => STOCK_BY[k]);
}
function beatLink(cars, name) {
  const code = b64e(JSON.stringify({ n: cleanName(name), c: cars.map((c) => c.id), s: cars.map((c) => carPoints(c) || 0) }));
  return 'https://whatstheprice.co.uk/beat/?c=' + code;
}
function readBeat(code) {
  try {
    const o = JSON.parse(b64d(code));
    if (!o || !Array.isArray(o.c) || !Array.isArray(o.s) || o.c.length !== o.s.length || o.c.length < 1 || o.c.length > BEAT_MAX) return null;
    if (!o.c.every((id) => /^[0-9]{3,9}$/.test(String(id)))) return null;
    const s = o.s.map((v) => Math.max(0, Math.min(1000, Math.round(Number(v) || 0))));
    return { name: cleanName(o.n), ids: o.c.map(String), scores: s };
  } catch (e) { return null; }
}
const sum = (a) => a.reduce((x, y) => x + y, 0);

async function shareBeat(cars) {
  cars = cars || await myBeatCars();
  if (cars.length < 3) {
    toast('Price ' + (3 - cars.length) + ' more ' + (cars.length === 2 ? 'car' : 'cars') + ' from the forecourt first, then challenge your mates.', 4500);
    return;
  }
  const total = sum(cars.map((c) => carPoints(c) || 0));
  ga('pi_beat_make', { points: total, cars: cars.length });
  const wrap = el('label', 'sheetname'); wrap.appendChild(el('span', null, 'Your name on it (optional)'));
  const inp = el('input'); inp.type = 'text'; inp.maxLength = 18; inp.autocomplete = 'given-name'; inp.placeholder = 'e.g. Sam'; inp.value = store.get('piName', '');
  wrap.appendChild(inp);
  let t = null;
  const sh = openShareSheet({
    title: 'Can you beat my score?', ev: 'pi_beat_share', fname: 'can-you-beat-my-score', extra: wrap,
    text: () => 'I scored ' + total.toLocaleString('en-GB') + ' on What\u2019s The Price? Guess what these ' + cars.length + ' cars sell for. The nearer you are, the more points you score. Can you beat me? \ud83d\udc40',
    url: () => beatLink(cars, inp.value),
    make: (f) => beatImage(cars, total, cleanName(inp.value), f)
  });
  inp.oninput = () => { store.set('piName', cleanName(inp.value)); clearTimeout(t); t = setTimeout(() => sh.remake(), 450); };
}
/* the old "Challenge a mate" buttons now make a proper challenge */
/* the old "Challenge a mate" buttons now make a proper challenge */
async function challenge() { return shareBeat(); }

/* the picture: a pinboard of the cars, each with a £??? tag, and the score to beat */
async function beatImage(cars, total, name, fmt) {
  try { await Promise.all(['850 90px Archivo', '900 90px Archivo', '500 40px Archivo', '700 40px Archivo'].map((f) => document.fonts.load(f))); } catch (e) {}
  const imgs = await Promise.all(cars.map((c) => (c.card ? loadImg(c.card).catch(() => null) : Promise.resolve(null))));
  const story = fmt === 'story', W = 1080, H = story ? 1920 : 1350;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'), serif = '"Archivo", system-ui, sans-serif', sans = '"Archivo", system-ui, sans-serif';
  x.fillStyle = '#f3efe6'; x.fillRect(0, 0, W, H);
  const g = x.createRadialGradient(W * 0.2, H * 0.55, 40, W * 0.2, H * 0.55, 1000);
  g.addColorStop(0, 'rgba(255,210,63,0)'); g.addColorStop(1, 'rgba(255,210,63,0)'); x.fillStyle = g; x.fillRect(0, 0, W, H);
  x.strokeStyle = '#14120e'; x.lineWidth = 5; x.strokeRect(36, 36, W - 72, H - 72);
  const L = story
    ? { mark: 150, h1: 320, h2: 420, hs: 100, score: 570, grid: 680, gw: 820, cols: 2, tile: 300, foot: 1650, url: 1690 }
    : { mark: 92, h1: 222, h2: 0, hs: 70, score: 330, grid: 420, gw: 960, cols: 3, tile: 292, foot: 1190, url: 1216 };
  /* header */
  x.textAlign = 'left'; x.textBaseline = 'middle'; x.font = '900 50px ' + serif;
  const nameW = x.measureText('WHAT\u2019S THE PRICE?').width, mx = (W - (86 + nameW)) / 2;
  drawMark(x, mx + 36, L.mark, 78);
  x.fillStyle = '#14120e'; x.fillText('WHAT\u2019S THE PRICE?', mx + 86, L.mark - 8);
  x.fillStyle = '#6f695d'; x.font = '500 20px ' + sans; x.fillText('D A N   S E L L S', mx + 88, L.mark + 30);
  /* the question */
  x.textAlign = 'center'; x.textBaseline = 'alphabetic'; x.fillStyle = '#14120e';
  if (story) {
    x.font = '850 ' + L.hs + 'px ' + serif; x.fillText('Can you beat', W / 2, L.h1);
    x.fillStyle = '#ff5a1f'; x.fillText('my score?', W / 2, L.h2);
  } else {
    const a = 'Can you beat ', b = 'my score?';
    x.font = '850 ' + L.hs + 'px ' + serif; const aw = x.measureText(a).width; const bw = x.measureText(b).width;
    x.textAlign = 'left'; x.fillText(a, (W - aw - bw) / 2, L.h1);
    x.fillStyle = '#ff5a1f'; x.fillText(b, (W - aw - bw) / 2 + aw, L.h1); x.textAlign = 'center';
  }
  /* the score */
  x.fillStyle = '#ff5a1f'; x.font = '700 ' + (story ? 46 : 38) + 'px ' + sans;
  x.fillText((name ? name + ' scored ' : 'I scored ') + total.toLocaleString('en-GB') + ' points', W / 2, L.score);
  x.fillStyle = '#4f4a40'; x.font = '500 ' + (story ? 30 : 26) + 'px ' + sans;
  x.fillText('out of ' + (cars.length * 1000).toLocaleString('en-GB') + ' on these ' + cars.length + ' cars', W / 2, L.score + (story ? 48 : 40));
  /* the pinboard: prints tipped this way and that, each with a gold £??? tag */
  const n = cars.length, cols = L.cols, rows = Math.ceil(n / cols), tw = L.tile, th = Math.round(tw * 0.78);
  const gapX = (L.gw - cols * tw) / Math.max(1, cols - 1), gapY = story ? 60 : 36;
  const tilts = [-4, 3, -2, 4, -3, 2];
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols), inRow = Math.min(cols, n - r * cols), col = i % cols;
    const rowW = inRow * tw + (inRow - 1) * gapX, x0 = (W - rowW) / 2 + col * (tw + gapX), y0 = L.grid + r * (th + gapY);
    x.save(); x.translate(x0 + tw / 2, y0 + th / 2); x.rotate(tilts[i % tilts.length] * Math.PI / 180);
    x.shadowColor = 'rgba(20,18,14,.22)'; x.shadowBlur = 30; x.shadowOffsetY = 14;
    x.fillStyle = '#ffffff'; x.fillRect(-tw / 2, -th / 2, tw, th); x.shadowColor = 'transparent';
    const pad = 14, pw = tw - pad * 2, ph = th - pad - 50;
    x.save(); x.beginPath(); x.rect(-pw / 2, -th / 2 + pad, pw, ph); x.clip();
    const im = imgs[i];
    if (im) { const sc = Math.max(pw / im.width, ph / im.height); x.drawImage(im, -im.width * sc / 2, -th / 2 + pad + (ph - im.height * sc) / 2, im.width * sc, im.height * sc); }
    else { x.fillStyle = '#14181d'; x.fillRect(-pw / 2, -th / 2 + pad, pw, ph); drawMark(x, 0, -th / 2 + pad + ph / 2, 90); }
    x.restore();
    x.fillStyle = '#14181d'; x.textAlign = 'left'; x.textBaseline = 'middle'; x.font = '700 ' + (story ? 24 : 20) + 'px ' + serif;
    let cap = cars[i].year + ' ' + cars[i].title; while (x.measureText(cap).width > pw - 6 && cap.length > 6) cap = cap.slice(0, -2).trim() + '\u2026';
    x.fillText(cap, -pw / 2 + 2, th / 2 - 26);
    /* the tag */
    const gw = story ? 150 : 118, gh = story ? 70 : 56;
    x.save(); x.translate(tw / 2 - gw + 30, -th / 2 + 10); x.rotate(12 * Math.PI / 180);
    x.shadowColor = 'rgba(20,18,14,.25)'; x.shadowBlur = 14; x.shadowOffsetY = 6;
    x.fillStyle = '#ff5a1f'; x.beginPath(); x.moveTo(0, 0); x.lineTo(gh * 0.45, -gh / 2); x.lineTo(gw, -gh / 2); x.lineTo(gw, gh / 2); x.lineTo(gh * 0.45, gh / 2); x.closePath(); x.fill();
    x.shadowColor = 'transparent'; x.fillStyle = '#f3efe6'; x.beginPath(); x.arc(gh * 0.36, 0, 6, 0, Math.PI * 2); x.fill(); x.fillStyle = '#ffffff';
    x.textAlign = 'center'; x.font = '900 ' + (story ? 40 : 32) + 'px ' + serif; x.fillText('\u00a3???', gh * 0.45 + (gw - gh * 0.45) / 2 + 2, 2);
    x.restore(); x.restore();
  }
  /* the rules, and where to go */
  x.textAlign = 'center'; x.textBaseline = 'alphabetic';
  x.fillStyle = '#14120e'; x.font = '500 ' + (story ? 38 : 32) + 'px ' + sans;
  x.fillText('Guess the prices. The nearer you are,', W / 2, L.foot - (story ? 50 : 42));
  x.fillText('the more points you score!', W / 2, L.foot);
  const bw = story ? 620 : 540, bh = story ? 100 : 84, by = L.url + (story ? 30 : 20);
  x.fillStyle = '#14120e'; x.fillRect((W - bw) / 2, by, bw, bh);
  x.fillStyle = '#ffffff'; x.font = '700 ' + (story ? 40 : 34) + 'px ' + sans; x.textBaseline = 'middle'; x.fillText('whatstheprice.co.uk', W / 2, by + bh / 2 + 2);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
}

/* the landing page a challenge opens on */
let BEAT = null;   /* { name, scores, cars, ids } while a challenge is being played */
async function beatScreen(ch) {
  await loadStock();
  const cars = ch.ids.map((id) => STOCK_BY['h' + id]).filter(Boolean);
  const scores = ch.ids.map((id, i) => (STOCK_BY['h' + id] ? ch.scores[i] : null)).filter((v) => v != null);
  if (cars.length < 1) { toast('Those cars have gone. Here\u2019s today\u2019s instead.'); return home(); }
  BEAT = { name: ch.name, cars, scores };
  ga('pi_beat_open', { cars: cars.length });
  const done = cars.every((c) => carPoints(c) != null);
  if (done) return beatResult();
  show('beat');
  const who = ch.name || 'your mate';
  $('bTitle').innerHTML = '';
  $('bTitle').append(document.createTextNode('Can you beat '), el('em', null, ch.name ? ch.name + '\u2019s' : 'my'), document.createTextNode(' score?'));
  $('bScore').textContent = sum(scores).toLocaleString('en-GB');
  $('bScoreSub').textContent = 'points ' + (ch.name ? ch.name + ' scored' : 'to beat') + ', out of ' + (cars.length * 1000).toLocaleString('en-GB');
  $('bLede').textContent = 'Here are the ' + cars.length + ' cars ' + who + ' priced, all from my forecourt. You get 30 seconds on each. Guess the retail price: the nearer you are, the more points you score, up to 1,000 a car.';
  const grid = $('bGrid'); grid.replaceChildren();
  cars.forEach((car, i) => {
    const t = el('div', 'btile'), im = el('img'); im.src = car.images[0]; im.alt = ''; im.loading = i > 1 ? 'lazy' : 'eager';
    const tag = el('span', 'btag', '\u00a3???');
    const cap = el('p', null, 'Car ' + (i + 1));
    const mine = carPoints(car); if (mine != null) { cap.textContent = 'Car ' + (i + 1) + ' \u00b7 you\u2019ve priced this one'; t.classList.add('done'); }
    t.append(im, tag, cap); grid.appendChild(t);
  });
  $('bGo').onclick = () => beatNext();
  $('bGo').innerHTML = (cars.some((c) => carPoints(c) != null) ? 'Carry on' : 'Take the challenge') + ' <span aria-hidden="true">&rarr;</span>';
}
function beatNext() {
  const next = BEAT && BEAT.cars.find((c) => carPoints(c) == null);
  return next ? start(next, false) : beatResult();
}
function beatResult() {
  if (!BEAT) return home();
  show('beat');
  history.replaceState({}, '', '/');
  const mine = BEAT.cars.map((c) => carPoints(c) || 0), me = sum(mine), them = sum(BEAT.scores);
  const who = BEAT.name || 'Your mate', win = me > them, draw = me === them;
  ga('pi_beat_done', { win, me, them });
  $('bTitle').innerHTML = '';
  $('bTitle').append(document.createTextNode(win ? 'You beat ' : draw ? 'Dead level with ' : 'So close. '), el('em', null, win || draw ? (BEAT.name || 'them') + '.' : who + ' wins.'));
  $('bScore').textContent = me.toLocaleString('en-GB') + ' v ' + them.toLocaleString('en-GB');
  $('bScoreSub').textContent = 'your points v ' + (BEAT.name ? BEAT.name + '\u2019s' : 'theirs') + ', out of ' + (BEAT.cars.length * 1000).toLocaleString('en-GB');
  $('bLede').textContent = win ? 'Nice work. Send them the same cars back and let them try to win it back.' : draw ? 'Same score to the point. Send it back for a decider.' : 'Send it back with your score and see if they can do it twice.';
  if (!BEAT.heard) { BEAT.heard = true; SFX.result(win ? 5 : draw ? 3 : 1, true); }
  const grid = $('bGrid'); grid.replaceChildren();
  const tbl = el('div', 'btable');
  BEAT.cars.forEach((car, i) => {
    const pl = store.get('piPlays', {})[car.key] || {};
    const row = el('div', 'brow' + (mine[i] > BEAT.scores[i] ? ' won' : mine[i] < BEAT.scores[i] ? ' lost' : ''));
    const im = el('img'); im.src = car.images[0]; im.alt = '';
    const d = el('div'); d.append(el('b', null, car.year + ' ' + car.title), el('span', null, 'Real price ' + money(car.price) + ' \u00b7 you said ' + (pl.p ? money(pl.p) : 'nothing')));
    const pts = el('div', 'bpts'); pts.append(el('b', 'num', mine[i].toLocaleString('en-GB')), el('span', 'num', 'v ' + BEAT.scores[i].toLocaleString('en-GB')));
    row.append(im, d, pts); row.onclick = () => reveal(car, pl.p, pl.m, false); tbl.appendChild(row);
  });
  grid.appendChild(tbl);
  $('bGo').innerHTML = 'Send it back: beat my ' + me.toLocaleString('en-GB') + ' <span aria-hidden="true">&rarr;</span>';
  $('bGo').onclick = () => shareBeat(BEAT.cars);
}
/* back on the home page: if one of your cars has gone live, say so with the share button */
async function liveCarNudge() {
  const box = $('liveCar'), mine = store.get('piMine', {});
  const ids = Object.keys(mine); if (!ids.length || !(await fb())) return;
  try {
    const remote = (await get(ref(db, 'pi/mine/' + uid))).val() || {};
    const id = ids.reverse().find((k) => remote[k] && remote[k].st === 'live' && remote[k].car);
    if (!id) return;
    const car = await crowdCar(remote[id].car); if (!car) return;
    box.replaceChildren();
    const im = el('img'); im.src = car.thumb; im.alt = '';
    const p = el('p'); p.append(el('b', null, 'Your ' + car.title + ' is live'), document.createTextNode('Share it and see what your mates would pay.'));
    const b = el('button', 'btn primary', 'Share'); b.type = 'button'; b.onclick = () => shareCar(car);
    box.append(im, p, b); box.hidden = false;
  } catch (e) {}
}

/* "Challenge a mate": the short link, with your points in the message */
document.addEventListener('click', (e) => { if (e.target.closest('[data-challenge]')) { e.preventDefault(); challenge(); } });

function points(d) { return Math.max(0, Math.round(1000 * (1 - d / 0.3))); }
function grade(p, actual) {
  if (!p) return { label: 'Out of time', blocks: 0 };
  const d = Math.abs(p - actual) / actual;
  if (d <= 0.02) return { label: 'Bang on', blocks: 5 };
  if (d <= 0.05) return { label: 'Sharp eye', blocks: 4 };
  if (d <= 0.10) return { label: 'Close', blocks: 3 };
  if (d <= 0.20) return { label: 'In the ballpark', blocks: 2 };
  if (d <= 0.30) return { label: p < actual ? 'Bit of a lowball' : 'Bit punchy', blocks: 1 };
  return { label: p < actual ? 'Lowballer' : "You'd overpay", blocks: 0 };
}

/* ---------------- home ---------------- */
let DAILY = null;
async function home() {
  show('home');
  const date = ukDate();
  $('dayNo').textContent = '#' + dayNo(date) + ' \u00b7 ' + prettyDate(date);
  const s = stats(), box = $('myStats');
  box.innerHTML = '';
  if (s.played) {
    [['Points', (s.total || 0).toLocaleString('en-GB')], ['Played', s.played], ['Streak', s.streak + (s.streak === 1 ? ' day' : ' days')], ['Best', s.best == null ? 'None yet' : (s.best * 100).toFixed(1) + '% off']]
      .forEach(([k, v]) => { const d = el('div'); d.appendChild(el('b', 'num', String(v))); d.appendChild(document.createTextNode(k)); box.appendChild(d); });
    const t = titleFor(s.total || 0), tl = el('p', 'titleline');
    tl.innerHTML = 'You\u2019re a <b>' + t.name + '</b>' + (t.next ? '. ' + (t.next[0] - (s.total || 0)).toLocaleString('en-GB') + ' points to ' + t.next[1] + '.' : '. Top of the tree.');
    box.appendChild(tl);
  }
  drawStreak();
  drawModes();
  $('spotLink').hidden = !spotNext();
  liveCarNudge();
  DAILY = await todaysCar();
  if (DAILY) {
    $('teaserImg').src = DAILY.images[0];
    const played = store.get('piPlays', {})[DAILY.key];
    $('teaserTag').textContent = played ? 'Played \u00b7 next car in ' + leftText(untilTomorrow()) : "Today's car \u00b7 30 seconds";
    /* nothing about the car until they start: the model is the first clue */
    $('teaserTitle').textContent = played ? DAILY.year + ' ' + DAILY.title : 'Mystery car';
    $('teaser').classList.toggle('open', !!played);
    $('playToday').textContent = 'Value some cars';   /* Dan, 21 Dec */
  } else {
    $('teaserTitle').textContent = 'The forecourt is restocking. Try the crowd\u2019s cars.';
  }
  if (!WEEKLY) WEEKLY = await weeklyCar();
  const wk = $('weekly');
  if (WEEKLY) {
    wk.hidden = false;
    $('wkImg').src = WEEKLY.images[0];
    const wplayed = store.get('piPlays', {})[WEEKLY.key];
    $('wkTitle').textContent = wplayed ? WEEKLY.year + ' ' + WEEKLY.title : (WEEKLY.m ? 'Something special from M' : 'Loaded with spec');
    $('wkWhy').textContent = WEEKLY_NOTE || (WEEKLY.m ? 'The wildest M car on the forecourt this week.' : 'The most highly specified car on the forecourt this week.') + ' Think you can price it?';
    $('weekly').classList.toggle('open', !!wplayed);
    $('wkGo').textContent = wplayed ? 'See my result' : "Let's get started";
    $('wkGo').onclick = () => start(WEEKLY, false);
  } else wk.hidden = true;
  fillGrid($('homeCrowd'), await carsToPrice(4), 'The cars are on their way.');
}
/* "Value some cars" (Dan, 21 Dec): today's car first, then the next car not yet priced */
$('playToday').onclick = async () => {
  if (DAILY && !store.get('piPlays', {})[DAILY.key]) return start(DAILY, true);
  const q = await queue();
  if (q.next) play(q.next, false); else crowdScreen();
};
/* Streak and countdown under the start button: guard the streak before it's lost */
function drawStreak() {
  const s = stats(), line = $('streakLine'), today = ukDate(), y = ukDate(new Date(Date.now() - 864e5)), left = leftText(untilTomorrow());
  if (s.lastDaily === today) line.innerHTML = (s.streak > 1 ? '\ud83d\udd25 <b>' + s.streak + '-day streak.</b> ' : '\u2705 Today\u2019s car done. ') + 'Next car in ' + left + '.';
  else if (s.lastDaily === y && s.streak >= 1) line.innerHTML = '\ud83d\udd25 Don\u2019t lose your <b>' + s.streak + '-day streak</b>. Today\u2019s car ends in ' + left + '.';
  else line.innerHTML = s.played ? 'A new car every day at midnight. Play today\u2019s to start a streak \ud83d\udd25' : '';
  line.hidden = !line.innerHTML;
}
setInterval(() => { if (!$('s-home').hidden) { drawStreak(); const tg = $('teaserTag'); if (/^Played/.test(tg.textContent)) tg.textContent = 'Played \u00b7 next car in ' + leftText(untilTomorrow()); } }, 30000);
$('teaser').onclick = () => DAILY && start(DAILY, true);
$('teaser').onkeydown = (e) => { if (e.key === 'Enter' && DAILY) start(DAILY, true); };

function fillGrid(grid, cars, emptyText) {
  grid.innerHTML = '';
  if (!cars.length) { grid.appendChild(el('div', 'empty', emptyText)); return; }
  const plays = store.get('piPlays', {});
  cars.forEach((car) => {
    const b = el('button', 'ccard'); b.type = 'button';
    const mine = plays[car.key];
    const img = el('img'); img.loading = 'lazy'; img.alt = ''; img.src = car.kind === 'crowd' ? car.thumb : car.images[0];
    if (!mine) b.classList.add('shut');
    const d = el('div');
    /* unplayed cars give nothing away: no model, a blurred photo, just a hint */
    const t = el('b', null, mine ? car.year + ' ' + car.title : (car.kind === 'crowd' ? 'Someone\u2019s car' : 'Mystery BMW'));
    if (car.mods) t.appendChild(el('span', 'modtag', 'Modified'));
    d.appendChild(t);
    d.appendChild(el('span', 'num', mine ? (car.mileage || 0).toLocaleString('en-GB') + ' miles' + (car.fuel ? ' \u00b7 ' + car.fuel : '') : (car.kind === 'stock' ? 'From Dan\u2019s forecourt' : (car.fuel || 'Tap to play'))));
    d.appendChild(el('br'));
    const em = el('em', null, mine ? (mine.p ? 'You said ' + money(mine.p) : 'You ran out of time') : (car.kind === 'crowd' ? (car.mods ? '60 seconds \u00b7 guess both' : '45 seconds') : '30 seconds'));
    d.appendChild(em);
    /* played: the crowd's average next to yours (guesses are readable once you've played) */
    if (mine) crowdGuesses(car).then((all) => { if (all.length > 1) em.textContent += ' \u00b7 crowd ' + money(trimmedMean(all.map((x) => x.p))); });
    b.appendChild(img); b.appendChild(d);
    b.onclick = () => start(car, false);
    grid.appendChild(b);
  });
}

/* ---------------- crowd screen ---------------- */
/* Twenty BMWs to start (Dan, 19 December): until the public have put twenty cars up, the list
   is topped up from the forecourt (rankStarters: the cheapest car at Ruxley, older cheaper cars,
   M cars and high spec), so it never looks empty. */
const START_WITH = 20;
async function starters(n) {
  /* the archive's list for the week is used whole: 20 on Monday plus one a day */
  n = Math.max(n, 40);
  const skip = [DAILY && DAILY.key, WEEKLY && WEEKLY.key].filter(Boolean);
  return (await rankStarters(skip)).slice(0, n);
}
async function carsToPrice(limit) {
  const [crowd] = await Promise.all([loadCrowd(60), loadStock()]);
  const fill = await starters(START_WITH - crowd.length);
  return crowd.concat(fill).slice(0, limit || 60);
}
async function crowdScreen() {
  show('crowd');
  const g = $('crowdGrid'); g.innerHTML = ''; g.appendChild(el('div', 'empty', 'Loading the cars\u2026'));
  const list = await carsToPrice(60);
  fillGrid(g, list, 'The cars are on their way.');
  const date = ukDate(), plays = store.get('piPlays', {}), shown = new Set(list.map((c) => c.key));
  const picks = STOCK.slice().sort((a, b) => hash(date + a.key) - hash(date + b.key))
    .filter((c) => !shown.has(c.key) && (!DAILY || c.key !== DAILY.key) && (!WEEKLY || c.key !== WEEKLY.key)).sort((a, b) => (plays[a.key] ? 1 : 0) - (plays[b.key] ? 1 : 0)).slice(0, 12);
  fillGrid($('stockGrid'), picks, 'The forecourt is restocking.');
}

/* ---------------- intro (deep link) ---------------- */
function intro(car) {
  show('intro');
  $('introImg').src = car.kind === 'crowd' ? car.thumb : car.images[0];
  $('introTitle').textContent = car.kind === 'crowd' ? (car.mods ? 'Modified' : 'Someone\u2019s car') : 'Mystery car';
  const secs = car.kind === 'stock' ? SECS.stock : car.mods ? SECS.modded : SECS.crowd;
  $('introSecs').textContent = secs + ' seconds';
  if (car.kind === 'crowd') {
    $('introTag').textContent = 'Someone wants to know';
    $('introH').innerHTML = 'What would you <em>pay for this?</em>';
    $('introP').textContent = 'Its owner put it up to test the waters. You get ' + secs + ' seconds from the moment it appears' + (car.mods ? ' to guess what it\u2019s worth and what\u2019s been spent on the mods.' : ' to type what you think it\u2019s worth.');
  } else {
    $('introTag').textContent = 'What\u2019s The Price? \u00b7 30 seconds';
    $('introH').innerHTML = 'Your turn to be <em>put on the spot.</em>';
    $('introP').textContent = 'A real car for sale right now. You get 30 seconds from the moment it appears to guess its retail price, the price it sells for at a dealership.';
  }
  $('introGo').onclick = () => play(car, false);
  $('introTeaser').onclick = $('introGo').onclick;
}

/* ---------------- play ---------------- */
let CUR = null;
async function start(car, isDaily) {
  /* already played this one: straight to the answer */
  const local = store.get('piPlays', {})[car.key];
  if (local) return reveal(car, local.p, local.m, isDaily);
  if (await fb()) {
    try {
      const g = (await get(ref(db, 'pi/g/' + car.key + '/' + uid))).val();
      if (g) { recordPlay(car, g.p, isDaily); return reveal(car, g.p, g.m, isDaily); }
    } catch (e) {}
  }
  play(car, isDaily);
}

async function play(car, isDaily) {
  ga('pi_start', { kind: car.kind, daily: !!isDaily });
  /* "Car 3 of 20" while working through the list */
  if (BEAT && BEAT.cars.includes(car)) { const c = $('pCount'); c.textContent = 'Challenge \u00b7 car ' + (BEAT.cars.indexOf(car) + 1) + ' of ' + BEAT.cars.length; c.hidden = false; }
  else queue(car).then((q) => { const c = $('pCount'); if (isDaily || !q.total) { c.hidden = true; return; } c.textContent = 'Car ' + Math.min(q.done + (q.inList ? 0 : 1), q.total) + ' of ' + q.total; c.hidden = false; }).catch(() => {});
  history.replaceState({}, '', '/?car=' + car.key);
  if (car.kind === 'crowd') await fullPhotos(car);
  const secs = car.kind === 'stock' ? SECS.stock : car.mods ? SECS.modded : SECS.crowd;
  CUR = { car, isDaily, secs, sent: false, gi: 0 };
  show('play');

  $('pTitle').textContent = car.title;
  if (car.mods) $('pTitle').appendChild(el('span', 'modtag', 'Modified'));
  $('pSub').textContent = [car.year, car.body, car.colour].filter(Boolean).join(' \u00b7 ');
  const facts = $('pFacts'); facts.innerHTML = '';
  [['Year', car.year], ['Mileage', (car.mileage || 0).toLocaleString('en-GB') + ' miles'], ['Fuel', car.fuel], ['Gearbox', car.gearbox], ['Power', car.power], ['Colour', car.colour]]
    .filter(([, v]) => v).slice(0, 6).forEach(([k, v]) => { const f = el('div', 'fact'); f.appendChild(el('small', null, k)); f.appendChild(el('b', 'num', String(v))); facts.appendChild(f); });
  const bits = $('pBits'); bits.innerHTML = '';
  (car.bits || []).forEach((b) => bits.appendChild(el('span', null, b)));
  reportLink($('pReport'), car);
  $('pAsk').textContent = car.kind === 'stock' ? 'What does it sell for?' : 'What\u2019s it worth?';
  $('pAskSub').textContent = car.kind === 'stock' ? 'The retail price at a dealership' : 'What would it sell for? Be realistic';
  $('modGuessWrap').hidden = !car.mods;
  $('guessForm').classList.toggle('two', !!car.mods);
  $('modListShow').textContent = car.modlist ? 'The mods: ' + car.modlist : '';
  $('pHint').textContent = car.mods ? 'Two numbers this time. If the clock runs out, whatever you\u2019ve typed counts.' : 'Type your price and lock it in. If the clock runs out, whatever you\u2019ve typed counts.';
  $('guess').value = ''; $('modGuess').value = '';
  $('lockIn').disabled = false; $('lockIn').textContent = 'Lock it in';
  gallery(car.images);
  SFX.go();
  setTimeout(() => $('guess').focus({ preventScroll: true }), 150);

  /* the clock: the server's start time if we have one, so a refresh does not reset it */
  let startLocal = Date.now();
  const starts = store.get('piStarts', {});
  if (starts[car.key]) startLocal = starts[car.key];
  if (await fb()) {
    try {
      const sref = ref(db, 'pi/s/' + car.key + '/' + uid);
      let st = (await get(sref)).val();
      if (!st) { await set(sref, serverTimestamp()); st = (await get(sref)).val(); }
      if (st) startLocal = st - offset;
    } catch (e) { console.warn('Price It: start not recorded', e); }
  }
  starts[car.key] = startLocal; store.set('piStarts', starts);
  CUR.deadline = startLocal + secs * 1000;
  tick();
}

function tick() {
  const left = Math.max(0, CUR.deadline - Date.now()), frac = left / (CUR.secs * 1000);
  const secs = Math.ceil(left / 1000);
  /* a tick for each of the last five seconds, higher as it gets closer */
  if (secs !== CUR.lastSec) { if (CUR.lastSec != null && secs <= 5 && secs > 0) SFX.tick(secs); CUR.lastSec = secs; }
  $('ringT').textContent = secs;
  $('ringArc').style.strokeDashoffset = String(201.06 * (1 - frac));
  $('ringArc').style.stroke = left < 10000 ? '#c62d1f' : left < 20000 && CUR.secs > 30 ? '#e08a00' : '#14120e';
  $('ring').classList.toggle('warn', left < 10000);
  if (left <= 0) { SFX.buzz(); submit(true); return; }
  timer = requestAnimationFrame(tick);
}

function gallery(images) {
  const img = $('galImg'), dots = $('galDots');
  let i = 0;
  const draw = () => {
    img.src = images[i];
    /* the same photo, blurred, fills the space around it (Dan, 21 Dec: owners' photos were cut off) */
    $('gal').style.setProperty('--galbg', 'url("' + String(images[i]).replace(/"/g, '%22') + '")');
    dots.innerHTML = '';
    images.forEach((_, k) => dots.appendChild(el('i', k === i ? 'on' : '')));
    $('galPrev').hidden = $('galNext').hidden = images.length < 2;
  };
  $('galPrev').onclick = () => { i = (i - 1 + images.length) % images.length; draw(); };
  $('galNext').onclick = () => { i = (i + 1) % images.length; draw(); };
  let sx = null;
  $('gal').ontouchstart = (e) => { sx = e.touches[0].clientX; };
  $('gal').ontouchend = (e) => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 40) (dx < 0 ? $('galNext') : $('galPrev')).click(); sx = null; };
  draw();
}

moneyInput($('guess')); moneyInput($('modGuess'));
keypad([$('guess'), $('modGuess')], $('pHint'));
/* on a phone the countdown sits on the photo, so the pad and Lock it in fit on one screen */
if (TOUCH && window.innerWidth <= 640) $('gal').appendChild($('ring'));
$('guess').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && CUR && CUR.car.mods && !digits($('modGuess').value)) { e.preventDefault(); $('modGuess').focus(); }
});
$('guessForm').addEventListener('submit', (e) => { e.preventDefault(); submit(false); });

async function submit(timedOut) {
  if (!CUR || CUR.sent) return;
  let p = digits($('guess').value), m = digits($('modGuess').value);
  if (!timedOut && !p) { $('guess').focus(); toast('Type a price first'); return; }
  if (!timedOut && CUR.car.mods && !m) { $('modGuess').focus(); toast('And a figure for the mods'); return; }
  if (p && p < 100) p = 0;
  CUR.sent = true;
  if (!timedOut) SFX.lock();
  if (timer) { cancelAnimationFrame(timer); timer = null; }
  $('lockIn').disabled = true; $('lockIn').innerHTML = '<span class="spin"></span>';
  const { car, isDaily } = CUR;
  if (await fb()) {
    try {
      const rec = { p: Math.min(p, 5000000), ts: serverTimestamp() };
      if (car.mods && m) rec.m = Math.min(m, 2000000);
      await set(ref(db, 'pi/g/' + car.key + '/' + uid), rec);
    } catch (e) { console.warn('Price It: guess not saved', e); }
  }
  recordPlay(car, p, isDaily);
  if (m) { const plays = store.get('piPlays', {}); plays[car.key].m = m; store.set('piPlays', plays); }
  ga('pi_guess', { kind: car.kind, daily: !!isDaily, timed_out: !!timedOut && !p });
  reveal(car, p, m, isDaily);
}

/* ---------------- reveal ---------------- */
async function crowdGuesses(car) {
  if (TEST) return fakeGuesses(car);
  if (!(await fb())) return [];
  try {
    const v = (await get(ref(db, 'pi/g/' + car.key))).val() || {};
    return Object.keys(v).map((k) => ({ p: v[k].p || 0, m: v[k].m || 0, me: k === uid })).filter((g) => g.p > 0);
  } catch (e) { return []; }
}

/* The crowd at a glance (Dan, 19 December: "show them what others have guessed, i.e. the
   average guess, like bitemap"). Every guess is a soft dot on one price line, so the busy part
   glows; pins mark you, the crowd's average and (for forecourt cars) the real price. */
function trimmedMean(vals) {
  const v = vals.slice().sort((a, b) => a - b), cut = Math.floor(v.length * 0.1);
  const mid = v.slice(cut, v.length - cut);
  return mid.length ? mid.reduce((a, b) => a + b, 0) / mid.length : 0;
}
function strip(values, pins, label) {
  const v = values.slice().sort((a, b) => a - b), med = median(v);
  /* jokers (a pound, a billion) don't set the scale: they sit pinned at the ends */
  const sane = v.filter((n) => n >= med * 0.4 && n <= med * 2.5);
  const lo0 = sane[0] || med, hi0 = sane[sane.length - 1] || med;
  let lo = Math.min(lo0, ...pins.map((p) => p.v || lo0)), hi = Math.max(hi0, ...pins.map((p) => p.v || hi0));
  const pad = (hi - lo) * 0.08 || lo * 0.1 || 1000; lo = Math.max(0, lo - pad); hi += pad;
  const x = (n) => Math.max(0, Math.min(100, ((n - lo) / (hi - lo)) * 100));
  const wrap = el('div', 'strip');
  wrap.appendChild(el('div', 'carsub', label));
  const line = el('div', 'sline');
  v.forEach((n) => { const d = el('i', 'dot'); d.style.left = x(n) + '%'; line.appendChild(d); });
  pins.forEach((p) => {
    if (!p.v) return;
    const pin = el('span', 'pin ' + p.cls); pin.style.left = x(p.v) + '%';
    pin.appendChild(el('b', null, p.label)); pin.appendChild(el('em', 'num', money(p.v)));
    line.appendChild(pin);
  });
  wrap.appendChild(line);
  const ax = el('div', 'axis'); ax.append(el('span', 'num', money(lo)), el('span', 'num', money(hi))); wrap.appendChild(ax);
  return wrap;
}
function crowdLine(n) { return n + ' ' + (n === 1 ? 'guess' : 'guesses'); }

function vsBox(items) {
  const vs = el('div', 'vs');
  items.forEach(([k, v, cls]) => { const d = el('div'); d.appendChild(el('small', null, k)); d.appendChild(el('b', 'num ' + (cls || ''), v)); vs.appendChild(d); });
  return vs;
}

/* What Dan would say. One line per result, picked by the car so it stays the same if you come
   back, and not the same line every time. Written the way Dan talks on the forecourt. */
const DAN = {
  5: ['Spot on. Are you after a job? I\u2019m only half joking.', 'You\u2019ve done this before, haven\u2019t you?', 'Bang on. I\u2019d have shaken your hand on that one.'],
  4: ['Very close. You know your BMWs.', 'Sharp. I\u2019d be happy with that guess on a part exchange.', 'Nearly had it. Most people aren\u2019t that close.'],
  3: ['Not bad at all. Closer than most.', 'Close enough that I\u2019d stop and have a chat about it.', 'Decent. You\u2019d hold your own on the forecourt.'],
  2: ['Right area. Have another go and tighten it up.', 'In the right postcode, just not the right street.', 'Not miles off. The next one\u2019s yours.'],
  low: ['That\u2019s a cheeky offer. I get a few of those.', 'If you came in with that, I\u2019d have to ask my manager. He\u2019d say no.', 'Lowball. Mind you, I respect the confidence.'],
  high: ['You\u2019d overpay. Come and buy one from me.', 'Too generous. My kind of customer.', 'Steady on, it\u2019s not a limited edition.'],
  none: ['The clock got you. Happens to me when someone asks on the forecourt.', 'Thirty seconds goes quick, doesn\u2019t it?'],
  crowdClose: ['Bang in line with everyone else. The crowd agrees with you.', 'Right with the crowd on this one.'],
  crowdOff: ['You and the crowd don\u2019t agree on this one. Who\u2019s right?', 'Different view to everyone else. Interesting.']
};
function danSays(car, key) {
  const lines = DAN[key] || []; const box = $('rDan');
  if (!lines.length) { box.hidden = true; return; }
  box.querySelector('p').textContent = lines[hash(car.key + key) % lines.length];
  box.hidden = false;
}

async function reveal(car, p, m, isDaily) {
  /* only the round just played makes a noise, not opening an old result */
  const fresh = !!(CUR && CUR.car === car && CUR.sent && !CUR.heard); if (fresh) CUR.heard = true;
  show('reveal');
  history.replaceState({}, '', '/?car=' + car.key);
  $('rImg').src = car.kind === 'crowd' ? car.thumb : car.images[0];
  $('rTitle').textContent = car.year + ' ' + car.title;
  $('rSub').textContent = (car.mileage || 0).toLocaleString('en-GB') + ' miles' + (car.fuel ? ' \u00b7 ' + car.fuel : '') + (car.gearbox ? ' \u00b7 ' + car.gearbox : '');
  const crowdBox = $('rCrowd'); crowdBox.innerHTML = '<div class="carsub"><span class="spin"></span> Fetching everyone else\u2019s guesses\u2026</div>';
  $('rVs').innerHTML = '';
  followCard(car);
  reportLink($('rReport'), car);
  const call = $('rCallout'); call.innerHTML = '';

  if (car.kind === 'stock') {
    const actual = car.price, g = grade(p, actual), d = p ? (p - actual) / actual : null;
    $('rGrade').textContent = g.label;
    if (fresh) SFX.result(g.blocks, !!p);
    danSays(car, !p ? 'none' : g.blocks >= 2 ? String(g.blocks) : (p < actual ? 'low' : 'high'));
    $('rBig').textContent = money(actual);
    $('rBigSub').textContent = car.sold ? 'The retail price it was advertised at before it sold' : 'The retail price it\u2019s advertised at today';
    $('rVs').replaceWith(vsBox([
      ['You said', p ? money(p) : 'No guess'],
      ['Difference', d == null ? '\u2014' : (d > 0 ? '+' : '') + (d * 100).toFixed(1) + '%', d == null ? '' : Math.abs(d) <= 0.05 ? 'good' : d > 0 ? 'up' : 'down'],
      ['Points', p ? String(points(Math.abs(d))) : '0']
    ]));
    const vs = document.querySelector('#s-reveal .vs'); vs.id = 'rVs';
    totLine(p ? points(Math.abs(d)) : 0, vs);
    if (fresh) dayAdd(car, g.blocks, p ? points(Math.abs(d)) : 0, !p);
    const all = await crowdGuesses(car);
    crowdBox.innerHTML = '';
    const others = all.filter((x) => !x.me);
    if (others.length) {
      const myErr = p ? Math.abs(p - actual) : Infinity;
      const beat = others.filter((x) => Math.abs(x.p - actual) > myErr).length;
      const pct = Math.round((beat / others.length) * 100);
      const vals = all.map((x) => x.p), avg = trimmedMean(vals), med = median(vals), cd = (avg - actual) / actual;
      const rank = others.filter((x) => Math.abs(x.p - actual) < myErr).length + 1;
      if (p && others.length >= MIN_CROWD) crowdBox.appendChild(beatLine(pct, rank, others.length + 1));
      if (fresh && isDaily && p) { const dd = myDay(); dd.rank = { r: rank, of: others.length + 1 }; store.set('piDay', dd); }
      crowdBox.appendChild(el('h3', 'crowdh', 'What everyone else said'));
      crowdBox.appendChild(vsBox([['Average guess', money(avg)], ['Middle guess', money(med)], ['Players', String(all.length)]]));
      crowdBox.appendChild(el('p', null, (all.length >= MIN_CROWD ? biasLine(car, vals, actual) : '') + (Math.abs(cd) <= 0.03 ? 'The crowd nailed it: the average guess was within 3% of the real price. ' : 'The crowd thinks it\u2019s worth ' + Math.round(Math.abs(cd) * 100) + '% ' + (cd < 0 ? 'less' : 'more') + ' than it is. ') +
        (p && others.length < MIN_CROWD ? 'You were closer than ' + pct + '% of the ' + others.length + ' other ' + (others.length === 1 ? 'player' : 'players') + '.' : '')));
      crowdBox.appendChild(strip(vals, [{ v: actual, label: 'Real', cls: 'real' }, { v: avg, label: 'Crowd', cls: 'crowd' }, { v: p, label: 'You', cls: 'you' }], 'Every guess so far (' + crowdLine(vals.length) + ')'));
      CUR = Object.assign(CUR || {}, { pct });
    } else {
      crowdBox.appendChild(el('p', 'carsub', 'You\u2019re one of the first to play this one. Check back later to see how you compare.'));
    }
    shareSetup(car, p, isDaily, others.length ? CUR.pct : null);
    const t = el('b', null, car.sold ? 'This one\u2019s sold' : 'This one\u2019s for sale');
    const ptxt = el('p', null, car.sold ? 'Someone beat you to it. Want one like it? Tell me what you\u2019re after and I\u2019ll find it.' : 'Like the look of it? Ask me anything about it, or what yours is worth against it in part exchange.');
    const row = el('div', 'row');
    const wa = el('a', 'btn wa', 'WhatsApp Dan');
    wa.href = 'https://wa.me/' + WA + '?text=' + encodeURIComponent(car.sold ? 'Hi Dan, I just played What\u2019s The Price? on a ' + car.year + ' ' + car.title + ' that has sold. I\u2019m after something like it.' : 'Hi Dan, I just played What\u2019s The Price? on the ' + car.year + ' ' + car.title + ' (' + car.reg + '). Is it still available?');
    wa.target = '_blank'; wa.rel = 'noopener';
    wa.onclick = () => ga('pi_enquire', { key: car.key });
    row.appendChild(wa);
    if (car.url && !car.sold) { const v = el('a', 'btn', 'See the full advert'); v.href = car.url; v.target = '_blank'; v.rel = 'noopener'; row.appendChild(v); }
    call.appendChild(t); call.appendChild(ptxt); call.appendChild(row);
    /* and every forecourt answer offers to put their own car up */
    const mc = el('div', 'mycar'); mc.appendChild(el('p', null, 'Got a car of your own? See what people would pay for it.'));
    const mb = el('button', 'btn gold', 'Add my car'); mb.type = 'button'; mb.dataset.go = 'upload'; mc.appendChild(mb);
    call.appendChild(mc);
  } else {
    const all = await crowdGuesses(car);
    crowdBox.innerHTML = '';
    const med = median(all.map((x) => x.p));
    $('rGrade').textContent = all.length > 1 ? 'The crowd says' : 'You\u2019re one of the first';
    $('rBig').textContent = med ? money(med) : (p ? money(p) : '\u2014');
    $('rBigSub').textContent = all.length > 1 ? 'The middle of ' + all.length + ' guesses' : 'More guesses will come in. Check back later.';
    const dc = p && med ? (p - med) / med : null;
    if (fresh) SFX.result(dc == null ? 0 : Math.abs(dc) <= 0.03 ? 5 : Math.abs(dc) <= 0.08 ? 3 : Math.abs(dc) <= 0.2 ? 2 : 0, !!p);
    danSays(car, !p ? 'none' : dc == null ? '' : Math.abs(dc) <= 0.1 ? 'crowdClose' : 'crowdOff');
    /* owners' cars: up to 500 for landing near the crowd's middle guess */
    const cp = dc == null ? 0 : Math.max(0, Math.round(500 * (1 - Math.abs(dc) / 0.3)));
    if (fresh && cp) addPoints(cp);
    totLine(cp, $('rVs'));
    if (fresh) dayAdd(car, dc == null ? 0 : Math.abs(dc) <= 0.03 ? 5 : Math.abs(dc) <= 0.08 ? 4 : Math.abs(dc) <= 0.15 ? 3 : Math.abs(dc) <= 0.25 ? 2 : Math.abs(dc) <= 0.35 ? 1 : 0, cp, !p);
    const items = [['You said', p ? money(p) : 'No guess'], ['Owner thinks', car.owner ? money(car.owner) : 'Not saying']];
    items.push(['You v crowd', dc == null ? '\u2014' : (dc > 0 ? '+' : '') + (dc * 100).toFixed(0) + '%', dc == null ? '' : Math.abs(dc) <= 0.05 ? 'good' : dc > 0 ? 'up' : 'down']);
    const vs = vsBox(items); $('rVs').replaceWith(vs); vs.id = 'rVs';
    if (car.mods) {
      const mm = median(all.filter((x) => x.m).map((x) => x.m));
      if (car.modsHide) {
        crowdBox.appendChild(vsBox([['Your mods guess', m ? money(m) : 'No guess'], ['Crowd says', mm ? money(mm) : '\u2014']]));
        const say = el('p', 'modsay'); say.appendChild(el('small', null, 'The owner\u2019s keeping the exact figure private. They say:'));
        say.appendChild(document.createTextNode(modsSay(m, car.mods, String(car.key).length)));
        crowdBox.appendChild(say);
      } else crowdBox.appendChild(vsBox([['Your mods guess', m ? money(m) : 'No guess'], ['Crowd says', mm ? money(mm) : '\u2014'], ['Owner spent', money(car.mods)]]));
      if (car.modlist) crowdBox.appendChild(el('p', 'carsub', 'The mods: ' + car.modlist));
    }
    if (all.length > 1 && med) {
      const vals = all.map((x) => x.p), avg = trimmedMean(vals);
      const others = all.filter((x) => !x.me);
      if (p && others.length >= MIN_CROWD) {
        const myE = Math.abs(p - med), pct = Math.round(others.filter((x) => Math.abs(x.p - med) > myE).length / others.length * 100);
        crowdBox.appendChild(beatLine(pct, others.filter((x) => Math.abs(x.p - med) < myE).length + 1, others.length + 1, true));
      }
      crowdBox.appendChild(el('h3', 'crowdh', 'What everyone else said'));
      crowdBox.appendChild(vsBox([['Average guess', money(avg)], ['Middle guess', money(med)], ['Players', String(all.length)]]));
      crowdBox.appendChild(strip(vals, [{ v: car.owner, label: 'Owner', cls: 'real' }, { v: avg, label: 'Crowd', cls: 'crowd' }, { v: p, label: 'You', cls: 'you' }], 'Every guess so far (' + crowdLine(vals.length) + ')'));
    }
    reactBox(car, !!store.get('piPlays', {})[car.key]).then((rb) => { const at = $('rCrowd'); if (at && !$('s-reveal').hidden) at.appendChild(rb); });
    shareSetup(car, p, false, null, med);
    call.appendChild(el('b', null, 'Got a car? Test the waters'));
    call.appendChild(el('p', null, 'Put yours up, set what you think it\u2019s worth, and see what people would pay.'));
    const row = el('div', 'row'); const b = el('button', 'btn gold', 'Put my car up'); b.type = 'button'; b.dataset.go = 'upload'; row.appendChild(b);
    call.appendChild(row);
  }
  drawDay();
  spotOffer();
  prepareNext(car);
}

/* One car after another (Dan, 20 December: "make it flow better, without the clunky gaps").
   The next car is the next one you haven't played on the "Cars to price" list, worked out while
   you read your answer, its photo already loading. "Ready for the next one" goes straight into
   the round: no stop at the intro screen. */
async function queue(after) {
  const plays = store.get('piPlays', {});
  const list = await carsToPrice();
  const left = list.filter((x) => !plays[x.key] && x.key !== (after && after.key));
  const inList = !!(after && list.some((x) => x.key === after.key));
  return { next: left[0] || null, left: left.length, total: list.length, done: list.length - left.length, inList };
}
async function prepareNext(after) {
  if (BEAT && BEAT.cars.includes(after)) {
    const next = BEAT.cars.find((c) => carPoints(c) == null), left = BEAT.cars.filter((c) => carPoints(c) == null).length;
    if (next) { const im = new Image(); im.src = next.images[0]; }
    $('nextBtn').innerHTML = (next ? 'Next challenge car' : 'See who won') + ' <span aria-hidden="true">&rarr;</span>';
    $('nextLeft').textContent = next ? left + ' to go' : 'That\u2019s all ' + BEAT.cars.length;
    $('nextBtn').onclick = () => beatNext();
    return;
  }
  const q = await queue(after);
  if (q.next) { const im = new Image(); im.src = q.next.kind === 'crowd' ? q.next.thumb : q.next.images[0]; }
  $('nextBtn').innerHTML = q.next ? 'Ready for the next one <span aria-hidden="true">&rarr;</span>' : 'See all the cars <span aria-hidden="true">&rarr;</span>';
  $('nextLeft').textContent = q.next ? q.left + ' to go' : 'All done. Next car in ' + leftText(untilTomorrow());
  $('nextBtn').onclick = () => (q.next ? play(q.next, false) : crowdScreen());
  /* every 5 cars priced today: streak time (Dan, 21 December) */
  const n = myDay().cars.length, mark = ukDate() + ':' + n;
  if (q.next && n && n % 5 === 0 && store.get('piMoreAt', '') !== mark) {
    $('nextBtn').innerHTML = '\ud83d\udd25 It\u2019s streak time <span aria-hidden="true">&rarr;</span>';
    $('nextBtn').onclick = () => { store.set('piMoreAt', mark); history.pushState({}, '', '/#more'); moreScreen(true); };
    const sk = el('button', 'skipmore', 'Skip'); sk.type = 'button';
    sk.onclick = () => { store.set('piMoreAt', mark); play(q.next, false); };
    $('nextLeft').textContent = ''; $('nextLeft').appendChild(sk);
    return;
  }
  /* nothing left to price: today's Higher or Lower, then the streak game */
  if (!q.next) {
    const h = hiloState(), hiloDone = h && h.date === ukDate() && h.done;
    $('nextBtn').innerHTML = (hiloDone ? '\ud83d\udd25 Which costs more?' : '\u2b06\ufe0f\u2b07\ufe0f Higher or Lower') + ' <span aria-hidden="true">&rarr;</span>';
    $('nextBtn').onclick = () => { history.pushState({}, '', '/#' + (hiloDone ? 'more' : 'hilo')); hiloDone ? moreScreen(true) : hiloScreen(); };
  }
}
async function nextCar(after) {
  const q = await queue(after);
  return q.next ? play(q.next, false) : crowdScreen();
}

function shareSetup(car, p, isDaily, pct, med) {
  $('shareBtn').onclick = async () => {
    let text;
    const url = shareUrl(car.key);
    if (car.kind === 'stock') {
      const g = grade(p, car.price), d = p ? Math.abs(p - car.price) / car.price : null;
      const blocks = '\ud83d\udfe9'.repeat(g.blocks) + '\u2b1b'.repeat(5 - g.blocks);
      text = 'What\u2019s The Price? ' + (isDaily ? '#' + dayNo(ukDate()) + ' ' : '') + '\ud83d\ude97\n' + car.year + ' ' + car.title + '\n' + blocks + '\n' +
        (d == null ? 'Ran out of time!' : (d * 100).toFixed(1) + '% off \u00b7 ' + points(d) + ' pts') + (pct != null && p ? '\nCloser than ' + pct + '% of players' : '') + '\nCan you beat me?';
    } else {
      text = 'What would you pay for this ' + car.year + ' ' + car.title + '? I said ' + (p ? money(p) : 'nothing in time') + '. You\u2019ve got ' + (car.mods ? 60 : 45) + ' seconds.';
    }
    ga('pi_share', { kind: car.kind });
    try {
      if (navigator.share) { await navigator.share({ text, url }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text + '\n' + url); toast('Copied. Paste it anywhere.'); } catch (e) { toast('Could not copy on this browser'); }
  };
}

/* ---------------- Spot the difference (Dan, 21 December: "a few spot the differences that people
   can do or skip") ----------------
   A bonus round between cars: two photos of a forecourt car, five changes made to the bottom one.
   8 puzzles (5 more added 21 December). Tap where it's different (either photo). 90 seconds, 50 points a find, and a bonus for finding
   all five with time left. A wrong tap costs 3 seconds so tapping everywhere doesn't pay. The
   photos are made by hand in price-it-spot/ (x, y and r are fractions of the photo's width/height). */
const SPOTS = [
  { id: '237099', title: 'the M3', diffs: [[0.2695, 0.7569, 0.0352], [0.4914, 0.5958, 0.0352], [0.9, 0.1361, 0.043], [0.543, 0.1944, 0.0352], [0.0977, 0.5764, 0.0352]] },
  { id: '236110', title: 'the white X5', diffs: [[0.5445, 0.1319, 0.0352], [0.7773, 0.7153, 0.0352], [0.2656, 0.4597, 0.0352], [0.2203, 0.7222, 0.0586], [0.7148, 0.5417, 0.0312]] },
  { id: '250724', title: 'the blue X5', diffs: [[0.4984, 0.4819, 0.0352], [0.7125, 0.5458, 0.0312], [0.2742, 0.4569, 0.0352], [0.9008, 0.1375, 0.043], [0.8172, 0.7153, 0.0547]] },
  { id: '265539', title: 'the M4', diffs: [[0.4492, 0.6014, 0.0352], [0.2172, 0.5569, 0.0352], [0.1094, 0.5806, 0.0391], [0.5437, 0.2083, 0.0352], [0.9008, 0.1375, 0.043]] },
  { id: '257396', title: 'the red iX2', diffs: [[0.5039, 0.5444, 0.0352], [0.3008, 0.5208, 0.0352], [0.0773, 0.4292, 0.0297], [0.9, 0.1361, 0.043], [0.5437, 0.1667, 0.0352]] },
  { id: '255786', title: 'the blue X1', diffs: [[0.6242, 0.6333, 0.0352], [0.2859, 0.4569, 0.0352], [0.6969, 0.5653, 0.0297], [0.0992, 0.4625, 0.0391], [0.2203, 0.7153, 0.0641]] },
  { id: '261346', title: 'the 4 Series Gran Coup\u00e9', diffs: [[0.7758, 0.7014, 0.0352], [0.2984, 0.5139, 0.0352], [0.0922, 0.4931, 0.0375], [0.6781, 0.5667, 0.0297], [0.9297, 0.1181, 0.043]] },
  { id: '242633', title: 'the 2 Series Gran Coup\u00e9', diffs: [[0.832, 0.7569, 0.0352], [0.3672, 0.6069, 0.0391], [0.7125, 0.6361, 0.0297], [0.3047, 0.5361, 0.0352], [0.5437, 0.1806, 0.0352]] }
];
const SPOT_SECS = 90;
let SPOT = null;
function spotNext() { const done = store.get('piSpot', {}); return SPOTS.find((x) => done[x.id] == null) || null; }
/* offered on the reveal once you have priced 6 cars today (Dan, 21 December: "after 6 cars"), until you play or skip it */
function spotOffer() {
  const box = $('rSpot'), nx = spotNext(), d = myDay();
  if (!nx || BEAT || d.cars.length < 6 || store.get('piSpotSkip', '') === ukDate()) { box.hidden = true; return; }
  box.innerHTML = '';
  const t = el('div'); t.appendChild(el('b', null, '\ud83d\udd0d Fancy a breather?'));
  t.appendChild(el('span', null, 'Spot 5 differences on ' + nx.title + '. Up to 450 points. Totally optional.'));
  const row = el('div', 'row');
  const go1 = el('button', 'btn gold', 'Have a go'); go1.type = 'button';
  go1.onclick = () => { history.pushState({}, '', '/#spot'); spotScreen(); };
  const sk = el('button', 'btn ghost', 'Skip'); sk.type = 'button';
  sk.onclick = () => { store.set('piSpotSkip', ukDate()); box.hidden = true; ga('pi_spot_skip_offer'); };
  row.append(go1, sk); box.append(t, row); box.hidden = false;
}
function spotMark(found, i, cls) {
  const [x, y] = SPOT.p.diffs[i];
  ['spA', 'spB'].forEach((id) => { const m = el('i', 'spmark ' + (cls || '')); m.style.left = x * 100 + '%'; m.style.top = y * 100 + '%'; $(id).appendChild(m); });
}
function spotScreen() {
  const p = spotNext();
  show('spot');
  if (!p) { $('spTitle').textContent = 'You\u2019ve done them all'; $('spSub').textContent = 'More spot the differences are coming. Back to the cars?'; $('spPlay').hidden = true; $('spDone').hidden = false; $('spDoneMsg').textContent = ''; return; }
  SPOT = { p, found: [], end: 0, raf: null, over: false };
  $('spTitle').innerHTML = 'Spot the 5 differences on <em>' + p.title + '</em>';
  $('spSub').textContent = 'The bottom photo has 5 changes. Tap where they are. ' + SPOT_SECS + ' seconds, 50 points for each one. Wrong taps cost 3 seconds.';
  $('spPlay').hidden = false; $('spDone').hidden = true;
  ['spA', 'spB'].forEach((id, k) => { const box = $(id); box.innerHTML = ''; const im = el('img'); im.alt = k ? 'The changed photo' : 'The original photo'; im.src = 'price-it-spot/' + p.id + '-' + (k ? 'b' : 'a') + '.jpg'; im.draggable = false; box.appendChild(im); });
  $('spFound').textContent = '0 / 5';
  const startClock = () => { if (!SPOT || SPOT.end) return; SPOT.end = Date.now() + SPOT_SECS * 1000; spotTick(); };
  const b = $('spB').querySelector('img'); if (b.complete) startClock(); else { b.onload = startClock; b.onerror = startClock; }
  ga('pi_spot_start', { id: p.id });
}
function spotTick() {
  if (!SPOT || SPOT.over) return;
  const left = Math.max(0, SPOT.end - Date.now()), sec = Math.ceil(left / 1000);
  $('spTime').textContent = Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  $('spTime').classList.toggle('low', sec <= 15);
  if (!left) return spotFinish();
  SPOT.raf = requestAnimationFrame(spotTick);
}
function spotStop() { if (SPOT && SPOT.raf) cancelAnimationFrame(SPOT.raf); SPOT = null; }
function spotTap(e) {
  if (!SPOT || SPOT.over || !SPOT.end) return;
  const box = e.currentTarget, r = box.getBoundingClientRect();
  const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
  /* phones: at least a fingertip's reach around each change */
  const hit = SPOT.p.diffs.findIndex(([x, y, rr], i) => !SPOT.found.includes(i) && Math.hypot((fx - x) * r.width, (fy - y) * r.height) <= Math.max(rr * r.width * 1.25, 26));
  if (hit >= 0) {
    SPOT.found.push(hit); spotMark(true, hit); SFX.result(4, true);
    $('spFound').textContent = SPOT.found.length + ' / 5';
    if (SPOT.found.length === 5) spotFinish();
  } else {
    SPOT.end -= 3000;
    const x = el('i', 'spmiss'); x.style.left = fx * 100 + '%'; x.style.top = fy * 100 + '%'; box.appendChild(x); setTimeout(() => x.remove(), 650);
    try { navigator.vibrate && navigator.vibrate(40); } catch (er) {}
  }
}
function spotFinish() {
  if (!SPOT || SPOT.over) return;
  SPOT.over = true; if (SPOT.raf) cancelAnimationFrame(SPOT.raf);
  const n = SPOT.found.length, secsLeft = Math.max(0, Math.round((SPOT.end - Date.now()) / 1000));
  SPOT.p.diffs.forEach((d, i) => { if (!SPOT.found.includes(i)) spotMark(false, i, 'missed'); });
  const pts = n * 50 + (n === 5 ? Math.min(200, secsLeft * 3) : 0);
  const done = store.get('piSpot', {}); done[SPOT.p.id] = n; store.set('piSpot', done);
  if (pts) addPoints(pts);
  $('spDoneMsg').innerHTML = (n === 5 ? '\ud83c\udf89 All 5, with ' + secsLeft + ' seconds to spare.' : n ? 'You found ' + n + ' of 5. The ones you missed are circled.' : 'None this time. They\u2019re circled now, have a look.') +
    (pts ? ' <b>+' + pts + ' points</b>.' : '');
  $('spTime').textContent = n === 5 ? 'Done' : 'Time';
  $('spDone').hidden = false;
  ga('pi_spot_done', { id: SPOT.p.id, found: n });
}
$('spA').addEventListener('click', spotTap);
$('spB').addEventListener('click', spotTap);
$('spSkip').onclick = () => { if (SPOT && !SPOT.over) { const done = store.get('piSpot', {}); done[SPOT.p.id] = 0; store.set('piSpot', done); ga('pi_spot_skip', { id: SPOT.p.id }); } spotStop(); nextCar(null); };
$('spNext').onclick = () => { spotStop(); nextCar(null); };
$('spotLink').onclick = () => { history.pushState({}, '', '/#spot'); spotScreen(); };

/* ================= Which costs more? (Dan, 21 December: "let them keep going and get 3 strikes
   and a streak count they can share... every 5 cars let it be streak time") =================
   Two forecourt cars, tap the dearer one. Keep going until three wrong answers. Score = right
   answers, the streak is how many in a row. The pairs get closer in price as you go. Cars still
   waiting on your "Cars to price" list, today's car and the pick of the week are never used, so
   this can't give an answer away. */
let MORE = null;
const MORE_PTS = 40;
async function morePool() {
  await loadStock();
  const plays = store.get('piPlays', {}), skip = new Set();
  (await carsToPrice()).forEach((c) => { if (!plays[c.key]) skip.add(c.key); });
  [DAILY, WEEKLY].forEach((c) => { if (c && !plays[c.key]) skip.add(c.key); });
  const h = store.get('piHilo', null); if (h && h.date === ukDate() && !h.done) skip.add(h.key);
  return STOCK.filter((c) => c.price > 1000 && hasPhotos(c) && !skip.has(c.key));
}
function moreGap(score) { return score < 5 ? 0.25 : score < 10 ? 0.15 : score < 20 ? 0.08 : 0.03; }
function morePick() {
  const pool = MORE.pool, recent = new Set(MORE.recent), rnd = () => pool[Math.floor(Math.random() * pool.length)];
  for (let tries = 0; tries < 400; tries++) {
    const a = rnd(), b = rnd(), gap = Math.abs(a.price - b.price) / Math.min(a.price, b.price);
    if (a === b || recent.has(a.key) || recent.has(b.key) || gap < 0.02) continue;
    if (gap >= moreGap(MORE.score) || tries > 300) return [a, b];
  }
  return [pool[0], pool[1]];
}
function moreCard(car, side) {
  const b = el('button', 'mcar'); b.type = 'button'; b.dataset.side = side;
  const im = el('img'); im.alt = ''; im.src = car.images[0] || car.card; im.loading = 'eager'; b.appendChild(im);
  const t = el('div', 'mtxt');
  t.appendChild(el('b', null, car.year + ' ' + car.title));
  t.appendChild(el('span', null, (car.mileage || 0).toLocaleString('en-GB') + ' miles' + (car.fuel ? ' \u00b7 ' + car.fuel : '')));
  b.appendChild(t);
  const p = el('div', 'mprice num', '\u00a3???'); b.appendChild(p);
  return b;
}
/* A countdown bar (Dan, 21 Dec: "20 seconds each car" on Which costs more?, "30 seconds per
   guess" on Higher or Lower). Stops by itself if the player leaves the screen. */
const TIMERS = {};
function countdown(id, secs, screenId, onEnd) {
  stopCountdown(id);
  const box = $(id), bar = box.querySelector('u'), lab = box.querySelector('b'), t0 = performance.now();
  box.hidden = false; let last = null;
  const draw = (left) => {
    bar.style.transform = 'scaleX(' + Math.max(0, left / secs) + ')';
    const n = Math.ceil(left); lab.textContent = '0:' + String(n).padStart(2, '0');
    box.classList.toggle('low', left <= 5);
    if (n !== last) { if (last != null && n <= 5 && n > 0) SFX.tick(n); last = n; }
  };
  draw(secs);
  TIMERS[id] = setInterval(() => {
    if ($(screenId).hidden) return stopCountdown(id);
    const left = secs - (performance.now() - t0) / 1000;
    if (left <= 0) { draw(0); stopCountdown(id); onEnd(); return; }
    draw(left);
  }, 100);
}
function stopCountdown(id) { clearInterval(TIMERS[id]); TIMERS[id] = null; }
const MORE_SECS = 20, HILO_SECS = 30;
function moreDraw() {
  $('mScore').textContent = MORE.score; $('mStreak').textContent = MORE.streak;
  $('mStrikes').innerHTML = [0, 1, 2].map((i) => '<i class="' + (i < MORE.strikes ? 'on' : '') + '">\u2715</i>').join('');
}
/* Bonus rounds (Dan, 22 Dec): about every fifth pair is a car against everyday life (a year's pay,
   a wedding, a year at Eton) or a famous record fight (a banana vs a LaFerrari). See more-bonus.js. */
function bonusCard(it, side) {
  const b = el('button', 'mcar bonus'); b.type = 'button'; b.dataset.side = side;
  if (it.img) { const im = el('img'); im.alt = ''; im.src = it.img; im.loading = 'eager'; b.appendChild(im); }
  else b.appendChild(el('div', 'memo', it.emo || '\ud83c\udf81'));
  const t = el('div', 'mtxt'); t.appendChild(el('b', null, it.t)); t.appendChild(el('span', null, it.sub || ''));
  if (it.credit) t.appendChild(el('small', 'mcred', it.credit));
  b.appendChild(t); b.appendChild(el('div', 'mprice num', '\u00a3???'));
  return b;
}
function bonusPick() {
  MORE.bonusUsed = MORE.bonusUsed || [];
  const opts = [];
  BONUS_LIFE.forEach((x, i) => { if (!MORE.bonusUsed.includes('l' + i)) opts.push(['l', i]); });
  BONUS_DUELS.forEach((x, i) => { if (!MORE.bonusUsed.includes('d' + i)) opts.push(['d', i]); });
  for (let n = 0; n < 6 && opts.length; n++) {
    const [k, i] = opts.splice(Math.floor(Math.random() * opts.length), 1)[0];
    if (k === 'd') {
      MORE.bonusUsed.push('d' + i); const d = BONUS_DUELS[i], flip = Math.random() < 0.5;
      const items = flip ? [d.b, d.a] : [d.a, d.b], win = (d.ans === 'a') !== flip ? 0 : 1;
      return { items, shows: items.map((x) => x.show), win, fact: d.fact };
    }
    /* a forecourt car close enough in price to make it a real question (5-40% apart) */
    const life = BONUS_LIFE[i], recent = new Set(MORE.recent);
    const near = MORE.pool.filter((c) => !recent.has(c.key)).filter((c) => { const g = Math.abs(c.price - life.price) / Math.min(c.price, life.price); return g >= 0.05 && g <= 0.4; });
    if (!near.length) continue;
    MORE.bonusUsed.push('l' + i);
    const car = near[Math.floor(Math.random() * near.length)], flip = Math.random() < 0.5;
    const items = flip ? [life, car] : [car, life], prices = items.map((x) => x.price);
    return { items, prices, shows: prices.map(money), win: prices[0] >= prices[1] ? 0 : 1, fact: life.fact, car };
  }
  return null;
}
function moreRound() {
  MORE.n = (MORE.n || 0) + 1;
  const bonus = MORE.n % 5 === 0 ? bonusPick() : null;
  if (bonus) {
    MORE.pair = null; MORE.bonus = bonus; MORE.busy = false;
    if (bonus.car) { MORE.recent.push(bonus.car.key); MORE.recent = MORE.recent.slice(-16); }
    const box = $('mPair'); box.innerHTML = '';
    const cards = bonus.items.map((it, i) => (it.key ? moreCard(it, i) : bonusCard(it, i)));
    box.append(el('div', 'mbonus', '\ud83c\udf81 Bonus round'), cards[0], el('div', 'mvs', 'or'), cards[1]);
    cards.forEach((c) => { c.onclick = () => morePickSide(+c.dataset.side); });
    countdown('mTimer', MORE_SECS, 's-more', () => morePickSide(-1));
    return;
  }
  MORE.bonus = null;
  const [a, b] = morePick(); MORE.pair = [a, b]; MORE.busy = false;
  MORE.recent.push(a.key, b.key); MORE.recent = MORE.recent.slice(-16);
  const box = $('mPair'); box.innerHTML = '';
  const ca = moreCard(a, 0), cb = moreCard(b, 1);
  box.append(ca, el('div', 'mvs', 'or'), cb);
  [ca, cb].forEach((c) => { c.onclick = () => morePickSide(+c.dataset.side); });
  countdown('mTimer', MORE_SECS, 's-more', () => morePickSide(-1));
  /* the next pair's photos load while this one is played */
  setTimeout(() => { if (!MORE) return; const nx = morePick(); nx.forEach((c) => { const i = new Image(); i.src = c.images[0] || c.card; }); }, 300);
}
function countUp(node, to) {
  const t0 = performance.now(), dur = 550;
  const step = (t) => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); node.textContent = money(to * e); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function morePickSide(side) {
  if (!MORE || MORE.busy || MORE.over) return;
  MORE.busy = true; stopCountdown('mTimer');
  const timedOut = side < 0, B = MORE.bonus;
  const [a, b] = B ? [{ price: B.win === 0 ? 1 : 0 }, { price: B.win === 1 ? 1 : 0 }] : MORE.pair;
  const right = !timedOut && (B ? side === B.win : MORE.pair[side].price >= MORE.pair[1 - side].price);
  const cards = $('mPair').querySelectorAll('.mcar');
  cards.forEach((c, i) => {
    if (!B) countUp(c.querySelector('.mprice'), MORE.pair[i].price);
    else if (B.prices) countUp(c.querySelector('.mprice'), B.prices[i]);
    else c.querySelector('.mprice').textContent = B.shows[i];
    c.classList.add('shown');
  });
  if (B && B.fact) setTimeout(() => toast(B.fact, 2600), 500);
  if (timedOut) { const w = a.price >= b.price ? 0 : 1; cards[w].classList.add('win'); cards[1 - w].classList.add('other'); toast('⏰ Time’s up! That’s a strike.', 1600); }
  else { cards[side].classList.add(right ? 'win' : 'lose'); cards[1 - side].classList.add(right ? 'other' : 'win'); }
  if (right) {
    MORE.score++; MORE.streak++; MORE.best = Math.max(MORE.best, MORE.streak); MORE.log.push(1);
    SFX.result(MORE.streak % 5 === 0 ? 5 : 3, true);
    if (MORE.streak && MORE.streak % 5 === 0) toast('\ud83d\udd25 ' + MORE.streak + ' in a row!', 1400);
  } else {
    MORE.strikes++; MORE.streak = 0; MORE.log.push(0); SFX.result(0, true);
  }
  moreDraw();
  ga('pi_more_answer', { right, score: MORE.score });
  setTimeout(() => { if (!MORE) return; if (MORE.strikes >= 3) moreOver(); else moreRound(); }, B ? 3300 : right ? 1300 : 1900);
}
function moreOver() {
  MORE.over = true; stopCountdown('mTimer'); $('mTimer').hidden = true;
  const pts = MORE.score * MORE_PTS; if (pts) addPoints(pts);
  const st = store.get('piMore', { best: 0, bestStreak: 0, played: 0 });
  const pb = MORE.score > (st.best || 0);
  st.best = Math.max(st.best || 0, MORE.score); st.bestStreak = Math.max(st.bestStreak || 0, MORE.best); st.played = (st.played || 0) + 1;
  store.set('piMore', st);
  $('mPair').innerHTML = '';
  $('moTitle').textContent = MORE.score >= 20 ? 'Unreal. ' + MORE.score + ' right.' : MORE.score >= 10 ? 'Proper car person. ' + MORE.score + ' right.' : MORE.score >= 5 ? 'Not bad! ' + MORE.score + ' right.' : 'Three strikes. ' + MORE.score + ' right.';
  $('moSub').innerHTML = 'Best streak <b>\ud83d\udd25 ' + MORE.best + '</b> \u00b7 ' + (pb ? '<b>New personal best!</b>' : 'Your best: ' + st.best) + (pts ? ' \u00b7 <b>+' + pts + ' points</b>' : '');
  $('moGrid').textContent = moreGrid();
  $('mOver').hidden = false; $('mBar').hidden = true;
  ga('pi_more_over', { score: MORE.score, best_streak: MORE.best });
}
function moreGrid() { const l = MORE.log.slice(-40); return l.map((x) => (x ? '\u2705' : '\u274c')).join(''); }
async function moreScreen(fromFlow) {
  show('more');
  $('mOver').hidden = true; $('mBar').hidden = false; $('mTimer').hidden = true; $('mPair').innerHTML = '<div class="carsub"><span class="spin"></span> Lining up the cars\u2026</div>';
  $('mEyebrow').textContent = fromFlow ? '\ud83d\udd25 Streak time' : '\ud83d\udd25 Streak mode';
  $('mBack').textContent = fromFlow ? 'Back to the cars' : 'Done';
  $('moNext').innerHTML = fromFlow ? 'Back to the cars <span aria-hidden="true">&rarr;</span>' : 'Price some cars <span aria-hidden="true">&rarr;</span>';
  const pool = await morePool();
  MORE = { pool, score: 0, streak: 0, best: 0, strikes: 0, log: [], recent: [], over: false, busy: false, fromFlow: !!fromFlow };
  if (pool.length < 4) { $('mPair').innerHTML = '<p class="carsub">Not enough cars right now. Try again later.</p>'; return; }
  moreDraw(); moreRound();
  ga('pi_more_start', { from_flow: !!fromFlow });
}
function moreStop() { MORE = null; stopCountdown('mTimer'); }
$('mBack').onclick = () => { const f = MORE && MORE.fromFlow; if (MORE && !MORE.over && MORE.score) moreOver(); moreStop(); f ? nextCar(null) : go('home'); };
$('moAgain').onclick = () => moreScreen(MORE && MORE.fromFlow);
$('moNext').onclick = () => { moreStop(); nextCar(null); };
$('moShare').onclick = async () => {
  if (!MORE) return;
  const text = 'Which costs more? \ud83d\ude97\ud83d\udcb7\nI got ' + MORE.score + ' right \u00b7 best streak \ud83d\udd25' + MORE.best + '\n' + moreGrid() + '\nCan you beat me?';
  const url = 'https://whatstheprice.co.uk/more/';
  ga('pi_more_share', { score: MORE.score });
  try { if (navigator.share) { await navigator.share({ text, url }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text + '\n' + url); toast('Copied. Paste it anywhere.'); } catch (e) { toast('Could not copy on this browser'); }
};

/* ================= Higher or Lower (Dan, 21 December: "finite and perfect this") =================
   One car a day, the same for everyone: six guesses at its price, each answered with higher or
   lower, until you're within 2% (Dan, 21 Dec). Within 5% shows as close. Picked from the forecourt, never a car
   on the "Cars to price" list, today's car or the pick of the week. */
const HILO_TRIES = 6;
async function hiloCar() {
  const date = ukDate(), h = store.get('piHilo', null);
  await loadStock(); await details();
  if (h && h.date === date && STOCK_BY[h.key]) return STOCK_BY[h.key];
  if (!DAILY) DAILY = await todaysCar();
  if (!WEEKLY) WEEKLY = await weeklyCar();
  const skip = new Set((await carsToPrice()).map((c) => c.key).concat([DAILY && DAILY.key, WEEKLY && WEEKLY.key]));
  let best = null, bh = -1;
  forSale().forEach((c) => { if (skip.has(c.key) || !hasPhotos(c) || !c.price) return; const x = hash('hilo|' + date + '|' + c.key); if (x > bh) { bh = x; best = c; } });
  if (best) store.set('piHilo', { date, key: best.key, g: [], done: false, win: false });
  return best;
}
function hiloState() { return store.get('piHilo', null); }
function hiloBand(g, price) { const d = Math.abs(g - price) / price; return d <= 0.02 ? 'win' : d <= 0.05 ? 'close' : 'far'; }
function hiloRows(car) {
  const s = hiloState(), box = $('hRows'); box.innerHTML = '';
  for (let i = 0; i < HILO_TRIES; i++) {
    const g = s.g[i], row = el('div', 'hrow');
    if (g == null) { row.classList.add('empty'); row.appendChild(el('span', 'num', (i + 1) + '')); box.appendChild(row); continue; }
    const band = hiloBand(g, car.price); row.classList.add(band);
    if (!g) { row.classList.add('timeout'); row.appendChild(el('span', 'num hg', '\u23f0 Time\u2019s up')); row.appendChild(el('span', 'hhint', 'No guess')); box.appendChild(row); continue; }
    row.appendChild(el('span', 'num hg', money(g)));
    row.appendChild(el('span', 'hhint', band === 'win' ? '\u2705 Got it' : (g < car.price ? '\u2b06\ufe0f Higher' : '\u2b07\ufe0f Lower') + (band === 'close' ? ' \u00b7 close!' : '')));
    box.appendChild(row);
  }
}
/* the range the price must be in, from the guesses so far */
function hiloLeft(car) {
  const s = hiloState(), left = HILO_TRIES - s.g.length;
  const lo = Math.max(0, ...s.g.filter((g) => g < car.price)), hi = Math.min(Infinity, ...s.g.filter((g) => g > car.price));
  const range = lo && hi < Infinity ? 'Somewhere between ' + money(lo) + ' and ' + money(hi) : lo ? 'More than ' + money(lo) : hi < Infinity ? 'Less than ' + money(hi) : '';
  $('hLeft').innerHTML = '';
  if (range) $('hLeft').appendChild(el('b', null, range + '. '));
  $('hLeft').appendChild(document.createTextNode(s.g.length ? left + (left === 1 ? ' guess left.' : ' guesses left.') : 'Six guesses. The retail price it\u2019s advertised at, within 2% wins.'));
}
function hiloGrid(car) { const s = hiloState(); return s.g.map((g) => ({ win: '\ud83d\udfe9', close: '\ud83d\udfe8', far: '\u2b1b' })[hiloBand(g, car.price)]).join(''); }
let HILO = null;
async function hiloScreen() {
  show('hilo');
  $('hDone').hidden = true; $('hForm').hidden = true; $('hRows').innerHTML = '<div class="carsub"><span class="spin"></span> Getting today\u2019s car\u2026</div>';
  const car = await hiloCar(); HILO = car;
  if (!car) { $('hRows').innerHTML = '<p class="carsub">No car today. Check back tomorrow.</p>'; return; }
  $('hNo').textContent = '#' + dayNo(ukDate());
  $('hImg').src = car.images[0];
  const th = $('hThumbs'); th.innerHTML = '';
  car.images.slice(0, 6).forEach((u, i) => { const b = el('button', i ? '' : 'on'); b.type = 'button'; const im = el('img'); im.src = u; im.alt = ''; b.appendChild(im); b.onclick = () => { $('hImg').src = u; th.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); }; th.appendChild(b); });
  $('hTitle').textContent = car.year + ' ' + car.title;
  $('hFacts').innerHTML = '';
  $('hFacts').textContent = [car.year, (car.mileage || 0).toLocaleString('en-GB') + ' miles', car.fuel, car.gearbox, car.power, car.colour].filter(Boolean).join(' \u00b7 ');
  $('hBits').innerHTML = ''; (car.bits || []).slice(0, 4).forEach((b) => $('hBits').appendChild(el('span', null, b)));
  hiloRows(car);
  const s = hiloState();
  if (s.done) hiloEnd(car, false); else { $('hForm').hidden = false; $('hGuess').value = ''; hiloLeft(car); hiloClock(); }
  ga('pi_hilo_open');
}
/* 30 seconds a guess: whatever's typed counts when it runs out, or the guess is lost */
function hiloClock() {
  countdown('hTimer', HILO_SECS, 's-hilo', () => {
    const car = HILO, s = hiloState(); if (!car || !s || s.done) return;
    if (digits($('hGuess').value) >= 100) { $('hForm').requestSubmit(); return; }
    s.g.push(0);
    if (s.g.length >= HILO_TRIES) { s.done = true; s.win = false; }
    store.set('piHilo', s); hiloRows(car); $('hGuess').value = '';
    toast('\u23f0 Time\u2019s up! That guess is gone.', 1800);
    if (s.done) hiloEnd(car, true); else { SFX.result(0, true); hiloLeft(car); hiloClock(); }
  });
}
function hiloEnd(car, fresh) {
  const s = hiloState(); stopCountdown('hTimer');
  $('hForm').hidden = true; $('hDone').hidden = false;
  $('hdTitle').textContent = s.win ? (s.g.length === 1 ? 'First go! Unbelievable.' : 'Got it in ' + s.g.length + '!') : 'Out of guesses';
  $('hdPrice').textContent = money(car.price);
  $('hdSub').textContent = car.sold ? 'The retail price it was advertised at before it sold' : 'The retail price it\u2019s advertised at today';
  const pts = s.win ? (HILO_TRIES + 1 - s.g.length) * 100 : 0;
  $('hdPts').innerHTML = (pts ? '<b>+' + pts + ' points</b> \u00b7 ' : '') + 'A new car tomorrow, in ' + leftText(untilTomorrow()) + '.';
  if (fresh) {
    if (pts) addPoints(pts);
    const st = store.get('piHiloStats', { played: 0, wins: 0, streak: 0, last: '' });
    const y = ukDate(new Date(Date.now() - 864e5));
    st.played++; if (s.win) { st.wins++; st.streak = st.last === y ? st.streak + 1 : 1; st.last = ukDate(); } else st.streak = 0;
    store.set('piHiloStats', st);
    SFX.result(s.win ? (s.g.length <= 2 ? 5 : 3) : 0, true);
    ga('pi_hilo_done', { win: s.win, tries: s.g.length });
  }
  const st = store.get('piHiloStats', { played: 0, wins: 0, streak: 0 });
  $('hdStats').innerHTML = '';
  [['Played', st.played], ['Won', st.wins], ['Win streak', st.streak]].forEach(([k, v]) => { const d = el('div'); d.appendChild(el('b', 'num', String(v))); d.appendChild(document.createTextNode(k)); $('hdStats').appendChild(d); });
  const ask = $('hdAsk'); ask.href = 'https://wa.me/' + WA + '?text=' + encodeURIComponent('Hi Dan, I just played Higher or Lower on the ' + car.year + ' ' + car.title + (car.reg ? ' (' + car.reg + ')' : '') + '. Is it still available?');
  ask.hidden = !!car.sold;
}
$('hForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const car = HILO, s = hiloState(); if (!car || !s || s.done) return;
  const g = digits($('hGuess').value);
  if (g < 100) { toast('Type a price first'); $('hGuess').focus(); return; }
  s.g.push(Math.min(g, 5000000));
  const band = hiloBand(g, car.price);
  if (band === 'win') { s.done = true; s.win = true; }
  else if (s.g.length >= HILO_TRIES) { s.done = true; s.win = false; }
  store.set('piHilo', s);
  hiloRows(car);
  $('hGuess').value = '';
  if (s.done) hiloEnd(car, true);
  else { SFX.result(band === 'close' ? 2 : 1, true); hiloLeft(car); hiloClock(); $('hGuess').focus(); }
});
moneyInput($('hGuess'));
keypad([$('hGuess')], $('hLeft'));
$('hdShare').onclick = async () => {
  const car = HILO, s = hiloState(); if (!car || !s) return;
  const text = 'What\u2019s The Price? Higher or Lower #' + dayNo(ukDate()) + ' \u2b06\ufe0f\u2b07\ufe0f\n' + hiloGrid(car) + ' ' + (s.win ? s.g.length : 'X') + '/' + HILO_TRIES + '\nCan you do better?';
  const url = 'https://whatstheprice.co.uk/hilo/';
  ga('pi_hilo_share', { win: s.win });
  try { if (navigator.share) { await navigator.share({ text, url }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text + '\n' + url); toast('Copied. Paste it anywhere.'); } catch (e) { toast('Could not copy on this browser'); }
};
$('hdNext').onclick = () => nextCar(null);
/* home: the two extra ways to play */
function drawModes() {
  const st = store.get('piMore', { best: 0 }), h = hiloState(), today = h && h.date === ukDate();
  $('modeMoreSub').textContent = st.best ? 'Your best: ' + st.best + ' right' : '3 strikes and you\u2019re out';
  $('modeHiloSub').textContent = today && h.done ? (h.win ? 'Done today \u2705 Got it in ' + h.g.length : 'Done today. New car in ' + leftText(untilTomorrow())) : 'Six guesses';
}

/* ================= Reactions on people's cars (Dan, 21 December) =================
   One tap each, after you've guessed: pi/r/<car>/<uid> = b|p|d|w|m (database rules allow only
   these, and only from someone who guessed the car). Counts show to everyone who has played. */
const REACTS = [['b', '\ud83d\udd25', 'Bargain'], ['p', '\ud83d\ude2c', 'Bit punchy'], ['d', '\ud83d\ude97', 'Would daily it'], ['w', '\ud83d\ude0d', 'Dream car'], ['m', '\ud83d\udee0\ufe0f', 'Mods are worth it']];
async function reactData(car) {
  const out = { counts: {}, mine: null };
  if (TEST) {
    const r = rnd('r' + car.key); REACTS.forEach(([k]) => { out.counts[k] = Math.floor(r() * 9); });
    out.mine = store.get('piReact', {})[car.key] || null; if (out.mine) out.counts[out.mine]++;
    return out;
  }
  if (!(await fb())) return out;
  try {
    const v = (await get(ref(db, 'pi/r/' + car.key))).val() || {};
    Object.keys(v).forEach((u) => { out.counts[v[u]] = (out.counts[v[u]] || 0) + 1; if (u === uid) out.mine = v[u]; });
  } catch (e) {}
  return out;
}
async function reactBox(car, canVote) {
  const box = el('div', 'reacts');
  box.appendChild(el('h3', 'crowdh', canVote ? 'What do you reckon?' : 'What people reckon'));
  const row = el('div', 'rrow'); box.appendChild(row);
  const list = REACTS.filter(([k]) => k !== 'm' || car.mods);
  let data = await reactData(car);
  const draw = () => {
    row.innerHTML = '';
    list.forEach(([k, e, label]) => {
      const n = data.counts[k] || 0, b = el('button', 'react' + (data.mine === k ? ' on' : '')); b.type = 'button';
      b.appendChild(el('span', 're', e)); b.appendChild(el('span', 'rl', label)); b.appendChild(el('b', 'num', String(n)));
      b.disabled = !canVote;
      b.onclick = async () => {
        const prev = data.mine, next = prev === k ? null : k;
        if (prev) data.counts[prev] = Math.max(0, (data.counts[prev] || 1) - 1);
        if (next) data.counts[next] = (data.counts[next] || 0) + 1;
        data.mine = next; draw();
        if (next) { try { navigator.vibrate && navigator.vibrate(20); } catch (er) {} }
        if (TEST) { const m = store.get('piReact', {}); if (next) m[car.key] = next; else delete m[car.key]; store.set('piReact', m); return; }
        try { await set(ref(db, 'pi/r/' + car.key + '/' + uid), next); ga('pi_react', { r: next || 'none' }); } catch (er) { toast('That didn\u2019t save. Try again.'); }
      };
      row.appendChild(b);
    });
  };
  draw();
  return box;
}

/* ---------------- upload ---------------- */
const SPEC = ['Full service history', 'One owner', 'Low mileage', 'Panoramic roof', 'Leather', 'Heated seats', 'Premium sound', 'Head-up display', 'Parking cameras', 'Adaptive cruise', 'Tow bar', 'New tyres', 'Upgraded wheels', 'Warranty left'];
let PHOTOS = [];   /* [{full, thumb}] after the plate blur */
/* Upload protection (Dan, 19 December: "some level of protection so bots cannot add lots of
   images"). Server side, in database.rules.json: one upload per browser every 10 minutes, one
   upload across the whole site every 30 seconds (pi/lastAny, so new browsers or fresh anonymous
   accounts don't get round it), size and count limits on photos, nothing public until Dan
   approves, and Dan's switch pi/config/uploads to stop all uploads at once. On the page: a box
   only bots fill in, the form must have been open a few seconds, and you must have played a car. */
let UPLOAD_OPENED = 0;
function uploadScreen() {
  show('upload');
  UPLOAD_OPENED = Date.now();
  fb().then((ok) => ok && get(ref(db, 'pi/config/uploads'))).then((x) => {
    if (x && x.val() === false) $('upErr').textContent = 'New cars are paused for a little while. Play a few in the meantime and try again later.';
  }).catch(() => {});
  drawPhotos();
  const chips = $('specChips');
  if (!chips.children.length) SPEC.forEach((s) => {
    const b = el('button', null, s); b.type = 'button'; b.setAttribute('aria-pressed', 'false');
    b.onclick = () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
    chips.appendChild(b);
  });
  ga('pi_upload_view');
}
function drawPhotos() {
  const g = $('phGrid'); g.innerHTML = '';
  PHOTOS.forEach((ph, i) => {
    const d = el('div', 'ph'); const img = el('img'); img.src = ph.thumb; img.alt = 'Photo ' + (i + 1); d.appendChild(img);
    const x = el('button', 'x', '\u00d7'); x.type = 'button'; x.setAttribute('aria-label', 'Remove photo'); x.onclick = (e) => { e.stopPropagation(); PHOTOS.splice(i, 1); drawPhotos(); };
    const ed = el('button', 'ed', 'Blur more'); ed.type = 'button'; ed.onclick = async (e) => {
      e.stopPropagation();
      const r = await window.PlateBlur.edit(ph.full, { title: 'Add a blur', skipDetect: true });
      if (r) { PHOTOS[i] = r; drawPhotos(); }
    };
    d.appendChild(x); d.appendChild(ed); g.appendChild(d);
  });
  if (PHOTOS.length < 4) {
    const add = el('div', 'ph'); add.setAttribute('role', 'button'); add.tabIndex = 0;
    add.innerHTML = '<span><b style="font-size:26px;display:block">+</b>' + (PHOTOS.length ? 'Add another' : 'Add photos') + '</span>';
    add.onclick = () => $('phInput').click();
    add.onkeydown = (e) => { if (e.key === 'Enter') $('phInput').click(); };
    g.appendChild(add);
  }
}
$('phInput').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files || []).slice(0, 4 - PHOTOS.length);
  e.target.value = '';
  for (let i = 0; i < files.length; i++) {
    try {
      const r = await window.PlateBlur.edit(files[i], { title: 'Photo ' + (PHOTOS.length + 1) + ': hide the number plate' });
      if (r) PHOTOS.push(r);
    } catch (err) { toast(err.message || 'That photo could not be opened'); }
    drawPhotos();
  }
  if (files.length) ga('pi_photo_added', { count: PHOTOS.length });
});
$('uOffer').onchange = () => { $('offerFields').hidden = !$('uOffer').checked; };
$('uModded').onchange = () => { $('modFields').hidden = !$('uModded').checked; };
[$('uOwner'), $('uMods'), $('uMiles')].forEach(moneyInput);

/* ---------------- "Find my car": reg -> details + estimated mileage ----------------
   Uses Dan's existing lookup worker (DVLA + DVSA MOT history). The reg is only sent
   there; it is never saved to the database or shown on the car. */
const LOOKUP = 'https://vehicleproxy.danielcane1992.workers.dev/?target=vehicle-lookup&reg=';
const KEEP_UP = new Set(['BMW', 'AMG', 'GTI', 'GTD', 'TDI', 'TSI', 'TFSI', 'RS', 'ST', 'GT', 'SE', 'SRI', 'AWD', '4WD', 'HSE', 'SVR', 'JCW', 'DS', 'MG', 'BYD', 'GR', 'TT', 'R', 'S', 'M', 'GS', 'VXR', 'ZS', 'EV', 'PHEV', 'MHEV', 'MHT', 'CDI', 'TDCI', 'HDI', 'DCI']);
const LOWER_PRE = { XDRIVE: 'xDrive', SDRIVE: 'sDrive', EDRIVE: 'eDrive', IX: 'iX', I3: 'i3', I4: 'i4', I5: 'i5', I7: 'i7', I8: 'i8', IX1: 'iX1', IX2: 'iX2', IX3: 'iX3' };
function tidyWord(w) {
  if (LOWER_PRE[w]) return LOWER_PRE[w];
  if (KEEP_UP.has(w)) return w;
  const dr = w.match(/^([XSE])DRIVE(\d+)([A-Z]?)$/); if (dr) return dr[1].toLowerCase() + 'Drive' + dr[2] + dr[3].toLowerCase();   /* XDRIVE30D -> xDrive30d */
  if (/^[A-Z]?\d{2,3}[A-Z]{1,2}$/.test(w)) return w.replace(/([A-Z]{1,2})$/, (m) => m.toLowerCase());   /* 320D -> 320d, M340I -> M340i */
  if (/\d/.test(w) || w.length <= 2 || !/[AEIOU]/.test(w)) return w;                                  /* X5, A4, 4M, GLC */                                                      /* X5, A4, 4M */
  return w.charAt(0) + w.slice(1).toLowerCase();
}
function tidy(str) { return String(str || '').trim().split(/\s+/).map((w) => w.split('-').map(tidyWord).join('-')).join(' '); }
function tidyMake(m) {
  const opt = Array.from(document.querySelectorAll('#makes option')).map((o) => o.value).find((v) => v.toUpperCase() === String(m).toUpperCase());
  return opt || tidy(m);
}
function fuelOf(f) {
  f = String(f || '').toUpperCase();
  if (/ELECTRIC(ITY)?$/.test(f) && !/HYBRID|PETROL|DIESEL/.test(f)) return 'Electric';
  if (/HYBRID|PETROL\/ELEC|DIESEL\/ELEC|ELECTRIC (PETROL|DIESEL)/.test(f)) return 'Hybrid';
  if (/DIESEL/.test(f)) return 'Diesel';
  if (/PETROL/.test(f)) return 'Petrol';
  return '';
}
/* Latest MOT reading plus the car's own yearly rate since (from its older MOTs,
   or from new if it has only had one). Nearest 100. */
function estimateMiles(d) {
  const tests = (d.motHistory || []).filter((t) => t.odo > 0 && t.date)
    .map((t) => ({ at: Date.parse(t.date), mi: t.odoUnit === 'KM' ? Math.round(t.odo / 1.609) : t.odo }))
    .sort((a, b) => b.at - a.at);
  if (!tests.length) return null;
  const last = tests[0], YR = 365.25 * 864e5;
  let rate = null;
  const first = tests[tests.length - 1];
  if (first !== last && last.at - first.at > YR / 2 && last.mi >= first.mi) rate = (last.mi - first.mi) / ((last.at - first.at) / YR);
  else if (d.year) { const age = (last.at - Date.parse(d.year + '-07-01')) / YR; if (age > 0.5) rate = last.mi / age; }
  if (rate == null || rate < 0 || rate > 40000) rate = 7000;
  const since = Math.max(0, (Date.now() - last.at) / YR);
  return { last: last.mi, lastAt: last.at, rate: Math.round(rate / 100) * 100, now: Math.round((last.mi + rate * since) / 100) * 100 };
}
let regBusy = false;
async function findMyCar() {
  const note = $('regNote'), reg = $('uReg').value.replace(/\s/g, '').toUpperCase();
  note.className = 'regnote';
  if (!/^[A-Z0-9]{2,8}$/.test(reg)) { note.classList.add('bad'); note.textContent = 'Pop your full reg in first, e.g. AB12 CDE.'; return; }
  if (regBusy) return;
  regBusy = true; $('regBtn').disabled = true; note.textContent = 'Looking it up\u2026';
  try {
    const r = await within(fetch(LOOKUP + encodeURIComponent(reg)).then((x) => x.json()), 12000);
    if (!r || r.error || !(r.make || r.model)) {
      note.classList.add('bad');
      note.textContent = r && /many/i.test(r.error || '') ? 'Too many lookups just now. Try again in a minute, or fill it in below.' : 'Couldn\u2019t find that one. Check the reg, or just fill it in below.';
      ga('pi_reg_lookup', { found: false }); return;
    }
    let model = String(r.model || '').trim().toUpperCase(), auto = false;
    if (/\s(AUTO|A)$/.test(model)) { auto = true; model = model.replace(/\s(AUTO|A)$/, ''); }
    if (r.make) $('uMake').value = tidyMake(r.make);
    if (model) $('uModel').value = tidy(model).slice(0, 60);
    if (r.year) $('uYear').value = r.year;
    const fuel = fuelOf(r.fuelType); if (fuel) $('uFuel').value = fuel;
    if (auto) $('uGear').value = 'Automatic';
    if (r.colour && !$('uColour').value.trim()) $('uColour').value = tidy(r.colour);
    const est = estimateMiles(r), month = (t) => new Date(t).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
    let msg = '<b>Found it.</b> Give the details a check, and add the exact model if you know it.';
    if (est) {
      $('uMiles').value = est.now.toLocaleString('en-GB'); $('uMiles').classList.add('est');
      msg += ' Mileage <b>estimated at ' + est.now.toLocaleString('en-GB') + '</b>: it had done ' + est.last.toLocaleString('en-GB') + ' at its MOT in ' + month(est.lastAt) + ', and it averages about ' + est.rate.toLocaleString('en-GB') + ' a year. Change it if you know better.';
    } else {
      msg += ' It hasn\u2019t had an MOT yet, so pop the mileage in yourself.';
    }
    note.innerHTML = msg;
    ga('pi_reg_lookup', { found: true, mileage: !!est });
  } catch (e) {
    note.classList.add('bad'); note.textContent = 'The lookup isn\u2019t answering right now. Just fill it in below.';
  } finally { regBusy = false; $('regBtn').disabled = false; }
}
$('regBtn').onclick = findMyCar;
$('uReg').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); findMyCar(); } });
$('uMiles').addEventListener('input', () => $('uMiles').classList.remove('est'));

$('upForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('upErr'); err.textContent = '';
  if ($('uWebsite').value) return (err.textContent = 'That didn\u2019t send. Check your signal and try again.');
  if (Date.now() - UPLOAD_OPENED < 8000) return (err.textContent = 'Steady on! Give the details a quick check first.');
  if (!Object.keys(store.get('piPlays', {})).length) return (err.textContent = 'Have a go at pricing one car first, then put yours up.');
  const make = $('uMake').value.trim(), model = $('uModel').value.trim(), year = digits($('uYear').value), mileage = digits($('uMiles').value);
  const owner = digits($('uOwner').value), mods = $('uModded').checked ? digits($('uMods').value) : 0, modlist = $('uModded').checked ? $('uModList').value.trim() : '';
  const thisYear = new Date().getFullYear();
  if (!PHOTOS.length) return (err.textContent = 'Add at least one photo of the car.');
  if (!make || !model) return (err.textContent = 'Tell us the make and model.');
  if (year < 1950 || year > thisYear + 1) return (err.textContent = 'Check the year, it should look like 2019.');
  if (!$('uMiles').value.trim() || mileage > 999999) return (err.textContent = 'Add the mileage.');
  if (owner && (owner < 100 || owner > 5000000)) return (err.textContent = 'Your price looks off. Be realistic!');
  if ($('uModded').checked && (!mods || mods > 2000000)) return (err.textContent = 'Roughly how much has gone on the mods?');
  const offer = $('uOffer').checked, name = $('uName').value.trim(), phone = $('uPhone').value.trim();
  if (offer && (!name || !/^[0-9 +()]{7,20}$/.test(phone))) return ($('upMore').open = true, err.textContent = 'For a real offer I need your first name and a mobile number.');
  const ig = $('uIg').value.trim().replace(/^@/, ''), tt = $('uTt').value.trim().replace(/^@/, '');
  if (ig && !handle(ig, 30)) return (err.textContent = 'Check your Instagram handle: letters, numbers, dots and underscores only.');
  if (tt && (tt.length < 2 || !handle(tt, 24))) return (err.textContent = 'Check your TikTok handle: letters, numbers, dots and underscores only.');
  if (!$('uConsent').checked) return (err.textContent = 'Tick the box to confirm it\u2019s your car and you\u2019re happy for it to be shown.');

  const btn = $('upSend'); btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Sending';
  if (TEST) {
    /* test version: the car goes live on this phone only, with made up guesses; nothing is sent */
    const key = 'c-Nmine' + Date.now().toString(36).padStart(14, '0').slice(-14);
    const spec = Array.from($('specChips').querySelectorAll('[aria-pressed="true"]')).map((b) => b.textContent).join(' | ');
    const cars = store.get('piTestCars', {});
    cars[key] = { make, model, year, mileage, fuel: $('uFuel').value, gearbox: $('uGear').value, colour: $('uColour').value.trim(), owner: owner || 0, mods: mods || 0, modlist: modlist || '', modsHide: !!(mods && $('uModsHide').checked), spec, ig, tt, thumb: PHOTOS[0].thumb, ts: Date.now() };
    store.set('piTestCars', cars);
    const mine = store.get('piMine', {}); mine[key] = { thumb: PHOTOS[0].thumb, title: year + ' ' + make + ' ' + model, test: true }; store.set('piMine', mine);
    PHOTOS = []; $('upForm').reset(); $('regNote').textContent = ''; $('uMiles').classList.remove('est'); $('offerFields').hidden = true; $('modFields').hidden = true;
    $('specChips').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    btn.disabled = false; btn.textContent = 'Send it for approval';
    toast('Test version: your car is live on this phone only, nothing was sent.', 4500);
    SENT_ID = key; resetLiveForm(); show('sent'); return;
  }
  const email = $('uEmail').value.trim();
  if (email && (!/^[^@ ]+@[^@ ]+\.[^@ ]+$/.test(email) || email.length > 100)) { $('upMore').open = true; err.textContent = 'That email address doesn\u2019t look right. Fix it or leave it empty.'; btn.disabled = false; btn.textContent = 'Send it for approval'; return; }
  try {
    if (!(await fb())) throw new Error('offline');
    const id = push(ref(db, 'pi/pending')).key;
    const spec = Array.from($('specChips').querySelectorAll('[aria-pressed="true"]')).map((b) => b.textContent)
      .concat($('uSpec').value.trim() ? [$('uSpec').value.trim()] : []).join(' | ').slice(0, 300);
    const rec = { uid, ts: serverTimestamp(), make: make.slice(0, 40), model: model.slice(0, 60), year, mileage, thumb: PHOTOS[0].thumb, photos: {} };
    PHOTOS.forEach((ph, i) => { rec.photos[i] = ph.full; });
    if ($('uFuel').value) rec.fuel = $('uFuel').value;
    if ($('uGear').value) rec.gearbox = $('uGear').value;
    if ($('uColour').value.trim()) rec.colour = $('uColour').value.trim().slice(0, 30);
    if (spec) rec.spec = spec;
    if (owner) rec.owner = owner;
    if (mods) { rec.mods = mods; if (modlist) rec.modlist = modlist.slice(0, 300); if ($('uModsHide').checked) rec.modsHide = true; }
    if (ig) rec.ig = ig;
    if (tt) rec.tt = tt;
    const upd = {};
    upd['pending/' + id] = rec;
    upd['last/' + uid] = serverTimestamp();
    upd['lastAny'] = serverTimestamp();
    upd['mine/' + uid + '/' + id] = { st: 'pending', ts: serverTimestamp(), title: (year + ' ' + make + ' ' + model).slice(0, 100) };
    if (offer) upd['leads/' + id] = { uid, ts: serverTimestamp(), name: name.slice(0, 60), phone };
    await update(ref(db, 'pi'), upd);
    /* the "it's live" and next-day results emails (pi/notify, only Dan can read it) */
    let told = false;
    if (email) { try { await set(ref(db, 'pi/notify/' + id), { email, uid, ts: serverTimestamp() }); told = true; } catch (e) { console.warn('Price It: email not saved', e); } }
    const mine = store.get('piMine', {}); mine[id] = { thumb: PHOTOS[0].thumb, title: year + ' ' + make + ' ' + model }; store.set('piMine', mine);
    if (offer) {
      /* one email for a real lead, so Dan hears about it the same day */
      fetch(FORMSPREE, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({
        form: 'price-it-offer', _subject: 'What\u2019s The Price: real offer wanted, ' + year + ' ' + make + ' ' + model, _replyto: 'daniel.cane@hedinautomotive.co.uk',
        name, phone, car: year + ' ' + make + ' ' + model, mileage, owner_value: owner || '', mods_spent: mods || '', reg: $('uReg').value.replace(/\s/g, '').toUpperCase().slice(0, 8), lead_ref: id, page_url: location.href
      }) }).catch(() => {});
    }
    ga('pi_upload_sent', { photos: PHOTOS.length, offer, modded: !!mods });
    PHOTOS = []; $('upForm').reset(); $('regNote').textContent = ''; $('uMiles').classList.remove('est'); $('offerFields').hidden = true; $('modFields').hidden = true;
    $('specChips').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    SENT_ID = id; resetLiveForm(); if (told) { $('liveForm').hidden = true; } show('sent');
    if (told) toast('Done. I\u2019ll email you when it\u2019s live, then your results.', 4500);
  } catch (ex) {
    const msg = String((ex && (ex.code || ex.message)) || ex);
    err.textContent = /permission/i.test(msg) ? 'Lots of cars are coming in right now, or you\u2019ve just sent one. Give it a few minutes and try again.' : 'That didn\u2019t send. Check your signal and try again.';
    console.warn('Price It upload failed', ex);
  } finally { btn.disabled = false; btn.textContent = 'Send it for approval'; }
});
/* "Want to be notified when your car is live? Enter your email address here" (Dan, 20 December).
   The address sits at pi/notify/<car> (only Dan can read it); the hourly mail job sends one
   email when the car is approved and deletes the address, or deletes it if the car isn't. */
let SENT_ID = null;
function resetLiveForm() { $('liveForm').hidden = false; $('liveEmail').value = ''; $('liveMsg').textContent = ''; $('liveForm').querySelector('.nf').hidden = false; }
$('liveForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('liveEmail').value.trim(), msg = $('liveMsg'), btn = e.target.querySelector('button');
  if (!/^[^@ ]+@[^@ ]+\.[^@ ]+$/.test(email) || email.length > 100) { msg.textContent = 'That email address doesn\u2019t look right.'; return; }
  if (!SENT_ID) { msg.textContent = 'Put your car up first, then I can tell you when it\u2019s live.'; return; }
  btn.disabled = true;
  try {
    if (!TEST) {
      if (!(await fb())) throw new Error('offline');
      await set(ref(db, 'pi/notify/' + SENT_ID), { email, uid, ts: serverTimestamp() });
    }
    ga('pi_live_notify');
    e.target.querySelector('.nf').hidden = true;
    msg.textContent = TEST ? 'Test version: nothing was saved.' : 'Done. I\u2019ll email you when it\u2019s live.';
  } catch (ex) {
    msg.textContent = 'That didn\u2019t save. Check your signal and try again.';
    console.warn('Price It: live notify not saved', ex);
  } finally { btn.disabled = false; }
});
$('sentPlay').onclick = () => home().then(() => DAILY && start(DAILY, true));

/* ---------------- my cars ---------------- */
const l0 = (o, k) => o[k] || {};
async function mineScreen() {
  show('mine');
  const list = $('mineList'); list.innerHTML = '';
  const local = store.get('piMine', {});
  let remote = {};
  if (await fb()) { try { remote = (await get(ref(db, 'pi/mine/' + uid))).val() || {}; } catch (e) {} }
  const ids = Array.from(new Set(Object.keys(local).concat(Object.keys(remote))));
  if (!ids.length) {
    const d = el('div', 'empty'); d.appendChild(document.createTextNode('You haven\u2019t put a car up from this phone yet. '));
    const b = el('button', 'btn gold', 'Put my car up'); b.type = 'button'; b.dataset.go = 'upload'; b.style.marginTop = '12px';
    d.appendChild(el('br')); d.appendChild(b); list.appendChild(d); return;
  }
  for (const id of ids.reverse()) {
    const r = remote[id] || (l0(local, id).test ? { st: 'live', car: id } : { st: 'pending' }), l = local[id] || {};
    const card = el('div', 'mcard');
    const img = el('img'); img.alt = ''; img.src = l.thumb || 'favicon.svg'; card.appendChild(img);
    const body = el('div');
    body.appendChild(el('b', null, r.title || l.title || 'Your car'));
    body.appendChild(el('br'));
    body.appendChild(el('span', 'pill ' + r.st, { pending: 'Waiting for approval', live: 'Live', rejected: 'Not approved', removed: 'Taken down' }[r.st] || r.st));
    if (r.note) body.appendChild(el('p', 'carsub', r.note));
    if (r.st === 'live' && r.car) {
      const res = el('div', 'carsub', 'Loading guesses\u2026'); body.appendChild(res);
      const car = await crowdCar(r.car);
      if (car) {
        img.src = car.thumb;
        const all = await crowdGuesses(car);
        res.textContent = '';
        const med = median(all.map((x) => x.p));
        if (all.length) {
          body.appendChild(vsBox([['Guesses', String(all.length)], ['Crowd says', money(med)], ['You said', car.owner ? money(car.owner) : '\u2014']]));
          if (car.mods) {
            const mm = median(all.filter((x) => x.m).map((x) => x.m));
            body.appendChild(vsBox([['Mods: crowd', mm ? money(mm) : '\u2014'], ['You spent', money(car.mods)], ['Range', money(Math.min(...all.map((x) => x.p))) + ' to ' + money(Math.max(...all.map((x) => x.p)))]]));
          }
          if (all.length > 1) body.appendChild(strip(all.map((x) => x.p), [{ v: car.owner, label: 'You', cls: 'you' }, { v: trimmedMean(all.map((x) => x.p)), label: 'Crowd', cls: 'crowd' }], 'Every guess so far (' + crowdLine(all.length) + ')'));
          body.appendChild(await reactBox(car, false));
        } else res.textContent = 'No guesses yet. Share it to get the ball rolling.';
        const row = el('div', 'row'); row.style.marginTop = '10px';
        const sh = el('button', 'btn primary', 'Share my car'); sh.type = 'button';
        sh.onclick = () => shareCar(car);
        row.appendChild(sh); body.appendChild(row);
      }
    }
    card.appendChild(body); list.appendChild(card);
  }
}

/* ---------------- start up ---------------- */
/* "Tell me when new cars are added" (Dan, 19 December). Double opt in: the address goes to
   pi/subs/<random id> unconfirmed; scripts/price-it-mail.js emails a confirm link
   (?confirm=<id>) and only confirmed addresses ever get the weekly update. Every email carries
   ?unsub=<id>, which deletes the record. The id is the only key to it and nobody but Dan can
   read the list. The email is held only for Price It updates; offers only if the box was ticked. */
const SUB_ID = /^[A-Za-z0-9_-]{24,40}$/;
function newSubId() {
  const b = new Uint8Array(24); crypto.getRandomValues(b);
  return btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function bindNotify() {
  document.querySelectorAll('form.notify').forEach((f) => {
    const msg = f.querySelector('.nmsg');
    const say = (t) => { msg.textContent = t; msg.hidden = false; };
    if (store.get('piSub', null)) { f.querySelector('.nf').hidden = true; f.querySelector('.nchk').hidden = true; say('You\u2019re on the list. Check your inbox if you haven\u2019t confirmed yet.'); }
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = f.email.value.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 100) { say('That email doesn\u2019t look right.'); return; }
      const btn = f.querySelector('button'); btn.disabled = true;
      if (TEST) { f.querySelector('.nf').hidden = true; f.querySelector('.nchk').hidden = true; say('Test version: this is how it will look. Nobody is signed up yet and nothing was saved.'); btn.disabled = false; return; }
      try {
        if (!(await fb())) throw new Error('offline');
        const id = newSubId();
        await set(ref(db, 'pi/subs/' + id), { email, ts: serverTimestamp(), offers: !!f.offers.checked, ok: false });
        store.set('piSub', id);
        f.querySelector('.nf').hidden = true; f.querySelector('.nchk').hidden = true;
        say('Nearly done. I\u2019ve sent a link to ' + email + ': tap it to confirm. (It can take a few minutes, and check junk.)');
        ga('pi_notify', { offers: !!f.offers.checked });
      } catch (err) { say('That didn\u2019t go through. Try again in a minute.'); }
      btn.disabled = false;
    });
  });
}
async function subLink(q) {
  const c = q.get('confirm'), u = q.get('unsub');
  const id = c || u;
  if (!id || !SUB_ID.test(id)) return false;
  history.replaceState({}, '', '/');
  try {
    if (!(await fb())) throw new Error('offline');
    if (c) { await update(ref(db, 'pi/subs/' + id), { ok: true }); store.set('piSub', id); toast('Confirmed. I\u2019ll email you when new cars are added.'); }
    else { await set(ref(db, 'pi/subs/' + id), null); store.set('piSub', null); toast('Unsubscribed. Your email address has been deleted.'); }
  } catch (e) { toast(c ? 'That link has expired. Pop your email in again below.' : 'You\u2019re already unsubscribed. Nothing is kept.'); if (u) store.set('piSub', null); }
  return true;
}

/* share links */
function shareUrl(key) { return 'https://whatstheprice.co.uk/?car=' + key; }

async function route() {
  const q = new URLSearchParams(location.search), key = q.get('car'), h = location.hash.replace('#', '');
  await subLink(q);
  if (q.get('beat') && !key) {
    const ch = readBeat(q.get('beat'));
    if (ch) return beatScreen(ch);
    toast('That challenge link didn\u2019t work. Here\u2019s today\u2019s car instead.', 4000);
    history.replaceState({}, '', '/');
  }
  if (key && /^(h[0-9]{3,9}|c-[A-Za-z0-9_-]{19})$/.test(key)) {
    let car = null;
    if (key[0] === 'h') { await loadStock(); car = STOCK_BY[key] || null; }
    else car = await crowdCar(key);
    if (car && q.get('share') === 'results' && car.kind === 'crowd') {
      /* from the next-day results email: the owner's share sheet, ready to go */
      const n = Math.min(99999, Math.max(0, parseInt(q.get('n'), 10) || 0));
      history.replaceState({}, '', '/?car=' + key);
      await intro(car); shareCar(car, n || undefined); return;
    }
    if (car) {
      const played = store.get('piPlays', {})[key];
      if (played) return reveal(car, played.p, played.m, false);
      return intro(car);
    }
    toast('That car has gone. Here\u2019s today\u2019s instead.');
    history.replaceState({}, '', '/');
  }
  if (['crowd', 'upload', 'mine', 'spot', 'more', 'hilo'].includes(h)) return go(h);
  return home();
}
fb();
if (TEST) {
  const b = el('div', 'testbar', 'Test version. Other players\u2019 guesses are made up for now, and nothing you do is sent anywhere.');
  document.body.prepend(b);
}
bindNotify();
bindSound();
drawPoints(false);
route();



