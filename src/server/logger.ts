/**
 * Minimal logger abstraction for the game server.
 *
 * Security rule: log messages must never contain Turnstile tokens, session
 * identifiers, cookies or request bodies. Only route names, status codes and
 * non-sensitive reason codes are logged.
 */
export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export const consoleLogger: Logger = {
  info(message: string): void {
    console.log(`[beasts-and-banners] ${message}`);
  },
  warn(message: string): void {
    console.warn(`[beasts-and-banners] ${message}`);
  },
  error(message: string): void {
    console.error(`[beasts-and-banners] ${message}`);
  },
};

/** Logger that discards everything. Useful in tests. */
export const nullLogger: Logger = {
  info(): void {},
  warn(): void {},
  error(): void {},
};
