# Compare the SIH extract (scripts/sih-extract.js) with the live EU_OEE_Fact
# rows of the lake, per line and production day.
# Usage: python scripts/sih-compare.py [extract dir]   (default samples/sih-extract/)
# Output: compare/long.csv (site, line, day, row type, measure, SIH, live,
# difference, status), compare/names.json, compare/timezone.json,
# compare/summary.json. Read only, no calls.
import csv
import glob
import json
import os
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import polars as pl

import sys
# Optional argument: the extract folder (default samples/sih-extract).
ROOT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
    os.path.dirname(__file__), '..', 'samples', 'sih-extract')
OUT = os.path.join(ROOT, 'compare')
os.makedirs(OUT, exist_ok=True)
SITE_TZ = {
    'Hull': 'Europe/London', 'Nottingham': 'Europe/London', 'Chartres': 'Europe/Paris',
    'Weinheim': 'Europe/Berlin', 'Mira': 'Europe/Rome', 'Tuzla': 'Europe/Istanbul',
}
DAY_START = {'Chartres': 5}
# SIH asset name -> live MachineName.
RENAME = {('Hull', 'B2 Line'): 'B2 Auto', ('Hull', 'B2 New'): 'B2 Auto'}
# Same tolerance for every measure: 1 % of the live value, at least 1 unit.
TOL = 0.01
PLANNED_ROOTS = ('Planned Downtime', 'Planned Maintenance')

setup = json.load(open(os.path.join(ROOT, 'setup.json'), encoding='utf-8'))
FROM, TO = setup['from'], setup['to']


def live_name(site, name):
    if (site, name) in RENAME:
        return RENAME[(site, name)]
    if site == 'Chartres':
        return name.replace('-', '')
    if site == 'Weinheim' and name.startswith('L'):
        return 'Line ' + name[1:]
    return name


def prod_day(iso, site, shift_hours=0):
    t = datetime.fromisoformat(iso.replace('Z', '+00:00')) + timedelta(hours=shift_hours)
    local = t.astimezone(ZoneInfo(SITE_TZ[site]))
    return (local - timedelta(hours=DAY_START.get(site, 6))).date().isoformat()


def ms_min(v):
    return (float(v) if v is not None else 0.0) / 60000


# ---------- SIH side ----------
KPIS = ['Good parts', 'Rejected parts', 'Total time', 'Operational time',
        'Used operational time', 'Downtime (duration)', 'Not scheduled time',
        'Theoretical output', 'Planned stops']


def sih_hours(line):
    # One dict per hour: time and the KPIs above.
    out = {}
    for f in glob.glob(os.path.join(ROOT, 'raw', 'kpi', line['id'], '*.json')):
        j = json.load(open(f, encoding='utf-8'))
        if j['status'] >= 400:
            continue
        res = {r['name']: r.get('groups') or [] for r in j['body'].get('results', [])}
        for i, g in enumerate(res.get('Good parts', [])):
            h = out.setdefault(g['time'], {'t': g['time']})
            for k in KPIS:
                grp = res.get(k, [])
                h[k] = (grp[i].get('value') if i < len(grp) else None) or 0
    return list(out.values())


def sih_tags(line):
    # hour -> {'PRODUCT': [...], 'SHIFT': [...]} for hours with operational time.
    tags = defaultdict(lambda: defaultdict(list))
    op = defaultdict(dict)
    for f in glob.glob(os.path.join(ROOT, 'raw', 'line', line['id'], 'tags_*.json')):
        for t in json.load(open(f, encoding='utf-8')):
            for h in t['hours']:
                if (h.get('op') or 0) > 0 or (h.get('good') or 0) > 0:
                    tags[h['t']][t['key']].append(t['value'])
                    op[h['t']][(t['key'], t['value'])] = h.get('op') or 0
    return tags, op


def sih_stops(line):
    out = []
    for f in glob.glob(os.path.join(ROOT, 'raw', 'line', line['id'], 'stops_*.json')):
        out += json.load(open(f, encoding='utf-8')).get('stops', [])
    return out


def products(line):
    f = os.path.join(ROOT, 'raw', 'line', line['id'], 'products.json')
    if not os.path.exists(f):
        return {}
    per = {'HOUR': 60, 'MINUTE': 1, 'SECOND': 1 / 60}
    return {p['name']: {'speedPerMin': (p.get('designSpeedValue') or 0) / per.get(p.get('designSpeedInterval'), 60),
                        'description': p.get('description') or ''}
            for p in json.load(open(f, encoding='utf-8')).get('products', [])}


def group_of(stop):
    path = (stop.get('reasonFullPath') or '').split(' / ')
    if stop.get('reason') == 'Unplanned Downtime' and len(path) == 1:
        return 'Not Logged'
    if path[0].startswith('PDT') or path[0] in PLANNED_ROOTS:
        return 'Planned Loss'
    return 'Unplanned Loss'


