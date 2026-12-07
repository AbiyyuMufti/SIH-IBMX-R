// The English names of the Mira loss reasons and machine parts as one CSV
// for the lake (the VFC tab Mira live cannot read the xlsx). Same rows as
// scripts/mira-convert.js reads: sheets "1 Reasons" (col 1 -> 3) and
// "2 Machine parts" (col 1 -> 2), rows whose first cell ends in "line(s)".
// Usage: node scripts/mira-translation-csv.js <new out folder>
//          [translation=prompt-response/mira-translation-review.xlsx]
// Writes <out>/reference/localisation/site=Mira/mira-translation.csv only.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readXlsx } from './lib-office.js';

const OUT = process.argv[2];
const arg = process.argv.find((a) => a.startsWith('translation='));
const FILE = arg ? arg.slice(12) : 'prompt-response/mira-translation-review.xlsx';
if (!OUT || existsSync(OUT)) {
  console.error('give a new out folder');
  process.exit(1);
}
const wb = readXlsx(FILE);
const unent = (v) => String(v ?? '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
const pairs = (sheet, from, to, kind) => wb[sheet]
  .filter((r) => /lines?$/.test(String(r[0])))
  .map((r) => [kind, unent(r[from]), unent(r[to])]);
const rows = [
  ['Kind', 'Italian', 'English'],
  ...pairs('1 Reasons', 1, 3, 'reason'),
  ...pairs('2 Machine parts', 1, 2, 'part'),
];
const cell = (c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
const dir = join(OUT, 'reference', 'localisation', 'site=Mira');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'mira-translation.csv'), `${rows.map((r) => r.map(cell).join(',')).join('\n')}\n`);
const count = (k) => rows.filter((r) => r[0] === k).length;
console.log(`reasons ${count('reason')}, parts ${count('part')} -> ${dir}`);
