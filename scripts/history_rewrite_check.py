"""Checks <work>/out against the lake copy (read only) and writes
<work>/check.json for the report.
Run: python history_rewrite_check.py <lake copy> <work>
"""
import collections
import glob
import json
import os
import sys

import polars as pl

LAKE, WORK = sys.argv[1], sys.argv[2]
OUT = os.path.join(WORK, "out")
TABLES = ["Plan_OPT_EU", "Daily_Losses_EU", "EU_OEE_Fact"]
EXACT = ["Total Time", "Planned OpT", "OEE Time", "Duration"]
result = {"fail": [], "changed": {}, "kpi": [], "info": {}}


def fail(text):
    result["fail"].append(text)
    print("FAIL", text)


def load(base, table):
    files = sorted(glob.glob(os.path.join(base, "eu_report", "report", table,
                                          "site=*", "*.parquet")))
    return {os.path.relpath(f, base): f for f in files}


def naive(d):
    """The writers differ only in the UTC flag of a timestamp (the lake
    already mixes both): compare the stored clock values."""
    return d.with_columns([
        pl.col(c).dt.replace_time_zone(None) for c, t in d.schema.items()
        if isinstance(t, pl.Datetime) and t.time_zone])


def total(d, col):
    return d[col].cast(pl.Float64).sum() if col in d.columns else 0.0


# 1. files, schema, untouched columns
changed = collections.Counter()
frames = {"old": [], "new": []}
for table in TABLES:
    a, b = load(LAKE, table), load(OUT, table)
    if set(a) != set(b):
        fail("%s: file list differs" % table)
    schemas = set()
    for rel in sorted(a):
        old = naive(pl.read_parquet(a[rel]))
        new = naive(pl.read_parquet(b[rel]))
        site = rel.split("site=")[1].split(os.sep)[0]
        schemas.add(tuple((c, str(t)) for c, t in new.schema.items()))
        if old.columns != new.columns:
            fail("%s: columns differ" % rel)
        for c, t in new.schema.items():
            if c in EXACT:
                if t != pl.Float64:
                    fail("%s: %s is %s" % (rel, c, t))
            elif old.schema[c] != t:
                fail("%s: type of %s changed" % (rel, c))
        for col in ("Good Parts", "Capacity", "Volume Total"):
            if col == "Volume Total":
                continue
            if abs(total(old, col) - total(new, col)) > 0.5:
                fail("%s: sum of %s changed" % (rel, col))
        left, right = old, new
        if old.height != new.height:
            changed[(site, table, "(rows added)")] += new.height - old.height
        if site == "Chartres" and table != "Plan_OPT_EU":
            # losses are replaced whole: every other row must be identical
            keep = pl.col("Data Source") == "Filler"
            if table == "EU_OEE_Fact":
                keep = keep | (pl.col("Record Type") != "Loss")
            left, right = old.filter(keep), new.filter(keep)
            cast = [pl.col(c).cast(pl.Float64) for c in EXACT
                    if c in left.columns]
            if not left.with_columns(cast).equals(right):
                fail("%s: a row that is not a loss changed" % rel)
        elif site == "Hull" and old.height != new.height:
            # the added micro stoppages sit at the end of the file
            right = new.head(old.height)
            extra = new.slice(old.height)
            if extra.filter(pl.col("Breakdown Types")
                            != "Micro Stoppage").height:
                fail("%s: an added row is not a micro stoppage" % rel)
        if left.height == right.height and not (
                site == "Chartres" and table != "Plan_OPT_EU"):
            for c in right.columns:
                x, y = left[c], right[c]
                if c in EXACT:
                    x = x.cast(pl.Float64)
                n = int((~x.eq_missing(y)).sum())
                if n:
                    changed[(site, table, c)] += n
        if table == "EU_OEE_Fact":
            frames["old"].append(old)
            frames["new"].append(new)
    if len(schemas) != 1:
        fail("%s: %d different schemas" % (table, len(schemas)))
    else:
        print("ok  %s: %d files, one schema" % (table, len(b)))
