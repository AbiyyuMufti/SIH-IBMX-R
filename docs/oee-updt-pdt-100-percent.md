# Why OEE, UPDT and PDT do not add up to 100 %

| At a glance | |
|---|---|
| **Question** | James: why do OEE %, UPDT % and PDT % not sum to 100 % in the Tableau visuals? Andrew: minutes are rounded and the seconds are cut, could that be the gap? |
| **Answer** | The three percentages leave a gap of 0.4 to 3.8 points (October 2026, per site). Cutting seconds is real but explains almost none of it: 0 points at Nottingham, Weinheim and Chartres, 0.16 points at Hull (about 0.07 points for the three EU sites together). The gap is capacity that no good part and no logged loss accounts for. The old Power BI EU report shows the same gap |
| **Cause** | (c) same denominator: no, it is shared. (a) rounding per row: small, Hull only. (b) record types rounded differently: true, but it does not reach these three percentages. (d) a category dropped: yes on some lines (micro stoppage, production not scheduled). (e) the source itself: capacity minus good parts minus the source's own `Downtime Units` is not zero. Sizes in "Cause" below |
| **Current build** | OEE % = good parts / capacity from Plan rows. PDT % and UPDT % = loss units from Loss rows / the same capacity. No minutes appear in the three formulas. Minutes reach them only through `Loss Units` of Hull (whole-minute duration scales the units) |
| **Recorded decision** | Until 2026-11-23 none: `NOTES.md` 2026-11-03 "Decisions open (nobody decided): whole minutes or seconds"; the build cut seconds because the old report queries do. **Reckitt decided on 2026-11-24** (section 9): the three parts must close to 100 %, the remainder goes into `Reduced Speed` and is not stored, the seconds are kept, and the dropped micro stoppages are added as `Minor Stops` |
| **Recommendation** | 1. Do not rework minutes to fix the 100 %: it cannot close a gap of 1 to 4 points. 2. Show the gap: add `Unaccounted % = 1 - OEE - PDT - UPDT` in Tableau (small, bi-builder). 3. Separately, decide if the flows should load the remainder as `Not Logged` (Chartres and Tuzla already do). 4. Optional, Hull only: compute `Loss Units` from the exact `Time in Mins` |
| **Who must change what** | bi-builder: add the visible remainder (step 2), nothing else. SIH flows: nothing now; steps 3 and 4 only after a decision by the project owner and Reckitt. Lake history: only if step 3 or 4 is chosen (Hull months for step 4) |

Scope: analysis only. No flow, table, workbook or lake file was changed. Lake files were read from local copies (`parquet/eu_oee_fact_rr_build_v2/`, October 2026 month files; `parquet/rr_20261112/lake/eu_report/source/` for raw days 2026-11-08 to 2026-11-12). Percentages and minutes only, no business detail.

## 1. What is built: how time is stored

`EU_OEE_Fact` has 65 columns and four record types, one file per site, day and type. Month files hold the history, day files come from the tab `EU OEE Fact write` ([eu-oee-fact-flows.md](eu-oee-fact-flows.md)). The fact tab maps rows without touching values ([e2-fact-rows.js](../scripts/vfc/e2-fact-rows.js), only `Loss Target` is rounded to 6 decimals).

