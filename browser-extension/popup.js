'use strict';

(() => {
  const DEFAULT_PORT = 47821;

  const statusPill = document.getElementById('status-pill');
  const statusText = document.getElementById('status-text');
  const siteBadge = document.getElementById('site-badge');
  const pageTitleEl = document.getElementById('page-title');
  const pageUrlEl = document.getElementById('page-url');
  const cookieSwitch = document.getElementById('cookie-switch');
  const btnPreview = document.getElementById('btn-preview');
  const btnPreviewLabel = document.getElementById('btn-preview-label');
  const btnDownload = document.getElementById('btn-download');
  const btnDownloadLabel = document.getElementById('btn-download-label');
  const feedbackBanner = document.getElementById('feedback-banner');
  const feedbackText = document.getElementById('feedback-text');
  const settingsToggle = document.getElementById('settings-toggle');
  const settingsPanel = document.getElementById('settings-panel');
  const settingsSummary = document.getElementById('settings-summary');
  const inputPort = document.getElementById('input-port');
  const inputToken = document.getElementById('input-token');
  const btnToggleToken = document.getElementById('btn-toggle-token');
  const iconEyeOpen = document.getElementById('icon-eye-open');
  const iconEyeClosed = document.getElementById('icon-eye-closed');
  const btnSaveSettings = document.getElementById('btn-save-settings');
  const btnTestConnection = document.getElementById('btn-test-connection');
  const settingsFeedback = document.getElementById('settings-feedback');

  let activeTab = { url: '', title: '', supported: false };
  let settings = {
    bridgePort: DEFAULT_PORT,
    bridgeToken: '',
    includeCookies: true,
  };
  let isBusy = false;

  function sendMessage(payload) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(payload, (response) => {
        if (chrome.runtime.lastError) {
          resolve({
            ok: false,
            error: '扩展后台服务暂未响应，请稍后重试',
          });
          return;
        }
        resolve(response || { ok: false, error: '未收到响应' });
      });
    });
  }

  function isHttpUrl(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  function detectSiteLabel(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      const host = parsed.hostname.toLowerCase();
      const path = parsed.pathname;

      if (
        host === 'x.com' ||
        host.endsWith('.x.com') ||
        host === 'twitter.com' ||
        host.endsWith('.twitter.com') ||
        host === 't.co'
      ) {
        if (/^\/i\/broadcasts\//i.test(path)) {
          return 'X / 直播';
        }
        if (/^\/i\/spaces\//i.test(path)) {
          return 'X / 音频空间';
        }
        if (/\/status\/\d+/i.test(path)) {
          return 'X / 推文';
        }
        return 'X / Twitter';
      }
      if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') {
        return 'YouTube';
      }
      if (host === 'instagram.com' || host.endsWith('.instagram.com') || host === 'instagr.am') {
        return 'Instagram';
      }
      if (
        host === 'facebook.com' ||
        host.endsWith('.facebook.com') ||
        host === 'fb.watch' ||
        host === 'fb.com' ||
        host.endsWith('.fb.com')
      ) {
        return 'Facebook';
      }
      if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
        return 'TikTok';
      }
      if (
        host === 'bilibili.com' ||
        host.endsWith('.bilibili.com') ||
        host === 'b23.tv' ||
        host === 'bili2233.cn'
      ) {
        return 'Bilibili';
      }
      if (
        host === 'xiaohongshu.com' ||
        host.endsWith('.xiaohongshu.com') ||
        host === 'xhslink.com' ||
        host.endsWith('.xhslink.com')
      ) {
        return '小红书';
      }
      if (
        host === 'douyin.com' ||
        host.endsWith('.douyin.com') ||
        host === 'iesdouyin.com' ||
        host.endsWith('.iesdouyin.com')
      ) {
        return '抖音';
      }
      if (host === 'twitch.tv' || host.endsWith('.twitch.tv')) {
        return 'Twitch';
      }
      return host.replace(/^www\./, '');
    } catch {
      return '不可捕获';
    }
  }

  function parsePortInput(rawValue) {
    const num = Number.parseInt(String(rawValue || '').trim(), 10);
    if (Number.isInteger(num) && num >= 1024 && num <= 65535) {
      return num;
    }
    return null;
  }

  function setStatusPill(state, text, title) {
    statusPill.dataset.status = state;
    statusText.textContent = text;
    if (title) {
      statusPill.title = title;
    }
  }

  function showFeedback(tone, message) {
    feedbackBanner.dataset.tone = tone;
    feedbackText.textContent = message;
    feedbackBanner.hidden = false;
  }

  function hideFeedback() {
    feedbackBanner.hidden = true;
    feedbackText.textContent = '';
  }

  function showSettingsFeedback(tone, message) {
    settingsFeedback.dataset.tone = tone;
    settingsFeedback.textContent = message;
    settingsFeedback.hidden = false;
  }

  function setSettingsOpen(open) {
    settingsToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    settingsPanel.hidden = !open;
  }

  function updateSettingsSummary() {
    if (!settings.bridgeToken) {
      settingsSummary.textContent = '未填配对码';
      settingsSummary.classList.add('is-warn');
    } else {
      settingsSummary.textContent = `127.0.0.1:${settings.bridgePort}`;
      settingsSummary.classList.remove('is-warn');
    }
  }

  function updateCookieSwitchUI() {
    cookieSwitch.setAttribute(
      'aria-checked',
      settings.includeCookies ? 'true' : 'false'
    );
  }

  function updateActionButtonsState() {
    const disabled = isBusy || !activeTab.supported;
    btnPreview.disabled = disabled;
    btnDownload.disabled = disabled;
  }

  async function refreshHealth(portOverride, tokenOverride) {
    const targetPort = portOverride ?? settings.bridgePort;
    const targetToken =
      tokenOverride !== undefined ? tokenOverride : settings.bridgeToken;
    setStatusPill('checking', '检测连接中...', `正在探测 127.0.0.1:${targetPort}`);

    const health = await sendMessage({
      type: 'XCAST_HEALTH',
      port: targetPort,
      token: targetToken,
    });

    if (health && health.connected) {
      const versionLabel = health.version ? ` v${health.version}` : '';
      if (health.tokenValid === false) {
        setStatusPill(
          'disconnected',
          '配对码不匹配',
          `已检测到 XCast${versionLabel} (127.0.0.1:${health.port})，但配对码无效，请重新粘贴`
        );
        return health;
      }
      setStatusPill(
        'connected',
        'XCast 已连接',
        `已连接至 XCast${versionLabel} (127.0.0.1:${health.port})，点击重新检测`
      );
      return health;
    }

    setStatusPill(
      'disconnected',
      '未检测到运行中的 XCast',
      `未能连接到 127.0.0.1:${targetPort}，点击重新检测`
    );
    return health;
  }

  async function loadActiveTab() {
    try {
      const tabs = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      const current = Array.isArray(tabs) && tabs[0] ? tabs[0] : null;
      const rawUrl = current && typeof current.url === 'string' ? current.url : '';
      const rawTitle =
        current && typeof current.title === 'string' ? current.title.trim() : '';
      const supported = isHttpUrl(rawUrl);

      activeTab = {
        url: rawUrl,
        title: rawTitle,
        supported,
      };

      siteBadge.textContent = supported ? detectSiteLabel(rawUrl) : '系统页面';

      if (supported) {
        pageTitleEl.textContent = rawTitle || rawUrl;
        pageUrlEl.textContent = rawUrl;
        pageUrlEl.title = rawUrl;
      } else {
        pageTitleEl.textContent = '当前页面不支持媒体捕获';
        pageUrlEl.textContent = rawUrl || '请切换至视频、直播或推文标签页';
        pageUrlEl.title = rawUrl || '';
      }
    } catch {
      activeTab = { url: '', title: '', supported: false };
      siteBadge.textContent = '不可捕获';
      pageTitleEl.textContent = '未能读取当前标签页';
      pageUrlEl.textContent = '请切换到网页后重新打开伴生助手';
    }

    updateActionButtonsState();
  }

  async function loadSettings() {
    const res = await sendMessage({ type: 'XCAST_GET_SETTINGS' });
    if (res && res.ok && res.settings) {
      settings = {
        bridgePort: res.settings.bridgePort || DEFAULT_PORT,
        bridgeToken: res.settings.bridgeToken || '',
        includeCookies:
          typeof res.settings.includeCookies === 'boolean'
            ? res.settings.includeCookies
            : true,
      };
    }

    inputPort.value = String(settings.bridgePort);
    inputToken.value = settings.bridgeToken;
    updateCookieSwitchUI();
    updateSettingsSummary();
  }

  async function handleCapture(autoDownload) {
    if (isBusy || !activeTab.supported) {
      return;
    }

    isBusy = true;
    hideFeedback();
    updateActionButtonsState();

    const defaultPreviewText = '发送到 XCast 预览';
    const defaultDownloadText = '按最高画质直接下载';
    if (autoDownload) {
      btnDownloadLabel.textContent = '正在提交下载任务...';
    } else {
      btnPreviewLabel.textContent = '正在发送至 XCast...';
    }

    const result = await sendMessage({
      type: 'XCAST_CAPTURE',
      url: activeTab.url,
      pageTitle: activeTab.title,
      autoDownload,
      includeCookies: settings.includeCookies,
    });

    isBusy = false;
    btnPreviewLabel.textContent = defaultPreviewText;
    btnDownloadLabel.textContent = defaultDownloadText;
    updateActionButtonsState();

    if (result && result.ok) {
      const cookieHint = result.cookiesAttached
        ? `（已附带 ${result.cookieCount} 条站点 Cookie）`
        : '';
      const msg =
        result.mode === 'download'
          ? `已按最高画质加入 XCast 下载队列${cookieHint}`
          : `已发送至 XCast 预览解析${cookieHint}`;
      showFeedback('success', msg);
      setStatusPill(
        'connected',
        'XCast 已连接',
        `已连接至 127.0.0.1:${result.port || settings.bridgePort}`
      );
      return;
    }

    if (result && result.code === 'UNAUTHORIZED') {
      showFeedback(
        'error',
        result.error || '配对码无效，请从 XCast 设置中复制最新配对码'
      );
      setSettingsOpen(true);
      inputToken.focus();
      inputToken.select();
      return;
    }

    if (result && result.code === 'TIMEOUT') {
      showFeedback(
        'warning',
        result.error || '请求处理较慢，请在 XCast 队列中查看'
      );
      return;
    }

    if (result && result.code === 'CLIENT_OFFLINE') {
      setStatusPill(
        'disconnected',
        '未检测到运行中的 XCast',
        `未能连接到 127.0.0.1:${settings.bridgePort}`
      );
      showFeedback(
        'warning',
        result.error ||
          '未检测到运行中的 XCast，已尝试拉起客户端，启动后请重试。'
      );
      return;
    }

    showFeedback('error', (result && result.error) || '发送失败，请重试');
  }

  async function handleSaveSettings() {
    const parsedPort = parsePortInput(inputPort.value);
    if (parsedPort === null) {
      showSettingsFeedback('error', '端口必须为 1024 到 65535 之间的整数');
      inputPort.focus();
      return;
    }

    const trimmedToken = inputToken.value.trim();
    btnSaveSettings.disabled = true;

    const res = await sendMessage({
      type: 'XCAST_SAVE_SETTINGS',
      settings: {
        bridgePort: parsedPort,
        bridgeToken: trimmedToken,
      },
    });

    btnSaveSettings.disabled = false;

    if (!res || !res.ok || !res.settings) {
      showSettingsFeedback('error', '保存设置失败，请重试');
      return;
    }

    settings = { ...settings, ...res.settings };
    inputPort.value = String(settings.bridgePort);
    inputToken.value = settings.bridgeToken;
    updateSettingsSummary();

    const health = await refreshHealth(settings.bridgePort, settings.bridgeToken);
    if (health && health.connected) {
      const ver = health.version ? ` v${health.version}` : '';
      if (!settings.bridgeToken) {
        showSettingsFeedback(
          'warning',
          `已保存端口并检测到 XCast${ver}，但尚未填写配对码`
        );
      } else if (health.tokenValid === false) {
        showSettingsFeedback(
          'error',
          `已连接 XCast${ver}，但配对码不匹配，请从 XCast 设置中重新复制最新配对码`
        );
      } else {
        showSettingsFeedback(
          'success',
          health.tokenValid === true
            ? `设置已保存，已连通 XCast${ver} 且配对码校验通过`
            : `设置已保存，已连通 XCast${ver}`
        );
      }
    } else {
      showSettingsFeedback(
        'warning',
        `设置已保存，当前在 127.0.0.1:${settings.bridgePort} 未检测到运行中的 XCast`
      );
    }
  }

  async function handleTestConnection() {
    const parsedPort = parsePortInput(inputPort.value);
    if (parsedPort === null) {
      showSettingsFeedback('error', '端口必须为 1024 到 65535 之间的整数');
      inputPort.focus();
      return;
    }

    const tokenDraftRaw = inputToken.value.trim();
    const tokenDraft = /^[a-fA-F0-9]{16,128}$/.test(tokenDraftRaw)
      ? tokenDraftRaw.toLowerCase()
      : tokenDraftRaw;

    btnTestConnection.disabled = true;
    showSettingsFeedback('neutral', `正在测试 127.0.0.1:${parsedPort}...`);

    const health = await refreshHealth(parsedPort, tokenDraft);
    btnTestConnection.disabled = false;

    if (health && health.connected) {
      const ver = health.version ? ` v${health.version}` : '';
      if (!tokenDraft) {
        showSettingsFeedback(
          'warning',
          `已连通 XCast${ver}（127.0.0.1:${parsedPort}），请粘贴配对码并保存`
        );
      } else if (health.tokenValid === false) {
        showSettingsFeedback(
          'error',
          `已连通 XCast${ver}，但配对码不匹配，请从 XCast 设置页重新复制最新配对码`
        );
      } else if (tokenDraft !== settings.bridgeToken || parsedPort !== settings.bridgePort) {
        showSettingsFeedback(
          'success',
          health.tokenValid === true
            ? `连通且配对码校验通过（XCast${ver}），请点击「保存设置」应用当前修改`
            : `已连通 XCast${ver}，请点击「保存设置」应用当前修改`
        );
      } else {
        showSettingsFeedback(
          'success',
          health.tokenValid === true
            ? `连通正常且配对码有效：XCast${ver}（127.0.0.1:${parsedPort}）`
            : `连通正常：XCast${ver}（127.0.0.1:${parsedPort}）`
        );
      }
    } else {
      showSettingsFeedback(
        'error',
        `无法连接到 127.0.0.1:${parsedPort}，请确认 XCast 已启动并开启本地扩展桥接`
      );
    }
  }

  statusPill.addEventListener('click', () => {
    refreshHealth();
  });

  cookieSwitch.addEventListener('click', async () => {
    const nextValue = !settings.includeCookies;
    settings.includeCookies = nextValue;
    updateCookieSwitchUI();
    await sendMessage({
      type: 'XCAST_SAVE_SETTINGS',
      settings: { includeCookies: nextValue },
    });
  });

  btnPreview.addEventListener('click', () => {
    handleCapture(false);
  });

  btnDownload.addEventListener('click', () => {
    handleCapture(true);
  });

  settingsToggle.addEventListener('click', () => {
    const expanded = settingsToggle.getAttribute('aria-expanded') === 'true';
    setSettingsOpen(!expanded);
  });

  btnToggleToken.addEventListener('click', () => {
    const isPassword = inputToken.type === 'password';
    inputToken.type = isPassword ? 'text' : 'password';
    iconEyeOpen.hidden = isPassword;
    iconEyeClosed.hidden = !isPassword;
  });

  btnSaveSettings.addEventListener('click', handleSaveSettings);
  btnTestConnection.addEventListener('click', handleTestConnection);

  [inputPort, inputToken].forEach((el) => {
    el.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        handleSaveSettings();
      }
    });
  });

  async function init() {
    await Promise.all([loadSettings(), loadActiveTab()]);
    await refreshHealth();
  }

  init();
})();
