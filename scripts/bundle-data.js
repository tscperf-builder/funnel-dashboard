// Netlify build step: copies data/*.json into lib/bundledData.js so the serverless functions can read them.
// Run by netlify.toml (build.command). Do not run it locally: the bundled copy would hide later edits to data/*.json.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const dir = new URL('../data/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
const bundle = Object.fromEntries(files.map((f) => [f, JSON.parse(readFileSync(new URL(f, dir), 'utf8'))]));
writeFileSync(new URL('../lib/bundledData.js', import.meta.url), `export default ${JSON.stringify(bundle)};\n`);
console.log(`Bundled ${files.length} settings files: ${files.join(', ')}`);
