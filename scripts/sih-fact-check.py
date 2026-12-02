# Checks the candidate SIH fact files of one build and writes the two
# helper tables for Tableau.
#  1. Schema: every file has the 65 columns and types of a live fact day file.
#  2. Sums: per line and day, Good Parts / Planned OpT / OEE Time of the Plan
#     rows equal the SIH day values of compare/long.csv (sih-compare.py).
#  3. Writes <out root>/SIH_vs_Live_Day/SIH_vs_Live_Day_<day>.parquet (one row
#     per line, day and measure: SIH, live, status) and
#     <out root>/SIH_Line_Quality/SIH_Line_Quality.csv (one row per line).
# Usage: python scripts/sih-fact-check.py <extract dir> <out root>
# Exit code 1 when a check fails (the routine then does not upload).
import csv
import glob
import json
import os
import sys
from collections import defaultdict

import polars as pl
import pyarrow.parquet as pq

sys.path.insert(0, os.path.dirname(__file__))
import lib_sih_raw as raw  # noqa: E402

root, out_root = sys.argv[1], sys.argv[2]
MEASURES = ['Good Parts', 'Planned OpT', 'OEE Time', 'Defect Parts']
# A line counts as strong from the first day after which SIH has a value on
# at least this share of the days where live has parts.
STRONG_COVERAGE = 0.8
failed = []

# ---------- 1. schema ----------
# Reference: a day file written by the VFC fact tab (what Tableau reads).
live_files = sorted(glob.glob(os.path.join(root, 'lake', '*', 'EU_OEE_Fact_*_plan_provideam.parquet')))
# pyarrow reads the parquet types as written (polars may drop the UTC flag).
ref = {f.name: str(f.type) for f in pq.read_schema(live_files[-1])} if live_files else None
files = sorted(glob.glob(os.path.join(out_root, 'EU_OEE_Fact', 'site=*', '*.parquet')))
for f in files:
    sch = {x.name: str(x.type) for x in pq.read_schema(f)}
    if ref is not None and sch != ref:
        diff = [c for c in ref if sch.get(c) != ref[c]]
        failed.append(f'schema {os.path.basename(f)}: {diff[:5]}')
print('schema checked', len(files), 'files against', live_files[-1] if live_files else 'nothing')

# ---------- 2. sums against compare ----------
long = defaultdict(dict)
for r in csv.DictReader(open(os.path.join(root, 'compare', 'long.csv'), encoding='utf-8')):
    # B2 New is not written (B2 Line holds B2 Auto).
    if r['row type'] == 'Plan' and (r['site'], r['line']) != ('Hull', 'B2 New'):
        long[(r['site'], r['live line'], r['day'])][r['live column']] = r
plan = [f for f in files if '_plan_' in f]
built = defaultdict(dict)
if plan:
    d = pl.concat([pl.read_parquet(f) for f in plan])
    g = d.group_by(['SiteName', 'MachineName', 'Date']).agg(
        [pl.col(m).cast(pl.Float64).sum() for m in MEASURES])
    for r in g.iter_rows(named=True):
        built[(r['SiteName'], r['MachineName'], r['Date'].isoformat())] = r
bad = 0
for key, r in built.items():
    c = long.get(key)
    if not c:
        continue
    for m in ('Good Parts', 'Planned OpT', 'OEE Time'):
        s = float(c[m]['SIH']) if m in c else None
        if s is not None and abs(s - r[m]) > max(1, 0.001 * abs(s)):
            bad += 1
            if bad <= 10:
                failed.append(f'sum {key} {m}: fact {r[m]:.1f} vs compare {s:.1f}')
print('sums checked', len(built), 'line-days, differences', bad)

# ---------- 3. helper tables ----------
os.makedirs(os.path.join(out_root, 'SIH_vs_Live_Day'), exist_ok=True)
rows = []
for r in csv.DictReader(open(os.path.join(root, 'compare', 'long.csv'), encoding='utf-8')):
    if r['row type'] == 'Plan' and r['live column'] in MEASURES:
        rows.append({
            'SiteName': r['site'], 'SIH Asset': r['line'], 'MachineName': r['live line'],
            'Date': r['day'], 'Measure': r['live column'],
            'SIH': float(r['SIH'] or 0), 'Live': float(r['live'] or 0),
            'Difference': float(r['difference'] or 0), 'Status': r['status'],
        })
written = []
by_day = defaultdict(list)
for r in rows:
    by_day[r['Date']].append(r)
