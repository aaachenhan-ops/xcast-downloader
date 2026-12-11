import { ChildProcess, execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { shell } from 'electron';
import {
  buildSpawnEnv,
  findBinary,
  getDiskSpace,
  resolveEffectiveProxy,
} from './env';
import { logger } from './logger';
import {
  AppStore,
  assertSafeFilenameTemplate,
  DEFAULT_FILENAME_TEMPLATE,
  getExtensionCookiesDir,
  getStagingRoot,
  getTaskStagingDir,
  MAX_TASK_LOGS,
  sanitizeRateLimit,
} from './store';
import {
  assertValidClipTime,
  detectPlatform,
  detectPlaylistHint,
  extractCleanMediaUrl,
  getPlatformHint,
  getPlatformMeta,
  parseClipTimeToSeconds,
  PlatformMeta,
  sanitizeFileStem,
  sanitizeSubfolderName,
} from './platforms';
import {
  AppSettings,
  BatchEnqueueItemResult,
  BatchEnqueuePayload,
  BatchEnqueueResult,
  DownloadTask,
  ExtractTranscriptPayload,
  MediaFormat,
  MediaInfo,
  PlatformId,
  PlaylistEntry,
  PlaylistInfo,
  QualityPreset,
  StartDownloadPayload,
  TaskProgressPatch,
  TranscriptResult,
} from './types';
import {
  formatTranscriptMarkdown,
  formatTranscriptPlainText,
  formatTranscriptSrt,
  parseSubtitleToCues,
} from './transcript';

export { assertSafeFilenameTemplate };

const execFileAsync = promisify(execFile);

const MAX_LINE_BUFFER_BYTES = 64 * 1024;
const MAX_CONCURRENT_LIVE = 5;
const SAFE_HTTP_HEADERS = new Set([
  'user-agent',
  'referer',
  'origin',
  'cookie',
  'authorization',
  'accept',
  'accept-language',
]);

export type TaskLifecycleEvent =
  | { type: 'task-completed'; task: DownloadTask }
  | { type: 'task-failed'; task: DownloadTask }
  | { type: 'task-ended'; task: DownloadTask }
  | { type: 'low-disk-stop'; task: DownloadTask; availableBytes: number };

interface RawYtDlpFormat {
  format_id?: string;
  ext?: string;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  tbr?: number | null;
  abr?: number | null;
  vcodec?: string | null;
  acodec?: string | null;
  protocol?: string | null;
  filesize?: number | null;
  filesize_approx?: number | null;
  url?: string;
  format_note?: string;
  http_headers?: Record<string, string>;
}

export interface RawYtDlpInfo {
  id?: string;
  title?: string;
  fulltitle?: string;
  uploader?: string;
  uploader_id?: string;
  channel?: string;
  thumbnail?: string;
  is_live?: boolean;
  was_live?: boolean;
  live_status?: string;
  timestamp?: number;
  release_timestamp?: number;
  duration?: number | null;
  extractor?: string;
  extractor_key?: string;
  webpage_url?: string;
  url?: string;
  chapters?: Array<{ title?: string }>;
  subtitles?: Record<string, unknown>;
  automatic_captions?: Record<string, unknown>;
  formats?: RawYtDlpFormat[];
  entries?: RawYtDlpInfo[];
}

export function assertHttpUrl(rawUrl: string): string {
  return extractCleanMediaUrl(rawUrl);
}

function assertSafeRawHttpUrl(rawUrl: string): string {
  if (typeof rawUrl !== 'string') {
    throw new Error('无效的 HTTP/HTTPS 链接。');
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('-') || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error('链接格式非法。');
  }
  const parsed = new URL(trimmed);
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    throw new Error('仅支持 HTTP/HTTPS 链接。');
  }
  return trimmed;
}

function isChildAlive(child: ChildProcess | null | undefined): boolean {
  return Boolean(child && child.pid && child.exitCode === null && child.signalCode === null);
}

function normalizePathForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isPathWithinDir(targetPath: string, baseDir: string): boolean {
  if (!targetPath || !baseDir) return false;
  const normTarget = normalizePathForCompare(targetPath);
  const normBase = normalizePathForCompare(baseDir);
  const prefix = normBase.endsWith(path.sep) ? normBase : normBase + path.sep;
  return normTarget === normBase || normTarget.startsWith(prefix);
}

function resolveUniqueDestPath(desiredPath: string): string {
  if (!fs.existsSync(desiredPath)) return desiredPath;
  const parsed = path.parse(desiredPath);
  for (let i = 2; i <= 999; i += 1) {
    const candidate = path.join(parsed.dir, `${parsed.name} (${i})${parsed.ext}`);
    if (!fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return path.join(parsed.dir, `${parsed.name} (${Date.now()})${parsed.ext}`);
}

function moveFileSync(src: string, dest: string): void {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EXDEV' || code === 'EPERM' || code === 'EACCES') {
      fs.copyFileSync(src, dest);
      try {
        fs.unlinkSync(src);
      } catch {
        // ignore source unlink error after copy
      }
      return;
    }
    throw err;
  }
}

async function moveFileAsync(src: string, dest: string): Promise<void> {
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fs.promises.rename(src, dest);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EXDEV' || code === 'EPERM' || code === 'EACCES') {
      await fs.promises.copyFile(src, dest);
      try {
        await fs.promises.unlink(src);
      } catch {
        // ignore source unlink error after copy
      }
      return;
    }
    throw err;
  }
}

function resolvePlatformFromExtractor(extractor?: string): Exclude<PlatformId, 'all'> | null {
  if (!extractor) return null;
  const lower = extractor.toLowerCase();
  if (lower.startsWith('youtube')) return 'youtube';
  if (lower.startsWith('twitter') || lower === 'x') return 'x';
  if (lower.startsWith('instagram')) return 'instagram';
  if (lower.startsWith('facebook')) return 'facebook';
  if (lower.startsWith('douyin')) return 'douyin';
  if (lower.startsWith('tiktok')) return 'tiktok';
  if (lower.startsWith('bilibili')) return 'bilibili';
  if (lower.startsWith('xiaohongshu')) return 'xiaohongshu';
  if (lower.startsWith('twitch')) return 'twitch';
  return null;
}

function resolveEffectivePlatformMeta(
  fallbackMeta: PlatformMeta,
  webpageUrl?: string,
  extractor?: string
): PlatformMeta {
  if (webpageUrl) {
    const byWebpage = detectPlatform(webpageUrl);
    if (byWebpage.id !== 'other') {
      return byWebpage;
    }
  }
  const byExtractor = resolvePlatformFromExtractor(extractor);
  if (byExtractor) {
    return getPlatformMeta(byExtractor);
  }
  return fallbackMeta;
}

function normalizeSubLangList(raw?: string): string[] {
  if (typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((part) => part.replace(/[^a-zA-Z0-9_.*-]/g, '').trim())
    .filter(Boolean);
}

export function killProcessGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  const pid = child.pid;
  if (!pid || !isChildAlive(child)) return;
  if (process.platform === 'win32') {
    try {
      execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, (err) => {
        if (err && isChildAlive(child)) {
          try {
            child.kill();
          } catch {
            // ignore
          }
        }
      });
    } catch {
      try {
        child.kill();
      } catch {
        // ignore
      }
    }
    return;
  }
  try {
    process.kill(-pid, signal);
    return;
  } catch {
    // Fallback to single PID if process is not a group leader or already exited
  }
  try {
    child.kill(signal);
  } catch {
    // ignore ESRCH
  }
}

export function validateEphemeralCookieFile(
  rawPath: unknown,
  customDataDir?: string
): { validPath?: string; expired?: boolean } {
  if (rawPath === undefined || rawPath === null || rawPath === '') {
    return {};
  }
  if (typeof rawPath !== 'string') {
    throw new Error('临时 Cookie 文件路径格式无效。');
  }
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return {};
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error('临时 Cookie 文件路径包含非法控制字符。');
  }

  const cookiesDir = path.resolve(getExtensionCookiesDir(customDataDir));
  const resolved = path.resolve(trimmed);

  // Strict whitelist: must reside directly inside userData/extension-cookies/ and end with .txt
  const norm = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const isInsideCookiesDir = norm(resolved).startsWith(norm(cookiesDir + path.sep));
  if (!isInsideCookiesDir || path.extname(resolved).toLowerCase() !== '.txt') {
    logger.warn('security', `Rejected ephemeral cookie path outside extension-cookies dir: ${resolved}`);
    throw new Error('临时 Cookie 文件路径不在受信任的扩展缓存目录内，已拒绝访问。');
  }

  if (!fs.existsSync(resolved)) {
    return { expired: true };
  }

  const lstat = fs.lstatSync(resolved);
  if (lstat.isSymbolicLink() || !lstat.isFile()) {
    logger.warn('security', `Rejected non-regular/symlink ephemeral cookie file: ${resolved}`);
    throw new Error('临时 Cookie 文件无效（不支持符号链接或目录）。');
  }

  // Double-check canonical realpath in case parent path components were symlinks
  const realDir = fs.realpathSync(cookiesDir);
  const realFile = fs.realpathSync(resolved);
  if (!norm(realFile).startsWith(norm(realDir + path.sep))) {
    logger.warn('security', `Rejected ephemeral cookie realpath escape: ${realFile}`);
    throw new Error('临时 Cookie 文件路径越界，已拒绝访问。');
  }

  return { validPath: realFile };
}

let cachedJsRuntimeArg: string | null | undefined = undefined;

function detectLocalJsRuntimeArg(): string | null {
  if (cachedJsRuntimeArg !== undefined) return cachedJsRuntimeArg;
  const home = os.homedir();
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const nvmNodeBins: string[] = [];
  try {
    const nvmDir = path.join(home, '.nvm', 'versions', 'node');
    if (fs.existsSync(nvmDir)) {
      const versions = fs.readdirSync(nvmDir).sort().reverse();
      for (const ver of versions) {
        nvmNodeBins.push(path.join(nvmDir, ver, 'bin', 'node'));
      }
    }
  } catch {
    // ignore nvm scan errors
  }

  const denoBin = process.platform === 'win32' ? 'deno.exe' : 'deno';
  const nodeBin = process.platform === 'win32' ? 'node.exe' : 'node';
  const candidates: Array<{ name: 'deno' | 'node'; paths: string[] }> = [
    {
      name: 'deno',
      paths: [
        ...pathDirs.map((d) => path.join(d, denoBin)),
        '/opt/homebrew/bin/deno',
        '/usr/local/bin/deno',
        path.join(home, '.deno', 'bin', denoBin),
      ],
    },
    {
      name: 'node',
      paths: [
        ...pathDirs.map((d) => path.join(d, nodeBin)),
        ...(process.platform === 'win32'
          ? ['C:\\Program Files\\nodejs\\node.exe', 'C:\\Program Files (x86)\\nodejs\\node.exe']
          : [
              '/opt/homebrew/bin/node',
              '/usr/local/bin/node',
              path.join(home, '.volta/bin/node'),
              ...nvmNodeBins,
              '/usr/bin/node',
            ]),
      ],
    },
  ];
  for (const item of candidates) {
    for (const p of item.paths) {
      try {
        if (fs.existsSync(p)) {
          cachedJsRuntimeArg = `${item.name}:${p}`;
          return cachedJsRuntimeArg;
        }
      } catch {
        // ignore fs error
      }
    }
  }
  cachedJsRuntimeArg = null;
  return null;
}

export function buildAuthAndProxyArgs(
  settings: AppSettings,
  proxy: string,
  ephemeralCookieFile?: string,
  customDataDir?: string
): string[] {
  const args: string[] = [];
  const jsRuntime = detectLocalJsRuntimeArg();
  if (jsRuntime) {
    args.push('--js-runtimes', jsRuntime);
  }
  if (settings.proxyMode === 'direct') {
    args.push('--proxy', '');
  } else if (proxy) {
    if (/[\x00-\x1f\x7f]/.test(proxy)) {
      throw new Error('代理地址包含非法控制字符。');
    }
    args.push('--proxy', proxy);
  }

  const ephemeral = validateEphemeralCookieFile(ephemeralCookieFile, customDataDir);
  if (ephemeral.validPath) {
    args.push('--cookies', ephemeral.validPath);
    return args;
  }

  if (settings.cookieMode === 'browser' && settings.cookieBrowser) {
    args.push('--cookies-from-browser', settings.cookieBrowser);
  } else if (settings.cookieMode === 'file') {
    const cookiePath = settings.cookieFilePath?.trim();
    if (!cookiePath || !fs.existsSync(cookiePath)) {
      throw new Error('Cookie 文件不存在或已被移动，请在「设置与诊断」中重新选择 cookies.txt 文件。');
    }
    args.push('--cookies', cookiePath);
  }

  return args;
}

export function isCloudStoragePath(dirPath: string): boolean {
  if (!dirPath) return false;
  const normalized = path.resolve(dirPath).replace(/\\/g, '/');
  return (
    normalized.includes('/Library/CloudStorage/') ||
    normalized.includes('/Library/Mobile Documents/') ||
    normalized.includes('/Dropbox/') ||
    normalized.includes('/OneDrive') ||
    normalized.includes('/GoogleDrive')
  );
}

export function isLiveFromStartUnsupportedError(rawMsg: string): boolean {
  const lower = (rawMsg || '').toLowerCase();
  if (!lower) return false;
  return (
    lower.includes('no-live-from-start') ||
    (lower.includes('live-from-start') &&
      (lower.includes('no formats') ||
        lower.includes('cannot be downloaded from the start') ||
        lower.includes('not supported') ||
        lower.includes('unavailable')))
  );
}

export function parseFfmpegBitrateToSpeed(line: string): string | undefined {
  const match = line.match(/\bbitrate=\s*([\d.]+)\s*(k|M)?bits\/s/i);
  if (!match) return undefined;
  const rawVal = parseFloat(match[1]);
  if (!Number.isFinite(rawVal) || rawVal <= 0) return undefined;
  const unit = (match[2] || '').toLowerCase();
  const kbps = unit === 'm' ? rawVal * 1000 : unit === 'k' ? rawVal : rawVal / 1000;
  if (kbps >= 1000) {
    return `${(kbps / 1000).toFixed(2)} Mbps`;
  }
  return `${Math.round(kbps)} kbps`;
}

export function isNoisyFfmpegLogLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  // Never suppress explicit errors or yt-dlp stage markers
  if (
    /^(?:ERROR|WARNING):/i.test(trimmed) ||
    /\b(?:error|failed|invalid|denied|timed out|no space|refused|403|404|410|412|429|500|502|503)\b/i.test(
      trimmed
    )
  ) {
    return false;
  }
  if (
    /^\[(?:in#\d+|out#\d+[^]]*|https?|hls|tcp|tls|mpegts|mov,mp4[^]]*|aac|h264|hevc)\s*@/i.test(
      trimmed
    )
  ) {
    return true;
  }
  if (
    /^Opening\s+'https?:\/\//i.test(trimmed) ||
    /^mime type is not rfc8216 compliant$/i.test(trimmed) ||
    /^(?:Input|Output)\s+#\d+,/i.test(trimmed) ||
    /^(?:Stream\s+#\d+:|Stream mapping:|Metadata:|Program\s+\d+|Duration:|Press \[q\] to stop)/i.test(
      trimmed
    ) ||
    /^(?:variant_bitrate|encoder|TKEY|TMED|TMOO|TIT3|JSONMetadata|major_brand|minor_version|compatible_brands|handler_name|vendor_id|comment)\s*:/i.test(
      trimmed
    )
  ) {
    return true;
  }
  return false;
}

