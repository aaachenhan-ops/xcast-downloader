import { AppLanguage, PlatformId } from '../../electron/types';

export function formatBytes(bytes?: number | null, lang: AppLanguage = 'zh-CN'): string {
  if (bytes === undefined || bytes === null || !Number.isFinite(bytes) || bytes < 0) {
    return lang === 'en' ? 'Unknown size' : '未知大小';
  }
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatDuration(seconds?: number | null, lang: AppLanguage = 'zh-CN'): string {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds) || seconds < 0) {
    return lang === 'en' ? 'Unknown duration' : '未知时长';
  }
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function parseSpeedToBps(speed?: string | null): number {
  if (!speed) return 0;
  const trimmed = speed.trim();
  const match = trimmed.match(/([\d.]+)\s*(Ki?B|Mi?B|Gi?B|Ti?B|B)\s*\/?\s*s/i);
  if (!match) return 0;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value) || value <= 0) return 0;
  const unit = match[2].toLowerCase();
  const multipliers: Record<string, number> = {
    b: 1,
    kb: 1000,
    kib: 1024,
    mb: 1000 * 1000,
    mib: 1024 * 1024,
    gb: 1000 * 1000 * 1000,
    gib: 1024 * 1024 * 1024,
    tb: 1000 * 1000 * 1000 * 1000,
    tib: 1024 * 1024 * 1024 * 1024,
  };
  return value * (multipliers[unit] || 1);
}

export function formatSpeed(bytesPerSec: number, lang: AppLanguage = 'zh-CN'): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 B/s';
  return `${formatBytes(bytesPerSec, lang)}/s`;
}

