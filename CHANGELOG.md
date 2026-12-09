# Changelog

All notable changes to XCast will be documented in this file.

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
