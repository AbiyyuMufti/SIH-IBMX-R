# Provideam fetch: the daily source files from the Provideam API

| At a glance | |
|---|---|
| **What** | VFC tab `Provideam fetch` (`flows/eu_report/vfc-provideam-fetch.json`, 50 nodes): every day it calls the Provideam report API once per site, report type and month (the previous and the current month, `pdMonth`), writes the source CSV of the month to `<root>/pbi_report/source/<type>/site=<Site>/<type>_<YYYY-MM>.csv` (a resend replaces it; an empty or failed answer writes nothing), then sends one month job `{sites, from, to}` to `PBI report build` and `PBI report build 2`, which write the report tables as month files, and `EU OEE Fact write` writes fact month files from 2026-11 on (`FIRST_MONTH_JOB`). Day files were written from 2026-11-01 to the switch to month files (2026-12) |
| **Replaces** | The SharePoint exports (Power Automate, normalizer, upload by hand) and the lake watcher tab `PBI report listener` (removed 2026-11-02) |
| **Schedule** | Every day, one site per run: 07:00 UTC Hull, 08:00 Nottingham, 09:00 Weinheim (`SITE_HOURS` in node 1.1; clock `0 7-9 * * *`), 8 calls per run (4 types x 2 months), so late corrections of the two months arrive the next morning. Backfill: inject `{"from","to"}` months (or `{"start","end"}` days: their months), 2 months at most (`MAX_MONTHS`), never before `FIRST_MONTH` 2026-11. Month calls checked live 2026-12-07 (November, all sites and types: HTTP 200, 1 to 29 s, largest answer Nottingham Mode Log 13 MB, `scripts/test-provideam-month.js`) |
| **Days** | From `FIRST_DAY` = 2026-11-01 on. The months up to October 2026 are month files and are never touched by this tab (October 2026 was rebuilt from the API once, [provideam-reports.md](provideam-reports.md)) |
| **Sites** | `SITES` in 1.1: Hull, Nottingham, Weinheim (added 2026-11-04). The 0 rows seen on 29 Oct 2026 were a lag: 22 Oct to 2 Nov and 2 Mar and 15 Sep gave the same lines as the SharePoint files in all four types. A site also needs `reportSource: 'provideam'` in `1.1 CONFIG` and its four body files |
| **Settings** | API key: `provideam: {baseUrl, apiKey}` in `1.1 CONFIG` (Config tab, placeholder in the committed flow; the Run monitor hides it). Report bodies: `<root>/reference/provideam_reports/site=<Site>/<type>.json` |
| **Dry run** | `DRY_RUN = true` in 1.1 by default: calls and converts, writes no file, starts no build; the log shows the row counts |
| **Test** | `node scripts/test-vfc-provideam-fetch.js` (fake API, made-up rows). Real-data proof 2026-11-02: see Checks |

