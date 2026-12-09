'use strict';

(() => {
  if (window.__XCAST_CONTENT_INITIALIZED__) {
    return;
  }
  window.__XCAST_CONTENT_INITIALIZED__ = true;

  const HOST_ID = 'xcast-companion-root';

  let hostEl = null;
  let shadowRoot = null;
  let stackEl = null;
  let pillEl = null;
  let actionBtn = null;
  let quickBtn = null;
  let iconWrap = null;
  let labelEl = null;
  let closeBtn = null;
  let toastEl = null;
  let toastTextEl = null;

  let lastHref = '';
  let dismissedRoute = null;
  let isSending = false;
  let sendSeq = 0;
  let resetStateTimer = null;
  let toastTimer = null;
  let toastCleanupTimer = null;

  const TWITCH_RESERVED_PATHS = new Set([
    'directory',
    'following',
    'settings',
    'search',
    'downloads',
    'jobs',
    'p',
    'videos',
    'subscriptions',
    'inventory',
    'wallet',
    'drops',
    'turbo',
    'moderator',
    'login',
    'signup',
    'activity',
    'messages',
    'friends',
    'payments',
    'prime',
    'bits',
    'store',
    'team',
    'teams',
    'u',
    'popout',
    'embed',
    'broadcast',
    'creatorcamp',
    'safety',
    'security',
    'legal',
    'privacy',
  ]);

  const ICONS = {
    broadcast:
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="2.2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.48"/><path d="M7.76 16.24a6 6 0 0 1 0-8.48"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/><path d="M4.93 19.07a10 10 0 0 1 0-14.14"/></svg>',
    bolt:
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
    spinner:
      '<svg class="xc-spin" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>',
    check:
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
    alert:
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12.5"/><circle cx="12" cy="16" r="0.8" fill="currentColor" stroke="none"/></svg>',
    close:
      '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
  };

  function hostMatches(host, domain) {
    return host === domain || host.endsWith(`.${domain}`);
  }

  function matchCapturableKind(urlObj) {
    const host = (urlObj.hostname || '').toLowerCase();
    const pathname = urlObj.pathname || '/';
    const params = new URLSearchParams(urlObj.search || '');

    if (hostMatches(host, 'x.com') || hostMatches(host, 'twitter.com')) {
      if (/^\/i\/broadcasts\/[^/?#]+/i.test(pathname)) return 'broadcast';
      if (/^\/i\/spaces\/[^/?#]+/i.test(pathname)) return 'space';
      if (/^\/(?:[^/]+|i\/web)\/status\/\d+/i.test(pathname)) return 'status';
      return null;
    }

    if (hostMatches(host, 'youtube.com')) {
      if (pathname === '/watch' && Boolean((params.get('v') || '').trim())) return 'youtube-video';
      if (/^\/shorts\/[^/?#]+/i.test(pathname)) return 'youtube-short';
      if (/^\/live\/[^/?#]+/i.test(pathname)) return 'youtube-live';
      if (/^\/@[^/?#]+\/live\/?$/i.test(pathname)) return 'youtube-live';
      if (pathname === '/playlist' && Boolean((params.get('list') || '').trim())) return 'youtube-playlist';
      return null;
    }

    if (hostMatches(host, 'instagram.com')) {
      if (/^\/(?:[^/]+\/)?(reel|reels|p|tv)\/[^/?#]+/i.test(pathname)) return 'instagram';
      if (/^\/stories\/[^/?#]+/i.test(pathname)) return 'instagram';
      return null;
    }

    if (hostMatches(host, 'facebook.com')) {
      if (/^\/watch(?:\/live)?\/?$/i.test(pathname) && Boolean((params.get('v') || '').trim())) {
        return 'facebook';
      }
      if (
        /^\/reel\/[^/?#]+/i.test(pathname) ||
        /^\/share\/[vr]\/[^/?#]+/i.test(pathname) ||
        /\/videos\/\d+/i.test(pathname) ||
        (/^\/story\.php$/i.test(pathname) && Boolean((params.get('story_fbid') || '').trim()))
      ) {
        return 'facebook';
      }
      return null;
    }

    if (hostMatches(host, 'tiktok.com')) {
      if (/\/(video|photo)\/\d+/i.test(pathname)) return 'tiktok';
      if (/^\/@[^/?#]+\/live\/?$/i.test(pathname)) return 'tiktok-live';
      return null;
    }

    if (hostMatches(host, 'bilibili.com')) {
      if (host === 'live.bilibili.com') {
        return /^\/(?:blanc\/)?\d+\/?$/i.test(pathname) ? 'bilibili-live' : null;
      }
      if (/^\/(video|bangumi\/play|medialist\/play|list)\/[^/?#]+/i.test(pathname)) {
        return 'bilibili';
      }
      return null;
    }

    if (hostMatches(host, 'xiaohongshu.com')) {
      if (/^\/(explore|discovery\/item|user\/profile\/[^/]+)\/[^/?#]+/i.test(pathname)) return 'xiaohongshu';
      return null;
    }

    if (hostMatches(host, 'douyin.com')) {
      if (host === 'live.douyin.com') {
        return /^\/\d+\/?$/i.test(pathname) ? 'douyin-live' : null;
      }
      if (/^\/(video|note)\/\d+/i.test(pathname) || Boolean((params.get('modal_id') || '').trim())) {
        return 'douyin';
      }
      return null;
    }

    if (hostMatches(host, 'twitch.tv')) {
      if (host === 'clips.twitch.tv' && /^\/[^/?#]+/i.test(pathname)) return 'twitch-clip';
      if (/^\/videos\/\d+/i.test(pathname) || /^\/[^/]+\/clip\/[^/?#]+/i.test(pathname)) {
        return 'twitch';
      }
      const channelMatch = pathname.match(/^\/([a-zA-Z0-9_]+)\/?$/);
      if (channelMatch && !TWITCH_RESERVED_PATHS.has(channelMatch[1].toLowerCase())) {
        return 'twitch';
      }
      return null;
    }

    return null;
  }

  function getShadowStyles() {
    return `
      :host {
        all: initial;
        position: fixed;
        right: 20px;
        bottom: 20px;
        z-index: 2147483640;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif;
        -webkit-font-smoothing: antialiased;
      }

      .xc-stack {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 8px;
      }

      .xc-toast {
        max-width: 296px;
        padding: 9px 12px;
        border-radius: 10px;
        background: rgba(12, 13, 16, 0.96);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        border: 1px solid rgba(255, 255, 255, 0.12);
        box-shadow: 0 12px 30px rgba(0, 0, 0, 0.5);
        color: #F4F6FA;
        font-size: 12px;
        line-height: 1.45;
        letter-spacing: 0.01em;
        opacity: 0;
        transform: translateY(6px);
        pointer-events: none;
        transition: opacity 180ms ease, transform 180ms ease;
      }

      .xc-toast.xc-visible {
        opacity: 1;
        transform: translateY(0);
        pointer-events: auto;
      }

      .xc-toast[data-tone="success"] {
        border-color: rgba(34, 197, 94, 0.45);
        color: #DCFCE7;
      }

      .xc-toast[data-tone="warning"] {
        border-color: rgba(245, 158, 11, 0.5);
        color: #FEF3C7;
      }

      .xc-toast[data-tone="error"] {
        border-color: rgba(244, 63, 94, 0.5);
        color: #FFE4E6;
      }

      .xc-pill {
        display: inline-flex;
        align-items: center;
        height: 38px;
        border-radius: 999px;
        background: rgba(12, 13, 16, 0.94);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        border: 1px solid rgba(56, 189, 248, 0.44);
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.48), 0 0 0 1px rgba(12, 13, 16, 0.6);
        overflow: hidden;
        transition: border-color 160ms ease, transform 160ms ease, box-shadow 160ms ease;
      }

      .xc-pill:hover {
        border-color: rgba(56, 189, 248, 0.82);
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.56), 0 0 16px rgba(56, 189, 248, 0.14);
      }

      .xc-pill[data-state="success"] {
        border-color: rgba(34, 197, 94, 0.65);
      }

      .xc-pill[data-state="warning"] {
        border-color: rgba(245, 158, 11, 0.65);
      }

      .xc-pill[data-state="error"] {
        border-color: rgba(244, 63, 94, 0.65);
      }

      .xc-action {
        appearance: none;
        border: none;
        background: transparent;
        color: #F4F6FA;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        height: 100%;
        padding: 0 12px 0 14px;
        font-family: inherit;
        font-size: 13px;
        font-weight: 500;
        letter-spacing: 0.01em;
        cursor: pointer;
        white-space: nowrap;
        transition: background-color 140ms ease, color 140ms ease;
      }

      .xc-action:hover:not(:disabled) {
        background: rgba(255, 255, 255, 0.05);
      }

      .xc-action:active:not(:disabled) {
        background: rgba(255, 255, 255, 0.08);
      }

      .xc-action:disabled {
        cursor: wait;
        opacity: 0.9;
      }

      .xc-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: #38BDF8;
        flex-shrink: 0;
      }

      .xc-pill[data-state="success"] .xc-icon {
        color: #4ADE80;
      }

      .xc-pill[data-state="warning"] .xc-icon {
        color: #FBBF24;
      }

      .xc-pill[data-state="error"] .xc-icon {
        color: #FB7185;
      }

      .xc-quick {
        appearance: none;
        border: none;
        background: transparent;
        color: #38BDF8;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        height: 100%;
        padding: 0 10px;
        font-family: inherit;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        white-space: nowrap;
        transition: background-color 140ms ease, color 140ms ease;
      }

      .xc-quick:hover:not(:disabled) {
        background: rgba(56, 189, 248, 0.12);
        color: #7DD3FC;
      }

      .xc-quick:disabled {
        cursor: wait;
        opacity: 0.7;
      }

      .xc-divider {
        width: 1px;
        height: 16px;
        background: rgba(255, 255, 255, 0.12);
        flex-shrink: 0;
      }

      .xc-close {
        appearance: none;
        border: none;
        background: transparent;
        color: #A0A8B8;
        width: 30px;
        height: 100%;
        padding: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: background-color 140ms ease, color 140ms ease;
      }

      .xc-close:hover {
        background: rgba(255, 255, 255, 0.07);
        color: #F4F6FA;
      }

      @keyframes xc-rotate {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }

      .xc-spin {
        animation: xc-rotate 0.85s linear infinite;
      }
    `;
  }

  function ensureHostAndToast() {
    if (hostEl && document.contains(hostEl) && stackEl && toastEl && toastTextEl) {
      return;
    }

    const existing = document.getElementById(HOST_ID);
    if (existing) {
      existing.remove();
    }

    hostEl = document.createElement('div');
    hostEl.id = HOST_ID;
    shadowRoot = hostEl.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = getShadowStyles();

    stackEl = document.createElement('div');
    stackEl.className = 'xc-stack';

    toastEl = document.createElement('div');
    toastEl.className = 'xc-toast';
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');
    toastTextEl = document.createElement('span');
    toastEl.appendChild(toastTextEl);

    stackEl.appendChild(toastEl);
    shadowRoot.appendChild(styleEl);
    shadowRoot.appendChild(stackEl);
    (document.documentElement || document.body).appendChild(hostEl);
  }

  function ensureMounted() {
    ensureHostAndToast();
    if (pillEl && stackEl && stackEl.contains(pillEl)) {
      return;
    }

    pillEl = document.createElement('div');
    pillEl.className = 'xc-pill';
    pillEl.dataset.state = 'idle';

    actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'xc-action';
    actionBtn.title = '发送当前页面至 XCast 桌面端';

    iconWrap = document.createElement('span');
    iconWrap.className = 'xc-icon';
    iconWrap.innerHTML = ICONS.broadcast;

    labelEl = document.createElement('span');
    labelEl.textContent = '发送到 XCast';

    actionBtn.appendChild(iconWrap);
    actionBtn.appendChild(labelEl);

    const divider = document.createElement('span');
    divider.className = 'xc-divider';

    quickBtn = document.createElement('button');
    quickBtn.type = 'button';
    quickBtn.className = 'xc-quick';
    quickBtn.title = '直接按最高画质极速加入 XCast 下载队列';
    quickBtn.innerHTML = `${ICONS.bolt}<span>极速下载</span>`;

    const divider2 = document.createElement('span');
    divider2.className = 'xc-divider';

    closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'xc-close';
    closeBtn.title = '在本页面隐藏';
    closeBtn.setAttribute('aria-label', '在本页面隐藏');
    closeBtn.innerHTML = ICONS.close;

    actionBtn.addEventListener('click', (ev) => handleSendClick(ev, false));
    quickBtn.addEventListener('click', (ev) => handleSendClick(ev, true));
    closeBtn.addEventListener('click', handleDismissClick);

    pillEl.appendChild(actionBtn);
    pillEl.appendChild(divider);
    pillEl.appendChild(quickBtn);
    pillEl.appendChild(divider2);
    pillEl.appendChild(closeBtn);

    stackEl.appendChild(pillEl);
  }

  function unmountPill() {
    if (resetStateTimer) {
      clearTimeout(resetStateTimer);
      resetStateTimer = null;
    }
    if (pillEl && pillEl.parentNode) {
      pillEl.parentNode.removeChild(pillEl);
    }
    pillEl = null;
    actionBtn = null;
    quickBtn = null;
    iconWrap = null;
    labelEl = null;
    closeBtn = null;
    isSending = false;

    if (!toastTimer && !toastCleanupTimer) {
      unmountWidget();
    }
  }

  function unmountWidget() {
    if (resetStateTimer) {
      clearTimeout(resetStateTimer);
      resetStateTimer = null;
    }
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (toastCleanupTimer) {
      clearTimeout(toastCleanupTimer);
      toastCleanupTimer = null;
    }
    if (hostEl && hostEl.parentNode) {
      hostEl.parentNode.removeChild(hostEl);
    }
    hostEl = null;
    shadowRoot = null;
    stackEl = null;
    pillEl = null;
    actionBtn = null;
    quickBtn = null;
    iconWrap = null;
    labelEl = null;
    closeBtn = null;
    toastEl = null;
    toastTextEl = null;
    isSending = false;
  }

  function setPillState(state, text) {
    if (!pillEl || !iconWrap || !labelEl || !actionBtn) {
      return;
    }
    pillEl.dataset.state = state;
    labelEl.textContent = text;
    actionBtn.disabled = state === 'sending';
    if (quickBtn) {
      quickBtn.disabled = state === 'sending';
    }

    if (state === 'sending') {
      iconWrap.innerHTML = ICONS.spinner;
    } else if (state === 'success') {
      iconWrap.innerHTML = ICONS.check;
    } else if (state === 'warning' || state === 'error') {
      iconWrap.innerHTML = ICONS.alert;
    } else {
      iconWrap.innerHTML = ICONS.broadcast;
    }
  }

  function showToast(tone, message, durationMs) {
    ensureHostAndToast();
    if (!toastEl || !toastTextEl) {
      return;
    }
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (toastCleanupTimer) {
      clearTimeout(toastCleanupTimer);
      toastCleanupTimer = null;
    }
    toastEl.dataset.tone = tone;
    toastTextEl.textContent = message;
    toastEl.classList.add('xc-visible');
    toastTimer = setTimeout(() => {
      if (toastEl) {
        toastEl.classList.remove('xc-visible');
      }
      toastTimer = null;
      if (!pillEl) {
        toastCleanupTimer = setTimeout(() => {
          toastCleanupTimer = null;
          if (!pillEl && !toastTimer) {
            unmountWidget();
          }
        }, 220);
      }
    }, durationMs || 4200);
  }

  function scheduleIdleReset(delayMs) {
    if (resetStateTimer) {
      clearTimeout(resetStateTimer);
    }
    resetStateTimer = setTimeout(() => {
      setPillState('idle', '发送到 XCast');
      resetStateTimer = null;
    }, delayMs);
  }

  function getCurrentRouteKey() {
    return `${window.location.pathname}${window.location.search}`;
  }

  function handleDismissClick(event) {
    event.stopPropagation();
    dismissedRoute = getCurrentRouteKey();
    unmountWidget();
  }

  function handleSendClick(event, autoDownload = false) {
    event.stopPropagation();
    if (isSending) {
      return;
    }
    isSending = true;
    const reqSeq = ++sendSeq;
    if (resetStateTimer) {
      clearTimeout(resetStateTimer);
      resetStateTimer = null;
    }
    setPillState('sending', autoDownload ? '极速入队中...' : '发送中...');

    try {
      chrome.runtime.sendMessage(
        {
          type: 'XCAST_CAPTURE',
          url: window.location.href,
          pageTitle: document.title || '',
          autoDownload: Boolean(autoDownload),
        },
        (response) => {
          if (reqSeq !== sendSeq) {
            return;
          }
          isSending = false;

          const runtimeError = chrome.runtime.lastError;
          if (runtimeError) {
            setPillState('error', '发送失败');
            showToast('error', '扩展已更新或未响应，请刷新页面后重试', 4600);
            scheduleIdleReset(3000);
            return;
          }

          if (response && response.ok) {
            setPillState('success', autoDownload ? '已加入队列' : '已发送至 XCast');
            const detail = autoDownload
              ? '已自动按最高画质加入 XCast 下载队列'
              : response.cookiesAttached
                ? '已附带当前站点 Cookie 并提交至 XCast 预览'
                : '已提交当前页面链接至 XCast 预览';
            showToast('success', detail, 2800);
            scheduleIdleReset(2600);
            return;
          }

          if (response && response.code === 'TIMEOUT') {
            setPillState('warning', '处理较慢');
            showToast(
              'warning',
              response.error || '请求处理较慢，请在 XCast 队列中查看',
              5200
            );
            scheduleIdleReset(3400);
            return;
          }

          if (response && response.code === 'CLIENT_OFFLINE') {
            setPillState('warning', '正在拉起 XCast');
            showToast(
              'warning',
              response.error || '未检测到运行中的 XCast，已尝试拉起客户端，启动后请重试',
              5200
            );
            scheduleIdleReset(3600);
            return;
          }

          setPillState('error', '发送失败');
          showToast(
            'error',
            (response && response.error) || '发送失败，请点击浏览器工具栏 XCast 图标检查配对码',
            5200
          );
          scheduleIdleReset(3400);
        }
      );
    } catch {
      if (reqSeq !== sendSeq) {
        return;
      }
      isSending = false;
      setPillState('error', '发送失败');
      showToast('error', '扩展上下文已失效，请刷新当前页面后重试', 4600);
      scheduleIdleReset(3000);
    }
  }

  function evaluateRoute() {
    const currentHref = window.location.href;
    const currentRoute = getCurrentRouteKey();
    let kind = null;
    try {
      kind = matchCapturableKind(new URL(currentHref));
    } catch {
      kind = null;
    }

    if (currentHref !== lastHref) {
      const prevRoute = lastHref ? (() => {
        try {
          const u = new URL(lastHref);
          return `${u.pathname}${u.search}`;
        } catch {
          return '';
        }
      })() : '';
      lastHref = currentHref;
      if (prevRoute !== currentRoute) {
        isSending = false;
        sendSeq += 1;
        if (resetStateTimer) {
          clearTimeout(resetStateTimer);
          resetStateTimer = null;
        }
        if (pillEl) {
          setPillState('idle', '发送到 XCast');
        }
        if (dismissedRoute && dismissedRoute !== currentRoute) {
          dismissedRoute = null;
        }
      }
    }

    if (!kind || dismissedRoute === currentRoute) {
      if (pillEl) {
        unmountPill();
      }
      return;
    }

    ensureMounted();
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || message.type !== 'XCAST_PAGE_TOAST') {
      return;
    }
    let kind = null;
    try {
      kind = matchCapturableKind(new URL(window.location.href));
    } catch {
      kind = null;
    }
    const currentRoute = getCurrentRouteKey();
    if (!pillEl && kind && dismissedRoute !== currentRoute) {
      ensureMounted();
    } else {
      ensureHostAndToast();
    }
    const tone =
      message.status === 'success'
        ? 'success'
        : message.status === 'warning'
          ? 'warning'
          : 'error';
    showToast(tone, String(message.message || ''), 4500);
  });

  window.addEventListener('popstate', evaluateRoute);
  window.addEventListener('hashchange', evaluateRoute);

  if (window.navigation && typeof window.navigation.addEventListener === 'function') {
    window.navigation.addEventListener('navigatesuccess', evaluateRoute);
  }

  let mutationQueued = false;
  const observer = new MutationObserver(() => {
    if (window.location.href === lastHref) {
      return;
    }
    if (mutationQueued) {
      return;
    }
    mutationQueued = true;
    queueMicrotask(() => {
      mutationQueued = false;
      evaluateRoute();
    });
  });

  if (document.documentElement) {
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }

  setInterval(() => {
    if (window.location.href !== lastHref) {
      evaluateRoute();
    }
  }, 700);

  evaluateRoute();
})();
