import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';
import { logger } from './logger';
import {
  AppLanguage,
  AppSettings,
  AudioFormat,
  CookieMode,
  DownloadTask,
  OutputContainer,
  ProxyMode,
  QualityPreset,
  TaskStatus,
  ThemeMode,
  WatcherStatus,
  WatchlistItem,
  WindowBounds,
} from './types';

export const MAX_PERSISTED_TASKS = 200;
export const MAX_TASK_LOGS = 40;
export const DEFAULT_FILENAME_TEMPLATE = '%(uploader,uploader_id|X)s - %(title).100B [%(id)s].%(ext)s';

export const DEFAULT_SETTINGS: AppSettings = {
  downloadDir: path.join(os.homedir(), 'Downloads'),
  maxConcurrent: 2,
  concurrentFragments: 8,
  cookieMode: 'none',
  cookieBrowser: 'chrome',
  cookieFilePath: '',
  proxyMode: 'system',
  proxyUrl: '',
  liveFromStart: true,
  audioFormat: 'm4a',
  outputContainer: 'mp4',
  embedMetadata: true,
  embedThumbnail: true,
  embedChapters: true,
  preferH264: true,
  sponsorBlock: false,
  subfolderByPlatform: false,
  downloadSubs: false,
  downloadDanmaku: false,
  subLangs: 'zh.*,en.*',
  embedSubs: true,
  rateLimit: '',
  minFreeSpaceMB: 1024,
  clipboardMonitor: false,
  notificationsEnabled: true,
  closeToTray: true,
  watchlistEnabled: true,
  customYtdlpPath: '',
  customFfmpegPath: '',
  filenameTemplate: DEFAULT_FILENAME_TEMPLATE,
  bridgeEnabled: true,
  bridgePort: 47821,
  bridgeToken: '',
  onboardingCompleted: false,
  legalAcceptedAt: undefined,
  updateFeedUrl: '',
  themeMode: 'light',
  language: 'zh-CN',
};

const VALID_COOKIE_MODES = new Set<CookieMode>(['none', 'browser', 'file']);
const VALID_PROXY_MODES = new Set<ProxyMode>(['system', 'custom', 'direct']);
const VALID_AUDIO_FORMATS = new Set<AudioFormat>(['m4a', 'mp3', 'flac', 'wav']);
const VALID_CONTAINERS = new Set<OutputContainer>(['mp4', 'mkv']);
const VALID_THEME_MODES = new Set<ThemeMode>(['light', 'dark', 'system']);
const VALID_LANGUAGES = new Set<AppLanguage>(['zh-CN', 'en']);

export function getDataDir(): string {
  try {
    if (app && typeof app.getPath === 'function') {
      return app.getPath('userData');
    }
  } catch {
    // Fallback when invoked outside Electron main process
  }
  return path.join(os.homedir(), '.xcast-downloader');
}

export function getExtensionCookiesDir(customDataDir?: string): string {
  return path.join(customDataDir || getDataDir(), 'extension-cookies');
}

export function getStagingRoot(customDataDir?: string): string {
  return path.join(customDataDir || getDataDir(), 'staging');
}

export function getTaskStagingDir(taskId: string, customDataDir?: string): string {
  if (typeof taskId !== 'string' || !/^[a-zA-Z0-9_-]{4,128}$/.test(taskId)) {
    throw new Error('无效的任务暂存目录标识。');
  }
  return path.join(getStagingRoot(customDataDir), taskId);
}

export function generateBridgeToken(): string {
  return randomBytes(16).toString('hex');
}

const WINDOWS_RESERVED_BASENAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const VALID_TASK_STATUSES = new Set<TaskStatus>([
  'queued',
  'downloading',
  'recording',
  'finalizing',
  'paused',
  'completed',
  'failed',
  'canceled',
]);
const VALID_WATCHER_PRESETS = new Set<QualityPreset>(['best', '1080p', '720p', 'audio']);
const VALID_WATCHER_STATUSES = new Set<WatcherStatus>(['idle', 'checking', 'live', 'recording', 'paused', 'error']);

