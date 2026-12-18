import { startDaily } from '../../lib/dailyRefresh.js';

// Morning refresh: Elite 4:00 IST (30 22 * * * is UTC).
export default async () => {
  await startDaily(['elite']);
};

export const config = { schedule: '30 22 * * *' };