| Record type | Column | Stored as | Cut or rounding | Where | Real value (Hull B1, 2026-10-01) |
|---|---|---|---|---|---|
| Plan | `Total Time`, `Planned OpT`, `OEE Time` | whole minutes (Int64) | seconds dropped per plan row (truncate) | Provideam: [b6-plan-rows.js:84-94](../scripts/vfc/b6-plan-rows.js) (`whole`), used at lines 199-201. Chartres: `Math.trunc` in [y2-plan-time.js:169-171](../scripts/vfc/y2-plan-time.js). Tuzla: `Math.trunc` in [t2-plan-time.js:100-102](../scripts/vfc/t2-plan-time.js) | `OEE Time` 399; the source shows `H:MM:SS`, exact sum 400.65 |
| Time Utilisation (`tu`) | `OEE Time Total`, `Total Time Total`, `Planned OPT Total` | decimal minutes (Float64), sum per machine and day | none | [b6-plan-rows.js:169-171](../scripts/vfc/b6-plan-rows.js) uses `exact` | `OEE Time Total` 400.65 |
| Loss | `Duration` | whole minutes (Int64) | Provideam: seconds dropped ([b7-loss-rows.js:152-155](../scripts/vfc/b7-loss-rows.js)). Chartres and Tuzla: `Math.round` ([y3-loss-rows.js:178](../scripts/vfc/y3-loss-rows.js), [t3-loss-rows.js:159](../scripts/vfc/t3-loss-rows.js)): rounded, not cut | a Hull stop of `0:00:50` is `Duration` 0 |
| Loss | `Time in Mins` | decimal minutes (Float64), with the seconds | none ([b7-loss-rows.js:158-164, 286](../scripts/vfc/b7-loss-rows.js)) | Hull B2 Auto: 14,869.55 exact against 14,435 whole in October |
| Loss | `Loss Units` | decimal | Provideam: `u * Duration / m`, with `u` the loss units of the report's correction file (rounded to a whole number there, [b7-vol-lookup.js:3-5](../scripts/vfc/b7-vol-lookup.js)), `Duration` in WHOLE minutes and `m` in EXACT minutes ([b7-loss-rows.js:255-258](../scripts/vfc/b7-loss-rows.js)). Chartres: speed x exact minutes. Tuzla: speed x exact minutes / 60 | |
| Run Rate | `RR Hours`, `RR Good Parts`, `RR Capacity` | hours counted, parts and capacity summed | none for time ([b9-rr-fact-rows.js](../scripts/vfc/b9-rr-fact-rows.js)) | not part of the three percentages |

Where the sites differ (October 2026 loss events, lake month files):

| Site | Loss events with seconds in `Time in Mins` | Minutes whole against exact |
|---|---|---|
| Hull | 896 of 11,541 | 232,059 against 232,493.55 (0.19 % less) |
| Nottingham | 0 of 19,570 | equal |
| Weinheim | 0 of 1,076 | equal |
| Chartres | 0 of 3,213 | equal (the Excel holds whole minutes) |
| Tuzla | not measured: no local file, month files only in the lake | |

So the source of Nottingham and Weinheim has no seconds in the loss durations, and the seconds problem exists in practice only at Hull. Month files and day files: the month files were built by [eu_oee_fact_rr_build.py](../scripts/eu_oee_fact_rr_build.py) from the old report tables and the day files by the flow; both carry the same columns and the same cut. The proof in `docs/eu-oee-fact-flows.md` (fact = month files, row by row) holds for these columns.

One more fact: Plan `Total Time` and TU `Total Time Total` should be equal. Provideam sites: equal (Hull B1 October: 35,495 and 35,495.00). Chartres October: 236,145 in Plan against 235,570 in TU. Not traced, no effect on the three percentages.

## 2. What was decided

