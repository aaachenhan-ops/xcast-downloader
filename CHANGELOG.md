# Changelog

All notable changes to XCast will be documented in this file.

## [1.0.3] - 2026-12-11

Focused livestream recording reliability, live telemetry, and X broadcast/tweet error diagnosis release.

### Livestream Recording Reliability & Telemetry
- **Automatic `--live-from-start` Fallback**: When a livestream (such as X/Periscope broadcasts, Twitch, Kick, or Bilibili Live) does not support DVR from-start recording and rejects `--live-from-start`, XCast now automatically falls back to `--no-live-from-start` and begins live recording seamlessly across manual captures, batch queues, browser extension sends, and Watchlist auto-recording.
- **Restored Live `ffmpeg` Recording Progress & Post-Processing Events**: Added `--no-quiet` alongside `--print` hooks so `yt-dlp` no longer suppresses `ffmpeg` live statistics or post-processing logs (`[FixupM3u8]`, `[VideoRemuxer]`, `[MoveFiles]`). Recording cards now display real-time elapsed duration, written bytes, and live bitrate (`Mbps` / `kbps`), while noisy per-segment HLS `Opening ...` lines are filtered out of task logs.
- **HTTP(S) Proxy & CA Bundle Propagation to `ffmpeg`**: Propagated resolved system/custom `http://` & `https://` proxies via environment variables to `ffmpeg` child processes (while guarding `socks5` and direct modes), and added macOS `certifi/cacert.pem` fallback for `SSL_CERT_FILE`.
- **Abrupt Live Disconnect Auto-Salvage & Cloud-Safe Remux**: If a live broadcast drops unexpectedly after writing `>= 128 KB`, XCast now automatically salvages and remuxes the staged MPEG-TS `.part` stream locally on SSD before asynchronously moving the completed MP4 into the output (or cloud-synced) directory.

### X / Twitter Diagnosis & Tests
- **Actionable `TweetTombstone` Diagnosis**: Added clear guidance when X guest requests return `No video could be found in this tweet` (advising browser Cookie / Companion Extension auth or direct `x.com/i/broadcasts/...` replay links).
- **Expanded Regression Tests**: Added offline regression coverage in `tests/unit.test.cjs` for `--live-from-start` auto-fallback, live `ffmpeg` bitrate/log filtering, HTTP(S) proxy env propagation, and X tweet error mapping.

## [1.0.2] - 2026-12-10

Focused smoothness, UI responsiveness, and cloud-drive download reliability release.

### UI Performance & Rendering Smoothness
- **Eliminated Queue Layout Thrashing**: Removed Framer Motion `layout="position"` reflows from task cards, extracted `React.memo(TaskCard)` with stable callbacks so active progress updates only re-render the single active card, added `loading="lazy" decoding="async"` thumbnails, enabled CSS `content-visibility: auto` for offscreen cards, added progressive pagination (first 30 cards + Load More / Show All), and switched progress bars to GPU-composited `transform: scaleX(...)`.
- **Removed macOS Double-Blur GPU Bottleneck**: Removed redundant CSS `backdrop-filter: blur(24px)` stacked over macOS native hardware `vibrancy: 'sidebar'`, switched `visualEffectState` to `'followWindow'`, removed heavy spring `layoutId` projections and per-badge thumbnail blurs, and wrapped all primary views (`Sidebar`, `CaptureView`, `QueueView`, `WatchlistView`, `SettingsView`) in `React.memo`.
- **Decoupled Hidden `CaptureView` from Progress Ticks**: Memoized duplicate-detection task snapshots strictly on task add/remove/status transitions so 250ms download progress patches never re-render the 3,000-line `CaptureView`.

### Cloud Storage Reliability & Main Process I/O
- **Local SSD Staging + Async Cloud Transfer**: For cloud-synced folders (Google Drive, iCloud Drive, OneDrive, Dropbox), `yt-dlp` now downloads and finishes all remuxing/metadata/thumbnail post-processing 100% on local SSD before moving the final file asynchronously (`moveFileAsync`) into the cloud folder with unique-name deduplication. This prevents `ERROR: Postprocessing: Error opening input files: Operation timed out` on cloud-only placeholder files and eliminates main-process freezes during multi-GB transfers.
- **Smoother Persistence & IPC Cadence**: Switched `tasks.json` persistence to compact JSON (halving file size and write time), tuned progress patch batching to `250ms`, and added explicit error diagnosis for cloud placeholder post-processing timeouts.

