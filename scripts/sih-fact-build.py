# Builds the candidate EU_OEE_Fact from SIH: one parquet file per site,
# production day and record type, the same 65 columns and types as the
# live fact. Reads a raw SIH extract folder (scripts/sih-extract.js, with
# its lake/ copy of the live fact for the reference columns). No calls.
#
# Usage: python scripts/sih-fact-build.py <extract dir> <out root>
#          [from=YYYY-MM-DD] [to=YYYY-MM-DD]
# Writes <out root>/EU_OEE_Fact/site=<Site>/
#   EU_OEE_Fact_<day>_<plan|tu|loss|rr>_sih.parquet
# and prints the list of written files to <out root>/written.txt.
# Rules: docs/sih-fact-candidate.md.
import glob
import json
import os
import re
import sys
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

import polars as pl
import pyarrow as pa
import pyarrow.parquet as pq

sys.path.insert(0, os.path.dirname(__file__))
import lib_sih_raw as raw  # noqa: E402

# ---------- settings ----------
SITES = ['Chartres', 'Hull', 'Nottingham', 'Weinheim', 'Tuzla']
# Second SIH asset of the same live line: not written (B2 Line holds B2).
SKIP = {('Hull', 'B2 New')}
DATA_SOURCE = 'SIH'
# Manual lines: planned stops are only in the KPI, not in the stops call.
PLANNED_KPI_SUB = 'Planned stops (SIH KPI)'
TYPES = {'Plan': 'plan', 'Time Utilisation': 'tu', 'Loss': 'loss', 'Run Rate': 'rr'}

S, D, B, I, F = pl.Utf8, pl.Date, pl.Boolean, pl.Int64, pl.Float64
DT = pl.Datetime('ms', 'UTC')
SCHEMA = {
    'Record Type': S, 'Date': D, 'SiteName': S, 'MachineName': S,
    'Unique Machine Name': S, 'ShiftName': S, 'Dept': S, 'Area': S,
    'Product Type': S, 'In EU Report': B, 'AreaName': S, 'PartName': S,
    'Good Parts': I, 'Capacity': F, 'Total Time': F, 'Planned OpT': F,
    'OEE Time': F, 'Downtime Units': F, 'Product Key': S, 'UPDT Target': F,
    'PDT Target': F, 'OEE Target': F, 'Defect Parts': I, 'OEE': F,
    'Shift Colour': S, 'ShiftStartTime': DT, 'Target': F, 'Targets Key': S,
    'Brand': S, 'Unit Size': S, 'Unit Count/Format': S, 'Extra Info': S,
    'Data Source': S, 'source_hours': I, 'loaded_at': DT, 'Event Date': D,
    'Time': DT, 'OEELossLvl3Group': S, 'OEELossLvl3SubGroup': S,
    'OEELossLvl3Desc': S, 'Duration': F, 'Breakdown Types': S, 'Comment': S,
    'Volume Key': S, 'Loss Units': F, 'Equipment': S, 'Loss Target Key': S,
    'Value': F, 'Volume Total': F, 'Loss Final Level': S, 'Batch ID': S,
    'Equipment Loss Key': S, 'Lvl 3 Loss Name': S, 'Time in Mins': F,
    'Shift Time': S, 'Loss Target': F, 'comment_count': I,
    'OEE Time Total': F, 'Total Time Total': F, 'Planned OPT Total': F,
    'All Time': I, 'In EU Report Source': B, 'RR Hours': I,
    'RR Good Parts': I, 'RR Capacity': F,
}


def args():
    a = dict(x.split('=', 1) for x in sys.argv[3:] if '=' in x)
    return sys.argv[1], sys.argv[2], a.get('from'), a.get('to')


def wall(dt_local):
    # Local clock time on 1970-01-01, stored as UTC (as the live fact does).
    t = dt_local.time()
    return datetime.combine(date(1970, 1, 1), time(t.hour, t.minute, t.second),
                            tzinfo=timezone.utc)


def month_key(day):
    return f'01/{day[5:7]}/{day[:4]}'


