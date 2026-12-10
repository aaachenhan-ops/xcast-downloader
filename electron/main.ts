import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  IpcMainInvokeEvent,
  Menu,
  MenuItemConstructorOptions,
  nativeImage,
  nativeTheme,
  Notification,
  powerSaveBlocker,
  screen,
  session,
  shell,
  Tray,
} from 'electron';
import { clearAllExtensionCookies, LocalBridgeServer, removeEphemeralCookieFile } from './bridge';
import {
  checkYtdlpUpdate,
  detectEnvironment,
  getDiskSpace,
  getExtensionDir,
  killActiveEnvProbesSync,
  upgradeYtdlp,
} from './env';
import { logger } from './logger';
import { AppStore } from './store';
import {
  AddWatcherPayload,
  AppSettings,
  ExtractTranscriptPayload,
  PlatformId,
  SaveTranscriptPayload,
  ThemeMode,
  BatchEnqueuePayload,
  ClipboardUrlEvent,
  DeepLinkEvent,
  DownloadTask,
  ExtensionCaptureEvent,
  ParseOverrideSettings,
  StartDownloadPayload,
  TaskProgressPatch,
  TestNotificationResult,
  TextFileResult,
  TrayActionEvent,
  UpdateWatcherPayload,
  WindowBounds,
} from './types';
import { AppUpdaterManager } from './updater';
import { WatchlistManager } from './watchlist';
import {
  assertHttpUrl,
  cancelActiveParse,
  DownloadManager,
  extractTranscript,
  killActiveTranscriptProbesSync,
  parseMediaUrl,
  parsePlaylistUrl,
} from './ytdlp';
import { detectPlatform, extractCleanMediaUrl, sanitizeSubfolderName } from './platforms';

const ALLOWED_OPEN_EXTENSIONS = new Set([
  '.mp4',
  '.mkv',
  '.webm',
  '.ts',
  '.m4a',
  '.mp3',
  '.flac',
  '.wav',
  '.mov',
  '.srt',
  '.vtt',
  '.ass',
  '.txt',
  '.md',
  '.jpg',
  '.jpeg',
  '.png',
]);

const SUPPORTED_MEDIA_HOSTS: Array<{ pattern: RegExp; platform: string }> = [
  { pattern: /(^|\.)(x\.com|twitter\.com|t\.co)$/i, platform: 'X' },
  { pattern: /(^|\.)(youtube\.com|youtu\.be|music\.youtube\.com)$/i, platform: 'YouTube' },
  { pattern: /(^|\.)(instagram\.com|instagr\.am)$/i, platform: 'Instagram' },
  { pattern: /(^|\.)(facebook\.com|fb\.watch|fb\.com)$/i, platform: 'Facebook' },
  { pattern: /(^|\.)tiktok\.com$/i, platform: 'TikTok' },
  { pattern: /(^|\.)(bilibili\.com|b23\.tv|bili2233\.cn)$/i, platform: 'Bilibili' },
  { pattern: /(^|\.)(xiaohongshu\.com|xhslink\.com)$/i, platform: 'Xiaohongshu' },
  { pattern: /(^|\.)(douyin\.com|iesdouyin\.com)$/i, platform: 'Douyin' },
  { pattern: /(^|\.)twitch\.tv$/i, platform: 'Twitch' },
  { pattern: /(^|\.)vimeo\.com$/i, platform: 'Vimeo' },
  { pattern: /(^|\.)kick\.com$/i, platform: 'Kick' },
];

const PROD_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const DEV_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' http://localhost:* http://127.0.0.1:*",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https: http: blob:",
  "font-src 'self' data:",
  "connect-src 'self' http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let store: AppStore;
let manager: DownloadManager;
let watchlist: WatchlistManager;
let bridge: LocalBridgeServer;
let updater: AppUpdaterManager;

let rendererReady = false;
let pendingDeepLink: DeepLinkEvent | null = null;
let pendingExtensionCapture: ExtensionCaptureEvent | null = null;
let pendingTrayAction: TrayActionEvent | null = null;
let lastConfiguredBridgePort: number | null = null;
let bridgeSyncChain: Promise<void> = Promise.resolve();
let lastTraySignature = '';
let powerBlockerId: number | null = null;
let clipboardTimer: NodeJS.Timeout | null = null;
let lastClipboardText = '';
let boundsSaveTimer: NodeJS.Timeout | null = null;

const authorizedSessionDirs = new Set<string>();
const authorizedSessionFiles = new Set<string>();

const PLATFORM_FOLDER_MAP: Record<Exclude<PlatformId, 'all'>, string> = {
  x: 'X',
  youtube: 'YouTube',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  bilibili: 'Bilibili',
  xiaohongshu: 'Xiaohongshu',
  douyin: 'Douyin',
  twitch: 'Twitch',
  other: 'Other',
};

const WINDOWS_RESERVED_BASENAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

let isShuttingDown = false;
let shutdownDone = false;

// Global process error logging
process.on('uncaughtException', (err) => {
  logger.error('main', 'Uncaught exception', err);
});
process.on('unhandledRejection', (reason) => {
  logger.error('main', 'Unhandled promise rejection', reason);
});

// Single instance lock
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

// Handle macOS xcast:// protocol open-url early (cold-start safe)
app.on('open-url', (event, rawUri) => {
  event.preventDefault();
  handleDeepLinkUri(rawUri);
});

app.on('second-instance', (_event, argv) => {
  focusMainWindow();
  const deepLinkArg = argv.find(
    (arg) => typeof arg === 'string' && arg.toLowerCase().startsWith('xcast://')
  );
  if (deepLinkArg) {
    handleDeepLinkUri(deepLinkArg);
  }
});

