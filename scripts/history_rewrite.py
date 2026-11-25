"""History rewrite of 2026-11-26. Local only: reads the lake copy and the
rebuilds, writes <work>/out (every file of the three changed tables) and
<work>/notes.json. Nothing is uploaded.

It patches the REAL lake files, so only the intended columns can change.
  Hull, Nottingham: seconds (rebuild old rules vs new rules, matched row by
    row), Hull micro stoppages added, 'Beakdown' typo, loss target Value,
    empty Brand/size filled (Nottingham).
  Chartres: loss rows replaced from the converter run, per line and day, only
    where plan, time and loss minutes still equal the lake.
  All sites: the four time columns become DOUBLE.

Run: python history_rewrite.py <lake copy> <work> <chartres run>
"""
import collections
import csv
import datetime as dt
import glob
import json
import os
import re
import sys

import pyarrow as pa
import pyarrow.parquet as pq

LAKE, WORK, RUN = sys.argv[1], sys.argv[2], sys.argv[3]
REPORT = os.path.join(LAKE, "eu_report", "report")
OUT = os.path.join(WORK, "out")
TABLES = ["Plan_OPT_EU", "Daily_Losses_EU", "EU_OEE_Fact"]
EXACT = ["Total Time", "Planned OpT", "OEE Time", "Duration"]
FORMAT = ["Brand", "Unit Size", "Unit Count/Format", "Extra Info"]
PROVIDEAM = ["Hull", "Nottingham"]
EPOCH = dt.date(1970, 1, 1)
VFC_FROM = "202611"
notes = collections.defaultdict(collections.Counter)
lists = collections.defaultdict(list)


def note(site, text, n=1):
    notes[site][text] += n


def plain(v):
    """Date -> day number, datetime -> ms: the form of the stage rows."""
    if isinstance(v, dt.datetime):
        return int((v.replace(tzinfo=None) - dt.datetime(1970, 1, 1))
                   / dt.timedelta(milliseconds=1))
    if isinstance(v, dt.date):
        return (v - EPOCH).days
    return v


def iso(day):
    return (EPOCH + dt.timedelta(days=day)).isoformat()


def read(path):
    """-> (schema with the DOUBLE columns, rows as plain dicts)."""
    t = pq.read_table(path)
    schema = t.schema.remove_metadata()
    for name in EXACT:
        i = schema.get_field_index(name)
        if i >= 0:
            schema = schema.set(i, pa.field(name, pa.float64()))
    rows = [{k: plain(v) for k, v in r.items()} for r in t.to_pylist()]
    for r in rows:
        for name in EXACT:
            if r.get(name) is not None:
                r[name] = float(r[name])
    return schema, rows


def write(path, schema, rows):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    arrays = [pa.array([r.get(f.name) for r in rows], type=f.type)
              for f in schema]
    pq.write_table(pa.Table.from_arrays(arrays, schema=schema), path,
                   compression="snappy")


# ------------------------------------------------------------ report <-> fact
def as_report(row, fact):
    """The names of the report tables, whatever the source file is."""
    if not fact:
        return row
    out = dict(row)
    if row.get("Record Type") == "Loss":
        out["Date"], out["ShiftStartDate"] = row["Event Date"], row["Date"]
        out["target"] = row["Loss Target"]
    return out


def loss_key(r):
    return (r["Date"], r["Time"], r["MachineName"], r["Volume Key"],
            r["Equipment"])


def plan_key(r):
    return (r["Date"], r["MachineName"], r["ShiftName"], r["PartName"],
            r["ShiftStartTime"], r["Good Parts"],
            round(r["Capacity"] or 0, 3))


# ------------------------------------------------------------------ rebuilds
def stage(version, table, site):
    rows = []
    for kind in ("m", "d"):
        pattern = os.path.join(WORK, version + "-" + kind, "stage", table,
                               "site=" + site, "*.json")
        for f in sorted(glob.glob(pattern)):
            with open(f, encoding="utf-8") as fh:
                rows += json.load(fh)["rows"]
    return rows