# ---------- reference values from the live fact of the same line ----------
def live_reference(root, site):
    files = glob.glob(os.path.join(root, 'lake', site, '*.parquet'))
    frames = []
    cols = ['Record Type', 'Date', 'MachineName', 'ShiftName', 'ShiftStartTime',
            'Dept', 'Area', 'Product Type', 'In EU Report', 'AreaName',
            'UPDT Target', 'PDT Target', 'OEE Target', 'Loss Target Key',
            'Value', 'Loss Target', 'In EU Report Source']
    for f in files:
        d = pl.read_parquet(f)
        d = d.select([c for c in cols if c in d.columns])
        d = d.with_columns(
            pl.col('Date').cast(pl.Date).cast(pl.Utf8),
            pl.col('ShiftStartTime').cast(pl.Utf8).str.slice(11, 5)
            if 'ShiftStartTime' in d.columns else pl.lit(None, pl.Utf8))
        frames.append(d)
    if not frames:
        return None
    return pl.concat(frames, how='diagonal_relaxed')


def line_attrs(ref, machine):
    if ref is None:
        return None
    m = ref.filter(pl.col('MachineName') == machine)
    if not m.height:
        return None
    last = m.sort('Date').row(-1, named=True)
    plan = m.filter(pl.col('Record Type') == 'Plan')
    targets = {}
    for r in plan.group_by(pl.col('Date').str.slice(0, 7)).agg(
            pl.col('UPDT Target').drop_nulls().first(),
            pl.col('PDT Target').drop_nulls().first(),
            pl.col('OEE Target').drop_nulls().first()).iter_rows(named=True):
        targets[r['Date']] = r
    loss = {}
    if 'Loss Target Key' in m.columns:
        for r in m.filter(pl.col('Record Type') == 'Loss').select(
                ['Loss Target Key', 'Value', 'Loss Target']).unique(
                'Loss Target Key').iter_rows(named=True):
            loss[r['Loss Target Key']] = (r['Value'], r['Loss Target'])
    return {
        'Dept': last.get('Dept'), 'Area': last.get('Area'),
        'Product Type': last.get('Product Type'),
        'In EU Report': bool(last.get('In EU Report')),
        'AreaName': plan['AreaName'].drop_nulls().head(1).to_list()[0]
        if 'AreaName' in plan.columns and plan['AreaName'].drop_nulls().len() else None,
        'targets': targets, 'loss': loss, 'plan': plan,
    }


def shift_map(attrs, tg, site):
    # SIH shift tag -> live ShiftName: the live shift whose start falls in
    # an hour that SIH tags with that shift (most common pairing wins).
    pairs = defaultdict(Counter)
    if attrs is None:
        return {}
    for r in attrs['plan'].select(['Date', 'ShiftName', 'ShiftStartTime']).drop_nulls().iter_rows():
        day, name, hhmm = r
        h, mi = int(hhmm[:2]), int(hhmm[3:5])
        d = date.fromisoformat(day)
        if h < raw.start_hour(site):
            d += timedelta(days=1)
        loc = datetime(d.year, d.month, d.day, h, 0, tzinfo=ZoneInfo(raw.SITE_TZ[site]))
        key = loc.astimezone(timezone.utc).strftime('%Y-%m-%dT%H:00:00.000Z')
        sh = tg.get(key, {}).get('SHIFT', {})
        if sh:
            pairs[max(sh, key=lambda v: sh[v].get('op') or 0)][name] += 1
    return {k: c.most_common(1)[0][0] for k, c in pairs.items()}


