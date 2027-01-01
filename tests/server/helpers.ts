import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../../src/server/app.js';
import type { AppDeps } from '../../src/server/app.js';
import type { ServerConfig } from '../../src/server/config.js';
import type { Logger } from '../../src/server/logger.js';
import { InMemorySessionStore } from '../../src/server/session.js';
import type {
  FetchInitLike,
  FetchLike,
} from '../../src/server/turnstile.js';

export const TEST_HOSTNAME = 'game.example.com';
export const TEST_ACTION = 'play';
export const TEST_SITE_KEY = 'test-site-key';
export const TEST_SECRET_KEY = 'test-secret-key';

export function makeTestConfig(
  distDir: string,
  overrides: Partial<ServerConfig> = {},
): ServerConfig {
  return {
    nodeEnv: 'test',
    host: '127.0.0.1',
    port: 0,
    publicOrigin: `https://${TEST_HOSTNAME}`,
    hostname: TEST_HOSTNAME,
    turnstileSiteKey: TEST_SITE_KEY,
    turnstileSecretKey: TEST_SECRET_KEY,
    turnstileAction: TEST_ACTION,
    sessionTtlMs: 3600_000,
    trustProxy: false,
    cookieSecure: true,
    verifyTimeoutMs: 1000,
    maxBodyBytes: 4096,
    rateLimit: { windowMs: 60_000, max: 100 },
    distDir,
    allowTestKeys: true,
    ...overrides,
  };
}

export interface DistFixture {
  dir: string;
  cleanup: () => void;
}

/** Creates a minimal Vite-build-shaped directory tree. */
export function createDistFixture(): DistFixture {
  const dir = mkdtempSync(path.join(tmpdir(), 'bb-dist-'));
  mkdirSync(path.join(dir, 'assets'), { recursive: true });
  writeFileSync(
    path.join(dir, 'index.html'),
    '<!doctype html><html><head><title>Beasts & Banners</title></head>' +
      '<body><div id="app"></div>' +
      '<script type="module" src="/assets/game.js"></script></body></html>',
  );
  writeFileSync(path.join(dir, 'assets', 'game.js'), 'console.log("game");\n');
  writeFileSync(path.join(dir, 'assets', 'game.css'), 'body { margin: 0; }\n');
  return {
    dir,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

export interface SiteverifyCall {
  url: string;
  init: FetchInitLike;
  body: URLSearchParams;
}

export interface TestContext {
  baseUrl: string;
  config: ServerConfig;
  deps: AppDeps;
  clock: { now: number; advance: (ms: number) => void };
  siteverifyCalls: SiteverifyCall[];
  logMessages: string[];
  setSiteverifyHandler: (
    handler: (body: URLSearchParams) => unknown | Promise<unknown>,
  ) => void;
  close: () => Promise<void>;
  cleanup: () => void;
}

export interface TestServerOptions {
  config?: Partial<ServerConfig>;
  fetchHandler?: (body: URLSearchParams) => unknown | Promise<unknown>;
}

/**
 * Starts the app on an ephemeral port with an injected clock, an in-memory
 * session store, a recording logger and a scriptable siteverify double.
 */
export async function startTestServer(
  options: TestServerOptions = {},
): Promise<TestContext> {
  const fixture = createDistFixture();
  const clock = {
    now: 1_700_000_000_000,
    advance(ms: number): void {
      this.now += ms;
    },
  };
  const config = makeTestConfig(fixture.dir, options.config);
  const siteverifyCalls: SiteverifyCall[] = [];
  let handler: (body: URLSearchParams) => unknown | Promise<unknown> =
    options.fetchHandler ??
    (() => ({
      success: true,
      hostname: config.hostname,
      action: config.turnstileAction,
    }));

  const fetchDouble: FetchLike = async (url, init) => {
    const body = new URLSearchParams(init.body);
    siteverifyCalls.push({ url, init, body });
    const payload = await handler(body);
    return {
      ok: true,
      status: 200,
      json: async () => payload,
    };
  };

  const logMessages: string[] = [];
  const logger: Logger = {
    info: (message) => logMessages.push(message),
    warn: (message) => logMessages.push(message),
    error: (message) => logMessages.push(message),
  };

  let idCounter = 0;
  const deps: AppDeps = {
    config,
    fetch: fetchDouble,
    now: () => clock.now,
    sessions: new InMemorySessionStore(),
    generateSessionId: () => {
      idCounter += 1;
      // 13 + 30 = 43 characters, matching the session id pattern.
      return `test-session-${String(idCounter).padStart(30, '0')}`;
    },
    logger,
  };

  const server = createServer(createApp(deps));
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    config,
    deps,
    clock,
    siteverifyCalls,
    logMessages,
    setSiteverifyHandler(next) {
      handler = next;
    },
    close: async () => {
      const closed = new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      server.closeAllConnections();
      await closed;
    },
    cleanup: () => fixture.cleanup(),
  };
}

/** Runs a test body against a fresh server and always tears it down. */
export async function withTestServer(
  options: TestServerOptions,
  fn: (ctx: TestContext) => Promise<void>,
): Promise<void> {
  const ctx = await startTestServer(options);
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
    ctx.cleanup();
  }
}

/** Extracts the `name=value` pair from a Set-Cookie header. */
export function cookiePairFrom(setCookie: string | null): string {
  if (setCookie === null) {
    throw new Error('Expected a Set-Cookie header.');
  }
  return setCookie.split(';')[0] ?? '';
}

export function firstSetCookie(res: Response): string | null {
  const cookies = res.headers.getSetCookie();
  return cookies.length > 0 ? (cookies[0] ?? null) : null;
}

/** Posts a verification token to /api/verify. */
export function postVerify(
  ctx: TestContext,
  token: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(`${ctx.baseUrl}/api/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ token }),
  });
}

/** Verifies a token and returns the session cookie pair. */
export async function verifyAndGetCookie(
  ctx: TestContext,
  token = 'valid-token',
): Promise<string> {
  const res = await postVerify(ctx, token);
  if (res.status !== 200) {
    throw new Error(`Expected verify to succeed, got ${res.status}.`);
  }
  return cookiePairFrom(firstSetCookie(res));
}
