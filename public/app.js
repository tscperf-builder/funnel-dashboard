const $ = (sel) => document.querySelector(sel);
const nf = (d = 0) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const state = {
  tab: location.hash === '#campaigns' ? 'campaigns' : location.hash === '#platforms' ? 'platforms' : 'funnel',
  data: null,
  camp: null,
  plat: null,
  // Campaign wise controls (kept in this browser, except the search text)
  cc: (() => {
    const d = { platform: 'all', basis: 'day', mode: 'compare', metric: 'spend', period: null, a: null, b: null, sort: null, q: '' };
    try { return { ...d, ...JSON.parse(localStorage.getItem('mf-cc3') || '{}'), q: '' }; } catch { return d; }
  })(),
  // 'all' = every Mattress campaign; 'narrow' = without Display and Demand Gen "clicks" campaigns (Google numbers only)
  scope: (() => { try { return localStorage.getItem('mf-scope') === 'narrow' ? 'narrow' : 'all'; } catch { return 'all'; } })(),
  // The period the latest month is compared with (kept in this browser)
  compare: (() => { try { return localStorage.getItem('mf-compare') || '2026-11'; } catch { return '2026-11'; } })(),
};

// ---------- data ----------
// A 401 means the sign-in expired: reload so the sign-in page appears
async function apiFetch(url) {
  const res = await fetch(url);
  if (res.status === 401) {
    location.reload();
    await new Promise(() => {});
  }
  return res;
}

// Which state field and API each tab uses
const TAB_DATA = {
  funnel: { key: 'data', url: '/api/funnel' },
  campaigns: { key: 'camp', url: '/api/campaigns' },
  platforms: { key: 'plat', url: '/api/platforms' },
};

// Loads the data of the tab that is open
async function load({ refresh = false } = {}) {
  const key = TAB_DATA[state.tab].key;
  const url = TAB_DATA[state.tab].url;
  $('#refresh').disabled = true;
  try {
    const res = await apiFetch(`${url}${refresh ? '?refresh=1' : ''}`);
    const body = await res.json();
    state[key] = res.ok ? body : { status: 'error', message: body.error || `HTTP ${res.status}` };
  } catch (err) {
    state[key] = { status: 'error', message: err.message };
  } finally {
    $('#refresh').disabled = false;
    render();
  }
}

function showTab(tab) {
  state.tab = tab;
  history.replaceState(null, '', tab === 'funnel' ? location.pathname : '#' + tab);
  document.querySelectorAll('#tabs .tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
    b.setAttribute('aria-selected', b.dataset.tab === tab);
  });
  render();
  if (!state[TAB_DATA[tab].key]) load();
}

// ---------- status chip ----------
function statusChip(o) {
  const cls = !o ? 'not_configured' : o.status;
  const label = !o ? 'Loading' : { live: 'Live', not_configured: 'Not connected', error: 'Error', warming: 'Preparing' }[cls] || cls;
  const detail = o ? (o.status === 'live' ? o.source : o.message) : 'Loading';
  return `<span class="pill ${cls}" title="${esc(detail)}"><span class="dot"></span><b>Google Ads, Meta and GA4</b> ${label}</span>`;
}

// ---------- the table ----------
// Rows follow the owner's sheet. kind: how a value is written; good: which direction is better (null = neutral);
// pp: a share, so the change is shown in percentage points instead of percent.
const ROWS = [
  { key: 'totalSpend', label: 'Total Spends', kind: 'crore', good: null, bold: true },
  { key: 'googleSpend', label: 'Google Spends', kind: 'crore', good: null },
  { key: 'metaSpend', label: 'Meta Spends', kind: 'crore', good: null },
  { gap: true },
  { key: 'googleClicks', label: 'Google Clicks', kind: 'int', good: 'high' },
  { key: 'googleCpc', label: 'Google CPCs', kind: 'rs2', good: 'low' },
  { gap: true },
  { key: 'metaLinkClicks', label: 'Meta Link Clicks', kind: 'int', good: 'high' },
  { key: 'metaLpv', label: 'Meta Landing Page Views', kind: 'int', good: 'high' },
  { key: 'metaCpm', label: 'Meta CPMs', kind: 'rs2', good: 'low' },
  { key: 'metaCtr', label: 'Meta CTRs', kind: 'pct', good: 'high', pp: true },
  { section: 'GA4 Numbers' },
  { key: 'users', label: 'Total Users', kind: 'int', good: 'high' },
  { key: 'pdpUsers', label: 'PDP Users', kind: 'int', good: 'high' },
  { key: 'googleUsers', label: 'Google Users', kind: 'int', good: 'high' },
  { key: 'metaUsers', label: 'Meta Users', kind: 'int', good: 'high' },
  { key: 'atc', label: 'ATC', kind: 'int', good: 'high' },
  { key: 'checkout', label: 'Checkout', kind: 'int', good: 'high' },
  { key: 'storeVisit', label: 'Store Visit Button', kind: 'int', good: 'high' },
  { key: 'video', label: 'Video Poppin', kind: 'int', good: 'high' },
  { key: 'callback', label: 'Arrange Call Back', kind: 'int', good: 'high' },
  { gap: true },
  { key: 'atcRate', label: 'User to ATC %', kind: 'pct', good: 'high', pp: true },
  { key: 'storeVisitRate', label: 'User to Store Visit Button %', kind: 'pct', good: 'high', pp: true },
  { key: 'videoRate', label: 'User to Video Poppin %', kind: 'pct', good: 'high', pp: true },
  { key: 'callbackRate', label: 'User to Arrange Call Back %', kind: 'pct', good: 'high', pp: true },
];