// --- Minimal pure-Node PNG encoder for crisp Retina macOS template tray icon ---
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderTrayGlyphPng(size: number, colorBadge = false): Buffer {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const s = size / 18; // normalized to 18x18 coordinate space

  const distToSeg = (px: number, py: number, ax: number, ay: number, bx: number, by: number): number => {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  };

  for (let y = 0; y < size; y += 1) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // PNG filter none
    const ny = (y + 0.5) / s;

    for (let x = 0; x < size; x += 1) {
      const nx = (x + 0.5) / s;
      // Crisp geometric "X" + downward capture chevron dot
      const d1 = distToSeg(nx, ny, 4.0, 4.0, 14.0, 14.0);
      const d2 = distToSeg(nx, ny, 14.0, 4.0, 4.0, 14.0);
      const dRing = Math.abs(Math.hypot(nx - 9, ny - 9) - 7.3);
      const dCross = Math.min(d1, d2);

      const strokeHalf = colorBadge ? 1.3 : 1.25;
      const ringHalf = 0.65;
      let glyphAlpha = 0;

      if (dCross < strokeHalf + 0.7) {
        glyphAlpha = Math.max(glyphAlpha, Math.min(1, (strokeHalf + 0.7 - dCross) / 0.7));
      }
      if (!colorBadge && nx > 9.5 && ny < 8.5 && dRing < ringHalf + 0.55) {
        glyphAlpha = Math.max(glyphAlpha, Math.min(1, (ringHalf + 0.55 - dRing) / 0.55) * 0.75);
      }

      const pxOff = rowOff + 1 + x * 4;
      if (colorBadge) {
        // Apple Cobalt Blue (#0071E3) rounded badge with pure white X for Windows/Linux light & dark taskbars
        const rx = Math.max(Math.abs(nx - 9) - 5.2, 0);
        const ry = Math.max(Math.abs(ny - 9) - 5.2, 0);
        const bgDist = Math.hypot(rx, ry) - 3.2;
        const bgAlpha = Math.max(0, Math.min(1, 0.7 - bgDist));
        const r = Math.round(0 * (1 - glyphAlpha) + 255 * glyphAlpha);
        const g = Math.round(113 * (1 - glyphAlpha) + 255 * glyphAlpha);
        const b = Math.round(227 * (1 - glyphAlpha) + 255 * glyphAlpha);
        raw[pxOff] = r;
        raw[pxOff + 1] = g;
        raw[pxOff + 2] = b;
        raw[pxOff + 3] = Math.round(bgAlpha * 255);
      } else {
        raw[pxOff] = 0;
        raw[pxOff + 1] = 0;
        raw[pxOff + 2] = 0;
        raw[pxOff + 3] = Math.round(Math.max(0, Math.min(1, glyphAlpha)) * 255);
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function createTrayIcon(): Electron.NativeImage {
  const image = nativeImage.createEmpty();
  if (process.platform === 'darwin') {
    image.addRepresentation({
      scaleFactor: 1.0,
      width: 18,
      height: 18,
      buffer: renderTrayGlyphPng(18, false),
    });
    image.addRepresentation({
      scaleFactor: 2.0,
      width: 36,
      height: 36,
      buffer: renderTrayGlyphPng(36, false),
    });
    image.setTemplateImage(true);
    return image;
  }

  image.addRepresentation({
    scaleFactor: 1.0,
    width: 16,
    height: 16,
    buffer: renderTrayGlyphPng(16, true),
  });
  image.addRepresentation({
    scaleFactor: 2.0,
    width: 32,
    height: 32,
    buffer: renderTrayGlyphPng(32, true),
  });
  return image;
}

function getAllowedDevUrl(): string | null {
  if (app.isPackaged) return null;
  const devUrl = process.env.VITE_DEV_SERVER_URL?.trim();
  if (!devUrl) return null;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(devUrl)) {
    return devUrl;
  }
  logger.warn('security', `Blocked non-localhost VITE_DEV_SERVER_URL: ${devUrl}`);
  return null;
}

function resolveSafeWindowBounds(saved: WindowBounds | null): {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized?: boolean;
} {
  const primary = screen.getPrimaryDisplay().workArea;
  const defaultWidth = Math.min(1160, primary.width);
  const defaultHeight = Math.min(780, primary.height);

  if (!saved) {
    return { width: defaultWidth, height: defaultHeight };
  }

  const rawWidth = Math.max(920, saved.width || defaultWidth);
  const rawHeight = Math.max(620, saved.height || defaultHeight);

  if (typeof saved.x === 'number' && typeof saved.y === 'number') {
    const probeRect = { x: saved.x, y: saved.y, width: rawWidth, height: rawHeight };
    const matched = screen.getDisplayMatching(probeRect);
    const area = matched.workArea;
    const width = Math.min(area.width, rawWidth);
    const height = Math.min(area.height, rawHeight);
    const rect = { x: saved.x, y: saved.y, width, height };
    const overlapW = Math.min(rect.x + rect.width, area.x + area.width) - Math.max(rect.x, area.x);
    const overlapH = Math.min(rect.y + rect.height, area.y + area.height) - Math.max(rect.y, area.y);
    if (overlapW >= 120 && overlapH >= 120) {
      return { x: rect.x, y: rect.y, width, height, isMaximized: saved.isMaximized };
    }
  }

  const width = Math.min(primary.width, rawWidth);
  const height = Math.min(primary.height, rawHeight);
  return { width, height, isMaximized: saved.isMaximized };
}

function focusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (app.isReady()) {
      createWindow();
    }
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  mainWindow.focus();
}

function sendToRenderer<T>(channel: string, payload: T): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function sendOrQueueTrayAction(action: TrayActionEvent): void {
  if (mainWindow && !mainWindow.isDestroyed() && rendererReady) {
    focusMainWindow();
    sendToRenderer('xcast:tray-action', action);
  } else {
    pendingTrayAction = action;
    if (app.isReady()) {
      focusMainWindow();
    }
  }
}

function flushPendingRendererEvents(): void {
  if (!mainWindow || mainWindow.isDestroyed() || !rendererReady) return;
  if (pendingDeepLink) {
    const ev = pendingDeepLink;
    pendingDeepLink = null;
    sendToRenderer('xcast:deep-link', ev);
  }
  if (pendingExtensionCapture) {
    const ev = pendingExtensionCapture;
    pendingExtensionCapture = null;
    sendToRenderer('xcast:extension-capture', ev);
  }
  if (pendingTrayAction) {
    const ev = pendingTrayAction;
    pendingTrayAction = null;
    sendToRenderer('xcast:tray-action', ev);
  }
}

function handleDeepLinkUri(rawUri: string): void {
  try {
    if (typeof rawUri !== 'string' || !rawUri.toLowerCase().startsWith('xcast://')) return;
    const parsed = new URL(rawUri);
    const targetParam = parsed.searchParams.get('url')?.trim();
    if (!targetParam) return;
    const safeUrl = assertHttpUrl(targetParam);
    const autoParam = parsed.searchParams.get('auto');
    const event: DeepLinkEvent = {
      url: safeUrl,
      auto: autoParam === '1' || autoParam === 'true',
      rawUri,
      receivedAt: Date.now(),
    };

    logger.info('deep-link', `Received xcast:// capture url=${safeUrl} auto=${event.auto}`);

    if (mainWindow && !mainWindow.isDestroyed() && rendererReady) {
      focusMainWindow();
      sendToRenderer('xcast:deep-link', event);
    } else {
      pendingDeepLink = event;
      if (app.isReady()) {
        focusMainWindow();
      }
    }
  } catch (err) {
    logger.warn('deep-link', `Rejected invalid deep link: ${rawUri}`, err);
  }
}

function matchSupportedMediaUrl(text: string): { url: string; platform: string } | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  if (!/https?:\/\//i.test(trimmed)) return null;
  try {
    const safeUrl = extractCleanMediaUrl(trimmed);
    const parsed = new URL(safeUrl);
    if (!parsed.pathname || parsed.pathname === '/') return null;
    for (const rule of SUPPORTED_MEDIA_HOSTS) {
      if (rule.pattern.test(parsed.hostname)) {
        const detected = detectPlatform(safeUrl);
        return {
          url: safeUrl,
          platform: detected.id === 'other' ? rule.platform : detected.label,
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

function syncClipboardMonitor(): void {
  const enabled = store.getSettings().clipboardMonitor;
  if (!enabled) {
    if (clipboardTimer) {
      clearInterval(clipboardTimer);
      clipboardTimer = null;
    }
    return;
  }
  if (clipboardTimer) return;

  try {
    lastClipboardText = clipboard.readText().trim();
  } catch {
    lastClipboardText = '';
  }

  clipboardTimer = setInterval(() => {
    try {
      const text = clipboard.readText().trim();
      if (!text || text === lastClipboardText) return;
      lastClipboardText = text;
      const matched = matchSupportedMediaUrl(text);
      if (!matched) return;

      const payload: ClipboardUrlEvent = {
        url: matched.url,
        platform: matched.platform,
        detectedAt: Date.now(),
      };
      sendToRenderer('xcast:clipboard-url', payload);
    } catch {
      // ignore clipboard read errors
    }
  }, 1500);
}

function showNativeNotification(options: {
  title: string;
  body: string;
  force?: boolean;
  onClick?: () => void;
}): void {
  if (!options.force && !store.getSettings().notificationsEnabled) return;
  if (!Notification.isSupported()) return;

  try {
    const notification = new Notification({
      title: options.title,
      body: options.body,
      silent: false,
    });
    if (options.onClick) {
      notification.on('click', options.onClick);
    }
    notification.show();
  } catch (err) {
    logger.warn('notification', 'Failed to show native notification', err);
  }
}

function syncProgressIndicator(): void {
  if (isShuttingDown || !manager) return;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const { recordingCount, vodProgress } = manager.getActiveSummary();
  if (vodProgress !== null) {
    mainWindow.setProgressBar(Math.max(0.02, Math.min(0.99, vodProgress)));
  } else if (recordingCount > 0) {
    mainWindow.setProgressBar(2, { mode: 'indeterminate' });
  } else {
    mainWindow.setProgressBar(-1);
  }
}

function syncSystemIndicators(): void {
  if (isShuttingDown || !manager) return;
  const { activeCount } = manager.getActiveSummary();

  // Dock badge (macOS)
  if (process.platform === 'darwin' && app.dock) {
    try {
      app.dock.setBadge(activeCount > 0 ? String(activeCount) : '');
    } catch {
      // ignore
    }
  }

  // Dock / Taskbar progress bar
  syncProgressIndicator();

  // Power save blocker (prevent macOS App Nap & sleep while downloading/recording)
  if (activeCount > 0) {
    if (powerBlockerId === null) {
      powerBlockerId = powerSaveBlocker.start('prevent-app-suspension');
      logger.info('power', `Started powerSaveBlocker id=${powerBlockerId}`);
    }
  } else if (powerBlockerId !== null) {
    if (powerSaveBlocker.isStarted(powerBlockerId)) {
      powerSaveBlocker.stop(powerBlockerId);
    }
    logger.info('power', `Stopped powerSaveBlocker id=${powerBlockerId}`);
    powerBlockerId = null;
  }

  updateTrayState();
}

function updateTrayState(force = false): void {
  if (isShuttingDown || !tray || tray.isDestroyed() || !store || !manager) return;
  const settings = store.getSettings();
  const { activeCount, recordingCount } = manager.getActiveSummary();
  const tasks = manager.listTasks();
  const hasPausable = tasks.some((t) => !t.isLive && (t.status === 'downloading' || t.status === 'queued'));
  const hasPaused = tasks.some((t) => t.status === 'paused');
  const isEn = settings.language === 'en';

  const sig = `${activeCount}|${recordingCount}|${hasPausable ? 1 : 0}|${hasPaused ? 1 : 0}|${
    settings.clipboardMonitor ? 1 : 0
  }|${settings.watchlistEnabled ? 1 : 0}|${settings.language}`;

  if (!force && sig === lastTraySignature) {
    return;
  }
  lastTraySignature = sig;

  if (process.platform === 'darwin') {
    if (recordingCount > 0) {
      tray.setTitle(` ● ${activeCount}`);
    } else if (activeCount > 0) {
      tray.setTitle(` ${activeCount}`);
    } else {
      tray.setTitle('');
    }
  } else {
    const tooltip =
      activeCount > 0
        ? isEn
          ? `XCast (${activeCount} active)`
          : `XCast（进行中：${activeCount} 项任务）`
        : 'XCast Media Capture Workbench';
    tray.setToolTip(tooltip);
  }

  const summaryLabel = isEn
    ? activeCount > 0
      ? recordingCount > 0
        ? `Active: ${activeCount} (${recordingCount} live)`
        : `Active: ${activeCount} download${activeCount > 1 ? 's' : ''}`
      : 'Queue is idle'
    : activeCount > 0
      ? recordingCount > 0
        ? `进行中：${activeCount} 项任务（含 ${recordingCount} 场直播录制）`
        : `进行中：${activeCount} 项下载任务`
      : '当前队列空闲';

  const menuTemplate: MenuItemConstructorOptions[] = [
    {
      label: isEn ? 'Show XCast Window' : '显示 XCast 主窗口',
      click: () => focusMainWindow(),
    },
    {
      label: isEn ? 'Paste & Inspect Clipboard URL' : '粘贴并解析剪贴板链接',
      click: () => {
        const url = clipboard.readText().trim();
        sendOrQueueTrayAction({ type: 'paste-and-parse', url });
      },
    },
    { type: 'separator' },
    {
      label: summaryLabel,
      enabled: false,
    },
    {
      label: isEn ? 'Pause All Downloads' : '暂停全部下载',
      enabled: hasPausable,
      click: () => {
        void manager.pauseAll();
      },
    },
    {
      label: isEn ? 'Resume All Downloads' : '继续全部下载',
      enabled: hasPaused,
      click: () => {
        void manager.resumeAll();
      },
    },
    { type: 'separator' },
    {
      label: isEn ? 'Clipboard Auto-Detect' : '剪贴板自动监听',
      type: 'checkbox',
      checked: settings.clipboardMonitor,
      click: (item) => {
        const updated = store.saveSettings({ clipboardMonitor: item.checked });
        syncClipboardMonitor();
        updateTrayState(true);
        sendToRenderer('xcast:settings-updated', updated);
      },
    },
    {
      label: isEn ? 'Live Auto-Watch' : '主播开播自动监控',
      type: 'checkbox',
      checked: settings.watchlistEnabled,
      click: (item) => {
        const updated = store.saveSettings({ watchlistEnabled: item.checked });
        updateTrayState(true);
        sendToRenderer('xcast:settings-updated', updated);
      },
    },
    { type: 'separator' },
    {
      label: isEn ? 'Quit XCast' : '退出 XCast',
      click: () => {
        app.quit();
      },
    },
  ];

  tray.setContextMenu(Menu.buildFromTemplate(menuTemplate));
}

function setupTray(): void {
  if (tray) return;
  try {
    tray = new Tray(createTrayIcon());
    tray.setToolTip('XCast Media Capture Workbench');
    if (process.platform !== 'darwin') {
      tray.on('click', () => focusMainWindow());
      tray.on('double-click', () => focusMainWindow());
    }
    updateTrayState(true);
  } catch (err) {
    logger.warn('tray', 'Failed to initialize menu bar tray', err);
  }
}

function setupApplicationMenu(): void {
  const isDev = !app.isPackaged;
  const isMac = process.platform === 'darwin';
  const isEn = store?.getSettings().language === 'en';

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const, label: isEn ? 'About XCast' : '关于 XCast' },
              { type: 'separator' as const },
              {
                label: isEn ? 'Settings...' : '设置...',
                accelerator: 'CmdOrCtrl+,',
                click: () => {
                  sendOrQueueTrayAction({ type: 'navigate', tab: 'settings' });
                },
              },
              { type: 'separator' as const },
              { role: 'services' as const, label: isEn ? 'Services' : '服务' },
              { type: 'separator' as const },
              { role: 'hide' as const, label: isEn ? 'Hide XCast' : '隐藏 XCast' },
              { role: 'hideOthers' as const, label: isEn ? 'Hide Others' : '隐藏其他' },
              { role: 'unhide' as const, label: isEn ? 'Show All' : '全部显示' },
              { type: 'separator' as const },
              { role: 'quit' as const, label: isEn ? 'Quit XCast' : '退出 XCast' },
            ],
          },
        ]
      : [
          {
            label: isEn ? 'File' : '文件',
            submenu: [
              {
                label: isEn ? 'Settings...' : '设置...',
                accelerator: 'CmdOrCtrl+,',
                click: () => {
                  sendOrQueueTrayAction({ type: 'navigate', tab: 'settings' });
                },
              },
              { type: 'separator' as const },
              { role: 'quit' as const, label: isEn ? 'Quit XCast' : '退出 XCast' },
            ],
          },
        ]),
    {
      label: isEn ? 'Edit' : '编辑',
      submenu: [
        { role: 'undo', label: isEn ? 'Undo' : '撤销' },
        { role: 'redo', label: isEn ? 'Redo' : '重做' },
        { type: 'separator' },
        { role: 'cut', label: isEn ? 'Cut' : '剪切' },
        { role: 'copy', label: isEn ? 'Copy' : '拷贝' },
        { role: 'paste', label: isEn ? 'Paste' : '粘贴' },
        { role: 'selectAll', label: isEn ? 'Select All' : '全选' },
      ],
    },
    ...(isDev
      ? [
          {
            label: isEn ? 'Develop' : '开发',
            submenu: [
              { role: 'reload' as const, label: isEn ? 'Reload' : '重新加载' },
              { role: 'forceReload' as const, label: isEn ? 'Force Reload' : '强制重新加载' },
              { role: 'toggleDevTools' as const, label: isEn ? 'Toggle Developer Tools' : '切换开发者工具' },
            ],
          },
        ]
      : []),
    {
      label: isEn ? 'Window' : '窗口',
      submenu: isMac
        ? [
            { role: 'minimize', label: isEn ? 'Minimize' : '最小化' },
            { role: 'zoom', label: isEn ? 'Zoom' : '缩放' },
            { type: 'separator' },
            { role: 'close', label: isEn ? 'Close Window' : '关闭窗口' },
            { role: 'front', label: isEn ? 'Bring All to Front' : '前置全部窗口' },
          ]
        : [
            { role: 'minimize', label: isEn ? 'Minimize' : '最小化' },
            { role: 'close', label: isEn ? 'Close Window' : '关闭窗口' },
          ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function setupSessionSecurity(devUrl: string | null): void {
  const cspHeader = devUrl ? DEV_CSP : PROD_CSP;

  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const isAppResource =
      details.url.startsWith('file://') ||
      (devUrl !== null && details.url.startsWith(new URL(devUrl).origin));

    if (!isAppResource) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }

    const headers: Record<string, string[]> = { ...(details.responseHeaders || {}) };
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === 'content-security-policy') {
        delete headers[key];
      }
    }
    headers['Content-Security-Policy'] = [cspHeader];
    callback({ responseHeaders: headers });
  });
}

