'use strict';

const DEFAULT_BRIDGE_PORT = 47821;
const DEFAULT_INCLUDE_COOKIES = true;
const MAX_COOKIES_BYTES = 500 * 1024;
const HEALTH_TIMEOUT_MS = 2500;
const CAPTURE_TIMEOUT_MS = 12000;

const MENU_PREVIEW_ID = 'xcast-send-preview';
const MENU_DIRECT_ID = 'xcast-direct-download';

const PRIORITY_COOKIES = new Set([
  // X / Twitter
  'auth_token',
  'ct0',
  'twid',
  'kdt',
  // YouTube
  'SAPISID',
  '__Secure-3PAPISID',
  '__Secure-1PAPISID',
  'SID',
  'HSID',
  'SSID',
  'LOGIN_INFO',
  // Instagram
  'sessionid',
  'csrftoken',
  'ds_user_id',
  'rur',
  // Facebook
  'c_user',
  'xs',
  'datr',
  'sb',
  'fr',
  // TikTok
  'sid_tt',
  'uid_tt',
  'tt_webid',
  'tt_webid_v2',
  'msToken',
  // Bilibili
  'SESSDATA',
  'bili_jct',
  'DedeUserID',
  'buvid3',
  // Xiaohongshu
  'web_session',
  'a1',
  'webId',
  'gid',
  // Douyin
  'ttwid',
  'sessionid_ss',
  'odin_tt',
  // Twitch
  'auth-token',
  'twilight-user',
]);

let badgeClearTimer = null;

function normalizePort(value) {
  const num = Number.parseInt(String(value ?? ''), 10);
  if (Number.isInteger(num) && num >= 1024 && num <= 65535) {
    return num;
  }
  return DEFAULT_BRIDGE_PORT;
}

function normalizeToken(value) {
  const cleaned = typeof value === 'string' ? value.trim() : '';
  if (/^[a-fA-F0-9]{16,128}$/.test(cleaned)) {
    return cleaned.toLowerCase();
  }
  return cleaned;
}

function buildBridgeUrl(port, pathname) {
  const safePort = normalizePort(port);
  return `http://127.0.0.1:${safePort}${pathname}`;
}

function isSupportedHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

async function getStoredSettings() {
  const stored = await chrome.storage.local.get({
    bridgePort: DEFAULT_BRIDGE_PORT,
    bridgeToken: '',
    includeCookies: DEFAULT_INCLUDE_COOKIES,
  });
  return {
    bridgePort: normalizePort(stored.bridgePort),
    bridgeToken: normalizeToken(stored.bridgeToken),
    includeCookies:
      typeof stored.includeCookies === 'boolean'
        ? stored.includeCookies
        : DEFAULT_INCLUDE_COOKIES,
  };
}

async function saveStoredSettings(partial) {
  const current = await getStoredSettings();
  const next = {
    bridgePort:
      partial && partial.bridgePort !== undefined
        ? normalizePort(partial.bridgePort)
        : current.bridgePort,
    bridgeToken:
      partial && partial.bridgeToken !== undefined
        ? normalizeToken(partial.bridgeToken)
        : current.bridgeToken,
    includeCookies:
      partial && typeof partial.includeCookies === 'boolean'
        ? partial.includeCookies
        : current.includeCookies,
  };
  await chrome.storage.local.set(next);
  return next;
}

function isXDomain(hostname) {
  const h = hostname.toLowerCase();
  return (
    h === 'x.com' ||
    h.endsWith('.x.com') ||
    h === 'twitter.com' ||
    h.endsWith('.twitter.com')
  );
}

