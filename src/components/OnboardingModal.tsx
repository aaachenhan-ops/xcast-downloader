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

const STEPS: Array<{ id: 1 | 2 | 3; label: string }> = [
  { id: 1, label: '运行环境自检' },
  { id: 2, label: '零摩擦捕获' },
  { id: 3, label: '隐私与合规' },
];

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
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [refreshingEnv, setRefreshingEnv] = useState(false);
  const [testingNotify, setTestingNotify] = useState(false);
  const [notifyFeedback, setNotifyFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [acceptedLegal, setAcceptedLegal] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const copyTimerRef = useRef<number | null>(null);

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
      onToast({ tone: 'error', title: '环境检测失败', description: cleanIpcError(err) });
    } finally {
      setRefreshingEnv(false);
    }
  };

  const handlePickDownloadDir = async () => {
    try {
      const dir = await window.xcast.pickDirectory();
      if (!dir) return;
      await onSaveSettings({ downloadDir: dir });
      onToast({ tone: 'success', title: '默认保存目录已更新', description: dir });
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '更改目录失败', description: cleanIpcError(err) });
    }
  };

  const handleToggleSetting = async (partial: Partial<AppSettings>) => {
    try {
      await onSaveSettings(partial);
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '保存配置失败', description: cleanIpcError(err) });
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
        title: res.ok ? '已发送 macOS 测试通知' : '测试通知未能发送',
        description: res.message,
      });
    } catch (err: unknown) {
      const msg = cleanIpcError(err);
      setNotifyFeedback({ ok: false, text: msg });
      onToast({ tone: 'error', title: '发送测试通知失败', description: msg });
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
      onToast({ tone: 'success', title: '已复制 32 位本地配对码' });
    } else {
      onToast({ tone: 'error', title: '复制失败，请手动选中复制' });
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
        title: 'XCast 工作台已就绪',
        description: '粘贴或拖拽任意视频、直播链接即可开始',
      });
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '保存引导状态失败', description: cleanIpcError(err) });
    } finally {
      setSubmitting(false);
    }
  };

  const binaryRows = [
    {
      name: 'yt-dlp',
      role: '核心流媒体解析引擎',
      path: env?.ytdlpPath ?? null,
      version: env?.ytdlpVersion ?? null,
      source: env?.ytdlpSource ?? null,
    },
    {
      name: 'ffmpeg',
      role: '无损音视频混流与封盘',
      path: env?.ffmpegPath ?? null,
      version: env?.ffmpegVersion ?? null,
      source: env?.ffmpegSource ?? null,
    },
    {
      name: 'ffprobe',
      role: '媒体流信息与时长探测',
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
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-5"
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
            className="w-full max-w-[660px] max-h-[88vh] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-2xl shadow-2xl flex flex-col overflow-hidden"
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
                      欢迎使用 XCast 工作台
                    </h2>
                    <p className="text-[12px] text-[var(--text-muted)] mt-0.5 truncate">
                      完成 3 步快速初始化，即可开箱即用零依赖流媒体捕获体验
                    </p>
                  </div>
                </div>

                {canDismiss && (
                  <button
                    type="button"
                    aria-label="关闭引导向导"
                    onClick={onClose}
                    className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-control-hover)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                  >
                    <X size={16} />
                  </button>
                )}
              </div>

              {/* 3-step progress bar */}
              <div className="grid grid-cols-3 gap-2">
                {STEPS.map((item) => {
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
                          零依赖运行环境自检
                        </h3>
                        <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
                          检查核心音视频工具链、系统代理与默认存储目录状态
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={refreshingEnv}
                        onClick={() => void handleRefreshEnv()}
                        className="h-8 px-3 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[12px] text-[var(--text-primary)] flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        <ArrowClockwise size={13} className={refreshingEnv ? 'animate-spin' : ''} />
                        <span>重新检测</span>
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
                          ? '三项核心引擎均命中「内置零依赖」静态组件，无需安装 Homebrew 或终端命令行工具。'
                          : allReady
                            ? '核心解析与封装组件均已就绪，随时可以开始高速下载与直播录制。'
                            : '检测到部分底层组件缺失，完成引导后可在「设置与诊断」中一键补齐或指定路径。'}
                      </span>
                    </div>

                    {/* 3-tool grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {binaryRows.map((tool) => {
                        const badge = getBinarySourceBadge(tool.source, 'onboarding');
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
                              {tool.version ? `v${tool.version.replace(/^v/i, '')}` : ready ? '已就绪' : '未检测到'}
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
                              macOS 系统代理状态
                            </div>
                            <div className="text-[11.5px] text-[var(--text-muted)] font-mono-tabular truncate">
                              {env?.resolvedSystemProxy
                                ? `已自动检测: ${env.resolvedSystemProxy}`
                                : '未检测到系统全局代理（默认直连，后续可自定义）'}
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
                          {env?.resolvedSystemProxy ? '自动跟随' : '系统直连'}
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
                                默认保存目录
                              </span>
                              <span className="text-[11px] font-mono-tabular px-2 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-secondary)]">
                                剩余可用 {diskFreeBytes !== undefined ? formatBytes(diskFreeBytes) : '检测中'}
                                {diskTotalBytes ? ` / ${formatBytes(diskTotalBytes)}` : ''}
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
                          <span>更改目录</span>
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
                        零摩擦捕获与桌面集成
                      </h3>
                      <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
                        配置剪贴板识别、系统通知提醒与浏览器伴生扩展，随时可在设置页修改
                      </p>
                    </div>

                    {/* Desktop switches */}
                    <div className="rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)] px-4">
                      <div className="py-3 flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-[var(--text-primary)]">
                            剪贴板自动捕获链接
                          </div>
                          <div className="text-[11.5px] text-[var(--text-muted)]">
                            复制 X、YouTube 或 Twitch 网址时，窗口顶部浮现一键解析胶囊
                          </div>
                        </div>
                        <Switch
                          checked={settings.clipboardMonitor}
                          onChange={(val) => void handleToggleSetting({ clipboardMonitor: val })}
                          ariaLabel="剪贴板自动捕获链接"
                        />
                      </div>

                      <div className="py-3 space-y-2">
                        <div className="flex items-center justify-between gap-4">
                          <div className="min-w-0">
                            <div className="text-[13px] font-medium text-[var(--text-primary)]">
                              macOS 原生系统通知
                            </div>
                            <div className="text-[11.5px] text-[var(--text-muted)]">
                              下载完成、任务失败或监控主播开播时即时推送桌面通知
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
                              onChange={(val) =>
                                void handleToggleSetting({ notificationsEnabled: val })
                              }
                              ariaLabel="macOS 原生系统通知"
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
                            关闭窗口时保留在菜单栏
                          </div>
                          <div className="text-[11.5px] text-[var(--text-muted)]">
                            点击红色关闭按钮后隐藏界面，在后台持续下载与监控主播开播
                          </div>
                        </div>
                        <Switch
                          checked={settings.closeToTray}
                          onChange={(val) => void handleToggleSetting({ closeToTray: val })}
                          ariaLabel="关闭窗口时保留在菜单栏"
                        />
                      </div>
                    </div>

                    {/* Companion browser extension quick guide card */}
                    <div className="p-4 rounded-xl bg-black/75 border border-[var(--accent-border)] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <PuzzlePiece size={16} weight="fill" className="text-[var(--accent)] shrink-0" />
                          <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                            浏览器伴生扩展（一键传链接与站点 Cookie）
                          </span>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-mono-tabular ${
                            env?.bridgeRunning
                              ? 'bg-[var(--success-soft)] border border-[var(--success-border)] text-[var(--success-text)]'
                              : 'bg-[var(--bg-control)] border border-[var(--border-default)] text-[var(--text-muted)]'
                          }`}
                        >
                          {env?.bridgeRunning
                            ? `Bridge 运行中 · 127.0.0.1:${env.bridgePort || settings.bridgePort}`
                            : 'Bridge 未启用'}
                        </span>
                      </div>

                      <p className="text-[11.5px] text-[var(--text-muted)] leading-relaxed">
                        安装随附 Chrome / Edge 扩展后，可在浏览器页面一键发送当前链接与登录态 Cookie 至 XCast，彻底告别 macOS 钥匙串重复弹窗。
                      </p>

                      {/* Pairing token quick copy */}
                      <div className="p-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-[10.5px] text-[var(--text-muted)]">32 位本地配对码</div>
                          <div className="text-[12px] font-mono-tabular text-[var(--text-primary)] truncate select-text mt-0.5">
                            {showToken
                              ? settings.bridgeToken || '尚未生成'
                              : maskBridgeToken(settings.bridgeToken)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setShowToken((v) => !v)}
                            className="h-7 px-2 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11.5px] text-[var(--text-secondary)] flex items-center gap-1 transition-colors"
                          >
                            {showToken ? <EyeSlash size={13} /> : <Eye size={13} />}
                            <span>{showToken ? '隐藏' : '显示'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={!settings.bridgeToken}
                            onClick={() => void handleCopyToken()}
                            className="h-7 px-2.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[11.5px] font-semibold flex items-center gap-1 transition-colors disabled:opacity-45"
                          >
                            {copiedToken ? <Check size={13} weight="bold" /> : <Copy size={13} />}
                            <span>{copiedToken ? '已复制' : '复制配对码'}</span>
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <span className="text-[11px] text-[var(--text-muted)]">
                          在浏览器扩展管理页开启「开发者模式」并加载解压目录即可使用
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleOpenExtensionFolder()}
                          className="h-8 px-3 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                        >
                          <ArrowSquareOut size={14} />
                          <span>在访达中打开扩展目录</span>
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
                        隐私政策与合规声明
                      </h3>
                      <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
                        开始使用前，请确认您已了解 XCast 的本地数据隐私机制与个人合法使用边界
                      </p>
                    </div>

                    <div className="space-y-3">
                      <div className="p-4 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2">
                        <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
                          <LockKey size={15} className="text-[var(--accent)] shrink-0" />
                          <span>本地隐私与零上传承诺</span>
                        </div>
                        <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed">
                          您的 Cookie 凭证、下载历史、监控列表与本地配对码 100% 仅保存在本机磁盘，零云端上传、零第三方追踪。浏览器伴生扩展通信仅监听本机回环地址 <code className="px-1 py-0.5 rounded bg-[var(--bg-control)] font-mono-tabular text-[11px]">127.0.0.1</code>，强制校验 32 位配对码与扩展来源，临时 Cookie 文件以 <code className="px-1 py-0.5 rounded bg-[var(--bg-control)] font-mono-tabular text-[11px]">0600</code> 权限落盘并在任务完成后自动销毁。
                        </p>
                      </div>

                      <div className="p-4 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2">
                        <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
                          <Scales size={15} className="text-[var(--accent)] shrink-0" />
                          <span>个人合法存档与版权合规声明</span>
                        </div>
                        <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed">
                          XCast 仅作为本地流媒体解析与离线存档工具，不内置或托管任何媒体资源。请仅对您拥有合法访问权限、获创作者授权或适用法律允许合理使用的内容进行个人备份与学习研究；严禁用于绕过 DRM 版权加密保护、未授权商业再分发或违反目标平台条款的用途。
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
                        我已阅读并同意上述本地隐私承诺与版权合规声明，承诺仅将 XCast 用于个人合法存档用途。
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
                    <span>上一步</span>
                  </button>
                ) : (
                  <span className="text-[11.5px] text-[var(--text-muted)] font-mono-tabular">
                    步骤 {step} / 3
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                {step > 1 && (
                  <span className="text-[11.5px] text-[var(--text-muted)] font-mono-tabular">
                    步骤 {step} / 3
                  </span>
                )}

                {step < 3 ? (
                  <button
                    type="button"
                    onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
                    className="h-9 px-4 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12.5px] font-semibold flex items-center gap-1.5 transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                  >
                    <span>下一步</span>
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
                    <span>{submitting ? '正在保存...' : '开始使用 XCast'}</span>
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
