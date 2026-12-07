// Checks that the file to read (msg.want) is in the folder list, because
// the read node sends nothing on for a missing file.
// In: msg.payload = list objects items. Out 1: msg.path = the file, for
// the read node. Out 2: not there yet, msg.payload = [] (no rows).
var TENANT_PREFIX = /^\/?(data\/ten=[^\/]+\/)?/;
var items = Array.isArray(msg.payload) ? msg.payload : [];

// The file name only, decoded: a key may come URL-encoded (%20 or +).
function fileName(key) {
  var name = String(key).split('/').pop();
  try {
    return decodeURIComponent(name.replace(/\+/g, ' '));
  } catch (e) {
    return name;
  }
}
var wanted = fileName(msg.want);
var hit = null;
items.forEach(function (item) {
  if (!hit && fileName(item.key) === wanted) {
    hit = item;
  }
});

if (!hit) {
  var note = 'not in the list of ' + items.length + ' files';
  if (items.length) {
    note += ', first key ' + String(items[0].key).slice(-60);
  }
  msg.findNote = note;
  msg.payload = [];
  return [null, msg];
}
msg.path = String(hit.key).replace(TENANT_PREFIX, '');
return [msg, null];