function getBaseSiteDomains(hostname) {
  const h = hostname.toLowerCase();
  if (isXDomain(h)) {
    return ['x.com', 'twitter.com'];
  }
  if (h === 'youtube.com' || h.endsWith('.youtube.com') || h === 'youtu.be') {
    return ['youtube.com', 'google.com'];
  }
  if (h === 'instagram.com' || h.endsWith('.instagram.com') || h === 'instagr.am') {
    return ['instagram.com'];
  }
  if (
    h === 'facebook.com' ||
    h.endsWith('.facebook.com') ||
    h === 'fb.watch' ||
    h === 'fb.com' ||
    h.endsWith('.fb.com')
  ) {
    return ['facebook.com'];
  }
  if (h === 'tiktok.com' || h.endsWith('.tiktok.com')) {
    return ['tiktok.com'];
  }
  if (
    h === 'bilibili.com' ||
    h.endsWith('.bilibili.com') ||
    h === 'b23.tv' ||
    h === 'bili2233.cn'
  ) {
    return ['bilibili.com'];
  }
  if (
    h === 'xiaohongshu.com' ||
    h.endsWith('.xiaohongshu.com') ||
    h === 'xhslink.com' ||
    h.endsWith('.xhslink.com')
  ) {
    return ['xiaohongshu.com'];
  }
  if (h === 'douyin.com' || h.endsWith('.douyin.com') || h === 'iesdouyin.com' || h.endsWith('.iesdouyin.com')) {
    return ['douyin.com', 'iesdouyin.com'];
  }
  if (h === 'twitch.tv' || h.endsWith('.twitch.tv')) {
    return ['twitch.tv'];
  }
  return [];
}

function sanitizeCookieField(value) {
  return String(value ?? '').replace(/[\r\n\t]+/g, '');
}

function formatNetscapeCookieLine(cookie) {
  const rawDomain = sanitizeCookieField(cookie.domain);
  if (!rawDomain) {
    return null;
  }
  const isDomainCookie = !cookie.hostOnly;
  const domain = isDomainCookie
    ? rawDomain.startsWith('.')
      ? rawDomain
      : `.${rawDomain}`
    : rawDomain.replace(/^\.+/, '');
  const includeSubdomains = isDomainCookie ? 'TRUE' : 'FALSE';
  const cookiePath = sanitizeCookieField(cookie.path) || '/';
  const secure = cookie.secure ? 'TRUE' : 'FALSE';
  const expiration =
    cookie.session || !Number.isFinite(cookie.expirationDate)
      ? '0'
      : String(Math.max(0, Math.floor(cookie.expirationDate)));
  const name = sanitizeCookieField(cookie.name);
  const value = sanitizeCookieField(cookie.value);
  if (!name) {
    return null;
  }
  return `${domain}\t${includeSubdomains}\t${cookiePath}\t${secure}\t${expiration}\t${name}\t${value}`;
}

async function exportCookiesForUrl(targetUrl) {
  if (!isSupportedHttpUrl(targetUrl)) {
    return { cookiesText: '', cookieCount: 0 };
  }

  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return { cookiesText: '', cookieCount: 0 };
  }

  const queries = [chrome.cookies.getAll({ url: parsed.href })];
  const extraDomains = getBaseSiteDomains(parsed.hostname);
  for (const domain of extraDomains) {
    queries.push(chrome.cookies.getAll({ domain }));
  }

  const settled = await Promise.allSettled(queries);
  const deduped = new Map();

  for (const result of settled) {
    if (result.status !== 'fulfilled' || !Array.isArray(result.value)) {
      continue;
    }
    for (const cookie of result.value) {
      if (!cookie || !cookie.name || !cookie.domain) {
        continue;
      }
      const key = `${cookie.domain}|${cookie.path || '/'}|${cookie.name}|${cookie.storeId || ''}`;
      if (!deduped.has(key)) {
        deduped.set(key, cookie);
      }
    }
  }

  if (deduped.size === 0) {
    return { cookiesText: '', cookieCount: 0 };
  }

  const cookies = Array.from(deduped.values());
  cookies.sort((a, b) => {
    const pa = PRIORITY_COOKIES.has(a.name) ? 0 : 1;
    const pb = PRIORITY_COOKIES.has(b.name) ? 0 : 1;
    return pa - pb;
  });

  const encoder = new TextEncoder();
  const header = '# Netscape HTTP Cookie File\n';
  let totalBytes = encoder.encode(header).length;
  const lines = ['# Netscape HTTP Cookie File'];
  let includedCount = 0;

  for (const cookie of cookies) {
    const line = formatNetscapeCookieLine(cookie);
    if (!line) {
      continue;
    }
    const lineBytes = encoder.encode(`${line}\n`).length;
    if (totalBytes + lineBytes > MAX_COOKIES_BYTES) {
      break;
    }
    lines.push(line);
    totalBytes += lineBytes;
    includedCount += 1;
  }

  if (includedCount === 0) {
    return { cookiesText: '', cookieCount: 0 };
  }

  return {
    cookiesText: `${lines.join('\n')}\n`,
    cookieCount: includedCount,
  };
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      cache: 'no-store',
    });
  } finally {
    clearTimeout(timer);
  }
}

