// Small key-value caches with one shape: get(key) -> { at, data } | null, set(key, entry).
// Local runs keep entries in memory. On Netlify they live in Netlify Blobs, because every function call may run in a
// fresh process and an in-memory copy would not be shared between visitors.

export function memoryCache() {
  const map = new Map();
  return {
    get: async (key) => map.get(key) ?? null,
    set: async (key, entry) => void map.set(key, entry),
  };
}

// A broken or unavailable store must never take the dashboard down: it just behaves like an empty cache
const fallback = memoryCache();

export async function blobCache(name = 'mf-cache') {
  let store;
  try {
    const { getStore } = await import('@netlify/blobs');
    store = getStore({ name, consistency: 'strong' });
  } catch (err) {
    // Not running on Netlify (or Blobs is not set up): keep results in this process only
    console.error('[cache] Netlify Blobs unavailable, using memory:', err.message);
    return fallback;
  }
  const safe = encodeURIComponent;
  return {
    async get(key) {
      try {
        return (await store.get(safe(key), { type: 'json' })) ?? null;
      } catch (err) {
        console.error('[cache get]', err.message);
        return null;
      }
    },
    async set(key, entry) {
      try {
        await store.setJSON(safe(key), entry);
      } catch (err) {
        console.error('[cache set]', err.message);
      }
    },
  };
}

// Allows at most `perMinute` live recalculations per minute across all visitors (shared through the cache).
// Not atomic, so a burst can overshoot a little; it is a brake on abuse, not an exact meter.
export function rateLimiter(cache, perMinute) {
  return async () => {
    const key = `limit-${Math.floor(Date.now() / 60_000)}`;
    const used = (await cache.get(key))?.data ?? 0;
    if (used >= perMinute) return false;
    await cache.set(key, { at: Date.now(), data: used + 1 });
    return true;
  };
}
