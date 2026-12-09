import { contextBridge, ipcRenderer } from 'electron';
import {
  AppSettings,
  AppUpdateState,
  ClipboardUrlEvent,
  DeepLinkEvent,
  DownloadTask,
  ExtensionCaptureEvent,
  TaskProgressPatch,
  TrayActionEvent,
  WatchlistItem,
  XCastAPI,
  YtdlpUpgradeEvent,
} from './types';

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: Electron.IpcRendererEvent, payload: T) => {
    listener(payload);
  };
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

const api: XCastAPI = {
  getEnv: () => ipcRenderer.invoke('xcast:get-env'),
  getDiskSpace: (dirPath) => ipcRenderer.invoke('xcast:get-disk-space', dirPath),
  getSettings: () => ipcRenderer.invoke('xcast:get-settings'),
  saveSettings: (partial) => ipcRenderer.invoke('xcast:save-settings', partial),
  checkYtdlpUpdate: () => ipcRenderer.invoke('xcast:check-ytdlp-update'),
  upgradeYtdlp: () => ipcRenderer.invoke('xcast:upgrade-ytdlp'),
  openLogsFolder: () => ipcRenderer.invoke('xcast:open-logs-folder'),

  getAppUpdateState: () => ipcRenderer.invoke('xcast:get-app-update-state'),
  checkAppUpdate: () => ipcRenderer.invoke('xcast:check-app-update'),
  downloadAppUpdate: () => ipcRenderer.invoke('xcast:download-app-update'),
  installAppUpdate: () => ipcRenderer.invoke('xcast:install-app-update'),

  regenerateBridgeToken: () => ipcRenderer.invoke('xcast:regenerate-bridge-token'),
  openExtensionFolder: () => ipcRenderer.invoke('xcast:open-extension-folder'),
  sendTestNotification: () => ipcRenderer.invoke('xcast:send-test-notification'),

  parseUrl: (url, overrideSettings) => ipcRenderer.invoke('xcast:parse-url', url, overrideSettings),
  parsePlaylist: (url, overrideSettings) => ipcRenderer.invoke('xcast:parse-playlist', url, overrideSettings),
  extractTranscript: (payload) => ipcRenderer.invoke('xcast:extract-transcript', payload),
  saveTranscript: (payload) => ipcRenderer.invoke('xcast:save-transcript', payload),
  cancelParse: () => ipcRenderer.invoke('xcast:cancel-parse'),
  enqueueBatch: (payload) => ipcRenderer.invoke('xcast:enqueue-batch', payload),
  notifyRendererReady: () => ipcRenderer.invoke('xcast:renderer-ready'),

  listTasks: () => ipcRenderer.invoke('xcast:list-tasks'),
  startDownload: (payload) => ipcRenderer.invoke('xcast:start-download', payload),
  stopAndSave: (taskId) => ipcRenderer.invoke('xcast:stop-and-save', taskId),
  pauseTask: (taskId) => ipcRenderer.invoke('xcast:pause-task', taskId),
  resumeTask: (taskId) => ipcRenderer.invoke('xcast:resume-task', taskId),
  pauseAll: () => ipcRenderer.invoke('xcast:pause-all'),
  resumeAll: () => ipcRenderer.invoke('xcast:resume-all'),
  cancelTask: (taskId) => ipcRenderer.invoke('xcast:cancel-task', taskId),
  retryTask: (taskId) => ipcRenderer.invoke('xcast:retry-task', taskId),
  retryAllFailed: () => ipcRenderer.invoke('xcast:retry-all-failed'),
  retryAllInterrupted: () => ipcRenderer.invoke('xcast:retry-all-interrupted'),
  deleteTask: (taskId, moveToTrash) => ipcRenderer.invoke('xcast:delete-task', taskId, moveToTrash),
  clearFinished: () => ipcRenderer.invoke('xcast:clear-finished'),

  listWatchers: () => ipcRenderer.invoke('xcast:list-watchers'),
  addWatcher: (payload) => ipcRenderer.invoke('xcast:add-watcher', payload),
  updateWatcher: (payload) => ipcRenderer.invoke('xcast:update-watcher', payload),
  removeWatcher: (watcherId) => ipcRenderer.invoke('xcast:remove-watcher', watcherId),
  checkWatcherNow: (watcherId) => ipcRenderer.invoke('xcast:check-watcher-now', watcherId),
  checkAllWatchers: () => ipcRenderer.invoke('xcast:check-all-watchers'),

  pickDirectory: () => ipcRenderer.invoke('xcast:pick-directory'),
  pickCookieFile: () => ipcRenderer.invoke('xcast:pick-cookie-file'),
  pickBinaryFile: (tool) => ipcRenderer.invoke('xcast:pick-binary-file', tool),
  pickTextFile: () => ipcRenderer.invoke('xcast:pick-text-file'),
  revealInFinder: (filePath) => ipcRenderer.invoke('xcast:reveal-in-finder', filePath),
  openFile: (filePath) => ipcRenderer.invoke('xcast:open-file', filePath),
  readClipboard: () => ipcRenderer.invoke('xcast:read-clipboard'),

  onTasksUpdated: (listener) => subscribe<DownloadTask[]>('xcast:tasks-updated', listener),
  onTaskProgress: (listener) => subscribe<TaskProgressPatch[]>('xcast:task-progress', listener),
  onWatchlistUpdated: (listener) => subscribe<WatchlistItem[]>('xcast:watchlist-updated', listener),
  onClipboardUrl: (listener) => subscribe<ClipboardUrlEvent>('xcast:clipboard-url', listener),
  onDeepLink: (listener) => subscribe<DeepLinkEvent>('xcast:deep-link', listener),
  onYtdlpUpgradeProgress: (listener) => subscribe<YtdlpUpgradeEvent>('xcast:ytdlp-upgrade-progress', listener),
  onTrayAction: (listener) => subscribe<TrayActionEvent>('xcast:tray-action', listener),
  onAppUpdateStatus: (listener) => subscribe<AppUpdateState>('xcast:app-update-status', listener),
  onExtensionCapture: (listener) => subscribe<ExtensionCaptureEvent>('xcast:extension-capture', listener),
  onSettingsUpdated: (listener) => subscribe<AppSettings>('xcast:settings-updated', listener),
};

contextBridge.exposeInMainWorld('xcast', api);
