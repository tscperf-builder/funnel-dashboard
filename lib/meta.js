import { config } from './config.js';
import { num } from './util.js';

async function graph(path, params) {
  let url = `https://graph.facebook.com/${config.meta.apiVersion}/${path}?${new URLSearchParams(params)}`;
  const rows = [];
  for (let page = 0; url && page < 10; page++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${config.meta.token}` } });
    const body = await res.json();
    if (!res.ok) throw new Error(`Meta API: ${body?.error?.message || res.status}`);
    rows.push(...(body.data || []));
    url = body.paging?.next;
  }
  return rows;
}

// Ad-set level insights for one date range, with campaigns and ad sets left out by name (the words are matched
// anywhere in the name, in any case). Returns { spend, impressions, linkClicks, landingPageViews, campaigns }.
// The exclusions are sent to Meta as filters (fewer rows) and checked again here, so the answer does not depend on how
// Meta matches names.
export async function fetchMattressMeta({ since, until, campaignExcludes = [], adsetExcludes = [] }) {
  const path = `act_${config.meta.accountId}/insights`;
  const filtering = [
    ...campaignExcludes.map((value) => ({ field: 'campaign.name', operator: 'NOT_CONTAIN', value })),
    ...adsetExcludes.map((value) => ({ field: 'adset.name', operator: 'NOT_CONTAIN', value })),
  ];
  const params = {
    level: 'adset',
    time_range: JSON.stringify({ since, until }),
    fields: 'campaign_id,campaign_name,adset_name,spend,impressions,inline_link_clicks,actions',
    limit: '500',
  };
  let rows;
  try {
    rows = await graph(path, { ...params, filtering: JSON.stringify(filtering) });
  } catch {
    rows = await graph(path, params); // if Meta refuses the name filters, read everything and filter here
  }
  const has = (name, words) => words.some((w) => String(name || '').toLowerCase().includes(w.toLowerCase()));
  const out = { spend: 0, impressions: 0, linkClicks: 0, landingPageViews: 0, campaigns: new Set() };
  const byCampaign = {}; // the same numbers per campaign (key: campaign id)
  for (const r of rows) {
    if (has(r.campaign_name, campaignExcludes) || has(r.adset_name, adsetExcludes)) continue;
    const spend = num(r.spend);
    if (!spend) continue;
    const impressions = num(r.impressions);
    const linkClicks = num(r.inline_link_clicks);
    const lpv = num((r.actions || []).find((a) => a.action_type === 'landing_page_view')?.value);
    out.spend += spend;
    out.impressions += impressions;
    out.linkClicks += linkClicks;
    out.landingPageViews += lpv;
    out.campaigns.add(r.campaign_name);
    const c = (byCampaign[r.campaign_id || r.campaign_name] ||= { id: r.campaign_id || '', name: r.campaign_name, spend: 0, impressions: 0, linkClicks: 0, landingPageViews: 0 });
    c.spend += spend;
    c.impressions += impressions;
    c.linkClicks += linkClicks;
    c.landingPageViews += lpv;
  }
  return { ...out, campaigns: [...out.campaigns], byCampaign: Object.values(byCampaign) };
}
