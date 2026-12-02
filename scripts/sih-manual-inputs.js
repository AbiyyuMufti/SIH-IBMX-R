// Reads the shift entries (manualInputs) of every line whose Good Parts
// are MANUAL in samples/sih-extract/setup.json. GET only.
// Writes raw answers to samples/sih-extract/manual/ and prints one row
// per line: entries, entries with parts, days, first and last day.
// Options: dir=<extract folder> (default samples/sih-extract),
// from=YYYY-MM-DD to=YYYY-MM-DD (production days, default the setup window).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv, cfg, getToken, apiGet } from './lib-ih.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
loadEnv();
const args = Object.fromEntries(
  process.argv.slice(2).filter((a) => a.includes('=')).map((a) => a.split('='))
);
const dir = resolve(root, args.dir || 'samples/sih-extract');
const setup = JSON.parse(readFileSync(resolve(dir, 'setup.json'), 'utf8'));
const outDir = resolve(dir, 'manual');
mkdirSync(outDir, { recursive: true });

// One day of margin on each side: the site zones and day starts differ.
const FROM = Date.parse(`${args.from || setup.from}T00:00:00Z`) - 864e5;
const TO = Date.parse(`${args.to || setup.to}T00:00:00Z`) + 2 * 864e5;
const STEP = 15 * 24 * 3600 * 1000;
const token = (await getToken()).token;
const rows = [];

for (const l of setup.lines) {
  if (l.config.good !== 'MANUAL') {
    continue;
  }
  const entries = [];
  const periods = [];
  let failed = 0;
  for (let t = FROM; t < TO; t += STEP) {
    const query = {
      from: new Date(t).toISOString(),
      to: new Date(Math.min(t + STEP, TO)).toISOString()
    };
    const path = `/api/oee/v3/assets/${l.id}/manualInputs`;
    const r = await apiGet(path, token, { query });
    if (r.status !== 200) {
      failed++;
      continue;
    }
    entries.push(...(r.body.manualInputs || []));
    periods.push(...(r.body.virtualPeriods || []));
  }
  writeFileSync(
    resolve(outDir, `${l.site}-${l.name}.json`.replace(/[^\w.-]/g, '_')),
    JSON.stringify({ entries, periods }, null, 1)
  );
  const withParts = entries.filter((e) => (e.good || 0) > 0);
  const days = [...new Set(withParts.map((e) => e.startTime.slice(0, 10)))];
  days.sort();
  rows.push([
    l.site,
    l.name,
    entries.length,
    withParts.length,
    days.length,
    days[0] || '',
    days[days.length - 1] || '',
    failed
  ]);
}

console.log('platform', cfg.platform);
console.log('site | line | entries | with parts | days | first | last | failed');
for (const r of rows) {
  console.log(r.join(' | '));
}
