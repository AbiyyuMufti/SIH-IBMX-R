"""Compare and stage the files of a late-edit repair (see the handover
"Repair method"). Rows are compared as a multiset, loaded_at ignored.

  post <build> <lake>                          local runner -> VFC part codes
  compare <build> <lake> [ignore=Col,Col]      control or repaired build vs lake
  stage <build> <lake> <control> <out>         out/upload and out/backup
  oee <lake> <out>                             Plan OEE before / after
  source <old source> <new source> <out>       changed source day files

<build> and <control> hold report/<table>/site=<Site>/*.parquet, <lake> holds
eu_report/report/... as downloaded.
"""
import collections
import glob
import pathlib
import re
import shutil
import sys

import polars as pl
import pyarrow.parquet as pq

IGNORE = ['loaded_at']
# Filler rows of a fact month file are not built by the report tabs: keep them.
REAL = pl.col('Data Source').fill_null('') != 'Filler'
FACT = 'EU_OEE_Fact'
DAY_FILE = re.compile(r'_(\d{4}-\d{2}-\d{2})_(?:(\w+?)_)?provideam\.parquet$')
RECORD = {'plan': 'Plan', 'loss': 'Loss', 'tu': 'Time Utilisation',
          'rr': 'Run Rate'}


def norm(value):
    if isinstance(value, float):
        return round(value, 4)
    if hasattr(value, 'tzinfo') and getattr(value, 'tzinfo', None):
        return value.replace(tzinfo=None)
    return value


def rows(frame):
    keep = [c for c in frame.columns if c not in IGNORE]
    return keep, collections.Counter(
        tuple(norm(v) for v in r) for r in frame.select(keep).iter_rows())


def month_path(lake, rel, day):
    folder = (lake / 'eu_report' / 'report' / rel).parent
    return folder / f'{FACT}_{day[:7]}.parquet'


def lake_part(lake, rel):
    """The lake rows a build file replaces: its own file, or for a fact day
    held by the month file, that day and record type of the month file."""
    path = lake / 'eu_report' / 'report' / rel
    if path.exists():
        return pl.read_parquet(path), path
    found = DAY_FILE.search(path.name)
    if rel.parts[0] != FACT or not found:
        return None, path
    day, kind = found.group(1), found.group(2)
    month = month_path(lake, rel, day)
    if not month.exists():
        return None, path
    frame = pl.read_parquet(month)
    frame = frame.filter(
        (pl.col('Date').cast(pl.Utf8).str.slice(0, 10) == day)
        & (pl.col('Record Type') == RECORD[kind]) & REAL)
    return (frame if frame.height else None), month


def write_like(frame, like, target):
    """Keeps the lake file's types (VFC timestamps are UTC, local ones not)."""
    schema = pq.read_schema(like).remove_metadata()
    table = frame.to_arrow().select(schema.names).cast(schema)
    target.parent.mkdir(parents=True, exist_ok=True)
    pq.write_table(table, target)


def build_files(build):
    base = build / 'report'
    for path in sorted(base.rglob('*.parquet')):
        yield path.relative_to(base), path


def diff(a, b):
    """(only in a, only in b, columns that differ, schema note)"""
    note = ''
    if a.columns != b.columns:
        note = f'columns differ {set(a.columns) ^ set(b.columns)}'
    keep = [c for c in a.columns if c in b.columns]
    ka, ra = rows(a.select(keep))
    _, rb = rows(b.select(keep))
    x, y = ra - rb, rb - ra
    cols = [c for i, c in enumerate(ka)
            if collections.Counter(r[i] for r in x.elements())
            != collections.Counter(r[i] for r in y.elements())]
    types = [(c, str(a.schema[c]), str(b.schema[c])) for c in keep
             if a.schema[c] != b.schema[c]]
    if types:
        note += f' types {types[:3]}'
    return sum(x.values()), sum(y.values()), cols, note


def post(build, lake):
    """The VFC reads a numeric part code as a number: leading zeros go. Not
    for fact days a month file holds: those month files keep the zeros."""
    changed = 0
    for rel, path in build_files(build):
        if lake_part(lake, rel)[1].name != path.name:
            continue
        frame = pl.read_parquet(path)
        if 'PartName' not in frame.columns:
            continue
        bad = pl.col('PartName').str.contains(r'^0+\d+$').fill_null(False)
        if not frame.filter(bad).height:
            continue
        short = pl.col('PartName').str.replace(r'^0+(\d)', '${1}')
        fixes = []
        if 'Product Key' in frame.columns:
            fixes.append(pl.when(bad).then(
                pl.col('Product Key').str.replace(r' 0+(\d+)$', ' ${1}'))
                .otherwise(pl.col('Product Key')).alias('Product Key'))
        fixes.append(pl.when(bad).then(short)
                     .otherwise(pl.col('PartName')).alias('PartName'))
        frame.with_columns(fixes).write_parquet(path)
        changed += 1
    print(f'part codes fixed in {changed} files')


