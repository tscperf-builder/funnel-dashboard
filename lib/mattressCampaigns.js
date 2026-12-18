import { loadScope, tagOf } from './categories.js';
import { config } from './config.js';
import { gaql } from './googleAds.js';
import { ga4Run, ga4Saved, Ga4Partial, keepPartial } from './ga4.js';
import { fetchMattressMetaCached } from './meta.js';
import { num, addDays, shiftMonth, todayIst } from './util.js';
import { monthName, daysInMonth, monthEnd, monthsBetween, plain, isExcludedGoogle, googleAccountIds, inList, and, or, ym, scopeFilters } from './mattressFunnel.js';

// The Campaign wise tab: the same numbers as the funnel table, but one row per campaign.
//   Google: spend, clicks and impressions by campaign and month (campaigns with the Mat word, every enabled account).
//   Meta:   spend, link clicks, impressions and landing page views by campaign and month (the funnel's name rules).
//   GA4:    users on the listed mattress pages by campaign and month. GA4's session campaign is the ad campaign name
//           (Google) or the utm_campaign / campaign id (Meta), so a campaign's visits are matched by that name or id.
//           Meta visits that match no campaign in scope are kept together in one "not matched" row.
// Yesterday (the last full day) is pulled as well, for the "Yesterday" column.
// The server returns raw monthly figures; the page turns them into AMJ / JAS / Oct / Nov / Dec, per-day averages, rates and costs.

// The order of the numbers stored per campaign and month (impr = impressions, used for CPM and CTR; sessions and engSec = GA4 sessions and engagement seconds, used for the average session duration)
export const FIELDS = ['spend', 'clicks', 'lpv', 'users', 'pdp', 'atc', 'checkout', 'storeVisit', 'video', 'callback', 'impr', 'sessions', 'engSec'];

// ---- Google Ads: spend, clicks and impressions by campaign, by month and for one day
async function googleCampaigns({ since, until }, cfg, day) {
  const accounts = await googleAccountIds();
  const word = (cfg.google.ignoreCase ? '(?i)' : '') + '.*' + plain(cfg.google.nameContains) + '.*';
  const query = async (segment, dates) =>
    (
      await Promise.all(
        accounts.map((id) =>
          gaql(
            `SELECT ${segment}, campaign.name, campaign.advertising_channel_type, metrics.cost_micros, metrics.clicks, metrics.impressions FROM campaign
             WHERE ${dates} AND campaign.name REGEXP_MATCH '${word}' AND metrics.cost_micros > 0`,
            id,
          ),
        ),
      )
    ).flat();
  const [monthRows, dayRows] = await Promise.all([query('segments.month', `segments.date BETWEEN '${since}' AND '${until}'`), day ? query('segments.date', `segments.date = '${day}'`) : []]);
  const out = {};
  const dayOut = {};
  const add = (t, r) => {
    t.spend = (t.spend || 0) + num(r.metrics.costMicros) / 1e6;
    t.clicks = (t.clicks || 0) + num(r.metrics.clicks);
    t.impr = (t.impr || 0) + num(r.metrics.impressions);
  };
  for (const r of monthRows) {
    const c = (out[r.campaign.name] ||= { type: r.campaign.advertisingChannelType || '', excluded: isExcludedGoogle(r.campaign, cfg), months: {} });
    add((c.months[r.segments.month.slice(0, 7)] ||= {}), r);
  }
  for (const r of dayRows) add((dayOut[r.campaign.name] ||= { type: r.campaign.advertisingChannelType || '', excluded: isExcludedGoogle(r.campaign, cfg) }), r);
  return { months: out, day: dayOut };
}

// ---- Meta: one request per month (and one for the day), split by campaign
async function metaCampaigns(months, { since, until }, cfg, day, memo) {
  const out = {};
  const dayOut = {};
  const pull = (a, b) => fetchMattressMetaCached({ since: a, until: b, campaignIncludes: cfg.meta.campaignIncludes, campaignExcludes: cfg.meta.campaignExcludes, adsetExcludes: cfg.meta.adsetExcludes }, memo);
  const cellOf = (c) => ({ spend: c.spend, clicks: c.linkClicks, lpv: c.landingPageViews, impr: c.impressions });
  await Promise.all([
    ...months.map(async (mo) => {
      const r = await pull(mo === since.slice(0, 7) ? since : `${mo}-01`, mo === until.slice(0, 7) ? until : monthEnd(mo));
      for (const c of r.byCampaign) (out[c.id || c.name] ||= { id: c.id, name: c.name, months: {} }).months[mo] = cellOf(c);
    }),
    day
      ? pull(day, day).then((r) => {
          for (const c of r.byCampaign) dayOut[c.id || c.name] = { id: c.id, name: c.name, ...cellOf(c) };
        })
      : null,
  ]);
  return { months: out, day: dayOut };
}

