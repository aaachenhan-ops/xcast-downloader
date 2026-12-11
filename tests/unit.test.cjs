'use strict';

const Module = require('node:module');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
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
        getVersion: () => '1.0.1',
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
const envMod = require(path.join(projectRoot, 'dist-electron/env.js'));
const ytdlpMod = require(path.join(projectRoot, 'dist-electron/ytdlp.js'));
const {
  DownloadManager,
  buildAuthAndProxyArgs,
  isLiveFromStartUnsupportedError,
  isNoisyFfmpegLogLine,
  mapYtdlpError,
  parseFfmpegBitrateToSpeed,
} = ytdlpMod;
const { WatchlistManager, normalizeWatcherInput } = require(
  path.join(projectRoot, 'dist-electron/watchlist.js')
);
const { LocalBridgeServer } = require(path.join(projectRoot, 'dist-electron/bridge.js'));

const results = [];
function pass(name, detail) {
  results.push({ name, ok: true, detail });
  console.log(`[PASS] ${name}: ${detail}`);
}

function httpJsonRequest({ port, method = 'GET', reqPath = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on('error', reject);
    if (body !== null) {
      req.write(body);
    }
    req.end();
  });
}

async function run() {
  // Suite 1: AppStore settings, themeMode, i18n, template security, clampInt & async/flushSync race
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

  // Filename template guards (path traversal, directory separators, Windows illegal chars & reserved names)
  assert.throws(() => assertSafeFilenameTemplate('../escape.mp4'));
  assert.throws(() => assertSafeFilenameTemplate('/etc/passwd'));
  assert.throws(() => assertSafeFilenameTemplate('~/escape.mp4'));
  assert.throws(() => assertSafeFilenameTemplate('sub/escape.%(ext)s'));
  assert.throws(() => assertSafeFilenameTemplate('sub\\escape.mp4'));
  assert.throws(() => assertSafeFilenameTemplate('bad:name?.%(ext)s'));
  assert.throws(() => assertSafeFilenameTemplate('-leading-flag.%(ext)s'));
  assert.throws(() => assertSafeFilenameTemplate('CON.%(ext)s'));
  assert.throws(() => assertSafeFilenameTemplate('NUL.mp4'));

  // clampInt must ignore empty strings & booleans instead of silently clamping to minimum
  const clampDir = path.join(tmpRoot, 'store-clamp');
  fs.mkdirSync(clampDir, { recursive: true });
  fs.writeFileSync(
    path.join(clampDir, 'settings.json'),
    JSON.stringify({
      bridgePort: '',
      maxConcurrent: '',
      minFreeSpaceMB: '   ',
      concurrentFragments: false,
    }),
    'utf8'
  );
  const clampStore = new AppStore(clampDir);
  assert.strictEqual(clampStore.getSettings().bridgePort, DEFAULT_SETTINGS.bridgePort);
  assert.strictEqual(clampStore.getSettings().maxConcurrent, DEFAULT_SETTINGS.maxConcurrent);
  assert.strictEqual(clampStore.getSettings().minFreeSpaceMB, DEFAULT_SETTINGS.minFreeSpaceMB);
  assert.strictEqual(clampStore.getSettings().concurrentFragments, DEFAULT_SETTINGS.concurrentFragments);

  // Async write + flushSync race guard: stale async write must never overwrite newer flushSync snapshot
  const makeMockTask = (id, overrides = {}) => ({
    id,
    url: `https://x.com/test/status/${id}`,
    title: `Task ${id}`,
    uploader: 'Tester',
    isLive: false,
    liveFromStart: false,
    formatId: 'best',
    formatLabel: 'best',
    audioOnly: false,
    outputDir: tmpOut,
    status: 'completed',
    progress: 100,
    logs: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  });

  for (let trial = 0; trial < 8; trial += 1) {
    const raceDir = path.join(tmpRoot, `store-race-${trial}`);
    fs.mkdirSync(raceDir, { recursive: true });
    const raceStore = new AppStore(raceDir);
    const v1 = Array.from({ length: 120 }, (_, i) => makeMockTask(`v1-${i}`));
    const v2 = [makeMockTask('v2-final')];
    raceStore.setTasks(v1, true);
    await new Promise((r) => setImmediate(r));
    raceStore.setTasks(v2, false);
    raceStore.flushSync();
    await new Promise((r) => setTimeout(r, 40));
    const persisted = JSON.parse(fs.readFileSync(path.join(raceDir, 'tasks.json'), 'utf8'));
    assert.strictEqual(persisted.length, 1, `Trial ${trial}: stale async write overwrote flushSync`);
    assert.strictEqual(persisted[0].id, 'v2-final');
  }

  pass(
    'Suite 1 · Settings, Theme, i18n, Template Guards & Persistence Race',
    'light/dark/system + zh-CN/en + clampInt("")/bool fallback + template guards + async/flushSync race verified'
  );

  // Suite 2: All 9 First-Class Platforms + Share-Text Cleaning + Playlists + Windows Safe Names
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

  // Share-text extraction & tracking param stripping (preserving signed tokens and stopping at CJK/fullwidth!)
  assert.strictEqual(
    platforms.extractCleanMediaUrl(
      '【分享】 https://www.bilibili.com/video/BV1GJ411x7h7/?p=2&spm_id_from=333.999&vd_source=abc'
    ),
    'https://www.bilibili.com/video/BV1GJ411x7h7/?p=2'
  );
  assert.strictEqual(
    platforms.extractCleanMediaUrl(
      '48 小红薯发布了一篇小红书笔记，快来看吧！ 😆 abc123 😆 http://xhslink.com/a/xyz123456，复制本条信息，打开【小红书】App查看精彩内容！'
    ),
    'http://xhslink.com/a/xyz123456'
  );
  const cleanedXhsEndToken = platforms.extractCleanMediaUrl(
    '好物分享 https://www.xiaohongshu.com/explore/66abcdef?xsec_token=AB+CD/EF==&xhsshare=CopyLink，快来看！'
  );
  assert.strictEqual(
    cleanedXhsEndToken,
    'https://www.xiaohongshu.com/explore/66abcdef?xsec_token=AB+CD/EF==',
    `Expected exact xsec_token preservation without CJK pollution, got: ${cleanedXhsEndToken}`
  );
  assert.strictEqual(
    platforms.extractCleanMediaUrl(
      '好物分享 https://www.xiaohongshu.com/explore/66abcdef?xsec_token=KEEP_ME，快来看！'
    ),
    'https://www.xiaohongshu.com/explore/66abcdef?xsec_token=KEEP_ME'
  );
  assert.strictEqual(
    platforms.extractCleanMediaUrl(
      '3.89 复制打开抖音，看看作品 https://v.douyin.com/iYabcdEF/复制此链接，打开Dou音搜索'
    ),
    'https://v.douyin.com/iYabcdEF/'
  );
  assert.strictEqual(
    platforms.extractCleanMediaUrl('【超清4K】https://b23.tv/abc1234，快来围观！'),
    'https://b23.tv/abc1234'
  );
  // Bare URLs with trailing punctuation & hyphen-prefixed share texts
  assert.strictEqual(
    platforms.extractCleanMediaUrl('https://youtu.be/jNQXAC9IVRw.'),
    'https://youtu.be/jNQXAC9IVRw'
  );
  assert.strictEqual(
    platforms.extractCleanMediaUrl('https://www.bilibili.com/video/BV1GJ411x7h7)'),
    'https://www.bilibili.com/video/BV1GJ411x7h7'
  );
  assert.strictEqual(
    platforms.extractCleanMediaUrl('https://x.com/user/status/123456，'),
    'https://x.com/user/status/123456'
  );
  assert.strictEqual(
    platforms.extractCleanMediaUrl('- 推荐视频 https://youtu.be/jNQXAC9IVRw'),
    'https://youtu.be/jNQXAC9IVRw'
  );

  // Playlist hints: YouTube + Bilibili ?p= stripping + /list/ detection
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
  const biliPartHint = platforms.detectPlaylistHint(
    'https://www.bilibili.com/video/BV1GJ411x7h7/?p=3',
    'bilibili'
  );
  assert(biliPartHint && biliPartHint.detected, 'Expected multi-part hint for Bilibili ?p=');
  assert(
    !new URL(biliPartHint.playlistUrl).searchParams.has('p'),
    `Bilibili playlistUrl must strip ?p= so yt-dlp expands all parts, got: ${biliPartHint.playlistUrl}`
  );
  assert(
    platforms.detectPlaylistHint('https://www.bilibili.com/list/watchlater', 'bilibili')?.detected,
    'Expected playlist hint for Bilibili /list/'
  );
  assert(
    platforms.detectPlaylistHint(
      'https://space.bilibili.com/12345/channel/collectiondetail?sid=678',
      'bilibili'
    )?.detected,
    'Expected playlist hint for Bilibili collectiondetail'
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
  // Windows reserved device names guarded
  assert.notStrictEqual(platforms.sanitizeSubfolderName('CON').toUpperCase(), 'CON');
  assert.notStrictEqual(platforms.sanitizeSubfolderName('nul').toUpperCase(), 'NUL');
  assert.notStrictEqual(platforms.sanitizeFileStem('CON').toUpperCase(), 'CON');
  assert.notStrictEqual(platforms.sanitizeFileStem('NUL').toUpperCase(), 'NUL');
  assert.notStrictEqual(platforms.sanitizeFileStem('COM1').toUpperCase(), 'COM1');

  pass(
    'Suite 2 · 9 Platforms Detection, Share-Text Cleaning & Safety',
    'XHS/Douyin/Bilibili no-space share texts + xsec_token + bare punctuation + Bilibili ?p=/list + Windows reserved names verified'
  );

  // Suite 3: AI Transcript Parser & Formatters (English + CJK Rolling Dedup, Space Blank Lines, Word Boundaries, Angle Brackets, Entities)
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
  assert(!md.includes('\n\n\n'), `Markdown should not contain excessive triple/quad newlines: ${JSON.stringify(md)}`);

  const srtOut = transcript.formatTranscriptSrt(vttCues);
  assert(srtOut.includes('00:00:00,000 --> 00:00:05,000'), 'SRT should format comma milliseconds');
  const reparsedSrt = transcript.parseSubtitleToCues(srtOut);
  assert.strictEqual(reparsedSrt.length, 3, 'SRT round-trip cue count mismatch');

  // Chinese 2-line rolling YouTube auto-captions must not duplicate lines
  const zhRollingVtt = `WEBVTT
Kind: captions
Language: zh-Hans

00:00:00.000 --> 00:00:02.000
大家好欢迎来到本期视频
今天我们聊聊人工智能

00:00:02.000 --> 00:00:02.010
今天我们聊聊人工智能
 

00:00:02.010 --> 00:00:04.500
今天我们聊聊人工智能
特别是大语言模型的发展

00:00:04.500 --> 00:00:04.510
特别是大语言模型的发展
 

00:00:04.510 --> 00:00:07.000
特别是大语言模型的发展
感谢大家的收看
`;
  const zhText = transcript.formatTranscriptPlainText(transcript.parseSubtitleToCues(zhRollingVtt));
  assert.strictEqual(zhText.split('今天我们聊聊人工智能').length - 1, 1, `CJK rolling line duplicated: ${zhText}`);
  assert.strictEqual(zhText.split('特别是大语言模型的发展').length - 1, 1, `CJK rolling line duplicated: ${zhText}`);
  assert(zhText.includes('大家好欢迎来到本期视频') && zhText.includes('感谢大家的收看'));

  // Blank separator lines containing spaces/tabs must still split VTT and SRT cues cleanly
  const spaceBlankVtt =
    'WEBVTT\n   \n00:00:01.000 --> 00:00:02.000\nFirst VTT line\n\t \n00:00:02.500 --> 00:00:04.000\nSecond VTT line\n';
  const spaceVttCues = transcript.parseSubtitleToCues(spaceBlankVtt);
  assert.strictEqual(spaceVttCues.length, 2, `Space-only blank lines broke VTT parsing: ${JSON.stringify(spaceVttCues)}`);

  const spaceBlankSrt =
    '1\n00:00:01,000 --> 00:00:02,000\nFirst SRT\n   \n2\n00:00:03,000 --> 00:00:04,000\nSecond SRT\n';
  const spaceSrtCues = transcript.parseSubtitleToCues(spaceBlankSrt);
  assert.strictEqual(spaceSrtCues.length, 2, `Space-only blank lines broke SRT parsing: ${JSON.stringify(spaceSrtCues)}`);
  assert.strictEqual(spaceSrtCues[0].text, 'First SRT');
  assert.strictEqual(spaceSrtCues[1].text, 'Second SRT');

  // Word-boundary guard: "Hi" must not be swallowed into "History is amazing"
  const boundarySrt = `1
00:00:01,000 --> 00:00:02,000
Hi

2
00:00:02,500 --> 00:00:04,000
History is amazing

3
00:00:04,500 --> 00:00:05,500
No

4
00:00:06,000 --> 00:00:07,500
Nothing happened
`;
  const boundaryCues = transcript.parseSubtitleToCues(boundarySrt);
  assert.strictEqual(boundaryCues.length, 4, `Word-boundary merge swallowed cue: ${JSON.stringify(boundaryCues)}`);
  assert.strictEqual(boundaryCues[0].text, 'Hi');
  assert.strictEqual(boundaryCues[2].text, 'No');

  // Non-tag angle brackets & extended HTML entities & >=100h / NOTE-1 cue ID
  const specialVtt = `WEBVTT

NOTE
Comment line to skip

NOTE-1
00:00:01.000 --> 00:00:03.000
if x < 5 and y > 3 then use Array<string>

100:00:01.000 --> 100:00:03.000
It&#x27;s &#34;quoted&#34; &mdash; right&#8217;s &hellip;
`;
  const specialCues = transcript.parseSubtitleToCues(specialVtt);
  assert.strictEqual(specialCues.length, 2, `Special VTT cues lost: ${JSON.stringify(specialCues)}`);
  assert.strictEqual(specialCues[0].text, 'if x < 5 and y > 3 then use Array<string>');
  assert.strictEqual(specialCues[1].text, 'It\'s "quoted" — right’s …');

  pass(
    'Suite 3 · AI Transcript Engine (CJK Rolling, Space Blank Lines, Boundaries, Angle Brackets & Entities)',
    'VTT/SRT CJK dedup + space blank lines + word-boundary + prose angle brackets + HTML entities + Markdown newlines verified'
  );

  // Suite 4: yt-dlp Arg Builder, Error Diagnosis & retryAllInterrupted Semantics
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
  assert(
    mapYtdlpError('ERROR: Postprocessing: Error opening input files: Operation timed out').includes('云盘')
  );
  const liveFromStartErr =
    'ERROR: [twitter:broadcast] 2XynqZWdzWdKkX: --live-from-start is passed, but there are no formats that can be downloaded from the start. If you want to download from the current time, use --no-live-from-start';
  assert.strictEqual(isLiveFromStartUnsupportedError(liveFromStartErr), true);
  assert.strictEqual(isLiveFromStartUnsupportedError('HTTP Error 404: Not Found'), false);
  assert(mapYtdlpError(liveFromStartErr).includes('不支持从开播处回溯'));
  assert(
    mapYtdlpError('[twitter] 2131229719827972125: No video could be found in this tweet').includes(
      'broadcasts'
    )
  );

  // FFmpeg bitrate parser & noisy HLS chunk log filter
  assert.strictEqual(
    parseFfmpegBitrateToSpeed(
      'frame=   45 fps= 45 q=-1.0 size=     256KiB time=00:00:02.08 bitrate=1811.4kbits/s speed=2.08x'
    ),
    '1.81 Mbps'
  );
  assert.strictEqual(
    parseFfmpegBitrateToSpeed('frame= 12 size= 128KiB time=00:00:01.00 bitrate=842.6kbits/s'),
    '843 kbps'
  );
  assert.strictEqual(
    isNoisyFfmpegLogLine("[in#0 @ 0x140606d90] Opening 'https://example.com/chunk_1.ts' for reading"),
    true
  );
  assert.strictEqual(isNoisyFfmpegLogLine('mime type is not rfc8216 compliant'), true);
  assert.strictEqual(isNoisyFfmpegLogLine('ERROR: ffmpeg exited with code 251'), false);
  assert.strictEqual(isNoisyFfmpegLogLine('[FixupM3u8] Fixing MPEG-TS in MP4 container'), false);

  // buildSpawnEnv HTTP(S) proxy propagation for ffmpeg (and socks5/direct guards)
  const httpProxyEnv = envMod.buildSpawnEnv(null, null, 'system', 'http://127.0.0.1:7897');
  assert.strictEqual(httpProxyEnv.http_proxy, 'http://127.0.0.1:7897');
  assert.strictEqual(httpProxyEnv.https_proxy, 'http://127.0.0.1:7897');
  const socksProxyEnv = envMod.buildSpawnEnv(null, null, 'custom', 'socks5h://127.0.0.1:7897');
  assert.notStrictEqual(socksProxyEnv.http_proxy, 'socks5h://127.0.0.1:7897');
  const directProxyEnv = envMod.buildSpawnEnv(null, null, 'direct', 'http://127.0.0.1:7897');
  assert.strictEqual(directProxyEnv.http_proxy, undefined);
  assert.strictEqual(directProxyEnv.https_proxy, undefined);

  // Offline DownloadManager test: --live-from-start auto-fallback -> --no-live-from-start + live ffmpeg progress
  if (process.platform !== 'win32') {
    const liveFallbackData = path.join(tmpRoot, 'live-fallback-data');
    const liveFallbackOut = path.join(tmpRoot, 'live-fallback-out');
    const fakeBinDir = path.join(tmpRoot, 'fake-bin');
    fs.mkdirSync(liveFallbackData, { recursive: true });
    fs.mkdirSync(liveFallbackOut, { recursive: true });
    fs.mkdirSync(fakeBinDir, { recursive: true });

    const argsLogPath = path.join(liveFallbackData, 'ytdlp-calls.log');
    const fakeFfmpegPath = path.join(fakeBinDir, 'ffmpeg');
    fs.writeFileSync(fakeFfmpegPath, '#!/bin/sh\nexit 0\n', { mode: 0o755 });

    const fakeYtdlpPath = path.join(fakeBinDir, 'yt-dlp');
    fs.writeFileSync(
      fakeYtdlpPath,
      `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(argsLogPath)}, JSON.stringify(args) + '\\n');
if (args.includes('--live-from-start')) {
  process.stderr.write(${JSON.stringify(liveFromStartErr + '\n')});
  process.exit(1);
}
if (!args.includes('--no-live-from-start') || !args.includes('--no-quiet')) {
  process.stderr.write('ERROR: missing expected fallback flags\\n');
  process.exit(2);
}
const outFile = path.join(${JSON.stringify(liveFallbackOut)}, 'x-live-fallback.mp4');
process.stdout.write('XCAST_PREDEST:' + outFile + '\\n');
process.stderr.write("[in#0 @ 0x1] Opening 'https://video.pscp.tv/chunk_1.ts' for reading\\n");
process.stderr.write('frame= 120 fps= 24 q=-1.0 size= 1024KiB time=00:00:08.50 bitrate=1950.4kbits/s speed=1.00x\\n');
fs.writeFileSync(outFile, Buffer.alloc(4096, 1));
process.stdout.write('[FixupM3u8] Fixing MPEG-TS in MP4 container\\n');
process.stdout.write('XCAST_FILEPATH:' + outFile + '\\n');
process.exit(0);
`,
      { mode: 0o755 }
    );

    const fbStore = new AppStore(liveFallbackData);
    fbStore.saveSettings({
      downloadDir: liveFallbackOut,
      proxyMode: 'direct',
      customYtdlpPath: fakeYtdlpPath,
      customFfmpegPath: fakeFfmpegPath,
      liveFromStart: true,
    });
    const fbMgr = new DownloadManager(fbStore);
    const seenPatches = [];
    fbMgr.setProgressListener((patches) => seenPatches.push(...patches));

    const completedPromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Live fallback test timed out')), 10000);
      fbMgr.setLifecycleListener((ev) => {
        if (ev.type === 'task-completed') {
          clearTimeout(timer);
          resolve(ev.task);
        } else if (ev.type === 'task-failed') {
          clearTimeout(timer);
          reject(new Error(`Live fallback task failed unexpectedly: ${ev.task.error}`));
        }
      });
    });

    await fbMgr.startDownload({
      url: 'https://x.com/i/broadcasts/2XynqZWdzWdKkX',
      title: 'X Live Fallback Test',
      uploader: 'Host',
      platform: 'x',
      isLive: true,
      liveFromStart: true,
      formatId: 'live-2000',
      formatLabel: '720p',
      audioOnly: false,
    });

    const completedTask = await completedPromise;
    assert.strictEqual(completedTask.status, 'completed');
    assert.strictEqual(completedTask.liveFromStart, false, 'Task should persist liveFromStart=false after fallback');
    assert.strictEqual(completedTask.elapsedSeconds, 9, `Expected elapsedSeconds=9, got ${completedTask.elapsedSeconds}`);
    assert(
      completedTask.logs.some((l) => l.includes('已自动切换为从当前时间点实时录制')),
      'Expected fallback notice in task logs'
    );
    assert(
      !completedTask.logs.some((l) => l.includes('chunk_1.ts')),
      'Noisy ffmpeg chunk Opening line must be filtered out of task logs'
    );
    const callLines = fs
      .readFileSync(argsLogPath, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    assert.strictEqual(callLines.length, 2, `Expected 2 yt-dlp invocations (try + fallback), got ${callLines.length}`);
    assert(callLines[0].includes('--live-from-start'));
    assert(callLines[1].includes('--no-live-from-start'));
    assert(callLines[1].includes('--no-quiet'));
    await fbMgr.shutdownAll();
    fbStore.flushSync();
  }

  // retryAllInterrupted must retry failed & interrupted tasks, NEVER manually canceled or manually paused tasks
  const retryDir = path.join(tmpRoot, 'retry-semantics');
  fs.mkdirSync(retryDir, { recursive: true });
  const retryStore = new AppStore(retryDir);
  retryStore.saveSettings({ downloadDir: tmpOut, maxConcurrent: 1 });
  retryStore.setTasks(
    [
      makeMockTask('task-failed', { status: 'failed', progress: 42, error: 'Network error', outputPath: '/tmp/old.mp4' }),
      makeMockTask('task-interrupted-paused', {
        status: 'paused',
        progress: 60,
        error: '上次应用退出时任务已中断，可点击重试继续下载',
      }),
      makeMockTask('task-manual-canceled', { status: 'canceled', progress: 15, error: undefined }),
      makeMockTask('task-manual-paused', { status: 'paused', progress: 30, error: undefined }),
    ],
    true
  );
  retryStore.flushSync();
  const retryMgr = new DownloadManager(retryStore);
  // Prevent spawning real yt-dlp during offline unit test
  retryMgr.pumpQueue = () => {};
  const retriedCount = await retryMgr.retryAllInterrupted();
  assert.strictEqual(retriedCount, 2, `Expected 2 retried tasks (failed + interrupted), got ${retriedCount}`);
  const afterRetry = new Map(retryMgr.listTasks().map((t) => [t.id, t]));
  assert.strictEqual(afterRetry.get('task-failed').status, 'queued');
  assert.strictEqual(afterRetry.get('task-failed').outputPath, undefined);
  assert.strictEqual(afterRetry.get('task-interrupted-paused').status, 'queued');
  assert.strictEqual(afterRetry.get('task-manual-canceled').status, 'canceled', 'Manually canceled task must not be resurrected');
  assert.strictEqual(afterRetry.get('task-manual-paused').status, 'paused', 'Manually paused task must not be resurrected');
  await retryMgr.shutdownAll();
  retryStore.flushSync();

  pass(
    'Suite 4 · yt-dlp Arg Builder, Error Mapping & Interrupted Retry Semantics',
    'proxy/JS-runtime + error mapping + retryAllInterrupted skips manual canceled/paused verified'
  );

  // Suite 5: Watchlist Normalization, Deduplication, CRUD & Static-Room Re-Recording
  assert.strictEqual(
    normalizeWatcherInput('https://www.youtube.com/@MrBeast').targetUrl,
    'https://www.youtube.com/@MrBeast/live'
  );
  const ytChan = normalizeWatcherInput('https://www.youtube.com/channel/UCX6OQ3DkcsbYNE6H8uQQuVA');
  assert.strictEqual(ytChan.handle, '@UCX6OQ3DkcsbYNE6H8uQQuVA');
  assert.strictEqual(ytChan.targetUrl, 'https://www.youtube.com/channel/UCX6OQ3DkcsbYNE6H8uQQuVA/live');
  assert.strictEqual(
    normalizeWatcherInput('快来看主播 https://live.bilibili.com/21452505，正在直播！').targetUrl,
    'https://live.bilibili.com/21452505'
  );
  assert.strictEqual(
    normalizeWatcherInput('https://kick.com/xqc/').targetUrl,
    'https://kick.com/xqc'
  );
  assert.strictEqual(
    normalizeWatcherInput('https://x.com/i/broadcasts/1RJjpbWqAddKw').targetUrl,
    'https://x.com/i/broadcasts/1RJjpbWqAddKw'
  );
  // Reject unsupported X profile / bare handle / x.com/home / Douyin Live
  assert.throws(() => normalizeWatcherInput('@OpenAI'));
  assert.throws(() => normalizeWatcherInput('https://x.com/OpenAI'));
  assert.throws(() => normalizeWatcherInput('https://x.com/home'));
  assert.throws(() => normalizeWatcherInput('https://live.douyin.com/123456'));

  const manager = new DownloadManager(store2);
  const watchlist = new WatchlistManager(store2, manager);
  const added = watchlist.addWatcher({
    input: 'https://www.twitch.tv/shroud',
    intervalMinutes: 5,
    qualityPreset: '1080p',
  });
  assert.strictEqual(added.handle.toLowerCase(), '@shroud');
  assert.strictEqual(added.targetUrl, 'https://www.twitch.tv/shroud');
  // Deduplication across trailing slash & no-www variants
  assert.throws(() => watchlist.addWatcher({ input: 'https://www.twitch.tv/shroud/' }));
  assert.throws(() => watchlist.addWatcher({ input: 'https://twitch.tv/shroud' }));
  assert.strictEqual(watchlist.listWatchers().length, 1);

  const updated = watchlist.updateWatcher({ id: added.id, intervalMinutes: 10, enabled: false });
  assert.strictEqual(updated.intervalMinutes, 10);
  assert.strictEqual(updated.enabled, false);
  watchlist.removeWatcher(added.id);
  assert.strictEqual(watchlist.listWatchers().length, 0);

  // Static room ID (Bilibili Live): offline probe clears lastBroadcastId so next live session records again
  const staticDir = path.join(tmpRoot, 'wl-static-room');
  fs.mkdirSync(staticDir, { recursive: true });
  const staticStore = new AppStore(staticDir);
  staticStore.saveSettings({ proxyMode: 'direct' });
  let liveStartCalls = 0;
  const fakeLiveManager = {
    listTasks: () => [],
    hasActiveLiveByBroadcastOrUrl: () => false,
    startDownload: async (payload) => {
      liveStartCalls += 1;
      return {
        id: `live-task-${liveStartCalls}`,
        sourceWatcherId: payload.sourceWatcherId,
        broadcastId: payload.broadcastId,
        title: payload.title,
      };
    },
  };
  const origRunYtdlpJson = ytdlpMod.runYtdlpJson;
  let roomIsLive = true;
  try {
    ytdlpMod.runYtdlpJson = async () =>
      roomIsLive
        ? {
            id: '21452505',
            title: 'Bili Live',
            uploader: 'BiliHost',
            webpage_url: 'https://live.bilibili.com/21452505',
            is_live: true,
            live_status: 'is_live',
          }
        : { id: '21452505', is_live: false, live_status: 'not_live' };

    const staticWl = new WatchlistManager(staticStore, fakeLiveManager);
    const biliWatcher = staticWl.addWatcher({ input: 'https://live.bilibili.com/21452505' });
    await staticWl.checkWatcherNow(biliWatcher.id);
    assert.strictEqual(liveStartCalls, 1, 'Session 1 should start recording');
    staticWl.handleTaskEnded({
      id: 'live-task-1',
      sourceWatcherId: biliWatcher.id,
      url: 'https://live.bilibili.com/21452505',
      broadcastId: '21452505',
    });

    // Offline probe clears lastBroadcastId
    roomIsLive = false;
    await staticWl.checkWatcherNow(biliWatcher.id);
    assert.strictEqual(staticWl.listWatchers()[0].lastBroadcastId, undefined, 'Offline probe must clear lastBroadcastId');

    // Session 2 with identical static room ID triggers recording cleanly
    roomIsLive = true;
    await staticWl.checkWatcherNow(biliWatcher.id);
    assert.strictEqual(liveStartCalls, 2, 'Session 2 with static room ID must record again');
    staticWl.stop();
    staticStore.flushSync();
  } finally {
    ytdlpMod.runYtdlpJson = origRunYtdlpJson;
  }

  watchlist.stop();
  await manager.shutdownAll();
  store2.flushSync();
  pass(
    'Suite 5 · Watchlist Multi-Platform Normalization, Dedup & Static-Room Re-Recording',
    'Twitch/YouTube(/live+/channel)/Bilibili/Kick + X reject + URL dedup + static room session-2 recording verified'
  );

  // Suite 6: Local Bridge /health Bearer Auth & Ephemeral Cookie Cleanup on Capture Failure
  const bridgeDir = path.join(tmpRoot, 'bridge-unit');
  fs.mkdirSync(bridgeDir, { recursive: true });
  const testToken = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  let failCapture = false;
  const bridge = new LocalBridgeServer({
    getToken: () => testToken,
    getVersion: () => '1.0.1',
    dataDir: bridgeDir,
    onCapture: async () => {
      if (failCapture) {
        throw new Error('capture rejected');
      }
      return { mode: 'preview' };
    },
  });
  const preferredPort = 49150 + Math.floor(Math.random() * 500);
  const boundPort = await bridge.start(preferredPort);
  try {
    const hNoAuth = await httpJsonRequest({ port: boundPort, reqPath: '/health' });
    assert.strictEqual(hNoAuth.status, 200);
    assert.strictEqual(hNoAuth.json.ok, true);
    assert.strictEqual(hNoAuth.json.tokenValid, undefined);

    const hValid = await httpJsonRequest({
      port: boundPort,
      reqPath: '/health',
      headers: { Authorization: `Bearer ${testToken}` },
    });
    assert.strictEqual(hValid.status, 200);
    assert.strictEqual(hValid.json.tokenValid, true);

    const hUpper = await httpJsonRequest({
      port: boundPort,
      reqPath: '/health',
      headers: { Authorization: `Bearer ${testToken.toUpperCase()}` },
    });
    assert.strictEqual(hUpper.status, 200);
    assert.strictEqual(hUpper.json.tokenValid, true, 'Uppercase hex Bearer token should validate cleanly');

    const hWrong = await httpJsonRequest({
      port: boundPort,
      reqPath: '/health',
      headers: { Authorization: 'Bearer 00000000000000000000000000000000' },
    });
    assert.strictEqual(hWrong.status, 200);
    assert.strictEqual(hWrong.json.tokenValid, false);

    failCapture = true;
    const failResp = await httpJsonRequest({
      port: boundPort,
      method: 'POST',
      reqPath: '/api/capture',
      headers: {
        'Content-Type': 'application/json',
        'X-XCast-Token': testToken.toUpperCase(),
      },
      body: JSON.stringify({
        url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
        cookiesText: '# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tsecret\n',
      }),
    });
    assert.strictEqual(failResp.status, 422);
    const cookieDir = path.join(bridgeDir, 'extension-cookies');
    const leaked = fs.existsSync(cookieDir) ? fs.readdirSync(cookieDir) : [];
    assert.strictEqual(leaked.length, 0, `Expected immediate cookie cleanup on capture failure, found: ${leaked.join(', ')}`);
  } finally {
    await bridge.stopAsync();
  }
  pass(
    'Suite 6 · Local Bridge /health Bearer Auth & Cookie Cleanup',
    'Bearer valid/uppercase/wrong tokenValid + immediate cookie unlink on 422 failure verified'
  );

  // Suite 7: Companion Extension Manifest v1.2.1 Integrity
  const manifestPath = path.join(projectRoot, 'browser-extension', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.strictEqual(manifest.manifest_version, 3);
  assert.strictEqual(manifest.version, '1.2.1');
  const hostPerms = manifest.host_permissions || [];
  for (const requiredPerm of [
    'https://x.com/*',
    'https://*.youtube.com/*',
    'https://*.google.com/*',
    'https://*.instagram.com/*',
    'https://instagr.am/*',
    'https://*.facebook.com/*',
    'https://web.facebook.com/*',
    'https://*.fb.com/*',
    'https://*.tiktok.com/*',
    'https://*.bilibili.com/*',
    'https://bili2233.cn/*',
    'https://*.xiaohongshu.com/*',
    'https://*.douyin.com/*',
    'https://live.douyin.com/*',
    'https://*.twitch.tv/*',
  ]) {
    assert(hostPerms.includes(requiredPerm), `Missing host permission: ${requiredPerm}`);
  }
  const contentMatches = (manifest.content_scripts && manifest.content_scripts[0]?.matches) || [];
  assert(contentMatches.includes('https://live.douyin.com/*'), 'Missing live.douyin.com content_scripts match');
  assert(contentMatches.includes('https://web.facebook.com/*'), 'Missing web.facebook.com content_scripts match');
  pass(
    'Suite 7 · Companion Extension Manifest Integrity',
    `MV3 v${manifest.version} covers all 9 first-class platforms + google.com/live.douyin.com/web.facebook.com`
  );

  console.log(`\nALL ${results.length} OFFLINE UNIT SUITES PASSED!`);
}

run()
  .catch((err) => {
    console.error('\n[UNIT FAIL]', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await new Promise((r) => setTimeout(r, 30));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });
