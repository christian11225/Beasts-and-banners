/**
 * Public human-verification challenge page.
 *
 * The page is rendered server-side with the public Turnstile site key and
 * action injected (HTML-escaped). It contains no game code or assets. The
 * widget callback posts the token to /api/verify; only the server decides
 * whether a session is granted.
 */

export interface ChallengePageOptions {
  siteKey: string;
  action: string;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderChallengePage(options: ChallengePageOptions): string {
  const siteKey = escapeHtml(options.siteKey);
  const action = escapeHtml(options.action);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#171a17" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Beasts &amp; Banners — Human Verification</title>
    <link rel="stylesheet" href="/challenge.css" />
    <script src="/challenge.js" defer></script>
    <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" defer></script>
  </head>
  <body>
    <main class="panel">
      <h1>Beasts &amp; Banners</h1>
      <h2>Human verification</h2>
      <p>
        The Stonewild is protected against automated abuse. Complete the
        Cloudflare Turnstile challenge below to enter the game. No account is
        required; a successful check starts a secure session for this browser.
      </p>
      <div
        id="bb-turnstile"
        class="cf-turnstile"
        data-sitekey="${siteKey}"
        data-action="${action}"
        data-theme="dark"
        data-callback="bbTurnstileCallback"
        data-error-callback="bbTurnstileError"
        data-expired-callback="bbTurnstileExpired"
      ></div>
      <p id="bb-status" role="status"></p>
      <p id="bb-error" class="error" role="alert" hidden></p>
      <button id="bb-retry" type="button" hidden>Try again</button>
      <noscript>
        <p class="error">
          JavaScript is required to complete the human verification and play
          Beasts &amp; Banners.
        </p>
      </noscript>
      <footer>
        <p>Beasts &amp; Banners — a company-scale RTS in The Stonewild.</p>
      </footer>
    </main>
  </body>
</html>
`;
}

/**
 * Browser logic for the challenge page. Vanilla JS, no inline script, so the
 * strict Content-Security-Policy can keep script-src to 'self' plus
 * challenges.cloudflare.com.
 */
export const CHALLENGE_JS = `'use strict';
(function () {
  var statusEl = document.getElementById('bb-status');
  var errorEl = document.getElementById('bb-error');
  var retryBtn = document.getElementById('bb-retry');
  var widgetEl = document.getElementById('bb-turnstile');

  function sanitizeNext() {
    try {
      var next = new URLSearchParams(window.location.search).get('next');
      if (
        next &&
        next.length <= 200 &&
        next.charAt(0) === '/' &&
        next.charAt(1) !== '/' &&
        next.indexOf('\\\\') === -1
      ) {
        return next;
      }
    } catch (error) {
      /* fall through to the default */
    }
    return '/';
  }

  function resetWidget() {
    if (window.turnstile && widgetEl) {
      window.turnstile.reset(widgetEl);
    }
  }

  function showError(message) {
    if (statusEl) statusEl.textContent = '';
    if (errorEl) {
      errorEl.textContent = message;
      errorEl.hidden = false;
    }
    if (retryBtn) retryBtn.hidden = false;
    resetWidget();
  }

  window.bbTurnstileCallback = function (token) {
    if (statusEl) statusEl.textContent = 'Verifying…';
    if (errorEl) errorEl.hidden = true;
    if (retryBtn) retryBtn.hidden = true;
    fetch('/api/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: token }),
    })
      .then(function (res) {
        return res.json().then(function (body) {
          return { ok: res.ok, body: body };
        });
      })
      .then(function (result) {
        if (result.ok && result.body && result.body.ok === true) {
          if (statusEl) {
            statusEl.textContent = 'Verification successful. Loading the game…';
          }
          window.location.assign(sanitizeNext());
        } else {
          var message =
            result.body && typeof result.body.message === 'string'
              ? result.body.message
              : 'Human verification failed. Please try again.';
          showError(message);
        }
      })
      .catch(function () {
        showError(
          'Verification is temporarily unavailable. Check your connection and try again.',
        );
      });
  };

  window.bbTurnstileError = function () {
    showError('The verification challenge could not be loaded. Please try again.');
  };

  window.bbTurnstileExpired = function () {
    showError('The verification expired. Please complete it again.');
  };

  if (retryBtn) {
    retryBtn.addEventListener('click', function () {
      if (errorEl) errorEl.hidden = true;
      retryBtn.hidden = true;
      if (statusEl) statusEl.textContent = '';
      resetWidget();
    });
  }
})();
`;

export const CHALLENGE_CSS = `:root {
  color-scheme: dark;
}
* {
  box-sizing: border-box;
}
body {
  margin: 0;
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #171a17;
  color: #e8e2d2;
  font-family: Georgia, 'Times New Roman', serif;
  padding: 1.5rem;
}
.panel {
  max-width: 34rem;
  width: 100%;
  background: #20241f;
  border: 1px solid #3a4036;
  border-radius: 0.5rem;
  padding: 2rem;
  box-shadow: 0 0.5rem 2rem rgba(0, 0, 0, 0.5);
}
h1 {
  font-size: 1.6rem;
  margin: 0 0 0.25rem;
  color: #d8c58a;
}
h2 {
  font-size: 1.1rem;
  margin: 0 0 1rem;
  font-weight: normal;
  color: #b9b09a;
}
p {
  line-height: 1.5;
}
.cf-turnstile {
  margin: 1.25rem 0;
  min-height: 65px;
}
#bb-status {
  min-height: 1.2rem;
  color: #a8c38a;
}
.error {
  color: #e0a08a;
}
button {
  background: #3a4036;
  color: #e8e2d2;
  border: 1px solid #5a6252;
  border-radius: 0.25rem;
  padding: 0.5rem 1.25rem;
  font-size: 1rem;
  cursor: pointer;
}
button:hover {
  background: #4a5244;
}
footer {
  margin-top: 1.5rem;
  font-size: 0.8rem;
  color: #8a8574;
}
`;
