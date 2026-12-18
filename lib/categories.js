import { readData } from './data.js';

// The categories of the drop-down (data/categories.json) and the settings each one runs on.
// Mattress is the original dashboard and keeps its own rules (a list of mattress pages for GA4, and the campaign
// exclusions in data/mattressFunnel.json). Every other category is found by one word in the campaign name:
//   Google = campaigns whose name contains the word (any case); Meta = campaigns whose name contains the word and not
//   "growth"; GA4 = visits whose session campaign is one of those campaigns (no page list). Those settings are laid over
//   the Mattress ones, so everything else (months, events, sources) is shared.

export async function listCategories() {
  return (await readData('categories.json')).categories.map(({ key, label }) => ({ key, label }));
}

// { cfg, pages, def }: cfg.category is set for every category except Mattress
export async function loadScope(key = 'mattress') {
  const def = (await readData('categories.json')).categories.find((c) => c.key === key);
  if (!def) throw Object.assign(new Error(`Unknown category "${key}"`), { status: 404 });
  const cfg = await readData('mattressFunnel.json');
  if (def.key === 'mattress') return { cfg, pages: (await readData('mattressPages.json')).pages, def };
  cfg.category = { key: def.key, label: def.label, word: def.word, pdpContains: def.pdpContains || [def.word], leads: def.leads };
  cfg.google = { ...cfg.google, nameContains: def.word, ignoreCase: true, narrowExcludes: {} };
  cfg.meta = { campaignIncludes: [def.word], campaignExcludes: ['growth'], adsetExcludes: [] };
  return { cfg, pages: {}, def };
}

// Added to the saved-copy keys of every category except Mattress (whose keys stay as they were)
export const tagOf = (cfg) => (cfg.category ? `|${cfg.category.key}` : '');
