const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// The sign-in page. Self-contained (no other files), because nothing else may be served before sign-in.
export function loginPage({ error = '', email = '' } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Sign in - Mattress Funnel</title>
<style>
  :root { --bg:#f6f7f9; --surface:#fff; --text:#16191d; --muted:#5f6873; --border:#e2e5ea; --accent:#2b5fd9; --bad:#c0392b; color-scheme: light; }
  @media (prefers-color-scheme: dark) { :root { --bg:#101317; --surface:#181c21; --text:#eceff3; --muted:#98a2ae; --border:#2a3038; --accent:#6c97ff; --bad:#ef7d70; color-scheme: dark; } }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:16px; background:var(--bg); color:var(--text); font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
  form { width:100%; max-width:360px; background:var(--surface); border:1px solid var(--border); border-radius:12px; padding:28px 24px; }
  h1 { margin:0 0 4px; font-size:20px; }
  p { margin:0 0 20px; color:var(--muted); }
  label { display:block; margin:0 0 4px; font-size:12px; font-weight:600; color:var(--muted); }
  input { width:100%; font:inherit; color:var(--text); background:var(--bg); border:1px solid var(--border); border-radius:8px; padding:10px 12px; margin-bottom:16px; }
  input:focus-visible { outline:2px solid var(--accent); outline-offset:1px; }
  button { width:100%; font:inherit; font-weight:600; color:#fff; background:var(--accent); border:0; border-radius:8px; padding:11px 16px; cursor:pointer; }
  .error { margin:0 0 16px; color:var(--bad); font-weight:600; }
</style>
</head>
<body>
<form method="post" action="/login">
  <h1>Mattress Funnel</h1>
  <p>Sign in with your @thesleepcompany.in email.</p>
  ${error ? `<div class="error" role="alert">${escapeHtml(error)}</div>` : ''}
  <label for="email">Email</label>
  <input id="email" name="email" type="email" autocomplete="username" required autofocus value="${escapeHtml(email)}">
  <label for="password">Password</label>
  <input id="password" name="password" type="password" autocomplete="current-password" required>
  <button type="submit">Sign in</button>
</form>
</body>
</html>`;
}
