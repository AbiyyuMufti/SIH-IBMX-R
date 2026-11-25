# PBI report build: the three Tableau tables from the Provideam files in the data lake

| At a glance | |
|---|---|
| **What** | One VFC tab, `PBI report build`, that builds the three tables Tableau reads, `Plan_OPT_EU`, `Time_Utilisation_EU` and `Daily_Losses_EU`, from the Provideam CSV files in the data lake (`<root>/reference`, `<root>/pbi_report/source`), one file per site and month: `<root>/report/<table>/site=<Site>/<table>_<YYYY-MM>_provideam.parquet`. The rows of a line whose source in Config is not Provideam go to `<root>/candidate/provideam/` instead ([report-config.md](report-config.md)). No API calls |
| **Flow** | `flows/vfc-pbi-report.json` (176 nodes since the report scope lane, 2026-10-27). Generator `scripts/build-vfc-pbi-report-flow.js`, code `scripts/vfc/b*.js` (and `r5-decide` shared with the reference flow). Needs the Config tab (`1.1 CONFIG`) |
| **Status** | Step 6 (2026-10-20, the three Tableau tables) built and tested offline: `node scripts/test-vfc-pbi-report.js platform=xcelerator` (79 checks) and the old and new flow on the real files of Aug and Sep 2026 (65,507 rows, identical apart from the renames and the new columns). Run in the VFC on 2026-10-20 / 21 (Hull Sep 2026, then the backfill 2024-12 to 2026-10, all sites): checked against Segun's extracts, see NOTES "step 3" (Nottingham months to rerun). `DRY_RUN` is `true` for every table by default (the user sets it). **How to test: [pbi-report-testing.md](pbi-report-testing.md)** |
| **Tables** | `Plan_OPT_EU`, `Time_Utilisation_EU`, `Daily_Losses_EU`, see "Step 6" at the end. Until 2026-10-20 also `pbi_machine_names`, `pbi_shift_naming`, `pbi_calendar` (removed: machine names and shift patterns are lookups only, the calendar is not needed) and the month tables were called `pbi_plan_opt`, `pbi_time_utilisation`, `pbi_daily_losses` |
| **Step 4** | The lake watcher was removed on 2026-11-02 (history in "Step 4" below). Since then the tab Provideam fetch writes day files and sends the job `{sites, days}`; a day is used where a month is used ([provideam-fetch.md](provideam-fetch.md)). The backfill 2024-12 to 2026-10 is done |
| **Design** | Staging tables are never stored: the intermediate results exist only in the memory of a run. A check log (rows read and written, rows without a match) takes their place |

## Job (the inject payload)
`{"tables": [...], "sites": ["Hull", "Nottingham", "Weinheim"], "from": "2026-09", "to": "2026-10"}`. All optional: no list = all tables / all sites of `1.1 CONFIG` (since 2026-10-20 the sites and the root come from Config), no months = last month and this month (`from` and `to` are months YYYY-MM, both included; used by the month tables). **Only the tables in the job run** (a table that is not listed gets no message, whatever its `DRY_RUN`). `sites` limits the sites. An unknown table or site, or `from` after `to`, is refused before anything runs. Dry run per table: `DRY_RUN` in node `1.1 TASK SETTINGS`.

## Step 1 tables (removed 2026-10-20, kept as history)
| Table | Source | Rule (from the load queries of the report, read with `helper-pbit-outline.js`) | File |
|---|---|---|---|
| `pbi_machine_names` | `eu_report/reference/machine_names/site=<Site>/*.csv` (newest .csv of the folder) | Hull: no `GT4 - Auto`, Dept `Dries Pack` or `Liquids Pack`. Nottingham: Area `SD Packing` or `Strepsils Packing`. Weinheim: all rows. `unique_machine_name` = machine + `-` + site. One file for all sites | `pbi_machine_names/pbi_machine_names.parquet` |
| `pbi_shift_naming` | `eu_report/reference/shift_naming/site=All/*.csv` | the distinct `Shift` values (Afternoon, Blue, Day, Gold, Green, Night, Red) | `pbi_shift_naming/pbi_shift_naming.parquet` |
| `pbi_calendar` | generated | 2011-01-01 to 2050-12-31 (as the report), 14610 rows, Monday week start, week number as DAX `WEEKNUM(date, 2)` (week 1 holds 1 January, not the ISO week) | `pbi_calendar/pbi_calendar.parquet` |

A rerun replaces the file. A site without a file, or a file without the expected columns, makes the table fail: nothing is written and the log says which site (no half tables).

## Checked
- Offline test (small CSV files in a mock lake): rules, quoted commas, dry run, one table or one site per job, missing file, newest of two files, unknown table.
- Real files (`node scripts/test-vfc-pbi-report.js platform=xcelerator real out=<file>`, local `sharepoint/reference`): the machine rows are identical to the report's own `Machine Names EU` (`ReportReplica/Seguns/Machine Names EU.parquet`) for Hull, Nottingham and Weinheim: 60 rows, all 6 columns. Mira has 15 rows in the report and no file here. The shifts are the 7 expected values.