for (site, table, col), n in sorted(changed.items()):
    result["changed"].setdefault(site, {}).setdefault(table, {})[col] = n
    print("   changed", site, table, col, n)

# 2. KPIs of the fact, as the workbook computes them
KEEP = ["Record Type", "Date", "SiteName", "MachineName", "In EU Report",
        "Capacity", "Good Parts", "Loss Units", "OEELossLvl3Group",
        "OEELossLvl3SubGroup", "Duration", "Value", "Loss Target",
        "Data Source", "ShiftName"]


def fact(which):
    d = pl.concat([f.select(KEEP).with_columns(
        pl.col("Duration").cast(pl.Float64)) for f in frames[which]],
        how="vertical_relaxed")
    return d.with_columns(pl.col("Date").dt.strftime("%Y-%m").alias("m"))


def kpi(d, by):
    loss = pl.col("Record Type") == "Loss"
    un = pl.col("OEELossLvl3Group").is_in(["Unplanned Loss", "Not Logged"])
    return (d.filter(pl.col("In EU Report")).group_by(by).agg(
        pl.col("Good Parts").sum().alias("good"),
        pl.col("Capacity").sum().alias("cap"),
        pl.col("Loss Units").filter(
            loss & (pl.col("OEELossLvl3Group") == "Planned Loss"))
        .sum().alias("p"),
        pl.col("Loss Units").filter(loss & un).sum().alias("u"),
        pl.col("Loss Units").filter(
            loss & (pl.col("OEELossLvl3SubGroup") == "Minor Stops"))
        .sum().alias("minor"),
        pl.col("Duration").filter(loss).sum().alias("min"),
        ((pl.col("OEELossLvl3Group") == "Unplanned Loss") & loss)
        .sum().alias("events"),
        pl.col("Duration").filter(
            loss & (pl.col("OEELossLvl3Group") == "Unplanned Loss"))
        .sum().alias("umin"),
    ).filter(pl.col("cap") > 0).with_columns(
        (100 * pl.col("good") / pl.col("cap")).alias("OEE"),
        (100 * pl.col("p") / pl.col("cap")).alias("PDT"),
        (100 * pl.col("u") / pl.col("cap")).alias("UPDT"),
        (100 * pl.col("minor") / pl.col("cap")).alias("Minor"),
        (pl.col("umin") / pl.col("events")).alias("MTTR"),
    ).with_columns(
        (100 - pl.col("OEE") - pl.col("PDT") - pl.col("UPDT"))
        .alias("Uncounted")
    ).sort(by))


old, new = fact("old"), fact("new")
for label, flt in [
        ("2026-10", pl.col("m") == "2026-10"),
        ("2026 Jan-Oct", (pl.col("Date") >= pl.date(2026, 1, 1))
         & (pl.col("Date") <= pl.date(2026, 10, 31)))]:
    a = kpi(old.filter(flt), ["SiteName"])
    b = kpi(new.filter(flt), ["SiteName"])
    for x, y in zip(a.to_dicts(), b.to_dicts()):
        result["kpi"].append({"period": label, "site": x["SiteName"],
                              "old": x, "new": y})
        print(label, x["SiteName"], " ".join(
            "%s %.2f->%.2f" % (k, x[k] or 0, y[k] or 0)
            for k in ("OEE", "PDT", "UPDT", "Uncounted", "Minor", "MTTR")))

# 3. Chartres, October, per line (to compare with the Breakfast Report)
oct_c = new.filter((pl.col("SiteName") == "Chartres")
                   & (pl.col("m") == "2026-10"))
c = kpi(oct_c, ["MachineName"]).with_columns(
    (pl.col("OEE") + pl.col("PDT") + pl.col("UPDT")).alias("sum"))
result["info"]["chartres_lines"] = {
    r["MachineName"]: round(r["sum"], 2) for r in c.to_dicts()}
c = kpi(oct_c, ["SiteName"])
result["info"]["chartres_site"] = {
    k: round(c[k][0], 2) for k in ("OEE", "PDT", "UPDT", "Uncounted")}
print("Chartres Oct lines", result["info"]["chartres_lines"])
print("Chartres Oct site", result["info"]["chartres_site"])

