import { app } from 'electron';
import type { AppUpdater, ProgressInfo, UpdateInfo } from 'electron-updater';
import { logger } from './logger';
import { AppStore } from './store';
import { AppSettings, AppUpdateState } from './types';

function isElectronPackaged(): boolean {
  try {
    return Boolean(app && typeof app === 'object' && app.isPackaged);
  } catch {
    return false;
  }
}

function getCurrentAppVersion(): string {
  try {
    if (app && typeof app === 'object' && typeof app.getVersion === 'function') {
      return app.getVersion();
    }
  } catch {
    // ignore outside Electron runtime
  }
  return '1.0.0';
}

function normalizeReleaseNotes(notes: UpdateInfo['releaseNotes']): string | undefined {
  if (!notes) return undefined;
  if (typeof notes === 'string') {
    const cleaned = notes
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .trim();
    return cleaned || undefined;
  }
  if (Array.isArray(notes)) {
    const joined = notes
      .map((item) => {
        const noteText = typeof item?.note === 'string' ? item.note : '';
        const cleaned = noteText
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<\/p>/gi, '\n')
          .replace(/<[^>]+>/g, '')
          .trim();
        return item?.version ? `${item.version}\n${cleaned}` : cleaned;
      })
      .filter(Boolean)
      .join('\n\n')
      .trim();
    return joined || undefined;
  }
  return undefined;
}

export function validateUpdateFeedUrl(
  rawUrl: string
): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, reason: '尚未配置应用更新源 URL。' };
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, reason: '更新源地址包含非法控制字符。' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: '更新源地址格式无效，请输入完整的 https:// 地址。' };
  }
  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    return { ok: false, reason: '出于安全策略，应用更新源仅支持 https:// 协议。' };
  }
  return { ok: true, url: trimmed.replace(/\/+$/, '') };
}

function mapUpdaterErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();

  if (
    lower.includes('code signature') ||
    lower.includes('not signed') ||
    lower.includes('could not get code signature') ||
    lower.includes('shipit')
  ) {
    return '当前本地构建采用临时自签名（未经过 Apple 付费开发者公证），macOS 无法自动替换安装更新包；请配置正式签名构建或手动安装新版本。';
  }
  if (lower.includes('404') || lower.includes('latest-mac.yml') || lower.includes('cannot find')) {
    return '更新源地址未找到有效的版本清单（latest-mac.yml），请检查发布的 Generic 更新源 URL 是否正确。';
  }
  if (
    lower.includes('enotfound') ||
    lower.includes('econnrefused') ||
    lower.includes('etimedout') ||
    lower.includes('err_internet_disconnected') ||
    lower.includes('net::')
  ) {
    return '连接应用更新源失败，请检查网络连接或代理配置后重试。';
  }
  return raw.trim() || '应用更新检查失败，请稍后重试。';
}

export class AppUpdaterManager {
  private readonly getFeedUrlFn: () => string;
  private statusListener: ((state: AppUpdateState) => void) | null = null;
  private beforeInstallHook: (() => void) | null = null;
  private updater: AppUpdater | null = null;
  private listenersBound = false;
  private state: AppUpdateState;

  constructor(storeOrFeedGetter?: AppStore | (() => string)) {
    if (typeof storeOrFeedGetter === 'function') {
      this.getFeedUrlFn = storeOrFeedGetter;
    } else if (storeOrFeedGetter) {
      this.getFeedUrlFn = () => storeOrFeedGetter.getSettings().updateFeedUrl || '';
    } else {
      this.getFeedUrlFn = () => '';
    }

    const feedUrl = this.readFeedUrl();
    const currentVersion = getCurrentAppVersion();
    this.state = {
      status: feedUrl ? 'idle' : 'unconfigured',
      currentVersion,
      feedUrl,
      message: feedUrl
        ? '已配置更新源，点击「检查应用更新」获取最新版本。'
        : '尚未配置应用更新源 URL。配置 Generic 发布源后可检查并下载新版本。',
    };
  }

  private readFeedUrl(): string {
    try {
      return (this.getFeedUrlFn() || '').trim();
    } catch {
      return '';
    }
  }

  setStatusListener(listener: (state: AppUpdateState) => void): void {
    this.statusListener = listener;
  }

  setBeforeInstallHook(hook: () => void): void {
    this.beforeInstallHook = hook;
  }

  private emitState(): void {
    const snapshot = { ...this.state };
    try {
      this.statusListener?.(snapshot);
    } catch {
      // ignore listener errors
    }
  }

