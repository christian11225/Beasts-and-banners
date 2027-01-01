import { describe, expect, it } from 'vitest';
import type { Logger } from '../../src/server/logger.js';
import {
  OFFICIAL_TEST_SECRETS,
  SITEVERIFY_URL,
  verifyTurnstile,
} from '../../src/server/turnstile.js';
import type {
  FetchLike,
  TurnstileVerifyOptions,
} from '../../src/server/turnstile.js';

const HOSTNAME = 'game.example.com';
const ACTION = 'play';

function makeOptions(
  fetchDouble: FetchLike,
  overrides: Partial<TurnstileVerifyOptions> = {},
): TurnstileVerifyOptions {
  return {
    fetch: fetchDouble,
    secretKey: 'secret-key',
    expectedHostname: HOSTNAME,
    expectedAction: ACTION,
    timeoutMs: 500,
    remoteIp: '203.0.113.10',
    ...overrides,
  };
}

function fetchReturning(payload: unknown): FetchLike {
  return async () => ({
    ok: true,
    status: 200,
    json: async () => payload,
  });
}

describe('verifyTurnstile', () => {
  it('posts the secret, token and remote ip to the official endpoint', async () => {
    const calls: { url: string; body: string; contentType: string }[] = [];
    const fetchDouble: FetchLike = async (url, init) => {
      calls.push({
        url,
        body: init.body,
        contentType: init.headers['Content-Type'] ?? '',
      });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          hostname: HOSTNAME,
          action: ACTION,
        }),
      };
    };
    const result = await verifyTurnstile(
      'token-123',
      makeOptions(fetchDouble),
    );
    expect(result).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(SITEVERIFY_URL);
    expect(calls[0]!.contentType).toBe('application/x-www-form-urlencoded');
    const body = new URLSearchParams(calls[0]!.body);
    expect(body.get('secret')).toBe('secret-key');
    expect(body.get('response')).toBe('token-123');
    expect(body.get('remoteip')).toBe('203.0.113.10');
  });

  it('rejects when siteverify reports failure', async () => {
    const result = await verifyTurnstile(
      'bad-token',
      makeOptions(
        fetchReturning({
          success: false,
          'error-codes': ['invalid-input-response'],
        }),
      ),
    );
    expect(result).toEqual({ ok: false, reason: 'failed' });
  });

  it('rejects on hostname mismatch even when success is true', async () => {
    const result = await verifyTurnstile(
      'token',
      makeOptions(
        fetchReturning({ success: true, hostname: 'evil.example.com', action: ACTION }),
      ),
    );
    expect(result).toEqual({ ok: false, reason: 'hostname_mismatch' });
  });

  it('rejects on action mismatch even when success is true', async () => {
    const result = await verifyTurnstile(
      'token',
      makeOptions(
        fetchReturning({ success: true, hostname: HOSTNAME, action: 'other' }),
      ),
    );
    expect(result).toEqual({ ok: false, reason: 'action_mismatch' });
  });

  it('rejects when the action is missing from the response', async () => {
    const result = await verifyTurnstile(
      'token',
      makeOptions(fetchReturning({ success: true, hostname: HOSTNAME })),
    );
    expect(result).toEqual({ ok: false, reason: 'action_mismatch' });
  });

  it('rejects malformed siteverify payloads', async () => {
    const notJson: FetchLike = async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('not json');
      },
    });
    expect(
      await verifyTurnstile('token', makeOptions(notJson)),
    ).toEqual({ ok: false, reason: 'invalid_response' });

    expect(
      await verifyTurnstile('token', makeOptions(fetchReturning('nope'))),
    ).toEqual({ ok: false, reason: 'invalid_response' });

    expect(
      await verifyTurnstile('token', makeOptions(fetchReturning({}))),
    ).toEqual({ ok: false, reason: 'failed' });
  });

  it('maps network errors to unavailable (never grants access)', async () => {
    const failing: FetchLike = async () => {
      throw new Error('connection refused');
    };
    expect(
      await verifyTurnstile('token', makeOptions(failing)),
    ).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('maps abort errors to timeout', async () => {
    const aborting: FetchLike = async () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    };
    expect(
      await verifyTurnstile('token', makeOptions(aborting)),
    ).toEqual({ ok: false, reason: 'timeout' });
  });

  it('times out even when the fetch double never resolves', async () => {
    const hanging: FetchLike = () => new Promise(() => {});
    const result = await verifyTurnstile(
      'token',
      makeOptions(hanging, { timeoutMs: 50 }),
    );
    expect(result).toEqual({ ok: false, reason: 'timeout' });
  });

  it('accepts the documented dummy response only in explicit test mode with a test secret', async () => {
    const testSecret = [...OFFICIAL_TEST_SECRETS][0]!;
    // Cloudflare's dummy response: hostname "example.com", no action field.
    const dummyPayload = { success: true, hostname: 'example.com' };

    const testMode = await verifyTurnstile(
      'XXXX.DUMMY.TOKEN.XXXX',
      makeOptions(fetchReturning(dummyPayload), {
        secretKey: testSecret,
        allowTestKeys: true,
      }),
    );
    expect(testMode).toEqual({ ok: true });

    // Same payload without the explicit test mode must fail hostname check.
    const strict = await verifyTurnstile(
      'XXXX.DUMMY.TOKEN.XXXX',
      makeOptions(fetchReturning(dummyPayload), {
        secretKey: testSecret,
        allowTestKeys: false,
      }),
    );
    expect(strict).toEqual({ ok: false, reason: 'hostname_mismatch' });
  });

  it('keeps strict hostname/action checks for real secrets even in test mode', async () => {
    const result = await verifyTurnstile(
      'token',
      makeOptions(
        fetchReturning({ success: true, hostname: 'evil.example.com', action: ACTION }),
        { allowTestKeys: true, secretKey: 'a-real-secret' },
      ),
    );
    expect(result).toEqual({ ok: false, reason: 'hostname_mismatch' });
  });

  it('never logs the token', async () => {
    const messages: string[] = [];
    const logger: Logger = {
      info: (m) => messages.push(m),
      warn: (m) => messages.push(m),
      error: (m) => messages.push(m),
    };
    const secretToken = 'super-secret-token-value';
    await verifyTurnstile(
      secretToken,
      makeOptions(
        fetchReturning({ success: false, 'error-codes': ['timeout-or-duplicate'] }),
        { logger },
      ),
    );
    await verifyTurnstile(
      secretToken,
      makeOptions(
        async () => {
          throw new Error('network down');
        },
        { logger },
      ),
    );
    expect(messages.length).toBeGreaterThan(0);
    expect(messages.join('\n')).not.toContain(secretToken);
  });
});
