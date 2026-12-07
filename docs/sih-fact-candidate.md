# Candidate EU_OEE_Fact from SIH (local routine)

| At a glance | |
|---|---|
| **What** | The `EU_OEE_Fact` rows built from Insights Hub (SIH) alone, for every EU line that has data in SIH, written next to the live fact so a second Tableau workbook can read them and SIH can be compared with the live report |
| **Writes** | `eu_report/candidate/sih/EU_OEE_Fact/site=<Site>/EU_OEE_Fact_<YYYY-MM-DD>_<plan\|tu\|loss\|rr>_sih.parquet` (same 65 columns and parquet types as the live day files; a rerun of a day replaces the file). Helpers: `eu_report/candidate/sih/SIH_vs_Live_Day/SIH_vs_Live_Day_<day>.parquet` and `eu_report/candidate/sih/SIH_Line_Quality/SIH_Line_Quality.csv` |
| **Runs** | On this PC, not in the VFC (rules still change often). Windows task `SIH fact candidate`: daily 13:00 PC time (UTC+7 = 06:00 UK winter, 07:00 UK summer), needs a logged-on user, one successful run per day. Do not click in its window (a selection pauses the run). Register once: `powershell -ExecutionPolicy Bypass -File scripts\sih-fact-routine-task.ps1` |
| **Window** | The last 30 production days up to yesterday, every run: fed lines get their shift entries weeks after the shift |
| **Calls** | Read only (GET, token, `evaluateKPIs`). The only write is the upload to `eu_report/candidate/sih` (user's standing OK, 2026-12-02); never to `eu_report/report` |
| **Status** | Built 2026-12-02. Backfill 1 Oct - 30 Nov uploaded from `samples/sih-extract`; first routine run 2026-12-02 |

## Run by hand
| Job | Command |
|---|---|
| Routine (window, upload) | `node scripts/sih-fact-routine.js [force] [upload=no] [from=YYYY-MM-DD to=YYYY-MM-DD]` |
| Build only, from an extract folder | `python scripts/sih-fact-build.py <extract dir> parquet/sih_fact/candidate-sih [from=] [to=]` |
| Check + helper tables | `python scripts/sih-fact-check.py <extract dir> parquet/sih_fact/candidate-sih` (exit 1 = no upload) |
| Upload what the last build wrote | `node scripts/datalake-upload-tree.js parquet/sih_fact/candidate-sih eu_report/candidate/sih --overwrite --only parquet/sih_fact/candidate-sih/written.txt` |

Log: `logs/sih-fact-routine.log`. Each run keeps its raw SIH answers in `samples/sih-daily/<day>_<ms>/` (delete old ones by hand). `parquet/sih_fact/candidate-sih/` is the local copy of everything uploaded.

## Steps of a run
1. `sih-extract.js setup | coverage | extract | lake` with `out=<run folder>`: assets and their setup, hourly KPIs, stops, product and shift tags per hour, the live fact files of the months.
2. `sih-manual-inputs.js dir=<run folder>`: the shift entries (only for the line class).
   Then `sih-hourly-comments.js dir=<run folder>`: the `OEE_Hourly_Entry` time series of the manual lines, saved without `ActorEmail`. A failed read stops the run.
3. `sih-compare.py <run folder>`: SIH day values against live (`compare/long.csv`).
4. `sih-fact-build.py`: the fact rows (rules below).
5. `sih-fact-check.py`: schema equal to a live VFC day file, Plan sums per line and day equal the SIH day values of step 3, then the two helper tables. A failed check stops the run before the upload.
6. Upload of the files of this run.

## Build rules
| Item | Rule |
|---|---|
| Lines | Every configured SIH line asset of Chartres, Hull, Nottingham, Weinheim, Tuzla (Mira not yet). `B2 New` is not written: `B2 Line` already holds `B2 Auto` (user: every B2 variant is B2) |
| Days | Production day in the site's own time zone from 06:00 (Chartres 05:00); SIH's asset zone is ignored (Hull is set to Berlin). A line-day is written only when SIH shows parts or used time (the 24 h calendars give operational time on empty days) |
| MachineName | Live name: Chartres without the dash (`HOME-1` -> `HOME1`), Weinheim `L3` -> `Line 3`, `B2 Line` -> `B2 Auto`, others unchanged |
| Plan | One row per day, shift and product. Hour values split over the products of the hour by operational time. Good / Defect Parts, Total Time (total minus not scheduled), Planned OpT (operational time), OEE Time (used operational time) in minutes, Capacity = op minutes x design speed, Downtime Units = downtime minutes x speed, OEE = OEE Time / Planned OpT, Target = Capacity |
| Time Utilisation | One row per line-day: the same times summed, `All Time` = hours of the day x 60 (1500 on the clock-change day) |
| Loss | One row per SIH stop (minutes). Group: `Planned Loss` when the reason path starts with `PDT` or a planned root, `Not Logged` for the bare default reason, else `Unplanned Loss`. Sub group = first path level (second for a planned path with three levels). Manual lines: planned stops exist only as the KPI `Planned stops`, written as one row per shift with sub group `Planned stops (SIH KPI)` |
| Run Rate | Per day, shift and product: hours with parts, their parts, design speed x 60 per such hour |
| ShiftName | SIH shift tag of the hour, translated to the live name of the same line where the live fact has a shift starting in an hour with that tag (most common pair wins); else the SIH tag. Hull: `Shift Colour` = ShiftName |
| PartName | SIH product name (not the description: Chartres and Nottingham descriptions hold notes) |
| Reference columns | Dept, Area, Product Type, AreaName, In EU Report and the month targets (UPDT / PDT / OEE Target, loss Value / Loss Target by `Loss Target Key`) copied from the live fact of the same line. A line not in the live fact gets `In EU Report` false |
| Not filled | Brand, Unit Size, Unit Count/Format, Extra Info (need the Format List by Product Key: SIH product names differ), Breakdown Types, Batch ID |
| Comment | Loss rows only. Each hourly comment goes once, to the first stop with the same `reasonId` whose period holds its time; several are joined with `; `. Nothing is filtered (`bridge:` text stays). Not placed: speed entries (no reason) and comments whose reason has no stop row (about a quarter of the reasoned ones, 2026-12-04) |
| Data Source | `SIH` |

## Helper tables
- `SIH_vs_Live_Day`: one row per SIH asset, day and measure (Good Parts, Planned OpT, OEE Time, Defect Parts): SIH, Live, Difference, Status (`match` within 1 % or 1 unit, `close (5 %)`, `differs`, `only SIH`, `only live`).
- `SIH_Line_Quality.csv`: one row per SIH asset: Class (connected; manual typed / fed by a script / typed and fed / test-like / no entries; not configured), entries and how many were created over 48 h after their shift, match % of Good Parts, OEE Time, Planned OpT over all days built so far, `Strong From` (first day after which SIH has a value on at least 80 % of the days live has parts), `Written to fact`.

## Known gaps (where to look first)
- Planned OpT: SIH calendars run 24 h, so idle shifts carry operational time (rows with 0 parts and full Planned OpT). Match 0-4 % on fed lines, Hull 55-87 %.
- Nottingham bulk-fed lines: within 5 % on most days, within 1 % on few (shift split of the feed, odd end times like 04:45:42).
- Chartres: SIH mostly empty before mid November; late November still differs on most days.
- Shift names: the SIH crew calendar can disagree with live (Hull GT4 2026-11-20: SIH Gold, live Green).
- `Defect Parts`: in the sums but not in the comparison scores yet.

## Gotchas
- `polars.read_parquet_schema` loses the UTC flag of the VFC files; the check compares pyarrow schemas.
- Polars writes `large_string`; the build writes plain `string` like the VFC.
- Port to the VFC only when the rules stop changing; the file names and columns stay the same.
