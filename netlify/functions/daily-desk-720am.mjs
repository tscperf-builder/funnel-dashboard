import { startDaily } from '../../lib/dailyRefresh.js';

// Morning refresh: Desk 7:20 IST (50 1 * * * is UTC).
export default async () => {
  await startDaily(['desk']);
};

export const config = { schedule: '50 1 * * *' };