def pairs(site, table):
    """key -> list of (old row, new row); and the rows only the new has."""
    old = stage("old", table, site)
    new = stage("new", table, site)
    micro = []
    if table == "Daily_Losses_EU" and site == "Hull":
        micro = [r for r in new if r["Breakdown Types"] == "Micro Stoppage"]
        new = [r for r in new if r["Breakdown Types"] != "Micro Stoppage"]
    key = loss_key if table == "Daily_Losses_EU" else plan_key
    if len(old) != len(new):
        raise SystemExit("%s %s: old %d new %d" % (site, table, len(old),
                                                   len(new)))
    out = collections.defaultdict(list)
    for a, b in zip(old, new):
        if key(a) != key(b):
            raise SystemExit("%s %s: old/new order differs" % (site, table))
        out[key(a)].append((a, b))
    note(site, "%s rows rebuilt" % table, len(old))
    return out, micro


def close(a, b):
    if a is None or b is None:
        return a is None and b is None
    return abs(a - b) <= 1e-6 * max(1.0, abs(a))


# ---------------------------------------------------------------- glidepaths
def glidepath(site):
    """(line, bucket, 'dd/mm/yyyy') -> percent points."""
    out = {}
    # The lake still holds the older "Add Updates Inside" files. The history
    # was built with the 2026-10-30 files, kept under sharepoint/.
    folder = os.path.join("sharepoint", "reference", "glidepaths",
                          "site=" + site)
    path = glob.glob(os.path.join(folder, "*20261030*.csv"))[0]
    with open(path, encoding="utf-8-sig") as fh:
        for r in csv.DictReader(fh):
            bucket = r["OEE Bucket"].strip()
            if bucket == "In process Quality":
                bucket = "In Process Quality"
            for col, v in r.items():
                if col and "/" in col and (v or "").strip():
                    out[(r["Line"].strip(), bucket, col)] = float(v)
    return out


def set_target(r, glide, fact, site, tag):
    """History: the 30 Oct glidepath, else the row's own Value. VFC months:
    the row's own Value only. The stored target (fraction) follows it."""
    name = "Loss Target" if fact else "target"
    month = (r.get("Loss Target Key") or "")[-10:]
    # VFC-written months keep the lake's target files (intended, 2026-11-26)
    vfc = month[6:] + month[3:5] >= VFC_FROM
    pct = None if vfc else glide.get(((r["MachineName"] or "").strip(),
                                      r.get("OEELossLvl3SubGroup"), month))
    if pct is None:
        pct = r.get("Value")
    if not close(r.get("Value"), pct):
        note(site, tag + (": visible target added" if r.get("Value") is None
                          else ": visible target changed"))
    want = None if pct is None else round(pct / 100, 6)
    if r.get(name) is not None and want is None:
        note(site, tag + ": old stored target cleared (no current target)")
    r["Value"] = pct
    r[name] = want


# ------------------------------------------------------------- Hull, Notts
def patch_rows(rows, fact, site, tag, plan_map, loss_map, used, glide):
    for r in rows:
        kind = r.get("Record Type") if fact else (
            "Plan" if tag == "Plan_OPT_EU" else "Loss")
        if kind == "Run Rate":
            continue
        if r.get("Data Source") == "Filler":
            continue
        if kind not in ("Plan", "Loss"):
            continue
        view = as_report(r, fact)
        table = loss_map if kind == "Loss" else plan_map
        key = loss_key(view) if kind == "Loss" else plan_key(view)
        columns = ["Duration"] if kind == "Loss" else EXACT[:3]
        found = table.get(key)
        index = used[(tag, key)]
        used[(tag, key)] += 1
        match = None
        if found:
            match = found[min(index, len(found) - 1)]
            old = match[0]
            if any(not close(view[c], old[c]) for c in columns):
                match = None
                note(site, "%s %s: lake value differs from the old-rule "
                           "rebuild, type change only" % (tag, kind))
        else:
            note(site, "%s %s: no row in the rebuild, type change only"
                 % (tag, kind))
        if match:
            old, new = match
            for c in columns:
                r[c] = None if new[c] is None else float(new[c])
            if kind == "Loss":
                if close(r["Loss Units"], old["Loss Units"]):
                    r["Loss Units"] = new["Loss Units"]
                elif old["Duration"]:
                    r["Loss Units"] = (r["Loss Units"] or 0) * \
                        new["Duration"] / old["Duration"]
                    note(site, tag + ": Loss Units scaled (lake differs)")
                else:
                    note(site, tag + ": Loss Units kept (lake differs)")
            if site == "Nottingham":
                for c in FORMAT:
                    if r.get(c) is None and new.get(c) is not None:
                        r[c] = new[c]
                        if c == "Brand":
                            note(site, tag + ": Brand filled")
            note(site, "%s %s: rows with exact time" % (tag, kind))
        if kind == "Loss":
            if r.get("Breakdown Types") == "Beakdown - Mechanical":
                r["Breakdown Types"] = "Breakdown - Mechanical"
                note(site, tag + ": Beakdown typo fixed")
            set_target(r, glide, fact, site, tag)


