// SIH extract: read every EU line asset of Insights Hub for a window of
// production days and save the raw answers, to compare with the live tables.
// Read only: GETs, the token and the approved evaluateKPIs POST.
// Usage:
//   node scripts/sih-extract.js probe            measure the API limits
//   node scripts/sih-extract.js setup            step 1: setup per asset
//   node scripts/sih-extract.js coverage conc=4  step 2: which days have data
// Window: from=2026-10-01 to=2026-11-30 (production days, inclusive).
// Folder: out=samples/sih-extract (default).
// Output: samples/sih-extract/ (git-ignored, client data).
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cfg, getToken, fetchRetry, servicePath } from './lib-ih.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(3).map((a) => a.split('=')));
// out=<folder> keeps a run apart (the daily SIH fact routine uses one per day).
const OUT = resolve(ROOT, args.out || 'samples/sih-extract');
const MODE = process.argv[2];
const FROM_DAY = args.from || '2026-10-01';
const TO_DAY = args.to || '2026-11-30';
const CONC = Number(args.conc || 4);
// Days per evaluateKPIs window; a 413 splits the window into single days.
const CHUNK_DAYS = Number(args.chunk || 7);
// The site decides the time zone: SIH has Hull in Berlin, Mira in London.
const SITE_TZ = {
  Hull: 'Europe/London',
  Nottingham: 'Europe/London',
  Chartres: 'Europe/Paris',
  Weinheim: 'Europe/Berlin',
  Mira: 'Europe/Rome',
  Tuzla: 'Europe/Istanbul'
};
// First local hour of the production day (Chartres 05:00, docs/chartres-convert.md).
const DAY_START = { Chartres: 5 };
const DEFAULT_START = 6;
// Hull machine-level assets (01 DePalletiser, 01_Depalletiser ...) are not lines.
const MACHINE_LEVEL = /^\d\d[ _]/;
// Hourly KPIs kept per hour (all others stay in the raw file).
const KEEP = [
  'Good parts',
  'Rejected parts',
  'Total time',
  'Operational time',
  'Used operational time',
  'Downtime (duration)',
  'Downtimes (occurrence)',
  'Planned stops'
];

const oee = cfg.gateway + servicePath('oee');
const am = cfg.gateway + servicePath('assetmanagement');
mkdirSync(resolve(OUT, 'raw'), { recursive: true });

// ---------- calls ----------
let token = null;
let tokenUntil = 0;
async function bearer() {
  if (!token || Date.now() > tokenUntil) {
    const t = await getToken();
    token = t.token;
    tokenUntil = Date.now() + (t.expiresIn - 120) * 1000;
  }
  return token;
}
const stats = [];
async function call(method, url, body, accept = 'application/json') {
  if (method !== 'GET' && !/\/expressions\/evaluateKPIs$/.test(url)) {
    throw new Error(`refused: ${method} ${url}`);
  }
  for (let attempt = 1; ; attempt++) {
    const headers = { Authorization: `Bearer ${await bearer()}`, Accept: accept };
    if (body) {
      headers['Content-Type'] = 'application/json';
    }
    const t0 = Date.now();
    const res = await fetchRetry(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    const limitHeaders = {};
    res.headers.forEach((v, k) => {
      if (/rate|limit|retry|quota/i.test(k)) {
        limitHeaders[k] = v;
      }
    });
    stats.push({ t: t0, ms: Date.now() - t0, status: res.status, kind: method === 'POST' ? 'kpi' : url.split('?')[0].split('/').pop() });
    // Back off on 429 and 5xx, honour Retry-After when given.
    if ((res.status === 429 || res.status >= 500) && attempt < 6) {
      const wait = Number(res.headers.get('retry-after')) * 1000 || 2000 * 2 ** (attempt - 1);
      console.error(`HTTP ${res.status} on ${url.split('?')[0]}, retry in ${wait / 1000} s`);
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
    // Personal data never lands on disk.
    if (parsed && typeof parsed === 'object') {
      parsed = JSON.parse(JSON.stringify(parsed).replace(/"ActorEmail":"[^"]*"/g, '"ActorEmail":"(hidden)"'));
    }
    return { status: res.status, body: parsed, limitHeaders };
  }
}
async function pool(items, size, fn) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k], k);
    }
  }));
  return out;
}
const save = (name, v) => writeFileSync(resolve(OUT, name), JSON.stringify(v, null, 1));
const load = (name) => JSON.parse(readFileSync(resolve(OUT, name), 'utf8'));

