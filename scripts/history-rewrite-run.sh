#!/bin/sh
# Fresh run of the 2026-11-26 history rewrite. Reads the lake, writes only
# locally (the lake copy is also the backup). Nothing is uploaded.
# Usage (repo root): sh scripts/history-rewrite-run.sh <stamp> <last day>
#   <stamp> names two new folders, <last day> is the newest November day.
# Needs: the old flows in downloads/rewrite-20261126/flows_old and the
# Chartres converter run downloads/chartres-convert/run20.
set -e
LAKE=downloads/lake-all-$1
W=downloads/rewrite-$1
PY=/c/Anaconda/python.exe
node scripts/datalake-download-fast.mjs . $LAKE eu_report/report/ \
  eu_report/pbi_report/source/ eu_report/reference/
mkdir -p $W/root/report $W/root/source
cp -r $LAKE/eu_report/reference $W/root/
cp -r $LAKE/eu_report/pbi_report/source/. $W/root/source/
cp -r $LAKE/eu_report/report/Dim $W/root/report/
DAYS=$(node -e "const n=Number('$2'.slice(8));console.log(Array.from({length:n},(_,i)=>'2026-11-'+String(i+1).padStart(2,'0')).join(','))")
T=tables=Plan_OPT_EU,Time_Utilisation_EU,Daily_Losses_EU
for v in old new; do
  F=flows=flows/legacy_report_generator_v0
  [ $v = old ] && F=flows=downloads/rewrite-20261126/flows_old
  node scripts/local-report-build.js $W/$v-m root=$W/root $T from=2024-12 to=2026-10 $F
  node scripts/local-report-build.js $W/$v-d root=$W/root $T days=$DAYS $F
done
$PY -I scripts/history_rewrite.py $LAKE $W downloads/chartres-convert/run20
PYTHONIOENCODING=utf-8 python scripts/history_rewrite_check.py $LAKE $W
echo "upload folder: $W/out/eu_report/report"
