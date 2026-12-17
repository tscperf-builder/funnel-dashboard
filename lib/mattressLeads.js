import { readData } from './data.js';
import { bigQuery, bigQueryMissing, lit } from './bigquery.js';
import { addDays, todayIst } from './util.js';

// Mattress Quality A digital leads, from BigQuery view_reports.lead_base (one row per lead, read-only):
//   lead_type = 'digital', quality = 'Quality A', and a product category with "mattress" in it (any case, so
//   "Mattress", "Mattresses", "mattress" and "Custom-Mattresses" all count; leads with no category do not).
// A lead is counted on the day it was created (lead_created_on); leads = COUNT(DISTINCT phone).
// Used by the QA Leads tab and by the two lead rows of the Funnel tab.

export const leadsMissing = bigQueryMissing;

const TABLE = '`view_reports.lead_base`';
const IS_MATTRESS = `LOWER(Primary_Product_Category) LIKE '%mattress%'`;
const WHERE = `lead_type = 'digital' AND quality = 'Quality A'`;

export async function fetchQaLeads() {
  const cfg = await readData('mattressFunnel.json');
  const yesterday = addDays(todayIst(), -1);
  const since = `${cfg.start}-01`;
  const on = `lead_created_on = DATE ${lit(yesterday)}`;
  const [days, byCity, bySource, split] = await Promise.all([
    bigQuery(`SELECT CAST(lead_created_on AS STRING) AS d, COUNT(DISTINCT phone) AS leads FROM ${TABLE}
      WHERE ${WHERE} AND ${IS_MATTRESS} AND lead_created_on BETWEEN DATE ${lit(since)} AND DATE ${lit(yesterday)} GROUP BY d ORDER BY d`),
    bigQuery(`SELECT COALESCE(NULLIF(TRIM(city), ''), '(no city)') AS name, COUNT(DISTINCT phone) AS leads FROM ${TABLE}
      WHERE ${WHERE} AND ${IS_MATTRESS} AND ${on} GROUP BY name ORDER BY leads DESC LIMIT 12`),
    bigQuery(`SELECT COALESCE(NULLIF(TRIM(source), ''), '(no source)') AS name, COUNT(DISTINCT phone) AS leads FROM ${TABLE}
      WHERE ${WHERE} AND ${IS_MATTRESS} AND ${on} GROUP BY name ORDER BY leads DESC LIMIT 12`),
    bigQuery(`SELECT COUNT(DISTINCT phone) AS allQa, COUNT(DISTINCT IF(${IS_MATTRESS}, phone, NULL)) AS mattress,
        COUNT(DISTINCT IF(Primary_Product_Category IS NULL, phone, NULL)) AS noCategory FROM ${TABLE} WHERE ${WHERE} AND ${on}`),
  ]);
  const s = split[0] || {};
  return {
    status: 'live',
    source: 'BigQuery (view_reports.lead_base)',
    generatedAt: new Date().toISOString(),
    asOf: yesterday,
    since,
    days: days.map((r) => ({ d: r.d, leads: r.leads })),
    yesterday: { date: yesterday, leads: s.mattress || 0, allQa: s.allQa || 0, noCategory: s.noCategory || 0, byCity, bySource },
  };
}

// { 'YYYY-MM': leads } from the daily rows
export function leadsByMonth(leads) {
  const out = {};
  for (const r of leads.days) out[r.d.slice(0, 7)] = (out[r.d.slice(0, 7)] || 0) + r.leads;
  return out;
}