async function checkBridgeHealth(portOverride, tokenOverride) {
  const settings = await getStoredSettings();
  const port =
    portOverride !== undefined
      ? normalizePort(portOverride)
      : settings.bridgePort;
  const token =
    tokenOverride !== undefined
      ? normalizeToken(tokenOverride)
      : settings.bridgeToken;
  const healthUrl = buildBridgeUrl(port, '/health');
  const headers = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  try {
    const response = await fetchWithTimeout(
      healthUrl,
      { method: 'GET', headers },
      HEALTH_TIMEOUT_MS
    );

    if (!response.ok) {
      return {
        connected: false,
        port,
        error: `本地服务返回状态码 ${response.status}`,
      };
    }

    const data = await response.json().catch(() => null);
    if (!data || data.ok !== true || data.app !== 'XCast') {
      return {
        connected: false,
        port,
        error: `端口 ${port} 上的服务不是 XCast`,
      };
    }

    return {
      connected: true,
      port,
      app: data.app,
      version: typeof data.version === 'string' ? data.version : '',
      requiresToken: Boolean(data.requiresToken),
      tokenValid: typeof data.tokenValid === 'boolean' ? data.tokenValid : undefined,
    };
  } catch {
    return {
      connected: false,
      port,
      error: '未检测到运行中的 XCast',
    };
  }
}

async function triggerProtocolFallback(cleanUrl, autoDownload) {
  const protocolUrl = `xcast://capture?url=${encodeURIComponent(cleanUrl)}${
    autoDownload ? '&auto=1' : ''
  }`;
  try {
    await chrome.tabs.create({ url: protocolUrl, active: true });
    return { launched: true, protocolUrl };
  } catch {
    return { launched: false, protocolUrl };
  }
}

