import { config } from './config.js';
import { num, todayIst } from './util.js';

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

// Meta's own limits (this app is on "development access", the strictest tier) answer a busy moment with "request limit
// reached" / "temporarily unavailable". Such a call is tried again after a pause instead of failing the whole refresh, and
// at most two Meta calls run at once.
const TRANSIENT = /request limit|temporarily unavailable|try again|too many calls|rate limit|reduce the amount of data|unexpected error|timed? ?out/i;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let active = 0;
const waiting = [];
async function slot() {
  if (active >= 2) await new Promise((resolve) => waiting.push(resolve));
  active++;
}
function release() {
  active--;
  waiting.shift()?.();
}
async function graphRetry(path, params) {
  await slot();
  try {
    let err;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await sleep(attempt === 1 ? 8000 : 25000);
      try {
        return await graph(path, params);
      } catch (e) {
        err = e;
        if (!TRANSIENT.test(e.message)) throw e;
      }
    }
    throw err;
  } finally {
    release();
  }
}

// Ad-set level insights for one date range, with campaigns and ad sets left out by name (the words are matched
// anywhere in the name, in any case). Returns { spend, impressions, linkClicks, landingPageViews, campaigns }.
// The exclusions are sent to Meta as filters (fewer rows) and checked again here, so the answer does not depend on how
// Meta matches names.
async function pullMattressMeta({ since, until, campaignIncludes = [], campaignExcludes = [], adsetExcludes = [] }) {
  const path = `act_${config.meta.accountId}/insights`;
  const filtering = [
    ...campaignIncludes.map((value) => ({ field: 'campaign.name', operator: 'CONTAIN', value })),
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
    rows = await graphRetry(path, { ...params, filtering: JSON.stringify(filtering) });
  } catch (err) {
    if (TRANSIENT.test(err.message)) throw err; // a busy Meta: reading everything would only make it worse
    rows = await graphRetry(path, params); // if Meta refuses the name filters, read everything and filter here
  }
  const has = (name, words) => words.some((w) => String(name || '').toLowerCase().includes(w.toLowerCase()));
  const out = { spend: 0, impressions: 0, linkClicks: 0, landingPageViews: 0, campaigns: new Set() };
  const byCampaign = {}; // the same numbers per campaign (key: campaign id)
  for (const r of rows) {
    if (has(r.campaign_name, campaignExcludes) || has(r.adset_name, adsetExcludes)) continue;
    if (campaignIncludes.length && !has(r.campaign_name, campaignIncludes)) continue;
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

// The same pull asked for twice within a few minutes (the Funnel and Campaign wise tabs read the same months in one
// refresh) is made once.
const recent = new Map();
export function fetchMattressMeta(args) {
  const key = JSON.stringify(args);
  const hit = recent.get(key);
  if (hit && Date.now() - hit.at < 180_000) return hit.p;
  const p = pullMattressMeta(args);
  recent.set(key, { at: Date.now(), p });
  p.catch(() => recent.delete(key));
  return p;
}

// A finished range never changes, so with memo (see lib/api.js) it is read from Meta once and saved for 60 days,
// shared by the Funnel and Campaign wise tabs. The running month is always read live.
export function fetchMattressMetaCached(args, memo) {
  const finished = args.until < `${todayIst().slice(0, 7)}-01`;
  // a category other than Mattress asks for its own campaigns, so its saved copy has its own key
  const tag = args.campaignIncludes?.length ? `|${args.campaignIncludes.join(',')}` : '';
  return finished && memo ? memo(`mattress-meta-v1|${args.since}|${args.until}${tag}`, () => fetchMattressMeta(args)) : fetchMattressMeta(args);
}