def dim_lines():
    path = os.path.join(REPORT, "Dim", "Machine_Names_EU.csv")
    with open(path, encoding="utf-8-sig") as fh:
        return {r["Unique Machine Name"].strip(): r for r in csv.DictReader(fh)}


def to_fact(row, schema, dim):
    r = dict(row)
    r["Record Type"] = "Loss"
    r["Event Date"], r["Date"] = row["Date"], row["ShiftStartDate"]
    r["Shift Colour"] = row.get("Shift colour")
    r["Loss Target"] = row.get("target")
    listed = dim.get((row["Unique Machine Name"] or "").strip())
    r["In EU Report Source"] = row.get("In EU Report")
    r["In EU Report"] = listed is not None
    if listed:
        for c in ("Dept", "Area", "Product Type"):
            if (listed.get(c) or "") != "":
                r[c] = listed[c]
    return {f.name: r.get(f.name) for f in schema}


def day_of_name(path):
    m = re.search(r"_(\d{4}-\d{2}(?:-\d{2})?)(?=[_.])", os.path.basename(path))
    return m.group(1) if m else None


# ------------------------------------------------------------------ Chartres
def chartres_run(table):
    rows = []
    pattern = os.path.join(RUN, "report", table, "site=Chartres", "*.parquet")
    for f in sorted(glob.glob(pattern)):
        if "filler" in os.path.basename(f):
            continue
        rows += read(f)[1]
    out = collections.defaultdict(list)
    for r in rows:
        out[(r["Date"], r["MachineName"])].append(r)
    return out


def minutes_by(rows, column):
    c = collections.Counter()
    for r in rows:
        v = r.get(column) or 0
        if v > 0:
            c[(r.get("OEELossLvl3Desc"),)] += round(v)
    return sum(c.values())


def chartres_ok(files):
    """(day, line) whose plan, time and loss minutes the run still matches."""
    lake = {"Plan_OPT_EU": collections.defaultdict(list),
            "Time_Utilisation_EU": collections.defaultdict(list),
            "Daily_Losses_EU": collections.defaultdict(list)}
    for table, keep in lake.items():
        pattern = os.path.join(REPORT, table, "site=Chartres", "*.parquet")
        for f in glob.glob(pattern):
            if "filler" in os.path.basename(f):
                continue
            for r in read(f)[1]:
                keep[(r["Date"], r["MachineName"])].append(r)
    run = {t: chartres_run(t) for t in lake}
    ok, bad = set(), {}
    keys = set(lake["Time_Utilisation_EU"]) | set(lake["Daily_Losses_EU"])
    for k in keys:
        why = []
        if k not in run["Time_Utilisation_EU"]:
            why.append("day not in the local workbooks")
        else:
            checks = [
                ("plan capacity", "Plan_OPT_EU", "Capacity"),
                ("good parts", "Plan_OPT_EU", "Good Parts"),
                ("opening time", "Time_Utilisation_EU", "Total Time Total"),
                ("time used", "Time_Utilisation_EU", "OEE Time Total")]
            for label, table, col in checks:
                a = sum(r.get(col) or 0 for r in lake[table].get(k, []))
                b = sum(r.get(col) or 0 for r in run[table].get(k, []))
                if abs(a - b) > 0.5:
                    why.append(label + " differs")
            a = minutes_by(lake["Daily_Losses_EU"].get(k, []), "Duration")
            b = minutes_by(run["Daily_Losses_EU"].get(k, []), "Duration")
            if a != b:
                why.append("loss minutes differ (%d lake, %d workbook)"
                           % (a, b))
        if why:
            bad[k] = ", ".join(why)
        else:
            ok.add(k)
    return ok, bad, run


