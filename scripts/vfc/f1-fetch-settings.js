// FETCH SETTINGS of the Provideam fetch: sites, months, dry run.
// In: the clock (no payload; the site comes from the UTC hour) or a backfill
// {from, to} months YYYY-MM, or {start, end} days (their months), optional
// sites. Out: msg.payload = one task {site, type, day} per site, type, month.

// Sites to fetch. A site also needs reportSource 'provideam' in 1.1 CONFIG
// and its report bodies in <root>/reference/provideam_reports/site=<Site>/.
var SITES = [
  'Hull',
  'Nottingham',
  'Weinheim'
];
// The clock runs at these UTC hours, one site per run (8 calls, about a
// minute: a run of 84 calls stalled in the VFC, docs/provideam-fetch.md).
var SITE_HOURS = {
  '7': 'Hull',
  '8': 'Nottingham',
  '9': 'Weinheim'
};
// Every clock run fetches the previous and the current month again, so late
// corrections in Provideam reach the report. One call per site, type, month.
var MONTHS_BACK = 1;
// The first month of the month files of this tab. The months before were
// built once and are never touched here.
var FIRST_MONTH = '2026-11';
// Longest backfill in months.
var MAX_MONTHS = 2;
// true: fetch and convert only, write no file and start no build.
var DRY_RUN = true;
var TYPES = [
  'plan_opt',
  'run_rates',
  'line_losses',
  'volume_loss_correction'
];
var FLOW = 'provideam-fetch';
var IN_BODIES = 'reference/provideam_reports';
var OUT_SOURCE = 'pbi_report/source';

function fail(text) {
  node.status({
    fill: 'red',
    shape: 'ring',
    text: text
  });
  node.error(text);
  return null;
}

// Months from the first to the last one, both YYYY-MM.
function monthList(from, to) {
  var out = [];
  var year = Number(from.slice(0, 4));
  var month = Number(from.slice(5, 7));
  var last = Number(to.slice(0, 4)) * 12 + Number(to.slice(5, 7));
  while (year * 12 + month <= last) {
    out.push(year + '-' + (month < 10 ? '0' + month : month));
    month++;
    if (month > 12) {
      month = 1;
      year++;
    }
  }
  return out;
}

var shared = glob.get('cfg');
if (!shared) {
  return fail('global cfg is missing: deploy or run the Config tab first');
}
var api = shared.provideam || {};
if (!api.baseUrl || !api.apiKey || /^PUT_/.test(api.apiKey)) {
  return fail('fill in provideam.apiKey in 1.1 CONFIG');
}

var p = msg.payload && typeof msg.payload === 'object' ? msg.payload : {};
var isMonth = /^\d{4}-\d{2}$/;
var isDay = /^\d{4}-\d{2}-\d{2}$/;
var backfill = !!((p.from && p.to) || (p.start && p.end));
var sites = Array.isArray(p.sites) ? p.sites : SITES;
var months;
if (backfill) {
  var from = p.from || String(p.start).slice(0, 7);
  var to = p.to || String(p.end).slice(0, 7);
  var dayOk = !p.start || (isDay.test(p.start) && isDay.test(p.end));
  if (!isMonth.test(from) || !isMonth.test(to) || from > to || !dayOk) {
    return fail('give from and to months YYYY-MM (or start and end days)');
  }
  if (from < FIRST_MONTH) {
    return fail('months before ' + FIRST_MONTH + ' are not fetched here');
  }
  months = monthList(from, to);
  if (months.length > MAX_MONTHS) {
    return fail('a backfill takes ' + MAX_MONTHS + ' months at most');
  }
} else {
  var now = new Date();
  var site = SITE_HOURS[String(now.getUTCHours())];
  if (!Array.isArray(p.sites)) {
    if (!site) {
      return fail('no site for ' + now.getUTCHours() + ':00 UTC (SITE_HOURS)');
    }
    sites = [site];
  }
  var first = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth() - MONTHS_BACK,
    1
  ));
  months = monthList(
    first.toISOString().slice(0, 7),
    now.toISOString().slice(0, 7)
  ).filter(function (month) {
    return month >= FIRST_MONTH;
  });
}
var notProvideam = sites.filter(function (name) {
  var found = shared.sites.filter(function (s) {
    return s.name === name;
  })[0];
  return !found || found.reportSource !== 'provideam';
});
if (notProvideam.length) {
  return fail('not a Provideam site in 1.1 CONFIG: ' + notProvideam.join(', '));
}
if (!months.length) {
  node.status({
    fill: 'grey',
    shape: 'ring',
    text: 'no month from ' + FIRST_MONTH
  });
  return null;
}

var cfg = Object.assign({}, shared);
cfg.dryRun = DRY_RUN;
cfg.bodyFolder = shared.root + '/' + IN_BODIES;
cfg.sourceFolder = shared.root + '/' + OUT_SOURCE;
flow.set('cfg', cfg);

// One task per month, site and type. The month goes in the field day: the
// file name, the call period and the build job follow from its form.
var tasks = [];
months.forEach(function (month) {
  sites.forEach(function (name) {
    TYPES.forEach(function (type) {
      tasks.push({
        site: name,
        type: type,
        day: month
      });
    });
  });
});
var runId = new Date().toISOString();
flow.set('fetchRun', {
  id: runId,
  sites: sites,
  days: months,
  expected: tasks.length,
  done: 0
});
glob.set('runStatus_' + FLOW, {
  flow: FLOW,
  state: 'running',
  source: backfill ? 'backfill' : 'schedule',
  dryRun: DRY_RUN,
  startedAt: runId,
  lastBeatAt: runId,
  job: {
    sites: sites.join(', '),
    days: months[0] + ' to ' + months[months.length - 1]
  },
  lastLog: ''
});

node.status({
  fill: DRY_RUN ? 'yellow' : 'green',
  shape: 'dot',
  text: tasks.length + ' calls' + (DRY_RUN ? ', DRY RUN' : '')
});
msg.payload = tasks;
return msg;
