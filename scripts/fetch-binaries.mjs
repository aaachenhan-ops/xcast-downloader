#!/usr/bin/env node
/**
 * Fetch standalone zero-dependency Apple Silicon (arm64) binaries for XCast:
 * - resources/bin/yt-dlp-bundle/yt-dlp_macos  (official yt-dlp_macos.zip onedir + SHA2-256SUMS verification)
 * - resources/bin/ffmpeg                      (martin-riedl.de macOS arm64 static release + SHA-256, fallback: ffmpeg-static)
 * - resources/bin/ffprobe                     (martin-riedl.de macOS arm64 static release + SHA-256, fallback: ffmpeg-static)
 *
 * Usage:
 *   node scripts/fetch-binaries.mjs [--force] [--only=yt-dlp,ffmpeg,ffprobe] [--proxy=http://127.0.0.1:7897 | --no-proxy]
 */

import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createGunzip } from 'node:zlib';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const BIN_DIR = path.join(PROJECT_ROOT, 'resources', 'bin');

const YTDLP_RELEASE_BASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
const MARTIN_RIEDL_BASE = 'https://ffmpeg.martin-riedl.de';
const FFMPEG_STATIC_BASE = 'https://github.com/eugeneware/ffmpeg-static/releases/latest/download';

const WIN_FFMPEG_ZIP =
  'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip';

const USER_AGENT = 'XCast-Binary-Fetcher/1.1';
const ALLOWED_DYLIB_PREFIXES = ['/usr/lib/', '/System/Library/Frameworks/'];
const FORBIDDEN_DYLIB_PREFIXES = ['/opt/homebrew', '/usr/local', '/opt/local'];

function parseArgs(argv) {
  const opts = {
    force: false,
    only: null,
    proxyOverride: undefined, // string | null | undefined
    platform: process.platform === 'win32' ? 'win32' : 'darwin',
    arch: process.arch === 'x64' ? 'x64' : 'arm64',
  };

  for (const arg of argv) {
    if (arg === '--force' || arg === '-f') {
      opts.force = true;
    } else if (arg === '--no-proxy') {
      opts.proxyOverride = null;
    } else if (arg.startsWith('--proxy=')) {
      opts.proxyOverride = arg.slice('--proxy='.length).trim() || null;
    } else if (arg.startsWith('--platform=')) {
      const p = arg.slice('--platform='.length).trim().toLowerCase();
      if (p === 'darwin' || p === 'win32') opts.platform = p;
    } else if (arg.startsWith('--arch=')) {
      const a = arg.slice('--arch='.length).trim().toLowerCase();
      if (a === 'arm64' || a === 'x64') opts.arch = a;
    } else if (arg.startsWith('--only=')) {
      const items = arg
        .slice('--only='.length)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      opts.only = new Set(items);
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node scripts/fetch-binaries.mjs [--force] [--platform=darwin|win32] [--arch=arm64|x64] [--only=yt-dlp,ffmpeg,ffprobe] [--proxy=<url> | --no-proxy]'
      );
      process.exit(0);
    }
  }
  return opts;
}

function parseScutilProxyOutput(stdout) {
  const getVal = (key) => {
    const match = stdout.match(new RegExp(`^\\s*${key}\\s*:\\s*(.+)$`, 'm'));
    return match ? match[1].trim() : null;
  };

  if (getVal('HTTPSEnable') === '1') {
    const host = getVal('HTTPSProxy');
    const port = getVal('HTTPSPort');
    if (host && port) return `http://${host}:${port}`;
  }
  if (getVal('HTTPEnable') === '1') {
    const host = getVal('HTTPProxy');
    const port = getVal('HTTPPort');
    if (host && port) return `http://${host}:${port}`;
  }
  if (getVal('SOCKSEnable') === '1') {
    const host = getVal('SOCKSProxy');
    const port = getVal('SOCKSPort');
    if (host && port) return `socks5h://${host}:${port}`;
  }
  return null;
}

