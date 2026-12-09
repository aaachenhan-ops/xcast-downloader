import React, { useMemo } from 'react';
import { motion } from 'motion/react';
import {
  Broadcast,
  Queue,
  Radio,
  SlidersHorizontal,
  Cookie,
  Globe,
  CheckCircle,
  WarningCircle,
  HardDrive,
  ArrowUpRight,
  Sun,
  Moon,
} from '@phosphor-icons/react';
import {
  AppSettings,
  AppUpdateState,
  DiskSpaceInfo,
  DownloadTask,
  EnvironmentInfo,
  ThemeMode,
  WatchlistItem,
} from '../../electron/types';
import { browserLabel, formatBytes, formatSpeed, parseSpeedToBps } from '../utils/format';
import { useI18n } from '../i18n';

export type NavTab = 'capture' | 'queue' | 'watchlist' | 'settings';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  tasks: DownloadTask[];
  watchers: WatchlistItem[];
  diskSpace: DiskSpaceInfo | null;
  env: EnvironmentInfo | null;
  settings: AppSettings | null;
  appUpdateState?: AppUpdateState | null;
  resolvedTheme: 'light' | 'dark';
  themeMode: ThemeMode;
  onToggleTheme: () => void;
  onToggleLanguage: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  tasks,
  watchers,
  diskSpace,
  env,
  settings,
  appUpdateState,
  resolvedTheme,
  themeMode,
  onToggleTheme,
  onToggleLanguage,
}) => {
  const { lang, isEn, t } = useI18n();
  const telemetry = useMemo(() => {
    let downloading = 0;
    let recording = 0;
    let queued = 0;
    let finalizing = 0;
    let paused = 0;
    let totalSpeedBps = 0;
    let progressSum = 0;
    let progressCount = 0;

    for (const t of tasks) {
      if (t.status === 'downloading') {
        downloading += 1;
        totalSpeedBps += parseSpeedToBps(t.speed);
        progressSum += Math.min(100, Math.max(0, t.progress || 0));
        progressCount += 1;
      } else if (t.status === 'recording') {
        recording += 1;
        totalSpeedBps += parseSpeedToBps(t.speed);
      } else if (t.status === 'queued') {
        queued += 1;
      } else if (t.status === 'finalizing') {
        finalizing += 1;
        progressSum += 100;
        progressCount += 1;
      } else if (t.status === 'paused') {
        paused += 1;
      }
    }

    const activeCount = downloading + recording + queued + finalizing;
    const avgProgress = progressCount > 0 ? progressSum / progressCount : 0;

    return {
      downloading,
      recording,
      queued,
      finalizing,
      paused,
      activeCount,
      totalSpeedBps,
      avgProgress,
    };
  }, [tasks]);

  const enabledWatcherCount = useMemo(
    () => watchers.filter((w) => w.enabled).length,
    [watchers]
  );
  const recordingWatcherCount = useMemo(
    () => watchers.filter((w) => w.status === 'recording').length,
    [watchers]
  );

  const toolsReady = Boolean(env?.ytdlpPath && env?.ffmpegPath);
  const bundledReady =
    toolsReady && env?.ytdlpSource === 'bundled' && env?.ffmpegSource === 'bundled';
  const ytdlpOutdated = Boolean(env?.ytdlpOutdated);
  const appUpdateReady =
    appUpdateState?.status === 'available' || appUpdateState?.status === 'downloaded';
  const needsAttention = !toolsReady || ytdlpOutdated || appUpdateReady;

  const navItems: Array<{
    id: NavTab;
    label: string;
    shortcut: string;
    icon: React.ReactNode;
    badge?: number;
    badgeLive?: boolean;
    dotAlert?: boolean;
  }> = [
    {
      id: 'capture',
      label: t('链接捕获', 'Capture'),
      shortcut: '⌘1',
      icon: <Broadcast size={17} weight={activeTab === 'capture' ? 'fill' : 'regular'} />,
    },
    {
      id: 'queue',
      label: t('任务与历史', 'Queue & History'),
      shortcut: '⌘2',
      icon: <Queue size={17} weight={activeTab === 'queue' ? 'fill' : 'regular'} />,
      badge: telemetry.activeCount > 0 ? telemetry.activeCount : undefined,
      badgeLive: telemetry.recording > 0,
    },
    {
      id: 'watchlist',
      label: t('开播监控', 'Live Watchlist'),
      shortcut: '⌘3',
      icon: <Radio size={17} weight={activeTab === 'watchlist' ? 'fill' : 'regular'} />,
      badge:
        recordingWatcherCount > 0
          ? recordingWatcherCount
          : enabledWatcherCount > 0
            ? enabledWatcherCount
            : undefined,
      badgeLive: recordingWatcherCount > 0,
    },
    {
      id: 'settings',
      label: t('偏好与诊断', 'Preferences'),
      shortcut: '⌘4',
      icon: <SlidersHorizontal size={17} weight={activeTab === 'settings' ? 'fill' : 'regular'} />,
      dotAlert: needsAttention,
    },
  ];

  const cookieLabel =
    !settings || settings.cookieMode === 'none'
      ? t('未用凭证', 'No Cookie')
      : settings.cookieMode === 'browser'
        ? browserLabel(settings.cookieBrowser)
        : 'cookies.txt';

  const proxyLabel =
    !settings || settings.proxyMode === 'system'
      ? env?.resolvedSystemProxy
        ? t('系统代理', 'Sys Proxy')
        : t('系统直连', 'Direct')
      : settings.proxyMode === 'custom'
        ? t('自定义代理', 'Proxy')
        : t('强制直连', 'Direct');

  const diskFreeBytes = diskSpace?.availableBytes ?? diskSpace?.freeBytes;
  const diskTotalBytes = diskSpace?.totalBytes ?? 0;
  const diskUsedRatio =
    diskFreeBytes !== undefined && diskTotalBytes > 0
      ? Math.min(100, Math.max(0, ((diskTotalBytes - diskFreeBytes) / diskTotalBytes) * 100))
      : 0;
  const minSafeBytes = Math.max(256, settings?.minFreeSpaceMB || 1024) * 1024 * 1024;
  const diskCritical = diskFreeBytes !== undefined && diskFreeBytes < minSafeBytes;
  const diskWarning =
    !diskCritical &&
    diskFreeBytes !== undefined &&
    diskFreeBytes < Math.max(minSafeBytes * 2, 10 * 1024 * 1024 * 1024);

  const summaryParts: string[] = [];
  if (telemetry.downloading > 0) {
    summaryParts.push(
      isEn ? `${telemetry.downloading} downloading` : `${telemetry.downloading} 下载`
    );
  }
  if (telemetry.recording > 0) {
    summaryParts.push(
      isEn ? `${telemetry.recording} recording` : `${telemetry.recording} 录制`
    );
  }
  if (telemetry.finalizing > 0) {
    summaryParts.push(
      isEn ? `${telemetry.finalizing} muxing` : `${telemetry.finalizing} 封装`
    );
  }
  if (telemetry.queued > 0) {
    summaryParts.push(isEn ? `${telemetry.queued} queued` : `${telemetry.queued} 排队`);
  }

  return (
    <aside className="w-[228px] shrink-0 mac-sidebar border-r border-[var(--border-subtle)] flex flex-col select-none">
      {/* Top 88px header flush with page headers + traffic lights clearance + Light/Dark pill */}
      <div className="app-drag h-[88px] shrink-0 pt-3.5 pb-3 px-4 border-b border-[var(--border-subtle)] flex flex-col justify-between">
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={onToggleLanguage}
            title={isEn ? 'Switch to Simplified Chinese' : '切换为英文界面 (English)'}
            className="app-no-drag px-2 py-1 rounded-full bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-[10.5px] font-semibold font-mono-tabular transition-all active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
          >
            {isEn ? '中' : 'EN'}
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            title={
              themeMode === 'system'
                ? t(
                    `当前跟随系统 (${resolvedTheme === 'dark' ? '深色' : '浅色'})，点击切换外观`,
                    `Following system (${resolvedTheme}), click to toggle`
                  )
                : t(
                    `点击切换为${resolvedTheme === 'dark' ? '浅色原生' : '深色原生'}外观`,
                    `Switch to ${resolvedTheme === 'dark' ? 'Light' : 'Dark'} mode`
                  )
            }
            className="app-no-drag px-2.5 py-1 rounded-full bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-[11px] font-medium flex items-center gap-1 transition-all active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
          >
            {resolvedTheme === 'dark' ? (
              <>
                <Sun size={12} weight="bold" />
                <span>{t('浅色', 'Light')}</span>
              </>
            ) : (
              <>
                <Moon size={12} weight="bold" />
                <span>{t('深色', 'Dark')}</span>
              </>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2.5 min-w-0 px-0.5">
          <div className="w-8 h-8 rounded-[10px] bg-[var(--accent)] text-white shadow-[var(--shadow-accent)] flex items-center justify-center shrink-0">
            <Broadcast size={16} weight="bold" />
          </div>
          <div className="min-w-0">
            <div className="text-[15px] font-semibold tracking-tight text-[var(--text-primary)] leading-tight">
              XCast
            </div>
            <div className="text-[11px] text-[var(--text-muted)] leading-tight mt-0.5 truncate">
              Media Studio
            </div>
          </div>
        </div>
      </div>

      {/* Native macOS Sidebar Navigation */}
      <nav className="flex-1 px-3 py-3.5 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`app-no-drag group relative w-full flex items-center justify-between px-3 py-2.5 rounded-[11px] text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                isActive
                  ? 'text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-control)]'
              }`}
            >
              {isActive && (
                <motion.div
                  layoutId="sidebar-active-pill"
                  transition={{ type: 'spring', stiffness: 440, damping: 34 }}
                  className="absolute inset-0 rounded-[11px] bg-[var(--accent)] shadow-[var(--shadow-accent)]"
                />
              )}

              <span className="relative z-10 flex items-center gap-2.5 whitespace-nowrap min-w-0">
                <span
                  className={
                    isActive
                      ? 'text-white'
                      : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                  }
                >
                  {item.icon}
                </span>
                <span className="truncate">{item.label}</span>
              </span>

              <span className="relative z-10 flex items-center gap-1.5 shrink-0">
                {item.dotAlert && (
                  <span
                    title={
                      !toolsReady
                        ? t('底层工具缺失', 'Core binaries missing')
                        : ytdlpOutdated
                          ? t('yt-dlp 版本过旧，建议升级', 'yt-dlp is outdated, update recommended')
                          : t('XCast 有新版本可用', 'XCast update available')
                    }
                    className={`w-2 h-2 rounded-full ${
                      isActive
                        ? 'bg-white'
                        : !toolsReady
                          ? 'bg-[var(--warning)]'
                          : ytdlpOutdated
                            ? 'bg-[var(--danger)]'
                            : 'bg-[var(--accent)]'
                    }`}
                  />
                )}

                {item.badge !== undefined ? (
                  <span
                    className={`font-mono-tabular text-[11px] px-1.5 py-0.5 rounded-full flex items-center gap-1 leading-none font-semibold ${
                      isActive
                        ? 'bg-white/25 text-white'
                        : item.badgeLive
                          ? 'bg-[var(--live-soft)] text-[var(--live-text)] border border-[var(--live-border)]'
                          : 'bg-[var(--bg-control)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {item.badgeLive && (
                      <span
                        className={`w-1.5 h-1.5 rounded-full animate-pulse ${
                          isActive ? 'bg-white' : 'bg-[var(--live)]'
                        }`}
                      />
                    )}
                    {item.badge}
                  </span>
                ) : (
                  <kbd
                    className={`text-[10px] font-mono-tabular opacity-0 group-hover:opacity-100 transition-opacity ${
                      isActive ? 'text-white/80' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {item.shortcut}
                  </kbd>
                )}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Bottom Floating Native Glass Telemetry Cards */}
      <div className="p-3 border-t border-[var(--border-subtle)] space-y-2 text-[11.5px]">
        {telemetry.activeCount > 0 && (
          <button
            type="button"
            onClick={() => onSelectTab('queue')}
            className="w-full text-left p-3 rounded-[14px] bg-[var(--bg-surface)]/90 border border-[var(--accent-border)] shadow-[var(--shadow-card)] hover:border-[var(--accent)] transition-all space-y-1.5 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[var(--text-primary)] font-medium">
                <span
                  className={`w-2 h-2 rounded-full animate-pulse ${
                    telemetry.recording > 0 ? 'bg-[var(--live)]' : 'bg-[var(--success)]'
                  }`}
                />
                <span className="font-mono-tabular text-[var(--accent)] font-semibold">
                  {telemetry.totalSpeedBps > 0
                    ? formatSpeed(telemetry.totalSpeedBps, lang)
                    : t('准备中', 'Starting')}
                </span>
              </span>
              <ArrowUpRight size={12} className="text-[var(--text-muted)]" />
            </div>

            <div className="text-[11px] text-[var(--text-muted)] truncate font-mono-tabular">
              {summaryParts.join(' · ')}
            </div>

            <div className="h-[3px] w-full rounded-full bg-[var(--bg-control)] overflow-hidden">
              {telemetry.downloading > 0 || telemetry.finalizing > 0 ? (
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(0, telemetry.avgProgress))}%` }}
                />
              ) : telemetry.recording > 0 ? (
                <div className="h-full w-full rounded-full bg-[var(--live)] animate-pulse" />
              ) : (
                <div className="h-full w-0 rounded-full bg-[var(--accent)]" />
              )}
            </div>
          </button>
        )}

        <button
          type="button"
          onClick={() => onSelectTab('settings')}
          className="w-full text-left p-3 rounded-[14px] bg-[var(--bg-surface)]/85 border border-[var(--border-subtle)] shadow-[var(--shadow-card)] hover:border-[var(--border-default)] transition-all space-y-2 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
        >
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-1.5">
              <span className="flex items-center gap-1.5 text-[var(--text-muted)]">
                <HardDrive size={12} className="shrink-0" />
                <span>{t('磁盘可用', 'Disk Free')}</span>
              </span>
              <span
                className={`font-mono-tabular font-semibold ${
                  diskCritical
                    ? 'text-[var(--danger-text)]'
                    : diskWarning
                      ? 'text-[var(--warning-text)]'
                      : 'text-[var(--text-primary)]'
                }`}
              >
                {diskFreeBytes !== undefined
                  ? formatBytes(diskFreeBytes, lang)
                  : t('检测中', 'Checking')}
              </span>
            </div>

            <div className="h-[4px] w-full rounded-full bg-[var(--bg-control)] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  diskCritical
                    ? 'bg-[var(--danger)]'
                    : diskWarning
                      ? 'bg-[var(--warning)]'
                      : 'bg-[var(--accent)]'
                }`}
                style={{ width: `${diskUsedRatio}%` }}
              />
            </div>

            {diskCritical && (
              <div className="text-[10.5px] text-[var(--danger-text)] leading-tight">
                {t('空间不足，直播录制可能中断', 'Low disk space, live recording may stop')}
              </div>
            )}
          </div>

          <div className="h-px bg-[var(--border-subtle)]" />

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[var(--text-muted)]">{t('核心引擎', 'Engine')}</span>
              {!toolsReady ? (
                <span className="flex items-center gap-1 font-medium text-[var(--warning-text)]">
                  <WarningCircle size={12} weight="fill" />
                  <span>{t('需检查', 'Check')}</span>
                </span>
              ) : appUpdateState?.status === 'downloaded' ? (
                <span className="flex items-center gap-1 font-medium text-[var(--accent)]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" />
                  <span>{t('更新待重启', 'Update Ready')}</span>
                </span>
              ) : ytdlpOutdated ? (
                <span className="flex items-center gap-1 font-medium text-[var(--danger-text)]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--danger)]" />
                  <span>{t('yt-dlp 可升级', 'yt-dlp Update')}</span>
                </span>
              ) : (
                <span className="flex items-center gap-1 font-semibold text-[var(--success-text)]">
                  <CheckCircle size={12} weight="fill" />
                  <span>{bundledReady ? t('内置就绪', 'Bundled') : t('就绪', 'Ready')}</span>
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
              <span className="flex items-center gap-1 truncate min-w-0">
                <Cookie size={11} className="shrink-0" />
                <span className="truncate">{cookieLabel}</span>
              </span>
              <span className="flex items-center gap-1 shrink-0">
                <Globe size={11} className="shrink-0" />
                <span>{proxyLabel}</span>
              </span>
            </div>
          </div>
        </button>
      </div>
    </aside>
  );
};