export function mapYtdlpError(rawMsg: string): string {
  const msg = rawMsg.trim();
  const lower = msg.toLowerCase();

  if (isLiveFromStartUnsupportedError(msg)) {
    return '当前直播源不支持从开播处回溯 (--live-from-start)，请关闭「尝试从开播处追录」后重试实时录制。';
  }
  if (lower.includes('enospc') || lower.includes('no space left on device') || lower.includes('disk full')) {
    return '磁盘剩余空间不足，无法继续写入媒体文件。请清理磁盘空间或更换保存目录后重试。';
  }
  if (
    lower.includes('postprocessing') &&
    (lower.includes('error opening input files') || lower.includes('operation timed out'))
  ) {
    return '后处理读取文件超时（通常因 Google Drive / iCloud 等云盘目录中已存在同名在线占位文件）。请删除或重命名旧文件后重试，新版已改为本地 SSD 完整封装后再自动移入云盘。';
  }
  if (
    lower.includes('i/o operation on closed file') ||
    lower.includes('input/output error') ||
    lower.includes('errno 5')
  ) {
    return '文件读写异常（若保存在云盘同步目录，新版已自动改用本地暂存区），请点击重试。';
  }
  if (
    lower.includes('ssl') ||
    lower.includes('unexpected_eof') ||
    lower.includes('connection reset') ||
    lower.includes('broken pipe') ||
    lower.includes('eof occurred in violation of protocol')
  ) {
    return 'TLS 或代理连接意外中断（并发连接过多时代理易断流），请重试或适当降低并行任务数。';
  }
  if (
    lower.includes('could not copy chrome cookie database') ||
    lower.includes('failed to decrypt with dpapi') ||
    lower.includes('app-bound') ||
    lower.includes('keychain') ||
    lower.includes('operation not permitted')
  ) {
    if (process.platform === 'win32') {
      return '读取浏览器 Cookie 失败（Windows 下 Chrome/Edge 运行时会锁定或加密 Cookie 数据库）。请优先使用浏览器伴生扩展一键发送，或关闭浏览器 / 导出 cookies.txt 后重试。';
    }
    return '读取浏览器 Cookie 被 macOS 系统拦截。建议导出 cookies.txt 文件导入，或在系统设置中授予完全磁盘访问权限后重试。';
  }
  if (
    lower.includes('drm') ||
    lower.includes('widevine') ||
    lower.includes('fairplay')
  ) {
    return '该内容受 DRM 数字版权加密保护，无法直接下载。';
  }
  if (
    lower.includes('http error 412') ||
    lower.includes('precondition failed')
  ) {
    return '平台触发访问风控校验 (HTTP 412，常见于 Bilibili 未登录请求)。请在顶部切换浏览器 Cookie，或在网页点击伴生扩展「发送到 XCast」直传当前登录态。';
  }
  if (
    lower.includes('http error 429') ||
    lower.includes('too many requests') ||
    lower.includes('rate limit')
  ) {
    return '请求过于频繁，已被平台临时限流 (429)。建议稍后重试、切换代理节点或登录 Cookie。';
  }
  if (
    lower.includes('login') ||
    lower.includes('sign in') ||
    lower.includes('nsfw') ||
    /\bage[- ]?(restrict|gate|limit|verify|confirmation)/i.test(msg) ||
    lower.includes('confirm your age') ||
    lower.includes('inappropriate for some users') ||
    lower.includes('protected') ||
    lower.includes('http error 401') ||
    lower.includes('http error 403')
  ) {
    return '该内容需要登录账号或受年龄/关注权限限制。请在顶部或设置中开启浏览器 Cookie 或导入 cookies.txt 后重新解析。';
  }
  if (
    lower.includes('proxy') ||
    lower.includes('timed out') ||
    lower.includes('connection refused') ||
    lower.includes('urlopen error') ||
    lower.includes('failed to resolve')
  ) {
    return '网络连接或代理访问失败。请确认网络代理已开启，或前往「设置与诊断」切换系统代理 / 自定义代理地址。';
  }
  if (lower.includes('no video could be found in this tweet')) {
    return '未在该推文中解析到视频（X 对未登录请求会隐藏敏感/年龄受限推文或部分直播卡片，也可能是原推文已删除）。建议：1) 在右上角「凭证」切换浏览器 Cookie，或使用伴生扩展一键发送；2) 若下载刚结束的直播回放，请直接粘贴广播直链（x.com/i/broadcasts/...）。';
  }
  if (
    lower.includes('broadcast') &&
    (lower.includes('not found') || lower.includes('404') || lower.includes('ended'))
  ) {
    return '未找到该直播或回放资源，可能已被主播删除、设为私密或直播尚未开始。';
  }
  if (lower.includes('unsupported url')) {
    return '暂不支持解析该链接格式。请确认输入的是完整的视频、推文或直播网址（如 https://x.com/i/broadcasts/...）。';
  }

  const lines = msg.split('\n').filter((l) => l.includes('ERROR:') || l.trim().length > 0);
  const lastErr =
    [...lines].reverse().find((l) => l.includes('ERROR:')) || lines[lines.length - 1] || '解析失败';
  return lastErr.replace(/^ERROR:\s*/i, '').trim();
}

async function probeM3u8Duration(
  m3u8Url: string,
  proxy: string,
  isDirect: boolean,
  env: NodeJS.ProcessEnv,
  httpHeaders?: Record<string, string>
): Promise<{ duration: number; segmentCount: number } | null> {
  try {
    // Preserve exact query encoding & signed params on internal CDN m3u8 URLs
    const safeUrl = assertSafeRawHttpUrl(m3u8Url);
    const args = [
      '-sL',
      '--max-time',
      '8',
      '--proto',
      '=http,https',
      '--proto-redir',
      '=http,https',
      '--max-filesize',
      '8388608',
    ];
    if (isDirect) {
      args.push('--noproxy', '*');
    } else if (proxy) {
      args.push('-x', proxy);
    }

    if (httpHeaders && typeof httpHeaders === 'object') {
      for (const [key, val] of Object.entries(httpHeaders)) {
        if (
          typeof key === 'string' &&
          typeof val === 'string' &&
          SAFE_HTTP_HEADERS.has(key.toLowerCase()) &&
          !/[\x00-\x1f\x7f]/.test(key) &&
          !/[\x00-\x1f\x7f]/.test(val)
        ) {
          args.push('-H', `${key}: ${val}`);
        }
      }
    }

    args.push('--', safeUrl);

    const { stdout } = await execFileAsync('curl', args, {
      env,
      timeout: 9500,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    });
    const lines = stdout.split(/\r?\n/);
    let total = 0;
    let count = 0;
    for (const line of lines) {
      if (line.startsWith('#EXTINF:')) {
        const val = parseFloat(line.slice('#EXTINF:'.length).split(',')[0]);
        if (Number.isFinite(val) && val > 0) {
          total += val;
          count += 1;
        }
      }
    }
    if (count > 0 && total > 0) {
      return { duration: Math.round(total), segmentCount: count };
    }
    return null;
  } catch {
    return null;
  }
}

function detectCodecLabel(vcodec?: string | null): string | undefined {
  if (!vcodec || vcodec === 'none') return undefined;
  const v = vcodec.toLowerCase();
  if (v.startsWith('avc1') || v.includes('h264')) return 'H.264';
  if (v.startsWith('hev1') || v.startsWith('hvc1') || v.includes('hevc') || v.includes('h265')) return 'HEVC';
  if (v.startsWith('vp09') || v.startsWith('vp9')) return 'VP9';
  if (v.startsWith('av01') || v.includes('av1')) return 'AV1';
  return undefined;
}

function isTikTokWatermarked(f: RawYtDlpFormat): boolean {
  const id = (f.format_id || '').toLowerCase();
  const note = (f.format_note || '').toLowerCase();
  const hasCleanMarker =
    id.includes('nowatermark') ||
    id.includes('no_watermark') ||
    note.includes('no watermark') ||
    note.includes('nowatermark');
  if (hasCleanMarker) return false;
  return id.includes('watermark') || note.includes('watermark');
}

function scoreVideoCandidate(f: MediaFormat): number {
  let score = 0;
  if (!f.isWatermarked) score += 100;
  if (f.codecLabel === 'H.264') score += 6;
  else if (f.codecLabel === 'HEVC') score += 4;
  else if (f.codecLabel === 'VP9') score += 2;
  if (f.ext === 'mp4') score += 2;
  if (f.hasAudio) score += 2;
  if (f.protocol === 'https' || f.protocol === 'http') score += 1;
  return score;
}

const AUDIO_ONLY_EXTENSIONS = new Set(['m4a', 'mp3', 'aac', 'ogg', 'opus', 'flac', 'wav', 'weba']);

function getEffectiveResolution(width?: number | null, height?: number | null): number {
  const w = width || 0;
  const h = height || 0;
  if (w > 0 && h > 0) {
    return Math.min(w, h);
  }
  return h || w;
}

function getFormatRankResolution(f: MediaFormat): number {
  const res = getEffectiveResolution(f.width, f.height);
  if (res > 0) return res;
  const idLower = (f.formatId || '').toLowerCase();
  // Preserve sensible ranking for progressive streams that omit dimensions
  if (idLower === 'direct') return 1081;
  if (idLower === 'hd') return 721;
  if (idLower === 'sd') return 480;
  return 0;
}

function normalizeFormats(
  rawFormats: RawYtDlpFormat[],
  duration?: number,
  platform: Exclude<PlatformId, 'all'> = 'other'
): { formats: MediaFormat[]; isAudioOnlySource: boolean } {
  const cleaned = rawFormats.filter((f) => {
    if (!f.format_id) return false;
    if (f.ext === 'mhtml') return false;
    if (f.format_note?.toLowerCase().includes('storyboard')) return false;
    if (f.vcodec === 'none' && f.acodec === 'none') return false;
    return true;
  });

  const videoMap = new Map<string, MediaFormat>();
  for (const f of cleaned) {
    const extLower = (f.ext || '').toLowerCase();
    const idLower = (f.format_id || '').toLowerCase();
    const isExplicitAudioOnly =
      f.vcodec === 'none' ||
      (AUDIO_ONLY_EXTENSIONS.has(extLower) && !(f.height && f.height > 0) && (!f.vcodec || f.vcodec === 'none'));
    const hasVideo =
      !isExplicitAudioOnly &&
      (Boolean(f.vcodec && f.vcodec !== 'none') ||
        Boolean(f.height && f.height > 0) ||
        Boolean(f.width && f.width > 0) ||
        extLower === 'mp4' ||
        extLower === 'mkv' ||
        extLower === 'webm' ||
        extLower === 'flv' ||
        extLower === 'ts' ||
        extLower === 'mov' ||
        (platform === 'facebook' && (idLower === 'hd' || idLower === 'sd')) ||
        (platform === 'xiaohongshu' && idLower === 'direct'));
    if (!hasVideo) continue;

    // In yt-dlp, acodec === 'none' means video-only; null/undefined means unknown (typically muxed progressive/HLS)
    const hasAudio = f.acodec !== 'none';

    const effectiveRes = getEffectiveResolution(f.width, f.height);
    const tbr = f.tbr ? Math.round(f.tbr) : 0;
    const fps = f.fps ? Math.round(f.fps) : undefined;
    const codecLabel = detectCodecLabel(f.vcodec);
    const watermarked = platform === 'tiktok' || platform === 'douyin' ? isTikTokWatermarked(f) : false;
    const filesize = f.filesize || f.filesize_approx || undefined;
    const estimatedSize =
      !filesize && duration && tbr ? Math.round(((tbr * 1000) / 8) * duration) : undefined;

    let badge: string | undefined;
    if (platform === 'tiktok') {
      badge = watermarked ? '带水印' : '无水印';
    } else if (platform === 'douyin' && watermarked) {
      badge = '带水印';
    } else if (platform === 'xiaohongshu' && idLower === 'direct') {
      badge = '原画';
    } else if (platform === 'facebook' && idLower === 'hd') {
      badge = 'HD';
    } else if (effectiveRes >= 2160) {
      badge = '4K';
    } else if (effectiveRes >= 1440) {
      badge = '2K';
    } else if (fps && fps >= 50) {
      badge = `${fps}fps`;
    }

    const resolutionLabel =
      effectiveRes > 0
        ? `${effectiveRes}p`
        : platform === 'facebook' && idLower === 'hd'
          ? '高清 HD'
          : platform === 'facebook' && idLower === 'sd'
            ? '标清 SD'
            : platform === 'xiaohongshu' && idLower === 'direct'
              ? '原画直链'
              : f.format_id || '未知画质';

    const labelParts = [resolutionLabel];
    if (fps && fps >= 50) labelParts.push(`${fps}fps`);
    if (codecLabel) labelParts.push(codecLabel);
    if (tbr) labelParts.push(tbr >= 1000 ? `${(tbr / 1000).toFixed(1)} Mbps` : `${tbr} kbps`);

    // Keep clean representative tiers without flooding 30+ redundant DASH variants;
    // when dimensions are absent (effectiveRes === 0), key by format_id so Facebook hd/sd & XHS direct never collide.
    const fpsBucket = fps && fps >= 50 ? 'hi' : 'std';
    const codecBucket = codecLabel || 'std';
    const dedupeKey =
      effectiveRes > 0
        ? `${effectiveRes}-${fpsBucket}-${codecBucket}-${watermarked ? 'wm' : 'clean'}`
        : `0-${idLower}-${watermarked ? 'wm' : 'clean'}`;
    const existing = videoMap.get(dedupeKey);
    const candidate: MediaFormat = {
      formatId: f.format_id!,
      label: labelParts.join(' · '),
      ext: f.ext || 'mp4',
      width: f.width ?? undefined,
      height: f.height ?? undefined,
      fps,
      tbr: tbr || undefined,
      vcodec: f.vcodec ?? undefined,
      acodec: f.acodec ?? undefined,
      codecLabel,
      isWatermarked: watermarked,
      badge,
      protocol: f.protocol ?? undefined,
      filesize,
      estimatedSize,
      hasVideo: true,
      hasAudio,
      audioOnly: false,
    };

    if (
      !existing ||
      scoreVideoCandidate(candidate) > scoreVideoCandidate(existing) ||
      (scoreVideoCandidate(candidate) === scoreVideoCandidate(existing) && (candidate.tbr || 0) > (existing.tbr || 0))
    ) {
      videoMap.set(dedupeKey, candidate);
    }
  }

  const sortedVideos = Array.from(videoMap.values())
    .sort((a, b) => {
      // TikTok & Douyin clean (no watermark) always rank strictly above watermarked streams
      const wmDiff = Number(Boolean(a.isWatermarked)) - Number(Boolean(b.isWatermarked));
      if (wmDiff !== 0) return wmDiff;
      const resDiff = getFormatRankResolution(b) - getFormatRankResolution(a);
      if (resDiff !== 0) return resDiff;
      const fpsDiff = (b.fps || 0) - (a.fps || 0);
      if (fpsDiff !== 0) return fpsDiff;
      const scoreDiff = scoreVideoCandidate(b) - scoreVideoCandidate(a);
      if (scoreDiff !== 0) return scoreDiff;
      return (b.tbr || 0) - (a.tbr || 0);
    })
    .slice(0, 9);

  if (sortedVideos.length > 0) {
    sortedVideos[0].isRecommended = true;
    return { formats: sortedVideos, isAudioOnlySource: false };
  }

  // Fallback for pure audio sources (e.g. X Spaces, podcasts, audio-only streams)
  const audioMap = new Map<string, MediaFormat>();
  for (const f of cleaned) {
    const extLower = (f.ext || '').toLowerCase();
    const hasAudio = Boolean(f.acodec && f.acodec !== 'none') || AUDIO_ONLY_EXTENSIONS.has(extLower);
    if (!hasAudio) continue;

    const rate = Math.round(f.abr || f.tbr || 0);
    const ext = f.ext || 'm4a';
    const filesize = f.filesize || f.filesize_approx || undefined;
    const estimatedSize =
      !filesize && duration && rate ? Math.round(((rate * 1000) / 8) * duration) : undefined;
    const labelParts = ['纯音频'];
    if (rate > 0) labelParts.push(`${rate} kbps`);
    labelParts.push(ext.toUpperCase());

    const dedupeKey = `${rate}-${ext}`;
    if (!audioMap.has(dedupeKey)) {
      audioMap.set(dedupeKey, {
        formatId: f.format_id!,
        label: labelParts.join(' · '),
        ext,
        tbr: rate || undefined,
        acodec: f.acodec ?? undefined,
        protocol: f.protocol ?? undefined,
        filesize,
        estimatedSize,
        hasVideo: false,
        hasAudio: true,
        audioOnly: true,
      });
    }
  }

  const sortedAudio = Array.from(audioMap.values()).sort((a, b) => (b.tbr || 0) - (a.tbr || 0));
  if (sortedAudio.length > 0) {
    sortedAudio[0].isRecommended = true;
    return { formats: sortedAudio, isAudioOnlySource: true };
  }

  return { formats: [], isAudioOnlySource: false };
}

let activeParseController: AbortController | null = null;
let activeParseChild: ChildProcess | null = null;
const activeTranscriptChildren = new Set<ChildProcess>();

export function killActiveTranscriptProbesSync(): void {
  for (const child of Array.from(activeTranscriptChildren)) {
    killProcessGroup(child, 'SIGKILL');
  }
  activeTranscriptChildren.clear();
}

export function cancelActiveParse(): void {
  if (activeParseController) {
    activeParseController.abort();
    activeParseController = null;
  }
  if (activeParseChild) {
    const target = activeParseChild;
    activeParseChild = null;
    if (isChildAlive(target)) {
      killProcessGroup(target, 'SIGTERM');
      setTimeout(() => {
        if (isChildAlive(target)) {
          killProcessGroup(target, 'SIGKILL');
        }
      }, 1500);
    }
  }
}

