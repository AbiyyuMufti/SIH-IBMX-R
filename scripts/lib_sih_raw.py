# Readers for the raw SIH extract (scripts/sih-extract.js): hourly KPIs,
# product and shift tags per hour, stops, products, and the shared rules
# (site time zone, production day, SIH name -> live MachineName, loss group).
import glob
import json
import os
import re
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

SITE_TZ = {
    'Hull': 'Europe/London',
    'Nottingham': 'Europe/London',
    'Chartres': 'Europe/Paris',
    'Weinheim': 'Europe/Berlin',
    'Mira': 'Europe/Rome',
    'Tuzla': 'Europe/Istanbul',
}
DAY_START = {'Chartres': 5}
DEFAULT_START = 6
# SIH asset name -> live MachineName (user 2026-12-02: every B2 variant is B2).
RENAME = {('Hull', 'B2 Line'): 'B2 Auto', ('Hull', 'B2 New'): 'B2 Auto'}
PLANNED_ROOTS = ('Planned Downtime', 'Planned Maintenance')
KPIS = [
    'Good parts',
    'Rejected parts',
    'Total time',
    'Operational time',
    'Used operational time',
    'Downtime (duration)',
    'Not scheduled time',
    'Planned stops',
]


def parse(iso):
    return datetime.fromisoformat(iso.replace('Z', '+00:00'))


def start_hour(site):
    return DAY_START.get(site, DEFAULT_START)


def local(iso, site):
    return parse(iso).astimezone(ZoneInfo(SITE_TZ[site]))


def prod_day(iso, site):
    return (local(iso, site) - timedelta(hours=start_hour(site))).date().isoformat()


def ms_min(v):
    return (float(v) if v not in (None, '') else 0.0) / 60000


def live_name(site, name):
    if (site, name) in RENAME:
        return RENAME[(site, name)]
    if site == 'Chartres':
        return name.replace('-', '')
    if site == 'Weinheim' and re.fullmatch(r'L\d+', name):
        return 'Line ' + name[1:]
    return name


def hours(root, line_id):
    # time -> {KPI: value} for every hour of the raw KPI files.
    out = {}
    for f in glob.glob(os.path.join(root, 'raw', 'kpi', line_id, '*.json')):
        j = json.load(open(f, encoding='utf-8'))
        if j['status'] >= 400:
            continue
        res = {r['name']: r.get('groups') or [] for r in j['body'].get('results', [])}
        for i, g in enumerate(res.get('Good parts', [])):
            h = out.setdefault(g['time'], {})
            for k in KPIS:
                grp = res.get(k, [])
                h[k] = (grp[i].get('value') if i < len(grp) else None) or 0
    return out


def tags(root, line_id):
    # time -> {'PRODUCT': {value: hour}, 'SHIFT': {value: hour}}, active hours only.
    out = defaultdict(lambda: defaultdict(dict))
    for f in glob.glob(os.path.join(root, 'raw', 'line', line_id, 'tags_*.json')):
        for t in json.load(open(f, encoding='utf-8')):
            for h in t['hours']:
                if (h.get('op') or 0) > 0 or (h.get('good') or 0) > 0:
                    out[h['t']][t['key']][t['value']] = h
    return out


def stops(root, line_id):
    seen = {}
    for f in glob.glob(os.path.join(root, 'raw', 'line', line_id, 'stops_*.json')):
        for s in json.load(open(f, encoding='utf-8')).get('stops', []):
            seen[(s.get('statusId'), s.get('from'))] = s
    return list(seen.values())


def products(root, line_id):
    f = os.path.join(root, 'raw', 'line', line_id, 'products.json')
    if not os.path.exists(f):
        return {}
    per = {'HOUR': 60, 'MINUTE': 1, 'SECOND': 1 / 60}
    out = {}
    for p in json.load(open(f, encoding='utf-8')).get('products', []):
        div = per.get(p.get('designSpeedInterval'), 60)
        out[p['name']] = (p.get('designSpeedValue') or 0) / div
    return out


def loss_names(stop):
    # (group, sub group, reason) of a stop.
    parts = [p.strip() for p in (stop.get('reasonFullPath') or '').split(' / ') if p.strip()]
    reason = stop.get('reason') or (parts[-1] if parts else '')
    if stop.get('reason') == 'Unplanned Downtime' and len(parts) <= 1:
        return 'Not Logged', 'Not Logged', 'Not Logged'
    planned = bool(parts) and (parts[0].startswith('PDT') or parts[0] in PLANNED_ROOTS)
    group = 'Planned Loss' if planned else 'Unplanned Loss'
    if planned and len(parts) > 2:
        sub = parts[1]
    else:
        sub = parts[0] if parts else 'Not Logged'
    return group, sub, reason
