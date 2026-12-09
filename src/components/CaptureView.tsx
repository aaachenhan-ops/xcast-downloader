import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ClipboardText,
  MagnifyingGlass,
  DownloadSimple,
  Record,
  FolderOpen,
  Cookie,
  FilmSlate,
  MusicNote,
  Check,
  WarningCircle,
  ArrowRight,
  Clock,
  User,
  HighDefinition,
  LinkSimple,
  ListPlus,
  XCircle,
  X,
  FileText,
  Trash,
  Info,
  ShieldCheck,
  Scissors,
  SlidersHorizontal,
  ListChecks,
  Image,
  Subtitles,
  ChatText,
  CheckSquare,
  Square,
  Globe,
  XLogo,
  YoutubeLogo,
  InstagramLogo,
  FacebookLogo,
  TiktokLogo,
  TelevisionSimple,
  BookmarksSimple,
  TwitchLogo,
  Article,
  Copy,
  BookmarkSimple,
  PlayCircle,
} from '@phosphor-icons/react';
import {
  AppLanguage,
  AppSettings,
  AudioFormat,
  BatchEnqueueResult,
  CookieMode,
  DownloadTask,
  EnvironmentInfo,
  MediaFormat,
  MediaInfo,
  PlatformId,
  PlaylistInfo,
  QualityPreset,
  StartDownloadPayload,
  TranscriptFormat,
  TranscriptResult,
} from '../../electron/types';
import {
  browserLabel,
  cleanIpcError,
  copyToClipboard,
  detectPlatformId,
  detectPlatformTag,
  extractCleanUrlFromShareText,
  extractUrlsFromText,
  formatBytes,
  formatDuration,
  formatTimestamp,
} from '../utils/format';
import { useI18n } from '../i18n';
import { Switch } from './Switch';
import { ToastItem } from './ToastContainer';

export interface CaptureExternalRequest {
  id: number;
  mode: 'single' | 'batch';
  url?: string;
  urls?: string[];
  autoStart?: boolean;
  ephemeralCookieFile?: string;
  extensionSource?: string;
  pageTitle?: string;
}

interface CaptureViewProps {
  settings: AppSettings;
  env: EnvironmentInfo | null;
  tasks: DownloadTask[];
  urlInputRef: React.RefObject<HTMLInputElement | null>;
  focusSingleUrlRef: React.MutableRefObject<(() => void) | null>;
  externalRequest: CaptureExternalRequest | null;
  primaryActionRef: React.MutableRefObject<(() => void) | null>;
  onSaveSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  onStartDownload: (payload: StartDownloadPayload) => Promise<DownloadTask>;
  onOpenQueue: () => void;
  onOpenSettings: () => void;
  onToast: (toast: Omit<ToastItem, 'id'>) => void;
}

type CaptureMode = 'single' | 'batch';

type FormatChoice =
  | { kind: 'auto' }
  | { kind: 'audio' }
  | { kind: 'format'; format: MediaFormat };

const MAX_BATCH_PER_SUBMIT = 100;

function normalizeCompareUrl(url: string): string {
  return url.trim().replace(/\/+$/, '').toLowerCase();
}

interface PlatformOption {
  id: PlatformId;
  label: string;
  placeholder: string;
  examples: string[];
  tip: string;
}

function getPlatformOptions(lang: AppLanguage): PlatformOption[] {
  const isEn = lang === 'en';
  return [
    {
      id: 'all',
      label: isEn ? 'All Sites' : '全部支持',
      placeholder: isEn
        ? 'Paste a link or share text from X, YouTube, IG, FB, TikTok, Bilibili... (⌘L)'
        : '粘贴 X / YouTube / Instagram / Facebook / TikTok / Bilibili 链接或分享文案 (⌘L)',
      examples: [
        'x.com/...',
        'youtube.com/watch?v=...',
        'instagram.com/reel/...',
        'tiktok.com/@.../video/...',
        'bilibili.com/video/BV...',
      ],
      tip: isEn
        ? 'Auto-detects platform and playlists, strips tracking parameters, and extracts links from mobile share text'
        : '自动识别平台与播放列表，支持手机 App 分享文案直接粘贴与追踪参数清洗',
    },
    {
      id: 'x',
      label: 'X / Twitter',
      placeholder: isEn
        ? 'Paste an x.com broadcast, post video (/status/), or Spaces audio URL'
        : '粘贴 x.com 直播 (broadcasts)、推文视频 (status) 或 Spaces 音频链接',
      examples: ['x.com/i/broadcasts/...', 'x.com/.../status/...', 'x.com/i/spaces/...'],
      tip: isEn
        ? 'Supports 1080p original streams, Spaces audio, and live recording. Use cookies for age-restricted posts.'
        : '支持 1080p 原画流、Spaces 音频与直播实时追录；遇受限推文可切换浏览器凭证',
    },
    {
      id: 'youtube',
      label: 'YouTube',
      placeholder: isEn
        ? 'Paste youtube.com/watch?v=..., youtu.be/..., Shorts, or playlist URL'
        : '粘贴 youtube.com/watch?v=...、youtu.be/...、Shorts 或播放列表链接',
      examples: [
        'youtube.com/watch?v=...',
        'youtu.be/...',
        'youtube.com/shorts/...',
        'youtube.com/playlist?list=...',
      ],
      tip: isEn
        ? 'Supports 4K/2K/60fps streams, playlist picker, chapter markers, AI transcripts, and SponsorBlock'
        : '支持 4K/2K/60fps 画质、合集选集批量下载、章节标签与 SponsorBlock 自动跳过广告',
    },
    {
      id: 'instagram',
      label: 'Instagram',
      placeholder: isEn
        ? 'Paste instagram.com/reel/..., /p/... video post, or /stories/... URL'
        : '粘贴 instagram.com/reel/...、/p/... 帖子视频或 /stories/... 链接',
      examples: ['instagram.com/reel/...', 'instagram.com/p/...', 'instagram.com/stories/...'],
      tip: isEn
        ? 'Extracts highest-quality MP4 for Reels and posts. Use extension or browser cookies for Stories.'
        : 'Reels 与多图视频自动提取最高画质 MP4；私密帖或 Stories 建议开启扩展/浏览器 Cookie',
    },
    {
      id: 'facebook',
      label: 'Facebook',
      placeholder: isEn
        ? 'Paste facebook.com/watch?v=..., /reel/..., or fb.watch/... URL'
        : '粘贴 facebook.com/watch?v=...、/reel/... 或 fb.watch/... 链接',
      examples: ['facebook.com/watch?v=...', 'facebook.com/reel/...', 'fb.watch/...'],
      tip: isEn
        ? 'Supports public videos, Reels, and HD streams. Use browser cookies when a login wall appears.'
        : '支持公开视频、Reels 与高清源流探测；若遇登录墙请配合浏览器 Cookie 使用',
    },
    {
      id: 'tiktok',
      label: 'TikTok',
      placeholder: isEn
        ? 'Paste tiktok.com/@user/video/... or mobile share text'
        : '粘贴 tiktok.com/@user/video/... 或分享短链 (支持直接粘贴口令文本)',
      examples: ['tiktok.com/@.../video/...', 'vm.tiktok.com/...'],
      tip: isEn
        ? 'Automatically prioritizes watermark-free original streams and strips tracking parameters'
        : '自动优先抓取无水印原始高清视频流，并自动剔除分享追踪参数',
    },
    {
      id: 'bilibili',
      label: 'Bilibili',
      placeholder: isEn
        ? 'Paste bilibili.com/video/BV..., b23.tv/... short link, or multi-part share text'
        : '粘贴 bilibili.com/video/BV...、b23.tv/... 短链或分 P 合集分享文案',
      examples: ['bilibili.com/video/BV...', 'b23.tv/...', 'bilibili.com/video/BV...?p=1'],
      tip: isEn
        ? 'Supports multi-part episode picking, cover art, and XML danmaku/subtitles. Cookies unlock 1080P60/4K.'
        : '支持多 P 选集拆包、高清封面提取与 XML 弹幕/字幕下载；大会员清晰度需登录态 Cookie',
    },
    {
      id: 'xiaohongshu',
      label: isEn ? 'Xiaohongshu' : '小红书',
      placeholder: isEn
        ? 'Paste xiaohongshu.com/explore/... or xhslink.com mobile share text'
        : '粘贴 xiaohongshu.com/explore/... 或手机端 xhslink.com 分享口令文案',
      examples: ['xiaohongshu.com/explore/...', 'xhslink.com/...'],
      tip: isEn
        ? 'Preserves required xsec_token while stripping trackers. Use extension cookies for HD notes.'
        : '自动保留关键 xsec_token 并去除追踪参数；高清无水印笔记建议通过扩展直传 Cookie',
    },
    {
      id: 'douyin',
      label: isEn ? 'Douyin' : '抖音',
      placeholder: isEn
        ? 'Paste douyin.com/video/... or v.douyin.com mobile share text'
        : '粘贴 douyin.com/video/... 或 v.douyin.com 分享口令文本',
      examples: ['douyin.com/video/...', 'v.douyin.com/...'],
      tip: isEn
        ? 'Supports pasting full mobile share text. Use the companion extension when web anti-bot triggers.'
        : '支持直接粘贴手机 App 分享整段文案；网页端风控严格时建议使用伴生扩展直传登录态',
    },
    {
      id: 'twitch',
      label: 'Twitch',
      placeholder: isEn
        ? 'Paste twitch.tv/videos/... VOD, clips.twitch.tv/..., or live channel URL'
        : '粘贴 twitch.tv/videos/... 回放、clips.twitch.tv/... 或直播间链接',
      examples: ['twitch.tv/videos/...', 'clips.twitch.tv/...', 'twitch.tv/<channel>'],
      tip: isEn
        ? 'Supports 1080p60 VOD replays, Clips, and live stream recording'
        : '支持 1080p60 原画 VOD 回放、Clips 精彩剪辑与正在进行的直播实时录制',
    },
  ];
}

function renderPlatformIcon(platform: PlatformId, size = 14) {
  switch (platform) {
    case 'x':
      return <XLogo size={size} />;
    case 'youtube':
      return <YoutubeLogo size={size} />;
    case 'instagram':
      return <InstagramLogo size={size} />;
    case 'facebook':
      return <FacebookLogo size={size} />;
    case 'tiktok':
      return <TiktokLogo size={size} />;
    case 'bilibili':
      return <TelevisionSimple size={size} />;
    case 'xiaohongshu':
      return <BookmarkSimple size={size} />;
    case 'douyin':
      return <PlayCircle size={size} />;
    case 'twitch':
      return <TwitchLogo size={size} />;
    default:
      return <Globe size={size} />;
  }
}

function parseSelectionRange(expr: string, maxIndex: number): Set<number> {
  const result = new Set<number>();
  if (maxIndex < 1) return result;
  const parts = expr
    .split(/[,，\s]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*[-~到至]\s*(\d+)$/);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const start = Math.max(1, lo);
      const end = Math.min(maxIndex, hi);
      if (start <= end) {
        for (let i = start; i <= end; i += 1) {
          result.add(i);
        }
      }
      continue;
    }
    if (/^\d+$/.test(part)) {
      const idx = Number(part);
      if (idx >= 1 && idx <= maxIndex) {
        result.add(idx);
      }
    }
  }
  return result;
}

function looksLikePlaylistUrl(url: string): boolean {
  return /[?&]list=|\/playlist\b|\/sets\b|\/collections\b|\/favlist\b|\/list\/|\/medialist\/play\/|\/bangumi\/play\/ss|[?&]p=\d+/i.test(
    url
  );
}

function parseClipTimestamp(raw: string): { valid: boolean; seconds: number; error?: 'format' | 'range' } {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true, seconds: 0 };
  if (!/^\d{1,2}:\d{2}(?::\d{2})?$/.test(trimmed)) {
    return { valid: false, seconds: 0, error: 'format' };
  }
  const parts = trimmed.split(':').map((n) => Number.parseInt(n, 10));
  if (parts.length === 2) {
    if (parts[1] >= 60) return { valid: false, seconds: 0, error: 'range' };
    return { valid: true, seconds: parts[0] * 60 + parts[1] };
  }
  if (parts[1] >= 60 || parts[2] >= 60) {
    return { valid: false, seconds: 0, error: 'range' };
  }
  return { valid: true, seconds: parts[0] * 3600 + parts[1] * 60 + parts[2] };
}

