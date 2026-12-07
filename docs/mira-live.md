# Mira live: Power Automate day files to the VFC

| At a glance | |
|---|---|
| **What** | Power Automate flow `Mira OEE hourly to VFC` sends every hour each Mira day file (`Foglio macchina <LINE>_<ddmmyy>_<type>.csv`) changed in the last 65 min to the VFC tab `Mira live` ([flows/legacy_report_generator_v0/vfc-mira-live.json](../flows/legacy_report_generator_v0/vfc-mira-live.json), 123 nodes). The tab writes the file to the lake as the source file of that line and day, then builds its `EU_OEE_Fact` rows (Plan, Time Utilisation, Loss, Run Rate) and sends them to the tab `EU OEE Fact write` |
| **Status (2026-12-07)** | Power Automate flow built (steps 1 to 4.1 and a `Compose` in place of the HTTP step: it sends nothing), on, hourly. VFC tab built and equal to the converter offline; not imported. Translation CSV made, upload waits for the user. Mira lines not yet in `report/Dim/Machine_Names_EU.csv` |
| **Plan** | `session_handover/monday-2026-12-07-plan.md`, Part 3 |
| **Source** | Mira SharePoint folder `POWERBI`, subfolders `PlanOPT`, `LineLosses`, `RunRates` ([mira-source-files.md](mira-source-files.md)) |
| **Test** | `node scripts/test-mira-live.js "downloads/03 SITE Mira/POWERBI" downloads/mira-fact-20261203 downloads/mira-translation-20261207` |

## Flow `Mira OEE hourly to VFC`
| # | Step | Settings |
|---|---|---|
| 1 | Trigger `Recurrence` | every 1 hour |
| 2 | SharePoint `Get files (properties only)` | The Mira site (pick it in the Site Address list), its library and the `POWERBI` folder as Limit entries to folder. Include nested items: default (yes). Filter Query: `Modified ge '@{addMinutes(utcNow(), -65)}' and FSObjType eq 0`. Top Count 500 |
| 3 | `Filter array` | From `body('Get_files_(properties_only)')?['value']`, where `startsWith(item()?['{FilenameWithExtension}'], 'Foglio macchina')` is equal to `true` (skips the `*_Combined_*` month files) |
| 4 | `Apply to each` on `body('Filter_array')` | Sequential (default of the new designer) |
| 4.1 | SharePoint `Get file content` | Same site, File Identifier `items('Apply_to_each')?['{Identifier}']`, Infer Content Type: No |
| 4.2 | `Compose` | The body, one expression (below) |
| 4.3 | `HTTP` (premium, to add) | POST `https://<tenant VFC host>/mira-live` (host as the Tuzla flow). Headers: the access key of the `http in` node (as Chartres and Tuzla, never written down) and `Content-Type: application/json`. Body `outputs('Compose')`. Chunking off |
| 4.4 | `Delay` (to add) | 20 seconds |

Body (the content stays base64: the VFC decodes it, UTF-8 or Windows-1252):
`addProperty(addProperty(addProperty(addProperty(json('{}'), 'path', item()?['{FullPath}']), 'fileName', item()?['{FilenameWithExtension}']), 'modified', item()?['Modified']), 'content', body('Get_file_content')?['$content'])`

First manual run (2026-12-07 01:03 UTC): every step OK, Get files 200 with 0 files (night). The folder path is proven only when a daytime run lists files.

## VFC tab `Mira live`
Builder `scripts/build-vfc-mira-live.js`, function code `scripts/vfc/m*.js`, plus `t0-check-ready.js`, `t0-ref-done.js`, `t6-answer.js` (flow context keys `mira_*`), `b3-pick-file.js` and the `b5-*-lookup.js` nodes.

| Lane | What |
|---|---|
| REQUEST | `http in` POST `/mira-live` (access key) -> 2.1 SETTINGS (`DRY_RUN`, default true) -> 503 while the reference is loading -> 2.3 `Read the file`: decode base64 (UTF-8, else Windows-1252), parse, clean as `scripts/mira-normalize.py` (header trimmed, nameless columns dropped, rows without a day dropped, dates ISO, `OEE` % to fraction), type from the file name end (`_plan_opt`, `_line_losses`, `_run_rates`, else the folder), one line and one day from the content. Answers 200 at once; 400 for a bad body, a line not in Machine Names, more than one line or day, a value that is not a date. An empty file and a day before `FIRST_DAY` (2026-12-01) get 200 and are skipped. Then one file per 3 s |
| REFERENCE | at start and every hour at minute 7: Machine Names, Glidepaths, Format List (`reference/<type>/site=Mira/`), report scope (`site=All`) and the English names `reference/localisation/site=Mira/mira-translation.csv` (made by `node scripts/mira-translation-csv.js <new folder>` from `prompt-response/mira-translation-review.xlsx`) |
| FILE | writes `<root>/pbi_report/source/<type>/site=Mira/<YYYY-MM>/<type>_<YYYY-MM-DD>_<line>.csv` (SiteName first; not in dry run; a resend replaces it), then by type |
| RUN RATES | one row per shift day, line, shift and part of the hours with good parts |
| PLAN | Plan rows and the Time Utilisation row; then the loss file of the same line-day is read from the lake and built again (its `Volume Total` is this capacity) |
| FETCH / LOSSES | a loss file reads the plan file of its line-day (list the month folder first: the read node sends nothing for a missing file). Missing plan: `Volume Total` empty and a warn line; the plan file rebuilds the losses when it arrives. Rules of `scripts/mira-convert.js`: not scheduled, zero minutes and Batch ID `np` left out, sub groups to EU names, reasons and machine parts in English |
| TO EU OEE FACT | link out `f4c7a.e0e0f5` to the link in of `EU OEE Fact write` (that tab was rebuilt with it): fact files `EU_OEE_Fact_<day>_<line>_<plan|tu|loss|rr>_excel.parquet` |

Offline proof (2026-12-07, the 66 day files of the 12-03 download, losses sent before plans): Plan 54, Time Utilisation 19, Loss 602, Run Rate 44 rows, all equal to the converter month file `2026-12` for the same line-days. Accepted: Run Rate `In EU Report Source` is the row flag (the fact node, as PBI report build 2), the month files have null.

## Before go-live
1. Upload the English names: `node scripts/datalake-upload-tree.js downloads/mira-translation-20261207/reference eu_report/reference` (without it the reference never loads and every request gets 503).
2. Add the Mira lines to `report/Dim/Machine_Names_EU.csv` (as Tuzla on 2026-12-01): the fact tab sets `In EU Report` = line in that file, the Mira month files have true.
3. Import `vfc-mira-live.json` (new tab) and `vfc-eu-oee-fact.json` (replaces `EU OEE Fact write`), check the link between them, generate the key on the `http in`, `DRY_RUN` true.
4. Add the HTTP step and the delay to the Power Automate flow, run it in the day, read the log.
5. Cutover (plan Part 3): line-day files for 1 Dec to the day before go-live, remove `EU_OEE_Fact_2026-12.parquet` and the two all-line source day files (the user runs the deletes), then `DRY_RUN` false.

## Rules
- A late edit of an old day changes its `Modified`, so it is sent again by itself. Fixes made only inside a `*_Combined_*` month file are not sent (monthly check, plan Part 3).
- Untested: the Filter Query on `Modified` (if it returns nothing in the day, remove it and filter in step 3 with `greaterOrEquals(item()?['Modified'], addMinutes(utcNow(), -65))`); the list size of a month folder of source files (at most about 14 lines x 31 days).