export function formatTimestamp(ts?: number | null, lang: AppLanguage = 'zh-CN'): string {
  if (ts === undefined || ts === null || !Number.isFinite(ts) || ts <= 0) return '';
  const date = new Date(ts > 1e12 ? ts : ts * 1000);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(lang === 'en' ? 'en-US' : 'zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRelativeTime(
  ts?: number | null,
  now = Date.now(),
  lang: AppLanguage = 'zh-CN'
): string {
  if (ts === undefined || ts === null || !Number.isFinite(ts) || ts <= 0) return '';
  const ms = ts > 1e12 ? ts : ts * 1000;
  const diffSec = Math.floor((now - ms) / 1000);
  const isEn = lang === 'en';
  if (diffSec < 10) return isEn ? 'Just now' : '刚刚';
  if (diffSec < 60) return isEn ? `${diffSec}s ago` : `${diffSec} 秒前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return isEn ? `${diffMin}m ago` : `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return isEn ? `${diffHour}h ago` : `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay === 1) return isEn ? 'Yesterday' : '昨天';
  if (diffDay < 7) return isEn ? `${diffDay}d ago` : `${diffDay} 天前`;
  return formatTimestamp(ms, lang);
}

export function browserLabel(id: string): string {
  const map: Record<string, string> = {
    chrome: 'Google Chrome',
    edge: 'Microsoft Edge',
    safari: 'Safari',
    brave: 'Brave',
    firefox: 'Firefox',
    vivaldi: 'Vivaldi',
    arc: 'Arc',
    chromium: 'Chromium',
    opera: 'Opera',
  };
  return map[id] || id;
}

export function cleanIpcError(err: unknown, lang: AppLanguage = 'zh-CN'): string {
  const fallback = lang === 'en' ? 'Unknown error' : '未知错误';
  const raw = err instanceof Error ? err.message : String(err ?? fallback);
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '')
    .trim();
}

export interface ExtractedUrlBatch {
  valid: string[];
  duplicates: number;
  ignoredLines: number;
}

const ASCII_URL_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/gi;
const TRAILING_PUNCT_RE = /[.,;:!?)\]}'"。，；！？】）」》]+$/;

export function extractUrlsFromText(text: string): ExtractedUrlBatch {
  const lines = text.split(/\r?\n/);
  const seen = new Set<string>();
  const valid: string[] = [];
  let duplicates = 0;
  let ignoredLines = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const matches = trimmed.match(ASCII_URL_RE);
    if (!matches || matches.length === 0) {
      ignoredLines += 1;
      continue;
    }
    for (const rawMatch of matches) {
      const cleaned = rawMatch.replace(TRAILING_PUNCT_RE, '');
      try {
        const parsed = new URL(cleaned);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          continue;
        }
        const normalized = parsed.toString();
        if (seen.has(normalized)) {
          duplicates += 1;
        } else {
          seen.add(normalized);
          valid.push(normalized);
        }
      } catch {
        ignoredLines += 1;
      }
    }
  }

  return { valid, duplicates, ignoredLines };
}

export function detectPlatformId(url?: string): Exclude<PlatformId, 'all'> {
  if (!url) return 'other';
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (
      host === 'x.com' ||
      host.endsWith('.x.com') ||
      host === 'twitter.com' ||
      host.endsWith('.twitter.com') ||
      host === 't.co'
    ) {
      return 'x';
    }
    if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') {
      return 'youtube';
    }
    if (host === 'instagram.com' || host.endsWith('.instagram.com') || host === 'instagr.am') {
      return 'instagram';
    }
    if (
      host === 'facebook.com' ||
      host.endsWith('.facebook.com') ||
      host === 'fb.watch' ||
      host === 'fb.com' ||
      host.endsWith('.fb.com')
    ) {
      return 'facebook';
    }
    if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
      return 'tiktok';
    }
    if (
      host === 'bilibili.com' ||
      host.endsWith('.bilibili.com') ||
      host === 'b23.tv' ||
      host === 'bili2233.cn'
    ) {
      return 'bilibili';
    }
    if (
      host === 'xiaohongshu.com' ||
      host.endsWith('.xiaohongshu.com') ||
      host === 'xhslink.com' ||
      host.endsWith('.xhslink.com')
    ) {
      return 'xiaohongshu';
    }
    if (
      host === 'douyin.com' ||
      host.endsWith('.douyin.com') ||
      host === 'iesdouyin.com' ||
      host.endsWith('.iesdouyin.com')
    ) {
      return 'douyin';
    }
    if (host === 'twitch.tv' || host.endsWith('.twitch.tv')) {
      return 'twitch';
    }
    return 'other';
  } catch {
    return 'other';
  }
}

export function extractCleanUrlFromShareText(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  const match = trimmed.match(/https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/i);
  if (!match) return trimmed;
  return match[0].replace(TRAILING_PUNCT_RE, '');
}

export function detectPlatformTag(url: string, lang: AppLanguage = 'zh-CN'): string {
  const isEn = lang === 'en';
  try {
    const parsed = new URL(url);
    const id = detectPlatformId(url);
    switch (id) {
      case 'x':
        if (/\/i\/broadcasts\//i.test(url)) return isEn ? 'X Live' : 'X 直播';
        if (/\/i\/spaces\//i.test(url)) return 'X Space';
        return 'X';
      case 'youtube':
        return 'YouTube';
      case 'instagram':
        return 'Instagram';
      case 'facebook':
        return 'Facebook';
      case 'tiktok':
        return 'TikTok';
      case 'bilibili':
        return 'Bilibili';
      case 'xiaohongshu':
        return isEn ? 'Xiaohongshu' : '小红书';
      case 'douyin':
        return isEn ? 'Douyin' : '抖音';
      case 'twitch':
        return 'Twitch';
      default:
        return parsed.hostname.toLowerCase().replace(/^www\./, '') || (isEn ? 'Media URL' : '视频链接');
    }
  } catch {
    return isEn ? 'Media URL' : '视频链接';
  }
}

export function renderFilenamePreview(
  template: string,
  lang: AppLanguage = 'zh-CN'
): {
  preview: string;
  invalidReason: string | null;
} {
  const isEn = lang === 'en';
  const trimmed = template.trim();
  if (!trimmed) {
    return {
      preview: '',
      invalidReason: isEn ? 'Filename template cannot be empty' : '文件名模板不能为空',
    };
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    return {
      preview: '',
      invalidReason: isEn
        ? 'Template cannot contain control or null characters'
        : '模板不能包含非法控制字符或空字节',
    };
  }
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('\\') ||
    trimmed.startsWith('~') ||
    /^[a-zA-Z]:/.test(trimmed)
  ) {
    return {
      preview: '',
      invalidReason: isEn
        ? 'Template cannot use absolute paths, drive letters, or ~ prefix'
        : '模板不能使用绝对路径、盘符或 ~ 主目录前缀',
    };
  }
  if (trimmed.includes('..')) {
    return {
      preview: '',
      invalidReason: isEn
        ? 'Template cannot contain parent directory segments (..)'
        : '模板不能包含上级目录路径 (..)',
    };
  }
  if (trimmed.includes('/') || trimmed.includes('\\')) {
    return {
      preview: '',
      invalidReason: isEn
        ? 'Template cannot contain path separators (/ or \\)'
        : '模板不能包含路径分隔符 (/ 或 \\)',
    };
  }
  const strippedPlaceholders = trimmed.replace(/%\([^)]+\)[a-zA-Z0-9._-]*/g, '');
  if (/[<>:"|?*]/.test(strippedPlaceholders)) {
    return {
      preview: '',
      invalidReason: isEn
        ? 'Contains characters unsupported by file systems (< > : " | ? *)'
        : '包含文件系统不支持的字符 (< > : " | ? *)',
    };
  }

  const samples: Record<string, string> = {
    title: isEn ? 'Sample Live Replay Title' : 'X 直播回放示例标题',
    uploader: 'elonmusk',
    uploader_id: 'elonmusk',
    upload_date: '20261208',
    height: '1080',
    resolution: '1920x1080',
    id: '1RJjpbWqAddKw',
    extractor: 'TwitterBroadcast',
    ext: 'mp4',
  };

  let rendered = trimmed.replace(
    /%\(([^)|>]+)(?:>[^)|]*)?(?:\|([^)]*))?\)[0-9.]*[a-zA-Z]/g,
    (_m, rawKeys: string, fallback?: string) => {
      const candidates = rawKeys
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean);
      for (const candidate of candidates) {
        if (samples[candidate]) return samples[candidate];
      }
      return fallback !== undefined ? fallback : candidates[0] || rawKeys.trim();
    }
  );

  if (!/\.[a-z0-9]{2,5}$/i.test(rendered)) {
    rendered = `${rendered}.mp4`;
  }

  return { preview: rendered, invalidReason: null };
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for restricted Electron contexts
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function maskBridgeToken(token?: string | null, lang: AppLanguage = 'zh-CN'): string {
  if (!token) return lang === 'en' ? 'Not generated' : '尚未生成';
  if (token.length <= 8) return '••••••••';
  return `${token.slice(0, 4)} •••• •••• •••• •••• ${token.slice(-4)}`;
}

export function getBinarySourceBadge(
  source: 'custom' | 'managed' | 'bundled' | 'system' | null | undefined,
  variant: 'onboarding' | 'settings' = 'settings',
  lang: AppLanguage = 'zh-CN'
): { label: string; className: string } {
  const isEn = lang === 'en';
  if (source === 'bundled') {
    return {
      label: isEn ? 'Bundled' : '内置零依赖',
      className: 'bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)]',
    };
  }
  if (source === 'managed') {
    return {
      label: isEn
        ? 'Managed'
        : variant === 'onboarding'
          ? '托管版本'
          : '托管升级',
      className: 'bg-[var(--success-soft)] border border-[var(--success-border)] text-[var(--success-text)]',
    };
  }
  if (source === 'custom') {
    return {
      label: isEn ? 'Custom' : '自定义',
      className: 'bg-[var(--bg-control)] border border-[var(--border-default)] text-[var(--text-primary)]',
    };
  }
  if (source === 'system') {
    return {
      label: isEn ? 'System' : '系统',
      className: 'bg-[var(--bg-control)] border border-[var(--border-subtle)] text-[var(--text-secondary)]',
    };
  }
  return {
    label: isEn ? 'Missing' : '未检测到',
    className: 'bg-[var(--warning-soft)] border border-[var(--warning-border)] text-[var(--warning-text)]',
  };
}

export function sanitizeReleaseNotes(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
