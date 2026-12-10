import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Radio,
  Plus,
  ArrowsClockwise,
  PencilSimple,
  Trash,
  ArrowUpRight,
  WarningCircle,
  Check,
  X,
} from '@phosphor-icons/react';
import {
  AddWatcherPayload,
  AppSettings,
  QualityPreset,
  UpdateWatcherPayload,
  WatchlistItem,
} from '../../electron/types';
import { cleanIpcError, formatRelativeTime } from '../utils/format';
import { Switch } from './Switch';
import { ConfirmDialogOptions } from './ConfirmDialog';
import { ToastItem } from './ToastContainer';
import { useI18n } from '../i18n';

interface WatchlistViewProps {
  watchers: WatchlistItem[];
  settings: AppSettings;
  onSaveSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  onAddWatcher: (payload: AddWatcherPayload) => Promise<WatchlistItem>;
  onUpdateWatcher: (payload: UpdateWatcherPayload) => Promise<WatchlistItem>;
  onRemoveWatcher: (watcherId: string) => Promise<void>;
  onCheckWatcherNow: (watcherId: string) => Promise<WatchlistItem>;
  onCheckAllWatchers: () => Promise<void>;
  onOpenQueue: () => void;
  onConfirm: (
    options: ConfirmDialogOptions
  ) => Promise<{ confirmed: boolean; checkboxChecked: boolean }>;
  onToast: (toast: Omit<ToastItem, 'id'>) => void;
}

const INTERVAL_OPTIONS = [3, 5, 10];

function formatHandleDisplay(handle: string): string {
  const trimmed = (handle || '').trim();
  if (!trimmed) return '';
  return trimmed.startsWith('@') ? trimmed : `@${trimmed}`;
}