// ---- GA4: users by campaign and month (all rows, in pages if there are many)
async function ga4Rows(body, memo) {
  return ga4Saved(memo, { rowsOf: body }, () => ga4RowsLive(body));
}
async function ga4RowsLive(body) {
  const rows = [];
  for (let offset = 0; ; offset += 100000) {
    const r = await ga4Run({ ...body, limit: 100000, offset });
    rows.push(...(r.rows || []));
    if (!(r.rows || []).length || rows.length >= (r.rowCount || 0)) return rows;
  }
}

// With a day given, every request has a second date range for that day; GA4 then adds a "date range" value at the end
// of each row, which tells the two apart.
async function ga4Campaigns({ since, until }, cfg, pages, day, metaIds, memo) {
  const { googleVisit, matName, metaVisit, land, pdp } = scopeFilters(cfg, pages, metaIds);
  const platforms = { google: and(googleVisit, matName), meta: metaVisit };
  const eventNames = [...new Set(Object.values(cfg.ga4.events).flat())];
  const dateRanges = day ? [{ startDate: since, endDate: until }, { startDate: day, endDate: day }] : [{ startDate: since, endDate: until }];
  const run = (filter, extra = []) =>
    ga4Rows(
      {
        dateRanges,
        dimensions: [{ name: 'yearMonth' }, { name: 'sessionCampaignName' }, ...extra.map((name) => ({ name }))],
        metrics: [{ name: 'totalUsers' }, { name: 'sessions' }, { name: 'userEngagementDuration' }],
        dimensionFilter: filter,
      },
      memo,
    );
  const out = { google: {}, meta: {} };
  const dayOut = { google: {}, meta: {} };
  await Promise.all(
    Object.entries(platforms).map(async ([platform, pf]) => {
      const [total, pdpUsers, events] = await Promise.all([
        run(and(land, pf)),
        run(and(land, pf, pdp, inList('eventName', ['page_view']))),
        run(and(land, pf, inList('eventName', eventNames)), ['eventName']),
      ]);
      const cell = (r) => {
        const name = r.dimensionValues[1].value;
        if (day && r.dimensionValues[r.dimensionValues.length - 1].value === 'date_range_1') return (dayOut[platform][name] ||= {});
        return (out[platform][name] ||= {})[ym(r.dimensionValues[0].value)] ||= {};
      };
      for (const r of total) {
        const t = cell(r);
        t.users = num(r.metricValues[0].value);
        t.sessions = num(r.metricValues[1].value);
        t.engSec = num(r.metricValues[2].value);
      }
      for (const r of pdpUsers) cell(r).pdp = num(r.metricValues[0].value);
      for (const r of events) {
        const c = cell(r);
        const name = r.dimensionValues[2].value;
        const v = num(r.metricValues[0].value);
        // A funnel step made of several events adds them (a person doing both is counted twice)
        for (const [step, names] of Object.entries(cfg.ga4.events)) if (names.includes(name)) c[step] = (c[step] || 0) + v;
      }
    }),
  );
  return { months: out, day: dayOut };
}

// Everything for the months inside one date range (and for one day inside it, when a day is given)
async function pullRange(range, cfg, pages, day = null, memo = null) {
  const months = monthsBetween(range.since.slice(0, 7), range.until.slice(0, 7));
  const [google, meta] = await Promise.all([googleCampaigns(range, cfg, day), metaCampaigns(months, range, cfg, day, memo)]);
  // A category other than Mattress finds its Meta visits in GA4 by the campaign names and ids that Meta just returned
  const metaIds = cfg.category ? [...new Set([...Object.values(meta.months), ...Object.values(meta.day)].flatMap((c) => [c.name, c.id]).filter(Boolean))] : [];
  let ga = { months: { google: {}, meta: {} }, day: { google: {}, meta: {} } };
  let ga4Error = null;
  try {
    ga = await ga4Campaigns(range, cfg, pages, day, metaIds, memo);
  } catch (err) {
    // the ad numbers are still good: only the GA4 numbers of these months are missing
    ga4Error = err.message;
    console.error('[ga4]', err.message);
  }
  return { google: google.months, meta: meta.months, ga: ga.months, day: day ? { google: google.day, meta: meta.day, ga: ga.day } : null, ga4Error, months };
}

