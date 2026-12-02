// Lists the files under one or more lake folders (read only).
// Usage: node scripts/lake-ls.mjs eu_report/reference/glidepaths/site=Mira/ [more folders]
import { getToken } from './lib-ih.js';
import { listObjects } from './lib-datalake.js';

const { token } = await getToken();
for (const path of process.argv.slice(2)) {
  const found = await listObjects(token, path);
  const files = (found.body.objects && found.body.objects.files) || [];
  const folders = (found.body.objects && found.body.objects.folders) || [];
  console.log(`${path}: ${files.length} files, ${folders.length} folders (HTTP ${found.status})`);
  folders.slice(0, 20).forEach((f) => console.log(`  [dir] ${f.key ?? JSON.stringify(f)}`));
  files.slice(0, 20).forEach((f) => console.log(`  ${f.key}`));
}