## The VFC nodes used, and what is untested
- `list objects` (path = folder with a trailing slash, answer = array of `{key, lastModified, contentSize}`, as in the lake spike), `read object`, `csv` (settings of the node the user tested: header row, one message with the array of all rows; the first test with a 30,830 row file gave `msg.payload.length` 30830).
- First VFC dry run (2026-10-15): `list objects` found the files, but `read object` answered `Error: Not Found` on the key it returned (3 Machine Names files and the shift file). Assumed cause, not seen in the VFC: the list returns the key with the tenant folder `data/ten=<tenant>/` in front and the read node wants the path without it. Fix in node `Pick the file`: the tenant folder and a leading slash are removed, and the node status shows the last 40 characters of the path it reads. The offline test lists keys with the prefix (the first version fails on it exactly like the VFC did). If the VFC still says Not Found, send the `list objects` debug output of one item (the key form).
- Still untested in the VFC: that `msg.parts` survives `list objects`, `read object` and `csv` (the join over the sites needs it).
- A folder that does not exist: what `list objects` does is not known. If it raises an error, the catch lane logs it and the table waits for the missing site item (nothing is written).

## Test runner
`scripts/lib-vfc-runner.js` got the `csv` node, the `list objects` node and the option `startPayload` (the payload of the first message). The csv parser handles quoted fields and any line end; values stay text.

## First VFC run and content check (2026-10-15)
- Dry run in the VFC: calendar 14610 rows, shift naming 7 rows, machine names 60 rows (Hull 29, Nottingham 25, Weinheim 6). So `msg.parts` survives `list objects`, `read object` and `csv` (the join over the sites worked) and the key fix works.
- Write run (user, DRY_RUN false): three files in `eu_report/pbi_report/report/`. Downloaded and read back with pandas: machine names 60 rows, no nulls, identical to the report's own Machine Names EU for the three sites, unique key unique, one `loaded_at` per run; shift names the 7 values; calendar 14610 dates 2011-01-01 to 2050-12-31, no duplicate date.
- Found: `week_number` was the ISO week, the report uses DAX `WEEKNUM(date, 2)` (week 1 holds 1 January, so 2011-01-01 is week 1 and 2024-12-30 is week 53). Fixed in `scripts/vfc/p1-build-calendar.js` (shared with the Insights Hub reference flow and the old Power BI conversion flow, rebuilt and tested); checked against an independent calculation for all 14610 dates. The calendar file in the lake from the first write run still has ISO weeks: run the calendar again.

## Step 2: pbi_plan_opt and pbi_time_utilisation (2026-10-15)
- **Source:** `eu_report/pbi_report/source/plan_opt/site=<Site>/plan_opt_YYYY-MM.csv` (normalized layer). **Output:** `eu_report/report/<table>/site=<Site>/<table>_<YYYY-MM>_provideam.parquet`, one file per site and month; a rerun replaces the month. Columns are those of `scripts/lib-pbi-schemas.js` (`planSchema`, `utilSchema`); `source_hours` is empty (it only exists for the Insights Hub flow).
- **Per site (lanes 9 to 15):** list and read the site's Glidepaths file and build the target lookup in flow context (`targets_<site>`), read the Shift Patterns file into `shiftMap`, list the month files and keep the months of the job that exist (a missing month is logged: a read node would stop on a missing file), then one message per month, one per second: read the month file, build the rows, and write both tables. Per month a check line goes to the log (rows read, kept, left out, shifts without a mapping, machines without a target). A site whose Glidepaths or Shift Patterns file is missing is logged as FAILED and skipped.
- **Plan OPT rules** (from the report queries, `helper-pbit-outline.js --table "Plan OPT H"`, N, W, "Plan OPT Provideam", "Plan OPT EU"):
  - rows without a machine name are dropped. Hull: 19 machines and `GT4 - Auto` (list in node `Build plan rows`; the name `Bosch Capsulator ` has a trailing space). Nottingham: only AreaName ` Strepsils Packing` (leading space) and `SD Packing`, not `N11 Auto`, not `S14`. Weinheim: not `N11 Auto`.
  - Unique Machine Name = machine + `-` + site. Product Key = unique name + space + part name. Weinheim: the first 8 characters of the part name are cut off (the part code). Hull: text `Gavi 12 X 150 Russian Crypto` replaced by `Gavi 12 x 150 russian Crypto`. Trailing spaces of the part name are removed (the report data has none; leading spaces stay).
  - ShiftName = the `Shift` of the Shift Patterns file for the raw name (an unknown name gives an empty shift).
  - Total Time, Planned OpT, OEE Time: `H:MM:SS` to minutes `H*60+M`, seconds dropped (as the report: it splits on `:` and keeps two parts).
  - Targets: key = unique name + month start (`01/MM/YYYY`); OEE Target = bucket `% OEE`, PDT Target = `Planned Downtime (Total)`, UPDT Target = `Unplanned Downtime (Total)` of the Glidepaths file (an empty cell gives an empty target).
  - The report drops Defect Parts, Target, OEE, ShiftStartTime; the table has the other 17 columns.
