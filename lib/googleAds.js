import { config } from './config.js';
import { googleAccessToken } from './googleAuth.js';

// One read-only Google Ads query (GAQL) for one ad account
export async function gaql(query, customerId = config.googleAds.customerId) {
  const { apiVersion, developerToken, loginCustomerId } = config.googleAds;
  const headers = {
    Authorization: `Bearer ${await googleAccessToken()}`,
    'developer-token': developerToken,
    'Content-Type': 'application/json',
  };
  if (loginCustomerId) headers['login-customer-id'] = loginCustomerId;
  const res = await fetch(
    `https://googleads.googleapis.com/${apiVersion}/customers/${customerId}/googleAds:searchStream`,
    { method: 'POST', headers, body: JSON.stringify({ query }) },
  );
  const body = await res.json();
  if (!res.ok) {
    const detail = body?.[0]?.error || body?.error;
    const specific = detail?.details?.flatMap((d) => d.errors || []).map((x) => x.message).filter(Boolean)[0];
    throw new Error(`Google Ads API: ${specific || detail?.message || res.status}`);
  }
  return body.flatMap((chunk) => chunk.results || []);
}
