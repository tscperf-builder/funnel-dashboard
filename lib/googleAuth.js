import { config } from './config.js';

const caches = { google: { token: null, expiresAt: 0 }, ga4: { token: null, expiresAt: 0 } };

// The credentials a service uses: GA4 has its own set when all three GA4_* values are given, otherwise the shared ones
const credentialsFor = (service) => {
  const own = config.ga4;
  return service === 'ga4' && own.clientId && own.clientSecret && own.refreshToken ? own : config.google;
};

// Exchanges the long-lived refresh token for a short-lived access token (cached until expiry).
// service: 'google' (Google Ads, the shared credentials) or 'ga4' (its own credentials when set).
export async function googleAccessToken(service = 'google') {
  const cached = caches[service];
  if (cached.token && Date.now() < cached.expiresAt - 60_000) return cached.token;
  const { clientId, clientSecret, refreshToken } = credentialsFor(service);
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Google OAuth: ${body.error_description || body.error || res.status}`);
  caches[service] = { token: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
  return body.access_token;
}