- Searched: `NOTES.md`, `docs/`, `session_handover/`, `prompt-response/`, git log (messages with "minute" or "second").
- **No decision is recorded.** `NOTES.md` ("Site test for Hull and Nottingham", 2026-11-03): "Decisions open (nobody decided): whole minutes or seconds". `session_handover/uat-site-test-handover.md`, section Open: "keep whole minutes (recommended: yes)".
- The recommendation lives in `prompt-response/uat-site-test-scenarios.md` (question 1): October 2026, Hull loses 316 min of 5,127 h OEE time (0.10 %), Nottingham 756 min of 10,801 h (0.12 %); "recommendation: keep whole minutes (reproduces the old EU report)". Item D05 there: the old Power BI EU report also drops the seconds.
- Why the build cuts seconds: it recreates the old report queries (`docs/pbi-report-build.md` step 5: "Duration = `H:MM:SS` to whole minutes (seconds dropped)"). That is a copy of the old report, not a decision on minutes against seconds.
- **Proof in the Power BI EU report** (read from `downloads/pbix_template/Temp EU Daily OEE Report 2025 V1 1.pbit`, table `DataModelSchema`, 2026-11-24):
  - Query `Daily Losses Provideam` (= `Daily Line Losses N`, `H` and `W` combined): `Duration` text is split on ":" into only two parts (`Duration.1` hours, `Duration.2` minutes), and `Duration (Mins)` = `Duration.1 * 60 + Duration.2`. The third part, the seconds, is never used. Then `Loss in CUs` = `[Loss Units] * [Duration] / [Time in Mins]` (whole minutes over exact minutes), renamed to `Loss Units`. Our flow does the same ([b7-loss-rows.js:255-258](../scripts/vfc/b7-loss-rows.js)).
  - Query `Plan OPT Provideam`: `Total Time`, `Planned OpT` and `OEE Time` are split on ":" into two parts and set to `part1 * 60 + part2`. Seconds dropped. Our flow does the same ([b6-plan-rows.js:84-94](../scripts/vfc/b6-plan-rows.js)).
  - Query `Daily Losses EU` = `Daily Losses Provideam` plus `Daily Line Losses M`.
  - What keeps the seconds: the site-level calculated columns `Duration (Minutes)` = `Hour*60 + Minute + Second/60` (and `Loss in CUs` on it) in `Daily Line Losses N`, and the three `Time Utilisation` queries (`Time.Hour*60 + Time.Minute + Time.Second/60`). That is why our Time Utilisation columns are exact and the Plan columns whole.
  - So for the EU tables the cut is copied from Power BI. The site tables of the same file keep the seconds.
  - **Site reports checked** (`Hull Site OEE Report 2025 V3.1 (2).pbit`, `Nottingham Site OEE Report 2025 V1 (8).pbit`): no query splits the duration or plan times into two parts. Their calculated columns `Duration (Minutes)`, `Total Time (Min)`, `Planned Time (Min)` and `OEE Time (Min)` all use `Hour*60 + Minute + Second/60`, and `Time Utilisation` is exact. So the site reports keep the seconds and only the EU report cuts them. For Hull this means the EU report and the Hull site report differ by the seconds effect (about 0.16 points of loss percentage); for Nottingham and Weinheim the source has no seconds, so there is no difference.
  - Where the parsed result goes in the EU report: `Duration (Mins)` (hours x 60 + minutes) is renamed to `Duration`, replacing the text column, and feeds `Loss in CUs`, which is renamed to `Loss Units` in `Daily Losses Provideam`, then into `Daily Losses EU`. In `Plan OPT Provideam` the parsed values overwrite `Total Time`, `Planned OpT` and `OEE Time`, then go into `Plan OPT EU`. `Time Utilisation EU` does not come from these queries: it combines the exact site queries.
  - Screenshots of the steps (for slides, git-ignored): `downloads/deck-evidence-seconds/` (5 files, numbered 01 to 05).
- Chartres and Tuzla round (`Math.round`) where Provideam sites cut. No document records this difference as a choice.
- Open since 2026-11-03 in the same documents: "trace the 1 to 2 % Hull October loss gap" (D21). This analysis is the first trace of the gap in the three percentages, not of D21 (loss minutes against the old report).

Does the build follow a decision? There is none to follow. The build follows the old report.

## 3. Definitions in the Tableau workbooks (bi-builder)

Read from the last workbook `bi-builder/dist/final/OEE Report V0.13_Server.twbx` (workbook XML, calculated fields) and the generator `bi-builder/tools/onetable.py`. The workbook reads the lake tables through `bi-builder/datasources/*/sqlproxy.xml` and `bi-builder/tools/eu_oee_fact.py` (`MEASURES` line 35).

| Percentage | Formula (as in the workbook) | Columns | Record types | Filters |
|---|---|---|---|---|
| OEE % | `IF SUM([Capacity]) <> 0 THEN SUM([Good Parts]) / SUM([Capacity]) END` | `Good Parts`, `Capacity` | Plan | page filters (site, department, product type, shift, dates, `In EU Report`) |
| PDT % | `SUM(IF [Record Type]="Loss" AND [OEELossLvl3Group]="Planned Loss" THEN [Loss Units] END) / SUM([Capacity])` | `Loss Units`, `OEELossLvl3Group`, `Capacity` | Loss over Plan | same |
| UPDT % | loss units of the groups `Unplanned Loss` or `Not Logged` over capacity (`onetable.py:58`, `Loss % CU (EU)`); gauges use `[UPL CUs]` / `[PL CUs]` over `Capacity - Ignore Line` | same | Loss over Plan | same |
| Denominator | `Capacity - Ignore Line`: capacity of the Plan rows in the date range and the page filters (workbook calculation `Calculation_5101245611139073`) | `Capacity` | Plan | same |
| Time Utilisation (for contrast) | `SUM([OEE Time Total]) / SUM([All Time])` | `OEE Time Total`, `All Time` | Time Utilisation | same |

