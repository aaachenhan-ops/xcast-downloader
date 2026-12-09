import { PlatformId } from './types';

export interface PlatformMeta {
  id: Exclude<PlatformId, 'all'>;
  label: string;
  folderName: string;
}

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'igsh',
  'igshid',
  'fbclid',
  'si',
  'spm_id_from',
  'vd_source',
  'from_spmid',
  'share_source',
  'share_medium',
  'share_plat',
  'share_session_id',
  'share_tag',
  'is_from_webapp',
  'sender_device',
  'web_id',
  'appuid',
  'xhsshare',
  'apptime',
  'share_id',
  'previous_page',
]);

const WINDOWS_RESERVED_NAME_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;

const PLATFORM_META_MAP: Record<Exclude<PlatformId, 'all'>, PlatformMeta> = {
  x: { id: 'x', label: 'X / Twitter', folderName: 'X' },
  youtube: { id: 'youtube', label: 'YouTube', folderName: 'YouTube' },
  instagram: { id: 'instagram', label: 'Instagram', folderName: 'Instagram' },
  facebook: { id: 'facebook', label: 'Facebook', folderName: 'Facebook' },
  tiktok: { id: 'tiktok', label: 'TikTok', folderName: 'TikTok' },
  bilibili: { id: 'bilibili', label: 'Bilibili', folderName: 'Bilibili' },
  xiaohongshu: { id: 'xiaohongshu', label: '小红书', folderName: 'Xiaohongshu' },
  douyin: { id: 'douyin', label: '抖音', folderName: 'Douyin' },
  twitch: { id: 'twitch', label: 'Twitch', folderName: 'Twitch' },
  other: { id: 'other', label: '在线视频', folderName: 'Other' },
};

export function getPlatformMeta(id?: PlatformId): PlatformMeta {
  if (!id || id === 'all') {
    return PLATFORM_META_MAP.other;
  }
  return PLATFORM_META_MAP[id] || PLATFORM_META_MAP.other;
}

export function detectPlatform(rawUrl: string): PlatformMeta {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (host === 'x.com' || host.endsWith('.x.com') || host === 'twitter.com' || host.endsWith('.twitter.com') || host === 't.co') {
      return PLATFORM_META_MAP.x;
    }
    if (
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtu.be' ||
      host === 'youtube-nocookie.com' ||
      host.endsWith('.youtube-nocookie.com')
    ) {
      return PLATFORM_META_MAP.youtube;
    }
    if (host === 'instagram.com' || host.endsWith('.instagram.com') || host === 'instagr.am') {
      return PLATFORM_META_MAP.instagram;
    }
    if (
      host === 'facebook.com' ||
      host.endsWith('.facebook.com') ||
      host === 'fb.watch' ||
      host === 'fb.com' ||
      host.endsWith('.fb.com')
    ) {
      return PLATFORM_META_MAP.facebook;
    }
    if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
      return PLATFORM_META_MAP.tiktok;
    }
    if (
      host === 'bilibili.com' ||
      host.endsWith('.bilibili.com') ||
      host === 'b23.tv' ||
      host === 'bili2233.cn'
    ) {
      return PLATFORM_META_MAP.bilibili;
    }
    if (
      host === 'xiaohongshu.com' ||
      host.endsWith('.xiaohongshu.com') ||
      host === 'xhslink.com' ||
      host.endsWith('.xhslink.com')
    ) {
      return PLATFORM_META_MAP.xiaohongshu;
    }
    if (
      host === 'douyin.com' ||
      host.endsWith('.douyin.com') ||
      host === 'iesdouyin.com' ||
      host.endsWith('.iesdouyin.com')
    ) {
      return PLATFORM_META_MAP.douyin;
    }
    if (host === 'twitch.tv' || host.endsWith('.twitch.tv')) {
      return PLATFORM_META_MAP.twitch;
    }
  } catch {
    // ignore malformed URL
  }
  return PLATFORM_META_MAP.other;
}

