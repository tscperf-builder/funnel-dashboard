// Trim every value so a stray space after "=" in .env can't end up inside a URL or token
const e = Object.fromEntries(Object.entries(process.env).map(([k, v]) => [k, v.trim()]));

export const config = {
  port: Number(e.PORT || 3000),
  meta: {
    token: e.META_ACCESS_TOKEN,
    accountId: (e.META_AD_ACCOUNT_ID || '2240079932900749').replace(/^act_/, ''),
    apiVersion: e.META_API_VERSION || 'v21.0',
  },
  google: {
    clientId: e.GOOGLE_CLIENT_ID,
    clientSecret: e.GOOGLE_CLIENT_SECRET,
    refreshToken: e.GOOGLE_REFRESH_TOKEN,
  },
  googleAds: {
    developerToken: e.GOOGLE_ADS_DEVELOPER_TOKEN,
    customerId: (e.GOOGLE_ADS_CUSTOMER_ID || '').replace(/-/g, ''),
    // The manager (MCC) account; every enabled ad account under it is read
    loginCustomerId: (e.GOOGLE_ADS_LOGIN_CUSTOMER_ID || '').replace(/-/g, ''),
    searchCustomerId: (e.GOOGLE_ADS_SEARCH_CUSTOMER_ID || '').replace(/-/g, ''),
    apiVersion: e.GOOGLE_ADS_API_VERSION || 'v26',
  },
  // Quality A digital leads live in BigQuery (read-only service account): a key file locally, or the key's JSON (plain or base64) online
  bigquery: {
    keyFile: e.BQ_KEY_FILE,
    keyJson: e.BQ_KEY_JSON,
    projectId: e.BQ_PROJECT_ID || 'devx-tsc',
    location: e.BQ_LOCATION || 'asia-south1',
    maxBytesBilled: e.BQ_MAX_BYTES_BILLED || '5000000000',
  },
  ga4: {
    propertyId: (e.GA4_PROPERTY_ID || '').replace(/^properties\//, ''),
    // Optional separate Google Cloud project for GA4: GA4's hourly quota is counted per Cloud project, so using
    // its own OAuth client keeps this dashboard from sharing (and emptying) a quota other tools use.
    // When any of the three is missing, GA4 uses the shared GOOGLE_* credentials above.
    clientId: e.GA4_CLIENT_ID,
    clientSecret: e.GA4_CLIENT_SECRET,
    refreshToken: e.GA4_REFRESH_TOKEN,
  },
};

// Takes { ENV_VAR_NAME: value } and returns the names that are empty
export function missing(vars) {
  return Object.keys(vars).filter((k) => !vars[k]);
}

export const googleLoginVars = () => ({
  GOOGLE_CLIENT_ID: config.google.clientId,
  GOOGLE_CLIENT_SECRET: config.google.clientSecret,
  GOOGLE_REFRESH_TOKEN: config.google.refreshToken,
});
