# Chartres validation: where our numbers leave the site's 100 %

| At a glance | |
|---|---|
| **Question** | The Chartres OEE files and the Breakfast Report (DOR L3) add up to 100 %. Our Tableau visuals (OEE % + PDT % + UPDT %) do not. Where exactly do our numbers leave theirs? |
| **Answer** | **Not in the copying.** Breakfast Report = SAISIE OEE (`Base`) on every item checked (4 lines, October 2026, 0 difference). Converter output = lake tables = `EU_OEE_Fact` on every sum (all 159 line-months Jan-Oct 2026, 0 difference; October rows and sums for 4 lines in section 5). **The first step where ours differs from theirs is the converter rules** (how `Loss Units` and the remainder `NR` are made), not the lake and not the Tableau formulas. October 2026, 14 EU lines: Breakfast `MOR GLOBAL SITE` OEE 60.66 + planned 18.65 + unplanned 20.38 = **99.69 %**; Tableau 60.66 + 19.10 + 19.85 = **99.62 %**. Neither is exactly 100 %: the Breakfast site total over Jan-Oct is 99.69 to 100.01 %, Tableau 99.49 to 100.38 %, single lines in Tableau, October, 97.76 to 101.45 % |
| **Causes, with sizes** (points of the OEE+PDT+UPDT sum, October site; 100 - 99.62 = 0.38) | (1) **Loss Units weighting** (converter): units = speed of the day's main product x minutes, but capacity is the sum over all products. Our sum is too LOW by **0.43** (Jan-Oct 0.22; one line up to 3.12). Proven. (2) **Negative NR ignored** (converter, site answer "ignore"): the Breakfast Report subtracts it, so our minutes are too high; our sum is too HIGH by **0.36** (Jan-Oct 0.21; one line up to 1.45; 364 line-days, -4,475 min). Proven. (3) **The site's own days do not add up** (in both): 0.31 in October (16 days where `TU` is not OEE x `TOR`, 3 days where `TU` + `NR` + losses is not `TOR`); this is why Breakfast itself shows 99.69. Proven. 0.43 - 0.36 + 0.31 = 0.38. (4) `Organisation Autre` is planned in ours, "Others" (unplanned) in Breakfast: moves 0.46 points from UPDT to PDT in October (up to 3.5 in January), **total unchanged**. Proven. (5) `Déchets`: Breakfast OEE is higher by 0.011 / 0.010 / 0.002 points in Jan / Feb / Mar, 0 after. Proven. The earlier 0.384 gap in [oee-updt-pdt-100-percent.md](oee-updt-pdt-100-percent.md) is exactly 0.43 - 0.36 + 0.31 |
| **Who must change what** | **Data (SIH converter and live flow):** decide (1) and (2), then fix `Loss Units` in [chartres-convert.js](../scripts/chartres-convert.js) and [y3-loss-rows.js](../scripts/vfc/y3-loss-rows.js) and rewrite the Chartres loss history (`Daily_Losses_EU`, `EU_OEE_Fact` loss files). Nothing to rewrite for Plan or Time rows. **Tableau (bi-builder):** the three formulas are correct and equal in form to the Breakfast site formula (units over capacity); no category or record type is excluded. Optional: show `Unaccounted %` (as proposed in the earlier doc); the Department parameter has no Chartres department. **Site Excel:** the 3 days a month that do not add up, the two entries of one day, `#REF!` columns in `MOR GLOBAL SITE`. **Nothing was changed** in flows, tables, scripts or bi-builder |
| **Open for the site** | 8 questions in section 9 (negative NR, `Organisation Autre`, doubled days, days that do not add up, department of CUMULUS, `Déchets`, `Libre 1`, night hours) |

Written for: whoever in bi-builder or SIH has to close the gap, without reading the rest of the repo. Analysis only, 2026-11-24. Percentages and minutes only; absolute volumes and capacities are left out on purpose (public repo).

Method in one paragraph: every number below was recomputed from the files, in read-only Python (`python -I`, paths as arguments, files copied to a new folder first, no macro run, no Excel opened). Sources: the 18 SAISIE OEE 2026 workbooks (saved 2026-11-24 04:43), `BREAKFAST CHARTRES 2026.xlsm` (saved 2026-11-24 10:18; cached values, nothing recalculated), the three DOR group workbooks of 2026 (saved 2026-10-24; only their formulas and Power Query were read), converter run [run18](../downloads/chartres-convert/run18), lake copy `downloads/lake-chartres-20261120` (read-only download), Tableau workbook `bi-builder/dist/final/OEE Report V0.13_Server.twbx` (XML read, nothing opened). The scripts were throw-away helpers kept outside the repo.

## 1. How the Breakfast Report works

**It does not copy data with macros, and it does not read the SAISIE OEE files directly.** It is a Power Query chain.

```
SAISIE OEE/OEE <line> - 2026.xlsm, sheet Base (one row per day, typed by the operators)
   |  Power Query in the 3 DOR group workbooks (DOR Personal Care / Non Woven / Skin Care, 2026)
   v
DOR <group> 2026.xlsm: sheets TRS, OEE, CLOSE (query results) + Master Tables (typed lookup) + 'OEE <line>' (formulas)
   |  25 Power Query queries in the Breakfast Report (Web.Contents on the 3 DOR workbooks on the site's SharePoint)
   v
BREAKFAST CHARTRES 2026.xlsm: sheets TRS, OEE, CLOSE, 'OEE <line>' (stored query results)
   -> 'DOR <line>' (formulas, per day) -> 'MOR GLOBAL SITE', 'MONTHLY REPORT', FULL REPORT, pivots, charts
```