Answers:
- **One denominator?** Yes: all three divide by the capacity of Plan rows.
- **Same record type?** No. OEE comes from Plan rows (good parts). PDT and UPDT come from Loss rows (loss units). They share only the denominator.
- **Do minutes enter?** Not in OEE %. In PDT % and UPDT % only through `Loss Units` (section 1). Time Utilisation is the only visual that uses time columns directly.
- So the identity `OEE + PDT + UPDT = 100 %` holds only if `Capacity = Good Parts + all Loss Units of the three groups`. Nothing in the data model enforces that.
- Not verified verbatim: the text of `[PL CUs]` and `[UL CUs]` (read through `PDT %` and `onetable.py` line 58). bi-builder should confirm it.

## 4. Numbers (October 2026, `In EU Report` = true)

Machines: Hull B1, Nottingham S11, Weinheim Line 5. Day = the day with most plan rows (2026-10-01 for all three). Script: read-only Python on the local lake files.

### Filter by filter (rows after each step)

| Step | Hull B1 | Nottingham S11 | Weinheim Line 5 |
|---|---|---|---|
| 1 site month file, all rows | 14,058 | 25,962 | 1,395 |
| 2 record type plan / loss / tu | 1,108 / 11,541 / 637 | 2,744 / 19,570 / 1,290 | 120 / 1,076 / 79 |
| 3 `In EU Report` plan / loss / tu | 914 / 11,018 / 500 | 1,168 / 15,860 / 511 | 120 / 1,076 / 79 |
| 4 machine plan / loss / tu | 53 / 538 / 31 | 60 / 1,462 / 29 | 31 / 342 / 18 |
| 5 day plan / loss | 2 / 18 | 3 / 60 | 2 / 29 |

### The three percentages as the workbook computes them

| | Hull B1 day | Hull B1 month | Notts S11 day | Notts S11 month | Weinheim L5 day | Weinheim L5 month |
|---|---|---|---|---|---|---|
| OEE % | 28.426 | 42.452 | 69.200 | 58.313 | 61.500 | 68.840 |
| PDT % | 51.992 | 28.173 | 19.792 | 19.593 | 11.042 | 13.534 |
| UPDT % | 16.562 | 28.819 | 10.417 | 21.142 | 25.938 | 14.350 |
| Sum | 96.980 | 99.444 | 99.408 | 99.047 | 98.479 | 96.724 |
| **Gap, points** | **3.020** | **0.556** | **0.592** | **0.953** | **1.521** | **3.276** |
| Gap, capacity units | 7,203 | 29,612 | 1,917 | 79,297 | 1,752 | 56,840 |

Recomputed from unrounded seconds (loss units rebuilt as `u * exact minutes / exact minutes of the volume key`; the rebuild is consistent: for every volume key all events give the same `u`, 0 disagreeing keys of 6,774 / 10,198 / 599): the gap is the SAME to three decimals for these three machines. Their loss minutes are whole in the source, so whole minutes against exact is 0.00 min for all six rows above.

### The gap in minutes (time view of the same rows)

Planned OpT minus OEE Time minus logged loss minutes, Plan rows and Loss rows:

| | Hull B1 day | Hull B1 month | S11 day | S11 month | L5 day | L5 month |
|---|---|---|---|---|---|---|
| Planned OpT | 1,350 | 32,379 | 1,440 | 36,891 | 960 | 14,460 |
| OEE Time (Plan, whole) | 399 | 13,687 | 995 | 21,271 | 590 | 9,945 |
| Loss minutes (whole = exact) | 910 | 18,259 | 435 | 15,262 | 355 | 4,032 |
| Minutes in no bucket | **41** | **433** | **10** | **358** | **15** | **483** |
| Share of planned | 3.0 % | 1.3 % | 0.7 % | 1.0 % | 1.6 % | 3.3 % |
| Part of it from cutting seconds in OEE Time (Plan whole against TU exact) | 1.65 | 17.92 | 0.93 | 25.75 | 0.40 | 9.33 |

