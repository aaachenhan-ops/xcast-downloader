import { ChildProcess, execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { app, session } from 'electron';
import { logger } from './logger';
import { getDataDir } from './store';
import {
  AppSettings,
  BinarySource,
  DiskSpaceInfo,
  EnvironmentInfo,
  ProxyMode,
  YtdlpUpdateInfo,
  YtdlpUpgradeEvent,
  YtdlpUpgradeResult,
} from './types';

const execFileAsync = promisify(execFile);

const YTDLP_OUTDATED_DAYS = 45;
const YTDLP_LATEST_RELEASE_API = 'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest';

const PROXY_ENV_KEYS_LOWER = new Set([
  'http_proxy',
  'https_proxy',
  'all_proxy',
  'ftp_proxy',
  'no_proxy',
]);

const staleManagedYtdlpFingerprints = new Set<string>();

function getBinaryFingerprint(filePath: string): string | null {
  try {
    const stat = fs.statSync(filePath);
    return `${filePath}|${stat.size}|${Math.trunc(stat.mtimeMs)}`;
  } catch {
    return null;
  }
}

function cleanupStaleUpgradeBackups(): void {
  try {
    const binDir = getManagedBinDir();
    if (!fs.existsSync(binDir)) return;
    for (const entry of fs.readdirSync(binDir)) {
      if (
        entry.startsWith('.yt-dlp-bak-') ||
        entry.startsWith('.ytdlp-bundle-bak-') ||
        entry.startsWith('.ytdlp-upgrade-')
      ) {
        try {
          fs.rmSync(path.join(binDir, entry), { recursive: true, force: true });
        } catch {
          // ignore locked files still in use on Windows
        }
      }
    }
  } catch {
    // ignore cleanup errors
  }
}

const KNOWN_BROWSERS: Array<{ appName: string; id: string }> = [
  { appName: 'Google Chrome.app', id: 'chrome' },
  { appName: 'Microsoft Edge.app', id: 'edge' },
  { appName: 'Safari.app', id: 'safari' },
  { appName: 'Brave Browser.app', id: 'brave' },
  { appName: 'Firefox.app', id: 'firefox' },
  { appName: 'Vivaldi.app', id: 'vivaldi' },
];

const LOCAL_APP_DATA = process.env.LOCALAPPDATA?.trim() || '';

const KNOWN_BROWSERS_WIN: Array<{ id: string; paths: string[] }> = [
  {
    id: 'chrome',
    paths: [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      ...(LOCAL_APP_DATA ? [path.join(LOCAL_APP_DATA, 'Google', 'Chrome', 'Application', 'chrome.exe')] : []),
    ],
  },
  {
    id: 'edge',
    paths: [
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    ],
  },
  {
    id: 'brave',
    paths: [
      'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
      ...(LOCAL_APP_DATA
        ? [path.join(LOCAL_APP_DATA, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')]
        : []),
    ],
  },
  {
    id: 'firefox',
    paths: [
      'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
      'C:\\Program Files (x86)\\Mozilla Firefox\\firefox.exe',
    ],
  },
  {
    id: 'vivaldi',
    paths: [
      ...(LOCAL_APP_DATA ? [path.join(LOCAL_APP_DATA, 'Vivaldi', 'Application', 'vivaldi.exe')] : []),
      'C:\\Program Files\\Vivaldi\\Application\\vivaldi.exe',
    ],
  },
];

function platformExeName(name: string): string {
  if (process.platform === 'win32' && !name.toLowerCase().endsWith('.exe')) {
    return `${name}.exe`;
  }
  return name;
}

export function getManagedBinDir(): string {
  return path.join(getDataDir(), 'bin');
}

export function resolveYtdlpInDir(dir: string): string | null {
  if (process.platform === 'win32') {
    const winExe = path.join(dir, 'yt-dlp.exe');
    if (isExecutable(winExe)) {
      return winExe;
    }
    const winOnedir = path.join(dir, 'yt-dlp-bundle', 'yt-dlp.exe');
    if (isExecutable(winOnedir)) {
      return winOnedir;
    }
    return null;
  }
  const onedirExe = path.join(dir, 'yt-dlp-bundle', 'yt-dlp_macos');
  if (isExecutable(onedirExe)) {
    return onedirExe;
  }
  const singleExe = path.join(dir, 'yt-dlp');
  if (isExecutable(singleExe)) {
    return singleExe;
  }
  return null;
}

export function getManagedYtdlpBundleDir(): string {
  return path.join(getManagedBinDir(), 'yt-dlp-bundle');
}

export function getManagedYtdlpPath(): string {
  if (process.platform === 'win32') {
    return path.join(getManagedBinDir(), 'yt-dlp.exe');
  }
  return path.join(getManagedYtdlpBundleDir(), 'yt-dlp_macos');
}

export function getBundledBinDir(): string {
  if (app && typeof app === 'object' && app.isPackaged && typeof process.resourcesPath === 'string') {
    return path.join(process.resourcesPath, 'bin');
  }
  return path.join(__dirname, '../resources/bin');
}

export function getExtensionDir(): string {
  if (app && typeof app === 'object' && app.isPackaged && typeof process.resourcesPath === 'string') {
    return path.join(process.resourcesPath, 'browser-extension');
  }
  return path.join(__dirname, '../browser-extension');
}

function isExecutable(filePath: string): boolean {
  try {
    if (!filePath) return false;
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function getPythonFrameworkBins(): string[] {
  const base = '/Library/Frameworks/Python.framework/Versions';
  try {
    if (!fs.existsSync(base)) return [];
    const versions = fs
      .readdirSync(base)
      .filter((v) => /^\d+\.\d+/.test(v))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    return versions.map((v) => path.join(base, v, 'bin'));
  } catch {
    return [];
  }
}

export function findBinaryWithSource(
  name: string,
  customPath?: string
): { path: string | null; source: BinarySource } {
  const binName = platformExeName(name);

  // Priority 1: User-specified custom binary path
  if (customPath?.trim() && isExecutable(customPath.trim())) {
    return { path: customPath.trim(), source: 'custom' };
  }

  // Priority 2: Managed auto-upgraded binary in userData/bin
  // Priority 3: Bundled zero-dependency binary shipped inside app resources/bin
  // If detectEnvironment already verified that bundled yt-dlp is newer than a stale managed copy,
  // prefer bundled so client upgrades are not shadowed by an older userData/bin binary.
  const managed =
    name === 'yt-dlp' ? resolveYtdlpInDir(getManagedBinDir()) : path.join(getManagedBinDir(), binName);
  const bundled =
    name === 'yt-dlp' ? resolveYtdlpInDir(getBundledBinDir()) : path.join(getBundledBinDir(), binName);
  const managedOk = Boolean(managed && isExecutable(managed));
  const bundledOk = Boolean(bundled && isExecutable(bundled));

  if (managedOk && managed) {
    const fp = name === 'yt-dlp' ? getBinaryFingerprint(managed) : null;
    const isStaleManaged = Boolean(fp && bundledOk && staleManagedYtdlpFingerprints.has(fp));
    if (!isStaleManaged) {
      return { path: managed, source: 'managed' };
    }
  }

  if (bundledOk && bundled) {
    return { path: bundled, source: 'bundled' };
  }

  // Priority 4: System installed binary
  const home = os.homedir();
  const winLocalAppData = process.env.LOCALAPPDATA?.trim() || '';
  const candidates: string[] =
    process.platform === 'win32'
      ? [
          path.join(home, 'scoop', 'shims', binName),
          ...(winLocalAppData ? [path.join(winLocalAppData, 'Microsoft', 'WinGet', 'Links', binName)] : []),
        ]
      : [
          `/opt/homebrew/bin/${binName}`,
          `/usr/local/bin/${binName}`,
          ...getPythonFrameworkBins().map((dir) => path.join(dir, binName)),
          path.join(home, '.local', 'bin', binName),
          path.join(home, '.pyenv', 'shims', binName),
          path.join(home, 'miniconda3', 'bin', binName),
          path.join(home, 'anaconda3', 'bin', binName),
        ];

  const rawEnvPath =
    Object.entries(process.env).find(([k]) => k.toLowerCase() === 'path')?.[1] || process.env.PATH || '';
  for (const segment of rawEnvPath.split(path.delimiter)) {
    if (segment.trim()) {
      candidates.push(path.join(segment.trim(), binName));
    }
  }

  for (const candidate of candidates) {
    if (isExecutable(candidate)) {
      return { path: candidate, source: 'system' };
    }
  }
  return { path: null, source: null };
}

export function findBinary(name: string, customPath?: string): string | null {
  return findBinaryWithSource(name, customPath).path;
}

export function buildSpawnEnv(
  ytdlpPath?: string | null,
  ffmpegPath?: string | null,
  proxyMode?: ProxyMode,
  resolvedProxy?: string
): NodeJS.ProcessEnv {
  const home = os.homedir();
  const extraDirs = [
    ytdlpPath ? path.dirname(ytdlpPath) : '',
    ffmpegPath ? path.dirname(ffmpegPath) : '',
    getManagedBinDir(),
    getBundledBinDir(),
    ...(process.platform === 'win32'
      ? []
      : [
          '/opt/homebrew/bin',
          '/usr/local/bin',
          ...getPythonFrameworkBins(),
          path.join(home, '.local', 'bin'),
          '/usr/bin',
          '/bin',
          '/usr/sbin',
          '/sbin',
        ]),
  ].filter(Boolean);

  // Deduplicate Path/PATH keys across platforms (Windows uses "Path" by default;
  // spreading process.env into a plain object would otherwise leave both "Path" and "PATH").
  const env: NodeJS.ProcessEnv = {};
  const existingPathSegments: string[] = [];
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    const lower = key.toLowerCase();
    if (lower === 'path') {
      for (const seg of value.split(path.delimiter)) {
        if (seg.trim()) existingPathSegments.push(seg.trim());
      }
      continue;
    }
    if (proxyMode === 'direct' && PROXY_ENV_KEYS_LOWER.has(lower)) {
      continue;
    }
    env[key] = value;
  }

  const merged = Array.from(new Set([...extraDirs, ...existingPathSegments]));
  env.PATH = merged.join(path.delimiter);
  env.LANG = env.LANG || 'en_US.UTF-8';
  env.LC_ALL = env.LC_ALL || 'en_US.UTF-8';
  env.PYTHONUTF8 = '1';
  env.PYTHONIOENCODING = 'utf-8';

  // Propagate resolved HTTP(S) proxy via environment so ffmpeg child processes invoked by yt-dlp
  // (live HLS recording, --download-sections clipping) also route through the active system/custom proxy.
  // Avoid setting http_proxy for socks5(h) URLs because ffmpeg's HTTP protocol does not accept socks schemes there.
  const trimmedProxy = resolvedProxy?.trim() || '';
  if (
    proxyMode !== 'direct' &&
    trimmedProxy &&
    /^https?:\/\/[^\s\x00-\x1f\x7f]+$/i.test(trimmedProxy)
  ) {
    env.http_proxy = trimmedProxy;
    env.https_proxy = trimmedProxy;
    env.HTTP_PROXY = trimmedProxy;
    env.HTTPS_PROXY = trimmedProxy;
  }

  // Static-linked OpenSSL inside bundled ffmpeg requires an explicit CA bundle on macOS
  // when yt-dlp delegates HTTPS stream clipping (--download-sections) or HLS directly to ffmpeg.
  if (process.platform === 'darwin' && !env.SSL_CERT_FILE) {
    if (fs.existsSync('/etc/ssl/cert.pem')) {
      env.SSL_CERT_FILE = '/etc/ssl/cert.pem';
    } else if (ytdlpPath) {
      const certifiPem = path.join(path.dirname(ytdlpPath), '_internal', 'certifi', 'cacert.pem');
      if (fs.existsSync(certifiPem)) {
        env.SSL_CERT_FILE = certifiPem;
      }
    }
  }

  return env;
}

export function detectInstalledBrowsers(): string[] {
  const detected: string[] = [];
  if (process.platform === 'win32') {
    for (const browser of KNOWN_BROWSERS_WIN) {
      if (browser.paths.some((p) => p && fs.existsSync(p)) && !detected.includes(browser.id)) {
        detected.push(browser.id);
      }
    }
    return detected;
  }

  const appDirs = ['/Applications', path.join(os.homedir(), 'Applications')];
  for (const browser of KNOWN_BROWSERS) {
    const exists = appDirs.some((dir) => fs.existsSync(path.join(dir, browser.appName)));
    if (exists && !detected.includes(browser.id)) {
      detected.push(browser.id);
    }
  }
  return detected;
}

export function parseScutilProxyOutput(stdout: string): string | null {
  const getVal = (key: string): string | null => {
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

export function parseElectronProxyResult(raw: string): string | null {
  if (!raw) return null;
  const parts = raw
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;

  // Respect PAC / system priority: if DIRECT is first, do not fall through to fallback proxies.
  if (parts[0].toUpperCase() === 'DIRECT') {
    return null;
  }

  for (const part of parts) {
    const upper = part.toUpperCase();
    if (upper === 'DIRECT') {
      return null;
    }
    if (upper.startsWith('PROXY ')) {
      const hostPort = part.slice('PROXY '.length).trim();
      return hostPort.includes('://') ? hostPort : `http://${hostPort}`;
    }
    if (upper.startsWith('HTTPS ')) {
      const hostPort = part.slice('HTTPS '.length).trim();
      return hostPort.includes('://') ? hostPort : `https://${hostPort}`;
    }
    if (upper.startsWith('SOCKS5 ')) {
      const hostPort = part.slice('SOCKS5 '.length).trim();
      return `socks5h://${hostPort}`;
    }
    if (upper.startsWith('SOCKS4 ')) {
      const hostPort = part.slice('SOCKS4 '.length).trim();
      return `socks4a://${hostPort}`;
    }
    if (upper.startsWith('SOCKS ')) {
      const hostPort = part.slice('SOCKS '.length).trim();
      return `socks5h://${hostPort}`;
    }
  }
  return null;
}

export async function resolveSystemProxy(targetUrl = 'https://x.com'): Promise<string | null> {
  const safeTarget = /^https?:\/\//i.test(targetUrl) ? targetUrl : 'https://x.com';
  try {
    if (session?.defaultSession && typeof session.defaultSession.resolveProxy === 'function') {
      const resolved = await session.defaultSession.resolveProxy(safeTarget);
      if (typeof resolved === 'string' && resolved.trim().length > 0) {
        return parseElectronProxyResult(resolved);
      }
    }
  } catch {
    // Fallback to scutil when invoked outside active Electron session
  }

  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync('scutil', ['--proxy'], { timeout: 3000 });
      return parseScutilProxyOutput(stdout);
    } catch {
      return null;
    }
  }

  const envProxy =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    process.env.ALL_PROXY ||
    process.env.all_proxy;
  return envProxy?.trim() || null;
}

export async function resolveEffectiveProxy(
  settings: AppSettings,
  targetUrl = 'https://x.com'
): Promise<string> {
  if (settings.proxyMode === 'direct') {
    return '';
  }
  if (settings.proxyMode === 'custom') {
    const trimmed = settings.proxyUrl.trim();
    if (/[\x00-\x1f\x7f]/.test(trimmed)) return '';
    return trimmed;
  }
  const sysProxy = await resolveSystemProxy(targetUrl);
  return sysProxy ?? '';
}

export function computeYtdlpVersionAgeDays(version: string | null): number | null {
  if (!version) return null;
  const match = version.trim().match(/^(\d{4})\.(\d{2})\.(\d{2})/);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  const releaseUtc = Date.UTC(year, month - 1, day);
  if (!Number.isFinite(releaseUtc)) return null;
  const diffDays = Math.floor((Date.now() - releaseUtc) / (24 * 60 * 60 * 1000));
  return Math.max(0, diffDays);
}

export function compareDotVersions(a: string | null, b: string | null): number {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  const pa = a
    .replace(/^v/i, '')
    .split(/[.-]/)
    .map((x) => parseInt(x, 10))
    .map((n) => (Number.isFinite(n) ? n : 0));
  const pb = b
    .replace(/^v/i, '')
    .split(/[.-]/)
    .map((x) => parseInt(x, 10))
    .map((n) => (Number.isFinite(n) ? n : 0));
  const maxLen = Math.max(pa.length, pb.length);
  for (let i = 0; i < maxLen; i += 1) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  return 0;
}

const toolVersionCache = new Map<string, string>();
const inFlightVersionProbes = new Map<string, Promise<string | null>>();
const activeToolProbes = new Set<ChildProcess>();

function killProbeProcessGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  const pid = child.pid;
  if (!pid) return;
  if (process.platform !== 'win32') {
    try {
      process.kill(-pid, signal);
      return;
    } catch {
      // fall through
    }
  }
  try {
    child.kill(signal);
  } catch {
    // ignore ESRCH
  }
}

export function killActiveEnvProbesSync(): void {
  for (const child of Array.from(activeToolProbes)) {
    killProbeProcessGroup(child, 'SIGKILL');
  }
  activeToolProbes.clear();
}

function runToolVersionProbe(
  binPath: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs = 30000
): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    let settled = false;
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const maxBytes = 64 * 1024;

    const child = spawn(binPath, args, {
      env,
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    activeToolProbes.add(child);

    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeToolProbes.delete(child);
      resolve(val);
    };

    const timer = setTimeout(() => {
      killProbeProcessGroup(child, 'SIGKILL');
      finish(null);
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes <= maxBytes) {
        chunks.push(chunk);
      }
    });

    child.on('error', () => {
      finish(null);
    });

    child.on('close', (code) => {
      if (code !== 0) {
        finish(null);
        return;
      }
      const stdout = Buffer.concat(chunks).toString('utf8');
      const firstLine = stdout.trim().split('\n')[0]?.trim() || null;
      if (!firstLine) {
        finish(null);
        return;
      }
      let parsed = firstLine;
      if (firstLine.startsWith('ffmpeg version ')) {
        parsed = firstLine.replace('ffmpeg version ', '').split(' ')[0] || firstLine;
      } else if (firstLine.startsWith('ffprobe version ')) {
        parsed = firstLine.replace('ffprobe version ', '').split(' ')[0] || firstLine;
      }
      finish(parsed);
    });
  });
}

