// The state of the Netlify background refresh, saved next to the data so the page can show it:
// { requestedAt, startedAt, finishedAt, steps: [{ path, ok, status, message }] }.
// "Running" = asked for or started less than 16 minutes ago and not finished (a background function stops after 15 minutes).
export const WARM_KEY = 'warm-status';
export const WARM_MAX_MS = 16 * 60_000;

export const warmRunning = (w) => !!w && !w.finishedAt && Date.now() - (w.startedAt || w.requestedAt || 0) < WARM_MAX_MS;
export const readWarm = async (cache) => (await cache.get(WARM_KEY))?.data ?? null;
export const writeWarm = (cache, data) => cache.set(WARM_KEY, { at: Date.now(), data });
