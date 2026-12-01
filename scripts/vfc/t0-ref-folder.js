// Sets the folder of one reference file type for the list objects node.
// In: msg.payload = one type (after the split). Out: msg.type, msg.site,
// msg.what and msg.path = the folder, ending with a slash.
var SITE = 'Tuzla';
var FOLDERS = {
  machines: 'machine_names/site=Tuzla/',
  glidepaths: 'glidepaths/site=Tuzla/',
  formats: 'format_list/site=Tuzla/',
  scope: 'report_scope/site=All/'
};
var cfg = flow.get('cfg');

msg.type = msg.payload;
msg.site = SITE;
msg.what = msg.type;
msg.path = cfg.referenceFolder + '/' + FOLDERS[msg.type];
return msg;
