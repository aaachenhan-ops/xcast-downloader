import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { DownloadTask, PlatformId, TaskStatus } from '../../electron/types';
import {
  cleanIpcError,
  detectPlatformId,
  detectPlatformTag,
  formatBytes,
  formatDuration,
  formatRelativeTime,
} from '../utils/format';
import { ConfirmDialogOptions } from './ConfirmDialog';
import { ToastItem } from './ToastContainer';
import { useI18n } from '../i18n';

const PLATFORM_FILTER_LABELS: Array<{ id: Exclude<PlatformId, 'all'>; label: string }> = [
  { id: 'x', label: 'X' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'facebook', label: 'Facebook' },
  { id: 'tiktok', label: 'TikTok' },
  { id: 'bilibili', label: 'Bilibili' },
  { id: 'xiaohongshu', label: '小红书' },
  { id: 'douyin', label: '抖音' },
  { id: 'twitch', label: 'Twitch' },
  { id: 'other', label: '其他站点' },
];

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

const STATUS_BADGE: Record<TaskStatus, { label: string; cls: string }> = {
  queued: { label: '排队中', cls: 'bg-[var(--bg-control)] text-[var(--text-secondary)] border-[var(--border-default)]' },
  downloading: { label: '下载中', cls: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]' },
  recording: { label: '直播录制中', cls: 'bg-[var(--live-soft)] text-[var(--danger-text)] border-[var(--danger-border)]' },
  finalizing: { label: '正在封装', cls: 'bg-[var(--warning-soft)] text-[var(--warning-text)] border-[var(--warning-border)]' },
  paused: { label: '已暂停', cls: 'bg-[var(--bg-control)] text-[var(--text-primary)] border-[var(--border-default)]' },
  completed: { label: '已完成', cls: 'bg-[var(--success-soft)] text-[var(--success-text)] border-[var(--success-border)]' },
  failed: { label: '失败', cls: 'bg-[var(--live-soft)] text-[var(--danger-text)] border-[var(--danger-border)]' },
  canceled: { label: '已取消', cls: 'bg-[var(--bg-control)] text-[var(--text-muted)] border-[var(--border-default)]' },
};

interface ErrorDiagnosis {
  advice: string;
  actionLabel: string;
  actionKind: 'settings' | 'logs';
}

function diagnoseTaskError(error?: string): ErrorDiagnosis | null {
  if (!error) return null;
  const lower = error.toLowerCase();
  if (
    /cookie|401|403|login|sign in|nsfw|age|登录|年龄|凭证|私有|受保护|auth/.test(lower)
  ) {
    return {
      advice: '该内容可能需要登录身份，建议切换浏览器 Cookie 或导入 cookies.txt。',
      actionLabel: '配置 Cookie',
      actionKind: 'settings',
    };
  }
  if (
    /proxy|代理|timeout|timed out|超时|econnrefused|network|tls|ssl|socket|连接失败|reset/.test(
      lower
    )
  ) {
    return {
      advice: '网络连接或代理通道异常，请核对代理端口或切换系统代理模式。',
      actionLabel: '检查代理',
      actionKind: 'settings',
    };
  }
  if (/enospc|no space|磁盘|空间不足|disk/.test(lower)) {
    return {
      advice: '目标磁盘可用空间不足，请清理空间或更换默认保存目录。',
      actionLabel: '更改目录',
      actionKind: 'settings',
    };
  }
  if (/429|rate limit|too many requests|限流|频繁/.test(lower)) {
    return {
      advice: '触发平台速率限制，建议降低并发任务数或稍后重试。',
      actionLabel: '调整并发',
      actionKind: 'settings',
    };
  }
  if (/ffmpeg|ffprobe|合并|封装/.test(lower)) {
    return {
      advice: '音视频合并或封装依赖 ffmpeg，请检查工具链配置。',
      actionLabel: '检查工具链',
      actionKind: 'settings',
    };
  }
  return {
    advice: '可展开实时日志查看底层输出详情以定位原因。',
    actionLabel: '展开日志',
    actionKind: 'logs',
  };
}

const TaskThumbnail: React.FC<{ src?: string; audioOnly?: boolean }> = ({ src, audioOnly }) => {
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
};