The Breakfast Report sits in the folder DOR L3 / 2026 and has 83 sheets, 13 pivot tables, a Power Pivot data model, 42 connections and 99 VBA modules (83 are empty sheet modules or only an empty event). Its one external link points to a backup copy of itself (version of 2026-04-26).

### The Power Query steps (read from the stored query code, not run)
Each line's query in the DOR workbooks (`<line> - 2026`, shared by the Breakfast queries `TRS`, `OEE`, `CLOSE`) does, in this order:
1. read sheet `Base` of `OEE <line> - 2026.xlsm`, promote headers, **skip the code row** (`ENR1`...), **keep rows with `ANNEE` = 2026** (the `FIN` end row drops out);
2. **unpivot** every column except `ANNEE, MOIS, SEMAINE, JOUR, TOP, TOR, TU, OEE` into rows (`Downtime`, `Value`);
3. `Date` = `JOUR-MOIS-ANNEE`; `ID` = line + date serial; `TOP` dropped; `TOR` renamed `TO`;
4. **drop the first-shift product columns** (33 names: Code, Temps, Volume, Déchets, Vitesse, Nom, Caisse, Format x PF1-4 `Semaine Matin`) and **keep only a hard-coded list of loss column names** (89 for IWKA 1, 67 CUMULUS, 103 HOME 4, 57 OLYMPE; `NR` and `Total Volume` are in the list); a column that is not in the list disappears silently;
5. `Value`, `TU`, `TO` are cast to whole numbers; the `Nbre ...` count columns are not in the lists, so they drop out;
6. no de-duplication: **two rows for one day both go into the table**.

In the DOR workbook the TRS table gets formula columns: `DowntimeHelper` = line + name; `DowntimeLoss` and `Losses` = lookup of that key in `Master Tables` (column D and E); `NR` becomes `Non Assigned` and goes to `Losses` = **Others** (seen on the rows: NR 32 min on IWKA 1 2026-10-01); `Pourcentage du temps` = `Value / TO`. The per-line sheet `OEE <line>` has one row per date: `Volume Produced` and `Volume Maximum if 100% OEE` = lookup in the query `OEE`; `OEE` = Volume / Max; `TO` = lookup in TRS; each of 15 categories = `SUMIFS` of the minutes (and of the %) by line + date + category; `<category> unit` = % x Max; `Total` = OEE + all % columns.

### Per macro (static read; nothing run)
| Where | Module | What it reads | What it writes | Rule |
|---|---|---|---|---|
| Breakfast | `Module1.Actualiser` | the workbook | `ActiveWorkbook.RefreshAll` after a Yes/No box | refreshes all queries |
| Breakfast | `Creation_Rapport.RefreshReport` | pivot caches of `Graph FULL REPORT`, cell `R30` of `FULL REPORT` | refresh of 2 pivots, a message with the date | none on the data |
| Breakfast | `Module2` `SaisieQO`, `Module3` `SaisieQS`, `Module4` `SaisieHSE`, `Module5` `SaisieKPIHSE` | cells B3:E3 (B4:F4) of the active entry sheet | the next free row of the sheets `DatasQO`, `DatasQS`, `DatasHSE`, `DatasKPIHSE`, then the entry cells are cleared | the only "copy" macros; they copy quality / safety remarks between sheets of the same file, **no OEE data, no SAISIE OEE file** |
| Breakfast | `Module9.VérifierOEEParDate_MultiColonnes` | the 16 sheets `OEE <line>` of the same file (columns I, J, L... by a date typed in a box) | a new sheet `Résultat OEE` (sums and ratios) | check helper; no filter, no rounding |
| Breakfast | `Générer_PDF.PDF`, `Sauvegarde_Et_Email_PDF.SaveSheetAsPDF` | sheet `FULL REPORT` (cells L5 / Q5 = date) | a PDF in `RAPPORTS/`; the second one also sends an Outlook mail | none |
| Breakfast | `Aller_a_la_date`, `Aller_a_la_semaine`, `SlideShow`, `Module6/7/8` | a date or week in `L5` | selection, borders, full screen | navigation only |
| DOR workbooks | `ACTUALISATION` / `Module1` `Actualiser_Simple` | the workbook | `RefreshAll` | refreshes the queries above |
| DOR workbooks | `IWKA1`, `IWKA2`... `RefreshAll<line>` | the workbook | clears the comment cells | clears comments |
| DOR workbooks | sheet `Worksheet_Change` of the day sheet | cells `AH11:AH16` | a message "probablement une saisie en double" when a day total is above **101 %** | the site's own duplicate detector |
| DOR workbooks | `PRINT_PDF.ExporterPDF_CREAM` | the `PRINT <line>` sheets | one PDF | none |

So the questions "which sheets and columns does a macro read and write, which filter, which remainder bucket" have one answer: **no macro touches the numbers**. All filters and buckets are in the Power Query steps above and in the formulas of the next section. Not a macro, but part of the chain: the lookup `Master Tables` is typed by the site (columns A to E, about 800 rows); a column name missing there gives an empty category and the minutes are not counted.

