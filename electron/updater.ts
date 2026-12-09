import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { app, shell } from 'electron';
import type { AppUpdater, ProgressInfo, UpdateInfo } from 'electron-updater';
import { compareDotVersions } from './env';
import { logger } from './logger';
import { AppStore } from './store';
import { AppSettings, AppUpdateState } from './types';

export const GITHUB_RELEASES_URL = 'https://github.com/aaachenhan-ops/xcast-downloader/releases/latest';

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

function hasBuiltInUpdateConfig(): boolean {
  try {
    if (!isElectronPackaged() || typeof process.resourcesPath !== 'string') return false;
    return fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'));
  } catch {
    return false;
  }
}

export function isWindowsPortableBuild(): boolean {
  return (
    process.platform === 'win32' &&
    Boolean(process.env.PORTABLE_EXECUTABLE_DIR || process.env.PORTABLE_EXECUTABLE_FILE)
  );
}

let cachedMacUnsigned: boolean | null = null;

export function isMacAdhocOrUnsignedBuild(): boolean {
  if (process.platform !== 'darwin' || !isElectronPackaged()) {
    return false;
  }
  if (cachedMacUnsigned !== null) {
    return cachedMacUnsigned;
  }
  try {
    // process.execPath is typically .../XCast.app/Contents/MacOS/XCast
    const appBundlePath = path.resolve(process.execPath, '../../..');
    const res = spawnSync('codesign', ['-dv', appBundlePath], {
      encoding: 'utf8',
      timeout: 4000,
    });
    const combined = `${res.stderr || ''}\n${res.stdout || ''}`;
    const isAdhoc =
      res.status !== 0 ||
      /Signature=adhoc/i.test(combined) ||
      /flags=0x[0-9a-f]+\(adhoc\)/i.test(combined) ||
      !/^Authority=/m.test(combined);
    cachedMacUnsigned = isAdhoc;
    return isAdhoc;
  } catch {
    cachedMacUnsigned = true;
    return true;
  }
}

