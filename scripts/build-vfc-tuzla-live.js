// Builds flows/vfc-tuzla-live.json, the VFC tab "Tuzla live": Power Automate
// sends the Template rows of the last days, the tab builds the report tables
// with the reference files of the lake and writes one file per table, line
// and day (docs/tuzla-live.md). Usage: node scripts/build-vfc-tuzla-live.js
// Function code: scripts/vfc/t*.js (+ y5-set-path.js, b3-pick-file.js and
// b5-*-lookup.js). Do not edit the JSON by hand. Needs the Config tab.
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import { validateFlow } from './validate-flow.js';
import {
  makeBuilder, fn, linkInStep, end, split, readStep, listNode, csvNode, rawStep,
  addLogLanes, applyLayout, compactLanes, measureSpacing
} from './lib-flow-builder.js';
import { TUZLA_TABLES, tuzlaColumns } from './lib-tuzla-live.js';
import { factLane } from './lib-pbi-report-lanes.js';

const FLOW_ID = 'tuzla-live';
const DIR = 'eu_report/';
const FILE = 'vfc-tuzla-live.json';
const ENDPOINT = '/tuzla-live';

// Parquet, path and write object: the end of a table lane.
const tableEnd = (table, schema) => [
  { t: 'parquet', key: `${table}_pq`, table, schema },
  fn(`${table}_path`, `Set ${table} path`, 'y5-set-path.js', ['next'],
    { __TABLE__: table }),
  { t: 'write', key: `${table}_write`, table }
];

