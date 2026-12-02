# Builds the site deck: per site which lines exist in SIH, how they get
# their data (connected, typed, fed by a script, test), per line which days
# hold data, and SIH against the live fact of the lake.
# Reads samples/sih-extract/ (setup.json, coverage.json, manual/, compare/,
# lake/). Writes samples/slides/sih-sites.html. No calls.
import csv
import glob
import json
import os
import re
import statistics
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import polars as pl

HERE = os.path.dirname(__file__)
EXT = os.path.join(HERE, '..', 'samples', 'sih-extract')
OUT = os.path.join(HERE, '..', 'samples', 'slides', 'sih-sites.html')
SITES = ['Chartres', 'Hull', 'Nottingham', 'Weinheim', 'Tuzla']
SITE_TZ = {
    'Hull': 'Europe/London',
    'Nottingham': 'Europe/London',
    'Chartres': 'Europe/Paris',
    'Weinheim': 'Europe/Berlin',
    'Tuzla': 'Europe/Istanbul',
}
DAY_START = {'Chartres': 5}
RENAME = {('Hull', 'B2 Line'): 'B2 Auto', ('Hull', 'B2 New'): 'B2 Auto'}
# Entry rules (a prediction, the evidence is printed on the line page).
FED_LAG_HOURS = 48
TEST_MAX_GOOD = 100
TEST_ORDERS = {'0', '00', '000', '001', '1'}

setup = json.load(open(f'{EXT}/setup.json', encoding='utf-8'))
cover = json.load(open(f'{EXT}/coverage.json', encoding='utf-8'))
names = json.load(open(f'{EXT}/compare/names.json', encoding='utf-8'))
FROM, TO = setup['from'], setup['to']
d0 = datetime.fromisoformat(FROM)
DAYS = []
while d0.strftime('%Y-%m-%d') <= TO:
    DAYS.append(d0.strftime('%Y-%m-%d'))
    d0 += timedelta(days=1)
IDX = {d: i for i, d in enumerate(DAYS)}
cov = {(c['site'], c['name']): c['days'] for c in cover['lines']}


def live_name(site, name):
    if (site, name) in RENAME:
        return RENAME[(site, name)]
    if site == 'Chartres':
        return name.replace('-', '')
    if site == 'Weinheim' and name.startswith('L'):
        return 'Line ' + name[1:]
    return name


# ---------- SIH against live, from the earlier comparison ----------
long = defaultdict(dict)
for r in csv.DictReader(open(f'{EXT}/compare/long.csv', encoding='utf-8')):
    if r['row type'] == 'Plan' and r['live column'] in (
            'Good Parts', 'Planned OpT', 'OEE Time'):
        long[(r['site'], r['line'])][(r['day'], r['live column'])] = (
            float(r['SIH'] or 0), float(r['live'] or 0), r['status'])


# ---------- live fact of the lake (day file wins over month file) ----------
def live_plan(site):
    files = glob.glob(f'{EXT}/lake/{site}/*.parquet')
    frames = []
    for f in files:
        d = pl.read_parquet(f)
        is_month = len(os.path.basename(f)) == len('EU_OEE_Fact_2026-11.parquet')
        d = d.with_columns(
            pl.col('Date').cast(pl.Date).cast(pl.Utf8).alias('Day'),
            pl.lit('month' if is_month else 'day').alias('_f'))
        frames.append(d.select(
            ['MachineName', 'Day', 'Record Type', '_f', 'Good Parts',
             'Planned OpT', 'OEE Time']).with_columns(
            pl.col('Good Parts').cast(pl.Float64),
            pl.col('Planned OpT').cast(pl.Float64),
            pl.col('OEE Time').cast(pl.Float64)))
    if not frames:
        return {}
    df = pl.concat(frames, how='diagonal_relaxed').filter(
        (pl.col('Day') >= FROM) & (pl.col('Day') <= TO)
        & (pl.col('Record Type') == 'Plan'))
    key = ['MachineName', 'Day']
    hd = df.filter(pl.col('_f') == 'day').select(key).unique().with_columns(
        pl.lit(True).alias('_hd'))
    df = df.join(hd, on=key, how='left').filter(
        (pl.col('_f') == 'day') | pl.col('_hd').is_null())
    g = df.group_by(key).agg(
        pl.col('Good Parts').sum().alias('g'),
        pl.col('Planned OpT').sum().alias('p'),
        pl.col('OEE Time').sum().alias('o'))
    return {(r['MachineName'], r['Day']): (r['g'] or 0, r['p'] or 0, r['o'] or 0)
            for r in g.iter_rows(named=True)}


