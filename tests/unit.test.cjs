'use strict';

const Module = require('node:module');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xcast-unit-'));
const tmpData = path.join(tmpRoot, 'userData');
const tmpOut = path.join(tmpRoot, 'Downloads');
fs.mkdirSync(tmpData, { recursive: true });
fs.mkdirSync(tmpOut, { recursive: true });

// Mock Electron runtime so offline unit tests run cleanly in headless CI (Linux / macOS / Windows)
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: {
        isPackaged: false,
        getPath: (k) => (k === 'userData' ? tmpData : path.join(tmpRoot, k)),
        getAppPath: () => projectRoot,
        getVersion: () => '1.0.0',
        setBadgeCount: () => {},
      },
      shell: {},
      nativeTheme: { themeSource: 'light', shouldUseDarkColors: false },
      Notification: class {},
      BrowserWindow: class {},
    };
  }
  return origLoad.apply(this, arguments);
};

const {
  AppStore,
  DEFAULT_SETTINGS,
  assertSafeFilenameTemplate,
} = require(path.join(projectRoot, 'dist-electron/store.js'));
const platforms = require(path.join(projectRoot, 'dist-electron/platforms.js'));
const transcript = require(path.join(projectRoot, 'dist-electron/transcript.js'));
const {
  DownloadManager,
  buildAuthAndProxyArgs,
  mapYtdlpError,
} = require(path.join(projectRoot, 'dist-electron/ytdlp.js'));
const { WatchlistManager } = require(path.join(projectRoot, 'dist-electron/watchlist.js'));

const results = [];
function pass(name, detail) {
  results.push({ name, ok: true, detail });
  console.log(`[PASS] ${name}: ${detail}`);
}