## Flow
| Lane | Nodes |
|---|---|
| 1 TRIGGERS & FETCH SETTINGS | clock 07:00 UTC, backfill inject, link in `provideam-fetch BACKFILL` -> `1.1 FETCH SETTINGS (edit here)`: one task `{site, type, day}` per day, site and type |
| 2 CALLS | split, one call per 2 s, `Set body file`, read object, `Build Provideam request` (day as `pdDay`, header `apiKey`, `application/json-patch+json`), http request, `Make source CSV` |
| 3 WRITE SOURCE FILE | write object (a rerun of the day replaces it) |
| 4 RUN DONE | join (sends on the last task, `msg.complete`, or after 10 min), `Build the build job`, wait 30 s, link outs `to pbi-report BACKFILL` and `to pbi-report-2 BACKFILL` (connect them by hand after import, as the Run monitor's) |
| 5 to 7 ERRORS, LOG, LOG WRITE | the shared log lanes, `logs/provideam-fetch/log_YYYY-MM.csv` |

A day goes to the build when all four types of at least one site came back. The build tabs list the source folder and read only the files that exist, so a missing file is logged and skipped there. A lost call (no answer, missing body file) holds the join until its 10-minute timeout; the log counts it and the next day's run fetches the day again.

## Report types and calls
| Type | Path | Body (lake file) | Rows kept |
|---|---|---|---|
| `plan_opt` | `/api/v1/Report/ObjectByPeriod` | daily report 23 (Hull) / 28 (Nottingham) | all but the grand total |
| `run_rates` | `/api/v1/Report/ObjectByPeriod` | daily report 30 / 27 | all (hours 06:00 to 05:00 of the production day) |
| `line_losses` | `/api/v1/report/objectmodelog` | Mode Log body built 2026-11-02 (`fdPartDesc` as part) | all but `Run` events |
| `volume_loss_correction` | `/api/v1/report/periodbyobjectandloss` | loss body built 2026-11-02 (`losses` parameter required) | the groups in `keepTypes` of the body file |

Body file: `{"note": ..., "body": <Provideam request>, "keepTypes": [...]}` (`keepTypes` only for the correction). The flow only sets `periods`. Machines: the ids of every machine that appears in the SharePoint exports of that type from 2024-12 to 2026-10 (machine ids mapped to names with `machine/get`); machines the exports never had (`GT4 - Auto` in losses, `N11 Auto`, Nottingham manufacturing lines) are left out. To add a machine: add its id to the body file in the lake, no flow change. The files are kept locally in `sharepoint/reference/provideam_reports/` (git-ignored, they hold customer machine ids).

The CSV text rules are those of the October check ([provideam-reports.md](provideam-reports.md), "Source CSV rules"), with one change: run rates keep the hours of the production day (06:00 to 05:00 the next morning), not calendar hours. The October 2026 run rates month file got the hours 1 Nov 00:00 to 05:00 (production day 31 Oct) once, so the two meet without gap or overlap.

## Build tabs with days
`PBI report build` and `PBI report build 2` accept `{"tables", "sites", "days": ["YYYY-MM-DD", ...]}`: a day is used where a month is used, `plan_opt_2026-11-01.csv` in, `Plan_OPT_EU_2026-11-01_provideam.parquet` out. Changed nodes: `1.1 TASK SETTINGS` (days), `Store ... months` (recognise day files). Every job also rewrites the per-site files (`Format_List_EU`, `Site_PDT_Targets`, `Site_UPDT_Targets`) from the reference files. The job queue nodes of the removed listener are gone (2 nodes per tab).

## Checks (2026-11-02)
- The 8 lake bodies called live for 1 Nov 2026: HTTP 200, 1.6 to 5 s each.
- The tab run offline on those real answers: the 8 day files are line for line the text of the converter proven on October (only difference: `GT4 - Auto` and `N11 Auto` plan rows, kept because they are in earlier exports; the build drops them as before).
- Both build tabs run offline (`scripts/local-report-build.js days=2026-11-01 root=<copy>`) on those files: 0 errors, `Plan_OPT_EU`, `Time_Utilisation_EU`, `Daily_Losses_EU`, `Run_Rates_EU`, `Volume_CoV_EU` written as day files for Hull and Nottingham.
- Run in the VFC 2026-11-03 (backfill 1 to 2 Nov, dry run first, then real): 16 of 16 calls answered, 16 source files written, both build tabs started through the link outs. Report day files written for both sites. Row counts of the fetch (Hull / Nottingham): plan_opt 28 and 19 / 57, line_losses 431 and 173 / 208, volume_loss_correction 161 and 99 / 247 and 143, run_rates 147 (2 Nov) / 402 and 274. 2 Nov was still a partial day, the next daily run fetches it again.
- Day files against the October month files (`Plan_OPT_EU`, `Time_Utilisation_EU`, `Daily_Losses_EU`, `Run_Rates_EU`, `Volume_CoV_EU`, both sites): same columns, same all-blank columns (Nottingham has no Format List, so Brand, Unit Size, Unit Count/Format, Extra Info are blank as in October), `Data Source` = `Provideam`, blank targets and blank Dept/Area/Product Type (machines not in Machine Names) at the same share as October, numeric ranges in the same range. The log notes "skipped: not in Format List", "not in Machine Names" and "no OEE target for ... Symex suite-Hull" are counters, the rows are still written. Values were not compared against the API answers line by line.
- Settings in the VFC: `DRY_RUN = false` in `Provideam fetch`, `PBI report build` and `PBI report build 2` (set by hand after the dry run). After importing the Config tab click `Apply`: without it `1.1 CONFIG` is not in global context and the fetch stops with "fill in provideam.apiKey in 1.1 CONFIG".

## Backfill size limit (learnt 2026-11-17)
A backfill of 7 days (84 calls) stalled twice in the VFC: the log stopped at 78 and 79 of 84 calls, no `run:` line, no build, no error. Runs of 12, 24 and 36 calls (1 to 3 days) finished every time. The calls go out one per 2 s, so 84 calls need about 3 minutes; both stalled runs stopped after about 2.5 minutes, the finished ones took under 2. Reading (inferred, not proven): the VFC drops the open messages of a run that lasts too long (the rule in AGENTS.md), and with them the join, so its 10-minute timeout never fires. Use at most 3 days per backfill (36 calls). The daily clock run (`DAYS_BACK` 3) is 36 calls and is safe. `MAX_DAYS` 14 in `scripts/vfc/f1-fetch-settings.js` is too high: proposal to set it to 3 (not done, needs a rebuild and re-import). A redeploy of the tab clears a stalled run; a later run is not blocked by it.

## Weinheim (2026-11-04)
Bodies = the Nottingham ones with the machine ids of reports 37 and 38 (`261`, `263` to `267`); the fields are identical. Weinheim's Mode Log has to ask for `fdPartName` (code + description, as the export), `fdPartDesc` gives the code only: node `Make source CSV` takes `fdPartName` when it is there. Checked on 2026-10-22, 10-27, 11-02, 09-15 and 03-10: plan OPT, run rates, line losses and correction, every API line is a line of the normalized SharePoint file. History 2025-01 to 2026-10 uploaded as month files (`pbi_report/source/<type>/site=Weinheim/`); the month 2026-11 is not uploaded, the day files cover it. Weekdays only (German holidays have no rows).

## Time convention (open decision, 2026-11-04)
Every table holds the plant's local wall clock, no conversion. A report day is the plant's production day (06:00 to 05:59 local); `Date` is a plain date. Hull and Nottingham use Europe/London, Weinheim Europe/Berlin: both zones change on the same dates, so Weinheim is always exactly 1 hour ahead. The VFC parquet node marks timestamp columns `isAdjustedToUTC=true`; the offline month files of Hull were written with false. The values are equal. Proposal and options: `session_handover/weinheim-handover.md` (not in git).

## Import (VFC)
First run `node scripts/make-local-config.js`: it writes [flows/eu_report/vfc-config.local.json](../flows/eu_report/vfc-config.local.json), the committed Config with platform, tenant, technical user and Provideam key filled from `.env` (git-ignored). The other files hold no secret: import them straight from `flows/`. Do not use the older `flows/*.local.json` copies of the other tabs (2026-10-20, old schema).

| # | Import this file | Replaces tab | After import |
|---|---|---|---|
| 1 | [flows/eu_report/vfc-config.local.json](../flows/eu_report/vfc-config.local.json) | `Config` | nothing to fill; click Apply |
| 2 | [flows/eu_report/vfc-pbi-report.json](../flows/eu_report/vfc-pbi-report.json) | `PBI report build` | node `1.1 TASK SETTINGS (edit here)`: `DRY_RUN` of the 3 tables to false |
| 3 | [flows/eu_report/vfc-pbi-report-2.json](../flows/eu_report/vfc-pbi-report-2.json) | `PBI report build 2` (new tab) | node `1.1 TASK SETTINGS (edit here)`: `DRY_RUN` of the 5 tables to false |
| 4 | [flows/eu_report/vfc-provideam-fetch.json](../flows/eu_report/vfc-provideam-fetch.json) | `Provideam fetch` (new tab) | connect link out `to pbi-report BACKFILL` to link in `pbi-report BACKFILL` (tab 2) and `to pbi-report-2 BACKFILL` to `pbi-report-2 BACKFILL` (tab 3) |
| 5 | [flows/eu_report/vfc-run-monitor.json](../flows/eu_report/vfc-run-monitor.json) | `Run monitor` | node `2.1 Build monitor page`: `COMMAND_KEY` again; connect its 5 `to <flow> BACKFILL` link outs |
| 6 | (none) | `PBI report listener` | delete the tab |

Then Deploy, and in `Provideam fetch` click `Backfill (edit payload)` (1 to 2 Nov) with `DRY_RUN = true` in node `1.1 FETCH SETTINGS (edit here)`: the debug `Run log` shows the row count per site and type. If it looks right, set `DRY_RUN = false` and click it again.
