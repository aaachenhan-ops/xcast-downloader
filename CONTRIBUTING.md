# Contributing to XCast

Thank you for your interest in improving XCast! Contributions of bug fixes, new platform presets, translations, documentation, and UX polish are all welcome.

## Development Setup

### Prerequisites
- **Node.js 20+** (Node 22+ recommended)
- **macOS** (Apple Silicon or Intel) or **Windows 10/11**

### Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Fetch standalone yt-dlp, ffmpeg, and ffprobe into resources/bin/
npm run fetch:bin

# 3. Start Vite + Electron in hot-reload dev mode
npm run dev
```

## Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start renderer dev server and Electron desktop app |
| `npm run typecheck` | Run strict TypeScript checks on both renderer and Electron main |
| `npm run build` | Build production renderer (`dist/`) and Electron (`dist-electron/`) |
| `npm test` | Run fast offline unit & security regression test suite (`tests/unit.test.cjs`) |
| `npm run test:e2e` | Run live end-to-end parsing, clipping, MP3 transcoding & ffprobe suite |
| `npm run pack:ext` | Package `browser-extension/` into a distributable `.zip` under `release/` |
| `npm run dist:mac` | Build macOS `.dmg` and `.zip` packages (ad-hoc signed automatically if unsigned) |
| `npm run dist:win` | Build Windows NSIS installer and portable `.exe` |

## Code & UI Guidelines

- **Design System**: Use semantic CSS tokens in `src/index.css` (`var(--bg-surface)`, `var(--text-primary)`, `var(--accent)`, etc.) so every new control looks crisp in both **Light** and **Dark** native appearances.
- **Security First**: Never use shell execution (`exec` / `shell: true`). Always pass arguments via arrays with `--` terminators and validate user-supplied URLs, clip times, and paths.
- **Bilingual Support**: Wrap user-facing UI strings using `useI18n()` (`t('中文', 'English')`) so both Chinese and English users stay in sync.
- **Before Opening a PR**: Ensure `npm run typecheck && npm run build && npm test` all pass cleanly.