function openManualReleasesPage(): void {
  try {
    if (shell && typeof shell.openExternal === 'function') {
      void shell.openExternal(GITHUB_RELEASES_URL);
    }
  } catch {
    // ignore shell errors outside Electron
  }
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
  const isWin = process.platform === 'win32';
  const manifestName = isWin ? 'latest.yml' : 'latest-mac.yml';

  if (
    lower.includes('code signature') ||
    lower.includes('not signed') ||
    lower.includes('could not get code signature') ||
    lower.includes('shipit') ||
    lower.includes('err_updater_invalid_signature')
  ) {
    return isWin
      ? `安装包代码签名校验未通过，请前往 GitHub Releases (${GITHUB_RELEASES_URL}) 手动下载最新安装包。`
      : `当前构建采用开源临时自签名（未经过 Apple 付费开发者公证），macOS 无法自动替换安装更新包；请前往 GitHub Releases (${GITHUB_RELEASES_URL}) 手动下载最新 DMG 安装。`;
  }
  if (lower.includes('app-update.yml') && lower.includes('enoent')) {
    return isWin
      ? `当前运行版本缺少自动更新清单（便携版不支持在线热更），请前往 GitHub Releases (${GITHUB_RELEASES_URL}) 手动下载最新版。`
      : '未找到内置自动更新配置 (app-update.yml)，请在下方填写自定义更新源 URL 或前往 GitHub Releases 手动更新。';
  }
  if (
    lower.includes('404') ||
    lower.includes('latest-mac.yml') ||
    lower.includes('latest.yml') ||
    lower.includes('cannot find')
  ) {
    return `更新源地址未找到有效的版本清单（${manifestName}），请检查发布的更新源 URL 或 GitHub Releases 资产是否完整。`;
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
  private beforeInstallHook: (() => Promise<void> | void) | null = null;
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
    const hasBuiltin = hasBuiltInUpdateConfig();
    this.state = {
      status: feedUrl || hasBuiltin ? 'idle' : 'unconfigured',
      currentVersion,
      feedUrl,
      message: feedUrl
        ? '已配置自定义更新源，点击「检查应用更新」获取最新版本。'
        : hasBuiltin
          ? '已使用内置 GitHub Releases 发布源，点击「检查应用更新」获取最新版本。'
          : '尚未配置自定义应用更新源 URL。打包版默认使用 GitHub Releases，或可在此填写 Generic 发布源地址。',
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

  setBeforeInstallHook(hook: () => Promise<void> | void): void {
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
      const hasBuiltin = hasBuiltInUpdateConfig();
      if (!feedUrl && !hasBuiltin) {
        return this.updateState({
          status: 'unconfigured',
          latestVersion: undefined,
          releaseNotes: undefined,
          percent: undefined,
          bytesPerSecond: undefined,
          error: undefined,
          message: '尚未配置自定义应用更新源 URL。配置 Generic 发布源后可检查并下载新版本。',
        });
      }
      // Reset stale available/downloaded/error state whenever the update feed source changes
      return this.updateState({
        status: 'idle',
        latestVersion: undefined,
        releaseNotes: undefined,
        percent: undefined,
        bytesPerSecond: undefined,
        error: undefined,
        message: feedUrl
          ? '更新源已更新，点击「检查应用更新」检测新版本。'
          : '已切换回内置 GitHub Releases 更新源，点击「检查应用更新」检测新版本。',
      });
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
          const manualOnlyHint = isWindowsPortableBuild()
            ? `发现新版本 v${info.version}（当前为 Windows 便携版，点击「下载更新」将打开 GitHub Releases 页面手动下载）。`
            : isMacAdhocOrUnsignedBuild()
              ? `发现新版本 v${info.version}（当前为 macOS 开源自签名版，点击「下载更新」将打开 GitHub Releases 页面手动下载 DMG）。`
              : `发现新版本 v${info.version}，可点击「下载更新」。`;
          this.updateState({
            status: 'available',
            latestVersion: info.version,
            releaseNotes: normalizeReleaseNotes(info.releaseNotes),
            percent: undefined,
            bytesPerSecond: undefined,
            error: undefined,
            checkedAt: Date.now(),
            message: manualOnlyHint,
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
    const hasBuiltin = hasBuiltInUpdateConfig();

    if (feedUrl) {
      const validated = validateUpdateFeedUrl(feedUrl);
      if (!validated.ok) {
        return this.updateState({
          status: 'error',
          error: validated.reason,
          message: validated.reason,
          checkedAt: Date.now(),
        });
      }
    } else if (!hasBuiltin) {
      if (!isElectronPackaged()) {
        return this.updateState({
          status: 'unconfigured',
          latestVersion: undefined,
          releaseNotes: undefined,
          percent: undefined,
          bytesPerSecond: undefined,
          error: undefined,
          checkedAt: Date.now(),
          message:
            process.platform === 'win32'
              ? '当前处于开发模式或非打包运行环境，应用本体自动更新仅在打包后的 XCast 安装版中生效。'
              : '当前处于开发模式或非打包运行环境，应用本体自动更新仅在打包后的 XCast.app 中生效。',
        });
      }
      if (isWindowsPortableBuild()) {
        return this.updateState({
          status: 'unconfigured',
          latestVersion: undefined,
          releaseNotes: undefined,
          percent: undefined,
          bytesPerSecond: undefined,
          error: undefined,
          checkedAt: Date.now(),
          message: `当前为 Windows 便携版，不含在线热更配置；请前往 GitHub Releases (${GITHUB_RELEASES_URL}) 查看并下载新版本。`,
        });
      }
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

    if (!isElectronPackaged()) {
      return this.updateState({
        status: 'unconfigured',
        error: undefined,
        checkedAt: Date.now(),
        message:
          process.platform === 'win32'
            ? '当前处于开发模式或非打包运行环境，应用本体自动更新仅在打包后的 XCast 安装版中生效。'
            : '当前处于开发模式或非打包运行环境，应用本体自动更新仅在打包后的 XCast.app 中生效。',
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

      if (feedUrl) {
        const validated = validateUpdateFeedUrl(feedUrl);
        if (!validated.ok) {
          return this.updateState({
            status: 'error',
            error: validated.reason,
            message: validated.reason,
            checkedAt: Date.now(),
          });
        }
        updater.setFeedURL({
          provider: 'generic',
          url: validated.url,
        });
      } else {
        // Clear any previously overridden Generic client so electron-updater falls back to built-in app-update.yml (GitHub Releases)
        (updater as unknown as { clientPromise?: unknown }).clientPromise = null;
      }

      const result = await updater.checkForUpdates();
      // Reconcile if autoUpdater resolved cleanly without firing an explicit terminal event
      if (this.state.status === 'checking') {
        const version = result?.updateInfo?.version;
        const current = getCurrentAppVersion();
        if (version && compareDotVersions(version, current) > 0) {
          this.updateState({
            status: 'available',
            latestVersion: version,
            releaseNotes: normalizeReleaseNotes(result?.updateInfo?.releaseNotes),
            checkedAt: Date.now(),
            message: isMacAdhocOrUnsignedBuild()
              ? `发现新版本 v${version}（当前为 macOS 开源自签名版，点击「下载更新」将前往 GitHub Releases 手动下载 DMG）。`
              : isWindowsPortableBuild()
                ? `发现新版本 v${version}（当前为 Windows 便携版，点击「下载更新」将前往 GitHub Releases 手动下载）。`
                : `发现新版本 v${version}，可点击「下载更新」。`,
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

    // Prevent wasting 200+ MB download on macOS unsigned/adhoc builds (Squirrel.Mac always rejects replacement)
    // and Windows Portable builds (lacks app-update.yml & NSIS installer).
    if (isMacAdhocOrUnsignedBuild()) {
      openManualReleasesPage();
      const msg = `当前为开源自签名版本（未经过 Apple 付费开发者公证），macOS 不支持自动替换安装；已为您打开 GitHub Releases 页面 (${GITHUB_RELEASES_URL})，请手动下载最新 DMG 覆盖安装。`;
      return this.updateState({
        status: 'available',
        error: undefined,
        percent: undefined,
        bytesPerSecond: undefined,
        message: msg,
      });
    }
    if (isWindowsPortableBuild()) {
      openManualReleasesPage();
      const msg = `当前运行的是 Windows 便携版，不支持在线覆盖安装；已为您打开 GitHub Releases 页面 (${GITHUB_RELEASES_URL})，请手动下载最新便携版或安装版。`;
      return this.updateState({
        status: 'available',
        error: undefined,
        percent: undefined,
        bytesPerSecond: undefined,
        message: msg,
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

  async installUpdate(): Promise<void> {
    if (isMacAdhocOrUnsignedBuild()) {
      openManualReleasesPage();
      throw new Error(
        `当前为开源自签名版本，macOS 无法自动替换安装；已为您打开 GitHub Releases 页面 (${GITHUB_RELEASES_URL})，请手动下载最新 DMG。`
      );
    }
    if (isWindowsPortableBuild()) {
      openManualReleasesPage();
      throw new Error(
        `Windows 便携版不支持自动覆盖安装；已为您打开 GitHub Releases 页面 (${GITHUB_RELEASES_URL})，请手动下载最新版。`
      );
    }
    if (this.state.status !== 'downloaded' || !this.updater) {
      throw new Error('更新包尚未下载完成，无法重启安装。');
    }
    logger.info('updater', `Initiating quitAndInstall for v${this.state.latestVersion || 'unknown'}`);
    try {
      await this.beforeInstallHook?.();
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
