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

const TWITCH_RESERVED_SLUGS = new Set([
  'directory',
  'following',
  'videos',
  'settings',
  'search',
  'downloads',
  'jobs',
  'p',
  'subscriptions',
  'inventory',
  'wallet',
  'drops',
  'turbo',
  'moderator',
  'login',
  'signup',
]);

const X_RESERVED_SLUGS = new Set([
  'home',
  'explore',
  'search',
  'notifications',
  'messages',
  'settings',
  'compose',
  'login',
  'signup',
  'tos',
  'privacy',
]);

const EMBEDDED_URL_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/i;

export interface NormalizedWatcherTarget {
  handle: string;
  displayName: string;
  targetUrl: string;
}

function canonicalWatcherKey(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^(www|m|mobile)\./, '');
    const cleanPath = parsed.pathname.replace(/\/+$/, '').toLowerCase();
    return `${host}${cleanPath}${parsed.search}`;
  } catch {
    return rawUrl.trim().replace(/\/+$/, '').toLowerCase();
  }
}

export function normalizeWatcherInput(rawInput: string, customDisplayName?: string): NormalizedWatcherTarget {
  if (typeof rawInput !== 'string') {
    throw new Error('请输入主播频道链接（支持 Twitch、YouTube Live、Bilibili 直播间、Kick 或 X 直播广播链接）。');
  }
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('请输入主播频道链接（支持 Twitch、YouTube Live、Bilibili 直播间、Kick 或 X 直播广播链接）。');
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error('输入包含非法控制字符。');
  }

  // Extract embedded URL first so pasted share texts like "快来看 https://live.bilibili.com/21452505，正在直播" work cleanly
  const embeddedMatch = trimmed.match(EMBEDDED_URL_RE);
  let candidate = '';
  if (embeddedMatch) {
    candidate = embeddedMatch[0].replace(/[.,;:!?)\]}'"]+$/, '');
  } else {
    if (trimmed.startsWith('-')) {
      throw new Error('输入格式无效，不能以连字符开头。');
    }
    // Reject bare @handle or username without domain/path (X profile pages are not supported by yt-dlp)
    if (trimmed.startsWith('@') || !/^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?:\/|$)/.test(trimmed)) {
      throw new Error(
        'yt-dlp 暂不支持仅通过 X @用户名或个人主页轮询开播。请改填 Twitch (twitch.tv/主播)、YouTube 频道 (youtube.com/@频道)、Bilibili 直播间 (live.bilibili.com/房间号)、Kick 或 X 具体直播广播链接 (x.com/i/broadcasts/...)。'
      );
    }
    candidate = `https://${trimmed}`;
  }

  if (candidate.startsWith('-')) {
    throw new Error('输入格式无效，不能以连字符开头。');
  }

  const safeUrl = assertHttpUrl(candidate);
  const parsed = new URL(safeUrl);
  const host = parsed.hostname.toLowerCase();
  const baseHost = host.replace(/^(www|m|mobile)\./, '');
  const segments = parsed.pathname.split('/').filter(Boolean);

  // 1. X / Twitter: only concrete /i/broadcasts/<id> or /i/spaces/<id> URLs are supported by yt-dlp
  if (baseHost === 'x.com' || baseHost === 'twitter.com') {
    if (
      segments.length >= 3 &&
      segments[0].toLowerCase() === 'i' &&
      (segments[1].toLowerCase() === 'broadcasts' || segments[1].toLowerCase() === 'spaces')
    ) {
      const kind = segments[1].toLowerCase();
      const id = segments[2];
      return {
        handle: `@${id}`,
        displayName: customDisplayName?.trim() || (kind === 'spaces' ? `X Space ${id.slice(0, 8)}` : `X Broadcast ${id.slice(0, 8)}`),
        targetUrl: `https://x.com/i/${kind}/${id}`,
      };
    }
    if (segments.length === 0 || X_RESERVED_SLUGS.has(segments[0].toLowerCase()) || segments[0].toLowerCase() === 'i') {
      throw new Error('无效的 X 页面链接，请输入具体的 X 直播广播链接 (https://x.com/i/broadcasts/...) 或 Spaces 链接。');
    }
    throw new Error(
      'yt-dlp 暂不支持直接监控 X 个人主页（x.com/用户名）。请改填 X 具体广播链接 (x.com/i/broadcasts/...)，或监控 Twitch / YouTube Live / Bilibili 直播间 / Kick 频道。'
    );
  }

  // 2. Twitch channel URL -> canonical https://www.twitch.tv/<channel>
  if (baseHost === 'twitch.tv') {
    const channel = segments[0]?.replace(/^@+/, '');
    if (!channel || TWITCH_RESERVED_SLUGS.has(channel.toLowerCase())) {
      throw new Error('请输入有效的 Twitch 主播频道链接，例如 https://www.twitch.tv/shroud');
    }
    const normChannel = channel.toLowerCase();
    return {
      handle: `@${normChannel}`,
      displayName: customDisplayName?.trim() || channel,
      targetUrl: `https://www.twitch.tv/${normChannel}`,
    };
  }

  // 3. YouTube channel / live URL -> auto-append /live so yt-dlp checks active stream instead of VOD list
  if (baseHost === 'youtube.com') {
    const first = segments[0];
    if (!first) {
      throw new Error('请输入有效的 YouTube 频道或直播链接，例如 https://www.youtube.com/@MrBeast/live');
    }
    if (first.startsWith('@')) {
      const cleanHandle = first.slice(1);
      if (!cleanHandle) {
        throw new Error('请输入有效的 YouTube @频道链接。');
      }
      return {
        handle: `@${cleanHandle}`,
        displayName: customDisplayName?.trim() || cleanHandle,
        targetUrl: `https://www.youtube.com/@${cleanHandle}/live`,
      };
    }
    const lowerFirst = first.toLowerCase();
    if ((lowerFirst === 'channel' || lowerFirst === 'c' || lowerFirst === 'user') && segments[1]) {
      const slug = segments[1];
      return {
        handle: `@${slug}`,
        displayName: customDisplayName?.trim() || slug,
        targetUrl: `https://www.youtube.com/${lowerFirst}/${slug}/live`,
      };
    }
    if (lowerFirst === 'live' && segments[1]) {
      return {
        handle: `@${segments[1]}`,
        displayName: customDisplayName?.trim() || `YouTube Live ${segments[1]}`,
        targetUrl: `https://www.youtube.com/live/${segments[1]}`,
      };
    }
    if (lowerFirst === 'watch' && parsed.searchParams.get('v')) {
      const vid = parsed.searchParams.get('v')!;
      return {
        handle: `@${vid}`,
        displayName: customDisplayName?.trim() || `YouTube ${vid}`,
        targetUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`,
      };
    }
    throw new Error('请输入有效的 YouTube 频道链接（如 https://www.youtube.com/@频道名 或 /channel/UC...）。');
  }

  // 4. Bilibili Live room -> canonical https://live.bilibili.com/<roomId>
  if (host === 'live.bilibili.com') {
    const roomId =
      segments[0] && /^\d+$/.test(segments[0])
        ? segments[0]
        : segments[1] && /^\d+$/.test(segments[1])
          ? segments[1]
          : null;
    if (!roomId) {
      throw new Error('请输入包含数字房间号的 Bilibili 直播间链接，例如 https://live.bilibili.com/21452505');
    }
    return {
      handle: `@${roomId}`,
      displayName: customDisplayName?.trim() || `Bilibili 直播间 ${roomId}`,
      targetUrl: `https://live.bilibili.com/${roomId}`,
    };
  }

  // 5. Kick channel -> canonical https://kick.com/<channel>
  if (baseHost === 'kick.com') {
    const channel = segments[0]?.replace(/^@+/, '');
    if (!channel || channel.toLowerCase() === 'categories' || channel.toLowerCase() === 'browse') {
      throw new Error('请输入有效的 Kick 主播频道链接，例如 https://kick.com/xqc');
    }
    const normChannel = channel.toLowerCase();
    return {
      handle: `@${normChannel}`,
      displayName: customDisplayName?.trim() || channel,
      targetUrl: `https://kick.com/${normChannel}`,
    };
  }

  // 6. Douyin Live is currently unsupported by yt-dlp
  if (host === 'live.douyin.com') {
    throw new Error(
      'yt-dlp 暂不支持直接轮询抖音直播间 (live.douyin.com)。当前支持 Twitch、YouTube Live、Bilibili 直播间、Kick 及 X 直播广播链接。'
    );
  }

  // Generic supported live channel URL
  if (segments.length === 0) {
    throw new Error('请输入具体的主播频道或直播间链接，不能仅填写网站首页域名。');
  }
  const slug = segments[0];
  const displayName = customDisplayName?.trim() || slug.replace(/^@/, '') || parsed.hostname;
  const handle = slug.startsWith('@') ? slug : `@${slug}`;
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const normalizedUrl = `${parsed.protocol}//${parsed.host}${cleanPath}${parsed.search}`;

  return {
    handle,
    displayName,
    targetUrl: normalizedUrl,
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
  private pollPromise: Promise<void> | null = null;
  private stopped = false;
  private activeProbeControllers = new Map<string, AbortController>();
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

  private abortProbe(watcherId: string): void {
    const controller = this.activeProbeControllers.get(watcherId);
    if (controller) {
      this.activeProbeControllers.delete(watcherId);
      try {
        controller.abort();
      } catch {
        // ignore abort errors
      }
    }
  }

  private reconcileRecordingWatchers(): void {
    const activeStatuses = new Set(['queued', 'downloading', 'recording', 'finalizing']);
    const tasks = this.manager.listTasks();
    let changed = false;

    for (const w of this.watchers) {
      if (w.status !== 'recording') continue;
      let stillRecording = false;
      if (w.activeTaskId) {
        stillRecording = tasks.some((t) => t.id === w.activeTaskId && activeStatuses.has(t.status));
      } else {
        // Self-heal watchers that observed an externally started manual live recording
        const matchingTask = tasks.find(
          (t) =>
            activeStatuses.has(t.status) &&
            ((w.lastBroadcastId && t.broadcastId === w.lastBroadcastId) ||
              canonicalWatcherKey(t.url) === canonicalWatcherKey(w.targetUrl))
        );
        if (matchingTask) {
          w.activeTaskId = matchingTask.id;
          stillRecording = true;
          changed = true;
        }
      }

      if (!stillRecording) {
        w.activeTaskId = undefined;
        w.status = w.enabled ? 'idle' : 'paused';
        w.updatedAt = Date.now();
        changed = true;
      }
    }

    if (changed) {
      this.emit(false);
    }
  }

  start(): void {
    this.stopped = false;
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => {
      void this.tickDueWatchers();
    }, TICK_INTERVAL_MS);
  }

  stop(): void {
    this.stopped = true;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    for (const watcherId of Array.from(this.activeProbeControllers.keys())) {
      this.abortProbe(watcherId);
    }
  }

  addWatcher(payload: AddWatcherPayload): WatchlistItem {
    if (!payload || typeof payload !== 'object') {
      throw new Error('无效的监控参数。');
    }
    const normalized = normalizeWatcherInput(payload.input, payload.displayName);
    const targetKey = canonicalWatcherKey(normalized.targetUrl);
    const duplicate = this.watchers.find((w) => canonicalWatcherKey(w.targetUrl) === targetKey);
    if (duplicate) {
      throw new Error(`主播 ${normalized.handle} 已在监控列表中。`);
    }

    const qualityPreset: QualityPreset =
      payload.qualityPreset && VALID_PRESETS.has(payload.qualityPreset)
        ? payload.qualityPreset
        : 'best';

    const cleanOutputDir =
      typeof payload.outputDir === 'string' && !/[\x00-\x1f\x7f]/.test(payload.outputDir)
        ? payload.outputDir.trim() || undefined
        : undefined;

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
      outputDir: cleanOutputDir,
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
    if (!payload || typeof payload !== 'object') {
      throw new Error('无效的监控更新参数。');
    }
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
      if (typeof payload.outputDir === 'string' && !/[\x00-\x1f\x7f]/.test(payload.outputDir)) {
        item.outputDir = payload.outputDir.trim() || undefined;
      }
    }
    if (payload.enabled !== undefined) {
      item.enabled = Boolean(payload.enabled);
      if (!item.enabled) {
        this.abortProbe(item.id);
        if (item.status !== 'recording') {
          item.status = 'paused';
        }
      } else {
        this.errorStreaks.delete(item.id);
        if (item.status === 'paused' || item.status === 'error') {
          item.status = 'idle';
          item.lastError = undefined;
        }
      }
    }

    item.updatedAt = Date.now();
    this.emit(true);
    return { ...item };
  }

  removeWatcher(watcherId: string): void {
    this.abortProbe(watcherId);
    const before = this.watchers.length;
    this.watchers = this.watchers.filter((w) => w.id !== watcherId);
    this.errorStreaks.delete(watcherId);
    if (this.watchers.length !== before) {
      this.emit(true);
      logger.info('watchlist', `Removed watcher ${watcherId}`);
    }
  }

  handleTaskEnded(task: DownloadTask): void {
    let changed = false;
    const taskUrlKey = canonicalWatcherKey(task.url);
    for (const watcher of this.watchers) {
      const matchedById =
        (task.sourceWatcherId && watcher.id === task.sourceWatcherId && watcher.activeTaskId === task.id) ||
        watcher.activeTaskId === task.id;
      const matchedManual =
        watcher.status === 'recording' &&
        !watcher.activeTaskId &&
        ((task.broadcastId && watcher.lastBroadcastId === task.broadcastId) ||
          canonicalWatcherKey(watcher.targetUrl) === taskUrlKey);

      if (matchedById || matchedManual) {
        watcher.activeTaskId = undefined;
        watcher.status = watcher.enabled ? 'idle' : 'paused';
        watcher.updatedAt = Date.now();
        changed = true;
      }
    }
    if (changed) {
      this.emit(false);
    }
  }

  async checkWatcherNow(watcherId: string): Promise<WatchlistItem> {
    this.reconcileRecordingWatchers();
    const item = this.watchers.find((w) => w.id === watcherId);
    if (!item) {
      throw new Error('未找到对应的监控主播。');
    }
    await this.probeWatcher(item, { manual: true });
    const latest = this.watchers.find((w) => w.id === watcherId);
    return { ...(latest || item) };
  }

  async checkAllWatchers(): Promise<void> {
    if (this.pollPromise) {
      await this.pollPromise;
      return;
    }
    this.reconcileRecordingWatchers();
    this.isPolling = true;
    const run = (async () => {
      try {
        const targets = this.watchers
          .filter((w) => w.enabled && w.status !== 'recording' && w.status !== 'checking')
          .map((w) => w.id);
        for (let i = 0; i < targets.length; i += 1) {
          if (this.stopped) break;
          const fresh = this.watchers.find((w) => w.id === targets[i]);
          if (!fresh || !fresh.enabled || fresh.status === 'recording' || fresh.status === 'checking') {
            continue;
          }
          await this.probeWatcher(fresh, { manual: true });
          if (i < targets.length - 1 && !this.stopped) {
            await new Promise((r) => setTimeout(r, STAGGER_DELAY_MS));
          }
        }
      } finally {
        this.isPolling = false;
        this.pollPromise = null;
      }
    })();
    this.pollPromise = run;
    await run;
  }

  private async tickDueWatchers(): Promise<void> {
    if (this.stopped) return;
    this.reconcileRecordingWatchers();

    const settings = this.store.getSettings();
    if (!settings.watchlistEnabled || this.isPolling || this.pollPromise) return;

    const now = Date.now();
    const dueIds = this.watchers
      .filter((w) => {
        if (!w.enabled) return false;
        if (w.status === 'recording' || w.status === 'checking') return false;
        const baseMs = clampInterval(w.intervalMinutes, 5) * 60 * 1000;
        const streak = this.errorStreaks.get(w.id) || 0;
        const backoffMs =
          streak > 0 ? Math.min(MAX_BACKOFF_MS, baseMs * Math.pow(2, Math.min(streak, 3))) : baseMs;
        return !w.lastCheckedAt || now - w.lastCheckedAt >= backoffMs;
      })
      .map((w) => w.id);

    if (dueIds.length === 0) return;

    this.isPolling = true;
    const run = (async () => {
      try {
        for (let i = 0; i < dueIds.length; i += 1) {
          if (this.stopped || !this.store.getSettings().watchlistEnabled) break;
          const fresh = this.watchers.find((w) => w.id === dueIds[i]);
          if (!fresh || !fresh.enabled || fresh.status === 'recording' || fresh.status === 'checking') {
            continue;
          }
          await this.probeWatcher(fresh, { manual: false });
          if (i < dueIds.length - 1 && !this.stopped) {
            await new Promise((r) => setTimeout(r, STAGGER_DELAY_MS));
          }
        }
      } finally {
        this.isPolling = false;
        this.pollPromise = null;
      }
    })();
    this.pollPromise = run;
    await run;
  }

  private async probeWatcher(watcher: WatchlistItem, options?: { manual?: boolean }): Promise<void> {
    if (this.stopped || watcher.status === 'recording' || watcher.status === 'checking') return;
    if (this.activeProbeControllers.has(watcher.id)) return;

    const controller = new AbortController();
    this.activeProbeControllers.set(watcher.id, controller);

    const settings = this.store.getSettings();
    watcher.status = 'checking';
    watcher.updatedAt = Date.now();
    this.emit(false);

    try {
      const safeTarget = assertHttpUrl(watcher.targetUrl);
      const proxy = await resolveEffectiveProxy(settings, safeTarget);
      if (this.stopped || controller.signal.aborted) return;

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
        signal: controller.signal,
        timeoutMs: 30000,
        trackActive: false,
      });

      if (this.stopped || controller.signal.aborted) return;

      // Re-validate watcher existence & enabled state after async probe completes
      const current = this.watchers.find((w) => w.id === watcher.id);
      if (!current) return;

      this.errorStreaks.delete(current.id);
      current.lastCheckedAt = Date.now();
      current.lastError = undefined;

      const liveEntry = findLiveEntry(info);
      if (!liveEntry) {
        // Channel is offline: clear lastBroadcastId so fixed-room-ID platforms (e.g. Bilibili Live) record next stream
        current.lastBroadcastId = undefined;
        current.status = current.enabled ? 'idle' : 'paused';
        current.updatedAt = Date.now();
        this.emit(false);
        return;
      }

      const liveUrl = liveEntry.webpage_url || safeTarget;
      const broadcastId = String(liveEntry.id || liveUrl);
      if (liveEntry.thumbnail && !current.avatar) {
        current.avatar = liveEntry.thumbnail;
      }
      if (
        liveEntry.uploader &&
        (current.displayName === current.handle.replace(/^@/, '') ||
          current.displayName.startsWith('Bilibili 直播间 '))
      ) {
        current.displayName = liveEntry.uploader;
      }

      // If watcher was disabled or global watchlist turned off while probing, do NOT start auto-recording
      const latestSettings = this.store.getSettings();
      if (!options?.manual && (!current.enabled || !latestSettings.watchlistEnabled)) {
        current.status = current.enabled ? 'idle' : 'paused';
        current.updatedAt = Date.now();
        this.emit(false);
        return;
      }

      const hasActive = this.manager.hasActiveLiveByBroadcastOrUrl(broadcastId, liveUrl);
      if (current.lastBroadcastId === broadcastId || hasActive) {
        if (hasActive) {
          const activeStatuses = new Set(['queued', 'downloading', 'recording', 'finalizing']);
          const matchingTask = this.manager
            .listTasks()
            .find(
              (t) =>
                activeStatuses.has(t.status) &&
                ((broadcastId && t.broadcastId === broadcastId) ||
                  canonicalWatcherKey(t.url) === canonicalWatcherKey(liveUrl))
            );
          current.activeTaskId = matchingTask?.id;
          current.lastBroadcastId = broadcastId;
          current.status = 'recording';
        } else {
          current.status = current.enabled ? 'idle' : 'paused';
        }
        current.updatedAt = Date.now();
        this.emit(false);
        return;
      }

      const baseDir = current.outputDir?.trim() || latestSettings.downloadDir;
      const outputDir = current.subfolderByUploader
        ? path.join(baseDir, sanitizeSubfolderName(current.displayName || current.handle))
        : baseDir;

      const formatConfig = buildLiveFormatForPreset(current.qualityPreset);
      const task = await this.manager.startDownload({
        url: liveUrl,
        title: liveEntry.fulltitle || liveEntry.title || `${current.displayName} 直播录制`,
        uploader: liveEntry.uploader || current.displayName,
        thumbnail: liveEntry.thumbnail,
        isLive: true,
        liveFromStart: current.liveFromStart,
        formatId: formatConfig.formatId,
        formatLabel: formatConfig.formatLabel,
        audioOnly: formatConfig.audioOnly,
        outputDir,
        sourceWatcherId: current.id,
        broadcastId,
      });

      current.lastBroadcastId = broadcastId;
      current.lastLiveAt = Date.now();
      current.activeTaskId = task.id;
      current.recordedCount += 1;
      current.status = 'recording';
      current.updatedAt = Date.now();
      this.emit(true);

      logger.info(
        'watchlist',
        `Auto-recording started for ${current.handle}, broadcast=${broadcastId}, task=${task.id}`
      );
      this.liveTriggeredListener?.({ ...current }, task);
    } catch (err) {
      if (this.stopped || controller.signal.aborted) {
        const current = this.watchers.find((w) => w.id === watcher.id);
        if (current && current.status === 'checking') {
          current.status = current.enabled ? 'idle' : 'paused';
          current.updatedAt = Date.now();
          this.emit(false);
        }
        return;
      }

      const current = this.watchers.find((w) => w.id === watcher.id);
      if (!current) return;

      const rawMessage = err instanceof Error ? err.message : String(err);
      current.lastCheckedAt = Date.now();
      current.updatedAt = Date.now();

      if (isOfflineIndicator(rawMessage)) {
        this.errorStreaks.delete(current.id);
        current.lastBroadcastId = undefined;
        current.lastError = undefined;
        current.status = current.enabled ? 'idle' : 'paused';
      } else {
        const streak = (this.errorStreaks.get(current.id) || 0) + 1;
        this.errorStreaks.set(current.id, streak);
        current.lastError = mapYtdlpError(rawMessage);
        current.status = 'error';
        logger.warn(
          'watchlist',
          `Probe failed for ${current.handle} (streak=${streak}): ${current.lastError}`
        );
      }
      this.emit(false);
    } finally {
      if (this.activeProbeControllers.get(watcher.id) === controller) {
        this.activeProbeControllers.delete(watcher.id);
      }
    }
  }
}