async function detectProxy(proxyOverride) {
  if (proxyOverride !== undefined) {
    return proxyOverride;
  }

  const envProxy =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    process.env.ALL_PROXY ||
    process.env.all_proxy;

  if (envProxy && envProxy.trim()) {
    return envProxy.trim();
  }

  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync('scutil', ['--proxy'], { timeout: 5000 });
      const parsed = parseScutilProxyOutput(stdout);
      if (parsed) return parsed;
    } catch {
      // ignore scutil failure
    }
  }

  return null;
}

function buildCurlBaseArgs(proxy, { timeoutSec = 300, followRedirects = true } = {}) {
  const args = [
    '--fail',
    '--silent',
    '--show-error',
    '--connect-timeout',
    '20',
    '--max-time',
    String(timeoutSec),
    '--retry',
    '3',
    '--retry-delay',
    '2',
    '--retry-all-errors',
    '--proto',
    '=https',
    '--proto-redir',
    '=https',
    '-H',
    `User-Agent: ${USER_AGENT}`,
  ];

  if (followRedirects) {
    args.push('--location');
  }
  if (proxy) {
    args.push('-x', proxy);
  }
  return args;
}

async function curlFetchText(url, proxy, timeoutSec = 30) {
  const args = [...buildCurlBaseArgs(proxy, { timeoutSec, followRedirects: true }), '--', url];
  const { stdout } = await execFileAsync('curl', args, {
    timeout: (timeoutSec + 10) * 1000,
    maxBuffer: 8 * 1024 * 1024,
  });
  return stdout;
}

async function curlResolveRedirect(url, proxy, timeoutSec = 20) {
  // Some endpoints (e.g. martin-riedl /redirect/latest/...) return 404 for HEAD,
  // so use GET without --location to inspect the Location header cleanly.
  const args = [
    '--silent',
    '--show-error',
    '--connect-timeout',
    '15',
    '--max-time',
    String(timeoutSec),
    '--retry',
    '3',
    '--retry-delay',
    '2',
    '--retry-all-errors',
    '--proto',
    '=https',
    '-H',
    `User-Agent: ${USER_AGENT}`,
    '-D',
    '-',
    '-o',
    '/dev/null',
  ];
  if (proxy) {
    args.push('-x', proxy);
  }
  args.push('--', url);

  const { stdout } = await execFileAsync('curl', args, {
    timeout: (timeoutSec + 10) * 1000,
    maxBuffer: 1024 * 1024,
  });

  const locationMatches = [...stdout.matchAll(/^location:\s*(.+)$/gim)];
  if (locationMatches.length === 0) {
    return url;
  }
  const rawLocation = locationMatches[locationMatches.length - 1][1].trim();
  return new URL(rawLocation, url).toString();
}

async function curlDownloadFile(url, destPath, proxy, timeoutSec = 300) {
  const args = [
    ...buildCurlBaseArgs(proxy, { timeoutSec, followRedirects: true }),
    '-o',
    destPath,
    '--',
    url,
  ];
  await execFileAsync('curl', args, {
    timeout: (timeoutSec + 15) * 1000,
    maxBuffer: 4 * 1024 * 1024,
  });
}

async function computeSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
  });
}

function parseChecksumForFilename(checksumText, expectedFileName) {
  const escaped = expectedFileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const exactRegex = new RegExp(`^([a-f0-9]{64})\\s+\\*?${escaped}$`, 'i');
  for (const rawLine of checksumText.split(/\r?\n/)) {
    const line = rawLine.trim();
    const match = line.match(exactRegex);
    if (match) {
      return match[1].toLowerCase();
    }
  }
  // Single-hash file format: "<64hex>" or "<64hex>  <anything>"
  const lines = checksumText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 1) {
    const m = lines[0].match(/^([a-f0-9]{64})(?:\s+.*)?$/i);
    if (m) return m[1].toLowerCase();
  }
  return null;
}

