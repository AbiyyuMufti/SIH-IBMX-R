// Reads the OEE_Hourly_Entry time series of every MANUAL line in
// samples/sih-extract/setup.json and matches each comment to the loss tree.
// GET only. Writes samples/sih-extract/hourly/ (no emails) and prints one
// row per line. Options: dir=<extract folder> from=YYYY-MM-DD (default setup window) to=YYYY-MM-DD
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv, cfg, getToken, apiGet, servicePath } from './lib-ih.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
loadEnv();
const args = Object.fromEntries(
  process.argv.slice(2).filter((a) => a.includes('=')).map((a) => a.split('='))
);
const dir = resolve(root, args.dir || 'samples/sih-extract');
const setup = JSON.parse(readFileSync(resolve(dir, 'setup.json'), 'utf8'));
const outDir = resolve(dir, 'hourly');
mkdirSync(outDir, { recursive: true });

// One day of margin: site days do not start at UTC midnight.
const FROM = Date.parse(`${args.from || setup.from}T00:00:00Z`) - 864e5;
const TO = args.to ? Date.parse(`${args.to}T00:00:00Z`) : Date.now();
// 15 days of hourly records stay far under the silent 2000 record cap.
const STEP = 15 * 864e5;
const token = (await getToken()).token;
const ts = cfg.gateway + servicePath('iottimeseries');
const oee = cfg.gateway + servicePath('oee');

const list = (text) => {
  try {
    return JSON.parse(text || '[]');
  } catch {
    return [];
  }
};
const trees = {};
const rows = [];
const all = [];

for (const l of setup.lines.filter((x) => x.config?.good === 'MANUAL')) {
  if (l.reasonTreeId && !trees[l.reasonTreeId]) {
    const r = await apiGet(`${oee}/reasontrees/${l.reasonTreeId}/reasons`, token);
    trees[l.reasonTreeId] = new Map((r.body.reasons || []).map((x) => [x.id, x]));
  }
  const tree = trees[l.reasonTreeId] || new Map();
  const path = (id) => {
    const names = [];
    for (let n = tree.get(id); n && names.length < 10; n = tree.get(n.parentId)) {
      names.unshift(n.name);
    }
    return names;
  };
  const records = [];
  let failed = '';
  for (let t = FROM; t < TO; t += STEP) {
    const r = await apiGet(`${ts}/timeseries/${l.id}/OEE_Hourly_Entry`, token, {
      query: {
        from: new Date(t).toISOString(),
        to: new Date(Math.min(t + STEP, TO) - 1).toISOString(),
        limit: 2000,
        sort: 'asc'
      }
    });
    if (r.status !== 200 || !Array.isArray(r.body)) {
      failed = `HTTP ${r.status}`;
      break;
    }
    if (r.body.length === 2000) {
      failed = 'hit 2000 cap';
    }
    records.push(...r.body);
  }
  const clean = records.map(({ ActorEmail, ...rest }) => rest);
  let comments = 0;
  let inTree = 0;
  let withStop = 0;
  let stops = 0;
  for (const rec of clean) {
    const statuses = list(rec.Statuses);
    stops += statuses.length;
    for (const c of list(rec.Comments)) {
      const names = path(c.reasonId);
      const stop = statuses.find(
        (s) => s.reasonId === c.reasonId && (!c.startTime || s.startTime === c.startTime)
      );
      comments++;
      inTree += names.length ? 1 : 0;
      withStop += stop ? 1 : 0;
      all.push({
        site: l.site,
        line: l.name,
        hourEnd: rec.HourEndTime || rec._time,
        shift: rec.ShiftName,
        tree: names.join(' > '),
        minutes: stop?.minutes ?? null,
        comment: c.comment
      });
    }
  }
  writeFileSync(
    resolve(outDir, `${l.site}-${l.name}.json`.replace(/[^\w.-]/g, '_')),
    JSON.stringify(clean, null, 1)
  );
  rows.push([
    l.site, l.name, clean.length, stops, comments, inTree, withStop,
    clean[0]?._time?.slice(0, 10) || '', clean.at(-1)?._time?.slice(0, 10) || '', failed
  ]);
}

writeFileSync(resolve(outDir, '_comments.json'), JSON.stringify(all, null, 1));
console.log('platform', cfg.platform, 'from', new Date(FROM).toISOString().slice(0, 10));
console.log('site | line | records | stops | comments | in tree | with stop | first | last | note');
for (const r of rows) {
  console.log(r.join(' | '));
}
// A line read only in part must stop the routine before the upload.
if (rows.some((r) => r.at(-1))) {
  process.exitCode = 1;
}
