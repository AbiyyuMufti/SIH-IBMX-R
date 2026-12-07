// Builds the Loss rows of one line and day (rules of scripts/mira-convert.js).
// In: msg.file (losses or plan, the file that came in), msg.payload = the
// other file of the line and day from the lake (a Buffer) or [] (missing).
// Out 1: one fact message. Out 2: a log line.
var SITE = 'Mira';
var DATA_SOURCE = 'Excel';
var DAY_MS = 86400000;
var SKIP_GROUP = 'Not Scheduled to Run';
var NO_PART = '(no machine part';
var FORMAT_COLUMNS = [
  'Brand',
  'Unit Size',
  'Unit Count/Format',
  'Extra Info'
];
// Italian sub group of the Mira files -> EU sub group (as the Mira rows of
// the EU Power BI file). Keys are compared trimmed, lower case, one space.
var SUB_GROUP = {
  'microfermate': 'Minor Stops',
  'regolazioni': 'Adjustments',
  'rotture': 'Breakdown',
  'mancanza risorse': 'Lack Of Resources',
  'avvio fermata / sanificazione': 'Start up and Sanitisation',
  'manutenzione giornaliera': 'Operator Asset Care',
  'pulizia linea / cil': 'Start up and Sanitisation',
  'manutenzione pianificata': 'Planned Maintenance',
  'cambio prodotto': 'Product Changeover',
  'cambio formato': 'Product Changeover',
  'cambio codice': 'Product Changeover',
  'rifornimento materiali': 'Refilling Materials',
  'pausa pasto': 'Breaks / Meals',
  'problemi qualità': 'Quality Issues',
  'qualità': 'Quality Issues',
  'perdita velocità': 'Reduced Speed',
  'perdità velocità': 'Reduced Speed',
  'linea non impegnata': 'Linea Non Impegnata'
};

var cfg = flow.get('cfg');
var machines = flow.get('machines_' + SITE) || {};
var targets = flow.get('targets_' + SITE) || {};
var formats = flow.get('formats_' + SITE) || {};
var scope = flow.get('scope_' + SITE) || {};
var names = flow.get('translation_' + SITE) || {
  reason: {},
  part: {}
};
var file = msg.file;
var m = file.machine;
var day = file.iso;

// The file read from the lake: CSV text with minimal quotes (m1 wrote it).
function parse(payload) {
  if (Array.isArray(payload)) {
    return payload;
  }
  // The read node gives a Buffer or a Uint8Array (Buffer.isBuffer does not
  // always see it, 2026-12-07); a copied message gives {type, data}.
  var kind = Object.prototype.toString.call(payload);
  var text = '';
  if (typeof payload === 'string') {
    text = payload;
  } else if (Buffer.isBuffer(payload) || kind === '[object Uint8Array]') {
    text = Buffer.from(payload).toString('utf8');
  } else if (payload && payload.type === 'Buffer') {
    text = Buffer.from(payload.data).toString('utf8');
  }
  var lines = [];
  var row = [];
  var cell = '';
  var quoted = false;
  for (var i = 0; i < text.length; i++) {
    var c = text[i];
    if (quoted && c === '"' && text[i + 1] === '"') {
      cell += '"';
      i++;
    } else if (c === '"') {
      quoted = !quoted;
    } else if (!quoted && c === ',') {
      row.push(cell);
      cell = '';
    } else if (!quoted && c === '\n') {
      row.push(cell);
      lines.push(row);
      row = [];
      cell = '';
    } else {
      cell += c;
    }
  }
  var head = lines.shift() || [];
  return lines.map(function (cells) {
    var out = {};
    head.forEach(function (h, index) {
      out[h] = cells[index] === undefined ? '' : cells[index];
    });
    return out;
  });
}

var other = parse(msg.payload);
var lossRows = file.type === 'line_losses' ? file.rows : other;
var planRows = file.type === 'line_losses' ? other : file.rows;
if (!lossRows.length) {
  var none = 'losses ' + file.machine + ' ' + file.iso;
  none += ': no loss file to build again (' + (msg.findNote || 'empty') + ')';
  return [null, {
    row: {
      iso: file.iso
    },
    logText: none,
    logLevel: 'info'
  }];
}

