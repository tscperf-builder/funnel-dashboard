import { blobCache } from './cache.js';
import { kickWarm } from './warm.js';
import { readWarm, writeWarm, warmRunning } from './warmStatus.js';

// The morning refresh: starts the background job (netlify/functions/warm-background.mjs) for one or more categories, one after the
// other, so the saved numbers are fresh before anyone opens the dashboard and the ad platforms and GA4 are not called while it is
// being looked at. It only starts the job (which answers at once); the work is done by the background function.
// The scheduled functions that call it are netlify/functions/daily-*.mjs (times are UTC there; IST = UTC + 5:30).
export async function startDaily(cats) {
  const secret = process.env.DASHBOARD_PASSWORD;
  const cache = await blobCache();
  const warm = await readWarm(cache);
  if (warmRunning(warm)) {
    console.log(`[daily] a refresh of ${warm.cat || 'mattress'} is still running; ${cats.join(', ')} is not started`);
    return false;
  }
  const [first, ...rest] = cats;
  const state = { cat: first, requestedAt: Date.now(), finishedAt: null, steps: [] };
  await writeWarm(cache, state);
  const ok = await kickWarm(null, secret, first, rest);
  if (!ok) {
    await writeWarm(cache, { ...state, finishedAt: Date.now(), steps: [{ path: 'start', ok: false, message: 'The morning refresh could not be started (check DASHBOARD_PASSWORD and the site URL in Netlify).' }] });
    console.error('[daily] could not start the refresh of', cats.join(', '));
  }
  return ok;
}