const WatcherAvatar: React.FC<{
  item: WatchlistItem;
  globalEnabled: boolean;
}> = ({ item, globalEnabled }) => {
  const [imgErr, setImgErr] = useState(false);

  useEffect(() => {
    setImgErr(false);
  }, [item.avatar]);

  const effectiveStatus = !globalEnabled || !item.enabled ? 'paused' : item.status;
  const dotCls =
    effectiveStatus === 'recording' || effectiveStatus === 'live'
      ? 'bg-[var(--live)] animate-pulse'
      : effectiveStatus === 'checking'
        ? 'bg-[var(--accent)] animate-pulse'
        : effectiveStatus === 'idle'
          ? 'bg-[var(--success)]'
          : effectiveStatus === 'error'
            ? 'bg-[var(--warning)]'
            : 'bg-[var(--text-muted)]';

  const initial = (item.displayName || item.handle.replace(/^@+/, '') || 'L')
    .trim()
    .charAt(0)
    .toUpperCase();

  return (
    <div className="relative w-10 h-10 shrink-0">
      <div className="w-10 h-10 rounded-full bg-[var(--bg-surface)] border border-[var(--border-default)] overflow-hidden flex items-center justify-center text-[14px] font-semibold text-[var(--text-primary)]">
        {item.avatar && !imgErr ? (
          <img
            src={item.avatar}
            alt={item.displayName}
            onError={() => setImgErr(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <span>{initial}</span>
        )}
      </div>
      <span
        className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[var(--bg-surface)] ${dotCls}`}
      />
    </div>
  );
};

export const WatchlistView: React.FC<WatchlistViewProps> = React.memo(({
  watchers,
  settings,
  onSaveSettings,
  onAddWatcher,
  onUpdateWatcher,
  onRemoveWatcher,
  onCheckWatcherNow,
  onCheckAllWatchers,
  onOpenQueue,
  onConfirm,
  onToast,
}) => {
  const { lang, t } = useI18n();
  const [showAddBar, setShowAddBar] = useState(false);
  const [inputVal, setInputVal] = useState('');
  const [displayNameVal, setDisplayNameVal] = useState('');
  const [intervalVal, setIntervalVal] = useState(5);
  const [qualityVal, setQualityVal] = useState<QualityPreset>('best');
  const [liveFromStartVal, setLiveFromStartVal] = useState(settings.liveFromStart);
  const [subfolderVal, setSubfolderVal] = useState(true);
  const [adding, setAdding] = useState(false);

  const [checkingAll, setCheckingAll] = useState(false);
  const [checkingIds, setCheckingIds] = useState<Record<string, boolean>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    displayName: string;
    intervalMinutes: number;
    qualityPreset: QualityPreset;
    liveFromStart: boolean;
    subfolderByUploader: boolean;
  } | null>(null);

  const [now, setNow] = useState(() => Date.now());

  const qualityOptions = useMemo<Array<{ id: QualityPreset; label: string }>>(
    () => [
      { id: 'best', label: t('最高画质', 'Best') },
      { id: '1080p', label: '1080p' },
      { id: '720p', label: '720p' },
      { id: 'audio', label: t('仅音频', 'Audio Only') },
    ],
    [t]
  );

  const qualityLabel = (preset: QualityPreset): string =>
    qualityOptions.find((q) => q.id === preset)?.label || preset;

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const handleToggleGlobal = async (enabled: boolean) => {
    try {
      await onSaveSettings({ watchlistEnabled: enabled });
      onToast({
        tone: 'info',
        title: enabled
          ? t('已开启全局开播监控', 'Auto Watch enabled')
          : t('已暂停全局开播监控', 'Auto Watch paused'),
      });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('更新监控开关失败', 'Failed to update watch toggle'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = inputVal.trim();
    if (!clean) {
      onToast({
        tone: 'warning',
        title: t(
          '请输入 Twitch、YouTube Live、Bilibili 直播间、Kick 或 X 广播链接',
          'Enter a Twitch, YouTube Live, Bilibili Live, Kick, or X broadcast URL'
        ),
      });
      return;
    }

    setAdding(true);
    try {
      const added = await onAddWatcher({
        input: clean,
        displayName: displayNameVal.trim() || undefined,
        intervalMinutes: intervalVal,
        qualityPreset: qualityVal,
        liveFromStart: liveFromStartVal,
        subfolderByUploader: subfolderVal,
      });
      setInputVal('');
      setDisplayNameVal('');
      setShowAddBar(false);
      onToast({
        tone: 'success',
        title: t(`已添加监控: ${added.displayName}`, `Added to watchlist: ${added.displayName}`),
        description: t(
          `将每 ${added.intervalMinutes} 分钟自动检测开播状态`,
          `Polling live status every ${added.intervalMinutes} min`
        ),
      });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('添加监控失败', 'Failed to add creator'),
        description: cleanIpcError(err, lang),
      });
    } finally {
      setAdding(false);
    }
  };

  const handleCheckAll = async () => {
    if (checkingAll || watchers.length === 0) return;
    setCheckingAll(true);
    try {
      await onCheckAllWatchers();
      onToast({
        tone: 'info',
        title: t('已完成一轮全部主播开播检测', 'Finished checking all watched channels'),
      });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('批量检测失败', 'Failed to check all channels'),
        description: cleanIpcError(err, lang),
      });
    } finally {
      setCheckingAll(false);
    }
  };

  const handleCheckOne = async (item: WatchlistItem) => {
    if (checkingIds[item.id]) return;
    setCheckingIds((prev) => ({ ...prev, [item.id]: true }));
    try {
      const updated = await onCheckWatcherNow(item.id);
      if (updated.status === 'recording' || updated.status === 'live') {
        onToast({
          tone: 'success',
          title: t(`${updated.displayName} 正在直播`, `${updated.displayName} is live`),
          description: t('已自动创建录制任务', 'Recording task started automatically'),
          actionLabel: t('查看队列', 'View Queue'),
          onAction: onOpenQueue,
        });
      } else if (updated.status === 'error') {
        onToast({
          tone: 'error',
          title: t(`${updated.displayName} 检测异常`, `Check failed for ${updated.displayName}`),
          description:
            updated.lastError ||
            t('请检查网络代理或 Cookie 状态', 'Please check proxy or cookie settings'),
        });
      } else {
        onToast({
          tone: 'info',
          title: t(`${updated.displayName} 当前未开播`, `${updated.displayName} is currently offline`),
        });
      }
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('检测失败', 'Check failed'),
        description: cleanIpcError(err, lang),
      });
    } finally {
      setCheckingIds((prev) => ({ ...prev, [item.id]: false }));
    }
  };

  const handleToggleItem = async (item: WatchlistItem, enabled: boolean) => {
    try {
      await onUpdateWatcher({ id: item.id, enabled });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('更新监控项失败', 'Failed to update watcher'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  const startEditing = (item: WatchlistItem) => {
    if (editingId === item.id) {
      setEditingId(null);
      setEditDraft(null);
      return;
    }
    setEditingId(item.id);
    setEditDraft({
      displayName: item.displayName,
      intervalMinutes: item.intervalMinutes,
      qualityPreset: item.qualityPreset,
      liveFromStart: item.liveFromStart,
      subfolderByUploader: item.subfolderByUploader,
    });
  };

  const handleSaveEdit = async (id: string) => {
    if (!editDraft) return;
    try {
      await onUpdateWatcher({
        id,
        displayName: editDraft.displayName.trim() || undefined,
        intervalMinutes: editDraft.intervalMinutes,
        qualityPreset: editDraft.qualityPreset,
        liveFromStart: editDraft.liveFromStart,
        subfolderByUploader: editDraft.subfolderByUploader,
      });
      setEditingId(null);
      setEditDraft(null);
      onToast({ tone: 'success', title: t('已更新监控预设', 'Watcher settings saved') });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('保存失败', 'Failed to save'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  const handleConfirmRemove = async (item: WatchlistItem) => {
    const handleText = formatHandleDisplay(item.handle);
    const res = await onConfirm({
      title: t(`移除监控「${item.displayName}」？`, `Remove "${item.displayName}" from watchlist?`),
      description: t(
        `将停止自动轮询 ${handleText} 的开播状态。已录制保存到本地的视频文件不会被删除。`,
        `Stops polling live status for ${handleText}. Previously recorded local files will not be deleted.`
      ),
      confirmLabel: t('确认移除', 'Remove'),
      tone: 'danger',
    });
    if (!res.confirmed) return;
    try {
      await onRemoveWatcher(item.id);
      if (editingId === item.id) {
        setEditingId(null);
        setEditDraft(null);
      }
      onToast({
        tone: 'info',
        title: t(`已移除监控: ${item.displayName}`, `Removed from watchlist: ${item.displayName}`),
      });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('移除失败', 'Failed to remove watcher'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Fixed 88px flush header */}
      <header className="app-drag h-[88px] shrink-0 px-7 pt-5 pb-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[18px] font-semibold tracking-tight text-[var(--text-primary)] truncate">
            {t('主播开播监控', 'Live Watchlist')}
          </h1>
          <p className="text-[12px] text-[var(--text-muted)] mt-0.5 truncate">
            {t(
              '定时轮询 Twitch、YouTube Live、Bilibili 直播间、Kick 与 X 广播链接，开播自动录制',
              'Poll Twitch, YouTube Live, Bilibili Live, Kick, and X broadcast links to auto-record'
            )}
          </p>
        </div>

        <div className="app-no-drag shrink-0 flex items-center gap-2">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-xs">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                settings.watchlistEnabled ? 'bg-[var(--success)]' : 'bg-[var(--text-muted)]'
              }`}
            />
            <span className="text-[12px] text-[var(--text-secondary)] whitespace-nowrap">
              {t('全局监控', 'Auto Watch')}
            </span>
            <Switch
              checked={settings.watchlistEnabled}
              onChange={(val) => void handleToggleGlobal(val)}
              ariaLabel={t('全局开播监控开关', 'Toggle global auto watch')}
              size="sm"
            />
          </div>

          {watchers.length > 0 && (
            <button
              type="button"
              disabled={checkingAll}
              onClick={() => void handleCheckAll()}
              className="h-8 px-3.5 rounded-full bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <ArrowsClockwise size={14} className={checkingAll ? 'animate-spin' : ''} />
              <span>{t('立即全部检测', 'Check All')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowAddBar((prev) => !prev)}
            className="h-8 px-4 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12.5px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98]"
          >
            <Plus size={14} weight="bold" />
            <span>{t('添加监控', 'Add Channel')}</span>
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto scrollbar-stable px-7 py-5 space-y-4">
        {/* Global paused notice */}
        {!settings.watchlistEnabled && watchers.length > 0 && (
          <div className="px-4 py-2.5 rounded-xl bg-[var(--warning-soft)] border border-[var(--warning-border)] flex items-center justify-between gap-3 text-[12.5px]">
            <div className="flex items-center gap-2 text-[var(--warning-text)] min-w-0">
              <WarningCircle size={16} weight="fill" className="shrink-0" />
              <span className="truncate">
                {t(
                  '全局开播监控当前已暂停，定时轮询不会触发自动录制。',
                  'Auto Watch is paused. Scheduled polling will not start automatic recordings.'
                )}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleToggleGlobal(true)}
              className="text-[var(--text-primary)] hover:text-[var(--accent)] font-medium whitespace-nowrap shrink-0"
            >
              {t('立即开启', 'Enable Now')}
            </button>
          </div>
        )}

        {/* Linear-style inline slide-down add bar */}
        <AnimatePresence initial={false}>
          {showAddBar && (
            <motion.form
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18 }}
              onSubmit={(e) => void handleAddSubmit(e)}
              className="overflow-hidden"
            >
              <div className="bg-[var(--bg-surface)] border border-[var(--accent-border)] rounded-xl p-4 space-y-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                    {t('新增开播监控频道', 'Add Live Channel to Watchlist')}
                  </span>
                  <button
                    type="button"
                    aria-label={t('收起添加栏', 'Close add form')}
                    onClick={() => setShowAddBar(false)}
                    className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X size={14} />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="sm:col-span-2">
                    <input
                      type="text"
                      value={inputVal}
                      onChange={(e) => setInputVal(e.target.value)}
                      placeholder={t(
                        '输入 Twitch、YouTube (@频道/live)、Bilibili 直播间、Kick 或 X 广播链接',
                        'Paste Twitch, YouTube (@channel/live), Bilibili Live, Kick, or X broadcast URL'
                      )}
                      className="w-full h-9 px-3 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[13px] text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
                    />
                  </div>
                  <div>
                    <input
                      type="text"
                      value={displayNameVal}
                      onChange={(e) => setDisplayNameVal(e.target.value)}
                      placeholder={t('可选备注名', 'Optional display name')}
                      className="w-full h-9 px-3 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[13px] text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
                    />
                  </div>
                </div>

                <p className="text-[11.5px] text-[var(--text-muted)] leading-relaxed">
                  {t(
                    '支持 twitch.tv/<频道>、youtube.com/@<频道>（自动补全 /live）、live.bilibili.com/<房间号>、kick.com/<频道> 及 x.com/i/broadcasts/... 广播链接。注：yt-dlp 暂不支持直接轮询 X 个人主页。',
                    'Supports twitch.tv/<channel>, youtube.com/@<channel> (auto /live), live.bilibili.com/<room>, kick.com/<channel>, and x.com/i/broadcasts/... URLs. Note: yt-dlp does not support polling bare X profile pages.'
                  )}
                </p>

                <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 text-[12px]">
                  {/* Polling interval */}
                  <div className="flex items-center gap-2">
                    <span className="text-[var(--text-muted)]">{t('轮询间隔:', 'Interval:')}</span>
                    <div className="inline-flex p-0.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                      {INTERVAL_OPTIONS.map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setIntervalVal(m)}
                          className={`px-2.5 py-1 rounded-md font-mono-tabular transition-colors ${
                            intervalVal === m
                              ? 'bg-[var(--bg-surface)] text-[var(--accent)] border border-[var(--border-default)]'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                          }`}
                        >
                          {t(`${m} 分钟`, `${m}m`)}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Quality preset */}
                  <div className="flex items-center gap-2">
                    <span className="text-[var(--text-muted)]">{t('画质:', 'Quality:')}</span>
                    <div className="inline-flex p-0.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                      {qualityOptions.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setQualityVal(opt.id)}
                          className={`px-2.5 py-1 rounded-md transition-colors ${
                            qualityVal === opt.id
                              ? 'bg-[var(--bg-surface)] text-[var(--accent)] border border-[var(--border-default)]'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Switches */}
                  <div className="flex items-center gap-2">
                    <span className="text-[var(--text-secondary)]">
                      {t('开播追录', 'Live from Start')}
                    </span>
                    <Switch
                      checked={liveFromStartVal}
                      onChange={setLiveFromStartVal}
                      ariaLabel={t('开播追录', 'Record live from start')}
                      size="sm"
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[var(--text-secondary)]">
                      {t('按主播分目录', 'Creator Subfolder')}
                    </span>
                    <Switch
                      checked={subfolderVal}
                      onChange={setSubfolderVal}
                      ariaLabel={t('按主播分目录保存', 'Save in creator subfolder')}
                      size="sm"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAddBar(false)}
                    className="h-8 px-3 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[12px] text-[var(--text-secondary)]"
                  >
                    {t('取消', 'Cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={adding}
                    className="h-8 px-4 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12px] font-semibold disabled:opacity-50"
                  >
                    {adding ? t('添加中...', 'Adding...') : t('确认添加', 'Add')}
                  </button>
                </div>
              </div>
            </motion.form>
          )}
        </AnimatePresence>

        {/* Empty state */}
        {watchers.length === 0 ? (
          <div className="bg-[var(--bg-surface)]/75 border border-dashed border-[var(--border-default)] rounded-[16px] shadow-[var(--shadow-card)] p-10 text-center space-y-3">
            <div className="w-11 h-11 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] flex items-center justify-center mx-auto">
              <Radio size={22} />
            </div>
            <div className="text-[14.5px] font-medium text-[var(--text-primary)]">
              {t('尚未添加开播监控频道', 'No live channels watched yet')}
            </div>
            <p className="text-[12.5px] text-[var(--text-muted)] max-w-lg mx-auto leading-relaxed">
              {t(
                '支持添加 Twitch、YouTube Live、Bilibili 直播间、Kick 频道及 X 广播链接。XCast 将在后台低负载轮询，开播即自动录制并推送桌面通知（注：yt-dlp 暂不支持直接监控 X 个人主页）。',
                'Add Twitch, YouTube Live, Bilibili Live, Kick channels, or X broadcast URLs. XCast polls in the background and starts recording automatically when a stream goes live (note: bare X profile pages are not supported by yt-dlp).'
              )}
            </p>
            <div>
              <button
                type="button"
                onClick={() => setShowAddBar(true)}
                className="px-4 py-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                <Plus size={14} weight="bold" />
                <span>{t('添加第一个监控频道', 'Add First Channel')}</span>
              </button>
            </div>
          </div>
        ) : (
          /* Single-column high-density monitor rows */
          <div className="space-y-2.5">
            {watchers.map((item) => {
              const isChecking = Boolean(checkingIds[item.id]) || item.status === 'checking';
              const isRecording = item.status === 'recording' || Boolean(item.activeTaskId);
              const isLive = item.status === 'live';
              const isPaused = !settings.watchlistEnabled || !item.enabled || item.status === 'paused';
              const isEditing = editingId === item.id && editDraft !== null;
              const handleDisplay = formatHandleDisplay(item.handle);

              return (
                <div key={item.id} className="mac-card p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3.5">
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <WatcherAvatar item={item} globalEnabled={settings.watchlistEnabled} />

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[14px] font-semibold text-[var(--text-primary)] truncate">
                            {item.displayName}
                          </span>
                          <span className="text-[12px] text-[var(--text-muted)] font-mono-tabular truncate">
                            {handleDisplay}
                          </span>

                          {isRecording || isLive ? (
                            <button
                              type="button"
                              onClick={onOpenQueue}
                              className="px-2 py-0.5 rounded-full bg-[var(--live-soft)] hover:bg-[var(--danger-soft)] border border-[var(--danger-border)] text-[var(--danger-text)] text-[11px] font-medium flex items-center gap-1 transition-colors"
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-[var(--live)] animate-pulse" />
                              <span>{isRecording ? t('正在录制', 'Recording') : t('正在直播', 'Live')}</span>
                              <ArrowUpRight size={11} />
                            </button>
                          ) : isChecking ? (
                            <span className="px-2 py-0.5 rounded-full bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] text-[11px] font-medium">
                              {t('检测中...', 'Checking...')}
                            </span>
                          ) : isPaused ? (
                            <span className="px-2 py-0.5 rounded-full bg-[var(--bg-control)] border border-[var(--border-subtle)] text-[var(--text-muted)] text-[11px]">
                              {t('已暂停', 'Paused')}
                            </span>
                          ) : item.status === 'error' ? (
                            <span className="px-2 py-0.5 rounded-full bg-[var(--warning-soft)] border border-[var(--warning-border)] text-[var(--warning-text)] text-[11px] font-medium">
                              {t('检测异常', 'Error')}
                            </span>
                          ) : (
                            <span className="text-[11.5px] text-[var(--success-text)] font-mono-tabular">
                              {t('待命', 'Standby')} ·{' '}
                              {item.lastCheckedAt
                                ? t(
                                    `上次检测 ${formatRelativeTime(item.lastCheckedAt, now, lang)}`,
                                    `Checked ${formatRelativeTime(item.lastCheckedAt, now, lang)}`
                                  )
                                : t('等待首次检测', 'Pending first check')}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
                          <span className="px-1.5 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-secondary)] font-mono-tabular">
                            {t(`每 ${item.intervalMinutes} 分钟`, `Every ${item.intervalMinutes}m`)}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-secondary)]">
                            {qualityLabel(item.qualityPreset)}
                          </span>
                          {item.liveFromStart && (
                            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-secondary)]">
                              {t('开播追录', 'From Start')}
                            </span>
                          )}
                          {item.subfolderByUploader && (
                            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-secondary)]">
                              {t('按主播分目录', 'Subfolder')}
                            </span>
                          )}
                          <span className="font-mono-tabular text-[var(--text-muted)]">
                            {t(`已录 ${item.recordedCount} 场`, `${item.recordedCount} recorded`)}
                          </span>
                        </div>

                        {item.status === 'error' && item.lastError && (
                          <div
                            className="text-[11.5px] text-[var(--warning-text)] truncate select-text"
                            title={item.lastError}
                          >
                            {t('异常信息:', 'Error:')} {item.lastError}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Right actions */}
                    <div className="flex items-center gap-2 shrink-0">
                      <Switch
                        checked={item.enabled}
                        onChange={(val) => void handleToggleItem(item, val)}
                        ariaLabel={t(`启停监控 ${item.displayName}`, `Toggle watch for ${item.displayName}`)}
                        size="sm"
                      />

                      <button
                        type="button"
                        title={t('立即检测开播状态', 'Check live status now')}
                        disabled={isChecking}
                        onClick={() => void handleCheckOne(item)}
                        className="h-7 px-2.5 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] border border-[var(--border-subtle)] text-[11.5px] text-[var(--text-primary)] flex items-center gap-1 transition-colors disabled:opacity-50 whitespace-nowrap"
                      >
                        <ArrowsClockwise size={13} className={isChecking ? 'animate-spin' : ''} />
                        <span>{t('立即检测', 'Check Now')}</span>
                      </button>

                      <button
                        type="button"
                        title={t('编辑预设', 'Edit preset')}
                        aria-label={t('编辑预设', 'Edit preset')}
                        onClick={() => startEditing(item)}
                        className={`w-7 h-7 rounded-md border flex items-center justify-center transition-colors ${
                          isEditing
                            ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                            : 'bg-[var(--bg-control)]/70 border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <PencilSimple size={14} />
                      </button>

                      <button
                        type="button"
                        title={t('移除监控', 'Remove watcher')}
                        aria-label={t('移除监控', 'Remove watcher')}
                        onClick={() => void handleConfirmRemove(item)}
                        className="w-7 h-7 rounded-md bg-[var(--bg-control)]/70 hover:bg-[var(--danger-soft)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--danger-text)] flex items-center justify-center transition-colors"
                      >
                        <Trash size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Inline preset editor */}
                  <AnimatePresence initial={false}>
                    {isEditing && editDraft && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.15 }}
                        className="overflow-hidden"
                      >
                        <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3 text-[12px]">
                          <div className="flex flex-wrap items-center gap-4">
                            <div className="flex items-center gap-2">
                              <span className="text-[var(--text-muted)]">{t('备注名:', 'Name:')}</span>
                              <input
                                type="text"
                                value={editDraft.displayName}
                                onChange={(e) =>
                                  setEditDraft({ ...editDraft, displayName: e.target.value })
                                }
                                className="h-7 w-40 px-2.5 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] select-text"
                              />
                            </div>

                            <div className="flex items-center gap-1.5">
                              <span className="text-[var(--text-muted)]">{t('间隔:', 'Interval:')}</span>
                              {INTERVAL_OPTIONS.map((m) => (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() =>
                                    setEditDraft({ ...editDraft, intervalMinutes: m })
                                  }
                                  className={`px-2 py-0.5 rounded font-mono-tabular ${
                                    editDraft.intervalMinutes === m
                                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)]'
                                      : 'bg-[var(--bg-subtle)] text-[var(--text-muted)] border border-[var(--border-subtle)]'
                                  }`}
                                >
                                  {m}m
                                </button>
                              ))}
                            </div>

                            <div className="flex items-center gap-1.5">
                              <span className="text-[var(--text-muted)]">{t('画质:', 'Quality:')}</span>
                              {qualityOptions.map((opt) => (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() =>
                                    setEditDraft({ ...editDraft, qualityPreset: opt.id })
                                  }
                                  className={`px-2 py-0.5 rounded ${
                                    editDraft.qualityPreset === opt.id
                                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)]'
                                      : 'bg-[var(--bg-subtle)] text-[var(--text-muted)] border border-[var(--border-subtle)]'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-5">
                              <div className="flex items-center gap-2">
                                <span className="text-[var(--text-secondary)]">
                                  {t('开播追录', 'Live from Start')}
                                </span>
                                <Switch
                                  checked={editDraft.liveFromStart}
                                  onChange={(v) =>
                                    setEditDraft({ ...editDraft, liveFromStart: v })
                                  }
                                  ariaLabel={t('开播追录', 'Record live from start')}
                                  size="sm"
                                />
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="text-[var(--text-secondary)]">
                                  {t('按主播分目录', 'Creator Subfolder')}
                                </span>
                                <Switch
                                  checked={editDraft.subfolderByUploader}
                                  onChange={(v) =>
                                    setEditDraft({ ...editDraft, subfolderByUploader: v })
                                  }
                                  ariaLabel={t('按主播分目录保存', 'Save in creator subfolder')}
                                  size="sm"
                                />
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(null);
                                  setEditDraft(null);
                                }}
                                className="h-7 px-2.5 rounded-md bg-[var(--bg-control)] text-[var(--text-secondary)]"
                              >
                                {t('取消', 'Cancel')}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleSaveEdit(item.id)}
                                className="h-7 px-3 rounded-md bg-[var(--accent)] text-white font-semibold flex items-center gap-1"
                              >
                                <Check size={13} weight="bold" />
                                <span>{t('保存', 'Save')}</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
});
