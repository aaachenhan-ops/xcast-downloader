import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  FolderOpen,
  Play,
  Pause,
  StopCircle,
  XCircle,
  ArrowClockwise,
  Trash,
  TerminalWindow,
  FilmSlate,
  MusicNote,
  Queue as QueueIcon,
  MagnifyingGlass,
  Copy,
  X,
  Wrench,
  Scissors,
  ShieldCheck,
} from '@phosphor-icons/react';
import { AppLanguage, DownloadTask, PlatformId, TaskStatus } from '../../electron/types';
import {
  cleanIpcError,
  copyToClipboard,
  detectPlatformId,
  detectPlatformTag,
  formatBytes,
  formatDuration,
  formatRelativeTime,
} from '../utils/format';
import { ConfirmDialogOptions } from './ConfirmDialog';
import { ToastItem } from './ToastContainer';
import { useI18n } from '../i18n';

interface QueueViewProps {
  tasks: DownloadTask[];
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onStopAndSave: (taskId: string) => Promise<void>;
  onPause: (taskId: string) => Promise<void>;
  onResume: (taskId: string) => Promise<void>;
  onPauseAll: () => Promise<void>;
  onResumeAll: () => Promise<void>;
  onCancel: (taskId: string) => Promise<void>;
  onRetry: (taskId: string) => Promise<void>;
  onRetryAllInterrupted: () => Promise<number>;
  onDelete: (taskId: string, moveToTrash?: boolean) => Promise<void>;
  onClearFinished: () => Promise<void>;
  onGoCapture: () => void;
  onGoSettings: () => void;
  onConfirm: (
    options: ConfirmDialogOptions
  ) => Promise<{ confirmed: boolean; checkboxChecked: boolean }>;
  onToast: (toast: Omit<ToastItem, 'id'>) => void;
}

type FilterTab = 'all' | 'active' | 'live' | 'completed' | 'failed';

function getStatusBadge(status: TaskStatus, lang: AppLanguage): { label: string; cls: string } {
  const isEn = lang === 'en';
  switch (status) {
    case 'queued':
      return {
        label: isEn ? 'Queued' : '排队中',
        cls: 'bg-[var(--bg-control)] text-[var(--text-secondary)] border-[var(--border-default)]',
      };
    case 'downloading':
      return {
        label: isEn ? 'Downloading' : '下载中',
        cls: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]',
      };
    case 'recording':
      return {
        label: isEn ? 'Recording' : '直播录制中',
        cls: 'bg-[var(--live-soft)] text-[var(--danger-text)] border-[var(--danger-border)]',
      };
    case 'finalizing':
      return {
        label: isEn ? 'Finalizing' : '正在封装',
        cls: 'bg-[var(--warning-soft)] text-[var(--warning-text)] border-[var(--warning-border)]',
      };
    case 'paused':
      return {
        label: isEn ? 'Paused' : '已暂停',
        cls: 'bg-[var(--bg-control)] text-[var(--text-primary)] border-[var(--border-default)]',
      };
    case 'completed':
      return {
        label: isEn ? 'Completed' : '已完成',
        cls: 'bg-[var(--success-soft)] text-[var(--success-text)] border-[var(--success-border)]',
      };
    case 'failed':
      return {
        label: isEn ? 'Failed' : '失败',
        cls: 'bg-[var(--live-soft)] text-[var(--danger-text)] border-[var(--danger-border)]',
      };
    case 'canceled':
    default:
      return {
        label: isEn ? 'Canceled' : '已取消',
        cls: 'bg-[var(--bg-control)] text-[var(--text-muted)] border-[var(--border-default)]',
      };
  }
}

interface ErrorDiagnosis {
  advice: string;
  actionLabel: string;
  actionKind: 'settings' | 'logs';
}

function diagnoseTaskError(error: string | undefined, lang: AppLanguage): ErrorDiagnosis | null {
  if (!error) return null;
  const isEn = lang === 'en';
  const lower = error.toLowerCase();
  if (/cookie|401|403|login|sign in|nsfw|age|登录|年龄|凭证|私有|受保护|auth/.test(lower)) {
    return {
      advice: isEn
        ? 'This media may require authentication. Try switching browser cookies or importing cookies.txt.'
        : '该内容可能需要登录身份，建议切换浏览器 Cookie 或导入 cookies.txt。',
      actionLabel: isEn ? 'Configure Cookies' : '配置 Cookie',
      actionKind: 'settings',
    };
  }
  if (
    /proxy|代理|timeout|timed out|超时|econnrefused|network|tls|ssl|socket|连接失败|reset/.test(
      lower
    )
  ) {
    return {
      advice: isEn
        ? 'Network or proxy connection failed. Check your proxy port or system proxy settings.'
        : '网络连接或代理通道异常，请核对代理端口或切换系统代理模式。',
      actionLabel: isEn ? 'Check Proxy' : '检查代理',
      actionKind: 'settings',
    };
  }
  if (/enospc|no space|磁盘|空间不足|disk/.test(lower)) {
    return {
      advice: isEn
        ? 'Insufficient free disk space. Free up space or select another download folder.'
        : '目标磁盘可用空间不足，请清理空间或更换默认保存目录。',
      actionLabel: isEn ? 'Change Folder' : '更改目录',
      actionKind: 'settings',
    };
  }
  if (/429|rate limit|too many requests|限流|频繁/.test(lower)) {
    return {
      advice: isEn
        ? 'Rate limited by platform. Lower concurrent downloads or retry later.'
        : '触发平台速率限制，建议降低并发任务数或稍后重试。',
      actionLabel: isEn ? 'Adjust Concurrency' : '调整并发',
      actionKind: 'settings',
    };
  }
  if (/ffmpeg|ffprobe|合并|封装/.test(lower)) {
    return {
      advice: isEn
        ? 'Muxing or transcoding requires ffmpeg. Check your toolchain configuration.'
        : '音视频合并或封装依赖 ffmpeg，请检查工具链配置。',
      actionLabel: isEn ? 'Check Toolchain' : '检查工具链',
      actionKind: 'settings',
    };
  }
  return {
    advice: isEn
      ? 'Expand live logs to inspect detailed engine output.'
      : '可展开实时日志查看底层输出详情以定位原因。',
    actionLabel: isEn ? 'View Logs' : '展开日志',
    actionKind: 'logs',
  };
}

