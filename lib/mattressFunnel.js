import { config, missing, googleLoginVars } from './config.js';
import { gaql } from './googleAds.js';
import { ga4Run, ga4Saved, Ga4Partial, keepPartial } from './ga4.js';
import { fetchMattressMetaCached } from './meta.js';
import { num, addDays, shiftMonth, todayIst } from './util.js';
import { loadScope, tagOf } from './categories.js';

// The Mattress Funnel tab: one table for the whole mattress funnel, from ad spend to what visitors do on the site.
//   Google: campaigns whose name contains "Mat" (data/mattressFunnel.json), every enabled account under the manager account.
//   Meta:   ad sets of campaigns that do NOT have chair, desk, sofa, access, acess, foot, elite or growth in the campaign
//           name, and not chair, desk or sofa in the ad set name.
//   GA4:    only visitors whose landing page is one of the pages in data/mattressPages.json (the owner's Excel). A
//           "user" is counted once per month (GA4's own distinct-user count, not a sum of daily users).
//     Total Users      = users who landed on a listed page
//     PDP Users        = of those, users who also viewed one of the listed PDP (product) pages
//     Google / Meta    = of those, users whose session source was Google Ads (google / cpc) or Meta paid
//     ATC ... Callback = of those, users who fired the event (events are named in the settings file)
// Grouped blocks (AMJ, JAS) show the monthly AVERAGE of their months. The current month is projected to the full month
// by scaling the days so far (a straight run rate; rates and costs per unit do not change by projecting).

export const mattressFunnelMissing = () =>
  missing({
    ...googleLoginVars(),
    GOOGLE_ADS_DEVELOPER_TOKEN: config.googleAds.developerToken,
    'GOOGLE_ADS_LOGIN_CUSTOMER_ID or GOOGLE_ADS_CUSTOMER_ID': config.googleAds.loginCustomerId || config.googleAds.customerId,
    GA4_PROPERTY_ID: config.ga4.propertyId,
    META_ACCESS_TOKEN: config.meta.token,
  });

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthName = (m) => MONTHS[+m.slice(5, 7) - 1];
export const daysInMonth = (m) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
export const monthEnd = (m) => `${m}-${String(daysInMonth(m)).padStart(2, '0')}`;
export const plain = (s) => String(s).replace(/[^A-Za-z0-9 _-]/g, '');
export const monthsBetween = (a, b) => {
  const out = [];
  for (let m = a; m <= b; m = shiftMonth(m, 1)) out.push(m);
  return out;
};

// GA4 figures come in two versions: the plain one (all Mat campaigns) and one ending in X (the narrow view)
const GA_KEYS = ['users', 'pdp', 'gUsers', 'mUsers', 'atc', 'checkout', 'storeVisit', 'video', 'callback'];
const RAW = ['qaLeads', 'gSpend', 'gClicks', 'gSpendX', 'gClicksX', 'mSpend', 'mImpr', 'mLinkClicks', 'mLpv', ...GA_KEYS, ...GA_KEYS.map((k) => k + 'X')];
const blank = () => Object.fromEntries(RAW.map((k) => [k, 0]));

// Display campaigns, and Demand Gen campaigns with a listed word (such as "clicks") in the name
export function isExcludedGoogle(campaign, cfg) {
  const type = String(campaign.advertisingChannelType || '').toUpperCase();
  const name = String(campaign.name || '').toLowerCase();
  const { channelTypes = [], demandGenNameContains = [] } = cfg.google.narrowExcludes || {};
  if (channelTypes.includes(type)) return true;
  return type === 'DEMAND_GEN' && demandGenNameContains.some((w) => name.includes(w.toLowerCase()));
}

// ---- Google Ads: cost and clicks by month for the "Mat" campaigns, all enabled accounts under the MCC
export async function googleAccountIds() {
  const { loginCustomerId, customerId, searchCustomerId } = config.googleAds;
  let accounts = [];
  if (loginCustomerId) {
    const rows = await gaql(`SELECT customer_client.id FROM customer_client WHERE customer_client.manager = FALSE AND customer_client.status = 'ENABLED'`, loginCustomerId);
    accounts = rows.map((r) => String(r.customerClient.id));
  }
  if (!accounts.length) accounts = [...new Set([customerId, searchCustomerId].filter(Boolean))];
  return accounts;
}

