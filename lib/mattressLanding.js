import { readData } from './data.js';
import { ga4Run } from './ga4.js';
import { num, addDays, shiftMonth, todayIst } from './util.js';
import { monthEnd, inList, and, or, ym } from './mattressFunnel.js';
import { visitFilters } from './mattressPlatforms.js';

// The Landing page journey tab: what visitors do after they land, split by the kind of page they landed on.
//   View 1 "Landing page": the four buckets of data/mattressPages.json (Homepage, Collection, Mattress, PDP). For the visitors
//     who landed in a bucket: users, time per session, how many reached a PDP, and how many did each action anywhere on the site.
//   View 2 "Page path & screen class": the pages these visitors then viewed (GA4 dimension unifiedPagePathScreen): the users
//     viewing the page, their engagement time, and how many did each action ON that page.
// Visitors are the paid ones (Google Ads "Mat" campaigns, Meta paid) who landed on a listed page, the same as the Platform wise tab.
// Spend cannot be split by landing page, so the costs are worked out from the platform's average cost per visitor (see app.js).

const SCOPES = ['total', 'google', 'meta']; // the Total, Google and Meta rows of the Platform wise tab
export const BUCKETS = [
  { key: 'Homepage', label: 'Homepage' },
  { key: 'Collection', label: 'Collection' },
  { key: 'Mattress', label: 'Mattress pages' },
  { key: 'PDP', label: 'PDP (product page)' },
];
const BUCKET_FIELDS = ['users', 'sessions', 'engSec', 'pdp', 'atc', 'checkout', 'storeVisit', 'video', 'callback'];
const PAGE_FIELDS = ['users', 'engSec', 'views', 'atc', 'checkout', 'storeVisit', 'video', 'callback'];
const MAX_PAGES = 150; // pages kept per platform (the busiest ones)
const MIN_PAGE_USERS = 20; // a page with fewer users in a month is left out of that month

// Runs the jobs a few at a time (GA4 is happier that way)
async function inBatches(jobs, size = 2) {
  const out = [];
  for (let i = 0; i < jobs.length; i += size) out.push(...(await Promise.all(jobs.slice(i, i + size).map((j) => j()))));
  return out;
}

const round = (v) => Math.round(v * 100) / 100;

// One bucket (the pages `paths`) for one platform filter: { 'YYYY-MM': { users, sessions, engSec, pdp, atc, ... } }
async function pullBucket({ since, until }, cfg, paths, pdpPaths, scope, run) {
  const land = inList('landingPage', paths);
  const eventNames = [...new Set(Object.values(cfg.ga4.events).flat())];
  const q = (filter, extra = [], more = []) =>
    run({
      dateRanges: [{ startDate: since, endDate: until }],
      dimensions: [{ name: 'yearMonth' }, ...extra.map((name) => ({ name }))],
      metrics: [{ name: 'totalUsers' }, ...more.map((name) => ({ name }))],
      dimensionFilter: filter,
      limit: 10000,
    });
  const [total, pdp, events] = await Promise.all([
    q(and(land, scope), [], ['sessions', 'userEngagementDuration']),
    q(and(land, scope, inList('pagePath', pdpPaths), inList('eventName', ['page_view']))),
    q(and(land, scope, inList('eventName', eventNames)), ['eventName']),
  ]);
  const months = {};
  const cell = (r) => (months[ym(r.dimensionValues[0].value)] ||= {});
  for (const r of total.rows || []) {
    const c = cell(r);
    c.users = num(r.metricValues[0].value);
    c.sessions = num(r.metricValues[1].value);
    c.engSec = num(r.metricValues[2].value);
  }
  for (const r of pdp.rows || []) cell(r).pdp = num(r.metricValues[0].value);
  for (const r of events.rows || []) {
    const name = r.dimensionValues[1].value;
    const c = cell(r);
    for (const [step, names] of Object.entries(cfg.ga4.events)) if (names.includes(name)) c[step] = (c[step] || 0) + num(r.metricValues[0].value);
  }
  return Object.fromEntries(Object.entries(months).map(([m, c]) => [m, Object.fromEntries(BUCKET_FIELDS.map((f) => [f, round(c[f] || 0)]))]));
}