const INITIAL_VISIBLE_TASKS = 30;
const VISIBLE_TASKS_STEP = 40;

const TaskThumbnail: React.FC<{ src?: string; audioOnly?: boolean }> = React.memo(({ src, audioOnly }) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  return (
    <div className="w-[104px] aspect-video rounded-lg overflow-hidden bg-[var(--bg-subtle)] border border-[var(--border-subtle)] shrink-0 flex items-center justify-center">
      {src && !failed ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : audioOnly ? (
        <MusicNote size={20} className="text-[var(--text-muted)]" />
      ) : (
        <FilmSlate size={20} className="text-[var(--text-muted)]" />
      )}
    </div>
  );
});

const TaskLogDrawer: React.FC<{
  logs: string[];
  isActive: boolean;
  onCopyLogs: () => void;
}> = React.memo(({ logs, isActive, onCopyLogs }) => {
  const { t } = useI18n();
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isActive && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [isActive, logs.length]);

  return (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.14 }}
      className="overflow-hidden"
    >
      <div className="bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <span className="font-mono-tabular">
            {t(`实时日志 (${logs.length} 行)`, `Live Logs (${logs.length} lines)`)}
          </span>
          <button
            type="button"
            disabled={logs.length === 0}
            onClick={onCopyLogs}
            className="flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--accent)] disabled:opacity-40 transition-colors"
          >
            <Copy size={12} />
            <span>{t('复制日志', 'Copy Logs')}</span>
          </button>
        </div>
        <div
          ref={scrollRef}
          className="p-3 max-h-44 overflow-y-auto scrollbar-stable font-mono-tabular text-[11px] text-[var(--text-muted)] space-y-1 select-text"
        >
          {logs.length === 0 ? (
            <div className="text-[var(--text-muted)]">{t('暂无日志输出', 'No log output yet')}</div>
          ) : (
            logs.map((line, i) => (
              <div key={i} className="break-all leading-relaxed">
                {line}
              </div>
            ))
          )}
        </div>
      </div>
    </motion.div>
  );
});

interface TaskCardProps {
  task: DownloadTask;
  lang: AppLanguage;
  now: number;
  showLogs: boolean;
  onStopAndSave: (taskId: string) => void;
  onPause: (taskId: string) => void;
  onResume: (taskId: string) => void;
  onConfirmCancel: (task: DownloadTask) => void;
  onRetry: (taskId: string) => void;
  onOpenFile: (filePath: string) => void;
  onRevealInFinder: (filePath: string) => void;
  onCopyUrl: (url: string) => void;
  onCopyLogs: (logs: string[]) => void;
  onToggleLogs: (taskId: string) => void;
  onOpenLogs: (taskId: string) => void;
  onConfirmDelete: (task: DownloadTask) => void;
  onGoSettings: () => void;
}

