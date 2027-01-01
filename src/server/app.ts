import type {
  IncomingMessage,
  RequestListener,
  ServerResponse,
} from 'node:http';
import {
  CHALLENGE_CSS,
  CHALLENGE_JS,
  renderChallengePage,
} from './challenge.js';
import type { ServerConfig } from './config.js';
import {
  HttpError,
  acceptsHtml,
  getClientIp,
  readJsonBody,
  sendJson,
  setSecurityHeaders,
} from './http.js';
import type { Logger } from './logger.js';
import { nullLogger } from './logger.js';
import { RateLimiter } from './ratelimit.js';
import {
  SESSION_COOKIE_NAME,
  generateSessionId,
  getRequestSession,
  isValidSessionId,
  parseCookies,
  serializeClearedSessionCookie,
  serializeSessionCookie,
} from './session.js';
import type { SessionStore } from './session.js';
import { serveGameBuild } from './static.js';
import { verifyTurnstile } from './turnstile.js';
import type { FetchLike, VerifyResult } from './turnstile.js';

export interface AppDeps {
  config: ServerConfig;
  /** Injected so tests can use deterministic siteverify doubles. */
  fetch: FetchLike;
  /** Injected clock (milliseconds since epoch). */
  now: () => number;
  sessions: SessionStore;
  generateSessionId?: () => string;
  logger?: Logger;
}

const MAX_TOKEN_LENGTH = 2048;

/** Only same-origin absolute paths are accepted as post-login targets. */
export function sanitizeNextPath(value: string | null): string {
  if (
    value !== null &&
    value.length <= 200 &&
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !value.includes('\\')
  ) {
    return value;
  }
  return '/';
}

function requireMethod(req: IncomingMessage, ...allowed: string[]): void {
  const method = req.method ?? 'GET';
  if (!allowed.includes(method)) {
    throw new HttpError(405, 'method_not_allowed', 'Method not allowed.', {
      Allow: allowed.join(', '),
    });
  }
}

function sendHtml(
  req: IncomingMessage,
  res: ServerResponse,
  html: string,
): void {
  setSecurityHeaders(res, 'challenge');
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(html),
  });
  res.end(req.method === 'HEAD' ? undefined : html);
}

function sendPublicAsset(
  req: IncomingMessage,
  res: ServerResponse,
  content: string,
  contentType: string,
): void {
  setSecurityHeaders(res, 'challenge');
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(content),
  });
  res.end(req.method === 'HEAD' ? undefined : content);
}

function extractToken(body: unknown): string {
  if (typeof body !== 'object' || body === null) {
    throw new HttpError(
      400,
      'invalid_request',
      'The request body must be a JSON object with a token.',
    );
  }
  const token = (body as Record<string, unknown>).token;
  if (
    typeof token !== 'string' ||
    token.length === 0 ||
    token.length > MAX_TOKEN_LENGTH
  ) {
    throw new HttpError(
      400,
      'invalid_request',
      'Missing or invalid verification token. Please try again.',
    );
  }
  return token;
}

/**
 * Creates the HTTP request handler for the game server.
 *
 * Public: /challenge (+ assets), /api/verify, /api/session, /api/logout,
 * /api/health. Everything else (game HTML, JS, CSS, assets) requires a valid
 * session cookie.
 */
