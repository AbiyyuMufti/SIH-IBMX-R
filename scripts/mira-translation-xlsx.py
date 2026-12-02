"""Excel for Mira to check our English names of the loss reasons, machine parts and
sub groups (same format as prompt-response/chartres-translation-review.xlsx).
Reads the normalized Mira line_losses files, writes the workbook. No lake access.

Usage: python -I scripts/mira-translation-xlsx.py <folder with source/line_losses/site=Mira>
                                                   <out .xlsx>
"""
import glob
import os
import re
import sys

import pandas as pd
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

SRC, OUT = sys.argv[1], sys.argv[2]

# Italian phrase -> English, applied longest first on the upper-case name.
PHRASES = {
    "LINEA NON IMPEGNATA": "Line not scheduled",
    "RIP. / SOST.": "Repair / replace",
    "RIP. / SIST.": "Repair / fix",
    "MANCANZA CORRENTE / ARIA / VAPORE": "No power / air / steam",
    "PULIZIA LINEA / CIL": "Line cleaning (CIL)",
    "MANUTENZIONE / CIL": "Maintenance / CIL",
    "AVVIO FERMATA": "Start / stop (sanitation)",
    "MANUTENZIONE PIANIFICATA": "Planned maintenance",
    "QUALITA' PRODOTTO FINITO": "Quality: finished product",
    "QUALITA' MATERIALE": "Quality: material",
    "SOSTA PAGATA": "Paid break",
    "SAFETY MEETING": "Safety meeting",
    "CAMBIO FORMATO": "Format changeover",
    "CAMBIO PRODOTTO": "Product changeover",
    "CAMBIO CODICE": "Code changeover",
    "CAMBIO DOSATORI": "Dosing unit change",
    "CAMBIO BOBINA": "Reel change",
    "CAMBIO ZIP": "Zip change",
    "CARICO BOBINE FILM": "Film reel loading",
    "DISCENSORE APOLLO": "Apollo dispenser",
    "ASCENSORE APOLLO": "Apollo elevator",
    "MANCANZA DISCESA POLVERE": "No powder descent",
    "INCEPPAMENTO ALIMENTAZIONE TAPPI": "Jam: cap feeding",
    "INCEPPAMENTO AVVITATURA TAPPI (PRECI)": "Jam: cap screwing (Preci)",
    "INSERIMENTO BICCHIERINI (PRECI)": "Cup insertion (Preci)",
    "ALIMENTAZIONE BICCHIERINI": "Cup feeding",
    "INCEPPAMENTO TUBI": "Jam: tubes",
    "INCEPPO FLC. SU TASCHE": "Jam: bottles in pockets",
    "INCEPPO FLC. SU TESTA": "Jam: bottles at the head",
    "INCEPPO FLACONI SU STELLE": "Jam: bottles on star wheels",
    "INCEPPO FLC. SU TRAMOGGIA": "Jam: bottles in the hopper",
    "INCEPPO FLACONI VUOTI SU NASTRI AEREI": "Jam: empty bottles on overhead belts",
    "CADUTA FLACONI NEL TRASPORTO": "Bottles falling on the conveyor",
    "CADUTA FLACONI NASTRO DOPO GIRAMAT": "Bottles falling on belt after turner",
    "CADUTA FLACONI SU NASTRO": "Bottles falling on belt",
    "INCEPPO SFOGLIATORE PALLET": "Jam: pallet destacker",
    "INCEPPO CARTONI SOLLEVATORE": "Jam: cartons at the lifter",
    "INCEPPO SU PALLETIZZATORE": "Jam: palletiser",
    "INCEPPO SU TRASPORTI": "Jam: conveyors",
    "INCEPPO SU COCLEA": "Jam: screw conveyor",
    "INCEPPO SU DIVIDER": "Jam: divider",
    "INCEPPO FLACONE SU COCLEA BUNDLE": "Jam: bottle on screw (bundle)",
    "INCEPPO FLACONE SU COCLEA": "Jam: bottle on screw",
    "INCEPPO FLACONI SU AVVOLGITURA": "Jam: bottles at the wrapper",
    "INCEPPO FLACONI SU SEPARATORE": "Jam: bottles on separator",
    "INCEPPO FILM BUNDLE": "Jam: film (bundle)",
    "INCEPPO FLACONI": "Jam: bottles",
    "INCEPPO CARTONI": "Jam: cartons",
    "INCEPPO FILM": "Jam: film",
    "INCEPPO FLAG": "Jam: flag label",
    "MANCANZA FILM FASCIATRICE": "No film on the stretch wrapper",
    "MANCANZA PALETTE / FALDE": "No pallets / layer sheets",
    "MANCANZA PALETTE": "No pallets",
    "MANCANZA PERSONALE": "No staff",
    "MANCANZA PRODOTTO": "No product",
    "MANCANZA MATERIALI": "No materials",
    "ETICHETTATRICE TOP STICKER": "Top sticker labeller",
    "ETICHETTATRICE TUBO": "Tube labeller",
    "ETICHETTATRICE TAPPO": "Cap labeller",
    "ETICHETTATRICE CASSA": "Case labeller",
    "ETICHETTA CARTONI": "Carton label",
    "ETICHETTE FARDELLI": "Bundle labels",
    "ETICHETTE": "Labels",
    "ETICHETTATRICE": "Labeller",
    "ETICHETT. CASSA": "Case labeller",
    "FORMATRICE CARTONI": "Carton former",
    "FORMATRICE": "Former",
    "GRUPPO COLLA FORMA CASSE": "Glue unit of the case erector",
    "GRUPPO COLLA": "Glue unit",
    "FORMA CASSE": "Case erector",
    "CHIUDI CASSE": "Case sealer",
    "CHIUSURA CARTONI": "Carton closing",
    "CHIUDITRICE": "Closer",
    "INCARTONATRICE": "Cartoner",
    "INSCATOLATRICE": "Case packer",
    "P&P - INSCATOLATRICE": "Case packer (P&P)",
    "PALLETTIZZATORE": "Palletiser",
    "SFOGLIATORE PALETTE": "Pallet destacker",
    "FORMAZIONE PALETTA": "Pallet forming",
    "SORTER TAPPI": "Cap sorter",
    "ORIENTATORE TAPPI": "Cap orienter",
    "RADDRIZZA FLACONI": "Bottle uprighter",
    "ORIENTA FLACONI": "Bottle orienter",
    "RIEMPITRICE": "Filler",
    "RIEMPTRICE": "Filler (misspelled)",
    "RIEMPIMENTO": "Filling",
    "TAPPATRICE": "Capper",
    "TAPPI": "Caps",
    "BICCHIERINI": "Cups",
    "VASSOIATRICE": "Tray packer",
    "VASSOI": "Trays",
    "FILMATRICE": "Film wrapper",
    "SLEEVERATRICE FILM": "Sleeve wrapper (film)",
    "SLEEVERATRICE BUNDLE": "Sleeve wrapper (bundle)",
    "SLEEVERATRICE": "Sleeve wrapper",
    "FONDO LINEA": "End of line",
    "TERMO FARDELLI": "Bundle shrink oven",
    "BILANCIA CARTONI": "Carton check-weigher",
    "BILANCIA CRT.": "Carton check-weigher",
    "BILANCIA": "Check-weigher",
    "DATARIO": "Date coder",
    "ELEVATORE": "Elevator",
    "TRASPORTI": "Conveyors",
    "RULLIERA ESTERNA": "External roller conveyor",
    "RULLIERA \\ PIERI": "Roller conveyor / Pieri",
    "COCLEA": "Screw conveyor",
    "FORNO": "Oven",
    "SEPARATORE": "Separator",
    "NASTRO STELLA PRESSATORE": "Star-wheel presser belt",
    "NASTRO STELLA": "Star-wheel belt",
    "NASTRI": "Belts",
    "INTASAMENTO SCIVOLO": "Chute blocked",
    "INTASAMENTO DOSATORE": "Dosing unit blocked",
    "PILLS INCASTRATE SU SCIVOLO": "Pills stuck on chute",
    "PILLS INCASTRATE SU HOPMANN": "Pills stuck on Hopmann",
    "FILTRO SPORCO": "Dirty filter",
    "CONTROLLO FILTRI": "Filter check",
    "FILM NON SALDATO": "Film not sealed",
    "ROTTURA FILM": "Film break",
    "APERTURA FILM": "Film opening",
    "CADUTA FARDELLI": "Bundles falling",
    "IMBALLAGGI DEFORMATI": "Deformed packs",
    "ASTUCCI RIGONFI": "Swollen cartons",
    "INSERIMENTO ASTUCCI": "Carton insertion",
    "CARICO ASTUCCI": "Carton loading",
    "SPINTORE ASTUCCI": "Carton pusher",
    "CARICO BLISTER": "Blister loading",
    "CARICATORE FALDE": "Layer-sheet loader",
    "INGRESSO SEPARAZIONE": "Separation infeed",
    "INGRESSO PACCHI": "Pack infeed",
    "ENTRATA": "Infeed",
    "GIRACARTONI": "Carton turner",
    "RASTREMATURA": "Tapering",
    "FUORI FASE": "Out of phase",
    "RULLI GOMMATORI": "Rubber rollers",
    "SVUOTAMENTO TRAMOGGIA 3° PIANO NAPISAN": "Emptying hopper, 3rd floor (Napisan)",
    "SOFFIAGGIO CLOUD DOPO CAMBIO DRUM": "Cloud blow-out after drum change",
    "PULIZIA LINEA": "Line cleaning",
    "PULIZIA": "Cleaning",
    "MANUTENZIONE": "Maintenance",
    "REGOLAZIONI": "Adjustments",
    "FORMAZIONE": "Training",
    "ALTRO": "Other",
    "START UP": "Start-up",
    "COMPONENTI": "components",
    "COLLA": "Glue",
    "NAVETTA": "Shuttle",
    "FLOWPACKER": "Flowpacker",
    "RIEMPITRICE": "Filler",
    "ESTERNE": "External (changeovers)",
}
ORDER = sorted(PHRASES, key=len, reverse=True)
UNIT_FIX = (("PERDITA VELOCITA'", "Speed loss"), ("PERDITA VELOCITÀ", "Speed loss"), ("PERDITÀ VELOCITÀ", "Speed loss"))