# 4. loss targets: Value and Loss Target agree
for site in ("Chartres", "Hull", "Nottingham", "Weinheim"):
    for which, d in (("old", old), ("new", new)):
        x = d.filter((pl.col("SiteName") == site)
                     & (pl.col("Record Type") == "Loss")
                     & (pl.col("Data Source") != "Filler"))
        a = x.filter(pl.col("Loss Target").is_not_null()
                     & pl.col("Value").is_null()).height
        b = x.filter((pl.col("Value") / 100 - pl.col("Loss Target")).abs()
                     > 1e-4).height
        n = x.filter(pl.col("Value").is_null()).height
        result["info"].setdefault("targets", {}).setdefault(site, {})[which] = {
            "target_no_value": a, "disagree": b, "no_value": n,
            "rows": x.height}
        print("targets", site, which, "target without Value", a,
              "disagree", b, "no Value", n, "of", x.height)
# mean loss target the workbook shows (Value), per site and sub group
for site in ("Hull", "Nottingham", "Chartres"):
    def mean(d):
        x = d.filter((pl.col("SiteName") == site) & (pl.col("m") == "2026-10")
                     & (pl.col("Record Type") == "Loss")
                     & pl.col("Value").is_not_null())
        return {r[0]: r[1] for r in x.group_by("OEELossLvl3SubGroup")
                .agg(pl.col("Value").mean()).iter_rows()}
    a, b = mean(old), mean(new)
    moved = {k: [None if a.get(k) is None else round(a[k], 3),
                 None if b.get(k) is None else round(b[k], 3)]
             for k in set(a) | set(b)
             if a.get(k) is None or b.get(k) is None
             or abs(a[k] - b[k]) > 0.005}
    result["info"].setdefault("target_moved", {})[site] = moved
    print("target moved 2026-10", site, moved)

# 4b. Hull micro stoppages, and seconds in the loss times
micro = new.filter((pl.col("SiteName") == "Hull")
                   & (pl.col("Record Type") == "Loss")
                   & (pl.col("OEELossLvl3SubGroup") == "Minor Stops"))
base = old.filter((pl.col("SiteName") == "Hull")
                  & (pl.col("Record Type") == "Loss")
                  & (pl.col("OEELossLvl3SubGroup") == "Minor Stops"))
result["info"]["hull_minor"] = {
    "old_rows": base.height, "new_rows": micro.height,
    "no_units": micro.filter(pl.col("Loss Units").is_null()).height
    - base.filter(pl.col("Loss Units").is_null()).height,
    "units_per_min_old": base["Loss Units"].sum() / base["Duration"].sum(),
    "units_per_min_new": micro["Loss Units"].sum() / micro["Duration"].sum()}
print("hull minor stops", result["info"]["hull_minor"])
for site in ("Hull", "Nottingham", "Chartres"):
    x = new.filter((pl.col("SiteName") == site)
                   & (pl.col("Record Type") == "Loss")
                   & (pl.col("Duration") > 0))
    n = x.filter((pl.col("Duration") % 1).abs() > 1e-9).height
    result["info"].setdefault("fraction_rows", {})[site] = [n, x.height]
    print("loss rows with seconds", site, n, x.height)

# 5. same day of one line in a month file and a day file (counted twice)
for which, table in (("old", LAKE), ("new", OUT)):
    seen = collections.defaultdict(set)
    for rel, f in load(table, "EU_OEE_Fact").items():
        d = pl.read_parquet(f, columns=["Record Type", "Date",
                                        "Unique Machine Name", "Data Source"])
        for k in d.filter(pl.col("Data Source") != "Filler").unique(
                ["Record Type", "Date", "Unique Machine Name"]).iter_rows():
            seen[k[:3]].add(rel)
    n = sum(1 for v in seen.values() if len(v) > 1)
    result["info"].setdefault("two_files", {})[which] = n
    print("fact day-lines in two files,", which, n)

with open(os.path.join(WORK, "check.json"), "w", encoding="utf-8") as fh:
    json.dump(result, fh, indent=1, default=str)
print("FAILS", len(result["fail"]))
