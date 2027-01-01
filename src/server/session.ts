import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

/** Name of the session cookie. */
export const SESSION_COOKIE_NAME = 'bb_session';

/** Session identifiers are 32 random bytes, base64url-encoded (43 chars). */
export const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface SessionData {
  id: string;
  createdAt: number;
  expiresAt: number;
}

/**
 * Session store abstraction. The clock is injected by the caller so expiry
 * behaviour is deterministic in tests.
 */
export interface SessionStore {
  get(id: string, now: number): SessionData | undefined;
  create(id: string, now: number, ttlMs: number): SessionData;
  destroy(id: string): void;
}

/** In-memory session store. Sessions do not survive a restart. */
export class InMemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, SessionData>();

  get(id: string, now: number): SessionData | undefined {
    const session = this.sessions.get(id);
    if (session === undefined) {
      return undefined;
    }
    if (session.expiresAt <= now) {
      this.sessions.delete(id);
      return undefined;
    }
    return session;
  }

  create(id: string, now: number, ttlMs: number): SessionData {
    const session: SessionData = {
      id,
      createdAt: now,
      expiresAt: now + ttlMs,
    };
    this.sessions.set(id, session);
    this.sweep(now);
    return session;
  }

  destroy(id: string): void {
    this.sessions.delete(id);
  }

  get size(): number {
    return this.sessions.size;
  }

  /** Opportunistic cleanup of expired sessions. */
  private sweep(now: number): void {
    if (this.sessions.size < 1024) {
      return;
    }
    for (const [id, session] of this.sessions) {
      if (session.expiresAt <= now) {
        this.sessions.delete(id);
      }
    }
  }
}

export function generateSessionId(): string {
  return randomBytes(32).toString('base64url');
}

export function isValidSessionId(id: string): boolean {
  return SESSION_ID_PATTERN.test(id);
}

export interface SessionCookieOptions {
  /** Max-Age in seconds. */
  ttlSeconds: number;
  secure: boolean;
}

/** Serializes the session cookie: HttpOnly, SameSite=Strict, expiring. */
export function serializeSessionCookie(
  id: string,
  options: SessionCookieOptions,
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${id}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${Math.max(0, Math.floor(options.ttlSeconds))}`,
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

/** Serializes an immediately-expiring cookie to clear the session. */
export function serializeClearedSessionCookie(secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=0',
  ];
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

/** Parses the Cookie header into a decoded key/value map. */
export function parseCookies(
  header: string | undefined,
): Map<string, string> {
  const cookies = new Map<string, string>();
  if (header === undefined) {
    return cookies;
  }
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) {
      continue;
    }
    const name = part.slice(0, index).trim();
    const rawValue = part.slice(index + 1).trim();
    if (name === '') {
      continue;
    }
    try {
      cookies.set(name, decodeURIComponent(rawValue));
    } catch {
      cookies.set(name, rawValue);
    }
  }
  return cookies;
}

/**
 * Resolves the session for a request. Returns undefined when the cookie is
 * missing, malformed, unknown or expired.
 */
export function getRequestSession(
  req: IncomingMessage,
  store: SessionStore,
  now: number,
): SessionData | undefined {
  const cookies = parseCookies(req.headers.cookie);
  const id = cookies.get(SESSION_COOKIE_NAME);
  if (id === undefined || !isValidSessionId(id)) {
    return undefined;
  }
  return store.get(id, now);
}
