export function formatBytes(bytes?: number | null): string {
  if (bytes === undefined || bytes === null || !Number.isFinite(bytes) || bytes < 0) {
    return '未知大小';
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

export function formatDuration(seconds?: number | null): string {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds) || seconds < 0) {
    return '未知时长';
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

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 B/s';
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatTimestamp(ts?: number | null): string {
  if (ts === undefined || ts === null || !Number.isFinite(ts) || ts <= 0) return '';
  const date = new Date(ts > 1e12 ? ts : ts * 1000);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRelativeTime(ts?: number | null, now = Date.now()): string {
  if (ts === undefined || ts === null || !Number.isFinite(ts) || ts <= 0) return '';
  const ms = ts > 1e12 ? ts : ts * 1000;
  const diffSec = Math.floor((now - ms) / 1000);
  if (diffSec < 10) return '刚刚';
  if (diffSec < 60) return `${diffSec} 秒前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay === 1) return '昨天';
  if (diffDay < 7) return `${diffDay} 天前`;
  return formatTimestamp(ms);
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

export function cleanIpcError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '未知错误');
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '')
    .trim();
}

export interface ExtractedUrlBatch {
  valid: string[];
  duplicates: number;
  ignoredLines: number;
}

export function extractUrlsFromText(text: string): ExtractedUrlBatch {
  const lines = text.split(/\r?\n/);
  const seen = new Set<string>();
  const valid: string[] = [];
  let duplicates = 0;
  let ignoredLines = 0;

  const urlRegex = /https?:\/\/[^\s<>"'`\u3000]+/gi;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const matches = trimmed.match(urlRegex);
    if (!matches || matches.length === 0) {
      ignoredLines += 1;
      continue;
    }
    for (const rawMatch of matches) {
      const cleaned = rawMatch.replace(/[.,;:!?)\]}'"。，；！？】）」》]+$/, '');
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

import { PlatformId } from '../../electron/types';

export function detectPlatformId(url?: string): Exclude<PlatformId, 'all'> {
  if (!url) return 'other';
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === 'x.com' || host.endsWith('.x.com') || host === 'twitter.com' || host.endsWith('.twitter.com') || host === 't.co') {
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
    if (host === 'bilibili.com' || host.endsWith('.bilibili.com') || host === 'b23.tv' || host === 'bili2233.cn') {
      return 'bilibili';
    }
    if (host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com') || host === 'xhslink.com') {
      return 'xiaohongshu';
    }
    if (host === 'douyin.com' || host.endsWith('.douyin.com') || host === 'iesdouyin.com' || host.endsWith('.iesdouyin.com')) {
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
  if (/^https?:\/\/\S+$/i.test(trimmed)) return trimmed;
  const match = trimmed.match(/https?:\/\/[^\s<>"'`\u3000]+/i);
  if (!match) return trimmed;
  return match[0].replace(/[.,;:!?)\]}'"。，；！？】）」》]+$/, '');
}

export function detectPlatformTag(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes('x.com') || host.includes('twitter.com') || host.includes('t.co')) {
      if (/\/i\/broadcasts\//i.test(url)) return 'X 直播';
      if (/\/i\/spaces\//i.test(url)) return 'X Space';
      return 'X';
    }
    if (host.includes('youtube.com') || host.includes('youtu.be')) return 'YouTube';
    if (host.includes('instagram.com') || host.includes('instagr.am')) return 'Instagram';
    if (host.includes('facebook.com') || host.includes('fb.watch') || host.includes('fb.com')) return 'Facebook';
    if (host.includes('tiktok.com')) return 'TikTok';
    if (host.includes('bilibili.com') || host.includes('b23.tv')) return 'Bilibili';
    if (host.includes('xiaohongshu.com') || host.includes('xhslink.com')) return '小红书';
    if (host.includes('douyin.com') || host.includes('iesdouyin.com')) return '抖音';
    if (host.includes('twitch.tv')) return 'Twitch';
    return host.replace(/^www\./, '');
  } catch {
    return '视频链接';
  }
}

export function renderFilenamePreview(template: string): {
  preview: string;
  invalidReason: string | null;
} {
  const trimmed = template.trim();
  if (!trimmed) {
    return { preview: '', invalidReason: '文件名模板不能为空' };
  }
  if (trimmed.includes('\0')) {
    return { preview: '', invalidReason: '模板不能包含非法空字符' };
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('\\') || /^[a-zA-Z]:/.test(trimmed)) {
    return { preview: '', invalidReason: '模板不能使用绝对路径' };
  }
  if (/(^|[\\/])\.\.([\\/]|$)/.test(trimmed) || trimmed.includes('..')) {
    return { preview: '', invalidReason: '模板不能包含上级目录路径 (..)' };
  }
  if (/[<>:"|?*]/.test(trimmed.replace(/%\([^)]+\)[a-zA-Z0-9._-]*/g, ''))) {
    return { preview: '', invalidReason: '包含文件系统不支持的字符 (< > : " | ? *)' };
  }

  const samples: Record<string, string> = {
    title: 'X 直播回放示例标题',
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
    (_m, key: string, fallback?: string) => {
      const cleanKey = key.trim();
      if (samples[cleanKey]) return samples[cleanKey];
      return fallback !== undefined ? fallback : cleanKey;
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

export function maskBridgeToken(token?: string | null): string {
  if (!token) return '尚未生成';
  if (token.length <= 8) return '••••••••';
  return `${token.slice(0, 4)} •••• •••• •••• •••• ${token.slice(-4)}`;
}

export function getBinarySourceBadge(
  source: 'custom' | 'managed' | 'bundled' | 'system' | null | undefined,
  variant: 'onboarding' | 'settings' = 'settings'
): { label: string; className: string } {
  if (source === 'bundled') {
    return {
      label: '内置零依赖',
      className: 'bg-[#38BDF8]/15 border border-[#38BDF8]/35 text-[#38BDF8]',
    };
  }
  if (source === 'managed') {
    return {
      label: variant === 'onboarding' ? '托管版本' : '托管升级',
      className: 'bg-[#10B981]/12 border border-[#10B981]/30 text-[#34D399]',
    };
  }
  if (source === 'custom') {
    return {
      label: '自定义',
      className: 'bg-white/[0.08] border border-white/[0.15] text-[#F4F6FA]',
    };
  }
  if (source === 'system') {
    return {
      label: '系统',
      className: 'bg-white/[0.06] border border-white/[0.1] text-[#CBD5E1]',
    };
  }
  return {
    label: '未检测到',
    className: 'bg-[#F59E0B]/15 border border-[#F59E0B]/30 text-[#FCD34D]',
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