async function googleMonthly({ since, until }, cfg) {
  const accounts = await googleAccountIds();
  const word = (cfg.google.ignoreCase ? '(?i)' : '') + '.*' + plain(cfg.google.nameContains) + '.*';
  const perAccount = await Promise.all(
    accounts.map((id) =>
      gaql(
        `SELECT segments.month, campaign.name, campaign.advertising_channel_type, metrics.cost_micros, metrics.clicks FROM campaign
         WHERE segments.date BETWEEN '${since}' AND '${until}' AND campaign.name REGEXP_MATCH '${word}' AND metrics.cost_micros > 0`,
        id,
      ),
    ),
  );
  const out = {};
  const names = new Set();
  const excluded = new Set();
  for (const r of perAccount.flat()) {
    const m = r.segments.month.slice(0, 7);
    const x = (out[m] ||= { gSpend: 0, gClicks: 0, gSpendX: 0, gClicksX: 0 });
    const cost = num(r.metrics.costMicros) / 1e6;
    const clicks = num(r.metrics.clicks);
    x.gSpend += cost;
    x.gClicks += clicks;
    // The "narrow" view leaves out the campaign types / names listed under google.narrowExcludes in the settings
    if (isExcludedGoogle(r.campaign, cfg)) excluded.add(r.campaign.name);
    else {
      x.gSpendX += cost;
      x.gClicksX += clicks;
    }
    names.add(r.campaign.name);
  }
  return { byMonth: out, campaigns: names.size, excluded: [...excluded] };
}

// ---- Meta: one request per month (Meta can refuse a big ad-set request over many months)
async function metaMonthly(months, { since, until }, cfg, memo) {
  const names = new Set();
  const keys = new Set(); // campaign names and ids, for matching GA4's session campaign
  const out = {};
  await Promise.all(
    months.map(async (m) => {
      const a = m === since.slice(0, 7) ? since : `${m}-01`;
      const b = m === until.slice(0, 7) ? until : monthEnd(m);
      const r = await fetchMattressMetaCached({ since: a, until: b, campaignIncludes: cfg.meta.campaignIncludes, campaignExcludes: cfg.meta.campaignExcludes, adsetExcludes: cfg.meta.adsetExcludes }, memo);
      out[m] = { mSpend: r.spend, mImpr: r.impressions, mLinkClicks: r.linkClicks, mLpv: r.landingPageViews };
      r.campaigns.forEach((n) => names.add(n));
      for (const c of r.byCampaign || []) [c.name, c.id].filter(Boolean).forEach((k) => keys.add(k));
    }),
  );
  return { byMonth: out, campaigns: names.size, keys: [...keys] };
}

// ---- GA4: users per month who landed on a listed page (see the header for each definition)
export const inList = (fieldName, values) => ({ filter: { fieldName, inListFilter: { values } } });
// and / or leave out missing parts (null), and a single part stays as it is
const group = (key) => (...parts) => {
  const expressions = parts.filter(Boolean);
  return expressions.length === 1 ? expressions[0] : { [key]: { expressions } };
};
export const and = group('andGroup');
export const or = group('orGroup');
export const strFilter = (fieldName, matchType, value, caseSensitive = true) => ({ filter: { fieldName, stringFilter: { matchType, value, caseSensitive } } });