- **Time Utilisation rules:** own machine rules (Hull: the same list; Nottingham: only 23 machines and not `N11 Auto`; Weinheim: all), computed from the raw rows (not from the filtered plan rows), minutes with seconds (`H*60+M+S/60`) summed per machine and day, All Time 1440.
- **Checked against the report** (`Plan OPT EU.parquet` of the report, Dec 2024 to 18 Sep 2026, Hull, Nottingham, Weinheim, run with `node scripts/test-vfc-pbi-report.js platform=xcelerator real plan dir=<dir>` and a pandas comparison): 99.80 % of the report's 39,928 rows are identical in all 17 columns (Hull 99.71 %, Nottingham 99.85 %, Weinheim 99.96 %). What is left is data, not rules: Sep 2026 rows changed after the report's snapshot (capacity, planned time of the last days) and 57 Hull rows of December 2025 that are in the report but not in our files (the gap days). 248 rows exist only on our side, almost all of Sep 2026 (the report stops on 18 Sep and the current month file is rewritten every hour). Time Utilisation has no sample in the report folder: checked against the plan sums (difference at most the seconds rounding, 0 machine-days without a plan row, no excluded machine present, 23 Nottingham machines).
- **Mistakes found by that comparison, fixed:** the glidepath files start with a byte order mark (`\uFEFFSite Name`, no target matched: the lookup removes it and the test fixture has one now); the Weinheim part code; the trailing spaces of the part name; `N11 Auto` in the Nottingham plan filter (an earlier filter step I had missed); and the normalizer was trimming all text (see sharepoint-files.md), which broke the Nottingham area filter and the Hull exclusion `Bosch Capsulator `.
- **Not tested in the VFC yet:** flow context (`flow.set` / `flow.get`) of the lookups between the nodes of a site, `list objects` on the month folders, one month message per second for about 70 months (3 sites x 23 months, roughly 2 minutes plus the writes), memory of a month of Nottingham rows (2,700 rows).

