import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowClockwise,
  ArrowLeft,
  ArrowRight,
  ArrowSquareOut,
  BellRinging,
  Broadcast,
  Check,
  CheckCircle,
  Copy,
  Eye,
  EyeSlash,
  FolderOpen,
  Globe,
  HardDrive,
  LockKey,
  PuzzlePiece,
  Scales,
  ShieldCheck,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { AppSettings, DiskSpaceInfo, EnvironmentInfo } from '../../electron/types';
import {
  cleanIpcError,
  copyToClipboard,
  formatBytes,
  getBinarySourceBadge,
  maskBridgeToken,
} from '../utils/format';
import { useI18n } from '../i18n';
import { Switch } from './Switch';
import { ToastItem } from './ToastContainer';

interface OnboardingModalProps {
  open: boolean;
  canDismiss: boolean;
  settings: AppSettings;
  env: EnvironmentInfo | null;
  diskSpace: DiskSpaceInfo | null;
  onSaveSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  onRefreshEnv: () => Promise<void>;
  onClose: () => void;
  onToast: (toast: Omit<ToastItem, 'id'>) => void;
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  open,
  canDismiss,
  settings,
  env,
  diskSpace,
  onSaveSettings,
  onRefreshEnv,
  onClose,
  onToast,
}) => {
  const { lang, t } = useI18n();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [refreshingEnv, setRefreshingEnv] = useState(false);
  const [testingNotify, setTestingNotify] = useState(false);
  const [notifyFeedback, setNotifyFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [acceptedLegal, setAcceptedLegal] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const copyTimerRef = useRef<number | null>(null);

  const steps: Array<{ id: 1 | 2 | 3; label: string }> = [
    { id: 1, label: t('运行环境自检', 'Environment Check') },
    { id: 2, label: t('零摩擦捕获', 'Frictionless Capture') },
    { id: 3, label: t('隐私与合规', 'Privacy & Terms') },
  ];

  useEffect(() => {
    if (open) {
      setStep(1);
      setNotifyFeedback(null);
      setShowToken(false);
      setCopiedToken(false);
      setAcceptedLegal(Boolean(settings.onboardingCompleted && settings.legalAcceptedAt));
    }
  }, [open, settings.legalAcceptedAt, settings.onboardingCompleted]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open || !canDismiss) return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open, canDismiss, onClose]);

  const handleRefreshEnv = async () => {
    if (refreshingEnv) return;
    setRefreshingEnv(true);
    try {
      await onRefreshEnv();
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('环境检测失败', 'Environment check failed'),
        description: cleanIpcError(err, lang),
      });
    } finally {
      setRefreshingEnv(false);
    }
  };

  const handlePickDownloadDir = async () => {
    try {
      const dir = await window.xcast.pickDirectory();
      if (!dir) return;
      await onSaveSettings({ downloadDir: dir });
      onToast({
        tone: 'success',
        title: t('默认保存目录已更新', 'Default save folder updated'),
        description: dir,
      });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('更改目录失败', 'Failed to change folder'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  const handleToggleSetting = async (partial: Partial<AppSettings>) => {
    try {
      await onSaveSettings(partial);
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('保存配置失败', 'Failed to save preference'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  const handleSendTestNotification = async () => {
    if (testingNotify) return;
    setTestingNotify(true);
    setNotifyFeedback(null);
    try {
      const res = await window.xcast.sendTestNotification();
      setNotifyFeedback({ ok: res.ok, text: res.message });
      onToast({
        tone: res.ok ? 'success' : 'warning',
        title: res.ok
          ? t('已发送桌面测试通知', 'Test notification sent')
          : t('测试通知未能发送', 'Could not send test notification'),
        description: res.message,
      });
    } catch (err: unknown) {
      const msg = cleanIpcError(err, lang);
      setNotifyFeedback({ ok: false, text: msg });
      onToast({
        tone: 'error',
        title: t('发送测试通知失败', 'Failed to send test notification'),
        description: msg,
      });
    } finally {
      setTestingNotify(false);
    }
  };

  const handleCopyToken = async () => {
    if (!settings.bridgeToken) return;
    const ok = await copyToClipboard(settings.bridgeToken);
    if (ok) {
      setCopiedToken(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedToken(false);
      }, 2200);
      onToast({
        tone: 'success',
        title: t('已复制 32 位本地配对码', 'Copied 32-char pairing token'),
      });
    } else {
      onToast({
        tone: 'error',
        title: t('复制失败，请手动选中复制', 'Copy failed, please select and copy manually'),
      });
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

  const handleCompleteOnboarding = async () => {
    if (!acceptedLegal || submitting) return;
    setSubmitting(true);
    try {
      await onSaveSettings({
        onboardingCompleted: true,
        legalAcceptedAt: Date.now(),
      });
      onClose();
      onToast({
        tone: 'success',
        title: t('XCast 工作台已就绪', 'XCast Workbench is ready'),
        description: t(
          '粘贴或拖拽任意视频、直播链接即可开始',
          'Paste or drop any video or live stream link to begin'
        ),
      });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('保存引导状态失败', 'Failed to save onboarding state'),
        description: cleanIpcError(err, lang),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const binaryRows = [
    {
      name: 'yt-dlp',
      role: t('核心流媒体解析引擎', 'Core media extraction engine'),
      path: env?.ytdlpPath ?? null,
      version: env?.ytdlpVersion ?? null,
      source: env?.ytdlpSource ?? null,
    },
    {
      name: 'ffmpeg',
      role: t('无损音视频混流与封盘', 'Lossless muxing & live remux'),
      path: env?.ffmpegPath ?? null,
      version: env?.ffmpegVersion ?? null,
      source: env?.ffmpegSource ?? null,
    },
    {
      name: 'ffprobe',
      role: t('媒体流信息与时长探测', 'Stream inspection & duration probe'),
      path: env?.ffprobePath ?? null,
      version: env?.ffprobeVersion ?? null,
      source: env?.ffprobeSource ?? null,
    },
  ];

  const allBundled =
    env?.ytdlpSource === 'bundled' &&
    env?.ffmpegSource === 'bundled' &&
    env?.ffprobeSource === 'bundled';
  const allReady = Boolean(env?.ytdlpPath && env?.ffmpegPath && env?.ffprobePath);

  const diskFreeBytes = diskSpace?.availableBytes ?? diskSpace?.freeBytes;
  const diskTotalBytes = diskSpace?.totalBytes;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={canDismiss ? onClose : undefined}
          className="fixed inset-0 z-50 bg-[var(--bg-overlay)] backdrop-blur-md flex items-center justify-center p-5"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="xcast-onboarding-title"
            initial={{ opacity: 0, scale: 0.97, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[660px] max-h-[88vh] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-2xl shadow-[var(--shadow-float)] flex flex-col overflow-hidden"
          >
            {/* Header + 3-step indicator */}
            <div className="px-6 pt-5 pb-4 border-b border-[var(--border-subtle)] space-y-4 shrink-0">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] flex items-center justify-center shrink-0">
                    <Broadcast size={19} weight="bold" />
                  </div>
                  <div className="min-w-0">
                    <h2
                      id="xcast-onboarding-title"
                      className="text-[16px] font-semibold text-[var(--text-primary)] tracking-tight truncate"
                    >
                      {t('欢迎使用 XCast 工作台', 'Welcome to XCast Workbench')}
                    </h2>
                    <p className="text-[12px] text-[var(--text-muted)] mt-0.5 truncate">
                      {t(
                        '完成 3 步快速初始化，即可开箱即用零依赖流媒体捕获体验',
                        'Complete 3 quick steps for zero-dependency media capture out of the box'
                      )}
                    </p>
                  </div>
                </div>

                {canDismiss && (
                  <button
                    type="button"
                    aria-label={t('关闭引导向导', 'Close setup guide')}
                    onClick={onClose}
                    className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-control-hover)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                  >
                    <X size={16} />
                  </button>
                )}
              </div>

              {/* 3-step progress bar */}
              <div className="grid grid-cols-3 gap-2">
                {steps.map((item) => {
                  const isActive = step === item.id;
                  const isDone = step > item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setStep(item.id)}
                      className={`text-left px-3 py-2 rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                        isActive
                          ? 'bg-[var(--bg-surface)] border-[var(--accent-border)] text-[var(--text-primary)]'
                          : isDone
                            ? 'bg-[var(--bg-subtle)] border-[var(--border-default)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                            : 'bg-[var(--bg-subtle)]/70 border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-5 h-5 rounded-full text-[11px] font-mono-tabular font-semibold flex items-center justify-center shrink-0 ${
                            isActive
                              ? 'bg-[var(--accent)] text-white'
                              : isDone
                                ? 'bg-[var(--success-soft)] text-[var(--success-text)]'
                                : 'bg-[var(--bg-control)] text-[var(--text-muted)]'
                          }`}
                        >
                          {isDone ? <Check size={11} weight="bold" /> : item.id}
                        </span>
                        <span className="text-[12px] font-medium truncate">{item.label}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step content */}
            <div className="flex-1 overflow-y-auto scrollbar-stable px-6 py-5">
              <AnimatePresence mode="wait">
                {step === 1 && (
                  <motion.div
                    key="step-1"
                    initial={{ opacity: 0, x: 10 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -10 }}
                    transition={{ duration: 0.15 }}
                    className="space-y-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                          {t('零依赖运行环境自检', 'Zero-Dependency Runtime Check')}
                        </h3>
                        <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
                          {t(
                            '检查核心音视频工具链、系统代理与默认存储目录状态',
                            'Verify bundled media binaries, system proxy, and default download folder'
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={refreshingEnv}
                        onClick={() => void handleRefreshEnv()}
                        className="h-8 px-3 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[12px] text-[var(--text-primary)] flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        <ArrowClockwise size={13} className={refreshingEnv ? 'animate-spin' : ''} />
                        <span>{t('重新检测', 'Recheck')}</span>
                      </button>
                    </div>

                    {/* Zero-dependency summary banner */}
                    <div
                      className={`px-3.5 py-2.5 rounded-xl border flex items-center gap-2.5 text-[12.5px] ${
                        allReady
                          ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--text-primary)]'
                          : 'bg-[var(--warning-soft)] border-[var(--warning-border)] text-[var(--warning-text)]'
                      }`}
                    >
                      {allReady ? (
                        <CheckCircle size={17} weight="fill" className="text-[var(--accent)] shrink-0" />
                      ) : (
                        <WarningCircle size={17} weight="fill" className="text-[var(--warning-text)] shrink-0" />
                      )}
                      <span>
                        {allBundled
                          ? t(
                              '三项核心引擎均命中「内置零依赖」静态组件，无需安装 Homebrew 或终端命令行工具。',
                              'All three core engines use bundled static binaries. No Homebrew or CLI setup required.'
                            )
                          : allReady
                            ? t(
                                '核心解析与封装组件均已就绪，随时可以开始高速下载与直播录制。',
                                'Core extraction and muxing binaries are ready for high-speed downloads and live recording.'
                              )
                            : t(
                                '检测到部分底层组件缺失，完成引导后可在「偏好与诊断」中一键补齐或指定路径。',
                                'Some binaries are missing. You can install or locate them in Preferences after setup.'
                              )}
                      </span>
                    </div>

                    {/* 3-tool grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {binaryRows.map((tool) => {
                        const badge = getBinarySourceBadge(tool.source, 'onboarding', lang);
                        const ready = Boolean(tool.path);
                        return (
                          <div
                            key={tool.name}
                            className="p-3.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[13.5px] font-semibold text-[var(--text-primary)] font-mono-tabular">
                                {tool.name}
                              </span>
                              {ready ? (
                                <CheckCircle size={15} weight="fill" className="text-[var(--success-text)] shrink-0" />
                              ) : (
                                <WarningCircle size={15} weight="fill" className="text-[var(--warning-text)] shrink-0" />
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium ${badge.className}`}
                              >
                                {badge.label}
                              </span>
                            </div>

                            <div
                              title={tool.version || undefined}
                              className="text-[11.5px] font-mono-tabular text-[var(--text-secondary)] truncate"
                            >
                              {tool.version
                                ? `v${tool.version.replace(/^v/i, '')}`
                                : ready
                                  ? t('已就绪', 'Ready')
                                  : t('未检测到', 'Missing')}
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)] truncate">{tool.role}</div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Proxy + Storage cards */}
                    <div className="space-y-2.5">
                      <div className="p-3.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--accent)] flex items-center justify-center shrink-0">
                            <Globe size={16} />
                          </div>
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                              {t('系统代理状态', 'System Proxy Status')}
                            </div>
                            <div className="text-[11.5px] text-[var(--text-muted)] font-mono-tabular truncate">
                              {env?.resolvedSystemProxy
                                ? t(`已自动检测: ${env.resolvedSystemProxy}`, `Detected: ${env.resolvedSystemProxy}`)
                                : t(
                                    '未检测到系统全局代理（默认直连，后续可自定义）',
                                    'No system proxy detected (direct connection by default)'
                                  )}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-medium shrink-0 ${
                            env?.resolvedSystemProxy
                              ? 'bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)]'
                              : 'bg-[var(--bg-control)] border border-[var(--border-default)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {env?.resolvedSystemProxy ? t('自动跟随', 'Auto Follow') : t('系统直连', 'Direct')}
                        </span>
                      </div>

                      <div className="p-3.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div className="w-8 h-8 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--accent)] flex items-center justify-center shrink-0">
                            <HardDrive size={16} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[12.5px] font-medium text-[var(--text-primary)]">
                                {t('默认保存目录', 'Default Download Folder')}
                              </span>
                              <span className="text-[11px] font-mono-tabular px-2 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-secondary)]">
                                {t('剩余可用', 'Free')}{' '}
                                {diskFreeBytes !== undefined
                                  ? formatBytes(diskFreeBytes, lang)
                                  : t('检测中', 'Checking')}
                                {diskTotalBytes ? ` / ${formatBytes(diskTotalBytes, lang)}` : ''}
                              </span>
                            </div>
                            <div
                              title={settings.downloadDir}
                              className="text-[11.5px] text-[var(--text-muted)] font-mono-tabular truncate mt-0.5 select-text"
                            >
                              {settings.downloadDir}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handlePickDownloadDir()}
                          className="h-8 px-3 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12px] font-medium flex items-center gap-1.5 transition-colors shrink-0 whitespace-nowrap"
                        >
                          <FolderOpen size={14} />
                          <span>{t('更改目录', 'Change Folder')}</span>
                        </button>
                      </div>
                    </div>
                  </motion.div>
                )}

                {step === 2 && (
                  <motion.div
                    key="step-2"
                    initial={{ opacity: 0, x: 10 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -10 }}
                    transition={{ duration: 0.15 }}
                    className="space-y-4"
                  >
                    <div>
                      <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                        {t('零摩擦捕获与桌面集成', 'Frictionless Capture & Desktop Integration')}
                      </h3>
                      <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
                        {t(
                          '配置剪贴板识别、系统通知提醒与浏览器伴生扩展，随时可在设置页修改',
                          'Configure clipboard detection, desktop alerts, and the companion extension. Editable anytime in Preferences.'
                        )}
                      </p>
                    </div>

                    {/* Desktop switches */}
                    <div className="rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)] px-4">
                      <div className="py-3 flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-[var(--text-primary)]">
                            {t('剪贴板自动捕获链接', 'Clipboard Auto-Capture')}
                          </div>
                          <div className="text-[11.5px] text-[var(--text-muted)]">
                            {t(
                              '复制受支持平台网址时，窗口顶部浮现一键解析胶囊',
                              'Show a floating inspect bar when you copy a supported media URL'
                            )}
                          </div>
                        </div>
                        <Switch
                          checked={settings.clipboardMonitor}
                          onChange={(val) => void handleToggleSetting({ clipboardMonitor: val })}
                          ariaLabel={t('剪贴板自动捕获链接', 'Clipboard auto-capture')}
                        />
                      </div>

                      <div className="py-3 space-y-2">
                        <div className="flex items-center justify-between gap-4">
                          <div className="min-w-0">
                            <div className="text-[13px] font-medium text-[var(--text-primary)]">
                              {t('原生桌面系统通知', 'Native Desktop Notifications')}
                            </div>
                            <div className="text-[11.5px] text-[var(--text-muted)]">
                              {t(
                                '下载完成、任务失败或监控主播开播时即时推送桌面通知',
                                'Notify on download completion, task errors, or live stream triggers'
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
                              <span>
                                {testingNotify ? t('发送中...', 'Sending...') : t('发送测试通知', 'Send Test')}
                              </span>
                            </button>
                            <Switch
                              checked={settings.notificationsEnabled}
                              onChange={(val) =>
                                void handleToggleSetting({ notificationsEnabled: val })
                              }
                              ariaLabel={t('原生桌面系统通知', 'Native desktop notifications')}
                            />
                          </div>
                        </div>
                        {notifyFeedback && (
                          <div
                            className={`text-[11.5px] flex items-center gap-1.5 ${
                              notifyFeedback.ok ? 'text-[var(--success-text)]' : 'text-[var(--warning-text)]'
                            }`}
                          >
                            {notifyFeedback.ok ? (
                              <CheckCircle size={13} weight="fill" />
                            ) : (
                              <WarningCircle size={13} weight="fill" />
                            )}
                            <span>{notifyFeedback.text}</span>
                          </div>
                        )}
                      </div>

                      <div className="py-3 flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-[var(--text-primary)]">
                            {t('关闭窗口时保留在菜单栏', 'Keep Running in Menu Bar / Tray')}
                          </div>
                          <div className="text-[11.5px] text-[var(--text-muted)]">
                            {t(
                              '点击关闭按钮后隐藏界面，在后台持续下载与监控主播开播',
                              'Hide the window on close so downloads and live monitoring continue in the background'
                            )}
                          </div>
                        </div>
                        <Switch
                          checked={settings.closeToTray}
                          onChange={(val) => void handleToggleSetting({ closeToTray: val })}
                          ariaLabel={t('关闭窗口时保留在菜单栏', 'Keep running in tray on close')}
                        />
                      </div>
                    </div>

                    {/* Companion browser extension quick guide card */}
                    <div className="p-4 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent-border)] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <PuzzlePiece size={16} weight="fill" className="text-[var(--accent)] shrink-0" />
                          <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                            {t(
                              '浏览器伴生扩展（一键传链接与站点 Cookie）',
                              'Companion Browser Extension (1-Click Link & Cookie Capture)'
                            )}
                          </span>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-mono-tabular ${
                            env?.bridgeRunning
                              ? 'bg-[var(--success-soft)] border border-[var(--success-border)] text-[var(--success-text)]'
                              : 'bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-muted)]'
                          }`}
                        >
                          {env?.bridgeRunning
                            ? t(
                                `Bridge 运行中 · 127.0.0.1:${env.bridgePort || settings.bridgePort}`,
                                `Bridge Active · 127.0.0.1:${env.bridgePort || settings.bridgePort}`
                              )
                            : t('Bridge 未启用', 'Bridge Inactive')}
                        </span>
                      </div>

                      <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                        {t(
                          '安装随附 Chrome / Edge 扩展后，可在浏览器页面一键发送当前链接与登录态 Cookie 至 XCast，彻底告别 macOS 钥匙串重复弹窗。',
                          'Install the bundled Chrome / Edge extension to send the current URL and site cookies directly to XCast without triggering OS keychain prompts.'
                        )}
                      </p>

                      {/* Pairing token quick copy */}
                      <div className="p-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-[10.5px] text-[var(--text-muted)]">
                            {t('32 位本地配对码', '32-Char Local Pairing Token')}
                          </div>
                          <div className="text-[12px] font-mono-tabular text-[var(--text-primary)] truncate select-text mt-0.5">
                            {showToken
                              ? settings.bridgeToken || t('尚未生成', 'Not generated')
                              : maskBridgeToken(settings.bridgeToken, lang)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setShowToken((v) => !v)}
                            className="h-7 px-2 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11.5px] text-[var(--text-secondary)] flex items-center gap-1 transition-colors"
                          >
                            {showToken ? <EyeSlash size={13} /> : <Eye size={13} />}
                            <span>{showToken ? t('隐藏', 'Hide') : t('显示', 'Show')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={!settings.bridgeToken}
                            onClick={() => void handleCopyToken()}
                            className="h-7 px-2.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[11.5px] font-semibold flex items-center gap-1 transition-colors disabled:opacity-45"
                          >
                            {copiedToken ? <Check size={13} weight="bold" /> : <Copy size={13} />}
                            <span>{copiedToken ? t('已复制', 'Copied') : t('复制配对码', 'Copy Token')}</span>
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <span className="text-[11px] text-[var(--text-secondary)]">
                          {t(
                            '在浏览器扩展管理页开启「开发者模式」并加载解压目录即可使用',
                            'Enable Developer Mode on your browser extensions page and load the unpacked folder'
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleOpenExtensionFolder()}
                          className="h-8 px-3 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-default)] text-[var(--text-primary)] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                        >
                          <ArrowSquareOut size={14} />
                          <span>{t('打开扩展目录', 'Open Extension Folder')}</span>
                        </button>
                      </div>
                    </div>
                  </motion.div>
                )}

                {step === 3 && (
                  <motion.div
                    key="step-3"
                    initial={{ opacity: 0, x: 10 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -10 }}
                    transition={{ duration: 0.15 }}
                    className="space-y-4"
                  >
                    <div>
                      <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                        {t('隐私政策与合规声明', 'Privacy Policy & Compliance Notice')}
                      </h3>
                      <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
                        {t(
                          '开始使用前，请确认您已了解 XCast 的本地数据隐私机制与个人合法使用边界',
                          'Please review XCast local privacy guarantees and personal archiving compliance terms before starting'
                        )}
                      </p>
                    </div>

                    <div className="space-y-3">
                      <div className="p-4 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2">
                        <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
                          <LockKey size={15} className="text-[var(--accent)] shrink-0" />
                          <span>{t('本地隐私与零上传承诺', 'Local Privacy & Zero Upload Guarantee')}</span>
                        </div>
                        <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed">
                          {t(
                            '您的 Cookie 凭证、下载历史、监控列表与本地配对码 100% 仅保存在本机磁盘，零云端上传、零第三方追踪。浏览器伴生扩展通信仅监听本机回环地址 ',
                            'Your cookies, download history, watchlist, and pairing token stay 100% on local disk with zero telemetry. The local bridge listens strictly on loopback '
                          )}
                          <code className="px-1 py-0.5 rounded bg-[var(--bg-control)] font-mono-tabular text-[11px]">
                            127.0.0.1
                          </code>
                          {t(
                            '，强制校验 32 位配对码与扩展来源，临时 Cookie 文件以 ',
                            ' with 32-char token and extension origin verification. Temporary cookie files are written with '
                          )}
                          <code className="px-1 py-0.5 rounded bg-[var(--bg-control)] font-mono-tabular text-[11px]">
                            0600
                          </code>
                          {t(
                            ' 权限落盘并在任务完成后自动销毁。',
                            ' permissions and automatically removed after tasks end or on exit.'
                          )}
                        </p>
                      </div>

                      <div className="p-4 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2">
                        <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
                          <Scales size={15} className="text-[var(--accent)] shrink-0" />
                          <span>{t('个人合法存档与版权合规声明', 'Personal Archiving & Copyright Terms')}</span>
                        </div>
                        <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed">
                          {t(
                            'XCast 仅作为本地流媒体解析与离线存档工具，不内置或托管任何媒体资源。请仅对您拥有合法访问权限、获创作者授权或适用法律允许合理使用的内容进行个人备份与学习研究；严禁用于绕过 DRM 版权加密保护、未授权商业再分发或违反目标平台条款的用途。',
                            'XCast is strictly a local inspection and offline archiving tool and hosts no media. Use it only for personal backup and research of content you are authorized to access. Bypassing DRM, unauthorized redistribution, or violating copyright and platform terms is prohibited.'
                          )}
                        </p>
                      </div>
                    </div>

                    <label className="flex items-start gap-3 p-3.5 rounded-xl bg-[var(--bg-surface)]/90 border border-[var(--border-default)] hover:border-[var(--accent)] cursor-pointer transition-colors">
                      <input
                        type="checkbox"
                        checked={acceptedLegal}
                        onChange={(e) => setAcceptedLegal(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded accent-[var(--accent)] cursor-pointer shrink-0"
                      />
                      <span className="text-[12.5px] text-[var(--text-primary)] leading-relaxed">
                        {t(
                          '我已阅读并同意上述本地隐私承诺与版权合规声明，承诺仅将 XCast 用于个人合法存档用途。',
                          'I have read and agree to the local privacy and compliance terms above, and will use XCast strictly for lawful personal archiving.'
                        )}
                      </span>
                    </label>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Footer navigation */}
            <div className="px-6 py-4 bg-[var(--bg-subtle)] border-t border-[var(--border-subtle)] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2">
                {step > 1 ? (
                  <button
                    type="button"
                    onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                    className="h-9 px-3.5 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12.5px] font-medium flex items-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                  >
                    <ArrowLeft size={14} />
                    <span>{t('上一步', 'Back')}</span>
                  </button>
                ) : (
                  <span className="text-[11.5px] text-[var(--text-muted)] font-mono-tabular">
                    {t(`步骤 ${step} / 3`, `Step ${step} / 3`)}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                {step > 1 && (
                  <span className="text-[11.5px] text-[var(--text-muted)] font-mono-tabular">
                    {t(`步骤 ${step} / 3`, `Step ${step} / 3`)}
                  </span>
                )}

                {step < 3 ? (
                  <button
                    type="button"
                    onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
                    className="h-9 px-4 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12.5px] font-semibold flex items-center gap-1.5 transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                  >
                    <span>{t('下一步', 'Next')}</span>
                    <ArrowRight size={14} weight="bold" />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!acceptedLegal || submitting}
                    onClick={() => void handleCompleteOnboarding()}
                    className="h-9 px-5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12.5px] font-semibold flex items-center gap-1.5 transition-all disabled:opacity-40 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                  >
                    <ShieldCheck size={15} weight="bold" />
                    <span>
                      {submitting
                        ? t('正在保存...', 'Saving...')
                        : t('开始使用 XCast', 'Start Using XCast')}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
