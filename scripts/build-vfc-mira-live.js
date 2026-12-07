// Builds flows/legacy_report_generator_v0/vfc-mira-live.json, the VFC tab
// "Mira live": Power Automate sends each Mira day file (plan, line losses,
// run rates of one line and day) changed in the last hour; the tab writes
// the file to the lake as the source file of that line and day, then builds
// its EU_OEE_Fact rows (docs/mira-live.md).
// Usage: node scripts/build-vfc-mira-live.js
// Function code: scripts/vfc/m*.js (+ t0-check-ready.js, t0-ref-done.js,
// t6-answer.js, b3-pick-file.js and b5-*-lookup.js). Do not edit the JSON.
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import { validateFlow } from './validate-flow.js';
import {
  makeBuilder, fn, linkInStep, end, split, readStep, listNode, csvNode,
  rawStep, writeStep, addLogLanes, applyLayout, compactLanes, measureSpacing
} from './lib-flow-builder.js';
import { factLane } from './lib-pbi-report-lanes.js';

const FLOW_ID = 'mira-live';
const DIR = 'legacy_report_generator_v0/';
const FILE = 'vfc-mira-live.json';
const ENDPOINT = '/mira-live';
// The Tuzla nodes reused here keep their flow context keys per site.
const MIRA = { tuzla: 'mira' };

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
    'the reference files (Machine Names, Glidepaths, Format List, report scope, English names) are loaded when the tab starts (5 s after a deploy) and again every hour at minute 7. A request that arrives before they are loaded gets 503 and Power Automate sends it again.',
    [
      inject('injStart', 'At start', { once: true, onceDelay: '5' }),
      { ...inject('injHour', 'Every hour', { crontab: '7 * * * *' }),
        stack: true, dy: 40 },
      end('TRIGGER')
    ]);

  lane(r++, 'REQUEST',
    `${ENDPOINT} (POST) receives one Mira day file: {path, fileName, modified, content (base64)}. 2.1 SETTINGS holds the dry-run switch. 2.2 answers 503 while the reference is not loaded. 2.3 decodes the file (UTF-8, else Windows-1252), takes line and day from the content and answers 200 (or 400); the files are paced, one every 3 s. The key of the http in node is generated there after the import.`,
    [
      { ...rawStep('in', {
        type: 'http in', name: ENDPOINT, endpoint: ENDPOINT, method: 'post',
        upload: false, access: 'key', key: '', users: '', powerMode: false
      }), dy: -40 },
      { ...linkInStep('TRIGGER'), stack: true, dy: 40 },
      fn('settings', 'SETTINGS (edit here)', 'm0-settings.js',
        ['next', 'REFRESH']),
      fn('ready', 'Check reference', 't0-check-ready.js',
        ['next', 'ANSWER'], MIRA),
      fn('readFile', 'Read the file', 'm1-read-file.js',
        ['next', 'ANSWER']),
      { t: 'delay', key: 'filePace', name: 'One file per 3 s', seconds: 3 },
      end('FILE')
    ]);
  lane(r++, 'REFERENCE',
    'one message per reference file type: the folder is listed, the newest .csv is read and parsed, then the lookup node of the type stores it in flow context. The tab is ready when all five came in without a failure.',
    [
      linkInStep('REFRESH'),
      fn('refList', 'Start refresh', 'm0-ref-list.js', ['next']),
      split('refSplit'),
      fn('refFolder', 'Set reference folder', 'm0-ref-folder.js', ['next']),
      listNode('refList2'),
      fn('refPick', 'Pick the file', 'b3-pick-file.js', ['next', 'REF DONE']),
      readStep('refRead', 'Read reference file'),
      csvNode('refCsv'),
      fn('refRoute', 'Route by type', 'm0-ref-route.js',
        ['LK MACHINES', 'LK TARGETS', 'LK FORMATS', 'LK SCOPE', 'LK NAMES'],
        {}, true)
    ]);
  const lookups = [
    ['LK MACHINES', 'Machine Names', 'b5-machine-lookup.js',
      ['next', 'REF DONE']],
    ['LK TARGETS', 'Glidepaths', 'b5-target-lookup.js', ['next', 'REF DONE']],
    ['LK FORMATS', 'Format List', 'b5-format-lookup.js', ['next']],
    ['LK SCOPE', 'report scope', 'b5-scope-lookup.js', ['next', 'REF DONE']],
    ['LK NAMES', 'English names', 'm0-translation-lookup.js',
      ['next', 'REF DONE']]
  ];
  lookups.forEach(([link, name, file, outs], i) => {
    lane(r++, `LOOKUP: ${name}`,
      `stores the ${name} lookup.`,
      [linkInStep(link), fn(`lookup${i}`, `Build ${name} lookup`, file, outs),
        end('REF DONE')]);
  });
  lane(r++, 'REFERENCE DONE',
    'counts the five types of the refresh; a failure is logged and the previous lookups stay in use.',
    [linkInStep('REF DONE'),
      fn('refDone', 'Count lookups', 't0-ref-done.js', ['LOG'], MIRA)]);
  lane(r++, 'FILE',
    'one file of one line and day. It goes to the lake as the source file <root>/pbi_report/source/<type>/site=Mira/<YYYY-MM>/<type>_<day>_<line>.csv (not in dry run; a resend replaces it), then to the lane of its type.',
    [
      linkInStep('FILE'),
      fn('route', 'Route the file', 'm2-route-file.js',
        ['WRITE', 'RATES', 'PLAN', 'FETCH'], {}, true)
    ]);
  lane(r++, 'WRITE SOURCE FILE',
    'the day file of one line, as Mira wrote it (cleaned as the history source files, SiteName first).',
    [
      linkInStep('WRITE'),
      writeStep('write', 'Source file to data lake')
    ]);
  lane(r++, 'RUN RATES',
    'one Run Rate row per shift day, line, shift and part (hours with good parts).',
    [
      linkInStep('RATES'),
      fn('rates', 'Build run rates', 'm5-run-rates.js', ['FACT', 'ANSWER'])
    ]);
  lane(r++, 'PLAN',
    'the Plan rows and the Time Utilisation row of the line and day. The loss file of the same line and day is then built again, because its Volume Total is this capacity.',
    [
      linkInStep('PLAN'),
      fn('plan', 'Build plan and time', 'm3-plan-time.js', ['FACT', 'FETCH'])
    ]);
  lane(r++, 'FETCH',
    'reads the other file of the line and day from the lake (losses need the plan, plan rebuilds the losses): the folder is listed first, because the read node sends nothing for a missing file.',
    [
      linkInStep('FETCH'),
      listNode('fetchList'),
      fn('find', 'Find the file', 'm6-find-file.js', ['next', 'LOSSES']),
      readStep('fetchRead', 'Read the file'),
      end('LOSSES')
    ]);
  lane(r++, 'LOSSES',
    'the Loss rows of the line and day: loss names in English (English names file), sub groups to the EU names, rows not scheduled, without minutes or with Batch ID np are left out.',
    [
      linkInStep('LOSSES'),
      fn('loss', 'Build losses', 'm4-loss-rows.js', ['FACT', 'ANSWER'])
    ]);
  lane(r++, 'ANSWER',
    'every answer and every log line arrives here: only a request is answered.',
    [
      linkInStep('ANSWER'),
      fn('answer', 'Send answer', 't6-answer.js', ['next', 'LOG'], MIRA),
      rawStep('out', {
        type: 'http response', name: 'Answer Power Automate',
        statusCode: '', headers: {}
      })
    ]);
  r = factLane(b, r, FLOW_ID);
  lane(r++, 'REQUEST ERRORS',
    'an error in a node of the request or file lanes is answered with 500 (a request) or logged.',
    [
      rawStep('catchReq', {
        type: 'catch', name: 'Catch request errors', scope: null,
        uncaught: false
      }),
      end('ANSWER')
    ]);
  addLogLanes(b, r, FLOW_ID);

  const inScope = [
    'settings', 'ready', 'readFile', 'route', 'rates', 'plan', 'find', 'loss'
  ].map((k) => id(k));
  b.nodes.find((n) => n.id === id('catchReq')).scope = inScope;

  b.nodes.unshift({
    id: b.TAB, type: 'tab', label: 'Mira live',
    disabled: false, allowCycles: false,
    info: 'Power Automate sends the Mira day files (plan, line losses, run rates); the tab writes each as a source file and builds its EU_OEE_Fact rows. Needs the Config tab and the tab EU OEE Fact write. Generate the key on the http in node and set DRY_RUN in 2.1 SETTINGS.'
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