function formatClockFromSec(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

function pickDefaultFormatChoice(result: MediaInfo, preferH264: boolean): FormatChoice {
  if (result.formats.length > 0) {
    if (preferH264 && !result.isAudioOnlySource) {
      const h264Match = result.formats.find(
        (f) => f.hasVideo && !f.isWatermarked && f.codecLabel === 'H.264'
      );
      if (h264Match) {
        return { kind: 'format', format: h264Match };
      }
    }
    return { kind: 'format', format: result.formats[0] };
  }
  if (result.isAudioOnlySource) {
    return { kind: 'audio' };
  }
  return { kind: 'auto' };
}

export const CaptureView: React.FC<CaptureViewProps> = ({
  settings,
  env,
  tasks,
  urlInputRef,
  focusSingleUrlRef,
  externalRequest,
  primaryActionRef,
  onSaveSettings,
  onStartDownload,
  onOpenQueue,
  onOpenSettings,
  onToast,
}) => {
  const { lang, isEn, t } = useI18n();
  const [mode, setMode] = useState<CaptureMode>('single');
  const [selectedPlatform, setSelectedPlatform] = useState<PlatformId>('all');

  // Single mode state
  const [urlInput, setUrlInput] = useState('');
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [mediaInfo, setMediaInfo] = useState<MediaInfo | null>(null);
  const [selectedChoice, setSelectedChoice] = useState<FormatChoice>({ kind: 'auto' });
  const [liveFromStart, setLiveFromStart] = useState<boolean>(settings.liveFromStart);
  const [submitting, setSubmitting] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [ephemeralCookieFile, setEphemeralCookieFile] = useState<string | null>(null);
  const ephemeralCookieUrlRef = useRef<string | null>(null);

  // Per-download pro overrides (reset from settings on each parsed media)
  const [showProOptions, setShowProOptions] = useState(false);
  const [clipEnabled, setClipEnabled] = useState(false);
  const [clipStart, setClipStart] = useState('');
  const [clipEnd, setClipEnd] = useState('');
  const [overrideAudioFormat, setOverrideAudioFormat] = useState<AudioFormat>(settings.audioFormat);
  const [overridePreferH264, setOverridePreferH264] = useState<boolean>(settings.preferH264);
  const [overrideEmbedChapters, setOverrideEmbedChapters] = useState<boolean>(settings.embedChapters);
  const [overrideSponsorBlock, setOverrideSponsorBlock] = useState<boolean>(settings.sponsorBlock);
  const [overrideDownloadSubs, setOverrideDownloadSubs] = useState<boolean>(settings.downloadSubs);
  const [overrideDownloadDanmaku, setOverrideDownloadDanmaku] = useState<boolean>(
    settings.downloadDanmaku
  );
  const [overrideSaveThumbnail, setOverrideSaveThumbnail] = useState<boolean>(false);

  // Playlist / Multi-part drawer state (keyed by entry.index)
  const [playlistLoading, setPlaylistLoading] = useState(false);
  const [playlistInfo, setPlaylistInfo] = useState<PlaylistInfo | null>(null);
  const [playlistError, setPlaylistError] = useState<string | null>(null);
  const [selectedEntryIndices, setSelectedEntryIndices] = useState<number[]>([]);
  const [playlistRangeInput, setPlaylistRangeInput] = useState('');
  const [playlistSubfolder, setPlaylistSubfolder] = useState(true);
  const [playlistPreset, setPlaylistPreset] = useState<QualityPreset>('best');
  const [playlistSubmitting, setPlaylistSubmitting] = useState(false);

  // AI Transcript / Subtitle Extractor state
  const [transcriptLoading, setTranscriptLoading] = useState(false);
  const [transcriptResult, setTranscriptResult] = useState<TranscriptResult | null>(null);
  const [transcriptFormat, setTranscriptFormat] = useState<TranscriptFormat>('markdown');
  const [transcriptSaving, setTranscriptSaving] = useState(false);

  // Separate user-selected override dir from default settings dir
  const [userPickedOutputDir, setUserPickedOutputDir] = useState<string | null>(null);

  // Batch mode state
  const [batchText, setBatchText] = useState('');
  const [batchPreset, setBatchPreset] = useState<QualityPreset>('best');
  const [batchLiveFromStart, setBatchLiveFromStart] = useState<boolean>(settings.liveFromStart);
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [lastBatchResult, setLastBatchResult] = useState<BatchEnqueueResult | null>(null);

  // Independent request sequence counters to prevent stale async overwrites
  const parseSeqRef = useRef(0);
  const playlistSeqRef = useRef(0);
  const transcriptSeqRef = useRef(0);
  const lastHandledRequestIdRef = useRef<number>(0);

  const platformOptions = useMemo(() => getPlatformOptions(lang), [lang]);

  const audioFormatOptions = useMemo<Array<{ id: AudioFormat; label: string; desc: string }>>(
    () => [
      { id: 'm4a', label: 'M4A', desc: t('原生 AAC', 'Native AAC') },
      { id: 'mp3', label: 'MP3', desc: t('通用兼容', 'Universal') },
      { id: 'flac', label: 'FLAC', desc: t('无损压缩', 'Lossless') },
      { id: 'wav', label: 'WAV', desc: t('无损母带', 'Uncompressed') },
    ],
    [t]
  );

  const qualityPresets = useMemo<Array<{ id: QualityPreset; label: string }>>(
    () => [
      { id: 'best', label: t('最高画质', 'Best') },
      { id: '1080p', label: t('1080p 上限', 'Max 1080p') },
      { id: '720p', label: t('720p 上限', 'Max 720p') },
      { id: 'audio', label: t('仅音频', 'Audio Only') },
    ],
    [t]
  );

  // Wire Cmd+L focus handler (automatically switches back from Batch mode)
  useEffect(() => {
    focusSingleUrlRef.current = () => {
      setMode('single');
      window.requestAnimationFrame(() => {
        urlInputRef.current?.focus();
        urlInputRef.current?.select();
      });
    };
    return () => {
      focusSingleUrlRef.current = null;
    };
  }, [focusSingleUrlRef, urlInputRef]);

  useEffect(() => {
    setLiveFromStart(settings.liveFromStart);
    setBatchLiveFromStart(settings.liveFromStart);
  }, [settings.liveFromStart]);

  useEffect(() => {
    setOverrideAudioFormat(settings.audioFormat);
    setOverridePreferH264(settings.preferH264);
    setOverrideEmbedChapters(settings.embedChapters);
    setOverrideSponsorBlock(settings.sponsorBlock);
    setOverrideDownloadSubs(settings.downloadSubs);
    setOverrideDownloadDanmaku(settings.downloadDanmaku);
  }, [
    settings.audioFormat,
    settings.downloadDanmaku,
    settings.downloadSubs,
    settings.embedChapters,
    settings.preferH264,
    settings.sponsorBlock,
  ]);

  const detectedInputPlatform = useMemo(() => {
    const clean = extractCleanUrlFromShareText(urlInput);
    if (!clean) return null;
    const p = detectPlatformId(clean);
    return p === 'other' ? null : p;
  }, [urlInput]);

  // Auto-sync selectedPlatform when urlInput detects a platform, while allowing manual clicks afterwards
  useEffect(() => {
    if (detectedInputPlatform) {
      setSelectedPlatform(detectedInputPlatform);
    }
  }, [detectedInputPlatform]);

  const activePlatformOption = useMemo(() => {
    return platformOptions.find((p) => p.id === selectedPlatform) || platformOptions[0];
  }, [platformOptions, selectedPlatform]);

  const effectiveOutputDir = userPickedOutputDir ?? settings.downloadDir;

  const batchExtracted = useMemo(() => extractUrlsFromText(batchText), [batchText]);

  const isAudioSelection = useMemo(() => {
    if (!mediaInfo) return false;
    if (selectedChoice.kind === 'audio' || mediaInfo.isAudioOnlySource) return true;
    if (selectedChoice.kind === 'format') {
      return Boolean(selectedChoice.format.audioOnly || !selectedChoice.format.hasVideo);
    }
    return false;
  }, [mediaInfo, selectedChoice]);

  const clipValidation = useMemo<{
    error: string | null;
    emptyNotice: boolean;
  }>(() => {
    if (!clipEnabled || mediaInfo?.isLive) {
      return { error: null, emptyNotice: false };
    }
    const startTrim = clipStart.trim();
    const endTrim = clipEnd.trim();
    if (!startTrim && !endTrim) {
      return { error: null, emptyNotice: true };
    }

    const parsedStart = parseClipTimestamp(startTrim);
    if (!parsedStart.valid) {
      return {
        error:
          parsedStart.error === 'range'
            ? t('起始时间的分钟/秒数不能超过 59', 'Start time minutes and seconds must be under 60')
            : t(
                '起始时间格式无效，请使用 MM:SS 或 HH:MM:SS（例如 00:15）',
                'Invalid start time. Use MM:SS or HH:MM:SS (e.g. 00:15).'
              ),
        emptyNotice: false,
      };
    }

    const parsedEnd = parseClipTimestamp(endTrim);
    if (!parsedEnd.valid) {
      return {
        error:
          parsedEnd.error === 'range'
            ? t('结束时间的分钟/秒数不能超过 59', 'End time minutes and seconds must be under 60')
            : t(
                '结束时间格式无效，请使用 MM:SS 或 HH:MM:SS（例如 01:30）',
                'Invalid end time. Use MM:SS or HH:MM:SS (e.g. 01:30).'
              ),
        emptyNotice: false,
      };
    }

    if (endTrim && parsedEnd.seconds <= 0) {
      return {
        error: t('结束时间必须大于 00:00', 'End time must be greater than 00:00'),
        emptyNotice: false,
      };
    }

    if (startTrim && endTrim && parsedEnd.seconds <= parsedStart.seconds) {
      return {
        error: t('结束时间必须大于起始时间', 'End time must be greater than start time'),
        emptyNotice: false,
      };
    }

    const duration = mediaInfo?.duration;
    if (duration !== undefined && duration > 0) {
      if (startTrim && parsedStart.seconds >= duration) {
        return {
          error: t(
            `起始时间超出视频总时长 (${formatDuration(duration, lang)})`,
            `Start time exceeds video duration (${formatDuration(duration, lang)})`
          ),
          emptyNotice: false,
        };
      }
      if (endTrim && parsedEnd.seconds > Math.ceil(duration)) {
        return {
          error: t(
            `结束时间超出视频总时长 (${formatDuration(duration, lang)})`,
            `End time exceeds video duration (${formatDuration(duration, lang)})`
          ),
          emptyNotice: false,
        };
      }
    }

    return { error: null, emptyNotice: false };
  }, [clipEnabled, clipStart, clipEnd, mediaInfo?.isLive, mediaInfo?.duration, lang, t]);

  const duplicateStatus = useMemo(() => {
    if (!mediaInfo) return null;
    const target = normalizeCompareUrl(mediaInfo.webpageUrl || mediaInfo.url);
    const active = tasks.find(
      (item) =>
        normalizeCompareUrl(item.url) === target &&
        (item.status === 'queued' ||
          item.status === 'downloading' ||
          item.status === 'recording' ||
          item.status === 'finalizing' ||
          item.status === 'paused')
    );
    if (active) {
      return { kind: 'active' as const, task: active };
    }
    const completed = tasks.find(
      (item) => normalizeCompareUrl(item.url) === target && item.status === 'completed'
    );
    if (completed) {
      return { kind: 'completed' as const, task: completed };
    }
    return null;
  }, [mediaInfo, tasks]);

  const clearEphemeralCookie = useCallback((silent = false) => {
    ephemeralCookieUrlRef.current = null;
    setEphemeralCookieFile(null);
    if (!silent) {
      onToast({
        tone: 'info',
        title: t('已清除浏览器扩展临时 Cookie', 'Cleared extension temporary cookies'),
      });
    }
  }, [onToast, t]);

  const enqueueParsedMedia = useCallback(
    async (
      info: MediaInfo,
      choice: FormatChoice,
      liveStart: boolean,
      ephemeralCookieOverride?: string | null,
      useCurrentProOverrides = true
    ) => {
      const targetAudioFmt = useCurrentProOverrides ? overrideAudioFormat : settings.audioFormat;
      let formatId = 'best';
      let formatLabel = info.isAudioOnlySource
        ? t('最佳音质', 'Best Audio')
        : t('自动最高画质', 'Auto Best Quality');
      let audioOnly = Boolean(info.isAudioOnlySource);
      let hasVideoAndAudio = false;
      let estimatedSize: number | undefined;

      if (choice.kind === 'audio') {
        formatId = 'bestaudio';
        formatLabel = t(
          `仅音频 (${targetAudioFmt.toUpperCase()})`,
          `Audio (${targetAudioFmt.toUpperCase()})`
        );
        audioOnly = true;
      } else if (choice.kind === 'format') {
        const f = choice.format;
        formatId = f.formatId;
        formatLabel = f.label;
        audioOnly = Boolean(f.audioOnly || !f.hasVideo);
        hasVideoAndAudio = f.hasVideo && f.hasAudio;
        estimatedSize = f.filesize || f.estimatedSize;
      }

      const activeEphemeralCookie =
        ephemeralCookieOverride !== undefined ? ephemeralCookieOverride : ephemeralCookieFile;

      await onStartDownload({
        url: info.webpageUrl || info.url,
        title: info.title,
        uploader: info.uploader,
        thumbnail: info.thumbnail,
        platform: info.platform,
        isLive: info.isLive,
        liveFromStart: liveStart,
        formatId,
        formatLabel,
        audioOnly,
        hasVideoAndAudio,
        outputDir: effectiveOutputDir,
        estimatedSize,
        segmentCount: info.segmentCount,
        ephemeralCookieFile: activeEphemeralCookie || undefined,
        clipStart:
          useCurrentProOverrides && clipEnabled && clipStart.trim()
            ? clipStart.trim()
            : undefined,
        clipEnd:
          useCurrentProOverrides && clipEnabled && clipEnd.trim() ? clipEnd.trim() : undefined,
        sponsorBlock:
          info.platform === 'youtube'
            ? useCurrentProOverrides
              ? overrideSponsorBlock
              : settings.sponsorBlock
            : undefined,
        preferH264: useCurrentProOverrides ? overridePreferH264 : settings.preferH264,
        embedChapters: useCurrentProOverrides ? overrideEmbedChapters : settings.embedChapters,
        saveThumbnailFile: useCurrentProOverrides ? overrideSaveThumbnail : false,
        downloadSubsOverride: useCurrentProOverrides ? overrideDownloadSubs : settings.downloadSubs,
        downloadDanmaku:
          info.platform === 'bilibili'
            ? useCurrentProOverrides
              ? overrideDownloadDanmaku
              : settings.downloadDanmaku
            : undefined,
        audioFormatOverride: audioOnly ? targetAudioFmt : undefined,
      });

      onToast({
        tone: 'success',
        title: info.isLive
          ? t('直播录制已启动', 'Live recording started')
          : t('已加入下载队列', 'Added to download queue'),
        description: info.title,
        actionLabel: t('查看队列', 'View Queue'),
        onAction: onOpenQueue,
      });
    },
    [
      clipEnabled,
      clipEnd,
      clipStart,
      effectiveOutputDir,
      ephemeralCookieFile,
      onOpenQueue,
      onStartDownload,
      onToast,
      overrideAudioFormat,
      overrideDownloadDanmaku,
      overrideDownloadSubs,
      overrideEmbedChapters,
      overridePreferH264,
      overrideSaveThumbnail,
      overrideSponsorBlock,
      settings.audioFormat,
      settings.downloadDanmaku,
      settings.downloadSubs,
      settings.embedChapters,
      settings.preferH264,
      settings.sponsorBlock,
      t,
    ]
  );

  const resetProOverridesFromSettings = useCallback(() => {
    setClipEnabled(false);
    setClipStart('');
    setClipEnd('');
    setOverrideAudioFormat(settings.audioFormat);
    setOverridePreferH264(settings.preferH264);
    setOverrideEmbedChapters(settings.embedChapters);
    setOverrideSponsorBlock(settings.sponsorBlock);
    setOverrideDownloadSubs(settings.downloadSubs);
    setOverrideDownloadDanmaku(settings.downloadDanmaku);
    setOverrideSaveThumbnail(false);
  }, [
    settings.audioFormat,
    settings.downloadDanmaku,
    settings.downloadSubs,
    settings.embedChapters,
    settings.preferH264,
    settings.sponsorBlock,
  ]);

  const handleParse = useCallback(
    async (
      targetUrl?: string,
      autoStart = false,
      ephemeralCookieOverride?: string | null
    ) => {
      const rawInput = (targetUrl ?? urlInput).trim();
      if (!rawInput) {
        setParseError(
          t('请先输入或粘贴视频、直播或推文链接', 'Enter or paste a video, post, or live stream URL first')
        );
        return;
      }

      const clean = extractCleanUrlFromShareText(rawInput);
      if (clean !== rawInput && !targetUrl) {
        setUrlInput(clean);
      }

      const detected = detectPlatformId(clean);
      if (detected !== 'other') {
        setSelectedPlatform(detected);
      }

      const seq = parseSeqRef.current + 1;
      parseSeqRef.current = seq;
      // Invalidate any in-flight playlist or transcript fetches for previous media
      playlistSeqRef.current += 1;
      transcriptSeqRef.current += 1;

      setParsing(true);
      setParseError(null);
      setMediaInfo(null);
      setThumbFailed(false);
      setPlaylistLoading(false);
      setPlaylistInfo(null);
      setPlaylistError(null);
      setSelectedEntryIndices([]);
      setTranscriptLoading(false);
      setTranscriptResult(null);

      const activeEphemeralCookie =
        ephemeralCookieOverride !== undefined ? ephemeralCookieOverride : ephemeralCookieFile;

      try {
        const result = await window.xcast.parseUrl(
          clean,
          activeEphemeralCookie ? { ephemeralCookieFile: activeEphemeralCookie } : undefined
        );
        if (parseSeqRef.current !== seq) return;

        setMediaInfo(result);
        setLiveFromStart(settings.liveFromStart);
        resetProOverridesFromSettings();

        const defaultChoice = pickDefaultFormatChoice(result, settings.preferH264);
        setSelectedChoice(defaultChoice);

        if (autoStart) {
          setSubmitting(true);
          try {
            await enqueueParsedMedia(
              result,
              defaultChoice,
              settings.liveFromStart,
              activeEphemeralCookie,
              false
            );
          } catch (enqueueErr: unknown) {
            onToast({
              tone: 'error',
              title: t('自动入队失败', 'Auto-enqueue failed'),
              description: cleanIpcError(enqueueErr, lang),
            });
          } finally {
            setSubmitting(false);
          }
        }
      } catch (err: unknown) {
        if (parseSeqRef.current !== seq) return;
        const cleanMsg = cleanIpcError(err, lang);
        if (/已取消|aborted|cancel/i.test(cleanMsg)) {
          return;
        }
        setParseError(cleanMsg);
      } finally {
        if (parseSeqRef.current === seq) {
          setParsing(false);
        }
      }
    },
    [
      enqueueParsedMedia,
      ephemeralCookieFile,
      lang,
      onToast,
      resetProOverridesFromSettings,
      settings.liveFromStart,
      settings.preferH264,
      t,
      urlInput,
    ]
  );

  const handleLoadPlaylist = useCallback(
    async (playlistUrlOverride?: string) => {
      const target = extractCleanUrlFromShareText(
        playlistUrlOverride ||
          mediaInfo?.playlistHint?.playlistUrl ||
          mediaInfo?.webpageUrl ||
          urlInput
      );
      if (!target) return;

      const seq = playlistSeqRef.current + 1;
      playlistSeqRef.current = seq;
      setPlaylistLoading(true);
      setPlaylistError(null);
      try {
        const info = await window.xcast.parsePlaylist(
          target,
          ephemeralCookieFile ? { ephemeralCookieFile } : undefined
        );
        if (playlistSeqRef.current !== seq) return;
        setPlaylistInfo(info);
        setSelectedEntryIndices(info.entries.map((entry) => entry.index));
        setPlaylistRangeInput(`1-${Math.min(info.entries.length, 10)}`);
      } catch (err: unknown) {
        if (playlistSeqRef.current !== seq) return;
        const msg = cleanIpcError(err, lang);
        if (/已取消|aborted|cancel/i.test(msg)) {
          return;
        }
        setPlaylistError(msg);
        onToast({
          tone: 'error',
          title: t('解析合集列表失败', 'Failed to load playlist'),
          description: msg,
        });
      } finally {
        if (playlistSeqRef.current === seq) {
          setPlaylistLoading(false);
        }
      }
    },
    [ephemeralCookieFile, lang, mediaInfo, onToast, t, urlInput]
  );

  const handleTogglePlaylistEntry = (entryIndex: number) => {
    setSelectedEntryIndices((prev) =>
      prev.includes(entryIndex) ? prev.filter((i) => i !== entryIndex) : [...prev, entryIndex]
    );
  };

  const handleApplyPlaylistRange = () => {
    if (!playlistInfo) return;
    const indices = parseSelectionRange(playlistRangeInput, playlistInfo.entries.length);
    if (indices.size === 0) {
      onToast({
        tone: 'info',
        title: t('范围格式无效', 'Invalid episode range'),
        description: t(
          `请输入如 1-5 或 1,3,5 (总计 ${playlistInfo.entries.length} 集)`,
          `Enter ranges like 1-5 or 1,3,5 (${playlistInfo.entries.length} items total)`
        ),
      });
      return;
    }
    setSelectedEntryIndices(
      playlistInfo.entries.filter((entry) => indices.has(entry.index)).map((entry) => entry.index)
    );
  };

  const handleExtractTranscript = async () => {
    if (!mediaInfo || transcriptLoading) return;
    const seq = transcriptSeqRef.current + 1;
    transcriptSeqRef.current = seq;
    setTranscriptLoading(true);
    try {
      const res = await window.xcast.extractTranscript({
        url: mediaInfo.webpageUrl || mediaInfo.url,
        title: mediaInfo.title,
        uploader: mediaInfo.uploader,
        platform: mediaInfo.platform,
        subLangs: settings.subLangs,
        ephemeralCookieFile: ephemeralCookieFile || undefined,
      });
      if (transcriptSeqRef.current !== seq) return;
      setTranscriptResult(res);
      onToast({
        tone: 'success',
        title: t('已提取 AI 字幕文稿', 'AI Transcript extracted'),
        description: isEn
          ? `${res.cueCount} segments (${res.charCount} chars, lang: ${res.language})`
          : `共 ${res.cueCount} 条字幕，${res.charCount} 字（语言: ${res.language}）`,
      });
    } catch (err: unknown) {
      if (transcriptSeqRef.current !== seq) return;
      onToast({
        tone: 'error',
        title: t('提取字幕文稿失败', 'Transcript extraction failed'),
        description: cleanIpcError(err, lang),
      });
    } finally {
      if (transcriptSeqRef.current === seq) {
        setTranscriptLoading(false);
      }
    }
  };

  const handleCopyTranscript = async () => {
    if (!transcriptResult) return;
    const text =
      transcriptFormat === 'markdown'
        ? transcriptResult.markdown
        : transcriptFormat === 'srt'
          ? transcriptResult.srt
          : transcriptResult.plainText;
    const ok = await copyToClipboard(text);
    onToast({
      tone: ok ? 'success' : 'error',
      title: ok
        ? t('已复制到剪贴板，可直接粘贴给 AI 总结', 'Copied to clipboard for AI summary')
        : t('复制失败', 'Copy failed'),
    });
  };

  const handleSaveTranscript = async () => {
    if (!mediaInfo || !transcriptResult || transcriptSaving) return;
    const seq = transcriptSeqRef.current;
    setTranscriptSaving(true);
    try {
      const content =
        transcriptFormat === 'markdown'
          ? transcriptResult.markdown
          : transcriptFormat === 'srt'
            ? transcriptResult.srt
            : transcriptResult.plainText;

      const res = await window.xcast.saveTranscript({
        content,
        format: transcriptFormat,
        title: mediaInfo.title,
        language: transcriptResult.language,
        outputDir: effectiveOutputDir,
        platform: mediaInfo.platform,
      });

      if (transcriptSeqRef.current !== seq) return;
      setTranscriptResult((prev) => (prev ? { ...prev, savedPath: res.savedPath } : prev));
      onToast({
        tone: 'success',
        title: t('文稿已保存至本地目录', 'Transcript saved to disk'),
        description: res.savedPath,
        actionLabel: res.savedPath ? t('在文件管理器中显示', 'Reveal File') : undefined,
        onAction: res.savedPath
          ? () => {
              void window.xcast.revealInFinder(res.savedPath).catch((revealErr: unknown) => {
                onToast({
                  tone: 'error',
                  title: t('定位文件失败', 'Failed to reveal file'),
                  description: cleanIpcError(revealErr, lang),
                });
              });
            }
          : undefined,
      });
    } catch (err: unknown) {
      if (transcriptSeqRef.current !== seq) return;
      onToast({
        tone: 'error',
        title: t('保存文稿失败', 'Failed to save transcript'),
        description: cleanIpcError(err, lang),
      });
    } finally {
      setTranscriptSaving(false);
    }
  };

  const handleEnqueuePlaylist = async () => {
    if (!playlistInfo || selectedEntryIndices.length === 0 || playlistSubmitting) return;
    const selectedSet = new Set(selectedEntryIndices);
    const targetUrls = playlistInfo.entries
      .filter((entry) => selectedSet.has(entry.index))
      .map((entry) => entry.url);
    if (targetUrls.length === 0) return;

    setPlaylistSubmitting(true);
    try {
      const res = await window.xcast.enqueueBatch({
        urls: targetUrls,
        qualityPreset: playlistPreset,
        liveFromStart: false,
        outputDir: effectiveOutputDir,
        subfolderName: playlistSubfolder ? playlistInfo.title : undefined,
        sponsorBlock: playlistInfo.platform === 'youtube' ? overrideSponsorBlock : undefined,
        preferH264: overridePreferH264,
        ephemeralCookieFile: ephemeralCookieFile || undefined,
      });

      if (res.queued > 0) {
        onToast({
          tone: 'success',
          title: t(`合集已入队 ${res.queued} 项`, `Queued ${res.queued} playlist item(s)`),
          description:
            res.failed > 0
              ? t(`另有 ${res.failed} 项失败或重复`, `${res.failed} item(s) failed or duplicated`)
              : playlistInfo.title,
          actionLabel: t('查看队列', 'View Queue'),
          onAction: onOpenQueue,
        });
      } else {
        onToast({
          tone: 'error',
          title: t('合集批量入队失败', 'Failed to enqueue playlist items'),
          description:
            res.results[0]?.error ||
            t('请检查登录态或网络代理设置', 'Please check cookie or proxy configuration'),
        });
      }
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('合集批量入队异常', 'Playlist enqueue error'),
        description: cleanIpcError(err, lang),
      });
    } finally {
      setPlaylistSubmitting(false);
    }
  };

  const handleCancelParse = useCallback(async () => {
    parseSeqRef.current += 1;
    playlistSeqRef.current += 1;
    transcriptSeqRef.current += 1;
    setParsing(false);
    setPlaylistLoading(false);
    setTranscriptLoading(false);
    try {
      await window.xcast.cancelParse();
      onToast({ tone: 'info', title: t('已取消当前解析', 'Inspection canceled') });
    } catch {
      // Ignore cancel error if process already exited
    }
  }, [onToast, t]);

  // Handle external requests from clipboard banner, deep links, tray, extension, or drag-and-drop
  useEffect(() => {
    if (!externalRequest || externalRequest.id === lastHandledRequestIdRef.current) return;
    lastHandledRequestIdRef.current = externalRequest.id;

    if (externalRequest.mode === 'single' && externalRequest.url) {
      const nextCookieFile = externalRequest.ephemeralCookieFile || null;
      const cleaned = extractCleanUrlFromShareText(externalRequest.url);
      setMode('single');
      setUrlInput(cleaned);
      setEphemeralCookieFile(nextCookieFile);
      ephemeralCookieUrlRef.current = nextCookieFile ? cleaned : null;
      void handleParse(cleaned, Boolean(externalRequest.autoStart), nextCookieFile);
    } else if (
      externalRequest.mode === 'batch' &&
      externalRequest.urls &&
      externalRequest.urls.length > 0
    ) {
      setMode('batch');
      clearEphemeralCookie(true);
      setLastBatchResult(null);
      setBatchText((prev) => {
        const joined = externalRequest.urls!.join('\n');
        return prev.trim() ? `${prev.trim()}\n${joined}` : joined;
      });
    }
  }, [clearEphemeralCookie, externalRequest, handleParse]);

  const handlePasteClipboard = async () => {
    try {
      const text = (await window.xcast.readClipboard()).trim();
      if (!text) {
        onToast({
          tone: 'info',
          title: t('剪贴板为空', 'Clipboard is empty'),
          description: t('请先复制视频或直播链接', 'Copy a video or live stream URL first'),
        });
        return;
      }

      const extracted = extractUrlsFromText(text);
      if (extracted.valid.length >= 2) {
        setMode('batch');
        clearEphemeralCookie(true);
        setLastBatchResult(null);
        setBatchText(extracted.valid.join('\n'));
        onToast({
          tone: 'info',
          title: t(`检测到 ${extracted.valid.length} 条链接`, `Detected ${extracted.valid.length} links`),
          description: t('已自动切换至批量导入模式', 'Switched to Batch Import mode'),
        });
        return;
      }

      const rawSingle = extracted.valid[0] || text;
      const singleUrl = extractCleanUrlFromShareText(rawSingle);
      const changed = normalizeCompareUrl(singleUrl) !== normalizeCompareUrl(urlInput);
      if (changed) {
        clearEphemeralCookie(true);
      }
      setUrlInput(singleUrl);
      if (/^https?:\/\//i.test(singleUrl)) {
        void handleParse(singleUrl, false, changed ? null : undefined);
      }
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('读取剪贴板失败', 'Failed to read clipboard'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  const handleSingleInputPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!text) return;
    const extracted = extractUrlsFromText(text);
    if (extracted.valid.length >= 2) {
      e.preventDefault();
      setMode('batch');
      clearEphemeralCookie(true);
      setLastBatchResult(null);
      setBatchText((prev) =>
        prev.trim() ? `${prev.trim()}\n${extracted.valid.join('\n')}` : extracted.valid.join('\n')
      );
      onToast({
        tone: 'info',
        title: t(`已识别 ${extracted.valid.length} 条链接`, `Detected ${extracted.valid.length} links`),
        description: t('已自动切换至批量导入模式', 'Switched to Batch Import mode'),
      });
      return;
    }

    const cleaned = extractCleanUrlFromShareText(extracted.valid[0] || text);
    if (cleaned !== text && /^https?:\/\//i.test(cleaned)) {
      e.preventDefault();
      if (normalizeCompareUrl(cleaned) !== normalizeCompareUrl(urlInput)) {
        clearEphemeralCookie(true);
      }
      setUrlInput(cleaned);
    } else if (
      extracted.valid.length === 1 &&
      normalizeCompareUrl(extracted.valid[0]) !== normalizeCompareUrl(urlInput)
    ) {
      clearEphemeralCookie(true);
    }
  };

  const handleSingleUrlChange = (nextVal: string) => {
    setUrlInput(nextVal);
    if (
      ephemeralCookieFile &&
      normalizeCompareUrl(nextVal) !== normalizeCompareUrl(ephemeralCookieUrlRef.current || '')
    ) {
      clearEphemeralCookie(true);
    }
  };

  const handlePickOutputDir = async () => {
    try {
      const dir = await window.xcast.pickDirectory();
      if (dir) {
        setUserPickedOutputDir(dir);
      }
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('选择保存目录失败', 'Failed to select folder'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  const handleQuickCookieChange = async (cookieMode: CookieMode, browser?: string) => {
    try {
      if (cookieMode === 'file' && !settings.cookieFilePath) {
        const picked = await window.xcast.pickCookieFile();
        if (!picked) return;
        await onSaveSettings({ cookieMode: 'file', cookieFilePath: picked });
        onToast({ tone: 'success', title: t('已切换为 cookies.txt 凭证', 'Switched to cookies.txt') });
        return;
      }
      await onSaveSettings({
        cookieMode,
        ...(browser ? { cookieBrowser: browser } : {}),
      });
      onToast({
        tone: 'success',
        title:
          cookieMode === 'none'
            ? t('已切换为无需登录模式', 'Switched to No Cookies')
            : cookieMode === 'file'
              ? t('已切换为 cookies.txt 凭证', 'Switched to cookies.txt')
              : t(
                  `已切换为 ${browserLabel(browser || settings.cookieBrowser)} Cookie`,
                  `Switched to ${browserLabel(browser || settings.cookieBrowser)} cookies`
                ),
      });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('更新凭证失败', 'Failed to update cookies'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  const handleEnqueue = useCallback(async () => {
    if (!mediaInfo || submitting) return;
    if (clipValidation.error) {
      onToast({
        tone: 'warning',
        title: t('裁剪区间无效', 'Invalid clip range'),
        description: clipValidation.error,
      });
      return;
    }
    setSubmitting(true);
    try {
      await enqueueParsedMedia(mediaInfo, selectedChoice, liveFromStart);
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('创建任务失败', 'Failed to create task'),
        description: cleanIpcError(err, lang),
      });
    } finally {
      setSubmitting(false);
    }
  }, [clipValidation.error, enqueueParsedMedia, lang, liveFromStart, mediaInfo, onToast, selectedChoice, submitting, t]);

  const handleImportTxtFile = async () => {
    try {
      const file = await window.xcast.pickTextFile();
      if (!file) return;
      const extracted = extractUrlsFromText(file.content);
      if (extracted.valid.length === 0) {
        onToast({
          tone: 'warning',
          title: t(`文件 ${file.name} 中未检测到有效链接`, `No valid URLs in ${file.name}`),
          description: t('请确认文件包含 http:// 或 https:// 网址', 'Ensure the file contains http:// or https:// links'),
        });
        return;
      }
      setLastBatchResult(null);
      setBatchText((prev) =>
        prev.trim() ? `${prev.trim()}\n${file.content.trim()}` : file.content.trim()
      );
      onToast({
        tone: 'success',
        title: t(`已导入 ${file.name}`, `Imported ${file.name}`),
        description: t(`提取到 ${extracted.valid.length} 条有效链接`, `Extracted ${extracted.valid.length} valid URL(s)`),
      });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('导入文件失败', 'Failed to import file'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  const handleAppendClipboardToBatch = async () => {
    try {
      const text = (await window.xcast.readClipboard()).trim();
      if (!text) {
        onToast({ tone: 'info', title: t('剪贴板为空', 'Clipboard is empty') });
        return;
      }
      setLastBatchResult(null);
      setBatchText((prev) => (prev.trim() ? `${prev.trim()}\n${text}` : text));
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('读取剪贴板失败', 'Failed to read clipboard'),
        description: cleanIpcError(err, lang),
      });
    }
  };

  const handleRemoveBatchUrl = (targetUrl: string) => {
    const remaining = batchExtracted.valid.filter((u) => u !== targetUrl);
    setBatchText(remaining.join('\n'));
  };

  const handleBatchEnqueue = useCallback(async () => {
    if (batchSubmitting || batchExtracted.valid.length === 0) return;
    setBatchSubmitting(true);
    setLastBatchResult(null);

    const submitSlice = batchExtracted.valid.slice(0, MAX_BATCH_PER_SUBMIT);
    const overflowUrls = batchExtracted.valid.slice(MAX_BATCH_PER_SUBMIT);

    try {
      const result = await window.xcast.enqueueBatch({
        urls: submitSlice,
        qualityPreset: batchPreset,
        liveFromStart: batchLiveFromStart,
        outputDir: effectiveOutputDir,
        preferH264: settings.preferH264,
      });

      setLastBatchResult(result);

      if (result.queued > 0 && result.failed === 0) {
        setBatchText(overflowUrls.join('\n'));
        onToast({
          tone: 'success',
          title: t(`批量入队完成 (${result.queued} 项)`, `Queued ${result.queued} item(s)`),
          description:
            overflowUrls.length > 0
              ? t(
                  `其余 ${overflowUrls.length} 条链接已保留在输入框中，可继续分批提交`,
                  `${overflowUrls.length} remaining link(s) kept in editor for the next batch`
                )
              : t('所有链接已进入下载队列', 'All links have been added to the queue'),
          actionLabel: t('查看队列', 'View Queue'),
          onAction: onOpenQueue,
        });
      } else if (result.queued > 0 && result.failed > 0) {
        const failedUrls = result.results.filter((r) => !r.ok).map((r) => r.url);
        setBatchText([...failedUrls, ...overflowUrls].join('\n'));
        onToast({
          tone: 'warning',
          title: t(
            `已入队 ${result.queued} 项，失败 ${result.failed} 项`,
            `Queued ${result.queued}, failed ${result.failed}`
          ),
          description: t(
            '失败及剩余链接已保留在输入框中以便排查或重试',
            'Failed and remaining links were kept in the editor for retry'
          ),
          actionLabel: t('查看队列', 'View Queue'),
          onAction: onOpenQueue,
        });
      } else {
        onToast({
          tone: 'error',
          title: t('批量入队全部失败', 'Batch enqueue failed'),
          description:
            result.results[0]?.error ||
            t('请检查链接有效性、Cookie 或代理配置', 'Check URL validity, cookies, or proxy settings'),
        });
      }
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('批量入队异常', 'Batch enqueue error'),
        description: cleanIpcError(err, lang),
      });
    } finally {
      setBatchSubmitting(false);
    }
  }, [
    batchExtracted.valid,
    batchLiveFromStart,
    batchPreset,
    batchSubmitting,
    effectiveOutputDir,
    lang,
    onOpenQueue,
    onToast,
    settings.preferH264,
    t,
  ]);

  // Wire Cmd+Enter primary CTA
  useEffect(() => {
    primaryActionRef.current = () => {
      if (mode === 'single') {
        if (mediaInfo && !parsing && !submitting) {
          void handleEnqueue();
        } else if (!parsing && urlInput.trim()) {
          void handleParse();
        }
      } else if (mode === 'batch') {
        if (batchExtracted.valid.length > 0 && !batchSubmitting) {
          void handleBatchEnqueue();
        }
      }
    };
    return () => {
      primaryActionRef.current = null;
    };
  }, [
    batchExtracted.valid.length,
    batchSubmitting,
    handleBatchEnqueue,
    handleEnqueue,
    handleParse,
    mediaInfo,
    mode,
    parsing,
    primaryActionRef,
    submitting,
    urlInput,
  ]);

  const availableBrowsers =
    env?.detectedBrowsers && env.detectedBrowsers.length > 0
      ? env.detectedBrowsers
      : ['chrome', 'edge', 'safari'];

  const containerLabel = settings.outputContainer === 'mkv' ? 'MKV' : 'MP4';

  const applyQuickClipSeconds = (targetEndSec: number) => {
    const cap =
      mediaInfo?.duration && mediaInfo.duration > 1
        ? Math.min(targetEndSec, Math.floor(mediaInfo.duration))
        : targetEndSec;
    setClipStart('00:00');
    setClipEnd(formatClockFromSec(Math.max(1, cap)));
  };

  const handleTogglePreferH264 = () => {
    const nextVal = !overridePreferH264;
    setOverridePreferH264(nextVal);
    if (nextVal && mediaInfo && !mediaInfo.isAudioOnlySource && selectedChoice.kind === 'format') {
      if (selectedChoice.format.codecLabel !== 'H.264') {
        const h264Candidate = mediaInfo.formats.find(
          (f) => f.hasVideo && !f.isWatermarked && f.codecLabel === 'H.264'
        );
        if (h264Candidate) {
          setSelectedChoice({ kind: 'format', format: h264Candidate });
        }
      }
    }
  };

  const formatBadgeLabel = (fmt: MediaFormat): string | undefined => {
    if (!fmt.badge) return undefined;
    if (fmt.badge === '无水印') return t('无水印', 'No WM');
    if (fmt.badge === '带水印' || fmt.badge === '有水印') return t('带水印', 'Watermarked');
    return fmt.badge;
  };

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Fixed 88px draggable window header bar with native Segmented Control */}
      <header className="app-drag h-[88px] shrink-0 px-7 pt-5 pb-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[18px] font-semibold tracking-tight text-[var(--text-primary)] truncate">
            {t('智能媒体捕获', 'Smart Capture')}
          </h1>
          <p className="text-[12px] text-[var(--text-muted)] mt-0.5 truncate">
            {t(
              '支持 X、YouTube、Instagram、Facebook、TikTok、Bilibili、小红书、抖音与 Twitch',
              'X, YouTube, Instagram, Facebook, TikTok, Bilibili, Xiaohongshu, Douyin & Twitch'
            )}
          </p>
        </div>

        {/* Center native Segmented Control */}
        <div className="app-no-drag shrink-0 inline-flex items-center p-1 rounded-full bg-[var(--bg-segmented)] border border-[var(--border-subtle)]">
          {(
            [
              { id: 'single', label: t('单链接解析', 'Single URL'), icon: <LinkSimple size={14} /> },
              { id: 'batch', label: t('批量导入', 'Batch Import'), icon: <ListPlus size={14} /> },
            ] as Array<{ id: CaptureMode; label: string; icon: React.ReactNode }>
          ).map((tab) => {
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMode(tab.id)}
                className={`relative px-3.5 py-1.5 rounded-full text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                  active
                    ? 'text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {active && (
                  <motion.div
                    layoutId="capture-mode-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="absolute inset-0 rounded-full bg-[var(--bg-segmented-active)] shadow-[var(--shadow-segmented)]"
                  />
                )}
                <span className={`relative z-10 ${active ? 'text-[var(--accent)]' : ''}`}>
                  {tab.icon}
                </span>
                <span className="relative z-10">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Quick Cookie selector pill */}
        <div className="app-no-drag shrink-0 flex items-center gap-1.5 bg-[var(--bg-surface)] border border-[var(--border-default)] hover:border-[var(--border-strong)] rounded-full px-3 py-1.5 shadow-xs transition-colors">
          <Cookie size={14} className="text-[var(--accent)] shrink-0" />
          <span className="text-[11.5px] text-[var(--text-muted)] whitespace-nowrap">
            {t('凭证:', 'Auth:')}
          </span>
          <select
            aria-label={t('快速切换 Cookie 来源', 'Switch cookie source')}
            value={
              settings.cookieMode === 'browser'
                ? `browser:${settings.cookieBrowser}`
                : settings.cookieMode
            }
            onChange={(e) => {
              const val = e.target.value;
              if (val === 'none') {
                void handleQuickCookieChange('none');
              } else if (val === 'file') {
                void handleQuickCookieChange('file');
              } else if (val.startsWith('browser:')) {
                void handleQuickCookieChange('browser', val.slice('browser:'.length));
              }
            }}
            className="bg-transparent text-[12px] font-medium text-[var(--text-primary)] focus:outline-none cursor-pointer pr-1"
          >
            <option value="none" className="bg-[var(--bg-surface)]">
              {t('无需登录', 'No Cookies')}
            </option>
            {availableBrowsers.map((b) => (
              <option key={b} value={`browser:${b}`} className="bg-[var(--bg-surface)]">
                {browserLabel(b)}
              </option>
            ))}
            <option value="file" className="bg-[var(--bg-surface)]">
              {settings.cookieFilePath
                ? t('cookies.txt (已导入)', 'cookies.txt (Loaded)')
                : t('导入 cookies.txt', 'Import cookies.txt')}
            </option>
          </select>
        </div>
      </header>

      {/* Main content scroll area */}
      <div className="flex-1 overflow-y-auto scrollbar-stable px-7 py-6 space-y-5">
        {/* Elevated floating input card */}
        <div className="mac-card p-5 space-y-4">
          {mode === 'single' ? (
            <>
              {/* 9-platform full-pill quick selector + drag hint */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {platformOptions.map((opt) => {
                    const active = selectedPlatform === opt.id;
                    const isDetected = detectedInputPlatform === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSelectedPlatform(opt.id)}
                        className={`px-3 py-1 rounded-full text-[12px] font-medium border flex items-center gap-1.5 transition-all whitespace-nowrap active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                          active
                            ? 'bg-[var(--accent)] border-transparent text-white shadow-sm'
                            : 'bg-[var(--bg-subtle)] border-transparent hover:bg-[var(--bg-subtle-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <span className={active ? 'text-white' : 'text-[var(--text-muted)]'}>
                          {renderPlatformIcon(opt.id, 13)}
                        </span>
                        <span>{opt.label}</span>
                        {isDetected && (
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              active ? 'bg-white' : 'bg-[var(--accent)]'
                            }`}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="hidden xl:flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] shrink-0">
                  <span>{t('支持拖拽 .txt', 'Drop .txt')}</span>
                  <span className="text-[var(--border-strong)]">·</span>
                  <span>
                    <kbd className="font-mono-tabular px-1.5 py-0.5 rounded-full bg-[var(--bg-control)] text-[var(--text-secondary)]">
                      ⌘V
                    </kbd>{' '}
                    {t('全局粘贴', 'Quick Paste')}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <div className="relative flex-1 min-w-0">
                  <input
                    ref={urlInputRef}
                    type="text"
                    value={urlInput}
                    onChange={(e) => handleSingleUrlChange(e.target.value)}
                    onPaste={handleSingleInputPaste}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
                        void handleParse();
                      }
                    }}
                    placeholder={activePlatformOption.placeholder}
                    className="w-full h-11 bg-[var(--bg-subtle)] border border-[var(--border-default)] focus:border-[var(--accent)] focus:bg-[var(--bg-surface)] rounded-full pl-4 pr-24 text-[13.5px] text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none transition-all select-text"
                  />
                  <button
                    type="button"
                    onClick={() => void handlePasteClipboard()}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 px-3 py-1.5 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--bg-control-hover)] border border-[var(--border-subtle)] text-[11.5px] font-medium text-[var(--text-primary)] flex items-center gap-1 shadow-xs transition-all whitespace-nowrap active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                  >
                    <ClipboardText size={13} />
                    <span>{t('粘贴', 'Paste')}</span>
                  </button>
                </div>

                {parsing ? (
                  <button
                    type="button"
                    onClick={() => void handleCancelParse()}
                    className="h-11 px-5 rounded-full bg-[var(--bg-subtle)] hover:bg-[var(--bg-control-hover)] border border-[var(--border-default)] text-[var(--text-primary)] font-medium text-[13px] flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                  >
                    <XCircle size={16} className="text-[var(--danger-text)]" />
                    <span>{t('取消解析', 'Cancel')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleParse()}
                    className="h-11 px-6 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] font-semibold text-[13.5px] flex items-center gap-2 transition-all whitespace-nowrap shrink-0 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                  >
                    <MagnifyingGlass size={16} weight="bold" />
                    <span>{t('解析链接', 'Inspect')}</span>
                  </button>
                )}
              </div>

              {ephemeralCookieFile && (
                <div className="px-3 py-2 rounded-lg bg-[var(--accent-soft)] border border-[var(--accent-border)] flex items-center justify-between gap-2.5 text-[12px]">
                  <div className="flex items-center gap-2 min-w-0 text-[var(--accent)]">
                    <ShieldCheck size={15} weight="fill" className="shrink-0" />
                    <span className="font-medium truncate">
                      {t(
                        '已附带浏览器扩展临时 Cookie（免钥匙串弹窗）',
                        'Site cookies attached from browser extension (no keychain prompt)'
                      )}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => clearEphemeralCookie(false)}
                    className="px-2 py-0.5 rounded-md bg-[var(--accent-soft)] hover:bg-[var(--accent-soft-strong)] text-[var(--text-primary)] text-[11.5px] font-medium flex items-center gap-1 transition-colors shrink-0 whitespace-nowrap"
                  >
                    <X size={12} />
                    <span>{t('清除', 'Clear')}</span>
                  </button>
                </div>
              )}

              <div className="space-y-1.5 text-[11.5px] text-[var(--text-muted)]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span>{t('支持源:', 'Examples:')}</span>
                  {activePlatformOption.examples.map((ex) => (
                    <code
                      key={ex}
                      className="px-1.5 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-secondary)]"
                    >
                      {ex}
                    </code>
                  ))}
                  {looksLikePlaylistUrl(urlInput) && !playlistLoading && (
                    <button
                      type="button"
                      onClick={() => void handleLoadPlaylist(extractCleanUrlFromShareText(urlInput))}
                      className="ml-auto px-2 py-0.5 rounded-md bg-[var(--accent-soft)] hover:bg-[var(--accent-soft-strong)] text-[var(--accent)] text-[11.5px] font-medium flex items-center gap-1 transition-colors"
                    >
                      <ListChecks size={13} />
                      <span>{t('作为合集/多 P 选集解析', 'Inspect as Playlist / Episodes')}</span>
                    </button>
                  )}
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">{activePlatformOption.tip}</div>
              </div>
            </>
          ) : (
            /* Batch Import Mode */
            <div className="space-y-3.5">
              <div className="space-y-2">
                <textarea
                  rows={5}
                  value={batchText}
                  onChange={(e) => {
                    setBatchText(e.target.value);
                    if (lastBatchResult) setLastBatchResult(null);
                  }}
                  placeholder={t(
                    '每行一条链接，或直接粘贴包含多条网址的任意文本，系统将自动提取并去重...\n例如:\nhttps://x.com/i/broadcasts/...\nhttps://www.youtube.com/watch?v=...',
                    'Paste one URL per line or any text containing multiple links. Duplicates are removed automatically.\nExample:\nhttps://x.com/i/broadcasts/...\nhttps://www.youtube.com/watch?v=...'
                  )}
                  className="w-full bg-[var(--bg-subtle)] border border-[var(--border-default)] focus:border-[var(--accent)] rounded-lg p-3 text-[12.5px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none transition-colors resize-y min-h-[112px] select-text"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-[12px]">
                    <span className="text-[var(--text-primary)] font-mono-tabular">
                      {t('有效', 'Valid')}{' '}
                      <strong className="text-[var(--accent)]">{batchExtracted.valid.length}</strong>{' '}
                      {t('条', 'links')}
                    </span>
                    <span className="text-[var(--text-muted)] font-mono-tabular">
                      {t(`已去重 ${batchExtracted.duplicates} 条`, `${batchExtracted.duplicates} dupes`)}
                    </span>
                    {batchExtracted.ignoredLines > 0 && (
                      <span className="text-[var(--text-muted)] font-mono-tabular">
                        {t(
                          `忽略无效 ${batchExtracted.ignoredLines} 行`,
                          `${batchExtracted.ignoredLines} ignored`
                        )}
                      </span>
                    )}
                    {batchExtracted.valid.length > MAX_BATCH_PER_SUBMIT && (
                      <span className="text-[var(--warning-text)] font-medium">
                        {t(
                          `单次最多入队 ${MAX_BATCH_PER_SUBMIT} 条，其余将保留`,
                          `Submits ${MAX_BATCH_PER_SUBMIT} at a time; rest stay queued here`
                        )}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleImportTxtFile()}
                      className="px-2.5 py-1.5 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[12px] text-[var(--text-primary)] flex items-center gap-1.5 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                    >
                      <FileText size={13} />
                      <span>{t('导入 .txt', 'Import .txt')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleAppendClipboardToBatch()}
                      className="px-2.5 py-1.5 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[12px] text-[var(--text-primary)] flex items-center gap-1.5 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                    >
                      <ClipboardText size={13} />
                      <span>{t('追加剪贴板', 'Append Clipboard')}</span>
                    </button>
                    {batchText.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          setBatchText('');
                          setLastBatchResult(null);
                        }}
                        className="px-2.5 py-1.5 rounded-md bg-[var(--bg-control)]/70 hover:bg-[var(--bg-control-hover)] text-[12px] text-[var(--text-muted)] hover:text-[var(--danger-text)] flex items-center gap-1 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                      >
                        <Trash size={13} />
                        <span>{t('清空', 'Clear')}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Extracted URL preview list */}
              {batchExtracted.valid.length > 0 && (
                <div className="bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-lg divide-y divide-[var(--border-subtle)] max-h-44 overflow-y-auto scrollbar-stable">
                  {batchExtracted.valid.map((url, idx) => (
                    <div
                      key={url}
                      className="px-3 py-2 flex items-center justify-between gap-2.5 text-[12px] hover:bg-[var(--bg-control)]"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] w-5 shrink-0">
                          {idx + 1}.
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[var(--bg-control)] text-[10.5px] text-[var(--text-secondary)] shrink-0">
                          {detectPlatformTag(url, lang)}
                        </span>
                        <span
                          title={url}
                          className="font-mono-tabular text-[var(--text-primary)] truncate select-text"
                        >
                          {url}
                        </span>
                      </div>
                      <button
                        type="button"
                        title={t('移除此链接', 'Remove URL')}
                        aria-label={t('移除此链接', 'Remove URL')}
                        onClick={() => handleRemoveBatchUrl(url)}
                        className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--danger-text)] hover:bg-[var(--bg-control)] transition-colors shrink-0"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Batch preset bar */}
              <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[12px] text-[var(--text-muted)]">
                      {t('画质策略:', 'Quality:')}
                    </span>
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                      {qualityPresets.map((preset) => {
                        const active = batchPreset === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => setBatchPreset(preset.id)}
                            className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-colors ${
                              active
                                ? 'bg-[var(--bg-surface)] text-[var(--accent)] border border-[var(--border-default)]'
                                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[12px] text-[var(--text-secondary)]">
                      {t('直播从开播处追录', 'Record live from start')}
                    </span>
                    <Switch
                      checked={batchLiveFromStart}
                      onChange={setBatchLiveFromStart}
                      ariaLabel={t('批量导入直播从开播处追录', 'Record live streams from start')}
                      size="sm"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <FolderOpen size={15} className="text-[var(--text-muted)] shrink-0" />
                    <span className="text-[12px] text-[var(--text-muted)] shrink-0">
                      {t('保存至:', 'Save to:')}
                    </span>
                    <span
                      title={effectiveOutputDir}
                      className="text-[12px] text-[var(--text-primary)] font-mono-tabular truncate select-text"
                    >
                      {effectiveOutputDir}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handlePickOutputDir()}
                      className="px-2.5 py-1 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11.5px] text-[var(--text-primary)] transition-colors shrink-0 whitespace-nowrap"
                    >
                      {t('更改目录', 'Change')}
                    </button>
                    {userPickedOutputDir && userPickedOutputDir !== settings.downloadDir && (
                      <button
                        type="button"
                        onClick={() => setUserPickedOutputDir(null)}
                        className="text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors shrink-0 whitespace-nowrap"
                      >
                        {t('恢复默认', 'Reset')}
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={batchSubmitting || batchExtracted.valid.length === 0}
                    onClick={() => void handleBatchEnqueue()}
                    className="h-10 px-5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] font-semibold text-[13px] flex items-center gap-2 transition-all disabled:opacity-45 whitespace-nowrap shrink-0 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                  >
                    <DownloadSimple size={16} weight="bold" />
                    <span>
                      {batchSubmitting
                        ? t('正在逐条解析入队...', 'Enqueuing...')
                        : t(
                            `批量加入队列 (${Math.min(batchExtracted.valid.length, MAX_BATCH_PER_SUBMIT)} 项)`,
                            `Add to Queue (${Math.min(batchExtracted.valid.length, MAX_BATCH_PER_SUBMIT)})`
                          )}
                    </span>
                    {batchExtracted.valid.length > 0 && !batchSubmitting && (
                      <kbd className="text-[10px] px-1 py-0.5 rounded bg-black/15 text-white/90 font-mono-tabular">
                        ⌘↵
                      </kbd>
                    )}
                  </button>
                </div>
              </div>

              {/* Failed batch item report */}
              {lastBatchResult && lastBatchResult.failed > 0 && (
                <div className="p-3 rounded-lg bg-[var(--bg-subtle)] border border-[var(--danger-border)] space-y-1.5">
                  <div className="text-[12px] font-medium text-[var(--danger-text)]">
                    {t(
                      `以下 ${lastBatchResult.failed} 条链接解析或入队失败:`,
                      `${lastBatchResult.failed} link(s) failed to enqueue:`
                    )}
                  </div>
                  <div className="space-y-1 max-h-28 overflow-y-auto text-[11.5px]">
                    {lastBatchResult.results
                      .filter((r) => !r.ok)
                      .map((item) => (
                        <div
                          key={item.url}
                          className="text-[var(--text-secondary)] font-mono-tabular break-all select-text"
                        >
                          <span className="text-[var(--text-muted)]">{item.url}</span>
                          {item.error && (
                            <span className="text-[var(--danger-text)]"> ({item.error})</span>
                          )}
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Single mode results area */}
        {mode === 'single' && (
          <>
            {/* Parsing skeleton matching exact md:flex-row + md:w-[240px] lg:w-[280px] */}
            {parsing && (
              <div className="mac-card p-5 animate-pulse space-y-4">
                <div className="flex flex-col md:flex-row gap-5">
                  <div className="w-full md:w-[240px] lg:w-[280px] aspect-video rounded-lg bg-[var(--bg-control)] shrink-0" />
                  <div className="flex-1 min-w-0 space-y-3 py-1">
                    <div className="flex gap-2">
                      <div className="h-5 w-20 rounded-full bg-[var(--bg-control)]" />
                      <div className="h-5 w-24 rounded-full bg-[var(--bg-control)]" />
                    </div>
                    <div className="h-6 w-4/5 rounded bg-[var(--bg-control)]" />
                    <div className="h-4 w-1/3 rounded bg-[var(--bg-control)]" />
                    <div className="pt-2 grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                      <div className="h-14 rounded-lg bg-[var(--bg-control)]" />
                      <div className="h-14 rounded-lg bg-[var(--bg-control)]" />
                      <div className="h-14 rounded-lg bg-[var(--bg-control)]" />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Parse error state */}
            {!parsing && parseError && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="mac-card border-[var(--danger-border)] p-5 space-y-3.5"
              >
                <div className="flex items-start gap-3">
                  <WarningCircle size={20} weight="fill" className="text-[var(--danger)] shrink-0 mt-0.5" />
                  <div className="space-y-1 flex-1 min-w-0">
                    <div className="text-[14px] font-semibold text-[var(--text-primary)]">
                      {t('链接解析失败', 'Failed to inspect URL')}
                    </div>
                    <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed break-words select-text">
                      {parseError}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 pl-8">
                  <button
                    type="button"
                    onClick={() => void handleParse()}
                    className="px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[12.5px] font-semibold transition-colors whitespace-nowrap"
                  >
                    {t('重试解析', 'Retry')}
                  </button>
                  {looksLikePlaylistUrl(urlInput) && (
                    <button
                      type="button"
                      disabled={playlistLoading}
                      onClick={() => void handleLoadPlaylist(extractCleanUrlFromShareText(urlInput))}
                      className="px-3.5 py-1.5 rounded-lg bg-[var(--accent-soft)] hover:bg-[var(--accent-soft-strong)] border border-[var(--accent-border)] text-[var(--accent)] text-[12.5px] font-medium transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      {playlistLoading
                        ? t('正在加载列表...', 'Loading playlist...')
                        : t('作为合集/列表解析', 'Inspect as Playlist')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="px-3.5 py-1.5 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12.5px] font-medium transition-colors whitespace-nowrap"
                  >
                    {t('前往配置 Cookie 或代理', 'Configure Cookies or Proxy')}
                  </button>
                </div>
              </motion.div>
            )}

            {/* Parsed media preview card */}
            <AnimatePresence mode="wait">
              {!parsing && mediaInfo && (
                <motion.div
                  key={mediaInfo.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.18 }}
                  className="mac-card overflow-hidden"
                >
                  {/* Top info split */}
                  <div className="p-5 flex flex-col md:flex-row gap-5 border-b border-[var(--border-subtle)]">
                    {/* Thumbnail */}
                    <div className="w-full md:w-[240px] lg:w-[280px] shrink-0">
                      <div className="relative aspect-video rounded-lg overflow-hidden bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                        {mediaInfo.thumbnail && !thumbFailed ? (
                          <img
                            src={mediaInfo.thumbnail}
                            alt={mediaInfo.title}
                            onError={() => setThumbFailed(true)}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex flex-col items-center justify-center text-[var(--text-muted)] gap-1.5">
                            {mediaInfo.isAudioOnlySource ? (
                              <MusicNote size={28} />
                            ) : (
                              <FilmSlate size={28} />
                            )}
                            <span className="text-[11.5px]">
                              {mediaInfo.isAudioOnlySource
                                ? t('纯音频流', 'Audio Stream')
                                : t('无预览封面', 'No Thumbnail')}
                            </span>
                          </div>
                        )}

                        {/* Status overlay badge */}
                        <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                          {mediaInfo.isLive ? (
                            <span className="px-2.5 py-0.5 rounded-full bg-[var(--live)] text-white text-[11px] font-semibold flex items-center gap-1.5 shadow">
                              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                              {t('正在直播', 'LIVE')}
                            </span>
                          ) : mediaInfo.isAudioOnlySource ? (
                            <span className="px-2.5 py-0.5 rounded-full bg-black/70 border border-white/20 text-white text-[11px] font-medium backdrop-blur-md">
                              {t('纯音频源', 'Audio Only')}
                            </span>
                          ) : mediaInfo.wasLive ? (
                            <span className="px-2.5 py-0.5 rounded-full bg-black/70 border border-white/20 text-white text-[11px] font-medium backdrop-blur-md">
                              {t('直播回放', 'Live Replay')}
                            </span>
                          ) : (
                            <span className="px-2.5 py-0.5 rounded-full bg-black/70 border border-white/20 text-white text-[11px] font-medium backdrop-blur-md">
                              {t('在线视频', 'Video')}
                            </span>
                          )}
                        </div>

                        {/* Duration badge */}
                        {mediaInfo.duration !== undefined &&
                          mediaInfo.duration > 0 &&
                          !mediaInfo.isLive && (
                            <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-black/75 text-white font-mono-tabular text-[11.5px] border border-white/20 backdrop-blur-sm">
                              {formatDuration(mediaInfo.duration, lang)}
                            </div>
                          )}
                      </div>
                    </div>

                    {/* Metadata */}
                    <div className="flex-1 min-w-0 flex flex-col justify-between space-y-3">
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
                          <span className="px-2 py-0.5 rounded-md bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] font-medium flex items-center gap-1">
                            {renderPlatformIcon(mediaInfo.platform, 12)}
                            <span>{detectPlatformTag(mediaInfo.webpageUrl || mediaInfo.url, lang)}</span>
                          </span>
                          {mediaInfo.extractor &&
                            mediaInfo.platformLabel &&
                            !mediaInfo.extractor
                              .toLowerCase()
                              .includes(mediaInfo.platform.toLowerCase()) && (
                              <span className="px-2 py-0.5 rounded-md bg-[var(--bg-control)] text-[var(--text-secondary)] font-medium">
                                {mediaInfo.extractor}
                              </span>
                            )}
                          <span className="flex items-center gap-1 min-w-0">
                            <User size={13} className="shrink-0" />
                            <span className="truncate">{mediaInfo.uploader}</span>
                            {mediaInfo.uploaderId && (
                              <span className="text-[var(--text-muted)] font-mono-tabular">
                                @{mediaInfo.uploaderId.replace(/^@+/, '')}
                              </span>
                            )}
                          </span>
                          {mediaInfo.timestamp && (
                            <span className="flex items-center gap-1 text-[var(--text-muted)]">
                              <Clock size={13} />
                              <span>{formatTimestamp(mediaInfo.timestamp, lang)}</span>
                            </span>
                          )}
                        </div>

                        <h2 className="text-[15.5px] font-semibold text-[var(--text-primary)] leading-snug break-words select-text">
                          {mediaInfo.title}
                        </h2>
                      </div>

                      {/* Format specs summary */}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--text-muted)]">
                        {mediaInfo.duration !== undefined && mediaInfo.duration >= 0 && (
                          <span>
                            {t('时长:', 'Duration:')}{' '}
                            <strong className="text-[var(--text-primary)] font-mono-tabular">
                              {formatDuration(mediaInfo.duration, lang)}
                            </strong>
                          </span>
                        )}
                        {mediaInfo.segmentCount !== undefined && mediaInfo.segmentCount > 0 && (
                          <span>
                            {t('分片:', 'Segments:')}{' '}
                            <strong className="text-[var(--text-primary)] font-mono-tabular">
                              {mediaInfo.segmentCount}
                            </strong>
                          </span>
                        )}
                        <span>
                          {mediaInfo.isAudioOnlySource
                            ? t('可选音轨:', 'Audio Tracks:')
                            : t('可选画质:', 'Streams:')}{' '}
                          <strong className="text-[var(--text-primary)] font-mono-tabular">
                            {isEn ? `${mediaInfo.formats.length}` : `${mediaInfo.formats.length} 档`}
                          </strong>
                        </span>
                        {mediaInfo.chaptersCount !== undefined && mediaInfo.chaptersCount > 0 && (
                          <span>
                            {t('章节:', 'Chapters:')}{' '}
                            <strong className="text-[var(--text-primary)] font-mono-tabular">
                              {isEn
                                ? `${mediaInfo.chaptersCount}`
                                : `${mediaInfo.chaptersCount} 段`}
                            </strong>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Platform capability hint */}
                  {mediaInfo.platformHint && (
                    <div className="px-5 py-2.5 bg-[var(--bg-subtle)]/80 border-b border-[var(--border-subtle)] flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                      <Info size={14} weight="fill" className="text-[var(--accent)] shrink-0" />
                      <span className="leading-relaxed">{mediaInfo.platformHint}</span>
                    </div>
                  )}

                  {/* Playlist / Multi-part detection banner */}
                  {mediaInfo.playlistHint?.detected && (
                    <div className="px-5 py-2.5 bg-[var(--accent-soft)] border-b border-[var(--accent-border)] flex flex-wrap items-center justify-between gap-2.5 text-[12px]">
                      <div className="flex items-center gap-2 min-w-0 text-[var(--text-primary)]">
                        <ListChecks size={16} className="text-[var(--accent)] shrink-0" />
                        <span className="truncate">
                          {isEn
                            ? 'Playlist or multi-part collection detected. Expand to select episodes.'
                            : mediaInfo.playlistHint.reason}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={playlistLoading}
                        onClick={() => void handleLoadPlaylist(mediaInfo.playlistHint?.playlistUrl)}
                        className="px-3 py-1 rounded-md bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--accent-border)] text-[var(--accent)] text-[11.5px] font-medium flex items-center gap-1.5 transition-colors shrink-0 whitespace-nowrap disabled:opacity-50"
                      >
                        <BookmarksSimple size={13} className="text-[var(--accent)]" />
                        <span>
                          {playlistLoading
                            ? t('正在加载选集...', 'Loading episodes...')
                            : t('展开选集 / 合集批量下载', 'Expand Playlist Picker')}
                        </span>
                      </button>
                    </div>
                  )}

                  {/* Duplicate task reminder */}
                  {duplicateStatus && (
                    <div className="px-5 py-2.5 bg-[var(--bg-subtle)] border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 text-[12px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <Info
                          size={15}
                          weight="fill"
                          className={
                            duplicateStatus.kind === 'active'
                              ? 'text-[var(--warning-text)] shrink-0'
                              : 'text-[var(--accent)] shrink-0'
                          }
                        />
                        <span className="text-[var(--text-secondary)] truncate">
                          {duplicateStatus.kind === 'active'
                            ? t(
                                '该链接已在当前活动队列中，相同画质将被自动防重拦截。',
                                'This link is already in the active queue. Duplicate format downloads are prevented.'
                              )
                            : t(
                                '该链接此前已下载完成，你可以选择其他画质或重新下载。',
                                'This link was already downloaded. You can choose another quality or download again.'
                              )}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={onOpenQueue}
                        className="text-[var(--accent)] hover:opacity-80 font-medium flex items-center gap-1 shrink-0 whitespace-nowrap"
                      >
                        <span>{t('前往队列', 'Open Queue')}</span>
                        <ArrowRight size={13} />
                      </button>
                    </div>
                  )}

                  {/* Format selection grid */}
                  <div className="p-5 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-[var(--text-primary)]">
                        {mediaInfo.isAudioOnlySource
                          ? t('选择音轨与导出格式', 'Select Audio Stream & Format')
                          : t('选择画质或导出格式', 'Select Quality or Output Format')}
                      </span>
                      <span className="text-[11.5px] text-[var(--text-muted)]">
                        {isAudioSelection
                          ? t(
                              `本次导出为 ${overrideAudioFormat.toUpperCase()}`,
                              `Exporting as ${overrideAudioFormat.toUpperCase()}`
                            )
                          : t(
                              `默认封装为高兼容性 ${containerLabel}`,
                              `Container: ${containerLabel}`
                            )}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {mediaInfo.formats.map((fmt) => {
                        const isSelected =
                          selectedChoice.kind === 'format' &&
                          selectedChoice.format.formatId === fmt.formatId;
                        const sizeBytes = fmt.filesize || fmt.estimatedSize;
                        const isAudioFmt = Boolean(fmt.audioOnly || !fmt.hasVideo);
                        const badgeText = formatBadgeLabel(fmt);
                        const badgeCls = fmt.isWatermarked
                          ? 'bg-[var(--warning-soft)] border border-[var(--warning-border)] text-[var(--warning-text)]'
                          : fmt.badge === '无水印'
                            ? 'bg-[var(--success-soft)] border border-[var(--success-border)] text-[var(--success-text)]'
                            : 'bg-[var(--accent-soft)] text-[var(--accent)]';

                        return (
                          <button
                            key={fmt.formatId}
                            type="button"
                            onClick={() => setSelectedChoice({ kind: 'format', format: fmt })}
                            className={`text-left p-3 rounded-lg border transition-all active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                              isSelected
                                ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text-primary)]'
                                : 'bg-[var(--bg-subtle)] border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[13.5px] font-semibold flex items-center gap-1.5 min-w-0">
                                {isAudioFmt ? (
                                  <MusicNote
                                    size={15}
                                    className={
                                      isSelected
                                        ? 'text-[var(--accent)] shrink-0'
                                        : 'text-[var(--text-muted)] shrink-0'
                                    }
                                  />
                                ) : (
                                  <FilmSlate
                                    size={15}
                                    className={
                                      isSelected
                                        ? 'text-[var(--accent)] shrink-0'
                                        : 'text-[var(--text-muted)] shrink-0'
                                    }
                                  />
                                )}
                                <span className="truncate">
                                  {fmt.height ? `${fmt.height}p` : fmt.label || fmt.formatId}
                                </span>
                                {badgeText && (
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded font-medium shrink-0 ${badgeCls}`}
                                  >
                                    {badgeText}
                                  </span>
                                )}
                                {fmt.isRecommended && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--accent-soft-strong)] text-[var(--accent)] font-medium shrink-0">
                                    {t('推荐', 'Best')}
                                  </span>
                                )}
                              </span>
                              {isSelected && (
                                <Check size={15} weight="bold" className="text-[var(--accent)] shrink-0" />
                              )}
                            </div>
                            <div className="mt-1.5 text-[11.5px] text-[var(--text-muted)] font-mono-tabular truncate">
                              {[
                                fmt.codecLabel || null,
                                fmt.fps ? `${fmt.fps}fps` : null,
                                fmt.tbr
                                  ? fmt.tbr >= 1000
                                    ? `${(fmt.tbr / 1000).toFixed(1)} Mbps`
                                    : `${Math.round(fmt.tbr)} kbps`
                                  : null,
                                sizeBytes ? `${fmt.filesize ? '' : '~'}${formatBytes(sizeBytes, lang)}` : null,
                              ]
                                .filter(Boolean)
                                .join(' · ') || fmt.ext.toUpperCase()}
                            </div>
                          </button>
                        );
                      })}

                      {/* Auto best quality option */}
                      {!mediaInfo.isAudioOnlySource && (
                        <button
                          type="button"
                          onClick={() => setSelectedChoice({ kind: 'auto' })}
                          className={`text-left p-3 rounded-lg border transition-all active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                            selectedChoice.kind === 'auto'
                              ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text-primary)]'
                              : 'bg-[var(--bg-subtle)] border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)]'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[13.5px] font-semibold flex items-center gap-1.5">
                              <HighDefinition
                                size={16}
                                className={
                                  selectedChoice.kind === 'auto'
                                    ? 'text-[var(--accent)]'
                                    : 'text-[var(--text-muted)]'
                                }
                              />
                              <span>{t('自动最高画质', 'Auto Best Quality')}</span>
                            </span>
                            {selectedChoice.kind === 'auto' && (
                              <Check size={15} weight="bold" className="text-[var(--accent)]" />
                            )}
                          </div>
                          <div className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">
                            {t('自动合并最佳视频与音轨', 'Auto-merge best video and audio streams')}
                          </div>
                        </button>
                      )}

                      {/* Audio-only option (for non-live) */}
                      {!mediaInfo.isLive && (
                        <button
                          type="button"
                          onClick={() => setSelectedChoice({ kind: 'audio' })}
                          className={`text-left p-3 rounded-lg border transition-all active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                            selectedChoice.kind === 'audio'
                              ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text-primary)]'
                              : 'bg-[var(--bg-subtle)] border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)]'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[13.5px] font-semibold flex items-center gap-1.5">
                              <MusicNote
                                size={15}
                                className={
                                  selectedChoice.kind === 'audio'
                                    ? 'text-[var(--accent)]'
                                    : 'text-[var(--text-muted)]'
                                }
                              />
                              <span>{t('仅提取音频', 'Audio Only')}</span>
                            </span>
                            {selectedChoice.kind === 'audio' && (
                              <Check size={15} weight="bold" className="text-[var(--accent)]" />
                            )}
                          </div>
                          <div className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">
                            {t(
                              `导出为 ${overrideAudioFormat.toUpperCase()} 音频`,
                              `Export as ${overrideAudioFormat.toUpperCase()} audio`
                            )}
                          </div>
                        </button>
                      )}
                    </div>

                    {/* 4-format audio output switcher */}
                    {isAudioSelection && !mediaInfo.isLive && (
                      <div className="p-3 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="text-[12px] text-[var(--text-secondary)] flex items-center gap-1.5">
                          <MusicNote size={14} className="text-[var(--accent)]" />
                          <span>{t('本次音频导出格式:', 'Audio Export Format:')}</span>
                        </div>
                        <div className="grid grid-cols-4 gap-1.5">
                          {audioFormatOptions.map((fmtOpt) => {
                            const active = overrideAudioFormat === fmtOpt.id;
                            return (
                              <button
                                key={fmtOpt.id}
                                type="button"
                                onClick={() => setOverrideAudioFormat(fmtOpt.id)}
                                className={`px-2.5 py-1.5 rounded-md text-[11.5px] font-medium border transition-colors whitespace-nowrap ${
                                  active
                                    ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                                    : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                {fmtOpt.label}
                                <span className="hidden md:inline text-[10.5px] opacity-75 ml-1">
                                  ({fmtOpt.desc})
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Live recording specific option */}
                    {mediaInfo.isLive && (
                      <div className="p-3.5 rounded-lg bg-[var(--live-soft)] border border-[var(--danger-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <div className="text-[13px] font-semibold text-[var(--danger-text)]">
                            {t('检测到正在进行的直播', 'Active Live Stream Detected')}
                          </div>
                          <div className="text-[12px] text-[var(--text-secondary)]">
                            {t(
                              `录制开始后，可在「任务与历史」中随时点击「停止并保存」无损封装为 ${containerLabel}`,
                              `Click "Stop & Save" anytime in Queue & History to safely remux to ${containerLabel}`
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="text-[12.5px] text-[var(--text-primary)]">
                            {t('尝试从开播处追录', 'Record from start')}
                          </span>
                          <Switch
                            checked={liveFromStart}
                            onChange={setLiveFromStart}
                            ariaLabel={t('尝试从开播处追录', 'Record live stream from start')}
                            size="sm"
                          />
                        </div>
                      </div>
                    )}

                    {/* Pro per-download enhancement strip */}
                    <div className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setShowProOptions((prev) => !prev)}
                          className="text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 transition-colors"
                        >
                          <SlidersHorizontal size={14} className="text-[var(--accent)]" />
                          <span>{t('专业增强选项', 'Pro Options')}</span>
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {showProOptions
                              ? t('(点击收起)', '(Collapse)')
                              : t(
                                  '(区间裁剪 / 去广告 / 兼容编码 / 弹幕封面)',
                                  '(Clip / SponsorBlock / Codec / Cover)'
                                )}
                          </span>
                        </button>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {!mediaInfo.isLive && (
                            <button
                              type="button"
                              onClick={() => {
                                const next = !clipEnabled;
                                setClipEnabled(next);
                                if (next) setShowProOptions(true);
                              }}
                              className={`px-3 py-1 rounded-full text-[11.5px] font-medium border flex items-center gap-1 transition-all active:scale-[0.98] ${
                                clipEnabled
                                  ? 'bg-[var(--accent)] border-transparent text-white shadow-xs'
                                  : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              <Scissors size={12} />
                              <span>{t('区间裁剪', 'Clip Range')}</span>
                            </button>
                          )}

                          {mediaInfo.platform === 'youtube' && (
                            <button
                              type="button"
                              onClick={() => setOverrideSponsorBlock((v) => !v)}
                              className={`px-3 py-1 rounded-full text-[11.5px] font-medium border flex items-center gap-1 transition-all active:scale-[0.98] ${
                                overrideSponsorBlock
                                  ? 'bg-[var(--accent)] border-transparent text-white shadow-xs'
                                  : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              <ShieldCheck size={12} />
                              <span>{t('跳过广告 (SponsorBlock)', 'SponsorBlock')}</span>
                            </button>
                          )}

                          {mediaInfo.platform === 'bilibili' && (
                            <button
                              type="button"
                              onClick={() => setOverrideDownloadDanmaku((v) => !v)}
                              className={`px-3 py-1 rounded-full text-[11.5px] font-medium border flex items-center gap-1 transition-all active:scale-[0.98] ${
                                overrideDownloadDanmaku
                                  ? 'bg-[var(--accent)] border-transparent text-white shadow-xs'
                                  : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              <ChatText size={12} />
                              <span>{t('下载 B 站弹幕', 'Bilibili Danmaku')}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setOverrideSaveThumbnail((v) => !v)}
                            className={`px-3 py-1 rounded-full text-[11.5px] font-medium border flex items-center gap-1 transition-all active:scale-[0.98] ${
                              overrideSaveThumbnail
                                ? 'bg-[var(--accent)] border-transparent text-white shadow-xs'
                                : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <Image size={12} />
                            <span>{t('另存封面 .jpg', 'Cover .jpg')}</span>
                          </button>

                          {!mediaInfo.isLive && (
                            <button
                              type="button"
                              disabled={transcriptLoading}
                              onClick={() => void handleExtractTranscript()}
                              className={`px-3 py-1 rounded-full text-[11.5px] font-medium border flex items-center gap-1 transition-all active:scale-[0.98] disabled:opacity-50 ${
                                transcriptResult
                                  ? 'bg-[var(--accent)] border-transparent text-white shadow-xs'
                                  : 'bg-[var(--bg-surface)] border-[var(--accent-border)] text-[var(--accent)] hover:bg-[var(--accent-soft)]'
                              }`}
                            >
                              <Article size={12} />
                              <span>
                                {transcriptLoading
                                  ? t('正在提取文稿...', 'Extracting...')
                                  : t('AI 字幕文稿', 'AI Transcript')}
                              </span>
                            </button>
                          )}
                        </div>
                      </div>

                      {(showProOptions || clipEnabled) && (
                        <div className="pt-2.5 border-t border-[var(--border-subtle)] space-y-2.5">
                          {clipEnabled && !mediaInfo.isLive && (
                            <div className="space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                                <span className="text-[var(--text-secondary)] shrink-0 flex items-center gap-1">
                                  <Scissors size={13} className="text-[var(--accent)]" />
                                  <span>{t('片段时间:', 'Clip Range:')}</span>
                                </span>
                                <input
                                  type="text"
                                  value={clipStart}
                                  onChange={(e) => setClipStart(e.target.value)}
                                  placeholder={t('起始如 00:15', 'Start 00:15')}
                                  className={`w-28 h-8 px-2.5 rounded-md bg-[var(--bg-surface)] border text-[12px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text ${
                                    clipValidation.error
                                      ? 'border-[var(--danger-border)] focus:border-[var(--danger)]'
                                      : 'border-[var(--border-default)] focus:border-[var(--accent)]'
                                  }`}
                                />
                                <span className="text-[var(--text-muted)]">{t('至', 'to')}</span>
                                <input
                                  type="text"
                                  value={clipEnd}
                                  onChange={(e) => setClipEnd(e.target.value)}
                                  placeholder={t('结束如 01:30', 'End 01:30')}
                                  className={`w-28 h-8 px-2.5 rounded-md bg-[var(--bg-surface)] border text-[12px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text ${
                                    clipValidation.error
                                      ? 'border-[var(--danger-border)] focus:border-[var(--danger)]'
                                      : 'border-[var(--border-default)] focus:border-[var(--accent)]'
                                  }`}
                                />
                                <button
                                  type="button"
                                  onClick={() => applyQuickClipSeconds(30)}
                                  className="px-2 py-1 rounded bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11px] text-[var(--text-secondary)]"
                                >
                                  {t('前 30 秒', 'First 30s')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => applyQuickClipSeconds(60)}
                                  className="px-2 py-1 rounded bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11px] text-[var(--text-secondary)]"
                                >
                                  {t('前 1 分钟', 'First 1m')}
                                </button>
                                {(clipStart || clipEnd) && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setClipStart('');
                                      setClipEnd('');
                                    }}
                                    className="px-2 py-1 rounded text-[11px] text-[var(--text-muted)] hover:text-[var(--danger-text)]"
                                  >
                                    {t('清空', 'Clear')}
                                  </button>
                                )}
                              </div>

                              {clipValidation.error && (
                                <div className="text-[11.5px] text-[var(--danger-text)] flex items-center gap-1.5">
                                  <WarningCircle size={13} weight="fill" className="shrink-0" />
                                  <span>{clipValidation.error}</span>
                                </div>
                              )}
                              {!clipValidation.error && clipValidation.emptyNotice && (
                                <div className="text-[11px] text-[var(--text-muted)]">
                                  {t(
                                    '留空起止时间将下载完整视频；支持 MM:SS 或 HH:MM:SS 格式',
                                    'Leave both blank to download the full video. Supports MM:SS or HH:MM:SS.'
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          {showProOptions && (
                            <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                              <button
                                type="button"
                                onClick={handleTogglePreferH264}
                                className={`px-2.5 py-1 rounded-md border transition-colors ${
                                  overridePreferH264
                                    ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                                    : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                {t(
                                  `Apple / 剪辑优先 H.264: ${overridePreferH264 ? '开' : '关'}`,
                                  `Prefer H.264: ${overridePreferH264 ? 'On' : 'Off'}`
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => setOverrideEmbedChapters((v) => !v)}
                                className={`px-2.5 py-1 rounded-md border transition-colors ${
                                  overrideEmbedChapters
                                    ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                                    : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                {t(
                                  `内嵌章节标签: ${overrideEmbedChapters ? '开' : '关'}`,
                                  `Chapters: ${overrideEmbedChapters ? 'On' : 'Off'}`
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => setOverrideDownloadSubs((v) => !v)}
                                className={`px-2.5 py-1 rounded-md border flex items-center gap-1 transition-colors ${
                                  overrideDownloadSubs
                                    ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                                    : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                <Subtitles size={12} />
                                <span>
                                  {t(
                                    `抓取字幕: ${overrideDownloadSubs ? '开' : '关'}`,
                                    `Subtitles: ${overrideDownloadSubs ? 'On' : 'Off'}`
                                  )}
                                </span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Bottom action bar */}
                    <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <FolderOpen size={15} className="text-[var(--text-muted)] shrink-0" />
                        <span className="text-[12px] text-[var(--text-muted)] shrink-0">
                          {t('保存至:', 'Save to:')}
                        </span>
                        <span
                          title={effectiveOutputDir}
                          className="text-[12px] text-[var(--text-primary)] font-mono-tabular truncate select-text"
                        >
                          {effectiveOutputDir}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handlePickOutputDir()}
                          className="px-3 py-1 rounded-full bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11.5px] font-medium text-[var(--text-primary)] transition-colors shrink-0 whitespace-nowrap"
                        >
                          {t('更改目录', 'Change')}
                        </button>
                        {userPickedOutputDir && userPickedOutputDir !== settings.downloadDir && (
                          <button
                            type="button"
                            onClick={() => setUserPickedOutputDir(null)}
                            className="text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors shrink-0 whitespace-nowrap"
                          >
                            {t('恢复默认', 'Reset')}
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleEnqueue()}
                        disabled={submitting || Boolean(clipValidation.error)}
                        className={`h-10 px-6 rounded-full font-semibold text-[13.5px] flex items-center gap-2 transition-all whitespace-nowrap shrink-0 active:scale-[0.98] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                          mediaInfo.isLive
                            ? 'bg-[var(--live)] hover:bg-[var(--live-hover)] text-white shadow-sm'
                            : 'bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)]'
                        }`}
                      >
                        {mediaInfo.isLive ? (
                          <Record size={16} weight="fill" />
                        ) : (
                          <DownloadSimple size={16} weight="bold" />
                        )}
                        <span>
                          {mediaInfo.isLive
                            ? t('开始录制直播', 'Record Live')
                            : t('立即下载', 'Download')}
                        </span>
                        <kbd className="text-[10px] px-1.5 py-0.5 rounded-full font-mono-tabular bg-black/15 text-white/90">
                          ⌘↵
                        </kbd>
                      </button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* AI Transcript / Subtitle Summary Card */}
            {transcriptResult && (
              <div className="mac-card border-[var(--accent-border)] overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <Article size={16} className="text-[var(--accent)] shrink-0" />
                    <span className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                      {t('AI 字幕文稿提取结果', 'AI Transcript Ready')}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-mono-tabular">
                      {transcriptResult.language} · {transcriptResult.cueCount} {t('段', 'cues')} ·{' '}
                      {transcriptResult.charCount} {t('字', 'chars')}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'markdown', label: t('Markdown 时间轴', 'Markdown') },
                        { id: 'txt', label: t('纯文本 (喂给 AI)', 'Plain Text') },
                        { id: 'srt', label: 'SRT' },
                      ] as Array<{ id: TranscriptFormat; label: string }>
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setTranscriptFormat(tab.id)}
                        className={`px-2.5 py-1 rounded-full text-[11.5px] font-medium transition-colors ${
                          transcriptFormat === tab.id
                            ? 'bg-[var(--accent)] text-white'
                            : 'bg-[var(--bg-control)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setTranscriptResult(null)}
                      aria-label={t('关闭文稿面板', 'Close transcript')}
                      className="p-1 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-control)]"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>

                <pre className="p-4 max-h-60 overflow-y-auto scrollbar-stable bg-[var(--bg-subtle)] text-[12px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap break-words font-mono-tabular select-text">
                  {transcriptFormat === 'markdown'
                    ? transcriptResult.markdown
                    : transcriptFormat === 'srt'
                      ? transcriptResult.srt
                      : transcriptResult.plainText}
                </pre>

                <div className="px-5 py-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2.5">
                  <span className="text-[11.5px] text-[var(--text-muted)]">
                    {t(
                      '已自动去重滚动字幕并分段，可直接粘贴给 ChatGPT / Gemini / Claude 总结笔记',
                      'Deduplicated & formatted cleanly for pasting into ChatGPT, Gemini, or Claude'
                    )}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={transcriptSaving}
                      onClick={() => void handleSaveTranscript()}
                      className="px-3.5 py-1.5 rounded-full bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 transition-colors disabled:opacity-50"
                    >
                      <FolderOpen size={13} />
                      <span>
                        {transcriptSaving
                          ? t('保存中...', 'Saving...')
                          : t('保存至目录', 'Save File')}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyTranscript()}
                      className="px-4 py-1.5 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white shadow-sm text-[12px] font-semibold flex items-center gap-1.5 transition-colors"
                    >
                      <Copy size={13} />
                      <span>{t('一键复制给 AI', 'Copy for AI')}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Playlist / Multi-Part Drawer */}
            {playlistLoading && (
              <div className="mac-card p-5 flex items-center gap-3 text-[13px] text-[var(--text-secondary)]">
                <div className="w-4 h-4 rounded-full border-2 border-[var(--accent)] border-t-transparent animate-spin shrink-0" />
                <span>
                  {t('正在拉取合集 / 播放列表选集目录...', 'Loading playlist episodes...')}
                </span>
              </div>
            )}

            {!playlistLoading && playlistError && !playlistInfo && (
              <div className="mac-card border-[var(--danger-border)] p-4 flex items-center justify-between gap-3 text-[12.5px]">
                <div className="flex items-center gap-2.5 min-w-0 text-[var(--danger-text)]">
                  <WarningCircle size={17} weight="fill" className="shrink-0" />
                  <span className="truncate">{playlistError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPlaylistError(null)}
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0"
                  aria-label={t('关闭合集错误提示', 'Dismiss playlist error')}
                >
                  <X size={14} />
                </button>
              </div>
            )}

            {!playlistLoading && playlistInfo && (
              <div className="mac-card border-[var(--accent-border)] overflow-hidden">
                <div className="p-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 text-[11.5px]">
                      <span className="px-2 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-medium flex items-center gap-1">
                        {renderPlatformIcon(playlistInfo.platform, 12)}
                        <span>
                          {detectPlatformTag(playlistInfo.webpageUrl, lang)}{' '}
                          {t('合集 / 选集', 'Playlist')}
                        </span>
                      </span>
                      <span className="text-[var(--text-muted)] truncate">{playlistInfo.uploader}</span>
                      <span className="text-[var(--text-muted)] font-mono-tabular">
                        {t(`共 ${playlistInfo.entries.length} 集`, `${playlistInfo.entries.length} items`)}
                      </span>
                    </div>
                    <h3 className="text-[14.5px] font-semibold text-[var(--text-primary)] truncate">
                      {playlistInfo.title}
                    </h3>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setPlaylistInfo(null);
                      setSelectedEntryIndices([]);
                    }}
                    className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-control-hover)] transition-colors"
                    aria-label={t('收起合集面板', 'Close playlist panel')}
                  >
                    <X size={15} />
                  </button>
                </div>

                {/* Selection toolbar */}
                <div className="px-4 py-2.5 bg-[var(--bg-subtle)] border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedEntryIndices(playlistInfo.entries.map((e) => e.index))
                      }
                      className="px-2.5 py-1 rounded bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] transition-colors"
                    >
                      {t('全选', 'All')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const selectedSet = new Set(selectedEntryIndices);
                        setSelectedEntryIndices(
                          playlistInfo.entries
                            .filter((e) => !selectedSet.has(e.index))
                            .map((e) => e.index)
                        );
                      }}
                      className="px-2.5 py-1 rounded bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] transition-colors"
                    >
                      {t('反选', 'Invert')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedEntryIndices([])}
                      className="px-2.5 py-1 rounded bg-[var(--bg-control)]/70 hover:bg-[var(--bg-control-hover)] text-[var(--text-muted)] transition-colors"
                    >
                      {t('清空', 'None')}
                    </button>
                    <span className="text-[var(--text-muted)] font-mono-tabular ml-1">
                      {t('已选', 'Selected')}{' '}
                      <strong className="text-[var(--accent)]">{selectedEntryIndices.length}</strong> /{' '}
                      {playlistInfo.entries.length}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={playlistRangeInput}
                      onChange={(e) => setPlaylistRangeInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleApplyPlaylistRange();
                        }
                      }}
                      placeholder={t('1-10 或 1,3,5', '1-10 or 1,3,5')}
                      className="w-32 h-7 px-2 rounded bg-[var(--bg-surface)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[11.5px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
                    />
                    <button
                      type="button"
                      onClick={handleApplyPlaylistRange}
                      className="h-7 px-2.5 rounded bg-[var(--accent-soft)] hover:bg-[var(--accent-soft-strong)] text-[var(--accent)] text-[11.5px] font-medium transition-colors"
                    >
                      {t('选中区间', 'Select Range')}
                    </button>
                  </div>
                </div>

                {/* Entries scroll list */}
                <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-subtle)]">
                  {playlistInfo.entries.map((entry) => {
                    const checked = selectedEntryIndices.includes(entry.index);
                    return (
                      <button
                        key={entry.index}
                        type="button"
                        onClick={() => handleTogglePlaylistEntry(entry.index)}
                        className={`w-full px-4 py-2.5 text-left flex items-center gap-3 transition-colors ${
                          checked ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-control)]'
                        }`}
                      >
                        <span className={checked ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}>
                          {checked ? <CheckSquare size={16} weight="fill" /> : <Square size={16} />}
                        </span>
                        <span className="w-9 text-[11.5px] font-mono-tabular text-[var(--text-muted)] shrink-0">
                          #{entry.index}
                        </span>
                        <span className="flex-1 min-w-0 text-[12.5px] text-[var(--text-primary)] truncate">
                          {entry.title}
                        </span>
                        {entry.duration !== undefined && entry.duration > 0 && (
                          <span className="text-[11.5px] font-mono-tabular text-[var(--text-muted)] shrink-0">
                            {formatDuration(entry.duration, lang)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Playlist batch enqueue bar */}
                <div className="p-4 border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)]/80 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-[12px]">
                    <div className="flex items-center gap-2">
                      <span className="text-[var(--text-secondary)]">
                        {t('以合集名建子目录', 'Playlist subfolder')}
                      </span>
                      <Switch
                        checked={playlistSubfolder}
                        onChange={setPlaylistSubfolder}
                        ariaLabel={t('以合集名建子目录', 'Save into playlist subfolder')}
                        size="sm"
                      />
                    </div>
                    <div className="flex items-center gap-1">
                      {qualityPresets.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => setPlaylistPreset(preset.id)}
                          className={`px-2 py-1 rounded text-[11.5px] border transition-colors ${
                            playlistPreset === preset.id
                              ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                              : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={playlistSubmitting || selectedEntryIndices.length === 0}
                    onClick={() => void handleEnqueuePlaylist()}
                    className="h-9 px-4 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[13px] font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap disabled:opacity-45"
                  >
                    <DownloadSimple size={15} weight="bold" />
                    <span>
                      {playlistSubmitting
                        ? t('正在批量入队...', 'Enqueuing...')
                        : t(
                            `批量加入队列 (${selectedEntryIndices.length} 项)`,
                            `Add Selected (${selectedEntryIndices.length})`
                          )}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* Initial clean empty state */}
            {!parsing && !mediaInfo && !parseError && !playlistInfo && !playlistLoading && (
              <div className="bg-[var(--bg-surface)]/75 border border-dashed border-[var(--border-default)] rounded-[16px] shadow-[var(--shadow-card)] p-8 text-center space-y-3">
                <div className="w-11 h-11 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] flex items-center justify-center mx-auto">
                  <DownloadSimple size={22} />
                </div>
                <div className="text-[14.5px] font-medium text-[var(--text-primary)]">
                  {t(
                    '粘贴九大平台链接或分享文案即可开始',
                    'Paste any link or share text from 9 platforms to start'
                  )}
                </div>
                <p className="text-[12.5px] text-[var(--text-muted)] max-w-lg mx-auto leading-relaxed">
                  {t(
                    '支持 X、YouTube、Instagram、Facebook、TikTok、Bilibili、小红书、抖音与 Twitch。内置 4K/无水印原流、合集选集批下、精确区间裁剪、SponsorBlock 去广告与一键提取 AI 字幕文稿。',
                    'Supports X, YouTube, Instagram, Facebook, TikTok, Bilibili, Xiaohongshu, Douyin & Twitch with 4K/watermark-free streams, playlist picker, time-range clip, SponsorBlock & 1-click AI transcript.'
                  )}
                </p>
                <div className="pt-1 flex flex-wrap items-center justify-center gap-3 text-[11.5px] text-[var(--text-muted)]">
                  <span className="flex items-center gap-1.5">
                    <kbd className="font-mono-tabular px-1.5 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-secondary)]">
                      ⌘V
                    </kbd>
                    <span>{t('直接解析剪贴板', 'Inspect clipboard')}</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <kbd className="font-mono-tabular px-1.5 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-secondary)]">
                      ⌘L
                    </kbd>
                    <span>{t('聚焦地址栏', 'Focus URL bar')}</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <kbd className="font-mono-tabular px-1.5 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-secondary)]">
                      ⌘1-4
                    </kbd>
                    <span>{t('切换工作区', 'Switch views')}</span>
                  </span>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
