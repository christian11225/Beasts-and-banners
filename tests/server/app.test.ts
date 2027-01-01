import { request as httpRequest } from 'node:http';
import { describe, expect, it } from 'vitest';
import { SITEVERIFY_URL } from '../../src/server/turnstile.js';
import {
  cookiePairFrom,
  firstSetCookie,
  postVerify,
  verifyAndGetCookie,
  withTestServer,
} from './helpers.js';
import type { TestContext } from './helpers.js';

function get(ctx: TestContext, path: string, headers: Record<string, string> = {}) {
  return fetch(`${ctx.baseUrl}${path}`, { redirect: 'manual', headers });
}

describe('public challenge page', () => {
  it('serves the Turnstile challenge page without a session', async () => {
    await withTestServer({}, async (ctx) => {
      const res = await get(ctx, '/challenge');
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/html');
      const html = await res.text();
      expect(html).toContain('Human verification');
      expect(html).toContain('cf-turnstile');
      expect(html).toContain(`data-sitekey="${ctx.config.turnstileSiteKey}"`);
      expect(html).toContain(`data-action="${ctx.config.turnstileAction}"`);
      expect(html).toContain('challenges.cloudflare.com/turnstile/v0/api.js');
      // The challenge page must not leak game markup.
      expect(html).not.toContain('<div id="app">');
    });
  });

  it('serves the public challenge JS and CSS', async () => {
    await withTestServer({}, async (ctx) => {
      const js = await get(ctx, '/challenge.js');
      expect(js.status).toBe(200);
      expect(js.headers.get('content-type')).toContain('text/javascript');
      expect(await js.text()).toContain('/api/verify');
      const css = await get(ctx, '/challenge.css');
      expect(css.status).toBe(200);
      expect(css.headers.get('content-type')).toContain('text/css');
    });
  });

  it('sets no-store and security headers on the challenge page', async () => {
    await withTestServer({}, async (ctx) => {
      const res = await get(ctx, '/challenge');
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('cdn-cache-control')).toBe('no-store');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('x-frame-options')).toBe('DENY');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      const csp = res.headers.get('content-security-policy') ?? '';
      expect(csp).toContain('https://challenges.cloudflare.com');
      expect(csp).toContain('frame-ancestors');
    });
  });

  it('answers /api/health without a session', async () => {
    await withTestServer({}, async (ctx) => {
      const res = await get(ctx, '/api/health');
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: 'ok' });
    });
  });

  it('answers /favicon.ico with 204 instead of an error page', async () => {
    await withTestServer({}, async (ctx) => {
      const res = await get(ctx, '/favicon.ico');
      expect(res.status).toBe(204);
    });
  });
});