// The GA4 building blocks of one category's scope. Mattress: visitors whose landing page is one of the listed pages
// (land), PDP = the listed PDP pages. Any other category has no page list: its visitors are the sessions of that
// category's campaigns (Google and Meta alike by the word in the session campaign name; GA4 records the ad's UTM
// campaign, which can differ from Meta's own campaign name, and now and then only Meta's numeric id, so the ids found
// in the Meta data, metaIds, are matched too), and a PDP is a /products/ page whose URL carries one of the category's words.
export function scopeFilters(cfg, pages, metaIds = []) {
  const cat = cfg.category;
  const googleVisit = and(inList('sessionSource', cfg.ga4.googleSources), inList('sessionMedium', cfg.ga4.googleMediums));
  const matName = strFilter('sessionCampaignName', 'CONTAINS', cfg.google.nameContains, !cfg.google.ignoreCase);
  const metaVisit = and(
    inList('sessionSource', cfg.ga4.metaSources),
    inList('sessionMedium', cfg.ga4.metaMediums),
    cat ? or(strFilter('sessionCampaignName', 'CONTAINS', cfg.google.nameContains, false), metaIds.length ? inList('sessionCampaignName', metaIds) : null) : null,
    cat ? not(strFilter('sessionCampaignName', 'CONTAINS', 'growth', false)) : null,
  );
  const all = Object.keys(pages || {});
  return {
    cat,
    googleVisit,
    matName,
    metaVisit,
    land: cat ? null : inList('landingPage', all),
    pdp: cat
      ? and(strFilter('pagePath', 'BEGINS_WITH', '/products/'), or(...cat.pdpContains.map((w) => strFilter('pagePath', 'CONTAINS', w, false))))
      : inList('pagePath', all.filter((p) => pages[p] === 'PDP')),
  };
}
export const ym = (v) => `${v.slice(0, 4)}-${v.slice(4, 6)}`;

// Google traffic in the GA4 numbers is tied to the Google campaigns in the view: a visit from Google Ads (google / cpc)
// counts only when its campaign name (GA4's session campaign, which is the Google Ads campaign name) contains the Mat
// word, and in the narrow view also not one of the excluded Display / Demand Gen "clicks" campaigns. Visits from
// anywhere else (Meta, organic, direct ...) are not touched.
const stringIn = (fieldName, values) => ({ filter: { fieldName, inListFilter: { values } } });
export const not = (expression) => ({ notExpression: expression });

async function ga4Monthly({ since, until }, cfg, pages, excludedNames, metaIds, memo) {
  const { cat, googleVisit, matName, metaVisit, land, pdp } = scopeFilters(cfg, pages, metaIds);
  const eventNames = [...new Set(Object.values(cfg.ga4.events).flat())];
  const notMatGoogle = and(googleVisit, not(matName)); // Google Ads visits from campaigns that are not Mat campaigns
  const run = (filter, extraDims = []) =>
    ga4Saved(memo, {
      dateRanges: [{ startDate: since, endDate: until }],
      dimensions: [{ name: 'yearMonth' }, ...extraDims.map((name) => ({ name }))],
      metrics: [{ name: 'totalUsers' }],
      dimensionFilter: filter,
      limit: 10000,
    });
  const out = {};
  // A category other than Mattress has no "narrow" view (that view is about the Mattress Display / Demand Gen "clicks" campaigns)
  for (const narrow of cat ? [false] : [false, true]) {
    const sfx = narrow ? 'X' : '';
    const dropGoogle = narrow && excludedNames.length ? not(or(notMatGoogle, and(googleVisit, stringIn('sessionCampaignName', excludedNames)))) : not(notMatGoogle);
    const gScope = and(googleVisit, matName, ...(narrow && excludedNames.length ? [not(stringIn('sessionCampaignName', excludedNames))] : []));
    // Mattress: everything that landed on a listed page (except Google Ads visits from other campaigns). A category: its Google and Meta campaign visits.
    const base = cat ? or(gScope, metaVisit) : and(land, dropGoogle);
    const [total, pdpUsers, google, meta, events] = await Promise.all([
      run(base),
      run(and(base, pdp, inList('eventName', ['page_view']))),
      run(and(land, gScope)),
      run(and(land, metaVisit)),
      run(and(base, inList('eventName', eventNames)), ['eventName']),
    ]);
    const put = (res, key) => {
      for (const r of res.rows || []) (out[ym(r.dimensionValues[0].value)] ||= {})[key + sfx] = num(r.metricValues[0].value);
    };
    put(total, 'users');
    put(pdpUsers, 'pdp');
    put(google, 'gUsers');
    put(meta, 'mUsers');
    // Users per event; a funnel step defined by several events adds them (a person doing both is counted twice)
    const perEvent = {};
    for (const r of events.rows || []) (perEvent[ym(r.dimensionValues[0].value)] ||= {})[r.dimensionValues[1].value] = num(r.metricValues[0].value);
    for (const [m, byEvent] of Object.entries(perEvent)) {
      for (const [step, names] of Object.entries(cfg.ga4.events)) (out[m] ||= {})[step + sfx] = names.reduce((sum, n) => sum + (byEvent[n] || 0), 0);
    }
  }
  return out;
}

