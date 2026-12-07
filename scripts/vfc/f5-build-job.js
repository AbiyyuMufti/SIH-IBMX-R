// Checks the run and builds the job of the two PBI report build tabs.
// In: msg.payload = the task results {site, type, day, ok, rows} (join).
// Out 1: the job {sites, from, to} or {sites, days} (to a wait, then the
// BACKFILL links of the build tabs), not in dry run. Out 2: the log line.
var TYPES = 4;
var cfg = flow.get('cfg') || {};
var run = flow.get('fetchRun') || {};
var results = Array.isArray(msg.payload) ? msg.payload : [];

// A day is built when every report type of a site came back.
var okCount = {};
results.forEach(function (r) {
  if (r && r.ok) {
    var key = r.site + '|' + r.day;
    okCount[key] = (okCount[key] || 0) + 1;
  }
});
var days = (run.days || []).filter(function (day) {
  return (run.sites || []).some(function (site) {
    return okCount[site + '|' + day] === TYPES;
  });
});
var failed = results.filter(function (r) {
  return r && !r.ok;
}).length;
var lost = (run.expected || 0) - results.length;

var line = new Date().toISOString().slice(0, 10) + ' [fetch] run: ';
line += results.length + ' of ' + run.expected + ' calls back';
if (failed || lost > 0) {
  line += ', FAILED ' + failed + ' calls, ' + Math.max(lost, 0) + ' lost';
}
line += ', days to build: ' + (days.length ? days.join(', ') : 'none');
if (cfg.dryRun) {
  line += ' (dry run: no build)';
}

// Month keys (YYYY-MM) go to the build tabs as {from, to}, days as days.
var job = null;
if (days.length && !cfg.dryRun) {
  var payload = {
    sites: run.sites,
    days: days
  };
  if (/^\d{4}-\d{2}$/.test(days[0])) {
    var sorted = days.slice().sort();
    payload = {
      sites: run.sites,
      from: sorted[0],
      to: sorted[sorted.length - 1]
    };
  }
  job = {
    topic: 'provideam fetch',
    payload: payload
  };
}
node.status({
  fill: failed || lost > 0 ? 'red' : 'green',
  shape: 'dot',
  text: days.length + ' day(s) to build'
});
return [
  job,
  {
    topic: 'log',
    payload: line
  }
];
