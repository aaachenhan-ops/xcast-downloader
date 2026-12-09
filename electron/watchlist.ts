import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { resolveEffectiveProxy } from './env';
import { logger } from './logger';
import { AppStore } from './store';
import {
  AddWatcherPayload,
  DownloadTask,
  QualityPreset,
  UpdateWatcherPayload,
  WatchlistItem,
} from './types';
import {
  assertHttpUrl,
  buildAuthAndProxyArgs,
  DownloadManager,
  mapYtdlpError,
  RawYtDlpInfo,
  runYtdlpJson,
} from './ytdlp';

const VALID_PRESETS = new Set<QualityPreset>(['best', '1080p', '720p', 'audio']);
const TICK_INTERVAL_MS = 30 * 1000;
const STAGGER_DELAY_MS = 2000;
const MAX_BACKOFF_MS = 30 * 60 * 1000;

export interface NormalizedWatcherTarget {
  handle: string;
  displayName: string;
  targetUrl: string;
}

export function normalizeWatcherInput(rawInput: string, customDisplayName?: string): NormalizedWatcherTarget {
  if (typeof rawInput !== 'string') {
    throw new Error('请输入主播 @handle 或主页链接。');
  }
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('请输入主播 @handle 或主页链接。');
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error('输入包含非法控制字符。');
  }
  if (trimmed.startsWith('-')) {
    throw new Error('输入格式无效，不能以连字符开头。');
  }

  // Handle bare @username or username (X / Twitter handle)
  if (!trimmed.includes('://') && !trimmed.includes('.')) {
    const cleanHandle = trimmed.replace(/^@+/, '').trim();
    if (!/^[a-zA-Z0-9_]{1,50}$/.test(cleanHandle)) {
      throw new Error('无效的 X 用户名格式，请输入 @handle 或完整的 https:// 主页链接。');
    }
    return {
      handle: `@${cleanHandle}`,
      displayName: customDisplayName?.trim() || cleanHandle,
      targetUrl: `https://x.com/${cleanHandle}`,
    };
  }

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const safeUrl = assertHttpUrl(withProtocol);
  const parsed = new URL(safeUrl);
  const host = parsed.hostname.toLowerCase();

  // Normalize X / Twitter profile URLs to https://x.com/<handle>
  if (
    host === 'x.com' ||
    host === 'www.x.com' ||
    host === 'mobile.x.com' ||
    host === 'twitter.com' ||
    host === 'www.twitter.com' ||
    host === 'mobile.twitter.com'
  ) {
    const segments = parsed.pathname.split('/').filter(Boolean);
    const first = segments[0];
    if (!first || first === 'i' || first === 'home' || first === 'explore' || first === 'search') {
      // Keep specific broadcast/channel URL if it is an X broadcast or space URL
      return {
        handle: first ? `@${first}` : '@x_channel',
        displayName: customDisplayName?.trim() || parsed.hostname,
        targetUrl: `${parsed.origin}${parsed.pathname}`,
      };
    }
    const cleanHandle = first.replace(/^@+/, '');
    return {
      handle: `@${cleanHandle}`,
      displayName: customDisplayName?.trim() || cleanHandle,
      targetUrl: `https://x.com/${cleanHandle}`,
    };
  }

  // Generic supported live channel URL (YouTube, Twitch, Kick, etc.)
  const segments = parsed.pathname.split('/').filter(Boolean);
  const slug = segments[0] || parsed.hostname;
  const displayName = customDisplayName?.trim() || slug.replace(/^@/, '') || parsed.hostname;
  const handle = slug.startsWith('@') ? slug : `@${slug}`;

  return {
    handle,
    displayName,
    targetUrl: safeUrl,
  };
}

function clampInterval(val: unknown, fallback = 5): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(60, Math.max(3, Math.round(num)));
}

function sanitizeSubfolderName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\.+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .trim();
  return cleaned || 'Live';
}

