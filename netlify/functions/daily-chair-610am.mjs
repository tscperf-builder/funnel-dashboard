import { startDaily } from '../../lib/dailyRefresh.js';

// Morning refresh: Chair 6:10 IST (40 0 * * * is UTC).
export default async () => {
  await startDaily(['chair']);
};

export const config = { schedule: '40 0 * * *' };