describe('protected game content', () => {
  it('redirects browser navigations to /challenge when there is no session', async () => {
    await withTestServer({}, async (ctx) => {
      const res = await get(ctx, '/', { Accept: 'text/html' });
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe('/challenge?next=%2F');
      expect(res.headers.get('cache-control')).toBe('no-store');
    });
  });

  it('returns 401 for game assets without a session', async () => {
    await withTestServer({}, async (ctx) => {
      for (const path of ['/assets/game.js', '/assets/game.css', '/index.html']) {
        const res = await get(ctx, path);
        expect(res.status).toBe(401);
        const body = await res.json();
        expect(body.error).toBe('authentication_required');
        expect(body.message).toMatch(/verification/i);
      }
    });
  });

  it('serves the game HTML, JS and CSS with a valid session', async () => {
    await withTestServer({}, async (ctx) => {
      const cookie = await verifyAndGetCookie(ctx);
      const headers = { Cookie: cookie };

      const index = await get(ctx, '/', { ...headers, Accept: 'text/html' });
      expect(index.status).toBe(200);
      expect(index.headers.get('content-type')).toContain('text/html');
      expect(await index.text()).toContain('<div id="app">');

      const js = await get(ctx, '/assets/game.js', headers);
      expect(js.status).toBe(200);
      expect(js.headers.get('content-type')).toContain('text/javascript');
      expect(await js.text()).toBe('console.log("game");\n');

      const css = await get(ctx, '/assets/game.css', headers);
      expect(css.status).toBe(200);
      expect(css.headers.get('content-type')).toContain('text/css');

      // Protected responses must not be cached by shared caches.
      expect(js.headers.get('cache-control')).toBe('no-store');
      expect(js.headers.get('cdn-cache-control')).toBe('no-store');
      expect(js.headers.get('x-content-type-options')).toBe('nosniff');
      const csp = js.headers.get('content-security-policy') ?? '';
      expect(csp).toContain("default-src 'self'");
    });
  });

  it('supports HEAD and SPA fallback for extensionless paths', async () => {
    await withTestServer({}, async (ctx) => {
      const cookie = await verifyAndGetCookie(ctx);
      const head = await fetch(`${ctx.baseUrl}/`, {
        method: 'HEAD',
        headers: { Cookie: cookie },
      });
      expect(head.status).toBe(200);
      expect(Number(head.headers.get('content-length'))).toBeGreaterThan(0);
      expect(await head.text()).toBe('');

      const fallback = await get(ctx, '/skirmish', {
        Cookie: cookie,
        Accept: 'text/html',
      });
      expect(fallback.status).toBe(200);
      expect(await fallback.text()).toContain('<div id="app">');
    });
  });

  it('returns 404 for missing assets with a session', async () => {
    await withTestServer({}, async (ctx) => {
      const cookie = await verifyAndGetCookie(ctx);
      const res = await get(ctx, '/assets/missing.js', { Cookie: cookie });
      expect(res.status).toBe(404);
    });
  });

  it('blocks path traversal attempts even with a session', async () => {
    await withTestServer({}, async (ctx) => {
      const cookie = await verifyAndGetCookie(ctx);
      const attempts = [
        '/%2e%2e/package.json',
        '/assets/%2e%2e/%2e%2e/package.json',
        '/assets/..%2f..%2fpackage.json',
        '/..%5cpackage.json',
        '/%00index.html',
      ];
      for (const path of attempts) {
        const res = await get(ctx, path, { Cookie: cookie });
        expect(res.status).toBeGreaterThanOrEqual(400);
        expect(res.status).toBeLessThan(500);
        expect(await res.text()).not.toContain('"name"');
      }
    });
  });

  it('rejects unsupported methods with 405 and an Allow header', async () => {
    await withTestServer({}, async (ctx) => {
      const cookie = await verifyAndGetCookie(ctx);
      const post = await fetch(`${ctx.baseUrl}/`, {
        method: 'POST',
        headers: { Cookie: cookie },
      });
      expect(post.status).toBe(405);
      expect(post.headers.get('allow')).toBe('GET, HEAD');

      const getVerify = await get(ctx, '/api/verify');
      expect(getVerify.status).toBe(405);
      expect(getVerify.headers.get('allow')).toBe('POST');
    });
  });
});