# ---------- entries of the shift form ----------
def parse(t):
    return datetime.fromisoformat(t.replace('Z', '+00:00'))


def entry_day(site, e):
    local = parse(e['startTime']).astimezone(ZoneInfo(SITE_TZ[site]))
    return (local - timedelta(hours=DAY_START.get(site, 6))).strftime('%Y-%m-%d')


def entry_class(e):
    lag = (parse(e['createdAt']) - parse(e['endTime'])).total_seconds() / 3600
    order = str(e.get('order') or '').strip()
    if re.search('test', order, re.I) or order in TEST_ORDERS \
            or (e.get('good') or 0) < TEST_MAX_GOOD:
        return 'test', lag
    if lag > FED_LAG_HOURS:
        return 'fed', lag
    return 'typed', lag


def read_entries(site, name):
    f = f'{EXT}/manual/' + f'{site}-{name}.json'.replace(' ', '_')
    f = re.sub(r'[^\w./:\\-]', '_', f)
    if not os.path.exists(f):
        return []
    return json.load(open(f, encoding='utf-8'))['entries']


def mask(s):
    return (s or 'none')[:3] + '***'


CLS_LABEL = {
    'notconf': 'not configured',
    'nodata': 'configured, no data in SIH',
    'connected': 'connected',
    'typed': 'manual, typed by people',
    'fed': 'manual, fed by a script',
    'mixed': 'manual, typed and fed',
    'test': 'manual, test-like only',
    'lakeonly': 'not configured in SIH (lake only)',
}

