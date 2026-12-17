import { readFile } from 'node:fs/promises';
import { createSign } from 'node:crypto';
import { config, missing } from './config.js';

// Read-only BigQuery access with zero dependencies: a service-account JWT is exchanged for an
// access token, and queries go through the REST API. Only SELECT/WITH statements are allowed.

export const bigQueryMissing = () => (config.bigquery.keyJson ? [] : missing({ BQ_KEY_FILE: config.bigquery.keyFile }));

const SCOPES = [
  'https://www.googleapis.com/auth/bigquery',
  // dim_store_2 is backed by a Google Sheet, which needs Drive read access as well
  'https://www.googleapis.com/auth/drive.readonly',
].join(' ');
const BLOCKED = /\b(INSERT|UPDATE|DELETE|MERGE|DROP|CREATE|ALTER|TRUNCATE|GRANT|REVOKE|CALL)\b/i;

let keyPromise = null;
let cached = { token: null, expiresAt: 0 };
let tokenPromise = null;

const b64 = (v) => Buffer.from(v).toString('base64url');

async function loadKey() {
  const raw = config.bigquery.keyJson;
  if (raw) return JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
  return JSON.parse(await readFile(config.bigquery.keyFile, 'utf8'));
}

async function exchangeToken() {
  keyPromise ||= loadKey();
  const key = await keyPromise;
  const uri = key.token_uri || 'https://oauth2.googleapis.com/token';
  const now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64(JSON.stringify({ iss: key.client_email, scope: SCOPES, aud: uri, iat: now, exp: now + 3600 }));
  const signature = createSign('RSA-SHA256').update(`${head}.${claim}`).sign(key.private_key).toString('base64url');
  const res = await fetch(uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${signature}` }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`BigQuery auth: ${body.error_description || body.error || res.status}`);
  cached = { token: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
  return cached.token;
}

// Parallel callers share one token request
async function accessToken() {
  if (cached.token && Date.now() < cached.expiresAt - 60_000) return cached.token;
  tokenPromise ||= exchangeToken().finally(() => (tokenPromise = null));
  return tokenPromise;
}

async function call(url, options) {
  const res = await fetch(url, { ...options, headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' } });
  const body = await res.json();
  if (!res.ok) throw new Error(`BigQuery: ${body?.error?.message || res.status}`);
  return body;
}

const parseCell = (type, v) => {
  if (v == null) return null;
  if (['INTEGER', 'INT64', 'FLOAT', 'FLOAT64', 'NUMERIC', 'BIGNUMERIC'].includes(type)) return Number(v);
  if (type === 'BOOLEAN' || type === 'BOOL') return v === 'true';
  return v; // STRING, DATE (YYYY-MM-DD) and the rest stay as text
};

// Runs one query and returns plain objects keyed by column name
export async function bigQuery(sql) {
  if (BLOCKED.test(sql)) throw new Error('Only SELECT queries are allowed.');
  const { projectId, location, maxBytesBilled } = config.bigquery;
  const base = `https://bigquery.googleapis.com/bigquery/v2/projects/${projectId}`;
  let page = await call(`${base}/queries`, {
    method: 'POST',
    body: JSON.stringify({ query: sql, useLegacySql: false, location, maximumBytesBilled: maxBytesBilled, timeoutMs: 60000, maxResults: 50000 }),
  });
  const { jobId } = page.jobReference;
  for (let i = 0; !page.jobComplete && i < 30; i++) {
    page = await call(`${base}/queries/${jobId}?${new URLSearchParams({ location, timeoutMs: '10000', maxResults: '50000' })}`);
  }
  if (!page.jobComplete) throw new Error('BigQuery: query timed out');
  const fields = page.schema.fields;
  const out = [];
  const take = (p) => {
    for (const r of p.rows || []) out.push(Object.fromEntries(fields.map((f, i) => [f.name, parseCell(f.type, r.f[i].v)])));
  };
  take(page);
  while (page.pageToken) {
    page = await call(`${base}/queries/${jobId}?${new URLSearchParams({ location, pageToken: page.pageToken, maxResults: '50000' })}`);
    take(page);
  }
  return out;
}

// Safe string literal for values that come from our own config files
export const lit = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
