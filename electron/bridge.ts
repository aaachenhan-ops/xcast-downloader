import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http, { IncomingMessage, Server, ServerResponse } from 'node:http';
import path from 'node:path';
import { logger } from './logger';
import { getExtensionCookiesDir } from './store';
import { assertHttpUrl } from './ytdlp';

export const DEFAULT_BRIDGE_HOST = '127.0.0.1';
export const DEFAULT_BRIDGE_PORT = 47821;
const MAX_PORT_FALLBACK_OFFSET = 5;
const MAX_BODY_BYTES = 1536 * 1024; // 1.5 MB (accommodates 512 KB JSON-escaped cookies)
const MAX_COOKIES_BYTES = 512 * 1024; // 512 KB
const COOKIE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const COOKIE_CLEANUP_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes

const ALLOWED_EXTENSION_ORIGIN_RE = /^(chrome-extension|edge-extension|moz-extension):\/\/[a-zA-Z0-9._-]+$/;

export interface BridgeCaptureInput {
  url: string;
  autoDownload: boolean;
  cookieFilePath?: string;
  pageTitle?: string;
  source: string;
  receivedAt: number;
}

export interface BridgeCaptureResult {
  mode: 'preview' | 'download';
  taskId?: string;
}

export interface LocalBridgeOptions {
  getToken: () => string;
  getVersion?: () => string;
  dataDir?: string;
  onCapture: (input: BridgeCaptureInput) => Promise<BridgeCaptureResult | void> | BridgeCaptureResult | void;
}

export function isAllowedBridgeOrigin(origin: string): boolean {
  if (!origin || origin.length > 256) return false;
  return ALLOWED_EXTENSION_ORIGIN_RE.test(origin);
}

export function verifyTokenConstantTime(provided: string, expected: string): boolean {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  const normA = provided.trim().toLowerCase();
  const normB = expected.trim().toLowerCase();
  if (!normA || !normB) return false;

  const hashA = createHash('sha256').update(normA, 'utf8').digest();
  const hashB = createHash('sha256').update(normB, 'utf8').digest();
  const hashesEqual = timingSafeEqual(hashA, hashB);

  const bufA = Buffer.from(normA, 'utf8');
  const bufB = Buffer.from(normB, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return hashesEqual && timingSafeEqual(bufA, bufB);
}

function sanitizeHostSegment(rawUrl: string): string {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    const cleaned = host
      .replace(/[^a-z0-9.-]/g, '_')
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 48);
    return cleaned || 'site';
  } catch {
    return 'site';
  }
}

function sanitizeHeaderFieldText(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  if (!cleaned) return undefined;
  return cleaned.slice(0, maxLen);
}

export function cleanupExpiredExtensionCookies(
  customDataDir?: string,
  maxAgeMs = COOKIE_TTL_MS
): number {
  const dir = getExtensionCookiesDir(customDataDir);
  let removed = 0;
  try {
    if (!fs.existsSync(dir)) return 0;
    const now = Date.now();
    const entries = fs.readdirSync(dir);
    for (const entry of entries) {
      if (!entry.endsWith('.txt')) continue;
      const fullPath = path.join(dir, entry);
      try {
        const stat = fs.lstatSync(fullPath);
        if (!stat.isFile() || stat.isSymbolicLink()) continue;
        if (now - stat.mtimeMs > maxAgeMs) {
          fs.unlinkSync(fullPath);
          removed += 1;
        }
      } catch {
        // ignore single file cleanup error
      }
    }
  } catch (err) {
    logger.warn('bridge', 'Failed to clean expired extension cookie files', err);
  }
  return removed;
}

export function removeEphemeralCookieFile(filePath?: string, customDataDir?: string): boolean {
  if (!filePath || typeof filePath !== 'string') return false;
  try {
    const dir = path.resolve(getExtensionCookiesDir(customDataDir));
    const resolved = path.resolve(filePath);
    const norm = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
    const dirPrefix = dir.endsWith(path.sep) ? dir : `${dir}${path.sep}`;
    if (!norm(resolved).startsWith(norm(dirPrefix)) || path.extname(resolved).toLowerCase() !== '.txt') {
      return false;
    }
    if (!fs.existsSync(resolved)) return false;
    const stat = fs.lstatSync(resolved);
    if (!stat.isFile() || stat.isSymbolicLink()) return false;
    fs.unlinkSync(resolved);
    return true;
  } catch {
    return false;
  }
}

