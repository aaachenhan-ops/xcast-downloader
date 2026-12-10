import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderOpen,
  Cookie,
  Globe,
  Wrench,
  ArrowClockwise,
  CheckCircle,
  WarningCircle,
  FileText,
  FilmSlate,
  Desktop,
  DownloadSimple,
  ArrowSquareOut,
  PuzzlePiece,
  Eye,
  EyeSlash,
  Copy,
  Check,
  ArrowsClockwise,
  RocketLaunch,
  CloudArrowDown,
  ShieldCheck,
  ArrowsCounterClockwise,
  BellRinging,
  Info,
  Sun,
  Moon,
  Translate,
} from '@phosphor-icons/react';
import {
  AppLanguage,
  AppSettings,
  AppUpdateState,
  AudioFormat,
  CookieMode,
  EnvironmentInfo,
  OutputContainer,
  ProxyMode,
  ThemeMode,
  YtdlpUpdateInfo,
  YtdlpUpgradeEvent,
} from '../../electron/types';
import {
  browserLabel,
  cleanIpcError,
  copyToClipboard,
  formatSpeed,
  formatTimestamp,
  getBinarySourceBadge,
  maskBridgeToken,
  renderFilenamePreview,
  sanitizeReleaseNotes,
} from '../utils/format';
import { Switch } from './Switch';
import { ToastItem } from './ToastContainer';
import { useI18n } from '../i18n';

interface SettingsViewProps {
  settings: AppSettings;
  env: EnvironmentInfo | null;
  ytdlpUpgradeEvent: YtdlpUpgradeEvent | null;
  appUpdateState: AppUpdateState | null;
  onAppUpdateStateChange: (state: AppUpdateState) => void;
  onSaveSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  onRegenerateBridgeToken: () => Promise<string>;
  onRefreshEnv: () => Promise<void>;
  onOpenLegalModal: () => void;
  onReopenOnboarding: () => void;
  onToast: (toast: Omit<ToastItem, 'id'>) => void;
}

const DEFAULT_FILENAME_TEMPLATE = '%(uploader,uploader_id|X)s - %(title).100B [%(id)s].%(ext)s';

const RATE_LIMIT_VALUES = ['', '2M', '5M', '10M'];

const DISK_THRESHOLD_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 512, label: '512 MB' },
  { value: 1024, label: '1 GB' },
  { value: 2048, label: '2 GB' },
  { value: 5120, label: '5 GB' },
  { value: 10240, label: '10 GB' },
];

