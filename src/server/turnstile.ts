import type { Logger } from './logger.js';

/**
 * Cloudflare Turnstile server-side verification (siteverify).
 *
 * The fetch implementation is injected so tests can use deterministic
 * doubles. Production uses the global fetch against the official endpoint.
 * Timeouts and network failures never grant access: they map to a retryable
 * error result.
 */
export const SITEVERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/**
 * Official Cloudflare test credentials, published in the Cloudflare docs.
 * They are only accepted when the server runs in an explicit non-production
 * mode (NODE_ENV=development or NODE_ENV=test); see config.ts. They must
 * never be used as a production bypass.
 */
export const OFFICIAL_TEST_SECRETS: ReadonlySet<string> = new Set([
  '1x0000000000000000000000000000000AA', // always passes
  '2x0000000000000000000000000000000AA', // always fails
  '3x0000000000000000000000000000000AA', // token already spent
]);

export const OFFICIAL_TEST_SITE_KEYS: ReadonlySet<string> = new Set([
  '1x00000000000000000000AA', // always passes
  '2x00000000000000000000AB', // always blocks
  '3x00000000000000000000FF', // forces an interactive challenge
]);

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export interface FetchInitLike {
  method: string;
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
}

export type FetchLike = (
  url: string,
  init: FetchInitLike,
) => Promise<FetchResponseLike>;

export type VerifyFailureReason =
  | 'failed'
  | 'hostname_mismatch'
  | 'action_mismatch'
  | 'invalid_response'
  | 'unavailable'
  | 'timeout';

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: VerifyFailureReason };

export interface TurnstileVerifyOptions {
  fetch: FetchLike;
  secretKey: string;
  expectedHostname: string;
  expectedAction: string;
  timeoutMs: number;
  remoteIp?: string;
  logger?: Logger;
  /**
   * True only in explicit non-production modes (NODE_ENV=development/test).
   * Combined with an official Cloudflare test secret this accepts Cloudflare's
   * documented dummy response (hostname "example.com", no action). It never
   * applies to real secrets and production refuses test secrets at startup.
   */
  allowTestKeys?: boolean;
}

interface SiteverifyPayload {
  success?: unknown;
  hostname?: unknown;
  action?: unknown;
  'error-codes'?: unknown;
}

function isAbortError(error: unknown): boolean {
  if (error instanceof Error) {
    return (
      error.name === 'AbortError' ||
      error.name === 'TimeoutError' ||
      error.message === 'turnstile-timeout'
    );
  }
  return false;
}

/**
 * Verifies a Turnstile token with Cloudflare siteverify.
 *
 * A token is accepted only when siteverify reports success AND the returned
 * hostname and action match the configured values exactly.
 */
export async function verifyTurnstile(
  token: string,
  options: TurnstileVerifyOptions,
): Promise<VerifyResult> {
  const body = new URLSearchParams();
  body.set('secret', options.secretKey);
  body.set('response', token);
  if (options.remoteIp) {
    body.set('remoteip', options.remoteIp);
  }

  const signal = AbortSignal.timeout(options.timeoutMs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Race the fetch against an explicit timer so a fetch double that ignores
  // the abort signal still cannot hang the request forever.
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('turnstile-timeout'));
    }, options.timeoutMs);
  });

  let response: FetchResponseLike;
  try {
    response = await Promise.race([
      options.fetch(SITEVERIFY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal,
      }),
      timeoutPromise,
    ]);
  } catch (error) {
    const reason: VerifyFailureReason = isAbortError(error)
      ? 'timeout'
      : 'unavailable';
    options.logger?.warn(`Turnstile siteverify request failed (${reason}).`);
    return { ok: false, reason };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }

  let payload: SiteverifyPayload;
  try {
    const parsed: unknown = await response.json();
    if (typeof parsed !== 'object' || parsed === null) {
      return { ok: false, reason: 'invalid_response' };
    }
    payload = parsed as SiteverifyPayload;
  } catch {
    return { ok: false, reason: 'invalid_response' };
  }

  if (payload.success !== true) {
    // Only Cloudflare's error codes are logged, never the token.
    const codes = Array.isArray(payload['error-codes'])
      ? payload['error-codes'].join(',')
      : 'unknown';
    options.logger?.warn(
      `Turnstile verification rejected (error-codes: ${codes}).`,
    );
    return { ok: false, reason: 'failed' };
  }

  // Explicit non-production test mode with an official Cloudflare test
  // secret: Cloudflare answers with a fixed dummy response (hostname
  // "example.com", no action), so the strict hostname/action comparison is
  // skipped. Real secrets always take the strict path below, and production
  // refuses to start with test secrets at all (see config.ts).
  const testMode =
    options.allowTestKeys === true &&
    OFFICIAL_TEST_SECRETS.has(options.secretKey);
  if (testMode) {
    options.logger?.warn(
      'Turnstile test mode active: official Cloudflare test secret in use.',
    );
    return { ok: true };
  }

  if (payload.hostname !== options.expectedHostname) {
    options.logger?.warn('Turnstile hostname mismatch.');
    return { ok: false, reason: 'hostname_mismatch' };
  }

  if (payload.action !== options.expectedAction) {
    options.logger?.warn('Turnstile action mismatch.');
    return { ok: false, reason: 'action_mismatch' };
  }

  return { ok: true };
}
