import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  ClipboardText,
  DownloadSimple,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import {
  AddWatcherPayload,
  AppLanguage,
  AppSettings,
  AppUpdateState,
  ClipboardUrlEvent,
  DiskSpaceInfo,
  DownloadTask,
  EnvironmentInfo,
  ExtensionCaptureEvent,
  StartDownloadPayload,
  TaskProgressPatch,
  ThemeMode,
  UpdateWatcherPayload,
  WatchlistItem,
  YtdlpUpgradeEvent,
} from '../electron/types';
import { Sidebar, NavTab } from './components/Sidebar';
import { CaptureExternalRequest, CaptureView } from './components/CaptureView';
import { QueueView } from './components/QueueView';
import { WatchlistView } from './components/WatchlistView';
import { SettingsView } from './components/SettingsView';
import { ConfirmDialog, ConfirmDialogOptions } from './components/ConfirmDialog';
import { ToastContainer, ToastItem } from './components/ToastContainer';
import { OnboardingModal } from './components/OnboardingModal';
import { LegalModal } from './components/LegalModal';
import { I18nProvider } from './i18n';
import { cleanIpcError, detectPlatformTag, extractUrlsFromText } from './utils/format';

interface PendingConfirm {
  options: ConfirmDialogOptions;
  resolve: (result: { confirmed: boolean; checkboxChecked: boolean }) => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('capture');
  const [env, setEnv] = useState<EnvironmentInfo | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [tasks, setTasks] = useState<DownloadTask[]>([]);
  const [watchers, setWatchers] = useState<WatchlistItem[]>([]);
  const [diskSpace, setDiskSpace] = useState<DiskSpaceInfo | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [ytdlpUpgradeEvent, setYtdlpUpgradeEvent] = useState<YtdlpUpgradeEvent | null>(null);
  const [appUpdateState, setAppUpdateState] = useState<AppUpdateState | null>(null);
  const [manualOnboardingOpen, setManualOnboardingOpen] = useState(false);
  const [legalModalOpen, setLegalModalOpen] = useState(false);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false
  );

  const language: AppLanguage = settings?.language || 'zh-CN';
  const isEn = language === 'en';
  const languageRef = useRef<AppLanguage>(language);

  useEffect(() => {
    languageRef.current = language;
    document.documentElement.lang = language;
  }, [language]);

  const tr = useCallback(
    (zh: string, en: string) => (languageRef.current === 'en' ? en : zh),
    []
  );

  // Default to 'system' while settings are still loading so main.ts's nativeTheme prevents light flash
  const themeMode: ThemeMode = settings?.themeMode || 'system';
  const resolvedTheme: 'light' | 'dark' =
    themeMode === 'system' ? (systemPrefersDark ? 'dark' : 'light') : themeMode;

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    setSystemPrefersDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
  }, [resolvedTheme]);

  const showOnboarding = Boolean(
    settings && (settings.onboardingCompleted === false || manualOnboardingOpen)
  );

  // Toast stack with useRef-managed timers
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const toastSeqRef = useRef(0);

  // Unified confirm dialog
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);

  // Clipboard floating capture banner
  const [clipboardBanner, setClipboardBanner] = useState<ClipboardUrlEvent | null>(null);
  const lastDismissedClipboardUrlRef = useRef<string>('');

  // Full-window drag overlay
  const [isDraggingOverlay, setIsDraggingOverlay] = useState(false);
  const dragCounterRef = useRef(0);

  // Cross-view refs & external capture requests
  const [captureRequest, setCaptureRequest] = useState<CaptureExternalRequest | null>(null);
  const captureRequestSeqRef = useRef(0);
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const focusSingleUrlRef = useRef<(() => void) | null>(null);
  const queueSearchInputRef = useRef<HTMLInputElement | null>(null);
  const capturePrimaryActionRef = useRef<(() => void) | null>(null);

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((toast: Omit<ToastItem, 'id'>) => {
    toastSeqRef.current += 1;
    const id = `toast-${toastSeqRef.current}`;
    const duration = toast.tone === 'error' ? 5200 : toast.actionLabel ? 4600 : 3200;

    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    const timer = window.setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, duration);
    toastTimersRef.current.set(id, timer);
  }, []);

  useEffect(() => {
    return () => {
      for (const timer of toastTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      toastTimersRef.current.clear();
    };
  }, []);

  const requestConfirm = useCallback(
    (options: ConfirmDialogOptions) =>
      new Promise<{ confirmed: boolean; checkboxChecked: boolean }>((resolve) => {
        setPendingConfirm({ options, resolve });
      }),
    []
  );

  const handleConfirmCancel = useCallback(() => {
    setPendingConfirm((current) => {
      current?.resolve({ confirmed: false, checkboxChecked: false });
      return null;
    });
  }, []);

  const handleConfirmOk = useCallback((checkboxChecked: boolean) => {
    setPendingConfirm((current) => {
      current?.resolve({ confirmed: true, checkboxChecked });
      return null;
    });
  }, []);

  const dispatchCaptureRequest = useCallback((req: Omit<CaptureExternalRequest, 'id'>) => {
    captureRequestSeqRef.current += 1;
    setActiveTab('capture');
    setCaptureRequest({ ...req, id: captureRequestSeqRef.current });
  }, []);

  const refreshDiskSpace = useCallback(async (dirPath?: string) => {
    try {
      const info = await window.xcast.getDiskSpace(dirPath);
      setDiskSpace(info);
    } catch {
      // Non-fatal telemetry failure
    }
  }, []);

  const loadInitial = useCallback(async () => {
    setInitError(null);
    try {
      const [envData, settingsData, taskList, watcherList, updateState] = await Promise.all([
        window.xcast.getEnv(),
        window.xcast.getSettings(),
        window.xcast.listTasks(),
        window.xcast.listWatchers(),
        window.xcast.getAppUpdateState().catch(() => null),
      ]);
      setEnv(envData);
      setSettings(settingsData);
      setTasks(taskList);
      setWatchers(watcherList);
      if (updateState) {
        setAppUpdateState(updateState);
      }
      void refreshDiskSpace(settingsData.downloadDir);
    } catch (err: unknown) {
      const msg = cleanIpcError(err, languageRef.current);
      setInitError(msg);
      pushToast({
        tone: 'error',
        title: tr('工作台初始化失败', 'Workbench initialization failed'),
        description: msg,
      });
    }
  }, [pushToast, refreshDiskSpace, tr]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  // Subscribe to all IPC push channels and notify main process once ready
  useEffect(() => {
    const unsubTasks = window.xcast.onTasksUpdated((updated) => {
      setTasks(updated);
    });

    const unsubProgress = window.xcast.onTaskProgress((patches: TaskProgressPatch[]) => {
      if (!patches || patches.length === 0) return;
      const patchMap = new Map<string, TaskProgressPatch>();
      for (const p of patches) {
        patchMap.set(p.id, p);
      }
      setTasks((prev) => {
        let changed = false;
        const next = prev.map((task) => {
          const patch = patchMap.get(task.id);
          if (!patch) return task;
          changed = true;
          return {
            ...task,
            progress: patch.progress,
            speed: patch.speed ?? task.speed,
            eta: patch.eta ?? task.eta,
            downloadedBytes: patch.downloadedBytes ?? task.downloadedBytes,
            totalBytes: patch.totalBytes ?? task.totalBytes,
            fragmentIndex: patch.fragmentIndex ?? task.fragmentIndex,
            fragmentCount: patch.fragmentCount ?? task.fragmentCount,
            elapsedSeconds: patch.elapsedSeconds ?? task.elapsedSeconds,
            updatedAt: patch.updatedAt,
          };
        });
        return changed ? next : prev;
      });
    });

    const unsubWatchers = window.xcast.onWatchlistUpdated((updated) => {
      setWatchers(updated);
    });

    const unsubSettings = window.xcast.onSettingsUpdated?.((updated) => {
      setSettings(updated);
    });

    const unsubClipboard = window.xcast.onClipboardUrl((event) => {
      if (!event?.url) return;
      if (event.url === lastDismissedClipboardUrlRef.current) return;
      setClipboardBanner(event);
    });

    const unsubDeepLink = window.xcast.onDeepLink((event) => {
      if (!event?.url) return;
      dispatchCaptureRequest({
        mode: 'single',
        url: event.url,
        autoStart: Boolean(event.auto),
      });
      pushToast({
        tone: 'info',
        title: event.auto
          ? tr('收到 xcast:// 极速捕获链接', 'Received xcast:// instant capture link')
          : tr('收到 xcast:// 外部链接', 'Received external xcast:// link'),
        description: event.url,
      });
    });

    const unsubUpgrade = window.xcast.onYtdlpUpgradeProgress((event) => {
      setYtdlpUpgradeEvent(event);
      if (event.stage === 'completed') {
        void window.xcast.getEnv().then(setEnv).catch(() => {});
      }
    });

    const dispatchClipboardPayload = (rawText: string) => {
      const extracted = extractUrlsFromText(rawText || '');
      if (extracted.valid.length >= 2) {
        dispatchCaptureRequest({ mode: 'batch', urls: extracted.valid });
        pushToast({
          tone: 'info',
          title: tr(
            `已粘贴 ${extracted.valid.length} 条链接`,
            `Pasted ${extracted.valid.length} links`
          ),
          description: tr('已切换至批量导入模式', 'Switched to Batch Import mode'),
        });
      } else if (extracted.valid.length === 1) {
        dispatchCaptureRequest({ mode: 'single', url: extracted.valid[0] });
      } else {
        pushToast({
          tone: 'info',
          title: tr('剪贴板中未检测到有效链接', 'No valid URL found in clipboard'),
        });
      }
    };

    const unsubTray = window.xcast.onTrayAction((event) => {
      if (event.type === 'navigate' && event.tab) {
        setActiveTab(event.tab);
      } else if (event.type === 'paste-and-parse') {
        if (event.url && event.url.trim()) {
          dispatchClipboardPayload(event.url);
        } else {
          void window.xcast
            .readClipboard()
            .then((text) => dispatchClipboardPayload(text || ''))
            .catch((err: unknown) => {
              pushToast({
                tone: 'error',
                title: tr('读取剪贴板失败', 'Failed to read clipboard'),
                description: cleanIpcError(err, languageRef.current),
              });
            });
        }
      }
    });

    const unsubAppUpdate = window.xcast.onAppUpdateStatus((state: AppUpdateState) => {
      setAppUpdateState(state);
    });

    const unsubExtensionCapture = window.xcast.onExtensionCapture((event: ExtensionCaptureEvent) => {
      if (!event?.url) return;
      dispatchCaptureRequest({
        mode: 'single',
        url: event.url,
        ephemeralCookieFile: event.cookieFilePath,
        extensionSource: event.source,
        pageTitle: event.pageTitle,
      });
      pushToast({
        tone: event.cookieFilePath ? 'success' : 'info',
        title: event.cookieFilePath
          ? tr('已从浏览器扩展接收链接与站点 Cookie', 'Received URL and site cookies from extension')
          : tr('已从浏览器扩展接收链接', 'Received URL from browser extension'),
        description: event.pageTitle || event.url,
      });
    });

    void window.xcast.notifyRendererReady?.().catch(() => {});

    return () => {
      unsubTasks();
      unsubProgress();
      unsubWatchers();
      unsubSettings?.();
      unsubClipboard();
      unsubDeepLink();
      unsubUpgrade();
      unsubTray();
      unsubAppUpdate();
      unsubExtensionCapture();
    };
  }, [dispatchCaptureRequest, pushToast, tr]);

  // Periodically refresh disk space when downloadDir changes or during background activity
  useEffect(() => {
    if (!settings?.downloadDir) return undefined;
    void refreshDiskSpace(settings.downloadDir);
    const timer = window.setInterval(() => {
      void refreshDiskSpace(settings.downloadDir);
    }, 20000);
    return () => window.clearInterval(timer);
  }, [settings?.downloadDir, refreshDiskSpace]);

  // Full-window drag & drop listener
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      e.preventDefault();
      dragCounterRef.current += 1;
      if (dragCounterRef.current === 1) {
        setIsDraggingOverlay(true);
      }
    };

    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
    };

    const onDragLeave = (e: DragEvent) => {
      e.preventDefault();
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0) {
        setIsDraggingOverlay(false);
      }
    };

    const onDrop = async (e: DragEvent) => {
      e.preventDefault();
      dragCounterRef.current = 0;
      setIsDraggingOverlay(false);

      const dt = e.dataTransfer;
      if (!dt) return;

      // Check dropped .txt files first
      const txtFiles = Array.from(dt.files || []).filter(
        (f) => f.name.toLowerCase().endsWith('.txt') || f.type === 'text/plain'
      );

      if (txtFiles.length > 0) {
        try {
          const texts = await Promise.all(txtFiles.map((f) => f.text()));
          const combined = texts.join('\n');
          const extracted = extractUrlsFromText(combined);
          if (extracted.valid.length === 0) {
            pushToast({
              tone: 'warning',
              title: tr('拖入的文本文件中未检测到有效链接', 'No valid URLs found in dropped text file'),
            });
            return;
          }
          dispatchCaptureRequest({ mode: 'batch', urls: extracted.valid });
          pushToast({
            tone: 'success',
            title: tr(
              `已导入 ${extracted.valid.length} 条链接`,
              `Imported ${extracted.valid.length} links`
            ),
            description: tr('已自动切换至批量导入模式', 'Switched to Batch Import mode'),
          });
        } catch (err: unknown) {
          pushToast({
            tone: 'error',
            title: tr('读取拖入文件失败', 'Failed to read dropped file'),
            description: cleanIpcError(err, languageRef.current),
          });
        }
        return;
      }

      const uriList = dt.getData('text/uri-list');
      const plain = dt.getData('text/plain');
      const raw = `${uriList || ''}\n${plain || ''}`.trim();
      const extracted = extractUrlsFromText(raw);

      if (extracted.valid.length === 0) {
        pushToast({
          tone: 'warning',
          title: tr('未识别到有效的 http/https 链接', 'No valid http/https URL detected'),
        });
        return;
      }

      if (extracted.valid.length === 1) {
        dispatchCaptureRequest({ mode: 'single', url: extracted.valid[0] });
      } else {
        dispatchCaptureRequest({ mode: 'batch', urls: extracted.valid });
        pushToast({
          tone: 'info',
          title: tr(
            `检测到 ${extracted.valid.length} 条拖入链接`,
            `Detected ${extracted.valid.length} dropped links`
          ),
          description: tr('已切换至批量导入模式', 'Switched to Batch Import mode'),
        });
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);

    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [dispatchCaptureRequest, pushToast, tr]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (pendingConfirm || showOnboarding || legalModalOpen) return;

      const meta = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      if (key === 'escape') {
        if (clipboardBanner) {
          lastDismissedClipboardUrlRef.current = clipboardBanner.url;
          setClipboardBanner(null);
        }
        return;
      }

      if (!meta) return;

      if (key === '1') {
        e.preventDefault();
        setActiveTab('capture');
      } else if (key === '2') {
        e.preventDefault();
        setActiveTab('queue');
      } else if (key === '3') {
        e.preventDefault();
        setActiveTab('watchlist');
      } else if (key === '4' || key === ',') {
        e.preventDefault();
        setActiveTab('settings');
      } else if (key === 'l') {
        e.preventDefault();
        setActiveTab('capture');
        window.requestAnimationFrame(() => {
          if (focusSingleUrlRef.current) {
            focusSingleUrlRef.current();
          } else {
            urlInputRef.current?.focus();
            urlInputRef.current?.select();
          }
        });
      } else if (key === 'f') {
        e.preventDefault();
        setActiveTab('queue');
        window.requestAnimationFrame(() => {
          queueSearchInputRef.current?.focus();
          queueSearchInputRef.current?.select();
        });
      } else if (key === 'enter') {
        if (activeTab === 'capture' && capturePrimaryActionRef.current) {
          e.preventDefault();
          capturePrimaryActionRef.current();
        }
      } else if (key === 'v' && !isEditableTarget(e.target)) {
        e.preventDefault();
        void window.xcast
          .readClipboard()
          .then((text) => {
            const extracted = extractUrlsFromText(text || '');
            if (extracted.valid.length >= 2) {
              dispatchCaptureRequest({ mode: 'batch', urls: extracted.valid });
              pushToast({
                tone: 'info',
                title: tr(
                  `已粘贴 ${extracted.valid.length} 条链接`,
                  `Pasted ${extracted.valid.length} links`
                ),
                description: tr('已切换至批量导入模式', 'Switched to Batch Import mode'),
              });
            } else if (extracted.valid.length === 1) {
              dispatchCaptureRequest({ mode: 'single', url: extracted.valid[0] });
            } else {
              pushToast({
                tone: 'info',
                title: tr('剪贴板中未找到有效链接', 'No valid URL found in clipboard'),
              });
            }
          })
          .catch((err: unknown) => {
            pushToast({
              tone: 'error',
              title: tr('读取剪贴板失败', 'Failed to read clipboard'),
              description: cleanIpcError(err, languageRef.current),
            });
          });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTab,
    clipboardBanner,
    dispatchCaptureRequest,
    legalModalOpen,
    pendingConfirm,
    pushToast,
    showOnboarding,
    tr,
  ]);

  const handleSaveSettings = useCallback(
    async (partial: Partial<AppSettings>): Promise<AppSettings> => {
      const next = await window.xcast.saveSettings(partial);
      setSettings(next);
      if (
        partial.customYtdlpPath !== undefined ||
        partial.customFfmpegPath !== undefined ||
        partial.proxyMode !== undefined ||
        partial.proxyUrl !== undefined ||
        partial.bridgeEnabled !== undefined ||
        partial.bridgePort !== undefined
      ) {
        const refreshedEnv = await window.xcast.getEnv();
        setEnv(refreshedEnv);
      }
      if (partial.updateFeedUrl !== undefined) {
        const refreshedUpdate = await window.xcast.getAppUpdateState().catch(() => null);
        if (refreshedUpdate) {
          setAppUpdateState(refreshedUpdate);
        }
      }
      if (partial.downloadDir !== undefined) {
        void refreshDiskSpace(next.downloadDir);
      }
      return next;
    },
    [refreshDiskSpace]
  );

  const handleRegenerateBridgeToken = useCallback(async (): Promise<string> => {
    const nextToken = await window.xcast.regenerateBridgeToken();
    setSettings((prev) => (prev ? { ...prev, bridgeToken: nextToken } : prev));
    return nextToken;
  }, []);

  const handleRefreshEnv = useCallback(async () => {
    const refreshedEnv = await window.xcast.getEnv();
    setEnv(refreshedEnv);
  }, []);

  const handleStartDownload = useCallback(
    async (payload: StartDownloadPayload): Promise<DownloadTask> => {
      return window.xcast.startDownload(payload);
    },
    []
  );

  const handleToggleTheme = useCallback(() => {
    const nextTheme: ThemeMode = resolvedTheme === 'dark' ? 'light' : 'dark';
    void handleSaveSettings({ themeMode: nextTheme }).catch((err: unknown) => {
      pushToast({
        tone: 'error',
        title: tr('切换外观失败', 'Failed to switch theme'),
        description: cleanIpcError(err, languageRef.current),
      });
    });
  }, [handleSaveSettings, pushToast, resolvedTheme, tr]);

  const handleToggleLanguage = useCallback(() => {
    const nextLang: AppLanguage = language === 'en' ? 'zh-CN' : 'en';
    void handleSaveSettings({ language: nextLang }).catch((err: unknown) => {
      pushToast({
        tone: 'error',
        title: tr('切换语言失败', 'Failed to switch language'),
        description: cleanIpcError(err, languageRef.current),
      });
    });
  }, [handleSaveSettings, language, pushToast, tr]);

  const handleOpenCapture = useCallback(() => setActiveTab('capture'), []);
  const handleOpenQueue = useCallback(() => setActiveTab('queue'), []);
  const handleOpenSettings = useCallback(() => setActiveTab('settings'), []);
  const handleOpenLegalModal = useCallback(() => setLegalModalOpen(true), []);
  const handleCloseLegalModal = useCallback(() => setLegalModalOpen(false), []);
  const handleReopenOnboarding = useCallback(() => setManualOnboardingOpen(true), []);
  const handleCloseOnboarding = useCallback(() => setManualOnboardingOpen(false), []);

  const handleStopAndSave = useCallback((id: string) => window.xcast.stopAndSave(id), []);
  const handlePauseTask = useCallback((id: string) => window.xcast.pauseTask(id), []);
  const handleResumeTask = useCallback((id: string) => window.xcast.resumeTask(id), []);
  const handlePauseAllTasks = useCallback(() => window.xcast.pauseAll(), []);
  const handleResumeAllTasks = useCallback(() => window.xcast.resumeAll(), []);
  const handleCancelTask = useCallback((id: string) => window.xcast.cancelTask(id), []);
  const handleRetryTask = useCallback((id: string) => window.xcast.retryTask(id), []);
  const handleRetryAllInterrupted = useCallback(() => window.xcast.retryAllInterrupted(), []);
  const handleDeleteTask = useCallback(
    (id: string, moveToTrash?: boolean) => window.xcast.deleteTask(id, moveToTrash),
    []
  );
  const handleClearFinished = useCallback(() => window.xcast.clearFinished(), []);
  const handleAddWatcher = useCallback(
    (payload: AddWatcherPayload) => window.xcast.addWatcher(payload),
    []
  );
  const handleUpdateWatcher = useCallback(
    (payload: UpdateWatcherPayload) => window.xcast.updateWatcher(payload),
    []
  );
  const handleRemoveWatcher = useCallback((id: string) => window.xcast.removeWatcher(id), []);
  const handleCheckWatcherNow = useCallback((id: string) => window.xcast.checkWatcherNow(id), []);
  const handleCheckAllWatchers = useCallback(() => window.xcast.checkAllWatchers(), []);

  // Keep a stable reference for CaptureView duplicate detection so 250ms progress ticks
  // NEVER force the 3,000-line CaptureView (mounted even when hidden) to re-render!
  const captureMatchCacheRef = useRef<{ sig: string; list: DownloadTask[] }>({ sig: '', list: [] });
  const captureMatchTasks = useMemo(() => {
    let sig = `${tasks.length}:`;
    for (let i = 0; i < tasks.length; i += 1) {
      const item = tasks[i];
      sig += `${item.id}|${item.status}|${item.url}|${item.outputPath || ''};`;
    }
    if (captureMatchCacheRef.current.sig === sig) {
      return captureMatchCacheRef.current.list;
    }
    captureMatchCacheRef.current = { sig, list: tasks };
    return tasks;
  }, [tasks]);

  return (
    <I18nProvider language={language}>
      <MotionConfig reducedMotion="user">
        <div className="h-screen w-screen overflow-hidden bg-transparent text-[var(--text-primary)] flex relative">
          <Sidebar
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            tasks={tasks}
            watchers={watchers}
            diskSpace={diskSpace}
            env={env}
            settings={settings}
            appUpdateState={appUpdateState}
            resolvedTheme={resolvedTheme}
            themeMode={themeMode}
            onToggleTheme={handleToggleTheme}
            onToggleLanguage={handleToggleLanguage}
          />

          <main className="flex-1 min-w-0 h-full overflow-hidden bg-[var(--bg-canvas)] relative">
            {/* Floating clipboard capture capsule */}
            <AnimatePresence>
              {clipboardBanner && (
                <motion.div
                  initial={{ opacity: 0, y: -14 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -12 }}
                  transition={{ duration: 0.16 }}
                  className="absolute top-3 left-1/2 -translate-x-1/2 z-40 max-w-[min(620px,calc(100%-32px))] w-full px-4 pointer-events-none"
                >
                  <div className="pointer-events-auto mac-glass border-[var(--accent-border)] rounded-full px-4 py-2 flex items-center gap-2.5">
                    <ClipboardText size={15} className="text-[var(--accent)] shrink-0" />
                    <span className="px-2.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-semibold shrink-0">
                      {detectPlatformTag(clipboardBanner.url, language)}
                    </span>
                    <span
                      title={clipboardBanner.url}
                      className="flex-1 min-w-0 truncate text-[12px] font-mono-tabular text-[var(--text-primary)]"
                    >
                      {clipboardBanner.url}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const targetUrl = clipboardBanner.url;
                        lastDismissedClipboardUrlRef.current = targetUrl;
                        setClipboardBanner(null);
                        dispatchCaptureRequest({ mode: 'single', url: targetUrl });
                      }}
                      className="px-3.5 py-1 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[11.5px] font-semibold shrink-0 shadow-sm transition-colors"
                    >
                      {isEn ? 'Inspect' : '解析预览'}
                    </button>
                    <button
                      type="button"
                      aria-label={isEn ? 'Dismiss clipboard URL' : '忽略剪贴板链接'}
                      onClick={() => {
                        lastDismissedClipboardUrlRef.current = clipboardBanner.url;
                        setClipboardBanner(null);
                      }}
                      className="p-1 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-control)] transition-colors shrink-0"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {!settings ? (
              <div className="h-full flex flex-col items-center justify-center gap-3 px-6 text-center">
                {initError ? (
                  <>
                    <WarningCircle size={28} weight="fill" className="text-[var(--danger)]" />
                    <div className="text-[14px] font-semibold text-[var(--text-primary)]">
                      {isEn ? 'Workbench initialization failed' : '工作台初始化异常'}
                    </div>
                    <div className="text-[12.5px] text-[var(--text-muted)] max-w-md select-text">
                      {initError}
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadInitial()}
                      className="mt-1 px-5 py-2 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[12.5px] font-semibold shadow-[var(--shadow-accent)]"
                    >
                      {isEn ? 'Retry' : '重试初始化'}
                    </button>
                  </>
                ) : (
                  <div className="text-[13px] text-[var(--text-muted)]">
                    {isEn ? 'Initializing XCast workbench...' : '正在初始化工作台...'}
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* Keep CaptureView mounted via CSS hidden so tab switching preserves URL & parsed results */}
                <div className={activeTab === 'capture' ? 'h-full' : 'hidden'}>
                  <CaptureView
                    settings={settings}
                    env={env}
                    tasks={captureMatchTasks}
                    urlInputRef={urlInputRef}
                    focusSingleUrlRef={focusSingleUrlRef}
                    externalRequest={captureRequest}
                    primaryActionRef={capturePrimaryActionRef}
                    onSaveSettings={handleSaveSettings}
                    onStartDownload={handleStartDownload}
                    onOpenQueue={handleOpenQueue}
                    onOpenSettings={handleOpenSettings}
                    onToast={pushToast}
                  />
                </div>

                {activeTab === 'queue' && (
                  <QueueView
                    tasks={tasks}
                    searchInputRef={queueSearchInputRef}
                    onStopAndSave={handleStopAndSave}
                    onPause={handlePauseTask}
                    onResume={handleResumeTask}
                    onPauseAll={handlePauseAllTasks}
                    onResumeAll={handleResumeAllTasks}
                    onCancel={handleCancelTask}
                    onRetry={handleRetryTask}
                    onRetryAllInterrupted={handleRetryAllInterrupted}
                    onDelete={handleDeleteTask}
                    onClearFinished={handleClearFinished}
                    onGoCapture={handleOpenCapture}
                    onGoSettings={handleOpenSettings}
                    onConfirm={requestConfirm}
                    onToast={pushToast}
                  />
                )}

                {activeTab === 'watchlist' && (
                  <WatchlistView
                    watchers={watchers}
                    settings={settings}
                    onSaveSettings={handleSaveSettings}
                    onAddWatcher={handleAddWatcher}
                    onUpdateWatcher={handleUpdateWatcher}
                    onRemoveWatcher={handleRemoveWatcher}
                    onCheckWatcherNow={handleCheckWatcherNow}
                    onCheckAllWatchers={handleCheckAllWatchers}
                    onOpenQueue={handleOpenQueue}
                    onConfirm={requestConfirm}
                    onToast={pushToast}
                  />
                )}

                {activeTab === 'settings' && (
                  <SettingsView
                    settings={settings}
                    env={env}
                    ytdlpUpgradeEvent={ytdlpUpgradeEvent}
                    appUpdateState={appUpdateState}
                    onAppUpdateStateChange={setAppUpdateState}
                    onSaveSettings={handleSaveSettings}
                    onRegenerateBridgeToken={handleRegenerateBridgeToken}
                    onRefreshEnv={handleRefreshEnv}
                    onOpenLegalModal={handleOpenLegalModal}
                    onReopenOnboarding={handleReopenOnboarding}
                    onToast={pushToast}
                  />
                )}
              </>
            )}
          </main>

          {/* Full-window drag & drop overlay */}
          <AnimatePresence>
            {isDraggingOverlay && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="fixed inset-0 z-50 bg-[var(--bg-overlay)] backdrop-blur-xl p-6 flex items-center justify-center pointer-events-none"
              >
                <div className="w-full h-full rounded-[22px] border-2 border-dashed border-[var(--accent)] bg-[var(--accent-soft)] flex flex-col items-center justify-center gap-3 text-center">
                  <div className="w-14 h-14 rounded-[16px] bg-[var(--accent)] text-white shadow-[var(--shadow-accent)] flex items-center justify-center">
                    <DownloadSimple size={28} weight="bold" />
                  </div>
                  <div className="text-[17px] font-semibold text-[var(--text-primary)]">
                    {isEn ? 'Drop links or .txt playlist here' : '松开以捕获链接或批量清单'}
                  </div>
                  <div className="text-[13px] text-[var(--text-secondary)]">
                    {isEn
                      ? 'Single URL opens instant preview; multiple URLs or .txt switch to batch import.'
                      : '单条网址将自动进入解析预览，多条链接或 .txt 文件将自动切换批量导入'}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* First-run & re-runnable onboarding wizard */}
          {settings && (
            <OnboardingModal
              open={showOnboarding}
              canDismiss={Boolean(settings.onboardingCompleted)}
              settings={settings}
              env={env}
              diskSpace={diskSpace}
              onSaveSettings={handleSaveSettings}
              onRefreshEnv={handleRefreshEnv}
              onClose={handleCloseOnboarding}
              onToast={pushToast}
            />
          )}

          {/* Privacy & compliance modal */}
          <LegalModal
            open={legalModalOpen}
            legalAcceptedAt={settings?.legalAcceptedAt}
            appVersion={env?.appVersion}
            onClose={handleCloseLegalModal}
          />

          {/* Unified confirm dialog */}
          <ConfirmDialog
            open={Boolean(pendingConfirm)}
            options={pendingConfirm?.options ?? null}
            onCancel={handleConfirmCancel}
            onConfirm={handleConfirmOk}
          />

          {/* Global toast stack */}
          <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        </div>
      </MotionConfig>
    </I18nProvider>
  );
}

export default App;