// Everything for the months inside one date range: raw sums per month
async function pullRange(range, cfg, pages, memo) {
  const months = monthsBetween(range.since.slice(0, 7), range.until.slice(0, 7));
  // GA4 needs the Google campaign names first (the narrow view leaves some out)
  const [g, m] = await Promise.all([googleMonthly(range, cfg), metaMonthly(months, range, cfg, memo)]);
  let ga = {};
  let ga4Error = null;
  try {
    ga = await ga4Monthly(range, cfg, pages, g.excluded, m.keys, memo);
  } catch (err) {
    // the ad numbers are still good: only the GA4 numbers of these months are missing
    ga4Error = err.message;
    console.error('[ga4]', err.message);
  }
  const byMonth = {};
  for (const mo of months) byMonth[mo] = { ...blank(), ...(g.byMonth[mo] || {}), ...(m.byMonth[mo] || {}), ...(ga[mo] || {}) };
  return { byMonth, googleCampaigns: g.campaigns, metaCampaigns: m.campaigns, ga4Error, months };
}

// ---- Turning raw monthly sums into the periods shown
const scale = (raw, f) => Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v * f]));
const average = (list) => Object.fromEntries(RAW.map((k) => [k, list.reduce((s, r) => s + (r[k] || 0), 0) / list.length]));
const div = (a, b) => (b ? a / b : null);

// The rows of the table, from one period's raw sums (monthly figures)
function shape(r, narrow = false) {
  const gSpend = narrow ? r.gSpendX : r.gSpend;
  const gClicks = narrow ? r.gClicksX : r.gClicks;
  const ga = Object.fromEntries(GA_KEYS.map((k) => [k, r[narrow ? k + 'X' : k]]));
  return {
    totalSpend: gSpend + r.mSpend,
    googleSpend: gSpend,
    metaSpend: r.mSpend,
    googleClicks: gClicks,
    googleCpc: div(gSpend, gClicks),
    metaLinkClicks: r.mLinkClicks,
    metaLpv: r.mLpv,
    metaCpm: div(r.mSpend * 1000, r.mImpr),
    metaCtr: div(r.mLinkClicks * 100, r.mImpr),
    users: ga.users,
    pdpUsers: ga.pdp,
    googleUsers: ga.gUsers,
    metaUsers: ga.mUsers,
    atc: ga.atc,
    checkout: ga.checkout,
    storeVisit: ga.storeVisit,
    video: ga.video,
    callback: ga.callback,
    atcRate: div(ga.atc * 100, ga.users),
    storeVisitRate: div(ga.storeVisit * 100, ga.users),
    videoRate: div(ga.video * 100, ga.users),
    callbackRate: div(ga.callback * 100, ga.users),
    qaLeads: r.qaLeads,
    costPerQaLead: div(gSpend + r.mSpend, r.qaLeads),
  };
}

