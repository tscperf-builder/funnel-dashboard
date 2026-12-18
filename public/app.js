const $ = (sel) => document.querySelector(sel);
const nf = (d = 0) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const state = {
  tab: ['campaigns', 'platforms', 'landing', 'leads'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'funnel',
  data: null,
  camp: null,
  plat: null,
  land: null,
  leads: null,
  // The category of the drop-down (kept in this browser; ?cat=chair in the address opens it directly)
  cat: (() => { try { return new URLSearchParams(location.search).get('cat') || localStorage.getItem('mf-cat') || 'mattress'; } catch { return 'mattress'; } })(),
  cats: [{ key: 'mattress', label: 'Mattress' }],
  // Campaign wise controls (kept in this browser, except the search text)
  cc: (() => {
    const d = { platform: 'all', basis: 'day', mode: 'compare', metric: 'spend', period: null, a: null, b: null, sort: null, q: '' };
    try { return { ...d, ...JSON.parse(localStorage.getItem('mf-cc3') || '{}'), q: '' }; } catch { return d; }
  })(),
  // Landing page journey controls (kept in this browser, except the search text)
  lc: (() => {
    const d = { scope: 'total', view: 'landing', period: null, vs: '', type: 'all', min: 300, q: '', sort: null };
    try { return { ...d, ...JSON.parse(localStorage.getItem('mf-lc1') || '{}'), q: '', sort: null }; } catch { return d; }
  })(),
  // 'all' = every Mattress campaign; 'narrow' = without Display and Demand Gen "clicks" campaigns (Google numbers only)
  scope: (() => { try { return localStorage.getItem('mf-scope') === 'narrow' ? 'narrow' : 'all'; } catch { return 'all'; } })(),
  // The period the latest month is compared with (kept in this browser)
  compare: (() => { try { return localStorage.getItem('mf-compare') || '2026-11'; } catch { return '2026-11'; } })(),
};

// The category the page is showing, and the wording that depends on it
const labelOf = (key) => (state.cats.find((c) => c.key === key) || { label: key }).label;
const catLabel = () => labelOf(state.cat);
const isMat = () => state.cat === 'mattress';
// the "without Display / Demand Gen clicks" view exists for Mattress only
const narrowOn = () => state.scope === 'narrow' && isMat();
const gaScope = () => (isMat() ? 'GA4 on mattress pages' : `GA4 on ${catLabel()} campaign visits`);
const sessionsOf = () => (isMat() ? 'the listed mattress pages' : `the site through the ${catLabel()} campaigns`);

// ---------- data ----------
// The Netlify background refresh (body.warm, see lib/warmStatus.js): running, or how the last run went
const warmRunning = (w) => !!w && !w.finishedAt && Date.now() - (w.startedAt || w.requestedAt || 0) < 16 * 60_000;
const STEP_NAMES = { '/api/leads': 'QA Digital Leads', '/api/funnel': 'Funnel', '/api/campaigns': 'Campaign wise', '/api/platforms': 'Platform wise', '/api/landing': 'Landing page journey', start: 'Start' };
function warmNote(o) {
  const w = o?.warm;
  if (!w) return '';
  const t = (ms) => new Date(ms).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  if (warmRunning(w)) {
    const done = (w.steps || []).length;
    return `<div class="warm-note">⟳ Refreshing${w.cat && w.cat !== state.cat ? ` <b>${esc(labelOf(w.cat))}</b> (another category; wait for it to finish before refreshing this one)` : ''} in the background since ${t(w.startedAt || w.requestedAt)}${done ? ` (${done} of ${w.total || 5} steps done)` : ''}. It usually takes 3–10 minutes and this page updates by itself.</div>`;
  }
  const bad = (w.steps || []).filter((s) => !s.ok);
  if (w.finishedAt && bad.length) {
    const quota = bad.some((s) => /exhausted|quota/i.test(s.message));
    return `<div class="warm-note warn">The last refresh (${t(w.finishedAt)}) did not finish: ${bad.map((s) => `${esc(STEP_NAMES[s.path] || s.path)}: ${esc(s.message)}`).join(' · ')}. The numbers shown are from the last successful refresh.${quota ? ' Google Analytics’ usage limit is used up; it comes back within the hour (or by the next day), then press Refresh again.' : ''}</div>`;
  }
  return '';
}

// GA4 could not be read (its hourly quota, a revoked sign-in ...): the Google and Meta numbers are current and the GA4 numbers show a dash
function ga4Note(o) {
  if (!o?.ga4Error) return '';
  const quota = /exhausted|quota|per hour|per day/i.test(o.ga4Error);
  return `<div class="warm-note warn">GA4 numbers are not available${o.ga4Missing?.length > 1 ? ` for ${o.ga4Missing.length} months (${esc(o.ga4Missing[0])} to ${esc(o.ga4Missing[o.ga4Missing.length - 1])})` : o.ga4Missing?.length ? ` for ${esc(o.ga4Missing[0])}` : ''}: ${esc(o.ga4Error.replace(/\s*To learn more.*$/i, ''))} Google Ads and Meta numbers are up to date; the GA4 rows (users, PDP, ATC, checkout and so on) show —. ${quota ? 'GA4 hands its quota back within the hour: press Refresh then.' : 'Press Refresh to try GA4 again.'}</div>`;
}

let pollTimer = null;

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
  landing: { key: 'land', url: '/api/landing' },
  leads: { key: 'leads', url: '/api/leads' },
};

