# Backlog: open items only

The one list to answer "what is open". `NOTES.md` is history: do not take open items from it.
Finished item: delete its row here in the same session and log it in `NOTES.md`.
Last reviewed: 2026-12-07 end of day (Provideam, Mira, Tuzla checked in the lake).

## Check first
| Item | Waiting on |
|---|---|
| Leaked `*.local.json`: history rewritten and force-pushed 2026-12-07; old local branches must never be pushed. Key owners should still replace the Provideam key and the client secret; GitHub Support can purge cached commit 994b6e9 | user |

## Provideam
| Item | Waiting on |
|---|---|

## Sites
| Item | Waiting on |
|---|---|
| SIH candidate fact: second Tableau done; compare the differences site by site | user |
| Tuzla: site questions | site |
| Mira: live since 2026-12-07. Open: site questions, Linea Ares 4 Dec has no plan file | user |
| Tuzla: in January the rows move to the 2027 workbook: hourly flow and `Tuzla OEE daily month resend` need the new file (late edits live since 2026-12-07, weekly packages, `docs/tuzla-live.md` 3.1b; Nov 1-28 stays as is, user) | January |
| Power Automate by script (postponed 2026-12-04): test packages in `power-automate/`, import not confirmed | user |
| Chartres late edits, design A (2026-12-07, after the Chartres meeting): new node `1.2 Skip unchanged rows` (newest `Date et heure de la saisie` per workbook-day wins, older entry and unchanged row skipped, hash in flow context), `MAX_ROWS` 10 -> 31; Power Automate copy `OEE daily month resend to chartres-live` (daily 02:00 UTC, files modified since the start of the previous month, 2 POSTs per workbook = one per month). Fixes B9. Full design: top of `session_handover/chartres-handover.md` | meeting, user's go |
| Chartres B10: three new loss columns; products without brand / size | Laura |
| Shift report flow | postponed |

## Data and KPI
| Item | Waiting on |
|---|---|
| B5: Weinheim `Breakdown Types` empty (`RULES.Weinheim` in `scripts/vfc/b7-loss-rows.js`) | later |
| B11: compare SIH KPIs with the dashboard's | later |
| B12: loss `Comment` from SIH hourly entries | SIH VFC |

## Tableau
Kept in `../bi-builder/docs/backlog.md` (including B1, close to 100 %). Check its status there before quoting.
