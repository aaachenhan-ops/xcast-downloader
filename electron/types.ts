export type CookieMode = 'none' | 'browser' | 'file';
export type ProxyMode = 'system' | 'custom' | 'direct';
export type AudioFormat = 'm4a' | 'mp3' | 'flac' | 'wav';
export type OutputContainer = 'mp4' | 'mkv';
export type QualityPreset = 'best' | '1080p' | '720p' | 'audio';
export type ThemeMode = 'light' | 'dark' | 'system';
export type AppLanguage = 'zh-CN' | 'en';
export type TranscriptFormat = 'markdown' | 'txt' | 'srt';
export type PlatformId =
  | 'all'
  | 'x'
  | 'youtube'
  | 'instagram'
  | 'facebook'
  | 'tiktok'
  | 'bilibili'
  | 'xiaohongshu'
  | 'douyin'
  | 'twitch'
  | 'other';

export interface AppSettings {
  downloadDir: string;
  maxConcurrent: number;
  concurrentFragments: number;
  cookieMode: CookieMode;
  cookieBrowser: string;
  cookieFilePath: string;
  proxyMode: ProxyMode;
  proxyUrl: string;
  liveFromStart: boolean;
  audioFormat: AudioFormat;
  outputContainer: OutputContainer;
  embedMetadata: boolean;
  embedThumbnail: boolean;
  embedChapters: boolean;
  preferH264: boolean;
  sponsorBlock: boolean;
  subfolderByPlatform: boolean;
  downloadSubs: boolean;
  downloadDanmaku: boolean;
  subLangs: string;
  embedSubs: boolean;
  rateLimit: string;
  minFreeSpaceMB: number;
  clipboardMonitor: boolean;
  notificationsEnabled: boolean;
  closeToTray: boolean;
  watchlistEnabled: boolean;
  customYtdlpPath: string;
  customFfmpegPath: string;
  filenameTemplate: string;
  bridgeEnabled: boolean;
  bridgePort: number;
  bridgeToken: string;
  onboardingCompleted: boolean;
  legalAcceptedAt?: number;
  updateFeedUrl: string;
  themeMode: ThemeMode;
  language: AppLanguage;
}

export type ParseOverrideSettings = Pick<
  Partial<AppSettings>,
  'cookieMode' | 'cookieBrowser' | 'cookieFilePath' | 'proxyMode' | 'proxyUrl'
> & {
  ephemeralCookieFile?: string;
};

export interface WindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized?: boolean;
}

export interface DiskSpaceInfo {
  path: string;
  freeBytes: number;
  totalBytes: number;
  availableBytes: number;
}

export type BinarySource = 'custom' | 'managed' | 'bundled' | 'system' | null;

export interface EnvironmentInfo {
  ytdlpPath: string | null;
  ytdlpVersion: string | null;
  ytdlpSource: BinarySource;
  ytdlpAgeDays: number | null;
  ytdlpOutdated: boolean;
  ffmpegPath: string | null;
  ffmpegVersion: string | null;
  ffmpegSource: BinarySource;
  ffprobePath: string | null;
  ffprobeVersion: string | null;
  ffprobeSource: BinarySource;
  detectedBrowsers: string[];
  resolvedSystemProxy: string | null;
  defaultDownloadDir: string;
  logsDir: string;
  appVersion: string;
  bridgeRunning: boolean;
  bridgePort: number;
  extensionDir: string;
}

export type AppUpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'
  | 'unconfigured';

export interface AppUpdateState {
  status: AppUpdateStatus;
  currentVersion: string;
  latestVersion?: string;
  releaseNotes?: string;
  percent?: number;
  bytesPerSecond?: number;
  error?: string;
  message?: string;
  feedUrl: string;
  checkedAt?: number;
}

export interface YtdlpUpdateInfo {
  currentVersion: string | null;
  latestVersion: string | null;
  hasUpdate: boolean;
  releaseUrl?: string;
  checkedAt: number;
  error?: string;
}