async function sendToXCast(options) {
  const cleanUrl = typeof options?.url === 'string' ? options.url.trim() : '';
  if (!isSupportedHttpUrl(cleanUrl)) {
    return {
      ok: false,
      code: 'INVALID_URL',
      error: '当前页面不是受支持的 http/https 链接',
    };
  }

  const settings = await getStoredSettings();
  const port =
    options?.portOverride !== undefined
      ? normalizePort(options.portOverride)
      : settings.bridgePort;
  const token =
    options?.tokenOverride !== undefined
      ? normalizeToken(options.tokenOverride)
      : settings.bridgeToken;
  const includeCookies =
    typeof options?.includeCookies === 'boolean'
      ? options.includeCookies
      : settings.includeCookies;
  const autoDownload = Boolean(options?.autoDownload);
  const pageTitle =
    typeof options?.pageTitle === 'string'
      ? options.pageTitle.trim().slice(0, 300)
      : '';
  const allowProtocolFallback = options?.allowProtocolFallback !== false;

  let cookiesText = '';
  let cookieCount = 0;

  if (includeCookies) {
    try {
      const exported = await exportCookiesForUrl(cleanUrl);
      cookiesText = exported.cookiesText;
      cookieCount = exported.cookieCount;
    } catch {
      cookiesText = '';
      cookieCount = 0;
    }
  }

  const payload = {
    url: cleanUrl,
    autoDownload,
    pageTitle,
    source: 'chrome-extension',
  };
  if (cookiesText) {
    payload.cookiesText = cookiesText;
  }

  const headers = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['X-XCast-Token'] = token;
  }

  const captureUrl = buildBridgeUrl(port, '/api/capture');

  try {
    const response = await fetchWithTimeout(
      captureUrl,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      },
      CAPTURE_TIMEOUT_MS
    );

    const data = await response.json().catch(() => null);

    if (response.status === 401) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        status: 401,
        error: '配对码无效，请从 XCast 设置中复制最新配对码',
      };
    }

    if (!response.ok || !data || data.ok !== true) {
      return {
        ok: false,
        code: 'BRIDGE_ERROR',
        status: response.status,
        error:
          (data && typeof data.error === 'string' && data.error) ||
          `XCast 返回错误 (${response.status})`,
      };
    }

    return {
      ok: true,
      mode: data.mode || (autoDownload ? 'download' : 'preview'),
      taskId: data.taskId || null,
      cookiesAttached: Boolean(cookiesText),
      cookieCount,
      port,
    };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return {
        ok: false,
        code: 'TIMEOUT',
        error: '请求处理较慢，请在 XCast 队列中查看',
      };
    }

    let fallbackLaunched = false;
    let protocolUrl = '';
    if (allowProtocolFallback) {
      const fallback = await triggerProtocolFallback(cleanUrl, autoDownload);
      fallbackLaunched = fallback.launched;
      protocolUrl = fallback.protocolUrl;
    }

    return {
      ok: false,
      code: 'CLIENT_OFFLINE',
      fallbackLaunched,
      protocolUrl,
      error: includeCookies
        ? '未检测到运行中的 XCast，已尝试拉起客户端。启动后请重试以通过本地环回附带站点 Cookie。'
        : '未检测到运行中的 XCast，已尝试通过 xcast:// 拉起客户端。启动后若未响应请重试。',
    };
  }
}

function flashBadge(text, color) {
  try {
    if (badgeClearTimer) {
      clearTimeout(badgeClearTimer);
      badgeClearTimer = null;
    }
    chrome.action.setBadgeText({ text });
    chrome.action.setBadgeBackgroundColor({ color });
    badgeClearTimer = setTimeout(() => {
      chrome.action.setBadgeText({ text: '' });
      badgeClearTimer = null;
    }, 3600);
  } catch {
    // Ignore badge update failures in unsupported contexts.
  }
}

function notifyTabIfAvailable(tabId, status, message) {
  if (typeof tabId !== 'number' || tabId < 0) {
    return;
  }
  try {
    chrome.tabs.sendMessage(
      tabId,
      {
        type: 'XCAST_PAGE_TOAST',
        status,
        message,
      },
      () => {
        void chrome.runtime.lastError;
      }
    );
  } catch {
    // Tab may not have our content script injected.
  }
}

function registerContextMenus() {
  chrome.contextMenus.removeAll(() => {
    void chrome.runtime.lastError;

    chrome.contextMenus.create(
      {
        id: MENU_PREVIEW_ID,
        title: '发送到 XCast 预览下载',
        contexts: ['page', 'link', 'video', 'audio'],
      },
      () => {
        void chrome.runtime.lastError;
      }
    );

    chrome.contextMenus.create(
      {
        id: MENU_DIRECT_ID,
        title: '用 XCast 直接按最高画质下载',
        contexts: ['page', 'link', 'video', 'audio'],
      },
      () => {
        void chrome.runtime.lastError;
      }
    );
  });
}

chrome.runtime.onInstalled.addListener(() => {
  registerContextMenus();
});

chrome.runtime.onStartup.addListener(() => {
  registerContextMenus();
});

