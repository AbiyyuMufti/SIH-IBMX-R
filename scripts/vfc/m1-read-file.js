// Reads one Mira day file as Power Automate sends it: {path, fileName,
// modified, content (base64)}. Decodes and cleans it as
// scripts/mira-normalize.py. Out 1: msg.file = {type, machine, iso, rows,
// csv, name}. Out 2: the answer (200 or 400) with its log line.

// Days before this day stay in the month files (history load).
var FIRST_DAY = '2026-12-01';
// A day file of one line is a few kB; refuse anything far bigger.
var MAX_BYTES = 2000000;
var SITE = 'Mira';
// End of the file name -> source type (the folder is the fallback).
var NAME_ENDS = {
  '_plan_opt.csv': 'plan_opt',
  '_line_losses.csv': 'line_losses',
  '_run_rates.csv': 'run_rates'
};
var FOLDERS = {
  planopt: 'plan_opt',
  linelosses: 'line_losses',
  runrates: 'run_rates'
};
// The business day column of each type (line and day of the file).
var DAY_COLUMN = {
  plan_opt: 'Date',
  run_rates: 'ShiftStartTime',
  line_losses: 'ShiftStartDate'
};
// Date columns written as ISO; StartTime keeps the hour.
var STAMPS = {
  plan_opt: [
    'Date',
    'ShiftStartTime'
  ],
  run_rates: [
    'ShiftStartTime'
  ],
  line_losses: [
    'StartTime',
    'ShiftStartDate'
  ]
};
// Windows-1252 characters of the bytes 0x80 to 0x9F.
var CP1252 = '€‚ƒ„…†‡';
CP1252 += 'ˆ‰Š‹ŒŽ';
CP1252 += '‘’“”•–—';
CP1252 += '˜™š›œžŸ';

function answer(status, text, level) {
  msg.statusCode = status;
  msg.payload = {
    status: status === 200 ? 'ok' : 'refused',
    detail: text
  };
  msg.logText = text;
  msg.logLevel = level || (status === 200 ? 'info' : 'warn');
  return [null, msg];
}

// ---- body: JSON text, a Buffer or an object ----
var body = msg.payload;
if (body === undefined || body === null) {
  body = msg.req && msg.req.body;
}
// The VFC public endpoint hands the body over as text or bytes (a
// Uint8Array that Buffer.isBuffer does not always see, 2026-12-07).
var isBytes = Object.prototype.toString.call(body) === '[object Uint8Array]';
if (Buffer.isBuffer(body) || isBytes) {
  body = Buffer.from(body).toString('utf8');
}
if (typeof body === 'string') {
  try {
    body = JSON.parse(body);
  } catch (e) {
    return answer(400, 'the body is not JSON');
  }
}
if (!body || typeof body !== 'object' || !body.content) {
  return answer(400, 'the body has no content');
}
var name = String(body.fileName || '');
var type = '';
Object.keys(NAME_ENDS).forEach(function (end) {
  if (name.toLowerCase().slice(-end.length) === end) {
    type = NAME_ENDS[end];
  }
});
if (!type) {
  String(body.path || '').split('/').forEach(function (part) {
    var key = part.toLowerCase();
    if (FOLDERS[key]) {
      type = FOLDERS[key];
    }
  });
}
if (!type) {
  return answer(400, 'unknown file type: ' + name);
}

// ---- decode: UTF-8 when the bytes are valid UTF-8, else Windows-1252 ----
var bytes = Buffer.from(String(body.content), 'base64');
if (bytes.length > MAX_BYTES) {
  return answer(400, name + ': file too big (' + bytes.length + ' bytes)');
}
var text = bytes.toString('utf8');
if (!Buffer.from(text, 'utf8').equals(bytes)) {
  text = '';
  for (var b = 0; b < bytes.length; b++) {
    var code = bytes[b];
    if (code >= 0x80 && code <= 0x9f) {
      code = CP1252.charCodeAt(code - 0x80);
    }
    text += String.fromCharCode(code);
  }
}
text = text.replace(/^﻿/, '');