## Step 3: pbi_daily_losses (2026-10-15)
- **Source:** the line loss month file (`line_losses_YYYY-MM.csv`, one row per stop) plus four lookups: the volume loss correction month file (loss units and time), the plan OPT month file (volume total), the Equipment Coding file of the site and the Glidepaths file (loss targets). **Output:** `eu_report/report/pbi_daily_losses/site=<Site>/pbi_daily_losses_<YYYY-MM>_provideam.parquet`. A rerun replaces the month. Job: `tables` with `pbi_daily_losses` (it can be combined with the plan OPT tables: the site setup runs once per site).
- **Flow (lanes 11 to 18):** the site setup (Glidepaths, Shift Patterns) is shared with plan OPT and ends in `Route the site`; for losses the Equipment Coding file is read, the month files of the three types are listed and stored (`have_<type>_<site>` in flow context, so a missing optional file is never read), the months of the job that have a line loss file are chosen, then per month: correction lookup, volume totals, the line loss file, `Build loss rows`, decide, parquet, month path, write. A month without a correction or plan OPT file still builds (loss units or volume total empty).
- **Columns:** those of `lossSchema` of the Insights Hub flow plus four columns the report has: `comment` (the comment text), `merged` (machine + start time), `shift_name_copy` (the raw shift name) and `volume_day_key` (machine + day, the report's `Volume Key.1`). `volume_key` holds the report's `Volume Key` (date, machine, group, subgroup, description). `batch_id` and `comment_count` are empty. `target` = `value` / 100.
- **Rules** (report queries `Daily Line Losses H`, `N`, `W`, `Daily Losses Provideam`, `Daily Losses EU`, `Volume Loss Correction H/N/W`, `Equipment Coding H/N/W`, `Targets Volume`, `Targets Losses EU`), in the order of the queries, per site:
  - duplicate stops (same machine and start time) keep the first; rows without a machine are dropped. Hull and Nottingham: rows with an empty group or `0.Review Data` and the machines `B1 - Auto`, `B4 Auto`, `B5 Auto` are dropped.
  - Duration = `H:MM:SS` to whole minutes (seconds dropped). Breakdown Types = the raw subgroup (not Weinheim). Weinheim: the first 8 characters of the part name are cut. Product Key = unique machine name + space + part name.
  - the volume key is built from the date (dd/MM/yyyy), machine, group and subgroup (after the first replacements of the site: Breakdown - Mechanical/Electrical become Breakdown; Nottingham also Planned Losses and Unplanned Losses become Planned Loss and Unplanned Loss) and description, and joins the correction file, which gets the same replacements of its site. Loss Units = correction loss units (a whole number) x duration / correction time in minutes. No match: empty.
  - then the replacements after the join (Hull: Adjustments to Adjustment, Breaks and Meal to Meals & Breaks, Lack of resources to Lack of Resource; Nottingham: the last two), the Equipment Coding join (key machine + description; an empty equipment is `Unclassed`; a duplicate key doubles the row, as the report join does), the group filter (Hull and Nottingham: Not Logged, Planned Loss, Unplanned Loss; Weinheim has none), Text.Proper on the subgroup (Hull, Weinheim) and the final replacement list of the site (for example Meals & Breaks to Breaks / Meals, Minor Stop to Minor Stops, Other to Others, Adjustment to Adjustments). The replacements are text replacements of any part of the name, in the order of the queries.
  - loss target key = unique name + subgroup + month start (01/MM/YYYY); Value = the Glidepaths bucket with the same name for that machine and month; Target = Value / 100. Volume Total = the sum of the plan OPT Capacity of that machine and day (Hull without `GT4 - Auto`, Nottingham and Weinheim without `N11 Auto`).
  - the final machine lists: Hull the same 19 machines as plan OPT, Nottingham `Bosch`, `Fette 23`, `Fette12`, `Fette2`, `Fette20`, `Fette4`, `Fette5`, `Gran0`, `S14`, Weinheim none.
- **Checked:** the offline test (one check per rule, on synthetic files) and the real files of Aug and Sep 2026 (6 month files, 0 errors): loss units found for 99.8 to 100 % of the rows, shifts 100 %, volume total 100 %, equipment 84 to 99 %, targets 81 to 99 %, subgroup names inside the report set (Adjustments, Minor Stops, Breakdown, Quality Issues, Lack Of Resources, Reduced Speed, Others, Not Logged, Refilling Materials, Product Changeover, Start up and Sanitisation, plus the planned ones). **There is no sample of the Daily Losses EU table of the report, so it was not compared with it.** Hull on 15 Sep 2026 against our Insights Hub table: only GT4 is in both, and the Insights Hub table has 3 stops where the file has 25 (the Insights Hub downtime reasons are not the same data, an open point already in the diagram).
- **Open points:** the Power Query Text.Proper is replaced by a rule that capitalises each letter after a non-letter (same result for these names, not proven for others); joins with a duplicate correction key would double rows (none found, 0 duplicates in all files); the Weinheim `Run` rows stay in the table (its query has no group filter); Mira has no files.

## First VFC run of steps 2 and 3 (2026-10-16)
- Plan OPT and time utilisation dry run for Hull, Sep and Oct 2026: 823 and 435 rows (Sep), 422 and 233 (Oct), the same as the offline run, targets and shifts filled.
- **Daily losses failed:** `FAILED, NOTHING WRITTEN: equipment coding Hull: no Equipment column or rows`. Cause: the VFC `csv` node leaves empty cells out of the row object (the option to keep empty strings is not in this node). The first rows of the Hull equipment file have an empty Equipment cell, so `rows[0].Equipment` was undefined. My offline csv parser returned `''` for empty cells and hid it.
- Fix: every node that reads rows now treats a missing field as empty text (`asText`), the equipment lookup looks for its columns in any row, the Glidepaths lookup skips rows without a line, and the test runner's csv simulation leaves empty cells out like the VFC (the test fixture now has an empty-equipment first row). Without the fix an empty part name would also have become the text `undefined` in plan OPT; the real outputs were checked: no field contains `undefined`.
- Found in the same run: a job with `sites: ["Hull"]` replaced `pbi_machine_names` (all sites, 60 rows) by Hull only (29 rows). Machine names now always build all sites. Restore by running `{"tables":["pbi_machine_names"]}` once.

## Step 4: the lake watcher (built 2026-10-16, removed 2026-11-02, history)
Own tab `PBI report listener` (`flows/vfc-pbi-listener.json`, 20 nodes, made by `node scripts/build-vfc-pbi-listener-flow.js`), because a VFC workspace holds 200 nodes at most and the report tab has 195. Test: `node scripts/test-vfc-pbi-listener.js` (35 checks, function code with fake flow and global contexts).
- **Events:** two `subscribe object` nodes, `/eu_report/pbi_report/source/` and `/eu_report/reference/` (subfolders included). Kept: `MODIFY` of a `.csv` of a known type (source: `plan_opt`, `line_losses`, `volume_loss_correction`; reference: `machine_names`, `shift_naming`, `glidepaths`, `equipment_coding`). Dropped: deletes, folders, other files, `format_list` (no table uses it). Nodes `Read source event`, `Read reference event`.
- **Collect:** node `Collect events` keeps one entry per source site+month or reference type+site in flow context `pending` (several events of the same file count once; the window starts at the first event). `LISTENERS_ON = false` in this node drops every event: use it during a bulk upload (the 204 month files would otherwise raise a few hundred events).
- **Release:** a clock (inject, every 30 s) runs node `Release due events`. Settings at the top: `SOURCE_WAIT_S = 120`, `REFERENCE_WAIT_S = 300` (both from the first event), `REFERENCE_MONTHS_BACK = 3`. An entry whose window is over becomes a job in the same format as the inject: source `plan_opt` -> plan OPT, time utilisation, daily losses of that site and month; `line_losses` or `volume_loss_correction` -> daily losses; months of one site and the same tables that follow each other are one job (`from`..`to`). Reference: `machine_names` -> `pbi_machine_names`; `shift_naming` -> shift naming plus the three month tables of all sites; `glidepaths` -> the three month tables of the site; `equipment_coding` -> daily losses of the site; the month tables run for the current month and `REFERENCE_MONTHS_BACK` months before it. The jobs are appended to the **global context** `jobQueue`; the debug node `Listener log` shows one line per job.
- **Entry to the builder:** the report tab has a clock `Job queue check every 10 s` and node `1.0 Take queued job`, which takes the oldest job from `jobQueue` and sends it to node 1.1 like the inject. One job per tick, so jobs run one after another. The manual run and the watcher are two triggers of one builder, and `DRY_RUN` of 1.1 applies to both. Tabs share only the global context, no wire between them.
- **No loop:** the report tables go to `eu_report/report/` or `eu_report/candidate/` and the log to `<root>/logs/`, both outside the watched folders (checked in the test).
- **JOB DONE:** node `25.2 Note last log line` in the report tab writes the time of every log line to the global context (`lastLog`, `done = false`). In the listener tab a clock every 10 s runs `Check quiet`, and the debug node `JOB DONE` shows one line when no log line came for 30 s. It means quiet, not all written.
- **Also in this build:** the loss months go 5 s apart (node `One month per 5 s`, was 1 s: with all months of three sites in one run the VFC stopped with `memory limit reached` in `15.3 Build correction lookup`).
- **Known limits:** `pending` lives in flow context and `jobQueue` in global context, so a restart of the VFC loses what is waiting (the next full job fixes that); the listener lines are in the debug node only, not in the CSV log (the jobs write their own log lines when they run); `pbi_calendar` is not rebuilt by the watcher (static, 2011 to 2050); the order of events is not guaranteed (delay 0.3 to 15 s), which the window absorbs.
- **Backfill (2026-10-16):** 2024-12 to 2026-10, all sites, all six tables, run by the user in the VFC in three jobs (2026-08..2026-10, 2025-01..2026-07, 2024-12). Checker on the 207 files: `problems: 0`, plan OPT 99.80 % identical to the report. A first run of 9 loss months at once failed once in Nottingham 2026-09 (memory), the 5 s rate fixed it. Aborting a long run by saving the flow works (queued months are dropped) but the log lane of the aborted run lost its lines until the next run.

## Step 5: the column names of the Tableau workbook (2026-10-17)
**Why.** Segun works in Tableau Desktop and uses the columns like for like; the workbook `EU Daily OEE Report - WIP5.twbx` is converted by a script to a workbook on the Insights Hub data source, so the files in the data lake must have the same column names (and types) as its four data sources. The first version of this build used the snake_case names of the Insights Hub flows (`site_name`, `good_parts`, ...): wrong for this purpose. Done in `scripts/lib-pbi-report-schemas.js`, the three row builders and the checker. The Insights Hub flows (`vfc-pbi-daily-hull.json`, `vfc-pbi-reference.json`) still use the old names: later, together with the reference files.

**What the workbook reads** (data sources of WIP5, read from the .twbx, and the converted parquet files in the lake at `Sandbox/report_test/`, which have the same names and types):
| Tableau source | Columns | In `pbi_report` |
|---|---|---|
| Machine Names EU | 6 | `pbi_machine_names`: the 6, then `loaded_at` |
| Plan OPT EU | 17 | `pbi_plan_opt`: the 17 in the same order, then `source_hours`, `loaded_at` |
| Time Utilisation EU | 8 | `pbi_time_utilisation`: the 8, then `loaded_at` |
| Daily Losses EU | 29 | `pbi_daily_losses`: 26 of them, then `target`, `batch_id`, `comment_count`, `loaded_at`. Left out (marked "not needed" in the diagram): `Merged`, `ShiftName - Copy`, `Volume Key.1` |
| Plan OPT N | 30 | not used any more |
`pbi_shift_naming` and `pbi_calendar` are not used by the workbook and keep their names. Our own extra columns stay (they are for the Insights Hub report) and follow the Tableau columns.

**Types** (the same as in the workbook's extracts): `Date` and `ShiftStartDate.1` are real `DATE` columns; `Good Parts`, `Total Time`, `Planned OpT`, `OEE Time`, `All Time` are integers; `Capacity`, `Downtime Units`, the targets, `Loss Units`, `Time in Mins`, `Volume Total` and the `... Total` times are doubles; `Value` is TEXT (as in the workbook: `'3.9'`, `'15.0'`).

**Time of day.** In the workbook `Time` and `Duration` are Excel times on 1899-12-30. The parquet node cannot write dates before 1970, so they are written as timestamps on **1970-01-01** (same time of day, other date part). In the sheets of the workbook these two columns look unused (the sheets use `Time in Mins` and `Shift Time`); if a calculation uses the date part of `Time` or `Duration`, tell us. `Duration` and `Time in Mins` keep the seconds.

**What the parquet node can write (spikes 2026-10-16/17, tab `Date type spike`, results in `Sandbox/spike/`).**
| Engine | Type and value | Result |
|---|---|---|
| Legacy (`parquetjs`, the engine of all our tables) | `DATE` from a day number (days since 1970-01-01) | real `date32` |
| Legacy | `TIMESTAMP_MILLIS` from epoch ms | real timestamp; a negative ms (before 1970) is refused: `invalid value for TIMESTAMP_MILLIS` |
| Legacy | `TIME_MILLIS` from ms of a day | real time type |
| Legacy | text or a JS Date object in a `DATE` or `TIMESTAMP_MILLIS` column | read as a number and cut at the first non-digit (`2026-09-01` becomes 2026, 1975-07-20 as a date): send numbers only |
| Legacy | column names with spaces, dots and a dash; a null in every type; a row with missing keys | all work (checked in two tenants) |
| Modern (`hyparquet`) | `DATE` | `parquet unsupported type: DATE` |
| Modern | `TIMESTAMP_MILLIS`, `TIME_MILLIS` from numbers | written as a plain int64 / int32, no timestamp or time type |
| Modern | `TIMESTAMP_MILLIS` from a Date object or BigInt | error |
**Use the legacy engine.** Warning: the VFC type menu of the parquet node has no `DATE`. Opening such a node in the editor and pressing Done may reset the column to text (seen on 2026-10-17: an error `must be of type string or Buffer ... Received type number (20697)` and a text column filled with nulls). Do not edit a parquet node with a DATE column in the VFC: re-import the flow instead.

**Checked against Segun's Daily Losses EU** (offline run of the three sites, 2025-01 to 2026-09, against `Sandbox/report_test/Daily_Losses_EU.parquet` up to 2026-09-16; the stop is matched on site, machine, start time and description without case):
- Rows 555,602 ours vs 555,392 in the report. Stops found in both: 94 % (the rest is almost all Hull, see the difference below).
- Equal in the matched stops: `ShiftName`, `Shift Time`, group, `Equipment Loss Key`, `Lvl 3 Loss Name`, `Loss Final Level`, `Unique Machine Name`, `ShiftStartDate.1`, `Product Key` 100 %; sub group, `Volume Key`, `Loss Target Key` 99.999 %; `Value` 99.999 %; `PartDesc` 99.8 %; `Time in Mins` 99.8 %; `Volume Total` 99.9 %; `Loss Units` 99.1 %.
- Found by this comparison and fixed: the correction file has two rows with the same key after the text replacement (Breakdown - Electrical / - Mechanical): the report keeps the **first**, we kept the last; trailing spaces of the part name are removed; an empty comment is a null; `Value` has a decimal point (`15.0`).
- **Known difference, not fixed:** the report model keeps ONE spelling for texts that differ only in capitals (`No Labour` for every `No labour` / `No Labour`; same for `Breakdown Types`, comments and Nottingham part names); our files keep the spelling of the source file. About 6 % of the Hull stops (the description differs only in case) do not match exactly, and `Breakdown Types` differs in 3 % of the stops. If Tableau filters on these texts, the lists differ in case variants. A fix needs a list of the spellings (a reference file); decide later.
- `Loss Units` differs in 0.9 % of the stops (small rounding of the correction minutes, and short stops); not explained.
- Mira is in the workbook data but not built here (no files).

## Step 6: the three Tableau tables (2026-10-20)
**Why.** Segun's latest Tableau work flattens the data: only three data sources, `Plan_OPT_EU`, `Daily_Losses_EU` and `Time_Utilisation_EU`, each with the machine columns of Machine Names joined in. Tableau reads each table's folder with all subfolders as one data source. The extracts are in `downloads/eu_oee_latest/` (Hyper converted to parquet).

**Changes.**
- Table and folder names: `Plan_OPT_EU`, `Time_Utilisation_EU`, `Daily_Losses_EU`. The three reference tables are gone; Machine Names is a lookup of the site setup (lane `SITE SETUP: MACHINE NAMES`, node `Build machine lookup`, the same filters of the report queries as before), the Shift Patterns file stays the shift lookup it already was.
- Columns (decision of the user, 2026-10-20): `PartDesc` is now `PartName` and `ShiftStartDate.1` is `ShiftStartDate` (as in the extract); `Merged`, `ShiftName - Copy`, `Volume Key.1` stay out; our own extra columns stay. New in all three tables after the report columns: `Dept`, `Area`, `Product Type` (lookup on `MachineName` in the site's Machine Names file) and `Data Source` (`Provideam`). A machine left out by the Machine Names filters has empty Dept, Area and Product Type, as in the extract (Nottingham: 28 manufacturing machines such as Fette, Gran, Kilian; checked: the extract has them empty too); the log names such machines.
- Split by line source: node `Split by source` per table. A row whose `MachineName` is the `report` name of a Config line takes the line's `reportSource` (else the site's). Provideam rows go to `<root>/report`, the others to `<root>/candidate/provideam`: a month can then have one file in each folder. Shortcut: when all rows of a month move to candidate, the old file of that month in `report/` is not deleted (the log says so); delete it by hand when a whole site switches.
- Types: unchanged from step 5 (real `DATE` from the legacy engine, `Time` and `Duration` on 1970-01-01, `Loss Units` double). The extract has `Time` on 1899-12-30, `Duration` as whole minutes and `Loss Units` as integers: left as they are until Tableau shows a problem.
- The listener (`w3-release.js`) queues the new table names; a Machine Names change now rebuilds the three month tables of the site (months back as for Glidepaths), a Shift Patterns change those of all sites.

**Checked offline.** The old and the new flow on the real files of Aug and Sep 2026 (all three sites): 4,135 plan, 2,062 time utilisation and 59,310 loss rows, identical apart from the renames and the new columns; 18 files. The checker (`helper-check-pbi-report.py`, now against the extracts in `downloads/eu_oee_latest/`) on those rows: `problems: 0`; plan OPT 98.4 % of the extract rows identical in 20 columns; Dept, Area, Product Type 100 % equal in matched time utilisation and loss rows.

## Step 7: report scope, `In EU Report` (2026-10-27)
The EU machine filters are no longer in the code: rows are kept and get the column `In EU Report` from the report scope file (`config/report_scope.csv`, lake `<root>/reference/report_scope/site=All/`). New lane `SITE SETUP: REPORT SCOPE` after the shift patterns; node `Add machine and scope columns` sets the flag in every table lane. The Machine Names lookup is no longer filtered. Rules, file format, proof and the effect on the EU pages: [report-scope.md](report-scope.md). The machines both reports drop stay in `Build plan rows` and `Build loss rows`.

## Step 8: second tab and the lake watcher (2026-10-27)
The site dashboard tables `Run_Rates_EU`, `Volume_CoV_EU` and `Format_List_EU` are built in a second tab, `PBI report build 2` ([pbi-report-build-2.md](pbi-report-build-2.md)), because this tab has 176 of 200 nodes. The site setup lanes and the table ends are shared code (`scripts/lib-pbi-report-lanes.js`; this tab's JSON is unchanged by the move apart from one comment). Lake watcher changes (`w1`, `w3`, `w5`, `w6`):
- New event types: source `run_rates`; reference `report_scope` (rebuilds every month table of all sites, the months back) and `format_list` (rebuilds `Format_List_EU` of the site; was dropped before).
- A plan OPT file now also rebuilds `Volume_CoV_EU`; Machine Names and Shift Patterns also rebuild `Run_Rates_EU` and `Volume_CoV_EU`.
- A job is split by tab: the tables of this tab go to global context `jobQueue`, those of the second tab to `jobQueue_2`. Each tab's clock takes its own queue.
- JOB DONE is watched per tab (global context `lastLog_<flow>`, `done_<flow>`; the debug node shows `JOB DONE pbi-report` or `JOB DONE pbi-report-2`).

## Step 9: Segun's site dashboard schema (2026-10-30)
Source of the target: Segun's working tables in `Sandbox/site_draft/` (Tableau site dashboards, Hull first). Our tables keep their folders and file names (`eu_report/report/<table>/site=<Site>/<table>_<YYYY-MM>_provideam.parquet`) and take his column names, order and types, then our own columns (`Data Source`, `In EU Report`, `loaded_at`, ...). Schemas: `pbiPlanSchema`, `pbiLossSchema` in `scripts/lib-pbi-report-schemas.js` (the SIH flow and the Chartres conversion keep the older `reportPlanSchema` / `reportLossSchema` for now).

| Table | Change |
|---|---|
| `Plan_OPT_EU` | new: `Defect Parts`, `OEE` (fraction of `72.9%`), `Shift Colour` (Hull: the text after `-` of the raw shift name, none = `Pink`; other sites empty), `ShiftStartTime` (time of day on 1970-01-01), `Target` (the export's column), `Targets Key` (machine + space + `01/MM/YYYY`), `Brand`, `Unit Size`, `Unit Count/Format`, `Extra Info` |
| `Daily_Losses_EU` | `Duration` whole minutes (INT64), `Value` a number, new `Shift colour` (Hull rule), `Batch ID` (empty), the 4 Format List columns. `Merged`, `ShiftName - Copy`, `Volume Key.1` stay out (not used). `Shift Time` is ours |
| `Time_Utilisation_EU` | no change |

Format List columns: new site setup lane `FORMAT LIST` (both tabs), lookup `formats_<Site>` keyed MachineName (trailing spaces removed) + `-Site` + space + PartName, added in `Add machine and scope columns` for Plan OPT, losses and run rates. A site without a file (Nottingham) gets empty columns, no failure.

Segun's own `Plan_OPT_EU` has `Targets Key`, `Target`, `OEE`, `ShiftStartTime`, `Shift Colour` (and likely the format columns) on the wrong rows (an `SP2` row carries the key of `Analgesics Processing`, a Nottingham row a Hull machine): we compute them per row, so they do not equal his.

Checked against his files (rows `In EU Report` true, 2024-12 to 15 Sep 2026): Nottingham plan 20,677 / 20,677 rows and Good Parts equal; Hull plan 16,610 / 16,640; losses 99.7 % (Hull) and 99.9 % (Nottingham) of his rows, Duration 99.4 % / 99.8 %. His plan and loss tables hold only `In EU Report` true rows.

Local build (no VFC, same code): `node scripts/local-report-build.js <out> sites=Hull,Nottingham`, then `python -I scripts/helper-chartres-write-parquet.py <out>` and `node scripts/datalake-upload-tree.js <out>/report eu_report/report --overwrite`. Run on 2026-10-30 for 2024-12 to 2026-10 (237 files, every existing lake file of these tables replaced, none left over).

## Step 10: filler rows for the Tableau blend (2026-11-06)
The Tableau site dashboard blends the tables on site + machine + shift. A machine + shift that has plan rows and no loss rows in the selected dates (or the other way round) drops out of the blended sheets. Measured in [prompt-response/blending-gap-analysis.md](../prompt-response/blending-gap-analysis.md). The fix is in the data: zero rows that only make the keys meet.

| | |
|---|---|
| **Key** | site + `MachineName` + `ShiftName` + day (Plan `Date`, Losses `ShiftStartDate`) |
| **Rows** | Plan key with no loss row: one `Daily_Losses_EU` row. Loss key with no plan row: one `Plan_OPT_EU` row. `Time_Utilisation_EU` none (its links have no shift and no date) |
| **Values** | Additive measures 0. `OEE`, `Target`, `Value`, `target`, the OEE / PDT / UPDT targets, `Time` null. Product, loss group and loss text columns empty. `Targets Key` = machine + ` 01/MM/YYYY` |
| **Machine columns** | `SiteName`, `Unique Machine Name`, `Dept`, `Area`, `Product Type`, `In EU Report` (and plan `AreaName`) from a row of the same line in the same table and period, the row of the same shift first. A line with no row in that table and period: the other table's row, and `In EU Report` from the table's scope rule (`config/report_scope.csv`, same rule as node `Add machine and scope columns`) |
| **Shift columns** | `Shift Colour` / `Shift colour`, `ShiftStartTime`, `Shift Time` from the own row of the same line and shift, else the colour of the other table's row and empty |
| **Not filled** | Keys with a null `ShiftName` (a null never links); days after the earlier of the two last days of the period (the losses of a day arrive before its plan); a period where one table has no rows |
| **Marker** | `Data Source` = `Filler` (no flow or script decides on `Data Source`; the source split uses `reportSource` in Config) |
| **Files** | One per table, site and period, next to the period's own files: `<table>_<YYYY-MM>_filler.parquet` or `<table>_<YYYY-MM-DD>_filler.parquet`. Schema = the period's own file (names, order, types, also the time zone flag of the timestamps) |
| **Staleness** | The filler of a period is rebuilt whole from the period's non-filler files (every source: `_provideam`, `_sih`, `_excel`). A period that now has no filler: its old filler file is listed in `stale.txt` to delete (a write, after the user's go) |
| **Code** | `scripts/vfc/f1-filler-rows.js` (function node code, for a later VFC tab), run locally by `scripts/local-filler-build.js`. Test `node scripts/test-filler-rows.js` |
| **Sites** | Hull, Nottingham, Weinheim. Chartres works as soon as its losses carry a `ShiftName` |

Local build (no network; upload is a separate write after the user's go):
```
python -I scripts/helper-filler-input.py <lake copy> <out> [sites=Hull,Nottingham,Weinheim]
node scripts/local-filler-build.js <out>
python -I scripts/helper-filler-write.py <out>
```
`<out>/report/` then holds the filler parquet files at their lake paths, `<out>/counts.csv` the counts per site and period.

First run (2026-11-06, lake copy of the same day, 81 site periods, 56 files):

| Site | Losses filler | Plan filler | Machine columns from the scope rule |
|---|---|---|---|
| Hull | 2,423 | 33 | 417 |
| Nottingham | 5,464 | 0 | 171 |
| Weinheim | 2 | 0 | 0 |

Against the analysis (2,433 / 60, 5,464 / 102, 2 / 8): Hull losses -10 = plan keys with a null `ShiftName`; plan filler -27 Hull, -102 Nottingham, -8 Weinheim = all on the last losses day (5 Nov, Weinheim 4 Nov), whose plan was not in the lake yet. After adding the filler the gap script (`helper-blend-gap.py <lake copy>,<out>/report`) finds exactly these keys and nothing else. The lake copy was unchanged (303 files, same hashes), every filler schema equals its sibling, every measure sums to 0, no `In EU Report` is empty. Scope rule rows are more than the month estimate of the analysis because a November day file holds only its day: a line without losses that day takes the rule.

Effect to know: Hull `D2` and `D3` have plan rows and never any loss row. Their plan capacity was dropped by the blend in the sheets with Losses as primary; with the filler it counts (losses scope keeps them, `In EU Report` true), so the loss % of those sheets goes down where D2 / D3 ran.

## Since 2026-11-26 (history rewrite; replaces older text above where it differs)
- `Total Time`, `Planned OpT`, `OEE Time` (plan) and `Duration` (losses) keep the seconds and are DOUBLE.
- Hull `Micro Stoppage` rows are loaded as Unplanned Loss, `Minor Stops` (Reckitt 2026-11-25). The source gives no loss units: units = minutes x day `Capacity` / day `Total Time` of the machine. `Breakdown Types` keeps `Micro Stoppage`.
- History tool: `scripts/history-rewrite-run.sh` (patches the lake files, local only). Loss target there: the `*20261030*` glidepath files of `sharepoint/reference`; the lake still holds the older files.
