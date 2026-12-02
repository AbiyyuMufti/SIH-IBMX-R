// Mira to EU_OEE_Fact: the as-is Mira source files (scripts/mira-normalize.py:
// plan_opt, run_rates, line_losses) become the month files of EU_OEE_Fact
// (Plan, Time Utilisation, Loss and Run Rate rows), through the same lookups and
// the same fact mapping node (scripts/vfc/e2-fact-rows.js) as Tuzla and Chartres.
// Rules were proven on the Mira rows of the EU Power BI file (see the notes).
// Usage: node scripts/mira-convert.js src=<folder with source/> out=<new folder>
//          [translation=prompt-response/mira-translation-review.xlsx]
// then:  python -I scripts/helper-chartres-write-parquet.py <out>
// Writes local files only; nothing is uploaded.
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { euOeeFactSchema } from './lib-pbi-report-schemas.js';
import { readXlsx } from './lib-office.js';
import { code } from './lib-flow-builder.js';

const args = Object.fromEntries(
  process.argv.slice(2).filter((a) => a.includes('=')).map((a) => a.split(/=(.*)/s).slice(0, 2)),
);
const SITE = 'Mira';
const SRC = args.src;
const OUT = args.out;
const TRANSLATION = args.translation ?? 'prompt-response/mira-translation-review.xlsx';
const MACHINES = join(SRC, 'reference/machine_names/site=Mira');
const GLIDE = 'sharepoint/reference/glidepaths/site=Mira';
const FORMATS = 'sharepoint/reference/format_list/site=Mira';
if (!SRC || !OUT || existsSync(OUT)) {
  console.error('src=<folder> and out=<new folder> are required, out must not exist');
  process.exit(1);
}
const LOADED_AT = Date.now();
const DATA_SOURCE = 'Excel';
const ALL_TIME = 1440;
const DAY_MS = 86400000;
const FORMAT_COLUMNS = ['Brand', 'Unit Size', 'Unit Count/Format', 'Extra Info'];
// Italian sub group of the Mira files -> EU sub group (as the Mira rows of the
// EU Power BI file, checked on the counts and minutes of 27 Jan to 15 Sep).
const SUB_GROUP = {
  Microfermate: 'Minor Stops',
  Regolazioni: 'Adjustments',
  Rotture: 'Breakdown',
  'Mancanza Risorse': 'Lack Of Resources',
  'Avvio Fermata / Sanificazione': 'Start up and Sanitisation',
  'Manutenzione Giornaliera': 'Operator Asset Care',
  'Pulizia Linea / CIL': 'Start up and Sanitisation',
  'Manutenzione Pianificata': 'Planned Maintenance',
  'Cambio Prodotto': 'Product Changeover',
  'Cambio Formato': 'Product Changeover',
  'Cambio Codice': 'Product Changeover',
  'Rifornimento Materiali': 'Refilling Materials',
  'Pausa Pasto': 'Breaks / Meals',
  'Problemi Qualità': 'Quality Issues',
  Qualità: 'Quality Issues',
  'Perdita Velocità': 'Reduced Speed',
  'Linea Non Impegnata': 'Linea Non Impegnata',
};
const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const SUB_BY_NORM = Object.fromEntries(Object.entries(SUB_GROUP).map(([k, v]) => [norm(k), v]));
// "Perdità velocità" is a typing variant of "Perdita Velocità".
SUB_BY_NORM[norm('Perdità velocità')] = 'Reduced Speed';
const SKIP_GROUP = 'Not Scheduled to Run';