export function clearAllExtensionCookies(customDataDir?: string): number {
  return cleanupExpiredExtensionCookies(customDataDir, -1);
}

function saveEphemeralCookieFile(
  rawUrl: string,
  cookiesText: string,
  customDataDir?: string
): string {
  const dir = getExtensionCookiesDir(customDataDir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // ignore chmod error on dir
  }

  const hostSegment = sanitizeHostSegment(rawUrl);
  const fileName = `${hostSegment}-${randomUUID()}.txt`;
  const filePath = path.join(dir, fileName);

  // Never log cookiesText content. Write strictly with 0600 permissions.
  fs.writeFileSync(filePath, cookiesText, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // ignore chmod error on non-POSIX filesystems
  }

  logger.info('bridge', `Saved ephemeral cookie file for host=${hostSegment} (${fileName})`);
  return filePath;
}

class PayloadTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PayloadTooLargeError';
  }
}

function readRequestBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        req.pause();
        fail(new PayloadTooLargeError('请求体大小超过 1.5 MB 上限'));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', (err) => {
      fail(err);
    });

    req.on('aborted', () => {
      fail(new Error('请求连接已中断'));
    });
  });
}

function writeJson(
  res: ServerResponse,
  statusCode: number,
  body: Record<string, unknown>,
  corsOrigin?: string
): void {
  if (res.destroyed || res.writableEnded || res.headersSent) {
    return;
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (corsOrigin) {
    headers['Access-Control-Allow-Origin'] = corsOrigin;
    headers['Vary'] = 'Origin';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, X-XCast-Token, Authorization';
    headers['Access-Control-Max-Age'] = '600';
  }
  res.writeHead(statusCode, headers);
  res.end(JSON.stringify(body));
}

export class LocalBridgeServer {
  private readonly options: LocalBridgeOptions;
  private server: Server | null = null;
  private startPromise: Promise<number> | null = null;
  private cleanupTimer: NodeJS.Timeout | null = null;
  private boundPort = DEFAULT_BRIDGE_PORT;
  private running = false;

  constructor(options: LocalBridgeOptions) {
    this.options = options;
  }

  isRunning(): boolean {
    return this.running && this.server !== null;
  }

  getPort(): number {
    return this.boundPort;
  }

  private startCleanupTimer(): void {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => {
      cleanupExpiredExtensionCookies(this.options.dataDir);
    }, COOKIE_CLEANUP_INTERVAL_MS);
  }

  private stopCleanupTimer(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  async start(preferredPort = DEFAULT_BRIDGE_PORT): Promise<number> {
    if (this.running && this.server) {
      return this.boundPort;
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = this.doStart(preferredPort).finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async doStart(preferredPort: number): Promise<number> {
    if (this.running && this.server) {
      return this.boundPort;
    }

    const basePort =
      Number.isInteger(preferredPort) && preferredPort >= 1024 && preferredPort <= 65535
        ? preferredPort
        : DEFAULT_BRIDGE_PORT;

    cleanupExpiredExtensionCookies(this.options.dataDir);

    let lastError: Error | null = null;
    for (let offset = 0; offset <= MAX_PORT_FALLBACK_OFFSET; offset += 1) {
      const candidatePort = basePort + offset;
      if (candidatePort > 65535) break;

      const server = http.createServer((req, res) => {
        void this.handleRequest(req, res);
      });
      server.keepAliveTimeout = 5000;
      server.headersTimeout = 10000;

      try {
        await new Promise<void>((resolve, reject) => {
          const onError = (err: Error) => {
            server.removeListener('listening', onListening);
            reject(err);
          };
          const onListening = () => {
            server.removeListener('error', onError);
            resolve();
          };
          server.once('error', onError);
          server.once('listening', onListening);
          // Security invariant: strictly bind loopback 127.0.0.1 only
          server.listen(candidatePort, DEFAULT_BRIDGE_HOST);
        });

        server.on('error', (err) => {
          logger.error('bridge', 'Bridge HTTP server error', err);
        });

        this.server = server;
        this.boundPort = candidatePort;
        this.running = true;
        this.startCleanupTimer();
        logger.info('bridge', `Local bridge listening on http://${DEFAULT_BRIDGE_HOST}:${candidatePort}`);
        return candidatePort;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        try {
          server.close();
        } catch {
          // ignore
        }
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'EADDRINUSE' && offset < MAX_PORT_FALLBACK_OFFSET) {
          logger.warn('bridge', `Port ${candidatePort} is in use, trying ${candidatePort + 1}`);
          continue;
        }
        break;
      }
    }

    this.running = false;
    this.server = null;
    logger.error('bridge', `Failed to start local bridge from port ${basePort}`, lastError);
    throw lastError || new Error('无法启动本地浏览器扩展 Bridge 服务');
  }

  stop(): void {
    this.stopCleanupTimer();
    const srv = this.server;
    this.server = null;
    this.running = false;
    if (!srv) return;
    try {
      srv.close();
      if (typeof srv.closeAllConnections === 'function') {
        srv.closeAllConnections();
      }
      logger.info('bridge', 'Stopped local bridge server');
    } catch (err) {
      logger.warn('bridge', 'Error stopping local bridge server', err);
    }
  }

  async stopAsync(): Promise<void> {
    this.stopCleanupTimer();
    const srv = this.server;
    this.server = null;
    this.running = false;
    if (!srv) return;

    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
      if (typeof srv.closeAllConnections === 'function') {
        srv.closeAllConnections();
      }
    });
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      // 1. Strict Origin / CSRF validation on every request
      const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
      let matchedCorsOrigin: string | undefined;
      if (rawOrigin) {
        if (!isAllowedBridgeOrigin(rawOrigin)) {
          logger.warn('security', `Blocked bridge request from disallowed Origin: ${rawOrigin}`);
          writeJson(res, 403, {
            ok: false,
            error: '禁止来自普通网页或未知来源的跨域访问',
          });
          return;
        }
        matchedCorsOrigin = rawOrigin;
      }

      const method = (req.method || 'GET').toUpperCase();
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(req.url || '/', `http://${DEFAULT_BRIDGE_HOST}:${this.boundPort}`);
      } catch {
        writeJson(res, 400, { ok: false, error: '无效的请求路径' }, matchedCorsOrigin);
        return;
      }
      const pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';

      // 2. CORS preflight for allowed browser extensions
      if (method === 'OPTIONS') {
        const headers: Record<string, string> = {
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        };
        if (matchedCorsOrigin) {
          headers['Access-Control-Allow-Origin'] = matchedCorsOrigin;
          headers['Vary'] = 'Origin';
          headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
          headers['Access-Control-Allow-Headers'] = 'Content-Type, X-XCast-Token, Authorization';
          headers['Access-Control-Max-Age'] = '600';
        }
        if (!res.destroyed && !res.writableEnded && !res.headersSent) {
          res.writeHead(204, headers);
          res.end();
        }
        return;
      }

      // 3. Health probe (unauthenticated, zero sensitive data; optional token validity probe via Bearer header)
      if (method === 'GET' && pathname === '/health') {
        const version = this.options.getVersion ? this.options.getVersion() : '1.0.0';
        const healthBody: Record<string, unknown> = {
          ok: true,
          app: 'XCast',
          version,
          requiresToken: true,
        };
        const rawAuth = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
        const bearerMatch = rawAuth.match(/^Bearer\s+(.+)$/i);
        if (bearerMatch) {
          const expectedToken = (this.options.getToken() || '').trim();
          healthBody.tokenValid = verifyTokenConstantTime(bearerMatch[1].trim(), expectedToken);
        }
        writeJson(res, 200, healthBody, matchedCorsOrigin);
        return;
      }

      // 4. Authenticated capture endpoint
      if (method === 'POST' && pathname === '/api/capture') {
        const rawHeader = req.headers['x-xcast-token'];
        const providedToken = Array.isArray(rawHeader)
          ? (rawHeader[0] || '').trim()
          : typeof rawHeader === 'string'
            ? rawHeader.trim()
            : '';
        const expectedToken = (this.options.getToken() || '').trim();

        if (!verifyTokenConstantTime(providedToken, expectedToken)) {
          logger.warn('security', 'Rejected bridge /api/capture request with invalid or missing token');
          writeJson(
            res,
            401,
            {
              ok: false,
              error: '配对码无效或缺失，请从 XCast 设置中复制最新配对码',
            },
            matchedCorsOrigin
          );
          return;
        }

        let rawBody: string;
        try {
          rawBody = await readRequestBody(req, MAX_BODY_BYTES);
        } catch (err) {
          if (err instanceof PayloadTooLargeError) {
            res.setHeader('Connection', 'close');
            writeJson(res, 413, { ok: false, error: err.message }, matchedCorsOrigin);
            return;
          }
          writeJson(
            res,
            400,
            { ok: false, error: err instanceof Error ? err.message : '读取请求体失败' },
            matchedCorsOrigin
          );
          return;
        }

        let payload: Record<string, unknown>;
        try {
          const parsed: unknown = JSON.parse(rawBody);
          if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            throw new Error('请求体必须为 JSON 对象');
          }
          payload = parsed as Record<string, unknown>;
        } catch {
          writeJson(res, 400, { ok: false, error: '无效的 JSON 请求体' }, matchedCorsOrigin);
          return;
        }

        let safeUrl: string;
        try {
          safeUrl = assertHttpUrl(typeof payload.url === 'string' ? payload.url : '');
        } catch (err) {
          writeJson(
            res,
            400,
            { ok: false, error: err instanceof Error ? err.message : '链接格式无效' },
            matchedCorsOrigin
          );
          return;
        }

        let cookieFilePath: string | undefined;
        if (payload.cookiesText !== undefined && payload.cookiesText !== null && payload.cookiesText !== '') {
          if (typeof payload.cookiesText !== 'string') {
            writeJson(res, 400, { ok: false, error: 'cookiesText 必须为字符串' }, matchedCorsOrigin);
            return;
          }
          if (Buffer.byteLength(payload.cookiesText, 'utf8') > MAX_COOKIES_BYTES) {
            writeJson(
              res,
              400,
              { ok: false, error: 'Cookie 数据超过 512 KB 上限' },
              matchedCorsOrigin
            );
            return;
          }
          cookieFilePath = saveEphemeralCookieFile(safeUrl, payload.cookiesText, this.options.dataDir);
          cleanupExpiredExtensionCookies(this.options.dataDir);
        }

        const autoDownload = Boolean(payload.autoDownload);
        const pageTitle = sanitizeHeaderFieldText(payload.pageTitle, 256);
        const source = sanitizeHeaderFieldText(payload.source, 64) || 'browser-extension';
        const receivedAt = Date.now();

        try {
          const result = await this.options.onCapture({
            url: safeUrl,
            autoDownload,
            cookieFilePath,
            pageTitle,
            source,
            receivedAt,
          });
          const mode = result?.mode ?? (autoDownload ? 'download' : 'preview');
          const responseBody: Record<string, unknown> = { ok: true, mode };
          if (result?.taskId) {
            responseBody.taskId = result.taskId;
          }
          writeJson(res, 200, responseBody, matchedCorsOrigin);
        } catch (err) {
          // Immediately delete ephemeral cookie file if capture processing failed
          if (cookieFilePath) {
            removeEphemeralCookieFile(cookieFilePath, this.options.dataDir);
          }
          const message = err instanceof Error ? err.message : '捕获处理失败';
          logger.error('bridge', `onCapture failed for url=${safeUrl}`, err);
          writeJson(
            res,
            422,
            {
              ok: false,
              mode: autoDownload ? 'download' : 'preview',
              error: message,
            },
            matchedCorsOrigin
          );
        }
        return;
      }

      writeJson(res, 404, { ok: false, error: '接口不存在' }, matchedCorsOrigin);
    } catch (err) {
      logger.error('bridge', 'Unhandled bridge request error', err);
      if (!res.headersSent) {
        writeJson(res, 500, { ok: false, error: '本地服务内部错误' });
      }
    }
  }
}
