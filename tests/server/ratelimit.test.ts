import { describe, expect, it } from 'vitest';
import { RateLimiter } from '../../src/server/ratelimit.js';

describe('RateLimiter', () => {
  it('allows up to max requests per window and then blocks', () => {
    const now = 1000;
    const limiter = new RateLimiter(
      { windowMs: 60_000, max: 3 },
      () => now,
    );
    expect(limiter.check('ip').allowed).toBe(true);
    expect(limiter.check('ip').allowed).toBe(true);
    expect(limiter.check('ip').allowed).toBe(true);
    const blocked = limiter.check('ip');
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  it('resets the window when time advances', () => {
    let now = 0;
    const limiter = new RateLimiter({ windowMs: 1000, max: 1 }, () => now);
    expect(limiter.check('ip').allowed).toBe(true);
    expect(limiter.check('ip').allowed).toBe(false);
    now = 1001;
    expect(limiter.check('ip').allowed).toBe(true);
  });

  it('tracks keys independently', () => {
    const limiter = new RateLimiter({ windowMs: 60_000, max: 1 }, () => 0);
    expect(limiter.check('a').allowed).toBe(true);
    expect(limiter.check('a').allowed).toBe(false);
    expect(limiter.check('b').allowed).toBe(true);
  });

  it('reports a Retry-After that decreases within the window', () => {
    let now = 0;
    const limiter = new RateLimiter({ windowMs: 10_000, max: 1 }, () => now);
    limiter.check('ip');
    now = 2000;
    const first = limiter.check('ip');
    now = 6000;
    const second = limiter.check('ip');
    expect(first.allowed).toBe(false);
    expect(second.allowed).toBe(false);
    expect(second.retryAfterSeconds).toBeLessThan(first.retryAfterSeconds);
  });
});