# ---------- one line ----------
def build_line(root, line, attrs, days, loaded):
    site, sih = line['site'], line['name']
    machine = raw.live_name(site, sih) if attrs else sih
    umn = f'{machine}-{site}'
    hrs = raw.hours(root, line['id'])
    tg = raw.tags(root, line['id'])
    speed = raw.products(root, line['id'])
    smap = shift_map(attrs, tg, site)
    manual = line['config'].get('good') == 'MANUAL'
    base = {
        'SiteName': site, 'MachineName': machine, 'Unique Machine Name': umn,
        'Dept': attrs and attrs['Dept'], 'Area': attrs and attrs['Area'],
        'Product Type': attrs and attrs['Product Type'],
        'In EU Report': bool(attrs and attrs['In EU Report']),
        'In EU Report Source': bool(attrs and attrs['In EU Report']),
        'Data Source': DATA_SOURCE, 'loaded_at': loaded,
    }
    out = defaultdict(list)
    # hour -> (day, shift, shift start, [(product, share)])
    hour_info = {}
    runs = {}
    # A day is written only when SIH shows production (parts or used time):
    # the 24 h calendars give operational time on empty days too.
    active = {raw.prod_day(t, site) for t, h in hrs.items()
              if (h['Good parts'] or 0) > 0 or (h['Used operational time'] or 0) > 0}
    days = days & active
    for t in sorted(hrs):
        day = raw.prod_day(t, site)
        if day not in days:
            continue
        h = hrs[t]
        sh = tg.get(t, {}).get('SHIFT', {})
        stag = max(sh, key=lambda v: sh[v].get('op') or 0) if sh else None
        sname = smap.get(stag, stag) if stag else None
        # Shift start = first hour of the run of the same SIH shift tag.
        key = (day, stag)
        if key not in runs or runs[key][1] != prev_t(t):
            runs[key] = (raw.local(t, site), t)
        else:
            runs[key] = (runs[key][0], t)
        prod = tg.get(t, {}).get('PRODUCT', {})
        weights = {p: (v.get('op') or 0) for p, v in prod.items()}
        if not sum(weights.values()):
            weights = {p: (v.get('good') or 0) for p, v in prod.items()}
        total_w = sum(weights.values())
        shares = [(p, w / total_w) for p, w in weights.items()] if total_w else [(None, 1.0)]
        hour_info[t] = (day, sname, runs[key][0], shares)
    # Plan and Run Rate rows: per day, shift and product.
    agg = defaultdict(lambda: defaultdict(float))
    for t, (day, sname, sstart, shares) in hour_info.items():
        h = hrs[t]
        # Manual lines spread the shift count over its hours: keep fractions
        # here and round once per row.
        good = float(h['Good parts'] or 0)
        rej = float(h['Rejected parts'] or 0)
        for p, share in shares:
            g = good * share
            r = rej * share
            a = agg[(day, sname, p)]
            ts = sstart.timestamp()
            a['start'] = min(a['start'], ts) if a['start'] else ts
            a['good'] += g
            a['rej'] += r
            a['total'] += raw.ms_min(h['Total time']) * share - raw.ms_min(h['Not scheduled time']) * share
            a['op'] += raw.ms_min(h['Operational time']) * share
            a['used'] += raw.ms_min(h['Used operational time']) * share
            a['down'] += raw.ms_min(h['Downtime (duration)']) * share
            a['planned'] += raw.ms_min(h['Planned stops']) * share
            a['hours'] += share
            if g > 0:
                a['rr_hours'] += 1
                a['rr_good'] += g
    cap_day = defaultdict(float)
    for (day, sname, p), a in agg.items():
        if not (a['good'] or a['op'] or a['used']):
            continue
        sp = speed.get(p, 0) if p else 0
        cap = round(a['op'] * sp, 2)
        cap_day[day] += cap
        tgt = (attrs or {}).get('targets', {}).get(day[:7], {}) if attrs else {}
        part = p
        pkey = f'{umn} {part}' if part else None
        start_local = datetime.fromtimestamp(a['start'], ZoneInfo(raw.SITE_TZ[site]))
        common = dict(base, **{
            'Date': date.fromisoformat(day), 'ShiftName': sname,
            'AreaName': attrs and attrs['AreaName'], 'PartName': part,
            'Product Key': pkey, 'Shift Colour': sname if site == 'Hull' else None,
        })
        out['Plan'].append(dict(common, **{
            'Record Type': 'Plan',
            'Good Parts': int(round(a['good'])), 'Defect Parts': int(round(a['rej'])),
            'Capacity': cap, 'Target': cap,
            'Total Time': round(a['total'], 2), 'Planned OpT': round(a['op'], 2),
            'OEE Time': round(a['used'], 2),
            'Downtime Units': round(a['down'] * sp, 2),
            'OEE': round(a['used'] / a['op'], 4) if a['op'] else None,
            'UPDT Target': tgt.get('UPDT Target'), 'PDT Target': tgt.get('PDT Target'),
            'OEE Target': tgt.get('OEE Target'),
            'Targets Key': f'{machine} {month_key(day)}',
            'ShiftStartTime': wall(start_local),
            'source_hours': int(round(a['hours'])),
        }))
        if a['rr_hours']:
            out['Run Rate'].append(dict(common, **{
                'Record Type': 'Run Rate',
                'RR Hours': int(a['rr_hours']), 'RR Good Parts': int(round(a['rr_good'])),
                'RR Capacity': round(sp * 60 * a['rr_hours'], 2),
            }))
    # Time Utilisation: per day.
    tu = defaultdict(lambda: defaultdict(float))
    for t, (day, *_rest) in hour_info.items():
        h = hrs[t]
        x = tu[day]
        x['used'] += raw.ms_min(h['Used operational time'])
        x['total'] += raw.ms_min(h['Total time']) - raw.ms_min(h['Not scheduled time'])
        x['op'] += raw.ms_min(h['Operational time'])
        x['hours'] += 1
        x['any'] += (h['Good parts'] or 0) + raw.ms_min(h['Operational time'])
    for day, x in tu.items():
        if not x['any']:
            continue
        out['Time Utilisation'].append(dict(base, **{
            'Record Type': 'Time Utilisation', 'Date': date.fromisoformat(day),
            'OEE Time Total': round(x['used'], 2),
            'Total Time Total': round(x['total'], 2),
            'Planned OPT Total': round(x['op'], 2),
            'All Time': int(x['hours'] * 60),
        }))
    # Loss rows: one per stop, plus the planned-stop KPI on manual lines.
    def loss_row(day, start_utc, sname, part, group, sub, desc, minutes, sp, cc):
        ltk = f'{umn} {sub} {month_key(day)}'
        val = (attrs or {}).get('loss', {}).get(ltk, (None, None)) if attrs else (None, None)
        st_local = start_utc.astimezone(ZoneInfo(raw.SITE_TZ[site]))
        return dict(base, **{
            'Record Type': 'Loss', 'Date': date.fromisoformat(day),
            'ShiftName': sname, 'Shift Time': sname, 'PartName': part,
            'Product Key': f'{umn} {part}' if part else None,
            'Shift Colour': sname if site == 'Hull' else None,
            'Event Date': st_local.date(), 'Time': wall(st_local),
            'OEELossLvl3Group': group, 'OEELossLvl3SubGroup': sub,
            'OEELossLvl3Desc': desc, 'Loss Final Level': desc,
            'Lvl 3 Loss Name': desc, 'Duration': round(minutes, 2),
            'Time in Mins': round(minutes, 2),
            'Volume Key': f'{st_local.strftime("%d/%m/%Y")} {machine} {group} {sub} {desc}',
            'Loss Units': round(minutes * sp, 2), 'Equipment': 'Unclassed',
            'Loss Target Key': ltk, 'Value': val[0], 'Loss Target': val[1],
            'Volume Total': round(cap_day.get(day, 0), 2),
            'Equipment Loss Key': f'{machine} {desc}', 'comment_count': cc,
        })

    def hour_of(iso):
        return raw.parse(iso).strftime('%Y-%m-%dT%H:00:00.000Z')

    stops = sorted(raw.stops(root, line['id']), key=lambda s: s['from'])
    rows = [None] * len(stops)
    for i, s in enumerate(stops):
        day = raw.prod_day(s['from'], site)
        if day not in days:
            continue
        info = hour_info.get(hour_of(s['from']))
        sname = info[1] if info else None
        part = max(info[3], key=lambda x: x[1])[0] if info else None
        group, sub, desc = raw.loss_names(s)
        rows[i] = loss_row(
            day, raw.parse(s['from']), sname, part, group, sub, desc,
            raw.ms_min(s.get('duration')), speed.get(part, 0) if part else 0,
            int(s.get('commentCount') or 0))
        out['Loss'].append(rows[i])
    add_comments(root, line, stops, rows)
    if manual:
        planned = defaultdict(lambda: [0.0, None, None])
        for t, (day, sname, _st, shares) in hour_info.items():
            m = raw.ms_min(hrs[t]['Planned stops'])
            if m <= 0:
                continue
            x = planned[(day, sname)]
            x[0] += m
            x[1] = x[1] or raw.parse(t)
            x[2] = x[2] or max(shares, key=lambda y: y[1])[0]
        for (day, sname), (m, first, part) in planned.items():
            out['Loss'].append(loss_row(
                day, first, sname, part, 'Planned Loss', PLANNED_KPI_SUB,
                PLANNED_KPI_SUB, m, speed.get(part, 0) if part else 0, 0))
    return out