function buildFlow() {
  const b = makeBuilder(380);
  const { id, lane } = b;
  let r = 1;

  const inject = (key, name, extra) => rawStep(key, {
    type: 'inject', name, topic: '', repeat: '', repeatEnd: '0',
    endTime: '0', offset: 'NaN', once: false, properties: '',
    timezone: 'UTC', betweentimesunit: 'm', showNextExecution: false,
    powerMode: false, payload: '', payloadType: 'date', ...extra
  });
  lane(r++, 'TRIGGERS',
    'the reference files (Machine Names, Glidepaths, Format List, report scope, loss names) are loaded when the tab starts (5 s after a deploy) and again every hour at minute 7. A request that arrives before they are loaded gets 503 and Power Automate sends it again.',
    [
      inject('injStart', 'At start', { once: true, onceDelay: '5' }),
      { ...inject('injHour', 'Every hour', { crontab: '7 * * * *' }),
        stack: true, dy: 40 },
      end('TRIGGER')
    ]);

  lane(r++, 'REQUEST',
    `${ENDPOINT} (POST) receives the Template rows of the last days as one list. 2.1 SETTINGS holds the dry-run switch. 2.2 answers 503 while the reference is not loaded. 2.3 answers 200 (or 400) and sends the line-days; 2.4 drops the line-days equal to the last ones written (a resend of the month only writes the changes) and sends one message per line and day; they are paced, because two in flight can mix up the days of the written files. The key of the http in node is generated there after the import.`,
    [
      { ...rawStep('in', {
        type: 'http in', name: ENDPOINT, endpoint: ENDPOINT, method: 'post',
        upload: false, access: 'key', key: '', users: '', powerMode: false
      }), dy: -40 },
      { ...linkInStep('TRIGGER'), stack: true, dy: 40 },
      fn('settings', 'SETTINGS (edit here)', 't0-settings.js',
        ['next', 'REFRESH']),
      fn('ready', 'Check reference', 't0-check-ready.js',
        ['next', 'ANSWER']),
      fn('readRows', 'Read the rows', 't1-read-rows.js',
        ['next', 'ANSWER']),
      { ...fn('skipSame', 'Skip unchanged', 't1-skip-unchanged.js',
        ['next', 'ANSWER']), stableId: true },
      { t: 'delay', key: 'rowPace', name: 'One line-day per 3 s', seconds: 3 },
      end('ROW')
    ]);
  lane(r++, 'REFERENCE',
    'one message per reference file type: the folder is listed, the newest .csv is read and parsed, then the lookup node of the type stores it in flow context. The tab is ready when all four came in without a failure.',
    [
      linkInStep('REFRESH'),
      fn('refList', 'Start refresh', 't0-ref-list.js', ['next']),
      split('refSplit'),
      fn('refFolder', 'Set reference folder', 't0-ref-folder.js', ['next']),
      listNode('refList2'),
      fn('refPick', 'Pick the file', 'b3-pick-file.js', ['next', 'REF DONE']),
      readStep('refRead', 'Read reference file'),
      csvNode('refCsv'),
      fn('refRoute', 'Route by type', 't0-ref-route.js',
        ['LK MACHINES', 'LK TARGETS', 'LK FORMATS', 'LK SCOPE'], {}, true)
    ]);
  const lookups = [
    ['LK MACHINES', 'Machine Names', 'b5-machine-lookup.js',
      ['next', 'REF DONE']],
    ['LK TARGETS', 'Glidepaths', 'b5-target-lookup.js', ['next', 'REF DONE']],
    ['LK FORMATS', 'Format List', 'b5-format-lookup.js', ['next']],
    ['LK SCOPE', 'report scope', 'b5-scope-lookup.js', ['next', 'REF DONE']]
  ];
  lookups.forEach(([link, name, file, outs], i) => {
    lane(r++, `LOOKUP: ${name}`,
      `stores the ${name} lookup.`,
      [linkInStep(link), fn(`lookup${i}`, `Build ${name} lookup`, file, outs),
        end('REF DONE')]);
  });
  lane(r++, 'REFERENCE DONE',
    'counts the four types of the refresh; a failure is logged and the previous lookups stay in use.',
    [linkInStep('REF DONE'),
      fn('refDone', 'Count lookups', 't0-ref-done.js', ['LOG'])]);
  lane(r++, 'ROW',
    'one line and day. 9.1 builds the plan rows and the time row, 9.2 the loss rows (loss map at the top of the node), 9.3 sends them to the three table lanes and to EU_OEE_Fact (no table file in dry-run mode).',
    [
      linkInStep('ROW'),
      fn('plan', 'Build plan and time', 't2-plan-time.js',
        ['next', 'ANSWER']),
      fn('loss', 'Build losses', 't3-loss-rows.js', ['next']),
      fn('route', 'Route the tables', 't5-route-tables.js',
        ['PLAN TABLE', 'UTIL TABLE', 'LOSS TABLE', 'ANSWER', 'FACT'],
        { 'var COLUMNS = {};': tuzlaColumns() }, true)
    ]);
  const keys = {
    Plan_OPT_EU: 'PLAN TABLE',
    Time_Utilisation_EU: 'UTIL TABLE',
    Daily_Losses_EU: 'LOSS TABLE'
  };
  Object.entries(TUZLA_TABLES).forEach(([table, schema]) => {
    lane(r++, table,
      `<root>/report/${table}/site=Tuzla/${table}_<day>_<line>_excel.parquet: a resend of a line and day replaces the file.`,
      [linkInStep(keys[table]), ...tableEnd(table, schema)]);
  });
  lane(r++, 'ANSWER',
    'every answer and every line-day log arrives here: only a request is answered.',
    [
      linkInStep('ANSWER'),
      fn('answer', 'Send answer', 't6-answer.js', ['next', 'LOG']),
      rawStep('out', {
        type: 'http response', name: 'Answer Power Automate',
        statusCode: '', headers: {}
      })
    ]);
  r = factLane(b, r, FLOW_ID);
  lane(r++, 'REQUEST ERRORS',
    'an error in a node of the request or row lane is answered with 500.',
    [
      rawStep('catchReq', {
        type: 'catch', name: 'Catch request errors', scope: null,
        uncaught: false
      }),
      end('ANSWER')
    ]);
  addLogLanes(b, r, FLOW_ID);

  const inScope = ['settings', 'ready', 'readRows', 'plan', 'loss', 'route']
    .map((k) => id(k));
  b.nodes.find((n) => n.id === id('catchReq')).scope = inScope;

  b.nodes.unshift({
    id: b.TAB, type: 'tab', label: 'Tuzla live',
    disabled: false, allowCycles: false,
    info: 'Power Automate sends the Template rows of the Tuzla workbook; the tab writes the report tables per line and day. Needs the Config tab. Generate the key on the http in node and set DRY_RUN in 2.1 SETTINGS.'
  });
  return b.nodes;
}

const nodes = buildFlow();
compactLanes(nodes);
const layoutUrl = new URL(`../flows/layouts/${FILE}`, import.meta.url);
if (existsSync(layoutUrl)) {
  applyLayout(nodes, JSON.parse(readFileSync(layoutUrl, 'utf8')));
}
const { errors, warnings, stats } = validateFlow(nodes);
if (errors.length) {
  throw new Error(`flow check failed for ${FILE}:\n  ${errors.join('\n  ')}`);
}
writeFileSync(new URL(`../flows/${DIR}${FILE}`, import.meta.url),
  JSON.stringify(nodes, null, 2) + '\n');
console.log(
  `written flows/${DIR}${FILE}: ${stats.nodes} nodes, ${stats.linkIn} link in / ` +
    `${stats.linkOut} link out, longest line ${stats.longestLine}`
);
warnings.forEach((w) => console.log(`warn: ${w}`));
const spacing = measureSpacing(nodes, 0);
console.log(`  spacing: ${spacing.overlaps} node pairs overlap by the estimate`);
