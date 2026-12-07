// Sets the folder of one reference file type for the list objects node.
// In: msg.payload = one type (after the split). Out: msg.type, msg.site,
// msg.what and msg.path = the folder, ending with a slash.
var SITE = 'Mira';
var FOLDERS = {
  machines: 'machine_names/site=Mira/',
  glidepaths: 'glidepaths/site=Mira/',
  formats: 'format_list/site=Mira/',
  scope: 'report_scope/site=All/',
  translation: 'localisation/site=Mira/'
};
var cfg = flow.get('cfg');

msg.type = msg.payload;
msg.site = SITE;
msg.what = msg.type;
msg.path = cfg.referenceFolder + '/' + FOLDERS[msg.type];
return msg;
