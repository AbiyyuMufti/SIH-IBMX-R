// Proof for the tab Mira live: sends the Mira day files of a POWERBI folder
// through the function nodes of the built flow (as Power Automate does:
// base64 content), with an in-memory lake for the source files, maps the
// fact messages with the node of EU OEE Fact write, and compares the rows
// with the EU_OEE_Fact month file of a converter run (scripts/mira-convert.js)
// for the same line-days. loaded_at is not compared.
// Usage: node scripts/test-mira-live.js <POWERBI folder> <converter run>
//          <translation folder (scripts/mira-translation-csv.js)>
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readXlsx } from './lib-office.js';

const [SRC, RUN, NAMES] = process.argv.slice(2);
if (!SRC || !RUN || !NAMES) {
  console.error('usage: node scripts/test-mira-live.js <POWERBI> <run> <translation>');
  process.exit(2);
}
const load = (f) => JSON.parse(readFileSync(`flows/eu_report/${f}`, 'utf8'));
const nodes = load('vfc-mira-live.json');
const factNodes = load('vfc-eu-oee-fact.json');
const context = {};
const flow = { get: (k) => context[k], set: (k, v) => { context[k] = v; } };
const api = { status: () => {}, warn: () => {}, error: (e) => { throw new Error(e); } };
const glob = { get: () => ({ root: 'eu_report' }) };
function runNode(name, msg, fix = (t) => t, list = nodes) {
  const node = list.find((n) => n.type === 'function' && n.name.endsWith(name));
  assert.ok(node, `node ${name}`);
  return new Function('node', 'msg', 'flow', 'glob', fix(node.func))(api, msg, flow, glob);
}
const clone = (v) => JSON.parse(JSON.stringify(v));