const TaskLogDrawer: React.FC<{
  logs: string[];
  isActive: boolean;
  onCopyLogs: () => void;
}> = ({ logs, isActive, onCopyLogs }) => {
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
      transition={{ duration: 0.16 }}
      className="overflow-hidden"
    >
      <div className="bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <span className="font-mono-tabular">实时日志 ({logs.length} 行)</span>
          <button
            type="button"
            disabled={logs.length === 0}
            onClick={onCopyLogs}
            className="flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--accent)] disabled:opacity-40 transition-colors"
          >
            <Copy size={12} />
            <span>复制日志</span>
          </button>
        </div>
        <div
          ref={scrollRef}
          className="p-3 max-h-44 overflow-y-auto scrollbar-stable font-mono-tabular text-[11px] text-[var(--text-muted)] space-y-1 select-text"
        >
          {logs.length === 0 ? (
            <div className="text-[var(--text-muted)]">暂无日志输出</div>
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
};

export const QueueView: React.FC<QueueViewProps> = ({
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
  const { t } = useI18n();
  const [filter, setFilter] = useState<FilterTab>('all');
  const [platformFilter, setPlatformFilter] = useState<PlatformId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedLogs, setExpandedLogs] = useState<Record<string, boolean>>({});
  const [now, setNow] = useState(() => Date.now());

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

    for (const t of tasks) {
      if (
        t.status === 'queued' ||
        t.status === 'downloading' ||
        t.status === 'recording' ||
        t.status === 'finalizing' ||
        t.status === 'paused'
      ) {
        active += 1;
      }
      if (t.isLive || t.status === 'recording') live += 1;
      if (t.status === 'completed') {
        completed += 1;
        finished += 1;
      }
      if (t.status === 'failed') {
        failed += 1;
        failedOnly += 1;
        finished += 1;
      }
      if (t.status === 'canceled') {
        failed += 1;
        finished += 1;
      }
      if (t.status === 'downloading' || t.status === 'queued') {
        pausable += 1;
      }
      if (t.status === 'paused') {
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
    for (const t of tasks) {
      const p = (t.platform || detectPlatformId(t.url)) as Exclude<PlatformId, 'all'>;
      map.set(p, (map.get(p) || 0) + 1);
    }
    return PLATFORM_FILTER_LABELS.filter((item) => map.has(item.id)).map((item) => ({
      ...item,
      count: map.get(item.id) || 0,
    }));
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tasks.filter((t) => {
      if (filter === 'active') {
        if (
          t.status !== 'queued' &&
          t.status !== 'downloading' &&
          t.status !== 'recording' &&
          t.status !== 'finalizing' &&
          t.status !== 'paused'
        ) {
          return false;
        }
      } else if (filter === 'live') {
        if (!t.isLive && t.status !== 'recording') return false;
      } else if (filter === 'completed') {
        if (t.status !== 'completed') return false;
      } else if (filter === 'failed') {
        if (t.status !== 'failed' && t.status !== 'canceled') return false;
      }

      if (platformFilter !== 'all') {
        const taskPlatform = t.platform || detectPlatformId(t.url);
        if (taskPlatform !== platformFilter) return false;
      }

      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.uploader.toLowerCase().includes(q) ||
        t.url.toLowerCase().includes(q) ||
        t.formatLabel.toLowerCase().includes(q)
      );
    });
  }, [tasks, filter, platformFilter, searchQuery]);

  const toggleLogs = (id: string) => {
    setExpandedLogs((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleOpenFile = async (filePath: string) => {
    try {
      const errMsg = await window.xcast.openFile(filePath);
      if (errMsg) {
        onToast({
          tone: 'error',
          title: '无法打开文件',
          description: errMsg,
        });
      }
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: '无法打开文件',
        description: cleanIpcError(err),
      });
    }
  };

  const handleRevealInFinder = async (filePath: string) => {
    try {
      await window.xcast.revealInFinder(filePath);
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: '在访达中定位失败',
        description: cleanIpcError(err),
      });
    }
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast({ tone: 'success', title: `已复制${label}` });
    } catch {
      onToast({ tone: 'error', title: `复制${label}失败` });
    }
  };

  const handleConfirmCancel = async (task: DownloadTask) => {
    const res = await onConfirm({
      title: '取消当前任务？',
      description: `将中止「${task.title}」的下载并清理临时分片，之后仍可在列表中点击重试。`,
      confirmLabel: '确认取消',
      tone: 'danger',
    });
    if (!res.confirmed) return;
    try {
      await onCancel(task.id);
      onToast({ tone: 'info', title: '任务已取消' });
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '取消任务失败', description: cleanIpcError(err) });
    }
  };

  const handleConfirmDelete = async (task: DownloadTask) => {
    const canTrashFile = task.status === 'completed' && Boolean(task.outputPath);
    const res = await onConfirm({
      title: '移除任务记录？',
      description: canTrashFile
        ? `默认仅移除「${task.title}」的列表记录，保留本地视频文件。如需同时清理磁盘文件，请勾选下方选项。`
        : `将移除「${task.title}」的历史记录，此操作不删除已保存的本地文件。`,
      confirmLabel: '移除记录',
      tone: 'danger',
      checkboxLabel: canTrashFile ? '同时将本地文件移至废纸篓' : undefined,
      checkboxDefaultChecked: false,
    });
    if (!res.confirmed) return;
    try {
      await onDelete(task.id, canTrashFile ? res.checkboxChecked : false);
      onToast({
        tone: 'info',
        title: canTrashFile && res.checkboxChecked ? '已移除记录并将文件移至废纸篓' : '已移除任务记录',
      });
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '移除记录失败', description: cleanIpcError(err) });
    }
  };

  const handleConfirmClearFinished = async () => {
    const res = await onConfirm({
      title: `清理 ${counts.finished} 条已结束记录？`,
      description: '将清空列表中所有已完成、失败和已取消的任务记录。仅移除列表记录，不会删除任何本地文件。',
      confirmLabel: '确认清理',
      tone: 'danger',
    });
    if (!res.confirmed) return;
    try {
      await onClearFinished();
      onToast({ tone: 'success', title: '已清理全部已结束记录' });
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '清理失败', description: cleanIpcError(err) });
    }
  };

  const runTaskAction = async (
    action: () => Promise<void>,
    errorTitle: string,
    successTitle?: string
  ) => {
    try {
      await action();
      if (successTitle) {
        onToast({ tone: 'info', title: successTitle });
      }
    } catch (err: unknown) {
      onToast({ tone: 'error', title: errorTitle, description: cleanIpcError(err) });
    }
  };

  const handleRetryAll = async () => {
    try {
      const count = await onRetryAllInterrupted();
      onToast({
        tone: 'success',
        title: count > 0 ? `已重新入队 ${count} 个失败/中断任务` : '没有可重试的失败或中断任务',
      });
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '批量重试失败', description: cleanIpcError(err) });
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
            {t('管理并行下载、直播实时录像与本地归档文件', 'Manage parallel downloads, live recordings, and archived files')}
          </p>
        </div>

        <div className="app-no-drag shrink-0 flex items-center gap-2">
          {counts.pausable > 0 && (
            <button
              type="button"
              onClick={() => void runTaskAction(onPauseAll, '全部暂停失败', '已暂停活动下载任务')}
              className="px-3.5 py-1.5 rounded-full bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98]"
            >
              <Pause size={13} weight="fill" />
              <span>全部暂停</span>
            </button>
          )}
          {counts.paused > 0 && (
            <button
              type="button"
              onClick={() => void runTaskAction(onResumeAll, '全部继续失败', '已恢复暂停中的任务')}
              className="px-3.5 py-1.5 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white shadow-sm text-[12px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98]"
            >
              <Play size={13} weight="fill" />
              <span>全部继续</span>
            </button>
          )}
          {counts.failed > 0 && (
            <button
              type="button"
              onClick={() => void handleRetryAll()}
              className="px-3.5 py-1.5 rounded-full bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98]"
            >
              <ArrowClockwise size={13} />
              <span>重试失败/中断 ({counts.failed})</span>
            </button>
          )}
          {counts.finished > 0 && (
            <button
              type="button"
              onClick={() => void handleConfirmClearFinished()}
              className="px-3.5 py-1.5 rounded-full bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[12px] font-medium text-[var(--text-secondary)] flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98]"
            >
              <Trash size={13} />
              <span>清理已结束</span>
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
                className={`relative px-3 py-1.5 rounded-full text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                  active ? 'text-white' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {active && (
                  <motion.div
                    layoutId="queue-filter-pill"
                    transition={{ type: 'spring', stiffness: 450, damping: 35 }}
                    className="absolute inset-0 rounded-full bg-[var(--accent)]"
                  />
                )}
                {!active && (
                  <div className="absolute inset-0 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
                )}
                <span className="relative z-10">{tab.label}</span>
                <span
                  className={`relative z-10 font-mono-tabular text-[11px] ${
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
            placeholder="搜索标题、主播或链接 (⌘F)"
            className="w-full h-8 pl-8 pr-7 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus:border-[var(--accent)] text-[12px] text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none transition-colors select-text"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Platform quick filter row */}
      {(platformTabs.length > 1 || platformFilter !== 'all') && (
        <div className="shrink-0 px-7 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 flex items-center gap-1.5 overflow-x-auto">
          <span className="text-[11px] text-[var(--text-muted)] mr-1 shrink-0">平台筛选:</span>
          <button
            type="button"
            onClick={() => setPlatformFilter('all')}
            className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-colors whitespace-nowrap ${
              platformFilter === 'all'
                ? 'bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)]'
                : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            全部平台 ({counts.all})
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
              {searchQuery || platformFilter !== 'all' ? '未找到匹配的任务记录' : '暂无符合条件的任务'}
            </div>
            <p className="text-[12.5px] text-[var(--text-muted)]">
              {searchQuery || platformFilter !== 'all'
                ? '请尝试更换关键词或切换上方状态/平台筛选'
                : '你可以前往「链接解析」粘贴 X、YouTube、Instagram、Facebook、TikTok 或 Bilibili 链接'}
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
                  重置筛选条件
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onGoCapture}
                  className="px-4 py-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12.5px] font-semibold transition-colors whitespace-nowrap"
                >
                  去解析新链接
                </button>
              )}
            </div>
          </div>
        ) : (
          filteredTasks.map((task) => {
            const badge = STATUS_BADGE[task.status];
            const showLogs = Boolean(expandedLogs[task.id]);
            const isRecording = task.status === 'recording';
            const isDownloading = task.status === 'downloading';
            const isFinalizing = task.status === 'finalizing';
            const isQueued = task.status === 'queued';
            const isPaused = task.status === 'paused';
            const isLiveActive = isDownloading || isRecording || isFinalizing;
            const showProgressTrack = isDownloading || isFinalizing || isQueued || isPaused;
            const canDelete = !isLiveActive && !isQueued;
            const diagnosis =
              task.status === 'failed' ? diagnoseTaskError(task.error) : null;
            const platformTag = detectPlatformTag(task.url);

            return (
              <motion.div
                key={task.id}
                layout="position"
                className="mac-card p-4 space-y-3"
              >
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
                                {task.clipStart || '00:00'} &gt; {task.clipEnd || '结尾'}
                              </span>
                            </span>
                          )}
                          {task.sponsorBlock && (
                            <span className="text-[11px] text-[var(--success-text)] px-1.5 py-0.5 rounded bg-[var(--success-soft)] flex items-center gap-1">
                              <ShieldCheck size={11} />
                              <span>去广告</span>
                            </span>
                          )}
                          {task.uploader && (
                            <span className="text-[11.5px] text-[var(--text-muted)] truncate max-w-[160px]">
                              {task.uploader}
                            </span>
                          )}
                          <span className="text-[11px] text-[var(--text-muted)] font-mono-tabular">
                            {formatRelativeTime(task.createdAt, now)}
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
                            onClick={() =>
                              void runTaskAction(
                                () => onStopAndSave(task.id),
                                '停止录制失败',
                                '正在安全封装录像，请稍候'
                              )
                            }
                            className="h-8 px-3 rounded-lg bg-[var(--live)] hover:bg-[var(--live-hover)] text-white shadow-sm text-[12px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                          >
                            <StopCircle size={15} weight="fill" />
                            <span>停止并保存</span>
                          </button>
                        )}

                        {(isDownloading || isQueued) && (
                          <>
                            <button
                              type="button"
                              title="暂停任务"
                              onClick={() =>
                                void runTaskAction(() => onPause(task.id), '暂停任务失败')
                              }
                              className="h-8 px-2.5 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap"
                            >
                              <Pause size={13} weight="fill" />
                              <span>暂停</span>
                            </button>
                            <button
                              type="button"
                              title="取消任务"
                              onClick={() => void handleConfirmCancel(task)}
                              className="h-8 px-2.5 rounded-lg bg-[var(--bg-control)]/70 hover:bg-[var(--danger-soft)] text-[var(--text-secondary)] hover:text-[var(--danger-text)] text-[12px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap"
                            >
                              <XCircle size={14} />
                              <span>取消</span>
                            </button>
                          </>
                        )}

                        {isPaused && (
                          <button
                            type="button"
                            onClick={() =>
                              void runTaskAction(() => onResume(task.id), '恢复任务失败')
                            }
                            className="h-8 px-3 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98]"
                          >
                            <Play size={13} weight="fill" />
                            <span>继续</span>
                          </button>
                        )}

                        {task.status === 'completed' && task.outputPath && (
                          <button
                            type="button"
                            onClick={() => void handleOpenFile(task.outputPath!)}
                            className="h-8 px-3 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98]"
                          >
                            <Play size={13} weight="fill" />
                            <span>播放</span>
                          </button>
                        )}

                        {(task.status === 'failed' || task.status === 'canceled') && (
                          <button
                            type="button"
                            onClick={() =>
                              void runTaskAction(() => onRetry(task.id), '重试任务失败')
                            }
                            className="h-8 px-3 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98]"
                          >
                            <ArrowClockwise size={13} weight="bold" />
                            <span>重试</span>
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
                                  className={`h-full rounded-full transition-all duration-200 ${
                                    isPaused ? 'bg-[var(--text-muted)]' : 'bg-[var(--accent)]'
                                  }`}
                                  style={{
                                    width: `${Math.min(100, Math.max(0, task.progress || 0))}%`,
                                  }}
                                />
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-0.5 text-[11.5px] text-[var(--text-muted)] font-mono-tabular">
                              <span>
                                {isQueued
                                  ? '等待并发槽位'
                                  : isFinalizing
                                    ? '正在合并与封装成片...'
                                    : `${(task.progress || 0).toFixed(1)}%`}
                              </span>
                              {task.downloadedBytes !== undefined && task.downloadedBytes >= 0 && (
                                <span>
                                  {formatBytes(task.downloadedBytes)}
                                  {task.totalBytes ? ` / ${formatBytes(task.totalBytes)}` : ''}
                                </span>
                              )}
                              {task.fragmentCount !== undefined &&
                                task.fragmentCount > 0 &&
                                task.fragmentIndex !== undefined && (
                                  <span>
                                    片段 {task.fragmentIndex}/{task.fragmentCount}
                                  </span>
                                )}
                              {isDownloading && task.speed && (
                                <span className="text-[var(--accent)]">{task.speed}</span>
                              )}
                              {isDownloading && task.eta && <span>剩余 {task.eta}</span>}
                            </div>
                          </div>
                        )}

                        {isRecording && (
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-[12px] text-[var(--text-secondary)] font-mono-tabular">
                            <span>已录制 {formatDuration(task.elapsedSeconds ?? 0)}</span>
                            {task.downloadedBytes !== undefined && task.downloadedBytes >= 0 && (
                              <span>已写入 {formatBytes(task.downloadedBytes)}</span>
                            )}
                            {task.speed && <span className="text-[var(--accent)]">{task.speed}</span>}
                          </div>
                        )}

                        {task.status === 'completed' && (
                          <div className="text-[11.5px] text-[var(--text-muted)] font-mono-tabular flex items-center gap-3 min-w-0">
                            {task.totalBytes !== undefined && task.totalBytes > 0 && (
                              <span className="shrink-0">{formatBytes(task.totalBytes)}</span>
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
                                      setExpandedLogs((prev) => ({ ...prev, [task.id]: true }));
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
                            title="在访达中显示"
                            aria-label="在访达中显示"
                            onClick={() => void handleRevealInFinder(task.outputPath || task.outputDir)}
                            className="w-7 h-7 rounded-md bg-[var(--bg-control)]/70 hover:bg-[var(--bg-control-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors"
                          >
                            <FolderOpen size={14} />
                          </button>
                        )}

                        <button
                          type="button"
                          title="复制源链接"
                          aria-label="复制源链接"
                          onClick={() => void handleCopyText(task.url, '源链接')}
                          className="w-7 h-7 rounded-md bg-[var(--bg-control)]/70 hover:bg-[var(--bg-control-hover)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors"
                        >
                          <Copy size={14} />
                        </button>

                        <button
                          type="button"
                          title="查看实时日志"
                          aria-label="查看实时日志"
                          onClick={() => toggleLogs(task.id)}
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
                            title="删除记录"
                            aria-label="删除记录"
                            onClick={() => void handleConfirmDelete(task)}
                            className="w-7 h-7 rounded-md bg-[var(--bg-control)]/70 hover:bg-[var(--danger-soft)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--danger-text)] flex items-center justify-center transition-colors"
                          >
                            <Trash size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Expandable terminal logs with AnimatePresence */}
                <AnimatePresence initial={false}>
                  {showLogs && (
                    <TaskLogDrawer
                      logs={task.logs}
                      isActive={isLiveActive}
                      onCopyLogs={() => void handleCopyText(task.logs.join('\n'), '任务日志')}
                    />
                  )}
                </AnimatePresence>
              </motion.div>
            );
          })
        )}
      </div>
    </div>
  );
};
