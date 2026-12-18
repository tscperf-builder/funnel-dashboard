import { startDaily } from '../../lib/dailyRefresh.js';

// Morning refresh: Mattress 5:00 IST (30 23 * * * is UTC).
export default async () => {
  await startDaily(['mattress']);
};

export const config = { schedule: '30 23 * * *' };