def english(name):
    text = str(name).strip()
    up = re.sub(r"\s+", " ", text.upper())
    if up in PHRASES:
        return PHRASES[up]
    for a, b in UNIT_FIX:
        if up == a:
            return b
    out = up
    for k in ORDER:
        if k in out:
            out = out.replace(k, "\x00" + PHRASES[k] + "\x01")
    if "\x00" not in out:
        return text.title() if text.isupper() else text
    parts = re.split("[\x00\x01]", out)
    # inside a phrase keep the English, outside keep the name as found (title case)
    res = []
    for i, p in enumerate(parts):
        res.append(p if i % 2 else p.title())
    return re.sub(r"\s+", " ", "".join(res)).strip()


SUB = {
    "Microfermate": "Micro stops (5 min or less)",
    "Regolazioni": "Adjustments (over 5 min)",
    "Rotture": "Breakdowns",
    "Mancanza Risorse": "Lack of resources",
    "Avvio Fermata / Sanificazione": "Start-up / stop, sanitation",
    "Manutenzione Giornaliera": "Daily maintenance and cleaning",
    "Manutenzione Pianificata": "Planned maintenance",
    "Cambio Prodotto": "Product changeover",
    "Cambio Formato": "Format changeover",
    "Cambio Codice": "Code changeover",
    "Rifornimento Materiali": "Material replenishment",
    "Pausa Pasto": "Meal break",
    "Linea Non Impegnata": "Line not scheduled",
    "Perdita Velocità": "Speed loss",
    "Problemi Qualità": "Quality problems",
    "Qualità": "Quality",
}
GROUP = {"Unplanned Loss": "Unplanned Loss", "Planned Loss": "Planned Loss",
         "Not Scheduled to Run": "Not Scheduled to Run",
         "Linea Non Impegnata": "Not Scheduled to Run (group typed in Italian)"}