function value(v, kind) {
  if (v == null) return '—';
  if (kind === 'crore') return v >= 1e7 ? `₹${nf(2).format(v / 1e7)} Cr` : `₹${nf(1).format(v / 1e5)} L`;
  if (kind === 'rs2') return '₹' + nf(2).format(v);
  if (kind === 'pct') return nf(2).format(v) + '%';
  return nf(0).format(v);
}

// Change of the latest column against the chosen one: percent, or percentage points for shares
function change(cur, base, row) {
  if (cur == null || base == null) return { text: '—', cls: '' };
  let delta;
  let text;
  if (row.pp) {
    delta = cur - base;
    text = `${delta >= 0 ? '+' : '−'}${nf(2).format(Math.abs(delta))} pp`;
  } else {
    if (!base) return { text: '—', cls: '' };
    delta = (cur / base - 1) * 100;
    text = `${delta >= 0 ? '+' : '−'}${nf(1).format(Math.abs(delta))}%`;
  }
  text = text.replace(/^[+−](0(\.0+)?(?=%| pp))/, '$1'); // a change that rounds to zero carries no sign
  const small = row.pp ? Math.abs(delta) < 0.005 : Math.abs(delta) < 0.5;
  let cls = 'mf-flat';
  if (!small && row.good) cls = (delta > 0) === (row.good === 'high') ? 'mf-up' : 'mf-down';
  return { text, cls };
}

function bind() {
  document.querySelectorAll('[data-scope]').forEach((b) => b.addEventListener('click', () => {
    state.scope = b.dataset.scope;
    try { localStorage.setItem('mf-scope', state.scope); } catch { /* private mode */ }
    render();
  }));
  const sel = document.getElementById('mfCompare');
  if (sel) sel.addEventListener('change', () => {
    state.compare = sel.value;
    try { localStorage.setItem('mf-compare', sel.value); } catch { /* private mode */ }
    render();
  });
}