def sih_days(line, shift_hours=0):
    site = line['site']
    days = defaultdict(lambda: defaultdict(float))
    hours = sih_hours(line)
    tags, op = sih_tags(line)
    prod = products(line)
    for h in hours:
        d = prod_day(h['t'], site, shift_hours)
        if not (FROM <= d <= TO):
            continue
        x = days[d]
        x['Good parts'] += h['Good parts']
        x['Rejected parts'] += h['Rejected parts']
        for k in ['Total time', 'Operational time', 'Used operational time',
                  'Downtime (duration)', 'Not scheduled time', 'Planned stops']:
            x[k] += ms_min(h[k])
        x['Theoretical output'] += h['Theoretical output']
        if h['Good parts'] > 0:
            x['hours with parts'] += 1
        # Capacity: operational minutes of each product hour x design speed.
        for p in tags.get(h['t'], {}).get('PRODUCT', []):
            x['capacity'] += ms_min(op[h['t']].get(('PRODUCT', p), 0)) * prod.get(p, {}).get('speedPerMin', 0)
    if shift_hours:
        return days
    for s in sih_stops(line):
        d = prod_day(s['from'], site)
        if not (FROM <= d <= TO):
            continue
        x = days[d]
        m = ms_min(s.get('duration'))
        x['stops'] += 1
        x['stop min'] += m
        x['stop min ' + group_of(s)] += m
    return days


# ---------- live side ----------
def live_rows(site):
    files = sorted(glob.glob(os.path.join(ROOT, 'lake', site, '*.parquet')))
    frames = []
    for f in files:
        d = pl.read_parquet(f)
        d = d.with_columns(pl.col('Date').cast(pl.Date).cast(pl.Utf8).alias('Day'),
                           pl.lit('month' if len(os.path.basename(f)) == len('EU_OEE_Fact_2026-11.parquet') else 'day').alias('_file'))
        d = d.select([c for c in d.columns if c not in ('Time', 'Event Date', 'Date', 'loaded_at')])
        # Day and month files type time columns differently: text is enough here.
        d = d.with_columns([pl.col(c).cast(pl.Utf8) for c, t in d.schema.items() if isinstance(t, (pl.Datetime, pl.Date, pl.Time))])
        frames.append(d)
    if not frames:
        return pl.DataFrame()
    df = pl.concat(frames, how='diagonal_relaxed').filter((pl.col('Day') >= FROM) & (pl.col('Day') <= TO))
    # A line-day-type held by a day file wins over the month file.
    key = ['MachineName', 'Day', 'Record Type']
    has_day = df.filter(pl.col('_file') == 'day').select(key).unique().with_columns(pl.lit(True).alias('_hd'))
    df = df.join(has_day, on=key, how='left')
    return df.filter((pl.col('_file') == 'day') | pl.col('_hd').is_null())


def live_days(df):
    out = defaultdict(lambda: defaultdict(float))
    meas = {
        'Plan': ['Good Parts', 'Defect Parts', 'Total Time', 'Planned OpT', 'OEE Time', 'Capacity', 'Downtime Units'],
        'Time Utilisation': ['Total Time Total', 'Planned OPT Total', 'OEE Time Total'],
        'Run Rate': ['RR Hours', 'RR Good Parts', 'RR Capacity'],
    }
    for rt, cols in meas.items():
        g = df.filter(pl.col('Record Type') == rt).group_by(['MachineName', 'Day']).agg(
            [pl.col(c).cast(pl.Float64).sum().alias(c) for c in cols] + [pl.len().alias('rows')])
        for r in g.iter_rows(named=True):
            x = out[(r['MachineName'], r['Day'])]
            x[rt + ' rows'] = r['rows']
            for c in cols:
                x[rt + '|' + c] = r[c] or 0
    loss = df.filter(pl.col('Record Type') == 'Loss')
    g = loss.group_by(['MachineName', 'Day', 'OEELossLvl3Group']).agg(
        pl.col('Duration').cast(pl.Float64).sum().alias('m'), pl.len().alias('n'))
    for r in g.iter_rows(named=True):
        x = out[(r['MachineName'], r['Day'])]
        x['Loss|stops'] += r['n']
        x['Loss|stop min'] += r['m'] or 0
        x['Loss|stop min ' + str(r['OEELossLvl3Group'])] += r['m'] or 0
    return out


# ---------- compare ----------
PAIRS = [
    ('Plan', 'Good Parts', 'Good parts'),
    ('Plan', 'Defect Parts', 'Rejected parts'),
    ('Plan', 'Planned OpT', 'Operational time'),
    ('Plan', 'OEE Time', 'Used operational time'),
    ('Plan', 'Capacity', 'capacity'),
    ('Time Utilisation', 'Total Time Total', 'Total time minus not scheduled'),
    ('Time Utilisation', 'Planned OPT Total', 'Operational time'),
    ('Time Utilisation', 'OEE Time Total', 'Used operational time'),
    ('Run Rate', 'RR Hours', 'hours with parts'),
    ('Run Rate', 'RR Good Parts', 'Good parts'),
    ('Loss', 'stops', 'stops'),
    ('Loss', 'stop min', 'stop min'),
    ('Loss', 'stop min Planned Loss', 'stop min Planned Loss'),
    # Manual lines keep planned stops out of downtimeReasons: only this KPI.
    ('Loss', 'stop min Planned Loss', 'Planned stops'),
    ('Loss', 'stop min Unplanned Loss', 'stop min Unplanned Loss'),
    ('Loss', 'stop min Not Logged', 'stop min Not Logged'),
]