def norm(s):
    return re.sub(r"\s+", " ", str(s).strip().lower())


files = sorted(glob.glob(os.path.join(SRC, "source", "line_losses", "site=Mira", "*.csv")))
df = pd.concat(pd.read_csv(f, dtype=str, keep_default_na=False) for f in files)
df["Duration"] = pd.to_numeric(df["Duration"], errors="coerce").fillna(0)
last_day = df["ShiftStartDate"].max()
first_day = df["ShiftStartDate"].min()


def top(series):
    return series.value_counts().index[0]


w = Workbook()
HEAD = PatternFill("solid", fgColor="1F4E79")
YELLOW = PatternFill("solid", fgColor="FFF2CC")


def sheet(ws, intro, header, rows, widths, answer_cols):
    for i, t in enumerate(intro, 1):
        ws.cell(i, 1, t).alignment = Alignment(wrap_text=False)
    r0 = len(intro) + 2
    for j, h in enumerate(header, 1):
        c = ws.cell(r0, j, h)
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = HEAD
        c.alignment = Alignment(wrap_text=True, vertical="center")
    for i, row in enumerate(rows, r0 + 1):
        for j, v in enumerate(row, 1):
            ws.cell(i, j, v)
        for j in answer_cols:
            ws.cell(i, j).fill = YELLOW
    for j, wd in enumerate(widths, 1):
        ws.column_dimensions[chr(64 + j)].width = wd
    ws.freeze_panes = ws.cell(r0 + 1, 3)
    dv = DataValidation(type="list", formula1='"Yes,No"', allow_blank=True)
    ws.add_data_validation(dv)
    dv.add(f"{chr(64 + answer_cols[0])}{r0 + 1}:{chr(64 + answer_cols[0])}{r0 + len(rows)}")