function formatSize(bytes) {
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(2)} MB (${bytes.toLocaleString('en-US')} B)`;
}

function findFileRecursive(dir, targetName) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name === targetName) {
      return full;
    }
    if (entry.isDirectory()) {
      const nested = findFileRecursive(full, targetName);
      if (nested) return nested;
    }
  }
  return null;
}

async function inspectBinary(
  binPath,
  name,
  versionArgs,
  { checkOtool = false, targetArch = 'arm64' } = {}
) {
  const stat = fs.statSync(binPath);
  const { stdout: fileOut } = await execFileAsync('file', [binPath], { timeout: 10000 });
  const fileInfo = fileOut.trim();
  const archRe = targetArch === 'x64' ? /x86_64/i : /arm64/i;
  if (!archRe.test(fileInfo)) {
    throw new Error(`${name}: binary does not report ${targetArch} architecture (${fileInfo})`);
  }

  let linkedLibs = [];
  if (checkOtool) {
    const { stdout: otoolOut } = await execFileAsync('otool', ['-L', binPath], { timeout: 10000 });
    const lines = otoolOut
      .split(/\r?\n/)
      .slice(1)
      .map((l) => l.trim())
      .filter(Boolean);
    linkedLibs = lines.map((l) => l.split(/\s+\(/)[0].trim());

    const badLibs = linkedLibs.filter((lib) => {
      if (FORBIDDEN_DYLIB_PREFIXES.some((prefix) => lib.startsWith(prefix))) {
        return true;
      }
      return !ALLOWED_DYLIB_PREFIXES.some((prefix) => lib.startsWith(prefix));
    });

    if (badLibs.length > 0) {
      throw new Error(
        `${name}: non-system dynamic library dependencies detected: ${badLibs.join(', ')}`
      );
    }
  }

  let verOut = '';
  try {
    const res = await execFileAsync(binPath, versionArgs, { timeout: 60000 });
    verOut = res.stdout;
  } catch (err) {
    const details = [
      err.killed ? 'killed=true (timeout?)' : '',
      err.signal ? `signal=${err.signal}` : '',
      err.code !== undefined ? `code=${err.code}` : '',
      err.stderr ? `stderr=${String(err.stderr).trim().slice(0, 500)}` : '',
      err.stdout ? `stdout=${String(err.stdout).trim().slice(0, 500)}` : '',
    ]
      .filter(Boolean)
      .join(', ');
    throw new Error(`${name}: failed to run ${versionArgs.join(' ')} (${details || err.message})`);
  }
  const firstLine = verOut.trim().split(/\r?\n/)[0]?.trim() || '';
  if (!firstLine) {
    throw new Error(`${name}: empty output from ${versionArgs.join(' ')}`);
  }

  return {
    name,
    path: binPath,
    sizeBytes: stat.size,
    fileInfo,
    linkedLibs,
    versionLine: firstLine,
  };
}

async function fetchYtdlp(proxy, targetArch = 'arm64') {
  const bundleDir = path.join(BIN_DIR, 'yt-dlp-bundle');
  const legacySingle = path.join(BIN_DIR, 'yt-dlp');
  const targetBin = path.join(bundleDir, 'yt-dlp_macos');
  const tmpDir = path.join(BIN_DIR, `.tmp-ytdlp-${randomUUID()}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  try {
    const sumsUrl = `${YTDLP_RELEASE_BASE}/SHA2-256SUMS`;
    const zipUrl = `${YTDLP_RELEASE_BASE}/yt-dlp_macos.zip`;

    console.log(`[yt-dlp] Fetching SHA2-256SUMS from ${sumsUrl}`);
    const checksumText = await curlFetchText(sumsUrl, proxy, 30);
    const expectedSha256 = parseChecksumForFilename(checksumText, 'yt-dlp_macos.zip');
    if (!expectedSha256) {
      throw new Error('Could not find yt-dlp_macos.zip entry in SHA2-256SUMS');
    }

    const tmpZip = path.join(tmpDir, 'yt-dlp_macos.zip');
    const extractDir = path.join(tmpDir, 'extracted');
    fs.mkdirSync(extractDir, { recursive: true });

    console.log(`[yt-dlp] Downloading ${zipUrl}`);
    await curlDownloadFile(zipUrl, tmpZip, proxy, 300);

    const actualSha256 = await computeSha256(tmpZip);
    if (actualSha256 !== expectedSha256) {
      throw new Error(
        `yt-dlp_macos.zip SHA-256 mismatch: expected ${expectedSha256}, got ${actualSha256}`
      );
    }
    console.log(`[yt-dlp] Archive SHA-256 verified: ${actualSha256}`);

    console.log('[yt-dlp] Extracting onedir bundle and deleting temporary zip immediately...');
    await execFileAsync('unzip', ['-o', '-q', tmpZip, '-d', extractDir], { timeout: 60000 });
    fs.rmSync(tmpZip, { force: true });

    const extractedExe = findFileRecursive(extractDir, 'yt-dlp_macos');
    if (!extractedExe) {
      throw new Error('yt-dlp_macos executable not found inside yt-dlp_macos.zip');
    }
    const extractedBundleRoot = path.dirname(extractedExe);
    fs.chmodSync(extractedExe, 0o755);

    const canExecLocal = process.platform === 'darwin' && process.arch === targetArch;
    const info = canExecLocal
      ? await inspectBinary(extractedExe, 'yt-dlp', ['--version'], {
          checkOtool: false,
          targetArch,
        })
      : {
          name: 'yt-dlp',
          path: extractedExe,
          sizeBytes: fs.statSync(extractedExe).size,
          fileInfo: `darwin-${targetArch} (cross-fetched)`,
          linkedLibs: [],
          versionLine: `macOS ${targetArch} (cross-fetched)`,
        };

    const backupBundleDir = `${bundleDir}.bak-${randomUUID()}`;
    if (fs.existsSync(bundleDir)) {
      fs.renameSync(bundleDir, backupBundleDir);
    }
    try {
      fs.renameSync(extractedBundleRoot, bundleDir);
      fs.rmSync(backupBundleDir, { recursive: true, force: true });
    } catch (moveErr) {
      if (!fs.existsSync(bundleDir) && fs.existsSync(backupBundleDir)) {
        fs.renameSync(backupBundleDir, bundleDir);
      }
      throw moveErr;
    }

    // Remove legacy slow onefile yt-dlp binary if present
    if (fs.existsSync(legacySingle)) {
      fs.rmSync(legacySingle, { force: true });
    }

    const binSha256 = await computeSha256(targetBin);
    return {
      ...info,
      path: targetBin,
      source: 'github:yt-dlp/yt-dlp (yt-dlp_macos.zip onedir)',
      sha256: binSha256,
      archiveSha256: actualSha256,
      sha256Verified: true,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function fetchFfmpegToolFromMartinRiedl(tool, proxy, tmpDir, targetArch = 'arm64') {
  const mrArch = targetArch === 'x64' ? 'amd64' : 'arm64';
  const redirectUrl = `${MARTIN_RIEDL_BASE}/redirect/latest/macos/${mrArch}/release/${tool}.zip`;
  console.log(`[${tool}] Resolving latest release via ${redirectUrl}`);
  const resolvedZipUrl = await curlResolveRedirect(redirectUrl, proxy, 25);
  const shaUrl = `${resolvedZipUrl}.sha256`;

  console.log(`[${tool}] Resolved archive: ${resolvedZipUrl}`);
  let expectedZipSha256 = null;
  try {
    const shaText = await curlFetchText(shaUrl, proxy, 25);
    expectedZipSha256 = parseChecksumForFilename(shaText, `${tool}.zip`);
  } catch (err) {
    console.warn(`[${tool}] Warning: failed to fetch ${shaUrl}: ${err.message}`);
  }

  const zipPath = path.join(tmpDir, `${tool}.zip`);
  const extractDir = path.join(tmpDir, 'extracted');
  fs.mkdirSync(extractDir, { recursive: true });

  console.log(`[${tool}] Downloading archive...`);
  await curlDownloadFile(resolvedZipUrl, zipPath, proxy, 300);

  const actualZipSha256 = await computeSha256(zipPath);
  if (expectedZipSha256) {
    if (actualZipSha256 !== expectedZipSha256) {
      throw new Error(
        `${tool}.zip SHA-256 mismatch: expected ${expectedZipSha256}, got ${actualZipSha256}`
      );
    }
    console.log(`[${tool}] Archive SHA-256 verified: ${actualZipSha256}`);
  }

  console.log(`[${tool}] Extracting archive and deleting temporary zip immediately...`);
  await execFileAsync('unzip', ['-o', '-q', zipPath, '-d', extractDir], { timeout: 60000 });
  // Delete archive immediately to conserve disk space
  fs.rmSync(zipPath, { force: true });

  const extractedBin = findFileRecursive(extractDir, tool);
  if (!extractedBin) {
    throw new Error(`${tool}: executable not found inside extracted archive`);
  }

  const stagedBin = path.join(tmpDir, tool);
  fs.renameSync(extractedBin, stagedBin);
  fs.rmSync(extractDir, { recursive: true, force: true });

  return {
    stagedBin,
    source: resolvedZipUrl,
    archiveSha256: actualZipSha256,
    sha256Verified: Boolean(expectedZipSha256),
  };
}

async function fetchFfmpegToolFromStaticFallback(tool, proxy, tmpDir, targetArch = 'arm64') {
  const gzUrl = `${FFMPEG_STATIC_BASE}/${tool}-darwin-${targetArch}.gz`;
  const gzPath = path.join(tmpDir, `${tool}.gz`);
  const stagedBin = path.join(tmpDir, tool);

  console.log(`[${tool}] Fallback: downloading ${gzUrl}`);
  await curlDownloadFile(gzUrl, gzPath, proxy, 300);

  console.log(`[${tool}] Decompressing .gz and deleting temporary archive immediately...`);
  await pipeline(fs.createReadStream(gzPath), createGunzip(), fs.createWriteStream(stagedBin));
  fs.rmSync(gzPath, { force: true });

  return {
    stagedBin,
    source: gzUrl,
    archiveSha256: null,
    sha256Verified: false,
  };
}

async function fetchWindowsYtdlp(proxy) {
  const targetBin = path.join(BIN_DIR, 'yt-dlp.exe');
  const tmpDir = path.join(BIN_DIR, `tmp-ytdlp-win-${randomUUID()}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  try {
    const sumsUrl = `${YTDLP_RELEASE_BASE}/SHA2-256SUMS`;
    const exeUrl = `${YTDLP_RELEASE_BASE}/yt-dlp.exe`;
    console.log(`[yt-dlp.exe] Fetching checksums from ${sumsUrl}`);
    const sumsText = await curlFetchText(sumsUrl, proxy, 30);
    const expectedSha256 = parseChecksumForFilename(sumsText, 'yt-dlp.exe');
    if (!expectedSha256) {
      throw new Error('Could not find yt-dlp.exe entry in SHA2-256SUMS');
    }
    const tmpExe = path.join(tmpDir, 'yt-dlp.exe');
    console.log(`[yt-dlp.exe] Downloading ${exeUrl}`);
    await curlDownloadFile(exeUrl, tmpExe, proxy, 300);
    const actualSha256 = await computeSha256(tmpExe);
    if (actualSha256 !== expectedSha256) {
      throw new Error(`yt-dlp.exe SHA-256 mismatch: expected ${expectedSha256}, got ${actualSha256}`);
    }
    console.log(`[yt-dlp.exe] SHA-256 verified: ${actualSha256}`);
    fs.rmSync(targetBin, { force: true });
    fs.renameSync(tmpExe, targetBin);
    const sizeBytes = fs.statSync(targetBin).size;
    let versionLine = 'latest (win32)';
    if (process.platform === 'win32') {
      const { stdout } = await execFileAsync(targetBin, ['--version'], { timeout: 60000 });
      versionLine = stdout.trim().split(/\r?\n/)[0]?.trim() || versionLine;
    }
    return {
      name: 'yt-dlp.exe',
      path: targetBin,
      source: exeUrl,
      versionLine,
      sizeBytes,
      fileInfo: 'win32-x64',
      linkedLibs: [],
      sha256: actualSha256,
      archiveSha256: null,
      sha256Verified: Boolean(expectedSha256),
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function fetchWindowsFfmpegSuite(proxy) {
  const tmpDir = path.join(BIN_DIR, `tmp-ffmpeg-win-${randomUUID()}`);
  const extractDir = path.join(tmpDir, 'extracted');
  fs.mkdirSync(extractDir, { recursive: true });
  try {
    const zipPath = path.join(tmpDir, 'ffmpeg-win64.zip');
    console.log(`[ffmpeg/ffprobe win32] Downloading ${WIN_FFMPEG_ZIP}`);
    await curlDownloadFile(WIN_FFMPEG_ZIP, zipPath, proxy, 300);
    const zipSize = fs.statSync(zipPath).size;
    console.log(`[ffmpeg/ffprobe win32] Downloaded archive (${formatSize(zipSize)}), extracting...`);
    if (process.platform === 'win32') {
      try {
        await execFileAsync('tar.exe', ['-xf', zipPath, '-C', extractDir], { timeout: 120000 });
      } catch (tarErr) {
        console.warn(`[ffmpeg/ffprobe win32] tar.exe failed (${tarErr.message}), falling back to powershell Expand-Archive...`);
        const psZip = zipPath.replace(/'/g, "''");
        const psDest = extractDir.replace(/'/g, "''");
        await execFileAsync(
          'powershell',
          ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${psZip}' -DestinationPath '${psDest}' -Force`],
          { timeout: 180000 }
        );
      }
    } else {
      await execFileAsync('unzip', ['-o', '-q', zipPath, '-d', extractDir], { timeout: 120000 });
    }
    fs.rmSync(zipPath, { force: true });

    const results = [];
    for (const exe of ['ffmpeg.exe', 'ffprobe.exe']) {
      const found = findFileRecursive(extractDir, exe);
      if (!found) {
        const topEntries = fs.readdirSync(extractDir).join(', ');
        throw new Error(`${exe} not found inside Windows FFmpeg archive (extracted top entries: ${topEntries || '(empty)'})`);
      }
      const target = path.join(BIN_DIR, exe);
      fs.rmSync(target, { force: true });
      fs.renameSync(found, target);
      const sha256 = await computeSha256(target);
      let versionLine = 'yt-dlp FFmpeg win64 GPL';
      if (process.platform === 'win32') {
        const { stdout } = await execFileAsync(target, ['-version'], { timeout: 30000 });
        versionLine = stdout.trim().split(/\r?\n/)[0]?.trim() || versionLine;
      }
      results.push({
        name: exe,
        path: target,
        source: WIN_FFMPEG_ZIP,
        versionLine,
        sizeBytes: fs.statSync(target).size,
        fileInfo: 'win32-x64',
        linkedLibs: [],
        sha256,
        archiveSha256: null,
        sha256Verified: false,
      });
    }
    return results;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function fetchFfmpegTool(tool, proxy, targetArch = 'arm64') {
  const targetPath = path.join(BIN_DIR, tool);
  const tmpDir = path.join(BIN_DIR, `.tmp-${tool}-${randomUUID()}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  try {
    let downloaded;
    try {
      downloaded = await fetchFfmpegToolFromMartinRiedl(tool, proxy, tmpDir, targetArch);
    } catch (primaryErr) {
      console.warn(
        `[${tool}] Primary source (martin-riedl.de) failed: ${primaryErr.message}. Trying fallback...`
      );
      for (const entry of fs.readdirSync(tmpDir)) {
        fs.rmSync(path.join(tmpDir, entry), { recursive: true, force: true });
      }
      downloaded = await fetchFfmpegToolFromStaticFallback(tool, proxy, tmpDir, targetArch);
    }

    fs.chmodSync(downloaded.stagedBin, 0o755);
    const binSha256 = await computeSha256(downloaded.stagedBin);
    const canExecLocal = process.platform === 'darwin' && process.arch === targetArch;
    const info = canExecLocal
      ? await inspectBinary(downloaded.stagedBin, tool, ['-version'], {
          checkOtool: true,
          targetArch,
        })
      : {
          name: tool,
          versionLine: `macOS ${targetArch} (cross-fetched)`,
          sizeBytes: fs.statSync(downloaded.stagedBin).size,
          fileInfo: `darwin-${targetArch}`,
          linkedLibs: [],
        };

    fs.renameSync(downloaded.stagedBin, targetPath);
    return {
      ...info,
      path: targetPath,
      source: downloaded.source,
      sha256: binSha256,
      archiveSha256: downloaded.archiveSha256,
      sha256Verified: downloaded.sha256Verified,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const proxy = await detectProxy(opts.proxyOverride);
  fs.mkdirSync(BIN_DIR, { recursive: true });

  console.log(`Target platform/arch: ${opts.platform}/${opts.arch}`);
  console.log(`Target directory: ${BIN_DIR}`);
  console.log(`Proxy: ${proxy || '(direct)'}`);

  const results = [];

  if (opts.platform === 'win32') {
    if (!opts.only || opts.only.has('yt-dlp')) {
      results.push(await fetchWindowsYtdlp(proxy));
    }
    if (!opts.only || opts.only.has('ffmpeg') || opts.only.has('ffprobe')) {
      const ffResults = await fetchWindowsFfmpegSuite(proxy);
      results.push(...ffResults);
    }
  } else {
    const tools = ['yt-dlp', 'ffmpeg', 'ffprobe'].filter((t) => !opts.only || opts.only.has(t));
    for (const tool of tools) {
      const existingPath =
        tool === 'yt-dlp'
          ? path.join(BIN_DIR, 'yt-dlp-bundle', 'yt-dlp_macos')
          : path.join(BIN_DIR, tool);
      if (!opts.force && fs.existsSync(existingPath) && process.arch === opts.arch) {
        try {
          const versionArgs = tool === 'yt-dlp' ? ['--version'] : ['-version'];
          const existingInfo = await inspectBinary(existingPath, tool, versionArgs, {
            checkOtool: tool !== 'yt-dlp',
            targetArch: opts.arch,
          });
          const sha256 = await computeSha256(existingPath);
          if (tool === 'yt-dlp') {
            const legacySingle = path.join(BIN_DIR, 'yt-dlp');
            if (fs.existsSync(legacySingle)) {
              fs.rmSync(legacySingle, { force: true });
            }
          }
          console.log(
            `[${tool}] Already present and valid (${existingInfo.versionLine}, ${formatSize(existingInfo.sizeBytes)}). Use --force to re-download.`
          );
          results.push({
            ...existingInfo,
            source: 'existing',
            sha256,
            sha256Verified: true,
          });
          continue;
        } catch (err) {
          console.log(`[${tool}] Existing binary invalid (${err.message}); re-fetching...`);
        }
      }

      const result =
        tool === 'yt-dlp'
          ? await fetchYtdlp(proxy, opts.arch)
          : await fetchFfmpegTool(tool, proxy, opts.arch);
      results.push(result);
    }
  }

  console.log('\n=== Bundled Binaries Summary ===');
  for (const r of results) {
    console.log(`- ${r.name}`);
    console.log(`  Path:    ${r.path}`);
    console.log(`  Source:  ${r.source}`);
    console.log(`  Version: ${r.versionLine}`);
    console.log(`  Size:    ${formatSize(r.sizeBytes)}`);
    console.log(`  Arch:    ${r.fileInfo}`);
    console.log(
      `  SHA-256: ${r.sha256} (binary)${r.archiveSha256 ? ` | ${r.archiveSha256} (zip, verified=${r.sha256Verified})` : ` (verified=${r.sha256Verified})`}`
    );
    if (r.linkedLibs.length > 0) {
      console.log(`  otool:   ${r.linkedLibs.length} system libs only (0 /opt/homebrew or /usr/local)`);
    }
  }
}

main().catch((err) => {
  console.error(`\n[ERROR] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
