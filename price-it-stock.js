/* price-it-stock.js - the forecourt cars for Price It, shared by price-it.js and
 * price-it-admin.html so both rank and pick cars the same way (Dan, 19 December 2026).
 *
 * Reads the same public files stock.html reads: the Ruxley snapshot, the rest of the group's
 * used stock, and car-details.json for the gallery and the equipment list.
 */
const CDN = 'https://cdne-cdn-prod-polaris-prod.azureedge.net/vehicles/';

export const STOCK = [];
export const STOCK_BY = {};
let DETAILS = {}, loading = null, detailsP = null, ARCH = null;

export function ukDate(d) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d || new Date()); }
export function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
/* ISO week of the UK date, e.g. 2026-W51: the key for Dan's pick of the week */
export function isoWeek(date) {
  const d = new Date((date || ukDate()) + 'T12:00:00Z');
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const first = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const wk = 1 + Math.round(((d - first) / 864e5 - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
  return d.getUTCFullYear() + '-W' + String(wk).padStart(2, '0');
}

const HIGHLIGHTS = [
  [/harman|bowers|b&w|surround sound/i, 'Premium sound'],
  [/panoram|sky lounge|sunroof|glass roof/i, 'Panoramic roof'],
  [/head.?up/i, 'Head-up display'],
  [/m sport pro/i, 'M Sport Pro'],
  [/carbon/i, 'Carbon pack'],
  [/laser|adaptive (led|matrix)|iconic glow/i, 'Adaptive LED lights'],
  [/driving assistant professional/i, 'Driving Assistant Pro'],
  [/parking assistant plus|360|surround view|reversing assist camera/i, 'Parking cameras'],
  [/heated (front )?seats|seat heating/i, 'Heated seats'],
  [/ventilated|active seat/i, 'Ventilated seats'],
  [/comfort access|keyless/i, 'Comfort Access'],
  [/adaptive m suspension|adaptive suspension|air suspension/i, 'Adaptive suspension'],
  [/m sport brakes|m compound brakes|carbon ceramic/i, 'M brakes'],
  [/tow ?bar|towbar|trailer tow/i, 'Tow bar'],
  [/merino|vernasca|dakota|leather/i, 'Leather'],
  [/live cockpit professional|curved display/i, 'Pro navigation'],
  [/wireless charg/i, 'Wireless charging']
];
function bestBits(det) {
  const eq = (det && det.equipment) || [], out = [];
  HIGHLIGHTS.forEach(([re, label]) => { if (out.length < 6 && !out.includes(label) && eq.some((l) => re.test(l))) out.push(label); });
  return out;
}
const num = (s) => parseInt(String(s || '').replace(/[^\d]/g, ''), 10) || 0;
/* Group stock titles come as "BMW X1 2.0 20i xLine DCT sDrive Euro 6 (s/s) 5dr": keep the
   model and trim, drop the engine size, emissions badge, door count and gearbox (shown apart). */
export function niceTitle(t) {
  return String(t || '')
    .replace(/\(s\/s\)/gi, ' ').replace(/\bEuro ?\d\b/gi, ' ').replace(/\b\d dr\b|\b\dd(oo)?r\b/gi, ' ')
    .replace(/\b(DCT|Auto|Steptronic|SAT|MHT|Hybrid)\b/g, ' ').replace(/\s\d\.\d(?=\s)/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\b(\d{2,3}) (?=\1[a-z]\b)/gi, '').replace(/\b(\S+) \1\b/g, '$1')
    .replace(/\s+/g, ' ').trim();
}
const tidy = (s) => String(s || '').replace(/\u00c2/g, '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

/* M cars and M Performance cars: M3, M4 Competition, X5 M, M340i, M135, i4 M50, X5 M60i...
   "M Sport" is a trim, not an M car, and never matches (it has no digit after the M). */
export function isMCar(title) {
  return /(^|\s)(XM|M[2-8]|M\d{2,3}[ide]?|X[3-7]\s?M\d{0,2}[ide]?)(\s|$)/i.test(String(title || '').replace(/^BMW\s+/i, '')) ||
    /(^|\s)i[4-7]\s+M\d{2}/i.test(title || '');
}

/* automation/price-it-cars.json (price-it-archive.py, every morning) holds every car on the
   forecourt today plus the sold cars people played, with photos and best bits already worked out.
   The live stock files are the fallback until that file exists. */
function fromArchive(arch) {
  Object.keys(arch.cars || {}).forEach((id) => {
    const a = arch.cars[id];
    if (a.dead || !a.price || !(a.image || (a.images || []).length)) return;
    const gal = (a.images || []).map((u) => CDN + u + '-enlarged.jpg');
    const car = {
      kind: 'stock', key: 'h' + id, id, price: a.price, title: niceTitle(a.model) || 'BMW', make: a.brand || 'BMW',
      year: a.year, mileage: a.mileage, hp: a.hp || 0, fuel: a.fuel, gearbox: a.gearbox, colour: a.colour, power: a.power, body: a.body,
      images: (a.image ? [a.image] : []).concat(gal.filter((u) => u !== a.image)).slice(0, 7),
      card: a.card ? 'https://dan-sells.co.uk/price-it-cards/' + id + '.jpg' : '', url: a.url || '', reg: a.reg || '', bits: a.bits || [], spec: a.spec || 0, site: a.site || 'group', sold: a.sold || null
    };
    car.m = isMCar(car.title);
    STOCK.push(car); STOCK_BY[car.key] = car;
  });
  STOCK.sort((a, b) => a.id.localeCompare(b.id));
}
/* cars for sale today: the daily car, the pick of the week and the starters only use these */
export const forSale = () => STOCK.filter((c) => !c.sold);

export function loadStock() {
  if (loading) return loading;
  loading = (async () => {
    const arch = await fetch('https://dan-sells.co.uk/automation/price-it-cars.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (arch && arch.cars && Object.keys(arch.cars).length > 20) { ARCH = arch; fromArchive(arch); detailsP = Promise.resolve(); return STOCK; }
    const J = (u) => fetch(u, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
    const [rux, group] = await Promise.all([J('https://dan-sells.co.uk/automation/hedin-stock-snapshot.json'), J('https://dan-sells.co.uk/automation/hedin-group-stock.json')]);
    const seen = new Set();
    (rux || []).forEach((c) => { c._site = 'ruxley'; });
    [].concat(rux || [], group || []).forEach((c) => {
      const price = num(c.price), reg = tidy(c.reg).toUpperCase();
      if (!c.id || !price || price < 1000 || !c.image || seen.has(reg)) return;
      seen.add(reg);
      const car = {
        kind: 'stock', key: 'h' + c.id, id: String(c.id), price,
        title: niceTitle(tidy(c.model)) || 'BMW', make: tidy(c.brand) || 'BMW',
        year: num(c.year), mileage: num(c.mileage), hp: num(c.power),
        fuel: tidy(c.fuel), gearbox: tidy(c.gearbox), colour: tidy(c.colour), power: tidy(c.power), body: tidy(c.body),
        images: [c.image], url: c.url || '', reg, bits: [], spec: 0, site: c._site || 'group'
      };
      car.m = isMCar(car.title);
      STOCK.push(car); STOCK_BY[car.key] = car;
    });
    STOCK.sort((a, b) => a.id.localeCompare(b.id));
    details();   /* gallery and equipment follow; nothing waits for them */
    return STOCK;
  })();
  return loading;
}

export function details() {
  if (detailsP) return detailsP;
  detailsP = fetch('https://dan-sells.co.uk/automation/car-details.json', { cache: 'no-cache' }).then((r) => r.json()).then((d) => {
    DETAILS = d || {};
    STOCK.forEach((car) => {
      const det = DETAILS[car.id];
      if (!det) return;
      const gal = (det.images || []).map((u) => CDN + u + '-enlarged.jpg');
      if (gal.length) car.images = [car.images[0]].concat(gal.filter((u) => u !== car.images[0])).slice(0, 7);
      car.bits = bestBits(det);
      car.spec = (det.equipment || []).length;
      if (!car.hp && det.power_hp) car.hp = det.power_hp;
    });
  }).catch(() => {});
  return detailsP;
}

/* Rendezvous pick: the car with the highest hash(date + id) wins, so phones holding slightly
   different copies of the stock list still agree unless the winner itself was sold. Dan's pick of
   the week is left out so the two slots never show the same car. */
export function pickDaily(date, skipKey) {
  let best = null, bh = -1;
  forSale().forEach((c) => { if (c.key === skipKey || !hasPhotos(c)) return; const h = hash(date + '|' + c.key); if (h > bh) { bh = h; best = c; } });
  return best;
}

/* A car whose only picture is Hedin's "in preparation" placeholder has no gallery yet: no good
   for a game about looking at the car. Needs details() to have run. */
/* and a car still "in preparation" has only Hedin's 4 photos with a banner across them: a full
   gallery is 6 or more, so ask for at least 5 behind the main picture */
export function hasPhotos(c) { return c.images.length > 5; }

/* Candidates for Dan's pick of the week: the wildest M cars by power, then the most
   highly specified of the rest by the length of their factory equipment list. */
export async function rankWeekly() {
  await loadStock(); await details();
  /* one of each model: three M5s is one car three times */
  const uniq = (list) => { const seen = new Set(); return list.filter((c) => { const k = c.title.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }); };
  const m = uniq(forSale().filter((c) => c.m && hasPhotos(c)).sort((a, b) => b.hp - a.hp || b.price - a.price)).slice(0, 12)
    .map((c) => ({ car: c, why: 'M car, ' + (c.hp ? c.hp + ' hp' : 'power not listed') }));
  const spec = uniq(forSale().filter((c) => !c.m && c.spec && hasPhotos(c)).sort((a, b) => b.spec - a.spec || b.price - a.price)).slice(0, 12)
    .map((c) => ({ car: c, why: c.spec + ' items of equipment' }));
  /* the archive chose this week's automatic pick on Monday; use it so it does not change mid week */
  const saved = ARCH && ARCH.weekly_pick && STOCK_BY['h' + ARCH.weekly_pick[isoWeek()]];
  return { m, spec, auto: saved || (m[0] || spec[0] || {}).car || null };
}

/* The twenty starter cars on "Cars to price" (Dan, 19 December): a spread, so it is not all
   £50,000 cars. The cheapest car on the Ruxley forecourt always, two more of the oldest and
   cheapest, four of the wildest M cars and three of the most highly specified. */
export async function rankStarters(skip) {
  /* price-it-archive.py picks the week's ten on Monday morning and keeps them even once they
     sell; this list is only worked out here when that file has not been written yet */
  await loadStock();
  /* new cars drip in, one a day and three extra on Mondays (Dan, 20 December), so the list is
     this week's and last week's together, the newest first */
  if (ARCH && ARCH.weeks && ARCH.weeks[isoWeek()]) {
    const wk = Object.keys(ARCH.weeks).filter((w) => w <= isoWeek()).sort().slice(-2).reverse();
    const seen = new Set(), list = [];
    wk.forEach((w) => ARCH.weeks[w].slice().reverse().forEach((id) => { const c = STOCK_BY['h' + id]; if (c && !seen.has(c.key)) { seen.add(c.key); list.push(c); } }));
    if (list.length) return list;
  }
  const r = await rankWeekly(), seen = new Set(skip || []), out = [];
  const add = (c, why) => { if (c && !seen.has(c.key)) { seen.add(c.key); out.push(Object.assign(c, { why })); return true; } return false; };
  const ok = forSale().filter(hasPhotos);
  const rux = ok.filter((c) => c.site === 'ruxley').sort((a, b) => a.price - b.price);
  add(rux[0], 'cheapest');
  ok.slice().sort((a, b) => a.year - b.year || a.price - b.price).filter((c) => !seen.has(c.key)).slice(0, 4).forEach((c) => add(c, 'older'));
  let n = 0; r.m.forEach(({ car }) => { if (n < 8 && add(car, 'm')) n++; });
  n = 0; r.spec.forEach(({ car }) => { if (n < 7 && add(car, 'spec')) n++; });
  ok.forEach((c) => { if (out.length < 20) add(c, 'more'); });
  /* shuffle by week so the cheap ones are not always first */
  const wk = isoWeek();
  return out.sort((a, b) => hash(wk + a.key) - hash(wk + b.key));
}
