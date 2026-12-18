import { loadScope, tagOf } from './categories.js';
import { ga4Run } from './ga4.js';
import { num, addDays, shiftMonth, todayIst } from './util.js';
import { monthEnd, monthsBetween, inList, and, or, ym, not, scopeFilters, strFilter } from './mattressFunnel.js';
import { FIELDS } from './mattressCampaigns.js';

// The Platform wise tab: the same numbers as the Campaign wise tab, one row per platform.
//   Total (Google + Meta), Google, Google split by campaign type, and Meta.
//   Spend, clicks and landing page views are added up from the campaign rows (so they match that tab exactly).
//   GA4 numbers are counted again for each row (not added up from campaigns), so a person who came through two
//   campaigns of the same platform is counted once.
// The Google and Total rows also have a "narrow" version without the Display and Demand Gen "clicks" campaigns.

// Google campaign groups: the type, with the two excluded kinds split out
const GROUPS = [
  { key: 'g:search', label: 'Search', test: (c) => c.type === 'SEARCH' },
  { key: 'g:pmax', label: 'Performance Max', test: (c) => c.type === 'PERFORMANCE_MAX' },
  { key: 'g:dg', label: 'Demand Gen (other)', test: (c) => c.type === 'DEMAND_GEN' && !c.excluded },
  { key: 'g:dgclicks', label: 'Demand Gen “clicks”', test: (c) => c.type === 'DEMAND_GEN' && c.excluded, excluded: true },
  { key: 'g:display', label: 'Display', test: (c) => c.type === 'DISPLAY', excluded: true },
  { key: 'g:video', label: 'Video', test: (c) => c.type === 'VIDEO' },
  { key: 'g:shopping', label: 'Shopping', test: (c) => c.type === 'SHOPPING' },
  { key: 'g:other', label: 'Other / no spend in the period', test: (c) => !c.type },
];

// Meta funnel types, from the campaign name (any case): Bot = contains "bot"; Mid = contains "mid" and not "bot";
// Top = contains "top" and not "mid" or "bot". A campaign with "growth" in the name is never in these rows (Growth campaigns are
// also left out of the Meta numbers altogether).
const has = (name, word) => String(name || '').toLowerCase().includes(word);
const funnelOf = (name) => (has(name, 'growth') ? '' : has(name, 'bot') ? 'bot' : has(name, 'mid') ? 'mid' : has(name, 'top') ? 'top' : '');
export const META_GROUPS = [
  { key: 'm:top', label: 'Top funnel', test: (c) => funnelOf(c.name) === 'top' },
  { key: 'm:mid', label: 'Mid funnel', test: (c) => funnelOf(c.name) === 'mid' },
  { key: 'm:bot', label: 'Bottom funnel', test: (c) => funnelOf(c.name) === 'bot' },
];

// The same Top / Mid / Bottom rule as above, as a GA4 filter on the session campaign name
const nameHas = (w) => strFilter('sessionCampaignName', 'CONTAINS', w, false);
const GA_FUNNEL = { top: and(nameHas('top'), not(nameHas('mid')), not(nameHas('bot'))), mid: and(nameHas('mid'), not(nameHas('bot'))), bot: nameHas('bot') };

// Runs the jobs a few at a time (GA4 is happier that way)
async function inBatches(jobs, size = 4) {
  const out = [];
  for (let i = 0; i < jobs.length; i += size) out.push(...(await Promise.all(jobs.slice(i, i + size).map((j) => j()))));
  return out;
}

// GA4 numbers for one filter: { months: { 'YYYY-MM': { users, pdp, atc, ... } }, day: { users, pdp, ... } }
// With a day given, each request has a second date range for that day; GA4 then adds a "dateRange" dimension that tells them apart.
async function ga4Users({ since, until }, cfg, pages, filter, day) {
  const { land, pdp } = scopeFilters(cfg, pages);
  const eventNames = [...new Set(Object.values(cfg.ga4.events).flat())];
  const run = (f, extra = [], more = []) =>
    ga4Run({
      dateRanges: day ? [{ startDate: since, endDate: until }, { startDate: day, endDate: day }] : [{ startDate: since, endDate: until }],
      dimensions: [{ name: 'yearMonth' }, ...extra.map((name) => ({ name }))],
      metrics: [{ name: 'totalUsers' }, ...more.map((name) => ({ name }))],
      dimensionFilter: f,
      limit: 10000,
    });
  const [total, pdpUsers, events] = await Promise.all([
    run(and(land, filter), [], ['sessions', 'userEngagementDuration']),
    run(and(land, filter, pdp, inList('eventName', ['page_view']))),
    run(and(land, filter, inList('eventName', eventNames)), ['eventName']),
  ]);
  const months = {};
  const dayCell = {};
  const rowsOf = (json, fn) => {
    const at = (json.dimensionHeaders || []).findIndex((h) => h.name === 'dateRange');
    for (const r of json.rows || []) {
      // the dateRange dimension GA4 adds comes last
      const isDay = day && r.dimensionValues[at >= 0 ? at : r.dimensionValues.length - 1].value === 'date_range_1';
      fn(r, isDay ? dayCell : (months[ym(r.dimensionValues[0].value)] ||= {}));
    }
  };
  rowsOf(total, (r, c) => {
    c.users = num(r.metricValues[0].value);
    c.sessions = num(r.metricValues[1].value);
    c.engSec = num(r.metricValues[2].value);
  });
  rowsOf(pdpUsers, (r, c) => { c.pdp = num(r.metricValues[0].value); });
  rowsOf(events, (r, c) => {
    const name = r.dimensionValues[1].value;
    for (const [step, names] of Object.entries(cfg.ga4.events)) if (names.includes(name)) c[step] = (c[step] || 0) + num(r.metricValues[0].value);
  });
  return { months, day: dayCell };
}

