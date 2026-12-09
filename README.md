<div align="center">

# XCast

**A native-feeling, zero-telemetry macOS & Windows media capture workbench for 9 major platforms.**

4K / watermark-free video downloads, live stream DVR recording, precision clipping, SponsorBlock, and 1-click AI transcripts.

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPLv3-0071E3?style=flat-square" alt="License: GPLv3" /></a>
  <img src="https://img.shields.io/badge/Platform-macOS%20(arm64%20%7C%20x64)%20%7C%20Windows%20(x64)-1D1D1F?style=flat-square" alt="Platforms" />
  <img src="https://img.shields.io/badge/Platforms-9%20First--Class%20%2B%201000%2B%20Sites-16A34A?style=flat-square" alt="9 Platforms" />
  <img src="https://img.shields.io/badge/UI-English%20%7C%20%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-0A84FF?style=flat-square" alt="Bilingual UI" />
</p>

**English** | [简体中文](README_ZH.md)

<br />

![XCast macOS Light and Dark Apple Native Vibrancy Preview](docs/assets/xcast-01-overview.png)

</div>

---

## Visual Tour

| AI Transcript Studio | 9 Platforms & Power Toolkit |
| :---: | :---: |
| ![AI Transcript Studio](docs/assets/xcast-02-ai-transcript.png) | ![9 Platforms and Power Toolkit](docs/assets/xcast-03-power-tools.png) |

| Concurrent Queue & Live DVR Watchlist | Light & Dark Apple Native Vibrancy |
| :---: | :---: |
| ![Queue and Live Watchlist](docs/assets/xcast-04-queue-watchlist.png) | ![Light and Dark Overview](docs/assets/xcast-01-overview.png) |

---

## Highlights

- **Apple Native Vibrancy & Cross-Platform Craft**: Clean Light, Dark, and System-sync themes with native macOS sidebar vibrancy (`vibrancy: 'sidebar'`), plus full Windows 10/11 support. Instant live **English / 简体中文** language toggle in the sidebar.
- **9 First-Class Platforms (+ 1,000+ yt-dlp Sites)**: Purpose-built parsing, smart hints, and tracking-parameter scrubbing for **X / Twitter**, **YouTube**, **Instagram**, **Facebook**, **TikTok**, **Bilibili**, **Xiaohongshu (小红书)**, **Douyin (抖音)**, and **Twitch**.
- **1-Click AI Transcript Export**: Extract subtitles & auto-captions with rolling-caption deduplication into **Markdown Timeline (`.md`)**, **Clean Plain Text (`.txt` ready to paste into ChatGPT / Claude / NotebookLM)**, or **SRT (`.srt`)**. Copy to clipboard in one click or save directly to disk.
- **Power Media Toolkit**:
  - **TikTok Watermark-Free** stream detection & prioritization
  - **Time-Range Clipping** (`MM:SS` / `HH:MM:SS`) without downloading entire multi-hour streams
  - **SponsorBlock** automatic sponsor-segment removal on YouTube
  - **Playlist & Multi-Part Drawer** for YouTube playlists and Bilibili multi-P videos
  - **Lossless & Pro Audio Export** (`M4A`, `MP3`, `FLAC`, `WAV`)
  - **H.264 / QuickTime Compatibility Mode**, embedded chapters, Bilibili Danmaku (`.xml`), standalone cover art (`.jpg`), and automatic platform subfolder archiving
  - **Live Broadcast DVR & Watchlist**: Monitor live channels on **Twitch**, **YouTube Live**, **Bilibili Live**, and **Kick** (plus direct X broadcast/Spaces links) and record from the start automatically
- **Companion Browser Extension (`v1.2.1`)**: One-click *"Send to XCast"* button & right-click menu across all 9 platforms. Passes authenticated browser cookies strictly over `127.0.0.1` with a per-install Bearer token (no macOS Keychain popups!).
- **100% Local & Private**: Zero accounts, zero cloud servers, zero analytics, zero telemetry. Everything runs directly on your machine using bundled standalone `yt-dlp` and `ffmpeg`.

---

## How XCast Compares

| Feature | **XCast (Free / OSS)** | Downie 4 (Paid) | Cobalt (Web) | Stacher | yt-dlp CLI |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Price & License | **Free (GPLv3)** | ~$20 Paid | Free (Web) | Free (Closed) | Free (Unlicense) |
| Native Light/Dark Desktop UI | **Yes (macOS Vibrancy + Win)** | macOS only | Browser only | Yes | Terminal only |
| Bilingual UI (`EN / 中文`) | **Live Toggle** | Yes | Yes | EN | CLI |
| 9 First-Class Platforms (incl. Bilibili, XHS, Douyin, Twitch) | **Yes** | Partial | Limited | Generic | Manual flags |
| 1-Click AI Transcript (`.md` / `.txt` / `.srt`) | **Built-in** | No | No | No | Manual flags |
| Precision Clipping + SponsorBlock | **Visual Controls** | Partial | No | Flags | Manual flags |
| Live Stream Watchlist & DVR | **Built-in** | No | No | No | External script |
| Cookie Auth Without Keychain Prompts | **Companion Ext v1.2.1** | Safari Ext | No | Keychain | Keychain / file |
| Zero Cloud Relay / 100% Local | **Yes** | Yes | Server-proxied | Yes | Yes |