function syncWindowTheme(themeMode: ThemeMode): void {
  try {
    nativeTheme.themeSource = themeMode;
  } catch (err) {
    logger.warn('theme', `Failed to set nativeTheme.themeSource=${themeMode}`, err);
  }
  if (mainWindow && !mainWindow.isDestroyed() && process.platform !== 'darwin') {
    const isDark =
      themeMode === 'dark' || (themeMode === 'system' && nativeTheme.shouldUseDarkColors);
    mainWindow.setBackgroundColor(isDark ? '#1C1E23' : '#F4F6F9');
  }
}

function createWindow(): void {
  const devUrl = getAllowedDevUrl();
  const safeBounds = resolveSafeWindowBounds(store.getWindowBounds());
  const themeMode = store.getSettings().themeMode;
  syncWindowTheme(themeMode);
  const isDarkWin =
    themeMode === 'dark' || (themeMode === 'system' && nativeTheme.shouldUseDarkColors);

  rendererReady = false;
  mainWindow = new BrowserWindow({
    x: safeBounds.x,
    y: safeBounds.y,
    width: safeBounds.width,
    height: safeBounds.height,
    minWidth: 920,
    minHeight: 620,
    show: false,
    backgroundColor:
      process.platform === 'darwin' ? '#00000000' : isDarkWin ? '#1C1E23' : '#F4F6F9',
    autoHideMenuBar: process.platform !== 'darwin',
    vibrancy: process.platform === 'darwin' ? 'sidebar' : undefined,
    visualEffectState: process.platform === 'darwin' ? 'followWindow' : undefined,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: process.platform === 'darwin' ? { x: 18, y: 18 } : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (safeBounds.isMaximized) {
      mainWindow.maximize();
    }
    mainWindow.show();
  });

  mainWindow.webContents.on('did-finish-load', () => {
    syncSystemIndicators();
  });

  // Strict navigation and popup lockdowns
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  const allowedOrigin = devUrl ? new URL(devUrl).origin : null;
  const prodIndexUrl = pathToFileURL(path.join(__dirname, '../dist/index.html')).href;
  const blockExternalNav = (event: Electron.Event, targetUrl: string) => {
    if (allowedOrigin && targetUrl.startsWith(allowedOrigin)) return;
    if (
      !devUrl &&
      (targetUrl === prodIndexUrl ||
        targetUrl.startsWith(`${prodIndexUrl}#`) ||
        targetUrl.startsWith(`${prodIndexUrl}?`))
    ) {
      return;
    }
    logger.warn('security', `Blocked unexpected navigation to ${targetUrl}`);
    event.preventDefault();
  };
  mainWindow.webContents.on('will-navigate', blockExternalNav);
  mainWindow.webContents.on('will-redirect', blockExternalNav);

  // Crash recovery for renderer process
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    logger.error('main', `Renderer process gone: reason=${details.reason}, exitCode=${details.exitCode}`);
    if (isShuttingDown || !mainWindow || mainWindow.isDestroyed()) return;
    void dialog
      .showMessageBox(mainWindow, {
        type: 'error',
        title: '界面进程异常退出',
        message: 'XCast 界面进程意外终止，后台下载与录制任务仍受保护。',
        detail: `原因：${details.reason}`,
        buttons: ['重新加载界面', '忽略'],
        defaultId: 0,
      })
      .then(({ response }) => {
        if (response === 0 && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.reload();
        }
      });
  });

  // Persist window geometry cleanly
  const scheduleBoundsSave = () => {
    if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
    boundsSaveTimer = setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const isMaximized = mainWindow.isMaximized();
      const b = isMaximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
      store.saveWindowBounds({
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        isMaximized,
      });
    }, 400);
  };
  mainWindow.on('resize', scheduleBoundsSave);
  mainWindow.on('move', scheduleBoundsSave);

  // Close-to-tray behavior (macOS + Windows when tray is active)
  mainWindow.on('close', (event) => {
    if (!isShuttingDown && !shutdownDone && tray && store.getSettings().closeToTray) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on('closed', () => {
    rendererReady = false;
    mainWindow = null;
  });

  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

function normalizeComparablePath(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function tryCanonicalRealpath(p: string): string {
  const resolved = path.resolve(p);
  try {
    if (fs.existsSync(resolved)) {
      return fs.realpathSync(resolved);
    }
    // Resolve existing parent directory when target file does not yet exist
    const parent = path.dirname(resolved);
    if (parent !== resolved && fs.existsSync(parent)) {
      return path.join(fs.realpathSync(parent), path.basename(resolved));
    }
  } catch {
    // fall back to path.resolve
  }
  return resolved;
}

function isPathWithinDir(targetPath: string, baseDir: string): boolean {
  if (!targetPath || !baseDir) return false;
  const norm = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const resolvedTarget = norm(tryCanonicalRealpath(targetPath));
  const resolvedBase = norm(tryCanonicalRealpath(baseDir));
  if (resolvedTarget === resolvedBase) return true;
  const basePrefix = resolvedBase.endsWith(path.sep) ? resolvedBase : `${resolvedBase}${path.sep}`;
  return resolvedTarget.startsWith(basePrefix);
}

function isAuthorizedOutputPath(filePath: string): boolean {
  const resolved = path.resolve(filePath);
  const comparable = normalizeComparablePath(tryCanonicalRealpath(resolved));

  if (authorizedSessionFiles.has(comparable)) {
    return true;
  }
  for (const dir of authorizedSessionDirs) {
    if (isPathWithinDir(resolved, dir)) {
      return true;
    }
  }

  const settings = store.getSettings();
  if (isPathWithinDir(resolved, settings.downloadDir)) {
    return true;
  }
  const tasks = manager.listTasks();
  for (const task of tasks) {
    if (task.outputPath && normalizeComparablePath(tryCanonicalRealpath(task.outputPath)) === comparable) {
      return true;
    }
    if (task.outputDir && isPathWithinDir(resolved, task.outputDir)) {
      return true;
    }
  }
  const watchers = watchlist.listWatchers();
  for (const w of watchers) {
    if (w.outputDir && isPathWithinDir(resolved, w.outputDir)) {
      return true;
    }
  }
  return false;
}

function registerAuthorizedDir(dirPath: string): void {
  if (!dirPath) return;
  authorizedSessionDirs.add(tryCanonicalRealpath(dirPath));
}

function registerAuthorizedFile(filePath: string): void {
  if (!filePath) return;
  authorizedSessionFiles.add(normalizeComparablePath(tryCanonicalRealpath(filePath)));
}

function sanitizeTranscriptBaseName(rawTitle: string): string {
  let cleaned = (rawTitle || 'transcript')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 80);
  if (!cleaned || WINDOWS_RESERVED_BASENAMES.test(cleaned)) {
    cleaned = cleaned ? `_${cleaned}` : 'transcript';
  }
  return cleaned;
}

function resolveUniqueFilePath(dir: string, stem: string, ext: string): string {
  let candidate = path.join(dir, `${stem}.${ext}`);
  if (!fs.existsSync(candidate)) {
    return candidate;
  }
  for (let i = 2; i < 1000; i += 1) {
    candidate = path.join(dir, `${stem} (${i}).${ext}`);
    if (!fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return path.join(dir, `${stem}-${Date.now()}.${ext}`);
}

function cleanupUnreferencedEphemeralCookie(cookiePath?: string, excludeTaskId?: string): void {
  if (!cookiePath || !store) return;
  const keepStatuses = new Set(['queued', 'downloading', 'recording', 'finalizing', 'paused']);
  const stillReferenced =
    manager
      ?.listTasks()
      .some(
        (t) =>
          t.id !== excludeTaskId &&
          keepStatuses.has(t.status) &&
          t.ephemeralCookieFile === cookiePath
      ) ?? false;
  if (!stillReferenced) {
    removeEphemeralCookieFile(cookiePath, store.getDataDir());
  }
}

function sanitizeParseOverrides(raw: unknown): ParseOverrideSettings {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const safe: ParseOverrideSettings = {};
  if (obj.cookieMode === 'none' || obj.cookieMode === 'browser' || obj.cookieMode === 'file') {
    safe.cookieMode = obj.cookieMode;
  }
  if (typeof obj.cookieBrowser === 'string' && /^[a-zA-Z0-9_-]{1,32}(:[a-zA-Z0-9_ .-]{1,64})?$/.test(obj.cookieBrowser.trim())) {
    safe.cookieBrowser = obj.cookieBrowser.trim();
  }
  if (typeof obj.cookieFilePath === 'string' && !/[\x00-\x1f\x7f]/.test(obj.cookieFilePath)) {
    safe.cookieFilePath = obj.cookieFilePath.trim();
  }
  if (obj.proxyMode === 'system' || obj.proxyMode === 'custom' || obj.proxyMode === 'direct') {
    safe.proxyMode = obj.proxyMode;
  }
  if (typeof obj.proxyUrl === 'string' && !/[\x00-\x1f\x7f]/.test(obj.proxyUrl)) {
    safe.proxyUrl = obj.proxyUrl.trim();
  }
  if (
    typeof obj.ephemeralCookieFile === 'string' &&
    !/[\x00-\x1f\x7f]/.test(obj.ephemeralCookieFile)
  ) {
    safe.ephemeralCookieFile = obj.ephemeralCookieFile.trim();
  }
  return safe;
}

function syncLocalBridge(throwOnError = false): Promise<void> {
  const task = bridgeSyncChain
    .catch(() => {})
    .then(async () => {
      if (!bridge || !store || isShuttingDown) return;
      const { bridgeEnabled, bridgePort } = store.getSettings();

      if (!bridgeEnabled) {
        if (bridge.isRunning()) {
          await bridge.stopAsync();
        } else {
          bridge.stop();
        }
        lastConfiguredBridgePort = null;
        return;
      }

      if (bridge.isRunning() && lastConfiguredBridgePort === bridgePort) {
        return;
      }

      if (bridge.isRunning()) {
        await bridge.stopAsync();
      }

      try {
        await bridge.start(bridgePort);
        lastConfiguredBridgePort = bridgePort;
      } catch (err) {
        lastConfiguredBridgePort = null;
        logger.warn('bridge', `Unable to start local bridge on port ${bridgePort}`, err);
        if (throwOnError) {
          throw new Error(
            `无法在 127.0.0.1:${bridgePort} 启动本地扩展 Bridge 服务：${
              err instanceof Error ? err.message : String(err)
            }`
          );
        }
      }
    });
  bridgeSyncChain = task.catch(() => {});
  return task;
}

function secureHandle<Args extends unknown[], Result>(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: Args) => Promise<Result> | Result
): void {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      logger.warn('security', `Rejected unauthorized IPC call on ${channel}`);
      throw new Error('未授权的 IPC 调用来源。');
    }
    return handler(event, ...(args as Args));
  });
}