function stripTrailingUrlPunctuation(rawUrl: string): string {
  let candidate = rawUrl;
  let prev = '';
  while (candidate !== prev) {
    prev = candidate;
    candidate = candidate.replace(/[.,;:!?'"`]+$/, '');
    while (candidate.endsWith(')')) {
      const opens = (candidate.match(/\(/g) || []).length;
      const closes = (candidate.match(/\)/g) || []).length;
      if (closes > opens) {
        candidate = candidate.slice(0, -1);
      } else {
        break;
      }
    }
    while (candidate.endsWith(']')) {
      const opens = (candidate.match(/\[/g) || []).length;
      const closes = (candidate.match(/\]/g) || []).length;
      if (closes > opens) {
        candidate = candidate.slice(0, -1);
      } else {
        break;
      }
    }
    while (candidate.endsWith('}')) {
      const opens = (candidate.match(/\{/g) || []).length;
      const closes = (candidate.match(/\}/g) || []).length;
      if (closes > opens) {
        candidate = candidate.slice(0, -1);
      } else {
        break;
      }
    }
  }
  return candidate;
}

function stripTrackingParamsPreservingEncoding(urlStr: string, platform: Exclude<PlatformId, 'all'>): string {
  const hashIdx = urlStr.indexOf('#');
  const hashPart = hashIdx >= 0 ? urlStr.slice(hashIdx) : '';
  const withoutHash = hashIdx >= 0 ? urlStr.slice(0, hashIdx) : urlStr;
  const queryIdx = withoutHash.indexOf('?');
  if (queryIdx < 0) return urlStr;

  const basePart = withoutHash.slice(0, queryIdx);
  const rawQuery = withoutHash.slice(queryIdx + 1);
  if (!rawQuery) return urlStr;

  const segments = rawQuery.split('&');
  const kept: string[] = [];
  let stripped = false;

  for (const seg of segments) {
    if (!seg) continue;
    const eqIdx = seg.indexOf('=');
    const rawKey = eqIdx >= 0 ? seg.slice(0, eqIdx) : seg;
    const rawVal = eqIdx >= 0 ? seg.slice(eqIdx + 1) : '';
    let decodedKey = rawKey;
    try {
      decodedKey = decodeURIComponent(rawKey);
    } catch {
      // keep raw key
    }
    const lowerKey = decodedKey.toLowerCase();
    if (TRACKING_PARAMS.has(lowerKey)) {
      stripped = true;
      continue;
    }
    if (platform === 'x' && lowerKey === 's' && /^\d+$/.test(rawVal)) {
      stripped = true;
      continue;
    }
    kept.push(seg);
  }

  if (!stripped) return urlStr;
  return kept.length > 0 ? `${basePart}?${kept.join('&')}${hashPart}` : `${basePart}${hashPart}`;
}

export function extractCleanMediaUrl(rawInput: string): string {
  if (typeof rawInput !== 'string') {
    throw new Error('请输入有效的 HTTP/HTTPS 链接。');
  }
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('请输入要解析的视频或直播链接。');
  }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(trimmed)) {
    throw new Error('链接包含非法控制字符，已拒绝执行。');
  }

  // Extract strict ASCII URL substring so CJK/fullwidth share texts (Xiaohongshu/Douyin/Bilibili)
  // and trailing punctuation on bare links are cleanly truncated without corrupting signed tokens.
  const match = trimmed.match(/https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/i);
  if (!match) {
    if (trimmed.startsWith('-')) {
      throw new Error('非法链接格式，不允许以连字符开头。');
    }
    throw new Error('未在文本中识别到有效的 http:// 或 https:// 链接。');
  }

  const candidate = stripTrailingUrlPunctuation(match[0]);
  if (candidate.startsWith('-')) {
    throw new Error('非法链接格式，不允许以连字符开头。');
  }
  if (/[\x00-\x1f\x7f]/.test(candidate)) {
    throw new Error('链接包含非法换行或控制字符，已拒绝执行。');
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('链接格式无效，请输入完整的 http:// 或 https:// 网址。');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`不支持的协议 "${parsed.protocol}"，仅允许 http:// 或 https:// 链接。`);
  }
  if (!parsed.hostname) {
    throw new Error('链接缺少有效域名，请检查后重试。');
  }

  // Strip harmless tracking query parameters without re-encoding signed tokens (e.g. xsec_token)
  const platform = detectPlatform(parsed.href).id;
  return stripTrackingParamsPreservingEncoding(candidate, platform);
}

export function detectPlaylistHint(
  url: string,
  platform: Exclude<PlatformId, 'all'>
): { detected: boolean; reason: string; playlistUrl: string } | undefined {
  try {
    const parsed = new URL(url);
    if (platform === 'youtube') {
      const listId = parsed.searchParams.get('list');
      if (listId && !listId.startsWith('RD') && !listId.startsWith('LL')) {
        return {
          detected: true,
          reason: '检测到 YouTube 播放列表，可展开批量选集下载',
          playlistUrl: `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`,
        };
      }
      if (/\/playlist$/i.test(parsed.pathname) || /\/@[^/]+\/(videos|shorts|streams)\/?$/i.test(parsed.pathname)) {
        return {
          detected: true,
          reason: '检测到 YouTube 合集或频道列表，可展开批量选集',
          playlistUrl: parsed.toString(),
        };
      }
    }

    if (platform === 'bilibili') {
      if (parsed.searchParams.has('p')) {
        // yt-dlp BiliBiliIE only expands multi-part anthologies when ?p= is omitted
        const playlistCopy = new URL(parsed.toString());
        playlistCopy.searchParams.delete('p');
        return {
          detected: true,
          reason: '检测到 Bilibili 分 P 视频，可展开全部选集下载',
          playlistUrl: playlistCopy.toString(),
        };
      }
      if (
        /\/medialist\/play\//i.test(parsed.pathname) ||
        /\/list\//i.test(parsed.pathname) ||
        /\/channel\/(?:collectiondetail|seriesdetail)/i.test(parsed.pathname) ||
        /\/lists\/\d+/i.test(parsed.pathname) ||
        /\/bangumi\/play\/ss\d+/i.test(parsed.pathname) ||
        /\/favlist/i.test(parsed.pathname)
      ) {
        return {
          detected: true,
          reason: '检测到 Bilibili 合集或播放列表，可展开批量选集',
          playlistUrl: parsed.toString(),
        };
      }
    }
  } catch {
    // ignore malformed URL
  }
  return undefined;
}