// A pull of a single day (the day is the whole range): the same shape as the "day" part of a pull with a day given
function dayOfPull(p, month) {
  const pick = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v.months[month]).map(([k, v]) => [k, { ...v, ...v.months[month] }]));
  const gaPick = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v[month]).map(([k, v]) => [k, v[month]]));
  return { google: pick(p.google), meta: pick(p.meta), ga: { google: gaPick(p.ga.google), meta: gaPick(p.ga.meta) } };
}

// Two ranges never share a month, so merging is just putting the months side by side
function mergeMonths(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = out[k] ? { ...out[k], months: { ...out[k].months, ...v.months } } : v;
  return out;
}
function mergeGa(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = { ...(out[k] || {}), ...v };
  return out;
}
function mergeRanges(a, b) {
  if (!b) return a;
  return {
    google: mergeMonths(a.google, b.google),
    meta: mergeMonths(a.meta, b.meta),
    ga: { google: mergeGa(a.ga.google, b.ga.google), meta: mergeGa(a.ga.meta, b.ga.meta) },
  };
}

const round = (v) => Math.round(v * 100) / 100;

// A category's GA4 Meta names are the ads' UTM campaigns (e.g. ASC_Chair_Non_Mattress_Mid_Funnel_Core_NST_Open), not Meta's own
// campaign names (ASC_Chair_Mid_Funnel_Core_NST). A GA4 name is given to the Meta campaign whose name words all appear in it, in the
// same order; if several fit, the one with the most words.
const words = (name) => String(name).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const inOrder = (small, big) => {
  let i = 0;
  for (const w of big) if (w === small[i]) i++;
  return i === small.length;
};
function metaKeyByWords(gaName, campaigns) {
  const big = words(gaName);
  let best = null;
  for (const [key, c] of campaigns) {
    const small = words(c.name);
    if (small.length && inOrder(small, big) && (!best || small.length > best.n)) best = { key, n: small.length };
  }
  return best?.key;
}

// One campaign row: months -> numbers in FIELDS order, only for months where there is something to show.
// A "day" entry in either map becomes the row's yesterday numbers.
function row({ platform, name, type, excluded, id }, adMonths, gaMonths) {
  const months = {};
  for (const mo of new Set([...Object.keys(adMonths || {}), ...Object.keys(gaMonths || {})])) {
    const v = { ...(adMonths?.[mo] || {}), ...(gaMonths?.[mo] || {}) };
    const nums = FIELDS.map((f) => round(v[f] || 0));
    if (nums.some((x) => x)) months[mo] = nums;
  }
  const yday = months.day || null;
  delete months.day;
  return { id, platform, name, type, excluded: !!excluded, months, yday };
}