def chartres_losses(table, files, ok, run, dim):
    """files: path -> (schema, rows). Replaces the loss rows of good keys."""
    fact = table == "EU_OEE_Fact"

    def is_loss(r):
        if r.get("Data Source") == "Filler":
            return False
        return not fact or r.get("Record Type") == "Loss"

    home = {}
    for path, (_, rows) in sorted(files.items()):
        for r in rows:
            if is_loss(r):
                v = as_report(r, fact)
                k = (v["ShiftStartDate"], v["MachineName"])
                if home.setdefault(k, path) != path:
                    lists["chartres two files"].append(
                        "%s %s %s" % (table, iso(k[0]), k[1]))
    before = sum(1 for s, rows in files.values() for r in rows if is_loss(r))
    for path, (schema, rows) in files.items():
        keep = []
        for r in rows:
            if is_loss(r):
                v = as_report(r, fact)
                if (v["ShiftStartDate"], v["MachineName"]) in ok:
                    continue
            keep.append(r)
        files[path] = (schema, keep)
    for k in sorted(ok):
        new = run["Daily_Losses_EU"].get(k, [])
        if not new:
            continue
        path = home.get(k)
        if path is None:
            lists["chartres rows with no file"].append(
                "%s %s %s: %d rows" % (table, iso(k[0]), k[1], len(new)))
            continue
        schema, rows = files[path]
        rows += [to_fact(r, schema, dim) if fact
                 else {f.name: r.get(f.name) for f in schema} for r in new]
    after = sum(1 for s, rows in files.values() for r in rows if is_loss(r))
    note("Chartres", table + ": loss rows before", before)
    note("Chartres", table + ": loss rows after", after)


# ---------------------------------------------------------------------- main
def main():
    dim = dim_lines()
    maps = {}
    for site in PROVIDEAM:
        plan_map, _ = pairs(site, "Plan_OPT_EU")
        loss_map, micro = pairs(site, "Daily_Losses_EU")
        maps[site] = (plan_map, loss_map, micro, glidepath(site))
    ok, bad, run = chartres_ok(None)
    note("Chartres", "line-days checked and replaced", len(ok))
    for k, why in sorted(bad.items()):
        lists["chartres kept"].append("%s %s: %s" % (iso(k[0]), k[1], why))

    for table in TABLES:
        sites = sorted(os.listdir(os.path.join(REPORT, table)))
        for folder in sites:
            site = folder[5:]
            files = {}
            for f in sorted(glob.glob(os.path.join(REPORT, table, folder,
                                                   "*.parquet"))):
                files[f] = read(f)
            note(site, table + ": files", len(files))
            if site in maps:
                plan_map, loss_map, micro, glide = maps[site]
                used = collections.Counter()
                for path, (schema, rows) in files.items():
                    if table == "Daily_Losses_EU" and "filler" in path:
                        continue
                    patch_rows(rows, table == "EU_OEE_Fact", site, table,
                               plan_map, loss_map, used, glide)
                if micro and table != "Plan_OPT_EU":
                    for m in micro:
                        set_target(m, glide, False, site, "micro rows")
                    add_micro(table, files, micro, dim, site)
            if site == "Chartres" and table != "Plan_OPT_EU":
                chartres_losses(table, files, ok, run, dim)
            for path, (schema, rows) in files.items():
                rel = os.path.relpath(path, LAKE)
                write(os.path.join(OUT, rel), schema, rows)
        print("written", table, flush=True)
    with open(os.path.join(WORK, "notes.json"), "w", encoding="utf-8") as fh:
        json.dump({"notes": notes, "lists": lists}, fh, indent=1)
    for site, c in sorted(notes.items()):
        print("==", site)
        for k, v in sorted(c.items()):
            print("  ", v, k)
    for k, v in lists.items():
        print("##", k, len(v), v[:8])


def add_micro(table, files, micro, dim, site):
    """Adds the micro stoppages to the file that holds their day."""
    fact = table == "EU_OEE_Fact"
    by_name = {}
    for path in files:
        base = os.path.basename(path)
        if "filler" in base:
            continue
        if fact and re.search(r"\d{4}-\d{2}-\d{2}_", base) and \
                "_loss_" not in base:
            continue
        by_name[day_of_name(path)] = path
    added = 0
    for r in micro:
        day = iso(r["ShiftStartDate"])
        path = by_name.get(day) or by_name.get(day[:7])
        if path is None:
            note(site, table + ": micro stoppage with no file, left out")
            continue
        schema, rows = files[path]
        rows.append(to_fact(r, schema, dim) if fact
                    else {f.name: r.get(f.name) for f in schema})
        added += 1
    note(site, table + ": micro stoppage rows added", added)


main()