def compare(build, lake):
    same = 0
    summary = collections.defaultdict(lambda: [0, 0, 0, set(), set()])
    for rel, path in build_files(build):
        old, _ = lake_part(lake, rel)
        new = pl.read_parquet(path)
        if old is None:
            print(f'  NOT IN LAKE {rel.as_posix()} rows {new.height}')
            continue
        x, y, cols, note = diff(old, new)
        if not x and not y:
            same += 1
        else:
            day = DAY_FILE.search(path.name)
            s = summary[(rel.parts[0], tuple(cols))]
            s[0] += 1
            s[1] += x
            s[2] += y
            s[3].add(day.group(1)[5:] if day else path.name)
        if note and 'types' not in note:
            print(f'  {rel.as_posix()} {note}')
    print(f'{same} of {sum(1 for _ in build_files(build))} files equal')
    for (table, cols), s in sorted(summary.items()):
        print(f'  {table}: {s[0]} files, rows only first {s[1]}, only build '
              f'{s[2]}, columns {list(cols)[:12]}, days {sorted(s[3])}')


def stage(build, lake, control, out):
    """Upload only what the correction changed (build differs from control).
    A fact day held by the month file is swapped inside that month file."""
    months = {}
    upload, backup = out / 'upload' / 'report', out / 'backup' / 'report'
    root = lake / 'eu_report' / 'report'
    listed = []

    def keep(path):
        target = backup / path.relative_to(root)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, target)

    for rel, path in build_files(build):
        new = pl.read_parquet(path)
        before = control / 'report' / rel
        if before.exists():
            x, y, _, _ = diff(pl.read_parquet(before), new)
            if not x and not y:
                continue
        old, held = lake_part(lake, rel)
        if old is None:
            print(f'  new file, not in lake: {rel.as_posix()}')
        if held.name == path.name:
            if old is not None:
                x, y, _, _ = diff(old, new)
                if not x and not y:
                    continue
                keep(held)
            target = upload / rel
            if old is not None:
                write_like(new, held, target)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(path, target)
            listed.append((rel.as_posix(), old.height if old is not None
                           else 0, new.height))
        else:
            if old is not None and diff(old, new)[:2] == (0, 0):
                continue
            months.setdefault(held, []).append((rel, new))
    for month, parts in months.items():
        frame = pl.read_parquet(month)
        count = frame.height
        for rel, new in parts:
            found = DAY_FILE.search(rel.name)
            hit = ((pl.col('Date').cast(pl.Utf8).str.slice(0, 10)
                    == found.group(1))
                   & (pl.col('Record Type') == RECORD[found.group(2)]) & REAL)
            gone = frame.filter(hit.fill_null(False))
            new = new.select(frame.columns).cast(frame.schema)
            print(f'  month swap {found.group(1)} {found.group(2)}: '
                  f'{gone.height} -> {new.height} rows')
            frame = pl.concat([frame.filter(~hit.fill_null(False)), new])
        keep(month)
        rel = month.relative_to(root)
        write_like(frame, month, upload / rel)
        listed.append((rel.as_posix(), count, frame.height))
    print(f'{len(listed)} files staged (path, rows before, rows after)')
    for item in sorted(listed):
        print('  ', *item)


def oee(lake, out):
    cols = ['Date', 'MachineName', 'Good Parts', 'Capacity', 'In EU Report']
    root = lake / 'eu_report' / 'report' / FACT
    new = out / 'upload' / 'report' / FACT

    def load(use_new):
        frames = []
        for path in root.rglob('*.parquet'):
            other = new / path.relative_to(root)
            frame = pl.read_parquet(other if use_new and other.exists()
                                    else path)
            if 'Record Type' in frame.columns:
                frame = frame.filter(pl.col('Record Type') == 'Plan')
            if frame.height:
                frames.append(frame.select(cols).with_columns(
                    pl.col('Date').cast(pl.Utf8).str.slice(0, 10),
                    pl.col('Good Parts', 'Capacity').cast(pl.Float64),
                    pl.col('In EU Report').cast(pl.Utf8)))
        return pl.concat(frames).filter(
            pl.col('In EU Report').str.to_lowercase() == 'true')

    for label, use_new in (('before', False), ('after', True)):
        frame = load(use_new)
        for name, lo, hi in (('Nov', '2026-11-01', '2026-11-30'),
                             ('1-2 Dec', '2026-12-01', '2026-12-02')):
            part = frame.filter(pl.col('Date').is_between(
                pl.lit(lo), pl.lit(hi)))
            good, cap = part['Good Parts'].sum(), part['Capacity'].sum()
            print(f'{label} {name}: Good {good:.0f} Capacity {cap:.0f} '
                  f'OEE {100 * good / cap:.3f}%')


def source(old, new, out):
    count = 0
    for path in sorted(new.rglob('*.csv')):
        rel = path.relative_to(new)
        before = old / rel
        if not before.exists():
            continue
        was = collections.Counter(before.read_bytes().splitlines())
        if was == collections.Counter(path.read_bytes().splitlines()):
            continue
        day = path.stem[-10:]
        side = '-dec' if day[5:7] == '12' else ''
        for folder, item in (('backup', before), ('upload' + side, path)):
            target = out / folder / 'source' / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(item, target)
        count += 1
    print(f'{count} source files staged')


def self_check():
    a = pl.DataFrame({'a': [1, 1, 2], 'loaded_at': [1, 2, 3]})
    b = pl.DataFrame({'a': [1, 2, 2], 'loaded_at': [9, 9, 9]})
    assert diff(a, b)[:3] == (1, 1, ['a'])
    assert diff(a, a)[:2] == (0, 0)


if __name__ == '__main__':
    self_check()
    command = sys.argv[1]
    args = []
    for item in sys.argv[2:]:
        if item.startswith('ignore='):
            IGNORE.extend(item[7:].split(','))
        else:
            args.append(pathlib.Path(item))
    {'post': post, 'source': source, 'compare': compare, 'stage': stage, 'oee': oee}[command](*args)
