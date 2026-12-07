// Drops the line-days equal to the last ones written (a month resend costs
// nothing when nothing changed). In: msg.payload = [{line, iso, rows}].
// Out 1: the changed line-days. Out 2: one log line with the counts.

// Hashes older than this many days are removed (window = 2 months).
var KEEP_DAYS = 70;
var STORE = 'tuzla_written';

// FNV-1a 32 bit: a short fingerprint of the rows of one line-day.
function hash(text) {
  var h = 2166136261;
  for (var i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

var cfg = flow.get('cfg') || {};
var written = flow.get(STORE) || {};
var oldest = new Date(Date.now() - KEEP_DAYS * 86400000)
  .toISOString()
  .slice(0, 10);
Object.keys(written).forEach(function (id) {
  if (id.split('|')[1] < oldest) {
    delete written[id];
  }
});

var pass = [];
var same = 0;
var late = [];
var fresh = 0;
var days = msg.payload;
days.forEach(function (day) {
  var id = day.line + '|' + day.iso;
  var print = hash(JSON.stringify(day.rows));
  if (written[id] === print) {
    same++;
    return;
  }
  if (written[id]) {
    late.push(day.line + ' ' + day.iso);
  } else {
    fresh++;
  }
  // A dry run writes nothing, so it must not mark the day as written.
  if (!cfg.dryRun) {
    // shortcut: stored before the write, a failed write is not resent
    // until the day changes or the VFC restarts
    written[id] = print;
  }
  pass.push(day);
});
flow.set(STORE, written);

var text = 'skip unchanged: ' + days.length + ' line-days, ' + same;
text += ' unchanged, ' + fresh + ' new, ' + late.length + ' changed';
if (late.length) {
  text += '; late edit: ' + late.join(', ');
}
node.status({
  fill: 'green',
  shape: 'dot',
  text: pass.length + ' of ' + days.length + ' to write'
});
var log = {
  logLevel: 'info',
  logText: text
};
return [pass, log];
