import { config } from './config.js';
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
      if (res.status !== 429 && res.status < 500) throw lastError; // a real error in the request: do not retry
    } catch (err) {
      if (err === lastError && !/429|5\d\d|quota|exhausted|unavailable/i.test(err.message)) throw err;
      lastError = err;
    }
  }
  throw lastError;
}
