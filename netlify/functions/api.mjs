import { handleApi } from '../../lib/api.js';
import { blobCache, rateLimiter } from '../../lib/cache.js';
import { readSession } from '../../lib/auth.js';
import { kickWarm } from '../../lib/warm.js';
import { readWarm, writeWarm, warmRunning } from '../../lib/warmStatus.js';

// The dashboard API on Netlify: /api/funnel, /api/campaigns, /api/platforms. Results are kept in Netlify Blobs so every
// visitor shares them. This function only ever serves the saved copy (pulling months of Google Ads, Meta and GA4 data
// takes far longer than a page function may run). The numbers are calculated by the background job warm-background.mjs:
//  - when someone presses Refresh, at most REFRESH_KICKS_PER_MINUTE times a minute across all visitors (protects the API quotas)
const TTL = 30 * 60_000;
const REFRESH_KICKS_PER_MINUTE = 2;
const HEADERS = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };

export default async (req) => {
  // The edge function (netlify/edge-functions/auth.js) already checks sign-in; this repeats the check so the data
  // cannot be reached by calling the function directly.
  const secret = process.env.DASHBOARD_PASSWORD;
  if (!(await readSession(req.headers.get('cookie'), secret))) {
    return Response.json({ error: 'Sign in required' }, { status: 401, headers: HEADERS });
  }
  const url = new URL(req.url);
  const cat = url.searchParams.get('cat') || 'mattress';
  const cache = await blobCache();
  const result = await handleApi(url.pathname, url.searchParams, {
    cache,
    ttl: TTL,
    cacheOnly: true,
  });
  // Refresh: start the background job (it answers at once and works for up to 15 minutes); this page keeps showing the saved
  // copy and, with the job's state attached (body.warm), tells the visitor that it is running or why it failed.
  // A job that is already running is not started again (each run uses GA4's daily quota).
  let warm = await readWarm(cache);
  if (url.searchParams.get('refresh') === '1' && result?.status === 200 && !warmRunning(warm) && (await rateLimiter(cache, REFRESH_KICKS_PER_MINUTE)())) {
    warm = { cat, requestedAt: Date.now(), finishedAt: null, steps: [] };
    await writeWarm(cache, warm);
    if (!(await kickWarm(req, secret, cat))) {
      warm = { ...warm, finishedAt: Date.now(), steps: [{ path: 'start', ok: false, message: 'The background job could not be started (check DASHBOARD_PASSWORD and the site URL in Netlify).' }] };
      await writeWarm(cache, warm);
    }
  }
  if (!result) return Response.json({ error: 'not found' }, { status: 404, headers: HEADERS });
  // The job's state is shown on every category while it runs (it is one job at a time); once it has finished, only on the category it refreshed
  const showWarm = warm && (warmRunning(warm) || (warm.cat || 'mattress') === cat);
  const body = result.body && typeof result.body === 'object' && !Array.isArray(result.body) && showWarm ? { ...result.body, warm } : result.body;
  return Response.json(body, { status: result.status, headers: HEADERS });
};

export const config = { path: '/api/*' };
