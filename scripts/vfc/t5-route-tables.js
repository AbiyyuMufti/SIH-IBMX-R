// Sends the rows of one line and day to the three table lanes. In:
// msg.tables (t2, t3), msg.machine, msg.iso, msg.notes. Out 1 to 3: the
// tables (nothing in dry run). Out 4: one log line. Out 5: the rows for
// EU_OEE_Fact (its tab decides on its own dry run).
var TABLES = [
  'Plan_OPT_EU',
  'Time_Utilisation_EU',
  'Daily_Losses_EU'
];
// Columns of each table (the schema of the parquet node).
var COLUMNS = {};

var cfg = flow.get('cfg');
var out = [
  null,
  null,
  null,
  null,
  []
];
var counts = [];

TABLES.forEach(function (table, i) {
  var rows = msg.tables[table].map(function (row) {
    var full = {};
    COLUMNS[table].forEach(function (column) {
      full[column] = row[column] === undefined ? null : row[column];
    });
    return full;
  });
  counts.push(table + ' ' + rows.length);
  if (!rows.length) {
    return;
  }
  out[4].push({
    topic: 'fact',
    table: table,
    rows: rows,
    site: cfg.site,
    month: msg.iso + '_' + msg.machine,
    day: msg.iso,
    mode: 'excel',
    out: cfg.liveFolder,
    source: cfg.source,
    failed: [],
    skipped: [],
    itemCount: 1
  });
  if (cfg.dryRun) {
    return;
  }
  out[i] = {
    payload: rows,
    table: table,
    iso: msg.iso,
    machine: msg.machine
  };
});

var mode = cfg.dryRun ? 'dry run, nothing written' : 'written';
msg.logLevel = (msg.notes || []).length ? 'warn' : 'info';
msg.logText = msg.machine + ' ' + msg.iso + ' (' + mode + '): ' +
  counts.join(', ');
if ((msg.notes || []).length) {
  msg.logText += '; notes: ' + msg.notes.join(' | ');
}
out[3] = msg;
return out;