function resolveContextMenuTargetUrl(info, tab) {
  if (info && isSupportedHttpUrl(info.linkUrl)) {
    return info.linkUrl.trim();
  }
  if (info && isSupportedHttpUrl(info.pageUrl)) {
    return info.pageUrl.trim();
  }
  if (tab && isSupportedHttpUrl(tab.url)) {
    return tab.url.trim();
  }
  return '';
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (
    info.menuItemId !== MENU_PREVIEW_ID &&
    info.menuItemId !== MENU_DIRECT_ID
  ) {
    return;
  }

  const targetUrl = resolveContextMenuTargetUrl(info, tab);
  const autoDownload = info.menuItemId === MENU_DIRECT_ID;
  const usedLinkUrl = isSupportedHttpUrl(info.linkUrl);
  const pageTitle =
    usedLinkUrl && tab && info.linkUrl.trim() !== tab.url
      ? (info.selectionText || '').trim()
      : (tab && tab.title) || '';

  const result = await sendToXCast({
    url: targetUrl,
    autoDownload,
    pageTitle,
  });

  if (result.ok) {
    flashBadge('OK', '#22C55E');
    const successText =
      result.mode === 'download'
        ? '已交由 XCast 按最高画质开始下载'
        : '已发送至 XCast 预览解析';
    notifyTabIfAvailable(tab && tab.id, 'success', successText);
  } else if (result.code === 'TIMEOUT') {
    flashBadge('...', '#F59E0B');
    notifyTabIfAvailable(tab && tab.id, 'warning', result.error);
  } else if (result.code === 'CLIENT_OFFLINE') {
    flashBadge('!', '#F59E0B');
    notifyTabIfAvailable(tab && tab.id, 'warning', result.error);
  } else {
    flashBadge('ERR', '#F43F5E');
    notifyTabIfAvailable(tab && tab.id, 'error', result.error);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!sender || sender.id !== chrome.runtime.id) {
    return false;
  }
  if (!message || typeof message.type !== 'string') {
    return false;
  }

  if (message.type === 'XCAST_HEALTH') {
    checkBridgeHealth(message.port, message.token)
      .then((res) => sendResponse(res))
      .catch(() =>
        sendResponse({
          connected: false,
          port: normalizePort(message.port),
          error: '连接检测失败',
        })
      );
    return true;
  }

  if (message.type === 'XCAST_GET_SETTINGS') {
    getStoredSettings()
      .then((settings) => sendResponse({ ok: true, settings }))
      .catch(() =>
        sendResponse({
          ok: false,
          error: '读取扩展设置失败',
        })
      );
    return true;
  }

  if (message.type === 'XCAST_SAVE_SETTINGS') {
    saveStoredSettings(message.settings || {})
      .then((settings) => sendResponse({ ok: true, settings }))
      .catch(() =>
        sendResponse({
          ok: false,
          error: '保存扩展设置失败',
        })
      );
    return true;
  }

  if (message.type === 'XCAST_CAPTURE') {
    const resolvedUrl =
      typeof message.url === 'string' && message.url.trim()
        ? message.url.trim()
        : (sender.tab && sender.tab.url) || '';
    const resolvedTitle =
      typeof message.pageTitle === 'string'
        ? message.pageTitle
        : (sender.tab && sender.tab.title) || '';

    sendToXCast({
      url: resolvedUrl,
      autoDownload: Boolean(message.autoDownload),
      includeCookies:
        typeof message.includeCookies === 'boolean'
          ? message.includeCookies
          : undefined,
      pageTitle: resolvedTitle,
      portOverride: message.portOverride,
      tokenOverride: message.tokenOverride,
      allowProtocolFallback: message.allowProtocolFallback,
    })
      .then((result) => sendResponse(result))
      .catch(() =>
        sendResponse({
          ok: false,
          code: 'UNEXPECTED_ERROR',
          error: '发送请求时出现异常，请重试',
        })
      );
    return true;
  }

  return false;
});