For Notts S11 and Weinheim L5 the share of planned time is close to the gap in points (month 1.0 against 0.95; 3.3 against 3.28). For Hull B1 it is not (month 1.3 against 0.56): not explained by this analysis. Cutting seconds of OEE Time moves 0.4 to 26 minutes, and does not enter OEE %, PDT % or UPDT % at all.

### All lines of the site, October (In EU Report)

| | Hull | Nottingham | Weinheim | Chartres |
|---|---|---|---|---|
| Gap with the workbook rule, points | 2.947 | 1.034 | 3.835 | 0.384 |
| Gap with loss units from exact seconds, points | 2.785 | 1.034 | 3.835 | 0.384 (loss minutes are whole) |
| Effect of cutting seconds, points | 0.161 (at least, see below) | 0 | 0 | 0 |
| Loss events with 0 whole minutes | 235 (100 exact min) | 14 (0 exact min) | 0 | |
| Plan `Downtime Units` (source) against logged loss units | 24.74 M against 23.92 M | 25.62 M against 25.62 M | 1.4571 M against 1.4571 M | |

Three sites together (Hull, Nottingham, Weinheim): gap 1.97 points with the workbook rule, 1.90 with exact seconds, so seconds are about 0.07 points. For comparison, the Tableau EU page against the Power BI EU report, 1 to 30 Oct 2026 (`session_handover/uat-site-test-handover.md`): OEE 53.74 + unplanned 22.93 + planned 21.56 = 98.23 %; Power BI EU 53.69 + 23.21 + 21.51 = 98.41 %. The gap of 1.6 to 1.8 points exists in the old report too.

Where the seconds do bite: Hull B2 Auto (October): 14,869.55 exact minutes against 14,435 whole; 434.5 minutes, 1.24 points of its capacity, 207 events with 0 whole minutes. The line gap is 17.3 points, so the seconds are 7 % of it. "At least" 0.161 for Hull: 51 Hull events belong to volume keys where every event has 0 whole minutes, so their units cannot be rebuilt.

### Raw source days (2026-11-08 to 2026-11-12, `.../eu_report/source/`)

| | Hull B1 | Notts S11 | Weinheim L5 | Hull B2 Auto |
|---|---|---|---|---|
| Source: capacity - good parts - `Downtime Units`, points | 1.513 | 24.280 | 2.024 | 10.163 |
| Planned minutes in no bucket, groups kept by the build | 87.2 (1.73 %) | 1,589.1 (22.4 %) | 105.9 (7.7 %) | 692.0 (20.9 %) |
| Same, with all source groups | 87.2 | 1,488.1 | 27.9 (2.0 %) | -2,157 (see note) |
| Dropped group minutes | 0 | 101 (Production Not Scheduled) | 0 (`Unplanned losses` is a spelling the Weinheim rule keeps) | micro stoppage 350.3, production not scheduled 2,499.1 |
| Seconds cut from kept groups, min | 0 | 0 | 0 | 38.3 |

Notes: these five days were fetched on 2026-11-12, Provideam corrects losses for up to 3 days (D07), so 11-10 to 11-12 are not final: the Nottingham S11 value is not representative (October month: 0.95 points). The negative value for B2 Auto means its dropped groups overlap with planned time of the line (production not scheduled is outside planned time): not interpreted. The point of this table is that the gap exists in the SOURCE before any step of ours (first row) and that dropped groups can move it.

## 5. Cause