def add_comments(root, line, stops, rows):
    # Each hourly comment goes once, to the first stop with the same reason
    # whose period holds its time. rows[i] is the loss row of stops[i].
    # shortcut: no filtering (bridge: text stays), filter here if asked.
    name = re.sub(r'[^\w.-]', '_', f"{line['site']}-{line['name']}.json")
    path = os.path.join(root, 'hourly', name)
    if not os.path.exists(path):
        return
    found = defaultdict(list)
    for rec in json.load(open(path, encoding='utf-8')):
        for c in json.loads(rec.get('Comments') or '[]'):
            if not (c.get('reasonId') and c.get('startTime') and c.get('comment')):
                continue
            t = raw.parse(c['startTime'])
            for i, s in enumerate(stops):
                if s.get('reasonId') != c['reasonId']:
                    continue
                start = raw.parse(s['from'])
                if t == start or start < t < raw.parse(s.get('to') or s['from']):
                    found[i].append(c['comment'].strip())
                    break
    for i, texts in found.items():
        if rows[i] is not None:
            rows[i]['Comment'] = '; '.join(texts)


def prev_t(t):
    return (raw.parse(t) - timedelta(hours=1)).strftime('%Y-%m-%dT%H:00:00.000Z')


def frame(rows):
    cols = {c: [r.get(c) for r in rows] for c in SCHEMA}
    return pl.DataFrame(cols, schema=SCHEMA)


