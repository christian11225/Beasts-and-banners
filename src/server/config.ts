import path from 'node:path';
import {
  OFFICIAL_TEST_SECRETS,
  OFFICIAL_TEST_SITE_KEYS,
} from './turnstile.js';

/** Environment-driven configuration for the game server. */
export interface RateLimitConfig {
  windowMs: number;
  max: number;
}

export interface ServerConfig {
  nodeEnv: string;
  host: string;
  port: number;
  /** Public origin, e.g. https://play.example.com. Used for cookie security. */
  publicOrigin: string;
  /** Hostname derived from publicOrigin; must match the Turnstile hostname. */
  hostname: string;
  turnstileSiteKey: string;
  turnstileSecretKey: string;
  turnstileAction: string;
  sessionTtlMs: number;
  trustProxy: boolean;
  /** Whether the session cookie carries the Secure attribute. */
  cookieSecure: boolean;
  verifyTimeoutMs: number;
  maxBodyBytes: number;
  rateLimit: RateLimitConfig;
  distDir: string;
  /** True only in explicit non-production modes (development/test). */
  allowTestKeys: boolean;
}

export const DEFAULT_PORT = 3000;
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_SESSION_TTL_SECONDS = 28800;
export const DEFAULT_TURNSTILE_ACTION = 'play';
export const DEFAULT_VERIFY_TIMEOUT_MS = 5000;
export const DEFAULT_MAX_BODY_BYTES = 8192;
export const DEFAULT_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
export const DEFAULT_RATE_LIMIT_MAX = 20;
export const MIN_SESSION_TTL_SECONDS = 60;
export const MAX_SESSION_TTL_SECONDS = 7 * 24 * 3600;

function fail(message: string): never {
  throw new Error(`Invalid server configuration: ${message}`);
}

function parseInteger(
  raw: string | undefined,
  fallback: number,
  name: string,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw === '') {
    return fallback;
  }
  if (!/^-?\d+$/.test(raw.trim())) {
    fail(`${name} must be an integer, got "${raw}".`);
  }
  const value = Number.parseInt(raw.trim(), 10);
  if (value < min || value > max) {
    fail(`${name} must be between ${min} and ${max}, got ${value}.`);
  }
  return value;
}

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw === '') {
    return fallback;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === '1' || normalized === 'true' || normalized === 'yes') {
    return true;
  }
  if (normalized === '0' || normalized === 'false' || normalized === 'no') {
    return false;
  }
  fail(`TRUST_PROXY must be 0 or 1, got "${raw}".`);
}

/**
 * Reads and validates configuration from environment variables.
 * Throws an Error with an English message when configuration is invalid.
 */
export function readConfig(
  env: NodeJS.ProcessEnv,
  options: { cwd?: string } = {},
): ServerConfig {
  const cwd = options.cwd ?? process.cwd();
  const nodeEnv = (env.NODE_ENV ?? 'production').trim() || 'production';

  const port = parseInteger(env.PORT, DEFAULT_PORT, 'PORT', 1, 65535);
  const host = (env.HOST ?? DEFAULT_HOST).trim() || DEFAULT_HOST;

  const publicOriginRaw = (
    env.PUBLIC_ORIGIN ?? `http://localhost:${port}`
  ).trim();
  let publicOriginUrl: URL;
  try {
    publicOriginUrl = new URL(publicOriginRaw);
  } catch {
    fail(`PUBLIC_ORIGIN must be a valid URL, got "${publicOriginRaw}".`);
  }
  if (
    publicOriginUrl.protocol !== 'http:' &&
    publicOriginUrl.protocol !== 'https:'
  ) {
    fail('PUBLIC_ORIGIN must use http or https.');
  }
  if (
    publicOriginUrl.pathname !== '/' ||
    publicOriginUrl.search !== '' ||
    publicOriginUrl.hash !== ''
  ) {
    fail('PUBLIC_ORIGIN must not contain a path, query or fragment.');
  }
  const publicOrigin = publicOriginUrl.origin;
  const hostname = publicOriginUrl.hostname;
  if (hostname === '') {
    fail('PUBLIC_ORIGIN must include a hostname.');
  }

  const turnstileSiteKey = (env.TURNSTILE_SITE_KEY ?? '').trim();
  const turnstileSecretKey = (env.TURNSTILE_SECRET_KEY ?? '').trim();
  if (turnstileSiteKey === '') {
    fail('TURNSTILE_SITE_KEY is required. See .env.example.');
  }
  if (turnstileSecretKey === '') {
    fail('TURNSTILE_SECRET_KEY is required. See .env.example.');
  }

  const turnstileAction = (
    env.TURNSTILE_ACTION ?? DEFAULT_TURNSTILE_ACTION
  ).trim();
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(turnstileAction)) {
    fail(
      'TURNSTILE_ACTION must be 1-32 characters of a-z, A-Z, 0-9, _ or -.',
    );
  }

  const sessionTtlSeconds = parseInteger(
    env.SESSION_TTL_SECONDS,
    DEFAULT_SESSION_TTL_SECONDS,
    'SESSION_TTL_SECONDS',
    MIN_SESSION_TTL_SECONDS,
    MAX_SESSION_TTL_SECONDS,
  );

  const trustProxy = parseBoolean(env.TRUST_PROXY, false);

  const verifyTimeoutMs = parseInteger(
    env.TURNSTILE_VERIFY_TIMEOUT_MS,
    DEFAULT_VERIFY_TIMEOUT_MS,
    'TURNSTILE_VERIFY_TIMEOUT_MS',
    250,
    30000,
  );
  const maxBodyBytes = parseInteger(
    env.MAX_BODY_BYTES,
    DEFAULT_MAX_BODY_BYTES,
    'MAX_BODY_BYTES',
    512,
    65536,
  );
  const rateLimit: RateLimitConfig = {
    windowMs: parseInteger(
      env.RATE_LIMIT_WINDOW_MS,
      DEFAULT_RATE_LIMIT_WINDOW_MS,
      'RATE_LIMIT_WINDOW_MS',
      1000,
      24 * 3600 * 1000,
    ),
    max: parseInteger(
      env.RATE_LIMIT_MAX,
      DEFAULT_RATE_LIMIT_MAX,
      'RATE_LIMIT_MAX',
      1,
      100000,
    ),
  };

  const distDir = path.resolve(cwd, (env.DIST_DIR ?? 'dist').trim() || 'dist');

  // Official Cloudflare test keys are accepted only in an explicit
  // non-production mode. Production refuses to start with them, so they can
  // never become a production bypass.
  const allowTestKeys = nodeEnv === 'development' || nodeEnv === 'test';
  const usesTestKeys =
    OFFICIAL_TEST_SECRETS.has(turnstileSecretKey) ||
    OFFICIAL_TEST_SITE_KEYS.has(turnstileSiteKey);
  if (usesTestKeys && !allowTestKeys) {
    fail(
      `Cloudflare Turnstile test keys are only allowed when NODE_ENV is "development" or "test" (current NODE_ENV="${nodeEnv}"). Refusing to start with test keys in production.`,
    );
  }

  return {
    nodeEnv,
    host,
    port,
    publicOrigin,
    hostname,
    turnstileSiteKey,
    turnstileSecretKey,
    turnstileAction,
    sessionTtlMs: sessionTtlSeconds * 1000,
    trustProxy,
    cookieSecure: publicOriginUrl.protocol === 'https:',
    verifyTimeoutMs,
    maxBodyBytes,
    rateLimit,
    distDir,
    allowTestKeys,
  };
}
