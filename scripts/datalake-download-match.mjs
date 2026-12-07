// Downloads, 12 at a time, the files under the given lake folders (recursive)
// whose path matches a regex. Read only on the lake.
// Usage: node scripts/datalake-download-match.mjs <out dir> <regex> <folder/>...
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { getToken } from './lib-ih.js';
import { listObjects, downloadOne } from './lib-datalake.js';

const [out, pattern, ...folders] = process.argv.slice(2);
if (!folders.length) {
  console.error('usage: <out dir> <regex> <folder/>...');
  process.exit(2);
}
const match = new RegExp(pattern);
const { token } = await getToken();
const want = [];
async function walk(folder) {
  let next;
  do {
    const r = await listObjects(token, folder, next);
    if (!r.body?.objects) {
      throw new Error(`list failed: ${folder}`);
    }
    for (const f of r.body.objects.files || []) {
      const path = f.key.replace(/^data\/ten=[^/]+\//, '');
      if (!path.endsWith('/') && match.test(path)) {
        want.push(path);
      }
    }
    for (const d of r.body.objects.folders || []) {
      const key = String(d.key || d.path || d).replace(/^data\/ten=[^/]+\//, '');
      await walk(key.endsWith('/') ? key : key + '/');
    }
    next = r.body.isTruncated ? r.body.nextToken : null;
  } while (next);
}
for (const folder of folders) {
  await walk(folder);
}
let at = 0;
let failed = 0;
await Promise.all(Array.from({ length: 12 }, async () => {
  while (at < want.length) {
    const path = want[at++];
    const back = await downloadOne(token, path);
    if (!back.ok) {
      failed++;
      console.log('FAILED', path, back.why);
      continue;
    }
    mkdirSync(dirname(`${out}/${path}`), { recursive: true });
    writeFileSync(`${out}/${path}`, back.bytes);
  }
}));
console.log(`${want.length} file(s), failed ${failed}`);
process.exit(failed ? 1 : 0);