# sheet 1: reasons (OEELossLvl3Desc)
ws = w.active
ws.title = "1 Reasons"
g = df.groupby("OEELossLvl3Desc")
rows = []
for name, part in sorted(g, key=lambda kv: -kv[1]["Duration"].sum()):
    eq = part["Equipment"].replace("", pd.NA).dropna()
    rows.append([
        f"{part['MachineName'].nunique()} lines",
        name,
        eq.value_counts().index[0] if len(eq) else "(none)",
        english(name),
        GROUP.get(top(part["OEELossLvl3Group"]), top(part["OEELossLvl3Group"])),
        round(part["Duration"].sum()),
        None,
        None,
    ])
sheet(ws, [
    "Reason names as the Mira operators see them (the reason rows of the Foglio Macchina form). Is our English right?",
    "Machine part = the part of the line the reason belongs to (column Equipment of the file). Minutes = all minutes lost on this name "
    f"({first_day} to {last_day}), sorted from the biggest loss: start at the top.",
    "Answer Yes or No in the yellow cells. If No, write the right English name. Names of machine brands (Hagemann, Meshpack, Bema...) are kept.",
], ["Lines", "Name in the Mira workbook", "Machine part (Equipment)", "English used (our translation)",
    "Loss class in the file", "Minutes", "English OK?", "If No: the right name"],
    rows, [12, 44, 24, 44, 26, 12, 12, 34], [7, 8])