// Which GA4 visits count as Google (Google Ads, "Mat" campaigns) and as Meta (paid); shared with the Landing page journey tab
// metaIds: for a category other than Mattress, the names and ids of its Meta campaigns (its Meta visits are those campaigns)
export function visitFilters(cfg, metaIds = []) {
  const f = scopeFilters(cfg, {}, metaIds);
  return { googleVisit: and(f.googleVisit, f.matName), meta: f.metaVisit };
}

// The filter of each row, built from the campaign names of the campaigns tab
function specs(cfg, campaigns) {
  const nameOrId = (cs) => cs.flatMap((c) => [c.name, c.id]).filter(Boolean);
  const metaCamps = campaigns.filter((c) => c.platform === 'Meta');
  const { googleVisit, meta } = visitFilters(cfg, cfg.category ? nameOrId(metaCamps) : []);
  const google = campaigns.filter((c) => c.platform === 'Google');
  const excludedNames = google.filter((c) => c.excluded).map((c) => c.name);
  const googleNarrow = excludedNames.length ? and(googleVisit, not(inList('sessionCampaignName', excludedNames))) : googleVisit;
  const list = [
    { key: 'total', filter: or(googleVisit, meta) },
    { key: 'google', filter: googleVisit },
    { key: 'meta', filter: meta },
  ];
  // the "narrow" rows (without Display and Demand Gen "clicks") exist for Mattress only
  if (!cfg.category) list.push({ key: 'total!n', filter: or(googleNarrow, meta) }, { key: 'google!n', filter: googleNarrow });
  const known = google.filter((c) => c.type).map((c) => c.name);
  for (const g of GROUPS) {
    const names = google.filter(g.test).map((c) => c.name);
    if (g.key === 'g:other') list.push({ key: g.key, filter: known.length ? and(googleVisit, not(inList('sessionCampaignName', known))) : googleVisit });
    else if (names.length) list.push({ key: g.key, filter: and(googleVisit, inList('sessionCampaignName', names)) });
  }
  // Meta funnel types: GA4's session campaign is the campaign name or, for some ads, its numeric id, so both are matched
  for (const g of META_GROUPS) {
    // A category's Meta visits are found by GA4's campaign name (the ad's UTM campaign), so its funnel types use the same naming rule there
    if (cfg.category) {
      if (metaCamps.some(g.test)) list.push({ key: g.key, filter: and(meta, GA_FUNNEL[g.key.slice(2)]) });
      continue;
    }
    const ids = nameOrId(metaCamps.filter(g.test));
    if (ids.length) list.push({ key: g.key, filter: and(meta, inList('sessionCampaignName', ids)) });
  }
  return list;
}

// memo (optional): each row's GA4 pull is saved on its own, so if GA4 stops answering part way (its hourly quota),
// the rows already done are kept and the next try carries on from there.
async function pullRange(range, cfg, pages, campaigns, day = null, memo = null) {
  const list = specs(cfg, campaigns);
  const results = await inBatches(list.map((s) => () => (memo ? memo(s.key, () => ga4Users(range, cfg, pages, s.filter, day)) : ga4Users(range, cfg, pages, s.filter, day))), 2);
  return Object.fromEntries(list.map((s, i) => [s.key, results[i]]));
}

// Two ranges never share a month, so merging is just putting the months side by side
const merge = (a, b) => ({ months: { ...(a?.months || {}), ...(b?.months || {}) }, day: b?.day || a?.day || {} });

const round = (v) => Math.round(v * 100) / 100;

