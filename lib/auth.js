// Sign-in for the hosted dashboard. Uses only Web APIs (crypto.subtle, btoa), so the same code runs in the Netlify
// edge function (Deno) and in the Node API function.
//
// Rules: the email must end in @thesleepcompany.in and the password must equal DASHBOARD_PASSWORD (an environment
// variable, never stored in the code). The session cookie is signed with a key derived from that password, so
// changing the password signs everybody out.

export const COOKIE = 'mf_session';
export const SESSION_SECONDS = 7 * 24 * 3600;

const enc = new TextEncoder();
const EMAIL_RE = /^[^\s@]+@thesleepcompany\.in$/i;

export const validEmail = (email) => EMAIL_RE.test(String(email || '').trim());

const toBase64Url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(text))));
}

// Compares equal-length digests, so timing does not reveal how much of a guess was right
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function passwordMatches(input, expected) {
  if (!expected) return false;
  const [a, b] = await Promise.all([hmac('compare', String(input ?? '')), hmac('compare', expected)]);
  return sameText(a, b);
}

export async function makeSession(email, secret) {
  const payload = `${toBase64Url(enc.encode(email.trim().toLowerCase()))}.${Math.floor(Date.now() / 1000) + SESSION_SECONDS}`;
  return `${payload}.${await hmac(`session|${secret}`, payload)}`;
}

// Returns the signed-in email, or null
export async function readSession(cookieHeader, secret) {
  if (!secret) return null;
  const raw = String(cookieHeader || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`));
  const parts = raw ? raw.slice(COOKIE.length + 1).split('.') : [];
  if (parts.length !== 3) return null;
  const [who, expires, signature] = parts;
  if (!(Number(expires) > Date.now() / 1000)) return null;
  if (!sameText(signature, await hmac(`session|${secret}`, `${who}.${expires}`))) return null;
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(who.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

export const sessionCookie = (value) => `${COOKIE}=${value}; Path=/; Max-Age=${SESSION_SECONDS}; HttpOnly; Secure; SameSite=Lax`;
export const clearedCookie = () => `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