// ---- CSV: comma, quoted fields, any line end ----
var lines = [];
var row = [];
var cell = '';
var quoted = false;
for (var i = 0; i < text.length; i++) {
  var c = text[i];
  if (quoted) {
    if (c === '"' && text[i + 1] === '"') {
      cell += '"';
      i++;
    } else if (c === '"') {
      quoted = false;
    } else {
      cell += c;
    }
  } else if (c === '"') {
    quoted = true;
  } else if (c === ',') {
    row.push(cell);
    cell = '';
  } else if (c === '\n' || c === '\r') {
    if (c === '\r' && text[i + 1] === '\n') {
      i++;
    }
    row.push(cell);
    lines.push(row);
    row = [];
    cell = '';
  } else {
    cell += c;
  }
}
if (cell !== '' || row.length) {
  row.push(cell);
  lines.push(row);
}
if (!lines.length) {
  return answer(200, name + ': empty file, skipped');
}

// Header names trimmed; columns without a name are dropped.
var head = lines[0].map(function (h) {
  return h.trim();
});
var keep = [];
head.forEach(function (h, index) {
  if (h) {
    keep.push(index);
  }
});
var dayColumn = DAY_COLUMN[type];
if (head.indexOf(dayColumn) === -1 || head.indexOf('MachineName') === -1) {
  return answer(400, name + ': no column ' + dayColumn + ' or MachineName');
}

// d/m/Y [H:M[:S]] -> YYYY-MM-DD [HH:MM:SS]; null when it is not a date.
function pad(n) {
  return ('0' + n).slice(-2);
}
function iso(value, withTime) {
  var v = String(value).trim();
  if (!v) {
    return '';
  }
  var pattern = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/;
  var hours = /(?: (\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/;
  var m = v.match(new RegExp(pattern.source + hours.source));
  if (!m) {
    return null;
  }
  var day = m[3] + '-' + pad(m[2]) + '-' + pad(m[1]);
  if (!withTime) {
    return day;
  }
  var time = pad(m[4] || 0) + ':' + pad(m[5] || 0) + ':' + pad(m[6] || 0);
  return day + ' ' + time;
}

var rows = [];
var bad = '';
lines.slice(1).forEach(function (cells) {
  var out = {
    SiteName: SITE
  };
  keep.forEach(function (index) {
    out[head[index]] = cells[index] === undefined ? '' : cells[index];
  });
  if (!String(out[dayColumn]).trim()) {
    return;
  }
  STAMPS[type].forEach(function (column) {
    if (out[column] === undefined) {
      return;
    }
    var value = iso(out[column], column === 'StartTime');
    if (value === null) {
      bad = column + ' ' + out[column];
    }
    out[column] = value === null ? out[column] : value;
  });
  var oee = String(out.OEE === undefined ? '' : out.OEE);
  if (oee.slice(-1) === '%') {
    var fraction = Math.round(parseFloat(oee) / 100 * 1e6) / 1e6;
    out.OEE = String(fraction);
  }
  rows.push(out);
});
if (bad) {
  return answer(400, name + ': not a date: ' + bad);
}
if (!rows.length) {
  return answer(200, name + ': no rows with a day, skipped');
}

// ---- one line and one day per file ----
var machines = {};
var days = {};
rows.forEach(function (r) {
  machines[String(r.MachineName).trim()] = true;
  days[String(r[dayColumn]).slice(0, 10)] = true;
});
var machineList = Object.keys(machines);
var dayList = Object.keys(days);
if (machineList.length !== 1 || dayList.length !== 1) {
  var many = name + ': ' + machineList.length + ' lines and ';
  many += dayList.length + ' days, one of each expected';
  return answer(400, many);
}
var machine = machineList[0];
var day = dayList[0];
var known = flow.get('machines_' + SITE) || {};
if (!known[machine]) {
  return answer(400, name + ': line ' + machine + ' not in Machine Names');
}
if (day < FIRST_DAY) {
  return answer(200, name + ': ' + day + ' is before ' + FIRST_DAY +
    ', skipped (month files)');
}

// ---- the source file text: SiteName first, as the history files ----
function csvCell(value) {
  var v = String(value === undefined || value === null ? '' : value);
  if (/[",\r\n]/.test(v)) {
    return '"' + v.replace(/"/g, '""') + '"';
  }
  return v;
}
var names = ['SiteName'].concat(keep.map(function (index) {
  return head[index];
}));
var csv = names.map(csvCell).join(',') + '\n';
rows.forEach(function (r) {
  csv += names.map(function (column) {
    return csvCell(r[column]);
  }).join(',') + '\n';
});

var next = {
  file: {
    type: type,
    machine: machine,
    iso: day,
    rows: rows,
    csv: csv,
    name: name
  },
  machine: machine,
  iso: day
};
msg.row = {
  iso: day
};
answer(200, 'received ' + type + ' ' + machine + ' ' + day + ' (' +
  rows.length + ' rows) from ' + name);
return [next, msg];