| Candidate | Verdict | Evidence |
|---|---|---|
| (a) rounding per row before summing | **Proven, small, Hull only** | Gap with exact seconds is 0.161 points smaller at Hull (2.947 to 2.785), 0 at Nottingham, Weinheim, Chartres; 0.07 points over the three EU sites. Mechanism: loss units are scaled by whole-minute duration against exact-minute total ([b7-loss-rows.js:255-258](../scripts/vfc/b7-loss-rows.js)); an event of 50 s gets 0 units |
| (b) record types rounded differently | **Proven, but not relevant to the three %** | Plan whole minutes against TU decimal minutes differ by 0.4 to 26 min per machine-month (0.1 %); OEE %, PDT %, UPDT % use no Plan or TU minutes. Affects Time Utilisation only |
| (c) different denominators | **Rejected** | all three divide by the capacity of the Plan rows (section 3) |
| (d) category missing or filtered | **Proven in part** | The build keeps only `Planned Loss`, `Unplanned Loss`, `Not Logged` ([b7-loss-rows.js:13-17](../scripts/vfc/b7-loss-rows.js)); micro stoppage and production not scheduled are dropped (D02 in `prompt-response/uat-site-test-scenarios.md`; raw days: Hull B2 Auto 350.3 + 2,499.1 min, Nottingham S11 101 min). Not measured on the full October because the dropped rows are not in the lake. `In EU Report` is applied to all three record types in the workbook, and the denominator uses the same filter, so it does not create a gap by itself |
| (e) something else | **Largest part, cause upstream not proven** | Capacity - good parts - `Downtime Units` is not zero in the Provideam plan file (1.5 to 2.0 points for Hull B1 and Weinheim L5 on raw days) and logged loss minutes plus OEE time do not fill the planned time (1 to 3 % of planned time). The old Power BI EU report has the same gap. What the source leaves out (speed loss, stops nobody booked) is a guess: the lake cannot show it |

Proven: the gap exists in the source and in the old report; seconds explain at most 0.16 points (Hull) and nothing at Nottingham, Weinheim, Chartres; the three percentages share a denominator. Guess: that the rest is time without a booked reason. Not checked: Tuzla, and why Hull B1's minutes gap (1.3 %) is larger than its unit gap (0.56 points).

Chartres and Tuzla differ by construction: `Downtime Units` = capacity - good parts in [y2-plan-time.js:172](../scripts/vfc/y2-plan-time.js) and [t2-plan-time.js:103](../scripts/vfc/t2-plan-time.js), and the remainder is loaded as a loss (Chartres `NR` as `Not Logged`, `docs/chartres-convert.md`; Tuzla `Diğer` as Reduced Speed plus `Not Logged`, `docs/tuzla-live.md`). That is why Chartres shows 0.38 points: only its own rounding. The Provideam sites have no such remainder row.

Answer to Andrew: right that seconds are cut, but the effect is 0.07 points over Europe, not the 1 to 4 points seen.

## 6. Recommendation

**Rule at data level.** Keep time in exact form in every record type (decimal minutes `Float64`, as `Time in Mins` and the TU columns already are), compute `Loss Units` from the exact minutes, and let Tableau only format. Whole minutes are a display choice, not a storage choice.

What it takes:

| Part | Change | Size | Risk |
|---|---|---|---|
| Flows, Hull | [b7-loss-rows.js:255-258](../scripts/vfc/b7-loss-rows.js): `units = u * (durationSeconds / 60) / m`. Nothing for Nottingham and Weinheim (no seconds in the source) | one function node, one test run on the mock data | Hull UPDT and PDT rise by about 0.16 points (more on B2 Auto). Hull no longer matches the old EU report, which cuts seconds (D05), so parity checks against Power BI need a note |
| Flows, Plan | `Total Time`, `Planned OpT`, `OEE Time` as decimal minutes: type change Int64 to Float64 in 4 sources (b6, y2, t2, schemas) | medium: schema change in `euOeeFactSchema` and the old tables | breaks the datasource types in bi-builder (`sqlproxy.xml` refresh), not needed for the three % |
| Lake history | rewrite Hull month files from 2024-12 (loss units) | medium: Python builder plus upload, with the user's go | a second history rewrite after the cutover; Tableau counts days twice if file sets overlap (see the cutover notes in `eu-oee-fact-flows.md`) |
| Workbooks | none for the loss-unit change: formulas sum `Loss Units`. Top-N by `Duration` ([onetable.py:351](../../bi-builder/tools/onetable.py)) keeps working | none | none |