function buildLiveFormatForPreset(preset: QualityPreset): {
  formatId: string;
  formatLabel: string;
  audioOnly: boolean;
} {
  switch (preset) {
    case '1080p':
      return { formatId: 'best[height<=1080]/best', formatLabel: '1080p 直播预设', audioOnly: false };
    case '720p':
      return { formatId: 'best[height<=720]/best', formatLabel: '720p 直播预设', audioOnly: false };
    case 'audio':
      return { formatId: 'bestaudio/best', formatLabel: '仅音频直播预设', audioOnly: true };
    case 'best':
    default:
      return { formatId: 'best', formatLabel: '最高画质直播预设', audioOnly: false };
  }
}

function isOfflineIndicator(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('is not currently live') ||
    lower.includes('not live') ||
    lower.includes('offline') ||
    lower.includes('live event will begin') ||
    lower.includes('no video formats found') ||
    lower.includes('this live stream recording is not available') ||
    lower.includes('has no videos') ||
    lower.includes('no entries')
  );
}

function findLiveEntry(info: RawYtDlpInfo): RawYtDlpInfo | null {
  if (info.is_live || info.live_status === 'is_live') {
    return info;
  }
  if (Array.isArray(info.entries)) {
    for (const entry of info.entries) {
      if (entry && (entry.is_live || entry.live_status === 'is_live')) {
        return entry;
      }
    }
  }
  return null;
}

export class WatchlistManager {
  private store: AppStore;
  private manager: DownloadManager;
  private watchers: WatchlistItem[];
  private tickTimer: NodeJS.Timeout | null = null;
  private isPolling = false;
  private errorStreaks = new Map<string, number>();

  private updateListener: ((watchers: WatchlistItem[]) => void) | null = null;
  private liveTriggeredListener: ((watcher: WatchlistItem, task: DownloadTask) => void) | null = null;

  constructor(store: AppStore, manager: DownloadManager) {
    this.store = store;
    this.manager = manager;
    this.watchers = store.getWatchers();
  }

  setUpdateListener(listener: (watchers: WatchlistItem[]) => void): void {
    this.updateListener = listener;
  }

  setLiveTriggeredListener(listener: (watcher: WatchlistItem, task: DownloadTask) => void): void {
    this.liveTriggeredListener = listener;
  }

  listWatchers(): WatchlistItem[] {
    return this.watchers.map((w) => ({ ...w }));
  }

  private emit(immediate = false): void {
    this.store.setWatchers(this.watchers, immediate);
    this.updateListener?.(this.listWatchers());
  }

