import { readFile } from 'node:fs/promises';

// JSON settings from data/*.json. Locally they are read from disk on every call, so an edit shows up on Refresh.
// On Netlify a function has no data folder next to it, so the build copies the files into lib/bundledData.js
// (scripts/bundle-data.js) and they are read from there.
export async function readData(name) {
  try {
    const { default: bundled } = await import('./bundledData.js');
    if (bundled[name]) return structuredClone(bundled[name]);
  } catch (err) {
    if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err;
  }
  return JSON.parse(await readFile(new URL(`../data/${name}`, import.meta.url), 'utf8'));
}