# sheet 2: machine parts
ws2 = w.create_sheet("2 Machine parts")
g = df.assign(Equipment=df["Equipment"].replace("", "(none)")).groupby("Equipment")
rows = []
for name, part in sorted(g, key=lambda kv: -kv[1]["Duration"].sum()):
    rows.append([f"{part['MachineName'].nunique()} lines", name, english(name) if name != "(none)" else "(no machine part: the reason stands alone)",
                 round(part["Duration"].sum()), None, None])
sheet(ws2, [
    "Machine parts (column Equipment). Is our English right?",
    "Minutes = all minutes lost on this machine part; sorted from the biggest loss.",
], ["Lines", "Name in the Mira workbook", "English used (our translation)", "Minutes", "English OK?",
    "If No: the right name"], rows, [12, 30, 48, 12, 12, 34], [5, 6])

# sheet 3: sub groups, with spelling variants
ws3 = w.create_sheet("3 Sub groups")
g = df.groupby("OEELossLvl3SubGroup")
rows = []
for name, part in sorted(g, key=lambda kv: -kv[1]["Duration"].sum()):
    key = SUB.get(name)
    if key is None:
        base = [k for k in SUB if norm(k) == norm(name)]
        key = SUB[base[0]] if base else english(name)
    variants = sorted({n for n in g.groups if norm(n) == norm(name) and n != name})
    note = ("same name, other capitals: " + ", ".join(variants)) if variants else ""
    rows.append([name, key, GROUP.get(top(part["OEELossLvl3Group"]), top(part["OEELossLvl3Group"])),
                 round(part["Duration"].sum()), note, None, None])
sheet(ws3, [
    "Sub groups (the second level of the loss tree). Is our English right, and may the spelling variants be one name?",
    "Mojibake in the console is not in the file: the accents (Qualità, Velocità) are stored correctly.",
], ["Name in the Mira workbook", "English used (our translation)", "Loss class in the file", "Minutes",
    "Spelling variants", "English OK?", "If No: the right name"], rows, [34, 40, 30, 12, 44, 12, 34], [6, 7])

# sheet 4: questions
wq = w.create_sheet("Questions")
qs = [
    ("LOSS NAMES (sheets 1, 2 and 3). We store every stop under an English name. Please check the English next to each Mira name "
     "(sheet 1 reasons, sheet 2 machine parts, sheet 3 sub groups). Answer Yes or No in the yellow cells; if No, write the right name. "
     "Start at the top: the lists are sorted by the minutes lost."),
    ("Some names exist in two spellings (Rifornimento Materiali / materiali, Perdita Velocità / Perdità velocità, Qualità / Problemi Qualità). "
     "Are they the same thing? If yes we merge them into one name."),
    ('The loss class "Linea Non Impegnata" is typed as the group on one line and as a sub group under "Not Scheduled to Run" on the others. '
     "Do you agree they are the same (line not scheduled)?"),
    ("In the Plan OPT sheet the columns Defect Parts and Target are a copy of Capacity (formula). Do you count rejected packs anywhere "
     "(for example the check-weigher sheet)? Today we take Good Parts = tubes / packs counted per hour."),
    ("Hours without production get a 60 minute row 'Line not scheduled' with Loss Units 0. Is a night shift or weekend with no plan always "
     "typed this way?"),
]
wq.cell(1, 1, "#").font = Font(bold=True, color="FFFFFF")
wq.cell(1, 2, "Question").font = Font(bold=True, color="FFFFFF")
wq.cell(1, 3, "Your answer").font = Font(bold=True, color="FFFFFF")
for c in (1, 2, 3):
    wq.cell(1, c).fill = HEAD
for i, q in enumerate(qs, 2):
    wq.cell(i, 1, i - 1)
    wq.cell(i, 2, q).alignment = Alignment(wrap_text=True, vertical="top")
    wq.cell(i, 3).fill = YELLOW
wq.column_dimensions["A"].width = 5
wq.column_dimensions["B"].width = 130
wq.column_dimensions["C"].width = 60
w.save(OUT)
print("wrote", OUT, len(df), "stop rows;", "reasons", len(w["1 Reasons"]["B"]) - 5)