export async function fetchMattressCampaigns({ memo = (key, run) => run(), cat = 'mattress' } = {}) {
  const { cfg, pages } = await loadScope(cat);
  const yesterday = addDays(todayIst(), -1);
  const currentMonth = yesterday.slice(0, 7);
  const partial = yesterday < monthEnd(currentMonth);
  const daysSoFar = +yesterday.slice(8);
  const lastDone = partial ? shiftMonth(currentMonth, -1) : currentMonth;

  const history = await keepPartial(
    memo(`mattress-campaigns-v3|${cfg.start}|${lastDone}${tagOf(cfg)}`, async () => {
      const { day, ...rest } = await pullRange({ since: `${cfg.start}-01`, until: monthEnd(lastDone) }, cfg, pages, null, memo);
      if (rest.ga4Error) throw new Ga4Partial(rest); // not saved: the next refresh reads GA4 again
      return rest;
    }),
  );
  // the running month, with yesterday read in the same requests; on the 1st (yesterday closed last month) yesterday is read alone
  const current = partial ? await pullRange({ since: `${currentMonth}-01`, until: yesterday }, cfg, pages, yesterday) : null;
  const dayPull = partial ? null : await pullRange({ since: yesterday, until: yesterday }, cfg, pages);
  const day = partial ? current.day : dayOfPull(dayPull, currentMonth);
  // months (and yesterday's) whose GA4 numbers could not be read
  const ga4Missing = [...new Set([...(history.ga4Error ? history.months : []), ...(current?.ga4Error ? current.months : []), ...(dayPull?.ga4Error ? [currentMonth] : [])])];
  const all = mergeRanges(history, current);

  const campaigns = [];
  // Google: a campaign is the ad numbers joined with the GA4 visits of the same name (GA4 names with no spend still get a row)
  for (const name of new Set([...Object.keys(all.google), ...Object.keys(all.ga.google), ...Object.keys(day.google), ...Object.keys(day.ga.google)])) {
    const g = all.google[name];
    const gd = day.google[name];
    const gdGa = day.ga.google[name];
    campaigns.push(
      row(
        { platform: 'Google', name, type: g?.type || gd?.type || '', excluded: g?.excluded ?? gd?.excluded },
        { ...(g?.months || {}), ...(gd ? { day: gd } : {}) },
        { ...(all.ga.google[name] || {}), ...(gdGa ? { day: gdGa } : {}) },
      ),
    );
  }
  // Meta: GA4 names are matched to a campaign by its name or its id; the rest is one "not matched" row
  const byKey = new Map();
  const metaEntries = Object.entries({ ...all.meta, ...day.meta });
  for (const [key, c] of metaEntries) {
    byKey.set(c.name, key);
    if (c.id) byKey.set(c.id, key);
  }
  const keyOfGa = (gaName) => byKey.get(gaName) || (cfg.category ? metaKeyByWords(gaName, metaEntries) : undefined);
  const gaOf = {};
  const other = {};
  // Adds one campaign's GA4 months into a target (a campaign can show up under its name and under its id)
  const addInto = (target, months) => {
    for (const [mo, v] of Object.entries(months)) {
      const t = (target[mo] ||= {});
      for (const f of FIELDS) if (v[f]) t[f] = (t[f] || 0) + v[f];
    }
  };
  for (const [gaName, months] of Object.entries(all.ga.meta)) {
    const key = keyOfGa(gaName);
    addInto(key ? (gaOf[key] ||= {}) : other, months);
  }
  for (const [gaName, cell] of Object.entries(day.ga.meta)) {
    const key = keyOfGa(gaName);
    addInto(key ? (gaOf[key] ||= {}) : other, { day: cell });
  }
  for (const key of new Set([...Object.keys(all.meta), ...Object.keys(day.meta)])) {
    const c = all.meta[key] || day.meta[key];
    campaigns.push(row({ platform: 'Meta', name: c.name, type: 'Meta', id: c.id }, { ...(all.meta[key]?.months || {}), ...(day.meta[key] ? { day: day.meta[key] } : {}) }, gaOf[key]));
  }
  const notMatched = row({ platform: 'Meta', name: 'Meta visits not matched to a campaign above', type: 'Meta', id: 'unmatched' }, null, other);
  if (Object.keys(notMatched.months).length || notMatched.yday) campaigns.push(notMatched);

  // periods: grouped blocks, then one per month from monthlyFrom to the current month; days = days covered
  const periods = cfg.grouped.map((g) => ({
    key: g.key,
    label: g.label,
    range: `${monthName(g.months[0])}–${monthName(g.months[g.months.length - 1])} ${g.months[0].slice(0, 4)}`,
    months: g.months,
    days: g.months.reduce((s, m) => s + daysInMonth(m), 0),
    monthDays: g.months.reduce((s, m) => s + daysInMonth(m), 0) / g.months.length,
    partial: false,
  }));
  for (const m of monthsBetween(cfg.monthlyFrom, currentMonth)) {
    const part = partial && m === currentMonth;
    periods.push({
      key: m,
      label: monthName(m),
      range: part ? `1–${daysSoFar} ${monthName(m)} ${m.slice(0, 4)}, to date` : `${monthName(m)} ${m.slice(0, 4)}`,
      months: [m],
      days: part ? daysSoFar : daysInMonth(m),
      monthDays: daysInMonth(m),
      partial: part,
    });
  }

  return {
    status: 'live',
    source: 'Google Ads, Meta Marketing API and GA4',
    generatedAt: new Date().toISOString(),
    asOf: yesterday,
    ydayDate: yesterday,
    ga4Error: history.ga4Error || current?.ga4Error || dayPull?.ga4Error || null,
    ga4Missing,
    fields: FIELDS,
    periods,
    campaigns,
    scope: {
      category: cfg.category ? { key: cfg.category.key, label: cfg.category.label, word: cfg.category.word, pdpContains: cfg.category.pdpContains } : null,
      pages: Object.keys(pages).length,
      googleName: cfg.google.nameContains,
      metaCampaignExcludes: cfg.meta.campaignExcludes,
      metaAdsetExcludes: cfg.meta.adsetExcludes,
      narrowExcludes: cfg.google.narrowExcludes || {},
      events: cfg.ga4.events,
    },
  };
}