## [1.0.1] - 2026-12-09

Comprehensive quality, security, and cross-platform stability release based on a full codebase audit across the Electron main process, core media engine, renderer UI, companion extension, and test suites.

### Core Media Engine, Parsing & AI Transcript
- **Subtitle & Bilibili Danmaku Preservation**: Routed standalone subtitles and Bilibili `.xml` danmaku directly to the output directory (`-P subtitle:`) with staging-directory salvage before cleanup, and decoupled Bilibili danmaku from standard subtitles so both can be downloaded together.
- **WAV / FLAC Audio & Live "Stop & Save" Hardening**: Disabled incompatible `--embed-thumbnail` for `wav` output, added `flac`/`wav` output detection, extended remux/finalize grace timeout to 5 minutes, salvaged staged `.part` streams with `ffmpeg -c copy` on stop-and-save, and switched Windows termination to `taskkill /T` to prevent orphan `ffmpeg.exe` processes.
- **Share-Text & Platform URL Normalization**: Fixed no-space mobile share text extraction for Xiaohongshu, Douyin, and Bilibili while preserving exact `xsec_token` percent-encoding, stripping trailing punctuation safely, detecting Bilibili `?p=` / collection / series playlists, and sanitizing Windows reserved device filenames (`CON`, `NUL`, `COM1-9`, `LPT1-9`).
- **AI Transcript Accuracy & Deadlock Fix**: Fixed CJK rolling auto-caption duplication, whitespace-only VTT/SRT blank lines, word-boundary merging (`Hi` vs `History`), angle-bracket text preservation (`x < 5`), extended HTML entity decoding, `>=100h` timestamps, and `NOTE-1` cue IDs; fixed `yt-dlp` stdout pipe deadlock and added graceful cleanup on exit.
- **Format Selection, Stall Detection & Queue Resume**: Improved vertical/short-edge resolution matching, `preferH264` + MP4 AAC audio pairing, Douyin watermark deprioritization, ffmpeg progress heartbeat & zero-speed stall checks, zero-length clip validation, `shutdownAll` partial-file preservation, and precise `retryAllInterrupted()` filtering (never resurrecting manually canceled or paused tasks).