Not recommended as the answer to James: this rework closes about 0.07 points of 1 to 4. The part that does not sum to 100 % is a remainder, so show it:

1. **Tableau (bi-builder, small, no data change).** Add `Unaccounted % = 1 - OEE % - PDT % - UPDT %` over the same capacity, and show it next to the three values (or as the fourth part of the gauge). Then the four parts sum to 100 % by definition and the size of the remainder per line becomes visible. Files to check: `bi-builder/tools/onetable.py` (lines 58-63, 153, 204: where `Loss % CU` and the capacity calcs are made), `bi-builder/dist/final/OEE Report V0.13_Server.twbx` (calcs `OEE %`, `PDT %`, `Planned Loss %`, `Unplanned Loss %`, `Capacity - Ignore Line`), `bi-builder/tools/eu_oee_fact.py` (`MEASURES`), `bi-builder/docs/eu-oee-fact-spec.md`.
2. **Flows (decision needed).** Load the remainder per machine and day as a `Not Logged` loss row (capacity - good parts - logged units), as Chartres and Tuzla do. Then Tableau needs no new calc, but the loss tables hold a row Provideam never booked: it changes `Not Logged` totals of Hull, Nottingham and Weinheim. Decision for the project owner and Reckitt. Not started.
3. **If whole minutes stay** (the open recommendation): the parts can still sum to the total if the largest part takes the remainder, or if the total is shown as `1 - the others`. This hides the gap instead of showing it, so prefer step 1.

Risk summary: step 1 has none for the data; Hull's exact seconds change the numbers by 0.16 points at the site and move them away from the old report; step 2 changes `Not Logged` for three sites.

## 7. Open points

- Hull B1: minutes in no bucket (1.3 % of planned, October) are larger than the unit gap (0.56 points). Not explained.
- Hull B2 Auto: the gap is 17.3 points, with 1.24 from seconds; the rest (micro stoppage and production not scheduled are dropped) is the D02 decision, not decided.
- Dropped groups are not in the lake, so their size over the full October is not measured. The raw source days in the lake copy cover 2026-11-08 to 2026-11-12 only (not final days).
- Tuzla: no local copy of the month files; same check needed after download.
- D21 (Hull loss minutes 1 to 2 % lower than the old report) is not answered: the seconds explain only 0.19 % of Hull's loss minutes.
- bi-builder to confirm: the verbatim text of `[PL CUs]` and `[UL CUs]` in the workbook.
- Still open after 2026-11-24 (details in section 9): where Reckitt wants the remainder (its own files keep `Uncounted Loss` outside UPDT); whether `Process Failure Time` counts in UPDT; whether Rejects belong in the 100 %; visible category in the UPDT bar; history rewrite for exact seconds; size of the micro stoppages over a full month; whether `Micro Stoppage` is the rule book's minor stops.
- Weinheim is left out of the discussion with Reckitt until its source is validated. Its numbers stay in this document as measured.

## 8. Findings after the first version (2026-11-24)

### 8.1 Dropped groups: a filter, not a rule
- The step `Filtered Rows3` in all three templates (EU, Hull, Nottingham in `downloads/pbix_template/`, read in memory) keeps only `Not Logged`, `Planned Loss` and `Unplanned Loss`. Our build does the same ([b7-loss-rows.js:13-17, 228-231](../scripts/vfc/b7-loss-rows.js)).
- So `Micro Stoppage`, "Production not scheduled" and "NPD/Capex & Trials" never reach the report. No Power BI rule names micro stoppage. The only hit for the word in the templates is a Mira replacement `Microfermate` to `Minor Stops`.
- Size: Hull raw days 2026-11-08 to 2026-11-12 hold 393 `Micro Stoppage` rows, 350 min on B2 Auto. Nottingham raw days hold none. Full month not measured (the dropped rows are not in the lake).
- `Minor Stops` is something else: an operator-booked subgroup under `Unplanned Loss`. It is kept and shows in the workbook (for example 7.9 % on Nottingham S11).
- The rule book defines Minor Stops as any stop under 10 minutes, unplanned (v1 May 2026 p. 53; v3 August 2026 slide 8). It does not mention "micro". That `Micro Stoppage` is the same thing is a reading, not stated.
- The rule book says production not scheduled and NPD/CapEx do not impact OEE (v1 p. 52): dropping those two is consistent with it.

