import { kickWarm } from '../../lib/warm.js';

// Runs on a schedule (published deploys only). A scheduled function may only run for a short time, so it just starts
// the background job (warm-background.mjs), which does the real work: numbers are already fresh when someone opens the link.
export default async () => {
  const ok = await kickWarm(null, process.env.DASHBOARD_PASSWORD);
  console.log('[warm schedule]', ok ? 'background job started' : 'could not start the background job (check DASHBOARD_PASSWORD and the site URL)');
};

export const config = { schedule: '*/30 * * * *' };
