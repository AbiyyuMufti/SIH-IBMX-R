# Breakdown Types: typos and spelling variants (Hull, Nottingham)

| At a glance | |
|---|---|
| **What** | `Breakdown Types` holds the raw loss sub group text of the source. Some values are typos or variants of one another |
| **Effect** | Only charts that group by `Breakdown Types` (one bar per spelling). `OEELossLvl3SubGroup` is already clean, no percentage changes |
| **Data** | `EU_OEE_Fact` loss rows, local lake copy of 2026-11-25, data to 2026-11-23 |
| **Status** | Decided 2026-11-25: fix only the breakdown spellings now (`Beakdown - Mechanical`; Weinheim `Breakdowns`, `Coding` -> `Breakdown`). All other variants below are fixed at a later date. Nothing changed yet. Plan: `session_handover/history-rewrite-handover.md` (local) |
| **Rule** | Per site, the spelling with the most rows wins (user, 2026-11-25) |

"Since Nov" = rows dated 2026-11-01 to 2026-11-23.

## Proposed merges
| Site | Becomes (most rows) | Rows | Since Nov | Replaces (rows / since Nov) |
|---|---|---|---|---|
| Hull | Breakdown - Mechanical | 8,169 | 178 | Beakdown - Mechanical (12 / 0) |
| Hull | Operator Asset Care | 7,257 | 280 | Operater Asset Care (1 / 0), Operator asset care (1 / 0) |
| Hull | Adjustment | 56,685 | 1,476 | Adjustments (2,131 / 36) |
| Hull | Lack of Resource | 6,349 | 127 | Lack of resources (623 / 10), Lack of Resources (6 / 0) |
| Hull | In process Quality Control | 23,469 | 712 | In Process Quality Control (212 / 3) |
| Hull | Start-up/End-up & Sanitization | 14,865 | 465 | Start Up and Sanitisation (132 / 0) |
| Hull | Meals & Breaks | 8,052 | 213 | Breaks and Meal (21 / 0) |
| Nottingham | Lack of Resources | 12,227 | 561 | Lack Of Resources (14 / 3) |

Open: Hull `Lack of Resource` wins by count but differs from Nottingham and the clean sub group (`Lack Of Resources`).
Proposed exception: Hull also becomes `Lack of Resources`.

## Not merged
- Differences between sites: Nottingham `Breaks and Meals`, `Start up & Sanitisation`, `Product Changeover`; Hull `Meals & Breaks`, `Product Change Over`.
- Nottingham `Breakdown` (94 rows, no mechanical / electrical): not a typo.
- `Minor Stop`, `Other`, `Machine Stop`, `Unutilized capacity loss`: one spelling per site.

## Notes
- The map applies to new rows too, so a source that keeps typing an old spelling is still corrected.
- `Breakdown Types` is taken before `keyReplace` in `scripts/vfc/b7-loss-rows.js`: it needs its own exact-match map.
- Weinheim is empty today (`breakdownTypes: false`); its source spellings are not reviewed here.