function view() {
  const o = state.data;
  if (!o) return '<p class="muted">Loading…</p>';
  if (o.status !== 'live') return `<div class="card notice ${o.status === 'error' ? 'error-text' : ''}">${esc(o.message)}</div>`;
  const focus = o.periods[o.periods.length - 1]; // the latest month (projected while it is still running)
  const choices = o.periods.filter((p) => p.key !== focus.key);
  const against = choices.find((p) => p.key === state.compare) || choices[choices.length - 1];
  const stepName = focus.label.replace(' Projected', '');
  const narrow = state.scope === 'narrow';
  const vals = (p) => (narrow ? p.valuesNarrow : p.values);
  const toDate = (p) => (narrow ? p.toDateNarrow : p.toDate);
  const ex = o.scope.narrowExcludes || {};
  const exText = `Display campaigns and Demand Gen campaigns with “${(ex.demandGenNameContains || []).join('”, “')}” in the name`;
  const head = `<tr><th class="pin">Metrics</th>${o.periods
    .map((p) => `<th class="${p.partial ? 'mf-proj' : ''}">${esc(p.label)}<span class="range">${esc(p.range)}</span></th>`)
    .join('')}<th class="mf-cmp gstart">${esc(stepName)} vs
      <select id="mfCompare" aria-label="Compare with">${choices.map((p) => `<option value="${esc(p.key)}" ${p.key === against.key ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select>
      <span class="range">${esc(focus.label)} against ${esc(against.label)}</span></th></tr>`;
  const cols = o.periods.length + 2;
  const body = ROWS.map((r) => {
    if (r.gap) return `<tr class="mf-gap"><td colspan="${cols}"></td></tr>`;
    if (r.section) return `<tr class="mf-section"><td class="pin">${esc(r.section)}</td><td colspan="${cols - 1}"></td></tr>`;
    const cells = o.periods
      .map((p) => `<td class="${p.partial ? 'mf-proj' : ''}"${p.toDate ? ` title="Actual 1–${+o.asOf.slice(8)} ${esc(stepName)}: ${esc(value(toDate(p)[r.key], r.kind))}"` : ''}>${value(vals(p)[r.key], r.kind)}</td>`)
      .join('');
    const ch = change(vals(focus)[r.key], vals(against)[r.key], r);
    return `<tr class="${r.bold ? 'mf-bold' : ''}"><td class="pin">${esc(r.label)}</td>${cells}<td class="gstart mf-cmp ${ch.cls}">${ch.text}</td></tr>`;
  }).join('');
  const s = o.scope;
  const ev = s.events;
  return `<section class="block"><h2>Mattress Funnel<span class="sub">Google + Meta mattress campaigns · GA4 on mattress pages · data to ${esc(o.asOf)}</span></h2>
    <p class="muted" style="margin:0">AMJ and JAS are monthly averages. ${o.partial ? `<b>${esc(focus.label)}</b> is ${esc(focus.range)}.` : ''} Pick the period to compare the latest month with in the last column (green = better, red = worse; spend is not coloured).</p></section>
    <section class="block scope-bar"><div class="seg" role="group" aria-label="Google campaigns shown">
      <button data-scope="all" class="${narrow ? '' : 'on'}" aria-pressed="${!narrow}">All Mat campaigns</button>
      <button data-scope="narrow" class="${narrow ? 'on' : ''}" aria-pressed="${narrow}">Without Display and Demand Gen “clicks”</button></div>
      ${narrow ? `<span class="muted scope-note">Google spend, clicks and CPC (and so Total Spends) leave out ${esc(exText)}, and so do the GA4 numbers: visits from those Google campaigns are removed from every GA4 row. Meta is unchanged.</span>` : ''}</section>
    <section class="block"><div class="card table-card"><table class="mf"><thead>${head}</thead><tbody>${body}</tbody></table></div>
      <p class="muted mobile-only">Swipe the table sideways for the other months →</p></section>
    <section class="block"><h2>Definitions and care</h2><div class="card"><ul class="basis">
      <li><b>Google</b>: campaigns whose name contains “${esc(s.googleName)}” (${s.googleCampaigns} campaigns with spend in the period), all enabled ad accounts. The second option above leaves out ${esc(exText)}. It also removes the visits from those campaigns from the GA4 rows. Clicks and CPC are Google's, CPC = spend ÷ clicks.</li>
      <li><b>Meta</b>: campaigns that do not contain ${esc(s.metaCampaignExcludes.join(', '))} in the campaign name, and ad sets that do not contain ${esc(s.metaAdsetExcludes.join(', '))} (${s.metaCampaigns} campaigns with spend in the latest month). Link clicks and landing page views are Meta's; CPM = spend ÷ impressions × 1,000; CTR = link clicks ÷ impressions.</li>
      <li><b>GA4</b> counts only visitors whose landing page is one of the ${nf(0).format(s.pages)} pages in the owner's Excel (<code>data/mattressPages.json</code>). Users are distinct people in each month, so averages of months are averages of those counts. <b>Total Users</b> landed on a listed page. <b>PDP Users</b> landed on a listed page and viewed one of the ${s.pdpPages} listed PDP pages. <b>Google Users</b> came from Google Ads (source google, medium cpc) through a Mat campaign (GA4's session campaign is the Google Ads campaign name; in the second view without the excluded campaigns); every GA4 row also drops Google Ads visits from campaigns without the Mat word, and in the second view the visits from the excluded campaigns (Meta, organic and direct visits are kept); <b>Meta Users</b> from Meta paid (Facebook or Instagram, medium paid). The steps below are users who fired the GA4 event: ATC = <code>${esc(ev.atc.join(', '))}</code>, Checkout = <code>${esc(ev.checkout.join(', '))}</code>, Store Visit Button = <code>${esc(ev.storeVisit.join(', '))}</code>, Video Poppin = <code>${esc(ev.video.join(', '))}</code>, Arrange Call Back = <code>${esc(ev.callback.join(', '))}</code>. The rates are users who did it ÷ Total Users.</li>
      <li><b>${esc(focus.label)}</b> is the days so far scaled to the whole month (a straight run rate), so it ignores weekends, sales and any change in spend during the month. Hover a projected figure to see the actual so far. Rates and costs per click do not change by projecting. Users are distinct people, which grow more slowly than the days, so projected users (and the steps below them) run a little high.</li>
      <li>Everything is read from the ad platforms and GA4 as they stand today. Finished months are saved and are not asked for again every time. All the settings are in <code>data/mattressFunnel.json</code>.</li>
    </ul></div></section>`;
}


// ---------- Campaign wise ----------
// The server sends raw monthly numbers per campaign (o.fields gives the order); the periods, per-day averages and rates are worked out here.
const CW_METRICS = [
  { key: 'spend', label: 'Spends', kind: 'spend' },
  { key: 'clicks', label: 'Clicks / Link Clicks', kind: 'num' },
  { key: 'cpc', label: 'CPC', kind: 'cost', good: 'low', calc: (g) => (g('clicks') ? g('spend') / g('clicks') : null) },
  { key: 'ctr', label: 'CTR', kind: 'pct', good: 'high', calc: (g) => (g('impr') ? (g('clicks') * 100) / g('impr') : null) },
  { key: 'cpm', label: 'CPM', kind: 'cost', good: null, calc: (g) => (g('impr') ? (g('spend') * 1000) / g('impr') : null) },
  { key: 'lpv', label: 'Landing Page Views', kind: 'num' },
  { key: 'users', label: 'Total Users', kind: 'num' },
  { key: 'avgDur', label: 'Avg Session Duration', kind: 'dur', good: 'high', calc: (g) => (g('sessions') ? g('engSec') / g('sessions') : null) },
  { key: 'pdp', label: 'PDP Users', kind: 'num' },
  { key: 'atc', label: 'ATC', kind: 'num' },
  { key: 'checkout', label: 'Checkout', kind: 'num' },
  { key: 'storeVisit', label: 'Store Visit Button', kind: 'num' },
  { key: 'video', label: 'Video Poppin', kind: 'num' },
  { key: 'callback', label: 'Arrange Call Back', kind: 'num' },
  { key: 'cpatc', label: 'Cost per ATC (CPATC)', kind: 'cost', good: 'low', calc: (g) => (g('atc') ? g('spend') / g('atc') : null) },
  { key: 'cpco', label: 'Cost per Checkout', kind: 'cost', good: 'low', calc: (g) => (g('checkout') ? g('spend') / g('checkout') : null) },
  { key: 'cpsv', label: 'Cost per Store Visit (CPSV)', kind: 'cost', good: 'low', calc: (g) => (g('storeVisit') ? g('spend') / g('storeVisit') : null) },
  { key: 'cpvp', label: 'Cost per Video Poppin (CPVP)', kind: 'cost', good: 'low', calc: (g) => (g('video') ? g('spend') / g('video') : null) },
  { key: 'cpacb', label: 'Cost per Arrange Call Back (CPACB)', kind: 'cost', good: 'low', calc: (g) => (g('callback') ? g('spend') / g('callback') : null) },
  { key: 'atcRate', label: 'User to ATC %', kind: 'pct', of: 'atc' },
  { key: 'storeVisitRate', label: 'User to Store Visit Button %', kind: 'pct', of: 'storeVisit' },
  { key: 'videoRate', label: 'User to Video Poppin %', kind: 'pct', of: 'video' },
  { key: 'callbackRate', label: 'User to Arrange Call Back %', kind: 'pct', of: 'callback' },
];
const TYPE_NAMES = { SEARCH: 'Search', PERFORMANCE_MAX: 'PMax', DEMAND_GEN: 'Demand Gen', DISPLAY: 'Display', VIDEO: 'Video', SHOPPING: 'Shopping', Meta: 'Meta' };

// Sums a campaign's monthly numbers over the months of a period (an array in the order of o.fields); null when it has none
function cwSums(o, c, p) {
  const out = new Array(o.fields.length).fill(0);
  let any = false;
  for (const m of p.months) {
    const v = c.months[m];
    if (!v) continue;
    any = true;
    v.forEach((x, i) => { out[i] += x; });
  }
  return any ? out : null;
}

// One displayed number: per day, or per month (a month's total; the running month scaled to the full month; AMJ / JAS averaged)
function cwValue(o, metric, sums, p) {
  if (!sums) return null;
  const idx = (k) => o.fields.indexOf(k);
  if (metric.calc) return metric.calc((k) => sums[idx(k)]); // costs and rates do not depend on the number of days
  if (metric.kind === 'pct') {
    const users = sums[idx('users')];
    return users ? (sums[idx(metric.of)] * 100) / users : null;
  }
  const total = sums[idx(metric.key)];
  if (!total) return null;
  const perDay = total / p.days;
  return state.cc.basis === 'month' ? perDay * p.monthDays : perDay;
}

function cwFmt(v, metric) {
  if (v == null) return '—';
  if (metric.kind === 'pct') return nf(2).format(v) + '%';
  if (metric.kind === 'cost') return '₹' + nf(2).format(v);
  if (metric.kind === 'dur') {
    const s = Math.round(v);
    return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
  }
  if (metric.kind === 'spend') return state.cc.basis === 'month' ? value(v, 'crore') : '₹' + nf(0).format(v);
  const a = Math.abs(v);
  if (state.cc.basis === 'month') return nf(a >= 10 ? 0 : 1).format(v);
  return nf(a >= 100 ? 0 : a >= 10 ? 1 : 2).format(v);
}

function cwRows(o) {
  const cc = state.cc;
  const q = cc.q.trim().toLowerCase();
  const narrow = state.scope === 'narrow';
  return o.campaigns.filter((c) => (cc.platform === 'all' || c.platform === cc.platform) && !(narrow && c.excluded) && (!q || c.name.toLowerCase().includes(q)));
}


// ---- compare two periods: for every metric, the chosen month, the month compared against and the change
function cwDelta(a, b, m) {
  if (m.kind === 'pct') return a == null || b == null ? null : a - b;
  return b ? (((a || 0) / b) - 1) * 100 : null;
}

function cwChange(a, b, m) {
  const counted = m.kind === 'num' || m.kind === 'spend'; // a count that is missing is a zero; a rate or a cost is simply not there
  return change(counted ? a ?? 0 : a, b, { pp: m.kind === 'pct', good: m.good !== undefined ? m.good : m.key === 'spend' ? null : 'high' });
}

// Yesterday: one day of the campaign (or platform) row, shown as a daily number whatever the Numbers switch says
const YDAY = { days: 1, monthDays: 1, partial: false };
const ydayTag = (o) => {
  const d = o.ydayDate ? new Date(o.ydayDate + 'T00:00:00') : null;
  return d && !Number.isNaN(d.getTime()) ? `Yesterday (${d.getDate()} ${d.toLocaleString('en-GB', { month: 'short' })})` : 'Yesterday';
};

function cwPair(o) {
  const cc = state.cc;
  const pa = o.periods.find((p) => p.key === cc.a) || o.periods[o.periods.length - 1];
  const pb = o.periods.find((p) => p.key === cc.b && p.key !== pa.key) || o.periods.filter((p) => p.key !== pa.key).pop();
  return [pa, pb];
}

function cwCompareTable() {
  const o = state.camp;
  const cc = state.cc;
  const [pa, pb] = cwPair(o);
  const cells = (sumsA, sumsB, sumsY) => CW_METRICS.map((m) => {
    const a = cwValue(o, m, sumsA, pa);
    const b = cwValue(o, m, sumsB, pb);
    return { a, b, y: cwValue(o, m, sumsY, YDAY), d: cwDelta(a, b, m) };
  });
  const data = cwRows(o)
    .map((c) => ({ c, cells: cells(cwSums(o, c, pa), cwSums(o, c, pb), c.yday) }))
    .filter((r) => r.cells.some((x) => x.a != null || x.b != null || x.y != null));
  const addUp = (get) => {
    const t = new Array(o.fields.length).fill(0);
    for (const { c } of data) {
      const s = get(c);
      if (s) s.forEach((x, i) => { t[i] += x; });
    }
    return t;
  };
  const totals = cells(addUp((c) => cwSums(o, c, pa)), addUp((c) => cwSums(o, c, pb)), addUp((c) => c.yday));
  // sorting: a clicked column (metric:a, metric:b or metric:d), otherwise the biggest spend in the chosen month
  const sort = cc.sort && /^[A-Za-z]+:[abdy]$/.test(cc.sort.col) ? cc.sort : { col: 'spend:a', dir: -1 };
  const [sk, sp] = sort.col.split(':');
  const si = CW_METRICS.findIndex((m) => m.key === sk);
  data.sort((x, y) => sort.dir * ((x.cells[si]?.[sp] ?? -Infinity) - (y.cells[si]?.[sp] ?? -Infinity)) || x.c.name.localeCompare(y.c.name));
  const arrow = (id) => (sort.col === id ? `<span class="arrow">${sort.dir < 0 ? '▼' : '▲'}</span>` : '');
  const perMonth = cc.basis === 'month';
  const aTag = pa.partial ? `${pa.label} (${perMonth ? 'scaled' : 'to date'})` : pa.label;
  const bTag = pb.partial ? `${pb.label} (${perMonth ? 'scaled' : 'to date'})` : pb.label;
  const yTag = ydayTag(o);
  const head1 = `<tr><th class="pin" rowspan="2">Campaign (${data.length})</th>${CW_METRICS.map((m) => `<th colspan="4" class="gstart mf-grp">${esc(m.label)}</th>`).join('')}</tr>`;
  const head2 = `<tr>${CW_METRICS.map((m) => `<th class="gstart mf-yday" data-sort="${m.key}:y">${esc(yTag)}${arrow(m.key + ':y')}</th><th data-sort="${m.key}:a">${esc(aTag)}${arrow(m.key + ':a')}</th><th data-sort="${m.key}:b">${esc(bTag)}${arrow(m.key + ':b')}</th><th class="mf-cmp" data-sort="${m.key}:d">Change${arrow(m.key + ':d')}</th>`).join('')}</tr>`;
  const rowHtml = (cs) => cs.map((x, i) => {
    const m = CW_METRICS[i];
    const ch = cwChange(x.a, x.b, m);
    return `<td class="gstart mf-yday">${cwFmt(x.y, m)}</td><td class="${pa.partial ? 'mf-proj' : ''}">${cwFmt(x.a, m)}</td><td class="${pb.partial ? 'mf-proj' : ''}">${cwFmt(x.b, m)}</td><td class="mf-cmp ${ch.cls}">${ch.text}</td>`;
  }).join('');
  const label = (c) => `${esc(c.name)}<span class="cw-type">${esc(c.platform === 'Meta' ? 'Meta' : 'Google · ' + (TYPE_NAMES[c.type] || c.type || 'Search / other'))}</span>`;
  const body = `<tr class="cw-total"><td class="pin">All campaigns shown</td>${rowHtml(totals)}</tr>` +
    data.map((r) => `<tr class="${r.c.id === 'unmatched' ? 'cw-other' : ''}"><td class="pin" title="${esc(r.c.name)}">${label(r.c)}</td>${rowHtml(r.cells)}</tr>`).join('');
  return `<table class="mf cw cw-cmp"><thead>${head1}${head2}</thead><tbody>${body}</tbody></table>`;
}

function cwTable() {
  if (state.cc.mode === 'compare') return cwCompareTable();
  const o = state.camp;
  const cc = state.cc;
  const rows = cwRows(o);
  const byMetric = cc.mode === 'metric';
  const metric = CW_METRICS.find((m) => m.key === cc.metric) || CW_METRICS[0];
  const period = o.periods.find((p) => p.key === cc.period) || o.periods[o.periods.length - 1];
  // columns: the periods (one metric) or the metrics (one period)
  const cols = byMetric
    ? o.periods.map((p) => ({ id: p.key, label: p.label, range: p.range, proj: p.partial, metric, p }))
    : CW_METRICS.map((m) => ({ id: m.key, label: m.label, range: '', proj: false, metric: m, p: period }));
  const data = rows
    .map((c) => ({ c, vals: cols.map((col) => cwValue(o, col.metric, cwSums(o, c, col.p), col.p)) }))
    .filter((r) => r.vals.some((v) => v != null));
  // the top row adds up the campaigns shown, then works out the same number
  const totals = cols.map((col) => {
    const t = new Array(o.fields.length).fill(0);
    for (const { c } of data) {
      const s = cwSums(o, c, col.p);
      if (s) s.forEach((x, i) => { t[i] += x; });
    }
    return cwValue(o, col.metric, t, col.p);
  });
  // sorting: a clicked column; otherwise the biggest overall (one metric) or the biggest spender (one period)
  const sort = cc.sort && cols.some((x) => x.id === cc.sort.col) ? cc.sort : null;
  const sortIdx = sort ? cols.findIndex((x) => x.id === sort.col) : -1;
  const score = (r) => {
    if (sortIdx >= 0) return r.vals[sortIdx] ?? -Infinity;
    if (byMetric) return metric.kind === 'pct' || metric.calc ? (r.vals[r.vals.length - 1] ?? -Infinity) : r.vals.reduce((s, v) => s + (v || 0), 0);
    return r.vals[0] ?? -Infinity;
  };
  const dir = sort ? sort.dir : -1;
  data.sort((a, b) => dir * (score(a) - score(b)) || a.c.name.localeCompare(b.c.name));
  const arrow = (col) => (sort && sort.col === col.id ? `<span class="arrow">${sort.dir < 0 ? '▼' : '▲'}</span>` : '');
  const perMonth = cc.basis === 'month';
  const head = `<tr><th class="pin" data-sort="__name">Campaign (${data.length})</th>${cols
    .map((col) => `<th data-sort="${esc(col.id)}" class="${col.proj ? 'mf-proj' : ''}">${esc(col.label)}${arrow(col)}${col.range ? `<span class="range">${esc(col.range)}${col.proj && perMonth ? ' · scaled to month' : ''}</span>` : ''}</th>`)
    .join('')}</tr>`;
  const label = (c) => `${esc(c.name)}<span class="cw-type">${esc(c.platform === 'Meta' ? 'Meta' : 'Google · ' + (TYPE_NAMES[c.type] || c.type || 'Search / other'))}</span>`;
  const td = (v, i) => `<td class="${cols[i].proj ? 'mf-proj' : ''}">${cwFmt(v, cols[i].metric)}</td>`;
  const body = `<tr class="cw-total"><td class="pin">All campaigns shown</td>${totals.map(td).join('')}</tr>` +
    data.map((r) => `<tr class="${r.c.id === 'unmatched' ? 'cw-other' : ''}"><td class="pin" title="${esc(r.c.name)}">${label(r.c)}</td>${r.vals.map(td).join('')}</tr>`).join('');
  return `<table class="mf cw"><thead>${head}</thead><tbody>${body}</tbody></table>`;
}


function campView() {
  const o = state.camp;
  if (!o) return '<p class="muted">Loading…</p>';
  if (o.status !== 'live') return `<div class="card notice ${o.status === 'error' ? 'error-text' : ''}">${esc(o.message)}</div>`;
  const cc = state.cc;
  const narrow = state.scope === 'narrow';
  const seg = (name, opts, cur) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button data-cc="${name}" data-v="${esc(v)}" class="${cur === v ? 'on' : ''}" aria-pressed="${cur === v}">${esc(l)}</button>`).join('')}</div>`;
  const period = o.periods.find((p) => p.key === cc.period) || o.periods[o.periods.length - 1];
  const pickPeriod = (id, cur, skip) => `<select id="${id}" aria-label="Period">${o.periods.filter((p) => p.key !== skip).map((p) => `<option value="${esc(p.key)}" ${p.key === cur ? 'selected' : ''}>${esc(p.label)} (${esc(p.range)})</option>`).join('')}</select>`;
  const [pa, pb] = cwPair(o);
  const picker = cc.mode === 'compare'
    ? `<span><span class="lbl">Month</span>${pickPeriod('ccA', pa.key, pb.key)}</span><span><span class="lbl">Against</span>${pickPeriod('ccB', pb.key, pa.key)}</span>`
    : cc.mode === 'metric'
      ? `<select id="ccMetric" aria-label="Metric">${CW_METRICS.map((m) => `<option value="${m.key}" ${m.key === cc.metric ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select>`
      : `<select id="ccPeriod" aria-label="Period">${o.periods.map((p) => `<option value="${esc(p.key)}" ${p.key === period.key ? 'selected' : ''}>${esc(p.label)} (${esc(p.range)})</option>`).join('')}</select>`;
  const ex = o.scope.narrowExcludes || {};
  const exText = `Display campaigns and Demand Gen campaigns with “${(ex.demandGenNameContains || []).join('”, “')}” in the name`;
  const last = o.periods[o.periods.length - 1];
  return `<section class="block"><h2>Campaign wise<span class="sub">every Google and Meta mattress campaign · GA4 on mattress pages · data to ${esc(o.asOf)}</span></h2>
    <p class="muted" style="margin:0">Each row is one campaign. Pick a month and the month to compare it against: every metric is shown for yesterday, for both months and with the change between the two months. The other two views show one metric across all periods, or one period across all metrics. Click a column heading to sort.</p></section>
    <section class="block cw-controls">
      <span><span class="lbl">Show</span>${seg('platform', [['all', 'Google + Meta'], ['Google', 'Google'], ['Meta', 'Meta']], cc.platform)}</span>
      <span><span class="lbl">Numbers</span>${seg('basis', [['day', 'Average per day'], ['month', 'Average per month']], cc.basis)}</span>
      <span><span class="lbl">View</span>${seg('mode', [['compare', 'Compare two months'], ['metric', 'One metric, all periods'], ['period', 'One period, all metrics']], cc.mode)}</span>
      ${picker}
      <input id="ccSearch" type="search" placeholder="Search campaign name" value="${esc(cc.q)}" aria-label="Search campaign name">
    </section>
    <section class="block scope-bar"><div class="seg" role="group" aria-label="Google campaigns shown">
      <button data-scope="all" class="${narrow ? '' : 'on'}" aria-pressed="${!narrow}">All Mat campaigns</button>
      <button data-scope="narrow" class="${narrow ? 'on' : ''}" aria-pressed="${narrow}">Without Display and Demand Gen “clicks”</button></div>
      ${narrow ? `<span class="muted scope-note">Hides ${esc(exText)}.</span>` : ''}</section>
    <section class="block"><div class="card table-card cw-scroll" id="ccTable">${cwTable()}</div>
      <p class="muted mobile-only">Swipe the table sideways for the other columns →</p></section>
    <section class="block"><h2>Definitions and care</h2><div class="card"><ul class="basis">
      <li><b>Yesterday</b> is the last full day, always a single day's number (it does not change with the Average per day / month switch). <b>CPC</b> = spend ÷ clicks, <b>CTR</b> = clicks ÷ impressions (Google clicks, Meta link clicks) and <b>CPM</b> = spend ÷ impressions × 1,000, each worked out from the totals, so they are the same under either Numbers setting. CPC and CTR change colour (a lower CPC and a higher CTR are green); CPM stays neutral because a cheaper CPM is only good if results hold up.</li>
      <li><b>Avg Session Duration</b> = GA4 engagement time ÷ sessions, for the sessions that landed on the listed mattress pages (shown as minutes and seconds). <b>CPATC, Cost per Checkout, CPSV, CPVP and CPACB</b> = spend ÷ ATC, checkouts, store-visit-button clicks, video poppin and arrange-call-back events. The numbers come from GA4 and the spend from Google and Meta, so a campaign with spend but no GA4 events shows —. Lower costs are green; a longer session is green.</li>
      <li><b>Average per day</b> = the period's total ÷ the days in it (AMJ 91 days, JAS 92, Oct 31, Nov 30, ${esc(last.label)} ${last.days} so far). <b>Average per month</b> = the same figure × the days in a month: Oct and Nov are the month's total, AMJ and JAS are the average of their three months, and ${esc(last.label)} is scaled to the full month.</li>
      <li><b>Spends</b>, <b>Clicks / Link Clicks</b> (Google clicks, Meta link clicks) and <b>Landing Page Views</b> (Meta only) come from the ad platforms. Campaigns are the same ones as in the Funnel tab: Google campaigns with “${esc(o.scope.googleName)}” in the name, Meta campaigns that avoid ${esc(o.scope.metaCampaignExcludes.join(', '))} (and ad sets with ${esc(o.scope.metaAdsetExcludes.join(', '))}).</li>
      <li><b>GA4 numbers</b> (Total Users, PDP Users, ATC, Checkout, Store Visit Button, Video Poppin, Arrange Call Back) count visitors who landed on the ${nf(0).format(o.scope.pages)} Excel pages and arrived through that campaign. GA4 records the Google Ads campaign name for Google and the campaign name or id for Meta, so each campaign is matched by that. Rates are users who did the step ÷ Total Users of the same campaign.</li>
      <li>Meta visits whose campaign name or id matches none of the campaigns above (a renamed, excluded or differently tagged campaign) are added together in the italic “not matched” row, so no Meta visit is lost. Google campaigns with visits but no spend in the period still get a row.</li>
      <li>Users are distinct people per campaign and month, so the rows of GA4 numbers add up to a little more than the people overall (a person who came through two campaigns is in both), and the top row is that sum. Distinct people grow more slowly than days, so a part-month's per-day users run higher than a full month's.</li>
    </ul></div></section>`;
}

function bindCampaigns() {
  if (!state.camp || state.camp.status !== 'live') return; // still loading, or an error message is shown
  const cc = state.cc;
  const save = () => { try { localStorage.setItem('mf-cc3', JSON.stringify({ ...cc, q: '' })); } catch { /* private mode */ } };
  document.querySelectorAll('[data-cc]').forEach((b) => b.addEventListener('click', () => {
    cc[b.dataset.cc] = b.dataset.v;
    cc.sort = null;
    save();
    render();
  }));
  document.querySelectorAll('[data-scope]').forEach((b) => b.addEventListener('click', () => {
    state.scope = b.dataset.scope;
    try { localStorage.setItem('mf-scope', state.scope); } catch { /* private mode */ }
    render();
  }));
  const pick = (id, key) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', () => { cc[key] = el.value; cc.sort = null; save(); render(); });
  };
  pick('ccMetric', 'metric');
  pick('ccPeriod', 'period');
  pick('ccA', 'a');
  pick('ccB', 'b');

  const search = document.getElementById('ccSearch');
  if (search) search.addEventListener('input', () => { cc.q = search.value; refreshTable(); });
  bindSort();
}

