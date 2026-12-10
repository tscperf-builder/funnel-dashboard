import { validEmail, passwordMatches, makeSession, readSession, sessionCookie, clearedCookie } from '../../lib/auth.js';
import { loginPage } from '../../lib/loginPage.js';

// Runs before every page and API request on the hosted dashboard. Without a valid sign-in cookie, visitors only
// get the sign-in page (API calls get 401). The password comes from the DASHBOARD_PASSWORD environment variable.

const html = (body, status = 200, extra = {}) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });

export default async (request, context) => {
  const url = new URL(request.url);
  const password = globalThis.Netlify?.env.get('DASHBOARD_PASSWORD');

  if (url.pathname === '/robots.txt') return context.next();
  // the background job checks its own key (x-warm-key) and must be reachable without a sign-in cookie
  if (url.pathname === '/.netlify/functions/warm-background') return context.next();
  if (!password) return html('Sign-in is not set up yet: add DASHBOARD_PASSWORD to the site environment variables.', 503);

  if (url.pathname === '/logout') {
    return new Response(null, { status: 303, headers: { Location: '/', 'Set-Cookie': clearedCookie(), 'Cache-Control': 'no-store' } });
  }

  if (url.pathname === '/login' && request.method === 'POST') {
    const form = await request.formData();
    const email = String(form.get('email') || '').trim();
    if (validEmail(email) && (await passwordMatches(form.get('password'), password))) {
      return new Response(null, {
        status: 303,
        headers: { Location: '/', 'Set-Cookie': sessionCookie(await makeSession(email, password)), 'Cache-Control': 'no-store' },
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 1000)); // slows down guessing
    return html(loginPage({ error: 'Wrong email or password.', email }), 401);
  }

  if (await readSession(request.headers.get('cookie'), password)) return context.next();
  if (url.pathname.startsWith('/api/')) return Response.json({ error: 'Sign in required' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  return html(loginPage(), 200);
};

export const config = { path: '/*' };