export const SettingsView: React.FC<SettingsViewProps> = React.memo(({
  settings,
  env,
  ytdlpUpgradeEvent,
  appUpdateState,
  onAppUpdateStateChange,
  onSaveSettings,
  onRegenerateBridgeToken,
  onRefreshEnv,
  onOpenLegalModal,
  onReopenOnboarding,
  onToast,
}) => {
  const { lang, t } = useI18n();
  const [refreshing, setRefreshing] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [upgradingYtdlp, setUpgradingYtdlp] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<YtdlpUpdateInfo | null>(null);

  // Companion extension & notification test state
  const [showBridgeToken, setShowBridgeToken] = useState(false);
  const [copiedBridgeToken, setCopiedBridgeToken] = useState(false);
  const [regeneratingToken, setRegeneratingToken] = useState(false);
  const [testingNotify, setTestingNotify] = useState(false);

  // App auto-update state
  const [checkingAppUpdate, setCheckingAppUpdate] = useState(false);
  const [downloadingAppUpdate, setDownloadingAppUpdate] = useState(false);
  const [installingAppUpdate, setInstallingAppUpdate] = useState(false);

  // Local draft states to eliminate keystroke child-process thrashing
  const [filenameDraft, setFilenameDraft] = useState(settings.filenameTemplate);
  const [proxyDraft, setProxyDraft] = useState(settings.proxyUrl);
  const [ytdlpPathDraft, setYtdlpPathDraft] = useState(settings.customYtdlpPath);
  const [ffmpegPathDraft, setFfmpegPathDraft] = useState(settings.customFfmpegPath);
  const [updateFeedDraft, setUpdateFeedDraft] = useState(settings.updateFeedUrl || '');
  const [customRateMode, setCustomRateMode] = useState(
    Boolean(settings.rateLimit) && !RATE_LIMIT_VALUES.includes(settings.rateLimit)
  );
  const [customRateDraft, setCustomRateDraft] = useState(settings.rateLimit);

  const templateInputRef = useRef<HTMLInputElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const templateChips = useMemo<Array<{ label: string; token: string }>>(
    () => [
      { label: t('标题', 'Title'), token: '%(title).120B' },
      { label: t('主播', 'Creator'), token: '%(uploader)s' },
      { label: t('日期', 'Date'), token: '%(upload_date)s' },
      { label: t('分辨率', 'Height'), token: '%(height)sp' },
      { label: 'ID', token: '%(id)s' },
      { label: t('平台', 'Site'), token: '%(extractor)s' },
    ],
    [t]
  );

  const rateLimitPresets = useMemo<Array<{ value: string; label: string }>>(
    () => [
      { value: '', label: t('不限速', 'Unlimited') },
      { value: '2M', label: '2 MB/s' },
      { value: '5M', label: '5 MB/s' },
      { value: '10M', label: '10 MB/s' },
    ],
    [t]
  );

  const subLangChips = useMemo<Array<{ code: string; label: string }>>(
    () => [
      { code: 'zh.*', label: t('中文 (zh.*)', 'Chinese (zh.*)') },
      { code: 'en.*', label: t('英文 (en.*)', 'English (en.*)') },
      { code: 'ja.*', label: t('日文 (ja.*)', 'Japanese (ja.*)') },
    ],
    [t]
  );

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setFilenameDraft(settings.filenameTemplate);
  }, [settings.filenameTemplate]);

  useEffect(() => {
    setProxyDraft(settings.proxyUrl);
  }, [settings.proxyUrl]);

  useEffect(() => {
    setYtdlpPathDraft(settings.customYtdlpPath);
  }, [settings.customYtdlpPath]);

  useEffect(() => {
    setFfmpegPathDraft(settings.customFfmpegPath);
  }, [settings.customFfmpegPath]);

  useEffect(() => {
    setUpdateFeedDraft(settings.updateFeedUrl || '');
  }, [settings.updateFeedUrl]);

  useEffect(() => {
    const isPreset = RATE_LIMIT_VALUES.includes(settings.rateLimit);
    setCustomRateMode(Boolean(settings.rateLimit) && !isPreset);
    setCustomRateDraft(settings.rateLimit);
  }, [settings.rateLimit]);

  const templatePreview = useMemo(
    () => renderFilenamePreview(filenameDraft, lang),
    [filenameDraft, lang]
  );

  const activeSubLangs = useMemo(() => {
    return new Set(
      (settings.subLangs || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    );
  }, [settings.subLangs]);

  const persistSetting = async (
    partial: Partial<AppSettings>,
    successMsg?: string
  ): Promise<boolean> => {
    try {
      await onSaveSettings(partial);
      onToast({ tone: 'success', title: successMsg || t('设置已保存', 'Preferences saved') });
      return true;
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('保存设置失败', 'Failed to save preferences'),
        description: cleanIpcError(err, lang),
      });
      return false;
    }
  };

  const handleSaveFilenameTemplate = async (nextTemplate = filenameDraft) => {
    const trimmed = nextTemplate.trim();
    if (trimmed === settings.filenameTemplate) return;
    const check = renderFilenamePreview(trimmed, lang);
    if (check.invalidReason) {
      onToast({
        tone: 'error',
        title: t('文件名模板无效', 'Invalid filename template'),
        description: check.invalidReason,
      });
      return;
    }
    await persistSetting(
      { filenameTemplate: trimmed },
      t('文件命名模板已更新', 'Filename template updated')
    );
  };

  const handleInsertTemplateToken = (token: string) => {
    const input = templateInputRef.current;
    if (!input) {
      setFilenameDraft((prev) => `${prev}${token}`);
      return;
    }
    const start = input.selectionStart ?? filenameDraft.length;
    const end = input.selectionEnd ?? filenameDraft.length;
    const next = `${filenameDraft.slice(0, start)}${token}${filenameDraft.slice(end)}`;
    setFilenameDraft(next);
    window.requestAnimationFrame(() => {
      input.focus();
      const cursor = start + token.length;
      input.setSelectionRange(cursor, cursor);
    });
  };

  const handleResetTemplate = async () => {
    setFilenameDraft(DEFAULT_FILENAME_TEMPLATE);
    await persistSetting(
      { filenameTemplate: DEFAULT_FILENAME_TEMPLATE },
      t('已恢复默认文件命名模板', 'Restored default filename template')
    );
  };

  const handleSaveProxyDraft = async () => {
    const trimmed = proxyDraft.trim();
    if (trimmed === settings.proxyUrl) return;
    await persistSetting({ proxyUrl: trimmed }, t('自定义代理已应用', 'Custom proxy applied'));
  };

  const handleSaveBinaryDraft = async (tool: 'yt-dlp' | 'ffmpeg', value: string) => {
    const trimmed = value.trim();
    if (tool === 'yt-dlp') {
      if (trimmed === settings.customYtdlpPath) return;
      await persistSetting(
        { customYtdlpPath: trimmed },
        t('yt-dlp 路径已更新并重新检测', 'yt-dlp path updated and rechecked')
      );
    } else {
      if (trimmed === settings.customFfmpegPath) return;
      await persistSetting(
        { customFfmpegPath: trimmed },
        t('ffmpeg 路径已更新并重新检测', 'ffmpeg path updated and rechecked')
      );
    }
  };

  const handlePickBinaryFile = async (tool: 'yt-dlp' | 'ffmpeg') => {
    try {
      const picked = await window.xcast.pickBinaryFile(tool);
      if (!picked) return;
      if (tool === 'yt-dlp') {
        setYtdlpPathDraft(picked);
        await persistSetting({ customYtdlpPath: picked }, t('已更新 yt-dlp 路径', 'yt-dlp path updated'));
      } else {
        setFfmpegPathDraft(picked);
        await persistSetting({ customFfmpegPath: picked }, t('已更新 ffmpeg 路径', 'ffmpeg path updated'));
      }
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('选择可执行文件失败', 'Failed to select binary'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  const handleSaveCustomRateLimit = async () => {
    const cleaned = customRateDraft.trim().toUpperCase();
    if (cleaned && !/^\d+(\.\d+)?[KMG]?$/i.test(cleaned)) {
      onToast({
        tone: 'warning',
        title: t('限速格式无效', 'Invalid speed limit'),
        description: t(
          '请输入类似 3M、500K 或 15M 的速率值',
          'Enter a rate such as 3M, 500K, or 15M'
        ),
      });
      return;
    }
    if (cleaned === settings.rateLimit) return;
    await persistSetting(
      { rateLimit: cleaned },
      cleaned
        ? t(`已设置限速 ${cleaned}/s`, `Rate limit set to ${cleaned}/s`)
        : t('已解除限速', 'Rate limit removed')
    );
  };

  const handleToggleSubLang = async (code: string) => {
    const next = new Set(activeSubLangs);
    if (next.has(code)) {
      next.delete(code);
    } else {
      next.add(code);
    }
    const joined = Array.from(next).join(',') || 'zh.*,en.*';
    await persistSetting(
      { subLangs: joined },
      t('字幕语言偏好已更新', 'Subtitle languages updated')
    );
  };

  const handlePickDownloadDir = async () => {
    try {
      const dir = await window.xcast.pickDirectory();
      if (dir) {
        await persistSetting(
          { downloadDir: dir },
          t('默认保存目录已更新', 'Default save folder updated')
        );
      }
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('选择文件夹失败', 'Failed to select folder'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  const handlePickCookieFile = async () => {
    try {
      const file = await window.xcast.pickCookieFile();
      if (file) {
        await persistSetting(
          { cookieMode: 'file', cookieFilePath: file },
          t('已导入 cookies.txt', 'Imported cookies.txt')
        );
      }
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('选择 cookies.txt 失败', 'Failed to select cookies.txt'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  const handleRefreshEnv = async () => {
    setRefreshing(true);
    try {
      await onRefreshEnv();
      onToast({ tone: 'info', title: t('已完成运行环境重新检测', 'Environment rechecked') });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('环境检测失败', 'Environment check failed'),
        description: cleanIpcError(err, lang),
      });
    } finally {
      setRefreshing(false);
    }
  };

  const handleCheckYtdlpUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const info = await window.xcast.checkYtdlpUpdate();
      setUpdateInfo(info);
      if (info.error) {
        onToast({
          tone: 'warning',
          title: t('检查更新失败', 'Update check failed'),
          description: info.error,
        });
      } else if (info.hasUpdate) {
        onToast({
          tone: 'info',
          title: t(`发现 yt-dlp 新版本 ${info.latestVersion}`, `New yt-dlp ${info.latestVersion} available`),
          description: t(
            `当前版本 ${info.currentVersion || '未知'}，可点击一键升级`,
            `Current version ${info.currentVersion || 'unknown'}. Click Upgrade yt-dlp to install.`
          ),
        });
      } else {
        onToast({
          tone: 'success',
          title: t('yt-dlp 已是最新版本', 'yt-dlp is up to date'),
          description: info.currentVersion
            ? t(`当前版本 ${info.currentVersion}`, `Current version ${info.currentVersion}`)
            : undefined,
        });
      }
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('检查更新异常', 'Update check error'),
        description: cleanIpcError(err, lang),
      });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleUpgradeYtdlp = async () => {
    if (upgradingYtdlp) return;
    setUpgradingYtdlp(true);
    try {
      const res = await window.xcast.upgradeYtdlp();
      if (res.success) {
        await onRefreshEnv();
        setUpdateInfo((prev) =>
          prev
            ? {
                ...prev,
                currentVersion: res.version || prev.latestVersion,
                hasUpdate: false,
              }
            : null
        );
        onToast({
          tone: 'success',
          title: t('yt-dlp 升级完成', 'yt-dlp upgraded'),
          description: res.version
            ? t(`已切换至内置托管版 ${res.version}`, `Switched to managed version ${res.version}`)
            : res.message,
        });
      } else {
        onToast({
          tone: 'error',
          title: t('yt-dlp 升级未完成', 'yt-dlp upgrade incomplete'),
          description: res.message,
        });
      }
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('yt-dlp 升级失败', 'yt-dlp upgrade failed'),
        description: cleanIpcError(err, lang),
      });
    } finally {
      setUpgradingYtdlp(false);
    }
  };

  const handleOpenLogsFolder = async () => {
    try {
      await window.xcast.openLogsFolder();
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('打开日志目录失败', 'Failed to open logs folder'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  const handleSendTestNotification = async () => {
    if (testingNotify) return;
    setTestingNotify(true);
    try {
      const res = await window.xcast.sendTestNotification();
      onToast({
        tone: res.ok ? 'success' : 'warning',
        title: res.ok
          ? t('已发送桌面测试通知', 'Test notification sent')
          : t('测试通知未能发送', 'Could not send test notification'),
        description: res.message,
      });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('发送测试通知失败', 'Failed to send test notification'),
        description: cleanIpcError(err, lang),
      });
    } finally {
      setTestingNotify(false);
    }
  };

  const handleCopyBridgeToken = async () => {
    if (!settings.bridgeToken) return;
    const ok = await copyToClipboard(settings.bridgeToken);
    if (ok) {
      setCopiedBridgeToken(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedBridgeToken(false);
      }, 2200);
      onToast({
        tone: 'success',
        title: t('已复制 32 位本地配对码', 'Copied 32-char pairing token'),
      });
    } else {
      onToast({
        tone: 'error',
        title: t(
          '复制配对码失败，请点击显示后手动复制',
          'Copy failed. Reveal the token and copy manually.'
        ),
      });
    }
  };

  const handleRegenerateToken = async () => {
    if (regeneratingToken) return;
    setRegeneratingToken(true);
    try {
      await onRegenerateBridgeToken();
      onToast({
        tone: 'success',
        title: t('已重新生成 32 位配对码', 'Regenerated 32-char pairing token'),
        description: t(
          '请在浏览器伴生扩展中同步粘贴新配对码',
          'Paste the new token into the companion browser extension'
        ),
      });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('重新生成配对码失败', 'Failed to regenerate pairing token'),
        description: cleanIpcError(err, lang),
      });
    } finally {
      setRegeneratingToken(false);
    }
  };

  const handleOpenExtensionFolder = async () => {
    try {
      await window.xcast.openExtensionFolder();
      onToast({
        tone: 'info',
        title: t('已打开扩展目录', 'Opened extension folder'),
      });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('打开扩展目录失败', 'Failed to open extension folder'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  const handleSaveUpdateFeedDraft = async (): Promise<boolean> => {
    const trimmed = updateFeedDraft.trim();
    if (trimmed === (settings.updateFeedUrl || '')) return true;
    if (trimmed && !/^https?:\/\//i.test(trimmed)) {
      onToast({
        tone: 'warning',
        title: t('更新源地址格式无效', 'Invalid update feed URL'),
        description: t(
          '请输入以 http:// 或 https:// 开头的更新源 URL，或留空恢复默认',
          'Enter an http:// or https:// URL, or leave blank to use default'
        ),
      });
      return false;
    }
    return persistSetting(
      { updateFeedUrl: trimmed },
      trimmed
        ? t('自定义应用更新源已保存', 'Custom update feed saved')
        : t('已清除自定义应用更新源', 'Cleared custom update feed')
    );
  };

  const handleCheckAppUpdate = async () => {
    if (checkingAppUpdate) return;
    setCheckingAppUpdate(true);
    try {
      if (updateFeedDraft.trim() !== (settings.updateFeedUrl || '')) {
        const saved = await handleSaveUpdateFeedDraft();
        if (!saved) return;
      }
      const next = await window.xcast.checkAppUpdate();
      onAppUpdateStateChange(next);
      if (next.status === 'available') {
        const ver = next.latestVersion ? `v${next.latestVersion.replace(/^v/i, '')}` : '';
        onToast({
          tone: 'info',
          title: t(`发现 XCast 新版本 ${ver}`, `XCast ${ver} available`),
          description: t('可立即点击「下载更新」获取新版本', 'Click Download Update to fetch the release'),
        });
      } else if (next.status === 'not-available') {
        onToast({
          tone: 'success',
          title: t('XCast 已是最新版本', 'XCast is up to date'),
          description: t(`当前版本 v${next.currentVersion}`, `Current version v${next.currentVersion}`),
        });
      } else if (next.status === 'unconfigured') {
        onToast({
          tone: 'info',
          title: t('尚未配置应用发布源', 'Update feed not configured'),
          description:
            next.message ||
            t(
              '可在下方填写自定义更新源 URL 后再次检查',
              'Enter a custom update feed URL below and check again'
            ),
        });
      } else if (next.status === 'error') {
        onToast({
          tone: 'warning',
          title: t('检查应用更新失败', 'App update check failed'),
          description: next.error || next.message,
        });
      }
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('检查应用更新异常', 'App update check error'),
        description: cleanIpcError(err, lang),
      });
    } finally {
      setCheckingAppUpdate(false);
    }
  };

  const handleDownloadAppUpdate = async () => {
    if (downloadingAppUpdate) return;
    setDownloadingAppUpdate(true);
    try {
      const next = await window.xcast.downloadAppUpdate();
      onAppUpdateStateChange(next);
      if (next.status === 'error') {
        onToast({
          tone: 'error',
          title: t('下载应用更新失败', 'Failed to download app update'),
          description: next.error || next.message,
        });
      }
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('下载应用更新异常', 'App update download error'),
        description: cleanIpcError(err, lang),
      });
    } finally {
      setDownloadingAppUpdate(false);
    }
  };

  const handleInstallAppUpdate = async () => {
    if (installingAppUpdate) return;
    setInstallingAppUpdate(true);
    try {
      await window.xcast.installAppUpdate();
    } catch (err: unknown) {
      setInstallingAppUpdate(false);
      onToast({
        tone: 'error',
        title: t('启动安装失败', 'Failed to launch installer'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  const browserOptions = Array.from(
    new Set([...(env?.detectedBrowsers || []), 'chrome', 'edge', 'safari', 'firefox', 'brave'])
  );

  const showYtdlpUpdateBadge = Boolean(env?.ytdlpOutdated || updateInfo?.hasUpdate);

  const ytdlpBadge = getBinarySourceBadge(env?.ytdlpSource, 'settings', lang);
  const ffmpegBadge = getBinarySourceBadge(env?.ffmpegSource, 'settings', lang);
  const ffprobeBadge = getBinarySourceBadge(env?.ffprobeSource, 'settings', lang);
  const allBundledReady =
    env?.ytdlpSource === 'bundled' &&
    env?.ffmpegSource === 'bundled' &&
    env?.ffprobeSource === 'bundled';
  const allToolsReady = Boolean(env?.ytdlpPath && env?.ffmpegPath && env?.ffprobePath);

  const effectiveAppVersion = appUpdateState?.currentVersion || env?.appVersion || '1.0.0';
  const appUpdateStatus = appUpdateState?.status ?? 'idle';
  const cleanedReleaseNotes = useMemo(
    () => sanitizeReleaseNotes(appUpdateState?.releaseNotes),
    [appUpdateState?.releaseNotes]
  );

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Fixed 88px flush header */}
      <header className="app-drag h-[88px] shrink-0 px-7 pt-5 pb-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[18px] font-semibold tracking-tight text-[var(--text-primary)] truncate">
            {t('偏好与诊断', 'Preferences & Diagnostics')}
          </h1>
          <p className="text-[12px] text-[var(--text-muted)] mt-0.5 truncate">
            {t(
              '配置外观语言、下载并发、媒体后处理、桌面集成与底层工具链',
              'Configure appearance, language, concurrency, media processing, bridge & binaries'
            )}
          </p>
        </div>

        <div className="app-no-drag shrink-0 flex items-center gap-2">
          {env?.appVersion && (
            <span className="px-2 py-1 rounded-md bg-[var(--bg-control)] text-[11px] font-mono-tabular text-[var(--text-muted)]">
              v{env.appVersion}
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleOpenLogsFolder()}
            className="h-8 px-3.5 rounded-full bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <ArrowSquareOut size={14} />
            <span>{t('打开日志目录', 'Open Logs')}</span>
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto scrollbar-stable px-7 py-6 space-y-5">
        {/* Section 0: Native Appearance & Language */}
        <section className="mac-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--text-primary)]">
              <Sun size={17} className="text-[var(--accent)]" />
              <span>{t('外观与界面语言', 'Appearance & Language')}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Translate size={14} className="text-[var(--text-muted)]" />
              <div className="inline-flex p-0.5 rounded-full bg-[var(--bg-segmented)] border border-[var(--border-subtle)] text-[11.5px]">
                {(
                  [
                    { id: 'zh-CN', label: '简体中文' },
                    { id: 'en', label: 'English' },
                  ] as Array<{ id: AppLanguage; label: string }>
                ).map((langOpt) => {
                  const active = (settings.language || 'zh-CN') === langOpt.id;
                  return (
                    <button
                      key={langOpt.id}
                      type="button"
                      onClick={() =>
                        void persistSetting(
                          { language: langOpt.id },
                          langOpt.id === 'en'
                            ? 'Switched language to English'
                            : '已切换界面语言为简体中文'
                        )
                      }
                      className={`px-3 py-1 rounded-full font-medium transition-colors ${
                        active
                          ? 'bg-[var(--bg-segmented-active)] text-[var(--text-primary)] shadow-[var(--shadow-segmented)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {langOpt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {(
              [
                {
                  id: 'light',
                  label: t('浅色原生', 'Light'),
                  desc: t('冰雾瓷白画布与清透毛玻璃', 'Crisp porcelain canvas with frosted glass'),
                  icon: <Sun size={15} weight="fill" />,
                },
                {
                  id: 'dark',
                  label: t('深色原生', 'Dark'),
                  desc: t('冷灰石墨护眼暗夜毛玻璃', 'Cool graphite dark surfaces for low light'),
                  icon: <Moon size={15} weight="fill" />,
                },
                {
                  id: 'system',
                  label: t('跟随系统', 'System'),
                  desc: t('自动同步系统浅色与深色模式', 'Automatically match OS appearance'),
                  icon: <Desktop size={15} weight="fill" />,
                },
              ] as Array<{ id: ThemeMode; label: string; desc: string; icon: React.ReactNode }>
            ).map((opt) => {
              const active = (settings.themeMode || 'light') === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    void persistSetting(
                      { themeMode: opt.id },
                      t(`已切换为${opt.label}外观`, `Switched appearance to ${opt.label}`)
                    )
                  }
                  className={`text-left p-3.5 rounded-[14px] border transition-all active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] space-y-2.5 ${
                    active
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] shadow-xs'
                      : 'bg-[var(--bg-subtle)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {/* Miniature appearance preview swatch */}
                  <div className="h-12 rounded-[10px] overflow-hidden border border-[var(--border-default)] flex">
                    {opt.id === 'light' && (
                      <>
                        <div className="w-1/3 bg-[#EAEDF2] p-1.5 flex flex-col gap-1">
                          <div className="h-1.5 w-6 rounded-full bg-[#0071E3]" />
                          <div className="h-1 w-8 rounded-full bg-black/15" />
                        </div>
                        <div className="flex-1 bg-[#F4F6F9] p-1.5 flex flex-col justify-between">
                          <div className="h-4 rounded bg-white shadow-xs" />
                          <div className="h-2 w-10 rounded-full bg-[#0071E3] ml-auto" />
                        </div>
                      </>
                    )}
                    {opt.id === 'dark' && (
                      <>
                        <div className="w-1/3 bg-[#16181D] p-1.5 flex flex-col gap-1">
                          <div className="h-1.5 w-6 rounded-full bg-[#0A84FF]" />
                          <div className="h-1 w-8 rounded-full bg-white/15" />
                        </div>
                        <div className="flex-1 bg-[#1C1E23] p-1.5 flex flex-col justify-between">
                          <div className="h-4 rounded bg-[#252830]" />
                          <div className="h-2 w-10 rounded-full bg-[#0A84FF] ml-auto" />
                        </div>
                      </>
                    )}
                    {opt.id === 'system' && (
                      <>
                        <div className="w-1/2 bg-[#F4F6F9] p-1.5 flex flex-col justify-between">
                          <div className="h-2 w-8 rounded-full bg-[#0071E3]" />
                          <div className="h-4 rounded bg-white shadow-xs" />
                        </div>
                        <div className="w-1/2 bg-[#1C1E23] p-1.5 flex flex-col justify-between">
                          <div className="h-2 w-8 rounded-full bg-[#0A84FF]" />
                          <div className="h-4 rounded bg-[#252830]" />
                        </div>
                      </>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                        <span className={active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}>
                          {opt.icon}
                        </span>
                        <span>{opt.label}</span>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
                        {opt.desc}
                      </div>
                    </div>
                    {active && <Check size={16} weight="bold" className="text-[var(--accent)] shrink-0" />}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Section 1: Download & Output */}
        <section className="mac-card p-5 space-y-5">
          <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--text-primary)]">
            <FolderOpen size={17} className="text-[var(--accent)]" />
            <span>{t('下载与输出', 'Downloads & Output')}</span>
          </div>

          {/* Default output folder */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                {t('默认保存目录', 'Default Download Folder')}
              </div>
              <div className="text-[12px] text-[var(--text-muted)] font-mono-tabular mt-0.5 truncate select-text">
                {settings.downloadDir}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handlePickDownloadDir()}
              className="px-4 py-1.5 rounded-full bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12px] font-medium transition-colors shrink-0 whitespace-nowrap"
            >
              {t('选择文件夹', 'Choose Folder')}
            </button>
          </div>

          <div className="h-px bg-[var(--bg-control)]" />

          {/* Subfolder by platform toggle */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                {t('按平台自动建子目录归档', 'Organize Into Platform Subfolders')}
              </div>
              <div className="text-[11.5px] text-[var(--text-muted)]">
                {t(
                  '开启后自动按 X / YouTube / Instagram / Facebook / TikTok / Bilibili / 小红书 / 抖音 / Twitch 分类保存',
                  'Automatically save files into subfolders named after X, YouTube, Instagram, Facebook, TikTok, Bilibili, Xiaohongshu, Douyin, or Twitch'
                )}
              </div>
            </div>
            <Switch
              checked={settings.subfolderByPlatform}
              onChange={(val) => void persistSetting({ subfolderByPlatform: val })}
              ariaLabel={t('按平台自动建子目录归档', 'Organize into platform subfolders')}
            />
          </div>

          <div className="h-px bg-[var(--bg-control)]" />

          {/* Filename template */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  {t('文件命名模板', 'Filename Template')}
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  {t(
                    '点击下方变量芯片可在光标处插入，支持 yt-dlp 输出占位符语法',
                    'Click any token chip below to insert at the cursor. Uses yt-dlp output template syntax.'
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {filenameDraft.trim() !== settings.filenameTemplate && (
                  <button
                    type="button"
                    disabled={Boolean(templatePreview.invalidReason)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void handleSaveFilenameTemplate()}
                    className="px-2.5 py-1 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[11.5px] font-semibold disabled:opacity-40"
                  >
                    {t('应用模板', 'Apply')}
                  </button>
                )}
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handleResetTemplate()}
                  className="px-2.5 py-1 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11.5px] text-[var(--text-secondary)]"
                >
                  {t('重置默认', 'Reset Default')}
                </button>
              </div>
            </div>

            <input
              ref={templateInputRef}
              type="text"
              value={filenameDraft}
              onChange={(e) => setFilenameDraft(e.target.value)}
              onBlur={() => void handleSaveFilenameTemplate()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  void handleSaveFilenameTemplate();
                }
              }}
              placeholder={DEFAULT_FILENAME_TEMPLATE}
              className="w-full h-9 px-3 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[12.5px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
            />

            <div className="flex flex-wrap items-center gap-1.5">
              {templateChips.map((chip) => (
                <button
                  key={chip.token}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleInsertTemplateToken(chip.token)}
                  className="px-2 py-1 rounded-md bg-[var(--bg-subtle)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] hover:border-[var(--accent)] text-[11.5px] text-[var(--text-secondary)] flex items-center gap-1.5 transition-colors"
                >
                  <span>{chip.label}</span>
                  <code className="text-[10.5px] font-mono-tabular text-[var(--text-muted)]">
                    {chip.token}
                  </code>
                </button>
              ))}
            </div>

            <div
              className={`px-3 py-2 rounded-lg bg-[var(--bg-subtle)] border text-[12px] font-mono-tabular flex items-center gap-2 ${
                templatePreview.invalidReason
                  ? 'border-[var(--danger-border)] text-[var(--danger-text)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
              }`}
            >
              <span className="text-[var(--text-muted)] shrink-0">
                {t('实时预览:', 'Preview:')}
              </span>
              <span className="truncate select-text">
                {templatePreview.invalidReason || templatePreview.preview}
              </span>
            </div>
          </div>

          <div className="h-px bg-[var(--bg-control)]" />

          {/* Concurrency segmented buttons */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                {t('最大同时下载任务数 (1 至 5)', 'Max Concurrent Downloads (1 to 5)')}
              </div>
              <div className="grid grid-cols-5 gap-1.5 p-1 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                {[1, 2, 3, 4, 5].map((n) => {
                  const active = settings.maxConcurrent === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() => void persistSetting({ maxConcurrent: n })}
                      className={`h-8 rounded-md text-[12.5px] font-mono-tabular font-medium transition-colors ${
                        active
                          ? 'bg-[var(--bg-surface)] text-[var(--accent)] border border-[var(--border-default)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                      }`}
                    >
                      {n}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                {t('单任务 HLS 分片并发 (2 至 16)', 'Concurrent HLS Fragments per Task (2 to 16)')}
              </div>
              <div className="grid grid-cols-5 gap-1.5 p-1 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                {[2, 4, 8, 12, 16].map((n) => {
                  const active = settings.concurrentFragments === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() => void persistSetting({ concurrentFragments: n })}
                      className={`h-8 rounded-md text-[12.5px] font-mono-tabular font-medium transition-colors ${
                        active
                          ? 'bg-[var(--bg-surface)] text-[var(--accent)] border border-[var(--border-default)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                      }`}
                    >
                      {n}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="h-px bg-[var(--bg-control)]" />

          {/* Rate limit & Low disk protection */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                {t('单任务下载限速', 'Per-Task Speed Limit')}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                {rateLimitPresets.map((preset) => {
                  const active = !customRateMode && settings.rateLimit === preset.value;
                  return (
                    <button
                      key={preset.value || 'unlimited'}
                      type="button"
                      onClick={() => {
                        setCustomRateMode(false);
                        setCustomRateDraft(preset.value);
                        void persistSetting({ rateLimit: preset.value });
                      }}
                      className={`flex-1 min-w-[60px] h-8 px-2 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[var(--bg-surface)] text-[var(--accent)] border border-[var(--border-default)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setCustomRateMode(true)}
                  className={`flex-1 min-w-[56px] h-8 px-2 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                    customRateMode
                      ? 'bg-[var(--bg-surface)] text-[var(--accent)] border border-[var(--border-default)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                  }`}
                >
                  {t('自定义', 'Custom')}
                </button>
              </div>
              {customRateMode && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={customRateDraft}
                    onChange={(e) => setCustomRateDraft(e.target.value)}
                    onBlur={() => void handleSaveCustomRateLimit()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleSaveCustomRateLimit();
                    }}
                    placeholder={t('例如 3M 或 800K', 'e.g. 3M or 800K')}
                    className="flex-1 h-8 px-2.5 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[12px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
                  />
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void handleSaveCustomRateLimit()}
                    className="h-8 px-3 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12px] font-semibold"
                  >
                    {t('应用', 'Apply')}
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                {t('低磁盘保护阈值', 'Low Disk Space Guard')}
              </div>
              <div className="grid grid-cols-5 gap-1 p-1 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                {DISK_THRESHOLD_OPTIONS.map((opt) => {
                  const active = settings.minFreeSpaceMB === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => void persistSetting({ minFreeSpaceMB: opt.value })}
                      className={`h-8 rounded-md text-[11.5px] font-mono-tabular font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[var(--bg-surface)] text-[var(--accent)] border border-[var(--border-default)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <div className="text-[11.5px] text-[var(--text-muted)]">
                {t(
                  '低于此阈值将拦截新任务，并对录制中的直播自动安全封盘保存',
                  'Blocks new downloads below this threshold and safely finalizes active live recordings'
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: Media Post-Processing */}
        <section className="mac-card p-5 space-y-4">
          <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--text-primary)]">
            <FilmSlate size={17} className="text-[var(--accent)]" />
            <span>{t('媒体后处理', 'Media Post-Processing')}</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                {t('视频封装容器', 'Video Container')}
              </div>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                {(
                  [
                    { id: 'mp4', label: t('MP4 (通用高兼容)', 'MP4 (Compatible)') },
                    { id: 'mkv', label: t('MKV (多轨无损)', 'MKV (Lossless)') },
                  ] as Array<{ id: OutputContainer; label: string }>
                ).map((opt) => {
                  const active = settings.outputContainer === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => void persistSetting({ outputContainer: opt.id })}
                      className={`h-8 rounded-md text-[12px] font-medium transition-colors ${
                        active
                          ? 'bg-[var(--bg-surface)] text-[var(--accent)] border border-[var(--border-default)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                {t('仅音频导出格式', 'Audio-Only Format')}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                {(
                  [
                    { id: 'm4a', label: t('M4A (原生)', 'M4A') },
                    { id: 'mp3', label: t('MP3 (通用)', 'MP3') },
                    { id: 'flac', label: t('FLAC (无损)', 'FLAC') },
                    { id: 'wav', label: t('WAV (母带)', 'WAV') },
                  ] as Array<{ id: AudioFormat; label: string }>
                ).map((opt) => {
                  const active = settings.audioFormat === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => void persistSetting({ audioFormat: opt.id })}
                      className={`h-8 rounded-md text-[12px] font-medium transition-colors ${
                        active
                          ? 'bg-[var(--bg-surface)] text-[var(--accent)] border border-[var(--border-default)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  {t('优先 Apple / 剪辑兼容编码 (H.264)', 'Prefer Apple / NLE-Friendly Codec (H.264)')}
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  {t(
                    '默认优先选用 H.264 + AAC，保证 QuickTime、Final Cut 与剪映即拖即用（8K/AV1 可手动点选）',
                    'Prefer H.264 + AAC for instant QuickTime, Final Cut, and Premiere playback (8K/AV1 can still be picked manually)'
                  )}
                </div>
              </div>
              <Switch
                checked={settings.preferH264}
                onChange={(val) => void persistSetting({ preferH264: val })}
                ariaLabel={t('优先 Apple 或剪辑兼容编码 H.264', 'Prefer H.264 codec')}
              />
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  {t('内嵌视频章节标签', 'Embed Video Chapters')}
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  {t(
                    '下载 YouTube / Bilibili 视频时自动将时间点章节信息写入播放器目录索引',
                    'Write chapter markers into exported media for quick player navigation'
                  )}
                </div>
              </div>
              <Switch
                checked={settings.embedChapters}
                onChange={(val) => void persistSetting({ embedChapters: val })}
                ariaLabel={t('内嵌视频章节标签', 'Embed video chapters')}
              />
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  {t('YouTube 自动跳过 SponsorBlock 广告', 'Auto-Skip YouTube SponsorBlock Segments')}
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  {t(
                    '下载 YouTube 视频时自动剪切影片内嵌赞助口播、片头片尾与订阅提醒片段',
                    'Automatically remove sponsored segments, intros, and outros on YouTube downloads'
                  )}
                </div>
              </div>
              <Switch
                checked={settings.sponsorBlock}
                onChange={(val) => void persistSetting({ sponsorBlock: val })}
                ariaLabel={t('YouTube 自动跳过 SponsorBlock 广告', 'Auto-skip YouTube SponsorBlock')}
              />
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  {t('Bilibili 默认下载弹幕与字幕', 'Download Bilibili Danmaku & Subtitles by Default')}
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  {t(
                    '抓取 B 站视频时同步拉取 XML 弹幕文件及可用字幕轨道',
                    'Save XML danmaku and available subtitle tracks alongside Bilibili videos'
                  )}
                </div>
              </div>
              <Switch
                checked={settings.downloadDanmaku}
                onChange={(val) => void persistSetting({ downloadDanmaku: val })}
                ariaLabel={t('Bilibili 默认下载弹幕与字幕', 'Download Bilibili danmaku by default')}
              />
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  {t('内嵌视频封面图', 'Embed Cover Thumbnail')}
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  {t(
                    '在文件管理器、Infuse 或媒体库中直接显示原视频缩略图封面',
                    'Display original artwork inside Finder, Explorer, Infuse, and media players'
                  )}
                </div>
              </div>
              <Switch
                checked={settings.embedThumbnail}
                onChange={(val) => void persistSetting({ embedThumbnail: val })}
                ariaLabel={t('内嵌视频封面图', 'Embed cover thumbnail')}
              />
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  {t('写入媒体元数据', 'Embed Media Metadata')}
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  {t(
                    '将标题、主播作者与发布日期写入视频文件标签',
                    'Write title, creator, and upload date tags into exported media files'
                  )}
                </div>
              </div>
              <Switch
                checked={settings.embedMetadata}
                onChange={(val) => void persistSetting({ embedMetadata: val })}
                ariaLabel={t('写入媒体元数据', 'Embed media metadata')}
              />
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  {t('直播默认从开播处追录', 'Record Live Streams From Start by Default')}
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  {t(
                    '新建直播录制任务时默认附带 --live-from-start',
                    'Attach --live-from-start by default when starting new live recordings'
                  )}
                </div>
              </div>
              <Switch
                checked={settings.liveFromStart}
                onChange={(val) => void persistSetting({ liveFromStart: val })}
                ariaLabel={t('直播默认从开播处追录', 'Record live streams from start by default')}
              />
            </div>

            <div className="pt-3 space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">
                    {t('下载并处理字幕', 'Download Subtitles')}
                  </div>
                  <div className="text-[11.5px] text-[var(--text-muted)]">
                    {t(
                      '自动抓取所选语言字幕及自动字幕（无字幕时自动忽略不报错）',
                      'Fetch matching subtitle and auto-caption tracks (silently skipped when unavailable)'
                    )}
                  </div>
                </div>
                <Switch
                  checked={settings.downloadSubs}
                  onChange={(val) => void persistSetting({ downloadSubs: val })}
                  ariaLabel={t('下载并处理字幕', 'Download subtitles')}
                />
              </div>

              {settings.downloadSubs && (
                <div className="p-3.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] text-[var(--text-secondary)]">
                      {t('优先字幕语言', 'Preferred Subtitle Languages')}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {subLangChips.map((chip) => {
                        const active = activeSubLangs.has(chip.code);
                        return (
                          <button
                            key={chip.code}
                            type="button"
                            onClick={() => void handleToggleSubLang(chip.code)}
                            className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium border transition-colors ${
                              active
                                ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                                : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            {chip.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)]">
                    <span className="text-[12px] text-[var(--text-secondary)]">
                      {t(
                        '将字幕轨直接内嵌进成片（关闭则保留独立字幕文件）',
                        'Embed subtitle tracks into the video file (turn off to keep standalone .srt/.vtt files)'
                      )}
                    </span>
                    <Switch
                      checked={settings.embedSubs}
                      onChange={(val) => void persistSetting({ embedSubs: val })}
                      ariaLabel={t('内嵌字幕轨', 'Embed subtitle tracks')}
                      size="sm"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Section 3: Desktop Integration */}
        <section className="mac-card p-5 space-y-3">
          <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--text-primary)]">
            <Desktop size={17} className="text-[var(--accent)]" />
            <span>{t('桌面集成', 'Desktop Integration')}</span>
          </div>

          <div className="divide-y divide-[var(--border-subtle)]">
            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  {t('剪贴板自动捕获链接', 'Clipboard Auto-Capture')}
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  {t(
                    '复制受支持平台网址时在顶部浮现一键解析提示条',
                    'Show a floating inspect bar at the top when copying a supported media URL'
                  )}
                </div>
              </div>
              <Switch
                checked={settings.clipboardMonitor}
                onChange={(val) => void persistSetting({ clipboardMonitor: val })}
                ariaLabel={t('剪贴板自动捕获链接', 'Clipboard auto-capture')}
              />
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  {t('原生桌面系统通知', 'Native Desktop Notifications')}
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  {t(
                    '任务完成、失败或监控主播开播时发送系统通知，点击直达文件',
                    'Send OS alerts when downloads finish, fail, or watched channels go live'
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={testingNotify}
                  onClick={() => void handleSendTestNotification()}
                  className="h-7 px-2.5 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11.5px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  <BellRinging size={13} className="text-[var(--accent)]" />
                  <span>{testingNotify ? t('发送中...', 'Sending...') : t('发送测试通知', 'Test Alert')}</span>
                </button>
                <Switch
                  checked={settings.notificationsEnabled}
                  onChange={(val) => void persistSetting({ notificationsEnabled: val })}
                  ariaLabel={t('系统通知', 'Desktop notifications')}
                />
              </div>
            </div>

            <div className="pt-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  {t('关闭窗口时保留在菜单栏', 'Keep Running in Menu Bar / Tray on Close')}
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  {t(
                    '点击窗口关闭按钮后隐藏主界面，后台继续执行下载与开播监控',
                    'Hide the window when closed so active downloads and live monitoring continue'
                  )}
                </div>
              </div>
              <Switch
                checked={settings.closeToTray}
                onChange={(val) => void persistSetting({ closeToTray: val })}
                ariaLabel={t('关闭窗口最小化到菜单栏', 'Minimize to tray on close')}
              />
            </div>
          </div>
        </section>

        {/* Section 3.5: Browser Companion Extension */}
        <section className="mac-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--text-primary)]">
                <PuzzlePiece size={17} className="text-[var(--accent)]" />
                <span>{t('浏览器伴生扩展', 'Companion Browser Extension')}</span>
              </div>
              {env?.bridgeRunning ? (
                <span className="px-2.5 py-0.5 rounded-full bg-[var(--success-soft)] border border-[var(--success-border)] text-[var(--success-text)] text-[11px] font-mono-tabular flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)]" />
                  <span>
                    {t('运行中', 'Running')} · 127.0.0.1:{env.bridgePort || settings.bridgePort}
                  </span>
                </span>
              ) : (
                <span className="px-2.5 py-0.5 rounded-full bg-[var(--bg-control)] border border-[var(--border-default)] text-[var(--text-muted)] text-[11px] font-medium">
                  {t('未启用', 'Stopped')}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <span className="text-[12px] text-[var(--text-muted)]">
                {t('启用本地 Bridge', 'Enable Local Bridge')}
              </span>
              <Switch
                checked={settings.bridgeEnabled}
                onChange={(val) =>
                  void persistSetting(
                    { bridgeEnabled: val },
                    val
                      ? t('已开启本地扩展 Bridge 服务', 'Local Bridge enabled')
                      : t('已关闭本地扩展 Bridge 服务', 'Local Bridge disabled')
                  )
                }
                ariaLabel={t('启用浏览器伴生扩展本地 Bridge', 'Enable local extension bridge')}
              />
            </div>
          </div>

          <p className="text-[12px] text-[var(--text-muted)] leading-relaxed">
            {t(
              '仅监听本机回环地址 127.0.0.1 并校验 32 位配对码。安装伴生扩展后可在九大平台页面悬浮一键「发送到 XCast」或「极速下载」并直传当前站点登录态 Cookie，无需触发系统钥匙串密码弹窗。',
              'Listens strictly on loopback 127.0.0.1 with 32-char token auth. Send URLs and site cookies directly from 9 supported platforms with one click, avoiding OS keychain prompts.'
            )}
          </p>

          {/* 32-char secure pairing token */}
          <div className="p-3.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                  {t('32 位安全配对码', '32-Char Pairing Token')}
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  {t(
                    '默认打码隐藏，仅用于扩展与本机 XCast 的双向身份鉴权',
                    'Masked by default. Used exclusively to authenticate extension requests to local XCast.'
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowBridgeToken((v) => !v)}
                  className="h-7 px-2.5 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11.5px] text-[var(--text-primary)] flex items-center gap-1 transition-colors whitespace-nowrap"
                >
                  {showBridgeToken ? <EyeSlash size={13} /> : <Eye size={13} />}
                  <span>{showBridgeToken ? t('隐藏', 'Hide') : t('显示', 'Show')}</span>
                </button>
                <button
                  type="button"
                  disabled={!settings.bridgeToken}
                  onClick={() => void handleCopyBridgeToken()}
                  className="h-7 px-2.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[11.5px] font-semibold flex items-center gap-1 transition-colors whitespace-nowrap disabled:opacity-45"
                >
                  {copiedBridgeToken ? <Check size={13} weight="bold" /> : <Copy size={13} />}
                  <span>
                    {copiedBridgeToken ? t('已复制', 'Copied') : t('复制配对码', 'Copy Token')}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={regeneratingToken}
                  onClick={() => void handleRegenerateToken()}
                  className="h-7 px-2.5 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11.5px] text-[var(--text-secondary)] flex items-center gap-1 transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  <ArrowsClockwise size={13} className={regeneratingToken ? 'animate-spin' : ''} />
                  <span>{regeneratingToken ? t('生成中...', 'Rotating...') : t('重新生成', 'Rotate')}</span>
                </button>
              </div>
            </div>

            <div className="px-3 py-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12.5px] font-mono-tabular text-[var(--text-primary)] tracking-wide break-all select-text">
              {showBridgeToken
                ? settings.bridgeToken || t('尚未生成', 'Not generated')
                : maskBridgeToken(settings.bridgeToken, lang)}
            </div>
          </div>

          {/* Extension folder button & 3-line guide */}
          <div className="p-3.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                  {t('Chrome / Edge 本地加载指引', 'Chrome / Edge Unpacked Install Guide')}
                </div>
                {env?.extensionDir && (
                  <div
                    title={env.extensionDir}
                    className="text-[11px] text-[var(--text-muted)] font-mono-tabular truncate mt-0.5 select-text"
                  >
                    {env.extensionDir}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => void handleOpenExtensionFolder()}
                className="h-8 px-3 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12px] font-medium flex items-center gap-1.5 transition-colors shrink-0 whitespace-nowrap"
              >
                <ArrowSquareOut size={14} />
                <span>{t('打开扩展目录', 'Open Extension Folder')}</span>
              </button>
            </div>

            <ol className="space-y-1 text-[11.5px] text-[var(--text-muted)] leading-relaxed list-decimal list-inside">
              <li>
                {t('打开 ', 'Open ')}
                <code className="px-1 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-primary)] font-mono-tabular">
                  chrome://extensions
                </code>
                {t(' 或 ', ' or ')}
                <code className="px-1 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-primary)] font-mono-tabular">
                  edge://extensions
                </code>
                {t('，开启右上角「开发者模式」。', ' and enable Developer Mode.')}
              </li>
              <li>
                {t(
                  '点击「加载已解压的扩展程序」，选择打开的扩展目录。',
                  'Click "Load unpacked" and choose the opened extension folder.'
                )}
              </li>
              <li>
                {t(
                  '点击浏览器工具栏的 XCast 扩展图标，粘贴上方 32 位配对码并保存即可一键捕获。',
                  'Click the XCast icon in your browser toolbar, paste the 32-char token above, and save.'
                )}
              </li>
            </ol>
          </div>
        </section>

        {/* Section 4: Account & Cookies */}
        <section className="mac-card p-5 space-y-4">
          <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--text-primary)]">
            <Cookie size={17} className="text-[var(--accent)]" />
            <span>
              {t('账号与 Cookie（需登录或年龄限制内容）', 'Accounts & Cookies (Restricted or High-Bitrate Media)')}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {(
              [
                {
                  id: 'none',
                  title: t('不携带 Cookie', 'No Cookies'),
                  desc: t('适用于公开视频与公开直播回放', 'Best for public videos and streams'),
                },
                {
                  id: 'browser',
                  title: t('自动读取浏览器', 'Browser Profile'),
                  desc: t('从本机已登录浏览器同步身份', 'Read cookies from a local browser'),
                },
                {
                  id: 'file',
                  title: t('导入 cookies.txt', 'Import cookies.txt'),
                  desc: t('最稳定，不受钥匙串弹窗限制', 'Most reliable, avoids keychain prompts'),
                },
              ] as Array<{ id: CookieMode; title: string; desc: string }>
            ).map((opt) => {
              const active = settings.cookieMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => void persistSetting({ cookieMode: opt.id })}
                  className={`text-left p-3 rounded-lg border transition-colors ${
                    active
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text-primary)]'
                      : 'bg-[var(--bg-subtle)] border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)]'
                  }`}
                >
                  <div className="text-[13px] font-semibold">{opt.title}</div>
                  <div className="text-[11.5px] text-[var(--text-muted)] mt-1">{opt.desc}</div>
                </button>
              );
            })}
          </div>

          {settings.cookieMode === 'browser' && (
            <div className="p-3.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-[12.5px] text-[var(--text-primary)]">
                  {t('选择要读取的浏览器', 'Browser to read cookies from')}
                </span>
                <select
                  value={settings.cookieBrowser}
                  onChange={(e) => void persistSetting({ cookieBrowser: e.target.value })}
                  className="h-9 px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] text-[12.5px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] cursor-pointer"
                >
                  {browserOptions.map((b) => {
                    const installed = env?.detectedBrowsers.includes(b);
                    return (
                      <option key={b} value={b}>
                        {browserLabel(b)}
                        {installed ? t(' (已安装)', ' (Installed)') : ''}
                      </option>
                    );
                  })}
                </select>
              </div>
              <p className="text-[11.5px] text-[var(--text-muted)] leading-relaxed">
                {t(
                  '提示: 读取 Chrome 或 Edge Cookie 时系统可能会请求钥匙串/加密存储授权；读取 Safari 需在「隐私与安全性 > 完全磁盘访问权限」允许 XCast。如遇权限限制，推荐改用伴生扩展或导入 Netscape 格式 cookies.txt。',
                  'Tip: Reading Chrome or Edge cookies may trigger OS keychain prompts, and Safari requires Full Disk Access. For frictionless capture, use the companion extension or import a Netscape cookies.txt file.'
                )}
              </p>
            </div>
          )}

          {settings.cookieMode === 'file' && (
            <div className="p-3.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <FileText size={16} className="text-[var(--accent)] shrink-0" />
                <span className="text-[12px] text-[var(--text-secondary)] font-mono-tabular truncate select-text">
                  {settings.cookieFilePath ||
                    t('尚未选择 cookies.txt 文件', 'No cookies.txt file selected')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handlePickCookieFile()}
                className="px-3.5 py-1.5 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12px] font-medium shrink-0 whitespace-nowrap"
              >
                {t('选择 cookies.txt', 'Choose cookies.txt')}
              </button>
            </div>
          )}
        </section>

        {/* Section 5: Network & Proxy */}
        <section className="mac-card p-5 space-y-4">
          <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--text-primary)]">
            <Globe size={17} className="text-[var(--accent)]" />
            <span>{t('网络与代理', 'Network & Proxy')}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {(
              [
                {
                  id: 'system',
                  title: t('跟随系统代理', 'System Proxy'),
                  desc: env?.resolvedSystemProxy
                    ? t(`已检测: ${env.resolvedSystemProxy}`, `Detected: ${env.resolvedSystemProxy}`)
                    : t('当前系统未启用全局代理', 'No global system proxy active'),
                },
                {
                  id: 'custom',
                  title: t('自定义代理地址', 'Custom Proxy'),
                  desc: t('手动指定 HTTP / SOCKS5 地址', 'Specify HTTP or SOCKS5 endpoint'),
                },
                {
                  id: 'direct',
                  title: t('强制直连', 'Direct Connection'),
                  desc: t('忽略系统代理与环境变量直接连接', 'Bypass system and env proxies'),
                },
              ] as Array<{ id: ProxyMode; title: string; desc: string }>
            ).map((opt) => {
              const active = settings.proxyMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => void persistSetting({ proxyMode: opt.id })}
                  className={`text-left p-3 rounded-lg border transition-colors ${
                    active
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text-primary)]'
                      : 'bg-[var(--bg-subtle)] border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)]'
                  }`}
                >
                  <div className="text-[13px] font-semibold">{opt.title}</div>
                  <div className="text-[11.5px] text-[var(--text-muted)] mt-1 font-mono-tabular truncate">
                    {opt.desc}
                  </div>
                </button>
              );
            })}
          </div>

          {settings.proxyMode === 'custom' && (
            <div className="space-y-1.5">
              <label className="block text-[12.5px] text-[var(--text-secondary)]">
                {t('代理 URL', 'Proxy URL')}
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={proxyDraft}
                  onChange={(e) => setProxyDraft(e.target.value)}
                  onBlur={() => void handleSaveProxyDraft()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSaveProxyDraft();
                  }}
                  placeholder={t(
                    '例如 http://127.0.0.1:7897 或 socks5h://127.0.0.1:7897',
                    'e.g. http://127.0.0.1:7897 or socks5h://127.0.0.1:7897'
                  )}
                  className="flex-1 h-9 px-3 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[13px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
                />
                {proxyDraft.trim() !== settings.proxyUrl && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void handleSaveProxyDraft()}
                    className="h-9 px-3.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12.5px] font-semibold shrink-0"
                  >
                    {t('应用', 'Apply')}
                  </button>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Section 6: Environment Diagnostics & Toolchain Upgrade */}
        <section className="mac-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--text-primary)]">
                <Wrench size={17} className="text-[var(--accent)]" />
                <span>{t('运行环境诊断与解析器工具链', 'Runtime Diagnostics & Binary Toolchain')}</span>
              </div>
              {allBundledReady ? (
                <span className="px-2 py-0.5 rounded-full bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] text-[11px] font-medium">
                  {t('零依赖全内置就绪', 'All Bundled Ready')}
                </span>
              ) : allToolsReady ? (
                <span className="px-2 py-0.5 rounded-full bg-[var(--success-soft)] border border-[var(--success-border)] text-[var(--success-text)] text-[11px] font-medium">
                  {t('三项核心组件就绪', 'All Core Binaries Ready')}
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={checkingUpdate || upgradingYtdlp}
                onClick={() => void handleCheckYtdlpUpdate()}
                className="px-3 py-1.5 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-50"
              >
                <DownloadSimple size={14} />
                <span>
                  {checkingUpdate
                    ? t('检查中...', 'Checking...')
                    : t('检查 yt-dlp 更新', 'Check yt-dlp Update')}
                </span>
              </button>
              <button
                type="button"
                onClick={() => void handleRefreshEnv()}
                disabled={refreshing}
                className="px-3 py-1.5 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-secondary)] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <ArrowClockwise size={14} className={refreshing ? 'animate-spin' : ''} />
                <span>{t('重新检测', 'Recheck')}</span>
              </button>
            </div>
          </div>

          {/* yt-dlp full-width diagnostic & upgrade card */}
          <div className="p-4 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13.5px] font-semibold text-[var(--text-primary)] font-mono-tabular">
                  yt-dlp
                </span>
                <span className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${ytdlpBadge.className}`}>
                  {ytdlpBadge.label}
                </span>
                {showYtdlpUpdateBadge && (
                  <span className="px-2 py-0.5 rounded-full bg-[var(--live-soft)] border border-[var(--danger-border)] text-[11px] font-medium text-[var(--danger-text)]">
                    {updateInfo?.hasUpdate && updateInfo.latestVersion
                      ? t(`发现新版本 ${updateInfo.latestVersion}`, `New ${updateInfo.latestVersion} available`)
                      : t(
                          `已落后 ${env?.ytdlpAgeDays ?? 45}+ 天，建议升级`,
                          `${env?.ytdlpAgeDays ?? 45}+ days old, update recommended`
                        )}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                {env?.ytdlpPath ? (
                  <span className="text-[12px] text-[var(--success-text)] flex items-center gap-1 font-mono-tabular">
                    <CheckCircle size={13} weight="fill" />
                    {env.ytdlpVersion || t('已就绪', 'Ready')}
                  </span>
                ) : (
                  <span className="text-[12px] text-[var(--warning-text)] flex items-center gap-1">
                    <WarningCircle size={13} weight="fill" />
                    {t('未检测到', 'Missing')}
                  </span>
                )}

                <button
                  type="button"
                  disabled={upgradingYtdlp}
                  onClick={() => void handleUpgradeYtdlp()}
                  className={`h-7 px-3 rounded-md text-[12px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-50 ${
                    showYtdlpUpdateBadge || !env?.ytdlpPath
                      ? 'bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)]'
                      : 'bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)]'
                  }`}
                >
                  <DownloadSimple size={13} weight="bold" />
                  <span>
                    {upgradingYtdlp
                      ? t('正在升级...', 'Upgrading...')
                      : t('一键升级 yt-dlp', 'Upgrade yt-dlp')}
                  </span>
                </button>
              </div>
            </div>

            <div className="text-[11.5px] text-[var(--text-muted)] font-mono-tabular break-all select-text">
              {env?.ytdlpPath ||
                t(
                  '点击右侧「一键升级 yt-dlp」自动下载独立二进制，或在下方指定路径',
                  'Click "Upgrade yt-dlp" to download a managed binary, or pick a custom path below'
                )}
            </div>

            {/* Inline upgrade progress feedback */}
            {ytdlpUpgradeEvent &&
              (upgradingYtdlp ||
                ytdlpUpgradeEvent.stage === 'error' ||
                ytdlpUpgradeEvent.stage === 'completed') && (
                <div className="p-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-1.5 text-[11.5px]">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={
                        ytdlpUpgradeEvent.stage === 'error'
                          ? 'text-[var(--danger-text)]'
                          : ytdlpUpgradeEvent.stage === 'completed'
                            ? 'text-[var(--success-text)]'
                            : 'text-[var(--accent)]'
                      }
                    >
                      {ytdlpUpgradeEvent.message}
                    </span>
                    {ytdlpUpgradeEvent.progress !== undefined && (
                      <span className="font-mono-tabular text-[var(--text-muted)]">
                        {Math.round(ytdlpUpgradeEvent.progress)}%
                      </span>
                    )}
                  </div>
                  {upgradingYtdlp && (
                    <div className="h-1 w-full rounded-full bg-[var(--bg-control)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--accent)] transition-all duration-200"
                        style={{
                          width: `${Math.min(100, Math.max(8, ytdlpUpgradeEvent.progress ?? 15))}%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={ytdlpPathDraft}
                onChange={(e) => setYtdlpPathDraft(e.target.value)}
                onBlur={() => void handleSaveBinaryDraft('yt-dlp', ytdlpPathDraft)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSaveBinaryDraft('yt-dlp', ytdlpPathDraft);
                }}
                placeholder={t(
                  '可选: 自定义 yt-dlp 路径（留空则按 托管升级 > 内置零依赖 > 系统 优先选择）',
                  'Optional: custom yt-dlp binary path (blank uses Managed > Bundled > System)'
                )}
                className="flex-1 h-8 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[11.5px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
              />
              <button
                type="button"
                onClick={() => void handlePickBinaryFile('yt-dlp')}
                className="h-8 px-2.5 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11.5px] text-[var(--text-primary)] shrink-0 whitespace-nowrap"
              >
                {t('选择文件', 'Browse')}
              </button>
              {ytdlpPathDraft.trim() !== settings.customYtdlpPath && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handleSaveBinaryDraft('yt-dlp', ytdlpPathDraft)}
                  className="h-8 px-3 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[11.5px] font-semibold shrink-0"
                >
                  {t('应用', 'Apply')}
                </button>
              )}
            </div>
          </div>

          {/* ffmpeg & ffprobe cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-semibold text-[var(--text-primary)] font-mono-tabular">
                    ffmpeg
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium ${ffmpegBadge.className}`}
                  >
                    {ffmpegBadge.label}
                  </span>
                </div>
                {env?.ffmpegPath ? (
                  <span
                    title={env.ffmpegVersion || undefined}
                    className="text-[11.5px] text-[var(--success-text)] flex items-center gap-1 font-mono-tabular min-w-0 max-w-[190px]"
                  >
                    <CheckCircle size={13} weight="fill" className="shrink-0" />
                    <span className="truncate">{env.ffmpegVersion || t('已就绪', 'Ready')}</span>
                  </span>
                ) : (
                  <span className="text-[11.5px] text-[var(--warning-text)] flex items-center gap-1">
                    <WarningCircle size={13} weight="fill" />
                    {t('未检测到', 'Missing')}
                  </span>
                )}
              </div>
              <div className="text-[11.5px] text-[var(--text-muted)] font-mono-tabular break-all select-text">
                {env?.ffmpegPath ||
                  t(
                    '默认使用内置零依赖版本，或在下方指定自定义路径',
                    'Uses bundled binary by default, or specify a custom path below'
                  )}
              </div>
              <div className="flex items-center gap-1.5 pt-0.5">
                <input
                  type="text"
                  value={ffmpegPathDraft}
                  onChange={(e) => setFfmpegPathDraft(e.target.value)}
                  onBlur={() => void handleSaveBinaryDraft('ffmpeg', ffmpegPathDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSaveBinaryDraft('ffmpeg', ffmpegPathDraft);
                  }}
                  placeholder={t('可选: 自定义 ffmpeg 路径', 'Optional: custom ffmpeg path')}
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[11.5px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
                />
                <button
                  type="button"
                  onClick={() => void handlePickBinaryFile('ffmpeg')}
                  className="h-8 px-2.5 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11.5px] text-[var(--text-primary)] shrink-0 whitespace-nowrap"
                >
                  {t('选择', 'Browse')}
                </button>
                {ffmpegPathDraft.trim() !== settings.customFfmpegPath && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void handleSaveBinaryDraft('ffmpeg', ffmpegPathDraft)}
                    className="h-8 px-2.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[11.5px] font-semibold shrink-0"
                  >
                    {t('应用', 'Apply')}
                  </button>
                )}
              </div>
            </div>

            <div className="p-3.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-semibold text-[var(--text-primary)] font-mono-tabular">
                    ffprobe
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium ${ffprobeBadge.className}`}
                  >
                    {ffprobeBadge.label}
                  </span>
                </div>
                {env?.ffprobePath ? (
                  <span
                    title={env.ffprobeVersion || undefined}
                    className="text-[11.5px] text-[var(--success-text)] flex items-center gap-1 font-mono-tabular min-w-0 max-w-[190px]"
                  >
                    <CheckCircle size={13} weight="fill" className="shrink-0" />
                    <span className="truncate">{env.ffprobeVersion || t('已就绪', 'Ready')}</span>
                  </span>
                ) : (
                  <span className="text-[11.5px] text-[var(--warning-text)] flex items-center gap-1">
                    <WarningCircle size={13} weight="fill" />
                    {t('未检测到', 'Missing')}
                  </span>
                )}
              </div>
              <div className="text-[11.5px] text-[var(--text-muted)] font-mono-tabular break-all select-text">
                {env?.ffprobePath ||
                  t(
                    '随内置静态套件自动检测，用于媒体流信息与封装校验',
                    'Auto-detected alongside ffmpeg for stream probing and mux verification'
                  )}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] pt-1">
                {t('与 ffmpeg 套件自动关联，无需单独配置', 'Paired automatically with ffmpeg')}
              </div>
            </div>
          </div>
        </section>

        {/* Section 7: Application Auto-Update */}
        <section className="mac-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[14.5px] font-semibold text-[var(--text-primary)]">
                <RocketLaunch size={17} className="text-[var(--accent)] shrink-0" />
                <span>{t('应用本体自动更新', 'Application Updates')}</span>
                <span className="px-2 py-0.5 rounded-md bg-[var(--bg-control)] border border-[var(--border-default)] text-[11.5px] font-mono-tabular text-[var(--text-secondary)]">
                  v{effectiveAppVersion.replace(/^v/i, '')}
                </span>
              </div>
              <p className="text-[11.5px] text-[var(--text-muted)] mt-0.5">
                {t(
                  '用于升级 XCast 桌面客户端本体（独立于上方的 yt-dlp 解析引擎更新）',
                  'Updates the XCast desktop app itself (independent from yt-dlp updates above)'
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={
                  checkingAppUpdate ||
                  appUpdateStatus === 'checking' ||
                  appUpdateStatus === 'downloading'
                }
                onClick={() => void handleCheckAppUpdate()}
                className="h-8 px-3 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-50"
              >
                <ArrowClockwise
                  size={14}
                  className={
                    checkingAppUpdate || appUpdateStatus === 'checking' ? 'animate-spin' : ''
                  }
                />
                <span>
                  {checkingAppUpdate || appUpdateStatus === 'checking'
                    ? t('检查中...', 'Checking...')
                    : t('检查应用更新', 'Check for Updates')}
                </span>
              </button>

              {appUpdateStatus === 'available' && (
                <button
                  type="button"
                  disabled={downloadingAppUpdate}
                  onClick={() => void handleDownloadAppUpdate()}
                  className="h-8 px-3.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  <CloudArrowDown size={14} weight="bold" />
                  <span>
                    {downloadingAppUpdate ? t('启动下载...', 'Starting...') : t('下载更新', 'Download Update')}
                  </span>
                </button>
              )}

              {appUpdateStatus === 'downloaded' && (
                <button
                  type="button"
                  disabled={installingAppUpdate}
                  onClick={() => void handleInstallAppUpdate()}
                  className="h-8 px-3.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  <RocketLaunch size={14} weight="bold" />
                  <span>
                    {installingAppUpdate ? t('正在重启...', 'Restarting...') : t('重启并安装', 'Restart & Install')}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Update status panel */}
          <div className="p-3.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
              <div className="flex items-center gap-2 min-w-0">
                {appUpdateStatus === 'not-available' && (
                  <>
                    <CheckCircle size={15} weight="fill" className="text-[var(--success-text)] shrink-0" />
                    <span className="text-[var(--text-primary)] font-medium">
                      {t('已是最新版本', 'You are up to date')}
                    </span>
                  </>
                )}
                {appUpdateStatus === 'available' && (
                  <>
                    <CloudArrowDown size={15} weight="fill" className="text-[var(--accent)] shrink-0" />
                    <span className="text-[var(--accent)] font-medium">
                      {t('发现新版本', 'Update available')}{' '}
                      {appUpdateState?.latestVersion
                        ? `v${appUpdateState.latestVersion.replace(/^v/i, '')}`
                        : ''}
                    </span>
                  </>
                )}
                {appUpdateStatus === 'downloading' && (
                  <>
                    <CloudArrowDown size={15} weight="fill" className="text-[var(--accent)] shrink-0" />
                    <span className="text-[var(--accent)] font-medium">
                      {t('正在下载更新', 'Downloading update')}{' '}
                      {appUpdateState?.latestVersion
                        ? `v${appUpdateState.latestVersion.replace(/^v/i, '')}`
                        : ''}
                    </span>
                  </>
                )}
                {appUpdateStatus === 'downloaded' && (
                  <>
                    <CheckCircle size={15} weight="fill" className="text-[var(--success-text)] shrink-0" />
                    <span className="text-[var(--success-text)] font-medium">
                      {t(
                        `新版本 ${appUpdateState?.latestVersion ? `v${appUpdateState.latestVersion.replace(/^v/i, '')}` : ''} 已下载就绪，待重启安装`,
                        `Version ${appUpdateState?.latestVersion ? `v${appUpdateState.latestVersion.replace(/^v/i, '')}` : ''} downloaded and ready to install`
                      )}
                    </span>
                  </>
                )}
                {appUpdateStatus === 'unconfigured' && (
                  <>
                    <Info size={15} weight="fill" className="text-[var(--warning-text)] shrink-0" />
                    <span className="text-[var(--warning-text)] font-medium">
                      {t('未配置远程发布源', 'Update feed not configured')}
                    </span>
                  </>
                )}
                {appUpdateStatus === 'error' && (
                  <>
                    <WarningCircle size={15} weight="fill" className="text-[var(--danger-text)] shrink-0" />
                    <span className="text-[var(--danger-text)] font-medium">
                      {t('更新检查或下载失败', 'Update check or download failed')}
                    </span>
                  </>
                )}
                {(appUpdateStatus === 'idle' || appUpdateStatus === 'checking') && (
                  <>
                    <Info size={15} className="text-[var(--text-muted)] shrink-0" />
                    <span className="text-[var(--text-secondary)]">
                      {appUpdateStatus === 'checking'
                        ? t('正在连接发布源检查新版本...', 'Checking release feed for updates...')
                        : t(
                            '点击「检查应用更新」检测是否有可用客户端新版本',
                            'Click "Check for Updates" to check for newer XCast releases'
                          )}
                    </span>
                  </>
                )}
              </div>

              <div className="text-[11.5px] font-mono-tabular text-[var(--text-muted)] shrink-0">
                {appUpdateStatus === 'downloading' ? (
                  <span className="text-[var(--accent)]">
                    {Math.round(appUpdateState?.percent ?? 0)}%
                    {appUpdateState?.bytesPerSecond
                      ? ` · ${formatSpeed(appUpdateState.bytesPerSecond, lang)}`
                      : ''}
                  </span>
                ) : appUpdateState?.checkedAt ? (
                  <span>
                    {t('上次检查:', 'Checked:')} {formatTimestamp(appUpdateState.checkedAt, lang)}
                  </span>
                ) : null}
              </div>
            </div>

            {appUpdateStatus === 'downloading' && (
              <div className="h-1.5 w-full rounded-full bg-[var(--bg-control)] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-all duration-200"
                  style={{
                    width: `${Math.min(100, Math.max(2, appUpdateState?.percent ?? 0))}%`,
                  }}
                />
              </div>
            )}

            {(appUpdateState?.error || appUpdateState?.message) &&
              appUpdateStatus !== 'not-available' && (
                <p
                  className={`text-[11.5px] leading-relaxed break-words select-text ${
                    appUpdateStatus === 'error' ? 'text-[var(--danger-text)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {appUpdateState.error || appUpdateState.message}
                </p>
              )}

            {cleanedReleaseNotes && (
              <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
                <div className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                  {t('版本更新说明 (Release Notes)', 'Release Notes')}
                </div>
                <pre className="max-h-36 overflow-y-auto scrollbar-stable p-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11.5px] text-[var(--text-secondary)] whitespace-pre-wrap font-sans leading-relaxed select-text">
                  {cleanedReleaseNotes}
                </pre>
              </div>
            )}
          </div>

          {/* Optional custom update feed URL */}
          <div className="space-y-1.5">
            <label className="block text-[12px] text-[var(--text-secondary)]">
              {t(
                '自定义更新源 URL（可选，支持 Generic 发布目录地址）',
                'Custom Update Feed URL (optional, supports generic release directory)'
              )}
            </label>
            <div className="flex items-center gap-2">
              <input
                type="url"
                value={updateFeedDraft}
                onChange={(e) => setUpdateFeedDraft(e.target.value)}
                onBlur={() => void handleSaveUpdateFeedDraft()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSaveUpdateFeedDraft();
                }}
                placeholder={t(
                  '例如 https://releases.example.com/xcast/mac-arm64/（留空使用内置默认配置）',
                  'e.g. https://releases.example.com/xcast/ (leave blank for default feed)'
                )}
                className="flex-1 h-9 px-3 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[12.5px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
              />
              {updateFeedDraft.trim() !== (settings.updateFeedUrl || '') && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handleSaveUpdateFeedDraft()}
                  className="h-9 px-3.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12px] font-semibold shrink-0"
                >
                  {t('应用', 'Apply')}
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Bottom Compliance & Help Bar */}
        <section className="mac-card px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="text-[13px] font-medium text-[var(--text-primary)]">
              {t('隐私合规与帮助支持', 'Privacy, Compliance & Help')}
            </div>
            <div className="text-[11.5px] text-[var(--text-muted)] truncate">
              XCast v{effectiveAppVersion.replace(/^v/i, '')}
              {settings.legalAcceptedAt
                ? t(
                    ` · 已于 ${formatTimestamp(settings.legalAcceptedAt, lang)} 确认隐私与合规声明`,
                    ` · Terms accepted on ${formatTimestamp(settings.legalAcceptedAt, lang)}`
                  )
                : t(' · 100% 本地运行，零云端上传', ' · 100% local, zero cloud telemetry')}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenLegalModal}
              className="h-8 px-3 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <ShieldCheck size={14} className="text-[var(--accent)]" />
              <span>{t('查看隐私政策与合规声明', 'Privacy & Compliance')}</span>
            </button>
            <button
              type="button"
              onClick={onReopenOnboarding}
              className="h-8 px-3 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <ArrowsCounterClockwise size={14} />
              <span>{t('重新运行首次引导', 'Run Setup Guide')}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleOpenLogsFolder()}
              className="h-8 px-3 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <ArrowSquareOut size={14} />
              <span>{t('打开运行日志目录', 'Open Logs Folder')}</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
});