Other things read in the file and not part of the 100 %: sheets `Uptime`, `OEE TARGET`, `Priority Lines`, `LISTE` (typed tables, not traced); `MOR GLOBAL SITE` has `#REF!` in the columns Townhall, NPD trials, trainings, validations, uptime (broken links; they are in the block "no impact on OEE", not in the 100 %).

## 2. What "100 %" means

| Where | Cells | Rule | What is included | Remainder |
|---|---|---|---|---|
| SAISIE OEE, sheet `Base` (entry form) | `Vérification TO` = `TU + NR + SUM(MJ:MQ)` must equal `TOR` (`TOR` = `TOP` minus the not-counted time) | the form refuses a day that does not close; `TU` = round(OEE x `TOR`) | `TU`, the 8 loss totals (organisation, change, rupture, quality, minor stops, breakdown, adjustment, planned maintenance), **`NR`** | **`NR` is the balancing number the operator types; it can be negative** (364 line-days Jan-Oct in the 14 EU lines, -4,475 min) |
| Breakfast / DOR, one day (`Total` of `DOR <line>`) | `Total` = OEE + sum of 15 category % | OEE = Volume / Max (a ratio of units); each % = minutes / `TO` (`TO` = `TOR`); NR goes into `Others`, **negative values included** | changeover, breaks / meals, in-process quality, planned maintenance, operator asset care, start-up and sanitation, refilling (planned) + lack of resources, quality issues, adjustments, breakdown, minor stops, reduced speed, others, rejects (unplanned) | none: a day that does not add up shows 87 % or 159 % |
| Not in the 100 % | Non staffed time, Production not scheduled (1440 - uptime), Townhall, NPD trials, trainings, validations | "no impact on OEE": they are between `TOP` and `TOR` | | |
| Breakfast, month and site (`MOR GLOBAL SITE`) | `Total` = OEE + sum of the 15 category columns | sum of the `unit` columns of the 14 line sheets / sum of `Volume Maximum`; **"ALL LINES (without SACHA 1&2)"**; OEE = sum Volume / sum Max | same 15 categories | none |

How close to 100 % is the site's own report? 2,619 line-days (14 EU lines, Jan-Oct): 55 days are off by more than 0.5 point, 47 by more than 1 point, 8 by more than 5 points (largest 158.9 %: CUMULUS 2026-06-25, two entries; 87.4 %: IWKA 1 2026-10-30). `MOR GLOBAL SITE` month totals: 100.01, 100.01, 100.00, 100.00, 100.00, 100.01, 99.92, 99.95, 99.98, **99.69** (October), 100.00 (November, first 22 days).

## 3. Inventory (Chartres lines, files, years, sheets)
`<group>/<year>/SAISIE OEE/OEE <line> - <year>.xlsm`, 36 files, read 2026-11-24. "Days" = Base rows with a date (a few have `TOR` 0, for example CLÉOPATRE in November, and give no plan row). "Converted" = days with a Plan row in converter run18, to 2026-11-19; the live flow carries later days.

| Line | Site group | Group in our Machine Names | 2025 file days -> converted | 2026 file days -> converted | In Breakfast (`DOR <line>`) | In EU Report |
|---|---|---|---|---|---|---|
| IWKA 1 | CREAM | CREAM | 265 -> 249 | 241 -> 236 | yes | yes |
| IWKA 2 | CREAM | CREAM | 269 -> 239 | 197 -> 194 | yes | yes |
| IWKA 3 | CREAM | CREAM | 242 -> 231 | 209 -> 205 | yes | yes |
| CUMULUS | CREAM | **NON WOVEN** | 278 -> 270 | 274 -> 273 | yes (in CREAM) | yes |
| CUPIDON | CREAM | not in the list | 87 -> 84 (ends 2025-09-22) | empty | no | no |
| DAISY | CREAM | not in the list | 200 -> 200 (ends 2025-11-06) | empty | no | no |
| HOME 1 / 2 / 3 / 4 | NON TISSE | NON WOVEN | 214 / 230 / 223 / 230 -> 214 / 230 / 223 / 230 | 205 / 207 / 205 / 216 -> 203 / 205 / 203 / 214 | yes | yes |
| SACHA 1 / 2 | NON TISSE | NON WOVEN | 272 / 296 -> 271 / 295 | 257 / 249 -> 244 / 236 | yes | **no** (hidden by design, run12) |
| SUGAR | NON TISSE | NON WOVEN | 180 -> 180 | 158 -> 157 | yes | yes |
| APOLLON | SKIN CARE | SKIN CARE | 230 -> 229 | 202 -> 195 | yes | yes |
| CLÉOPATRE | SKIN CARE | SKIN CARE | 114 -> 112 | 125 -> 112 | yes | yes |
| NEPTUNE | SKIN CARE | SKIN CARE | 218 -> 217 | 204 -> 203 | yes | yes |
| OLYMPE | SKIN CARE | SKIN CARE | 248 -> 242 | 185 -> 184 | yes | yes |
| ZEUS | SKIN CARE | SKIN CARE | 335 -> 332 | 219 -> 214 | yes | yes |
| DOR L3 | (management level) | none | no `SAISIE OEE` folder | none | the Breakfast Report itself | out of scope, see [chartres-source-files.md](chartres-source-files.md) |
| JUPITER | next year's line | targets only | none | none | no | no |

