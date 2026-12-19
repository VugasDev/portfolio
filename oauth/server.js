#!/usr/bin/env node
// Schlanker GitHub-OAuth-Proxy für Decap CMS.
// Ablauf:
//   1. GET /auth?provider=github  -> Redirect zu GitHub mit client_id + state
//   2. GitHub redirected zu /callback?code=X&state=Y
//   3. Code gegen Access-Token tauschen
//   4. postMessage an das Opener-Fenster mit dem Token
//
// Environment:
//   OAUTH_CLIENT_ID
//   OAUTH_CLIENT_SECRET
//   REDIRECT_URL        (z.B. https://vugas.de/api/callback)
//   ORIGIN              (z.B. https://vugas.de) — erlaubter Ursprung für postMessage

const http = require('http');
const crypto = require('crypto');
const { URL } = require('url');

const {
  OAUTH_CLIENT_ID,
  OAUTH_CLIENT_SECRET,
  REDIRECT_URL,
  ORIGIN,
} = process.env;

if (!OAUTH_CLIENT_ID || !OAUTH_CLIENT_SECRET || !REDIRECT_URL || !ORIGIN) {
  console.error('Fehlende Env-Variablen. Erforderlich: OAUTH_CLIENT_ID, OAUTH_CLIENT_SECRET, REDIRECT_URL, ORIGIN');
  process.exit(1);
}

const PORT = Number(process.env.PORT) || 3000;
// Das Repo ist öffentlich: Zugriff auf private Repos braucht das CMS nicht.
const SCOPE = 'public_repo,read:user';

// Werte landen in einem <script>-Block: "<" maskieren, damit </script> aus der Adresse ihn nicht beendet.
const sicher = (wert) => JSON.stringify(wert).replace(/</g, '\\u003c');

function renderCallback(status, tokenOrError) {
  const payload = status === 'success'
    ? { token: tokenOrError, provider: 'github' }
    : { error: String(tokenOrError) };
  const msg = `authorization:github:${status}:${JSON.stringify(payload)}`;
  return `<!doctype html><html><body style="font-family:monospace;padding:1rem;background:#111;color:#eee">
    <h3>OAuth Debug</h3>
    <pre id="log" style="white-space:pre-wrap;font-size:12px"></pre>
    <script>
    (function() {
      var message = ${sicher(msg)};
      var origin  = ${sicher(ORIGIN)};
      var log = document.getElementById('log');
      function L(s){ log.textContent += s + '\\n'; console.log('[oauth-popup]', s); }

      L('status=${status}');
      L('has opener=' + !!window.opener);
      L('my origin=' + window.location.origin);
      L('target origin=' + origin);

      // Sveltia CMS / Decap CMS BroadcastChannel Support
      try {
        var bc = new BroadcastChannel('sveltia-cms-auth');
        bc.postMessage(message);
        L('sent via BroadcastChannel (sveltia-cms-auth)');
      } catch (e) {
        L('BroadcastChannel error: ' + e.message);
      }

      function send(target, tag) {
        if (!window.opener) { L('send skipped: no opener'); return; }
        try {
          window.opener.postMessage(message, target);
          L('sent via ' + tag + ' to target=' + target);
        } catch (e) { L('send error: ' + e.message); }
      }

      window.addEventListener('message', function(e) {
        // Nur der eigenen Seite antworten, sonst kann jede fremde Seite das Token abholen.
        if (e.origin !== origin) return;
        L('received msg origin=' + e.origin + ' data=' + JSON.stringify(e.data).slice(0, 80));
        if (typeof e.data === 'string' && e.data.indexOf('authorizing:') === 0) {
          send(e.origin, 'handshake-response');
        }
      }, false);

      send(origin, 'direct');
      if (window.opener) {
        window.opener.postMessage('authorizing:github', '*');
        L('sent authorizing:github handshake');
      }
      var tries = 0;
      var iv = setInterval(function() {
        tries++;
        send(origin, 'retry-' + tries);
        // Auch via BroadcastChannel periodisch senden, falls Sveltia noch nicht bereit war
        if (bc) bc.postMessage(message);
        if (tries >= 10) clearInterval(iv);
      }, 500);
    })();
    </script>
  </body></html>`;
}

async function exchangeCode(code) {
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: OAUTH_CLIENT_ID,
      client_secret: OAUTH_CLIENT_SECRET,
      code,
    }),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error_description || data.error);
  return data.access_token;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    console.log(`[${new Date().toISOString()}] ${req.method} ${url.pathname}${url.search}`);

    if (url.pathname === '/auth') {
      const state = crypto.randomBytes(16).toString('hex');
      const gh = new URL('https://github.com/login/oauth/authorize');
      gh.searchParams.set('client_id', OAUTH_CLIENT_ID);
      gh.searchParams.set('redirect_uri', REDIRECT_URL);
      gh.searchParams.set('scope', SCOPE);
      gh.searchParams.set('state', state);
      
      console.log(`Redirecting to GitHub with client_id: ${OAUTH_CLIENT_ID.slice(0, 5)}...`);
      res.writeHead(302, { Location: gh.toString() });
      res.end();
      return;
    }
    
    if (url.pathname === '/callback') {
      const code = url.searchParams.get('code');
      const error = url.searchParams.get('error');
      const errorDesc = url.searchParams.get('error_description');

      if (error) {
        console.error(`GitHub returned error: ${error} - ${errorDesc}`);
        res.writeHead(400, { 'Content-Type': 'text/html' });
        res.end(renderCallback('error', `${error}: ${errorDesc}`));
        return;
      }

      if (!code) {
        console.error('No code received from GitHub. Query params:', Object.fromEntries(url.searchParams));
        res.writeHead(400, { 'Content-Type': 'text/html' });
        res.end(renderCallback('error', 'No code received from GitHub'));
        return;
      }

      try {
        console.log('Exchanging code for token...');
        const token = await exchangeCode(code);
        console.log('Token exchange successful.');
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(renderCallback('success', token));
      } catch (err) {
        console.error('Token exchange failed:', err.message);
        res.writeHead(500, { 'Content-Type': 'text/html' });
        res.end(renderCallback('error', err.message));
      }
      return;
    }
    if (url.pathname === '/health') {
      res.writeHead(200); res.end('ok'); return;
    }
    res.writeHead(404); res.end('not found');
  } catch (err) {
    console.error(err);
    res.writeHead(500); res.end('server error');
  }
});

server.listen(PORT, () => console.log(`oauth-proxy listening on :${PORT}`));