function registerIpcHandlers(): void {
  secureHandle('xcast:get-env', async () => {
    const settings = store.getSettings();
    return detectEnvironment(settings, {
      bridgeRunning: bridge?.isRunning() ?? false,
      bridgePort: bridge?.isRunning() ? bridge.getPort() : settings.bridgePort,
    });
  });

  secureHandle('xcast:get-disk-space', async (_event, dirPath?: string) => {
    const target = typeof dirPath === 'string' && dirPath.trim() ? dirPath.trim() : store.getSettings().downloadDir;
    return getDiskSpace(target);
  });

  secureHandle('xcast:get-settings', async () => {
    return store.getSettings();
  });

  secureHandle('xcast:save-settings', async (_event, partial: Partial<AppSettings>) => {
    const updated = store.saveSettings(partial);
    if (partial.themeMode !== undefined) {
      syncWindowTheme(updated.themeMode);
    }
    if (partial.language !== undefined) {
      setupApplicationMenu();
    }
    syncClipboardMonitor();
    updateTrayState(partial.language !== undefined);
    updater?.syncFeedUrl();
    const shouldThrowBridgeErr =
      partial.bridgeEnabled === true || partial.bridgePort !== undefined;
    await syncLocalBridge(shouldThrowBridgeErr);
    manager.pumpQueue();
    return updated;
  });

  secureHandle('xcast:check-ytdlp-update', async () => {
    return checkYtdlpUpdate(store.getSettings());
  });

  secureHandle('xcast:upgrade-ytdlp', async () => {
    const result = await upgradeYtdlp(store.getSettings(), (ev) => {
      sendToRenderer('xcast:ytdlp-upgrade-progress', ev);
    });
    return result;
  });

  secureHandle('xcast:open-logs-folder', async () => {
    const logsDir = logger.getLogsDir();
    fs.mkdirSync(logsDir, { recursive: true });
    const errMsg = await shell.openPath(logsDir);
    if (errMsg) {
      throw new Error(`无法打开运行日志目录：${errMsg}`);
    }
  });

  // App self-updater IPC (decoupled from yt-dlp hot-upgrade)
  secureHandle('xcast:get-app-update-state', async () => {
    return updater.getState();
  });

  secureHandle('xcast:check-app-update', async () => {
    return updater.checkForUpdates();
  });

  secureHandle('xcast:download-app-update', async () => {
    return updater.downloadUpdate();
  });

  secureHandle('xcast:install-app-update', async () => {
    await updater.installUpdate();
  });

  // Browser extension bridge & onboarding IPC
  secureHandle('xcast:regenerate-bridge-token', async () => {
    return store.regenerateBridgeToken();
  });

  secureHandle('xcast:open-extension-folder', async () => {
    const extDir = getExtensionDir();
    if (!fs.existsSync(extDir)) {
      throw new Error(`未找到浏览器伴生扩展目录：${extDir}`);
    }
    const errMsg = await shell.openPath(extDir);
    if (errMsg) {
      throw new Error(`无法打开浏览器伴生扩展目录：${errMsg}`);
    }
  });

  secureHandle('xcast:send-test-notification', async (): Promise<TestNotificationResult> => {
    if (!Notification.isSupported()) {
      return { ok: false, message: '当前系统不支持桌面通知功能。' };
    }
    try {
      const notification = new Notification({
        title: 'XCast 通知测试成功',
        body: '下载完成、主播开播录制及低磁盘空间保护通知将通过此处送达。',
        silent: false,
      });
      notification.on('click', () => {
        focusMainWindow();
      });
      notification.show();
      return {
        ok: true,
        message:
          process.platform === 'win32'
            ? '测试通知已发送，请查看任务栏右下角通知中心。'
            : '测试通知已发送，请查看屏幕右上角提醒。',
      };
    } catch (err) {
      logger.warn('notification', 'Test notification failed', err);
      return {
        ok: false,
        message:
          process.platform === 'win32'
            ? '发送通知失败，请在「Windows 设置 > 系统 > 通知」中确认允许 XCast 通知。'
            : '发送通知失败，请在「系统设置 > 通知 > XCast」中确认通知权限。',
      };
    }
  });

  secureHandle('xcast:parse-url', async (_event, url: string, overrideSettings?: ParseOverrideSettings) => {
    const safeOverrides = sanitizeParseOverrides(overrideSettings);
    const { ephemeralCookieFile, ...settingsOverrides } = safeOverrides;
    const merged: AppSettings = {
      ...store.getSettings(),
      ...settingsOverrides,
    };
    return parseMediaUrl(url, merged, {
      trackActive: true,
      ephemeralCookieFile,
      customDataDir: store.getDataDir(),
    });
  });

  secureHandle('xcast:parse-playlist', async (_event, url: string, overrideSettings?: ParseOverrideSettings) => {
    const safeOverrides = sanitizeParseOverrides(overrideSettings);
    const { ephemeralCookieFile, ...settingsOverrides } = safeOverrides;
    const merged: AppSettings = {
      ...store.getSettings(),
      ...settingsOverrides,
    };
    return parsePlaylistUrl(url, merged, {
      ephemeralCookieFile,
      customDataDir: store.getDataDir(),
    });
  });

  secureHandle('xcast:extract-transcript', async (_event, payload: ExtractTranscriptPayload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('无效的字幕提取参数。');
    }
    const res = await extractTranscript(payload, store.getSettings(), store.getDataDir());
    if (res.savedPath) {
      registerAuthorizedDir(path.dirname(res.savedPath));
      registerAuthorizedFile(res.savedPath);
    }
    return res;
  });

  secureHandle('xcast:save-transcript', async (_event, payload: SaveTranscriptPayload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('无效的文稿保存参数。');
    }
    if (typeof payload.content !== 'string' || !payload.content.trim()) {
      throw new Error('文稿内容为空，无法保存。');
    }
    if (Buffer.byteLength(payload.content, 'utf8') > 20 * 1024 * 1024) {
      throw new Error('文稿体积超过 20 MB 安全上限。');
    }
    if (
      typeof payload.outputDir !== 'string' ||
      !payload.outputDir.trim() ||
      /[\x00-\x1f\x7f]/.test(payload.outputDir)
    ) {
      throw new Error('无效的保存目录路径。');
    }
    const format = payload.format === 'markdown' || payload.format === 'srt' || payload.format === 'txt'
      ? payload.format
      : null;
    if (!format) {
      throw new Error('不支持的文稿导出格式。');
    }

    const baseDir = path.resolve(payload.outputDir.trim());
    if (!isAuthorizedOutputPath(baseDir)) {
      logger.warn('security', `Blocked save-transcript outside authorized dirs: ${baseDir}`);
      throw new Error('出于安全策略，仅允许将文稿保存到已授权的下载目录或已选择的文件夹。');
    }
    const settings = store.getSettings();
    let targetDir = baseDir;
    if (settings.subfolderByPlatform) {
      const platformKey =
        payload.platform && payload.platform !== 'all' && payload.platform in PLATFORM_FOLDER_MAP
          ? (payload.platform as Exclude<PlatformId, 'all'>)
          : 'other';
      const folder = sanitizeSubfolderName(PLATFORM_FOLDER_MAP[platformKey]) || 'Other';
      targetDir = path.join(baseDir, folder);
    }
    fs.mkdirSync(targetDir, { recursive: true });

    const ext = format === 'markdown' ? 'md' : format === 'srt' ? 'srt' : 'txt';
    const safeStem = sanitizeTranscriptBaseName(payload.title || 'transcript');
    const safeLang =
      typeof payload.language === 'string'
        ? payload.language.trim().replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 24)
        : '';
    const fullStem = safeLang ? `${safeStem}.${safeLang}` : safeStem;
    const savedPath = resolveUniqueFilePath(targetDir, fullStem, ext);

    fs.writeFileSync(savedPath, payload.content, 'utf8');
    registerAuthorizedDir(baseDir);
    registerAuthorizedDir(targetDir);
    registerAuthorizedFile(savedPath);
    logger.info('main', `Saved transcript to ${savedPath}`);
    return { savedPath };
  });

  secureHandle('xcast:renderer-ready', async () => {
    rendererReady = true;
    flushPendingRendererEvents();
  });

  secureHandle('xcast:cancel-parse', async () => {
    cancelActiveParse();
  });

  secureHandle('xcast:enqueue-batch', async (_event, payload: BatchEnqueuePayload) => {
    return manager.enqueueBatch(payload);
  });

  secureHandle('xcast:list-tasks', async () => {
    return manager.listTasks();
  });

  secureHandle('xcast:start-download', async (_event, payload: StartDownloadPayload) => {
    return manager.startDownload(payload);
  });

  secureHandle('xcast:stop-and-save', async (_event, taskId: string) => {
    if (typeof taskId !== 'string') return;
    await manager.stopAndSaveTask(taskId);
  });

  secureHandle('xcast:pause-task', async (_event, taskId: string) => {
    if (typeof taskId !== 'string') return;
    await manager.pauseTask(taskId);
  });

  secureHandle('xcast:resume-task', async (_event, taskId: string) => {
    if (typeof taskId !== 'string') return;
    await manager.resumeTask(taskId);
  });

  secureHandle('xcast:pause-all', async () => {
    await manager.pauseAll();
  });

  secureHandle('xcast:resume-all', async () => {
    await manager.resumeAll();
  });

  secureHandle('xcast:cancel-task', async (_event, taskId: string) => {
    if (typeof taskId !== 'string') return;
    await manager.cancelTask(taskId);
  });

  secureHandle('xcast:retry-task', async (_event, taskId: string) => {
    if (typeof taskId !== 'string') return;
    await manager.retryTask(taskId);
  });

  secureHandle('xcast:retry-all-failed', async () => {
    return manager.retryAllFailed();
  });

  secureHandle('xcast:retry-all-interrupted', async () => {
    return manager.retryAllInterrupted();
  });

  secureHandle('xcast:delete-task', async (_event, taskId: string, moveToTrash?: boolean) => {
    if (typeof taskId !== 'string') return;
    await manager.deleteTask(taskId, Boolean(moveToTrash));
  });

  secureHandle('xcast:clear-finished', async () => {
    await manager.clearFinished();
  });

  // Watchlist IPC
  secureHandle('xcast:list-watchers', async () => {
    return watchlist.listWatchers();
  });

  secureHandle('xcast:add-watcher', async (_event, payload: AddWatcherPayload) => {
    return watchlist.addWatcher(payload);
  });

  secureHandle('xcast:update-watcher', async (_event, payload: UpdateWatcherPayload) => {
    return watchlist.updateWatcher(payload);
  });

  secureHandle('xcast:remove-watcher', async (_event, watcherId: string) => {
    if (typeof watcherId !== 'string') return;
    watchlist.removeWatcher(watcherId);
  });

  secureHandle('xcast:check-watcher-now', async (_event, watcherId: string) => {
    if (typeof watcherId !== 'string') {
      throw new Error('无效的监控项 ID');
    }
    return watchlist.checkWatcherNow(watcherId);
  });

  secureHandle('xcast:check-all-watchers', async () => {
    await watchlist.checkAllWatchers();
  });

  // System pickers & file actions
  secureHandle('xcast:pick-directory', async () => {
    const targetWindow = mainWindow || BrowserWindow.getFocusedWindow();
    const options: Electron.OpenDialogOptions = {
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: store.getSettings().downloadDir,
    };
    const result = targetWindow
      ? await dialog.showOpenDialog(targetWindow, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return null;
    const picked = result.filePaths[0];
    registerAuthorizedDir(picked);
    return picked;
  });

  secureHandle('xcast:pick-cookie-file', async () => {
    const targetWindow = mainWindow || BrowserWindow.getFocusedWindow();
    const options: Electron.OpenDialogOptions = {
      properties: ['openFile'],
      filters: [
        { name: 'Cookies Text', extensions: ['txt'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    };
    const result = targetWindow
      ? await dialog.showOpenDialog(targetWindow, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  secureHandle('xcast:pick-binary-file', async (_event, tool: 'yt-dlp' | 'ffmpeg') => {
    const targetWindow = mainWindow || BrowserWindow.getFocusedWindow();
    const isWin = process.platform === 'win32';
    const defaultBinDir = isWin
      ? undefined
      : fs.existsSync('/opt/homebrew/bin')
        ? '/opt/homebrew/bin'
        : '/usr/local/bin';
    const options: Electron.OpenDialogOptions = {
      title: `选择 ${tool === 'ffmpeg' ? 'ffmpeg' : 'yt-dlp'} 可执行文件`,
      properties: ['openFile'],
      ...(defaultBinDir ? { defaultPath: defaultBinDir } : {}),
      ...(isWin
        ? {
            filters: [
              { name: 'Executable', extensions: ['exe'] },
              { name: 'All Files', extensions: ['*'] },
            ],
          }
        : {}),
    };
    const result = targetWindow
      ? await dialog.showOpenDialog(targetWindow, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  secureHandle('xcast:pick-text-file', async (): Promise<TextFileResult | null> => {
    const targetWindow = mainWindow || BrowserWindow.getFocusedWindow();
    const options: Electron.OpenDialogOptions = {
      title: '导入链接清单 (.txt)',
      properties: ['openFile'],
      filters: [{ name: 'Text Files', extensions: ['txt', 'list', 'csv'] }],
    };
    const result = targetWindow
      ? await dialog.showOpenDialog(targetWindow, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return null;

    const chosen = result.filePaths[0];
    const stat = fs.statSync(chosen);
    if (stat.size > 2 * 1024 * 1024) {
      throw new Error('导入的文本文件超过 2 MB 上限。');
    }
    const content = fs.readFileSync(chosen, 'utf8');
    return { name: path.basename(chosen), content };
  });

  secureHandle('xcast:reveal-in-finder', async (_event, filePath: string) => {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      throw new Error('无效的文件路径。');
    }
    const resolved = path.resolve(filePath);
    if (!isAuthorizedOutputPath(resolved) && !isPathWithinDir(resolved, logger.getLogsDir())) {
      logger.warn('security', `Blocked reveal-in-finder outside authorized dirs: ${resolved}`);
      throw new Error('仅允许在访达中定位已下载的媒体文件或输出目录。');
    }
    if (fs.existsSync(resolved)) {
      shell.showItemInFolder(resolved);
    } else {
      const parent = path.dirname(resolved);
      if (isAuthorizedOutputPath(parent) && fs.existsSync(parent)) {
        const errMsg = await shell.openPath(parent);
        if (errMsg) {
          throw new Error(`无法打开所在目录：${errMsg}`);
        }
      } else {
        throw new Error('文件或目录不存在，可能已被移动或删除。');
      }
    }
  });

  secureHandle('xcast:open-file', async (_event, filePath: string) => {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      return '无效的文件路径';
    }
    const resolved = path.resolve(filePath);
    if (!isAuthorizedOutputPath(resolved)) {
      logger.warn('security', `Blocked open-file outside authorized dirs: ${resolved}`);
      return '出于安全策略，仅允许打开本应用下载目录中的媒体文件';
    }
    const ext = path.extname(resolved).toLowerCase();
    if (!ALLOWED_OPEN_EXTENSIONS.has(ext)) {
      logger.warn('security', `Blocked open-file with disallowed extension (${ext}): ${resolved}`);
      return `出于安全策略，不允许直接打开 ${ext || '无后缀'} 类型文件`;
    }
    if (!fs.existsSync(resolved)) {
      return '文件不存在或已被移动';
    }
    return shell.openPath(resolved);
  });

  secureHandle('xcast:read-clipboard', async () => {
    return clipboard.readText().trim();
  });
}

if (gotSingleInstanceLock) {
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.xcast.downloader');
  }

  app.whenReady().then(async () => {
    app.setName('XCast');
    logger.info('main', `XCast starting (version=${app.getVersion()}, packaged=${app.isPackaged})`);

    // Handle Windows/Linux cold-start xcast:// deep link passed via process.argv
    const coldDeepLinkArg = process.argv.find(
      (arg) => typeof arg === 'string' && arg.toLowerCase().startsWith('xcast://')
    );
    if (coldDeepLinkArg) {
      handleDeepLinkUri(coldDeepLinkArg);
    }

    // Register xcast:// protocol
    try {
      if (process.defaultApp && process.argv.length >= 2) {
        app.setAsDefaultProtocolClient('xcast', process.execPath, [path.resolve(process.argv[1])]);
      } else {
        app.setAsDefaultProtocolClient('xcast');
      }
    } catch (err) {
      logger.warn('main', 'Failed to register xcast:// protocol client', err);
    }

    store = new AppStore();
    manager = new DownloadManager(store);
    watchlist = new WatchlistManager(store, manager);
    updater = new AppUpdaterManager(store);
    bridge = new LocalBridgeServer({
      getToken: () => store.getSettings().bridgeToken,
      getVersion: () => app.getVersion(),
      dataDir: store.getDataDir(),
      onCapture: async (input) => {
        if (input.autoDownload) {
          // Validate URL synchronously & return HTTP 200 immediately so companion extension never hits 7s timeout.
          const safeUrl = assertHttpUrl(input.url);
          void manager
            .enqueueFromExtension({
              url: safeUrl,
              ephemeralCookieFile: input.cookieFilePath,
              pageTitle: input.pageTitle,
            })
            .then((task) => {
              showNativeNotification({
                title: '扩展捕获已加入下载队列',
                body: task.title,
                onClick: () => {
                  sendOrQueueTrayAction({ type: 'navigate', tab: 'queue' });
                },
              });
            })
            .catch((err) => {
              logger.error('bridge', `Async extension autoDownload failed for ${safeUrl}`, err);
              cleanupUnreferencedEphemeralCookie(input.cookieFilePath);
              showNativeNotification({
                title: '扩展极速下载失败',
                body: err instanceof Error ? err.message : '解析或入队失败，请点击前往主界面查看',
                force: true,
                onClick: () => {
                  sendOrQueueTrayAction({ type: 'navigate', tab: 'capture' });
                },
              });
            });
          return { mode: 'download' };
        }

        const captureEvent: ExtensionCaptureEvent = {
          url: input.url,
          pageTitle: input.pageTitle,
          cookieFilePath: input.cookieFilePath,
          source: input.source,
          receivedAt: input.receivedAt,
        };
        if (mainWindow && !mainWindow.isDestroyed() && rendererReady) {
          focusMainWindow();
          sendToRenderer('xcast:extension-capture', captureEvent);
        } else {
          pendingExtensionCapture = captureEvent;
          if (app.isReady()) {
            focusMainWindow();
          }
        }
        return { mode: 'preview' };
      },
    });

    updater.setStatusListener((state) => {
      sendToRenderer('xcast:app-update-status', state);
    });
    updater.setBeforeInstallHook(async () => {
      if (shutdownDone) return;
      isShuttingDown = true;
      cleanupSyncResources();
      try {
        await manager?.shutdownAll();
      } catch (err) {
        logger.error('main', 'Error during shutdownAll before update install', err);
      }
      store?.flushSync();
      shutdownDone = true;
    });

    manager.setUpdateListener((tasks: DownloadTask[]) => {
      sendToRenderer('xcast:tasks-updated', tasks);
      syncSystemIndicators();
    });

    manager.setProgressListener((patches: TaskProgressPatch[]) => {
      sendToRenderer('xcast:task-progress', patches);
      syncProgressIndicator();
    });

    manager.setLifecycleListener((event) => {
      if (isShuttingDown) return;
      if (event.type === 'task-completed') {
        showNativeNotification({
          title: event.task.isLive ? '直播录制已保存' : '下载完成',
          body: event.task.title,
          onClick: () => {
            if (event.task.outputPath && fs.existsSync(event.task.outputPath)) {
              shell.showItemInFolder(event.task.outputPath);
            } else {
              focusMainWindow();
            }
          },
        });
      } else if (event.type === 'task-failed') {
        showNativeNotification({
          title: '任务失败',
          body: `${event.task.title}：${event.task.error || '发生未知错误'}`,
          onClick: () => {
            sendOrQueueTrayAction({ type: 'navigate', tab: 'queue' });
          },
        });
      } else if (event.type === 'low-disk-stop') {
        showNativeNotification({
          title: '磁盘空间不足，已安全封盘',
          body: `录制「${event.task.title}」已自动停止并保存，防止文件损坏。`,
          force: true,
          onClick: () => {
            sendOrQueueTrayAction({ type: 'navigate', tab: 'queue' });
          },
        });
      } else if (event.type === 'task-ended') {
        watchlist.handleTaskEnded(event.task);
        cleanupUnreferencedEphemeralCookie(event.task.ephemeralCookieFile, event.task.id);
      }
    });

    watchlist.setUpdateListener((watchers) => {
      sendToRenderer('xcast:watchlist-updated', watchers);
    });

    watchlist.setLiveTriggeredListener((watcher, task) => {
      showNativeNotification({
        title: `主播开播：${watcher.displayName}`,
        body: `已自动开始录制「${task.title}」`,
        onClick: () => {
          sendOrQueueTrayAction({ type: 'navigate', tab: 'queue' });
        },
      });
    });

    nativeTheme.on('updated', () => {
      if (store?.getSettings().themeMode === 'system') {
        syncWindowTheme('system');
      }
    });

    const devUrl = getAllowedDevUrl();
    setupSessionSecurity(devUrl);
    setupApplicationMenu();
    registerIpcHandlers();
    await syncLocalBridge(false);
    createWindow();
    setupTray();
    syncClipboardMonitor();
    watchlist.start();

    app.on('activate', () => {
      focusMainWindow();
    });
  });

  const cleanupSyncResources = (): void => {
    if (clipboardTimer) {
      clearInterval(clipboardTimer);
      clipboardTimer = null;
    }
    if (boundsSaveTimer) {
      clearTimeout(boundsSaveTimer);
      boundsSaveTimer = null;
    }
    bridge?.stop();
    killActiveEnvProbesSync();
    killActiveTranscriptProbesSync();
    watchlist?.stop();
    clearAllExtensionCookies(store?.getDataDir());
    lastTraySignature = '';
    if (powerBlockerId !== null && powerSaveBlocker.isStarted(powerBlockerId)) {
      powerSaveBlocker.stop(powerBlockerId);
      powerBlockerId = null;
    }
    if (tray && !tray.isDestroyed()) {
      tray.destroy();
      tray = null;
    }
  };

  app.on('before-quit', (event) => {
    if (shutdownDone) return;

    // Fast synchronous exit path when no active download/recording subprocesses need graceful finalization.
    // Avoids calling event.preventDefault() so macOS applicationShouldTerminate exits cleanly on the first SIGTERM / Cmd+Q.
    if (!isShuttingDown && (!manager || !manager.hasRunningProcesses())) {
      isShuttingDown = true;
      logger.info('main', 'Shutting down XCast cleanly (no active subprocesses)...');
      manager?.cleanupTimersSync();
      cleanupSyncResources();
      store?.flushSync();
      shutdownDone = true;
      return;
    }

    event.preventDefault();
    if (isShuttingDown) return;
    isShuttingDown = true;

    logger.info('main', 'Shutting down XCast cleanly (waiting for active subprocesses)...');
    cleanupSyncResources();

    Promise.resolve(manager?.shutdownAll())
      .catch((err) => {
        logger.error('main', 'Error during shutdownAll', err);
      })
      .finally(() => {
        store?.flushSync();
        shutdownDone = true;
        // Defer app.quit() to a macrotask so Cocoa finishes unwinding applicationShouldTerminate first.
        setTimeout(() => {
          app.quit();
        }, 0);
      });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
