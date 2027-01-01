import { existsSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import type { AppDeps } from './app.js';
import { readConfig } from './config.js';
import { consoleLogger } from './logger.js';
import { InMemorySessionStore, generateSessionId } from './session.js';
import type { FetchLike } from './turnstile.js';

/** Loads .env when present (dependency-free; Node >= 20.12). */
function loadDotEnv(): void {
  const loadEnvFile = (
    process as NodeJS.Process & { loadEnvFile?: (file?: string) => void }
  ).loadEnvFile;
  if (typeof loadEnvFile !== 'function') {
    return;
  }
  try {
    loadEnvFile.call(process);
  } catch {
    // A missing .env file is fine; environment variables may be set directly.
  }
}

const productionFetch: FetchLike = (url, init) => fetch(url, init);

export function main(): void {
  loadDotEnv();
  const config = readConfig(process.env);
  const logger = consoleLogger;

  const deps: AppDeps = {
    config,
    fetch: productionFetch,
    now: () => Date.now(),
    sessions: new InMemorySessionStore(),
    generateSessionId,
    logger,
  };

  const server = createServer(createApp(deps));
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;

  server.listen(config.port, config.host, () => {
    logger.info(
      `Listening on http://${config.host}:${config.port} (public origin ${config.publicOrigin}, NODE_ENV=${config.nodeEnv}).`,
    );
    if (!existsSync(path.join(config.distDir, 'index.html'))) {
      logger.warn(
        `Game build not found at ${config.distDir}. Run "npm run build" before serving the game.`,
      );
    }
  });

  const shutdown = (signal: string): void => {
    logger.info(`Received ${signal}; shutting down.`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

export function isMainModule(invokedPath: string | undefined, moduleUrl: string): boolean {
  if (invokedPath === undefined) return false;
  try {
    return realpathSync(path.resolve(invokedPath)) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}

if (isMainModule(process.argv[1], import.meta.url)) main();