export function getPlatformHint(
  platform: Exclude<PlatformId, 'all'>,
  hasCookie: boolean,
  maxHeight?: number,
  hasCleanTikTok?: boolean
): string | undefined {
  if (platform === 'bilibili') {
    if (!hasCookie && (!maxHeight || maxHeight <= 480)) {
      return '当前未携带 B 站登录凭证，受平台限制仅开放 480p。使用浏览器伴生扩展或导入 Cookie 可直接解锁 1080P60 / 4K 原画。';
    }
    if (!hasCookie) {
      return '提示：携带 Bilibili Cookie（推荐浏览器扩展直传）可解锁大会员高码率、1080P60 与 4K 原画。';
    }
  }
  if (platform === 'instagram' && !hasCookie) {
    return '提示：Instagram 快拍 (Stories) 或部分 Reels 需要登录状态，建议使用浏览器伴生扩展一键带 Cookie 发送。';
  }
  if (platform === 'facebook' && !hasCookie) {
    return '提示：Facebook 私密或群组视频需携带登录 Cookie，可通过浏览器扩展免钥匙串直传。';
  }
  if (platform === 'tiktok' && hasCleanTikTok) {
    return '已自动识别并优先推荐 TikTok 无水印原画流。';
  }
  if (platform === 'youtube' && !hasCookie && maxHeight && maxHeight >= 2160) {
    return '已解析出 4K 原画流；若需跳过片中赞助广告，可在下方开启 SponsorBlock 自动去广告。';
  }
  if (platform === 'xiaohongshu' && !hasCookie) {
    return '提示：小红书部分高清无水印笔记需携带登录态 Cookie（并请保留链接中的 xsec_token），推荐使用伴生扩展一键发送。';
  }
  if (platform === 'douyin' && !hasCookie) {
    return '提示：抖音网页端风控较严，建议安装伴生扩展在网页点击「发送到 XCast」免钥匙串直传当前 Cookie。';
  }
  if (platform === 'twitch') {
    return '提示：支持 Twitch 实时直播录制、VOD 回放与精彩 Clips，高帧率 1080p60 原画流可直下。';
  }
  return undefined;
}

function sliceCodePointsSafe(str: string, maxUnits: number): string {
  if (str.length <= maxUnits) return str;
  let sliced = str.slice(0, maxUnits);
  const lastCode = sliced.charCodeAt(sliced.length - 1);
  // Avoid cutting in the middle of a UTF-16 surrogate pair (e.g. emojis)
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    sliced = sliced.slice(0, -1);
  }
  return sliced;
}

export function sanitizeSubfolderName(rawName?: string): string | undefined {
  if (typeof rawName !== 'string') return undefined;
  let cleaned = rawName
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  cleaned = sliceCodePointsSafe(cleaned, 64).replace(/[\s.]+$/, '').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return undefined;
  }
  if (WINDOWS_RESERVED_NAME_RE.test(cleaned)) {
    cleaned = `_${cleaned}`;
  }
  return cleaned;
}

export function sanitizeFileStem(rawName: string | undefined, fallback = 'file', maxLen = 80): string {
  if (typeof rawName !== 'string') return fallback;
  let cleaned = rawName
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  cleaned = sliceCodePointsSafe(cleaned, maxLen).replace(/[\s.]+$/, '').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return fallback;
  }
  if (WINDOWS_RESERVED_NAME_RE.test(cleaned)) {
    cleaned = `_${cleaned}`;
  }
  return cleaned;
}

export function parseClipTimeToSeconds(raw: string): number {
  const parts = raw.split(':').map((n) => Number.parseInt(n, 10));
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return 0;
}

export function assertValidClipTime(raw?: string): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!/^\d{1,2}:\d{2}(?::\d{2})?$/.test(trimmed)) {
    throw new Error('裁剪时间格式无效，请使用 MM:SS 或 HH:MM:SS（例如 01:30 或 00:01:30）。');
  }
  const parts = trimmed.split(':').map((n) => Number.parseInt(n, 10));
  if (parts.length === 2) {
    if (parts[1] >= 60) throw new Error('裁剪时间的秒数不能大于 59。');
  } else if (parts.length === 3) {
    if (parts[1] >= 60 || parts[2] >= 60) {
      throw new Error('裁剪时间的分钟和秒数不能大于 59。');
    }
  }
  return trimmed;
}
