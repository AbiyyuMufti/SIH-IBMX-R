"""Compares the report month files of one site (new Provideam month build) with
the report day files of the same month (old day build, a lake backup).
Rows are compared as multisets over the shared columns (loaded_at left out),
with time zone marks and empty values made equal (the offline history files
have naive timestamps, the VFC writes UTC-marked ones).

Usage: python -I scripts/compare-provideam-report-month.py <new root> <old root> <site> <YYYY-MM> [last day]
  roots hold report/<table>/site=<Site>/...; last day YYYY-MM-DD limits both sides.
"""
import glob
import sys
import pandas as pd
import pyarrow.parquet as pq

NEW, OLD, SITE, MONTH = sys.argv[1:5]
LAST = sys.argv[5] if len(sys.argv) > 5 else None
TABLES = [('Plan_OPT_EU', 'Date'), ('Time_Utilisation_EU', 'Date'),
          ('Daily_Losses_EU', 'ShiftStartDate'), ('Run_Rates_EU', 'Date'),
          ('Volume_CoV_EU', 'Date')]


def load(files):
    if not files:
        return pd.DataFrame()
    return pd.concat([pq.read_table(f).to_pandas() for f in files], ignore_index=True)


def norm(v):
    s = str(v).replace('+00:00', '')
    if s in ('nan', 'NaT', 'None', '<NA>'):
        return 'None'
    try:
        return repr(round(float(s), 6))
    except ValueError:
        return s


def compare(n, o, day_col):
    if LAST:
        n = n[n[day_col].astype(str).str[:10] <= LAST]
        o = o[o[day_col].astype(str).str[:10] <= LAST]
    cols = [c for c in n.columns if c in o.columns and c != 'loaded_at']
    key = lambda d: d[cols].apply(lambda r: '|'.join(norm(v) for v in r), axis=1).value_counts()
    diff = key(n).sub(key(o), fill_value=0)
    bad = diff[diff != 0]
    days = sorted({k.split('|')[0][:10] for k in bad.index if k[:4].isdigit()} |
                  {x[:10] for k in bad.index for x in k.split('|') if x[:4] == MONTH[:4] and x[4] == '-'})
    return len(n), len(o), int(len(bad)), days[:12]


for table, day_col in TABLES:
    n = load(glob.glob(f'{NEW}/report/{table}/site={SITE}/{table}_{MONTH}_provideam.parquet'))
    o = load(glob.glob(f'{OLD}/report/{table}/site={SITE}/{table}_{MONTH}-[0-9][0-9]_provideam.parquet'))
    print(table, *compare(n, o, day_col))
n = load(glob.glob(f'{NEW}/report/EU_OEE_Fact/site={SITE}/EU_OEE_Fact_{MONTH}_*_provideam.parquet'))
o = load(glob.glob(f'{OLD}/report/EU_OEE_Fact/site={SITE}/EU_OEE_Fact_{MONTH}-[0-9][0-9]_*_provideam.parquet') +
         glob.glob(f'{OLD}/report/EU_OEE_Fact/site={SITE}/EU_OEE_Fact_{MONTH}.parquet'))
print('EU_OEE_Fact', *compare(n, o, 'Date'))
