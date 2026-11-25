// Parallel upload of a local folder to the same relative paths under a lake
// folder. WRITES to the data lake and replaces existing objects.
// Usage: node scripts/datalake-upload-fast.mjs <local dir> <lake root> [log...]
// A "replaced <path>" or "ok <path>" line in a given log skips that file.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { getToken } from './lib-ih.js';
import { signedUrl, callSigned } from './lib-datalake.js';

const [source, root, ...logs] = process.argv.slice(2);
const WORKERS = 12;
const TRIES = 5;

function filesOf(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory()
      ? filesOf(full)
      : [relative(source, full).split(sep).join('/')];
  });
}

const sent = new Set();
for (const log of logs.filter((f) => existsSync(f))) {
  for (const m of readFileSync(log, 'utf8').matchAll(/^(?:replaced|ok) (.+) \d+\r?$/gm)) {
    sent.add(m[1]);
  }
}
const todo = filesOf(source).filter((rel) => !sent.has(`${root}/${rel}`));
console.log(`to upload ${todo.length}, already sent ${sent.size}`);

let { token } = await getToken();
let born = Date.now();
let done = 0;
const failed = [];

async function send(rel) {
  const lakePath = `${root}/${rel}`;
  const bytes = readFileSync(join(source, rel));
  let why = '';
  for (let i = 0; i < TRIES; i += 1) {
    try {
      const r = await signedUrl(token, 'upload', lakePath);
      const put = r.url ? await callSigned('PUT', r.url, bytes) : null;
      if (put && put.res.ok) {
        console.log('replaced', lakePath, bytes.length);
        return;
      }
      why = `${r.status} ${put ? put.res.status : ''}`;
    } catch (e) {
      why = e.message;
    }
    await new Promise((ok) => setTimeout(ok, 3000 * (i + 1)));
  }
  failed.push(lakePath);
  console.log('FAILED', lakePath, why);
}

async function worker() {
  for (let rel = todo.shift(); rel; rel = todo.shift()) {
    if (Date.now() - born > 20 * 60000) {
      born = Date.now();
      token = (await getToken()).token;
    }
    await send(rel);
    done += 1;
  }
}

await Promise.all(Array.from({ length: WORKERS }, worker));
console.log(`uploaded ${done - failed.length}, failed ${failed.length}`);
process.exit(failed.length ? 1 : 0);