### Electron Main Process, Updater, Watchlist & Security
- **Updater & Quit Lifecycle Fixes**: Fixed the `beforeInstallHook` / `before-quit` permanent quit deadlock during updates; added default `app-update.yml` GitHub Releases fallback and safe manual-release guidance for unsigned macOS ad-hoc builds and Windows Portable builds.
- **Live Watchlist Overhaul**: Aligned native live monitoring to `yt-dlp`-supported channels (**Twitch**, **YouTube Live** with automatic `/live` normalization, **Bilibili Live**, **Kick**, and direct X `/i/broadcasts/` & `/i/spaces/` links), fixed permanent `recording` deadlock via active-task reconciliation, reset `lastBroadcastId` on offline probes so fixed-room channels (e.g., Bilibili) re-record on subsequent streams, and added `AbortController` cancellation on stop/delete/disable.
- **Windows & macOS System Integration**: Fixed Windows/Linux cold-start `xcast://` deep-link handling via `process.argv` and added `xcast:renderer-ready` handshake to prevent cold-start drops; fixed Windows `Path`/`PATH` and proxy env deduplication, `SOCKS4` -> `socks4a://` mapping, `D:\` root path authorization, `AppUserModelId`, and dark-mode startup flash; replaced 150ms tray menu rebuilds with state-signature deduplication and bilingual `zh-CN`/`en` tray and application menus with `settings-updated` sync.
- **Storage, Engine Upgrade & Loopback Bridge Hardening**: Eliminated async vs `flushSync()` write races with generation guards and `mkdir` error handling, added Windows `EBUSY` rename retry, strict `clampInt` validation, `0600` atomic settings writes, and stricter filename template checks; added `upgradeYtdlp` single-flight locking and `managed` vs `bundled` version comparison; upgraded local bridge to 1.5 MB body limit, Bearer `tokenValid` verification on `GET /health`, async non-blocking auto-download, and immediate ephemeral cookie cleanup on error, task completion, and app exit.

### Frontend UI, Themes & Bilingual i18n
- **Light/Dark Theme & Contrast Polish**: Fixed light-mode unreadable badges and modal overlays (`OnboardingModal`, binary source badges) and eliminated initial dark-mode white flash without inline scripts (full CSP compliance).
- **Complete `zh-CN` / `en` Coverage**: Completed full bilingual translations across all views, modals, toasts, and formatters (`src/utils/format.ts`), syncing `document.documentElement.lang` and live language switches.
- **Capture, Settings, Queue & Watchlist UX**: Added direct local `saveTranscript` IPC (no redundant remote re-fetch), async sequence guards for playlist/transcript requests, fixed 9-platform pill toggling, filename template chip blur-overwrite & double-save toasts, inline clip-range validation, audio-only format selector visibility, batch import overflow retention (>100 links), `@@handle` duplication, strict `detectPlatformTag` hostname matching, and `minFreeSpaceMB` sidebar threshold alignment.

### Companion Browser Extension (`v1.2.1`), Build & Tests
- **Companion Extension `v1.2.1`**: Prevented `AbortError` request timeouts from falsely triggering `CLIENT_OFFLINE` and duplicate `xcast://` launches; fixed right-click context menu on HTML5 `<video>` elements sending `blob:` URLs; expanded `host_permissions` (`google.com`, `instagr.am`, `fb.com`, `bili2233.cn`, `live.douyin.com`, `web.facebook.com`), tightened content-script URL matchers, and added 9-platform badges plus live Bearer token validation in the popup.
- **Build Scripts & Regression Suite**: Fixed Windows PowerShell extraction fallback and strict `yt-dlp.exe` SHA-256 enforcement in `scripts/fetch-binaries.mjs`; expanded `tests/unit.test.cjs` to 7 offline regression suites and updated `tests/e2e.test.cjs`.

## [1.0.0] - 2026-12-09

### Highlights
- **Apple Native Vibrancy UI**: Full macOS translucent frosted sidebar (`vibrancy: 'sidebar'`), native Segmented Control, soft 16px floating surfaces, full-pill primary actions, and instant **Light / Dark / Follow System** appearance switching.
- **9 First-Class Platforms**: Native presets, share-text URL extraction, tracking-parameter cleanup, and companion extension support for **X (Twitter), YouTube, Instagram, Facebook, TikTok, Bilibili, Xiaohongshu, Douyin, and Twitch**.
- **AI Transcript / Subtitle Export**: 1-click subtitle & auto-caption extraction with rolling-line deduplication, exporting clean **Markdown (timestamped)**, **Plain Text (ready for AI summary)**, or **SRT** directly to clipboard or disk.
- **Power Media Features**:
  - TikTok watermark-free stream prioritization & codec/4K/60fps badges (`H.264`, `HEVC`, `VP9`, `AV1`).
  - YouTube & Bilibili playlist / multi-part episode selector with range expressions (`1-10`, `1,3,5`) and subfolder archiving.
  - Exact time-range clipping (`--download-sections`) with macOS static `ffmpeg` CA root auto-configuration (`SSL_CERT_FILE`).
  - YouTube SponsorBlock automatic ad/intro removal, chapter embedding, Apple-compatible H.264 priority, Bilibili XML danmaku, standalone cover `.jpg` export, and 4 audio formats (`M4A`, `MP3`, `FLAC`, `WAV`).
- **Companion Browser Extension v1.2.0**: Loopback `127.0.0.1` bridge with 32-char pairing token and ephemeral `0600` cookie transfer without macOS Keychain prompts.
- **Stability & Cloud-Drive Protection**: APFS local SSD staging (`userData/staging/`) to prevent cloud-sync deadlocks, dynamic fragment throttling, 120s stall watchdog, live watchlist auto-recording, and 1-click batch retry for interrupted/failed tasks.
- **Bilingual & Cross-Platform**: Built-in Simplified Chinese / English (`zh-CN` / `en`) live UI switching plus macOS (`arm64` / `x64` DMG & ZIP) and Windows (`x64` NSIS & Portable) packaging support.
