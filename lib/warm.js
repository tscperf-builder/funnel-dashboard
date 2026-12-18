// Starts the background job that recalculates the saved numbers (netlify/functions/warm-background.mjs).
// The job is a Netlify "background function": it answers 202 straight away and may run for up to 15 minutes, which
// the first full pull of Google Ads, Meta and GA4 needs. The shared password doubles as the key, so the job cannot
// be started by anyone who does not know it.
// cat: the category to refresh (the job refreshes one category at a time); next: categories to refresh after it, one after the other
// (the job starts the next one itself when it has finished, so each category gets its own 15 minutes)
export async function kickWarm(reqOrUrl, secret, cat = 'mattress', next = []) {
  const base = process.env.SITE_URL || process.env.URL || (reqOrUrl?.url ? new URL(reqOrUrl.url).origin : '');
  if (!base || !secret) return false;
  try {
    const res = await fetch(`${base}/.netlify/functions/warm-background`, { method: 'POST', headers: { 'x-warm-key': secret, 'x-warm-cat': cat, 'x-warm-next': next.join(',') } });
    return res.status === 202 || res.ok;
  } catch (err) {
    console.error('[warm] could not start:', err.message);
    return false;
  }
}