async function getToolVersion(
  binPath: string | null,
  args: string[],
  env: NodeJS.ProcessEnv
): Promise<string | null> {
  if (!binPath) return null;

  let cacheKey: string | null = null;
  try {
    const stat = fs.statSync(binPath);
    cacheKey = `${binPath}|${stat.size}|${Math.trunc(stat.mtimeMs)}|${args.join(' ')}`;
    const cached = toolVersionCache.get(cacheKey);
    if (cached) return cached;
    const inFlight = inFlightVersionProbes.get(cacheKey);
    if (inFlight) return inFlight;
  } catch {
    // proceed without cache if stat fails
  }

  // Official PyInstaller onedir yt-dlp_macos starts in <1s; keep 25s timeout as fallback
  const promise = runToolVersionProbe(binPath, args, env, 25000).then((parsed) => {
    if (cacheKey) {
      inFlightVersionProbes.delete(cacheKey);
      if (parsed) {
        toolVersionCache.set(cacheKey, parsed);
      }
    }
    return parsed;
  });

  if (cacheKey) {
    inFlightVersionProbes.set(cacheKey, promise);
  }
  return promise;
}

export async function getDiskSpace(targetDir?: string): Promise<DiskSpaceInfo | null> {
  const startDir = targetDir?.trim() || path.join(os.homedir(), 'Downloads');
  let probePath = path.resolve(startDir);

  try {
    // Walk upward until an existing directory is found (handles deeply nested not-yet-created subfolders)
    while (!fs.existsSync(probePath)) {
      const parent = path.dirname(probePath);
      if (parent === probePath) break;
      probePath = parent;
    }

    const stat = await fs.promises.statfs(probePath);
    const bsize = Number(stat.bsize) || 4096;
    const totalBytes = Number(stat.blocks) * bsize;
    const availableBytes = Number(stat.bavail) * bsize;
    const freeBytes = Number(stat.bfree) * bsize;

    return {
      path: probePath,
      freeBytes: Number.isFinite(availableBytes) ? availableBytes : freeBytes,
      availableBytes: Number.isFinite(availableBytes) ? availableBytes : freeBytes,
      totalBytes: Number.isFinite(totalBytes) ? totalBytes : 0,
    };
  } catch (err) {
    logger.warn('env', `Failed to read disk space for ${startDir}`, err);
    return null;
  }
}

