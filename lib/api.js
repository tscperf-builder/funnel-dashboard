import { fetchMattressFunnel, mattressFunnelMissing } from './mattressFunnel.js';
import { fetchMattressCampaigns } from './mattressCampaigns.js';
import { fetchMattressPlatforms } from './mattressPlatforms.js';
import { fetchMattressLanding } from './mattressLanding.js';
import { fetchQaLeads, leadsByMonth, leadsMissing } from './mattressLeads.js';
import { listCategories, loadScope } from './categories.js';

// The API shared by the local server (server.js) and the Netlify function (netlify/functions/api.mjs).
// It knows nothing about HTTP: handleApi() returns { status, body }, or null when the path is not an API path.

export const LOCAL_TTL = 300_000; // locally a saved answer is reused for 5 minutes

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// One source failing must never be shown as numbers, so a failure comes back as { status: 'error', message }
async function source(label, missingKeys, live) {
  const missing = missingKeys();
  if (missing.length) return { status: 'not_configured', message: `Add to .env (or the Netlify environment variables): ${missing.join(', ')}` };
  try {
    return await live();
  } catch (err) {
    console.error(`[${label}]`, err.message);
    return { status: 'error', message: err.message };
  }
}

// Serves a cached copy while it is fresh. "Refresh" (refresh=1) recalculates, but only when the cached copy is at least
// minRefreshMs old, so a public page cannot be used to hammer the ad and analytics APIs. allowCompute() is a second brake.
async function cached(ctx, key, ttlMs, refresh, compute, cacheable) {
  const hit = await ctx.cache.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (hit && age < ttlMs && !(refresh && age >= ctx.minRefreshMs)) return hit.data;
  // Netlify's page functions are too short-lived to pull months of ad data, so there nothing is calculated while a
  // visitor waits: the saved copy is served (even an old one), and the background job (netlify/functions/warm-background.mjs) keeps it fresh.
  if (ctx.cacheOnly) {
    if (hit) return hit.data;
    return { status: 'warming', message: 'The numbers are being prepared. Open this tab again in a couple of minutes.' };
  }
  if (!(await ctx.allowCompute())) {
    if (hit) return hit.data;
    throw new HttpError(429, 'Many refreshes just ran. Try again in a minute.');
  }
  const data = await compute();
  if (cacheable(data)) await ctx.cache.set(key, { at: Date.now(), data });
  return data;
}

const isLive = (d) => d.status === 'live';

// The saved copy of a tab: Mattress keeps its original key, every other category has its own
const keyOf = (ctx, base) => (ctx.cat === 'mattress' ? base : `${base}|${ctx.cat}`);

// Finished months never change, so they are saved for 60 days and a Refresh only asks the ad platforms for the
// current month. A failed answer is never saved.
const HISTORY_TTL = 60 * 86_400_000;
const memoHistory = (ctx) => (key, run) => cached(ctx, `history|${key}`, HISTORY_TTL, false, run, (d) => d != null && !d.error);

// Mattress Quality A digital leads (BigQuery); the Funnel tab's two lead rows are built on the saved copy
const getLeads = (ctx, refresh) =>
  cached(ctx, keyOf(ctx, 'leads'), ctx.ttl, refresh, () => source('leads', leadsMissing, () => fetchQaLeads({ cat: ctx.cat })), isLive);

const getFunnel = (ctx, refresh) =>
  cached(
    ctx,
    keyOf(ctx, 'funnel'),
    ctx.ttl,
    refresh,
    async () => {
      const leads = await getLeads(ctx, refresh).catch(() => null); // without lead numbers the two lead rows show a dash
      const qaLeads = leads?.status === 'live' ? leadsByMonth(leads) : null;
      return source('funnel', mattressFunnelMissing, () => fetchMattressFunnel({ memo: memoHistory(ctx), qaLeads, cat: ctx.cat }));
    },
    isLive,
  );

const getCampaigns = (ctx, refresh) =>
  cached(ctx, keyOf(ctx, 'campaigns'), ctx.ttl, refresh, () => source('campaigns', mattressFunnelMissing, () => fetchMattressCampaigns({ memo: memoHistory(ctx), cat: ctx.cat })), isLive);

// The platform rows are built on the campaign rows (same ad numbers), so they are always taken from the same copy
const getPlatforms = (ctx, refresh) =>
  cached(
    ctx,
    keyOf(ctx, 'platforms'),
    ctx.ttl,
    refresh,
    async () => {
      const campaigns = await getCampaigns(ctx, false); // the saved campaigns (the warm-up refreshes them first)
      if (campaigns.status !== 'live') return campaigns;
      return source('platforms', mattressFunnelMissing, () => fetchMattressPlatforms({ campaigns, memo: memoHistory(ctx), cat: ctx.cat }));
    },
    isLive,
  );

// The landing page journey is built on the saved platform rows (periods, spend, distinct users)
const getLanding = (ctx, refresh) =>
  cached(
    ctx,
    keyOf(ctx, 'landing'),
    ctx.ttl,
    refresh,
    async () => {
      // the landing page journey needs a list of pages per category, which only Mattress has so far
      if (ctx.cat !== 'mattress') return { status: 'not_configured', message: 'The Landing page journey is only available for Mattress (it needs a list of that category\'s pages).' };
      const platforms = await getPlatforms(ctx, false);
      if (platforms.status !== 'live') return platforms;
      return source('landing', mattressFunnelMissing, () => fetchMattressLanding({ platforms, memo: memoHistory(ctx) }));
    },
    isLive,
  );

// options: cache (see lib/cache.js), ttl (ms), minRefreshMs, allowCompute (async () => boolean), cacheOnly (never calculate; see cached())
export async function handleApi(pathname, params, options) {
  const ctx = { ttl: LOCAL_TTL, minRefreshMs: 0, allowCompute: async () => true, ...options };
  const refresh = params.get('refresh') === '1';
  try {
    if (pathname === '/api/categories') return { status: 200, body: { categories: await listCategories() } };
    if (!pathname.startsWith('/api/')) return null;
    ctx.cat = params.get('cat') || 'mattress';
    await loadScope(ctx.cat); // an unknown category is a 404 before anything is read
    if (pathname === '/api/funnel') return { status: 200, body: await getFunnel(ctx, refresh) };
    if (pathname === '/api/campaigns') return { status: 200, body: await getCampaigns(ctx, refresh) };
    if (pathname === '/api/platforms') return { status: 200, body: await getPlatforms(ctx, refresh) };
    if (pathname === '/api/leads') return { status: 200, body: await getLeads(ctx, refresh) };
    if (pathname === '/api/landing') return { status: 200, body: await getLanding(ctx, refresh) };
    return null;
  } catch (err) {
    if (!(err instanceof HttpError)) console.error(err);
    return { status: err.status || 500, body: { error: err.message } };
  }
}
