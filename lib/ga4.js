import { config } from './config.js';
import { createHash } from 'node:crypto';
import { googleAccessToken } from './googleAuth.js';

// Raw GA4 Data API call: the caller supplies the whole request body.
// Google now and then answers a busy moment with an HTML error page or a 429/5xx, so a failed call is tried again
// (up to 4 times, waiting longer each time) before it is reported.
export async function ga4Run(body) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 1200 * attempt));
    try {
      const res = await fetch(
        `https://analyticsdata.googleapis.com/v1beta/properties/${config.ga4.propertyId}:runReport`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${await googleAccessToken('ga4')}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        },
      );
      const json = await res.json();
      if (res.ok) return json;
      lastError = new Error(`GA4 API: ${json?.error?.message || res.status}`);
      // a real error in the request, or an hourly / daily quota that waiting a few seconds cannot fix: do not retry
      if ((res.status !== 429 && res.status < 500) || /per hour|per day/i.test(lastError.message)) throw lastError;
    } catch (err) {
      if (err === lastError && (!/429|5\d\d|quota|exhausted|unavailable/i.test(err.message) || /per hour|per day/i.test(err.message))) throw err;
      lastError = err;
    }
  }
  throw lastError;
}

// When GA4 cannot be read (its hourly quota, a revoked token ...) the Google Ads and Meta numbers are still shown and the GA4
// numbers show a dash. A pull that lost its GA4 part is returned as a Ga4Partial error from inside a saved-copy wrapper, so
// that it is never saved as if it were complete, and keepPartial() turns it back into the (partial) result.
export class Ga4Partial extends Error {
  constructor(result) {
    super(result.ga4Error);
    this.result = result;
  }
}
export async function keepPartial(promise) {
  try {
    return await promise;
  } catch (err) {
    if (err instanceof Ga4Partial) return err.result;
    throw err;
  }
}

// Every GA4 request about FINISHED months is saved on its own (memo = the saved-copy function of lib/api.js, kept 60 days), under
// a key made from the request itself. Finished months never change, so they are asked of GA4 once. When GA4 stops part way (its
// hourly quota), the requests already answered are kept and the next try only asks for the rest. Pass no memo for the running month.
export function ga4Saved(memo, body, run = () => ga4Run(body)) {
  if (!memo) return run();
  const key = 'ga4req|' + createHash('sha1').update(JSON.stringify(body)).digest('hex');
  return memo(key, run);
}