def status(s, l):
    if not s and not l:
        return 'both empty'
    if not l:
        return 'only SIH'
    if not s:
        return 'only live'
    d = abs(s - l)
    if d <= max(1, TOL * abs(l)):
        return 'match'
    if d <= 0.05 * abs(l):
        return 'close (5 %)'
    return 'differs'


rows = []
names = {}
tz = {}
cov = json.load(open(os.path.join(ROOT, 'coverage.json'), encoding='utf-8'))
with_data = {(x['site'], x['name']) for x in cov['lines'] if any(d.get('Good parts', 0) > 0 for d in x['days'].values())}
live_cache = {}
for line in setup['lines']:
    site, name = line['site'], line['name']
    if (site, name) not in with_data:
        continue
    if site not in live_cache:
        df = live_rows(site)
        live_cache[site] = (df, live_days(df) if df.height else {})
    df, ld = live_cache[site]
    lname = live_name(site, name)
    sd = sih_days(line)
    for day in sorted(set(sd) | {d for (m, d) in ld if m == lname}):
        s = sd.get(day, {})
        lv = ld.get((lname, day), {})
        if not any(s.values()) and not any(lv.values()):
            continue
        for rt, lcol, scol in PAIRS:
            sv = s.get('Total time', 0) - s.get('Not scheduled time', 0) if scol == 'Total time minus not scheduled' else s.get(scol, 0)
            lvv = lv.get(rt + '|' + lcol, 0)
            rows.append([site, name, lname, day, rt, lcol, scol, round(sv, 2), round(lvv, 2), round(sv - lvv, 2), status(sv, lvv)])
    # Names: shifts, products and reasons, SIH against live, whole window.
    tags, _ = sih_tags(line)
    sih_shift = sorted({v for t in tags.values() for v in t.get('SHIFT', [])})
    sih_prod = sorted({v for t in tags.values() for v in t.get('PRODUCT', [])})
    prod = products(line)
    stops = sih_stops(line)
    reasons = defaultdict(float)
    for st in stops:
        reasons[st.get('reasonFullPath') or '(none)'] += ms_min(st.get('duration'))
    mine = df.filter(pl.col('MachineName') == lname) if df.height else df
    live_shift = sorted(set(mine.filter(pl.col('Record Type') == 'Plan')['ShiftName'].drop_nulls().to_list())) if df.height else []
    live_prod = sorted(set(mine.filter(pl.col('Record Type') == 'Plan')['PartName'].drop_nulls().to_list())) if df.height else []
    live_reason = defaultdict(float)
    if df.height:
        for r in mine.filter(pl.col('Record Type') == 'Loss').group_by(['OEELossLvl3Group', 'OEELossLvl3SubGroup', 'OEELossLvl3Desc']).agg(pl.col('Duration').cast(pl.Float64).sum()).iter_rows():
            live_reason[' / '.join(str(x) for x in r[:3])] += r[3] or 0
    names[site + '|' + name] = {
        'site': site, 'line': name, 'live': lname,
        'sihShifts': sih_shift, 'liveShifts': live_shift,
        'sihProducts': [{'name': p, 'description': prod.get(p, {}).get('description', '')[:120]} for p in sih_prod],
        'liveProducts': live_prod,
        'sihReasons': sorted(reasons.items(), key=lambda x: -x[1])[:25],
        'liveReasons': sorted(live_reason.items(), key=lambda x: -x[1])[:25],
        'sihStops': len(stops),
    }
    # Time zone test: SIH day totals with the hours moved -1 h and +1 h.
    if lname in {m for (m, d) in ld}:
        res = {}
        for sh in (-1, 0, 1):
            sdd = sd if sh == 0 else sih_days(line, sh)
            ok = n = 0
            for (m, d), lv in ld.items():
                if m != lname or not lv.get('Plan|Good Parts'):
                    continue
                n += 1
                if status(sdd.get(d, {}).get('Good parts', 0), lv['Plan|Good Parts']) == 'match':
                    ok += 1
            res[str(sh)] = [ok, n]
        tz[site + '|' + name] = res
    print(site, name, '->', lname, 'days', len(sd), 'tz', tz.get(site + '|' + name))

with open(os.path.join(OUT, 'long.csv'), 'w', newline='', encoding='utf-8') as f:
    w = csv.writer(f)
    w.writerow(['site', 'line', 'live line', 'day', 'row type', 'live column', 'SIH value from', 'SIH', 'live', 'difference', 'status'])
    w.writerows(rows)
json.dump(names, open(os.path.join(OUT, 'names.json'), 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
json.dump(tz, open(os.path.join(OUT, 'timezone.json'), 'w', encoding='utf-8'), indent=1)
print('rows', len(rows))