### 8.2 Not Logged
- It is a loss reason booked on a stop, and it is sometimes there and sometimes not. October lake files: Hull 65 events, Nottingham 102, Weinheim 0, Chartres has no such group. (Chartres and Tuzla load a remainder as `Not Logged` by construction, section 5.)
- Tableau and Power BI both add it to unplanned loss (section 3).
- The Nottingham Power BI report has a measure `Rate Loss calculation` = 1 - (Loss % CU excluding Not Logged + OEE % (Weighted)). Reckitt already computes the remainder as a "rate loss" there. Where that measure is shown is not known.
- The rule book has nothing on Not Logged. A derived remainder must not reuse the name (it would mix with the real value from the data).

### 8.3 Reckitt rule files
- RPS Manufacturing KPI Rule Book v1 (May 2026, p. 49 to 58): OEE = Up Time / Scheduled Time, PDT = planned losses / Scheduled Time, UPDT = unplanned losses / Scheduled Time. Scheduled Time = Operating Time + Planned Losses; Operating Time = Up Time + Unplanned Losses. So the parts add to 100 % by definition. The aggregation example (p. 58) adds to 100.0 with Rejects as a fourth part: 70.4 + 15.8 + 13.5 + 0.3. Nothing on seconds or rounding. Page 54 has typos (566 against 556): do not quote its percentages.
- `downloads/RULE/` (git-ignored, read 2026-11-24): `KPI Rule Book OEE.pdf` (version 3, August 2026, 22 slides), `OEE Validation Rules.xlsx`, `OEE Template _Example_RPS.xlsx`.
  - The PDF has no 100 % rule and no `Uncounted Loss`. New against v1: the `Rejects` loss row is gone, two legal rows are merged, nominal speed corrections apply retroactively for the year.
  - Validation file, rule 1: OEE + PDT + UPDT + Uncounted Loss = 100 %. Percentages must be between 0 and 100 %, except Reduced Speed (-100 to 100 %).
  - Template: the column `Unrecorded` (comment: "Uncounted Loss") is the formula 100 % minus OEE, PDT, UPDT and Rejects, outside UPDT. It is negative in 44 of 120 rows with numbers (smallest -3.5 %). UPDT sums the columns Lack Of Resources to Others; `Process Failure Time` is not in that sum although the validation rule counts it in UPDT.
  - `Process Failure Time` (Level 2 and 3 `Process Failure`, unplanned): "an unexpected process stoppage of greater than 10 mins except the conditions explained in breakdown". Our EU Daily Losses data has no such subgroup.
  - In the loaded EU Daily Losses table (whole minutes, all months in that file): Others 5,047 h, Reduced Speed 1,065 h, Not Logged 1,234 h; Refilling Materials is Planned Loss (11,001 h against 37 h unplanned), as in the template.

## 9. Decision of 2026-11-24 and what follows

Reckitt decided in the meeting: OEE, PDT and UPDT must close to 100 %.
- The remainder is `1 - OEE - PDT - UPDT` over the same denominator, put into `Reduced Speed` (working choice; `Others` was also allowed), negative when the parts exceed 100 % (Chartres). It is never stored in a table or file: a Tableau calculation at read time.
- The dropped seconds must be added (section 6, rule at data level).
- The dropped micro stoppages must be added and booked as `Minor Stops`.

Effect on section 6: step 2 (load the remainder as `Not Logged` in the flows) is decided against. Step 1 stays, but the remainder is shown as `Reduced Speed`, not as a new `Unaccounted %` part. The exact-seconds change is now wanted, not optional. Both flow changes are still backlog, nothing is built: `NOTES.md` "Backlog from James, 2026-11-24" and `session_handover/oee-updt-pdt-handover.md` (B1 to B3).

Known cost of the choice: the remainder is added to the Reduced Speed that operators booked themselves, so that bar then mixes booked and derived time. The share of booked Reduced Speed against capacity is not measured. Reckitt's own files keep the remainder as `Uncounted Loss` outside UPDT: the question where it should go is drafted for Reckitt, not answered.