// Loads the data of the tab that is open
async function load({ refresh = false } = {}) {
  const key = TAB_DATA[state.tab].key;
  const url = TAB_DATA[state.tab].url;
  clearTimeout(pollTimer);
  const wasRunning = warmRunning(state[key]?.warm);
  $('#refresh').disabled = true;
  try {
    const res = await apiFetch(`${url}?cat=${encodeURIComponent(state.cat)}${refresh ? '&refresh=1' : ''}`);
    const body = await res.json();
    state[key] = res.ok ? body : { status: 'error', message: body.error || `HTTP ${res.status}` };
  } catch (err) {
    state[key] = { status: 'error', message: err.message };
  } finally {
    $('#refresh').disabled = false;
    render();
  }
  const running = warmRunning(state[key]?.warm);
  if (running) {
    // the saved numbers change when the background job finishes: look again every 20 seconds
    const tab = state.tab;
    pollTimer = setTimeout(() => { if (state.tab === tab) load(); }, 20_000);
  } else if (wasRunning) {
    // finished: the other tabs have new numbers too, so they are read again when opened
    for (const [k, v] of Object.entries(TAB_DATA)) if (v.key !== key) state[v.key] = null;
  }
}

function showTab(tab) {
  state.tab = tab;
  history.replaceState(null, '', location.pathname + location.search + (tab === 'funnel' ? '' : '#' + tab));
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
  return `<span class="pill ${cls}" title="${esc(detail)}"><span class="dot"></span><b>${state.tab === 'leads' ? 'BigQuery' : 'Google Ads, Meta and GA4'}</b> ${label}</span>`;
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
  { section: 'Quality A Digital Leads', withCat: true },
  { key: 'qaLeads', label: 'QA Digital Leads', kind: 'int', good: 'high' },
  { key: 'costPerQaLead', label: 'Cost per QA Digital Lead', kind: 'rs2', good: 'low' },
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
  const narrow = narrowOn();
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
    if (r.section) return `<tr class="mf-section"><td class="pin">${esc(r.withCat ? `${catLabel()} ${r.section}` : r.section)}</td><td colspan="${cols - 1}"></td></tr>`;
    const cells = o.periods
      .map((p) => `<td class="${p.partial ? 'mf-proj' : ''}"${p.toDate ? ` title="Actual 1–${+o.asOf.slice(8)} ${esc(stepName)}: ${esc(value(toDate(p)[r.key], r.kind))}"` : ''}>${value(vals(p)[r.key], r.kind)}</td>`)
      .join('');
    const ch = change(vals(focus)[r.key], vals(against)[r.key], r);
    return `<tr class="${r.bold ? 'mf-bold' : ''}"><td class="pin">${esc(r.label)}</td>${cells}<td class="gstart mf-cmp ${ch.cls}">${ch.text}</td></tr>`;
  }).join('');
  const s = o.scope;
  const ev = s.events;
  return `<section class="block"><h2>${esc(catLabel())} Funnel<span class="sub">Google + Meta ${esc(catLabel().toLowerCase())} campaigns · ${esc(gaScope())} · data to ${esc(o.asOf)}</span></h2>
    <p class="muted" style="margin:0">AMJ and JAS are monthly averages. ${o.partial ? `<b>${esc(focus.label)}</b> is ${esc(focus.range)}.` : ''} Pick the period to compare the latest month with in the last column (green = better, red = worse; spend is not coloured).</p></section>
    <section class="block scope-bar"><div class="seg" role="group" aria-label="Google campaigns shown">
      <button data-scope="all" class="${narrow ? '' : 'on'}" aria-pressed="${!narrow}">All Mat campaigns</button>
      <button data-scope="narrow" class="${narrow ? 'on' : ''}" aria-pressed="${narrow}">Without Display and Demand Gen “clicks”</button></div>
      ${narrow ? `<span class="muted scope-note">Google spend, clicks and CPC (and so Total Spends) leave out ${esc(exText)}, and so do the GA4 numbers: visits from those Google campaigns are removed from every GA4 row. Meta is unchanged.</span>` : ''}</section>
    <section class="block"><div class="card table-card"><table class="mf"><thead>${head}</thead><tbody>${body}</tbody></table></div>
      <p class="muted mobile-only">Swipe the table sideways for the other months →</p></section>
    <section class="block"><h2>Definitions and care</h2><div class="card"><ul class="basis">
      ${s.category ? `
      <li><b>Google</b>: campaigns whose name contains “${esc(s.category.word)}” in any case (${s.googleCampaigns} campaigns with spend in the period), all enabled ad accounts. Clicks and CPC are Google's, CPC = spend ÷ clicks.</li>
      <li><b>Meta</b>: campaigns whose name contains “${esc(s.category.word)}” and not ${esc(s.metaCampaignExcludes.join(', '))} (${s.metaCampaigns} campaigns with spend in the latest month). Link clicks and landing page views are Meta's; CPM = spend ÷ impressions × 1,000; CTR = link clicks ÷ impressions.</li>
      <li><b>GA4</b> counts the visitors of those campaigns: Google Ads visits (source google, medium cpc) whose session campaign name contains “${esc(s.category.word)}”, and Meta paid visits whose session campaign is one of the Meta campaigns above (matched by name or id; a Meta visit with no campaign tag cannot be matched and is not counted). There is no page list for this category. Users are distinct people in each month. <b>Total Users</b> = Google plus Meta visitors of these campaigns. <b>PDP Users</b> viewed a product page (an address starting <code>/products/</code>) that contains ${s.category.pdpContains.map((w) => `“${esc(w)}”`).join(' or ')}, so a product page of another category does not count (the words are set in <code>data/categories.json</code>). The steps below are users who fired the GA4 event: ATC = <code>${esc(ev.atc.join(', '))}</code>, Checkout = <code>${esc(ev.checkout.join(', '))}</code>, Store Visit Button = <code>${esc(ev.storeVisit.join(', '))}</code>, Video Poppin = <code>${esc(ev.video.join(', '))}</code>, Arrange Call Back = <code>${esc(ev.callback.join(', '))}</code>. The rates are users who did it ÷ Total Users.</li>
      ` : `
      <li><b>Google</b>: campaigns whose name contains “${esc(s.googleName)}” (${s.googleCampaigns} campaigns with spend in the period), all enabled ad accounts. The second option above leaves out ${esc(exText)}. It also removes the visits from those campaigns from the GA4 rows. Clicks and CPC are Google's, CPC = spend ÷ clicks.</li>
      <li><b>Meta</b>: campaigns that do not contain ${esc(s.metaCampaignExcludes.join(', '))} in the campaign name, and ad sets that do not contain ${esc(s.metaAdsetExcludes.join(', '))} (${s.metaCampaigns} campaigns with spend in the latest month). Link clicks and landing page views are Meta's; CPM = spend ÷ impressions × 1,000; CTR = link clicks ÷ impressions.</li>
      <li><b>GA4</b> counts only visitors whose landing page is one of the ${nf(0).format(s.pages)} pages in the owner's Excel (<code>data/mattressPages.json</code>). Users are distinct people in each month, so averages of months are averages of those counts. <b>Total Users</b> landed on a listed page. <b>PDP Users</b> landed on a listed page and viewed one of the ${s.pdpPages} listed PDP pages. <b>Google Users</b> came from Google Ads (source google, medium cpc) through a Mat campaign (GA4's session campaign is the Google Ads campaign name; in the second view without the excluded campaigns); every GA4 row also drops Google Ads visits from campaigns without the Mat word, and in the second view the visits from the excluded campaigns (Meta, organic and direct visits are kept); <b>Meta Users</b> from Meta paid (Facebook or Instagram, medium paid). The steps below are users who fired the GA4 event: ATC = <code>${esc(ev.atc.join(', '))}</code>, Checkout = <code>${esc(ev.checkout.join(', '))}</code>, Store Visit Button = <code>${esc(ev.storeVisit.join(', '))}</code>, Video Poppin = <code>${esc(ev.video.join(', '))}</code>, Arrange Call Back = <code>${esc(ev.callback.join(', '))}</code>. The rates are users who did it ÷ Total Users.</li>
      `}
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
const AD_METRICS = ['spend', 'clicks', 'cpc', 'ctr', 'cpm', 'lpv']; // everything else comes from GA4
function cwValue(o, metric, sums, p) {
  if (!sums) return null;
  // GA4 could not be read for this period (see o.ga4Missing): its GA4 numbers are not there, which is not the same as zero
  if (o.ga4Missing?.length && !AD_METRICS.includes(metric.key) && (p === YDAY ? o.ga4Missing.includes((o.ydayDate || '').slice(0, 7)) : p.months.some((m) => o.ga4Missing.includes(m)))) return undefined;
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
  const narrow = narrowOn();
  return o.campaigns.filter((c) => (cc.platform === 'all' || c.platform === cc.platform) && !(narrow && c.excluded) && (!q || c.name.toLowerCase().includes(q)));
}


// ---- compare two periods: for every metric, the chosen month, the month compared against and the change
function cwDelta(a, b, m) {
  if (m.kind === 'pct') return a == null || b == null ? null : a - b;
  return b ? (((a || 0) / b) - 1) * 100 : null;
}

function cwChange(a, b, m) {
  if (a === undefined || b === undefined) return change(null, null, { pp: m.kind === 'pct', good: null }); // GA4 numbers missing: no change to show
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
  const narrow = narrowOn();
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
  return `<section class="block"><h2>Campaign wise<span class="sub">every Google and Meta ${esc(catLabel().toLowerCase())} campaign · ${esc(gaScope())} · data to ${esc(o.asOf)}</span></h2>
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
      <li><b>Avg Session Duration</b> = GA4 engagement time ÷ sessions, for the sessions that landed on ${sessionsOf()} (shown as minutes and seconds). <b>CPATC, Cost per Checkout, CPSV, CPVP and CPACB</b> = spend ÷ ATC, checkouts, store-visit-button clicks, video poppin and arrange-call-back events. The numbers come from GA4 and the spend from Google and Meta, so a campaign with spend but no GA4 events shows —. Lower costs are green; a longer session is green.</li>
      <li><b>Average per day</b> = the period's total ÷ the days in it (AMJ 91 days, JAS 92, Oct 31, Nov 30, ${esc(last.label)} ${last.days} so far). <b>Average per month</b> = the same figure × the days in a month: Oct and Nov are the month's total, AMJ and JAS are the average of their three months, and ${esc(last.label)} is scaled to the full month.</li>
      <li><b>Spends</b>, <b>Clicks / Link Clicks</b> (Google clicks, Meta link clicks) and <b>Landing Page Views</b> (Meta only) come from the ad platforms. Campaigns are the same ones as in the Funnel tab: Google campaigns with “${esc(o.scope.googleName)}” in the name, ${o.scope.category ? `Meta campaigns with “${esc(o.scope.category.word)}” in the name (and not ${esc(o.scope.metaCampaignExcludes.join(', '))})` : `Meta campaigns that avoid ${esc(o.scope.metaCampaignExcludes.join(', '))} (and ad sets with ${esc(o.scope.metaAdsetExcludes.join(', '))})`}.</li>
      <li><b>GA4 numbers</b> (Total Users, PDP Users, ATC, Checkout, Store Visit Button, Video Poppin, Arrange Call Back) count visitors ${o.scope.category ? `who arrived through that campaign (PDP Users: product pages whose address contains ${o.scope.category.pdpContains.map((w) => `“${esc(w)}”`).join(' or ')})` : `who landed on the ${nf(0).format(o.scope.pages)} Excel pages and arrived through that campaign`}. GA4 records the Google Ads campaign name for Google and the campaign name or id for Meta, so each campaign is matched by that. Rates are users who did the step ÷ Total Users of the same campaign.</li>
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
  const narrow = narrowOn();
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
  const narrow = narrowOn();
  const seg = (name, opts, cur) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button data-cc="${name}" data-v="${esc(v)}" class="${cur === v ? 'on' : ''}" aria-pressed="${cur === v}">${esc(l)}</button>`).join('')}</div>`;
  const [pa, pb] = cwPair(o);
  const pickPeriod = (id, cur, skip) => `<select id="${id}" aria-label="Period">${o.periods.filter((p) => p.key !== skip).map((p) => `<option value="${esc(p.key)}" ${p.key === cur ? 'selected' : ''}>${esc(p.label)} (${esc(p.range)})</option>`).join('')}</select>`;
  const ex = o.scope.narrowExcludes || {};
  const exText = `Display campaigns and Demand Gen campaigns with “${(ex.demandGenNameContains || []).join('”, “')}” in the name`;
  const last = o.periods[o.periods.length - 1];
  return `<section class="block"><h2>Platform wise<span class="sub">Google (by campaign type) and Meta · ${esc(gaScope())} · data to ${esc(o.asOf)}</span></h2>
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
      <li><b>Rows</b>: Total = Google + Meta. Google is also split by campaign type; Demand Gen “clicks” and Display are shown separately because the second view above leaves them out. “Other” holds Google visits whose campaign had no spend in the period, so it has users but no spend. Meta is split by funnel type from the campaign name (any case): <b>Bottom</b> = name contains “bot”; <b>Mid</b> = contains “mid” but not “bot”; <b>Top</b> = contains “top” but not “mid” or “bot”; campaigns with none of these words (such as boosted posts) are only in the Meta row, and Growth campaigns are not part of the Meta numbers at all.</li>
      <li><b>Spends, Clicks / Link Clicks and Landing Page Views</b> are added up from the campaigns, so they match the Campaign wise tab. Clicks are Google clicks or Meta link clicks; Landing Page Views exist for Meta only.</li>
      <li><b>GA4 numbers</b> count visitors ${o.scope.category ? `who came through that platform's ${esc(catLabel())} campaigns (Google Ads with “${esc(o.scope.googleName)}” in the campaign name; Meta campaigns of this category)` : `who landed on the ${nf(0).format(o.scope.pages)} Excel pages and came through that platform's campaigns (Google Ads with “${esc(o.scope.googleName)}” in the campaign name; Meta paid)`}. Each row is counted separately in GA4, so a person who came through two campaigns of one platform is counted once, and the Google types add up to a little more than the Google row. Total covers Google and Meta paid visitors only, not organic or direct visits (the Funnel tab's Total Users includes them).</li>
      <li><b>Yesterday</b> is the last full day, always a single day's number (it does not change with the Average per day / month switch). <b>CPC</b> = spend ÷ clicks, <b>CTR</b> = clicks ÷ impressions (Google clicks, Meta link clicks) and <b>CPM</b> = spend ÷ impressions × 1,000, each worked out from the totals, so they are the same under either Numbers setting. CPC and CTR change colour (a lower CPC and a higher CTR are green); CPM stays neutral because a cheaper CPM is only good if results hold up.</li>
      <li><b>Avg Session Duration</b> = GA4 engagement time ÷ sessions, for the sessions that landed on ${sessionsOf()} (shown as minutes and seconds). <b>CPATC, Cost per Checkout, CPSV, CPVP and CPACB</b> = spend ÷ ATC, checkouts, store-visit-button clicks, video poppin and arrange-call-back events. The numbers come from GA4 and the spend from Google and Meta, so a campaign with spend but no GA4 events shows —. Lower costs are green; a longer session is green.</li>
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

// ---------- Landing page journey ----------
// The server sends, per platform (Total / Google / Meta), the numbers of the visitors by the kind of page they landed on, and
// the pages they then viewed. Rates, costs and the periods are worked out here.
const LC_COLS = (page) => [
  { key: 'users', label: page ? 'Users viewing' : 'Users', kind: 'users', g: 'v' },
  { key: 'dur', label: page ? 'Avg Time on Page (per user)' : 'Avg Session Duration', kind: 'dur', good: 'high', g: 'v' },
  ...(page ? [] : [{ key: 'pdpR', label: 'Reached PDP %', kind: 'pct', good: 'high', g: 'j' }]),
  { key: 'atcR', label: 'ATC %', kind: 'pct', good: 'high', g: 'j' },
  { key: 'coR', label: 'Checkout %', kind: 'pct', good: 'high', g: 'j' },
  { key: 'svR', label: 'Store Visit %', kind: 'pct', good: 'high', g: 'j' },
  { key: 'vpR', label: 'Video Poppin %', kind: 'pct', good: 'high', g: 'j' },
  { key: 'cbR', label: 'Arrange Call Back %', kind: 'pct', good: 'high', g: 'j' },
  { key: 'cpatc', label: 'Cost per ATC', kind: 'cost', good: 'low', g: 'c' },
  { key: 'cpco', label: 'Cost per Checkout', kind: 'cost', good: 'low', g: 'c' },
  { key: 'cpsv', label: 'Cost per Store Visit', kind: 'cost', good: 'low', g: 'c' },
  { key: 'cpvp', label: 'Cost per Video Poppin', kind: 'cost', good: 'low', g: 'c' },
  { key: 'cpacb', label: 'Cost per Arrange Call Back', kind: 'cost', good: 'low', g: 'c' },
];
const LC_GROUPS = (page) => ({
  v: 'Visitors',
  j: page ? 'Actions on this page (% of users viewing it)' : 'Journey after landing (% of landed users who…)',
  c: page ? 'Cost per action (average visitor cost ÷ rate on this page)' : 'Cost per action (spend shared by users)',
});
const LC_PAGE_F = ['users', 'engSec', 'views', 'atc', 'checkout', 'storeVisit', 'video', 'callback'];

const lcUsers = (n) => (n == null ? '—' : n >= 1e5 ? `${nf(2).format(n / 1e5)} L` : nf(0).format(n));
const lcFmt = (v, col) => (v == null ? '—' : col.kind === 'users' ? lcUsers(v) : col.kind === 'cost' ? '₹' + nf(v >= 100 ? 0 : 2).format(v) : cwFmt(v, col));

// Adds up the months of a period; null when the period has none of them
function lcSumObj(byMonth, p) {
  const out = {};
  let any = false;
  for (const m of p.months) {
    const v = byMonth?.[m];
    if (!v) continue;
    any = true;
    for (const [k, x] of Object.entries(v)) out[k] = (out[k] || 0) + x;
  }
  return any ? out : null;
}

function lcSumPage(pg, p) {
  const out = Object.fromEntries(LC_PAGE_F.map((f) => [f, 0]));
  let any = false;
  for (const m of p.months) {
    const v = pg.months[m];
    if (!v) continue;
    any = true;
    LC_PAGE_F.forEach((f, i) => { out[f] += v[i]; });
  }
  return any ? out : null;
}

// What an average visitor of the platform cost in the period: spend ÷ distinct users (the Platform wise tab's numbers)
function lcCpu(sc, p) {
  const t = lcSumObj(sc.totals, p);
  return t && t.users ? t.spend / t.users : null;
}

// Rates and costs of one row. Cost of an action = cost per visitor ÷ the share of the row's users who did it
// (for the total row this is exactly spend ÷ actions). Spend cannot be split by landing page or by page.
function lcCalc(s, cpu, page) {
  if (!s || !s.users) return null;
  const rate = (n) => (s[n] * 100) / s.users;
  const cost = (n) => (s[n] && cpu != null ? (cpu * s.users) / s[n] : null);
  return {
    users: s.users,
    dur: page ? s.engSec / s.users : s.sessions ? s.engSec / s.sessions : null,
    pdpR: page ? null : rate('pdp'),
    atcR: rate('atc'), coR: rate('checkout'), svR: rate('storeVisit'), vpR: rate('video'), cbR: rate('callback'),
    cpatc: cost('atc'), cpco: cost('checkout'), cpsv: cost('storeVisit'), cpvp: cost('video'), cpacb: cost('callback'),
  };
}

function lcPeriods(o) {
  const lc = state.lc;
  const pa = o.periods.find((p) => p.key === lc.period) || o.periods[o.periods.length - 1];
  const pb = lc.vs ? o.periods.find((p) => p.key === lc.vs && p.key !== pa.key) || null : null;
  return [pa, pb];
}

function lcRows(o) {
  const lc = state.lc;
  const sc = o.scopes[lc.scope];
  const [pa, pb] = lcPeriods(o);
  const cpuA = lcCpu(sc, pa);
  const cpuB = pb ? lcCpu(sc, pb) : null;
  const page = lc.view === 'page';
  const make = (label, sub, a, b, extra = {}) => ({ label, sub, a, b, ...extra });
  if (!page) {
    const rows = [make('All listed landing pages', 'Same numbers as the Platform wise tab', lcCalc(lcSumObj(sc.totals, pa), cpuA, false), pb ? lcCalc(lcSumObj(sc.totals, pb), cpuB, false) : null, { total: true })];
    for (const b of o.buckets) {
      rows.push(make(b.label, `${nf(0).format(b.pages)} pages`, lcCalc(lcSumObj(sc.buckets[b.key], pa), cpuA, false), pb ? lcCalc(lcSumObj(sc.buckets[b.key], pb), cpuB, false) : null));
    }
    return rows;
  }
  const q = lc.q.trim().toLowerCase();
  const rows = [];
  for (const pg of sc.pages) {
    const type = pg.type || 'Other';
    if (lc.type !== 'all' && type !== lc.type) continue;
    if (q && !pg.path.toLowerCase().includes(q)) continue;
    const a = lcCalc(lcSumPage(pg, pa), cpuA, true);
    if (!a || a.users < (Number(lc.min) || 0)) continue;
    rows.push(make(pg.path, type, a, pb ? lcCalc(lcSumPage(pg, pb), cpuB, true) : null));
  }
  const sort = lc.sort || { col: 'users', dir: -1 };
  rows.sort((x, y) => sort.dir * ((x.a[sort.col] ?? -Infinity) - (y.a[sort.col] ?? -Infinity)) || x.label.localeCompare(y.label));
  return rows;
}

function lcTable(o) {
  const lc = state.lc;
  const page = lc.view === 'page';
  const [pa, pb] = lcPeriods(o);
  const cols = LC_COLS(page);
  const all = lcRows(o);
  const rows = page ? all.slice(0, 200) : all;
  // the best bucket of each column (landing view): the highest rate or the lowest cost, among buckets with enough users
  const best = {};
  if (!page) {
    for (const col of cols) {
      if (col.key === 'users') continue;
      const cands = rows.filter((r) => !r.total && r.a && r.a.users >= 500 && r.a[col.key] != null);
      if (cands.length > 1) best[col.key] = cands.reduce((m, r) => ((col.good === 'low' ? r.a[col.key] < m.a[col.key] : r.a[col.key] > m.a[col.key]) ? r : m)).label;
    }
  }
  const delta = (col, r) => {
    if (!pb || !r.a || !r.b) return '';
    const ca = col.key === 'users' ? r.a.users / pa.days : r.a[col.key];
    const cb = col.key === 'users' ? r.b.users / pb.days : r.b[col.key];
    const ch = change(ca, cb, { pp: col.kind === 'pct', good: col.key === 'users' ? null : col.good });
    return `<span class="lc-d ${ch.cls}">${ch.text}</span>`;
  };
  const groups = LC_GROUPS(page);
  const span = (g) => cols.filter((c) => c.g === g).length;
  const arrow = (key) => (page && (lc.sort || { col: 'users' }).col === key ? `<span class="arrow">${(lc.sort || { dir: -1 }).dir < 0 ? '▼' : '▲'}</span>` : '');
  const head1 = `<tr><th class="pin" rowspan="2">${page ? `Page path &amp; screen class (${all.length > 200 ? '200 of ' : ''}${all.length})` : 'Landing page'}</th>${page ? '<th rowspan="2" class="lc-type">Type</th>' : ''}${['v', 'j', 'c'].map((g) => `<th colspan="${span(g)}" class="gstart mf-grp">${esc(groups[g])}</th>`).join('')}</tr>`;
  const head2 = `<tr>${cols.map((c, i) => `<th class="${i === 0 || c.g !== cols[i - 1].g ? 'gstart' : ''}" ${page ? `data-lcsort="${c.key}"` : ''}>${esc(c.label)}${arrow(c.key)}</th>`).join('')}</tr>`;
  const body = rows.map((r) => {
    const tds = cols.map((c, i) => {
      const v = r.a ? r.a[c.key] : null;
      const cls = [i === 0 || c.g !== cols[i - 1].g ? 'gstart' : '', best[c.key] === r.label ? 'lc-best' : ''].filter(Boolean).join(' ');
      return `<td class="${cls}">${lcFmt(v, c)}${delta(c, r)}</td>`;
    }).join('');
    const label = `<td class="pin" title="${esc(r.label)}">${esc(r.label)}${page ? '' : `<span class="cw-type">${esc(r.sub)}</span>`}</td>`;
    return `<tr class="${r.total ? 'cw-total' : ''}">${label}${page ? `<td class="lc-type">${esc(r.sub)}</td>` : ''}${tds}</tr>`;
  }).join('') || `<tr><td class="pin" colspan="${cols.length + 2}">No page matches. Lower the minimum users or clear the search.</td></tr>`;
  return `<table class="mf cw cw-cmp cw-lc"><thead>${head1}${head2}</thead><tbody>${body}</tbody></table>`;
}

// ---------- QA Digital Leads tab ----------
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (d) => `${DOW[new Date(d + 'T00:00:00Z').getUTCDay()]}, ${+d.slice(8)} ${MON[+d.slice(5, 7) - 1]}`;
const addD = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const chg = (cur, base) => {
  if (cur == null || !base) return '<span class="muted">—</span>';
  const p = (cur / base - 1) * 100;
  return `<span class="${p > 0.5 ? 'up' : p < -0.5 ? 'down' : ''}">${p > 0 ? '+' : ''}${nf(1).format(p)}%</span>`;
};

function leadsView() {
  const o = state.leads;
  if (!o) return '<p class="muted">Loading…</p>';
  if (o.status !== 'live') return `<div class="card notice ${o.status === 'error' ? 'error-text' : ''}">${esc(o.message)}</div>`;
  const by = Object.fromEntries(o.days.map((r) => [r.d, r.leads]));
  const y = o.yesterday;
  const cl = o.category?.label || 'Mattress';
  const flag = o.category?.flag || 'Mattress';
  const dayBefore = by[addD(y.date, -1)] ?? 0;
  const lastWeek = by[addD(y.date, -7)] ?? 0;
  const month = y.date.slice(0, 7);
  const monthDays = +y.date.slice(8);
  const mtd = o.days.filter((r) => r.d.startsWith(month)).reduce((s, r) => s + r.leads, 0);
  const prevMonth = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 2, 1)).toISOString().slice(0, 7);
  const prevSame = o.days.filter((r) => r.d.startsWith(prevMonth) && +r.d.slice(8) <= monthDays).reduce((s, r) => s + r.leads, 0);
  const last7 = Array.from({ length: 7 }, (_, i) => by[addD(y.date, -i)] ?? 0).reduce((s, v) => s + v, 0);
  const prev7 = Array.from({ length: 7 }, (_, i) => by[addD(y.date, -7 - i)] ?? 0).reduce((s, v) => s + v, 0);
  const card = (label, big, sub) => `<div class="card lq-card"><div class="lq-l">${label}</div><div class="lq-n">${big}</div><div class="lq-s">${sub}</div></div>`;
  const cards = [
    card(`Yesterday · ${esc(dayLabel(y.date))}`, nf(0).format(y.leads), `${chg(y.leads, dayBefore)} vs the day before (${nf(0).format(dayBefore)})<br>${chg(y.leads, lastWeek)} vs the same weekday last week (${nf(0).format(lastWeek)})`),
    card(`${esc(MON[+month.slice(5, 7) - 1])} so far (1–${monthDays})`, nf(0).format(mtd), `${nf(0).format(mtd / monthDays)} a day<br>${chg(mtd, prevSame)} vs 1–${monthDays} ${esc(MON[+prevMonth.slice(5, 7) - 1])} (${nf(0).format(prevSame)})`),
    card('Last 7 days', nf(0).format(last7), `${nf(0).format(last7 / 7)} a day<br>${chg(last7, prev7)} vs the 7 days before (${nf(0).format(prev7)})`),
  ].join('');
  const small = (rows, head) => `<table class="mf lq-t"><thead><tr><th class="pin">${head}</th><th>Leads</th><th>Share</th></tr></thead><tbody>${
    rows.length ? rows.map((r) => `<tr><td class="pin">${esc(r.name)}</td><td>${nf(0).format(r.leads)}</td><td>${y.leads ? nf(1).format((r.leads / y.leads) * 100) + '%' : '—'}</td></tr>`).join('') : '<tr><td class="pin muted" colspan="3">No leads</td></tr>'
  }</tbody></table>`;
  // months: finished months in full; the running month to date and projected to the full month
  const months = {};
  for (const r of o.days) months[r.d.slice(0, 7)] = (months[r.d.slice(0, 7)] || 0) + r.leads;
  const dim = (m) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
  const mrows = Object.keys(months).sort().reverse().map((m) => {
    const running = m === month && monthDays < dim(m);
    const days = running ? monthDays : dim(m);
    return `<tr><td class="pin">${esc(MON[+m.slice(5, 7) - 1])} ${m.slice(0, 4)}${running ? ` <span class="muted">(1–${days})</span>` : ''}</td><td>${nf(0).format(months[m])}</td><td>${nf(0).format(months[m] / days)}</td><td>${running ? nf(0).format((months[m] / days) * dim(m)) : '—'}</td></tr>`;
  }).join('');
  const drows = o.days.slice(-31).reverse().map((r) => `<tr><td class="pin">${esc(dayLabel(r.d))}</td><td>${nf(0).format(r.leads)}</td><td>${chg(r.leads, by[addD(r.d, -7)])}</td></tr>`).join('');
  return `<section class="block"><h2>QA Digital Leads<span class="sub">${esc(cl.toLowerCase())} · lead type digital · Quality A · BigQuery · data to ${esc(o.asOf)}</span></h2>
    <p class="muted" style="margin:0">Leads created each day with lead type <b>digital</b>, quality <b>Quality A</b> and the <b>${esc(flag)}</b> product flag set, counted once per phone number.</p></section>
    <section class="block lq-cards">${cards}</section>
    <section class="block"><h2>Yesterday<span class="sub">${esc(dayLabel(y.date))}</span></h2>
      <div class="lq-two"><div class="card table-card">${small(y.byCity, 'City')}</div><div class="card table-card">${small(y.bySource, 'Lead source')}</div></div></section>
    <section class="block lq-two">
      <div><h2>By month</h2><div class="card table-card"><table class="mf lq-t"><thead><tr><th class="pin">Month</th><th>Leads</th><th>Per day</th><th>Projected</th></tr></thead><tbody>${mrows}</tbody></table></div></div>
      <div><h2>Last 31 days</h2><div class="card table-card"><table class="mf lq-t"><thead><tr><th class="pin">Day</th><th>Leads</th><th>vs same weekday last week</th></tr></thead><tbody>${drows}</tbody></table></div></div>
    </section>
    <section class="block"><h2>Definitions and care</h2><div class="card"><ul class="basis">
      <li>Source: BigQuery <code>view_reports.lead_base</code>, one row per lead. Filters: <code>lead_type = digital</code>, <code>quality = Quality A</code>, <code>${esc(flag)} = 1</code> (the product flag; a lead interested in two products counts in both categories). Leads are counted on the day they were <b>created</b>, once per phone number.</li>
      <li>Yesterday there were ${nf(0).format(y.allQa)} Quality A digital leads in all; ${nf(0).format(y.leads)} are ${esc(cl.toLowerCase())}. ${nf(0).format(y.noCategory)} have none of the product flags (Mattress, Chair, Sofa, Elite Sofa, Desk, Massager) set.</li>
      <li>The Funnel tab shows the same leads as a row for each period (the running month projected like the other rows) and Total Spends ÷ leads as the cost per lead. That cost is all Google and Meta ${esc(cl.toLowerCase())} spend over all ${esc(cl.toLowerCase())} QA digital leads, whichever channel the lead came from.</li>
      <li>This tab changes only when someone presses Refresh.</li>
    </ul></div></section>`;
}

function landView() {
  const o = state.land;
  if (!o) return '<p class="muted">Loading…</p>';
  if (o.status !== 'live') return `<div class="card notice ${o.status === 'error' ? 'error-text' : ''}">${esc(o.message)}</div>`;
  const lc = state.lc;
  const page = lc.view === 'page';
  const seg = (name, opts, cur) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button data-lc="${name}" data-v="${esc(v)}" class="${cur === v ? 'on' : ''}" aria-pressed="${cur === v}">${esc(l)}</button>`).join('')}</div>`;
  const [pa, pb] = lcPeriods(o);
  const opt = (p, cur) => `<option value="${esc(p.key)}" ${p.key === cur ? 'selected' : ''}>${esc(p.label)} (${esc(p.range)})</option>`;
  const types = ['PDP', 'Collection', 'Mattress', 'Homepage', 'Other'];
  const pageControls = page
    ? `<span><span class="lbl">Page type</span><select id="lcType" aria-label="Page type"><option value="all">All pages</option>${types.map((t) => `<option value="${t}" ${lc.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select></span>
       <span><span class="lbl">Min users</span><input id="lcMin" type="number" min="0" step="50" value="${esc(lc.min)}" style="width:90px" aria-label="Minimum users in the period"></span>
       <input type="search" id="lcSearch" placeholder="Search a page path…" value="${esc(lc.q)}" aria-label="Search page paths">`
    : '';
  return `<section class="block"><h2>Landing page journey<span class="sub">paid visitors (Google Ads + Meta) who landed on a listed mattress page · GA4 · data to ${esc(o.asOf)}</span></h2>
    <p class="muted" style="margin:0">${page
      ? 'Each row is a page these visitors viewed (GA4 “page path and screen class”). It shows how many users viewed it, how long they stayed and how many did each action <b>on that page</b>.'
      : 'Each row is the kind of page visitors landed on. It shows what the visitors who landed there did next: how long they stayed, whether they reached a product page and how many added to cart, started checkout, clicked store visit, opened the video pop-in or asked for a call back.'}</p></section>
    <section class="block cw-controls">
      <span><span class="lbl">Platform</span>${seg('scope', [['total', 'Google + Meta'], ['google', 'Google'], ['meta', 'Meta']], lc.scope)}</span>
      <span><span class="lbl">Look at</span>${seg('view', [['landing', 'Landing page'], ['page', 'Page path & screen class']], lc.view)}</span>
      <span><span class="lbl">Period</span><select id="lcA" aria-label="Period">${o.periods.map((p) => opt(p, pa.key)).join('')}</select></span>
      <span><span class="lbl">Compare with</span><select id="lcB" aria-label="Compare with"><option value="">No comparison</option>${o.periods.filter((p) => p.key !== pa.key).map((p) => opt(p, pb ? pb.key : '')).join('')}</select></span>
      ${pageControls}
    </section>
    <section class="block"><div class="card table-card cw-scroll" id="lcTable">${lcTable(o)}</div>
      <p class="muted mobile-only">Swipe the table sideways for the other metrics →</p></section>
    <section class="block"><h2>Definitions and care</h2><div class="card"><ul class="basis">
      <li><b>Who is counted</b>: users who came through ${lc.scope === 'google' ? 'Google Ads “Mat” campaigns' : lc.scope === 'meta' ? 'Meta paid campaigns' : 'Google Ads “Mat” campaigns or Meta paid campaigns'} and landed on one of the ${nf(0).format(o.buckets.reduce((s, b) => s + b.pages, 0))} pages in the Excel list. The first row is the same as the ${lc.scope === 'total' ? 'Total' : lc.scope === 'google' ? 'Google' : 'Meta'} row of the Platform wise tab. A person who landed on two kinds of page in the period is counted in both rows, so the rows can add up to a little more than the first row; months are added up, so a person active in two months counts twice.</li>
      ${page
        ? `<li><b>Page path &amp; screen class</b> (GA4 dimension) lists the pages these visitors viewed in any of their sessions, not only the page they landed on. <b>Users viewing</b> = users who viewed the page; the action columns = users who did the action <b>on that page</b> (an add to cart on a PDP counts for the PDP, not for the page they landed on). <b>Avg Time on Page</b> = GA4 engagement time on the page ÷ users viewing it. Pages with fewer than 20 users in a month are left out of that month, and only the 150 busiest pages of each platform are kept.</li>`
        : `<li><b>Journey columns</b> = users of that landing bucket who did the action anywhere on the site, ÷ users who landed there. <b>Reached PDP</b> = viewed one of the ${nf(0).format((o.buckets.find((b) => b.key === 'PDP') || {}).pages || 0)} product pages. <b>Avg Session Duration</b> = engagement time ÷ sessions that started on that kind of page. The best row of each column (among rows with at least 500 users) is shaded green.`}</li>
      <li><b>Costs</b>: ad spend cannot be split by landing page or by page, so each visitor is taken to cost the platform's average (spend ÷ distinct users). <b>Cost per action</b> = that average cost ÷ the share of the row's users who did the action. For the first row this is exactly spend ÷ actions, as in the Platform wise tab. Read it as “what the action would cost if every visitor cost the same”: it ranks rows by how well they turn visitors into actions, it is not extra spend. Spend is for all Mat campaigns (the “without Display and Demand Gen clicks” switch does not apply here).</li>
      <li><b>Comparison</b>: the small line under a number is the change against the chosen period: percentage points for rates, percent for costs and time, and percent change of users per day for Users. Costs and rates are green when they improve.</li>
      <li>Numbers for the running month are to date. This tab changes only when someone presses Refresh (it is the heaviest GA4 pull, and GA4 limits how much can be read in a day).</li>
    </ul></div></section>`;
}

function bindLanding() {
  if (!state.land || state.land.status !== 'live') return;
  const lc = state.lc;
  const save = () => { try { localStorage.setItem('mf-lc1', JSON.stringify({ ...lc, q: '' })); } catch { /* private mode */ } };
  document.querySelectorAll('[data-lc]').forEach((b) => b.addEventListener('click', () => { lc[b.dataset.lc] = b.dataset.v; lc.sort = null; save(); render(); }));
  for (const [id, key] of [['lcA', 'period'], ['lcB', 'vs'], ['lcType', 'type']]) {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', () => { lc[key] = el.value; save(); render(); });
  }
  const min = document.getElementById('lcMin');
  if (min) min.addEventListener('input', () => { lc.min = min.value; save(); refreshLanding(); });
  const search = document.getElementById('lcSearch');
  if (search) search.addEventListener('input', () => { lc.q = search.value; refreshLanding(); });
  bindLandingSort();
}

function bindLandingSort() {
  document.querySelectorAll('[data-lcsort]').forEach((th) => th.addEventListener('click', () => {
    const lc = state.lc;
    const col = th.dataset.lcsort;
    const cur = lc.sort || { col: 'users', dir: -1 };
    lc.sort = { col, dir: cur.col === col ? -cur.dir : -1 };
    refreshLanding();
  }));
}

// Only the table is redrawn (so typing keeps its focus)
function refreshLanding() {
  $('#lcTable').innerHTML = lcTable(state.land);
  bindLandingSort();
}

function render() {
  try {
    const camp = state.tab === 'campaigns';
    const plat = state.tab === 'platforms';
    const land = state.tab === 'landing';
    const lead = state.tab === 'leads';
    const o = state[TAB_DATA[state.tab].key];
    $('#status').innerHTML = statusChip(o) + warmNote(o) + ga4Note(o);
    $('#updated').textContent = o?.generatedAt ? 'Updated ' + new Date(o.generatedAt).toLocaleTimeString('en-IN') : '';
    $('#app').innerHTML = camp ? campView() : plat ? platView() : land ? landView() : lead ? leadsView() : view();
    if (camp) bindCampaigns();
    else if (plat) bindPlatforms();
    else if (land) bindLanding();
    else if (lead) { /* nothing to bind: the leads tab has no controls */ }
    else bind();
  } catch (err) {
    console.error(err);
    $('#app').innerHTML = `<p class="error-text">Could not display the table: ${esc(err.message)}.</p>`;
  }
}

// ---------- category drop-down ----------
// Switching category clears every tab's data (each category has its own saved numbers) and loads the open tab again
function applyCategory() {
  if (!isMat() && state.tab === 'landing') state.tab = 'funnel'; // the landing page journey exists for Mattress only
  document.title = `${catLabel()} Funnel`;
  document.body.classList.toggle('cat-other', !isMat());
  document.querySelector('#tabs [data-tab="landing"]').hidden = !isMat();
  try { localStorage.setItem('mf-cat', state.cat); } catch { /* private mode */ }
  const u = new URL(location.href);
  if (isMat()) u.searchParams.delete('cat');
  else u.searchParams.set('cat', state.cat);
  history.replaceState(null, '', u.pathname + u.search + u.hash);
}

async function initCategories() {
  try {
    const res = await apiFetch('/api/categories');
    const body = res.ok ? await res.json() : null;
    if (body?.categories?.length) state.cats = body.categories;
  } catch { /* the page still works with Mattress alone */ }
  if (!state.cats.some((c) => c.key === state.cat)) state.cat = 'mattress';
  const sel = $('#cat');
  sel.innerHTML = state.cats.map((c) => `<option value="${esc(c.key)}">${esc(c.label)} Funnel</option>`).join('');
  sel.value = state.cat;
  sel.addEventListener('change', () => {
    if (sel.value === state.cat) return;
    state.cat = sel.value;
    clearTimeout(pollTimer);
    for (const v of Object.values(TAB_DATA)) state[v.key] = null;
    applyCategory();
    showTab(state.tab);
  });
  applyCategory();
}

$('#refresh').addEventListener('click', () => load({ refresh: true }));
document.querySelectorAll('#tabs .tab').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
// The Sign out link only works on the hosted site
if (location.protocol === 'https:') $('#signout').hidden = false;
initCategories().then(() => showTab(state.tab));
