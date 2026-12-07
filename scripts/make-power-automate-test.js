// Make a safe test copy of an exported Power Automate package (.zip).
// New name and ids, HTTP calls replaced by Compose (nothing is sent), first
// scheduled run in 2060 (run it by hand with Test).
// node scripts/make-power-automate-test.js <export.zip> <new out folder>
import assert from 'node:assert';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import { crc32 } from 'node:zlib';
import { readZip } from './lib-office.js';

const PREFIX = 'TEST copy - ';
const FIRST_RUN = '2060-01-01T00:00:00.000Z';
// Any connector call that is not a read stops the build.
const READ_ONLY = /^(Get|List)/;
const SENDS = ['Http', 'ApiConnection', 'ApiConnectionWebhook', 'Workflow'];

// Stored (uncompressed) zip: enough for a package of a few kB.
function writeZip(path, files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6);
    head.writeUInt16LE(0x21, 12);
    head.writeUInt32LE(crc32(data), 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nameBuf.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    head.copy(entry, 6, 4, 30);
    entry.writeUInt32LE(offset, 42);
    parts.push(head, nameBuf, data);
    central.push(entry, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  writeFileSync(path, Buffer.concat([...parts, dir, end]));
}

// Walk every action, also inside If, Foreach, Scope and Switch.
function disarm(node, removed) {
  if (!node || typeof node !== 'object') {
    return;
  }
  for (const [name, action] of Object.entries(node.actions || {})) {
    if (SENDS.includes(action.type)) {
      node.actions[name] = {
        runAfter: action.runAfter,
        type: 'Compose',
        inputs: action.inputs.body ?? 'removed in test copy',
      };
      removed.push(name);
      continue;
    }
    const op = action.inputs?.host?.operationId;
    if (op && !READ_ONLY.test(op)) {
      throw new Error(`${name}: connector operation ${op} may write`);
    }
    disarm(action, removed);
    disarm(action.else, removed);
    disarm(action.default, removed);
    Object.values(action.cases || {}).forEach((c) => disarm(c, removed));
  }
}

const [source, outDir] = process.argv.slice(2);
if (!source || !outDir) {
  console.error('Usage: <export.zip> <new out folder>');
  process.exit(1);
}
const outPath = join(outDir, `TEST_${basename(source)}`);
if (existsSync(outPath)) {
  throw new Error(`Exists already: ${outPath}`);
}

const zip = readZip(source);
const json = (name) => JSON.parse(zip.read(name).toString('utf8'));
const manifest = json('manifest.json');
const index = json('Microsoft.Flow/flows/manifest.json');
assert.equal(index.flowAssets.assetPaths.length, 1, 'one flow per package');
const oldAsset = index.flowAssets.assetPaths[0];
const newAsset = randomUUID();
const newFlow = randomUUID();
const folder = `Microsoft.Flow/flows/${oldAsset}/`;

const def = json(`${folder}definition.json`);
const title = PREFIX + def.properties.displayName;
def.name = newFlow;
def.id = `/providers/Microsoft.Flow/flows/${newFlow}`;
def.properties.displayName = title;
const removed = [];
disarm(def.properties.definition, removed);
for (const trigger of Object.values(def.properties.definition.triggers)) {
  assert.equal(trigger.type, 'Recurrence', 'only timer triggers handled');
  trigger.recurrence.startTime = FIRST_RUN;
  delete trigger.evaluatedRecurrence;
}

const flow = manifest.resources[oldAsset];
delete manifest.resources[oldAsset];
flow.suggestedCreationType = 'New';
flow.details.displayName = title;
manifest.resources = { [newAsset]: flow, ...manifest.resources };
manifest.details.displayName = PREFIX + manifest.details.displayName;
manifest.details.packageTelemetryId = randomUUID();
index.flowAssets.assetPaths = [newAsset];

const changed = {
  'manifest.json': manifest,
  'Microsoft.Flow/flows/manifest.json': index,
  [`${folder}definition.json`]: def,
};
const rename = (name) => name.replace(oldAsset, newAsset);
const files = zip.names.map((name) => [
  rename(name),
  changed[name]
    ? Buffer.from(JSON.stringify(changed[name]), 'utf8')
    : zip.read(name),
]);
mkdirSync(outDir, { recursive: true });
writeZip(outPath, files);

// Self-check on the written file.
const out = readZip(outPath);
assert.deepEqual(out.names, zip.names.map(rename));
const text = out.names.map((n) => out.read(n).toString('utf8')).join('\n');
assert(!text.includes(oldAsset), 'old asset id left');
assert(!/"type":"Http"|"queries":/.test(text), 'an HTTP call is left');
const shape = (name) => Object.keys(json(name)).join();
for (const name of zip.names) {
  const copy = JSON.parse(out.read(rename(name)).toString('utf8'));
  assert.equal(Object.keys(copy).join(), shape(name), name);
}
console.log(`${outPath}\nflow: ${title}\nreplaced: ${removed.join(', ')}`);