export async function runYtdlpJson(
  args: string[],
  settings: AppSettings,
  options?: { signal?: AbortSignal; timeoutMs?: number; trackActive?: boolean }
): Promise<RawYtDlpInfo> {
  const ytdlpPath = findBinary('yt-dlp', settings.customYtdlpPath);
  if (!ytdlpPath) {
    throw new Error('未检测到 yt-dlp，请前往「设置与诊断」检查运行环境或一键安装 yt-dlp。');
  }
  const ffmpegPath = findBinary('ffmpeg', settings.customFfmpegPath);
  const env = buildSpawnEnv(ytdlpPath, ffmpegPath, settings.proxyMode);
  const timeoutMs = options?.timeoutMs ?? 60000;

  return new Promise<RawYtDlpInfo>((resolve, reject) => {
    if (options?.signal?.aborted) {
      reject(new Error('解析已取消'));
      return;
    }

    const child = spawn(ytdlpPath, args, {
      env,
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    if (options?.trackActive) {
      activeParseChild = child;
    }

    const stdoutChunks: Buffer[] = [];
    let stdoutBytes = 0;
    const maxStdoutBytes = 16 * 1024 * 1024;
    let stderrTail = '';
    let settled = false;
    let forceKillTimer: NodeJS.Timeout | null = null;

    const cleanup = (clearForceKill = false) => {
      if (options?.trackActive && activeParseChild === child) {
        activeParseChild = null;
      }
      clearTimeout(timeoutTimer);
      if (clearForceKill && forceKillTimer) {
        clearTimeout(forceKillTimer);
        forceKillTimer = null;
      }
      options?.signal?.removeEventListener('abort', onAbort);
    };

    const fail = (err: Error, clearForceKill = false) => {
      if (settled) return;
      settled = true;
      cleanup(clearForceKill);
      reject(err);
    };

    const onAbort = () => {
      if (isChildAlive(child)) {
        killProcessGroup(child, 'SIGTERM');
        forceKillTimer = setTimeout(() => {
          if (isChildAlive(child)) {
            killProcessGroup(child, 'SIGKILL');
          }
        }, 1500);
      }
      fail(new Error('解析已取消'), false);
    };

    options?.signal?.addEventListener('abort', onAbort, { once: true });

    const timeoutTimer = setTimeout(() => {
      if (isChildAlive(child)) {
        killProcessGroup(child, 'SIGTERM');
        forceKillTimer = setTimeout(() => {
          if (isChildAlive(child)) {
            killProcessGroup(child, 'SIGKILL');
          }
        }, 2000);
      }
      fail(new Error('链接解析超时，请检查网络或代理配置后重试。'), false);
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes <= maxStdoutBytes) {
        stdoutChunks.push(chunk);
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-8000);
    });

    child.on('error', (err) => {
      fail(new Error(`启动 yt-dlp 失败：${err.message}`), true);
    });

    child.on('close', (code) => {
      if (forceKillTimer) {
        clearTimeout(forceKillTimer);
        forceKillTimer = null;
      }
      if (settled) return;
      settled = true;
      cleanup(true);
      if (code !== 0) {
        reject(new Error(mapYtdlpError(stderrTail || `链接解析失败 (exit code ${code})`)));
        return;
      }
      try {
        const rawText = Buffer.concat(stdoutChunks).toString('utf8');
        const parsed = JSON.parse(rawText) as RawYtDlpInfo;
        resolve(parsed);
      } catch {
        reject(new Error('解析器返回了无效的数据格式，请稍后重试。'));
      }
    });
  });
}

export async function parseMediaUrl(
  rawUrl: string,
  settings: AppSettings,
  options?: { signal?: AbortSignal; trackActive?: boolean; ephemeralCookieFile?: string; customDataDir?: string }
): Promise<MediaInfo> {
  const url = assertHttpUrl(rawUrl);
  const platformMeta = detectPlatform(url);

  let controller: AbortController | null = null;
  let effectiveSignal = options?.signal;
  if (options?.trackActive) {
    cancelActiveParse();
    controller = new AbortController();
    activeParseController = controller;
    effectiveSignal = controller.signal;
  }

  try {
    const ytdlpPath = findBinary('yt-dlp', settings.customYtdlpPath);
    if (!ytdlpPath) {
      throw new Error('未检测到 yt-dlp，请前往「设置与诊断」检查运行环境或指定 yt-dlp 路径。');
    }

    const ffmpegPath = findBinary('ffmpeg', settings.customFfmpegPath);
    const env = buildSpawnEnv(ytdlpPath, ffmpegPath, settings.proxyMode);
    const proxy = await resolveEffectiveProxy(settings, url);
    if (effectiveSignal?.aborted) {
      throw new Error('解析已取消');
    }

    const authProxyArgs = buildAuthAndProxyArgs(
      settings,
      proxy,
      options?.ephemeralCookieFile,
      options?.customDataDir
    );
    const args = [
      '--dump-single-json',
      '--no-playlist',
      '--no-warnings',
      '--no-update',
      '--extractor-retries',
      '5',
      ...authProxyArgs,
      '--',
      url,
    ];

    const parsed = await runYtdlpJson(args, settings, {
      signal: effectiveSignal,
      timeoutMs: 60000,
      trackActive: options?.trackActive,
    });

    const nonNullEntries = Array.isArray(parsed.entries)
      ? parsed.entries.filter((e): e is RawYtDlpInfo => Boolean(e))
      : [];
    const info = nonNullEntries.length > 0 ? nonNullEntries[0] : parsed;
    const effectivePlatformMeta = resolveEffectivePlatformMeta(
      platformMeta,
      info.webpage_url,
      info.extractor_key || info.extractor
    );
    const rawFormats = info.formats || [];
    const isLive = Boolean(info.is_live || info.live_status === 'is_live');
    let duration = info.duration ?? undefined;
    let durationProbed = false;
    let segmentCount: number | undefined;

    if (!duration && !isLive) {
      const m3u8Fmt =
        [...rawFormats]
          .reverse()
          .find((f) => f.url && (f.protocol?.includes('m3u8') || f.url.includes('.m3u8'))) || null;
      if (m3u8Fmt?.url && !effectiveSignal?.aborted) {
        const probed = await probeM3u8Duration(
          m3u8Fmt.url,
          proxy,
          settings.proxyMode === 'direct',
          env,
          m3u8Fmt.http_headers
        );
        if (probed) {
          duration = probed.duration;
          segmentCount = probed.segmentCount;
          durationProbed = true;
        }
      }
    }

    const { formats, isAudioOnlySource } = normalizeFormats(rawFormats, duration, effectivePlatformMeta.id);

    const ephemeralCheck = validateEphemeralCookieFile(
      options?.ephemeralCookieFile,
      options?.customDataDir
    );
    const hasCookie = Boolean(
      ephemeralCheck.validPath ||
        (settings.cookieMode === 'browser' && settings.cookieBrowser) ||
        (settings.cookieMode === 'file' && settings.cookieFilePath)
    );
    const maxRes = formats.reduce(
      (max, f) => Math.max(max, getEffectiveResolution(f.width, f.height)),
      0
    );
    const hasCleanTikTok = formats.some((f) => !f.isWatermarked);

    let playlistHint =
      (info.webpage_url ? detectPlaylistHint(info.webpage_url, effectivePlatformMeta.id) : undefined) ||
      detectPlaylistHint(url, effectivePlatformMeta.id);
    if (!playlistHint && nonNullEntries.length > 1) {
      playlistHint = {
        detected: true,
        reason: `检测到合集或分页内容（共 ${nonNullEntries.length} 项），可展开选择下载`,
        playlistUrl: info.webpage_url || url,
      };
    }

    const subtitleLangSet = new Set<string>([
      ...Object.keys(info.subtitles || {}),
      ...Object.keys(info.automatic_captions || {}),
    ]);
    const subtitlesAvailable = Array.from(subtitleLangSet)
      .filter((s) => s !== 'live_chat' && s !== 'danmaku')
      .slice(0, 12);

    return {
      url,
      webpageUrl: info.webpage_url || url,
      extractor: info.extractor_key || info.extractor || 'Video',
      platform: effectivePlatformMeta.id,
      platformLabel: effectivePlatformMeta.label,
      platformHint: getPlatformHint(effectivePlatformMeta.id, hasCookie, maxRes || undefined, hasCleanTikTok),
      playlistHint,
      chaptersCount: Array.isArray(info.chapters) ? info.chapters.length : 0,
      subtitlesAvailable: subtitlesAvailable.length > 0 ? subtitlesAvailable : undefined,
      id: info.id || String(Date.now()),
      title: info.fulltitle || info.title || '未命名视频',
      uploader: info.uploader || info.channel || info.uploader_id || '未知作者',
      uploaderId: info.uploader_id || undefined,
      thumbnail: info.thumbnail || undefined,
      isLive,
      wasLive: Boolean(info.was_live || info.live_status === 'was_live'),
      liveStatus: info.live_status || undefined,
      timestamp: info.release_timestamp || info.timestamp || undefined,
      duration,
      durationProbed,
      segmentCount,
      isAudioOnlySource,
      formats,
    };
  } finally {
    if (controller && activeParseController === controller) {
      activeParseController = null;
    }
  }
}

function resolvePlaylistEntryUrl(
  entry: RawYtDlpInfo,
  index: number,
  parentUrl: string,
  platform: string
): string {
  const candidate = entry.webpage_url || entry.url;
  if (candidate && /^https?:\/\//i.test(candidate)) {
    return candidate;
  }
  if (platform === 'youtube' && entry.id) {
    return `https://www.youtube.com/watch?v=${entry.id}`;
  }
  if (platform === 'bilibili') {
    try {
      const base = new URL(parentUrl);
      if (entry.id) {
        const bvMatch = entry.id.match(/^(BV[a-zA-Z0-9]+)(?:_p(\d+))?/i);
        if (bvMatch) {
          return bvMatch[2]
            ? `https://www.bilibili.com/video/${bvMatch[1]}?p=${bvMatch[2]}`
            : `https://www.bilibili.com/video/${bvMatch[1]}`;
        }
      }
      base.searchParams.set('p', String(index));
      return base.toString();
    } catch {
      // fall through
    }
  }
  return parentUrl;
}

export async function parsePlaylistUrl(
  rawUrl: string,
  settings: AppSettings,
  options?: { ephemeralCookieFile?: string; customDataDir?: string }
): Promise<PlaylistInfo> {
  const url = assertHttpUrl(rawUrl);
  const initialPlatformMeta = detectPlatform(url);

  // Cancel any in-flight parse so concurrent playlist/media probes never leak yt-dlp children
  cancelActiveParse();
  const controller = new AbortController();
  activeParseController = controller;

  try {
    const ytdlpPath = findBinary('yt-dlp', settings.customYtdlpPath);
    if (!ytdlpPath) {
      throw new Error('未检测到 yt-dlp，请前往「设置与诊断」检查运行环境。');
    }

    const proxy = await resolveEffectiveProxy(settings, url);
    if (controller.signal.aborted) {
      throw new Error('解析已取消');
    }

    const authProxyArgs = buildAuthAndProxyArgs(
      settings,
      proxy,
      options?.ephemeralCookieFile,
      options?.customDataDir
    );

    // Strip Bilibili ?p= query param if caller passed a multi-part episode URL directly
    let targetPlaylistUrl = url;
    if (initialPlatformMeta.id === 'bilibili') {
      try {
        const parsedBili = new URL(url);
        if (parsedBili.searchParams.has('p')) {
          parsedBili.searchParams.delete('p');
          targetPlaylistUrl = parsedBili.toString();
        }
      } catch {
        // keep original
      }
    }

    const args = [
      '--flat-playlist',
      '--dump-single-json',
      '--no-warnings',
      '--no-update',
      '--extractor-retries',
      '5',
      '--playlist-end',
      '100',
      ...authProxyArgs,
      '--',
      targetPlaylistUrl,
    ];

    const parsed = await runYtdlpJson(args, settings, {
      signal: controller.signal,
      timeoutMs: 60000,
      trackActive: true,
    });

    const effectivePlatformMeta = resolveEffectivePlatformMeta(
      initialPlatformMeta,
      parsed.webpage_url,
      parsed.extractor_key || parsed.extractor
    );
    const nonNullEntries = Array.isArray(parsed.entries)
      ? parsed.entries.filter((e): e is RawYtDlpInfo => Boolean(e))
      : [];
    const rawEntries = nonNullEntries.length > 0 ? nonNullEntries : [parsed];
    const entries: PlaylistEntry[] = rawEntries.map((item, idx) => {
      const index = idx + 1;
      return {
        id: item.id || `${index}`,
        index,
        title: item.fulltitle || item.title || `第 ${index} 集`,
        url: resolvePlaylistEntryUrl(item, index, targetPlaylistUrl, effectivePlatformMeta.id),
        duration: item.duration ?? undefined,
        thumbnail: item.thumbnail || undefined,
        uploader: item.uploader || item.channel || parsed.uploader || undefined,
      };
    });

    return {
      id: parsed.id || String(Date.now()),
      title: parsed.fulltitle || parsed.title || `${effectivePlatformMeta.label} 播放列表`,
      uploader: parsed.uploader || parsed.channel || parsed.uploader_id || '合集作者',
      platform: effectivePlatformMeta.id,
      platformLabel: effectivePlatformMeta.label,
      webpageUrl: parsed.webpage_url || targetPlaylistUrl,
      totalCount: entries.length,
      entries,
    };
  } finally {
    if (activeParseController === controller) {
      activeParseController = null;
    }
  }
}

function rankSubtitleFile(fileName: string, preferredPatterns: string[]): number {
  const langMatch = fileName.match(/^sub\.(.+)\.(?:vtt|srt)$/i);
  const lang = (langMatch ? langMatch[1] : '').toLowerCase();

  for (let i = 0; i < preferredPatterns.length; i += 1) {
    const pat = preferredPatterns[i].trim();
    if (!pat || pat.startsWith('-')) continue;
    try {
      const re = new RegExp(`^(?:${pat})$`, 'i');
      if (re.test(lang)) {
        // Exact/short tags (e.g. "zh-hans", "en", "en-orig") rank slightly ahead of long regional variants
        return i * 10 + (lang.length <= 7 ? 0 : 1);
      }
    } catch {
      if (lang.includes(pat.toLowerCase().replace(/\.\*/g, ''))) {
        return i * 10;
      }
    }
  }

  if (lang.startsWith('zh') || lang === 'ai-zh') return 500;
  if (lang.startsWith('en') || lang === 'ai-en') return 600;
  return 900;
}

function runTranscriptYtdlp(
  ytdlpPath: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs = 45000
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    // Discard stdout ('ignore') so multi-track yt-dlp logs can never fill the OS pipe buffer and deadlock
    const child = spawn(ytdlpPath, args, {
      env,
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    activeTranscriptChildren.add(child);

    let stderrTail = '';
    let settled = false;
    let timedOut = false;
    let forceKillTimer: NodeJS.Timeout | null = null;

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (forceKillTimer) {
        clearTimeout(forceKillTimer);
        forceKillTimer = null;
      }
      activeTranscriptChildren.delete(child);
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      if (isChildAlive(child)) {
        killProcessGroup(child, 'SIGTERM');
        forceKillTimer = setTimeout(() => {
          if (isChildAlive(child)) {
            killProcessGroup(child, 'SIGKILL');
          }
          finish(new Error('提取字幕超时，请检查网络连接后重试。'));
        }, 1500);
      } else {
        finish(new Error('提取字幕超时，请检查网络连接后重试。'));
      }
    }, timeoutMs);

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-8000);
    });
    child.on('error', (err) => {
      finish(err);
    });
    child.on('close', (code) => {
      if (timedOut) {
        finish(new Error('提取字幕超时，请检查网络连接后重试。'));
        return;
      }
      if (code === 0) {
        finish();
      } else {
        finish(new Error(mapYtdlpError(stderrTail || `yt-dlp exited with code ${code}`)));
      }
    });
  });
}

