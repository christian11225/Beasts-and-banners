import type { IncomingMessage, ServerResponse } from 'node:http';

/** An error that maps directly to an HTTP response. */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export type ResponseKind = 'challenge' | 'game' | 'api';

const CONTENT_SECURITY_POLICIES: Record<ResponseKind, string> = {
  // The challenge page loads the Turnstile script and iframe from Cloudflare.
  challenge: [
    "default-src 'self'",
    "script-src 'self' https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline'",
    'frame-src https://challenges.cloudflare.com',
    "connect-src 'self'",
    "img-src 'self' data:",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join('; '),
  // The game is a same-origin Vite build. No third-party scripts.
  game: [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join('; '),
  api: "default-src 'none'; frame-ancestors 'none'",
};

/**
 * Applies the baseline security headers to every response.
 *
 * All responses are `no-store`: protected game responses must never be held
 * in a shared cache (browser or CDN such as Cloudflare).
 */
export function setSecurityHeaders(
  res: ServerResponse,
  kind: ResponseKind,
): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('CDN-Cache-Control', 'no-store');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  );
  res.setHeader(
    'Content-Security-Policy',
    CONTENT_SECURITY_POLICIES[kind],
  );
}

export function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  const body = JSON.stringify(payload);
  setSecurityHeaders(res, 'api');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

export function sendText(
  res: ServerResponse,
  status: number,
  text: string,
  kind: ResponseKind = 'api',
): void {
  setSecurityHeaders(res, kind);
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

/**
 * Reads a request body with a hard size limit.
 * Throws HttpError 413 when the body exceeds the limit.
 */
export async function readBodyWithLimit(
  req: IncomingMessage,
  limitBytes: number,
): Promise<Buffer> {
  const contentLength = req.headers['content-length'];
  if (contentLength !== undefined) {
    const declared = Number.parseInt(contentLength, 10);
    if (Number.isFinite(declared) && declared > limitBytes) {
      throw new HttpError(
        413,
        'body_too_large',
        'The request body is too large.',
        { Connection: 'close' },
      );
    }
  }

  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const fail = (error: HttpError): void => {
      if (settled) {
        return;
      }
      settled = true;
      reject(error);
      // Drain the rest of the body without buffering it so the 413 response
      // can still be delivered before the connection closes.
      req.removeAllListeners('data');
      req.resume();
    };

    req.on('data', (chunk: Buffer | string) => {
      if (settled) {
        return;
      }
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buffer.length;
      if (total > limitBytes) {
        fail(
          new HttpError(
            413,
            'body_too_large',
            'The request body is too large.',
            { Connection: 'close' },
          ),
        );
        return;
      }
      chunks.push(buffer);
    });
    req.on('end', () => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (error: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      reject(error);
    });
  });
}

/** Parses a JSON request body with a hard size limit. */
export async function readJsonBody(
  req: IncomingMessage,
  limitBytes: number,
): Promise<unknown> {
  const contentType = req.headers['content-type'] ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new HttpError(
      415,
      'unsupported_media_type',
      'Content-Type must be application/json.',
    );
  }
  const body = await readBodyWithLimit(req, limitBytes);
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    throw new HttpError(
      400,
      'invalid_json',
      'The request body must be valid JSON.',
    );
  }
}

/**
 * Best-effort client IP for rate limiting. X-Forwarded-For is only trusted
 * when the server is configured to sit behind the intended HTTPS proxy.
 */
export function getClientIp(
  req: IncomingMessage,
  trustProxy: boolean,
): string {
  if (trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    const first = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    if (first !== undefined) {
      const ip = first.split(',')[0]?.trim();
      if (ip !== undefined && ip !== '') {
        return ip;
      }
    }
  }
  return req.socket.remoteAddress ?? 'unknown';
}

/** True when the client accepts an HTML document (browser navigation). */
export function acceptsHtml(req: IncomingMessage): boolean {
  const accept = req.headers.accept ?? '';
  return accept.toLowerCase().includes('text/html');
}