function text(value) {
  return value === undefined || value === null ? '' : String(value);
}
function norm(value) {
  return text(value).trim().toLowerCase().replace(/\s+/g, ' ');
}
function num(value) {
  return text(value).trim() === '' ? null : Number(value);
}
function dayOf(iso) {
  return Date.parse(iso.slice(0, 10) + 'T00:00:00Z') / DAY_MS;
}
function monthKey(iso) {
  return '01/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
}
function dmy(iso) {
  return iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
}
function has(map, key) {
  return Object.prototype.hasOwnProperty.call(map, key);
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

// Volume Total of a loss = the capacity of the line and shift day.
var capacity = null;
planRows.forEach(function (r) {
  capacity = (capacity || 0) + Number(r.Capacity);
});

var info = machines[m] || {};
var unique = m + '-' + SITE;
var mk = monthKey(day);
var buckets = ((targets[unique] || {})[mk] || {}).b || {};
var notes = {};
var skipped = 0;
var loadedAt = Date.now();
var rows = [];
lossRows.forEach(function (r) {
  var minutes = num(r.Duration);
  var group = text(r.OEELossLvl3Group);
  // Not scheduled, no minutes, or Batch ID np (the line did not run).
  if (group === SKIP_GROUP || !(minutes > 0)) {
    skipped++;
    return;
  }
  if (norm(r['Batch ID']) === 'np') {
    skipped++;
    return;
  }
  var sub = SUB_GROUP[norm(r.OEELossLvl3SubGroup)];
  if (!sub) {
    notes['sub group without an EU name: ' + r.OEELossLvl3SubGroup] = true;
    return;
  }
  var part = text(r.PartName).trim();
  var italian = text(r.OEELossLvl3Desc).trim();
  var desc = has(names.reason, italian) ? names.reason[italian] : italian;
  if (!has(names.reason, italian)) {
    notes['no English name: ' + italian] = true;
  }
  var equipText = text(r.Equipment).trim();
  var eq = has(names.part, equipText) ? names.part[equipText] : undefined;
  var equipment = eq === undefined ? equipText : eq;
  if (!equipText || text(eq).indexOf(NO_PART) === 0) {
    equipment = 'Unclassed';
  }
  var value = buckets[sub];
  var clock = text(r.StartTime).slice(11, 19);
  var row = {
    'Date': dayOf(r.StartTime),
    'Time': Date.parse('1970-01-01T' + clock + 'Z'),
    'MachineName': m,
    'PartName': part || null,
    'ShiftName': r.ShiftName,
    'OEELossLvl3Group': group,
    'OEELossLvl3SubGroup': sub,
    'OEELossLvl3Desc': desc,
    'Duration': minutes,
    'SiteName': SITE,
    'Unique Machine Name': unique,
    'Breakdown Types': sub,
    'ShiftStartDate': dayOf(day),
    'Comment': text(r.Comment).trim() || null,
    'Product Key': part ? unique + ' ' + part : null,
    'Volume Key': dmy(day) + ' ' + m + ' ' + group + ' ' + sub + ' ' + desc,
    'Loss Units': num(r['Loss Units']),
    'Equipment': equipment,
    'Loss Target Key': unique + ' ' + sub + ' ' + mk,
    'Value': value === undefined ? null : Math.round(value * 1e4) / 1e4,
    'Volume Total': capacity,
    'Loss Final Level': desc,
    'Batch ID': text(r['Batch ID']).trim() || null,
    'Dept': info.Dept,
    'Area': info.Area,
    'Product Type': info['Product Type'],
    'Equipment Loss Key': m + ' ' + desc,
    'Lvl 3 Loss Name': desc,
    'Shift colour': null,
    'Time in Mins': minutes,
    'Shift Time': r.ShiftName,
    'Data Source': DATA_SOURCE,
    'In EU Report': inEu('Daily_Losses_EU', m),
    'target': value === undefined ? null : Math.round(value * 1e4) / 1e6,
    'comment_count': null,
    'loaded_at': loadedAt
  };
  var f = formats[unique + ' ' + part] || {};
  FORMAT_COLUMNS.forEach(function (column) {
    row[column] = f[column] === undefined ? null : f[column];
  });
  rows.push(row);
});

var noteList = Object.keys(notes);
var line = 'losses ' + m + ' ' + day + ': ' + rows.length + ' rows, ';
line += skipped + ' skipped';
if (capacity === null) {
  line += ', no plan file yet (Volume Total empty)';
}
if (noteList.length) {
  line += '; notes: ' + noteList.join(' | ');
}
var level = noteList.length || capacity === null ? 'warn' : 'info';
var factMsg = null;
if (rows.length) {
  factMsg = {
    topic: 'fact',
    table: 'Daily_Losses_EU',
    rows: rows,
    site: SITE,
    month: day + '_' + m,
    day: day,
    mode: 'excel',
    out: cfg.liveFolder,
    source: cfg.source,
    failed: [],
    skipped: [],
    itemCount: 1
  };
}
return [factMsg, {
  row: {
    iso: day
  },
  logText: line,
  logLevel: level
}];