export interface YtdlpUpgradeEvent {
  stage: 'checking' | 'downloading' | 'verifying' | 'installing' | 'completed' | 'error';
  message: string;
  progress?: number;
  version?: string;
  binaryPath?: string;
}

export interface YtdlpUpgradeResult {
  success: boolean;
  version?: string;
  binaryPath?: string;
  message: string;
}

export interface MediaFormat {
  formatId: string;
  label: string;
  ext: string;
  width?: number;
  height?: number;
  fps?: number;
  tbr?: number;
  vcodec?: string;
  acodec?: string;
  codecLabel?: string;
  isWatermarked?: boolean;
  badge?: string;
  protocol?: string;
  filesize?: number;
  estimatedSize?: number;
  hasVideo: boolean;
  hasAudio: boolean;
  audioOnly?: boolean;
  isRecommended?: boolean;
}

export interface PlaylistHint {
  detected: boolean;
  reason: string;
  playlistUrl: string;
}

export interface PlaylistEntry {
  id: string;
  index: number;
  title: string;
  url: string;
  duration?: number;
  thumbnail?: string;
  uploader?: string;
}

export interface PlaylistInfo {
  id: string;
  title: string;
  uploader: string;
  platform: Exclude<PlatformId, 'all'>;
  platformLabel: string;
  webpageUrl: string;
  totalCount: number;
  entries: PlaylistEntry[];
}

export interface MediaInfo {
  url: string;
  webpageUrl: string;
  extractor: string;
  platform: Exclude<PlatformId, 'all'>;
  platformLabel: string;
  platformHint?: string;
  playlistHint?: PlaylistHint;
  chaptersCount?: number;
  subtitlesAvailable?: string[];
  id: string;
  title: string;
  uploader: string;
  uploaderId?: string;
  thumbnail?: string;
  isLive: boolean;
  wasLive: boolean;
  liveStatus?: string;
  timestamp?: number;
  duration?: number;
  durationProbed?: boolean;
  segmentCount?: number;
  isAudioOnlySource?: boolean;
  formats: MediaFormat[];
}

export type TaskStatus =
  | 'queued'
  | 'downloading'
  | 'recording'
  | 'finalizing'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'canceled';

export interface StartDownloadPayload {
  url: string;
  title: string;
  uploader: string;
  thumbnail?: string;
  platform?: Exclude<PlatformId, 'all'>;
  isLive: boolean;
  liveFromStart: boolean;
  formatId: string;
  formatLabel: string;
  audioOnly: boolean;
  hasVideoAndAudio?: boolean;
  outputDir?: string;
  subfolderName?: string;
  estimatedSize?: number;
  segmentCount?: number;
  sourceWatcherId?: string;
  broadcastId?: string;
  forceDuplicate?: boolean;
  ephemeralCookieFile?: string;
  clipStart?: string;
  clipEnd?: string;
  sponsorBlock?: boolean;
  preferH264?: boolean;
  embedChapters?: boolean;
  saveThumbnailFile?: boolean;
  downloadSubsOverride?: boolean;
  downloadDanmaku?: boolean;
  audioFormatOverride?: AudioFormat;
}

