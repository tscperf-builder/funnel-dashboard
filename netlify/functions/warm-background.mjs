import { handleApi } from '../../lib/api.js';
import { loadScope } from '../../lib/categories.js';
import { blobCache } from '../../lib/cache.js';
import { passwordMatches } from '../../lib/auth.js';
import { readWarm, writeWarm, warmRunning } from '../../lib/warmStatus.js';

// Background function (the "-background" in the file name makes Netlify answer 202 at once and let this run for up to
// 15 minutes). It recalculates the saved copies of every tab. The order matters: the platform rows are built on the
// saved campaigns, so campaigns come first (and the Funnel tab's lead rows are built on the saved leads, so those come first of all), and the landing page journey is built on the platform rows, so it comes last.
// There is no schedule: it only runs when someone presses Refresh (GA4 limits how much can be read in a day).
export default async (req) => {
  const secret = process.env.DASHBOARD_PASSWORD;
  if (!secret || !(await passwordMatches(req.headers.get('x-warm-key') || '', secret))) {
    return new Response('Not allowed', { status: 403 });
  }
  // one category per job (x-warm-cat); Mattress when it is not given
  const cat = req.headers.get('x-warm-cat') || 'mattress';
  try {
    await loadScope(cat);
  } catch {
    return new Response('Unknown category', { status: 400 });
  }
  const cache = await blobCache();
  // the state is saved after every step so the page can show the progress and, if a step fails, the reason
  const before = await readWarm(cache);
  if (before?.startedAt && warmRunning(before)) {
    console.log('[warm] already running, not started again');
    return;
  }
  // the landing page journey exists for Mattress only
  const paths = ['/api/leads', '/api/funnel', '/api/campaigns', '/api/platforms', ...(cat === 'mattress' ? ['/api/landing'] : [])];
  const warm = { cat, total: paths.length, requestedAt: before?.requestedAt || Date.now(), startedAt: Date.now(), finishedAt: null, steps: [] };
  await writeWarm(cache, warm);
  for (const path of paths) {
    let step;
    try {
      const r = await handleApi(path, new URLSearchParams({ refresh: '1', cat }), { cache, ttl: 30 * 60_000 });
      const message = String(r?.body?.error || r?.body?.message || '').slice(0, 300);
      step = { path, ok: r?.status === 200 && r?.body?.status === 'live', status: r?.body?.status || r?.status, message };
    } catch (err) {
      step = { path, ok: false, status: 'error', message: String(err.message).slice(0, 300) };
    }
    console.log('[warm ' + path + ']', step.ok ? 'ok' : step.status, step.message);
    warm.steps.push(step);
    await writeWarm(cache, warm);
  }
  warm.finishedAt = Date.now();
  await writeWarm(cache, warm);
};