// ---------- time ----------
function tzOffset(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms;
}
function localToUtc(day, hour, tz) {
  const guess = Date.parse(`${day}T${String(hour).padStart(2, '0')}:00:00Z`);
  const first = guess - tzOffset(guess, tz);
  return first - (tzOffset(first, tz) - tzOffset(guess, tz));
}
// Production day of a UTC instant at a site.
function prodDay(ms, site) {
  const start = DAY_START[site] ?? DEFAULT_START;
  const local = ms + tzOffset(ms, SITE_TZ[site]);
  return new Date(local - start * 3600000).toISOString().slice(0, 10);
}
const nextDay = (d) => new Date(Date.parse(d + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
function days() {
  const out = [];
  for (let d = FROM_DAY; d <= TO_DAY; d = nextDay(d)) {
    out.push(d);
  }
  return out;
}
// UTC window of production days [a, b] at a site.
function windowOf(site, a, b) {
  const start = DAY_START[site] ?? DEFAULT_START;
  return {
    from: new Date(localToUtc(a, start, SITE_TZ[site])).toISOString(),
    to: new Date(localToUtc(nextDay(b), start, SITE_TZ[site])).toISOString()
  };
}

// ---------- assets ----------
async function eulines() {
  const all = [];
  for (let page = 0; ; page++) {
    const r = await call('GET', `${am}/assets?size=200&page=${page}`, null, 'application/hal+json');
    all.push(...(r.body._embedded?.assets || []));
    if (page + 1 >= (r.body.page?.totalPages || 1)) {
      break;
    }
  }
  const byId = new Map(all.map((a) => [a.assetId, a]));
  const oeeList = (await call('GET', `${oee}/assets`)).body;
  const lines = [];
  for (const o of oeeList) {
    const path = [];
    for (let n = byId.get(o.assetId); n; n = byId.get(n.parentId)) {
      path.unshift(n.name.trim());
    }
    const [, region, site] = path;
    const name = path[path.length - 1];
    if (region !== 'EU' || MACHINE_LEVEL.test(name)) {
      continue;
    }
    lines.push({
      id: o.assetId,
      name,
      site,
      path: path.slice(1).join(' > '),
      sihTimezone: byId.get(o.assetId)?.timezone || null,
      siteTimezone: SITE_TZ[site] || null,
      configured: o.isConfigured ?? null,
      reasonTreeId: o.reasonTreeId || null
    });
  }
  return lines.sort((a, b) => (a.site + a.name).localeCompare(b.site + b.name));
}

// ---------- step 1: setup ----------
async function setup() {
  const lines = await eulines();
  const cache = new Map();
  const once = (key, fn) => {
    if (!cache.has(key)) {
      cache.set(key, fn());
    }
    return cache.get(key);
  };
  await pool(lines, CONC, async (l) => {
    const c = await call('GET', `${oee}/assets/${l.id}/config`);
    const conf = c.status < 400 ? c.body : {};
    l.config = {
      good: conf.operandSource?.good?.mode || 'not set',
      rejected: conf.operandSource?.rejected?.mode || null,
      product: conf.productSource?.mode || null,
      order: conf.orderSource?.mode || null,
      designSpeed: conf.designSpeedSource?.mode || null,
      hasManuals: conf.hasManuals ?? null,
      calendarId: conf.calendarId || null,
      productCollectionId: conf.productCollectionId || null
    };
    const w = windowOf(l.site, FROM_DAY, TO_DAY);
    if (conf.calendarId) {
      const ev = await once('cal' + conf.calendarId, () => call('GET', `${oee}/calendars/${conf.calendarId}/calendarEvents?from=${w.from}&to=${w.to}`));
      l.calendar = (ev.body.calendarEvents || []).map((e) => ({
        name: e.name,
        start: e.rrule?.dtstart || e.start || null,
        hours: e.duration / 3600000,
        freq: e.rrule ? `${e.rrule.interval || 1} ${String(e.rrule.freq || '').toLowerCase()}` : 'once',
        until: e.rrule?.until || null
      }));
    }
    if (conf.productCollectionId) {
      const p = await once('prod' + conf.productCollectionId, () => call('GET', `${oee}/productCollections/${conf.productCollectionId}/products`));
      const list = p.body.products || [];
      l.products = {
        count: list.length,
        withSpeed: list.filter((x) => Number(x.designSpeedValue) > 0).length,
        intervals: [...new Set(list.map((x) => x.designSpeedInterval))],
        sample: list.slice(0, 3).map((x) => ({ name: x.name, description: x.description, speed: x.designSpeedValue, per: x.designSpeedInterval }))
      };
    }
    if (l.reasonTreeId) {
      const r = await once('tree' + l.reasonTreeId, () => call('GET', `${oee}/reasontrees/${l.reasonTreeId}/reasons`));
      const list = r.body.reasons || [];
      const ids = new Set(list.map((x) => x.id));
      l.reasons = {
        count: list.length,
        top: list.filter((x) => !x.parentId || !ids.has(x.parentId)).map((x) => x.name)
      };
    }
    console.log(`${l.site} ${l.name}: good ${l.config.good}, ${l.calendar?.length ?? 0} shift events, ${l.products?.count ?? 0} products, ${l.reasons?.count ?? 0} reasons`);
  });
  save('setup.json', { loadedAt: new Date().toISOString(), from: FROM_DAY, to: TO_DAY, lines });
}

// ---------- step 2: coverage ----------
async function kpiWindow(l, a, b, dir) {
  const file = resolve(dir, `${a}_${b}.json`);
  if (existsSync(file)) {
    return [JSON.parse(readFileSync(file, 'utf8'))];
  }
  const w = windowOf(l.site, a, b);
  const body = { assetId: l.id, scope: { from: w.from, to: w.to, filter: [{ key: 'PRODUCT', value: [] }], recursive: false, groupedByDateTime: true } };
  const r = await call('POST', `${oee}/expressions/evaluateKPIs`, body);
  if (r.status === 413 && a !== b) {
    const out = [];
    for (let d = a; d <= b; d = nextDay(d)) {
      out.push(...await kpiWindow(l, d, d, dir));
    }
    return out;
  }
  const saved = { from: a, to: b, window: w, status: r.status, body: r.body };
  writeFileSync(file, JSON.stringify(saved));
  return [saved];
}
async function coverage() {
  const { lines } = load('setup.json');
  const jobs = [];
  for (const l of lines) {
    const all = days();
    for (let i = 0; i < all.length; i += CHUNK_DAYS) {
      jobs.push([l, all[i], all[Math.min(i + CHUNK_DAYS, all.length) - 1]]);
    }
  }
  const t0 = Date.now();
  const got = await pool(jobs, CONC, async ([l, a, b]) => {
    const dir = resolve(OUT, 'raw', 'kpi', l.id);
    mkdirSync(dir, { recursive: true });
    return kpiWindow(l, a, b, dir);
  });
  const perLine = new Map(lines.map((l) => [l.id, { site: l.site, name: l.name, days: {}, errors: [], grain: new Set() }]));
  got.forEach((answers, k) => {
    const line = perLine.get(jobs[k][0].id);
    for (const ans of answers) {
      if (ans.status >= 400) {
        line.errors.push(`${ans.from}..${ans.to}: HTTP ${ans.status} ${JSON.stringify(ans.body).slice(0, 160)}`);
        continue;
      }
      const res = new Map((ans.body.results || []).map((x) => [x.name, x]));
      const good = res.get('Good parts');
      for (const m of ans.body.missingMapping || []) {
        line.errors.push(`${ans.from}..${ans.to}: ${m.key} ${m.value}`);
      }
      const groups = good?.groups || [];
      if (groups.length > 1) {
        line.grain.add((Date.parse(groups[1].time) - Date.parse(groups[0].time)) / 60000 + ' min');
      }
      groups.forEach((g, i) => {
        const day = prodDay(Date.parse(g.time), jobs[k][0].site);
        if (day < FROM_DAY || day > TO_DAY) {
          return;
        }
        const d = line.days[day] || (line.days[day] = { hours: 0, hoursWithParts: 0 });
        d.hours++;
        if (g.value) {
          d.hoursWithParts++;
        }
        for (const n of KEEP) {
          const v = Number(res.get(n)?.groups?.[i]?.value) || 0;
          d[n] = (d[n] || 0) + v;
        }
      });
    }
  });
  const out = [...perLine.values()].map((x) => ({ ...x, grain: [...x.grain] }));
  save('coverage.json', { builtAt: new Date().toISOString(), from: FROM_DAY, to: TO_DAY, conc: CONC, seconds: (Date.now() - t0) / 1000, calls: stats.length, lines: out });
  for (const x of out) {
    const withData = Object.entries(x.days).filter(([, d]) => d['Good parts'] > 0).map(([d]) => d).sort();
    console.log(`${x.site.padEnd(10)} ${x.name.padEnd(20)} days with parts ${String(withData.length).padStart(2)} ${withData[0] || ''}..${withData.at(-1) || ''} grain ${x.grain.join(',')} errors ${x.errors.length}`);
  }
  report('coverage');
}

// ---------- step 3: stops, products and shifts per hour ----------
// Per line with data and per week: the stops (all pages), the filter values,
// one hourly evaluateKPIs per product and per shift (to tag each hour), and
// the full product list of the line.
async function cached(file, fn) {
  if (existsSync(file)) {
    return JSON.parse(readFileSync(file, 'utf8'));
  }
  const v = await fn();
  writeFileSync(file, JSON.stringify(v));
  return v;
}
async function stopsOf(l, w) {
  const all = [];
  for (let page = 0; ; page++) {
    const r = await call('GET', `${oee}/assets/${l.id}/downtimeReasons?from=${encodeURIComponent(w.from)}&to=${encodeURIComponent(w.to)}&size=5000&page=${page}`);
    if (r.status >= 400) {
      return { status: r.status, error: r.body, stops: all };
    }
    all.push(...(r.body._embedded?.downtimeReasons || []));
    if (page + 1 >= (r.body.page?.totalPages || 1)) {
      return { status: r.status, stops: all };
    }
  }
}
async function extract() {
  const { lines } = load('setup.json');
  const cov = load('coverage.json');
  const hasData = new Set(cov.lines.filter((x) => Object.values(x.days).some((d) => d['Good parts'] > 0)).map((x) => x.site + '|' + x.name));
  const todo = lines.filter((l) => hasData.has(l.site + '|' + l.name));
  const jobs = [];
  for (const l of todo) {
    const all = days();
    for (let i = 0; i < all.length; i += CHUNK_DAYS) {
      jobs.push([l, all[i], all[Math.min(i + CHUNK_DAYS, all.length) - 1]]);
    }
  }
  const t0 = Date.now();
  await pool(todo, CONC, async (l) => {
    const dir = resolve(OUT, 'raw', 'line', l.id);
    mkdirSync(dir, { recursive: true });
    if (l.config.productCollectionId) {
      await cached(resolve(dir, 'products.json'), async () => (await call('GET', `${oee}/productCollections/${l.config.productCollectionId}/products`)).body);
    }
    if (l.config.calendarId) {
      const w = windowOf(l.site, FROM_DAY, TO_DAY);
      await cached(resolve(dir, 'calendar.json'), async () => (await call('GET', `${oee}/calendars/${l.config.calendarId}/calendarEvents?from=${w.from}&to=${w.to}`)).body);
    }
  });
  await pool(jobs, CONC, async ([l, a, b]) => {
    const dir = resolve(OUT, 'raw', 'line', l.id);
    const w = windowOf(l.site, a, b);
    await cached(resolve(dir, `stops_${a}.json`), () => stopsOf(l, w));
    const fv = await cached(resolve(dir, `filter_${a}.json`), async () => (await call('GET', `${oee}/assets/${l.id}/filterValues?from=${w.from}&to=${w.to}`)).body);
    const of = (k) => (fv.filterValues || []).find((f) => f.key === k)?.value || [];
    const tags = [
      ...of('product').map((v) => ['PRODUCT', v]),
      ...of('shift').map((v) => ['SHIFT', v])
    ];
    const out = await cached(resolve(dir, `tags_${a}.json`), async () => {
      const res = [];
      for (const [key, value] of tags) {
        const r = await call('POST', `${oee}/expressions/evaluateKPIs`, { assetId: l.id, scope: { from: w.from, to: w.to, filter: [{ key, value: [value] }], recursive: false, groupedByDateTime: true } });
        const pick = (n) => (r.body?.results || []).find((x) => x.name === n)?.groups || [];
        const good = pick('Good parts');
        const op = pick('Operational time');
        const used = pick('Used operational time');
        const total = pick('Total time');
        res.push({
          key,
          value,
          status: r.status,
          hours: good.map((g, i) => ({ t: g.time, good: g.value, op: op[i]?.value ?? null, used: used[i]?.value ?? null, total: total[i]?.value ?? null }))
        });
      }
      return res;
    });
    console.log(`${l.site} ${l.name} ${a}: ${tags.length} tags, ${out.filter((x) => x.status >= 400).length} failed`);
  });
  console.log(`extract done in ${(Date.now() - t0) / 1000} s`);
}

// ---------- live tables from the lake ----------
async function lake() {
  const { listObjects, downloadOne } = await import('./lib-datalake.js');
  const sites = ['Hull', 'Nottingham', 'Weinheim', 'Chartres', 'Tuzla', 'Mira'];
  const months = [...new Set(days().map((d) => d.slice(0, 7)))];
  for (const site of sites) {
    const folder = `eu_report/report/EU_OEE_Fact/site=${site}/`;
    const files = [];
    let next;
    do {
      const r = await listObjects(await bearer(), folder, next);
      files.push(...(r.body.objects?.files || []));
      next = (r.body.isTruncated === true || r.body.isTruncated === 'true') ? r.body.page?.nextToken : null;
    } while (next);
    const paths = files.map((f) => f.key.replace(/^data\/ten=[^/]+\//, ''))
      .filter((p) => months.some((m) => p.split('/').pop().startsWith(`EU_OEE_Fact_${m}`)));
    const dir = resolve(OUT, 'lake', site);
    mkdirSync(dir, { recursive: true });
    await pool(paths, CONC, async (p) => {
      const file = resolve(dir, p.split('/').pop());
      if (!existsSync(file)) {
        const got = await downloadOne(await bearer(), p);
        if (got.ok) {
          writeFileSync(file, got.bytes);
        } else {
          console.error(p, got.why);
        }
      }
    });
    console.log(`${site}: ${paths.length} fact files of ${months.join(', ')}`);
  }
}

// ---------- probe ----------
async function burst(label, n, conc, fn) {
  const before = stats.length;
  const t0 = Date.now();
  const res = await pool(Array.from({ length: n }, (_, i) => i), conc, fn);
  const s = stats.slice(before);
  const ms = s.map((x) => x.ms).sort((a, b) => a - b);
  const codes = {};
  s.forEach((x) => {
    codes[x.status] = (codes[x.status] || 0) + 1;
  });
  const row = {
    label,
    conc,
    calls: s.length,
    seconds: (Date.now() - t0) / 1000,
    perSecond: +(s.length / ((Date.now() - t0) / 1000)).toFixed(1),
    medianMs: ms[Math.floor(ms.length / 2)],
    p95Ms: ms[Math.floor(ms.length * 0.95)],
    codes,
    limitHeaders: res.find((r) => r && Object.keys(r.limitHeaders || {}).length)?.limitHeaders || {}
  };
  console.log(JSON.stringify(row));
  return row;
}
async function probe() {
  const lines = await eulines();
  const b2 = lines.find((l) => l.name === 'B2 Line');
  const rows = [];
  // A. light GET at rising concurrency.
  for (const conc of [1, 4, 8, 16]) {
    rows.push(await burst('GET config', conc === 1 ? 10 : 40, conc, () => call('GET', `${oee}/assets/${b2.id}/config`)));
  }
  // B. evaluateKPIs of one day at rising concurrency.
  const w = windowOf('Hull', '2026-11-17', '2026-11-17');
  const body = { assetId: b2.id, scope: { from: w.from, to: w.to, filter: [{ key: 'PRODUCT', value: [] }], recursive: false, groupedByDateTime: true } };
  for (const conc of [1, 4, 8, 16]) {
    rows.push(await burst('evaluateKPIs 1 day', conc === 1 ? 6 : 24, conc, () => call('POST', `${oee}/expressions/evaluateKPIs`, body)));
  }
  // C. window size on the busiest line: status, time and hour grain.
  const sizes = [];
  for (const n of [1, 7, 14, 31]) {
    const a = '2026-11-01';
    let b = a;
    for (let i = 1; i < n; i++) {
      b = nextDay(b);
    }
    const ww = windowOf('Hull', a, b);
    const t0 = Date.now();
    const r = await call('POST', `${oee}/expressions/evaluateKPIs`, { assetId: b2.id, scope: { from: ww.from, to: ww.to, filter: [{ key: 'PRODUCT', value: [] }], recursive: false, groupedByDateTime: true } });
    const g = r.body?.results?.find((x) => x.name === 'Good parts')?.groups || [];
    const s = await call('GET', `${oee}/assets/${b2.id}/downtimeReasons?from=${encodeURIComponent(ww.from)}&to=${encodeURIComponent(ww.to)}&size=5000&page=0`);
    const row = {
      days: n,
      kpiStatus: r.status,
      kpiMs: Date.now() - t0,
      took: r.body?.took,
      groups: g.length,
      grainMin: g.length > 1 ? (Date.parse(g[1].time) - Date.parse(g[0].time)) / 60000 : null,
      error: r.status >= 400 ? JSON.stringify(r.body).slice(0, 200) : null,
      stopsStatus: s.status,
      stops: s.body?._embedded?.downtimeReasons?.length ?? null,
      stopPages: s.body?.page?.totalPages ?? null
    };
    console.log(JSON.stringify(row));
    sizes.push(row);
  }
  save('probe.json', { at: new Date().toISOString(), bursts: rows, sizes });
}

function report(name) {
  const byKind = {};
  stats.forEach((s) => {
    const k = byKind[s.kind] || (byKind[s.kind] = { n: 0, ms: 0, bad: 0 });
    k.n++;
    k.ms += s.ms;
    if (s.status >= 400) {
      k.bad++;
    }
  });
  console.log(name, 'calls', stats.length, JSON.stringify(byKind));
}

const MODES = { setup, coverage, probe, extract, lake };
if (!MODES[MODE]) {
  console.error('mode: probe | setup | coverage | extract | lake');
  process.exit(1);
}
await MODES[MODE]();
report(MODE);