  start(): void {
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => {
      void this.tickDueWatchers();
    }, TICK_INTERVAL_MS);
  }

  stop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  addWatcher(payload: AddWatcherPayload): WatchlistItem {
    const normalized = normalizeWatcherInput(payload.input, payload.displayName);
    const duplicate = this.watchers.find(
      (w) => w.targetUrl.toLowerCase() === normalized.targetUrl.toLowerCase()
    );
    if (duplicate) {
      throw new Error(`主播 ${normalized.handle} 已在监控列表中。`);
    }

    const qualityPreset: QualityPreset =
      payload.qualityPreset && VALID_PRESETS.has(payload.qualityPreset)
        ? payload.qualityPreset
        : 'best';

    const now = Date.now();
    const item: WatchlistItem = {
      id: randomUUID(),
      input: payload.input.trim(),
      handle: normalized.handle,
      displayName: normalized.displayName,
      targetUrl: normalized.targetUrl,
      enabled: true,
      intervalMinutes: clampInterval(payload.intervalMinutes, 5),
      qualityPreset,
      liveFromStart: payload.liveFromStart !== undefined ? Boolean(payload.liveFromStart) : true,
      subfolderByUploader:
        payload.subfolderByUploader !== undefined ? Boolean(payload.subfolderByUploader) : true,
      outputDir: payload.outputDir?.trim() || undefined,
      status: 'idle',
      recordedCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    this.watchers.unshift(item);
    this.emit(true);
    logger.info('watchlist', `Added watcher ${item.handle} (${item.targetUrl})`);
    return { ...item };
  }

  updateWatcher(payload: UpdateWatcherPayload): WatchlistItem {
    const item = this.watchers.find((w) => w.id === payload.id);
    if (!item) {
      throw new Error('未找到对应的监控主播。');
    }

    if (typeof payload.displayName === 'string' && payload.displayName.trim()) {
      item.displayName = payload.displayName.trim().slice(0, 80);
    }
    if (payload.intervalMinutes !== undefined) {
      item.intervalMinutes = clampInterval(payload.intervalMinutes, item.intervalMinutes);
    }
    if (payload.qualityPreset && VALID_PRESETS.has(payload.qualityPreset)) {
      item.qualityPreset = payload.qualityPreset;
    }
    if (payload.liveFromStart !== undefined) {
      item.liveFromStart = Boolean(payload.liveFromStart);
    }
    if (payload.subfolderByUploader !== undefined) {
      item.subfolderByUploader = Boolean(payload.subfolderByUploader);
    }
    if (payload.outputDir !== undefined) {
      item.outputDir = payload.outputDir.trim() || undefined;
    }
    if (payload.enabled !== undefined) {
      item.enabled = Boolean(payload.enabled);
      if (!item.enabled && item.status !== 'recording') {
        item.status = 'paused';
      } else if (item.enabled && item.status === 'paused') {
        item.status = 'idle';
        item.lastError = undefined;
      }
    }

    item.updatedAt = Date.now();
    this.emit(true);
    return { ...item };
  }

  removeWatcher(watcherId: string): void {
    const before = this.watchers.length;
    this.watchers = this.watchers.filter((w) => w.id !== watcherId);
    this.errorStreaks.delete(watcherId);
    if (this.watchers.length !== before) {
      this.emit(true);
      logger.info('watchlist', `Removed watcher ${watcherId}`);
    }
  }

  handleTaskEnded(task: DownloadTask): void {
    if (!task.sourceWatcherId) return;
    const watcher = this.watchers.find((w) => w.id === task.sourceWatcherId);
    if (!watcher) return;
    if (watcher.activeTaskId === task.id) {
      watcher.activeTaskId = undefined;
      watcher.status = watcher.enabled ? 'idle' : 'paused';
      watcher.updatedAt = Date.now();
      this.emit(false);
    }
  }

  async checkWatcherNow(watcherId: string): Promise<WatchlistItem> {
    const item = this.watchers.find((w) => w.id === watcherId);
    if (!item) {
      throw new Error('未找到对应的监控主播。');
    }
    await this.probeWatcher(item);
    return { ...item };
  }

  async checkAllWatchers(): Promise<void> {
    if (this.isPolling) return;
    this.isPolling = true;
    try {
      const targets = this.watchers.filter(
        (w) => w.enabled && w.status !== 'recording' && w.status !== 'checking'
      );
      for (let i = 0; i < targets.length; i += 1) {
        await this.probeWatcher(targets[i]);
        if (i < targets.length - 1) {
          await new Promise((r) => setTimeout(r, STAGGER_DELAY_MS));
        }
      }
    } finally {
      this.isPolling = false;
    }
  }

  private async tickDueWatchers(): Promise<void> {
    const settings = this.store.getSettings();
    if (!settings.watchlistEnabled || this.isPolling) return;

    const now = Date.now();
    const due = this.watchers.filter((w) => {
      if (!w.enabled) return false;
      if (w.status === 'recording' || w.status === 'checking') return false;
      const baseMs = clampInterval(w.intervalMinutes, 5) * 60 * 1000;
      const streak = this.errorStreaks.get(w.id) || 0;
      const backoffMs = streak > 0 ? Math.min(MAX_BACKOFF_MS, baseMs * Math.pow(2, Math.min(streak, 3))) : baseMs;
      return !w.lastCheckedAt || now - w.lastCheckedAt >= backoffMs;
    });

    if (due.length === 0) return;

    this.isPolling = true;
    try {
      for (let i = 0; i < due.length; i += 1) {
        if (!this.store.getSettings().watchlistEnabled) break;
        const fresh = this.watchers.find((w) => w.id === due[i].id);
        if (!fresh || !fresh.enabled || fresh.status === 'recording') continue;
        await this.probeWatcher(fresh);
        if (i < due.length - 1) {
          await new Promise((r) => setTimeout(r, STAGGER_DELAY_MS));
        }
      }
    } finally {
      this.isPolling = false;
    }
  }

  private async probeWatcher(watcher: WatchlistItem): Promise<void> {
    if (watcher.status === 'recording' || watcher.status === 'checking') return;

    const settings = this.store.getSettings();
    watcher.status = 'checking';
    watcher.updatedAt = Date.now();
    this.emit(false);

    try {
      const safeTarget = assertHttpUrl(watcher.targetUrl);
      const proxy = await resolveEffectiveProxy(settings, safeTarget);
      const authProxyArgs = buildAuthAndProxyArgs(settings, proxy);

      const args = [
        '--dump-single-json',
        '--playlist-items',
        '1:3',
        '--no-warnings',
        '--no-update',
        '--socket-timeout',
        '15',
        ...authProxyArgs,
        '--',
        safeTarget,
      ];

      const info = await runYtdlpJson(args, settings, {
        timeoutMs: 30000,
        trackActive: false,
      });

      this.errorStreaks.delete(watcher.id);
      watcher.lastCheckedAt = Date.now();
      watcher.lastError = undefined;

      const liveEntry = findLiveEntry(info);
      if (!liveEntry) {
        watcher.status = watcher.enabled ? 'idle' : 'paused';
        watcher.updatedAt = Date.now();
        this.emit(false);
        return;
      }

      const liveUrl = liveEntry.webpage_url || safeTarget;
      const broadcastId = String(liveEntry.id || liveUrl);
      if (liveEntry.thumbnail && !watcher.avatar) {
        watcher.avatar = liveEntry.thumbnail;
      }
      if (liveEntry.uploader && watcher.displayName === watcher.handle.replace(/^@/, '')) {
        watcher.displayName = liveEntry.uploader;
      }

      // Deduplicate by broadcastId and active DownloadManager tasks
      if (
        watcher.lastBroadcastId === broadcastId ||
        this.manager.hasActiveLiveByBroadcastOrUrl(broadcastId, liveUrl)
      ) {
        watcher.status = this.manager.hasActiveLiveByBroadcastOrUrl(broadcastId, liveUrl)
          ? 'recording'
          : watcher.enabled
            ? 'idle'
            : 'paused';
        watcher.updatedAt = Date.now();
        this.emit(false);
        return;
      }

      const baseDir = watcher.outputDir?.trim() || settings.downloadDir;
      const outputDir = watcher.subfolderByUploader
        ? path.join(baseDir, sanitizeSubfolderName(watcher.displayName || watcher.handle))
        : baseDir;

      const formatConfig = buildLiveFormatForPreset(watcher.qualityPreset);
      const task = await this.manager.startDownload({
        url: liveUrl,
        title: liveEntry.fulltitle || liveEntry.title || `${watcher.displayName} 直播录制`,
        uploader: liveEntry.uploader || watcher.displayName,
        thumbnail: liveEntry.thumbnail,
        isLive: true,
        liveFromStart: watcher.liveFromStart,
        formatId: formatConfig.formatId,
        formatLabel: formatConfig.formatLabel,
        audioOnly: formatConfig.audioOnly,
        outputDir,
        sourceWatcherId: watcher.id,
        broadcastId,
      });

      watcher.lastBroadcastId = broadcastId;
      watcher.lastLiveAt = Date.now();
      watcher.activeTaskId = task.id;
      watcher.recordedCount += 1;
      watcher.status = 'recording';
      watcher.updatedAt = Date.now();
      this.emit(true);

      logger.info('watchlist', `Auto-recording started for ${watcher.handle}, broadcast=${broadcastId}, task=${task.id}`);
      this.liveTriggeredListener?.({ ...watcher }, task);
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : String(err);
      watcher.lastCheckedAt = Date.now();
      watcher.updatedAt = Date.now();

      if (isOfflineIndicator(rawMessage)) {
        this.errorStreaks.delete(watcher.id);
        watcher.lastError = undefined;
        watcher.status = watcher.enabled ? 'idle' : 'paused';
      } else {
        const streak = (this.errorStreaks.get(watcher.id) || 0) + 1;
        this.errorStreaks.set(watcher.id, streak);
        watcher.lastError = mapYtdlpError(rawMessage);
        watcher.status = 'error';
        logger.warn('watchlist', `Probe failed for ${watcher.handle} (streak=${streak}): ${watcher.lastError}`);
      }
      this.emit(false);
    }
  }
}