// memo(key, run) keeps a result that never changes (finished months) so it is fetched once, not on every refresh
// qaLeads (optional): { 'YYYY-MM': mattress Quality A digital leads } for the two lead rows (see lib/mattressLeads.js)
export async function fetchMattressFunnel({ memo = (key, run) => run(), qaLeads = null, cat = 'mattress' } = {}) {
  const { cfg, pages } = await loadScope(cat);
  const yesterday = addDays(todayIst(), -1);
  const currentMonth = yesterday.slice(0, 7); // the month of the last complete day
  const partial = yesterday < monthEnd(currentMonth);
  const daysSoFar = +yesterday.slice(8);
  const lastDone = partial ? shiftMonth(currentMonth, -1) : currentMonth; // last month that is finished

  const history = await keepPartial(
    memo(`mattress-funnel-v3|${cfg.start}|${lastDone}${tagOf(cfg)}`, async () => {
      const r = await pullRange({ since: `${cfg.start}-01`, until: monthEnd(lastDone) }, cfg, pages, memo);
      if (r.ga4Error) throw new Ga4Partial(r); // not saved: the next refresh reads GA4 again
      return r;
    }),
  );
  const current = partial ? await pullRange({ since: `${currentMonth}-01`, until: yesterday }, cfg, pages) : null;
  const raw = { ...history.byMonth, ...(current ? current.byMonth : {}) };
  // months whose GA4 numbers could not be read
  const ga4Missing = [...(history.ga4Error ? history.months : []), ...(current?.ga4Error ? current.months : [])];
  if (qaLeads) for (const m of Object.keys(raw)) raw[m] = { ...raw[m], qaLeads: qaLeads[m] || 0 };

  // periods: grouped blocks, then one column per month from monthlyFrom to the current month
  const periods = [];
  for (const g of cfg.grouped) {
    periods.push({ key: g.key, months: g.months, label: g.label, range: `${monthName(g.months[0])}–${monthName(g.months[g.months.length - 1])} ${g.months[0].slice(0, 4)}, monthly average`, partial: false, raw: average(g.months.map((m) => raw[m] || blank())) });
  }
  for (const m of monthsBetween(cfg.monthlyFrom, currentMonth)) {
    const isProjected = partial && m === currentMonth;
    periods.push({
      key: m,
      months: [m],
      label: isProjected ? `${monthName(m)} Projected` : monthName(m),
      range: isProjected ? `1–${daysSoFar} ${monthName(m)} scaled to ${daysInMonth(m)} days` : `${monthName(m)} ${m.slice(0, 4)}`,
      partial: isProjected,
      raw: isProjected ? scale(raw[m] || blank(), daysInMonth(m) / daysSoFar) : raw[m] || blank(),
      ...(isProjected ? { toDate: shape(raw[m] || blank()), toDateNarrow: shape(raw[m] || blank(), !cfg.category) } : {}),
    });
  }
  const outPeriods = periods.map(({ raw: r, ...p }) => ({ ...p, values: shape(r), valuesNarrow: cfg.category ? shape(r) : shape(r, true) }));
  // a period with a month whose GA4 numbers are missing shows a dash on every GA4 row
  const GA_OUT = ['users', 'pdpUsers', 'googleUsers', 'metaUsers', 'atc', 'checkout', 'storeVisit', 'video', 'callback', 'atcRate', 'storeVisitRate', 'videoRate', 'callbackRate'];
  for (const p of outPeriods) {
    if (!p.months.some((m) => ga4Missing.includes(m))) continue;
    for (const v of [p.values, p.valuesNarrow, p.toDate, p.toDateNarrow]) if (v) for (const k of GA_OUT) v[k] = null;
  }
  if (!qaLeads) {
    // no lead numbers (BigQuery not connected): the two lead rows show a dash
    const drop = (v) => v && Object.assign(v, { qaLeads: null, costPerQaLead: null });
    for (const p of outPeriods) [p.values, p.valuesNarrow, p.toDate, p.toDateNarrow].forEach(drop);
  }

  return {
    status: 'live',
    source: 'Google Ads, Meta Marketing API and GA4',
    generatedAt: new Date().toISOString(),
    asOf: yesterday,
    currentMonth,
    partial,
    ga4Error: history.ga4Error || current?.ga4Error || null,
    ga4Missing,
    periods: outPeriods,
    scope: {
      googleCampaigns: current?.googleCampaigns ?? history.googleCampaigns,
      metaCampaigns: current?.metaCampaigns ?? history.metaCampaigns,
      category: cfg.category ? { key: cfg.category.key, label: cfg.category.label, word: cfg.category.word, pdpContains: cfg.category.pdpContains } : null,
      pages: Object.keys(pages).length,
      pdpPages: Object.values(pages).filter((t) => t === 'PDP').length,
      events: cfg.ga4.events,
      googleName: cfg.google.nameContains,
      narrowExcludes: cfg.google.narrowExcludes || {},
      metaCampaignExcludes: cfg.meta.campaignExcludes,
      metaAdsetExcludes: cfg.meta.adsetExcludes,
    },
  };
}
