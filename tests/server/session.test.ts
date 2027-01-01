import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import {
  InMemorySessionStore,
  SESSION_COOKIE_NAME,
  generateSessionId,
  getRequestSession,
  isValidSessionId,
  parseCookies,
  serializeClearedSessionCookie,
  serializeSessionCookie,
} from '../../src/server/session.js';

function requestWithCookie(cookie: string | undefined): IncomingMessage {
  return { headers: cookie === undefined ? {} : { cookie } } as IncomingMessage;
}

describe('InMemorySessionStore', () => {
  it('creates and retrieves a session', () => {
    const store = new InMemorySessionStore();
    const created = store.create('abc', 1000, 5000);
    expect(created.expiresAt).toBe(6000);
    expect(store.get('abc', 1000)).toEqual(created);
    expect(store.get('abc', 5999)).toEqual(created);
  });

  it('expires sessions deterministically with the injected clock', () => {
    const store = new InMemorySessionStore();
    store.create('abc', 1000, 5000);
    expect(store.get('abc', 6000)).toBeUndefined();
    expect(store.size).toBe(0);
  });

  it('destroys sessions on logout', () => {
    const store = new InMemorySessionStore();
    store.create('abc', 1000, 5000);
    store.destroy('abc');
    expect(store.get('abc', 1000)).toBeUndefined();
  });

  it('returns undefined for unknown ids', () => {
    const store = new InMemorySessionStore();
    expect(store.get('nope', 1000)).toBeUndefined();
  });
});

describe('session ids', () => {
  it('generates unique ids in the expected format', () => {
    const a = generateSessionId();
    const b = generateSessionId();
    expect(a).not.toBe(b);
    expect(isValidSessionId(a)).toBe(true);
    expect(a).toHaveLength(43);
  });

  it('rejects malformed ids', () => {
    expect(isValidSessionId('short')).toBe(false);
    expect(isValidSessionId('a'.repeat(43) + '!')).toBe(false);
    expect(isValidSessionId('a'.repeat(42))).toBe(false);
    expect(isValidSessionId('a'.repeat(43))).toBe(true);
  });
});

describe('session cookies', () => {
  it('serializes a Secure HttpOnly SameSite=Strict expiring cookie', () => {
    const cookie = serializeSessionCookie('id123', {
      ttlSeconds: 3600,
      secure: true,
    });
    expect(cookie).toContain(`${SESSION_COOKIE_NAME}=id123`);
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Max-Age=3600');
    expect(cookie).toContain('Secure');
  });

  it('omits Secure for plain-http local development origins', () => {
    const cookie = serializeSessionCookie('id123', {
      ttlSeconds: 3600,
      secure: false,
    });
    expect(cookie).not.toContain('Secure');
  });

  it('serializes a cleared cookie with Max-Age=0', () => {
    const cookie = serializeClearedSessionCookie(true);
    expect(cookie).toContain(`${SESSION_COOKIE_NAME}=;`);
    expect(cookie).toContain('Max-Age=0');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
  });

  it('parses cookie headers', () => {
    const cookies = parseCookies('a=1; bb_session=xyz%20123; broken; =empty');
    expect(cookies.get('a')).toBe('1');
    expect(cookies.get('bb_session')).toBe('xyz 123');
    expect(cookies.has('broken')).toBe(false);
    expect(parseCookies(undefined).size).toBe(0);
  });
});

describe('getRequestSession', () => {
  it('returns the session for a valid cookie', () => {
    const store = new InMemorySessionStore();
    const id = generateSessionId();
    store.create(id, 1000, 5000);
    const req = requestWithCookie(`${SESSION_COOKIE_NAME}=${id}`);
    expect(getRequestSession(req, store, 2000)?.id).toBe(id);
  });

  it('returns undefined without a cookie, with a malformed id or when expired', () => {
    const store = new InMemorySessionStore();
    const id = generateSessionId();
    store.create(id, 1000, 5000);
    expect(getRequestSession(requestWithCookie(undefined), store, 2000)).toBeUndefined();
    expect(
      getRequestSession(requestWithCookie(`${SESSION_COOKIE_NAME}=bogus`), store, 2000),
    ).toBeUndefined();
    expect(
      getRequestSession(requestWithCookie(`${SESSION_COOKIE_NAME}=${id}`), store, 6000),
    ).toBeUndefined();
  });

  it('returns undefined for an unknown but well-formed id', () => {
    const store = new InMemorySessionStore();
    const req = requestWithCookie(`${SESSION_COOKIE_NAME}=${'z'.repeat(43)}`);
    expect(getRequestSession(req, store, 1000)).toBeUndefined();
  });
});