// Only the table is redrawn (so typing in the search box keeps its focus)
function refreshTable() {
  $('#ccTable').innerHTML = cwTable();
  bindSort();
}

function bindSort() {
  document.querySelectorAll('#ccTable [data-sort]').forEach((th) => th.addEventListener('click', () => {
    const col = th.dataset.sort;
    if (col === '__name') return;
    const cur = state.cc.sort;
    state.cc.sort = cur && cur.col === col ? { col, dir: -cur.dir } : { col, dir: -1 };
    refreshTable();
  }));
}


// ---------- Platform wise ----------
// Same metrics and the same Month / Against comparison as the Campaign wise tab, one row per platform
// (Total, Google, Google by campaign type, Meta). The server sends the rows ready made (state.plat.rows).
function platTable() {
  const o = state.plat;
  const [pa, pb] = cwPair(o);
  const narrow = state.scope === 'narrow';
  const rows = o.rows
    .filter((r) => !(narrow && r.excluded))
    .map((r) => ({ r, c: { months: narrow && r.monthsNarrow ? r.monthsNarrow : r.months }, y: narrow && r.monthsNarrow ? r.ydayNarrow : r.yday }));
  const perMonth = state.cc.basis === 'month';
  const tag = (p) => (p.partial ? `${p.label} (${perMonth ? 'scaled' : 'to date'})` : p.label);
  const yTag = ydayTag(o);
  const cellsOf = (c, y) => CW_METRICS.map((m) => ({
    a: cwValue(o, m, cwSums(o, c, pa), pa),
    b: cwValue(o, m, cwSums(o, c, pb), pb),
    y: cwValue(o, m, y, YDAY),
  }));
  const head1 = `<tr><th class="pin" rowspan="2">Platform</th>${CW_METRICS.map((m) => `<th colspan="4" class="gstart mf-grp">${esc(m.label)}</th>`).join('')}</tr>`;
  const head2 = `<tr>${CW_METRICS.map(() => `<th class="gstart mf-yday">${esc(yTag)}</th><th>${esc(tag(pa))}</th><th>${esc(tag(pb))}</th><th class="mf-cmp">Change</th>`).join('')}</tr>`;
  const body = rows.map(({ r, c, y }) => {
    const tds = cellsOf(c, y).map((x, i) => {
      const m = CW_METRICS[i];
      const ch = cwChange(x.a, x.b, m);
      return `<td class="gstart mf-yday">${cwFmt(x.y, m)}</td><td class="${pa.partial ? 'mf-proj' : ''}">${cwFmt(x.a, m)}</td><td class="${pb.partial ? 'mf-proj' : ''}">${cwFmt(x.b, m)}</td><td class="mf-cmp ${ch.cls}">${ch.text}</td>`;
    }).join('');
    return `<tr class="${r.level ? 'cw-sub' : 'cw-top'}"><td class="pin">${esc(r.label)}</td>${tds}</tr>`;
  }).join('');
  return `<table class="mf cw cw-cmp cw-plat"><thead>${head1}${head2}</thead><tbody>${body}</tbody></table>`;
}

