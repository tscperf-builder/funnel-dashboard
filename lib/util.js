export const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

// Today's date in IST (the campaigns run in Indian time)
export const todayIst = () =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

// Whole-day date maths on YYYY-MM-DD strings (UTC, so no daylight-saving surprises)
const DAY = 86400000;
const ms = (s) => Date.parse(`${s}T00:00:00Z`);
export const addDays = (s, n) => new Date(ms(s) + n * DAY).toISOString().slice(0, 10);

// Month maths on YYYY-MM strings: shiftMonth('2026-12', -1) is '2026-11'
export const shiftMonth = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};
