import { handleApi } from '../../lib/api.js';
import { blobCache } from '../../lib/cache.js';
import { passwordMatches } from '../../lib/auth.js';

// Background function (the "-background" in the file name makes Netlify answer 202 at once and let this run for up to
// 15 minutes). It recalculates the saved copies of every tab. The order matters: the platform rows are built on the
// saved campaigns, so campaigns come first, and the landing page journey is built on the platform rows, so it comes last.
// There is no schedule: it only runs when someone presses Refresh (GA4 limits how much can be read in a day).
export default async (req) => {
  const secret = process.env.DASHBOARD_PASSWORD;
  if (!secret || !(await passwordMatches(req.headers.get('x-warm-key') || '', secret))) {
    return new Response('Not allowed', { status: 403 });
  }
  const cache = await blobCache();
  for (const path of ['/api/funnel', '/api/campaigns', '/api/platforms', '/api/landing']) {
    const r = await handleApi(path, new URLSearchParams({ refresh: '1' }), { cache, ttl: 30 * 60_000 });
    console.log('[warm ' + path + ']', r?.status, r?.body?.error || r?.body?.status || 'ok', r?.body?.message || '');
  }
};
