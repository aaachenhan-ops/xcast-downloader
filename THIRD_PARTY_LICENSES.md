# Third-Party Licenses & Notices

XCast bundles or builds upon the following open-source projects. We are deeply grateful to their authors and maintainers.

| Project | Role in XCast | License | Source / Homepage |
| :--- | :--- | :--- | :--- |
| **yt-dlp** | Multi-platform media & subtitle extraction engine | The Unlicense (Public Domain) | https://github.com/yt-dlp/yt-dlp |
| **FFmpeg / FFprobe** | Remuxing, stream clipping, audio transcoding & metadata embedding | GNU GPL v3.0 (static builds with `libx264`) | https://ffmpeg.org / https://ffmpeg.martin-riedl.de / https://github.com/BtbN/FFmpeg-Builds |
| **Electron** | Cross-platform desktop shell & native macOS vibrancy | MIT License | https://github.com/electron/electron |
| **React & React DOM** | Renderer UI framework | MIT License | https://github.com/facebook/react |
| **Tailwind CSS** | Utility-first styling engine | MIT License | https://github.com/tailwindlabs/tailwindcss |
| **Motion** | Physics-based spring transitions | MIT License | https://github.com/motiondivision/motion |
| **Phosphor Icons** | Consistent vector iconography | MIT License | https://github.com/phosphor-icons/react |
| **electron-updater** | Desktop auto-update client | MIT License | https://github.com/electron-userland/electron-builder |

## FFmpeg GPL v3.0 Distribution Notice

Prebuilt release packages of XCast bundle standalone static builds of `ffmpeg` and `ffprobe` compiled with GPL components (such as `libx264`). In compliance with GNU GPL v3.0:
- XCast itself is licensed under **GNU GPL v3.0** (`LICENSE`).
- Upstream FFmpeg source archives corresponding to the bundled binaries are publicly available from https://ffmpeg.org/download.html, https://ffmpeg.martin-riedl.de, and https://github.com/BtbN/FFmpeg-Builds.
- Developers building from source fetch binaries dynamically via `npm run fetch:bin` (`scripts/fetch-binaries.mjs`); no third-party binary blobs are committed directly to Git.