async function run() {
  // Suite 1: AppStore settings, bilingual language, themeMode & template security
  const store1 = new AppStore(tmpData);
  assert.strictEqual(store1.getSettings().themeMode, 'light');
  assert.strictEqual(store1.getSettings().language, 'zh-CN');

  store1.saveSettings({
    themeMode: 'dark',
    language: 'en',
    audioFormat: 'flac',
    subfolderByPlatform: true,
    preferH264: true,
    embedChapters: true,
    sponsorBlock: true,
    downloadDanmaku: true,
    downloadDir: tmpOut,
  });

  const store2 = new AppStore(tmpData);
  const s2 = store2.getSettings();
  assert.strictEqual(s2.themeMode, 'dark');
  assert.strictEqual(s2.language, 'en');
  assert.strictEqual(s2.audioFormat, 'flac');
  assert.strictEqual(s2.subfolderByPlatform, true);
  assert.strictEqual(s2.preferH264, true);
  assert.strictEqual(s2.embedChapters, true);
  assert.strictEqual(s2.sponsorBlock, true);
  assert.strictEqual(s2.downloadDanmaku, true);

  store2.saveSettings({ themeMode: 'system', language: 'zh-CN' });
  store2.saveSettings({ themeMode: 'invalid-theme-xyz', language: 'fr-FR' });
  assert.strictEqual(store2.getSettings().themeMode, 'system');
  assert.strictEqual(store2.getSettings().language, 'zh-CN');

  assert.throws(() => assertSafeFilenameTemplate('../escape.mp4'));
  assert.throws(() => assertSafeFilenameTemplate('/etc/passwd'));
  assert.throws(() => assertSafeFilenameTemplate('sub\\escape.mp4'));
  pass(
    'Suite 1 · Settings, Theme, i18n & Security Persistence',
    'light/dark/system + zh-CN/en + pro options + path traversal guards verified'
  );

  // Suite 2: All 9 First-Class Platforms + Share-Text Cleaning + Safety
  const platformSamples = [
    ['https://x.com/i/broadcasts/1RJjpbWqAddKw', 'x'],
    ['https://twitter.com/openai/status/123456', 'x'],
    ['https://youtu.be/jNQXAC9IVRw', 'youtube'],
    ['https://www.instagram.com/reel/AbCd123/', 'instagram'],
    ['https://fb.watch/test123/', 'facebook'],
    ['https://www.tiktok.com/@u/video/123456789', 'tiktok'],
    ['https://www.bilibili.com/video/BV1GJ411x7h7', 'bilibili'],
    ['https://www.xiaohongshu.com/explore/66aabbccdd?xsec_token=abc123', 'xiaohongshu'],
    ['https://xhslink.com/a/xyz123', 'xiaohongshu'],
    ['https://www.douyin.com/video/7400000000000', 'douyin'],
    ['https://v.douyin.com/iYabcd/', 'douyin'],
    ['https://www.twitch.tv/videos/2200000000', 'twitch'],
    ['https://clips.twitch.tv/ExcitingClipName', 'twitch'],
    ['https://vimeo.com/123456789', 'other'],
  ];
  for (const [url, expected] of platformSamples) {
    assert.strictEqual(platforms.detectPlatform(url).id, expected, `URL ${url} expected ${expected}`);
  }

  // Share-text extraction & tracking param stripping (preserving signed tokens!)
  assert.strictEqual(
    platforms.extractCleanMediaUrl(
      '【分享】 https://www.bilibili.com/video/BV1GJ411x7h7/?p=2&spm_id_from=333.999&vd_source=abc'
    ),
    'https://www.bilibili.com/video/BV1GJ411x7h7/?p=2'
  );
  const cleanedXhs = platforms.extractCleanMediaUrl(
    '小红书好物分享 https://www.xiaohongshu.com/explore/66abcdef?xsec_token=KEEP_ME&appuid=STRIP_ME&xhsshare=CopyLink，快来看！'
  );
  assert(cleanedXhs.includes('xsec_token=KEEP_ME'), `xsec_token must be preserved: ${cleanedXhs}`);
  assert(!cleanedXhs.includes('appuid='), `appuid should be stripped: ${cleanedXhs}`);
  assert(!cleanedXhs.includes('xhsshare='), `xhsshare should be stripped: ${cleanedXhs}`);

  const ytListHint = platforms.detectPlaylistHint(
    'https://www.youtube.com/watch?v=abc123&list=PL1234567890',
    'youtube'
  );
  assert(ytListHint && ytListHint.detected, 'Expected playlist hint for YouTube PL list');
  assert.strictEqual(
    platforms.detectPlaylistHint('https://www.youtube.com/watch?v=abc123&list=RDabc123', 'youtube'),
    undefined,
    'Auto-generated RD mix should not trigger playlist hint'
  );
  assert(
    platforms.detectPlaylistHint('https://www.bilibili.com/video/BV1GJ411x7h7/?p=3', 'bilibili')?.detected,
    'Expected multi-part hint for Bilibili ?p='
  );

  assert(platforms.getPlatformHint('xiaohongshu', false)?.includes('xsec_token'));
  assert(platforms.getPlatformHint('douyin', false)?.includes('Cookie'));
  assert(platforms.getPlatformHint('twitch', false)?.includes('Twitch'));

  assert.strictEqual(platforms.assertValidClipTime('00:05'), '00:05');
  assert.strictEqual(platforms.assertValidClipTime('01:02:03'), '01:02:03');
  assert.throws(() => platforms.assertValidClipTime('00:05; rm -rf /'));
  assert.throws(() => platforms.assertValidClipTime('00:75'));
  assert(!platforms.sanitizeSubfolderName('../secret').includes('..'));
  assert(!platforms.sanitizeSubfolderName('..').includes('..'));
  assert.strictEqual(platforms.sanitizeSubfolderName('.'), undefined);
  pass(
    'Suite 2 · 9 Platforms Detection, Share-Text Cleaning & Safety',
    'all 9 platforms + signed token preservation + playlist hint + clip/path injection guards verified'
  );

  // Suite 3: AI Transcript Parser & Formatters (WebVTT rolling dedup + SRT + MD/TXT/SRT)
  const sampleVtt = `WEBVTT
Kind: captions
Language: en

00:00:00.000 --> 00:00:02.500
<00:00:00.200><c>Welcome</c> to XCast &amp; friends

00:00:02.500 --> 00:00:05.000
Welcome to XCast &amp; friends today we ship open source

00:00:05.100 --> 00:00:08.000
today we ship open source with one click AI transcripts

00:00:48.000 --> 00:00:52.000
Let&#39;s check the second section timestamp!
`;
  const vttCues = transcript.parseSubtitleToCues(sampleVtt);
  assert.strictEqual(vttCues.length, 3, `Expected 3 deduplicated cues, got ${vttCues.length}`);
  assert.strictEqual(vttCues[0].text, 'Welcome to XCast & friends today we ship open source');
  assert.strictEqual(vttCues[1].text, 'with one click AI transcripts');
  assert.strictEqual(vttCues[2].text, "Let's check the second section timestamp!");

  const plainTxt = transcript.formatTranscriptPlainText(vttCues);
  assert(!plainTxt.includes('-->'), 'Plain text should not contain timestamps');
  assert(plainTxt.includes('Welcome to XCast & friends') && plainTxt.includes('second section timestamp!'));

  const md = transcript.formatTranscriptMarkdown(vttCues, {
    title: 'XCast Demo',
    uploader: 'XCast Team',
    url: 'https://example.com/watch',
    language: 'en',
  });
  assert(md.startsWith('# XCast Demo'), 'Markdown should start with H1 title');
  assert(md.includes('**[00:00]**') && md.includes('**[00:48]**'), 'Markdown should include timestamp markers');

  const srtOut = transcript.formatTranscriptSrt(vttCues);
  assert(srtOut.includes('00:00:00,000 --> 00:00:05,000'), 'SRT should format comma milliseconds');
  const reparsedSrt = transcript.parseSubtitleToCues(srtOut);
  assert.strictEqual(reparsedSrt.length, 3, 'SRT round-trip cue count mismatch');
  pass(
    'Suite 3 · AI Transcript Engine (VTT Rolling Dedup & MD/TXT/SRT)',
    'WebVTT rolling overlap dedup + HTML entities + Markdown/PlainText/SRT round-trip verified'
  );

  // Suite 4: yt-dlp Error Diagnosis & Proxy/JS-Runtime Arg Builder
  const directArgs = buildAuthAndProxyArgs({ ...DEFAULT_SETTINGS, proxyMode: 'direct' }, '');
  assert(directArgs.includes('--proxy') && directArgs[directArgs.indexOf('--proxy') + 1] === '');
  const customProxyArgs = buildAuthAndProxyArgs(
    { ...DEFAULT_SETTINGS, proxyMode: 'custom' },
    'http://127.0.0.1:7897'
  );
  assert.strictEqual(customProxyArgs[customProxyArgs.indexOf('--proxy') + 1], 'http://127.0.0.1:7897');
  assert(directArgs.includes('--js-runtimes'), 'Expected auto-detected node/deno --js-runtimes arg');

  assert(mapYtdlpError('HTTP Error 412: Precondition Failed').includes('Bilibili'));
  assert(mapYtdlpError('Sign in to confirm you are not a bot').includes('Cookie'));
  assert(mapYtdlpError('HTTP Error 429: Too Many Requests').includes('429'));
  assert(mapYtdlpError('No space left on device').includes('空间'));
  pass(
    'Suite 4 · yt-dlp Arg Builder & Multi-Platform Error Mapping',
    'direct/custom proxy + JS runtime injection + HTTP 412/429/login/ENOSPC mapping verified'
  );

  // Suite 5: Watchlist CRUD Persistence
  const manager = new DownloadManager(store2);
  const watchlist = new WatchlistManager(store2, manager);
  const added = watchlist.addWatcher({ input: '@OpenAI', intervalMinutes: 5, qualityPreset: '1080p' });
  assert.strictEqual(added.handle.toLowerCase(), '@openai');
  assert.strictEqual(watchlist.listWatchers().length, 1);
  const updated = watchlist.updateWatcher({ id: added.id, intervalMinutes: 10, enabled: false });
  assert.strictEqual(updated.intervalMinutes, 10);
  assert.strictEqual(updated.enabled, false);
  watchlist.removeWatcher(added.id);
  assert.strictEqual(watchlist.listWatchers().length, 0);
  watchlist.stop();
  await manager.shutdownAll();
  if (typeof store2.flushAllSync === 'function') store2.flushAllSync();
  pass('Suite 5 · Watchlist CRUD Persistence', 'add / list / update / remove cycle verified');

  // Suite 6: Companion Extension Manifest v1.2.0 Integrity
  const manifestPath = path.join(projectRoot, 'browser-extension', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.strictEqual(manifest.manifest_version, 3);
  const hostPerms = (manifest.host_permissions || []).join(' ');
  for (const domain of [
    'x.com',
    'youtube.com',
    'instagram.com',
    'facebook.com',
    'tiktok.com',
    'bilibili.com',
    'xiaohongshu.com',
    'douyin.com',
    'twitch.tv',
  ]) {
    assert(hostPerms.includes(domain), `Missing host permission for ${domain}`);
  }
  pass(
    'Suite 6 · Companion Extension Manifest Integrity',
    `MV3 v${manifest.version} covers all 9 first-class platforms`
  );

  console.log(`\nALL ${results.length} OFFLINE UNIT SUITES PASSED!`);
}

run()
  .catch((err) => {
    console.error('\n[UNIT FAIL]', err);
    process.exitCode = 1;
  })
  .finally(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });
