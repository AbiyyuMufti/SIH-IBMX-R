// Read-only parallel copy of lake folders. Usage: <repo> <out> <prefix...>
// Writes <out>/_list.json (path, size) and skips files already of that size.
import { mkdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [repo, out, ...prefixes] = process.argv.slice(2);
const lib = (f) => import(pathToFileURL(resolve(repo, 'scripts', f)));
process.chdir(repo);
const { getToken } = await lib('lib-ih.js');
const { listObjects, downloadOne } = await lib('lib-datalake.js');
const PREFIX = /^data\/ten=[^/]+\//;
let { token } = await getToken();
let born = Date.now();

async function collect(folder, all) {
  let next;
  do {
    const r = await listObjects(token, folder, next);
    if (r.status !== 200) {
      throw new Error(`list ${folder}: HTTP ${r.status}`);
    }
    const o = r.body.objects || {};
    for (const f of o.files || []) {
      if (!String(f.key).endsWith('/')) {
        all.push({ path: f.key.replace(PREFIX, ''), size: Number(f.contentSize),
          modified: f.lastModified });
      }
    }
    for (const d of o.folders || []) {
      const key = String(d.key || d.path || d).replace(PREFIX, '');
      await collect(key.endsWith('/') ? key : key + '/', all);
    }
    next = r.body.isTruncated ? r.body.nextToken : null;
  } while (next);
}

const files = [];
for (const p of prefixes) {
  await collect(p, files);
}
mkdirSync(out, { recursive: true });
writeFileSync(resolve(out, '_list.json'), JSON.stringify(files));
console.log(`listed ${files.length}`);
const todo = files.filter((f) => {
  const local = resolve(out, f.path);
  return !(existsSync(local) && statSync(local).size === f.size);
});
console.log(`to download ${todo.length}`);
const failed = [];
let done = 0;
async function worker() {
  for (let f = todo.shift(); f; f = todo.shift()) {
    if (Date.now() - born > 20 * 60000) {
      born = Date.now();
      token = (await getToken()).token;
    }
    let why = '';
    for (let i = 0; i < 4; i += 1) {
      try {
        const back = await downloadOne(token, f.path);
        if (back.ok) {
          const local = resolve(out, f.path);
          mkdirSync(dirname(local), { recursive: true });
          writeFileSync(local, back.bytes);
          why = '';
          break;
        }
        why = back.why;
      } catch (e) {
        why = e.message;
      }
      await new Promise((r) => setTimeout(r, 3000 * (i + 1)));
    }
    if (why) {
      failed.push(`${f.path} ${why}`);
    }
    done += 1;
    if (done % 200 === 0) {
      console.log(`done ${done}`);
    }
  }
}
await Promise.all(Array.from({ length: 12 }, worker));
console.log(`finished ${done}, failed ${failed.length}`);
failed.slice(0, 20).forEach((f) => console.log(f));
process.exit(failed.length ? 1 : 0);