export function assertSafeFilenameTemplate(rawTemplate: string): string {
  const tpl = rawTemplate.trim();
  if (!tpl) {
    return DEFAULT_FILENAME_TEMPLATE;
  }
  if (/[\x00-\x1f\x7f]/.test(tpl)) {
    throw new Error('文件命名模板包含非法控制字符或空字节。');
  }
  if (tpl.startsWith('-')) {
    throw new Error('文件命名模板不允许以连字符 (-) 开头。');
  }
  if (tpl.includes('..')) {
    throw new Error('文件命名模板不允许包含路径穿越片段 (..)。');
  }
  if (tpl.startsWith('/') || tpl.startsWith('\\') || tpl.startsWith('~') || path.isAbsolute(tpl)) {
    throw new Error('文件命名模板不允许使用绝对路径或主目录前缀。');
  }
  if (tpl.includes('/') || tpl.includes('\\')) {
    throw new Error('文件命名模板不允许包含目录分隔符 (/ 或 \\)。');
  }
  if (/^[a-zA-Z]:/.test(tpl)) {
    throw new Error('文件命名模板不允许包含盘符路径。');
  }
  const literalOnly = tpl.replace(/%\([^)]+\)[a-zA-Z0-9._-]*/g, '');
  if (/[<>:"|?*]/.test(literalOnly)) {
    throw new Error('文件命名模板包含文件系统不支持的非法字符 (< > : " | ? *)。');
  }
  const baseNoExt = literalOnly.replace(/\.[^.]*$/, '').trim();
  if (baseNoExt && WINDOWS_RESERVED_BASENAMES.test(baseNoExt)) {
    throw new Error('文件命名模板不允许使用 Windows 保留设备名。');
  }
  return tpl;
}

function sanitizeSafeString(val: unknown, fallback: string, maxLen = 512): string {
  if (typeof val !== 'string') return fallback;
  const cleaned = val.trim();
  if (/[\x00-\x1f\x7f]/.test(cleaned)) return fallback;
  return cleaned.slice(0, maxLen);
}

export function sanitizeRateLimit(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return '';
  if (/^\d+(?:\.\d+)?[KMGkmg]?$/.test(cleaned)) {
    return cleaned.toUpperCase();
  }
  return '';
}

function sanitizeSubLangs(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim();
  if (!cleaned) return 'zh.*,en.*';
  if (/^[a-zA-Z0-9_.*, -]{1,80}$/.test(cleaned)) {
    return cleaned;
  }
  return fallback;
}

function sanitizeCookieBrowser(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim();
  if (/^[a-zA-Z0-9_-]{1,32}(:[a-zA-Z0-9_ .-]{1,64})?$/.test(cleaned)) {
    return cleaned;
  }
  return fallback;
}

function sanitizeBridgeToken(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim();
  if (/^[a-fA-F0-9]{16,128}$/.test(cleaned)) {
    return cleaned.toLowerCase();
  }
  return fallback;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function isRetryableRenameError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException)?.code;
  return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES';
}

function sleepSyncMs(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // fallback brief spin
    }
  }
}

