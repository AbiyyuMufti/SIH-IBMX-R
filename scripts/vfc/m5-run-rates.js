// Builds the Run Rate rows of one line and day from the run rates file
// (one row per hour), with the rules of scripts/mira-convert.js: one row
// per shift day, line, shift and part of the hours with good parts.
// In: msg.file (type run_rates). Out 1: one fact message. Out 2: a log line.
var SITE = 'Mira';
var DATA_SOURCE = 'Excel';
var DAY_MS = 86400000;
var FORMAT_COLUMNS = [
  'Brand',
  'Unit Size',
  'Unit Count/Format',
  'Extra Info'
];

var cfg = flow.get('cfg');
var machines = flow.get('machines_' + SITE) || {};
var formats = flow.get('formats_' + SITE) || {};
var scope = flow.get('scope_' + SITE) || {};
var file = msg.file;
var m = file.machine;
var info = machines[m] || {};
var unique = m + '-' + SITE;
var loadedAt = Date.now();

function inEu(table, machine) {
  var rules = scope[table] || {
    keep: {},
    drop: {}
  };
  var cand = {
    MachineName: machine
  };
  var kept = Object.keys(rules.keep).every(function (column) {
    return rules.keep[column].indexOf(cand[column] || '') !== -1;
  });
  var dropped = Object.keys(rules.drop).some(function (column) {
    return rules.drop[column].indexOf(cand[column] || '') !== -1;
  });
  return kept && !dropped;
}

// Run rates has no hour column: every row is one hour, never de-duplicate.
var groups = {};
var order = [];
file.rows.forEach(function (r) {
  var good = Number(r['Good Parts']) || 0;
  if (!r.MachineName || good === 0) {
    return;
  }
  var part = String(r.PartName).trim();
  var key = r.ShiftStartTime + '|' + r.ShiftName + '|' + part;
  var g = groups[key];
  if (!g) {
    g = {
      'Record Type': 'Run Rate',
      'Date': Date.parse(r.ShiftStartTime + 'T00:00:00Z') / DAY_MS,
      'SiteName': SITE,
      'MachineName': m,
      'Unique Machine Name': unique,
      'ShiftName': r.ShiftName,
      'Dept': info.Dept,
      'Area': info.Area,
      'Product Type': info['Product Type'],
      'In EU Report': inEu('Run_Rates_EU', m),
      'AreaName': r.AreaName,
      'PartName': part,
      'Product Key': unique + ' ' + part,
      'Shift Colour': null,
      'Data Source': DATA_SOURCE,
      'loaded_at': loadedAt,
      'RR Hours': 0,
      'RR Good Parts': 0,
      'RR Capacity': 0
    };
    var f = formats[unique + ' ' + part] || {};
    FORMAT_COLUMNS.forEach(function (column) {
      g[column] = f[column] === undefined ? null : f[column];
    });
    groups[key] = g;
    order.push(key);
  }
  g['RR Hours'] += 1;
  g['RR Good Parts'] += good;
  g['RR Capacity'] += Number(r.Capacity) || 0;
});

var rows = order.map(function (key) {
  return groups[key];
});
var line = {
  row: {
    iso: file.iso
  },
  logText: 'run rates ' + m + ' ' + file.iso + ': ' + rows.length +
    ' rows from ' + file.rows.length + ' hours',
  logLevel: 'info'
};
if (!rows.length) {
  return [null, line];
}
return [{
  topic: 'fact',
  table: 'Run Rate',
  rows: rows,
  site: SITE,
  month: file.iso + '_' + m,
  day: file.iso,
  mode: 'excel',
  out: cfg.liveFolder,
  source: cfg.source,
  failed: [],
  skipped: [],
  itemCount: 1
}, line];