  private updateState(patch: Partial<AppUpdateState>): AppUpdateState {
    this.state = {
      ...this.state,
      ...patch,
      currentVersion: getCurrentAppVersion(),
      feedUrl: this.readFeedUrl(),
    };
    this.emitState();
    return { ...this.state };
  }

  syncFeedUrl(): AppUpdateState {
    const feedUrl = this.readFeedUrl();
    if (feedUrl !== this.state.feedUrl) {
      if (!feedUrl) {
        return this.updateState({
          status: 'unconfigured',
          latestVersion: undefined,
          releaseNotes: undefined,
          percent: undefined,
          bytesPerSecond: undefined,
          error: undefined,
          message: '尚未配置应用更新源 URL。配置 Generic 发布源后可检查并下载新版本。',
        });
      }
      if (this.state.status === 'unconfigured' || this.state.status === 'error') {
        return this.updateState({
          status: 'idle',
          error: undefined,
          message: '更新源已更新，点击「检查应用更新」检测新版本。',
        });
      }
      return this.updateState({ feedUrl });
    }
    return { ...this.state };
  }

  getState(): AppUpdateState {
    return this.syncFeedUrl();
  }

  private ensureAutoUpdater(): AppUpdater | null {
    if (this.updater) return this.updater;
    if (!isElectronPackaged()) return null;

    try {
      // Lazy require prevents crash when imported in plain Node.js unit tests outside Electron
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('electron-updater') as { autoUpdater: AppUpdater };
      const instance = mod.autoUpdater;
      instance.autoDownload = false;
      instance.autoInstallOnAppQuit = false;
      instance.allowPrerelease = false;
      instance.logger = {
        info: (msg?: unknown) => logger.info('updater', String(msg ?? '')),
        warn: (msg?: unknown) => logger.warn('updater', String(msg ?? '')),
        error: (msg?: unknown) => logger.error('updater', String(msg ?? '')),
        debug: (msg?: unknown) => logger.debug('updater', String(msg ?? '')),
      };

      if (!this.listenersBound) {
        this.listenersBound = true;

        instance.on('checking-for-update', () => {
          this.updateState({
            status: 'checking',
            error: undefined,
            message: '正在连接更新源检查新版本...',
          });
        });

        instance.on('update-available', (info: UpdateInfo) => {
          this.updateState({
            status: 'available',
            latestVersion: info.version,
            releaseNotes: normalizeReleaseNotes(info.releaseNotes),
            percent: undefined,
            bytesPerSecond: undefined,
            error: undefined,
            checkedAt: Date.now(),
            message: `发现新版本 v${info.version}，可点击「下载更新」。`,
          });
        });

        instance.on('update-not-available', (info: UpdateInfo) => {
          this.updateState({
            status: 'not-available',
            latestVersion: info?.version || getCurrentAppVersion(),
            releaseNotes: normalizeReleaseNotes(info?.releaseNotes),
            percent: undefined,
            bytesPerSecond: undefined,
            error: undefined,
            checkedAt: Date.now(),
            message: `当前已是最新版本 (v${getCurrentAppVersion()})。`,
          });
        });

        instance.on('download-progress', (progress: ProgressInfo) => {
          const pct = Number.isFinite(progress.percent)
            ? Math.min(100, Math.max(0, Math.round(progress.percent * 10) / 10))
            : 0;
          this.updateState({
            status: 'downloading',
            percent: pct,
            bytesPerSecond: Number.isFinite(progress.bytesPerSecond)
              ? Math.round(progress.bytesPerSecond)
              : undefined,
            error: undefined,
            message: `正在下载更新包 (${pct.toFixed(0)}%)...`,
          });
        });

        instance.on('update-downloaded', (info: UpdateInfo) => {
          this.updateState({
            status: 'downloaded',
            latestVersion: info?.version || this.state.latestVersion,
            releaseNotes: normalizeReleaseNotes(info?.releaseNotes) ?? this.state.releaseNotes,
            percent: 100,
            bytesPerSecond: undefined,
            error: undefined,
            message: `新版本 v${info?.version || this.state.latestVersion || ''} 已下载就绪，点击「重启并安装」完成升级。`,
          });
        });

        instance.on('error', (err: Error) => {
          const friendly = mapUpdaterErrorMessage(err);
          logger.warn('updater', `autoUpdater error event: ${err?.message || err}`);
          this.updateState({
            status: 'error',
            error: friendly,
            message: friendly,
            percent: undefined,
            bytesPerSecond: undefined,
            checkedAt: Date.now(),
          });
        });
      }

      this.updater = instance;
      return instance;
    } catch (err) {
      logger.warn('updater', 'Failed to initialize electron-updater', err);
      return null;
    }
  }