export async function detectEnvironment(
  settings?: Partial<AppSettings>,
  runtimeStatus?: { bridgeRunning?: boolean; bridgePort?: number }
): Promise<EnvironmentInfo> {
  cleanupStaleUpgradeBackups();

  let ytdlpLookup = findBinaryWithSource('yt-dlp', settings?.customYtdlpPath);
  const ffmpegLookup = findBinaryWithSource('ffmpeg', settings?.customFfmpegPath);

  let ffprobeLookup: { path: string | null; source: BinarySource } = { path: null, source: null };
  if (ffmpegLookup.path) {
    const sibling = path.join(path.dirname(ffmpegLookup.path), platformExeName('ffprobe'));
    if (isExecutable(sibling)) {
      ffprobeLookup = { path: sibling, source: ffmpegLookup.source };
    }
  }
  if (!ffprobeLookup.path) {
    ffprobeLookup = findBinaryWithSource('ffprobe');
  }

  const env = buildSpawnEnv(ytdlpLookup.path, ffmpegLookup.path, settings?.proxyMode);

  // When both managed and bundled yt-dlp exist (and user has no custom override),
  // compare versions so upgrading the XCast app bundle isn't shadowed by an older managed binary.
  const bundledYtdlpPath =
    ytdlpLookup.source === 'managed' && !settings?.customYtdlpPath?.trim()
      ? resolveYtdlpInDir(getBundledBinDir())
      : null;

  const [rawYtdlpVersion, bundledYtdlpVersion, ffmpegVersion, ffprobeVersion, resolvedSystemProxy] =
    await Promise.all([
      getToolVersion(ytdlpLookup.path, ['--version'], env),
      bundledYtdlpPath && isExecutable(bundledYtdlpPath)
        ? getToolVersion(bundledYtdlpPath, ['--version'], env)
        : Promise.resolve(null),
      getToolVersion(ffmpegLookup.path, ['-version'], env),
      getToolVersion(ffprobeLookup.path, ['-version'], env),
      resolveSystemProxy('https://x.com'),
    ]);

  let ytdlpVersion = rawYtdlpVersion;
  if (
    ytdlpLookup.source === 'managed' &&
    ytdlpLookup.path &&
    bundledYtdlpPath &&
    bundledYtdlpVersion &&
    (!rawYtdlpVersion || compareDotVersions(bundledYtdlpVersion, rawYtdlpVersion) > 0)
  ) {
    const fp = getBinaryFingerprint(ytdlpLookup.path);
    if (fp) {
      staleManagedYtdlpFingerprints.add(fp);
    }
    logger.info(
      'env',
      `Bundled yt-dlp (${bundledYtdlpVersion}) is newer than managed (${rawYtdlpVersion || 'unknown'}); preferring bundled`
    );
    ytdlpLookup = { path: bundledYtdlpPath, source: 'bundled' };
    ytdlpVersion = bundledYtdlpVersion;
  }

  const ytdlpAgeDays = computeYtdlpVersionAgeDays(ytdlpVersion);
  const ytdlpOutdated = ytdlpAgeDays !== null && ytdlpAgeDays > YTDLP_OUTDATED_DAYS;

  let appVersion = '1.0.0';
  try {
    if (app && typeof app.getVersion === 'function') {
      appVersion = app.getVersion();
    }
  } catch {
    // ignore outside Electron
  }

  return {
    ytdlpPath: ytdlpLookup.path,
    ytdlpVersion,
    ytdlpSource: ytdlpLookup.source,
    ytdlpAgeDays,
    ytdlpOutdated,
    ffmpegPath: ffmpegLookup.path,
    ffmpegVersion,
    ffmpegSource: ffmpegLookup.source,
    ffprobePath: ffprobeLookup.path,
    ffprobeVersion,
    ffprobeSource: ffprobeLookup.source,
    detectedBrowsers: detectInstalledBrowsers(),
    resolvedSystemProxy,
    defaultDownloadDir: path.join(os.homedir(), 'Downloads'),
    logsDir: logger.getLogsDir(),
    appVersion,
    bridgeRunning: Boolean(runtimeStatus?.bridgeRunning),
    bridgePort: runtimeStatus?.bridgePort ?? settings?.bridgePort ?? 47821,
    extensionDir: getExtensionDir(),
  };
}