function csv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  const t = text.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i += 1) {
    const c = t[i];
    if (q && c === '"' && t[i + 1] === '"') { cell += '"'; i += 1; }
    else if (c === '"') q = !q;
    else if (!q && c === ',') { row.push(cell); cell = ''; }
    else if (!q && (c === '\n' || c === '\r')) {
      if (c === '\r' && t[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((v) => v !== ''));
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const csvFile = (dir) => csv(readFileSync(join(dir, readdirSync(dir).find((f) => f.endsWith('.csv'))), 'utf8'));

// ---- reference, as the converter reads it ----
runNode('SETTINGS (edit here)', {}, (t) => t.replace('var DRY_RUN = true;', 'var DRY_RUN = false;'));
const sheet = Object.values(readXlsx(join(SRC, 'MachineNames', 'MachineNames Mira.xlsx')))[0]
  .filter((r) => r[0]);
const machineRows = sheet.slice(1).map((r) => Object.fromEntries(sheet[0].map((h, i) => [h, r[i] ?? ''])));
runNode('Build Machine Names lookup', { site: 'Mira', payload: machineRows });
runNode('Build Glidepaths lookup', { site: 'Mira', payload: csvFile('sharepoint/reference/glidepaths/site=Mira') });
runNode('Build Format List lookup', { site: 'Mira', payload: csvFile('sharepoint/reference/format_list/site=Mira') });
runNode('Build report scope lookup', { site: 'Mira', payload: csv(readFileSync('config/report_scope.csv', 'utf8')) });
runNode('Build English names lookup', { site: 'Mira', payload: csvFile(join(NAMES, 'reference/localisation/site=Mira')) });

// ---- requests: every day file, losses first (the harder order) ----
const lake = new Map();
const facts = new Map();
const logs = [];
const answers = {};
const listFolder = (folder) => [...lake.keys()]
  .filter((k) => k.startsWith(folder) && !k.slice(folder.length).includes('/'))
  .map((k) => ({ key: `data/ten=reckitt/${k}` }));
const keep = (m) => { if (m) facts.set(`${m.table}|${m.month}`, m); };
function fetchAndLosses(msg) {
  const [found, missing] = runNode('Find the file', { ...clone(msg), payload: listFolder(msg.path) });
  // As the VFC read node: a Uint8Array that is not a Buffer.
  const next = found ? { ...found, payload: new Uint8Array(Buffer.from(lake.get(found.path), 'utf8')) } : missing;
  const [fact, log] = runNode('Build losses', next);
  keep(fact);
  if (log) logs.push(log.logText);
}
for (const folder of ['LineLosses', 'PlanOPT', 'RunRates']) {
  for (const f of readdirSync(join(SRC, folder)).filter((x) => /^Foglio/.test(x)).sort()) {
    const body = {
      path: `/Supply/Operations/POWERBI/${folder}/${f}`,
      fileName: f,
      modified: '2026-12-03T10:00:00Z',
      content: readFileSync(join(SRC, folder, f)).toString('base64'),
    };
    const [file, answer] = runNode('Read the file', { req: {}, res: {}, payload: JSON.stringify(body) });
    answers[answer.statusCode] = (answers[answer.statusCode] ?? 0) + 1;
    if (answer.statusCode !== 200) console.log(`  ${answer.statusCode} ${answer.logText}`);
    if (!file) {
      logs.push(answer.logText);
      continue;
    }
    const [write, rates, plan, losses] = runNode('Route the file', clone(file));
    assert.ok(write, 'write mode writes the source file');
    lake.set(write.path, write.payload);
    if (rates) {
      const [fact, log] = runNode('Build run rates', rates);
      keep(fact);
      logs.push(log.logText);
    } else if (plan) {
      const [pair, again] = runNode('Build plan and time', plan);
      pair.forEach(keep);
      fetchAndLosses(again);
    } else {
      fetchAndLosses(losses);
    }
  }
}
console.log(`answers ${JSON.stringify(answers)}, source files ${lake.size}, fact messages ${facts.size}`);
logs.filter((l) => /notes|no plan|skipped|before/.test(l)).slice(0, 12).forEach((l) => console.log(`  log: ${l}`));

// ---- map with EU OEE Fact write, line list = the Mira lines (as the converter) ----
const lineList = machineRows.map((r) => ({
  SiteName: 'Mira',
  MachineName: r.MachineName,
  'Unique Machine Name': `${r.MachineName}-Mira`,
  Dept: r.Dept,
  Area: r.Area,
  'Product Type': r['Product Type'],
}));
const built = [];
for (const m of facts.values()) {
  const [mapped] = runNode('Map to fact columns', { ...clone(m), payload: lineList }, (t) => t, factNodes);
  built.push(...mapped.rows);
}

// ---- compare with the converter month file, same line-days ----
const key = (r) => `${r['Record Type']}|${r.MachineName}|${r.Date}`;
const days = new Set(built.map(key));
const want = JSON.parse(readFileSync(join(RUN, 'stage/EU_OEE_Fact/site=Mira/EU_OEE_Fact_2026-12.json'), 'utf8')).rows
  .filter((r) => days.has(key(r)));
// Accepted: the month files put Run Rate rows in without the fact node, so
// their In EU Report Source is null; live rows pass the node (as PBI report
// build 2), which fills it with the In EU Report flag of the row.
const IGNORE = new Set(['loaded_at']);
const norm = (r) => JSON.stringify(Object.keys(r).sort()
  .filter((k) => !IGNORE.has(k) && !(r['Record Type'] === 'Run Rate' && k === 'In EU Report Source'))
  .map((k) => [k, r[k]]));
let bad = 0;
for (const type of ['Plan', 'Time Utilisation', 'Loss', 'Run Rate']) {
  const a = built.filter((r) => r['Record Type'] === type).map(norm).sort();
  const b = want.filter((r) => r['Record Type'] === type).map(norm).sort();
  const same = JSON.stringify(a) === JSON.stringify(b);
  bad += same ? 0 : 1;
  console.log(`${type}: tab ${a.length}, converter ${b.length}, ${same ? 'equal' : 'DIFFER'}`);
  if (!same) {
    const onlyA = a.filter((x) => !b.includes(x));
    const onlyB = b.filter((x) => !a.includes(x));
    const objA = onlyA.length ? Object.fromEntries(JSON.parse(onlyA[0])) : {};
    const twin = onlyB.map((x) => Object.fromEntries(JSON.parse(x)))
      .find((o) => o.MachineName === objA.MachineName && o.Date === objA.Date) ?? {};
    const diff = Object.keys(objA).filter((k) => JSON.stringify(objA[k]) !== JSON.stringify(twin[k]))
      .map((k) => `${k}: tab ${JSON.stringify(objA[k])} / converter ${JSON.stringify(twin[k])}`);
    console.log(`  only tab ${onlyA.length}, only converter ${onlyB.length}; columns: ${diff.join('; ')}`);
  }
}

// ---- answers for bad requests ----
assert.equal(runNode('Read the file', { payload: 'not json' })[1].statusCode, 400);
const other = { fileName: 'x_plan_opt.csv', content: Buffer.from('Date,MachineName\n01/12/2026,NOPE\n').toString('base64') };
assert.equal(runNode('Read the file', { payload: other })[1].statusCode, 400, 'unknown line is refused');
// As the VFC public endpoint hands it over (2026-12-07): bytes, or the body
// only in msg.req.body.
const good = readdirSync(join(SRC, 'PlanOPT')).find((f) => /^Foglio.*_0[12]1226_plan_opt\.csv$/.test(f));
const goodBody = JSON.stringify({ fileName: good, content: readFileSync(join(SRC, 'PlanOPT', good)).toString('base64') });
const asBytes = new Uint8Array(Buffer.from(goodBody, 'utf8'));
assert.equal(runNode('Read the file', { payload: asBytes })[1].statusCode, 200, 'a Uint8Array body is read');
assert.equal(runNode('Read the file', { req: { body: goodBody } })[1].statusCode, 200, 'msg.req.body is read');
process.exit(bad ? 1 : 0);
