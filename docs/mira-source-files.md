# Mira source files and EU_OEE_Fact

| At a glance | |
|---|---|
| **What** | How the Mira site (Italy) records OEE (one Excel per line per day, a macro writes three CSV files), what we loaded into the data lake and how |
| **Sources read** | `downloads/03 SITE Mira/` (git-ignored, untrusted): the folder `POWERBI` (the files the EU Power BI report reads) and the template `Foglio macchina POLVERI L9 TEMPLATE.xlsm` (read with openpyxl, macro not run) |
| **Status** | 2026-12-02: as-is source files and `EU_OEE_Fact` month files UPLOADED. Ingest flow, report tables and VFC config: not built (the way in is not decided) |
| **Deck** | `samples/slides/mira-template.html` (git-ignored, builder `samples/slides/build/make_mira_deck.py`) |

## The template (one workbook per line)
- Sheet `Foglio Macchina` is the only one people type in: an hour grid (24 columns, three shifts 07 to 15, 15 to 23, 23 to 07), per hour the tubes or packs made and the minutes lost per stop reason (about 50 reasons in 17 groups), product codes, speed.
- `Sheet1` turns the grid into one row per hour. `Plan OPT Short V3` (12 rows: 3 shifts x 4 product slots), `Run Rates V2` (24 rows, one per hour) and `Line Losses V2` (one row per reason and hour) are the outputs. `FilteredData` (hidden) holds the Plan rows that produced. `Sheet3` is check-weigher statistics, not used by OEE.
- A macro runs when the workbook closes and writes `Foglio macchina <LINE>_<ddmmyy>_{plan_opt,run_rates,line_losses}.csv` (Plan and Losses only rows with data, Run Rates all 24 hours) into the SharePoint folder.
- Formulas: Good Parts = sum of tubes per hour; Capacity = sum of hourly targets (speed x 60); OEE Time = Planned OpT - stop minutes; Defect Parts and Target are a copy of Capacity (no real rejects); Loss Units = minutes x standard speed; stop of 5 minutes or less = `Microfermate`, longer = `Regolazioni`; hours without product get a 60 minute `Linea Non Impegnata` row with 0 Loss Units.

## The files (folder POWERBI)
Plan OPT, Run Rates, Line Losses: per-day files per line plus three "combined" files that hold 27 Jan to 30 Nov 2026 (named November, but they hold the year). 15 lines in 4 areas. Also Machine Names (xlsx), Format List, GlidePath (as new columns, from Jan 2026), Shift Numbering (1, 2, 3). Combined files: Windows-1252 text in the losses, blank rows (114 / 2,452 / 1,945), dates dd/mm/yyyy, times in minutes, no hour column in Run Rates.

## What is in the lake
| Path (under `eu_report/`) | Content | Script |
|---|---|---|
| `pbi_report/source/{plan_opt,run_rates,line_losses}/site=Mira/` | as-is source: Mira's own columns, minutes, ISO dates, `SiteName` first, blank rows dropped, nothing de-duplicated (Run Rates equal rows are different hours). Month files 2026-01 to 11, day files 2026-12-01 and 02 (refreshed 2026-12-03) | `python -I scripts/mira-normalize.py "<POWERBI folder>" <new out folder>` |
| `reference/machine_names/site=Mira/`, `reference/shift_naming/site=Mira/` | 15 lines, shifts 1 to 3 | same script |
| `report/EU_OEE_Fact/site=Mira/EU_OEE_Fact_2026-01..12.parquet` | 80,986 rows (Plan 6,413, Time Utilisation 2,591, Loss 65,959, Run Rate 4,844), 65 columns | `node scripts/mira-convert.js src=<normalize folder> out=<new folder>`, then `python -I scripts/helper-chartres-write-parquet.py <out>` |
Glidepath and Format List of Mira were already in the lake. Helper `node scripts/lake-ls.mjs <folder>/` lists a lake folder (read only).

## Fact rules (proven on the Mira rows of the EU Power BI file)
- Same lookups and the same mapping node as Tuzla (`b5-*`, `e2-fact-rows.js`). Data Source `Excel`. All 15 lines are `In EU Report` (no scope rule).
- Losses: drop group `Not Scheduled to Run`, rows with no minutes and Batch ID `np` (no product). The Italian sub groups map to the EU names (`Microfermate` = Minor Stops, `Regolazioni` = Adjustments, `Rotture` = Breakdown, `Mancanza Risorse` = Lack Of Resources, `Avvio Fermata / Sanificazione` and `Pulizia Linea / CIL` = Start up and Sanitisation, `Manutenzione Giornaliera` = Operator Asset Care, three changeovers = Product Changeover, `Rifornimento Materiali` = Refilling Materials, `Pausa Pasto` = Breaks / Meals, quality = Quality Issues, `Perdita Velocità` = Reduced Speed). Reason and machine part names use our English in `prompt-response/mira-translation-review.xlsx` (rerun `node scripts/mira-convert.js` after the site answers). `Value` and `Loss Target` from the glidepath, `Volume Total` = capacity of the line and day.
- Plan: `Defect Parts` left empty. Run Rate rows: per shift day, line, shift and part, hours with Good Parts above 0.
- Part name `#REF!` (an Excel error in the source) stays in about 130 loss rows, as in Power BI.

## Proof (27 Jan to 15 Sep 2026, Mira rows of `downloads/pbix_data/eu__*.parquet`)
Run Rate hours 22,523 and Good Parts equal; Loss rows 49,424 against 49,432 and minutes 535,716 against 535,724 (every sub group within a few rows); Plan Good Parts 105,976,617 against 105,973,401; Plan days with equal Good Parts 149 of 156 (7 days differ: sheets corrected after the report was loaded, most likely).

## Not done
- Mira rows in the shared line list `report/Dim/Machine_Names_EU.csv` (Tableau does not need them for these files; the live flows will).
- Report tables (`Plan_OPT_EU` ...), VFC config and tab, Power Automate, the daily feed. December 2026 is in a month file: a live flow must start after 2026-12-01.
- Site questions: `prompt-response/mira-site-questions.md`.