// A row: the ad numbers added up from the campaign rows, the GA4 numbers from the row's own GA4 count
// Returns { months: { 'YYYY-MM': [numbers in FIELDS order] }, yday: [numbers] | null }
function buildRow(def, campaigns, ga) {
  const ads = {};
  const add = (t, v) => {
    t.spend = (t.spend || 0) + v[FIELDS.indexOf('spend')];
    t.clicks = (t.clicks || 0) + v[FIELDS.indexOf('clicks')];
    t.lpv = (t.lpv || 0) + v[FIELDS.indexOf('lpv')];
    t.impr = (t.impr || 0) + v[FIELDS.indexOf('impr')];
  };
  const adDay = {};
  for (const c of campaigns) {
    if (!def.pick(c)) continue;
    for (const [m, v] of Object.entries(c.months)) add((ads[m] ||= {}), v);
    if (c.yday) add(adDay, c.yday);
  }
  const nums = (v) => FIELDS.map((f) => round(v[f] || 0));
  const months = {};
  for (const m of new Set([...Object.keys(ads), ...Object.keys(ga?.months || {})])) {
    const n = nums({ ...(ads[m] || {}), ...(ga?.months?.[m] || {}) });
    if (n.some((x) => x)) months[m] = n;
  }
  const dayNums = nums({ ...adDay, ...(ga?.day || {}) });
  return { months, yday: dayNums.some((x) => x) ? dayNums : null };
}

export async function fetchMattressPlatforms({ campaigns, memo = (key, run) => run(), cat = 'mattress' }) {
  const { cfg, pages } = await loadScope(cat);
  const yesterday = addDays(todayIst(), -1);
  const currentMonth = yesterday.slice(0, 7);
  const partial = yesterday < monthEnd(currentMonth);
  const lastDone = partial ? shiftMonth(currentMonth, -1) : currentMonth;
  const camps = campaigns.campaigns;

  // If GA4 cannot be read (its hourly quota ...) the ad numbers are still shown, the GA4 numbers show a dash, and the GA4 rows
  // already read are kept (they are saved one by one), so the next try carries on from there.
  let ga4Error = null;
  const missing = new Set();
  const safely = async (months, run) => {
    try {
      return await run();
    } catch (err) {
      ga4Error = err.message;
      console.error('[ga4]', err.message);
      months.forEach((m) => missing.add(m));
      return {};
    }
  };
  const history = await safely(monthsBetween(cfg.start, lastDone), () => pullRange({ since: `${cfg.start}-01`, until: monthEnd(lastDone) }, cfg, pages, camps, null, (key, run) => memo(`mattress-platforms-v3|${cfg.start}|${lastDone}${tagOf(cfg)}|${key}`, run)));
  // the running month, with yesterday read in the same requests; when yesterday closed the month it is read on its own
  const current = await safely([currentMonth], () => (partial ? pullRange({ since: `${currentMonth}-01`, until: yesterday }, cfg, pages, camps, yesterday) : pullRange({ since: yesterday, until: yesterday }, cfg, pages, camps)));
  const keys = new Set([...Object.keys(history), ...Object.keys(current)]);
  const ga = Object.fromEntries([...keys].map((k) => {
    const cur = partial ? current[k] : { months: {}, day: current[k]?.months?.[currentMonth] || {} };
    return [k, merge(history[k], cur)];
  }));

  const rows = [];
  const add = (key, label, level, pick, extra = {}) => {
    const r = buildRow({ pick }, camps, ga[key]);
    rows.push({ key, label, level, ...extra, months: r.months, yday: r.yday });
  };
  const isGoogle = (c) => c.platform === 'Google';
  const keepNarrow = (c) => !c.excluded;
  const withNarrow = (key, label, level, pick, pickNarrow) => {
    add(key, label, level, pick);
    const n = cfg.category ? buildRow({ pick }, camps, ga[key]) : buildRow({ pick: pickNarrow }, camps, ga[key + '!n']);
    Object.assign(rows[rows.length - 1], { monthsNarrow: n.months, ydayNarrow: n.yday });
  };
  withNarrow('total', 'Total (Google + Meta)', 0, () => true, keepNarrow);
  withNarrow('google', 'Google', 0, isGoogle, (c) => isGoogle(c) && keepNarrow(c));
  for (const g of GROUPS) {
    const row = buildRow({ pick: (c) => isGoogle(c) && g.test(c) }, camps, ga[g.key]);
    if (Object.keys(row.months).length || row.yday) rows.push({ key: g.key, label: g.label, level: 1, excluded: !!g.excluded, months: row.months, yday: row.yday });
  }
  add('meta', 'Meta', 0, (c) => c.platform === 'Meta');
  for (const g of META_GROUPS) {
    const row = buildRow({ pick: (c) => c.platform === 'Meta' && g.test(c) }, camps, ga[g.key]);
    if (Object.keys(row.months).length || row.yday) rows.push({ key: g.key, label: g.label, level: 1, months: row.months, yday: row.yday });
  }

  return {
    status: 'live',
    source: campaigns.source,
    generatedAt: new Date().toISOString(),
    asOf: campaigns.asOf,
    ydayDate: campaigns.ydayDate,
    ga4Error: ga4Error || campaigns.ga4Error || null,
    ga4Missing: [...new Set([...(campaigns.ga4Missing || []), ...missing])],
    fields: campaigns.fields,
    periods: campaigns.periods,
    rows,
    scope: campaigns.scope,
  };
}