const csvCell = (c) => (/[",\n]/.test(String(c ?? '')) ? `"${String(c).replace(/"/g, '""')}"` : String(c ?? ''));
const writeCsv = (path, rows) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${rows.map((r) => r.map(csvCell).join(',')).join('\n')}\n`);
};
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') {
        quoted = false;
      } else {
        cell += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') {
        i += 1;
      }
      row.push(cell);
      cell = '';
      if (row.some((v) => v !== '')) {
        rows.push(row);
      }
      row = [];
    } else {
      cell += c;
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const readFolder = (dir) => readdirSync(dir).filter((f) => f.endsWith('.csv')).sort()
  .flatMap((f) => parseCsv(readFileSync(join(dir, f), 'utf8')));
const dayOf = (iso) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY_MS;
const dmy = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const monthKey = (iso) => `01/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const num = (v) => (String(v).trim() === '' ? null : Number(v));

// ---- Function nodes with a fake flow context (as tuzla-convert.js) ----
const context = {};
const flow = { get: (k) => context[k], set: (k, v) => { context[k] = v; } };
const nodeApi = { status: () => {}, warn: () => {}, error: (e) => { throw new Error(e); } };
const glob = { get: () => ({ root: 'eu_report' }) };
const runNode = (file, msg, fix = (t) => t) =>
  new Function('node', 'msg', 'flow', 'glob', 'Buffer', fix(code(file)))(nodeApi, msg, flow, glob, Buffer);
const newest = (dir) => join(dir, readdirSync(dir).filter((f) => f.endsWith('.csv')).sort().pop());
const glideFile = join(GLIDE, 'Glidepath Mira Add Updates Inside.csv');
for (const [file, rows] of [
  ['b5-machine-lookup.js', parseCsv(readFileSync(newest(MACHINES), 'utf8'))],
  ['b5-target-lookup.js', parseCsv(readFileSync(glideFile, 'utf8'))],
  ['b5-format-lookup.js', parseCsv(readFileSync(newest(FORMATS), 'utf8'))],
  ['b5-scope-lookup.js', parseCsv(readFileSync('config/report_scope.csv', 'utf8'))],
]) {
  const out = runNode(file, { site: SITE, payload: rows });
  const failed = Array.isArray(out) ? out[1]?.payload?.failed : null;
  if (failed) {
    throw new Error(`${file}: ${failed}`);
  }
}
const machines = flow.get(`machines_${SITE}`);
const scope = flow.get(`scope_${SITE}`) || {};
const targets = flow.get(`targets_${SITE}`) || {};
const formats = flow.get(`formats_${SITE}`) || {};
function inEu(table, machine) {
  const rules = scope[table] || { keep: {}, drop: {} };
  const cand = { MachineName: machine };
  const kept = Object.keys(rules.keep).every((c) => rules.keep[c].includes(cand[c] || ''));
  const dropped = Object.keys(rules.drop).some((c) => rules.drop[c].includes(cand[c] || ''));
  return kept && !dropped;
}

// ---- English names (the translation workbook of the site) ----
const wb = readXlsx(TRANSLATION);
// readXlsx leaves numeric entities (&#224;) of the workbook text as they are.
const unent = (v) => String(v).replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
const table = (sheet, from, to) => new Map(wb[sheet]
  .filter((r) => /lines?$/.test(String(r[0]))).map((r) => [unent(r[from]), unent(r[to])]));
const reasonEn = table('1 Reasons', 1, 3);
const equipEn = table('2 Machine parts', 1, 2);
const noPart = '(no machine part';

// ---- Source rows ----
const plan = readFolder(join(SRC, 'source/plan_opt/site=Mira'));
const rates = readFolder(join(SRC, 'source/run_rates/site=Mira'));
const stops = readFolder(join(SRC, 'source/line_losses/site=Mira'));
const unknownLines = [...new Set([...plan, ...rates, ...stops].map((r) => r.MachineName))]
  .filter((l) => !machines[l]);
if (unknownLines.length) {
  throw new Error(`lines not in Machine Names: ${unknownLines.join(', ')}`);
}
const checks = [['table', 'key', 'note']];
const info = (m) => machines[m];

// Volume Total of a loss = capacity of the line and shift day.
const capacityDay = new Map();
for (const r of plan) {
  const k = `${r.MachineName}|${r.Date}`;
  capacityDay.set(k, (capacityDay.get(k) ?? 0) + Number(r.Capacity));
}

const out = { Plan_OPT_EU: {}, Time_Utilisation_EU: {}, Daily_Losses_EU: {}, 'Run Rate': {} };
const push = (t, month, row) => (out[t][month] ??= []).push(row);
const formatOf = (unique, part) => formats[`${unique} ${part}`] ?? {};
const addFormat = (row, unique, part) => {
  const f = formatOf(unique, part);
  FORMAT_COLUMNS.forEach((c) => { row[c] = f[c] === undefined ? null : f[c]; });
};

// ---- Plan and Time Utilisation ----
const timeSum = new Map();
for (const r of plan) {
  const m = r.MachineName;
  const unique = `${m}-${SITE}`;
  const part = r.PartName.trim();
  const mk = monthKey(r.Date);
  const t = (targets[unique] || {})[mk] || {};
  const capacity = Number(r.Capacity);
  const row = {
    Date: dayOf(r.Date),
    AreaName: r.AreaName,
    MachineName: m,
    ShiftName: r.ShiftName,
    PartName: part || null,
    'Good Parts': Math.round(Number(r['Good Parts'])),
    Capacity: capacity,
    'Total Time': Number(r['Total Time']),
    'Planned OpT': Number(r['Planned OpT']),
    'OEE Time': Number(r['OEE Time']),
    'Downtime Units': Number(r['Downtime Units']),
    SiteName: SITE,
    'Unique Machine Name': unique,
    'Product Key': `${unique} ${part}`,
    'UPDT Target': t.updt ?? null,
    'PDT Target': t.pdt ?? null,
    'OEE Target': t.oee === undefined ? null : Math.round(t.oee * 10) / 10,
    Dept: info(m).Dept,
    Area: info(m).Area,
    'Product Type': info(m)['Product Type'],
    // The sheet copies Capacity into Defect Parts: no real rejects.
    'Defect Parts': null,
    OEE: num(r.OEE),
    'Shift Colour': null,
    ShiftStartTime: dayOf(r.ShiftStartTime) * DAY_MS,
    Target: Number(r.Target),
    'Targets Key': `${m} ${mk}`,
    'Data Source': DATA_SOURCE,
    'In EU Report': inEu('Plan_OPT_EU', m),
    source_hours: null,
    loaded_at: LOADED_AT,
  };
  addFormat(row, unique, part);
  push('Plan_OPT_EU', r.Date.slice(0, 7), row);
  const k = `${m}|${r.Date}`;
  const s = timeSum.get(k) ?? { m, iso: r.Date, oee: 0, total: 0, planned: 0 };
  s.oee += row['OEE Time'];
  s.total += row['Total Time'];
  s.planned += row['Planned OpT'];
  timeSum.set(k, s);
}
for (const s of timeSum.values()) {
  const unique = `${s.m}-${SITE}`;
  push('Time_Utilisation_EU', s.iso.slice(0, 7), {
    Date: dayOf(s.iso),
    MachineName: s.m,
    'OEE Time Total': s.oee,
    'Total Time Total': s.total,
    'Planned OPT Total': s.planned,
    SiteName: SITE,
    'Unique Machine Name': unique,
    'All Time': ALL_TIME,
    Dept: info(s.m).Dept,
    Area: info(s.m).Area,
    'Product Type': info(s.m)['Product Type'],
    'Data Source': DATA_SOURCE,
    'In EU Report': inEu('Time_Utilisation_EU', s.m),
    loaded_at: LOADED_AT,
  });
}

// ---- Losses ----
let skippedScheduled = 0;
let skippedZero = 0;
let skippedNp = 0;
for (const r of stops) {
  const minutes = num(r.Duration);
  if (r.OEELossLvl3Group === SKIP_GROUP) {
    skippedScheduled += 1;
    continue;
  }
  if (!(minutes > 0)) {
    skippedZero += 1;
    continue;
  }
  // Batch ID np = no product: the hours of a line that did not run.
  if (r['Batch ID'].trim().toLowerCase() === 'np') {
    skippedNp += 1;
    continue;
  }
  const sub = SUB_BY_NORM[norm(r.OEELossLvl3SubGroup)];
  if (!sub) {
    checks.push(['Daily_Losses_EU', r.OEELossLvl3SubGroup, 'sub group without an EU name: row skipped']);
    continue;
  }
  const m = r.MachineName;
  const unique = `${m}-${SITE}`;
  const part = r.PartName.trim();
  const day = r.ShiftStartDate;
  const desc = reasonEn.get(r.OEELossLvl3Desc.trim()) ?? r.OEELossLvl3Desc.trim();
  if (!reasonEn.has(r.OEELossLvl3Desc.trim())) {
    checks.push(['Daily_Losses_EU', r.OEELossLvl3Desc, 'no English name in the workbook: Italian kept']);
  }
  const eq = equipEn.get(r.Equipment.trim());
  const equipment = !r.Equipment.trim() || (eq ?? '').startsWith(noPart) ? 'Unclassed' : (eq ?? r.Equipment.trim());
  const bucket = ((targets[unique] || {})[monthKey(day)] || {}).b || {};
  const value = bucket[sub];
  const group = r.OEELossLvl3Group;
  const row = {
    Date: dayOf(r.StartTime),
    Time: Date.parse(`1970-01-01T${r.StartTime.slice(11, 19)}Z`),
    MachineName: m,
    PartName: part || null,
    ShiftName: r.ShiftName,
    OEELossLvl3Group: group,
    OEELossLvl3SubGroup: sub,
    OEELossLvl3Desc: desc,
    Duration: minutes,
    SiteName: SITE,
    'Unique Machine Name': unique,
    'Breakdown Types': sub,
    ShiftStartDate: dayOf(day),
    Comment: r.Comment.trim() || null,
    'Product Key': part ? `${unique} ${part}` : null,
    'Volume Key': `${dmy(day)} ${m} ${group} ${sub} ${desc}`,
    'Loss Units': num(r['Loss Units']),
    Equipment: equipment,
    'Loss Target Key': `${unique} ${sub} ${monthKey(day)}`,
    Value: value === undefined ? null : Math.round(value * 1e4) / 1e4,
    'Volume Total': capacityDay.get(`${m}|${day}`) ?? null,
    'Loss Final Level': desc,
    'Batch ID': r['Batch ID'].trim() || null,
    Dept: info(m).Dept,
    Area: info(m).Area,
    'Product Type': info(m)['Product Type'],
    'Equipment Loss Key': `${m} ${desc}`,
    'Lvl 3 Loss Name': desc,
    'Shift colour': null,
    'Time in Mins': minutes,
    'Shift Time': r.ShiftName,
    'Data Source': DATA_SOURCE,
    'In EU Report': inEu('Daily_Losses_EU', m),
    target: value === undefined ? null : Math.round(value * 1e4) / 1e6,
    comment_count: null,
    loaded_at: LOADED_AT,
  };
  addFormat(row, unique, part);
  push('Daily_Losses_EU', day.slice(0, 7), row);
}

// ---- Run Rate rows: per shift day, line, shift, part (hours with parts) ----
const rr = new Map();
for (const r of rates) {
  const good = Number(r['Good Parts']) || 0;
  if (!r.MachineName || good === 0) {
    continue;
  }
  const m = r.MachineName;
  const unique = `${m}-${SITE}`;
  const part = r.PartName.trim();
  const k = [r.ShiftStartTime, m, r.ShiftName, part].join('|');
  let g = rr.get(k);
  if (!g) {
    g = {
      'Record Type': 'Run Rate',
      Date: dayOf(r.ShiftStartTime),
      SiteName: SITE,
      MachineName: m,
      'Unique Machine Name': unique,
      ShiftName: r.ShiftName,
      Dept: info(m).Dept,
      Area: info(m).Area,
      'Product Type': info(m)['Product Type'],
      'In EU Report': true,
      AreaName: r.AreaName,
      PartName: part,
      'Product Key': `${unique} ${part}`,
      'Shift Colour': null,
      'Data Source': DATA_SOURCE,
      loaded_at: LOADED_AT,
      'RR Hours': 0,
      'RR Good Parts': 0,
      'RR Capacity': 0,
      iso: r.ShiftStartTime,
    };
    addFormat(g, unique, part);
    rr.set(k, g);
  }
  g['RR Hours'] += 1;
  g['RR Good Parts'] += good;
  g['RR Capacity'] += Number(r.Capacity) || 0;
}
for (const g of rr.values()) {
  const { iso, ...row } = g;
  row['In EU Report'] = inEu('Run_Rates_EU', row.MachineName);
  push('Run Rate', iso.slice(0, 7), row);
}

// ---- EU_OEE_Fact month files ----
const factColumns = euOeeFactSchema.map(([n]) => `  '${n}'`).join(',\n');
const lineList = Object.keys(machines).map((m) => ({
  SiteName: SITE,
  MachineName: m,
  'Unique Machine Name': `${m}-${SITE}`,
  Dept: machines[m].Dept,
  Area: machines[m].Area,
  'Product Type': machines[m]['Product Type'],
}));
const months = [...new Set(Object.values(out).flatMap((t) => Object.keys(t)))].sort();
const counts = {};
let files = 0;
for (const month of months) {
  const rows = [];
  for (const tableName of Object.keys(out)) {
    const source = out[tableName][month] ?? [];
    if (!source.length) {
      continue;
    }
    if (tableName === 'Run Rate') {
      for (const row of source) {
        const fact = Object.fromEntries(euOeeFactSchema.map(([n]) => [n, null]));
        Object.assign(fact, row);
        rows.push(fact);
      }
    } else {
      const msg = { rows: source, table: tableName, site: SITE, month, day: month, mode: 'history', payload: lineList };
      const [mapped] = runNode('e2-fact-rows.js', msg, (t) => t.replace('__COLUMNS__', factColumns));
      rows.push(...mapped.rows);
    }
    counts[tableName] = (counts[tableName] ?? 0) + source.length;
  }
  const path = join(OUT, 'stage', 'EU_OEE_Fact', `site=${SITE}`, `EU_OEE_Fact_${month}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ schema: euOeeFactSchema, rows }));
  files += 1;
}
writeCsv(join(OUT, 'checks.csv'), checks);
console.log(`rows: ${JSON.stringify(counts)}`);
console.log(`losses skipped: ${skippedScheduled} not scheduled to run, ${skippedZero} with no minutes, ${skippedNp} without a product (np)`);
console.log(`${files} month files in ${OUT}/stage; notes ${checks.length - 1} (${OUT}/checks.csv)`);