export interface DownloadTask {
  id: string;
  url: string;
  title: string;
  uploader: string;
  thumbnail?: string;
  platform?: Exclude<PlatformId, 'all'>;
  isLive: boolean;
  liveFromStart: boolean;
  formatId: string;
  formatLabel: string;
  audioOnly: boolean;
  hasVideoAndAudio?: boolean;
  outputDir: string;
  subfolderName?: string;
  outputPath?: string;
  predestPath?: string;
  status: TaskStatus;
  progress: number;
  speed?: string;
  eta?: string;
  downloadedBytes?: number;
  totalBytes?: number;
  fragmentIndex?: number;
  fragmentCount?: number;
  elapsedSeconds?: number;
  error?: string;
  logs: string[];
  sourceWatcherId?: string;
  broadcastId?: string;
  ephemeralCookieFile?: string;
  clipStart?: string;
  clipEnd?: string;
  sponsorBlock?: boolean;
  preferH264?: boolean;
  embedChapters?: boolean;
  saveThumbnailFile?: boolean;
  downloadSubsOverride?: boolean;
  downloadDanmaku?: boolean;
  audioFormatOverride?: AudioFormat;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

export interface TaskProgressPatch {
  id: string;
  progress: number;
  speed?: string;
  eta?: string;
  downloadedBytes?: number;
  totalBytes?: number;
  fragmentIndex?: number;
  fragmentCount?: number;
  elapsedSeconds?: number;
  updatedAt: number;
}

export interface BatchEnqueuePayload {
  urls: string[];
  qualityPreset: QualityPreset;
  liveFromStart: boolean;
  outputDir?: string;
  subfolderName?: string;
  sponsorBlock?: boolean;
  preferH264?: boolean;
  ephemeralCookieFile?: string;
}

export interface BatchEnqueueItemResult {
  url: string;
  ok: boolean;
  taskId?: string;
  title?: string;
  error?: string;
}

export interface BatchEnqueueResult {
  total: number;
  queued: number;
  failed: number;
  results: BatchEnqueueItemResult[];
}

export type WatcherStatus = 'idle' | 'checking' | 'live' | 'recording' | 'paused' | 'error';

export interface WatchlistItem {
  id: string;
  input: string;
  handle: string;
  displayName: string;
  targetUrl: string;
  avatar?: string;
  enabled: boolean;
  intervalMinutes: number;
  qualityPreset: QualityPreset;
  liveFromStart: boolean;
  subfolderByUploader: boolean;
  outputDir?: string;
  status: WatcherStatus;
  lastCheckedAt?: number;
  lastLiveAt?: number;
  lastBroadcastId?: string;
  activeTaskId?: string;
  recordedCount: number;
  lastError?: string;
  createdAt: number;
  updatedAt: number;
}

export interface AddWatcherPayload {
  input: string;
  displayName?: string;
  intervalMinutes?: number;
  qualityPreset?: QualityPreset;
  liveFromStart?: boolean;
  subfolderByUploader?: boolean;
  outputDir?: string;
}

export interface UpdateWatcherPayload {
  id: string;
  displayName?: string;
  enabled?: boolean;
  intervalMinutes?: number;
  qualityPreset?: QualityPreset;
  liveFromStart?: boolean;
  subfolderByUploader?: boolean;
  outputDir?: string;
}

export interface ClipboardUrlEvent {
  url: string;
  platform: string;
  detectedAt: number;
}

export interface DeepLinkEvent {
  url: string;
  auto: boolean;
  rawUri: string;
  receivedAt: number;
}

export interface ExtensionCaptureEvent {
  url: string;
  pageTitle?: string;
  cookieFilePath?: string;
  source: string;
  receivedAt: number;
}

export interface TestNotificationResult {
  ok: boolean;
  message: string;
}

export interface TrayActionEvent {
  type: 'paste-and-parse' | 'navigate';
  tab?: 'capture' | 'queue' | 'watchlist' | 'settings';
  url?: string;
}

export interface TextFileResult {
  name: string;
  content: string;
}

export interface ExtractTranscriptPayload {
  url: string;
  title?: string;
  uploader?: string;
  platform?: Exclude<PlatformId, 'all'>;
  subLangs?: string;
  saveToDir?: string;
  saveFormat?: TranscriptFormat;
  ephemeralCookieFile?: string;
}

export interface SaveTranscriptPayload {
  content: string;
  format: TranscriptFormat;
  title: string;
  language?: string;
  outputDir: string;
  platform?: PlatformId;
}

export interface TranscriptResult {
  language: string;
  cueCount: number;
  charCount: number;
  plainText: string;
  markdown: string;
  srt: string;
  savedPath?: string;
}

export interface XCastAPI {
  getEnv: () => Promise<EnvironmentInfo>;
  getDiskSpace: (dirPath?: string) => Promise<DiskSpaceInfo | null>;
  getSettings: () => Promise<AppSettings>;
  saveSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  checkYtdlpUpdate: () => Promise<YtdlpUpdateInfo>;
  upgradeYtdlp: () => Promise<YtdlpUpgradeResult>;
  openLogsFolder: () => Promise<void>;

