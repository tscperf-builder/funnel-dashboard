// One-time helper: prints a Google refresh token (Google Ads read access, optionally GA4).
// Usage: set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET in .env (OAuth client type "Desktop app"), then `npm run google-auth`.
import http from 'node:http';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const ENV_FILE = new URL('../.env', import.meta.url);

// --ga4-only: a separate token for GA4 alone, from its own OAuth client (GA4_CLIENT_ID / GA4_CLIENT_SECRET),
// saved as GA4_REFRESH_TOKEN. Used so GA4 has its own quota (the quota is counted per Google Cloud project).
const ga4Only = process.argv.includes('--ga4-only');
const PREFIX = ga4Only ? 'GA4' : 'GOOGLE';

// Writes the token into .env so it never has to be copied by hand (and never printed)
function saveToken(token) {
  const lines = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, 'utf8').split(/\r?\n/) : [];
  const i = lines.findIndex((l) => l.startsWith(`${PREFIX}_REFRESH_TOKEN=`));
  if (i >= 0) lines[i] = `${PREFIX}_REFRESH_TOKEN=${token}`;
  else lines.push(`${PREFIX}_REFRESH_TOKEN=${token}`);
  writeFileSync(ENV_FILE, lines.join('\n'));
  console.log(`\nSaved ${PREFIX}_REFRESH_TOKEN to .env. Restart the dashboard to use it.\n`);
}

const clientId = process.env[`${PREFIX}_CLIENT_ID`];
const clientSecret = process.env[`${PREFIX}_CLIENT_SECRET`];
if (!clientId || !clientSecret) {
  console.error(`Set ${PREFIX}_CLIENT_ID and ${PREFIX}_CLIENT_SECRET in .env first.`);
  process.exit(1);
}

const PORT = 8085;
const redirectUri = `http://localhost:${PORT}/callback`;
// Google Ads only by default; pass --with-ga4 to also grant GA4 read access
const scopes = ga4Only ? ['https://www.googleapis.com/auth/analytics.readonly'] : ['https://www.googleapis.com/auth/adwords'];
if (!ga4Only && process.argv.includes('--with-ga4')) scopes.push('https://www.googleapis.com/auth/analytics.readonly');

const authUrl =
  'https://accounts.google.com/o/oauth2/v2/auth?' +
  new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: scopes.join(' '),
    access_type: 'offline',
    prompt: 'consent',
  });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, redirectUri);
  if (url.pathname !== '/callback') return res.end();
  const code = url.searchParams.get('code');
  if (!code) {
    res.end('No code received.');
    return;
  }
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const body = await tokenRes.json();
  res.end(body.refresh_token ? 'Done. You can close this tab and return to the terminal.' : 'Failed. See terminal.');
  if (body.refresh_token) {
    saveToken(body.refresh_token);
  } else {
    console.error('No refresh token returned:', body);
  }
  server.close();
});

server.listen(PORT, () => console.log(`Open this URL in your browser and approve access:\n\n${authUrl}\n`));
