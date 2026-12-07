// Checks that the file to read (msg.want) is in the folder list, because
// the read node sends nothing on for a missing file.
// In: msg.payload = list objects items. Out 1: msg.path = the file, for
// the read node. Out 2: not there yet, msg.payload = [] (no rows).
var TENANT_PREFIX = /^\/?(data\/ten=[^\/]+\/)?/;
var items = Array.isArray(msg.payload) ? msg.payload : [];
var found = items.some(function (item) {
  return String(item.key).replace(TENANT_PREFIX, '') === msg.want;
});

if (!found) {
  msg.payload = [];
  return [null, msg];
}
msg.path = msg.want;
return [msg, null];