function platView() {
  const o = state.plat;
  if (!o) return '<p class="muted">Loading…</p>';
  if (o.status !== 'live') return `<div class="card notice ${o.status === 'error' ? 'error-text' : ''}">${esc(o.message)}</div>`;
  const cc = state.cc;
  const narrow = state.scope === 'narrow';
  const seg = (name, opts, cur) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button data-cc="${name}" data-v="${esc(v)}" class="${cur === v ? 'on' : ''}" aria-pressed="${cur === v}">${esc(l)}</button>`).join('')}</div>`;
  const [pa, pb] = cwPair(o);
  const pickPeriod = (id, cur, skip) => `<select id="${id}" aria-label="Period">${o.periods.filter((p) => p.key !== skip).map((p) => `<option value="${esc(p.key)}" ${p.key === cur ? 'selected' : ''}>${esc(p.label)} (${esc(p.range)})</option>`).join('')}</select>`;
  const ex = o.scope.narrowExcludes || {};
  const exText = `Display campaigns and Demand Gen campaigns with “${(ex.demandGenNameContains || []).join('”, “')}” in the name`;
  const last = o.periods[o.periods.length - 1];
  return `<section class="block"><h2>Platform wise<span class="sub">Google (by campaign type) and Meta · GA4 on mattress pages · data to ${esc(o.asOf)}</span></h2>
    <p class="muted" style="margin:0">Pick a month and the month to compare it against: every metric is shown for yesterday, for both months and with the change between the two months, for each platform.</p></section>
    <section class="block cw-controls">
      <span><span class="lbl">Month</span>${pickPeriod('ccA', pa.key, pb.key)}</span>
      <span><span class="lbl">Against</span>${pickPeriod('ccB', pb.key, pa.key)}</span>
      <span><span class="lbl">Numbers</span>${seg('basis', [['day', 'Average per day'], ['month', 'Average per month']], cc.basis)}</span>
    </section>
    <section class="block scope-bar"><div class="seg" role="group" aria-label="Google campaigns shown">
      <button data-scope="all" class="${narrow ? '' : 'on'}" aria-pressed="${!narrow}">All Mat campaigns</button>
      <button data-scope="narrow" class="${narrow ? 'on' : ''}" aria-pressed="${narrow}">Without Display and Demand Gen “clicks”</button></div>
      ${narrow ? `<span class="muted scope-note">Leaves out ${esc(exText)} (the Display and Demand Gen “clicks” rows are hidden; Total and Google are recalculated).</span>` : ''}</section>
    <section class="block"><div class="card table-card cw-scroll">${platTable()}</div>
      <p class="muted mobile-only">Swipe the table sideways for the other metrics →</p></section>
    <section class="block"><h2>Definitions and care</h2><div class="card"><ul class="basis">
      <li><b>Rows</b>: Total = Google + Meta. Google is also split by campaign type; Demand Gen “clicks” and Display are shown separately because the second view above leaves them out. “Other” holds Google visits whose campaign had no spend in the period, so it has users but no spend.</li>
      <li><b>Spends, Clicks / Link Clicks and Landing Page Views</b> are added up from the campaigns, so they match the Campaign wise tab. Clicks are Google clicks or Meta link clicks; Landing Page Views exist for Meta only.</li>
      <li><b>GA4 numbers</b> count visitors who landed on the ${nf(0).format(o.scope.pages)} Excel pages and came through that platform's campaigns (Google Ads with “${esc(o.scope.googleName)}” in the campaign name; Meta paid). Each row is counted separately in GA4, so a person who came through two campaigns of one platform is counted once, and the Google types add up to a little more than the Google row. Total covers Google and Meta paid visitors only, not organic or direct visits (the Funnel tab's Total Users includes them).</li>
      <li><b>Yesterday</b> is the last full day, always a single day's number (it does not change with the Average per day / month switch). <b>CPC</b> = spend ÷ clicks, <b>CTR</b> = clicks ÷ impressions (Google clicks, Meta link clicks) and <b>CPM</b> = spend ÷ impressions × 1,000, each worked out from the totals, so they are the same under either Numbers setting. CPC and CTR change colour (a lower CPC and a higher CTR are green); CPM stays neutral because a cheaper CPM is only good if results hold up.</li>
      <li><b>Avg Session Duration</b> = GA4 engagement time ÷ sessions, for the sessions that landed on the listed mattress pages (shown as minutes and seconds). <b>CPATC, Cost per Checkout, CPSV, CPVP and CPACB</b> = spend ÷ ATC, checkouts, store-visit-button clicks, video poppin and arrange-call-back events. The numbers come from GA4 and the spend from Google and Meta, so a campaign with spend but no GA4 events shows —. Lower costs are green; a longer session is green.</li>
      <li><b>Average per day</b> = the period's total ÷ its days (${esc(last.label)} ${last.days} so far); <b>Average per month</b> scales that to a month: AMJ and JAS are averages of their three months and ${esc(last.label)} is scaled to the full month.</li>
    </ul></div></section>`;
}