---

## Download & Install

Download the latest release from [GitHub Releases](https://github.com/aaachenhan-ops/xcast-downloader/releases):

- **macOS (Apple Silicon M1/M2/M3/M4)**: `XCast-x.y.z-mac-arm64.dmg`
- **macOS (Intel)**: `XCast-x.y.z-mac-x64.dmg`
- **Windows (x64)**: `XCast-x.y.z-win-x64-setup.exe` (Installer) or `XCast-x.y.z-win-x64-portable.exe` (Portable)
- **Companion Browser Extension**: `xcast-companion-extension-v1.2.1.zip`

### macOS First-Launch Guide (Unsigned Open-Source Build)

> Because XCast is community-maintained without a paid Apple Developer ID certificate, macOS Gatekeeper may warn that *"XCast is damaged and can't be opened"* or *"unidentified developer"* after downloading from GitHub.
>
> 1. Open the `.dmg` and drag **XCast.app** into `/Applications`.
> 2. Run this single command in **Terminal** once to remove the download quarantine attribute:
>
> ```bash
> xattr -cr /Applications/XCast.app
> ```
>
> 3. Launch **XCast** normally from `/Applications` or Spotlight.

### Homebrew Cask (macOS)

A ready-to-use Homebrew Cask formula is included at [`packaging/homebrew/xcast.rb`](packaging/homebrew/xcast.rb):

```bash
brew install --cask ./packaging/homebrew/xcast.rb
xattr -cr /Applications/XCast.app
```

### Companion Browser Extension (Chrome / Edge / Brave / Arc)

1. Download and unzip `xcast-companion-extension-v1.2.1.zip` (or open **Settings -> Browser Extension** inside XCast).
2. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder.
4. Copy the local **Pairing Token** from XCast **Settings** into the extension popup once.

---

## Development & Building from Source

### Prerequisites

- **Node.js 20+** (Node 22 recommended)
- `curl` and `unzip` (pre-installed on macOS/Linux; PowerShell built-in on Windows)

### Quick Start

```bash
git clone https://github.com/aaachenhan-ops/xcast-downloader.git
cd xcast-downloader

# 1. Install dependencies
npm ci

# 2. Download standalone yt-dlp, ffmpeg & ffprobe binaries (gitignored)
npm run fetch:bin

# 3. Start Electron + Vite dev server
npm run dev
```

### Scripts

| Command | Description |
| :--- | :--- |
| `npm run typecheck` | TypeScript check for both Renderer and Electron main process |
| `npm run build` | Production build (`dist/` + `dist-electron/`) |
| `npm test` | Run offline unit tests (`tests/unit.test.cjs`, CI-safe) |
| `npm run test:e2e` | Run live end-to-end parsing, clipping, MP3 export & retry verification |
| `npm run fetch:bin` | Fetch standalone `yt-dlp`, `ffmpeg`, `ffprobe` (`--platform=darwin\|win32 --arch=arm64\|x64`) |
| `npm run pack:ext` | Zip `browser-extension/` into `release/xcast-companion-extension-v*.zip` |
| `npm run dist:mac` | Build ad-hoc deep-signed macOS `.dmg` & `.zip` |
| `npm run dist:win` | Build Windows NSIS installer & portable `.exe` |

---

## Security & Architecture

- **Strict Electron Sandbox**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` on renderer windows.
- **Local Loopback Bridge**: Companion bridge binds strictly to `127.0.0.1` (`47821`) with timing-safe Bearer token authentication and host allowlists.
- **Safe Arguments & Paths**: All `yt-dlp` / `ffmpeg` invocations use `execFile` / `spawn` argument arrays (zero shell interpolation), with strict filename template and clip-range validators.
- See [`SECURITY.md`](SECURITY.md) for vulnerability reporting and [`CONTRIBUTING.md`](CONTRIBUTING.md) for contribution guidelines.

---

## License & Legal Disclaimer

- XCast is licensed under the **GNU General Public License v3.0 (`GPL-3.0-only`)**. See [`LICENSE`](LICENSE).
- Bundled third-party engines (`yt-dlp`, static `FFmpeg`/`FFprobe`) and their upstream source links are documented in [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md).
- **Disclaimer**: XCast is an open-source local media utility intended solely for personal archival, offline study, accessibility transcription, and downloading content you own or have permission to save. Users are responsible for complying with applicable copyright laws and each platform's Terms of Service.
