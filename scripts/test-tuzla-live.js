// Proof for the tab Tuzla live: runs the function nodes of the built flow on
// the workbook rows (keys encoded as Power Automate sends them) with the
// reference CSVs of a history run, and compares the table rows with the stage
// files of that run. loaded_at is not compared.
// Usage: node scripts/test-tuzla-live.js <run folder> [file=<workbook>]
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readXlsx, readZip } from './lib-office.js';
import { TUZLA_TABLES } from './lib-tuzla-live.js';

const run = process.argv[2];
const file = process.argv.find((a) => a.startsWith('file='))?.slice(5) ??
  'downloads/05 SITE Tuzla/2026_OEE_KPI.xlsx';
const nodes = JSON.parse(readFileSync('flows/eu_report/vfc-tuzla-live.json', 'utf8'));
const context = {};
const flow = { get: (k) => context[k], set: (k, v) => { context[k] = v; } };
const api = { status: () => {}, warn: () => {}, error: (e) => { throw new Error(e); } };
const glob = { get: () => ({ root: 'eu_report' }) };
function runNode(name, msg, fix = (t) => t) {
  const node = nodes.find((n) => n.type === 'function' && n.name.endsWith(name));
  assert.ok(node, `node ${name}`);
  return new Function('node', 'msg', 'flow', 'glob', fix(node.func))(api, msg, flow, glob);
}

function csv(path) {
  const rows = readFileSync(path, 'utf8').trim().split('\n').map((l) =>
    [...l.matchAll(/("(?:[^"]|"")*"|[^,]*)(,|$)/g)].slice(0, -1)
      .map((m) => m[1].replace(/^"|"$/g, '').replace(/""/g, '"')));
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const ref = (dir) => {
  const folder = join(run, 'reference', dir, 'site=Tuzla');
  return csv(join(folder, readdirSync(folder)[0]));
};

runNode('SETTINGS (edit here)', {});
runNode('Build Machine Names lookup', { site: 'Tuzla', payload: ref('machine_names') });
runNode('Build Glidepaths lookup', { site: 'Tuzla', payload: ref('glidepaths') });
runNode('Build Format List lookup', { site: 'Tuzla', payload: ref('format_list') });
runNode('Build report scope lookup', { site: 'Tuzla', payload: csv('config/report_scope.csv') });

// Workbook rows keyed as the Excel connector: "." comes as _x002e_.
const zip = readZip(file);
const xml = zip.names.filter((n) => /xl\/tables\/table\d+\.xml$/.test(n))
  .map((n) => zip.read(n).toString('utf8')).find((x) => /displayName="表12_4"/.test(x));
const columns = [...xml.matchAll(/<tableColumn [^>]*name="([^"]*)"/g)]
  .map((m) => m[1].replace(/&amp;/g, '&').replace(/\./g, '_x002e_'));
const sheet = readXlsx(file).Template;
const head = sheet.findIndex((r) => r[1] === 'Üretim Hattı');
const input = sheet.slice(head + 1)
  .map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i + 1] ?? ''])))
  .filter((o) => String(o['Üretim Hattı']).trim() !== '');

const FIRST = (t) => t.replace(/var FIRST_DAY = '[^']*';/, "var FIRST_DAY = '2000-01-01';");
const short = runNode('Read the rows', { payload: [{ 'Üretim Hattı': 'ACMA', Tarih: '2026-11-30' }] }, FIRST);
assert.equal(short[1].statusCode, 400, 'a row without its columns is refused');
const empty = runNode('Read the rows', { payload: '[]' }, FIRST);
assert.equal(empty[0], null, 'an empty list builds nothing');
assert.equal(empty[1].statusCode, 200, 'an empty list is accepted');

// As the VFC public endpoint hands it over: JSON text.
const [read, answer] = runNode('Read the rows', { payload: JSON.stringify(input) }, FIRST);
const days = read.payload;

// Skip unchanged: a first request passes every line-day, the same request
// again passes none, a changed day passes alone and is logged as a late edit.
const savedCfg = context.cfg;
context.cfg = { dryRun: false };
const skip = (list) => runNode('Skip unchanged', { payload: list });
const recent = days.slice(-40).map((d) => ({ ...d, iso: new Date().toISOString().slice(0, 10) }))
  .map((d, i) => ({ ...d, line: `${d.line}#${i}` }));
assert.equal(skip(recent)[0].length, recent.length, 'first resend writes all');
assert.equal(skip(recent)[0].length, 0, 'same resend writes nothing');
const edited = recent.map((d, i) => i === 3 ? { ...d, rows: [{ ...d.rows[0], good: d.rows[0].good + 1 }, ...d.rows.slice(1)] } : d);
const [passed, skipLog] = skip(edited);
assert.equal(passed.length, 1, 'only the changed day');
assert.match(skipLog.logText, /late edit: .*#3/);
const old = [{ ...recent[0], iso: '2020-01-01', line: 'OLD' }];
skip(old);
skip([]);
assert.ok(!('OLD|2020-01-01' in context.tuzla_written), 'old days are pruned');
context.cfg = { dryRun: true };
const dry = [{ ...recent[0], line: 'DRY' }];
skip(dry);
assert.equal(skip(dry)[0].length, 1, 'a dry run marks nothing as written');
context.cfg = savedCfg;
delete context.tuzla_written;
console.log('skip unchanged: ok');
assert.equal(runNode('Read the rows', { payload: Buffer.from(JSON.stringify(input)) }, FIRST)[1].statusCode, 200);
assert.equal(answer.statusCode, 200);
const built = Object.fromEntries(Object.keys(TUZLA_TABLES).map((t) => [t, []]));
let facts = 0;
for (const msg of days) {
  const [planned, refused] = runNode('Build plan and time', msg);
  assert.ok(planned, refused?.logText);
  const [lossed] = runNode('Build losses', planned);
  const out = runNode('Route the tables', lossed);
  assert.equal(out[0], null, 'dry run writes no table');
  for (const fact of out[4]) {
    built[fact.table].push(...fact.rows);
    facts += 1;
  }
}

let bad = 0;
const norm = (row) => JSON.stringify(Object.keys(row).sort()
  .filter((k) => k !== 'loaded_at').map((k) => [k, row[k]]));
for (const [table, rows] of Object.entries(built)) {
  const folder = join(run, 'stage', table, 'site=Tuzla');
  const want = readdirSync(folder).flatMap((f) => JSON.parse(readFileSync(join(folder, f), 'utf8')).rows);
  const a = rows.map(norm).sort();
  const b = want.map(norm).sort();
  const same = JSON.stringify(a) === JSON.stringify(b);
  bad += same ? 0 : 1;
  console.log(`${table}: tab ${a.length}, history ${b.length}, ${same ? 'equal' : 'DIFFER'}`);
}
const plan = built.Plan_OPT_EU;
const loss = built.Daily_Losses_EU;
console.log(`line-days ${days.length}, fact messages ${facts}`);
console.log(`plan: Brand filled ${plan.filter((r) => r.Brand).length}/${plan.length}, OEE Target ${plan.filter((r) => r['OEE Target'] !== null).length}`);
console.log(`losses: target ${loss.filter((r) => r.Value !== null).length}/${loss.length}; without: ${[...new Set(loss.filter((r) => r.Value === null).map((r) => r.OEELossLvl3SubGroup))].join(', ') || 'none'}`);
process.exit(bad ? 1 : 0);
