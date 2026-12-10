import { handleApi } from '../../lib/api.js';
import { blobCache, rateLimiter } from '../../lib/cache.js';
import { readSession } from '../../lib/auth.js';

// The dashboard API on Netlify: /api/funnel. Results are kept in Netlify Blobs so every visitor shares them:
//  - opening the page serves a saved copy when it is younger than the TTL below
//  - the Refresh button recalculates, but at most once a minute (a second click inside that minute reuses it)
//  - at most RECALCS_PER_MINUTE live recalculations run across all visitors, which protects the API quotas
const TTL = 30 * 60_000;
const MIN_REFRESH_MS = 60_000;
const RECALCS_PER_MINUTE = 4;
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
    minRefreshMs: MIN_REFRESH_MS,
    allowCompute: rateLimiter(cache, RECALCS_PER_MINUTE),
  });
  if (!result) return Response.json({ error: 'not found' }, { status: 404, headers: HEADERS });
  return Response.json(result.body, { status: result.status, headers: HEADERS });
};

export const config = { path: '/api/*' };