// The pages these visitors viewed (any session of a visitor who landed on a listed page), by month:
// [{ path, months: { 'YYYY-MM': [users, engSec, views, atc, checkout, storeVisit, video, callback] } }], the busiest MAX_PAGES pages
async function pullPages({ since, until }, cfg, allPaths, scope, run) {
  const base = and(inList('landingPage', allPaths), scope);
  const eventNames = [...new Set(Object.values(cfg.ga4.events).flat())];
  const q = (filter, more, extra = []) =>
    run({
      dateRanges: [{ startDate: since, endDate: until }],
      dimensions: [{ name: 'yearMonth' }, { name: 'unifiedPagePathScreen' }, ...extra.map((name) => ({ name }))],
      metrics: more.map((name) => ({ name })),
      dimensionFilter: filter,
      orderBys: [{ metric: { metricName: more[0] }, desc: true }],
      limit: 50000,
    });
  const [views, events] = await Promise.all([
    q(base, ['totalUsers', 'userEngagementDuration', 'screenPageViews']),
    q(and(base, inList('eventName', eventNames)), ['totalUsers'], ['eventName']),
  ]);
  const pages = new Map(); // path -> { total, months }
  const cell = (path, month) => {
    let p = pages.get(path);
    if (!p) pages.set(path, (p = { total: 0, months: {} }));
    return (p.months[month] ||= new Array(PAGE_FIELDS.length).fill(0));
  };
  for (const r of views.rows || []) {
    const users = num(r.metricValues[0].value);
    if (users < MIN_PAGE_USERS) continue;
    const month = ym(r.dimensionValues[0].value);
    const path = r.dimensionValues[1].value;
    const c = cell(path, month);
    c[0] = users;
    c[1] = num(r.metricValues[1].value);
    c[2] = num(r.metricValues[2].value);
    pages.get(path).total += users;
  }
  for (const r of events.rows || []) {
    const month = ym(r.dimensionValues[0].value);
    const path = r.dimensionValues[1].value;
    const known = pages.get(path)?.months[month];
    if (!known) continue; // too few users that month
    const name = r.dimensionValues[2].value;
    const users = num(r.metricValues[0].value);
    Object.keys(cfg.ga4.events).forEach((step) => {
      if (cfg.ga4.events[step].includes(name)) known[PAGE_FIELDS.indexOf(step)] += users;
    });
  }
  return [...pages.entries()]
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, MAX_PAGES)
    .map(([path, p]) => ({ path, months: Object.fromEntries(Object.entries(p.months).map(([m, v]) => [m, v.map(round)])) }));
}

// platforms: the saved answer of the Platform wise tab (its periods, spend and distinct users). run: the GA4 caller (replaceable for tests)
export async function fetchMattressLanding({ platforms, memo = (key, run) => run(), run = ga4Run }) {
  const cfg = await readData('mattressFunnel.json');
  const pages = (await readData('mattressPages.json')).pages;
  const allPaths = Object.keys(pages);
  const pathsOf = (type) => allPaths.filter((p) => pages[p] === type);
  const pdpPaths = pathsOf('PDP');
  const { googleVisit, meta } = visitFilters(cfg);
  const scopeFilter = { total: or(googleVisit, meta), google: googleVisit, meta };

  const yesterday = addDays(todayIst(), -1);
  const currentMonth = yesterday.slice(0, 7);
  const partial = yesterday < monthEnd(currentMonth);
  const lastDone = partial ? shiftMonth(currentMonth, -1) : currentMonth;
  const history = { since: `${cfg.start}-01`, until: monthEnd(lastDone) };
  const current = partial ? { since: `${currentMonth}-01`, until: yesterday } : null;

  // Every piece (a platform's bucket, or its page list) is pulled separately; finished months are kept for 60 days, so if GA4
  // stops answering part way (its quota) the pieces already done are kept and the next try carries on from there.
  const pieces = [];
  for (const s of SCOPES) {
    for (const b of BUCKETS) pieces.push({ s, kind: 'b:' + b.key, pull: (range) => pullBucket(range, cfg, pathsOf(b.key), pdpPaths, scopeFilter[s], run) });
    pieces.push({ s, kind: 'pages', pull: (range) => pullPages(range, cfg, allPaths, scopeFilter[s], run) });
  }
  const got = await inBatches(pieces.map((p) => async () => {
    const old = await memo(`mattress-landing-v1|${cfg.start}|${lastDone}|${p.s}|${p.kind}`, () => p.pull(history));
    const now = current ? await p.pull(current) : null;
    return { old, now };
  }));

  const rows = Object.fromEntries(platforms.rows.map((r) => [r.key, r]));
  const idx = (f) => platforms.fields.indexOf(f);
  const scopes = {};
  pieces.forEach((p, i) => {
    const sc = (scopes[p.s] ||= { totals: {}, buckets: {}, pages: [] });
    const { old, now } = got[i];
    if (p.kind === 'pages') {
      // a page's months from the two ranges never overlap, so they just go side by side
      const byPath = new Map(old.map((x) => [x.path, { path: x.path, months: { ...x.months } }]));
      for (const x of now || []) {
        const e = byPath.get(x.path) || { path: x.path, months: {} };
        Object.assign(e.months, x.months);
        byPath.set(x.path, e);
      }
      sc.pages = [...byPath.values()].map((x) => ({ ...x, type: pages[x.path] || '' }));
    } else {
      sc.buckets[p.kind.slice(2)] = { ...old, ...(now || {}) };
    }
  });
  for (const s of SCOPES) {
    const row = rows[s];
    for (const [m, v] of Object.entries(row?.months || {})) {
      scopes[s].totals[m] = {
        spend: v[idx('spend')], users: v[idx('users')], sessions: v[idx('sessions')], engSec: v[idx('engSec')], pdp: v[idx('pdp')],
        atc: v[idx('atc')], checkout: v[idx('checkout')], storeVisit: v[idx('storeVisit')], video: v[idx('video')], callback: v[idx('callback')],
      };
    }
  }

  return {
    status: 'live',
    source: platforms.source,
    generatedAt: new Date().toISOString(),
    asOf: platforms.asOf,
    periods: platforms.periods,
    buckets: BUCKETS.map((b) => ({ ...b, pages: pathsOf(b.key).length })),
    pageFields: PAGE_FIELDS,
    scopes,
  };
}