export function createApp(deps: AppDeps): RequestListener {
  const { config } = deps;
  const logger = deps.logger ?? nullLogger;
  const generateId = deps.generateSessionId ?? generateSessionId;
  const limiter = new RateLimiter(config.rateLimit, deps.now);
  const challengePage = renderChallengePage({
    siteKey: config.turnstileSiteKey,
    action: config.turnstileAction,
  });

  const cookieSecureFor = (req: IncomingMessage): boolean => {
    if (config.cookieSecure) {
      return true;
    }
    return (
      config.trustProxy && req.headers['x-forwarded-proto'] === 'https'
    );
  };

  const handleVerify = async (
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    const ip = getClientIp(req, config.trustProxy);
    const limit = limiter.check(ip);
    if (!limit.allowed) {
      logger.warn('Verification rate limit exceeded for a client.');
      sendJson(
        res,
        429,
        {
          error: 'rate_limited',
          message:
            'Too many verification attempts. Please wait before trying again.',
        },
        { 'Retry-After': String(limit.retryAfterSeconds) },
      );
      return;
    }

    const body = await readJsonBody(req, config.maxBodyBytes);
    const token = extractToken(body);

    const result: VerifyResult = await verifyTurnstile(token, {
      fetch: deps.fetch,
      secretKey: config.turnstileSecretKey,
      expectedHostname: config.hostname,
      expectedAction: config.turnstileAction,
      timeoutMs: config.verifyTimeoutMs,
      remoteIp: ip,
      logger,
      allowTestKeys: config.allowTestKeys,
    });

    if (!result.ok) {
      switch (result.reason) {
        case 'failed':
        case 'hostname_mismatch':
        case 'action_mismatch':
          sendJson(res, 403, {
            error: result.reason === 'failed' ? 'verification_failed' : result.reason,
            message: 'Human verification failed. Please try again.',
          });
          return;
        case 'timeout':
          sendJson(res, 504, {
            error: 'verification_timeout',
            message: 'Verification timed out. Please try again.',
          });
          return;
        case 'invalid_response':
        case 'unavailable':
          sendJson(res, 502, {
            error: 'verification_unavailable',
            message: 'Verification is temporarily unavailable. Please try again.',
          });
          return;
      }
    }

    const session = deps.sessions.create(
      generateId(),
      deps.now(),
      config.sessionTtlMs,
    );
    logger.info('Human verification succeeded; session created.');
    sendJson(
      res,
      200,
      { ok: true, expiresAt: new Date(session.expiresAt).toISOString() },
      {
        'Set-Cookie': serializeSessionCookie(session.id, {
          ttlSeconds: Math.floor(config.sessionTtlMs / 1000),
          secure: cookieSecureFor(req),
        }),
      },
    );
  };

  const handleLogout = (req: IncomingMessage, res: ServerResponse): void => {
    const id = parseCookies(req.headers.cookie).get(SESSION_COOKIE_NAME);
    if (id !== undefined && isValidSessionId(id)) {
      deps.sessions.destroy(id);
    }
    logger.info('Session logout completed.');
    sendJson(
      res,
      200,
      { ok: true },
      { 'Set-Cookie': serializeClearedSessionCookie(cookieSecureFor(req)) },
    );
  };

  const handleSessionStatus = (
    req: IncomingMessage,
    res: ServerResponse,
  ): void => {
    const session = getRequestSession(req, deps.sessions, deps.now());
    if (session === undefined) {
      sendJson(res, 200, { authenticated: false });
      return;
    }
    sendJson(res, 200, {
      authenticated: true,
      expiresAt: new Date(session.expiresAt).toISOString(),
    });
  };

  const handleChallengePage = (
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
  ): void => {
    const session = getRequestSession(req, deps.sessions, deps.now());
    if (session !== undefined) {
      setSecurityHeaders(res, 'challenge');
      res.writeHead(303, {
        Location: sanitizeNextPath(url.searchParams.get('next')),
      });
      res.end();
      return;
    }
    sendHtml(req, res, challengePage);
  };

  const handle = async (
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://server.internal');
    } catch {
      throw new HttpError(400, 'bad_request', 'Invalid request URL.');
    }
    const pathname = url.pathname;

    if (pathname === '/api/health') {
      requireMethod(req, 'GET');
      sendJson(res, 200, { status: 'ok' });
      return;
    }
    if (pathname === '/api/session') {
      requireMethod(req, 'GET');
      handleSessionStatus(req, res);
      return;
    }
    if (pathname === '/api/verify') {
      requireMethod(req, 'POST');
      await handleVerify(req, res);
      return;
    }
    if (pathname === '/api/logout') {
      requireMethod(req, 'POST');
      handleLogout(req, res);
      return;
    }
    if (pathname.startsWith('/api/')) {
      throw new HttpError(404, 'not_found', 'Not found.');
    }

    if (pathname === '/challenge') {
      requireMethod(req, 'GET', 'HEAD');
      handleChallengePage(req, res, url);
      return;
    }
    if (pathname === '/challenge.js') {
      requireMethod(req, 'GET', 'HEAD');
      sendPublicAsset(req, res, CHALLENGE_JS, 'text/javascript; charset=utf-8');
      return;
    }
    if (pathname === '/challenge.css') {
      requireMethod(req, 'GET', 'HEAD');
      sendPublicAsset(req, res, CHALLENGE_CSS, 'text/css; charset=utf-8');
      return;
    }

    const session = getRequestSession(req, deps.sessions, deps.now());

    // Avoid noisy favicon failures on the public challenge page.
    if (pathname === '/favicon.ico' && session === undefined) {
      requireMethod(req, 'GET', 'HEAD');
      setSecurityHeaders(res, 'game');
      res.writeHead(204);
      res.end();
      return;
    }

    // Everything else is protected game content: HTML, JS, CSS and assets.
    requireMethod(req, 'GET', 'HEAD');
    if (session === undefined) {
      if (acceptsHtml(req)) {
        setSecurityHeaders(res, 'game');
        res.writeHead(303, {
          Location: `/challenge?next=${encodeURIComponent(pathname)}`,
        });
        res.end();
        return;
      }
      sendJson(res, 401, {
        error: 'authentication_required',
        message:
          'Please complete the human verification challenge to access the game.',
      });
      return;
    }
    await serveGameBuild(req, res, config.distDir, pathname);
  };

  const handleError = (
    error: unknown,
    req: IncomingMessage,
    res: ServerResponse,
  ): void => {
    let pathname: string;
    try {
      pathname = new URL(req.url ?? '/', 'http://server.internal').pathname;
    } catch {
      pathname = '';
    }
    if (res.headersSent) {
      res.destroy();
      return;
    }
    if (error instanceof HttpError) {
      if (pathname.startsWith('/api/')) {
        sendJson(
          res,
          error.status,
          { error: error.code, message: error.message },
          error.headers,
        );
      } else {
        setSecurityHeaders(res, 'game');
        res.writeHead(error.status, {
          'Content-Type': 'text/plain; charset=utf-8',
          ...error.headers,
        });
        res.end(error.message);
      }
      return;
    }
    logger.error(
      `Internal server error (${error instanceof Error ? error.name : 'unknown error'}).`,
    );
    sendJson(res, 500, {
      error: 'internal_error',
      message: 'Internal server error.',
    });
  };

  return (req: IncomingMessage, res: ServerResponse): void => {
    handle(req, res).catch((error: unknown) => {
      handleError(error, req, res);
    });
  };
}