  async checkForUpdates(): Promise<AppUpdateState> {
    const feedUrl = this.readFeedUrl();
    if (!feedUrl) {
      return this.updateState({
        status: 'unconfigured',
        latestVersion: undefined,
        releaseNotes: undefined,
        percent: undefined,
        bytesPerSecond: undefined,
        error: undefined,
        checkedAt: Date.now(),
        message: '尚未配置应用更新源 URL。填写发布源地址后可检查应用更新（yt-dlp 解析器可独立一键热升级）。',
      });
    }

    const validated = validateUpdateFeedUrl(feedUrl);
    if (!validated.ok) {
      return this.updateState({
        status: 'error',
        error: validated.reason,
        message: validated.reason,
        checkedAt: Date.now(),
      });
    }

    if (!isElectronPackaged()) {
      return this.updateState({
        status: 'unconfigured',
        error: undefined,
        checkedAt: Date.now(),
        message: '当前处于开发模式或非打包运行环境，应用本体自动更新仅在打包后的 XCast.app 中生效。',
      });
    }

    const updater = this.ensureAutoUpdater();
    if (!updater) {
      return this.updateState({
        status: 'error',
        error: '自动更新组件初始化失败，请稍后重试。',
        message: '自动更新组件初始化失败，请稍后重试。',
        checkedAt: Date.now(),
      });
    }

    try {
      this.updateState({
        status: 'checking',
        error: undefined,
        percent: undefined,
        bytesPerSecond: undefined,
        message: '正在连接更新源检查新版本...',
      });

      updater.setFeedURL({
        provider: 'generic',
        url: validated.url,
      });

      const result = await updater.checkForUpdates();
      // Reconcile if autoUpdater resolved cleanly without firing an explicit terminal event
      if (this.state.status === 'checking') {
        const version = result?.updateInfo?.version;
        const current = getCurrentAppVersion();
        if (version && version !== current) {
          this.updateState({
            status: 'available',
            latestVersion: version,
            releaseNotes: normalizeReleaseNotes(result?.updateInfo?.releaseNotes),
            checkedAt: Date.now(),
            message: `发现新版本 v${version}，可点击「下载更新」。`,
          });
        } else {
          this.updateState({
            status: 'not-available',
            latestVersion: version || current,
            checkedAt: Date.now(),
            message: `当前已是最新版本 (v${current})。`,
          });
        }
      }
      return { ...this.state };
    } catch (err) {
      const friendly = mapUpdaterErrorMessage(err);
      logger.warn('updater', 'checkForUpdates failed', err);
      return this.updateState({
        status: 'error',
        error: friendly,
        message: friendly,
        checkedAt: Date.now(),
      });
    }
  }

  async downloadUpdate(): Promise<AppUpdateState> {
    if (this.state.status === 'downloaded') {
      return { ...this.state };
    }
    if (!isElectronPackaged()) {
      return this.updateState({
        status: 'unconfigured',
        message: '当前处于非打包运行环境，无法下载应用更新包。',
      });
    }
    const updater = this.ensureAutoUpdater();
    if (!updater) {
      return this.updateState({
        status: 'error',
        error: '自动更新组件未就绪，请先检查更新。',
        message: '自动更新组件未就绪，请先检查更新。',
      });
    }
    if (this.state.status !== 'available') {
      return this.updateState({
        status: 'error',
        error: '当前没有可下载的新版本，请先点击「检查应用更新」。',
        message: '当前没有可下载的新版本，请先点击「检查应用更新」。',
      });
    }

    try {
      this.updateState({
        status: 'downloading',
        percent: 0,
        error: undefined,
        message: '正在下载应用更新包...',
      });
      await updater.downloadUpdate();
      return { ...this.state };
    } catch (err) {
      const friendly = mapUpdaterErrorMessage(err);
      logger.warn('updater', 'downloadUpdate failed', err);
      return this.updateState({
        status: 'error',
        error: friendly,
        message: friendly,
        percent: undefined,
        bytesPerSecond: undefined,
      });
    }
  }

  installUpdate(): void {
    if (this.state.status !== 'downloaded' || !this.updater) {
      throw new Error('更新包尚未下载完成，无法重启安装。');
    }
    logger.info('updater', `Initiating quitAndInstall for v${this.state.latestVersion || 'unknown'}`);
    try {
      this.beforeInstallHook?.();
    } catch (err) {
      logger.warn('updater', 'beforeInstallHook failed', err);
    }
    this.updater.quitAndInstall(false, true);
  }
}

export async function checkAppUpdate(settings?: Partial<AppSettings>): Promise<AppUpdateState> {
  const manager = new AppUpdaterManager(() => settings?.updateFeedUrl || '');
  return manager.checkForUpdates();
}