  getAppUpdateState: () => Promise<AppUpdateState>;
  checkAppUpdate: () => Promise<AppUpdateState>;
  downloadAppUpdate: () => Promise<AppUpdateState>;
  installAppUpdate: () => Promise<void>;

  regenerateBridgeToken: () => Promise<string>;
  openExtensionFolder: () => Promise<void>;
  sendTestNotification: () => Promise<TestNotificationResult>;

  parseUrl: (url: string, overrideSettings?: ParseOverrideSettings) => Promise<MediaInfo>;
  parsePlaylist: (url: string, overrideSettings?: ParseOverrideSettings) => Promise<PlaylistInfo>;
  extractTranscript: (payload: ExtractTranscriptPayload) => Promise<TranscriptResult>;
  saveTranscript: (payload: SaveTranscriptPayload) => Promise<{ savedPath: string }>;
  cancelParse: () => Promise<void>;
  enqueueBatch: (payload: BatchEnqueuePayload) => Promise<BatchEnqueueResult>;
  notifyRendererReady: () => Promise<void>;

  listTasks: () => Promise<DownloadTask[]>;
  startDownload: (payload: StartDownloadPayload) => Promise<DownloadTask>;
  stopAndSave: (taskId: string) => Promise<void>;
  pauseTask: (taskId: string) => Promise<void>;
  resumeTask: (taskId: string) => Promise<void>;
  pauseAll: () => Promise<void>;
  resumeAll: () => Promise<void>;
  cancelTask: (taskId: string) => Promise<void>;
  retryTask: (taskId: string) => Promise<void>;
  retryAllFailed: () => Promise<number>;
  retryAllInterrupted: () => Promise<number>;
  deleteTask: (taskId: string, moveToTrash?: boolean) => Promise<void>;
  clearFinished: () => Promise<void>;

  listWatchers: () => Promise<WatchlistItem[]>;
  addWatcher: (payload: AddWatcherPayload) => Promise<WatchlistItem>;
  updateWatcher: (payload: UpdateWatcherPayload) => Promise<WatchlistItem>;
  removeWatcher: (watcherId: string) => Promise<void>;
  checkWatcherNow: (watcherId: string) => Promise<WatchlistItem>;
  checkAllWatchers: () => Promise<void>;

  pickDirectory: () => Promise<string | null>;
  pickCookieFile: () => Promise<string | null>;
  pickBinaryFile: (tool: 'yt-dlp' | 'ffmpeg') => Promise<string | null>;
  pickTextFile: () => Promise<TextFileResult | null>;
  revealInFinder: (filePath: string) => Promise<void>;
  openFile: (filePath: string) => Promise<string>;
  readClipboard: () => Promise<string>;

  onTasksUpdated: (listener: (tasks: DownloadTask[]) => void) => () => void;
  onTaskProgress: (listener: (patches: TaskProgressPatch[]) => void) => () => void;
  onWatchlistUpdated: (listener: (watchers: WatchlistItem[]) => void) => () => void;
  onClipboardUrl: (listener: (event: ClipboardUrlEvent) => void) => () => void;
  onDeepLink: (listener: (event: DeepLinkEvent) => void) => () => void;
  onYtdlpUpgradeProgress: (listener: (event: YtdlpUpgradeEvent) => void) => () => void;
  onTrayAction: (listener: (event: TrayActionEvent) => void) => () => void;
  onAppUpdateStatus: (listener: (state: AppUpdateState) => void) => () => void;
  onExtensionCapture: (listener: (event: ExtensionCaptureEvent) => void) => () => void;
  onSettingsUpdated: (listener: (settings: AppSettings) => void) => () => void;
}
