import { handleApi } from '../../lib/api.js';
import { blobCache } from '../../lib/cache.js';

// Runs on a schedule (published deploys only) and recalculates the saved copy, so a visitor who opens the link
// normally gets numbers that are already fresh instead of waiting for the live API calls.
export default async () => {
  const cache = await blobCache();
  for (const path of ['/api/funnel', '/api/campaigns', '/api/platforms']) {
    const r = await handleApi(path, new URLSearchParams({ refresh: '1' }), { cache, ttl: 30 * 60_000 });
    console.log('[warm ' + path + ']', r?.status, r?.body?.error || r?.body?.status || 'ok');
  }
};

export const config = { schedule: '*/30 * * * *' };