function renameWithRetrySync(tmpPath: string, filePath: string): void {
  const maxAttempts = process.platform === 'win32' ? 6 : 2;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      fs.renameSync(tmpPath, filePath);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isRetryableRenameError(err)) {
        sleepSyncMs(25 * attempt);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function renameWithRetryAsync(tmpPath: string, filePath: string): Promise<void> {
  const maxAttempts = process.platform === 'win32' ? 6 : 2;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await fs.promises.rename(tmpPath, filePath);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isRetryableRenameError(err)) {
        await new Promise((r) => setTimeout(r, 35 * attempt));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function atomicWriteJsonSync(
  filePath: string,
  data: unknown,
  options?: { mode?: number; compact?: boolean }
): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${randomUUID()}`;
  const writeOpts: fs.WriteFileOptions =
    options?.mode !== undefined
      ? { encoding: 'utf8', mode: options.mode }
      : { encoding: 'utf8' };
  const serialized = options?.compact ? JSON.stringify(data) : JSON.stringify(data, null, 2);
  try {
    fs.writeFileSync(tmpPath, serialized, writeOpts);
    if (options?.mode !== undefined) {
      try {
        fs.chmodSync(tmpPath, options.mode);
      } catch {
        // ignore chmod errors on filesystems without POSIX modes
      }
    }
    renameWithRetrySync(tmpPath, filePath);
    if (options?.mode !== undefined) {
      try {
        fs.chmodSync(filePath, options.mode);
      } catch {
        // ignore chmod error
      }
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    logger.error('store', `Failed to write ${path.basename(filePath)}`, err);
    throw err;
  }
}

async function atomicWriteJsonAsync(
  filePath: string,
  data: unknown,
  isStillLatest?: () => boolean,
  options?: { compact?: boolean }
): Promise<void> {
  if (isStillLatest && !isStillLatest()) {
    return;
  }
  const dir = path.dirname(filePath);
  const tmpPath = `${filePath}.tmp-${process.pid}-${randomUUID()}`;
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    if (isStillLatest && !isStillLatest()) {
      return;
    }
    const serialized = options?.compact ? JSON.stringify(data) : JSON.stringify(data, null, 2);
    await fs.promises.writeFile(tmpPath, serialized, 'utf8');
    if (isStillLatest && !isStillLatest()) {
      await fs.promises.unlink(tmpPath).catch(() => {});
      return;
    }
    await renameWithRetryAsync(tmpPath, filePath);
  } catch (err) {
    try {
      await fs.promises.unlink(tmpPath);
    } catch {
      // ignore cleanup error
    }
    logger.error('store', `Async write failed for ${path.basename(filePath)}`, err);
  }
}

function backupCorruptFile(filePath: string, reason: string): void {
  try {
    if (!fs.existsSync(filePath)) return;
    const backupPath = `${filePath}.corrupt-${Date.now()}`;
    fs.copyFileSync(filePath, backupPath);
    logger.warn('store', `Backed up corrupt file ${path.basename(filePath)} (${reason}) to ${path.basename(backupPath)}`);
  } catch (err) {
    logger.error('store', `Failed to backup corrupt file ${path.basename(filePath)}`, err);
  }
}

function readJsonSafe<T>(filePath: string, validate: (val: unknown) => val is T, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!validate(parsed)) {
      backupCorruptFile(filePath, 'schema mismatch');
      return fallback;
    }
    return parsed;
  } catch (err) {
    backupCorruptFile(filePath, err instanceof Error ? err.message : 'parse error');
    return fallback;
  }
}

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  if (typeof val === 'boolean' || val === null || val === undefined) return fallback;
  if (typeof val === 'string') {
    if (val.trim() === '') return fallback;
  } else if (typeof val !== 'number') {
    return fallback;
  }
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function normalizeTaskList(tasks: DownloadTask[]): DownloadTask[] {
  const activeStatuses = new Set(['queued', 'downloading', 'recording', 'finalizing', 'paused']);
  const active: DownloadTask[] = [];
  const finished: DownloadTask[] = [];
  for (const t of tasks) {
    const trimmed: DownloadTask = {
      ...t,
      logs: Array.isArray(t.logs) ? t.logs.slice(-MAX_TASK_LOGS) : [],
    };
    if (activeStatuses.has(trimmed.status)) {
      active.push(trimmed);
    } else {
      finished.push(trimmed);
    }
  }
  const combined = [...active, ...finished];
  return combined.slice(0, MAX_PERSISTED_TASKS);
}

export class AppStore {
  private readonly dataDir: string;
  private readonly settingsPath: string;
  private readonly tasksPath: string;
  private readonly watchlistPath: string;
  private readonly windowBoundsPath: string;

  private settings: AppSettings;
  private tasks: DownloadTask[];
  private watchers: WatchlistItem[];
  private windowBounds: WindowBounds | null;

  private tasksPersistTimer: NodeJS.Timeout | null = null;
  private watchersPersistTimer: NodeJS.Timeout | null = null;
  private tasksDirty = false;
  private watchersDirty = false;
  private windowBoundsDirty = false;
  private writeChains = new Map<string, Promise<void>>();
  private writeGenerations = new Map<string, number>();

  constructor(customDataDir?: string) {
    this.dataDir = customDataDir || getDataDir();
    this.settingsPath = path.join(this.dataDir, 'settings.json');
    this.tasksPath = path.join(this.dataDir, 'tasks.json');
    this.watchlistPath = path.join(this.dataDir, 'watchlist.json');
    this.windowBoundsPath = path.join(this.dataDir, 'window-bounds.json');

    const loadedSettings = readJsonSafe<Record<string, unknown>>(
      this.settingsPath,
      isPlainObject,
      {}
    );
    this.settings = this.mergeSettings(DEFAULT_SETTINGS, loadedSettings, false);
    if (!this.settings.bridgeToken) {
      this.settings.bridgeToken = generateBridgeToken();
      atomicWriteJsonSync(this.settingsPath, this.settings, { mode: 0o600 });
    }

    const loadedTasks = readJsonSafe<DownloadTask[]>(
      this.tasksPath,
      (val): val is DownloadTask[] => Array.isArray(val),
      []
    );
    const activeStates = new Set(['queued', 'downloading', 'recording', 'finalizing']);
    let tasksMutated = false;
    const now = Date.now();
    this.tasks = normalizeTaskList(
      loadedTasks
        .filter((item): item is DownloadTask => isPlainObject(item) && typeof item.id === 'string' && typeof item.url === 'string')
        .map((rawTask) => {
          const safeStatus: TaskStatus =
            typeof rawTask.status === 'string' && VALID_TASK_STATUSES.has(rawTask.status as TaskStatus)
              ? (rawTask.status as TaskStatus)
              : 'failed';
          const sanitized: DownloadTask = {
            ...rawTask,
            title:
              typeof rawTask.title === 'string' && rawTask.title.trim()
                ? rawTask.title
                : '未命名视频',
            uploader: typeof rawTask.uploader === 'string' ? rawTask.uploader : '未知作者',
            formatId:
              typeof rawTask.formatId === 'string' && rawTask.formatId.trim()
                ? rawTask.formatId
                : 'best',
            formatLabel:
              typeof rawTask.formatLabel === 'string' && rawTask.formatLabel.trim()
                ? rawTask.formatLabel
                : '默认画质',
            outputDir:
              typeof rawTask.outputDir === 'string' && rawTask.outputDir.trim()
                ? rawTask.outputDir
                : this.settings.downloadDir,
            isLive: Boolean(rawTask.isLive),
            liveFromStart: Boolean(rawTask.liveFromStart),
            audioOnly: Boolean(rawTask.audioOnly),
            status: safeStatus,
            progress:
              typeof rawTask.progress === 'number' && Number.isFinite(rawTask.progress)
                ? Math.min(100, Math.max(0, rawTask.progress))
                : 0,
            logs: Array.isArray(rawTask.logs)
              ? rawTask.logs.filter((l): l is string => typeof l === 'string').slice(-MAX_TASK_LOGS)
              : [],
            createdAt:
              typeof rawTask.createdAt === 'number' && Number.isFinite(rawTask.createdAt)
                ? rawTask.createdAt
                : now,
            updatedAt:
              typeof rawTask.updatedAt === 'number' && Number.isFinite(rawTask.updatedAt)
                ? rawTask.updatedAt
                : now,
          };

          if (activeStates.has(sanitized.status)) {
            tasksMutated = true;
            if (sanitized.isLive) {
              return {
                ...sanitized,
                status: 'failed' as const,
                speed: undefined,
                eta: undefined,
                error: '上次应用退出时直播录制已中断，可点击重试重新录制',
                updatedAt: now,
              };
            }
            return {
              ...sanitized,
              status: 'paused' as const,
              speed: undefined,
              eta: undefined,
              error: '上次应用退出时下载已中断，已保留断点缓存，可点击继续下载',
              updatedAt: now,
            };
          }
          return sanitized;
        })
    );

    if (tasksMutated) {
      atomicWriteJsonSync(this.tasksPath, this.tasks);
    }

    const loadedWatchers = readJsonSafe<WatchlistItem[]>(
      this.watchlistPath,
      (val): val is WatchlistItem[] => Array.isArray(val),
      []
    );
    let watchersMutated = false;
    this.watchers = loadedWatchers
      .filter((w): w is WatchlistItem => isPlainObject(w) && typeof w.id === 'string' && typeof w.targetUrl === 'string')
      .map((raw) => {
        const enabled = raw.enabled !== undefined ? Boolean(raw.enabled) : true;
        const rawHandle =
          typeof raw.handle === 'string' && raw.handle.trim() ? raw.handle.trim() : '@creator';
        const normalizedHandle = rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`;
        const displayName =
          typeof raw.displayName === 'string' && raw.displayName.trim()
            ? raw.displayName.trim()
            : normalizedHandle.replace(/^@+/, '') || 'Creator';
        const qualityPreset: QualityPreset =
          typeof raw.qualityPreset === 'string' && VALID_WATCHER_PRESETS.has(raw.qualityPreset as QualityPreset)
            ? (raw.qualityPreset as QualityPreset)
            : 'best';
        const safeStatus: WatcherStatus =
          typeof raw.status === 'string' && VALID_WATCHER_STATUSES.has(raw.status as WatcherStatus)
            ? (raw.status as WatcherStatus)
            : enabled
              ? 'idle'
              : 'paused';

        const sanitized: WatchlistItem = {
          ...raw,
          input: typeof raw.input === 'string' && raw.input.trim() ? raw.input : raw.targetUrl,
          handle: normalizedHandle,
          displayName,
          enabled,
          intervalMinutes: clampInt(raw.intervalMinutes, 5, 3, 60),
          qualityPreset,
          liveFromStart: raw.liveFromStart !== undefined ? Boolean(raw.liveFromStart) : true,
          subfolderByUploader:
            raw.subfolderByUploader !== undefined ? Boolean(raw.subfolderByUploader) : true,
          status: safeStatus,
          recordedCount: clampInt(raw.recordedCount, 0, 0, 1000000),
          createdAt:
            typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
              ? raw.createdAt
              : now,
          updatedAt:
            typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
              ? raw.updatedAt
              : now,
        };

        if (
          sanitized.status === 'checking' ||
          sanitized.status === 'recording' ||
          sanitized.status === 'live' ||
          sanitized.activeTaskId
        ) {
          watchersMutated = true;
          return {
            ...sanitized,
            status: sanitized.enabled ? ('idle' as const) : ('paused' as const),
            activeTaskId: undefined,
            updatedAt: now,
          };
        }
        return sanitized;
      });
    if (watchersMutated) {
      atomicWriteJsonSync(this.watchlistPath, this.watchers);
    }

    const loadedBounds = readJsonSafe<WindowBounds | null>(
      this.windowBoundsPath,
      (val): val is WindowBounds =>
        isPlainObject(val) && typeof val.width === 'number' && typeof val.height === 'number',
      null
    );
    this.windowBounds = loadedBounds;
  }

  private mergeSettings(
    base: AppSettings,
    partial: Record<string, unknown>,
    strictTemplate: boolean
  ): AppSettings {
    let filenameTemplate = base.filenameTemplate;
    if (partial.filenameTemplate !== undefined) {
      if (typeof partial.filenameTemplate !== 'string') {
        if (strictTemplate) throw new Error('文件命名模板必须是字符串。');
      } else if (strictTemplate) {
        filenameTemplate = assertSafeFilenameTemplate(partial.filenameTemplate);
      } else {
        try {
          filenameTemplate = assertSafeFilenameTemplate(partial.filenameTemplate);
        } catch {
          filenameTemplate = DEFAULT_FILENAME_TEMPLATE;
        }
      }
    }

    const cookieMode =
      typeof partial.cookieMode === 'string' && VALID_COOKIE_MODES.has(partial.cookieMode as CookieMode)
        ? (partial.cookieMode as CookieMode)
        : base.cookieMode;

    const proxyMode =
      typeof partial.proxyMode === 'string' && VALID_PROXY_MODES.has(partial.proxyMode as ProxyMode)
        ? (partial.proxyMode as ProxyMode)
        : base.proxyMode;

    const audioFormat =
      typeof partial.audioFormat === 'string' && VALID_AUDIO_FORMATS.has(partial.audioFormat as AudioFormat)
        ? (partial.audioFormat as AudioFormat)
        : base.audioFormat;

    const outputContainer =
      typeof partial.outputContainer === 'string' && VALID_CONTAINERS.has(partial.outputContainer as OutputContainer)
        ? (partial.outputContainer as OutputContainer)
        : base.outputContainer;

    const themeMode =
      typeof partial.themeMode === 'string' && VALID_THEME_MODES.has(partial.themeMode as ThemeMode)
        ? (partial.themeMode as ThemeMode)
        : base.themeMode;

    const language =
      typeof partial.language === 'string' && VALID_LANGUAGES.has(partial.language as AppLanguage)
        ? (partial.language as AppLanguage)
        : base.language;

    const downloadDir =
      partial.downloadDir !== undefined
        ? sanitizeSafeString(partial.downloadDir, base.downloadDir, 1024) || base.downloadDir
        : base.downloadDir;

    return {
      downloadDir,
      maxConcurrent: clampInt(partial.maxConcurrent ?? base.maxConcurrent, base.maxConcurrent, 1, 5),
      concurrentFragments: clampInt(
        partial.concurrentFragments ?? base.concurrentFragments,
        base.concurrentFragments,
        1,
        16
      ),
      cookieMode,
      cookieBrowser:
        partial.cookieBrowser !== undefined
          ? sanitizeCookieBrowser(partial.cookieBrowser, base.cookieBrowser)
          : base.cookieBrowser,
      cookieFilePath:
        partial.cookieFilePath !== undefined
          ? sanitizeSafeString(partial.cookieFilePath, base.cookieFilePath, 1024)
          : base.cookieFilePath,
      proxyMode,
      proxyUrl:
        partial.proxyUrl !== undefined
          ? sanitizeSafeString(partial.proxyUrl, base.proxyUrl, 512)
          : base.proxyUrl,
      liveFromStart:
        partial.liveFromStart !== undefined ? Boolean(partial.liveFromStart) : base.liveFromStart,
      audioFormat,
      outputContainer,
      embedMetadata:
        partial.embedMetadata !== undefined ? Boolean(partial.embedMetadata) : base.embedMetadata,
      embedThumbnail:
        partial.embedThumbnail !== undefined ? Boolean(partial.embedThumbnail) : base.embedThumbnail,
      embedChapters:
        partial.embedChapters !== undefined ? Boolean(partial.embedChapters) : base.embedChapters,
      preferH264:
        partial.preferH264 !== undefined ? Boolean(partial.preferH264) : base.preferH264,
      sponsorBlock:
        partial.sponsorBlock !== undefined ? Boolean(partial.sponsorBlock) : base.sponsorBlock,
      subfolderByPlatform:
        partial.subfolderByPlatform !== undefined
          ? Boolean(partial.subfolderByPlatform)
          : base.subfolderByPlatform,
      downloadSubs:
        partial.downloadSubs !== undefined ? Boolean(partial.downloadSubs) : base.downloadSubs,
      downloadDanmaku:
        partial.downloadDanmaku !== undefined
          ? Boolean(partial.downloadDanmaku)
          : base.downloadDanmaku,
      subLangs:
        partial.subLangs !== undefined ? sanitizeSubLangs(partial.subLangs, base.subLangs) : base.subLangs,
      embedSubs: partial.embedSubs !== undefined ? Boolean(partial.embedSubs) : base.embedSubs,
      rateLimit:
        partial.rateLimit !== undefined ? sanitizeRateLimit(partial.rateLimit) : base.rateLimit,
      minFreeSpaceMB: clampInt(
        partial.minFreeSpaceMB ?? base.minFreeSpaceMB,
        base.minFreeSpaceMB,
        256,
        102400
      ),
      clipboardMonitor:
        partial.clipboardMonitor !== undefined ? Boolean(partial.clipboardMonitor) : base.clipboardMonitor,
      notificationsEnabled:
        partial.notificationsEnabled !== undefined
          ? Boolean(partial.notificationsEnabled)
          : base.notificationsEnabled,
      closeToTray: partial.closeToTray !== undefined ? Boolean(partial.closeToTray) : base.closeToTray,
      watchlistEnabled:
        partial.watchlistEnabled !== undefined ? Boolean(partial.watchlistEnabled) : base.watchlistEnabled,
      customYtdlpPath:
        partial.customYtdlpPath !== undefined
          ? sanitizeSafeString(partial.customYtdlpPath, base.customYtdlpPath, 1024)
          : base.customYtdlpPath,
      customFfmpegPath:
        partial.customFfmpegPath !== undefined
          ? sanitizeSafeString(partial.customFfmpegPath, base.customFfmpegPath, 1024)
          : base.customFfmpegPath,
      filenameTemplate,
      bridgeEnabled:
        partial.bridgeEnabled !== undefined ? Boolean(partial.bridgeEnabled) : base.bridgeEnabled,
      bridgePort: clampInt(partial.bridgePort ?? base.bridgePort, base.bridgePort, 1024, 65535),
      bridgeToken:
        partial.bridgeToken !== undefined
          ? sanitizeBridgeToken(partial.bridgeToken, base.bridgeToken)
          : base.bridgeToken,
      onboardingCompleted:
        partial.onboardingCompleted !== undefined
          ? Boolean(partial.onboardingCompleted)
          : base.onboardingCompleted,
      legalAcceptedAt:
        partial.legalAcceptedAt !== undefined
          ? typeof partial.legalAcceptedAt === 'number' &&
            Number.isFinite(partial.legalAcceptedAt) &&
            partial.legalAcceptedAt > 0
            ? Math.round(partial.legalAcceptedAt)
            : base.legalAcceptedAt
          : base.legalAcceptedAt,
      updateFeedUrl:
        partial.updateFeedUrl !== undefined
          ? sanitizeSafeString(partial.updateFeedUrl, base.updateFeedUrl, 1024)
          : base.updateFeedUrl,
      themeMode,
      language,
    };
  }

  getDataDir(): string {
    return this.dataDir;
  }

  getSettings(): AppSettings {
    return { ...this.settings };
  }

  saveSettings(partial: Partial<AppSettings>): AppSettings {
    if (!isPlainObject(partial)) {
      throw new Error('无效的设置参数。');
    }
    const nextSettings = this.mergeSettings(this.settings, partial as Record<string, unknown>, true);
    if (!nextSettings.bridgeToken) {
      nextSettings.bridgeToken = generateBridgeToken();
    }
    atomicWriteJsonSync(this.settingsPath, nextSettings, { mode: 0o600 });
    this.settings = nextSettings;
    return { ...this.settings };
  }

  regenerateBridgeToken(): string {
    const nextToken = generateBridgeToken();
    const nextSettings: AppSettings = {
      ...this.settings,
      bridgeToken: nextToken,
    };
    atomicWriteJsonSync(this.settingsPath, nextSettings, { mode: 0o600 });
    this.settings = nextSettings;
    logger.info('store', 'Regenerated local bridge pairing token');
    return nextToken;
  }

  private nextWriteGen(filePath: string): number {
    const next = (this.writeGenerations.get(filePath) || 0) + 1;
    this.writeGenerations.set(filePath, next);
    return next;
  }

  private enqueueAsyncWrite(filePath: string, getSnapshot: () => unknown): void {
    const expectedGen = this.nextWriteGen(filePath);
    const isCompact = filePath === this.tasksPath;
    const prev = this.writeChains.get(filePath) || Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(() => {
        if (this.writeGenerations.get(filePath) !== expectedGen) {
          return;
        }
        return atomicWriteJsonAsync(
          filePath,
          getSnapshot(),
          () => this.writeGenerations.get(filePath) === expectedGen,
          { compact: isCompact }
        );
      });
    this.writeChains.set(filePath, next);
  }

  getTasks(): DownloadTask[] {
    return this.tasks.map((t) => ({ ...t, logs: [...t.logs] }));
  }

  setTasks(tasks: DownloadTask[], immediate = false): void {
    this.tasks = normalizeTaskList(tasks);
    this.tasksDirty = true;
    if (immediate) {
      if (this.tasksPersistTimer) {
        clearTimeout(this.tasksPersistTimer);
        this.tasksPersistTimer = null;
      }
      this.tasksDirty = false;
      this.enqueueAsyncWrite(this.tasksPath, () => this.tasks);
      return;
    }
    if (!this.tasksPersistTimer) {
      this.tasksPersistTimer = setTimeout(() => {
        this.tasksPersistTimer = null;
        if (this.tasksDirty) {
          this.tasksDirty = false;
          this.enqueueAsyncWrite(this.tasksPath, () => this.tasks);
        }
      }, 300);
    }
  }

  getWatchers(): WatchlistItem[] {
    return this.watchers.map((w) => ({ ...w }));
  }

  setWatchers(watchers: WatchlistItem[], immediate = false): void {
    this.watchers = watchers.map((w) => ({ ...w }));
    this.watchersDirty = true;
    if (immediate) {
      if (this.watchersPersistTimer) {
        clearTimeout(this.watchersPersistTimer);
        this.watchersPersistTimer = null;
      }
      this.watchersDirty = false;
      this.enqueueAsyncWrite(this.watchlistPath, () => this.watchers);
      return;
    }
    if (!this.watchersPersistTimer) {
      this.watchersPersistTimer = setTimeout(() => {
        this.watchersPersistTimer = null;
        if (this.watchersDirty) {
          this.watchersDirty = false;
          this.enqueueAsyncWrite(this.watchlistPath, () => this.watchers);
        }
      }, 250);
    }
  }

  getWindowBounds(): WindowBounds | null {
    return this.windowBounds ? { ...this.windowBounds } : null;
  }

  saveWindowBounds(bounds: WindowBounds): void {
    this.windowBounds = {
      x: typeof bounds.x === 'number' && Number.isFinite(bounds.x) ? Math.round(bounds.x) : undefined,
      y: typeof bounds.y === 'number' && Number.isFinite(bounds.y) ? Math.round(bounds.y) : undefined,
      width: clampInt(bounds.width, 1120, 920, 4096),
      height: clampInt(bounds.height, 760, 620, 2560),
      isMaximized: Boolean(bounds.isMaximized),
    };
    this.windowBoundsDirty = true;
    this.enqueueAsyncWrite(this.windowBoundsPath, () => {
      this.windowBoundsDirty = false;
      return this.windowBounds;
    });
  }

  flushSync(): void {
    if (this.tasksPersistTimer) {
      clearTimeout(this.tasksPersistTimer);
      this.tasksPersistTimer = null;
    }
    if (this.watchersPersistTimer) {
      clearTimeout(this.watchersPersistTimer);
      this.watchersPersistTimer = null;
    }
    try {
      this.nextWriteGen(this.tasksPath);
      atomicWriteJsonSync(this.tasksPath, this.tasks, { compact: true });
      this.tasksDirty = false;
    } catch {
      // logged inside atomicWriteJsonSync
    }
    try {
      this.nextWriteGen(this.watchlistPath);
      atomicWriteJsonSync(this.watchlistPath, this.watchers);
      this.watchersDirty = false;
    } catch {
      // logged inside atomicWriteJsonSync
    }
    if (this.windowBounds !== null && this.windowBoundsDirty) {
      try {
        this.nextWriteGen(this.windowBoundsPath);
        atomicWriteJsonSync(this.windowBoundsPath, this.windowBounds);
        this.windowBoundsDirty = false;
      } catch {
        // logged inside atomicWriteJsonSync
      }
    }
  }
}
