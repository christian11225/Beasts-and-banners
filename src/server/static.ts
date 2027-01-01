import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpError, setSecurityHeaders } from './http.js';

/** MIME types for the Vite production build. */
const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.wasm': 'application/wasm',
  '.xml': 'application/xml',
};

export function contentTypeFor(filePath: string): string {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * Resolves a URL pathname to a file inside distDir.
 * Returns null when the path is invalid or escapes the root (traversal).
 */
export function resolveStaticPath(
  distDir: string,
  pathname: string,
): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    return null;
  }
  const segments = decoded.split('/');
  if (segments.some((segment) => segment === '..')) {
    return null;
  }
  const root = path.resolve(distDir);
  const resolved = path.resolve(root, `.${path.sep}${decoded}`);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    return null;
  }
  return resolved;
}

async function statFile(filePath: string) {
  try {
    const info = await stat(filePath);
    return info.isFile() ? info : null;
  } catch {
    return null;
  }
}

export interface StaticServeResult {
  served: boolean;
}

/**
 * Serves a file from the Vite build with no-store headers.
 * Supports GET and HEAD. Throws HttpError 404 when the file does not exist.
 */
export async function serveStaticFile(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string,
): Promise<void> {
  const info = await statFile(filePath);
  if (info === null) {
    throw new HttpError(404, 'not_found', 'Not found.');
  }
  setSecurityHeaders(res, 'game');
  res.writeHead(200, {
    'Content-Type': contentTypeFor(filePath),
    'Content-Length': info.size,
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on('error', reject);
    stream.on('end', resolve);
    stream.pipe(res);
  });
}

/**
 * Serves the game build for an authenticated request.
 * - "/" maps to index.html.
 * - Extensionless paths fall back to index.html (SPA-style navigation).
 * - Missing files with an extension yield 404.
 */
export async function serveGameBuild(
  req: IncomingMessage,
  res: ServerResponse,
  distDir: string,
  pathname: string,
): Promise<void> {
  const effectivePath = pathname === '/' ? '/index.html' : pathname;
  const resolved = resolveStaticPath(distDir, effectivePath);
  if (resolved === null) {
    throw new HttpError(400, 'bad_path', 'Invalid request path.');
  }

  const info = await statFile(resolved);
  if (info !== null) {
    await serveStaticFile(req, res, resolved);
    return;
  }

  const lastSegment = effectivePath.split('/').pop() ?? '';
  const hasExtension = path.extname(lastSegment) !== '';
  if (!hasExtension) {
    const indexPath = path.join(path.resolve(distDir), 'index.html');
    const indexInfo = await statFile(indexPath);
    if (indexInfo !== null) {
      await serveStaticFile(req, res, indexPath);
      return;
    }
  }
  throw new HttpError(404, 'not_found', 'Not found.');
}