export async function extractTranscript(
  payload: ExtractTranscriptPayload,
  settings: AppSettings,
  customDataDir?: string
): Promise<TranscriptResult> {
  const safeUrl = assertHttpUrl(payload.url);
  const platformMeta = payload.platform ? getPlatformMeta(payload.platform) : detectPlatform(safeUrl);
  const ytdlpPath = findBinary('yt-dlp', settings.customYtdlpPath);
  if (!ytdlpPath) {
    throw new Error('未检测到 yt-dlp，请前往「偏好与诊断」检查运行环境。');
  }

  const ffmpegPath = findBinary('ffmpeg', settings.customFfmpegPath);
  const env = buildSpawnEnv(ytdlpPath, ffmpegPath, settings.proxyMode);
  const proxy = await resolveEffectiveProxy(settings, safeUrl);
  const authProxyArgs = buildAuthAndProxyArgs(
    settings,
    proxy,
    payload.ephemeralCookieFile,
    customDataDir
  );

  const stagingRoot = getStagingRoot(customDataDir);
  const tmpDir = path.join(stagingRoot, `transcript-${randomUUID()}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  const userLangs = normalizeSubLangList(payload.subLangs?.trim() || settings.subLangs?.trim());
  const baseLangs = userLangs.length > 0 ? [...userLangs] : ['zh.*', 'en.*'];
  // Include Bilibili AI subtitles (ai-zh / ai-en) when Chinese or English is requested
  const expandedLangs = [...baseLangs];
  if (expandedLangs.some((l) => /^zh/i.test(l)) && !expandedLangs.includes('ai-zh')) {
    expandedLangs.push('ai-zh');
  }
  if (expandedLangs.some((l) => /^en/i.test(l)) && !expandedLangs.includes('ai-en')) {
    expandedLangs.push('ai-en');
  }
  const subLangsArg = `${expandedLangs.join(',')},-live_chat,-danmaku`;

  const buildBaseArgs = (withSubLangs: boolean): string[] => {
    const out: string[] = [
      '--skip-download',
      '--write-subs',
      '--write-auto-subs',
      '--sub-format',
      'vtt/srt/best',
      '--no-playlist',
      '--no-warnings',
      '--no-update',
      '--extractor-retries',
      '4',
    ];
    if (withSubLangs) {
      out.push('--sub-langs', subLangsArg);
    } else if (platformMeta.id === 'bilibili') {
      // Bilibili only exposes a handful of subtitle tracks; explicitly exclude danmaku.xml
      out.push('--sub-langs', 'all,-live_chat,-danmaku');
    }
    // For other platforms (e.g. YouTube), omitting --sub-langs makes yt-dlp download ONLY
    // the single best available manual/auto subtitle track without triggering HTTP 429.
    if (ffmpegPath) {
      out.push('--ffmpeg-location', path.dirname(ffmpegPath), '--convert-subs', 'srt');
    }
    out.push(
      ...authProxyArgs,
      '-P',
      `home:${tmpDir}`,
      '-o',
      'sub.%(ext)s',
      '--',
      safeUrl
    );
    return out;
  };

  try {
    await runTranscriptYtdlp(ytdlpPath, buildBaseArgs(true), env, 45000);

    const scanSubtitleFiles = () =>
      fs
        .readdirSync(tmpDir)
        .filter((f) => /\.(vtt|srt)$/i.test(f))
        .sort((a, b) => rankSubtitleFile(a, expandedLangs) - rankSubtitleFile(b, expandedLangs));

    let files = scanSubtitleFiles();

    // Fallback for videos whose only subtitles are in non-zh/en languages (e.g. ja/ko/es/fr)
    if (files.length === 0) {
      try {
        await runTranscriptYtdlp(ytdlpPath, buildBaseArgs(false), env, 30000);
        files = scanSubtitleFiles();
      } catch {
        // keep empty files so the friendly "no subtitles" error is surfaced below
      }
    }

    if (files.length === 0) {
      throw new Error('该视频未提供可用字幕或自动语音字幕轨，无法提取文稿。');
    }

    const pickedFile = files[0];
    const langMatch = pickedFile.match(/^sub\.(.+)\.(?:vtt|srt)$/i);
    const detectedLang = langMatch ? langMatch[1] : 'auto';
    const rawContent = fs.readFileSync(path.join(tmpDir, pickedFile), 'utf8');
    const cues = parseSubtitleToCues(rawContent);
    if (cues.length === 0) {
      throw new Error('字幕文件为空或格式不支持，未能解析出有效文本。');
    }

    const plainText = formatTranscriptPlainText(cues);
    const markdown = formatTranscriptMarkdown(cues, {
      title: payload.title,
      uploader: payload.uploader,
      url: safeUrl,
      language: detectedLang,
    });
    const srt = formatTranscriptSrt(cues);

    let savedPath: string | undefined;
    if (payload.saveToDir && payload.saveToDir.trim()) {
      const baseDir = path.resolve(payload.saveToDir.trim());
      const targetDir = settings.subfolderByPlatform
        ? path.join(baseDir, sanitizeSubfolderName(platformMeta.folderName) || 'Other')
        : baseDir;
      fs.mkdirSync(targetDir, { recursive: true });

      const fmt = payload.saveFormat || 'markdown';
      const ext = fmt === 'markdown' ? 'md' : fmt === 'srt' ? 'srt' : 'txt';
      const safeStem = sanitizeFileStem(payload.title, 'transcript', 80);
      const safeLang = sanitizeFileStem(detectedLang, 'auto', 24);
      const fileName = `${safeStem}.${safeLang}.${ext}`;
      savedPath = resolveUniqueDestPath(path.join(targetDir, fileName));
      const outputContent = fmt === 'markdown' ? markdown : fmt === 'srt' ? srt : plainText;
      fs.writeFileSync(savedPath, outputContent, 'utf8');
    }

    return {
      language: detectedLang,
      cueCount: cues.length,
      charCount: plainText.length,
      plainText,
      markdown,
      srt,
      savedPath,
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Retry cleanup briefly in case Windows still holds file handle during subprocess teardown
      setTimeout(() => {
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {
          // ignore
        }
      }, 1500);
    }
  }
}

export function selectFormatForPreset(
  info: MediaInfo,
  preset: QualityPreset,
  preferH264 = false
): { formatId: string; formatLabel: string; audioOnly: boolean; hasVideoAndAudio?: boolean; estimatedSize?: number } {
  if (preset === 'audio' || info.isAudioOnlySource) {
    const audioFmt = info.formats.find((f) => f.audioOnly);
    return {
      formatId: audioFmt?.formatId || 'bestaudio',
      formatLabel: audioFmt ? audioFmt.label : '仅音频',
      audioOnly: true,
      hasVideoAndAudio: false,
      estimatedSize: audioFmt?.filesize || audioFmt?.estimatedSize,
    };
  }

  const videoFormats = info.formats.filter((f) => f.hasVideo);
  if (videoFormats.length === 0) {
    return {
      formatId: 'best',
      formatLabel: '自动最高画质',
      audioOnly: false,
    };
  }

  const isH264 = (f: MediaFormat) =>
    f.codecLabel === 'H.264' || Boolean(f.vcodec?.toLowerCase().startsWith('avc1'));

  const cap = preset === '1080p' ? 1080 : preset === '720p' ? 720 : Number.POSITIVE_INFINITY;
  const eligible =
    cap === Number.POSITIVE_INFINITY
      ? videoFormats
      : videoFormats.filter((f) => getEffectiveResolution(f.width, f.height) <= cap);
  const pool = eligible.length > 0 ? eligible : [videoFormats[videoFormats.length - 1]];

  let chosen: MediaFormat;
  if (preferH264) {
    const cleanH264 = pool.find((f) => !f.isWatermarked && isH264(f));
    const anyH264 = pool.find((f) => isH264(f));
    chosen = cleanH264 || anyH264 || pool[0];
  } else {
    chosen = pool[0];
  }

  return {
    formatId: chosen.formatId,
    formatLabel: chosen.label,
    audioOnly: false,
    hasVideoAndAudio: chosen.hasAudio,
    estimatedSize: chosen.filesize || chosen.estimatedSize,
  };
}

function parseSizeStringToBytes(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'N/A' || trimmed === 'NA' || trimmed === 'None') return undefined;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) return Math.round(Number(trimmed));
  const match = trimmed.match(/([\d.]+)\s*(KiB|MiB|GiB|KB|MB|GB|kB|B)/i);
  if (!match) return undefined;
  const val = parseFloat(match[1]);
  const unit = match[2].toLowerCase();
  const scale: Record<string, number> = {
    b: 1,
    kb: 1000,
    mb: 1000 ** 2,
    gb: 1000 ** 3,
    kib: 1024,
    mib: 1024 ** 2,
    gib: 1024 ** 3,
  };
  return Math.round(val * (scale[unit] || 1));
}

function parseHmsToSeconds(hms: string): number | undefined {
  const parts = hms.split(':').map((n) => parseFloat(n));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return undefined;
  return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]);
}

function formatCompactBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function formatLiveTimestamp(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(
    d.getMinutes()
  )}${pad(d.getSeconds())}`;
}

function appendTagToTemplate(template: string, tag: string): string {
  if (template.endsWith('.%(ext)s')) {
    return `${template.slice(0, -'.%(ext)s'.length)} [${tag}].%(ext)s`;
  }
  return `${template} [${tag}]`;
}

function addLiveTimestampToTemplate(template: string, startedAt: number): string {
  if (template.includes('epoch') || template.includes('timestamp')) {
    return template;
  }
  return appendTagToTemplate(template, formatLiveTimestamp(startedAt));
}

function formatClipTokenForFilename(raw?: string, fallback = '00m00s'): string {
  if (!raw) return fallback;
  const parts = raw.split(':');
  if (parts.length === 3) {
    return `${parts[0].padStart(2, '0')}h${parts[1]}m${parts[2]}s`;
  }
  if (parts.length === 2) {
    return `${parts[0].padStart(2, '0')}m${parts[1]}s`;
  }
  return fallback;
}

function addClipRangeToTemplate(template: string, start?: string, end?: string): string {
  if (!start && !end) return template;
  const startTok = formatClipTokenForFilename(start, '00m00s');
  const endTok = end ? formatClipTokenForFilename(end, 'end') : 'end';
  return appendTagToTemplate(template, `clip ${startTok}-${endTok}`);
}

function resolvePredestCandidate(predestPath: string | undefined, container: string): string | undefined {
  if (!predestPath) return undefined;
  if (fs.existsSync(predestPath)) return predestPath;
  const parsed = path.parse(predestPath);
  const withContainer = path.join(parsed.dir, `${parsed.name}.${container}`);
  if (fs.existsSync(withContainer)) return withContainer;
  for (const ext of ['mp4', 'mkv', 'm4a', 'mp3', 'flac', 'wav', 'webm', 'ts']) {
    const candidate = path.join(parsed.dir, `${parsed.name}.${ext}`);
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

function cleanupTaskStagingDir(taskId: string, customDataDir?: string): void {
  try {
    const stagingDir = getTaskStagingDir(taskId, customDataDir);
    if (fs.existsSync(stagingDir)) {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    }
  } catch (err) {
    logger.warn('ytdlp', `Staging dir cleanup failed for task ${taskId}`, err);
  }
}

async function salvageStagingMediaToOutput(
  task: DownloadTask,
  stagingDir: string,
  container: string,
  ffmpegPath: string | null,
  env: NodeJS.ProcessEnv,
  minBytes = 1
): Promise<string | undefined> {
  if (!fs.existsSync(stagingDir)) return undefined;
  try {
    const entries = fs.readdirSync(stagingDir);
    const candidates: Array<{ fullPath: string; name: string; size: number; isPart: boolean }> = [];
    for (const entry of entries) {
      if (/\.(jpg|jpeg|png|webp|vtt|srt|ass|xml|ytdl|json|txt)$/i.test(entry)) continue;
      const fullPath = path.join(stagingDir, entry);
      try {
        const stat = fs.lstatSync(fullPath);
        if (!stat.isFile() || stat.size < minBytes) continue;
        const isPart = /\.part$/i.test(entry);
        const stripped = isPart ? entry.slice(0, -'.part'.length) : entry;
        if (!/\.(mp4|mkv|ts|m4a|mp3|flac|wav|webm|flv|mov|aac|opus|ogg)$/i.test(stripped)) continue;
        candidates.push({ fullPath, name: entry, size: stat.size, isPart });
      } catch {
        // ignore single entry stat error
      }
    }

    if (candidates.length === 0) return undefined;
    // Prefer finalized (non-.part) largest media file, else largest .part media file
    candidates.sort((a, b) => {
      if (a.isPart !== b.isPart) return a.isPart ? 1 : -1;
      return b.size - a.size;
    });
    const picked = candidates[0];
    fs.mkdirSync(task.outputDir, { recursive: true });

    const cleanName = picked.isPart ? picked.name.slice(0, -'.part'.length) : picked.name;
    const parsedName = path.parse(cleanName);
    const targetExt = task.audioOnly
      ? parsedName.ext || '.m4a'
      : `.${container}`;
    const desiredDest = resolveUniqueDestPath(path.join(task.outputDir, `${parsedName.name}${targetExt}`));

    // When salvaging an interrupted live .part stream, remux on local staging SSD first so
    // container headers (moov) are valid AND cloud-drive targets never hang during ffmpeg writes.
    if (picked.isPart && ffmpegPath && !task.audioOnly) {
      const localRemuxPath = path.join(stagingDir, `${parsedName.name}.xcast-remux${targetExt}`);
      const remuxArgs = [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-err_detect',
        'ignore_err',
        '-i',
        picked.fullPath,
        '-c',
        'copy',
      ];
      if (container === 'mp4') {
        remuxArgs.push('-movflags', '+faststart');
      }
      remuxArgs.push(localRemuxPath);
      try {
        await execFileAsync(ffmpegPath, remuxArgs, {
          env,
          timeout: 120000,
          windowsHide: true,
        });
        if (fs.existsSync(localRemuxPath) && fs.statSync(localRemuxPath).size > 0) {
          await moveFileAsync(localRemuxPath, desiredDest);
          return desiredDest;
        }
      } catch (remuxErr) {
        logger.warn('ytdlp', `Staging live remux fallback failed for task ${task.id}, moving raw file`, remuxErr);
        try {
          if (fs.existsSync(localRemuxPath)) fs.unlinkSync(localRemuxPath);
        } catch {
          // ignore
        }
      }
    }

    const fallbackDest = resolveUniqueDestPath(path.join(task.outputDir, cleanName));
    await moveFileAsync(picked.fullPath, fallbackDest);
    return fallbackDest;
  } catch (err) {
    logger.warn('ytdlp', `Failed to salvage staging media for task ${task.id}`, err);
    return undefined;
  }
}

function salvageStagingSubtitlesToOutput(
  task: DownloadTask,
  stagingDir: string,
  targetDir: string
): string[] {
  const moved: string[] = [];
  if (!fs.existsSync(stagingDir)) return moved;
  try {
    fs.mkdirSync(targetDir, { recursive: true });
    const entries = fs.readdirSync(stagingDir);
    for (const entry of entries) {
      if (!/\.(xml|vtt|srt|ass|ssa|lrc)$/i.test(entry) || entry.endsWith('.part')) continue;
      const src = path.join(stagingDir, entry);
      try {
        const stat = fs.lstatSync(src);
        if (!stat.isFile() || stat.size <= 0) continue;
        const dest = resolveUniqueDestPath(path.join(targetDir, entry));
        moveFileSync(src, dest);
        moved.push(dest);
      } catch {
        // ignore single subtitle move error
      }
    }
  } catch (err) {
    logger.warn('ytdlp', `Failed to move external subtitles/danmaku for task ${task.id}`, err);
  }
  return moved;
}

function cleanupPartialFiles(task: DownloadTask, customDataDir?: string): void {
  cleanupTaskStagingDir(task.id, customDataDir);

  const refPath = task.predestPath || task.outputPath;
  if (!refPath) return;

  try {
    const resolvedDir = path.resolve(task.outputDir);
    const refDir = path.dirname(path.resolve(refPath));
    if (!isPathWithinDir(refDir, resolvedDir) || !fs.existsSync(refDir)) return;

    const baseName = path.basename(refPath);
    const stem = path.parse(baseName).name;
    if (!stem || stem.length < 2) return;

    const entries = fs.readdirSync(refDir);
    for (const entry of entries) {
      if (!entry.startsWith(stem)) continue;
      const isTemp =
        entry.endsWith('.part') ||
        entry.endsWith('.ytdl') ||
        /\.part-Frag\d+(?:\.part)?$/i.test(entry) ||
        /\.f\d+\.[^.]+\.part$/i.test(entry) ||
        /\.temp\.[^.]+$/i.test(entry);
      if (!isTemp) continue;

      const fullPath = path.join(refDir, entry);
      try {
        const stat = fs.lstatSync(fullPath);
        if (stat.isFile()) {
          fs.unlinkSync(fullPath);
        }
      } catch {
        // ignore single file cleanup errors
      }
    }
  } catch (err) {
    logger.warn('ytdlp', `Partial cleanup failed for task ${task.id}`, err);
  }
}

export class DownloadManager {
  private store: AppStore;
  private tasks: DownloadTask[];
  private processes = new Map<string, ChildProcess>();
  private launchingIds = new Set<string>();
  private stopRequested = new Set<string>();
  private cancelRequested = new Set<string>();
  private pauseRequested = new Set<string>();
  private stallRestartRequested = new Set<string>();
  private stallRetries = new Map<string, number>();
  private liveFromStartFallbackUsed = new Set<string>();
  private lastProgressAt = new Map<string, number>();
  private lastProgressBytes = new Map<string, number>();
  private lastProgressFrag = new Map<string, number>();
  private slowWarnedAt = new Map<string, number>();
  private activeTimers = new Map<string, NodeJS.Timeout[]>();

  private emitListener: ((tasks: DownloadTask[]) => void) | null = null;
  private progressListener: ((patches: TaskProgressPatch[]) => void) | null = null;
  private lifecycleListener: ((event: TaskLifecycleEvent) => void) | null = null;

  private pendingProgressPatches = new Map<string, TaskProgressPatch>();
  private progressTimer: NodeJS.Timeout | null = null;
  private diskMonitorTimer: NodeJS.Timeout | null = null;
  private stallMonitorTimer: NodeJS.Timeout | null = null;
  private isDiskChecking = false;
  private shuttingDown = false;

  constructor(store: AppStore) {
    this.store = store;
    this.tasks = store.getTasks();
    this.cleanupOrphanStagingDirs();
  }

  private isInterruptedTask(task: DownloadTask): boolean {
    if (task.status === 'failed') return true;
    const hasInterruptMarker = Boolean(task.error && /中断|interrupted/i.test(task.error));
    // Matches both v1.0.1 interrupted VOD tasks (status='paused' + interrupt error)
    // and legacy v1.0.0 interrupted tasks (status='canceled' + interrupt error),
    // while never resurrecting manually paused or manually canceled tasks.
    if ((task.status === 'paused' || task.status === 'canceled') && hasInterruptMarker) {
      return true;
    }
    return false;
  }

  private cleanupOrphanStagingDirs(): void {
    try {
      const root = getStagingRoot(this.store.getDataDir());
      if (!fs.existsSync(root)) return;
      const keepIds = new Set(
        this.tasks
          .filter(
            (t) =>
              t.status === 'paused' ||
              t.status === 'failed' ||
              t.status === 'queued' ||
              this.isInterruptedTask(t)
          )
          .map((t) => t.id)
      );
      const entries = fs.readdirSync(root, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (!keepIds.has(entry.name)) {
          fs.rmSync(path.join(root, entry.name), { recursive: true, force: true });
        }
      }
    } catch (err) {
      logger.warn('ytdlp', 'Failed to prune orphan staging directories', err);
    }
  }

  setUpdateListener(listener: (tasks: DownloadTask[]) => void): void {
    this.emitListener = listener;
  }

  setProgressListener(listener: (patches: TaskProgressPatch[]) => void): void {
    this.progressListener = listener;
  }

  setLifecycleListener(listener: (event: TaskLifecycleEvent) => void): void {
    this.lifecycleListener = listener;
  }

  listTasks(): DownloadTask[] {
    return this.tasks.map((t) => ({ ...t, logs: [...t.logs] }));
  }

  getActiveSummary(): { activeCount: number; recordingCount: number; vodProgress: number | null } {
    let activeCount = 0;
    let recordingCount = 0;
    let vodSum = 0;
    let vodCount = 0;

    for (const t of this.tasks) {
      if (t.status === 'queued' || t.status === 'downloading' || t.status === 'recording' || t.status === 'finalizing') {
        activeCount += 1;
      }
      if (t.status === 'recording') {
        recordingCount += 1;
      }
      if (!t.isLive && (t.status === 'downloading' || t.status === 'finalizing')) {
        vodSum += Math.min(100, Math.max(0, t.progress || 0));
        vodCount += 1;
      }
    }

    return {
      activeCount,
      recordingCount,
      vodProgress: vodCount > 0 ? vodSum / vodCount / 100 : null,
    };
  }

  hasActiveLiveByBroadcastOrUrl(broadcastId?: string, url?: string): boolean {
    const activeStatuses = new Set(['queued', 'downloading', 'recording', 'finalizing']);
    return this.tasks.some(
      (t) =>
        activeStatuses.has(t.status) &&
        ((broadcastId && t.broadcastId === broadcastId) || (url && t.url === url))
    );
  }

  private emitTasks(persistImmediate = false): void {
    this.store.setTasks(this.tasks, persistImmediate);
    if (this.emitListener) {
      this.emitListener(this.listTasks());
    }
    this.syncDiskMonitor();
    this.syncStallMonitor();
  }

  private queueProgressPatch(task: DownloadTask): void {
    this.pendingProgressPatches.set(task.id, {
      id: task.id,
      progress: task.progress,
      speed: task.speed,
      eta: task.eta,
      downloadedBytes: task.downloadedBytes,
      totalBytes: task.totalBytes,
      fragmentIndex: task.fragmentIndex,
      fragmentCount: task.fragmentCount,
      elapsedSeconds: task.elapsedSeconds,
      updatedAt: task.updatedAt,
    });

    if (!this.progressTimer) {
      this.progressTimer = setTimeout(() => {
        this.progressTimer = null;
        if (this.pendingProgressPatches.size === 0) return;
        const patches = Array.from(this.pendingProgressPatches.values());
        this.pendingProgressPatches.clear();
        this.progressListener?.(patches);
      }, 250);
    }
  }

  private appendLog(task: DownloadTask, line: string): void {
    const clean = line.trim();
    if (!clean) return;
    task.logs.push(clean);
    if (task.logs.length > MAX_TASK_LOGS) {
      task.logs = task.logs.slice(-MAX_TASK_LOGS);
    }
  }

  private clearTaskTimers(taskId: string): void {
    const timers = this.activeTimers.get(taskId);
    if (timers) {
      for (const timer of timers) {
        clearTimeout(timer);
      }
      this.activeTimers.delete(taskId);
    }
  }

  private addTaskTimer(taskId: string, timer: NodeJS.Timeout): void {
    const list = this.activeTimers.get(taskId) || [];
    list.push(timer);
    this.activeTimers.set(taskId, list);
  }

  private syncDiskMonitor(): void {
    const hasRecording = this.tasks.some((t) => t.isLive && t.status === 'recording');
    if (hasRecording && !this.diskMonitorTimer) {
      this.diskMonitorTimer = setInterval(() => {
        void this.checkRecordingDiskSpace();
      }, 10000);
    } else if (!hasRecording && this.diskMonitorTimer) {
      clearInterval(this.diskMonitorTimer);
      this.diskMonitorTimer = null;
    }
  }

  private syncStallMonitor(): void {
    const hasDownloadingVod = this.tasks.some((t) => !t.isLive && t.status === 'downloading');
    if (hasDownloadingVod && !this.stallMonitorTimer) {
      this.stallMonitorTimer = setInterval(() => {
        this.checkStalledDownloads();
      }, 15000);
    } else if (!hasDownloadingVod && this.stallMonitorTimer) {
      clearInterval(this.stallMonitorTimer);
      this.stallMonitorTimer = null;
    }
  }

  private checkStalledDownloads(): void {
    const now = Date.now();
    for (const task of this.tasks) {
      if (task.isLive || task.status !== 'downloading') continue;
      if (this.cancelRequested.has(task.id) || this.pauseRequested.has(task.id) || this.stallRestartRequested.has(task.id)) {
        continue;
      }

      const child = this.processes.get(task.id);
      if (!child) continue;

      const lastActive = this.lastProgressAt.get(task.id) ?? task.updatedAt ?? now;
      const idleMs = now - lastActive;

      if (idleMs >= 45000 && idleMs < 120000) {
        const prevWarn = this.slowWarnedAt.get(task.id) || 0;
        if (now - prevWarn >= 60000) {
          this.slowWarnedAt.set(task.id, now);
          this.appendLog(task, '当前分片响应较慢，正在等待网络数据...');
          this.emitTasks(false);
        }
      } else if (idleMs >= 120000) {
        const retries = this.stallRetries.get(task.id) || 0;
        logger.warn('ytdlp', `Download stalled >120s for task ${task.id} (retries=${retries}), killing hung process group`);
        this.stallRestartRequested.add(task.id);
        this.clearTaskTimers(task.id);
        this.appendLog(
          task,
          retries < 2
            ? `检测到传输停滞超过 120 秒，正在自动重启断点续传 (${retries + 1}/2)...`
            : '检测到传输停滞超过 120 秒且已达自动恢复上限，正在终止卡死连接...'
        );
        this.emitTasks(true);
        killProcessGroup(child, 'SIGTERM');
        const forceKill = setTimeout(() => {
          if (this.processes.has(task.id) && isChildAlive(child)) {
            killProcessGroup(child, 'SIGKILL');
          }
        }, 3000);
        this.addTaskTimer(task.id, forceKill);
      }
    }
  }

  private async checkRecordingDiskSpace(): Promise<void> {
    if (this.isDiskChecking) return;
    this.isDiskChecking = true;
    try {
      const settings = this.store.getSettings();
      const thresholdBytes = Math.max(256, settings.minFreeSpaceMB || 1024) * 1024 * 1024;
      const recordings = this.tasks.filter(
        (t) => t.isLive && t.status === 'recording' && !this.stopRequested.has(t.id)
      );
      if (recordings.length === 0) return;

      const stagingRoot = getStagingRoot(this.store.getDataDir());
      const checkedDirs = new Map<string, number>();

      const probeDir = async (dir: string): Promise<number | undefined> => {
        const key = normalizePathForCompare(dir);
        let avail = checkedDirs.get(key);
        if (avail === undefined) {
          const info = await getDiskSpace(dir);
          if (!info) return undefined;
          avail = info.availableBytes;
          checkedDirs.set(key, avail);
        }
        return avail;
      };

      const stagingAvail = await probeDir(stagingRoot);

      for (const task of recordings) {
        const outAvail = await probeDir(task.outputDir);
        const samples = [outAvail, stagingAvail].filter((v): v is number => v !== undefined);
        if (samples.length === 0) continue;
        const available = Math.min(...samples);

        if (available < thresholdBytes) {
          const lowLocation =
            stagingAvail !== undefined && stagingAvail === available && outAvail !== available
              ? '本地暂存盘'
              : '目标磁盘';
          logger.warn(
            'ytdlp',
            `Low disk space (${formatCompactBytes(available)} on ${lowLocation}) while recording ${task.id}, stopping safely.`
          );
          this.appendLog(
            task,
            `警告：${lowLocation}剩余空间低于安全阈值（当前 ${formatCompactBytes(available)}），自动安全停止并封装保存。`
          );
          await this.stopAndSaveTask(task.id);
          this.lifecycleListener?.({ type: 'low-disk-stop', task: { ...task, logs: [...task.logs] }, availableBytes: available });
        }
      }
    } finally {
      this.isDiskChecking = false;
    }
  }

  async startDownload(payload: StartDownloadPayload): Promise<DownloadTask> {
    const safeUrl = assertHttpUrl(payload.url);
    const settings = this.store.getSettings();
    assertSafeFilenameTemplate(settings.filenameTemplate);

    const safeClipStart = assertValidClipTime(payload.clipStart);
    const safeClipEnd = assertValidClipTime(payload.clipEnd);
    if (safeClipStart && safeClipEnd) {
      if (parseClipTimeToSeconds(safeClipEnd) <= parseClipTimeToSeconds(safeClipStart)) {
        throw new Error('裁剪结束时间必须大于开始时间。');
      }
    } else if (!safeClipStart && safeClipEnd && parseClipTimeToSeconds(safeClipEnd) <= 0) {
      throw new Error('裁剪结束时间必须大于 00:00。');
    }

    const effectiveAudioFmt = payload.audioOnly
      ? payload.audioFormatOverride || settings.audioFormat || 'm4a'
      : undefined;

    const activeStatuses = new Set(['queued', 'downloading', 'recording', 'finalizing', 'paused']);
    if (!payload.forceDuplicate) {
      const duplicate = this.tasks.find((t) => {
        if (!activeStatuses.has(t.status)) return false;
        if (t.url !== safeUrl) return false;
        if (t.formatId !== (payload.formatId || 'best')) return false;
        if (t.audioOnly !== Boolean(payload.audioOnly)) return false;
        if ((t.clipStart || '') !== (safeClipStart || '')) return false;
        if ((t.clipEnd || '') !== (safeClipEnd || '')) return false;
        if (payload.audioOnly) {
          const tAudioFmt = t.audioFormatOverride || settings.audioFormat || 'm4a';
          if (tAudioFmt !== effectiveAudioFmt) return false;
        }
        return true;
      });
      if (duplicate) {
        throw new Error('该链接与所选画质已在活动任务队列中，请勿重复添加。');
      }
    }

    const ephemeral = validateEphemeralCookieFile(payload.ephemeralCookieFile, this.store.getDataDir());
    const detectedPlatform = payload.platform || detectPlatform(safeUrl).id;
    const baseOutputDir = payload.outputDir?.trim() || settings.downloadDir;

    let finalSubfolder = sanitizeSubfolderName(payload.subfolderName);
    // Avoid nesting a platform folder inside Watchlist's already-dedicated uploader outputDir
    const isWatcherDedicatedDir = Boolean(payload.sourceWatcherId && payload.outputDir?.trim());
    if (!finalSubfolder && settings.subfolderByPlatform && !isWatcherDedicatedDir) {
      finalSubfolder = getPlatformMeta(detectedPlatform).folderName;
    }

    const outputDir = finalSubfolder ? path.join(baseOutputDir, finalSubfolder) : baseOutputDir;
    fs.mkdirSync(outputDir, { recursive: true });

    const now = Date.now();
    const task: DownloadTask = {
      id: randomUUID(),
      url: safeUrl,
      title: (payload.title || '未命名视频').trim(),
      uploader: (payload.uploader || '未知作者').trim(),
      thumbnail: payload.thumbnail,
      platform: detectedPlatform,
      isLive: Boolean(payload.isLive),
      liveFromStart: Boolean(payload.liveFromStart),
      formatId: payload.formatId || 'best',
      formatLabel: payload.formatLabel || '自动最高画质',
      audioOnly: Boolean(payload.audioOnly),
      hasVideoAndAudio: payload.hasVideoAndAudio,
      outputDir,
      subfolderName: finalSubfolder,
      status: 'queued',
      progress: 0,
      totalBytes: payload.estimatedSize,
      fragmentCount: payload.segmentCount,
      sourceWatcherId: payload.sourceWatcherId,
      broadcastId: payload.broadcastId,
      ephemeralCookieFile: ephemeral.validPath,
      clipStart: safeClipStart,
      clipEnd: safeClipEnd,
      sponsorBlock: payload.sponsorBlock,
      preferH264: payload.preferH264,
      embedChapters: payload.embedChapters,
      saveThumbnailFile: payload.saveThumbnailFile,
      downloadSubsOverride: payload.downloadSubsOverride,
      downloadDanmaku: payload.downloadDanmaku,
      audioFormatOverride: payload.audioFormatOverride,
      logs: [`任务已创建：${payload.title} (${payload.formatLabel})`],
      createdAt: now,
      updatedAt: now,
    };

    this.tasks.unshift(task);
    this.emitTasks(true);
    this.pumpQueue();
    return { ...task, logs: [...task.logs] };
  }

  async enqueueFromExtension(params: {
    url: string;
    ephemeralCookieFile?: string;
    pageTitle?: string;
    qualityPreset?: QualityPreset;
  }): Promise<DownloadTask> {
    const safeUrl = assertHttpUrl(params.url);
    const settings = this.store.getSettings();
    const info = await parseMediaUrl(safeUrl, settings, {
      trackActive: false,
      ephemeralCookieFile: params.ephemeralCookieFile,
      customDataDir: this.store.getDataDir(),
    });
    const picked = selectFormatForPreset(info, params.qualityPreset || 'best', settings.preferH264);
    return this.startDownload({
      url: info.webpageUrl || safeUrl,
      title: info.title || params.pageTitle || '未命名视频',
      uploader: info.uploader,
      thumbnail: info.thumbnail,
      platform: info.platform,
      isLive: info.isLive,
      liveFromStart: settings.liveFromStart,
      formatId: picked.formatId,
      formatLabel: picked.formatLabel,
      audioOnly: picked.audioOnly,
      hasVideoAndAudio: picked.hasVideoAndAudio,
      estimatedSize: picked.estimatedSize,
      segmentCount: info.segmentCount,
      preferH264: settings.preferH264,
      ephemeralCookieFile: params.ephemeralCookieFile,
    });
  }

  async enqueueBatch(payload: BatchEnqueuePayload): Promise<BatchEnqueueResult> {
    const settings = this.store.getSettings();
    const rawUrls = Array.isArray(payload.urls) ? payload.urls : [];
    const seen = new Set<string>();
    const uniqueUrls: string[] = [];

    for (const raw of rawUrls) {
      if (typeof raw !== 'string') continue;
      const trimmed = raw.trim();
      if (!trimmed) continue;
      let dedupeKey = trimmed;
      try {
        dedupeKey = assertHttpUrl(trimmed);
      } catch {
        // Keep raw trimmed string so invalid URLs still surface an item error in results
      }
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      uniqueUrls.push(dedupeKey);
      if (uniqueUrls.length >= 100) break;
    }

    const effectivePreferH264 =
      payload.preferH264 !== undefined ? payload.preferH264 : settings.preferH264;
    const results: BatchEnqueueItemResult[] = [];
    let queued = 0;
    let failed = 0;

    for (const url of uniqueUrls) {
      if (this.shuttingDown) break;
      try {
        const safeUrl = assertHttpUrl(url);
        const info = await parseMediaUrl(safeUrl, settings, {
          trackActive: false,
          ephemeralCookieFile: payload.ephemeralCookieFile,
          customDataDir: this.store.getDataDir(),
        });
        const picked = selectFormatForPreset(info, payload.qualityPreset || 'best', effectivePreferH264);
        const task = await this.startDownload({
          url: info.webpageUrl || safeUrl,
          title: info.title,
          uploader: info.uploader,
          thumbnail: info.thumbnail,
          platform: info.platform,
          isLive: info.isLive,
          liveFromStart: Boolean(payload.liveFromStart),
          formatId: picked.formatId,
          formatLabel: picked.formatLabel,
          audioOnly: picked.audioOnly,
          hasVideoAndAudio: picked.hasVideoAndAudio,
          outputDir: payload.outputDir,
          subfolderName: payload.subfolderName,
          estimatedSize: picked.estimatedSize,
          segmentCount: info.segmentCount,
          sponsorBlock: payload.sponsorBlock,
          preferH264: effectivePreferH264,
          ephemeralCookieFile: payload.ephemeralCookieFile,
        });
        queued += 1;
        results.push({ url: safeUrl, ok: true, taskId: task.id, title: task.title });
      } catch (err) {
        failed += 1;
        results.push({
          url,
          ok: false,
          error: err instanceof Error ? err.message : '解析或入队失败',
        });
      }
    }

    return {
      total: uniqueUrls.length,
      queued,
      failed,
      results,
    };
  }

  public pumpQueue(): void {
    if (this.shuttingDown) return;
    const settings = this.store.getSettings();

    const activeNonLiveCount = this.tasks.filter(
      (t) =>
        !t.isLive &&
        (t.status === 'downloading' || t.status === 'finalizing' || this.launchingIds.has(t.id))
    ).length;

    const activeLiveCount = this.tasks.filter(
      (t) =>
        t.isLive &&
        (t.status === 'recording' || t.status === 'finalizing' || this.launchingIds.has(t.id))
    ).length;

    let vodSlots = Math.max(0, settings.maxConcurrent - activeNonLiveCount);
    let liveSlots = Math.max(0, MAX_CONCURRENT_LIVE - activeLiveCount);

    // FIFO order: oldest queued task first
    const queuedTasks = [...this.tasks]
      .reverse()
      .filter((t) => t.status === 'queued' && !this.launchingIds.has(t.id));

    for (const task of queuedTasks) {
      if (task.isLive) {
        if (liveSlots > 0) {
          liveSlots -= 1;
          this.launchingIds.add(task.id);
          void this.launchTask(task);
        }
      } else if (vodSlots > 0) {
        vodSlots -= 1;
        this.launchingIds.add(task.id);
        void this.launchTask(task);
      }
    }
  }

  private isTaskStillQueued(taskId: string): boolean {
    if (this.cancelRequested.has(taskId) || this.pauseRequested.has(taskId)) return false;
    const current = this.tasks.find((t) => t.id === taskId);
    return Boolean(current && current.status === 'queued');
  }

  private failLaunch(task: DownloadTask, message: string): void {
    this.launchingIds.delete(task.id);
    if (!this.tasks.some((t) => t.id === task.id)) return;
    task.status = 'failed';
    task.speed = undefined;
    task.eta = undefined;
    task.error = message;
    task.updatedAt = Date.now();
    this.appendLog(task, `启动失败：${message}`);
    this.emitTasks(true);
    this.lifecycleListener?.({ type: 'task-failed', task: { ...task, logs: [...task.logs] } });
    this.lifecycleListener?.({ type: 'task-ended', task: { ...task, logs: [...task.logs] } });
    this.pumpQueue();
  }

  private async launchTask(task: DownloadTask): Promise<void> {
    try {
      const settings = this.store.getSettings();
      const safeUrl = assertHttpUrl(task.url);
      const ytdlpPath = findBinary('yt-dlp', settings.customYtdlpPath);
      if (!ytdlpPath) {
        this.failLaunch(task, '未找到 yt-dlp 可执行文件，请在「设置与诊断」检查配置或一键安装。');
        return;
      }

      const ffmpegPath = findBinary('ffmpeg', settings.customFfmpegPath);
      const container = settings.outputContainer === 'mkv' ? 'mkv' : 'mp4';
      const hasClipRange = Boolean(task.clipStart || task.clipEnd);
      const effectiveDownloadSubs =
        task.downloadSubsOverride !== undefined ? task.downloadSubsOverride : settings.downloadSubs;
      const effectiveDanmaku =
        task.downloadDanmaku !== undefined ? task.downloadDanmaku : settings.downloadDanmaku;
      const effectiveSponsorBlock =
        task.sponsorBlock !== undefined ? task.sponsorBlock : settings.sponsorBlock;
      const effectivePreferH264 =
        task.preferH264 !== undefined ? task.preferH264 : settings.preferH264;
      const effectiveEmbedChapters =
        task.embedChapters !== undefined ? task.embedChapters : settings.embedChapters;
      const effectiveAudioFormat = task.audioFormatOverride || settings.audioFormat || 'm4a';
      const taskPlatform = task.platform || detectPlatform(safeUrl).id;

      const canEmbedThumbnail =
        settings.embedThumbnail && !task.isLive && !(task.audioOnly && effectiveAudioFormat === 'wav');
      const keepExternalSubs =
        !task.isLive &&
        !task.audioOnly &&
        ((taskPlatform === 'bilibili' && effectiveDanmaku) ||
          (effectiveDownloadSubs && !settings.embedSubs));

      const needsFfmpeg =
        task.isLive ||
        task.audioOnly ||
        !task.hasVideoAndAudio ||
        hasClipRange ||
        container === 'mkv' ||
        settings.embedMetadata ||
        canEmbedThumbnail ||
        Boolean(task.saveThumbnailFile && !task.isLive) ||
        Boolean(taskPlatform === 'youtube' && effectiveSponsorBlock && !task.isLive) ||
        Boolean(effectiveEmbedChapters && !task.isLive && !task.audioOnly) ||
        (effectiveDownloadSubs && settings.embedSubs && !task.isLive && !task.audioOnly);

      if (needsFfmpeg && !ffmpegPath) {
        this.failLaunch(
          task,
          '未检测到 ffmpeg，无法完成流合并、格式封装或音频提取。请安装 ffmpeg 或在「设置与诊断」中指定路径。'
        );
        return;
      }

      // Check disk space before starting (both staging SSD and final target dir)
      const dataDir = this.store.getDataDir();
      const stagingRoot = getStagingRoot(dataDir);
      const stagingDir = getTaskStagingDir(task.id, dataDir);
      fs.mkdirSync(stagingRoot, { recursive: true });

      const diskTargets = [task.outputDir];
      if (normalizePathForCompare(stagingRoot) !== normalizePathForCompare(task.outputDir)) {
        diskTargets.push(stagingRoot);
      }
      const minBytes = Math.max(256, settings.minFreeSpaceMB || 1024) * 1024 * 1024;
      const estimatedNeed = task.totalBytes ? Math.round(task.totalBytes * 1.15) : 0;
      const requiredBytes = Math.max(minBytes, estimatedNeed);

      for (const dirTarget of diskTargets) {
        const diskInfo = await getDiskSpace(dirTarget);
        if (!this.isTaskStillQueued(task.id)) {
          this.launchingIds.delete(task.id);
          this.pumpQueue();
          return;
        }
        if (diskInfo && diskInfo.availableBytes < requiredBytes) {
          this.failLaunch(
            task,
            `磁盘剩余空间不足（${dirTarget} 当前可用 ${formatCompactBytes(
              diskInfo.availableBytes
            )}，至少需要 ${formatCompactBytes(requiredBytes)}），已阻止启动以防止文件损坏。`
          );
          return;
        }
      }

      const proxy = await resolveEffectiveProxy(settings, safeUrl);
      if (!this.isTaskStillQueued(task.id)) {
        this.launchingIds.delete(task.id);
        this.pumpQueue();
        return;
      }
      const env = buildSpawnEnv(ytdlpPath, ffmpegPath, settings.proxyMode, proxy);

      const ephemeralStatus = validateEphemeralCookieFile(
        task.ephemeralCookieFile,
        this.store.getDataDir()
      );
      const authProxyArgs = buildAuthAndProxyArgs(
        settings,
        proxy,
        task.ephemeralCookieFile,
        this.store.getDataDir()
      );
      if (ephemeralStatus.validPath) {
        this.appendLog(task, '已应用浏览器扩展传递的临时站点 Cookie。');
      } else if (ephemeralStatus.expired) {
        this.appendLog(task, '扩展临时 Cookie 已过期清理，回退使用全局 Cookie 配置。');
      }
      const startedAt = Date.now();
      const rawTemplate = assertSafeFilenameTemplate(
        settings.filenameTemplate || DEFAULT_FILENAME_TEMPLATE
      );
      const safeStart = assertValidClipTime(task.clipStart);
      const safeEnd = assertValidClipTime(task.clipEnd);

      let finalTemplate = task.isLive
        ? addLiveTimestampToTemplate(rawTemplate, startedAt)
        : rawTemplate;
      if (!task.isLive && (safeStart || safeEnd)) {
        finalTemplate = addClipRangeToTemplate(finalTemplate, safeStart, safeEnd);
      }
      // Prevent filename collisions & --continue skipping when another task targets the same URL in the same dir
      if (!task.isLive) {
        const hasSiblingSameUrl = this.tasks.some(
          (other) =>
            other.id !== task.id &&
            other.status !== 'canceled' &&
            other.url === task.url &&
            normalizePathForCompare(other.outputDir) === normalizePathForCompare(task.outputDir) &&
            (other.clipStart || '') === (safeStart || '') &&
            (other.clipEnd || '') === (safeEnd || '')
        );
        if (hasSiblingSameUrl) {
          const fmtTag = sanitizeFileStem(
            task.audioOnly ? effectiveAudioFormat : task.formatId || 'dup',
            'dup',
            16
          );
          finalTemplate = appendTagToTemplate(finalTemplate, `${fmtTag}-${task.id.slice(0, 6)}`);
        }
      }

      fs.mkdirSync(task.outputDir, { recursive: true });
      fs.mkdirSync(stagingDir, { recursive: true });

      const cloudTarget = isCloudStoragePath(task.outputDir);
      if (cloudTarget) {
        this.appendLog(task, '检测到云盘保存目录，已启用本地 SSD 暂存，封装完成后自动移入云盘。');
      }

      const activeVodCount = Math.max(
        1,
        this.tasks.filter(
          (t) =>
            !t.isLive &&
            (t.status === 'downloading' || t.status === 'finalizing' || this.launchingIds.has(t.id))
        ).length
      );
      const userFragments = Math.max(1, settings.concurrentFragments || 8);
      const effectiveFragments = Math.max(
        1,
        Math.min(userFragments, Math.max(4, Math.floor(24 / activeVodCount)))
      );

      const args: string[] = [
        '--no-quiet',
        '--newline',
        '--progress',
        '--no-warnings',
        '--no-update',
        '--no-playlist',
        '--windows-filenames',
        '--continue',
        '--socket-timeout',
        '20',
        '--extractor-retries',
        '5',
      ];

      if (task.isLive) {
        args.push('--retries', 'infinite', '--fragment-retries', 'infinite');
      } else {
        args.push('--retries', '15', '--fragment-retries', '15', '--retry-sleep', 'exp=1:15');
      }

      const rateLimit = sanitizeRateLimit(settings.rateLimit);
      if (rateLimit) {
        args.push('--limit-rate', rateLimit);
      }

      args.push(
        ...authProxyArgs,
        '--print',
        'before_dl:XCAST_PREDEST:%(filename)s',
        '--print',
        'after_move:XCAST_FILEPATH:%(filepath)s',
        '--progress-template',
        'download:XCAST_PROG:%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes,progress.total_bytes_estimate)s|%(progress.fragment_index)s|%(progress.fragment_count)s',
        '-P',
        `temp:${stagingDir}`,
        '-P',
        `thumbnail:${stagingDir}`,
        '-P',
        `subtitle:${keepExternalSubs && !cloudTarget ? task.outputDir : stagingDir}`,
        '-P',
        `home:${cloudTarget ? stagingDir : task.outputDir}`,
        '-o',
        finalTemplate
      );

      if (ffmpegPath) {
        args.push('--ffmpeg-location', path.dirname(ffmpegPath));
      }

      if (task.isLive) {
        if (task.liveFromStart) {
          args.push('--live-from-start');
        } else {
          args.push('--no-live-from-start');
        }
        if (task.audioOnly) {
          args.push(
            '-f',
            task.formatId && task.formatId !== 'best' && task.formatId !== 'bestaudio'
              ? `${task.formatId}/bestaudio/best`
              : 'bestaudio/best',
            '-x',
            '--audio-format',
            effectiveAudioFormat,
            '--audio-quality',
            '0'
          );
        } else {
          if (task.formatId && task.formatId !== 'best') {
            args.push('-f', `${task.formatId}/best`);
          } else {
            args.push('-f', 'best');
          }
          args.push('--remux-video', container);
        }
        if (settings.embedMetadata) {
          args.push('--embed-metadata');
        }
      } else {
        args.push('--concurrent-fragments', String(effectiveFragments));
        if (task.audioOnly) {
          args.push('-x', '--audio-format', effectiveAudioFormat, '--audio-quality', '0');
          if (task.formatId && task.formatId !== 'bestaudio' && task.formatId !== 'best') {
            args.push('-f', `${task.formatId}/bestaudio/best`);
          }
        } else if (task.formatId === 'best' || !task.formatId) {
          if (effectivePreferH264 && container === 'mp4') {
            args.push('-S', 'vcodec:h264,ext:mp4:m4a,res,fps');
          }
          args.push(
            '-f',
            container === 'mp4'
              ? 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best'
              : 'bestvideo+bestaudio/best',
            '--merge-output-format',
            container
          );
        } else if (task.hasVideoAndAudio) {
          args.push('-f', `${task.formatId}/best`, '--remux-video', container);
        } else {
          // Prefer m4a audio when merging into MP4 so macOS QuickTime / editors never get silent Opus-in-MP4
          args.push(
            '-f',
            container === 'mp4'
              ? `${task.formatId}+bestaudio[ext=m4a]/${task.formatId}+bestaudio/best`
              : `${task.formatId}+bestaudio/best`,
            '--merge-output-format',
            container
          );
        }

        // Optional time-range clipping
        if (safeStart || safeEnd) {
          args.push(
            '--download-sections',
            `*${safeStart || '0:00'}-${safeEnd || 'inf'}`,
            '--force-keyframes-at-cuts'
          );
        }

        if (taskPlatform === 'youtube' && effectiveSponsorBlock) {
          args.push('--sponsorblock-remove', 'sponsor,selfpromo,intro,outro');
        }

        if (settings.embedMetadata) {
          args.push('--embed-metadata');
        }
        if (effectiveEmbedChapters && !task.audioOnly) {
          args.push('--embed-chapters');
        }
        if (canEmbedThumbnail || task.saveThumbnailFile) {
          args.push('--write-thumbnail', '--convert-thumbnails', 'jpg');
        }
        if (canEmbedThumbnail) {
          args.push('--embed-thumbnail');
        }
        if (taskPlatform === 'bilibili' && effectiveDanmaku && !task.audioOnly) {
          const langParts = ['danmaku'];
          if (effectiveDownloadSubs) {
            const userLangs = normalizeSubLangList(settings.subLangs);
            const resolvedLangs = userLangs.length > 0 ? userLangs : ['ai-zh', 'zh.*', 'en.*'];
            if (resolvedLangs.some((l) => /^zh/i.test(l)) && !resolvedLangs.includes('ai-zh')) {
              resolvedLangs.push('ai-zh');
            }
            langParts.push(...resolvedLangs, '-live_chat');
            args.push('--write-subs', '--write-auto-subs', '--sub-langs', Array.from(new Set(langParts)).join(','));
          } else {
            args.push('--write-subs', '--sub-langs', 'danmaku');
          }
        } else if (effectiveDownloadSubs && !task.audioOnly) {
          const userLangs = normalizeSubLangList(settings.subLangs);
          const resolvedLangs = userLangs.length > 0 ? userLangs : ['zh.*', 'en.*'];
          if (
            taskPlatform === 'bilibili' &&
            resolvedLangs.some((l) => /^zh/i.test(l)) &&
            !resolvedLangs.includes('ai-zh')
          ) {
            resolvedLangs.push('ai-zh');
          }
          args.push('--write-subs', '--write-auto-subs', '--sub-langs', `${resolvedLangs.join(',')},-live_chat`);
          if (settings.embedSubs) {
            args.push('--embed-subs');
          }
        }
      }

      args.push('--', safeUrl);

      task.status = task.isLive ? 'recording' : 'downloading';
      task.error = undefined;
      task.updatedAt = startedAt;
      this.lastProgressAt.set(task.id, startedAt);
      this.lastProgressBytes.set(task.id, task.downloadedBytes || 0);
      this.lastProgressFrag.set(task.id, task.fragmentIndex || 0);
      this.slowWarnedAt.delete(task.id);
      this.appendLog(
        task,
        `启动任务：${task.isLive ? '[直播录制]' : '[视频下载]'} (${
          task.audioOnly ? effectiveAudioFormat.toUpperCase() : container.toUpperCase()
        }${task.isLive ? '' : ` · 并发分片 ${effectiveFragments} 线程`})`
      );

      const child = spawn(ytdlpPath, args, {
        env,
        detached: process.platform !== 'win32',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.processes.set(task.id, child);
      this.launchingIds.delete(task.id);
      this.emitTasks(true);

      let stdoutBuffer = '';
      let stderrBuffer = '';
      let stderrTail = '';
      let settled = false;
      let finalizingGraceExtended = false;

      const handleLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line) return;

        if (line.startsWith('XCAST_PREDEST:')) {
          const pred = line.slice('XCAST_PREDEST:'.length).trim();
          if (pred) {
            task.predestPath = path.isAbsolute(pred) ? pred : path.join(task.outputDir, pred);
            if (!task.outputPath) {
              task.outputPath = task.predestPath;
            }
          }
          return;
        }

        if (line.startsWith('XCAST_FILEPATH:')) {
          const finalPath = line.slice('XCAST_FILEPATH:'.length).trim();
          if (finalPath) {
            task.outputPath = finalPath;
          }
          return;
        }

        if (line.startsWith('XCAST_PROG:')) {
          const payload = line.slice('XCAST_PROG:'.length);
          const [pctStr, speedStr, etaStr, dlStr, totStr, fragIdxStr, fragCntStr] = payload.split('|');

          const dlBytes = parseSizeStringToBytes(dlStr || '');
          const totBytes = parseSizeStringToBytes(totStr || '');
          const fragIdx = parseInt(fragIdxStr || '', 10);
          const fragCnt = parseInt(fragCntStr || '', 10);

          // Ignore tiny auxiliary downloads (thumbnail jpg / subtitle) when main multi-fragment stream is tracked
          const isSmallSidecarProgress =
            !Number.isFinite(fragCnt) &&
            (task.fragmentCount || 0) > 1 &&
            totBytes !== undefined &&
            totBytes < 256 * 1024 &&
            (dlBytes === undefined || dlBytes < 256 * 1024);

          if (isSmallSidecarProgress) {
            this.lastProgressAt.set(task.id, Date.now());
            return;
          }

          if (Number.isFinite(fragCnt) && fragCnt > 0) {
            task.fragmentCount = fragCnt;
          }
          if (Number.isFinite(fragIdx) && fragIdx >= 0) {
            task.fragmentIndex = fragIdx;
          }

          if (dlBytes !== undefined) {
            task.downloadedBytes = dlBytes;
          }
          if (totBytes !== undefined && totBytes >= 256 * 1024 && totBytes >= (dlBytes || 0)) {
            task.totalBytes = totBytes;
          }

          let pctNum = parseFloat((pctStr || '').replace('%', '').trim());
          if (
            (!Number.isFinite(pctNum) || pctNum <= 0) &&
            task.fragmentCount &&
            task.fragmentCount > 0 &&
            task.fragmentIndex !== undefined &&
            task.fragmentIndex > 0
          ) {
            pctNum = Math.min(99.9, (task.fragmentIndex / task.fragmentCount) * 100);
          }
          if (Number.isFinite(pctNum) && pctNum >= 0) {
            task.progress = Math.min(100, Math.max(0, pctNum));
          }

          const trimmedSpeed = (speedStr || '').trim();
          const speedIsValid = Boolean(
            trimmedSpeed && !trimmedSpeed.includes('N/A') && !trimmedSpeed.includes('Unknown')
          );
          if (speedIsValid) {
            task.speed = trimmedSpeed;
          }
          if (etaStr && !etaStr.includes('N/A') && !etaStr.includes('Unknown')) {
            task.eta = etaStr.trim();
          }

          if (task.isLive) {
            task.elapsedSeconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
          }

          const now = Date.now();
          const prevBytes = this.lastProgressBytes.get(task.id) ?? 0;
          const prevFrag = this.lastProgressFrag.get(task.id) ?? 0;
          const curBytes = task.downloadedBytes ?? 0;
          const curFrag = task.fragmentIndex ?? 0;
          // Only treat current-line positive speed as activity (never stale task.speed or 0.00KiB/s)
          const hasPositiveSpeed =
            speedIsValid && !/^0+(?:\.0+)?\s*[KMGT]?i?B\/s$/i.test(trimmedSpeed);
          if (curBytes > prevBytes || curFrag > prevFrag || hasPositiveSpeed) {
            this.lastProgressAt.set(task.id, now);
            this.lastProgressBytes.set(task.id, curBytes);
            this.lastProgressFrag.set(task.id, curFrag);
            this.slowWarnedAt.delete(task.id);
            if (curFrag > prevFrag + 2 || curBytes > prevBytes + 512 * 1024) {
              this.stallRetries.delete(task.id);
            }
          }

          task.updatedAt = now;
          this.queueProgressPatch(task);
          return;
        }

        // Parse ffmpeg live & VOD clipping (--download-sections) progress lines
        if (line.includes('time=') && line.includes('size=')) {
          const timeMatch = line.match(/(?:^|\s)time=(\d+:\d+:\d+(?:\.\d+)?)/);
          const sizeMatch = line.match(/\bL?size=\s*([\d.]+\s*[KMGT]?i?B)/i);
          const bitrateSpeed = parseFfmpegBitrateToSpeed(line);
          const prevElapsed = task.elapsedSeconds ?? -1;
          const prevBytes = this.lastProgressBytes.get(task.id) ?? 0;
          let progressed = false;

          if (timeMatch) {
            const parsedElapsed = parseHmsToSeconds(timeMatch[1]);
            if (parsedElapsed !== undefined) {
              if (parsedElapsed > prevElapsed) progressed = true;
              task.elapsedSeconds = parsedElapsed;
            }
          }
          if (sizeMatch) {
            const parsedBytes = parseSizeStringToBytes(sizeMatch[1]);
            if (parsedBytes !== undefined) {
              if (parsedBytes > prevBytes) progressed = true;
              task.downloadedBytes = parsedBytes;
              this.lastProgressBytes.set(task.id, parsedBytes);
            }
          }
          if (bitrateSpeed && task.status === 'recording') {
            task.speed = bitrateSpeed;
          }
          const now = Date.now();
          if (progressed) {
            this.lastProgressAt.set(task.id, now);
            this.slowWarnedAt.delete(task.id);
          }
          task.updatedAt = now;
          this.queueProgressPatch(task);
          return;
        }

        const destMatch = line.match(/^\[download\]\s+Destination:\s+(.+)$/);
        if (destMatch) {
          task.outputPath = destMatch[1].trim();
        }

        const remuxDestMatch = line.match(
          /^\[VideoRemuxer\]\s+Remuxing video from .+ to .+?;\s*Destination:\s*"?([^"]+)"?$/
        );
        if (remuxDestMatch) {
          task.outputPath = remuxDestMatch[1].trim();
        }

        const notRemuxMatch = line.match(/^\[VideoRemuxer\]\s+Not remuxing media file "([^"]+)"/);
        if (notRemuxMatch) {
          task.outputPath = notRemuxMatch[1].trim();
        }

        const mergerMatch = line.match(
          /^\[(?:Merger|ExtractAudio)\]\s+(?:Merging formats into|Destination:)\s+"?([^"]+)"?$/
        );
        if (mergerMatch) {
          task.outputPath = mergerMatch[1].trim();
        }

        if (
          line.startsWith('[Merger]') ||
          line.startsWith('[VideoRemuxer]') ||
          line.startsWith('[ExtractAudio]') ||
          line.startsWith('[Metadata]') ||
          line.startsWith('[EmbedThumbnail]') ||
          line.startsWith('[EmbedSubtitle]') ||
          line.startsWith('[FixupM3u8]') ||
          line.startsWith('[MoveFiles]') ||
          line.startsWith('[ModifyChapters]') ||
          line.startsWith('[ThumbnailsConvertor]')
        ) {
          this.lastProgressAt.set(task.id, Date.now());
          // When a stopped live recording enters post-processing/file-move, extend timeout so multi-GB files are not killed mid-remux
          if (this.stopRequested.has(task.id) && !finalizingGraceExtended) {
            finalizingGraceExtended = true;
            this.clearTaskTimers(task.id);
            const extendedTerm = setTimeout(() => {
              if (this.processes.has(task.id) && isChildAlive(child)) {
                logger.warn('ytdlp', `Live post-processing timed out (5m) for ${task.id}, escalating to SIGTERM`);
                killProcessGroup(child, 'SIGTERM');
              }
            }, 5 * 60 * 1000);
            const extendedKill = setTimeout(() => {
              if (this.processes.has(task.id) && isChildAlive(child)) {
                killProcessGroup(child, 'SIGKILL');
              }
            }, 5 * 60 * 1000 + 10000);
            this.addTaskTimer(task.id, extendedTerm);
            this.addTaskTimer(task.id, extendedKill);
          }

          const friendlyLine = line.startsWith('[MoveFiles]')
            ? '正在将完成文件移入目标目录...'
            : line.startsWith('[FixupM3u8]')
              ? '正在修正视频时间戳与封装容器...'
              : line;

          if (task.status !== 'finalizing') {
            task.status = 'finalizing';
            task.progress = 100;
            task.speed = undefined;
            task.eta = undefined;
            this.appendLog(task, friendlyLine);
            task.updatedAt = Date.now();
            this.emitTasks(false);
          } else {
            this.appendLog(task, friendlyLine);
          }
          return;
        }

        if (line.startsWith('[hlsnative] Total fragments:')) {
          const m = line.match(/Total fragments:\s*(\d+)/);
          if (m) {
            task.fragmentCount = parseInt(m[1], 10);
            this.lastProgressAt.set(task.id, Date.now());
            this.queueProgressPatch(task);
          }
        }

        if (!line.startsWith('[download]')) {
          this.lastProgressAt.set(task.id, Date.now());
          if (!isNoisyFfmpegLogLine(line)) {
            this.appendLog(task, line);
          }
        }
      };

      const feedBuffer = (chunk: Buffer, isErr: boolean) => {
        const text = chunk.toString('utf8');
        if (isErr) {
          stderrTail = (stderrTail + text).slice(-6000);
          stderrBuffer += text.replace(/\r/g, '\n');
          if (stderrBuffer.length > MAX_LINE_BUFFER_BYTES) {
            stderrBuffer = stderrBuffer.slice(-MAX_LINE_BUFFER_BYTES);
          }
          const parts = stderrBuffer.split('\n');
          stderrBuffer = parts.pop() || '';
          for (const part of parts) handleLine(part);
        } else {
          stdoutBuffer += text.replace(/\r/g, '\n');
          if (stdoutBuffer.length > MAX_LINE_BUFFER_BYTES) {
            stdoutBuffer = stdoutBuffer.slice(-MAX_LINE_BUFFER_BYTES);
          }
          const parts = stdoutBuffer.split('\n');
          stdoutBuffer = parts.pop() || '';
          for (const part of parts) handleLine(part);
        }
      };

      child.stdout?.on('data', (d: Buffer) => feedBuffer(d, false));
      child.stderr?.on('data', (d: Buffer) => feedBuffer(d, true));

      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        this.processes.delete(task.id);
        this.clearTaskTimers(task.id);
        this.stopRequested.delete(task.id);
        this.cancelRequested.delete(task.id);
        this.pauseRequested.delete(task.id);
        this.stallRestartRequested.delete(task.id);
        this.liveFromStartFallbackUsed.delete(task.id);
        this.lastProgressAt.delete(task.id);
        this.lastProgressBytes.delete(task.id);
        this.lastProgressFrag.delete(task.id);
        this.slowWarnedAt.delete(task.id);

        task.status = 'failed';
        task.speed = undefined;
        task.eta = undefined;
        task.error = `进程启动失败：${err.message}`;
        task.updatedAt = Date.now();
        this.appendLog(task, task.error);
        this.emitTasks(true);
        this.lifecycleListener?.({ type: 'task-failed', task: { ...task, logs: [...task.logs] } });
        this.lifecycleListener?.({ type: 'task-ended', task: { ...task, logs: [...task.logs] } });
        this.pumpQueue();
      });

      child.on('close', (code) => {
        if (settled) return;
        settled = true;

        void (async () => {
          if (stdoutBuffer.trim()) handleLine(stdoutBuffer);
          if (stderrBuffer.trim()) handleLine(stderrBuffer);

          this.processes.delete(task.id);
          this.clearTaskTimers(task.id);
          this.lastProgressAt.delete(task.id);
          this.lastProgressBytes.delete(task.id);
          this.lastProgressFrag.delete(task.id);
          this.slowWarnedAt.delete(task.id);

          const wasStopRequested = this.stopRequested.delete(task.id);
          const wasCancelRequested = this.cancelRequested.delete(task.id);
          const wasPauseRequested = this.pauseRequested.delete(task.id);
          const wasStallRestartRequested = this.stallRestartRequested.delete(task.id);

          // Cancel always takes precedence over pause when user cancels/deletes right after pausing
          if (wasCancelRequested) {
            cleanupPartialFiles(task, this.store.getDataDir());
            this.stallRetries.delete(task.id);
            this.liveFromStartFallbackUsed.delete(task.id);
            task.status = 'canceled';
            task.speed = undefined;
            task.eta = undefined;
            this.appendLog(task, '任务已手动取消，临时碎片已清理。');
            task.updatedAt = Date.now();
            this.emitTasks(true);
            this.lifecycleListener?.({ type: 'task-ended', task: { ...task, logs: [...task.logs] } });
            this.pumpQueue();
            return;
          }

          if (wasPauseRequested) {
            task.status = 'paused';
            task.speed = undefined;
            task.eta = undefined;
            this.appendLog(task, '任务已暂停，已保留本地暂存分片以便断点续传。');
            task.updatedAt = Date.now();
            this.emitTasks(true);
            this.pumpQueue();
            return;
          }

          if (wasStallRestartRequested) {
            const retries = this.stallRetries.get(task.id) || 0;
            if (retries < 2) {
              this.stallRetries.set(task.id, retries + 1);
              task.status = 'queued';
              task.speed = undefined;
              task.eta = undefined;
              task.updatedAt = Date.now();
              this.appendLog(task, `传输僵死已重置连接，正在自动断点续传 (${retries + 1}/2)...`);
              this.emitTasks(true);
              this.pumpQueue();
              return;
            }
            this.stallRetries.delete(task.id);
            task.status = 'failed';
            task.speed = undefined;
            task.eta = undefined;
            task.error = '传输连续停滞超过 120 秒（已自动重试 2 次仍无响应），请检查代理节点后点击重试。';
            this.appendLog(task, `失败：${task.error}`);
            task.updatedAt = Date.now();
            this.emitTasks(true);
            this.lifecycleListener?.({ type: 'task-failed', task: { ...task, logs: [...task.logs] } });
            this.lifecycleListener?.({ type: 'task-ended', task: { ...task, logs: [...task.logs] } });
            this.pumpQueue();
            return;
          }

          // Auto-fallback when a live broadcast (e.g. X / Twitch / Kick / Bilibili) rejects --live-from-start
          if (
            code !== 0 &&
            !wasStopRequested &&
            task.isLive &&
            task.liveFromStart &&
            !this.liveFromStartFallbackUsed.has(task.id) &&
            isLiveFromStartUnsupportedError(stderrTail)
          ) {
            this.liveFromStartFallbackUsed.add(task.id);
            task.liveFromStart = false;
            task.status = 'queued';
            task.error = undefined;
            task.speed = undefined;
            task.eta = undefined;
            task.outputPath = undefined;
            task.predestPath = undefined;
            task.updatedAt = Date.now();
            this.appendLog(
              task,
              '当前直播源不支持从开播处回溯 (--live-from-start)，已自动切换为从当前时间点实时录制...'
            );
            logger.info('ytdlp', `Live task ${task.id} does not support --live-from-start, retrying with --no-live-from-start`);
            this.emitTasks(true);
            this.pumpQueue();
            return;
          }

          // Prefer an output path that is already outside stagingDir (i.e. inside outputDir)
          let finalOutput: string | undefined;
          if (
            task.outputPath &&
            !isPathWithinDir(task.outputPath, stagingDir) &&
            fs.existsSync(task.outputPath)
          ) {
            finalOutput = task.outputPath;
          }
          if (!finalOutput) {
            const predCandidate = resolvePredestCandidate(task.predestPath, container);
            if (predCandidate && !isPathWithinDir(predCandidate, stagingDir)) {
              finalOutput = predCandidate;
            }
          }

          // If output remained in stagingDir (e.g. cloudTarget local SSD staging or live stop before MoveFiles),
          // move or remux it asynchronously to task.outputDir BEFORE cleaning stagingDir so recordings are never lost!
          let cloudMoveError: string | undefined;
          let wasSalvagedAfterLiveDrop = false;
          if (!finalOutput && (wasStopRequested || code === 0)) {
            if (cloudTarget && task.status !== 'finalizing') {
              task.status = 'finalizing';
              task.progress = 100;
              task.speed = undefined;
              task.eta = undefined;
              this.appendLog(task, '本地封装已完成，正在异步移入云盘目录...');
              task.updatedAt = Date.now();
              this.emitTasks(false);
            }
            if (
              task.outputPath &&
              isPathWithinDir(task.outputPath, stagingDir) &&
              fs.existsSync(task.outputPath)
            ) {
              try {
                const destPath = resolveUniqueDestPath(
                  path.join(task.outputDir, path.basename(task.outputPath))
                );
                await moveFileAsync(task.outputPath, destPath);
                finalOutput = destPath;
              } catch (moveErr) {
                cloudMoveError = moveErr instanceof Error ? moveErr.message : String(moveErr);
                logger.warn('ytdlp', `Direct staging move failed for task ${task.id}`, moveErr);
              }
            }
            if (!finalOutput) {
              finalOutput = await salvageStagingMediaToOutput(
                task,
                stagingDir,
                container,
                ffmpegPath,
                env
              );
            }
          } else if (!finalOutput && code !== 0 && !wasStopRequested && task.isLive) {
            // If an active live stream dropped abruptly after writing real media (>= 128 KB),
            // salvage and remux the recorded MPEG-TS .part so the user never loses an hours-long broadcast!
            const salvaged = await salvageStagingMediaToOutput(
              task,
              stagingDir,
              container,
              ffmpegPath,
              env,
              128 * 1024
            );
            if (salvaged) {
              finalOutput = salvaged;
              wasSalvagedAfterLiveDrop = true;
            }
          }

          if (finalOutput) {
            task.outputPath = finalOutput;
            try {
              const stat = fs.statSync(finalOutput);
              task.totalBytes = stat.size;
              task.downloadedBytes = stat.size;
            } catch {
              // ignore stat error
            }
          }

          if (cloudTarget && !finalOutput && code === 0) {
            this.liveFromStartFallbackUsed.delete(task.id);
            task.status = 'failed';
            task.speed = undefined;
            task.eta = undefined;
            task.error = `移入云盘目录失败（本地暂存文件已保留防丢失）：${cloudMoveError || '请检查云盘同步状态与磁盘空间后重试'}`;
            this.appendLog(task, `失败：${task.error}`);
            task.updatedAt = Date.now();
            this.emitTasks(true);
            this.lifecycleListener?.({ type: 'task-failed', task: { ...task, logs: [...task.logs] } });
            this.lifecycleListener?.({ type: 'task-ended', task: { ...task, logs: [...task.logs] } });
            this.pumpQueue();
            return;
          }

          if (code === 0 || ((wasStopRequested || wasSalvagedAfterLiveDrop) && finalOutput)) {
            // Optionally copy standalone high-res thumbnail file to outputDir before cleaning staging
            if (task.saveThumbnailFile && finalOutput) {
              try {
                if (fs.existsSync(stagingDir)) {
                  const thumbEntry = fs
                    .readdirSync(stagingDir)
                    .find((n) => /\.(jpg|jpeg|png|webp)$/i.test(n) && !n.endsWith('.part'));
                  if (thumbEntry) {
                    const destThumb = resolveUniqueDestPath(
                      path.join(
                        path.dirname(finalOutput),
                        `${path.parse(finalOutput).name}${path.extname(thumbEntry)}`
                      )
                    );
                    await fs.promises.copyFile(path.join(stagingDir, thumbEntry), destThumb);
                    this.appendLog(task, `已另存高清封面：${path.basename(destThumb)}`);
                  }
                }
              } catch (thumbErr) {
                logger.warn('ytdlp', `Failed to copy thumbnail for task ${task.id}`, thumbErr);
              }
            }
            // Fallback salvage: if any external subtitle / Bilibili danmaku landed in stagingDir, move to outputDir before cleanup
            if (keepExternalSubs) {
              const targetSubDir = finalOutput ? path.dirname(finalOutput) : task.outputDir;
              const movedSubs = salvageStagingSubtitlesToOutput(task, stagingDir, targetSubDir);
              if (movedSubs.length > 0) {
                this.appendLog(task, `已保存字幕/弹幕文件：${movedSubs.map((p) => path.basename(p)).join(', ')}`);
              }
            }
            cleanupTaskStagingDir(task.id, this.store.getDataDir());
            this.stallRetries.delete(task.id);
            this.liveFromStartFallbackUsed.delete(task.id);
            task.status = 'completed';
            task.progress = 100;
            task.speed = undefined;
            task.eta = undefined;
            task.error = undefined;
            task.completedAt = Date.now();
            this.appendLog(
              task,
              wasStopRequested
                ? `已安全停止并保存：${finalOutput}`
                : wasSalvagedAfterLiveDrop
                  ? `直播流已断开，已自动抢救并无损封装保存：${finalOutput}`
                  : `下载完成：${finalOutput || task.outputDir}`
            );
            task.updatedAt = Date.now();
            this.emitTasks(true);
            this.lifecycleListener?.({ type: 'task-completed', task: { ...task, logs: [...task.logs] } });
            this.lifecycleListener?.({ type: 'task-ended', task: { ...task, logs: [...task.logs] } });
          } else if (wasStopRequested) {
            cleanupTaskStagingDir(task.id, this.store.getDataDir());
            this.stallRetries.delete(task.id);
            this.liveFromStartFallbackUsed.delete(task.id);
            task.status = 'failed';
            task.speed = undefined;
            task.eta = undefined;
            task.error = '直播已停止，但未找到可保存的媒体文件（可能尚未收到视频流分片）。';
            this.appendLog(task, task.error);
            task.updatedAt = Date.now();
            this.emitTasks(true);
            this.lifecycleListener?.({ type: 'task-failed', task: { ...task, logs: [...task.logs] } });
            this.lifecycleListener?.({ type: 'task-ended', task: { ...task, logs: [...task.logs] } });
          } else {
            this.liveFromStartFallbackUsed.delete(task.id);
            task.status = 'failed';
            task.speed = undefined;
            task.eta = undefined;
            task.error = mapYtdlpError(stderrTail || `下载进程异常退出 (exit code ${code})`);
            this.appendLog(task, `失败：${task.error}`);
            task.updatedAt = Date.now();
            this.emitTasks(true);
            this.lifecycleListener?.({ type: 'task-failed', task: { ...task, logs: [...task.logs] } });
            this.lifecycleListener?.({ type: 'task-ended', task: { ...task, logs: [...task.logs] } });
          }

          this.pumpQueue();
        })().catch((closeErr) => {
          logger.error('ytdlp', `Unhandled error in close handler for task ${task.id}`, closeErr);
        });
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '任务启动异常';
      logger.error('ytdlp', `launchTask failed for ${task.id}`, err);
      this.failLaunch(task, msg);
    }
  }

  async stopAndSaveTask(taskId: string): Promise<void> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return;
    const child = this.processes.get(taskId);
    if (!child || !child.pid) return;

    this.stopRequested.add(taskId);
    this.clearTaskTimers(taskId);
    task.status = 'finalizing';
    task.speed = undefined;
    task.eta = undefined;
    this.appendLog(task, '正在发送安全停止信号，等待封装媒体文件头...');
    task.updatedAt = Date.now();
    this.emitTasks(true);

    if (process.platform === 'win32') {
      // On Windows, process.kill(pid, 'SIGINT') calls TerminateProcess on yt-dlp.exe alone and orphans ffmpeg.exe.
      // Try graceful tree close first, then guarantee full tree termination with taskkill /T /F; close handler remuxes & saves staging file.
      const pid = child.pid;
      try {
        execFile('taskkill', ['/pid', String(pid), '/T'], { windowsHide: true }, (err) => {
          if (err && isChildAlive(child)) {
            killProcessGroup(child, 'SIGKILL');
          }
        });
      } catch {
        killProcessGroup(child, 'SIGKILL');
      }
      const winKillTimer = setTimeout(() => {
        if (this.processes.has(taskId) && isChildAlive(child)) {
          logger.warn('ytdlp', `Windows live stop timed out for ${taskId}, terminating full process tree`);
          killProcessGroup(child, 'SIGKILL');
        }
      }, 2500);
      this.addTaskTimer(taskId, winKillTimer);
      return;
    }

    // Send SIGINT to yt-dlp first so it notifies ffmpeg to write the MP4 moov atom cleanly
    try {
      process.kill(child.pid, 'SIGINT');
    } catch {
      try {
        child.kill('SIGINT');
      } catch {
        // ignore
      }
    }

    const termTimer = setTimeout(() => {
      if (this.processes.has(taskId) && isChildAlive(child)) {
        logger.warn('ytdlp', `Live stop SIGINT timed out (20s) for ${taskId}, escalating to SIGTERM`);
        killProcessGroup(child, 'SIGTERM');
      }
    }, 20000);

    const killTimer = setTimeout(() => {
      if (this.processes.has(taskId) && isChildAlive(child)) {
        logger.warn('ytdlp', `Live stop SIGTERM timed out (+5s) for ${taskId}, escalating to SIGKILL`);
        killProcessGroup(child, 'SIGKILL');
      }
    }, 25000);

    this.addTaskTimer(taskId, termTimer);
    this.addTaskTimer(taskId, killTimer);
  }

  async pauseTask(taskId: string): Promise<void> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return;
    if (task.isLive) {
      throw new Error('直播录制不支持暂停，请使用「停止并保存」。');
    }
    if (task.status === 'finalizing') {
      throw new Error('任务正在合并封装或移动文件，请等待完成，暂不支持暂停。');
    }

    if (task.status === 'queued') {
      task.status = 'paused';
      task.speed = undefined;
      task.eta = undefined;
      task.updatedAt = Date.now();
      this.appendLog(task, '排队任务已暂停。');
      this.emitTasks(true);
      return;
    }

    const child = this.processes.get(taskId);
    if (!child) return;

    this.pauseRequested.add(taskId);
    this.clearTaskTimers(taskId);
    this.appendLog(task, '正在暂停下载并保留续传缓存...');
    killProcessGroup(child, 'SIGTERM');

    const killTimer = setTimeout(() => {
      if (this.processes.has(taskId) && isChildAlive(child)) {
        killProcessGroup(child, 'SIGKILL');
      }
    }, 5000);
    this.addTaskTimer(taskId, killTimer);
  }

  async resumeTask(taskId: string): Promise<void> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task || task.status !== 'paused') return;
    if (this.processes.has(taskId)) return;

    task.status = 'queued';
    task.error = undefined;
    task.updatedAt = Date.now();
    this.appendLog(task, '已恢复排队，将从断点继续下载。');
    this.emitTasks(true);
    this.pumpQueue();
  }

  async pauseAll(): Promise<void> {
    const targets = this.tasks.filter(
      (t) => !t.isLive && (t.status === 'queued' || t.status === 'downloading')
    );
    for (const task of targets) {
      try {
        await this.pauseTask(task.id);
      } catch {
        // ignore individual pause failure
      }
    }
  }

  async resumeAll(): Promise<void> {
    let changed = false;
    for (const task of this.tasks) {
      if (task.status === 'paused' && !this.processes.has(task.id)) {
        task.status = 'queued';
        task.error = undefined;
        task.updatedAt = Date.now();
        this.appendLog(task, '已批量恢复排队继续下载。');
        changed = true;
      }
    }
    if (changed) {
      this.emitTasks(true);
      this.pumpQueue();
    }
  }

  async cancelTask(taskId: string): Promise<void> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return;

    this.pauseRequested.delete(taskId);
    this.stopRequested.delete(taskId);

    if (task.status === 'queued' || task.status === 'paused') {
      cleanupPartialFiles(task, this.store.getDataDir());
      this.stallRetries.delete(task.id);
      this.liveFromStartFallbackUsed.delete(task.id);
      task.status = 'canceled';
      task.speed = undefined;
      task.eta = undefined;
      task.updatedAt = Date.now();
      this.appendLog(task, '任务已取消。');
      this.emitTasks(true);
      this.lifecycleListener?.({ type: 'task-ended', task: { ...task, logs: [...task.logs] } });
      return;
    }

    const child = this.processes.get(taskId);
    if (!child) return;

    this.cancelRequested.add(taskId);
    this.clearTaskTimers(taskId);
    this.appendLog(task, '正在取消任务并终止子进程组...');
    killProcessGroup(child, 'SIGTERM');

    const killTimer = setTimeout(() => {
      if (this.processes.has(taskId) && isChildAlive(child)) {
        killProcessGroup(child, 'SIGKILL');
      }
    }, 5000);
    this.addTaskTimer(taskId, killTimer);
  }

  private resetTaskForRetry(task: DownloadTask, logMessage: string): void {
    this.stallRetries.delete(task.id);
    this.liveFromStartFallbackUsed.delete(task.id);
    task.status = 'queued';
    task.progress = 0;
    task.speed = undefined;
    task.eta = undefined;
    task.error = undefined;
    task.outputPath = undefined;
    task.predestPath = undefined;
    task.downloadedBytes = undefined;
    task.fragmentIndex = undefined;
    task.elapsedSeconds = undefined;
    task.completedAt = undefined;
    task.updatedAt = Date.now();
    this.appendLog(task, logMessage);
  }

  async retryTask(taskId: string): Promise<void> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return;
    if (this.processes.has(taskId) || this.launchingIds.has(taskId)) return;

    this.resetTaskForRetry(task, '已重新加入队列等待重试。');
    this.emitTasks(true);
    this.pumpQueue();
  }

  async retryAllFailed(): Promise<number> {
    let count = 0;
    for (const task of this.tasks) {
      if (task.status === 'failed' && !this.processes.has(task.id) && !this.launchingIds.has(task.id)) {
        this.resetTaskForRetry(task, '已批量重新加入队列等待重试。');
        count += 1;
      }
    }
    if (count > 0) {
      this.emitTasks(true);
      this.pumpQueue();
    }
    return count;
  }

  async retryAllInterrupted(): Promise<number> {
    let count = 0;
    for (const task of this.tasks) {
      if (
        this.isInterruptedTask(task) &&
        !this.processes.has(task.id) &&
        !this.launchingIds.has(task.id)
      ) {
        this.resetTaskForRetry(task, '已批量重新加入队列等待断点续传。');
        count += 1;
      }
    }
    if (count > 0) {
      this.emitTasks(true);
      this.pumpQueue();
    }
    return count;
  }

  async deleteTask(taskId: string, moveToTrash = false): Promise<void> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return;

    if (this.processes.has(taskId)) {
      await this.cancelTask(taskId);
      // Wait up to 5.5s (past cancelTask's 5s SIGKILL escalation) so child exits and releases file handles cleanly
      const deadline = Date.now() + 5500;
      while (this.processes.has(taskId) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 80));
      }
    }

    cleanupPartialFiles(task, this.store.getDataDir());
    this.stallRetries.delete(task.id);
    this.liveFromStartFallbackUsed.delete(task.id);

    if (moveToTrash && task.outputPath && fs.existsSync(task.outputPath)) {
      const resolvedOutput = path.resolve(task.outputPath);
      if (isPathWithinDir(resolvedOutput, task.outputDir)) {
        try {
          if (shell && typeof shell.trashItem === 'function') {
            await shell.trashItem(resolvedOutput);
            logger.info('ytdlp', `Moved task output to Trash: ${resolvedOutput}`);
          }
        } catch (err) {
          logger.warn('ytdlp', `Failed to move file to Trash: ${resolvedOutput}`, err);
        }
      }
    }

    this.tasks = this.tasks.filter((t) => t.id !== taskId);
    this.emitTasks(true);
  }

  async clearFinished(): Promise<void> {
    const keepStatuses = new Set(['queued', 'downloading', 'recording', 'finalizing', 'paused']);
    this.tasks = this.tasks.filter((t) => keepStatuses.has(t.status));
    this.emitTasks(true);
  }

  hasRunningProcesses(): boolean {
    return this.processes.size > 0;
  }

  cleanupTimersSync(): void {
    cancelActiveParse();
    killActiveTranscriptProbesSync();
    if (this.progressTimer) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
    if (this.diskMonitorTimer) {
      clearInterval(this.diskMonitorTimer);
      this.diskMonitorTimer = null;
    }
    if (this.stallMonitorTimer) {
      clearInterval(this.stallMonitorTimer);
      this.stallMonitorTimer = null;
    }
    this.store.flushSync();
  }

  async shutdownAll(): Promise<void> {
    this.shuttingDown = true;
    this.cleanupTimersSync();

    const running = Array.from(this.processes.entries());
    if (running.length === 0) {
      return;
    }

    let hasLive = false;
    for (const [taskId, child] of running) {
      this.clearTaskTimers(taskId);
      const task = this.tasks.find((t) => t.id === taskId);
      if (task?.isLive) {
        hasLive = true;
        this.stopRequested.add(taskId);
        if (process.platform === 'win32') {
          // On Windows, always kill full process tree so ffmpeg.exe is never orphaned on app exit
          killProcessGroup(child, 'SIGKILL');
        } else if (child.pid && isChildAlive(child)) {
          try {
            process.kill(child.pid, 'SIGINT');
          } catch {
            killProcessGroup(child, 'SIGINT');
          }
        }
      } else {
        // Pause non-live downloads on exit so staging/<taskId> partial fragments are preserved for resume
        this.pauseRequested.add(taskId);
        killProcessGroup(child, 'SIGTERM');
      }
    }

    const graceMs = hasLive ? (process.platform === 'win32' ? 3000 : 10000) : 3000;
    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (this.processes.size === 0) {
          clearTimeout(termEscalation);
          clearTimeout(killEscalation);
          clearInterval(check);
          resolve();
        }
      }, 100);

      const termEscalation = setTimeout(() => {
        for (const [, child] of this.processes.entries()) {
          killProcessGroup(child, 'SIGTERM');
        }
      }, graceMs);

      const killEscalation = setTimeout(() => {
        clearInterval(check);
        for (const [, child] of this.processes.entries()) {
          killProcessGroup(child, 'SIGKILL');
        }
        resolve();
      }, graceMs + 2500);
    });

    this.store.flushSync();
  }
}
