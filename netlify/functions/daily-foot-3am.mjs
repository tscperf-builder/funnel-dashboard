import { startDaily } from '../../lib/dailyRefresh.js';

// Morning refresh: Foot Massager 3:00 IST (30 21 * * * is UTC).
export default async () => {
  await startDaily(['foot']);
};

export const config = { schedule: '30 21 * * *' };
