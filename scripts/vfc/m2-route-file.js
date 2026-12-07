// Writes the source file <type>/site=Mira/<YYYY-MM>/<type>_<day>_<line>.csv
// and sends the rows on. In: msg.file (m1). Out 1: the file (none in dry
// run). Out 2: run rates. Out 3: plan. Out 4: losses, which first read the
// plan file of the same line and day (its capacity).
var cfg = flow.get('cfg');
var file = msg.file;

function sourcePath(type) {
  var path = cfg.sourceFolder + '/' + type + '/site=' + cfg.site + '/';
  path += file.iso.slice(0, 7) + '/';
  return path + type + '_' + file.iso + '_' + file.machine + '.csv';
}

var out = [
  null,
  null,
  null,
  null
];
if (!cfg.dryRun) {
  out[0] = {
    payload: file.csv,
    path: sourcePath(file.type)
  };
}
// The csv text is not needed any more.
delete file.csv;

if (file.type === 'run_rates') {
  out[1] = msg;
} else if (file.type === 'plan_opt') {
  out[2] = msg;
} else {
  msg.want = sourcePath('plan_opt');
  msg.path = msg.want.slice(0, msg.want.lastIndexOf('/') + 1);
  out[3] = msg;
}
return out;