Sheets: every 2025 file has 4 (`Base`, `Data`, `OEE`, `Presentation`); the 2026 files have 5 to 8 (adds `Category`, `LineLosses`, and `PlanOPT` or `PlanOPT_TOTAL` on a few; SACHA 2 has 5, SACHA 1 has 6). Not converted: 2024 (other format, `DOR <group>.xlsm`, sheet `TRS`; user decision), CUPIDON and DAISY 2026 (empty), days with `TOR` 0, and the days after 2026-11-19 (the live flow). The 2024 and 2025 `Backup`, PDF and PPTX files are left out as agreed.

## 4. Breakfast Report against SAISIE OEE, item by item (step D)

### One full month: October 2026, 4 lines (one or more per group)
For each line the Breakfast sheet `OEE <line>` (the stored query result) was summed over October and compared with the `Base` rows of the same month (newest entry per day; no day is entered twice in October). **Every item is equal; the largest difference over all items and lines is 0.**

| Item (minutes unless said) | IWKA 1 (CREAM) | CUMULUS (CREAM) | HOME 4 (NON TISSE) | OLYMPE (SKIN CARE) | Difference Base - Breakfast |
|---|---|---|---|---|---|
| days with data | 23 | 31 | 22 | 21 | 0 |
| `TOR` = `TO` | 25,701 | 35,459 | 23,625 | 10,935 | 0 |
| OEE % (Volume / Max) | 57.54 | 60.25 | 70.45 | 57.92 | 0.00 |
| Product Changeover | 2,317 | 4,692 | 2,816 | 1,392 | 0 |
| Breaks / Meals | 70 | 208 | 680 | 526 | 0 |
| Planned Maintenance | 0 | 550 | 261 | 0 | 0 |
| Operator Asset Care | 225 | 475 | 421 | 475 | 0 |
| Start up and Sanitation | 1,293 | 2,120 | 1,197 | 1,529 | 0 |
| Lack Of Resources | 356 | 405 | 228 | 257 | 0 |
| Quality Issues | 495 | 396 | 0 | 108 | 0 |
| Adjustments | 2,044 | 817 | 5 | 112 | 0 |
| Breakdown | 135 | 201 | 210 | 8 | 0 |
| Minor Stops | 3,221 | 3,730 | 856 | 143 | 0 |
| Reduced Speed | 0 | 82 | 0 | 0 | 0 |
| Others (includes NR, signed) | 552 | 287 | 117 | 51 | 0 |
| In Process Quality, Refilling, Rejects | 0 | 0 | 0 | 0 | 0 |
| **All losses** | **10,708** | **13,963** | **6,791** | **4,601** | **0** |

Every Base column with minutes in January to October (924 columns of the 14 EU lines) has a Breakfast category: no column is dropped by the hard-coded list or by `Master Tables`.

### One day per line
| | IWKA 1, 2026-10-30 | CUMULUS, 2026-10-05 | HOME 4, 2026-10-12 | OLYMPE, 2026-10-13 |
|---|---|---|---|---|
| `TOR` (Base = Breakfast) | 1,360 | 1,355 | 900 | 440 |
| `TU` (Base) | 907 | 924 | 351 | 183 |
| `NR` (Base) | **-38** | +21 | 0 | **-18** |
| All losses, Base = Breakfast (NR signed) | 281 | 431 | 549 | 257 |
| All losses, ours (negative NR left out) | 319 | 431 | 549 | 275 |
| Breakfast `Others` | -13 | 21 | 10 | -18 |
| `TOR - TU - losses` (Base) | 172 | 0 | 0 | 0 |
| Breakfast day `Total` | **87.37 %** | 97.60 % | 100.03 % | 99.98 % |
| Ours (OEE + units / capacity) | 90.17 % | 96.47 % | **126.81 %** | 104.07 % |
| Why they differ | the day does not close in the site's own entry (172 min); ours is higher because negative NR is not subtracted and units use one speed | `TU` 924 is not OEE x `TOR` (891.5): Breakfast 97.60 is the site's own gap; ours differs by the unit weighting | two products at 98 and 29 units per minute: our units use 98 for all 549 minutes, capacity per minute is 68 | NR -18 left out (+18 min); units weighting |

Day detail for HOME 4 2026-10-09 (the other direction): products at 98 units per minute for 1,040 min and 556 for 330 min; our units use 98 per minute for all 391 loss minutes, capacity per minute is 208; ours 84.9 %, Breakfast 100.01 %.

## 5. Our data, stage by stage (step E)
October 2026, same 4 lines. Row counts and sums at every step.

| Step | IWKA 1 | CUMULUS | HOME 4 | OLYMPE |
|---|---|---|---|---|
| **A. SAISIE `Base`** days / plan slots (Temps or Volume above 0) / loss cells above 0 | 23 / 117 / 383 | 31 / 104 / 418 | 22 / 80 / 168 | 21 / 42 / 148 |
| Base: `TOR` / `TU` / losses (NR above 0 included, below 0 not) | 25,701 / 14,821 / 10,746 | 35,459 / 21,466 / 13,974 | 23,625 / 16,834 / 6,822 | 10,935 / 6,334 / 4,649 |
| **B. Breakfast Report** days / `TO` / losses (NR signed) | 23 / 25,701 / 10,708 | 31 / 35,459 / 13,963 | 22 / 23,625 / 6,791 | 21 / 10,935 / 4,601 |
| **C. Converter run18** Plan rows / Time rows / Loss rows (Excel files only) | 117 / 23 / 383 | 104 / 31 / 418 | 80 / 22 / 168 | 42 / 21 / 148 |
| C: `Total Time Total` / `OEE Time Total` / `Duration` | 25,701 / 14,821 / 10,746 | 35,459 / 21,466 / 13,974 | 23,625 / 16,834 / 6,822 | 10,935 / 6,334 / 4,649 |
| **D. Lake report tables** (`Plan_OPT_EU`, `Time_Utilisation_EU`, `Daily_Losses_EU` incl. filler) Plan / Time / Loss rows | 117 / 23 / 416 | 104 / 31 / 461 | 80 / 22 / 200 | 42 / 21 / 152 |
| D: same three sums | equal to C | equal to C | equal to C | equal to C |
| **E. Lake `EU_OEE_Fact` 2026-10** plan / tu / loss rows | 117 / 23 / 416 | 104 / 31 / 461 | 80 / 22 / 200 | 42 / 21 / 152 |
| E: `Capacity`, `Good Parts`, `Total Time`, `Duration`, `Loss Units` | equal to D | equal to D | equal to D | equal to D |

