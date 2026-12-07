// Builds the English names lookup from mira-translation.csv.
// In: msg.payload = parsed rows (Kind, Italian, English). Stores flow
// context translation_Mira: {reason: {it: en}, part: {it: en}}.
// Out 1: the site name. Out 2: a failed item (no rows).
var rows = Array.isArray(msg.payload) ? msg.payload : [];

// A byte order mark can sit in the first column name.
function clean(row) {
  var out = {};
  Object.keys(row).forEach(function (column) {
    out[column.replace(/﻿/g, '')] = row[column];
  });
  return out;
}

var lookup = {
  reason: {},
  part: {}
};
var kept = 0;
rows.map(clean).forEach(function (row) {
  var kind = String(row.Kind || '').trim();
  var italian = String(row.Italian || '').trim();
  if (!lookup[kind] || !italian) {
    return;
  }
  lookup[kind][italian] = String(row.English || '').trim();
  kept++;
});

if (!kept) {
  msg.payload = {
    failed: 'translation Mira: no rows in the file'
  };
  return [null, msg];
}
flow.set('translation_' + msg.site, lookup);
node.status({
  fill: 'green',
  shape: 'dot',
  text: kept + ' names'
});
msg.payload = msg.site;
return [msg, null];
