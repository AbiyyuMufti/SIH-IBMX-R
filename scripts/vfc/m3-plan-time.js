// Builds the Plan and Time Utilisation rows of one line and day from the
// plan file, with the rules of scripts/mira-convert.js. In: msg.file
// (type plan_opt). Out 1: two fact messages. Out 2: the losses of the same
// line and day are read again (their Volume Total is this capacity).
var SITE = 'Mira';
var DATA_SOURCE = 'Excel';
var ALL_TIME = 1440;
var DAY_MS = 86400000;
var FORMAT_COLUMNS = [
  'Brand',
  'Unit Size',
  'Unit Count/Format',
  'Extra Info'
];

var cfg = flow.get('cfg');
var machines = flow.get('machines_' + SITE) || {};
var targets = flow.get('targets_' + SITE) || {};
var formats = flow.get('formats_' + SITE) || {};
var scope = flow.get('scope_' + SITE) || {};
var file = msg.file;
var loadedAt = Date.now();

function dayOf(iso) {
  return Date.parse(iso.slice(0, 10) + 'T00:00:00Z') / DAY_MS;
}
function monthKey(iso) {
  return '01/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
}
function num(value) {
  return String(value).trim() === '' ? null : Number(value);
}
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
function addFormat(row, unique, part) {
  var f = formats[unique + ' ' + part] || {};
  FORMAT_COLUMNS.forEach(function (column) {
    row[column] = f[column] === undefined ? null : f[column];
  });
}

var m = file.machine;
var info = machines[m] || {};
var unique = m + '-' + SITE;
var time = {
  oee: 0,
  total: 0,
  planned: 0
};
var plan = file.rows.map(function (r) {
  var part = String(r.PartName).trim();
  var mk = monthKey(r.Date);
  var t = (targets[unique] || {})[mk] || {};
  var row = {
    'Date': dayOf(r.Date),
    'AreaName': r.AreaName,
    'MachineName': m,
    'ShiftName': r.ShiftName,
    'PartName': part || null,
    'Good Parts': Math.round(Number(r['Good Parts'])),
    'Capacity': Number(r.Capacity),
    'Total Time': Number(r['Total Time']),
    'Planned OpT': Number(r['Planned OpT']),
    'OEE Time': Number(r['OEE Time']),
    'Downtime Units': Number(r['Downtime Units']),
    'SiteName': SITE,
    'Unique Machine Name': unique,
    'Product Key': unique + ' ' + part,
    'UPDT Target': t.updt === undefined ? null : t.updt,
    'PDT Target': t.pdt === undefined ? null : t.pdt,
    'OEE Target': t.oee === undefined ? null : Math.round(t.oee * 10) / 10,
    'Dept': info.Dept,
    'Area': info.Area,
    'Product Type': info['Product Type'],
    'Defect Parts': null,
    'OEE': num(r.OEE),
    'Shift Colour': null,
    'ShiftStartTime': dayOf(r.ShiftStartTime) * DAY_MS,
    'Target': Number(r.Target),
    'Targets Key': m + ' ' + mk,
    'Data Source': DATA_SOURCE,
    'In EU Report': inEu('Plan_OPT_EU', m),
    'source_hours': null,
    'loaded_at': loadedAt
  };
  addFormat(row, unique, part);
  time.oee += row['OEE Time'];
  time.total += row['Total Time'];
  time.planned += row['Planned OpT'];
  return row;
});
var util = [{
  'Date': dayOf(file.iso),
  'MachineName': m,
  'OEE Time Total': time.oee,
  'Total Time Total': time.total,
  'Planned OPT Total': time.planned,
  'SiteName': SITE,
  'Unique Machine Name': unique,
  'All Time': ALL_TIME,
  'Dept': info.Dept,
  'Area': info.Area,
  'Product Type': info['Product Type'],
  'Data Source': DATA_SOURCE,
  'In EU Report': inEu('Time_Utilisation_EU', m),
  'loaded_at': loadedAt
}];

function fact(table, rows) {
  return {
    topic: 'fact',
    table: table,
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
  };
}

// Read the loss file of this line and day again (it may have come first).
var want = cfg.sourceFolder + '/line_losses/site=' + SITE + '/';
want += file.iso.slice(0, 7) + '/line_losses_' + file.iso + '_' + m;
msg.want = want + '.csv';
msg.path = msg.want.slice(0, msg.want.lastIndexOf('/') + 1);
return [
  [
    fact('Plan_OPT_EU', plan),
    fact('Time_Utilisation_EU', util)
  ],
  msg
];
