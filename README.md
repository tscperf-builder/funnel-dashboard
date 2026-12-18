# Mattress Funnel Dashboard

One table for the whole mattress funnel. Zero dependencies apart from `@netlify/blobs` (used only on Netlify); needs Node 22.9+.

**Rows**: Total / Google / Meta spend; Google clicks and CPC; Meta link clicks, landing page views, CPM and CTR; then GA4 users, PDP users, Google users, Meta users, ATC, checkout, store visit button, video poppin, arrange call back, and user-to-step rates.
**Columns**: AMJ and JAS (monthly averages), Oct, Nov, the current month projected to a full month, and a last column comparing the latest month with a period picked from a drop-down (the choice is remembered in the browser).

## Tabs

- **Funnel**: the table above, with a switch between all Mat campaigns and without Display / Demand Gen "clicks" campaigns.
- **Campaign wise**: one row per Google and Meta campaign. Pick one metric to see AMJ, JAS, Oct, Nov and Dec side by side, or one period to see all metrics (spends, clicks / link clicks, landing page views, GA4 users, PDP users, ATC, checkout, store visit, video poppin, call back and the user-to-step rates). Numbers are average per day or average per month; search, sort and the Google / Meta filter are on the page. GA4 visits are matched to campaigns by GA4's session campaign (the Google Ads name; the Meta name or id). API: `/api/campaigns` (`lib/mattressCampaigns.js`).
- **QA Digital Leads**: mattress Quality A digital leads from BigQuery (`view_reports.lead_base`: `lead_type = digital`, `quality = Quality A`, the category's product flag = 1 (Mattress flag for Mattress), distinct phone per creation day): yesterday (vs the day before and the same weekday last week, by city and lead source), month to date, last 7 days, by month and the last 31 days. The Funnel tab shows the same leads and the cost per lead as two extra rows. API: `/api/leads` (`lib/mattressLeads.js`, read-only SQL through `lib/bigquery.js`). Needs `BQ_KEY_FILE` locally or `BQ_KEY_JSON` (the service-account key's JSON, plain or base64) in the Netlify environment variables; without it the tab says "Not connected" and the Funnel rows show a dash.

## Scope (all in `data/mattressFunnel.json`)

- **Google**: campaigns whose name contains `Mat`, all enabled ad accounts under the MCC.
- **Meta**: campaigns not containing chair, desk, sofa, access, acess, foot, elite, growth; ad sets not containing chair, desk, sofa.
- **GA4**: only visitors who landed on the pages in `data/mattressPages.json` (1,644 pages from the owner's Excel: Homepage, Collection, Mattress, PDP). Events: store visit `store_visit_params`, arrange call back `Arrange_callback`, video poppin `Video_call_popin_params`, ATC `add_to_cart`, checkout `begin_checkout`.
- PDP users = landed on a listed page and viewed a page typed PDP. Google users = google / cpc. Meta users = Facebook / Instagram with a paid medium.
- Current month = days so far scaled to the full month (straight run rate); hover a projected figure to see the actual so far.

## Categories (drop-down at the top left)

The drop-down in the header switches every tab to one category: Mattress, Chair, Sofa, Desk, Elite or Foot Massager (`data/categories.json`). Mattress works as before (page list, exclusions, `data/mattressFunnel.json`). For the others:

- **Google and Meta**: the campaign name contains the category word (case-insensitive); Meta campaigns with "growth" in the name are left out.
- **GA4**: sessions whose campaign name contains the word (Google Ads and Meta paid; Meta visits are also matched by campaign id). There is no landing-page list.
- **PDP Users**: a `/products/` page whose address contains the words in `pdpContains` (Elite recliners have no "elite" in the address, so adjust that list if needed).
- **QA Digital Leads**: the category's product flag in `lead_base` (`leads.flag`: Mattress, Chair, Sofa, Elite_Sofa, Desk, Massager = 1). A lead can have several flags, so it can count in more than one category.
- The Landing page journey tab and the "without Display / Demand Gen clicks" view exist for Mattress only.
- Each category is refreshed on its own (Refresh refreshes the category on screen, one job at a time); a first refresh of a new category makes about 60 GA4 calls, so do not press Refresh on several categories within the same hour.

## Morning refresh (Netlify)

The numbers are recalculated by themselves once a day, early in the morning, so the ad platforms and GA4 are not called while people look at the dashboard. Pressing Refresh still recalculates the category on screen straight away. The schedules are scheduled functions (`netlify/functions/daily-*.mjs`, cron in UTC; IST = UTC + 5:30), each of which starts the background job (`warm-background`) through `lib/dailyRefresh.js`:

| Category | IST | UTC cron | File |
|---|---|---|---|
| Foot Massager | 3:00 am | `30 21 * * *` | `daily-foot-3am.mjs` |
| Elite | 4:00 am | `30 22 * * *` | `daily-elite-4am.mjs` |
| Mattress | 5:00 am | `30 23 * * *` | `daily-mattress-5am.mjs` |
| Chair | 6:10 am | `40 0 * * *` | `daily-chair-610am.mjs` |
| Desk | 7:20 am | `50 1 * * *` | `daily-desk-720am.mjs` |
| Sofa | 8:30 am | `0 3 * * *` | `daily-sofa-830am.mjs` |

Only one refresh runs at a time (GA4's quota is shared); a morning run that finds another one still running is skipped and tries again the next day. Scheduled functions run on the published (production) deploy only; they appear under Netlify → Functions.

## Run locally

```bash
cp .env.example .env     # fill in the Meta, Google Ads and GA4 values
npm start                # http://localhost:3000
```

The first load takes about 30 seconds (history is pulled once, then saved: 60 days on Netlify, in memory locally).

## Host on Netlify

1. Push this folder to its own GitHub repo and create a Netlify site from it (build settings come from `netlify.toml`).
2. Add the same variables as `.env.example` to the site's environment variables (include the three `GA4_*` ones if GA4 has its own Google Cloud project), plus `DASHBOARD_PASSWORD` (the shared password; sign-in emails must end in `@thesleepcompany.in`).
3. How the numbers stay fresh: pulling months of Google Ads, Meta and GA4 data takes minutes, far longer than a normal page function may run. So the page functions only serve the saved copy (in Netlify Blobs), and a **background function** (`netlify/functions/warm-background.mjs`, up to 15 minutes) recalculates it. There is no schedule (GA4 limits how much can be read in a day): the job runs only when someone presses **Refresh** (at most twice a minute across all visitors), so the numbers are as fresh as the last Refresh.
4. After the first deploy, start the job once so there is something to show (until then the tabs say "being prepared"): press **Refresh** on the site, or run `curl -X POST -H "x-warm-key: <DASHBOARD_PASSWORD>" https://<your-site>/.netlify/functions/warm-background`. The first run takes a few minutes; its progress is in the function log (Netlify: Logs → Functions → warm-background).

## Files

| File | What it is |
|---|---|
| `lib/mattressFunnel.js` | Pulls Google, Meta and GA4 by month and builds the periods |
| `lib/api.js` | `/api/funnel`, caching and refresh limits (shared by `server.js` and the Netlify function) |
| `lib/meta.js`, `lib/googleAds.js`, `lib/ga4.js` | API clients |
| `lib/auth.js`, `netlify/edge-functions/auth.js` | Sign-in for the hosted site |
| `public/` | The page (`app.js` builds the table) |