for day, rs in sorted(by_day.items()):
    df = pl.DataFrame(rs).with_columns(pl.col('Date').str.to_date())
    name = f'SIH_vs_Live_Day_{day}.parquet'
    df.write_parquet(os.path.join(out_root, 'SIH_vs_Live_Day', name))
    written.append(f'SIH_vs_Live_Day/{name}')

# Line quality: class of the shift entries (from manual/), match shares and
# the strong-from day.
entries = {}
for f in glob.glob(os.path.join(root, 'manual', '*.json')):
    entries[os.path.basename(f)[:-5]] = json.load(open(f, encoding='utf-8'))['entries']
setup = json.load(open(os.path.join(root, 'setup.json'), encoding='utf-8'))
# Lines with rows in any fact file of the local copy (all runs so far).
in_fact = set()
for f in glob.glob(os.path.join(out_root, 'EU_OEE_Fact', 'site=*', '*_tu_sih.parquet')):
    for r in pl.read_parquet(f, columns=['SiteName', 'MachineName']).unique().iter_rows():
        in_fact.add(r)
q = []
per_line = defaultdict(list)
# Match shares over every day built so far (the local copy keeps all runs).
all_days = glob.glob(os.path.join(out_root, 'SIH_vs_Live_Day', '*.parquet'))
history = pl.concat([pl.read_parquet(f) for f in all_days]).with_columns(
    pl.col('Date').cast(pl.Utf8)).to_dicts() if all_days else []
for r in history:
    per_line[(r['SiteName'], r['SIH Asset'])].append(r)
for l in setup['lines']:
    site, name = l['site'], l['name']
    if site == 'Mira':
        continue
    rs = per_line.get((site, name), [])
    stat = {}
    for m in ('Good Parts', 'OEE Time', 'Planned OpT'):
        both = [r for r in rs if r['Measure'] == m and r['Status'] in ('match', 'close (5 %)', 'differs')]
        ok = sum(r['Status'] == 'match' for r in both)
        stat[m] = (round(100 * ok / len(both)) if both else None, len(both))
    gp = sorted((r for r in rs if r['Measure'] == 'Good Parts'), key=lambda r: r['Date'])
    live_days = [r for r in gp if r['Live'] > 0]
    strong = None
    for i, r in enumerate(live_days):
        rest = live_days[i:]
        if rest and sum(x['SIH'] > 0 for x in rest) >= STRONG_COVERAGE * len(rest):
            strong = r['Date']
            break
    key = f'{site}-{name}'.replace(' ', '_')
    es = [e for e in entries.get(key, []) if (e.get('good') or 0) > 0]
    late = sum(1 for e in es if (raw.parse(e['createdAt']) - raw.parse(e['endTime'])).total_seconds() > 48 * 3600)
    if not l.get('configured'):
        cls = 'not configured'
    elif l['config'].get('good') == 'CONNECTED':
        cls = 'connected'
    elif not es:
        cls = 'manual, no entries'
    elif len(es) <= 3:
        cls = 'manual, test-like'
    elif late >= 0.7 * len(es):
        cls = 'manual, fed by a script'
    elif late <= 0.2 * len(es):
        cls = 'manual, typed'
    else:
        cls = 'manual, typed and fed'
    q.append({
        'SiteName': site, 'SIH Asset': name, 'MachineName': raw.live_name(site, name),
        'Class': cls, 'Entries': len(es), 'Entries created over 48 h late': late,
        'Days compared': stat['Good Parts'][1],
        'Good Parts match %': stat['Good Parts'][0],
        'OEE Time match %': stat['OEE Time'][0],
        'Planned OpT match %': stat['Planned OpT'][0],
        'Strong From': strong,
        'Written to fact': (site, name) != ('Hull', 'B2 New')
        and (site, raw.live_name(site, name)) in in_fact,
    })
os.makedirs(os.path.join(out_root, 'SIH_Line_Quality'), exist_ok=True)
pl.DataFrame(q).write_csv(os.path.join(out_root, 'SIH_Line_Quality', 'SIH_Line_Quality.csv'))
written.append('SIH_Line_Quality/SIH_Line_Quality.csv')
with open(os.path.join(out_root, 'written.txt'), 'a', encoding='utf-8') as f:
    f.write('\n'.join(written) + '\n')
print('helper files', len(written))

if failed:
    print('FAILED')
    for x in failed:
        print(' ', x)
    sys.exit(1)
print('PASS')