(The extra loss rows from C to D are the filler rows, all measures 0.) Beyond October, Base against the lake: **159 line-months, Jan-Oct 2026, 0 difference in `TOR`, `TU`, capacity, good parts and loss minutes** (14 of the 159 show fewer days in the lake only because those days have `TOR` 0). **So the first step where ours differs from the Breakfast Report is inside the converter**: the Breakfast value is "minutes, NR signed, units = % x Max", ours is "minutes, NR above 0 only, units = speed of the main product x minutes".

### The percentages, as the Tableau workbook computes them (read from V0.13, no other formula)
`OEE % = SUM(Good Parts) / SUM(Capacity)`; `PDT % = SUM(Loss Units of group "Planned Loss") / SUM(Capacity)`; `UPDT % = SUM(Loss Units of group "Unplanned Loss" or "Not Logged") / SUM(Capacity)`; filter `In EU Report` through `EU Line Selection`.

| October 2026 | Breakfast OEE | PDT | UPDT | Sum | Tableau OEE | PDT | UPDT | Sum |
|---|---|---|---|---|---|---|---|---|
| IWKA 1 | 57.54 | 15.19 | 26.52 | 99.25 | 57.54 | 16.87 | 24.84 | 99.25 |
| CUMULUS | 60.25 | 22.71 | 16.68 | 99.64 | 60.25 | 23.02 | 16.20 | 99.47 |
| HOME 4 | 70.45 | 24.29 | 5.08 | 99.82 | 70.45 | 22.89 | 5.32 | 98.65 |
| OLYMPE | 57.92 | 35.87 | 6.21 | 100.00 | 57.92 | 36.77 | 5.74 | 100.44 |
| **14 EU lines** | 60.66 | 18.65 | 20.38 | **99.69** | 60.66 | 19.10 | 19.85 | **99.62** |
| 16 lines (with SACHA 1 and 2) | 66.65 | 19.10 | 14.10 | 99.86 | 66.65 | 19.45 | 13.81 | 99.91 |

