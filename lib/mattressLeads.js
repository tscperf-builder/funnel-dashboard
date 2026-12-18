import { bigQuery, bigQueryMissing, lit } from './bigquery.js';
import { addDays, todayIst } from './util.js';
import { loadScope } from './categories.js';

// Quality A digital leads of one category, from BigQuery view_reports.lead_base (one row per lead, read-only):
//   lead_type = 'digital', quality = 'Quality A', and the category's product flag set (Mattress, Chair, Sofa, Elite_Sofa, Desk or
//   Massager = 1; the flags are in data/categories.json). A lead can carry several flags, so it can count in more than one category.
// A lead is counted on the day it was created (lead_created_on); leads = COUNT(DISTINCT phone).
// Used by the QA Digital Leads tab and by the two lead rows of the Funnel tab.

export const leadsMissing = bigQueryMissing;

const TABLE = '`view_reports.lead_base`';
const WHERE = `lead_type = 'digital' AND quality = 'Quality A'`;
const FLAGS = ['Mattress', 'Chair', 'Sofa', 'Elite_Sofa', 'Desk', 'Massager'];

// The SQL condition for "this category's product flag", from { flag }
export function categoryCondition(leads = {}) {
  const flag = leads.flag || 'Mattress';
  if (!FLAGS.includes(flag)) throw new Error(`Unknown lead product flag "${flag}" in data/categories.json (use one of ${FLAGS.join(', ')})`);
  return `${flag} > 0`;
}

export async function fetchQaLeads({ cat = 'mattress' } = {}) {
  const { cfg, def } = await loadScope(cat);
  const match = cfg.category?.leads || { flag: 'Mattress' };
  const IS_CAT = categoryCondition(match);
  const yesterday = addDays(todayIst(), -1);
  const since = `${cfg.start}-01`;
  const on = `lead_created_on = DATE ${lit(yesterday)}`;
  const [days, byCity, bySource, split] = await Promise.all([
    bigQuery(`SELECT CAST(lead_created_on AS STRING) AS d, COUNT(DISTINCT phone) AS leads FROM ${TABLE}
      WHERE ${WHERE} AND ${IS_CAT} AND lead_created_on BETWEEN DATE ${lit(since)} AND DATE ${lit(yesterday)} GROUP BY d ORDER BY d`),
    bigQuery(`SELECT COALESCE(NULLIF(TRIM(city), ''), '(no city)') AS name, COUNT(DISTINCT phone) AS leads FROM ${TABLE}
      WHERE ${WHERE} AND ${IS_CAT} AND ${on} GROUP BY name ORDER BY leads DESC LIMIT 12`),
    bigQuery(`SELECT COALESCE(NULLIF(TRIM(source), ''), '(no source)') AS name, COUNT(DISTINCT phone) AS leads FROM ${TABLE}
      WHERE ${WHERE} AND ${IS_CAT} AND ${on} GROUP BY name ORDER BY leads DESC LIMIT 12`),
    bigQuery(`SELECT COUNT(DISTINCT phone) AS allQa, COUNT(DISTINCT IF(${IS_CAT}, phone, NULL)) AS category,
        COUNT(DISTINCT IF(${FLAGS.map((f) => `${f} = 0`).join(' AND ')}, phone, NULL)) AS noCategory FROM ${TABLE} WHERE ${WHERE} AND ${on}`),
  ]);
  const s = split[0] || {};
  return {
    status: 'live',
    source: 'BigQuery (view_reports.lead_base)',
    generatedAt: new Date().toISOString(),
    asOf: yesterday,
    since,
    category: { key: def.key, label: def.label, flag: match.flag || 'Mattress' },
    days: days.map((r) => ({ d: r.d, leads: r.leads })),
    yesterday: { date: yesterday, leads: s.category || 0, allQa: s.allQa || 0, noCategory: s.noCategory || 0, byCity, bySource },
  };
}

// { 'YYYY-MM': leads } from the daily rows
export function leadsByMonth(leads) {
  const out = {};
  for (const r of leads.days) out[r.d.slice(0, 7)] = (out[r.d.slice(0, 7)] || 0) + r.leads;
  return out;
}