function bindPlatforms() {
  if (!state.plat || state.plat.status !== 'live') return;
  const cc = state.cc;
  const save = () => { try { localStorage.setItem('mf-cc3', JSON.stringify({ ...cc, q: '' })); } catch { /* private mode */ } };
  document.querySelectorAll('[data-cc]').forEach((b) => b.addEventListener('click', () => { cc[b.dataset.cc] = b.dataset.v; save(); render(); }));
  document.querySelectorAll('[data-scope]').forEach((b) => b.addEventListener('click', () => {
    state.scope = b.dataset.scope;
    try { localStorage.setItem('mf-scope', state.scope); } catch { /* private mode */ }
    render();
  }));
  for (const [id, key] of [['ccA', 'a'], ['ccB', 'b']]) {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', () => { cc[key] = el.value; save(); render(); });
  }
}

function render() {
  try {
    const camp = state.tab === 'campaigns';
    const plat = state.tab === 'platforms';
    const o = state[TAB_DATA[state.tab].key];
    $('#status').innerHTML = statusChip(o);
    $('#updated').textContent = o?.generatedAt ? 'Updated ' + new Date(o.generatedAt).toLocaleTimeString('en-IN') : '';
    $('#app').innerHTML = camp ? campView() : plat ? platView() : view();
    if (camp) bindCampaigns();
    else if (plat) bindPlatforms();
    else bind();
  } catch (err) {
    console.error(err);
    $('#app').innerHTML = `<p class="error-text">Could not display the table: ${esc(err.message)}.</p>`;
  }
}

$('#refresh').addEventListener('click', () => load({ refresh: true }));
document.querySelectorAll('#tabs .tab').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
// The Sign out link only works on the hosted site
if (location.protocol === 'https:') $('#signout').hidden = false;
showTab(state.tab);
