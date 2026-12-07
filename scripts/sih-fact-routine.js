// Daily routine: SIH -> candidate EU_OEE_Fact in the data lake.
// Runs on this PC (Windows task, scripts/sih-fact-routine-task.ps1): daily
// at 13:00 PC time, at most one successful run per day.
//   1. sih-extract.js setup, coverage, extract, lake  (read only, new folder)
//   2. sih-manual-inputs.js                            (read only)
//   3. sih-compare.py, sih-fact-build.py, sih-fact-check.py (local)
//   4. upload the written files to eu_report/candidate/sih (replace)
// Window: the last DAYS_BACK production days up to yesterday, because fed
// lines get their shift entries weeks after the shift.
// Usage: node scripts/sih-fact-routine.js [force] [upload=no]
//          [from=YYYY-MM-DD] [to=YYYY-MM-DD] [python=<path>]
// Log: logs/sih-fact-routine.log. Doc: docs/sih-fact-candidate.md.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DAYS_BACK = 30;
const LAKE_ROOT = 'eu_report/candidate/sih';
const MIRROR = 'parquet/sih_fact/candidate-sih';
const CONC = 8;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const args = Object.fromEntries(argv.filter((a) => a.includes('=')).map((a) => a.split('=')));
const force = argv.includes('force');
const python = args.python || process.env.SIH_PYTHON || 'python';
mkdirSync(resolve(root, 'logs'), { recursive: true });
const logFile = resolve(root, 'logs', 'sih-fact-routine.log');
const stateFile = resolve(root, 'logs', 'sih-fact-routine.last-success');

function log(text) {
  const line = `${new Date().toISOString()} ${text}`;
  console.log(line);
  appendFileSync(logFile, line + '\n');
}

function isoDay(d) {
  return d.toISOString().slice(0, 10);
}

const today = isoDay(new Date());
if (!force && existsSync(stateFile) && readFileSync(stateFile, 'utf8').trim() === today) {
  log('already done today, nothing to do (use force to run again)');
  process.exit(0);
}
const to = args.to || isoDay(new Date(Date.now() - 864e5));
const from = args.from || isoDay(new Date(Date.parse(to) - (DAYS_BACK - 1) * 864e5));
const runDir = `samples/sih-daily/${today}_${Date.now()}`;
log(`start window ${from}..${to} folder ${runDir}`);

function step(name, cmd, cmdArgs) {
  const t0 = Date.now();
  const r = spawnSync(cmd, cmdArgs, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, PYTHONIOENCODING: 'utf8' },
    maxBuffer: 64 * 1024 * 1024
  });
  const out = `${r.stdout || ''}${r.stderr || ''}`.trim().split(/\r?\n/);
  const tail = out.slice(-6).join(' | ');
  const secs = Math.round((Date.now() - t0) / 1000);
  if (r.status !== 0) {
    log(`FAILED ${name} (${secs} s, exit ${r.status}): ${tail}`);
    process.exit(1);
  }
  log(`ok ${name} (${secs} s): ${tail.slice(0, 300)}`);
}

const win = [`from=${from}`, `to=${to}`, `out=${runDir}`, `conc=${CONC}`];
step('extract setup', 'node', ['scripts/sih-extract.js', 'setup', ...win]);
step('extract coverage', 'node', ['scripts/sih-extract.js', 'coverage', ...win]);
step('extract lines', 'node', ['scripts/sih-extract.js', 'extract', ...win]);
step('extract lake', 'node', ['scripts/sih-extract.js', 'lake', ...win]);
step('manual inputs', 'node', ['scripts/sih-manual-inputs.js', `dir=${runDir}`, `from=${from}`, `to=${to}`]);
step('hourly comments', 'node', ['scripts/sih-hourly-comments.js', `dir=${runDir}`, `from=${from}`]);
step('compare', python, ['scripts/sih-compare.py', runDir]);
step('build', python, ['scripts/sih-fact-build.py', runDir, MIRROR, `from=${from}`, `to=${to}`]);
step('check', python, ['scripts/sih-fact-check.py', runDir, MIRROR]);
if (args.upload === 'no') {
  log('upload skipped (upload=no)');
} else {
  step('upload', 'node', [
    'scripts/datalake-upload-tree.js', MIRROR, LAKE_ROOT, '--overwrite',
    '--only', `${MIRROR}/written.txt`
  ]);
  writeFileSync(stateFile, today);
}
log('done');