lines_out = []
for site in SITES:
    live = live_plan(site)
    lake_names = {m for (m, _d) in live}
    used = set()
    for l in [x for x in setup['lines'] if x['site'] == site]:
        name = l['name']
        cfg = l['config']
        ln = live_name(site, name)
        known = f'{site}|{name}' in names
        if ln in lake_names:
            used.add(ln)
        else:
            ln = None
        mapnote = ('none' if ln is None else
                   'confirmed' if known or (site, name) in RENAME else 'predicted')
        ev = []
        entries = read_entries(site, name) if cfg['good'] == 'MANUAL' else []
        withp = [e for e in entries if (e.get('good') or 0) > 0]
        strip = [''] * len(DAYS)
        rows = {}
        ecls = {}
        if entries:
            ev.append(f'{len(entries)} shift entries in SIH, '
                      f'{len(withp)} with parts, {len(entries) - len(withp)} empty.')
        cl = []
        for e in withp:
            c, lag = entry_class(e)
            cl.append((c, lag, e))
            day = entry_day(site, e)
            if day in IDX:
                ecls.setdefault(day, set()).add(c)
                r = rows.setdefault(day, {'n': 0, 'eGood': 0})
                r['n'] += 1
                r['eGood'] += e.get('good') or 0
        cnt = Counter(c for c, _l, _e in cl)
        if cl:
            cb = Counter(mask(e.get('createdBy')) for _c, _l, e in cl)
            cd = Counter(e['createdAt'][:10] for _c, _l, e in cl)
            lags = sorted(lag for _c, lag, _e in cl)
            odd = sum(1 for _c, _l, e in cl if not e['endTime'].endswith(':00.000Z'))
            ph = sum(1 for _c, _l, e in cl if str(e.get('order')) == '???')
            ev.append(f'Creators: {len(cb)} account(s), the top one wrote '
                      f'{round(100 * cb.most_common(1)[0][1] / len(cl))} % of the entries.')
            top = cd.most_common(1)[0]
            ev.append(f'Created on {len(cd)} different day(s); the busiest day '
                      f'({top[0]}) holds {top[1]} of {len(cl)} entries.')
            ev.append(f'Median time from the end of the shift to creation: '
                      f'{round(statistics.median(lags), 1)} h '
                      f'(negative = created while the shift was running).')
            if ph:
                ev.append(f'Order is the placeholder "???" on {ph} of {len(cl)} entries.')
            if odd:
                ev.append(f'{odd} entries end at odd times (not on a round minute), '
                          f'which a person would not choose.')
            ev.append(f'By my rules: {cnt.get("typed", 0)} typed, '
                      f'{cnt.get("fed", 0)} fed (created over {FED_LAG_HOURS} h after '
                      f'the shift), {cnt.get("test", 0)} test-like '
                      f'(under {TEST_MAX_GOOD} parts or a test order).')
        # line class
        if not l['configured']:
            cls = 'notconf'
        elif cfg['good'] == 'CONNECTED':
            cls = 'connected'
        elif not cl:
            cls = 'nodata'
        else:
            real = cnt.get('typed', 0) + cnt.get('fed', 0)
            if len(cl) <= 3 or real == 0:
                cls = 'test'
            elif cnt.get('fed', 0) >= 0.7 * real:
                cls = 'fed'
            elif cnt.get('fed', 0) <= 0.2 * real:
                cls = 'typed'
            else:
                cls = 'mixed'
        # strip: what SIH holds per day
        lg = long.get((site, name), {})
        for day, i in IDX.items():
            sg = lg.get((day, 'Good Parts'))
            sih_good = sg[0] if sg else (cov.get((site, name), {}).get(
                day, {}).get('Good parts') or 0)
            if cfg['good'] == 'CONNECTED':
                strip[i] = 'connected' if sih_good > 0 else ''
            elif day in ecls:
                s = ecls[day]
                strip[i] = list(s)[0] if len(s) == 1 else 'mixed'
        out_rows = []
        for day in DAYS:
            sg = lg.get((day, 'Good Parts'))
            sp = lg.get((day, 'Planned OpT'))
            so = lg.get((day, 'OEE Time'))
            lv = live.get((ln, day)) if ln else None
            r = rows.get(day, {})
            sihg = sg[0] if sg else (cov.get((site, name), {}).get(
                day, {}).get('Good parts') or 0)
            row = {
                'd': day,
                'n': r.get('n', 0),
                'ec': ('mixed' if len(ecls.get(day, [])) > 1 else
                       (list(ecls[day])[0] if day in ecls else '')),
                'eg': r.get('eGood', 0),
                'sg': sihg,
                'lg': lv[0] if lv else None,
                'sp': sp[0] if sp else None,
                'lp': lv[1] if lv else None,
                'so': so[0] if so else None,
                'lo': lv[2] if lv else None,
                'st': sg[2] if sg else ('only live' if lv and lv[0] else ''),
            }
            if row['n'] or row['sg'] or (row['lg'] or 0) or (row['lp'] or 0):
                out_rows.append(row)
        live_idx = [(1 if (ln and (live.get((ln, d)) or (0,))[0] > 0) else 0)
                    for d in DAYS]
        lines_out.append({
            'site': site,
            'name': name,
            'path': l['path'],
            'cls': cls,
            'cfg': [str(cfg[k] or 'not set')
                    for k in ('good', 'rejected', 'product', 'order')],
            'live': ln,
            'map': mapnote,
            'strip': strip,
            'liveDays': live_idx,
            'ev': ev,
            'rows': out_rows,
            'nSih': sum(1 for s in strip if s),
            'nLive': sum(live_idx),
        })
    # lake lines with no SIH asset: not configured in SIH
    for m in sorted(lake_names - used):
        live_idx = [1 if (live.get((m, d)) or (0,))[0] > 0 else 0 for d in DAYS]
        lines_out.append({
            'site': site, 'name': m, 'path': '', 'cls': 'lakeonly',
            'cfg': [], 'live': m, 'map': 'none', 'strip': [''] * len(DAYS),
            'liveDays': live_idx, 'ev': [], 'rows': [],
            'nSih': 0, 'nLive': sum(live_idx),
        })

data = {'days': DAYS, 'sites': SITES, 'labels': CLS_LABEL, 'lines': lines_out}
tpl = open(os.path.join(HERE, 'sih-site-deck.template.html'), encoding='utf-8').read()
html = tpl.replace('__DATA__', json.dumps(data, separators=(',', ':')))
os.makedirs(os.path.dirname(OUT), exist_ok=True)
open(OUT, 'w', encoding='utf-8').write(html)
print('lines', len(lines_out), 'bytes', len(html))
for s in SITES:
    c = Counter(x['cls'] for x in lines_out if x['site'] == s)
    print(s, dict(c))