def write(df, path):
    # Plain arrow strings, as the VFC writes them (polars writes large_string).
    t = df.to_arrow()
    fields = [pa.field(f.name, pa.string()) if f.type == pa.large_string() else f
              for f in t.schema]
    pq.write_table(t.cast(pa.schema(fields)), path)


def main():
    root, out_root, a, b = args()
    setup = json.load(open(os.path.join(root, 'setup.json'), encoding='utf-8'))
    a = a or setup['from']
    b = b or setup['to']
    days = set()
    d = date.fromisoformat(a)
    while d.isoformat() <= b:
        days.add(d.isoformat())
        d += timedelta(days=1)
    loaded = datetime.now(timezone.utc).replace(microsecond=0)
    written = []
    for site in SITES:
        ref = live_reference(root, site)
        per_day = defaultdict(lambda: defaultdict(list))
        for line in [x for x in setup['lines'] if x['site'] == site]:
            if (site, line['name']) in SKIP or not line.get('configured'):
                continue
            machine = raw.live_name(site, line['name'])
            attrs = line_attrs(ref, machine)
            rows = build_line(root, line, attrs, days, loaded)
            n = sum(len(v) for v in rows.values())
            if n:
                print(f'{site} {line["name"]} -> {attrs and machine or line["name"]}: '
                      + ', '.join(f'{k} {len(v)}' for k, v in rows.items()))
            for rt, rs in rows.items():
                for r in rs:
                    per_day[r['Date'].isoformat()][rt].append(r)
        folder = os.path.join(out_root, 'EU_OEE_Fact', f'site={site}')
        os.makedirs(folder, exist_ok=True)
        for day in sorted(per_day):
            for rt, rs in per_day[day].items():
                name = f'EU_OEE_Fact_{day}_{TYPES[rt]}_sih.parquet'
                write(frame(rs), os.path.join(folder, name))
                written.append(f'EU_OEE_Fact/site={site}/{name}')
    with open(os.path.join(out_root, 'written.txt'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(written) + '\n')
    print('files', len(written))


if __name__ == '__main__':
    main()
