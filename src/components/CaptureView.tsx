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

const PLATFORM_OPTIONS: PlatformOption[] = [
  {
    id: 'all',
    label: '全部支持',
    placeholder: '粘贴 X / YouTube / Instagram / Facebook / TikTok / Bilibili 链接或分享文案 (⌘L)',
    examples: ['x.com/...', 'youtube.com/watch?v=...', 'instagram.com/reel/...', 'tiktok.com/@.../video/...', 'bilibili.com/video/BV...'],
    tip: '自动识别平台与播放列表，支持手机 App 分享文案直接粘贴与追踪参数清洗',
  },
  {
    id: 'x',
    label: 'X / Twitter',
    placeholder: '粘贴 x.com 直播 (broadcasts)、推文视频 (status) 或 Spaces 音频链接',
    examples: ['x.com/i/broadcasts/...', 'x.com/.../status/...', 'x.com/i/spaces/...'],
    tip: '支持 1080p 原画流、Spaces 音频与直播实时追录；遇受限推文可切换浏览器凭证',
  },
  {
    id: 'youtube',
    label: 'YouTube',
    placeholder: '粘贴 youtube.com/watch?v=...、youtu.be/...、Shorts 或播放列表链接',
    examples: ['youtube.com/watch?v=...', 'youtu.be/...', 'youtube.com/shorts/...', 'youtube.com/playlist?list=...'],
    tip: '支持 4K/2K/60fps 画质、合集选集批量下载、章节标签与 SponsorBlock 自动跳过广告',
  },
  {
    id: 'instagram',
    label: 'Instagram',
    placeholder: '粘贴 instagram.com/reel/...、/p/... 帖子视频或 /stories/... 链接',
    examples: ['instagram.com/reel/...', 'instagram.com/p/...', 'instagram.com/stories/...'],
    tip: 'Reels 与多图视频自动提取最高画质 MP4；私密帖或 Stories 建议开启扩展/浏览器 Cookie',
  },
  {
    id: 'facebook',
    label: 'Facebook',
    placeholder: '粘贴 facebook.com/watch?v=...、/reel/... 或 fb.watch/... 链接',
    examples: ['facebook.com/watch?v=...', 'facebook.com/reel/...', 'fb.watch/...'],
    tip: '支持公开视频、Reels 与高清源流探测；若遇登录墙请配合浏览器 Cookie 使用',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    placeholder: '粘贴 tiktok.com/@user/video/... 或分享短链 (支持直接粘贴口令文本)',
    examples: ['tiktok.com/@.../video/...', 'vm.tiktok.com/...'],
    tip: '自动优先抓取无水印原始高清视频流，并自动剔除分享追踪参数',
  },
  {
    id: 'bilibili',
    label: 'Bilibili',
    placeholder: '粘贴 bilibili.com/video/BV...、b23.tv/... 短链或分 P 合集分享文案',
    examples: ['bilibili.com/video/BV...', 'b23.tv/...', 'bilibili.com/video/BV...?p=1'],
    tip: '支持多 P 选集拆包、高清封面提取与 XML 弹幕/字幕下载；大会员清晰度需登录态 Cookie',
  },
  {
    id: 'xiaohongshu',
    label: '小红书',
    placeholder: '粘贴 xiaohongshu.com/explore/... 或手机端 xhslink.com 分享口令文案',
    examples: ['xiaohongshu.com/explore/...', 'xhslink.com/...'],
    tip: '自动保留关键 xsec_token 并去除追踪参数；高清无水印笔记建议通过扩展直传 Cookie',
  },
  {
    id: 'douyin',
    label: '抖音',
    placeholder: '粘贴 douyin.com/video/... 或 v.douyin.com 分享口令文本',
    examples: ['douyin.com/video/...', 'v.douyin.com/...'],
    tip: '支持直接粘贴手机 App 分享整段文案；网页端风控严格时建议使用伴生扩展直传登录态',
  },
  {
    id: 'twitch',
    label: 'Twitch',
    placeholder: '粘贴 twitch.tv/videos/... 回放、clips.twitch.tv/... 或直播间链接',
    examples: ['twitch.tv/videos/...', 'clips.twitch.tv/...', 'twitch.tv/<channel>'],
    tip: '支持 1080p60 原画 VOD 回放、Clips 精彩剪辑与正在进行的直播实时录制',
  },
];