interface GitHubReleaseAsset {
  name?: string;
  browser_download_url?: string;
}

interface GitHubLatestRelease {
  tag_name?: string;
  html_url?: string;
  assets?: GitHubReleaseAsset[];
}

async function curlFetchText(
  url: string,
  proxy: string,
  isDirect: boolean,
  env: NodeJS.ProcessEnv,
  timeoutSec = 15
): Promise<string> {
  const args = [
    '-fsSL',
    '--max-time',
    String(timeoutSec),
    '--proto',
    '=https',
    '--proto-redir',
    '=https',
    '--max-filesize',
    String(8 * 1024 * 1024),
    '-H',
    'User-Agent: XCast-Downloader/1.0',
    '-H',
    'Accept: application/vnd.github+json',
  ];
  if (isDirect) {
    args.push('--noproxy', '*');
  } else if (proxy) {
    args.push('-x', proxy);
  }
  args.push('--', url);

  const { stdout } = await execFileAsync('curl', args, {
    env,
    timeout: (timeoutSec + 2) * 1000,
    maxBuffer: 8 * 1024 * 1024,
  });
  return stdout;
}

async function curlDownloadFile(
  url: string,
  destPath: string,
  proxy: string,
  isDirect: boolean,
  env: NodeJS.ProcessEnv,
  onProgress?: (percent: number) => void
): Promise<void> {
  const args = [
    '-fL',
    '--connect-timeout',
    '15',
    '--max-time',
    '240',
    '--proto',
    '=https',
    '--proto-redir',
    '=https',
    '--max-filesize',
    String(100 * 1024 * 1024),
    '-H',
    'User-Agent: XCast-Downloader/1.0',
    '-o',
    destPath,
  ];
  if (isDirect) {
    args.push('--noproxy', '*');
  } else if (proxy) {
    args.push('-x', proxy);
  }
  args.push('--', url);

  await new Promise<void>((resolve, reject) => {
    const child = spawn('curl', args, {
      env,
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    activeToolProbes.add(child);
    let stderrTail = '';
    let lastPct = -1;

    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderrTail = (stderrTail + text).slice(-2000);
      const lines = text.split(/[\r\n]+/);
      for (const line of lines) {
        // curl default progress meter starts with percentage integer in first column
        const match = line.trim().match(/^(\d{1,3})\s+/);
        if (match) {
          const pct = Math.min(100, Math.max(0, parseInt(match[1], 10)));
          if (pct !== lastPct) {
            lastPct = pct;
            onProgress?.(pct);
          }
        }
      }
    });

    child.on('error', (err) => {
      activeToolProbes.delete(child);
      reject(err);
    });
    child.on('close', (code) => {
      activeToolProbes.delete(child);
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(stderrTail.trim() || `curl 下载失败 (exit code ${code})`));
      }
    });
  });
}

