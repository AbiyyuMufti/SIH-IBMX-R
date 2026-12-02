# Mira OEE data: questions for the site (2026-12-02)

We are loading your OEE files into the common European report. We read the workbook template and the files in the `POWERBI` folder and loaded what we can. We would be grateful for your help with the points below, and we will correct the data once we have your answers.

## Files and delivery
1. The files named `...combined Novembre` hold 27 Jan to 30 Nov 2026. Who builds them, and how often? Should we read them, or the per-line daily files?
2. The combined files contain empty rows (for example 114 in Plan OPT). Are they expected?
3. The daily files of 1 Dec 2026 cover 7 lines (L1, L2, L4, L5, L7, POLVERI L8, TABS L4). Were L3, L6, Ares, HESSER, TABS L5/L6 and POLVERI L9 not running, or are their files saved elsewhere?
4. `Foglio macchina TABS L4__` and `Foglio macchina TABS L4_011226` are identical. Is one a copy that can be ignored?
5. At what time of day is the `POWERBI` folder up to date, and is it the folder that will keep receiving the files each day?

## Template
6. In the sheet Plan OPT the columns Defect Parts and Target are a copy of Capacity. Are rejected packs counted anywhere (for example the check-weigher sheet), or is Good Parts the number counted on the line?
7. About 130 rows in the Line Losses files have the part name `#REF!`. Which cell in the template gives it, and can it be corrected?
8. One row in Line Losses (4 Feb 2026, Tabs Linea 5, `RIP. / SIST. COMPONENTI`) has no minutes. Is it a typing gap?
9. Hours with no product get a 60-minute row `LINEA NON IMPEGNATA` with 0 loss units. Is this always how a day without a plan is typed? Is a safety meeting counted as "not scheduled to run" on purpose?
10. Loss Units = minutes x standard speed (4 min x 110 per minute = 440). Is the standard speed the one printed on the product order?
11. Shifts 1, 2, 3: are they 07:00 to 15:00, 15:00 to 23:00 and 23:00 to 07:00 on every line? For the night shift, a stop at 02:00 belongs to the day the shift started: is that right?

## Names and targets
12. Please check the English names we use in `mira-translation-review.xlsx` (sheet 1 reasons, sheet 2 machine parts, sheet 3 sub groups). Answer Yes or No in the yellow cells and write the right name where needed.
13. Some names exist in two spellings (Rifornimento Materiali / materiali, Perdita Velocità / Perdità velocità, Qualità / Problemi Qualità). Are they the same thing? One line types the group "Linea Non Impegnata" instead of "Not Scheduled to Run": the same?
14. There are two GlidePath files: `Glidepath Mira Add Updates Inside` (from 2025) and `Mira GlidePath Targets Add Updates as New Columns` (from 2026). Which one is current?
15. The Format List `Mira Format List Jan 2026` has 67 products. Is it complete for all 15 lines (for example HESSER A and C, TABS lines)?
