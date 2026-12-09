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

const DEFAULT_FILENAME_TEMPLATE = '%(title).120B [%(id)s].%(ext)s';

const TEMPLATE_CHIPS: Array<{ label: string; token: string }> = [
  { label: '标题', token: '%(title).120B' },
  { label: '主播', token: '%(uploader)s' },
  { label: '日期', token: '%(upload_date)s' },
  { label: '分辨率', token: '%(height)sp' },
  { label: 'ID', token: '%(id)s' },
  { label: '平台', token: '%(extractor)s' },
];

const RATE_LIMIT_PRESETS: Array<{ value: string; label: string }> = [
  { value: '', label: '不限速' },
  { value: '2M', label: '2 MB/s' },
  { value: '5M', label: '5 MB/s' },
  { value: '10M', label: '10 MB/s' },
];

const DISK_THRESHOLD_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 512, label: '512 MB' },
  { value: 1024, label: '1 GB' },
  { value: 2048, label: '2 GB' },
  { value: 5120, label: '5 GB' },
  { value: 10240, label: '10 GB' },
];

const SUB_LANG_CHIPS: Array<{ code: string; label: string }> = [
  { code: 'zh.*', label: '中文 (zh.*)' },
  { code: 'en.*', label: '英文 (en.*)' },
  { code: 'ja.*', label: '日文 (ja.*)' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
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
    Boolean(settings.rateLimit) && !RATE_LIMIT_PRESETS.some((p) => p.value === settings.rateLimit)
  );
  const [customRateDraft, setCustomRateDraft] = useState(settings.rateLimit);

  const templateInputRef = useRef<HTMLInputElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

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
    const isPreset = RATE_LIMIT_PRESETS.some((p) => p.value === settings.rateLimit);
    setCustomRateMode(Boolean(settings.rateLimit) && !isPreset);
    setCustomRateDraft(settings.rateLimit);
  }, [settings.rateLimit]);

  const { t } = useI18n();
  const templatePreview = useMemo(() => renderFilenamePreview(filenameDraft), [filenameDraft]);

  const activeSubLangs = useMemo(() => {
    return new Set(
      (settings.subLangs || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    );
  }, [settings.subLangs]);

  const persistSetting = async (partial: Partial<AppSettings>, successMsg = '设置已保存') => {
    try {
      await onSaveSettings(partial);
      onToast({ tone: 'success', title: successMsg });
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '保存设置失败', description: cleanIpcError(err) });
    }
  };

  const handleSaveFilenameTemplate = async (nextTemplate = filenameDraft) => {
    const trimmed = nextTemplate.trim();
    if (trimmed === settings.filenameTemplate) return;
    const check = renderFilenamePreview(trimmed);
    if (check.invalidReason) {
      onToast({ tone: 'error', title: '文件名模板无效', description: check.invalidReason });
      return;
    }
    await persistSetting({ filenameTemplate: trimmed }, '文件命名模板已更新');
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
    await persistSetting({ filenameTemplate: DEFAULT_FILENAME_TEMPLATE }, '已恢复默认文件命名模板');
  };

  const handleSaveProxyDraft = async () => {
    const trimmed = proxyDraft.trim();
    if (trimmed === settings.proxyUrl) return;
    await persistSetting({ proxyUrl: trimmed }, '自定义代理已应用');
  };

  const handleSaveBinaryDraft = async (tool: 'yt-dlp' | 'ffmpeg', value: string) => {
    const trimmed = value.trim();
    if (tool === 'yt-dlp') {
      if (trimmed === settings.customYtdlpPath) return;
      await persistSetting({ customYtdlpPath: trimmed }, 'yt-dlp 路径已更新并重新检测');
    } else {
      if (trimmed === settings.customFfmpegPath) return;
      await persistSetting({ customFfmpegPath: trimmed }, 'ffmpeg 路径已更新并重新检测');
    }
  };

  const handlePickBinaryFile = async (tool: 'yt-dlp' | 'ffmpeg') => {
    try {
      const picked = await window.xcast.pickBinaryFile(tool);
      if (!picked) return;
      if (tool === 'yt-dlp') {
        setYtdlpPathDraft(picked);
        await persistSetting({ customYtdlpPath: picked }, '已更新 yt-dlp 路径');
      } else {
        setFfmpegPathDraft(picked);
        await persistSetting({ customFfmpegPath: picked }, '已更新 ffmpeg 路径');
      }
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '选择可执行文件失败', description: cleanIpcError(err) });
    }
  };

  const handleSaveCustomRateLimit = async () => {
    const cleaned = customRateDraft.trim().toUpperCase();
    if (cleaned && !/^\d+(\.\d+)?[KMG]?$/i.test(cleaned)) {
      onToast({
        tone: 'warning',
        title: '限速格式无效',
        description: '请输入类似 3M、500K 或 15M 的速率值',
      });
      return;
    }
    if (cleaned === settings.rateLimit) return;
    await persistSetting({ rateLimit: cleaned }, cleaned ? `已设置限速 ${cleaned}/s` : '已解除限速');
  };

  const handleToggleSubLang = async (code: string) => {
    const next = new Set(activeSubLangs);
    if (next.has(code)) {
      next.delete(code);
    } else {
      next.add(code);
    }
    const joined = Array.from(next).join(',') || 'zh.*,en.*';
    await persistSetting({ subLangs: joined }, '字幕语言偏好已更新');
  };

  const handlePickDownloadDir = async () => {
    const dir = await window.xcast.pickDirectory();
    if (dir) {
      await persistSetting({ downloadDir: dir }, '默认保存目录已更新');
    }
  };

  const handlePickCookieFile = async () => {
    const file = await window.xcast.pickCookieFile();
    if (file) {
      await persistSetting({ cookieMode: 'file', cookieFilePath: file }, '已导入 cookies.txt');
    }
  };

  const handleRefreshEnv = async () => {
    setRefreshing(true);
    try {
      await onRefreshEnv();
      onToast({ tone: 'info', title: '已完成运行环境重新检测' });
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '环境检测失败', description: cleanIpcError(err) });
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
        onToast({ tone: 'warning', title: '检查更新失败', description: info.error });
      } else if (info.hasUpdate) {
        onToast({
          tone: 'info',
          title: `发现 yt-dlp 新版本 ${info.latestVersion}`,
          description: `当前版本 ${info.currentVersion || '未知'}，可点击一键升级`,
        });
      } else {
        onToast({
          tone: 'success',
          title: 'yt-dlp 已是最新版本',
          description: info.currentVersion ? `当前版本 ${info.currentVersion}` : undefined,
        });
      }
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '检查更新异常', description: cleanIpcError(err) });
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
          title: 'yt-dlp 升级完成',
          description: res.version ? `已切换至内置托管版 ${res.version}` : res.message,
        });
      } else {
        onToast({
          tone: 'error',
          title: 'yt-dlp 升级未完成',
          description: res.message,
        });
      }
    } catch (err: unknown) {
      onToast({ tone: 'error', title: 'yt-dlp 升级失败', description: cleanIpcError(err) });
    } finally {
      setUpgradingYtdlp(false);
    }
  };

  const handleOpenLogsFolder = async () => {
    try {
      await window.xcast.openLogsFolder();
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '打开日志目录失败', description: cleanIpcError(err) });
    }
  };

  const handleSendTestNotification = async () => {
    if (testingNotify) return;
    setTestingNotify(true);
    try {
      const res = await window.xcast.sendTestNotification();
      onToast({
        tone: res.ok ? 'success' : 'warning',
        title: res.ok ? '已发送 macOS 测试通知' : '测试通知未能发送',
        description: res.message,
      });
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '发送测试通知失败', description: cleanIpcError(err) });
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
      onToast({ tone: 'success', title: '已复制 32 位本地配对码' });
    } else {
      onToast({ tone: 'error', title: '复制配对码失败，请点击显示后手动复制' });
    }
  };

  const handleRegenerateToken = async () => {
    if (regeneratingToken) return;
    setRegeneratingToken(true);
    try {
      await onRegenerateBridgeToken();
      onToast({
        tone: 'success',
        title: '已重新生成 32 位配对码',
        description: '请在浏览器伴生扩展中同步粘贴新配对码',
      });
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '重新生成配对码失败', description: cleanIpcError(err) });
    } finally {
      setRegeneratingToken(false);
    }
  };

  const handleOpenExtensionFolder = async () => {
    try {
      await window.xcast.openExtensionFolder();
      onToast({ tone: 'info', title: '已在访达中打开扩展目录' });
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '打开扩展目录失败', description: cleanIpcError(err) });
    }
  };

  const handleSaveUpdateFeedDraft = async () => {
    const trimmed = updateFeedDraft.trim();
    if (trimmed === (settings.updateFeedUrl || '')) return;
    if (trimmed && !/^https?:\/\//i.test(trimmed)) {
      onToast({
        tone: 'warning',
        title: '更新源地址格式无效',
        description: '请输入以 http:// 或 https:// 开头的更新源 URL，或留空恢复默认',
      });
      return;
    }
    await persistSetting(
      { updateFeedUrl: trimmed },
      trimmed ? '自定义应用更新源已保存' : '已清除自定义应用更新源'
    );
  };

  const handleCheckAppUpdate = async () => {
    if (checkingAppUpdate) return;
    setCheckingAppUpdate(true);
    try {
      if (updateFeedDraft.trim() !== (settings.updateFeedUrl || '')) {
        await handleSaveUpdateFeedDraft();
      }
      const next = await window.xcast.checkAppUpdate();
      onAppUpdateStateChange(next);
      if (next.status === 'available') {
        onToast({
          tone: 'info',
          title: `发现 XCast 新版本 ${next.latestVersion ? `v${next.latestVersion.replace(/^v/i, '')}` : ''}`,
          description: '可立即点击「下载更新」获取新版本',
        });
      } else if (next.status === 'not-available') {
        onToast({
          tone: 'success',
          title: 'XCast 已是最新版本',
          description: `当前版本 v${next.currentVersion}`,
        });
      } else if (next.status === 'unconfigured') {
        onToast({
          tone: 'info',
          title: '尚未配置应用发布源',
          description: next.message || '可在下方填写自定义更新源 URL 后再次检查',
        });
      } else if (next.status === 'error') {
        onToast({
          tone: 'warning',
          title: '检查应用更新失败',
          description: next.error || next.message,
        });
      }
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '检查应用更新异常', description: cleanIpcError(err) });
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
          title: '下载应用更新失败',
          description: next.error || next.message,
        });
      }
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '下载应用更新异常', description: cleanIpcError(err) });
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
      onToast({ tone: 'error', title: '启动安装失败', description: cleanIpcError(err) });
    }
  };

  const browserOptions = Array.from(
    new Set([...(env?.detectedBrowsers || []), 'chrome', 'edge', 'safari', 'firefox', 'brave'])
  );

  const showYtdlpUpdateBadge = Boolean(env?.ytdlpOutdated || updateInfo?.hasUpdate);

  const ytdlpBadge = getBinarySourceBadge(env?.ytdlpSource, 'settings');
  const ffmpegBadge = getBinarySourceBadge(env?.ffmpegSource, 'settings');
  const ffprobeBadge = getBinarySourceBadge(env?.ffprobeSource, 'settings');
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
            <span>打开日志目录</span>
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto scrollbar-stable px-7 py-6 space-y-5">
        {/* Section 0: Native macOS Appearance & Language */}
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
                          langOpt.id === 'en' ? 'Switched language to English' : '已切换界面语言为简体中文'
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
                  label: '浅色原生',
                  desc: '冰雾瓷白画布与清透毛玻璃',
                  icon: <Sun size={15} weight="fill" />,
                },
                {
                  id: 'dark',
                  label: '深色原生',
                  desc: '冷灰石墨护眼暗夜毛玻璃',
                  icon: <Moon size={15} weight="fill" />,
                },
                {
                  id: 'system',
                  label: '跟随系统',
                  desc: '自动同步 macOS 浅色与深色模式',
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
                    void persistSetting({ themeMode: opt.id }, `已切换为${opt.label}外观`)
                  }
                  className={`text-left p-3.5 rounded-[14px] border transition-all active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] space-y-2.5 ${
                    active
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] shadow-xs'
                      : 'bg-[var(--bg-subtle)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {/* Miniature macOS appearance preview swatch */}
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
            <span>下载与输出</span>
          </div>

          {/* Default output folder */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">默认保存目录</div>
              <div className="text-[12px] text-[var(--text-muted)] font-mono-tabular mt-0.5 truncate select-text">
                {settings.downloadDir}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handlePickDownloadDir()}
              className="px-4 py-1.5 rounded-full bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12px] font-medium transition-colors shrink-0 whitespace-nowrap"
            >
              选择文件夹
            </button>
          </div>

          <div className="h-px bg-[var(--bg-control)]" />

          {/* Subfolder by platform toggle */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-medium text-[var(--text-primary)]">按平台自动建子目录归档</div>
              <div className="text-[11.5px] text-[var(--text-muted)]">
                开启后自动按 X / YouTube / Instagram / Facebook / TikTok / Bilibili 分类保存成片
              </div>
            </div>
            <Switch
              checked={settings.subfolderByPlatform}
              onChange={(val) => void persistSetting({ subfolderByPlatform: val })}
              ariaLabel="按平台自动建子目录归档"
            />
          </div>

          <div className="h-px bg-[var(--bg-control)]" />

          {/* Filename template */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">文件命名模板</div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  点击下方变量芯片可在光标处插入，支持 yt-dlp 输出占位符语法
                </div>
              </div>
              <div className="flex items-center gap-2">
                {filenameDraft.trim() !== settings.filenameTemplate && (
                  <button
                    type="button"
                    disabled={Boolean(templatePreview.invalidReason)}
                    onClick={() => void handleSaveFilenameTemplate()}
                    className="px-2.5 py-1 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[11.5px] font-semibold disabled:opacity-40"
                  >
                    应用模板
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleResetTemplate()}
                  className="px-2.5 py-1 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11.5px] text-[var(--text-secondary)]"
                >
                  重置默认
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
              placeholder="%(title).120B [%(id)s].%(ext)s"
              className="w-full h-9 px-3 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[12.5px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
            />

            <div className="flex flex-wrap items-center gap-1.5">
              {TEMPLATE_CHIPS.map((chip) => (
                <button
                  key={chip.token}
                  type="button"
                  onClick={() => handleInsertTemplateToken(chip.token)}
                  className="px-2 py-1 rounded-md bg-[var(--bg-subtle)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] hover:border-[var(--accent)] text-[11.5px] text-[var(--text-secondary)] flex items-center gap-1.5 transition-colors"
                >
                  <span>{chip.label}</span>
                  <code className="text-[10.5px] font-mono-tabular text-[var(--text-muted)]">{chip.token}</code>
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
              <span className="text-[var(--text-muted)] shrink-0">实时预览:</span>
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
                最大同时下载任务数 (1 至 5)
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
                单任务 HLS 分片并发 (2 至 16)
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
              <div className="text-[13px] font-medium text-[var(--text-primary)]">单任务下载限速</div>
              <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                {RATE_LIMIT_PRESETS.map((preset) => {
                  const active = !customRateMode && settings.rateLimit === preset.value;
                  return (
                    <button
                      key={preset.label}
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
                  自定义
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
                    placeholder="例如 3M 或 800K"
                    className="flex-1 h-8 px-2.5 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[12px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveCustomRateLimit()}
                    className="h-8 px-3 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12px] font-semibold"
                  >
                    应用
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">低磁盘保护阈值</div>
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
                低于此阈值将拦截新任务，并对录制中的直播自动安全封盘保存
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: Media Post-Processing */}
        <section className="mac-card p-5 space-y-4">
          <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--text-primary)]">
            <FilmSlate size={17} className="text-[var(--accent)]" />
            <span>媒体后处理</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">视频封装容器</div>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                {(
                  [
                    { id: 'mp4', label: 'MP4 (通用高兼容)' },
                    { id: 'mkv', label: 'MKV (多轨无损)' },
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
              <div className="text-[13px] font-medium text-[var(--text-primary)]">仅音频导出格式</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                {(
                  [
                    { id: 'm4a', label: 'M4A (原生)' },
                    { id: 'mp3', label: 'MP3 (通用)' },
                    { id: 'flac', label: 'FLAC (无损)' },
                    { id: 'wav', label: 'WAV (母带)' },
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
                  优先 Apple / 剪辑兼容编码 (H.264)
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  默认优先选用 H.264 + AAC，保证 QuickTime、Final Cut 与剪映即拖即用（8K/AV1 需手动点选）
                </div>
              </div>
              <Switch
                checked={settings.preferH264}
                onChange={(val) => void persistSetting({ preferH264: val })}
                ariaLabel="优先 Apple 或剪辑兼容编码 H.264"
              />
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">内嵌视频章节标签</div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  下载 YouTube / Bilibili 视频时自动将时间点章节信息写入播放器目录索引
                </div>
              </div>
              <Switch
                checked={settings.embedChapters}
                onChange={(val) => void persistSetting({ embedChapters: val })}
                ariaLabel="内嵌视频章节标签"
              />
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  YouTube 自动跳过 SponsorBlock 广告
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  下载 YouTube 视频时自动剪切影片内嵌赞助口播、片头片尾与订阅提醒片段
                </div>
              </div>
              <Switch
                checked={settings.sponsorBlock}
                onChange={(val) => void persistSetting({ sponsorBlock: val })}
                ariaLabel="YouTube 自动跳过 SponsorBlock 广告"
              />
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  Bilibili 默认下载弹幕与字幕
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  抓取 B 站视频时同步拉取 XML 弹幕文件及可用字幕轨道
                </div>
              </div>
              <Switch
                checked={settings.downloadDanmaku}
                onChange={(val) => void persistSetting({ downloadDanmaku: val })}
                ariaLabel="Bilibili 默认下载弹幕与字幕"
              />
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">内嵌视频封面图</div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  在访达、Infuse 或媒体库中直接显示原视频缩略图封面
                </div>
              </div>
              <Switch
                checked={settings.embedThumbnail}
                onChange={(val) => void persistSetting({ embedThumbnail: val })}
                ariaLabel="内嵌视频封面图"
              />
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">写入媒体元数据</div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  将标题、主播作者与发布日期写入视频文件标签
                </div>
              </div>
              <Switch
                checked={settings.embedMetadata}
                onChange={(val) => void persistSetting({ embedMetadata: val })}
                ariaLabel="写入媒体元数据"
              />
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">直播默认从开播处追录</div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  新建直播录制任务时默认附带 --live-from-start
                </div>
              </div>
              <Switch
                checked={settings.liveFromStart}
                onChange={(val) => void persistSetting({ liveFromStart: val })}
                ariaLabel="直播默认从开播处追录"
              />
            </div>

            <div className="pt-3 space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">下载并处理字幕</div>
                  <div className="text-[11.5px] text-[var(--text-muted)]">
                    自动抓取所选语言字幕及自动字幕（无字幕时自动忽略不报错）
                  </div>
                </div>
                <Switch
                  checked={settings.downloadSubs}
                  onChange={(val) => void persistSetting({ downloadSubs: val })}
                  ariaLabel="下载并处理字幕"
                />
              </div>

              {settings.downloadSubs && (
                <div className="p-3.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] text-[var(--text-secondary)]">优先字幕语言</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {SUB_LANG_CHIPS.map((chip) => {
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
                      将字幕轨直接内嵌进成片（关闭则保留独立字幕文件）
                    </span>
                    <Switch
                      checked={settings.embedSubs}
                      onChange={(val) => void persistSetting({ embedSubs: val })}
                      ariaLabel="内嵌字幕轨"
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
            <span>桌面集成</span>
          </div>

          <div className="divide-y divide-[var(--border-subtle)]">
            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">剪贴板自动捕获链接</div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  复制 X、YouTube、Instagram、Facebook、TikTok、Bilibili 或 Twitch 网址时在顶部浮现一键解析提示条
                </div>
              </div>
              <Switch
                checked={settings.clipboardMonitor}
                onChange={(val) => void persistSetting({ clipboardMonitor: val })}
                ariaLabel="剪贴板自动捕获链接"
              />
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">macOS 原生系统通知</div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  任务完成、失败或监控主播开播时发送系统通知，点击直达文件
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
                  <span>{testingNotify ? '发送中...' : '发送测试通知'}</span>
                </button>
                <Switch
                  checked={settings.notificationsEnabled}
                  onChange={(val) => void persistSetting({ notificationsEnabled: val })}
                  ariaLabel="系统通知"
                />
              </div>
            </div>

            <div className="pt-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">关闭窗口时保留在菜单栏</div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  点击窗口关闭按钮后隐藏主界面，后台继续执行下载与开播监控
                </div>
              </div>
              <Switch
                checked={settings.closeToTray}
                onChange={(val) => void persistSetting({ closeToTray: val })}
                ariaLabel="关闭窗口最小化到菜单栏"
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
                <span>浏览器伴生扩展</span>
              </div>
              {env?.bridgeRunning ? (
                <span className="px-2.5 py-0.5 rounded-full bg-[var(--success-soft)] border border-[var(--success-border)] text-[var(--success-text)] text-[11px] font-mono-tabular flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)]" />
                  <span>运行中 · 127.0.0.1:{env.bridgePort || settings.bridgePort}</span>
                </span>
              ) : (
                <span className="px-2.5 py-0.5 rounded-full bg-[var(--bg-control)] border border-[var(--border-default)] text-[var(--text-muted)] text-[11px] font-medium">
                  未启用
                </span>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <span className="text-[12px] text-[var(--text-muted)]">启用本地 Bridge</span>
              <Switch
                checked={settings.bridgeEnabled}
                onChange={(val) =>
                  void persistSetting(
                    { bridgeEnabled: val },
                    val ? '已开启本地扩展 Bridge 服务' : '已关闭本地扩展 Bridge 服务'
                  )
                }
                ariaLabel="启用浏览器伴生扩展本地 Bridge"
              />
            </div>
          </div>

          <p className="text-[12px] text-[var(--text-muted)] leading-relaxed">
            仅监听本机回环地址 127.0.0.1 并校验 32 位配对码。安装扩展 v1.1.0 后可在 X、YouTube、Instagram、Facebook、TikTok、Bilibili 页面悬浮一键「发送到 XCast」或「极速下载」并直传当前站点登录态 Cookie，无需触发 macOS 钥匙串密码弹窗。
          </p>

          {/* 32-char secure pairing token */}
          <div className="p-3.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[var(--text-primary)]">32 位安全配对码</div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  默认打码隐藏，仅用于扩展与本机 XCast 的双向身份鉴权
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowBridgeToken((v) => !v)}
                  className="h-7 px-2.5 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11.5px] text-[var(--text-primary)] flex items-center gap-1 transition-colors whitespace-nowrap"
                >
                  {showBridgeToken ? <EyeSlash size={13} /> : <Eye size={13} />}
                  <span>{showBridgeToken ? '隐藏' : '显示'}</span>
                </button>
                <button
                  type="button"
                  disabled={!settings.bridgeToken}
                  onClick={() => void handleCopyBridgeToken()}
                  className="h-7 px-2.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[11.5px] font-semibold flex items-center gap-1 transition-colors whitespace-nowrap disabled:opacity-45"
                >
                  {copiedBridgeToken ? <Check size={13} weight="bold" /> : <Copy size={13} />}
                  <span>{copiedBridgeToken ? '已复制' : '复制配对码'}</span>
                </button>
                <button
                  type="button"
                  disabled={regeneratingToken}
                  onClick={() => void handleRegenerateToken()}
                  className="h-7 px-2.5 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11.5px] text-[var(--text-secondary)] flex items-center gap-1 transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  <ArrowsClockwise size={13} className={regeneratingToken ? 'animate-spin' : ''} />
                  <span>{regeneratingToken ? '生成中...' : '重新生成'}</span>
                </button>
              </div>
            </div>

            <div className="px-3 py-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12.5px] font-mono-tabular text-[var(--text-primary)] tracking-wide break-all select-text">
              {showBridgeToken
                ? settings.bridgeToken || '尚未生成'
                : maskBridgeToken(settings.bridgeToken)}
            </div>
          </div>

          {/* Extension folder button & 3-line guide */}
          <div className="p-3.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                  Chrome / Edge 本地加载指引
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
                <span>在访达中打开扩展目录</span>
              </button>
            </div>

            <ol className="space-y-1 text-[11.5px] text-[var(--text-muted)] leading-relaxed list-decimal list-inside">
              <li>
                打开 <code className="px-1 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-primary)] font-mono-tabular">chrome://extensions</code> 或 <code className="px-1 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-primary)] font-mono-tabular">edge://extensions</code>，开启右上角「开发者模式」。
              </li>
              <li>
                点击「加载已解压的扩展程序」，选择访达中打开的扩展目录。
              </li>
              <li>
                点击浏览器工具栏的 XCast 扩展图标，粘贴上方 32 位配对码并保存即可一键捕获。
              </li>
            </ol>
          </div>
        </section>

        {/* Section 4: Account & Cookies */}
        <section className="mac-card p-5 space-y-4">
          <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--text-primary)]">
            <Cookie size={17} className="text-[var(--accent)]" />
            <span>账号与 Cookie（需登录或年龄限制内容）</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {(
              [
                { id: 'none', title: '不携带 Cookie', desc: '适用于公开推文与公开直播回放' },
                { id: 'browser', title: '自动读取浏览器', desc: '从本机已登录浏览器同步身份' },
                { id: 'file', title: '导入 cookies.txt', desc: '最稳定，不受钥匙串弹窗限制' },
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
                <span className="text-[12.5px] text-[var(--text-primary)]">选择要读取的浏览器</span>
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
                        {installed ? ' (已安装)' : ''}
                      </option>
                    );
                  })}
                </select>
              </div>
              <p className="text-[11.5px] text-[var(--text-muted)] leading-relaxed">
                提示: macOS 上读取 Chrome 或 Edge Cookie 时系统可能会弹窗请求「钥匙串」密码授权；读取 Safari 需在系统设置「隐私与安全性 &gt; 完全磁盘访问权限」中允许 XCast。如遇权限限制，推荐改用 Netscape 格式 cookies.txt 导入。
              </p>
            </div>
          )}

          {settings.cookieMode === 'file' && (
            <div className="p-3.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <FileText size={16} className="text-[var(--accent)] shrink-0" />
                <span className="text-[12px] text-[var(--text-secondary)] font-mono-tabular truncate select-text">
                  {settings.cookieFilePath || '尚未选择 cookies.txt 文件'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handlePickCookieFile()}
                className="px-3.5 py-1.5 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12px] font-medium shrink-0 whitespace-nowrap"
              >
                选择 cookies.txt
              </button>
            </div>
          )}
        </section>

        {/* Section 5: Network & Proxy */}
        <section className="mac-card p-5 space-y-4">
          <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--text-primary)]">
            <Globe size={17} className="text-[var(--accent)]" />
            <span>网络与代理</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {(
              [
                {
                  id: 'system',
                  title: '跟随 macOS 系统代理',
                  desc: env?.resolvedSystemProxy
                    ? `已检测: ${env.resolvedSystemProxy}`
                    : '当前系统未启用全局代理',
                },
                { id: 'custom', title: '自定义代理地址', desc: '手动指定 HTTP / SOCKS5 地址' },
                { id: 'direct', title: '强制直连', desc: '忽略系统代理与环境变量直接连接' },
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
              <label className="block text-[12.5px] text-[var(--text-secondary)]">代理 URL</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={proxyDraft}
                  onChange={(e) => setProxyDraft(e.target.value)}
                  onBlur={() => void handleSaveProxyDraft()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSaveProxyDraft();
                  }}
                  placeholder="例如 http://127.0.0.1:7897 或 socks5h://127.0.0.1:7897"
                  className="flex-1 h-9 px-3 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[13px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
                />
                {proxyDraft.trim() !== settings.proxyUrl && (
                  <button
                    type="button"
                    onClick={() => void handleSaveProxyDraft()}
                    className="h-9 px-3.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12.5px] font-semibold shrink-0"
                  >
                    应用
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
                <span>运行环境诊断与解析器工具链</span>
              </div>
              {allBundledReady ? (
                <span className="px-2 py-0.5 rounded-full bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] text-[11px] font-medium">
                  零依赖全内置就绪
                </span>
              ) : allToolsReady ? (
                <span className="px-2 py-0.5 rounded-full bg-[var(--success-soft)] border border-[var(--success-border)] text-[var(--success-text)] text-[11px] font-medium">
                  三项核心组件就绪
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
                <span>{checkingUpdate ? '检查中...' : '检查 yt-dlp 更新'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleRefreshEnv()}
                disabled={refreshing}
                className="px-3 py-1.5 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-secondary)] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <ArrowClockwise size={14} className={refreshing ? 'animate-spin' : ''} />
                <span>重新检测</span>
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
                      ? `发现新版本 ${updateInfo.latestVersion}`
                      : `已落后 ${env?.ytdlpAgeDays ?? 45}+ 天，建议升级`}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                {env?.ytdlpPath ? (
                  <span className="text-[12px] text-[var(--success-text)] flex items-center gap-1 font-mono-tabular">
                    <CheckCircle size={13} weight="fill" />
                    {env.ytdlpVersion || '已就绪'}
                  </span>
                ) : (
                  <span className="text-[12px] text-[var(--warning-text)] flex items-center gap-1">
                    <WarningCircle size={13} weight="fill" />
                    未检测到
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
                  <span>{upgradingYtdlp ? '正在升级...' : '一键升级 yt-dlp'}</span>
                </button>
              </div>
            </div>

            <div className="text-[11.5px] text-[var(--text-muted)] font-mono-tabular break-all select-text">
              {env?.ytdlpPath || '点击右侧「一键升级 yt-dlp」自动下载独立二进制，或在下方指定路径'}
            </div>

            {/* Inline upgrade progress feedback */}
            {ytdlpUpgradeEvent && (upgradingYtdlp || ytdlpUpgradeEvent.stage === 'error' || ytdlpUpgradeEvent.stage === 'completed') && (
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
                placeholder="可选: 自定义 yt-dlp 路径（留空则按 托管升级 > 内置零依赖 > 系统 优先选择）"
                className="flex-1 h-8 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[11.5px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
              />
              <button
                type="button"
                onClick={() => void handlePickBinaryFile('yt-dlp')}
                className="h-8 px-2.5 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11.5px] text-[var(--text-primary)] shrink-0 whitespace-nowrap"
              >
                选择文件
              </button>
              {ytdlpPathDraft.trim() !== settings.customYtdlpPath && (
                <button
                  type="button"
                  onClick={() => void handleSaveBinaryDraft('yt-dlp', ytdlpPathDraft)}
                  className="h-8 px-3 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[11.5px] font-semibold shrink-0"
                >
                  应用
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
                    <span className="truncate">{env.ffmpegVersion || '已就绪'}</span>
                  </span>
                ) : (
                  <span className="text-[11.5px] text-[var(--warning-text)] flex items-center gap-1">
                    <WarningCircle size={13} weight="fill" />
                    未检测到
                  </span>
                )}
              </div>
              <div className="text-[11.5px] text-[var(--text-muted)] font-mono-tabular break-all select-text">
                {env?.ffmpegPath || '默认使用内置零依赖版本，或在下方指定自定义路径'}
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
                  placeholder="可选: 自定义 ffmpeg 路径"
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[11.5px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
                />
                <button
                  type="button"
                  onClick={() => void handlePickBinaryFile('ffmpeg')}
                  className="h-8 px-2.5 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11.5px] text-[var(--text-primary)] shrink-0 whitespace-nowrap"
                >
                  选择
                </button>
                {ffmpegPathDraft.trim() !== settings.customFfmpegPath && (
                  <button
                    type="button"
                    onClick={() => void handleSaveBinaryDraft('ffmpeg', ffmpegPathDraft)}
                    className="h-8 px-2.5 rounded-md bg-[var(--accent)] text-white text-[11.5px] font-semibold shrink-0"
                  >
                    应用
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
                    <span className="truncate">{env.ffprobeVersion || '已就绪'}</span>
                  </span>
                ) : (
                  <span className="text-[11.5px] text-[var(--warning-text)] flex items-center gap-1">
                    <WarningCircle size={13} weight="fill" />
                    未检测到
                  </span>
                )}
              </div>
              <div className="text-[11.5px] text-[var(--text-muted)] font-mono-tabular break-all select-text">
                {env?.ffprobePath || '随内置静态套件自动检测，用于媒体流信息与封装校验'}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] pt-1">
                与 ffmpeg 套件自动关联，无需单独配置
              </div>
            </div>
          </div>
        </section>

        {/* Section 7: Application Auto-Update (distinct from yt-dlp parser upgrade) */}
        <section className="mac-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[14.5px] font-semibold text-[var(--text-primary)]">
                <RocketLaunch size={17} className="text-[var(--accent)] shrink-0" />
                <span>应用本体自动更新</span>
                <span className="px-2 py-0.5 rounded-md bg-[var(--bg-control)] border border-[var(--border-default)] text-[11.5px] font-mono-tabular text-[var(--text-secondary)]">
                  v{effectiveAppVersion.replace(/^v/i, '')}
                </span>
              </div>
              <p className="text-[11.5px] text-[var(--text-muted)] mt-0.5">
                用于升级 XCast macOS 桌面客户端本体（独立于上方的 yt-dlp 解析引擎更新）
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
                    ? '检查中...'
                    : '检查应用更新'}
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
                  <span>{downloadingAppUpdate ? '启动下载...' : '下载更新'}</span>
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
                  <span>{installingAppUpdate ? '正在重启...' : '重启并安装'}</span>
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
                    <span className="text-[var(--text-primary)] font-medium">已是最新版本</span>
                  </>
                )}
                {appUpdateStatus === 'available' && (
                  <>
                    <CloudArrowDown size={15} weight="fill" className="text-[var(--accent)] shrink-0" />
                    <span className="text-[var(--accent)] font-medium">
                      发现新版本 {appUpdateState?.latestVersion ? `v${appUpdateState.latestVersion.replace(/^v/i, '')}` : ''}
                    </span>
                  </>
                )}
                {appUpdateStatus === 'downloading' && (
                  <>
                    <CloudArrowDown size={15} weight="fill" className="text-[var(--accent)] shrink-0" />
                    <span className="text-[var(--accent)] font-medium">
                      正在下载更新 {appUpdateState?.latestVersion ? `v${appUpdateState.latestVersion.replace(/^v/i, '')}` : ''}
                    </span>
                  </>
                )}
                {appUpdateStatus === 'downloaded' && (
                  <>
                    <CheckCircle size={15} weight="fill" className="text-[var(--success-text)] shrink-0" />
                    <span className="text-[var(--success-text)] font-medium">
                      新版本 {appUpdateState?.latestVersion ? `v${appUpdateState.latestVersion.replace(/^v/i, '')}` : ''} 已下载就绪，待重启安装
                    </span>
                  </>
                )}
                {appUpdateStatus === 'unconfigured' && (
                  <>
                    <Info size={15} weight="fill" className="text-[var(--warning-text)] shrink-0" />
                    <span className="text-[var(--warning-text)] font-medium">未配置远程发布源</span>
                  </>
                )}
                {appUpdateStatus === 'error' && (
                  <>
                    <WarningCircle size={15} weight="fill" className="text-[var(--danger-text)] shrink-0" />
                    <span className="text-[var(--danger-text)] font-medium">更新检查或下载失败</span>
                  </>
                )}
                {(appUpdateStatus === 'idle' || appUpdateStatus === 'checking') && (
                  <>
                    <Info size={15} className="text-[var(--text-muted)] shrink-0" />
                    <span className="text-[var(--text-secondary)]">
                      {appUpdateStatus === 'checking'
                        ? '正在连接发布源检查新版本...'
                        : '点击「检查应用更新」检测是否有可用客户端新版本'}
                    </span>
                  </>
                )}
              </div>

              <div className="text-[11.5px] font-mono-tabular text-[var(--text-muted)] shrink-0">
                {appUpdateStatus === 'downloading' ? (
                  <span className="text-[var(--accent)]">
                    {Math.round(appUpdateState?.percent ?? 0)}%
                    {appUpdateState?.bytesPerSecond
                      ? ` · ${formatSpeed(appUpdateState.bytesPerSecond)}`
                      : ''}
                  </span>
                ) : appUpdateState?.checkedAt ? (
                  <span>上次检查: {formatTimestamp(appUpdateState.checkedAt)}</span>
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
                <div className="text-[11.5px] font-medium text-[var(--text-secondary)]">版本更新说明 (Release Notes)</div>
                <pre className="max-h-36 overflow-y-auto scrollbar-stable p-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11.5px] text-[var(--text-secondary)] whitespace-pre-wrap font-sans leading-relaxed select-text">
                  {cleanedReleaseNotes}
                </pre>
              </div>
            )}
          </div>

          {/* Optional custom update feed URL */}
          <div className="space-y-1.5">
            <label className="block text-[12px] text-[var(--text-secondary)]">
              自定义更新源 URL（可选，支持 Generic 发布目录地址）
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
                placeholder="例如 https://releases.example.com/xcast/mac-arm64/（留空使用内置默认配置）"
                className="flex-1 h-9 px-3 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[12.5px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
              />
              {updateFeedDraft.trim() !== (settings.updateFeedUrl || '') && (
                <button
                  type="button"
                  onClick={() => void handleSaveUpdateFeedDraft()}
                  className="h-9 px-3.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12px] font-semibold shrink-0"
                >
                  应用
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Bottom Compliance & Help Bar */}
        <section className="mac-card px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="text-[13px] font-medium text-[var(--text-primary)]">隐私合规与帮助支持</div>
            <div className="text-[11.5px] text-[var(--text-muted)] truncate">
              XCast v{effectiveAppVersion.replace(/^v/i, '')}
              {settings.legalAcceptedAt
                ? ` · 已于 ${formatTimestamp(settings.legalAcceptedAt)} 确认隐私与合规声明`
                : ' · 100% 本地运行，零云端上传'}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenLegalModal}
              className="h-8 px-3 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <ShieldCheck size={14} className="text-[var(--accent)]" />
              <span>查看隐私政策与合规声明</span>
            </button>
            <button
              type="button"
              onClick={onReopenOnboarding}
              className="h-8 px-3 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <ArrowsCounterClockwise size={14} />
              <span>重新运行首次引导</span>
            </button>
            <button
              type="button"
              onClick={() => void handleOpenLogsFolder()}
              className="h-8 px-3 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <ArrowSquareOut size={14} />
              <span>打开运行日志目录</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