const AUDIO_FORMAT_OPTIONS: Array<{ id: AudioFormat; label: string; desc: string }> = [
  { id: 'm4a', label: 'M4A', desc: '原生 AAC' },
  { id: 'mp3', label: 'MP3', desc: '通用兼容' },
  { id: 'flac', label: 'FLAC', desc: '无损压缩' },
  { id: 'wav', label: 'WAV', desc: '无损母带' },
];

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
  const parts = expr.split(/[,，\s]+/).map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*[-~到至]\s*(\d+)$/);
    if (rangeMatch) {
      const start = Math.max(1, Number(rangeMatch[1]));
      const end = Math.min(maxIndex, Number(rangeMatch[2]));
      for (let i = Math.min(start, end); i <= Math.max(start, end); i += 1) {
        result.add(i);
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
  return /[?&]list=|\/playlist\b|\/sets\b|\/collections\b|\/favlist\b|[?&]p=\d+/i.test(url);
}

const QUALITY_PRESETS: Array<{ id: QualityPreset; label: string }> = [
  { id: 'best', label: '最高画质' },
  { id: '1080p', label: '1080p 上限' },
  { id: '720p', label: '720p 上限' },
  { id: 'audio', label: '仅音频' },
];

export const CaptureView: React.FC<CaptureViewProps> = ({
  settings,
  env,
  tasks,
  urlInputRef,
  externalRequest,
  primaryActionRef,
  onSaveSettings,
  onStartDownload,
  onOpenQueue,
  onOpenSettings,
  onToast,
}) => {
  const { isEn, t } = useI18n();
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

  // Playlist / Multi-part drawer state
  const [playlistLoading, setPlaylistLoading] = useState(false);
  const [playlistInfo, setPlaylistInfo] = useState<PlaylistInfo | null>(null);
  const [playlistError, setPlaylistError] = useState<string | null>(null);
  const [selectedEntryUrls, setSelectedEntryUrls] = useState<string[]>([]);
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

  const parseSeqRef = useRef(0);
  const lastHandledRequestIdRef = useRef<number>(0);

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
    if (!urlInput.trim()) return null;
    const p = detectPlatformId(urlInput);
    return p === 'other' ? null : p;
  }, [urlInput]);

  const activePlatformOption = useMemo(() => {
    const key = detectedInputPlatform || selectedPlatform;
    return PLATFORM_OPTIONS.find((p) => p.id === key) || PLATFORM_OPTIONS[0];
  }, [detectedInputPlatform, selectedPlatform]);

  const effectiveOutputDir = userPickedOutputDir ?? settings.downloadDir;

  const batchExtracted = useMemo(() => extractUrlsFromText(batchText), [batchText]);

  const duplicateStatus = useMemo(() => {
    if (!mediaInfo) return null;
    const target = normalizeCompareUrl(mediaInfo.webpageUrl || mediaInfo.url);
    const active = tasks.find(
      (t) =>
        normalizeCompareUrl(t.url) === target &&
        (t.status === 'queued' ||
          t.status === 'downloading' ||
          t.status === 'recording' ||
          t.status === 'finalizing' ||
          t.status === 'paused')
    );
    if (active) {
      return { kind: 'active' as const, task: active };
    }
    const completed = tasks.find(
      (t) => normalizeCompareUrl(t.url) === target && t.status === 'completed'
    );
    if (completed) {
      return { kind: 'completed' as const, task: completed };
    }
    return null;
  }, [mediaInfo, tasks]);

  const handleClearEphemeralCookie = useCallback(() => {
    setEphemeralCookieFile(null);
    onToast({ tone: 'info', title: '已清除浏览器扩展临时 Cookie' });
  }, [onToast]);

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
      let formatLabel = info.isAudioOnlySource ? '最佳音质' : '自动最高画质';
      let audioOnly = Boolean(info.isAudioOnlySource);
      let hasVideoAndAudio = false;
      let estimatedSize: number | undefined;

      if (choice.kind === 'audio') {
        formatId = 'bestaudio';
        formatLabel = `仅音频 (${targetAudioFmt.toUpperCase()})`;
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
        title: info.isLive ? '直播录制已启动' : '已加入下载队列',
        description: info.title,
        actionLabel: '查看队列',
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
        setParseError('请先输入或粘贴视频、直播或推文链接');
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

      setParsing(true);
      setParseError(null);
      setMediaInfo(null);
      setThumbFailed(false);
      setPlaylistInfo(null);
      setPlaylistError(null);
      setSelectedEntryUrls([]);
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

        const defaultChoice: FormatChoice =
          result.formats.length > 0
            ? { kind: 'format', format: result.formats[0] }
            : result.isAudioOnlySource
              ? { kind: 'audio' }
              : { kind: 'auto' };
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
              title: '自动入队失败',
              description: cleanIpcError(enqueueErr),
            });
          } finally {
            setSubmitting(false);
          }
        }
      } catch (err: unknown) {
        if (parseSeqRef.current !== seq) return;
        const cleanMsg = cleanIpcError(err);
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
      onToast,
      resetProOverridesFromSettings,
      settings.liveFromStart,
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
      if (!target || playlistLoading) return;

      setPlaylistLoading(true);
      setPlaylistError(null);
      try {
        const info = await window.xcast.parsePlaylist(
          target,
          ephemeralCookieFile ? { ephemeralCookieFile } : undefined
        );
        setPlaylistInfo(info);
        setSelectedEntryUrls(info.entries.map((entry) => entry.url));
        setPlaylistRangeInput(`1-${Math.min(info.entries.length, 10)}`);
      } catch (err: unknown) {
        const msg = cleanIpcError(err);
        setPlaylistError(msg);
        onToast({
          tone: 'error',
          title: '解析合集列表失败',
          description: msg,
        });
      } finally {
        setPlaylistLoading(false);
      }
    },
    [ephemeralCookieFile, mediaInfo, onToast, playlistLoading, urlInput]
  );

  const handleTogglePlaylistEntry = (entryUrl: string) => {
    setSelectedEntryUrls((prev) =>
      prev.includes(entryUrl) ? prev.filter((u) => u !== entryUrl) : [...prev, entryUrl]
    );
  };

  const handleApplyPlaylistRange = () => {
    if (!playlistInfo) return;
    const indices = parseSelectionRange(playlistRangeInput, playlistInfo.entries.length);
    if (indices.size === 0) {
      onToast({
        tone: 'info',
        title: '范围格式无效',
        description: `请输入如 1-5 或 1,3,5 (总计 ${playlistInfo.entries.length} 集)`,
      });
      return;
    }
    setSelectedEntryUrls(
      playlistInfo.entries.filter((entry) => indices.has(entry.index)).map((entry) => entry.url)
    );
  };

  const handleExtractTranscript = async () => {
    if (!mediaInfo || transcriptLoading) return;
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
      setTranscriptResult(res);
      onToast({
        tone: 'success',
        title: t('已提取 AI 字幕文稿', 'AI Transcript extracted'),
        description: isEn
          ? `${res.cueCount} segments (${res.charCount} chars, lang: ${res.language})`
          : `共 ${res.cueCount} 条字幕，${res.charCount} 字（语言: ${res.language}）`,
      });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('提取字幕文稿失败', 'Transcript extraction failed'),
        description: cleanIpcError(err),
      });
    } finally {
      setTranscriptLoading(false);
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
    if (!mediaInfo || transcriptSaving) return;
    setTranscriptSaving(true);
    try {
      const res = await window.xcast.extractTranscript({
        url: mediaInfo.webpageUrl || mediaInfo.url,
        title: mediaInfo.title,
        uploader: mediaInfo.uploader,
        platform: mediaInfo.platform,
        subLangs: settings.subLangs,
        saveToDir: effectiveOutputDir,
        saveFormat: transcriptFormat,
        ephemeralCookieFile: ephemeralCookieFile || undefined,
      });
      setTranscriptResult(res);
      onToast({
        tone: 'success',
        title: t('文稿已保存至本地目录', 'Transcript saved to disk'),
        description: res.savedPath,
        actionLabel: res.savedPath ? t('在访达中显示', 'Reveal File') : undefined,
        onAction: res.savedPath ? () => void window.xcast.revealInFinder(res.savedPath!) : undefined,
      });
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: t('保存文稿失败', 'Failed to save transcript'),
        description: cleanIpcError(err),
      });
    } finally {
      setTranscriptSaving(false);
    }
  };

  const handleEnqueuePlaylist = async () => {
    if (!playlistInfo || selectedEntryUrls.length === 0 || playlistSubmitting) return;
    setPlaylistSubmitting(true);
    try {
      const res = await window.xcast.enqueueBatch({
        urls: selectedEntryUrls,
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
          title: `合集已入队 ${res.queued} 项`,
          description: res.failed > 0 ? `另有 ${res.failed} 项失败或重复` : playlistInfo.title,
          actionLabel: '查看队列',
          onAction: onOpenQueue,
        });
      } else {
        onToast({
          tone: 'error',
          title: '合集批量入队失败',
          description: res.results[0]?.error || '请检查登录态或网络代理设置',
        });
      }
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: '合集批量入队异常',
        description: cleanIpcError(err),
      });
    } finally {
      setPlaylistSubmitting(false);
    }
  };

  const handleCancelParse = useCallback(async () => {
    parseSeqRef.current += 1;
    setParsing(false);
    try {
      await window.xcast.cancelParse();
      onToast({ tone: 'info', title: '已取消当前解析' });
    } catch {
      // Ignore cancel error if process already exited
    }
  }, [onToast]);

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
      void handleParse(cleaned, Boolean(externalRequest.autoStart), nextCookieFile);
    } else if (externalRequest.mode === 'batch' && externalRequest.urls && externalRequest.urls.length > 0) {
      setMode('batch');
      setEphemeralCookieFile(null);
      setLastBatchResult(null);
      setBatchText((prev) => {
        const joined = externalRequest.urls!.join('\n');
        return prev.trim() ? `${prev.trim()}\n${joined}` : joined;
      });
    }
  }, [externalRequest, handleParse]);

  const handlePasteClipboard = async () => {
    try {
      const text = (await window.xcast.readClipboard()).trim();
      if (!text) {
        onToast({ tone: 'info', title: '剪贴板为空', description: '请先复制视频或直播链接' });
        return;
      }

      const extracted = extractUrlsFromText(text);
      if (extracted.valid.length >= 2) {
        setMode('batch');
        setEphemeralCookieFile(null);
        setLastBatchResult(null);
        setBatchText(extracted.valid.join('\n'));
        onToast({
          tone: 'info',
          title: `检测到 ${extracted.valid.length} 条链接`,
          description: '已自动切换至批量导入模式',
        });
        return;
      }

      const rawSingle = extracted.valid[0] || text;
      const singleUrl = extractCleanUrlFromShareText(rawSingle);
      const changed = normalizeCompareUrl(singleUrl) !== normalizeCompareUrl(urlInput);
      if (changed) {
        setEphemeralCookieFile(null);
      }
      setUrlInput(singleUrl);
      if (/^https?:\/\//i.test(singleUrl)) {
        void handleParse(singleUrl, false, changed ? null : undefined);
      }
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '读取剪贴板失败', description: cleanIpcError(err) });
    }
  };

  const handleSingleInputPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!text) return;
    const extracted = extractUrlsFromText(text);
    if (extracted.valid.length >= 2) {
      e.preventDefault();
      setMode('batch');
      setEphemeralCookieFile(null);
      setLastBatchResult(null);
      setBatchText((prev) =>
        prev.trim() ? `${prev.trim()}\n${extracted.valid.join('\n')}` : extracted.valid.join('\n')
      );
      onToast({
        tone: 'info',
        title: `已识别 ${extracted.valid.length} 条链接`,
        description: '已自动切换至批量导入模式',
      });
      return;
    }

    const cleaned = extractCleanUrlFromShareText(extracted.valid[0] || text);
    if (cleaned !== text && /^https?:\/\//i.test(cleaned)) {
      e.preventDefault();
      if (normalizeCompareUrl(cleaned) !== normalizeCompareUrl(urlInput)) {
        setEphemeralCookieFile(null);
      }
      setUrlInput(cleaned);
    } else if (
      extracted.valid.length === 1 &&
      normalizeCompareUrl(extracted.valid[0]) !== normalizeCompareUrl(urlInput)
    ) {
      setEphemeralCookieFile(null);
    }
  };

  const handlePickOutputDir = async () => {
    const dir = await window.xcast.pickDirectory();
    if (dir) {
      setUserPickedOutputDir(dir);
    }
  };

  const handleQuickCookieChange = async (cookieMode: CookieMode, browser?: string) => {
    try {
      if (cookieMode === 'file' && !settings.cookieFilePath) {
        const picked = await window.xcast.pickCookieFile();
        if (!picked) return;
        await onSaveSettings({ cookieMode: 'file', cookieFilePath: picked });
        onToast({ tone: 'success', title: '已切换为 cookies.txt 凭证' });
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
            ? '已切换为无需登录模式'
            : cookieMode === 'file'
              ? '已切换为 cookies.txt 凭证'
              : `已切换为 ${browserLabel(browser || settings.cookieBrowser)} Cookie`,
      });
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '更新凭证失败', description: cleanIpcError(err) });
    }
  };

  const handleEnqueue = useCallback(async () => {
    if (!mediaInfo || submitting) return;
    setSubmitting(true);
    try {
      await enqueueParsedMedia(mediaInfo, selectedChoice, liveFromStart);
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: '创建任务失败',
        description: cleanIpcError(err),
      });
    } finally {
      setSubmitting(false);
    }
  }, [enqueueParsedMedia, liveFromStart, mediaInfo, onToast, selectedChoice, submitting]);

  const handleImportTxtFile = async () => {
    try {
      const file = await window.xcast.pickTextFile();
      if (!file) return;
      const extracted = extractUrlsFromText(file.content);
      if (extracted.valid.length === 0) {
        onToast({
          tone: 'warning',
          title: `文件 ${file.name} 中未检测到有效链接`,
          description: '请确认文件包含 http:// 或 https:// 网址',
        });
        return;
      }
      setLastBatchResult(null);
      setBatchText((prev) =>
        prev.trim() ? `${prev.trim()}\n${file.content.trim()}` : file.content.trim()
      );
      onToast({
        tone: 'success',
        title: `已导入 ${file.name}`,
        description: `提取到 ${extracted.valid.length} 条有效链接`,
      });
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '导入文件失败', description: cleanIpcError(err) });
    }
  };

  const handleAppendClipboardToBatch = async () => {
    try {
      const text = (await window.xcast.readClipboard()).trim();
      if (!text) {
        onToast({ tone: 'info', title: '剪贴板为空' });
        return;
      }
      setLastBatchResult(null);
      setBatchText((prev) => (prev.trim() ? `${prev.trim()}\n${text}` : text));
    } catch (err: unknown) {
      onToast({ tone: 'error', title: '读取剪贴板失败', description: cleanIpcError(err) });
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

    try {
      const result = await window.xcast.enqueueBatch({
        urls: batchExtracted.valid,
        qualityPreset: batchPreset,
        liveFromStart: batchLiveFromStart,
        outputDir: effectiveOutputDir,
      });

      setLastBatchResult(result);

      if (result.queued > 0 && result.failed === 0) {
        setBatchText('');
        onToast({
          tone: 'success',
          title: `批量入队完成 (${result.queued} 项)`,
          description: '所有链接已进入下载队列',
          actionLabel: '查看队列',
          onAction: onOpenQueue,
        });
      } else if (result.queued > 0 && result.failed > 0) {
        const failedUrls = result.results.filter((r) => !r.ok).map((r) => r.url);
        setBatchText(failedUrls.join('\n'));
        onToast({
          tone: 'warning',
          title: `已入队 ${result.queued} 项，失败 ${result.failed} 项`,
          description: '失败链接已保留在输入框中以便排查或重试',
          actionLabel: '查看队列',
          onAction: onOpenQueue,
        });
      } else {
        onToast({
          tone: 'error',
          title: '批量入队全部失败',
          description: result.results[0]?.error || '请检查链接有效性、Cookie 或代理配置',
        });
      }
    } catch (err: unknown) {
      onToast({
        tone: 'error',
        title: '批量入队异常',
        description: cleanIpcError(err),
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
    onOpenQueue,
    onToast,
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

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Fixed 88px draggable window header bar with native macOS Segmented Control */}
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

        {/* Center native macOS Segmented Control */}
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
          <span className="text-[11.5px] text-[var(--text-muted)] whitespace-nowrap">凭证:</span>
          <select
            aria-label="快速切换 Cookie 来源"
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
            <option value="none" className="bg-[var(--bg-surface)]">无需登录</option>
            {availableBrowsers.map((b) => (
              <option key={b} value={`browser:${b}`} className="bg-[var(--bg-surface)]">
                {browserLabel(b)}
              </option>
            ))}
            <option value="file" className="bg-[var(--bg-surface)]">
              {settings.cookieFilePath ? 'cookies.txt (已导入)' : '导入 cookies.txt'}
            </option>
          </select>
        </div>
      </header>

      {/* Main content scroll area */}
      <div className="flex-1 overflow-y-auto scrollbar-stable px-7 py-6 space-y-5">
        {/* Elevated Apple floating input card */}
        <div className="mac-card p-5 space-y-4">
          {mode === 'single' ? (
            <>
              {/* 6-platform full-pill quick selector + drag hint */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {PLATFORM_OPTIONS.map((opt) => {
                    const effectiveKey = detectedInputPlatform || selectedPlatform;
                    const active = effectiveKey === opt.id;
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
                        {detectedInputPlatform === opt.id && (
                          <span className="w-1.5 h-1.5 rounded-full bg-white" />
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="hidden xl:flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] shrink-0">
                  <span>支持拖拽 .txt</span>
                  <span className="text-[var(--border-strong)]">·</span>
                  <span>
                    <kbd className="font-mono-tabular px-1.5 py-0.5 rounded-full bg-[var(--bg-control)] text-[var(--text-secondary)]">⌘V</kbd> 全局粘贴
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <div className="relative flex-1 min-w-0">
                  <input
                    ref={urlInputRef}
                    type="text"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    onPaste={handleSingleInputPaste}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
                        void handleParse();
                      }
                    }}
                    placeholder={activePlatformOption.placeholder}
                    className="w-full h-11 bg-[var(--bg-subtle)] border border-[var(--border-default)] focus:border-[var(--accent)] focus:bg-[var(--bg-surface)] rounded-full pl-4 pr-22 text-[13.5px] text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none transition-all select-text"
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
                      已附带浏览器扩展临时 Cookie（免钥匙串弹窗）
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleClearEphemeralCookie}
                    className="px-2 py-0.5 rounded-md bg-[var(--accent-soft)] hover:bg-[var(--accent-soft-strong)] text-[var(--text-primary)] hover:text-[var(--text-primary)] text-[11.5px] font-medium flex items-center gap-1 transition-colors shrink-0 whitespace-nowrap"
                  >
                    <X size={12} />
                    <span>清除</span>
                  </button>
                </div>
              )}

              <div className="space-y-1.5 text-[11.5px] text-[var(--text-muted)]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span>支持源:</span>
                  {activePlatformOption.examples.map((ex) => (
                    <code key={ex} className="px-1.5 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-secondary)]">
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
                      <span>作为合集/多 P 选集解析</span>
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
                  placeholder={
                    '每行一条链接，或直接粘贴包含多条网址的任意文本，系统将自动提取并去重...\n例如:\nhttps://x.com/i/broadcasts/...\nhttps://x.com/username/status/...'
                  }
                  className="w-full bg-[var(--bg-subtle)] border border-[var(--border-default)] focus:border-[var(--accent)] rounded-lg p-3 text-[12.5px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none transition-colors resize-y min-h-[112px] select-text"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-[12px]">
                    <span className="text-[var(--text-primary)] font-mono-tabular">
                      有效 <strong className="text-[var(--accent)]">{batchExtracted.valid.length}</strong> 条
                    </span>
                    <span className="text-[var(--text-muted)] font-mono-tabular">
                      已去重 {batchExtracted.duplicates} 条
                    </span>
                    {batchExtracted.ignoredLines > 0 && (
                      <span className="text-[var(--text-muted)] font-mono-tabular">
                        忽略无效 {batchExtracted.ignoredLines} 行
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
                      <span>导入 .txt</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleAppendClipboardToBatch()}
                      className="px-2.5 py-1.5 rounded-md bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[12px] text-[var(--text-primary)] flex items-center gap-1.5 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                    >
                      <ClipboardText size={13} />
                      <span>追加剪贴板</span>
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
                        <span>清空</span>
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
                          {detectPlatformTag(url)}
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
                        title="移除此链接"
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
                    <span className="text-[12px] text-[var(--text-muted)]">画质策略:</span>
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                      {QUALITY_PRESETS.map((preset) => {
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
                    <span className="text-[12px] text-[var(--text-secondary)]">直播从开播处追录</span>
                    <Switch
                      checked={batchLiveFromStart}
                      onChange={setBatchLiveFromStart}
                      ariaLabel="批量导入直播从开播处追录"
                      size="sm"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <FolderOpen size={15} className="text-[var(--text-muted)] shrink-0" />
                    <span className="text-[12px] text-[var(--text-muted)] shrink-0">保存至:</span>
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
                      更改目录
                    </button>
                    {userPickedOutputDir && userPickedOutputDir !== settings.downloadDir && (
                      <button
                        type="button"
                        onClick={() => setUserPickedOutputDir(null)}
                        className="text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors shrink-0 whitespace-nowrap"
                      >
                        恢复默认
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
                        ? '正在逐条解析入队...'
                        : `批量加入队列 (${batchExtracted.valid.length} 项)`}
                    </span>
                    {batchExtracted.valid.length > 0 && !batchSubmitting && (
                      <kbd className="text-[10px] px-1 py-0.5 rounded bg-black/10 text-white/85 font-mono-tabular">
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
                    以下 {lastBatchResult.failed} 条链接解析或入队失败:
                  </div>
                  <div className="space-y-1 max-h-28 overflow-y-auto text-[11.5px]">
                    {lastBatchResult.results
                      .filter((r) => !r.ok)
                      .map((item) => (
                        <div key={item.url} className="text-[var(--text-secondary)] font-mono-tabular break-all select-text">
                          <span className="text-[var(--text-muted)]">{item.url}</span>
                          {item.error && <span className="text-[var(--danger-text)]"> ({item.error})</span>}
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
                    <div className="text-[14px] font-semibold text-[var(--text-primary)]">链接解析失败</div>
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
                    重试解析
                  </button>
                  {looksLikePlaylistUrl(urlInput) && (
                    <button
                      type="button"
                      disabled={playlistLoading}
                      onClick={() => void handleLoadPlaylist(extractCleanUrlFromShareText(urlInput))}
                      className="px-3.5 py-1.5 rounded-lg bg-[var(--accent-soft)] hover:bg-[var(--accent-soft-strong)] border border-[var(--accent-border)] text-[var(--accent)] text-[12.5px] font-medium transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      {playlistLoading ? '正在加载列表...' : '作为合集/列表解析'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="px-3.5 py-1.5 rounded-lg bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] text-[12.5px] font-medium transition-colors whitespace-nowrap"
                  >
                    前往配置 Cookie 或代理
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
                  {/* Top info split unified to md:flex-row + md:w-[240px] lg:w-[280px] */}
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
                              {mediaInfo.isAudioOnlySource ? '纯音频流' : '无预览封面'}
                            </span>
                          </div>
                        )}

                        {/* Status overlay badge */}
                        <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                          {mediaInfo.isLive ? (
                            <span className="px-2.5 py-0.5 rounded-full bg-[var(--live)] text-white text-[11px] font-semibold flex items-center gap-1.5 shadow">
                              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                              正在直播
                            </span>
                          ) : mediaInfo.isAudioOnlySource ? (
                            <span className="px-2.5 py-0.5 rounded-full bg-black/70 border border-white/20 text-white text-[11px] font-medium backdrop-blur-md">
                              纯音频源
                            </span>
                          ) : mediaInfo.wasLive ? (
                            <span className="px-2.5 py-0.5 rounded-full bg-black/70 border border-white/20 text-white text-[11px] font-medium backdrop-blur-md">
                              直播回放
                            </span>
                          ) : (
                            <span className="px-2.5 py-0.5 rounded-full bg-black/70 border border-white/20 text-white text-[11px] font-medium backdrop-blur-md">
                              在线视频
                            </span>
                          )}
                        </div>

                        {/* Duration badge */}
                        {mediaInfo.duration !== undefined && mediaInfo.duration > 0 && !mediaInfo.isLive && (
                          <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-black/75 text-white font-mono-tabular text-[11.5px] border border-white/20 backdrop-blur-sm">
                            {formatDuration(mediaInfo.duration)}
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
                            <span>{mediaInfo.platformLabel || mediaInfo.extractor}</span>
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
                                @{mediaInfo.uploaderId}
                              </span>
                            )}
                          </span>
                          {mediaInfo.timestamp && (
                            <span className="flex items-center gap-1 text-[var(--text-muted)]">
                              <Clock size={13} />
                              <span>{formatTimestamp(mediaInfo.timestamp)}</span>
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
                            时长:{' '}
                            <strong className="text-[var(--text-primary)] font-mono-tabular">
                              {formatDuration(mediaInfo.duration)}
                            </strong>
                          </span>
                        )}
                        {mediaInfo.segmentCount !== undefined && mediaInfo.segmentCount > 0 && (
                          <span>
                            分片:{' '}
                            <strong className="text-[var(--text-primary)] font-mono-tabular">
                              {mediaInfo.segmentCount}
                            </strong>
                          </span>
                        )}
                        <span>
                          {mediaInfo.isAudioOnlySource ? '可选音轨:' : '可选画质:'}{' '}
                          <strong className="text-[var(--text-primary)] font-mono-tabular">
                            {mediaInfo.formats.length} 档
                          </strong>
                        </span>
                        {mediaInfo.chaptersCount !== undefined && mediaInfo.chaptersCount > 0 && (
                          <span>
                            章节:{' '}
                            <strong className="text-[var(--text-primary)] font-mono-tabular">
                              {mediaInfo.chaptersCount} 段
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
                        <span className="truncate">{mediaInfo.playlistHint.reason}</span>
                      </div>
                      <button
                        type="button"
                        disabled={playlistLoading}
                        onClick={() => void handleLoadPlaylist(mediaInfo.playlistHint?.playlistUrl)}
                        className="px-3 py-1 rounded-md bg-[var(--accent-soft-strong)] hover:bg-[var(--accent-soft-strong)] border border-[var(--accent-border)] text-[var(--text-primary)] text-[11.5px] font-medium flex items-center gap-1.5 transition-colors shrink-0 whitespace-nowrap disabled:opacity-50"
                      >
                        <BookmarksSimple size={13} className="text-[var(--accent)]" />
                        <span>{playlistLoading ? '正在加载选集...' : '展开选集 / 合集批量下载'}</span>
                      </button>
                    </div>
                  )}

                  {/* Ephemeral Cookie badge on preview card */}
                  {ephemeralCookieFile && (
                    <div className="px-5 py-2.5 bg-[var(--accent-soft)] border-b border-[var(--accent-border)] flex items-center justify-between gap-3 text-[12px]">
                      <div className="flex items-center gap-2 min-w-0 text-[var(--accent)]">
                        <ShieldCheck size={15} weight="fill" className="shrink-0" />
                        <span className="font-medium truncate">
                          已附带浏览器扩展临时 Cookie（免钥匙串弹窗）
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleClearEphemeralCookie}
                        className="px-2 py-0.5 rounded-md bg-[var(--accent-soft)] hover:bg-[var(--accent-soft-strong)] text-[var(--text-primary)] hover:text-[var(--text-primary)] text-[11.5px] font-medium flex items-center gap-1 transition-colors shrink-0 whitespace-nowrap"
                      >
                        <X size={12} />
                        <span>清除</span>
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
                            ? '该链接已在当前活动队列中，相同画质将被自动防重拦截。'
                            : '该链接此前已下载完成，你可以选择其他画质或重新下载。'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={onOpenQueue}
                        className="text-[var(--accent)] hover:opacity-80 font-medium flex items-center gap-1 shrink-0 whitespace-nowrap"
                      >
                        <span>前往队列</span>
                        <ArrowRight size={13} />
                      </button>
                    </div>
                  )}

                  {/* Format selection grid */}
                  <div className="p-5 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-[var(--text-primary)]">
                        {mediaInfo.isAudioOnlySource ? '选择音轨与导出格式' : '选择画质或导出格式'}
                      </span>
                      <span className="text-[11.5px] text-[var(--text-muted)]">
                        {selectedChoice.kind === 'audio' || mediaInfo.isAudioOnlySource
                          ? `本次导出为 ${overrideAudioFormat.toUpperCase()}`
                          : `默认封装为高兼容性 ${containerLabel}`}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {mediaInfo.formats.map((fmt) => {
                        const isSelected =
                          selectedChoice.kind === 'format' &&
                          selectedChoice.format.formatId === fmt.formatId;
                        const sizeBytes = fmt.filesize || fmt.estimatedSize;
                        const isAudioFmt = Boolean(fmt.audioOnly || !fmt.hasVideo);
                        const badgeCls =
                          fmt.badge === '无水印'
                            ? 'bg-[var(--success-soft)] border border-[var(--success-border)] text-[var(--success-text)]'
                            : fmt.badge === '有水印'
                              ? 'bg-[var(--warning-soft)] border border-[var(--warning-border)] text-[var(--warning-text)]'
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
                                    className={isSelected ? 'text-[var(--accent)] shrink-0' : 'text-[var(--text-muted)] shrink-0'}
                                  />
                                ) : (
                                  <FilmSlate
                                    size={15}
                                    className={isSelected ? 'text-[var(--accent)] shrink-0' : 'text-[var(--text-muted)] shrink-0'}
                                  />
                                )}
                                <span className="truncate">
                                  {fmt.height ? `${fmt.height}p` : fmt.label || fmt.formatId}
                                </span>
                                {fmt.badge && (
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded font-medium shrink-0 ${badgeCls}`}
                                  >
                                    {fmt.badge}
                                  </span>
                                )}
                                {fmt.isRecommended && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--accent-soft-strong)] text-[var(--accent)] font-medium shrink-0">
                                    推荐
                                  </span>
                                )}
                              </span>
                              {isSelected && <Check size={15} weight="bold" className="text-[var(--accent)] shrink-0" />}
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
                                sizeBytes ? `${fmt.filesize ? '' : '~'}${formatBytes(sizeBytes)}` : null,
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
                                className={selectedChoice.kind === 'auto' ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}
                              />
                              <span>自动最高画质</span>
                            </span>
                            {selectedChoice.kind === 'auto' && (
                              <Check size={15} weight="bold" className="text-[var(--accent)]" />
                            )}
                          </div>
                          <div className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">
                            自动合并最佳视频与音轨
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
                                className={selectedChoice.kind === 'audio' ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}
                              />
                              <span>仅提取音频</span>
                            </span>
                            {selectedChoice.kind === 'audio' && (
                              <Check size={15} weight="bold" className="text-[var(--accent)]" />
                            )}
                          </div>
                          <div className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">
                            导出为 {overrideAudioFormat.toUpperCase()} 音频
                          </div>
                        </button>
                      )}
                    </div>

                    {/* 4-format audio output switcher */}
                    {(selectedChoice.kind === 'audio' || mediaInfo.isAudioOnlySource) && !mediaInfo.isLive && (
                      <div className="p-3 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="text-[12px] text-[var(--text-secondary)] flex items-center gap-1.5">
                          <MusicNote size={14} className="text-[var(--accent)]" />
                          <span>本次音频导出格式:</span>
                        </div>
                        <div className="grid grid-cols-4 gap-1.5">
                          {AUDIO_FORMAT_OPTIONS.map((fmtOpt) => {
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
                            检测到正在进行的直播
                          </div>
                          <div className="text-[12px] text-[var(--text-secondary)]">
                            录制开始后，可在「任务与历史」中随时点击「停止并保存」无损封装为 {containerLabel}
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="text-[12.5px] text-[var(--text-primary)]">尝试从开播处追录</span>
                          <Switch
                            checked={liveFromStart}
                            onChange={setLiveFromStart}
                            ariaLabel="尝试从开播处追录"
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
                          className="text-[12px] font-medium text-[var(--text-primary)] hover:text-[var(--text-primary)] flex items-center gap-1.5 transition-colors"
                        >
                          <SlidersHorizontal size={14} className="text-[var(--accent)]" />
                          <span>专业增强选项</span>
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {showProOptions ? '(点击收起)' : '(区间裁剪 / 去广告 / 兼容编码 / 弹幕封面)'}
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
                              <span>区间裁剪</span>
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
                              <span>跳过广告 (SponsorBlock)</span>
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
                              <span>下载 B 站弹幕</span>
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
                            <div className="flex flex-wrap items-center gap-2 text-[12px]">
                              <span className="text-[var(--text-secondary)] shrink-0 flex items-center gap-1">
                                <Scissors size={13} className="text-[var(--accent)]" />
                                <span>片段时间:</span>
                              </span>
                              <input
                                type="text"
                                value={clipStart}
                                onChange={(e) => setClipStart(e.target.value)}
                                placeholder="起始如 00:15"
                                className="w-28 h-8 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[12px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
                              />
                              <span className="text-[var(--text-muted)]">至</span>
                              <input
                                type="text"
                                value={clipEnd}
                                onChange={(e) => setClipEnd(e.target.value)}
                                placeholder="结束如 01:30"
                                className="w-28 h-8 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[12px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  setClipStart('00:00');
                                  setClipEnd('00:30');
                                }}
                                className="px-2 py-1 rounded bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11px] text-[var(--text-secondary)]"
                              >
                                前 30 秒
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setClipStart('00:00');
                                  setClipEnd('01:00');
                                }}
                                className="px-2 py-1 rounded bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[11px] text-[var(--text-secondary)]"
                              >
                                前 1 分钟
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
                                  清空
                                </button>
                              )}
                            </div>
                          )}

                          {showProOptions && (
                            <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                              <button
                                type="button"
                                onClick={() => setOverridePreferH264((v) => !v)}
                                className={`px-2.5 py-1 rounded-md border transition-colors ${
                                  overridePreferH264
                                    ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                                    : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                Apple / 剪辑优先 H.264: {overridePreferH264 ? '开' : '关'}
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
                                内嵌章节标签: {overrideEmbedChapters ? '开' : '关'}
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
                                <span>抓取字幕: {overrideDownloadSubs ? '开' : '关'}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Bottom action bar (clean, no squeezed notice) */}
                    <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <FolderOpen size={15} className="text-[var(--text-muted)] shrink-0" />
                        <span className="text-[12px] text-[var(--text-muted)] shrink-0">保存至:</span>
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
                          更改目录
                        </button>
                        {userPickedOutputDir && userPickedOutputDir !== settings.downloadDir && (
                          <button
                            type="button"
                            onClick={() => setUserPickedOutputDir(null)}
                            className="text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors shrink-0 whitespace-nowrap"
                          >
                            恢复默认
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleEnqueue()}
                        disabled={submitting}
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
                      {transcriptResult.language} · {transcriptResult.cueCount} {t('段', 'cues')} · {transcriptResult.charCount} {t('字', 'chars')}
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
                <span>正在拉取合集 / 播放列表选集目录...</span>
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
                  aria-label="关闭合集错误提示"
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
                        <span>{playlistInfo.platformLabel} 合集 / 选集</span>
                      </span>
                      <span className="text-[var(--text-muted)] truncate">{playlistInfo.uploader}</span>
                      <span className="text-[var(--text-muted)] font-mono-tabular">
                        共 {playlistInfo.entries.length} 集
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
                      setSelectedEntryUrls([]);
                    }}
                    className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-control-hover)] transition-colors"
                    aria-label="收起合集面板"
                  >
                    <X size={15} />
                  </button>
                </div>

                {/* Selection toolbar */}
                <div className="px-4 py-2.5 bg-[var(--bg-subtle)] border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedEntryUrls(playlistInfo.entries.map((e) => e.url))}
                      className="px-2.5 py-1 rounded bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] transition-colors"
                    >
                      全选
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const selectedSet = new Set(selectedEntryUrls);
                        setSelectedEntryUrls(
                          playlistInfo.entries
                            .filter((e) => !selectedSet.has(e.url))
                            .map((e) => e.url)
                        );
                      }}
                      className="px-2.5 py-1 rounded bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[var(--text-primary)] transition-colors"
                    >
                      反选
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedEntryUrls([])}
                      className="px-2.5 py-1 rounded bg-[var(--bg-control)]/70 hover:bg-[var(--bg-control-hover)] text-[var(--text-muted)] transition-colors"
                    >
                      清空
                    </button>
                    <span className="text-[var(--text-muted)] font-mono-tabular ml-1">
                      已选 <strong className="text-[var(--accent)]">{selectedEntryUrls.length}</strong> /{' '}
                      {playlistInfo.entries.length}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={playlistRangeInput}
                      onChange={(e) => setPlaylistRangeInput(e.target.value)}
                      placeholder="1-10 或 1,3,5"
                      className="w-32 h-7 px-2 rounded bg-[var(--bg-surface)] border border-[var(--border-default)] focus:border-[var(--accent)] text-[11.5px] font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none select-text"
                    />
                    <button
                      type="button"
                      onClick={handleApplyPlaylistRange}
                      className="h-7 px-2.5 rounded bg-[var(--accent-soft)] hover:bg-[var(--accent-soft-strong)] text-[var(--accent)] text-[11.5px] font-medium transition-colors"
                    >
                      选中区间
                    </button>
                  </div>
                </div>

                {/* Entries scroll list */}
                <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-subtle)]">
                  {playlistInfo.entries.map((entry) => {
                    const checked = selectedEntryUrls.includes(entry.url);
                    return (
                      <button
                        key={entry.url}
                        type="button"
                        onClick={() => handleTogglePlaylistEntry(entry.url)}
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
                            {formatDuration(entry.duration)}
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
                      <span className="text-[var(--text-secondary)]">以合集名建子目录</span>
                      <Switch
                        checked={playlistSubfolder}
                        onChange={setPlaylistSubfolder}
                        ariaLabel="以合集名建子目录"
                        size="sm"
                      />
                    </div>
                    <div className="flex items-center gap-1">
                      {QUALITY_PRESETS.map((preset) => (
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
                    disabled={playlistSubmitting || selectedEntryUrls.length === 0}
                    onClick={() => void handleEnqueuePlaylist()}
                    className="h-9 px-4 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)] text-[13px] font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap disabled:opacity-45"
                  >
                    <DownloadSimple size={15} weight="bold" />
                    <span>
                      {playlistSubmitting
                        ? '正在批量入队...'
                        : `批量加入队列 (${selectedEntryUrls.length} 项)`}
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
                  {t('粘贴九大平台链接或分享文案即可开始', 'Paste any link or share text from 9 platforms to start')}
                </div>
                <p className="text-[12.5px] text-[var(--text-muted)] max-w-lg mx-auto leading-relaxed">
                  {t(
                    '支持 X、YouTube、Instagram、Facebook、TikTok、Bilibili、小红书、抖音与 Twitch。内置 4K/无水印原流、合集选集批下、精确区间裁剪、SponsorBlock 去广告与一键提取 AI 字幕文稿。',
                    'Supports X, YouTube, Instagram, Facebook, TikTok, Bilibili, Xiaohongshu, Douyin & Twitch with 4K/watermark-free streams, playlist picker, time-range clip, SponsorBlock & 1-click AI transcript.'
                  )}
                </p>
                <div className="pt-1 flex flex-wrap items-center justify-center gap-3 text-[11.5px] text-[var(--text-muted)]">
                  <span className="flex items-center gap-1.5">
                    <kbd className="font-mono-tabular px-1.5 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-secondary)]">⌘V</kbd>
                    <span>直接解析剪贴板</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <kbd className="font-mono-tabular px-1.5 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-secondary)]">⌘L</kbd>
                    <span>聚焦地址栏</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <kbd className="font-mono-tabular px-1.5 py-0.5 rounded bg-[var(--bg-control)] text-[var(--text-secondary)]">⌘1-4</kbd>
                    <span>切换工作区</span>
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