(Breakfast per line = OEE + sum of the `unit` columns / Max; this is the site's own site formula applied to one line. Breakfast `Volume Maximum` = our `Capacity` to the unit in every month; OEE is equal in every month except January to March, where Breakfast is higher by the `Déchets` points of section 6.) SACHA 1 and 2 are 52.6 % of the 16-line capacity in October; the Breakfast site total and Tableau (default "Packing lines only" = Yes) both leave them out.

All 16 lines, October, Tableau against Breakfast, points of the sum (Tableau - Breakfast), with the two causes that explain it:

| Line | Breakfast sum | Tableau sum | Difference | Loss Units weighting (+ means ours too low) | Negative NR left out (ours too high) |
|---|---|---|---|---|---|
| CLÉOPATRE | 100.01 | 101.45 | +1.45 | 0.00 | -1.45 |
| IWKA 1 | 99.25 | 99.25 | 0.00 | +0.15 | -0.15 |
| IWKA 2 | 99.67 | 99.04 | -0.63 | +0.66 | -0.03 |
| IWKA 3 | 99.25 | 99.75 | +0.50 | +0.19 | -0.70 |
| CUMULUS | 99.64 | 99.47 | -0.17 | +0.20 | -0.03 |
| HOME 1 | 100.01 | 99.17 | -0.84 | +0.84 | 0.00 |
| HOME 2 | 100.00 | 100.48 | +0.48 | -0.12 | -0.35 |
| HOME 3 | 100.00 | 97.76 | -2.24 | +3.12 | -0.88 |
| HOME 4 | 99.82 | 98.65 | -1.17 | +1.31 | -0.15 |
| SUGAR | 99.98 | 99.98 | 0.00 | 0.00 | 0.00 |
| APOLLON | 100.00 | 100.61 | +0.61 | -0.28 | -0.33 |
| NEPTUNE | 100.00 | 100.16 | +0.17 | 0.00 | -0.17 |
| OLYMPE | 100.00 | 100.44 | +0.44 | 0.00 | -0.44 |
| ZEUS | 100.00 | 100.45 | +0.45 | 0.00 | -0.45 |
| SACHA 1 / SACHA 2 (not EU) | 100.00 / 100.01 | 100.25 / 100.08 | +0.25 / +0.07 | 0.00 | -0.25 / -0.07 |

(Difference = -weighting - negative NR, within 0.01, for lines where Breakfast is the capacity-weighted sum.)

### Site, month by month (14 EU lines, points of the sum)
| Month 2026 | Breakfast `MOR GLOBAL SITE` | Tableau (lake) | Gap of Tableau to 100 | of which: units weighting | negative NR left out | the site's own days |
|---|---|---|---|---|---|---|
| Jan | 100.01 | 99.66 | 0.34 | +0.49 | -0.14 | 0.00 |
| Feb | 100.01 | 100.38 | -0.38 | -0.06 | -0.32 | 0.00 |
| Mar | 100.00 | 100.37 | -0.37 | -0.28 | -0.09 | 0.00 |
| Apr | 100.00 | 99.83 | 0.17 | +0.39 | -0.22 | 0.00 |
| May | 100.00 | 100.34 | -0.34 | -0.11 | -0.23 | 0.00 |
| Jun | 100.01 | 99.95 | 0.05 | +0.17 | -0.19 | 0.07 |
| Jul | 99.92 | 99.95 | 0.05 | +0.16 | -0.19 | 0.08 |
| Aug | 99.95 | 99.68 | 0.32 | +0.35 | -0.08 | 0.05 |
| Sep | 99.98 | 99.49 | 0.51 | +0.74 | -0.25 | 0.02 |
| Oct | 99.69 | 99.62 | 0.38 | +0.43 | -0.36 | 0.31 |
| Jan-Oct | | 99.93 | 0.07 | +0.22 | -0.21 | 0.05 |

The three columns add up to the gap (rows checked to 0.001). The "own days" column is 100 minus the capacity-weighted Breakfast sum recomputed from our data (it equals the published `MOR GLOBAL SITE` value within 0.002 in March to May and July to October; January and February differ by 0.011 and 0.010 (Déchets), June by 0.08 (doubled day): section 6). **The two big causes cancel at site level in most months, which is why the site number looks right while single lines and short periods do not.**

## 6. Rules that remove or change rows (step F)
Sizes in minutes and in points of the OEE+PDT+UPDT sum (14 EU lines unless said).

| Rule (site answer or build rule) | Size | Explains the gap? |
|---|---|---|
| **Negative NR not loaded** (site: "ignore"; build rule) | -4,475 min Jan-Oct on 364 line-days. By month: Jan -298, Feb -682, Mar -229, Apr -539, May -374, Jun -583, Jul -343, Aug -206, Sep -551, Oct -670 min = -0.14, -0.32, -0.09, -0.22, -0.23, -0.19, -0.19, -0.08, -0.25, -0.36 points. October lines: IWKA 1 -38 min (-0.15), CUMULUS -11 (-0.03), HOME 4 -31 (-0.15), OLYMPE -48 (-0.44), CLÉOPATRE -21 (-1.45 on the line) | **Yes**, one of the two big ones; Breakfast subtracts it, so this is a difference between the site's file and its own answer |
| **Loss Units = speed of the main product x minutes** (build rule, [chartres-convert.md](chartres-convert.md) row `Loss Units`; code `main.speed * minutes` in [y3-loss-rows.js:188](../scripts/vfc/y3-loss-rows.js)) | +0.43 Oct, +0.22 Jan-Oct, month range -0.28 to +0.74; line range -0.28 to +3.12 (HOME 3 October). Example: HOME 4 2026-10-12, 98 units per minute against 68 per minute of capacity | **Yes**, the other big one |
| `Déchets` ignored (site: "always 0"); build rule Good Parts = Volume - Déchets since run13 | Jan 2,414, Feb 2,113, Mar 333 units, 0 from April (0.011, 0.010, 0.002 points of OEE; the site list speaks of 70 plan rows with Déchets above 0 in 2025-26, not recounted here). Breakfast OEE minus ours equals these numbers exactly | No for the 100 % (it moves OEE only, both OEE columns would still be in the sum); it explains the 0.01 point differences of January and February |
| `Temps non compté Libre 1` on ZEUS ignored | 35 min on 2026-06-23 (20) and 2026-06-27 (15); both Breakfast and ours leave it out; the day's `TOR` is not reduced by it (0.17 % of ZEUS June `TOR`, about 0.02 points of the June site capacity) | No (same on both sides); it is part of the site's own unexplained time in June |
| Night hours 00:00-05:00 may belong to the previous day (to be confirmed) | Cannot be measured: `Base` holds day totals, no hour. Both sides use `ANNEE`/`MOIS`/`JOUR` as typed, so it cannot create a difference between them; it would only move a few minutes between neighbouring days (month totals change only at month ends) | No |
| Days entered twice with different values | 2026: CUMULUS 2026-06-25 (two entries differ in volume and in loss minutes: 486 and 777) and SACHA 2 2026-03-22 (out of the EU scope). 2025: 13 days (not in the Breakfast Report, which starts in 2026). Breakfast counts both entries' loss minutes: that day shows 158.9 %; ours keeps the newest. 5 more copies are identical and kept once. October: none | Partly: June, Breakfast 100.01 against 99.93 recomputed; the doubled day is the only candidate (0.08 observed; not reconciled to the last digit) |
| `In EU Report` (Machine Names) | SACHA 1 and 2 are `false` (52.6 % of the 16-line capacity in October). Tableau "Packing lines only" = Yes hides them; Breakfast `MOR GLOBAL SITE` excludes them too ("whitout SACHA 1&2"). With all 16 lines: Breakfast 99.86, Tableau 99.91 | No (same scope) |
| Line list | all 16 lines of 2026 are in the list; CUPIDON and DAISY have no 2026 data. CUMULUS is NON WOVEN in ours, CREAM at the site | No for the site total; yes for the department figures (CREAM: Tableau 99.45 against Breakfast 99.37 with CUMULUS, 99.32 without) |
| `Organisation Autre` classification | 33,571 min Jan-Oct, 14 lines: Breakfast `Others` (unplanned), ours `Cleaning` (Planned Loss). PDT +0.46 / UPDT -0.53 points in October; PDT +3.48 / UPDT -3.82 in January | **No for the sum**, yes for the PDT / UPDT split |
| Filler rows | capacity 0 and measures 0; they only add rows | No |
| Time rounding | `TU`, `TOR`, minutes are whole numbers on both sides; nothing is cut | No |

Where the site's own days leave a hole (cause 3), October: `TU` is not OEE x `TOR` by more than 1 minute on 16 line-days (0.22 points) and `TU + NR + losses` is not `TOR` on 3 line-days (0.09 points; IWKA 1 2026-10-30 alone has 172 minutes). January to May this is 0.00 because the entry form checked the day; from June it is 0.05 to 0.31. 34 line-days over the 10 months.

## 7. Tableau side (step G)
- **What Tableau reads:** the latest workbook, `bi-builder/dist/final/OEE Report V0.13_Server.twbx`, reads the lake table **`EU_OEE_Fact`** (65 columns, record types `Plan`, `Time Utilisation`, `Loss`; built by `bi-builder/tools/eu_oee_fact.py`, `tools/onetable.py`) for the three percentages. The worksheets `OEE Text Table - Total` and `OEE Text Table - Loss Units` hold all three; both use only the `EU_OEE_Fact` datasource and the parameters. The old tables `Plan_OPT_EU` and `Daily_Losses_EU` still appear as secondary sources of 11 other places, and `Live_Historical_OEE_EU` is the 2024 archive (no Chartres in it). Nothing is blended into the three percentages.
- **Formulas (verbatim):** `OEE %` = `IF SUM([Capacity]) <> 0 THEN SUM([Good Parts]) / SUM([Capacity]) END`; `PDT %` = `... SUM(IF [Record Type] = "Loss" AND [OEELossLvl3Group] = "Planned Loss" THEN [Loss Units] END) / SUM([Capacity])`; `UPDT %` = same with `"Unplanned Loss" OR "Not Logged"`. These have the same shape as the Breakfast site formula (units over capacity), so **the Tableau formulas are right**; what they receive from the loss rows is not.
- **Filters on these two worksheets:** `EU Line Selection` (= `[Parameters].[EU Lines Only] = "No" OR [In EU Report] OR (Nottingham S14)`; the parameter "Packing lines only" defaults to "Yes"), Site, Dept, Line, Shift Name (all members) and `Dashboard Filter Selection (L2L3)`. No filter on loss group, sub group, reason or record type: **nothing excludes a category that the Excel files include.** Chartres loss rows carry the plan shift (run11), so the shift filter keeps them. The saved `SiteName` filter of both worksheets holds only the member "Hull" (context filter, filter group 26, shared with the dashboards): if the dashboard's Site control does not drive it, Chartres does not show; it looks like an authoring leftover and should be reset before publishing. Not tested in view mode.
- **Spelling:** the workbook contains "Chartres" 230 times and "Chartes" 0 times; the Site parameter lists `Chartres`. The suspected misspelling is not in V0.13.
- **Department parameter:** `Filter Department` lists only Dries Pack, Fixatives, Gel Caps Pack, Liquids Pack, Powders & Salt Pack, Solid Dose, Strepsils, Tablets, Tablets Pack. The Chartres departments (`Packaging - CREAM`, `Packaging - NON WOVEN`, `Packaging - SKIN CARE`) are not in the list, so choosing a department hides Chartres. With "All" it shows. Side finding, not a cause of the 100 %.
- **Not verified verbatim:** the text of `[PL CUs]` and `[UPL CUs]` (gauges), as in the earlier doc; they were not found by caption in V0.13 and are not used by the three percentages.

## 8. Causes and fixes (step H)
| # | Cause | Size (October site; Jan-Oct) | Status | Who must change what |
|---|---|---|---|---|
| 1 | `Loss Units` use one speed (main product) instead of the day's capacity per minute. Excel: unit = minutes / `TOR` x capacity of the day | +0.43; +0.22 (line up to +3.12) | **Proven**: recomputing units as minutes x capacity / `TOR` and adding the signed NR reproduces the Breakfast site total within 0.002 in 7 of 10 months (January and February differ by 0.01 for Déchets, June by 0.08 for a doubled day) | **Data (SIH converter + live flow):** `Loss Units` = `Duration` x `Capacity` of the day / `TOR` of the day. Needs the user's decision (it also changes loss percentages shown per shift: the loss sits on one shift, capacity on all). Then rewrite the Chartres loss files of 2025 and 2026 (`Daily_Losses_EU` month and day files, `EU_OEE_Fact` loss files). No Plan or Time change |
| 2 | Negative `NR` not loaded | -0.36; -0.21 (line up to -1.45) | **Proven** (364 line-days, -4,475 min) | **Site + user decision**, then **data:** either load it (a negative `Not Logged` row, units follow cause 1) or ask the site to stop balancing days with negative `NR`; in the second case the Breakfast Report changes, not ours. The site said "ignore" on 2026-11-05 while its own report subtracts it |
| 3 | The site's own days do not add up (`TU` not OEE x `TOR`; `TU + NR + losses` not `TOR`) | +0.31; +0.05 | **Proven** (Breakfast itself shows 99.69 in October) | **Site Excel** (entry). **Tableau (optional):** `Unaccounted % = 1 - OEE % - PDT % - UPDT %` over the same capacity, as proposed in [oee-updt-pdt-100-percent.md](oee-updt-pdt-100-percent.md), so the remainder is visible instead of looking like an error |
| 4 | `Organisation Autre` is planned in ours, unplanned ("Others") at the site | 0.46 points between PDT and UPDT in October (3.5 in January); total 0 | **Proven** (33,571 min, one column) | **Site decision**, then **data:** the sub group of this column in the converter `SUB` / category map |
| 5 | Déchets: ours net, Breakfast gross | 0.011 / 0.010 / 0.002 points of OEE in Jan / Feb / Mar | **Proven** (equal to the Déchets sum) | **User decision** (run13 rule against the site's answer); no action if kept |
| 6 | CUMULUS 2026-06-25 entered twice | about 0.08 points in June (Breakfast) | **Proven** that Breakfast counts both (day 158.9 %); size **not fully reconciled** | **Site Excel:** one entry |
| 7 | CUMULUS is CREAM at the site, NON WOVEN in `Machine_Names_EU` | department figures only (CREAM 99.45 Tableau, 99.37 Breakfast) | **Proven** | **Data:** `Machine_Names_EU` (waits for the user's go, see the chartres handover) |
| 8 | Department parameter without Chartres departments | no effect on the sum | **Proven** (parameter list) | **Tableau (bi-builder)** |
| - | Night hours | not measurable | **Guess** (no effect on month totals) | question to the site |

What was checked and is **not** a cause: the copy Base -> Breakfast (0 difference), Base -> converter (0), converter -> lake tables (0), lake tables -> `EU_OEE_Fact` (0), capacity (equal to the unit), time (`TOR`, `TU` equal), Tableau formulas, Tableau filters, `In EU Report`, the line list, filler rows, rounding, `Libre 1`.

## 9. Open questions for the site (plain wording)
1. **Negative NR.** On 364 days (14 lines, Jan-Oct) the cell NR holds a negative number, for example IWKA 1 on 30 October: -38, OLYMPE on 13 October: -18. The Breakfast Report subtracts it from "Others". On 5 November you told us to ignore negative NR. Which do you want in the dashboards: subtract it as in the Breakfast Report, or leave it out? If it is left out, the OEE + planned + unplanned total goes above 100 % by 0.2 to 0.4 points on the site and by up to 1.5 points on a single line.
2. **`Organisation Autre`.** In the Breakfast Report this column counts as "Others" (unplanned). In the Category sheet of the OEE files it sits with cleaning (planned). It is 33,571 minutes between January and October. Which group should it be in?
3. **Two entries for one day.** CUMULUS 25 June 2026 has two rows with different volume and different loss minutes (the Breakfast day total shows 158.9 %); SACHA 2 22 March 2026 and 13 days in 2025 as well. Which entry is the right one? (The earlier list of the 13 days of 2025 is in `duplicates.csv` of the run.)
4. **Days that do not close.** On about 34 days in 10 months, time used + NR + losses is not the opening time (for example IWKA 1 on 30 October: 172 minutes), and on about 20 days `TU` is not OEE x opening time by more than a minute (October: 16 days). Is the day corrected afterwards in the file, or is the difference real time that nobody booked?
5. **CUMULUS.** In your dashboard it belongs to CREAM; in the reference list we use it is NON WOVEN. Which department is right?
6. **`Déchets`.** In January to March a few days have `Déchets` above 0 (about 4,860 pieces in total, 0.01 point of OEE). Should good parts be the volume as typed, or the volume minus `Déchets`?
7. **`Temps non compté Libre 1` (ZEUS).** 20 minutes on 23 June and 15 minutes on 27 June. Is this time part of the opening time (as now) or outside it?
8. **Night hours.** Do the hours from 00:00 to 05:00 of a night shift belong to the day the shift started? (Open since 5 November.)

For information: in the Breakfast Report the sheet `MOR GLOBAL SITE` has `#REF!` in the columns Townhall, NPD trials, trainings, validations and uptime.

## 10. What was not checked
- The Breakfast Report was not recalculated: cached values only; the Power Query code is from the DOR files saved 2026-10-24 (the Breakfast queries point to the live SharePoint copies). The stored results for October equal the 2026-11-24 SAISIE files exactly, so no change since the code was read is visible.
- 2025 is not compared (the 2026 Breakfast Report has no 2025). `BREAKFAST CHARTRES 2025.xlsm` was not read.
- November 2026 is not in the lake comparison (the lake copy of 2026-11-20 holds day files for part of November).
- The Excel formula of `MOR GLOBAL SITE` was read in part; the weighting (units over maximum) is proven by the numbers (reproduced to 0.000), not by reading every term.
- NEPTUNE's rows in the Breakfast TRS carry upper-case headers (`Dysf REMPLISSEUSE`), the local Base copy has `Dysf Remplisseuse`. Compared without case; no effect on any sum. Not explained.
- Whether the weighting fix is right per shift (a loss row sits on one shift only): not tested; the fix is proven for day, line and site totals.
- Tuzla, Hull, Nottingham, Weinheim: out of scope.
