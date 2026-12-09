# Security & Privacy Policy

## Architectural Privacy Guarantees

XCast is designed as a **100% local-first desktop media workbench**:

- **Zero Telemetry & Zero Cloud Uploads**: All download tasks, watchlist entries, cookies, pairing tokens, and logs stay strictly on your local disk (`app.getPath('userData')`).
- **Loopback-Only Browser Extension Bridge**:
  - The optional companion extension server binds strictly to `127.0.0.1` (never `0.0.0.0`) so it is unreachable from your LAN or the internet.
  - Every write/capture request requires a 32-character random pairing token (`X-XCast-Token`) and validates the request `Origin` against browser extension origins (`chrome-extension://`, `moz-extension://`), blocking arbitrary websites from making cross-origin requests to localhost.
- **Ephemeral `0600` Cookie Isolation**:
  - Cookies forwarded by the companion extension are written to owner-readable-only (`0600`) temporary files inside `userData/extension-cookies/` and automatically deleted upon task completion, expiration, or application exit.
- **Input & Filesystem Hardening**:
  - Electron runs with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict Content-Security-Policy (CSP), and navigation/popup lockdown.
  - All CLI invocations use argument arrays (`spawn`/`execFile`, never shell string interpolation) with `--` option terminators, strict URL protocol validation (`http:`/`https:` only), clip-time regex validation, and path traversal rejection on filename templates and subfolder names.

## Reporting a Vulnerability

If you discover a security vulnerability in XCast (for example, command injection, path traversal, localhost bridge auth bypass, or XSS):

1. **Please do not open a public GitHub issue** with exploit details before a fix is available.
2. Report privately via **GitHub Security Advisories** (`Security` tab -> `Report a vulnerability`) or contact the maintainer directly.
3. Include reproduction steps, affected version/platform, and potential impact. We aim to acknowledge reports within 48 hours and release a patched build promptly.
