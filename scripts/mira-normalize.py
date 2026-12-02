"""Mira source files (as Mira's Excel template exports them) to lake source files.
Same folders as the Provideam files of Hull: source/<type>/site=Mira/. The columns
stay Mira's own (minutes, Batch ID, Equipment, Loss Units); only the technical
cleaning is done. Reads the POWERBI folder of the Mira SharePoint site, writes a
NEW local folder, uploads nothing.

Usage: python -I scripts/mira-normalize.py <Mira POWERBI folder> <new out folder>

Rules
- Read: UTF-8 with BOM or Windows-1252 (the combined files), comma, quoted fields.
- Source of a day: the combined files (Jan to Nov). The per-line day files only add
  the days the combined files do not have for that line (key: line + business day).
- Drop: rows with no date (empty rows of the Excel export). Nothing else (exact
  duplicates are only counted: run rates has no hour column).
- Dates ISO: YYYY-MM-DD; timestamps YYYY-MM-DD HH:MM:SS. OEE text with % becomes the
  fraction (76.22% -> 0.7622), as the combined files already hold it.
- Text keeps its spaces and spelling. A column SiteName (Mira) is added first.
- Output: UTF-8 without BOM, comma, LF. Month files <type>_<YYYY-MM>.csv for closed
  months; a day file <type>_<YYYY-MM-DD>.csv for days of the open month (December).
"""
import csv
import glob
import os
import sys
from collections import defaultdict
from datetime import datetime

SRC, OUT = sys.argv[1], sys.argv[2]
if os.path.exists(OUT):
    sys.exit('out folder must not exist')
LAST_CLOSED = '2026-11'

# type -> (folder, combined file, business day column, timestamp columns)
TYPES = {
    'plan_opt': ('PlanOPT', 'Planopt_Combined_November.csv', 'Date',
                 ['Date', 'ShiftStartTime']),
    'run_rates': ('RunRates', 'RunRates_combined_November.csv', 'ShiftStartTime',
                  ['ShiftStartTime']),
    'line_losses': ('LineLosses', 'Line Losses combined Novembre.csv', 'ShiftStartDate',
                    ['StartTime', 'ShiftStartDate']),
}


def read(path):
    raw = open(path, 'rb').read()
    for enc in ('utf-8-sig', 'cp1252'):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    rows = list(csv.reader(text.splitlines()))
    head = [h.strip() for h in rows[0]]
    keep = [i for i, h in enumerate(head) if h]
    out = []
    for r in rows[1:]:
        r = r + [''] * (len(head) - len(r))
        out.append({head[i]: r[i] for i in keep})
    return [head[i] for i in keep], out


def iso(value, with_time):
    v = value.strip()
    if not v:
        return ''
    for fmt in ('%d/%m/%Y %H:%M:%S', '%d/%m/%Y %H:%M', '%d/%m/%Y'):
        try:
            d = datetime.strptime(v, fmt)
            return d.strftime('%Y-%m-%d %H:%M:%S' if with_time else '%Y-%m-%d')
        except ValueError:
            continue
    raise ValueError(f'date {value!r}')


def fix(row, stamps, day_col):
    for c in stamps:
        # the business day columns are dates only, time columns keep the hour
        row[c] = iso(row[c], c == 'StartTime')
    if 'OEE' in row and row['OEE'].endswith('%'):
        row['OEE'] = repr(round(float(row['OEE'][:-1]) / 100, 6))
    return row


report = []
for typ, (folder, combined, day_col, stamps) in TYPES.items():
    head, rows = read(os.path.join(SRC, folder, combined))
    base = len(rows)
    rows = [fix(r, stamps, day_col) for r in rows if r[day_col].strip()]
    empty = base - len(rows)
    have = {(r['MachineName'], r[day_col][:10]) for r in rows}
    added = 0
    for f in sorted(glob.glob(os.path.join(SRC, folder, 'Foglio*.csv'))):
        h2, extra = read(f)
        assert h2 == head, (f, h2, head)
        new_keys = set()
        for r in extra:
            if not r[day_col].strip():
                continue
            r = fix(r, stamps, day_col)
            key = (r['MachineName'], r[day_col][:10])
            if key in have:
                continue
            new_keys.add(key)
            rows.append(r)
            added += 1
        have |= new_keys
    # no row is dropped as a duplicate: run rates has no hour column, so equal
    # rows are different hours. The count is only reported.
    uniq = rows
    dups = len(rows) - len({tuple(r[h] for h in head) for r in rows})
    groups = defaultdict(list)
    for r in uniq:
        day = r[day_col][:10]
        key = day if day[:7] > LAST_CLOSED else day[:7]
        groups[key].append(r)
    d = os.path.join(OUT, 'source', typ, 'site=Mira')
    os.makedirs(d)
    for key, rs in sorted(groups.items()):
        rs.sort(key=lambda r: tuple(r[h] for h in head))
        with open(os.path.join(d, f'{typ}_{key}.csv'), 'w', encoding='utf-8',
                  newline='') as fh:
            w = csv.writer(fh, lineterminator='\n')
            w.writerow(['SiteName'] + head)
            for r in rs:
                w.writerow(['Mira'] + [r[h] for h in head])
    report.append(f'{typ}: combined rows {base}, empty rows dropped {empty}, '
                  f'rows added from day files {added}, equal rows kept {dups}, '
                  f'written {len(uniq)} rows in {len(groups)} files')
print('\n'.join(report))

# Reference files of the lake (same content as the Mira SharePoint files).
import openpyxl

ref = os.path.join(OUT, 'reference')
os.makedirs(os.path.join(ref, 'machine_names', 'site=Mira'))
sheet = openpyxl.load_workbook(os.path.join(SRC, 'MachineNames', 'MachineNames Mira.xlsx')).active
with open(os.path.join(ref, 'machine_names', 'site=Mira', 'Mira_MachineNames.csv'),
          'w', encoding='utf-8', newline='') as fh:
    w = csv.writer(fh, lineterminator='\n')
    for r in sheet.iter_rows(values_only=True):
        if r[0]:
            w.writerow(r)
os.makedirs(os.path.join(ref, 'shift_naming', 'site=Mira'))
shifts = open(os.path.join(SRC, 'Shift Numbering', 'Shifts_Mira.csv'), 'rb').read()
text = shifts.decode('utf-8-sig').replace('\r\n', '\n')
with open(os.path.join(ref, 'shift_naming', 'site=Mira', 'Shifts_Mira.csv'), 'w',
          encoding='utf-8', newline='') as fh:
    fh.write(text)
print('reference: machine_names and shift_naming written')
