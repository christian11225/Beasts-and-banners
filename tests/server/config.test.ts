import { describe, expect, it } from 'vitest';
import { readConfig } from '../../src/server/config.js';
import {
  OFFICIAL_TEST_SECRETS,
  OFFICIAL_TEST_SITE_KEYS,
} from '../../src/server/turnstile.js';

const BASE_ENV: NodeJS.ProcessEnv = {
  TURNSTILE_SITE_KEY: 'some-site-key',
  TURNSTILE_SECRET_KEY: 'some-secret-key',
};

describe('readConfig', () => {
  it('applies documented defaults', () => {
    const config = readConfig({ ...BASE_ENV }, { cwd: '/srv/app' });
    expect(config.port).toBe(3000);
    expect(config.host).toBe('127.0.0.1');
    expect(config.publicOrigin).toBe('http://localhost:3000');
    expect(config.hostname).toBe('localhost');
    expect(config.turnstileAction).toBe('play');
    expect(config.sessionTtlMs).toBe(28800 * 1000);
    expect(config.trustProxy).toBe(false);
    expect(config.cookieSecure).toBe(false);
    expect(config.nodeEnv).toBe('production');
    expect(config.allowTestKeys).toBe(false);
    expect(config.distDir).toBe('/srv/app/dist');
    expect(config.verifyTimeoutMs).toBe(5000);
    expect(config.maxBodyBytes).toBe(8192);
  });

  it('derives hostname and cookie security from an https public origin', () => {
    const config = readConfig({
      ...BASE_ENV,
      PUBLIC_ORIGIN: 'https://play.example.com',
    });
    expect(config.hostname).toBe('play.example.com');
    expect(config.publicOrigin).toBe('https://play.example.com');
    expect(config.cookieSecure).toBe(true);
  });

  it('rejects a public origin with a path', () => {
    expect(() =>
      readConfig({ ...BASE_ENV, PUBLIC_ORIGIN: 'https://example.com/game' }),
    ).toThrow(/PUBLIC_ORIGIN/);
  });

  it('rejects an invalid port', () => {
    expect(() => readConfig({ ...BASE_ENV, PORT: 'not-a-number' })).toThrow(
      /PORT/,
    );
    expect(() => readConfig({ ...BASE_ENV, PORT: '70000' })).toThrow(/PORT/);
  });

  it('requires the Turnstile credentials', () => {
    expect(() => readConfig({})).toThrow(/TURNSTILE_SITE_KEY/);
    expect(() =>
      readConfig({ TURNSTILE_SITE_KEY: 'key' }),
    ).toThrow(/TURNSTILE_SECRET_KEY/);
  });

  it('validates the Turnstile action format', () => {
    expect(() =>
      readConfig({ ...BASE_ENV, TURNSTILE_ACTION: 'bad action!' }),
    ).toThrow(/TURNSTILE_ACTION/);
    const config = readConfig({ ...BASE_ENV, TURNSTILE_ACTION: 'play_now-1' });
    expect(config.turnstileAction).toBe('play_now-1');
  });

  it('bounds the session TTL', () => {
    expect(() =>
      readConfig({ ...BASE_ENV, SESSION_TTL_SECONDS: '10' }),
    ).toThrow(/SESSION_TTL_SECONDS/);
    const config = readConfig({ ...BASE_ENV, SESSION_TTL_SECONDS: '3600' });
    expect(config.sessionTtlMs).toBe(3600_000);
  });

  it('parses TRUST_PROXY', () => {
    expect(readConfig({ ...BASE_ENV, TRUST_PROXY: '1' }).trustProxy).toBe(true);
    expect(readConfig({ ...BASE_ENV, TRUST_PROXY: '0' }).trustProxy).toBe(false);
    expect(() => readConfig({ ...BASE_ENV, TRUST_PROXY: 'maybe' })).toThrow(
      /TRUST_PROXY/,
    );
  });

  it('refuses official Cloudflare test keys in production', () => {
    const testSecret = [...OFFICIAL_TEST_SECRETS][0]!;
    expect(() =>
      readConfig({
        TURNSTILE_SITE_KEY: 'whatever',
        TURNSTILE_SECRET_KEY: testSecret,
        NODE_ENV: 'production',
      }),
    ).toThrow(/test keys/);
  });

  it('refuses official Cloudflare test site keys when NODE_ENV is unset', () => {
    const testSiteKey = [...OFFICIAL_TEST_SITE_KEYS][0]!;
    expect(() =>
      readConfig({
        TURNSTILE_SITE_KEY: testSiteKey,
        TURNSTILE_SECRET_KEY: 'whatever',
      }),
    ).toThrow(/test keys/);
  });

  it('allows official test keys only in explicit non-production modes', () => {
    const testSecret = [...OFFICIAL_TEST_SECRETS][0]!;
    const testSiteKey = [...OFFICIAL_TEST_SITE_KEYS][0]!;
    for (const nodeEnv of ['development', 'test']) {
      const config = readConfig({
        TURNSTILE_SITE_KEY: testSiteKey,
        TURNSTILE_SECRET_KEY: testSecret,
        NODE_ENV: nodeEnv,
      });
      expect(config.allowTestKeys).toBe(true);
    }
  });
});
