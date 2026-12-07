// Probe: can the Provideam report API answer a whole month in one call?
// One read-style POST per site and type with pdMonth (approved by the user
// 2026-12-07). Prints status, seconds, size and rows only; keeps no answer.
// Bodies: sharepoint/reference/provideam_reports/site=<Site>/<type>.json.
// Key: PROVIDEAM_API_KEY in .env (never printed).
// Usage: node scripts/test-provideam-month.js month=2026-11 [sites=Hull]
//          [types=plan_opt,line_losses] [timeout=360]
import { readFileSync } from 'node:fs';
import { loadEnv } from './lib-ih.js';

loadEnv();
const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1) : fallback;
};
const BASE = 'https://rb-api.provideam.com';
const PATHS = {
  plan_opt: '/api/v1/Report/ObjectByPeriod',
  run_rates: '/api/v1/Report/ObjectByPeriod',
  line_losses: '/api/v1/report/objectmodelog',
  volume_loss_correction: '/api/v1/report/periodbyobjectandloss',
};
const month = arg('month');
const sites = arg('sites', 'Hull,Nottingham,Weinheim').split(',');
const types = arg('types', Object.keys(PATHS).join(',')).split(',');
const timeout = Number(arg('timeout', '360')) * 1000;
const KEY = process.env.PROVIDEAM_API_KEY;
if (!/^\d{4}-\d{2}$/.test(month || '') || !KEY) {
  console.error('month=YYYY-MM and PROVIDEAM_API_KEY in .env are required');
  process.exit(2);
}
const [year, mm] = month.split('-').map(Number);

console.log('site,type,status,seconds,MB,rows');
for (const site of sites) {
  for (const type of types) {
    const file = JSON.parse(readFileSync(`sharepoint/reference/provideam_reports/site=${site}/${type}.json`, 'utf8'));
    const body = file.body;
    body.periods = [{ periodParam: { pdMonth: [`[${mm},${year}]`] } }];
    const started = Date.now();
    let line;
    try {
      const res = await fetch(BASE + PATHS[type], {
        method: 'POST',
        headers: { apiKey: KEY, 'Content-Type': 'application/json-patch+json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      });
      const text = await res.text();
      let rows = '';
      try {
        const json = JSON.parse(text);
        const list = json.processedLossData ?? json.processedData;
        rows = Array.isArray(list) ? list.length : '';
      } catch {
        rows = 'not json';
      }
      line = [res.status, ((Date.now() - started) / 1000).toFixed(1), (text.length / 1e6).toFixed(2), rows];
    } catch (e) {
      line = [e.name === 'TimeoutError' ? 'timeout' : `error ${e.cause?.code ?? e.message}`, ((Date.now() - started) / 1000).toFixed(1), '', ''];
    }
    console.log([site, type, ...line].join(','));
  }
}