async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
  });
}

export async function checkYtdlpUpdate(settings: AppSettings): Promise<YtdlpUpdateInfo> {
  const checkedAt = Date.now();
  const ytdlpPath = findBinary('yt-dlp', settings.customYtdlpPath);
  const env = buildSpawnEnv(ytdlpPath, null, settings.proxyMode);
  const currentVersion = await getToolVersion(ytdlpPath, ['--version'], env);

  try {
    const proxy = await resolveEffectiveProxy(settings, YTDLP_LATEST_RELEASE_API);
    const raw = await curlFetchText(
      YTDLP_LATEST_RELEASE_API,
      proxy,
      settings.proxyMode === 'direct',
      env,
      15
    );
    const release = JSON.parse(raw) as GitHubLatestRelease;
    const latestVersion = release.tag_name?.trim() || null;
    const hasUpdate = Boolean(latestVersion && compareDotVersions(latestVersion, currentVersion) > 0);

    return {
      currentVersion,
      latestVersion,
      hasUpdate,
      releaseUrl: release.html_url || 'https://github.com/yt-dlp/yt-dlp/releases/latest',
      checkedAt,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : '无法连接 GitHub 检查最新版本';
    logger.warn('env', 'checkYtdlpUpdate failed', err);
    return {
      currentVersion,
      latestVersion: null,
      hasUpdate: false,
      checkedAt,
      error: `检查更新失败：${message}`,
    };
  }
}

function findFileRecursive(dir: string, targetName: string): string | null {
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

let activeYtdlpUpgradePromise: Promise<YtdlpUpgradeResult> | null = null;
const activeUpgradeListeners = new Set<(event: YtdlpUpgradeEvent) => void>();

export async function upgradeYtdlp(
  settings: AppSettings,
  onProgress?: (event: YtdlpUpgradeEvent) => void
): Promise<YtdlpUpgradeResult> {
  if (onProgress) {
    activeUpgradeListeners.add(onProgress);
  }
  if (activeYtdlpUpgradePromise) {
    return activeYtdlpUpgradePromise.finally(() => {
      if (onProgress) {
        activeUpgradeListeners.delete(onProgress);
      }
    });
  }

  const runUpgrade = async (): Promise<YtdlpUpgradeResult> => {
    const emit = (ev: YtdlpUpgradeEvent) => {
      for (const listener of Array.from(activeUpgradeListeners)) {
        try {
          listener(ev);
        } catch {
          // ignore listener errors
        }
      }
    };

    const env = buildSpawnEnv(null, null, settings.proxyMode);
    const isDirect = settings.proxyMode === 'direct';
    const proxy = await resolveEffectiveProxy(settings, YTDLP_LATEST_RELEASE_API);

    const binDir = getManagedBinDir();
    const bundleDir = getManagedYtdlpBundleDir();
    const targetPath = getManagedYtdlpPath();
    const legacySinglePath = path.join(binDir, 'yt-dlp');
    const tmpDir = path.join(binDir, `.ytdlp-upgrade-${randomUUID()}`);

    try {
      emit({ stage: 'checking', message: '正在连接 GitHub Releases 获取最新版本信息...', progress: 5 });
      const rawRelease = await curlFetchText(YTDLP_LATEST_RELEASE_API, proxy, isDirect, env, 20);
      const release = JSON.parse(rawRelease) as GitHubLatestRelease;
      const tag = release.tag_name?.trim();
      const assets = release.assets || [];
      const isWin = process.platform === 'win32';
      const assetName = isWin ? 'yt-dlp.exe' : 'yt-dlp_macos.zip';
      const targetAsset = assets.find((a) => a.name === assetName);
      const checksumAsset = assets.find((a) => a.name === 'SHA2-256SUMS');

      if (!tag || !targetAsset?.browser_download_url || !checksumAsset?.browser_download_url) {
        throw new Error(`未在最新 GitHub Release 中找到 ${assetName} 或 SHA2-256SUMS 校验文件。`);
      }

      fs.mkdirSync(tmpDir, { recursive: true });
      const tmpDownload = path.join(tmpDir, assetName);

      emit({ stage: 'downloading', message: `正在下载校验文件 SHA2-256SUMS (${tag})...`, progress: 12 });
      const checksumText = await curlFetchText(
        checksumAsset.browser_download_url,
        proxy,
        isDirect,
        env,
        20
      );
      const escapedName = assetName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const exactLineRe = new RegExp(`^([a-f0-9]{64})\\s+\\*?${escapedName}$`, 'i');
      let expectedHash: string | undefined;
      for (const rawLine of checksumText.split(/\r?\n/)) {
        const match = rawLine.trim().match(exactLineRe);
        if (match) {
          expectedHash = match[1].toLowerCase();
          break;
        }
      }
      if (!expectedHash) {
        throw new Error(`无法从 SHA2-256SUMS 解析有效的 ${assetName} 哈希值。`);
      }

      emit({ stage: 'downloading', message: `正在下载独立版 ${assetName} (${tag})...`, progress: 18 });
      await curlDownloadFile(targetAsset.browser_download_url, tmpDownload, proxy, isDirect, env, (pct) => {
        const mapped = 18 + Math.round(pct * 0.64); // 18..82
        emit({
          stage: 'downloading',
          message: `正在下载 ${assetName} (${tag})... ${pct}%`,
          progress: mapped,
        });
      });

      emit({ stage: 'verifying', message: '正在校验 SHA-256 完整性签名...', progress: 85 });
      const actualHash = await computeFileSha256(tmpDownload);
      if (actualHash !== expectedHash) {
        throw new Error(`SHA-256 校验失败：期望 ${expectedHash.slice(0, 12)}...，实际 ${actualHash.slice(0, 12)}...`);
      }

      let verifiedVersion: string | null = null;

      if (isWin) {
        emit({ stage: 'installing', message: '正在验证 Windows 版 yt-dlp.exe...', progress: 92 });
        verifiedVersion = await getToolVersion(tmpDownload, ['--version'], env);
        if (!verifiedVersion) {
          throw new Error('新下载的 yt-dlp.exe 无法正常执行 --version 验证。');
        }
        fs.mkdirSync(binDir, { recursive: true });
        const backupExe = path.join(binDir, `.yt-dlp-bak-${randomUUID()}.exe`);
        if (fs.existsSync(targetPath)) {
          fs.renameSync(targetPath, backupExe);
        }
        try {
          fs.renameSync(tmpDownload, targetPath);
        } catch (moveErr) {
          if (!fs.existsSync(targetPath) && fs.existsSync(backupExe)) {
            try {
              fs.renameSync(backupExe, targetPath);
            } catch {
              // ignore rollback failure
            }
          }
          throw moveErr;
        }
        // Best-effort cleanup of backup outside atomic swap (old exe may still be locked on Windows)
        if (fs.existsSync(backupExe)) {
          try {
            fs.rmSync(backupExe, { force: true });
          } catch (cleanupErr) {
            logger.warn('env', `Deferred cleanup of locked backup ${path.basename(backupExe)}`, cleanupErr);
          }
        }
      } else {
        const extractDir = path.join(tmpDir, 'extracted');
        fs.mkdirSync(extractDir, { recursive: true });
        emit({ stage: 'installing', message: '正在解压并验证秒启版可执行程序...', progress: 91 });
        await execFileAsync('unzip', ['-o', '-q', tmpDownload, '-d', extractDir], {
          env,
          timeout: 60000,
        });
        fs.rmSync(tmpDownload, { force: true });

        const extractedExe = findFileRecursive(extractDir, 'yt-dlp_macos');
        if (!extractedExe) {
          throw new Error('压缩包中未找到 yt-dlp_macos 可执行文件。');
        }
        const extractedBundleRoot = path.dirname(extractedExe);
        fs.chmodSync(extractedExe, 0o755);

        verifiedVersion = await getToolVersion(extractedExe, ['--version'], env);
        if (!verifiedVersion) {
          throw new Error('新下载的 yt-dlp 无法正常执行 --version 验证。');
        }

        const backupDir = path.join(binDir, `.ytdlp-bundle-bak-${randomUUID()}`);
        if (fs.existsSync(bundleDir)) {
          fs.renameSync(bundleDir, backupDir);
        }
        try {
          fs.renameSync(extractedBundleRoot, bundleDir);
        } catch (moveErr) {
          if (!fs.existsSync(bundleDir) && fs.existsSync(backupDir)) {
            try {
              fs.renameSync(backupDir, bundleDir);
            } catch {
              // ignore rollback failure
            }
          }
          throw moveErr;
        }
        // Best-effort cleanup of old bundle outside atomic swap
        if (fs.existsSync(backupDir)) {
          try {
            fs.rmSync(backupDir, { recursive: true, force: true });
          } catch (cleanupErr) {
            logger.warn('env', `Deferred cleanup of backup dir ${path.basename(backupDir)}`, cleanupErr);
          }
        }

        if (fs.existsSync(legacySinglePath)) {
          try {
            fs.rmSync(legacySinglePath, { force: true });
          } catch {
            // ignore legacy single cleanup failure
          }
        }
      }

      staleManagedYtdlpFingerprints.clear();
      logger.info('env', `Upgraded managed yt-dlp to ${verifiedVersion} at ${targetPath}`);

      const overrideHint = settings.customYtdlpPath.trim()
        ? '（提示：当前设置了自定义 yt-dlp 路径，清空后即可启用内置最新版）'
        : '';
      const msg = `yt-dlp 已成功升级至 ${verifiedVersion}${overrideHint}`;
      emit({
        stage: 'completed',
        message: msg,
        progress: 100,
        version: verifiedVersion,
        binaryPath: targetPath,
      });

      return {
        success: true,
        version: verifiedVersion,
        binaryPath: targetPath,
        message: msg,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : '升级 yt-dlp 失败';
      logger.error('env', 'upgradeYtdlp failed', err);
      emit({ stage: 'error', message: `升级失败：${message}` });
      return {
        success: false,
        message: `升级失败：${message}`,
      };
    } finally {
      try {
        if (fs.existsSync(tmpDir)) {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
      } catch {
        // ignore cleanup error
      }
    }
  };

  activeYtdlpUpgradePromise = runUpgrade().finally(() => {
    activeYtdlpUpgradePromise = null;
    if (onProgress) {
      activeUpgradeListeners.delete(onProgress);
    }
  });
  return activeYtdlpUpgradePromise;
}
