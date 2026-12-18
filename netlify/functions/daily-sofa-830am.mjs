import { startDaily } from '../../lib/dailyRefresh.js';

// Morning refresh: Sofa 8:30 IST (0 3 * * * is UTC).
export default async () => {
  await startDaily(['sofa']);
};

export const config = { schedule: '0 3 * * *' };