describe('POST /api/verify', () => {
  it('creates a session cookie with Secure, HttpOnly, SameSite=Strict and expiry', async () => {
    await withTestServer({}, async (ctx) => {
      const res = await postVerify(ctx, 'valid-token');
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true });

      const setCookie = firstSetCookie(res) ?? '';
      expect(setCookie).toContain('bb_session=');
      expect(setCookie).toContain('Path=/');
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Strict');
      expect(setCookie).toContain('Secure');
      expect(setCookie).toContain('Max-Age=3600');

      // The server called the official siteverify endpoint exactly once.
      expect(ctx.siteverifyCalls).toHaveLength(1);
      const call = ctx.siteverifyCalls[0]!;
      expect(call.url).toBe(SITEVERIFY_URL);
      expect(call.body.get('secret')).toBe(ctx.config.turnstileSecretKey);
      expect(call.body.get('response')).toBe('valid-token');
    });
  });

  it('rejects an invalid token without setting a cookie', async () => {
    await withTestServer(
      {
        fetchHandler: () => ({
          success: false,
          'error-codes': ['invalid-input-response'],
        }),
      },
      async (ctx) => {
        const res = await postVerify(ctx, 'bad-token');
        expect(res.status).toBe(403);
        expect((await res.json()).error).toBe('verification_failed');
        expect(firstSetCookie(res)).toBeNull();

        const asset = await get(ctx, '/assets/game.js');
        expect(asset.status).toBe(401);
      },
    );
  });

  it('rejects a wrong hostname', async () => {
    await withTestServer(
      {
        fetchHandler: () => ({
          success: true,
          hostname: 'attacker.example.net',
          action: 'play',
        }),
      },
      async (ctx) => {
        const res = await postVerify(ctx, 'token');
        expect(res.status).toBe(403);
        expect((await res.json()).error).toBe('hostname_mismatch');
        expect(firstSetCookie(res)).toBeNull();
      },
    );
  });

  it('rejects a wrong action', async () => {
    await withTestServer(
      {
        fetchHandler: () => ({
          success: true,
          hostname: 'game.example.com',
          action: 'login',
        }),
      },
      async (ctx) => {
        const res = await postVerify(ctx, 'token');
        expect(res.status).toBe(403);
        expect((await res.json()).error).toBe('action_mismatch');
        expect(firstSetCookie(res)).toBeNull();
      },
    );
  });

  it('fails closed when siteverify is unreachable', async () => {
    await withTestServer(
      {
        fetchHandler: () => {
          throw new Error('network unreachable');
        },
      },
      async (ctx) => {
        const res = await postVerify(ctx, 'token');
        expect(res.status).toBe(502);
        const body = await res.json();
        expect(body.error).toBe('verification_unavailable');
        expect(body.message).toMatch(/try again/i);
        expect(firstSetCookie(res)).toBeNull();
      },
    );
  });

  it('fails closed when siteverify times out', async () => {
    await withTestServer(
      {
        config: { verifyTimeoutMs: 50 },
        fetchHandler: () => new Promise(() => {}),
      },
      async (ctx) => {
        const res = await postVerify(ctx, 'token');
        expect(res.status).toBe(504);
        expect((await res.json()).error).toBe('verification_timeout');
        expect(firstSetCookie(res)).toBeNull();
      },
    );
  });

  it('validates content type, JSON shape and token presence', async () => {
    await withTestServer({}, async (ctx) => {
      const wrongType = await fetch(`${ctx.baseUrl}/api/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: 'token',
      });
      expect(wrongType.status).toBe(415);

      const badJson = await fetch(`${ctx.baseUrl}/api/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{not json',
      });
      expect(badJson.status).toBe(400);
      expect((await badJson.json()).error).toBe('invalid_json');

      const noToken = await fetch(`${ctx.baseUrl}/api/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(noToken.status).toBe(400);
      expect((await noToken.json()).error).toBe('invalid_request');

      expect(ctx.siteverifyCalls).toHaveLength(0);
    });
  });

  it('rejects oversize bodies with 413', async () => {
    await withTestServer(
      { config: { maxBodyBytes: 1024 } },
      async (ctx) => {
        const res = await postVerify(ctx, 'x'.repeat(5000));
        expect(res.status).toBe(413);
        expect((await res.json()).error).toBe('body_too_large');
        expect(ctx.siteverifyCalls).toHaveLength(0);
      },
    );
  });

  it('rejects chunked bodies that exceed the limit mid-stream', async () => {
    await withTestServer(
      { config: { maxBodyBytes: 1024 } },
      async (ctx) => {
        const url = new URL(`${ctx.baseUrl}/api/verify`);
        const status = await new Promise<number>((resolve, reject) => {
          const req = httpRequest(
            {
              hostname: url.hostname,
              port: url.port,
              path: '/api/verify',
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Transfer-Encoding': 'chunked',
              },
            },
            (res) => {
              res.resume();
              res.on('end', () => resolve(res.statusCode ?? 0));
            },
          );
          req.on('error', reject);
          req.write('{"token":"' + 'y'.repeat(900));
          req.write('y'.repeat(900) + '"}');
          req.end();
        });
        expect(status).toBe(413);
      },
    );
  });

  it('rate limits repeated verification attempts with Retry-After', async () => {
    await withTestServer(
      { config: { rateLimit: { windowMs: 60_000, max: 2 } } },
      async (ctx) => {
        const first = await postVerify(ctx, 'token-1');
        const second = await postVerify(ctx, 'token-2');
        expect(first.status).toBe(200);
        expect(second.status).toBe(200);

        const third = await postVerify(ctx, 'token-3');
        expect(third.status).toBe(429);
        expect((await third.json()).error).toBe('rate_limited');
        expect(Number(third.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
        // Rate limited requests never reach siteverify.
        expect(ctx.siteverifyCalls).toHaveLength(2);
      },
    );
  });

  it('keeps separate rate limit buckets per forwarded client when TRUST_PROXY=1', async () => {
    await withTestServer(
      {
        config: { trustProxy: true, rateLimit: { windowMs: 60_000, max: 1 } },
      },
      async (ctx) => {
        const a1 = await postVerify(ctx, 't', { 'X-Forwarded-For': '198.51.100.1' });
        const b1 = await postVerify(ctx, 't', { 'X-Forwarded-For': '198.51.100.2' });
        expect(a1.status).toBe(200);
        expect(b1.status).toBe(200);
        const a2 = await postVerify(ctx, 't', { 'X-Forwarded-For': '198.51.100.1' });
        expect(a2.status).toBe(429);
      },
    );
  });

  it('never writes the token to the logs', async () => {
    await withTestServer({}, async (ctx) => {
      const secretToken = 'token-that-must-not-be-logged';
      await postVerify(ctx, secretToken);
      ctx.setSiteverifyHandler(() => ({ success: false }));
      await postVerify(ctx, secretToken);
      expect(ctx.logMessages.length).toBeGreaterThan(0);
      expect(ctx.logMessages.join('\n')).not.toContain(secretToken);
    });
  });
});

describe('explicit non-production test mode', () => {
  it('accepts the Cloudflare dummy response with official test keys when allowTestKeys is set', async () => {
    await withTestServer(
      {
        config: {
          allowTestKeys: true,
          turnstileSecretKey: '1x0000000000000000000000000000000AA',
        },
        fetchHandler: () => ({ success: true, hostname: 'example.com' }),
      },
      async (ctx) => {
        const res = await postVerify(ctx, 'XXXX.DUMMY.TOKEN.XXXX');
        expect(res.status).toBe(200);
        expect(firstSetCookie(res)).not.toBeNull();
        const cookie = cookiePairFrom(firstSetCookie(res));
        const game = await get(ctx, '/assets/game.js', { Cookie: cookie });
        expect(game.status).toBe(200);
      },
    );
  });

  it('still rejects the dummy response when allowTestKeys is false', async () => {
    await withTestServer(
      {
        config: {
          allowTestKeys: false,
          turnstileSecretKey: '1x0000000000000000000000000000000AA',
        },
        fetchHandler: () => ({ success: true, hostname: 'example.com' }),
      },
      async (ctx) => {
        const res = await postVerify(ctx, 'XXXX.DUMMY.TOKEN.XXXX');
        expect(res.status).toBe(403);
        expect(firstSetCookie(res)).toBeNull();
      },
    );
  });
});

describe('session status and logout', () => {
  it('reports unauthenticated without a cookie and authenticated with one', async () => {
    await withTestServer({}, async (ctx) => {
      const anonymous = await get(ctx, '/api/session');
      expect(anonymous.status).toBe(200);
      expect(await anonymous.json()).toEqual({ authenticated: false });
      expect(anonymous.headers.get('cache-control')).toBe('no-store');

      const cookie = await verifyAndGetCookie(ctx);
      const authenticated = await get(ctx, '/api/session', { Cookie: cookie });
      const body = await authenticated.json();
      expect(body.authenticated).toBe(true);
      expect(typeof body.expiresAt).toBe('string');
    });
  });

  it('rejects an expired session', async () => {
    await withTestServer({}, async (ctx) => {
      const cookie = await verifyAndGetCookie(ctx);
      ctx.clock.advance(ctx.config.sessionTtlMs + 1000);

      const status = await get(ctx, '/api/session', { Cookie: cookie });
      expect(await status.json()).toEqual({ authenticated: false });

      const page = await get(ctx, '/', { Cookie: cookie, Accept: 'text/html' });
      expect(page.status).toBe(303);
      const asset = await get(ctx, '/assets/game.js', { Cookie: cookie });
      expect(asset.status).toBe(401);
    });
  });

  it('ignores forged session cookies', async () => {
    await withTestServer({}, async (ctx) => {
      const forged = `bb_session=${'f'.repeat(43)}`;
      const res = await get(ctx, '/assets/game.js', { Cookie: forged });
      expect(res.status).toBe(401);
      const status = await get(ctx, '/api/session', { Cookie: forged });
      expect(await status.json()).toEqual({ authenticated: false });
    });
  });

  it('logs out by destroying the session and clearing the cookie', async () => {
    await withTestServer({}, async (ctx) => {
      const cookie = await verifyAndGetCookie(ctx);
      const logout = await fetch(`${ctx.baseUrl}/api/logout`, {
        method: 'POST',
        headers: { Cookie: cookie },
      });
      expect(logout.status).toBe(200);
      expect(await logout.json()).toEqual({ ok: true });
      const cleared = firstSetCookie(logout) ?? '';
      expect(cleared).toContain('bb_session=;');
      expect(cleared).toContain('Max-Age=0');

      const after = await get(ctx, '/assets/game.js', { Cookie: cookie });
      expect(after.status).toBe(401);
    });
  });

  it('redirects authenticated users away from /challenge with a safe next path', async () => {
    await withTestServer({}, async (ctx) => {
      const cookie = await verifyAndGetCookie(ctx);

      const plain = await get(ctx, '/challenge', { Cookie: cookie });
      expect(plain.status).toBe(303);
      expect(plain.headers.get('location')).toBe('/');

      const internal = await get(ctx, '/challenge?next=%2Fskirmish', {
        Cookie: cookie,
      });
      expect(internal.headers.get('location')).toBe('/skirmish');

      for (const evil of [
        'https://evil.example.com',
        '//evil.example.com',
        '/\\evil.example.com',
      ]) {
        const res = await get(ctx, `/challenge?next=${encodeURIComponent(evil)}`, {
          Cookie: cookie,
        });
        expect(res.headers.get('location')).toBe('/');
      }
    });
  });
});

describe('cookie security behind a trusted proxy', () => {
  it('marks the cookie Secure when X-Forwarded-Proto is https and TRUST_PROXY=1', async () => {
    await withTestServer(
      {
        config: {
          publicOrigin: 'http://localhost:3000',
          hostname: 'localhost',
          cookieSecure: false,
          trustProxy: true,
        },
        fetchHandler: () => ({
          success: true,
          hostname: 'localhost',
          action: 'play',
        }),
      },
      async (ctx) => {
        const insecure = await postVerify(ctx, 'token');
        expect(firstSetCookie(insecure) ?? '').not.toContain('Secure');

        const secure = await postVerify(ctx, 'token', {
          'X-Forwarded-Proto': 'https',
        });
        expect(firstSetCookie(secure) ?? '').toContain('Secure');
      },
    );
  });
});

describe('session cookie contents', () => {
  it('uses an opaque random-looking id, not user data', async () => {
    await withTestServer({}, async (ctx) => {
      const res = await postVerify(ctx, 'token');
      const pair = cookiePairFrom(firstSetCookie(res));
      const value = pair.split('=')[1] ?? '';
      expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    });
  });
});
