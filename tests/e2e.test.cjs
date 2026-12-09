'use strict';

const Module = require('node:module');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xcast-e2e-'));
const tmpData = path.join(tmpRoot, 'userData');
const tmpOut = path.join(tmpRoot, 'Downloads');
fs.mkdirSync(tmpData, { recursive: true });
fs.mkdirSync(tmpOut, { recursive: true });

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

const { AppStore, DEFAULT_SETTINGS } = require(path.join(projectRoot, 'dist-electron/store.js'));
const envMod = require(path.join(projectRoot, 'dist-electron/env.js'));
const { DownloadManager, parseMediaUrl } = require(path.join(projectRoot, 'dist-electron/ytdlp.js'));

const results = [];
function pass(name, detail) {
  results.push({ name, ok: true, detail });
  console.log(`[PASS] ${name}: ${detail}`);
}

async function run() {
  const store = new AppStore(tmpData);

  // E2E 1: Bundled Engines & Disk Check
  const env = await envMod.detectEnvironment(store.getSettings());
  assert(env.ytdlpPath && fs.existsSync(env.ytdlpPath), 'Bundled yt-dlp missing; run `npm run fetch:bin` first');
  assert(env.ffmpegPath && fs.existsSync(env.ffmpegPath), 'Bundled ffmpeg missing; run `npm run fetch:bin` first');
  assert(env.ffprobePath && fs.existsSync(env.ffprobePath), 'Bundled ffprobe missing; run `npm run fetch:bin` first');
  const disk = await envMod.getDiskSpace(tmpOut);
  assert(disk && disk.freeBytes > 0, 'Disk space check failed');
  pass(
    'E2E 1 · Bundled Engines & Disk Check',
    `yt-dlp=${env.ytdlpVersion} (${env.ytdlpSource}), ffmpeg=${env.ffmpegVersion}, free=${(disk.freeBytes / 1073741824).toFixed(1)}GB`
  );

  // E2E 2: Live Media Parsing (Public X Broadcast)
  const parseSettings = { ...DEFAULT_SETTINGS, downloadDir: tmpOut };
  const xInfo = await parseMediaUrl('https://x.com/i/broadcasts/1RJjpbWqAddKw?s=20', parseSettings);
  assert.strictEqual(xInfo.platform, 'x');
  assert(xInfo.formats.length > 0, 'Expected at least 1 format');
  pass(
    'E2E 2 · Live URL Parsing',
    `${xInfo.title.slice(0, 32)}... (${xInfo.formats.length} formats, top=${xInfo.formats[0].label})`
  );

  // E2E 3: Clipped 1080p/Lowest Video Download + Platform Subfolder + Standalone Cover .jpg
  store.saveSettings({
    downloadDir: tmpOut,
    subfolderByPlatform: true,
    preferH264: true,
    embedChapters: true,
    sponsorBlock: false,
    embedThumbnail: false,
    embedMetadata: true,
  });

  const manager = new DownloadManager(store);

  async function waitTask(taskId, timeoutMs = 60000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const cur = manager.listTasks().find((t) => t.id === taskId);
      if (cur && (cur.status === 'completed' || cur.status === 'failed')) {
        return cur;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    throw new Error(`Task ${taskId} timed out`);
  }

  const lowestVideoFmt = xInfo.formats[xInfo.formats.length - 1];
  const videoTask = await manager.startDownload({
    url: xInfo.webpageUrl || xInfo.url,
    title: 'E2E Clip Verification',
    uploader: xInfo.uploader,
    thumbnail: xInfo.thumbnail,
    platform: 'x',
    isLive: false,
    liveFromStart: false,
    formatId: lowestVideoFmt.formatId,
    formatLabel: lowestVideoFmt.label,
    audioOnly: false,
    hasVideoAndAudio: lowestVideoFmt.hasVideo && lowestVideoFmt.hasAudio,
    outputDir: tmpOut,
    clipStart: '00:00',
    clipEnd: '00:05',
    preferH264: true,
    embedChapters: true,
    saveThumbnailFile: true,
  });

  const finishedVideo = await waitTask(videoTask.id);
  if (finishedVideo.status !== 'completed') {
    throw new Error(`Video clip failed: ${finishedVideo.error} | logs: ${finishedVideo.logs.slice(-6).join(' // ')}`);
  }
  assert(finishedVideo.outputPath && fs.existsSync(finishedVideo.outputPath), 'Output mp4 missing');
  assert(finishedVideo.outputPath.includes(`${path.sep}X${path.sep}`), `Expected X subfolder, got ${finishedVideo.outputPath}`);

  const xDirFiles = fs.readdirSync(path.dirname(finishedVideo.outputPath));
  const jpgFile = xDirFiles.find((f) => /\.jpe?g$/i.test(f));
  assert(jpgFile, `Expected standalone .jpg thumbnail, found: ${xDirFiles.join(', ')}`);

  const probeJson = JSON.parse(
    execFileSync(
      env.ffprobePath,
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', finishedVideo.outputPath],
      { encoding: 'utf8' }
    )
  );
  const vDuration = Number(probeJson.format.duration || 0);
  assert(probeJson.streams.some((s) => s.codec_type === 'video'), 'Missing video stream');
  assert(probeJson.streams.some((s) => s.codec_type === 'audio'), 'Missing audio stream');
  assert(vDuration > 1 && vDuration <= 15, `Unexpected clipped duration: ${vDuration}s`);
  pass(
    'E2E 3 · Live Clip Download + Subfolder + Cover .jpg',
    `file=${path.basename(finishedVideo.outputPath)}, duration=${vDuration.toFixed(2)}s, cover=${jpgFile}`
  );

  // E2E 4: Audio-Only Export (MP3) with ffprobe validation
  const audioTask = await manager.startDownload({
    url: xInfo.webpageUrl || xInfo.url,
    title: 'E2E Audio Verification',
    uploader: xInfo.uploader,
    platform: 'x',
    isLive: false,
    liveFromStart: false,
    formatId: 'bestaudio',
    formatLabel: 'Audio Only (MP3)',
    audioOnly: true,
    outputDir: tmpOut,
    clipStart: '00:00',
    clipEnd: '00:05',
    audioFormatOverride: 'mp3',
    forceDuplicate: true,
  });

  const finishedAudio = await waitTask(audioTask.id);
  if (finishedAudio.status !== 'completed') {
    throw new Error(`Audio export failed: ${finishedAudio.error} | logs: ${finishedAudio.logs.slice(-6).join(' // ')}`);
  }
  assert(
    finishedAudio.outputPath && /\.mp3$/i.test(finishedAudio.outputPath) && fs.existsSync(finishedAudio.outputPath),
    `Expected .mp3 output, got ${finishedAudio.outputPath}`
  );
  const audioProbe = JSON.parse(
    execFileSync(env.ffprobePath, ['-v', 'quiet', '-print_format', 'json', '-show_streams', finishedAudio.outputPath], {
      encoding: 'utf8',
    })
  );
  assert(audioProbe.streams.some((s) => s.codec_type === 'audio' && s.codec_name === 'mp3'), 'Invalid mp3 stream');
  pass('E2E 4 · Live Audio Export (MP3)', `file=${path.basename(finishedAudio.outputPath)}, codec=mp3`);

  // E2E 5: Batch Retry Interrupted & Failed Tasks
  await manager.shutdownAll();
  const now = Date.now();
  store.setTasks(
    [
      ...store.getTasks(),
      {
        id: 'e2e-failed-1',
        url: 'https://x.com/test/status/1',
        title: 'Failed Task',
        uploader: 'Test',
        isLive: false,
        liveFromStart: false,
        formatId: 'best',
        formatLabel: 'best',
        audioOnly: false,
        outputDir: tmpOut,
        status: 'failed',
        progress: 10,
        logs: [],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'e2e-interrupted-2',
        url: 'https://x.com/test/status/2',
        title: 'Interrupted Task',
        uploader: 'Test',
        isLive: false,
        liveFromStart: false,
        formatId: 'best',
        formatLabel: 'best',
        audioOnly: false,
        outputDir: tmpOut,
        status: 'paused',
        progress: 25,
        error: '上次应用退出时任务已中断，可点击重试继续下载',
        logs: [],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'e2e-manual-canceled-3',
        url: 'https://x.com/test/status/3',
        title: 'Manually Canceled Task',
        uploader: 'Test',
        isLive: false,
        liveFromStart: false,
        formatId: 'best',
        formatLabel: 'best',
        audioOnly: false,
        outputDir: tmpOut,
        status: 'canceled',
        progress: 15,
        logs: [],
        createdAt: now,
        updatedAt: now,
      },
    ],
    true
  );
  store.flushSync();

  const manager2 = new DownloadManager(store);
  const retriedCount = await manager2.retryAllInterrupted();
  assert.strictEqual(retriedCount, 2, `Expected 2 retried tasks (failed + interrupted), got ${retriedCount}`);
  const manualCanceled = manager2.listTasks().find((t) => t.id === 'e2e-manual-canceled-3');
  assert.strictEqual(manualCanceled?.status, 'canceled', 'Manually canceled task must remain canceled');
  await manager2.cancelTask('e2e-failed-1').catch(() => {});
  await manager2.cancelTask('e2e-interrupted-2').catch(() => {});
  await manager2.shutdownAll();
  store.flushSync();
  pass('E2E 5 · Batch Retry Interrupted/Failed Tasks', `re-queued ${retriedCount} interrupted/failed tasks (skipped manual cancel)`);

  console.log(`\nALL ${results.length} LIVE E2E SUITES PASSED!`);
}

run()
  .catch((err) => {
    console.error('\n[E2E FAIL]', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await new Promise((r) => setTimeout(r, 30));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });
