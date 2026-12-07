"""Proof for the Provideam month files: the month source CSV of one site and type
(new fetch, one pdMonth call) against the day source files of the same month
(old fetch, one pdDay call per day), row for row, as multisets.

Usage: python -I scripts/compare-provideam-month.py <month dir> <day dir> <site> <YYYY-MM>
  <month dir>: holds <type>/site=<Site>/<type>_<YYYY-MM>.csv
  <day dir>:   holds <type>/site=<Site>/<type>_<YYYY-MM-DD>.csv
Prints per type: rows in both, only in month, only in days, and the days of the
differences (a late edit after the day fetch shows up as a pair on one day).
"""
import collections
import csv
import glob
import os
import sys

MONTH_DIR, DAY_DIR, SITE, MONTH = sys.argv[1:5]
TYPES = ['plan_opt', 'run_rates', 'line_losses', 'volume_loss_correction']


def rows(path):
    with open(path, encoding='utf-8', newline='') as fh:
        data = list(csv.reader(fh))
    return data[0], [tuple(r) for r in data[1:] if r]


def day_of(row, head):
    for name in ('YYYY-MM-DD', 'ShiftStartDate', 'YYYY-MM-DD HH', 'StartTime'):
        if name in head:
            return row[head.index(name)][:10]
    return '?'


for typ in TYPES:
    mpath = os.path.join(MONTH_DIR, typ, f'site={SITE}', f'{typ}_{MONTH}.csv')
    dpaths = sorted(glob.glob(os.path.join(DAY_DIR, typ, f'site={SITE}', f'{typ}_{MONTH}-??.csv')))
    if not os.path.exists(mpath) or not dpaths:
        print(f'{typ}: month file {os.path.exists(mpath)}, day files {len(dpaths)}')
        continue
    head, mrows = rows(mpath)
    drows = []
    for p in dpaths:
        h, r = rows(p)
        assert h == head, (p, h, head)
        drows += r
    a, b = collections.Counter(mrows), collections.Counter(drows)
    only_m, only_d = a - b, b - a
    both = sum((a & b).values())
    days = collections.Counter(day_of(r, head) for r in list(only_m.elements()) + list(only_d.elements()))
    print(f'{typ}: month {len(mrows)}, days {len(drows)} ({len(dpaths)} files), equal {both}, '
          f'only month {sum(only_m.values())}, only days {sum(only_d.values())}; '
          f'days with differences: {dict(sorted(days.items()))}')