const TaskCard: React.FC<TaskCardProps> = React.memo(
  ({
    task,
    lang,
    now,
    showLogs,
    onStopAndSave,
    onPause,
    onResume,
    onConfirmCancel,
    onRetry,
    onOpenFile,
    onRevealInFinder,
    onCopyUrl,
    onCopyLogs,
    onToggleLogs,
    onOpenLogs,
    onConfirmDelete,
    onGoSettings,
  }) => {
    const t = useCallback((zh: string, en: string) => (lang === 'en' ? en : zh), [lang]);
    const badge = getStatusBadge(task.status, lang);
    const isRecording = task.status === 'recording';
    const isDownloading = task.status === 'downloading';
    const isFinalizing = task.status === 'finalizing';
    const isQueued = task.status === 'queued';
    const isPaused = task.status === 'paused';
    const isLiveActive = isDownloading || isRecording || isFinalizing;
    const showProgressTrack = isDownloading || isFinalizing || isQueued || isPaused;
    const canDelete = !isLiveActive && !isQueued;
    const diagnosis = task.status === 'failed' ? diagnoseTaskError(task.error, lang) : null;
    const platformTag = detectPlatformTag(task.url, lang);
    const progressRatio = Math.min(1, Math.max(0, (task.progress || 0) / 100));

    return (
      <div className="mac-card task-card-item p-4 space-y-3">
        {/* Two-tier responsive card for 920px+ */}
        <div className="flex items-start gap-3.5">
          <TaskThumbnail src={task.thumbnail} audioOnly={task.audioOnly} />

          <div className="flex-1 min-w-0 space-y-2">
            {/* Tier 1: Status + Title + Primary CTA */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium border flex items-center gap-1.5 leading-tight ${badge.cls}`}
                  >
                    {isRecording && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--live)] animate-pulse" />
                    )}
                    {badge.label}
                  </span>
                  <span className="text-[11px] text-[var(--accent)] px-1.5 py-0.5 rounded bg-[var(--accent-soft)] border border-[var(--accent-border)]">
                    {platformTag}
                  </span>
                  <span className="text-[11px] text-[var(--text-secondary)] px-1.5 py-0.5 rounded bg-[var(--bg-control)]">
                    {task.formatLabel}
                  </span>
                  {(task.clipStart || task.clipEnd) && (
                    <span className="text-[11px] text-[var(--accent)] px-1.5 py-0.5 rounded bg-[var(--accent-soft)] flex items-center gap-1 font-mono-tabular">
                      <Scissors size={11} />
                      <span>
                        {task.clipStart || '00:00'} &gt; {task.clipEnd || t('结尾', 'End')}
                      </span>
                    </span>
                  )}
                  {task.sponsorBlock && (
                    <span className="text-[11px] text-[var(--success-text)] px-1.5 py-0.5 rounded bg-[var(--success-soft)] flex items-center gap-1">
                      <ShieldCheck size={11} />
                      <span>{t('去广告', 'SponsorBlock')}</span>
                    </span>
                  )}
                  {task.uploader && (
                    <span className="text-[11.5px] text-[var(--text-muted)] truncate max-w-[160px]">
                      {task.uploader}
                    </span>
                  )}
                  <span className="text-[11px] text-[var(--text-muted)] font-mono-tabular">
                    {formatRelativeTime(task.createdAt, now, lang)}
                  </span>
                </div>

                <div
                  className="text-[13.5px] font-medium text-[var(--text-primary)] truncate select-text"
                  title={task.title}
                >
                  {task.title}
                </div>
              </div>

              {/* Primary CTA only on top-right */}
              <div className="flex items-center gap-1.5 shrink-0">
                {isRecording && (
                  <button
                    type="button"
                    onClick={() => onStopAndSave(task.id)}
                    className="h-8 px-3 rounded-lg bg-[var(--live)] hover:bg-[var(--live-hover)] text-white shadow-sm text-[12px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                  >
                    <StopCircle size={15} weight="fill" />
                    <span>{t('停止并保存', 'Stop & Save')}</span>
                  </button>
                )}

                {(isDownloading || isQueued) && (
                  <>
                    {!task.isLive && (
                      <button
                        type="button"
                        title={t('暂停任务', 'Pause task')}
                        onClick={() => onPause(task.id)}
                        className="h-8 px-2.5 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap"
                      >
                        <Pause size={13} weight="fill" />
                        <span>{t('暂停', 'Pause')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      title={t('取消任务', 'Cancel task')}
                      onClick={() => onConfirmCancel(task)}
                      className="h-8 px-2.5 rounded-lg bg-[var(--bg-control)]/70 hover:bg-[var(--danger-soft)] text-[var(--text-secondary)] hover:text-[var(--danger-text)] text-[12px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap"
                    >
                      <XCircle size={14} />
                      <span>{t('取消', 'Cancel')}</span>
                    </button>
                  </>
                )}

                {isPaused && (
                  <button
                    type="button"
                    onClick={() => onResume(task.id)}
                    className="h-8 px-3 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98]"
                  >
                    <Play size={13} weight="fill" />
                    <span>{t('继续', 'Resume')}</span>
                  </button>
                )}

                {task.status === 'completed' && task.outputPath && (
                  <button
                    type="button"
                    onClick={() => onOpenFile(task.outputPath!)}
                    className="h-8 px-3 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98]"
                  >
                    <Play size={13} weight="fill" />
                    <span>{t('播放', 'Play')}</span>
                  </button>
                )}

                {(task.status === 'failed' || task.status === 'canceled') && (
                  <button
                    type="button"
                    onClick={() => onRetry(task.id)}
                    className="h-8 px-3 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98]"
                  >
                    <ArrowClockwise size={13} weight="bold" />
                    <span>{t('重试', 'Retry')}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Tier 2: Progress / Metrics / Error + Secondary compact icon actions */}
            <div className="flex items-end justify-between gap-3">
              <div className="flex-1 min-w-0 space-y-1.5">
                {showProgressTrack && (
                  <div className="space-y-1.5">
                    <div className="h-1.5 w-full rounded-full bg-[var(--bg-control)] overflow-hidden">
                      {isQueued ? (
                        <div className="h-full w-0 rounded-full" />
                      ) : isFinalizing ? (
                        <div className="h-full w-full rounded-full finalizing-bar" />
                      ) : (
                        <div
                          className={`h-full w-full rounded-full progress-fill transition-transform duration-200 ${
                            isPaused ? 'bg-[var(--text-muted)]' : 'bg-[var(--accent)]'
                          }`}
                          style={{
                            transform: `scaleX(${progressRatio})`,
                          }}
                        />
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-0.5 text-[11.5px] text-[var(--text-muted)] font-mono-tabular">
                      <span>
                        {isQueued
                          ? t('等待并发槽位', 'Waiting for slot')
                          : isFinalizing
                            ? t('正在合并与封装成片...', 'Merging and remuxing...')
                            : `${(task.progress || 0).toFixed(1)}%`}
                      </span>
                      {task.downloadedBytes !== undefined && task.downloadedBytes >= 0 && (
                        <span>
                          {formatBytes(task.downloadedBytes, lang)}
                          {task.totalBytes ? ` / ${formatBytes(task.totalBytes, lang)}` : ''}
                        </span>
                      )}
                      {task.fragmentCount !== undefined &&
                        task.fragmentCount > 0 &&
                        task.fragmentIndex !== undefined && (
                          <span>
                            {t(
                              `片段 ${task.fragmentIndex}/${task.fragmentCount}`,
                              `Frag ${task.fragmentIndex}/${task.fragmentCount}`
                            )}
                          </span>
                        )}
                      {isDownloading && task.speed && (
                        <span className="text-[var(--accent)]">{task.speed}</span>
                      )}
                      {isDownloading && task.eta && (
                        <span>{t(`剩余 ${task.eta}`, `ETA ${task.eta}`)}</span>
                      )}
                    </div>
                  </div>
                )}

                {isRecording && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-[12px] text-[var(--text-secondary)] font-mono-tabular">
                    <span>
                      {t(
                        `已录制 ${formatDuration(task.elapsedSeconds ?? 0, lang)}`,
                        `Recorded ${formatDuration(task.elapsedSeconds ?? 0, lang)}`
                      )}
                    </span>
                    {task.downloadedBytes !== undefined && task.downloadedBytes >= 0 && (
                      <span>
                        {t(
                          `已写入 ${formatBytes(task.downloadedBytes, lang)}`,
                          `Written ${formatBytes(task.downloadedBytes, lang)}`
                        )}
                      </span>
                    )}
                    {task.speed && <span className="text-[var(--accent)]">{task.speed}</span>}
                  </div>
                )}

                {task.status === 'completed' && (
                  <div className="text-[11.5px] text-[var(--text-muted)] font-mono-tabular flex items-center gap-3 min-w-0">
                    {task.totalBytes !== undefined && task.totalBytes > 0 && (
                      <span className="shrink-0">{formatBytes(task.totalBytes, lang)}</span>
                    )}
                    <span
                      className="truncate select-text text-[var(--text-secondary)]"
                      title={task.outputPath || task.outputDir}
                    >
                      {task.outputPath || task.outputDir}
                    </span>
                  </div>
                )}

                {(task.status === 'failed' || task.status === 'canceled') && task.error && (
                  <div className="space-y-1.5">
                    <div className="text-[12px] text-[var(--danger-text)] leading-snug break-words select-text">
                      {task.error}
                    </div>
                    {diagnosis && (
                      <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
                        <Wrench size={12} className="text-[var(--text-muted)] shrink-0" />
                        <span>{diagnosis.advice}</span>
                        <button
                          type="button"
                          onClick={() => {
                            if (diagnosis.actionKind === 'settings') {
                              onGoSettings();
                            } else {
                              onOpenLogs(task.id);
                            }
                          }}
                          className="text-[var(--accent)] hover:opacity-80 font-medium whitespace-nowrap"
                        >
                          {diagnosis.actionLabel}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Secondary 28px icon actions */}
              <div className="flex items-center gap-1 shrink-0">
                {task.status === 'completed' && (
                  <button
                    type="button"
                    title={t('在文件管理器中显示', 'Reveal File')}
                    aria-label={t('在文件管理器中显示', 'Reveal File')}
                    onClick={() => onRevealInFinder(task.outputPath || task.outputDir)}
                    className="w-7 h-7 rounded-md bg-[var(--bg-control)]/70 hover:bg-[var(--bg-control-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors"
                  >
                    <FolderOpen size={14} />
                  </button>
                )}

                <button
                  type="button"
                  title={t('复制源链接', 'Copy Source URL')}
                  aria-label={t('复制源链接', 'Copy Source URL')}
                  onClick={() => onCopyUrl(task.url)}
                  className="w-7 h-7 rounded-md bg-[var(--bg-control)]/70 hover:bg-[var(--bg-control-hover)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors"
                >
                  <Copy size={14} />
                </button>

                <button
                  type="button"
                  title={t('查看实时日志', 'View Live Logs')}
                  aria-label={t('查看实时日志', 'View Live Logs')}
                  onClick={() => onToggleLogs(task.id)}
                  className={`w-7 h-7 rounded-md border flex items-center justify-center transition-colors ${
                    showLogs
                      ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                      : 'bg-[var(--bg-control)]/70 border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <TerminalWindow size={14} />
                </button>

                {canDelete && (
                  <button
                    type="button"
                    title={t('删除记录', 'Remove Entry')}
                    aria-label={t('删除记录', 'Remove Entry')}
                    onClick={() => onConfirmDelete(task)}
                    className="w-7 h-7 rounded-md bg-[var(--bg-control)]/70 hover:bg-[var(--danger-soft)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--danger-text)] flex items-center justify-center transition-colors"
                  >
                    <Trash size={14} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Expandable terminal logs */}
        <AnimatePresence initial={false}>
          {showLogs && (
            <TaskLogDrawer
              logs={task.logs}
              isActive={isLiveActive}
              onCopyLogs={() => onCopyLogs(task.logs)}
            />
          )}
        </AnimatePresence>
      </div>
    );
  }
);

export const QueueView: React.FC<QueueViewProps> = React.memo(({
  tasks,
  searchInputRef,
  onStopAndSave,
  onPause,
  onResume,
  onPauseAll,
  onResumeAll,
  onCancel,
  onRetry,
  onRetryAllInterrupted,
  onDelete,
  onClearFinished,
  onGoCapture,
  onGoSettings,
  onConfirm,
  onToast,
}) => {
  const { lang, t } = useI18n();
  const [filter, setFilter] = useState<FilterTab>('all');
  const [platformFilter, setPlatformFilter] = useState<PlatformId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedLogs, setExpandedLogs] = useState<Record<string, boolean>>({});
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_TASKS);
  const [now, setNow] = useState(() => Date.now());

  const platformFilterLabels = useMemo<Array<{ id: Exclude<PlatformId, 'all'>; label: string }>>(
    () => [
      { id: 'x', label: 'X' },
      { id: 'youtube', label: 'YouTube' },
      { id: 'instagram', label: 'Instagram' },
      { id: 'facebook', label: 'Facebook' },
      { id: 'tiktok', label: 'TikTok' },
      { id: 'bilibili', label: 'Bilibili' },
      { id: 'xiaohongshu', label: t('小红书', 'Xiaohongshu') },
      { id: 'douyin', label: t('抖音', 'Douyin') },
      { id: 'twitch', label: 'Twitch' },
      { id: 'other', label: t('其他站点', 'Other') },
    ],
    [t]
  );

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const counts = useMemo(() => {
    let active = 0;
    let live = 0;
    let completed = 0;
    let failed = 0;
    let pausable = 0;
    let paused = 0;
    let failedOnly = 0;
    let finished = 0;

    for (const item of tasks) {
      if (
        item.status === 'queued' ||
        item.status === 'downloading' ||
        item.status === 'recording' ||
        item.status === 'finalizing' ||
        item.status === 'paused'
      ) {
        active += 1;
      }
      if (item.isLive || item.status === 'recording') live += 1;
      if (item.status === 'completed') {
        completed += 1;
        finished += 1;
      }
      if (item.status === 'failed') {
        failed += 1;
        failedOnly += 1;
        finished += 1;
      }
      if (item.status === 'canceled') {
        failed += 1;
        finished += 1;
      }
      if (!item.isLive && (item.status === 'downloading' || item.status === 'queued')) {
        pausable += 1;
      }
      if (item.status === 'paused') {
        paused += 1;
      }
    }

    return {
      all: tasks.length,
      active,
      live,
      completed,
      failed,
      pausable,
      paused,
      failedOnly,
      finished,
    };
  }, [tasks]);

  const platformTabs = useMemo(() => {
    const map = new Map<Exclude<PlatformId, 'all'>, number>();
    for (const item of tasks) {
      const p = (item.platform || detectPlatformId(item.url)) as Exclude<PlatformId, 'all'>;
      map.set(p, (map.get(p) || 0) + 1);
    }
    return platformFilterLabels
      .filter((item) => map.has(item.id))
      .map((item) => ({
        ...item,
        count: map.get(item.id) || 0,
      }));
  }, [tasks, platformFilterLabels]);

  // Reset stale platformFilter automatically if all tasks of that platform were removed
  useEffect(() => {
    if (platformFilter !== 'all' && !platformTabs.some((pt) => pt.id === platformFilter)) {
      setPlatformFilter('all');
    }
  }, [platformFilter, platformTabs]);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tasks.filter((item) => {
      if (filter === 'active') {
        if (
          item.status !== 'queued' &&
          item.status !== 'downloading' &&
          item.status !== 'recording' &&
          item.status !== 'finalizing' &&
          item.status !== 'paused'
        ) {
          return false;
        }
      } else if (filter === 'live') {
        if (!item.isLive && item.status !== 'recording') return false;
      } else if (filter === 'completed') {
        if (item.status !== 'completed') return false;
      } else if (filter === 'failed') {
        if (item.status !== 'failed' && item.status !== 'canceled') return false;
      }

      if (platformFilter !== 'all') {
        const taskPlatform = item.platform || detectPlatformId(item.url);
        if (taskPlatform !== platformFilter) return false;
      }

      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.uploader.toLowerCase().includes(q) ||
        item.url.toLowerCase().includes(q) ||
        item.formatLabel.toLowerCase().includes(q)
      );
    });
  }, [tasks, filter, platformFilter, searchQuery]);

  useEffect(() => {
    setVisibleLimit(INITIAL_VISIBLE_TASKS);
  }, [filter, platformFilter, searchQuery]);

  const visibleTasks = useMemo(
    () => filteredTasks.slice(0, visibleLimit),
    [filteredTasks, visibleLimit]
  );

  const toggleLogs = useCallback((id: string) => {
    setExpandedLogs((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const openLogs = useCallback((id: string) => {
    setExpandedLogs((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
  }, []);

  const handleOpenFile = useCallback(
    async (filePath: string) => {
      try {
        const errMsg = await window.xcast.openFile(filePath);
        if (errMsg) {
          onToast({
            tone: 'error',
            title: t('无法打开文件', 'Unable to open file'),
            description: errMsg,
          });
        }
      } catch (err: unknown) {
        onToast({
          tone: 'error',
          title: t('无法打开文件', 'Unable to open file'),
          description: cleanIpcError(err, lang),
        });
      }
    },
    [lang, onToast, t]
  );

  const handleRevealInFinder = useCallback(
    async (filePath: string) => {
      try {
        await window.xcast.revealInFinder(filePath);
      } catch (err: unknown) {
        onToast({
          tone: 'error',
          title: t('定位文件失败', 'Failed to reveal file'),
          description: cleanIpcError(err, lang),
        });
      }
    },
    [lang, onToast, t]
  );

  const handleCopyText = useCallback(
    async (text: string, label: string) => {
      const ok = await copyToClipboard(text);
      onToast({
        tone: ok ? 'success' : 'error',
        title: ok
          ? t(`已复制${label}`, `Copied ${label}`)
          : t(`复制${label}失败`, `Failed to copy ${label}`),
      });
    },
    [onToast, t]
  );

  const handleCopyUrl = useCallback(
    (url: string) => {
      void handleCopyText(url, t('源链接', 'source URL'));
    },
    [handleCopyText, t]
  );

  const handleCopyLogs = useCallback(
    (logs: string[]) => {
      void handleCopyText(logs.join('\n'), t('任务日志', 'task logs'));
    },
    [handleCopyText, t]
  );

  const handleConfirmCancel = useCallback(
    async (task: DownloadTask) => {
      const res = await onConfirm({
        title: t('取消当前任务？', 'Cancel this task?'),
        description: t(
          `将中止「${task.title}」的下载并清理临时分片，之后仍可在列表中点击重试。`,
          `This stops "${task.title}" and cleans up partial segments. You can still retry it later from the queue.`
        ),
        confirmLabel: t('确认取消', 'Cancel Task'),
        tone: 'danger',
      });
      if (!res.confirmed) return;
      try {
        await onCancel(task.id);
        onToast({ tone: 'info', title: t('任务已取消', 'Task canceled') });
      } catch (err: unknown) {
        onToast({
          tone: 'error',
          title: t('取消任务失败', 'Failed to cancel task'),
          description: cleanIpcError(err, lang),
        });
      }
    },
    [lang, onCancel, onConfirm, onToast, t]
  );

  const handleConfirmDelete = useCallback(
    async (task: DownloadTask) => {
      const canTrashFile = task.status === 'completed' && Boolean(task.outputPath);
      const res = await onConfirm({
        title: t('移除任务记录？', 'Remove task entry?'),
        description: canTrashFile
          ? t(
              `默认仅移除「${task.title}」的列表记录，保留本地视频文件。如需同时清理磁盘文件，请勾选下方选项。`,
              `Removes "${task.title}" from the list while keeping your local media file. Check below to also move the file to Trash.`
            )
          : t(
              `将移除「${task.title}」的历史记录，此操作不删除已保存的本地文件。`,
              `Removes "${task.title}" from history without deleting any local files.`
            ),
        confirmLabel: t('移除记录', 'Remove'),
        tone: 'danger',
        checkboxLabel: canTrashFile
          ? t('同时将本地文件移至废纸篓', 'Also move local file to Trash')
          : undefined,
        checkboxDefaultChecked: false,
      });
      if (!res.confirmed) return;
      try {
        await onDelete(task.id, canTrashFile ? res.checkboxChecked : false);
        onToast({
          tone: 'info',
          title:
            canTrashFile && res.checkboxChecked
              ? t('已移除记录并将文件移至废纸篓', 'Removed entry and moved file to Trash')
              : t('已移除任务记录', 'Task entry removed'),
        });
      } catch (err: unknown) {
        onToast({
          tone: 'error',
          title: t('移除记录失败', 'Failed to remove entry'),
          description: cleanIpcError(err, lang),
        });
      }
    },
    [lang, onConfirm, onDelete, onToast, t]
  );

  const handleConfirmClearFinished = useCallback(async () => {
    const res = await onConfirm({
      title: t(`清理 ${counts.finished} 条已结束记录？`, `Clear ${counts.finished} finished entries?`),
      description: t(
        '将清空列表中所有已完成、失败和已取消的任务记录。仅移除列表记录，不会删除任何本地文件。',
        'Clears all completed, failed, and canceled entries from this list. No local files will be deleted.'
      ),
      confirmLabel: t('确认清理', 'Clear All'),
      tone: 'danger',
    });
    if (!res.confirmed) return;
    try {
      await onClearFinished();
      onToast({ tone: 'success', title: t('已清理全部已结束记录', 'Cleared all finished entries') });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('清理失败', 'Failed to clear entries'),
        description: cleanIpcError(err, lang),
      });
    }
  }, [counts.finished, lang, onClearFinished, onConfirm, onToast, t]);

  const runTaskAction = useCallback(
    async (action: () => Promise<void>, errorTitle: string, successTitle?: string) => {
      try {
        await action();
        if (successTitle) {
          onToast({ tone: 'info', title: successTitle });
        }
      } catch (err: unknown) {
        onToast({ tone: 'error', title: errorTitle, description: cleanIpcError(err, lang) });
      }
    },
    [lang, onToast]
  );

  const handleCardStopAndSave = useCallback(
    (taskId: string) => {
      void runTaskAction(
        () => onStopAndSave(taskId),
        t('停止录制失败', 'Failed to stop recording'),
        t('正在安全封装录像，请稍候', 'Safely finalizing recording, please wait')
      );
    },
    [onStopAndSave, runTaskAction, t]
  );

  const handleCardPause = useCallback(
    (taskId: string) => {
      void runTaskAction(() => onPause(taskId), t('暂停任务失败', 'Failed to pause task'));
    },
    [onPause, runTaskAction, t]
  );

  const handleCardResume = useCallback(
    (taskId: string) => {
      void runTaskAction(() => onResume(taskId), t('恢复任务失败', 'Failed to resume task'));
    },
    [onResume, runTaskAction, t]
  );

  const handleCardRetry = useCallback(
    (taskId: string) => {
      void runTaskAction(() => onRetry(taskId), t('重试任务失败', 'Failed to retry task'));
    },
    [onRetry, runTaskAction, t]
  );

  const handleCardConfirmCancel = useCallback(
    (task: DownloadTask) => {
      void handleConfirmCancel(task);
    },
    [handleConfirmCancel]
  );

  const handleCardConfirmDelete = useCallback(
    (task: DownloadTask) => {
      void handleConfirmDelete(task);
    },
    [handleConfirmDelete]
  );

  const handleCardOpenFile = useCallback(
    (filePath: string) => {
      void handleOpenFile(filePath);
    },
    [handleOpenFile]
  );

  const handleCardRevealInFinder = useCallback(
    (filePath: string) => {
      void handleRevealInFinder(filePath);
    },
    [handleRevealInFinder]
  );

  const handleRetryAll = async () => {
    try {
      const count = await onRetryAllInterrupted();
      onToast({
        tone: 'success',
        title:
          count > 0
            ? t(
                `已重新入队 ${count} 个失败/中断任务`,
                `Re-queued ${count} failed or interrupted task(s)`
              )
            : t('没有可重试的失败或中断任务', 'No failed or interrupted tasks to retry'),
      });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('批量重试失败', 'Batch retry failed'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  const filterTabs: Array<{ id: FilterTab; label: string; count: number }> = [
    { id: 'all', label: t('全部', 'All'), count: counts.all },
    { id: 'active', label: t('进行中', 'Active'), count: counts.active },
    { id: 'live', label: t('直播录制', 'Live'), count: counts.live },
    { id: 'completed', label: t('已完成', 'Completed'), count: counts.completed },
    { id: 'failed', label: t('失败/取消', 'Interrupted'), count: counts.failed },
  ];

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Fixed 88px flush header */}
      <header className="app-drag h-[88px] shrink-0 px-7 pt-5 pb-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[18px] font-semibold tracking-tight text-[var(--text-primary)] truncate">
            {t('任务与历史', 'Queue & History')}
          </h1>
          <p className="text-[12px] text-[var(--text-muted)] mt-0.5 truncate">
            {t(
              '管理并行下载、直播实时录像与本地归档文件',
              'Manage parallel downloads, live recordings, and archived files'
            )}
          </p>
        </div>

        <div className="app-no-drag shrink-0 flex items-center gap-2">
          {counts.pausable > 0 && (
            <button
              type="button"
              onClick={() =>
                void runTaskAction(
                  onPauseAll,
                  t('全部暂停失败', 'Failed to pause all'),
                  t('已暂停活动下载任务', 'Paused active downloads')
                )
              }
              className="px-3.5 py-1.5 rounded-full bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98]"
            >
              <Pause size={13} weight="fill" />
              <span>{t('全部暂停', 'Pause All')}</span>
            </button>
          )}
          {counts.paused > 0 && (
            <button
              type="button"
              onClick={() =>
                void runTaskAction(
                  onResumeAll,
                  t('全部继续失败', 'Failed to resume all'),
                  t('已恢复暂停中的任务', 'Resumed paused downloads')
                )
              }
              className="px-3.5 py-1.5 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white shadow-sm text-[12px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98]"
            >
              <Play size={13} weight="fill" />
              <span>{t('全部继续', 'Resume All')}</span>
            </button>
          )}
          {counts.failed > 0 && (
            <button
              type="button"
              onClick={() => void handleRetryAll()}
              className="px-3.5 py-1.5 rounded-full bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98]"
            >
              <ArrowClockwise size={13} />
              <span>{t(`重试失败/中断 (${counts.failed})`, `Retry Failed (${counts.failed})`)}</span>
            </button>
          )}
          {counts.finished > 0 && (
            <button
              type="button"
              onClick={() => void handleConfirmClearFinished()}
              className="px-3.5 py-1.5 rounded-full bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[12px] font-medium text-[var(--text-secondary)] flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98]"
            >
              <Trash size={13} />
              <span>{t('清理已结束', 'Clear Finished')}</span>
            </button>
          )}
        </div>
      </header>

      {/* Filter pills + Search bar */}
      <div className="shrink-0 px-7 py-2.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {filterTabs.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 rounded-full text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                  active
                    ? 'bg-[var(--accent)] text-white shadow-xs'
                    : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`font-mono-tabular text-[11px] ${
                    active ? 'text-white/85' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search box pill */}
        <div className="relative w-60 max-w-full shrink-0">
          <MagnifyingGlass
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none"
          />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('搜索标题、主播或链接 (⌘F)', 'Search title, creator, or URL (⌘F)')}
            className="w-full h-8 pl-8 pr-7 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus:border-[var(--accent)] text-[12px] text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none transition-colors select-text"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label={t('清空搜索', 'Clear search')}
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Platform quick filter row */}
      {platformTabs.length > 1 && (
        <div className="shrink-0 px-7 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 flex items-center gap-1.5 overflow-x-auto">
          <span className="text-[11px] text-[var(--text-muted)] mr-1 shrink-0">
            {t('平台筛选:', 'Platform:')}
          </span>
          <button
            type="button"
            onClick={() => setPlatformFilter('all')}
            className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-colors whitespace-nowrap ${
              platformFilter === 'all'
                ? 'bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)]'
                : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            {t(`全部平台 (${counts.all})`, `All (${counts.all})`)}
          </button>
          {platformTabs.map((pt) => {
            const active = platformFilter === pt.id;
            return (
              <button
                key={pt.id}
                type="button"
                onClick={() => setPlatformFilter(pt.id)}
                className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)]'
                    : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {pt.label} ({pt.count})
              </button>
            );
          })}
        </div>
      )}

      {/* Task list */}
      <div className="flex-1 overflow-y-auto scrollbar-stable px-7 py-5 space-y-3">
        {filteredTasks.length === 0 ? (
          <div className="bg-[var(--bg-surface)]/75 border border-dashed border-[var(--border-default)] rounded-[16px] shadow-[var(--shadow-card)] p-10 text-center space-y-3">
            <div className="w-11 h-11 rounded-xl bg-[var(--bg-control)] text-[var(--text-muted)] flex items-center justify-center mx-auto">
              <QueueIcon size={22} />
            </div>
            <div className="text-[14.5px] font-medium text-[var(--text-primary)]">
              {searchQuery || platformFilter !== 'all'
                ? t('未找到匹配的任务记录', 'No matching tasks found')
                : t('暂无符合条件的任务', 'No tasks in this view')}
            </div>
            <p className="text-[12.5px] text-[var(--text-muted)]">
              {searchQuery || platformFilter !== 'all'
                ? t(
                    '请尝试更换关键词或切换上方状态/平台筛选',
                    'Try another search term or switch the status and platform filters above'
                  )
                : t(
                    '你可以前往「链接捕获」粘贴九大平台视频或直播链接开始下载',
                    'Head to Capture to paste a video or live stream URL from any supported platform'
                  )}
            </p>
            <div>
              {searchQuery || platformFilter !== 'all' ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setPlatformFilter('all');
                  }}
                  className="px-4 py-2 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12.5px] font-medium transition-colors whitespace-nowrap"
                >
                  {t('重置筛选条件', 'Reset Filters')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onGoCapture}
                  className="px-4 py-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12.5px] font-semibold transition-colors whitespace-nowrap"
                >
                  {t('去解析新链接', 'Capture New Link')}
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {visibleTasks.map((task) => (
              <TaskCard
                key={task.id}
                task={task}
                lang={lang}
                now={now}
                showLogs={Boolean(expandedLogs[task.id])}
                onStopAndSave={handleCardStopAndSave}
                onPause={handleCardPause}
                onResume={handleCardResume}
                onConfirmCancel={handleCardConfirmCancel}
                onRetry={handleCardRetry}
                onOpenFile={handleCardOpenFile}
                onRevealInFinder={handleCardRevealInFinder}
                onCopyUrl={handleCopyUrl}
                onCopyLogs={handleCopyLogs}
                onToggleLogs={toggleLogs}
                onOpenLogs={openLogs}
                onConfirmDelete={handleCardConfirmDelete}
                onGoSettings={onGoSettings}
              />
            ))}

            {filteredTasks.length > visibleLimit && (
              <div className="pt-2 pb-4 flex items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((prev) => prev + VISIBLE_TASKS_STEP)}
                  className="px-4 py-2 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-default)] text-[12px] font-medium text-[var(--text-primary)] transition-colors shadow-xs"
                >
                  {t(
                    `加载更多 (剩余 ${filteredTasks.length - visibleLimit} 条)`,
                    `Load More (${filteredTasks.length - visibleLimit} remaining)`
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleLimit(filteredTasks.length)}
                  className="px-3.5 py-2 rounded-full bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[12px] font-medium text-[var(--text-secondary)] transition-colors"
                >
                  {t('展开全部', 'Show All')}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
});
