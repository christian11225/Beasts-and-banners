import type { RateLimitConfig } from './config.js';

export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until the current window resets. Only meaningful when blocked. */
  retryAfterSeconds: number;
}

interface WindowState {
  start: number;
  count: number;
}

/**
 * Fixed-window rate limiter keyed by an arbitrary string (usually client IP).
 * The clock is injected for deterministic tests.
 */
export class RateLimiter {
  private readonly windows = new Map<string, WindowState>();

  constructor(
    private readonly config: RateLimitConfig,
    private readonly now: () => number,
  ) {}

  check(key: string): RateLimitResult {
    const now = this.now();
    const existing = this.windows.get(key);
    if (existing === undefined || now - existing.start >= this.config.windowMs) {
      this.windows.set(key, { start: now, count: 1 });
      this.sweep(now);
      return { allowed: true, retryAfterSeconds: 0 };
    }
    existing.count += 1;
    if (existing.count <= this.config.max) {
      return { allowed: true, retryAfterSeconds: 0 };
    }
    const remainingMs = existing.start + this.config.windowMs - now;
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)),
    };
  }

  /** Clears all state. Mainly useful in tests. */
  reset(): void {
    this.windows.clear();
  }

  private sweep(now: number): void {
    if (this.windows.size < 4096) {
      return;
    }
    for (const [key, state] of this.windows) {
      if (now - state.start >= this.config.windowMs) {
        this.windows.delete(key);
      }
    }
  }
}
