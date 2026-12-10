import { handleApi } from '../../lib/api.js';
import { blobCache, rateLimiter } from '../../lib/cache.js';
import { readSession } from '../../lib/auth.js';
import { kickWarm } from '../../lib/warm.js';

// The dashboard API on Netlify: /api/funnel, /api/campaigns, /api/platforms. Results are kept in Netlify Blobs so every
// visitor shares them. This function only ever serves the saved copy (pulling months of Google Ads, Meta and GA4 data
// takes far longer than a page function may run). The numbers are calculated by the background job warm-background.mjs:
//  - every 30 minutes (refresh.mjs, the schedule)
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
  const cache = await blobCache();
  const result = await handleApi(url.pathname, url.searchParams, {
    cache,
    ttl: TTL,
    cacheOnly: true,
  });
  // Refresh: start the background job (it answers at once and works for up to 15 minutes); this page keeps showing the saved copy
  if (url.searchParams.get('refresh') === '1' && (await rateLimiter(cache, REFRESH_KICKS_PER_MINUTE)())) {
    await kickWarm(req, secret);
  }
  if (!result) return Response.json({ error: 'not found' }, { status: 404, headers: HEADERS });
  return Response.json(result.body, { status: result.status, headers: HEADERS });
};

export const config = { path: '/api/*' };
