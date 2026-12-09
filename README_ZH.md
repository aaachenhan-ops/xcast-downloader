<div align="center">

# XCast

**原生质感、零云端遥测的 macOS & Windows 九大平台媒体捕获与 AI 文稿工作台**

支持 4K / 无水印视频下载、直播开播监控与从头录制、精准区间裁剪、SponsorBlock 去广告与一键 AI 字幕文稿提取。

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPLv3-0071E3?style=flat-square" alt="License: GPLv3" /></a>
  <img src="https://img.shields.io/badge/Platform-macOS%20(arm64%20%7C%20x64)%20%7C%20Windows%20(x64)-1D1D1F?style=flat-square" alt="Platforms" />
  <img src="https://img.shields.io/badge/Platforms-9%20大核心平台%20%2B%201000%2B%20站点-16A34A?style=flat-square" alt="9 Platforms" />
  <img src="https://img.shields.io/badge/UI-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87%20%7C%20English-0A84FF?style=flat-square" alt="Bilingual UI" />
</p>

[English](README.md) | **简体中文**

<br />

![XCast macOS 浅色与深色原生毛玻璃界面预览](docs/assets/xcast-01-overview.png)

</div>

---

## 界面与功能预览

| 一键 AI 字幕文稿工作台 | 九大平台与专业媒体工具箱 |
| :---: | :---: |
| ![一键 AI 字幕文稿工作台](docs/assets/xcast-02-ai-transcript.png) | ![九大平台与专业媒体工具箱](docs/assets/xcast-03-power-tools.png) |

| 多线程并发队列 + 主播开播监控 | Apple 原生浅色 & 深色双态 |
| :---: | :---: |
| ![并发队列与开播监控](docs/assets/xcast-04-queue-watchlist.png) | ![浅色与深色原生双态](docs/assets/xcast-01-overview.png) |

---

## 核心亮点

- **Apple Native 原生毛玻璃美学 + 跨平台支持**：内置浅色 / 深色 / 跟随系统三态外观，支持 macOS 原生侧栏毛玻璃 (`vibrancy: 'sidebar'`) 与 Windows 10/11 桌面运行；侧栏底部支持 **中 / EN 实时一键切换**。
- **9 大高频平台深度适配 (+ 1,000+ yt-dlp 站点)**：针对 **X / Twitter**、**YouTube**、**Instagram**、**Facebook**、**TikTok**、**Bilibili**、**小红书**、**抖音**、**Twitch** 专项优化链接识别、手机分享口令自动提取（清洗追踪参数同时完整保留小红书 `xsec_token` 等签名参数）与风控友好诊断。
- **一键 AI 字幕文稿导出 (AI Transcript)**：自动抓取人工/自动字幕并消除 YouTube 滚动字幕重复行，一键输出 **Markdown 时间轴 (`.md`)**、**纯文本 (`.txt`，可直接复制喂给 ChatGPT / Claude / NotebookLM 总结)** 或 **标准 SRT (`.srt`)**，支持一键复制或直接保存至本地目录。
- **专业级生产力工具箱**：
  - **TikTok 无水印原画** 自动识别与优先推荐
  - **精准区间裁剪** (`MM:SS` / `HH:MM:SS`)，几小时长播客/直播只切想要的 30 秒
  - **SponsorBlock 自动跳过** YouTube 片中赞助商广告片段
  - **合集与多 P 选集抽屉**：支持 YouTube 播放列表与 Bilibili 多 P 批量勾选入队
  - **四格式无损/高清音频导出**：`M4A` / `MP3` / `FLAC` / `WAV`
  - **剪辑与归档增强**：H.264 / QuickTime 兼容优先、内嵌章节、B 站弹幕 (`.xml`)、独立高清封面 (`.jpg`)、按平台自动建子目录
  - **直播开播监控与录制**：原生支持 **Twitch / YouTube Live / Bilibili Live / Kick** 主播开播监控（以及 X 直播/Spaces 广播直链），开播自动从头回溯录制
- **浏览器伴生扩展 (`v1.2.1`)**：覆盖全部 9 大平台，网页内一键「发送到 XCast」或右键直传当前登录态 Cookie，仅走本机 `127.0.0.1` 令牌通道，**彻底告别 macOS 钥匙串反复弹窗**。
- **100% 本地隐私零遥测**：无需注册登录，不经过任何第三方中转服务器，内置独立封装的 `yt-dlp` 与 `ffmpeg`，开箱即用。

---

## 与常见同类工具对比

| 能力维度 | **XCast (开源免费)** | Downie 4 (付费) | Cobalt (网页) | Stacher | yt-dlp 命令行 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 价格与协议 | **免费开源 (GPLv3)** | 约 ¥140 付费 | 免费网页 | 免费闭源 | 免费开源 |
| 原生深浅双色桌面端 | **macOS 原生毛玻璃 + Win** | 仅 macOS | 仅浏览器 | 支持 | 仅终端 |
| 界面语言切换 (`中 / EN`) | **侧栏实时切换** | 支持 | 支持 | 仅英文 | 命令行 |
| 9 大中外主流平台专项优化（含 B站/小红书/抖音/Twitch） | **完整支持** | 部分支持 | 限制较多 | 通用解析 | 需手写参数 |
| 一键 AI 字幕文稿 (`.md` / `.txt` / `.srt`) | **内置预览 + 复制** | 不支持 | 不支持 | 不支持 | 需手写脚本 |
| 可视化区间裁剪 + SponsorBlock | **可视化面板** | 部分支持 | 不支持 | 参数配置 | 手写参数 |
| 开播监控与直播录制 | **内置** | 不支持 | 不支持 | 不支持 | 需外部脚本 |
| 免钥匙串弹窗携带登录态 | **伴生扩展 v1.2.1** | Safari 扩展 | 不支持 | 需钥匙串 | 需钥匙串/导出 |
| 纯本地零中转隐私安全 | **100% 本地** | 本地 | 经过云端代理 | 本地 | 本地 |

---

## 下载与安装

前往 [GitHub Releases](https://github.com/aaachenhan-ops/xcast-downloader/releases) 下载对应系统安装包：

- **macOS (Apple Silicon M1/M2/M3/M4)**：`XCast-x.y.z-mac-arm64.dmg`
- **macOS (Intel 芯片)**：`XCast-x.y.z-mac-x64.dmg`
- **Windows (64 位)**：`XCast-x.y.z-win-x64-setup.exe`（安装版）或 `XCast-x.y.z-win-x64-portable.exe`（绿色便携版）
- **浏览器伴生扩展**：`xcast-companion-extension-v1.2.1.zip`

### macOS 首次打开说明（无付费 Apple 开发者证书的开源构建）

> 由于 XCast 为社区维护的免费开源软件，暂未购买付费 Apple Developer ID 公证证书，macOS 首次从网络下载打开时可能会提示「**XCast 已损坏，无法打开**」或「**无法验证开发者**」。
>
> 1. 双击 `.dmg` 并将 **XCast.app** 拖入 `/Applications`（应用程序）文件夹。
> 2. 打开「终端 (Terminal)」执行一次下方命令，移除浏览器下载隔离属性即可：
>
> ```bash
> xattr -cr /Applications/XCast.app
> ```
>
> 3. 之后即可像普通原生应用一样直接打开使用。

### Homebrew Cask 安装（macOS）

仓库已内置标准 Homebrew Cask 公式 [`packaging/homebrew/xcast.rb`](packaging/homebrew/xcast.rb)：

```bash
brew install --cask ./packaging/homebrew/xcast.rb
xattr -cr /Applications/XCast.app
```

### 安装浏览器伴生扩展（Chrome / Edge / Brave / Arc）

1. 解压 `xcast-companion-extension-v1.2.1.zip`（或在 XCast「设置 -> 浏览器伴生扩展」中一键打开目录）。
2. 在浏览器地址栏访问 `chrome://extensions`（或 `edge://extensions`），打开右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择解压后的目录。
4. 从 XCast「设置」复制本地 **配对令牌 (Pairing Token)** 粘贴到扩展弹窗中即可完成配对。

---

## 本地开发与源码构建

### 环境要求

- **Node.js 20+**（推荐 Node 22）
- `curl` 与 `unzip`（macOS / Linux 自带，Windows 使用系统自带 PowerShell）

### 快速启动

```bash
git clone https://github.com/aaachenhan-ops/xcast-downloader.git
cd xcast-downloader

# 1. 安装依赖
npm ci

# 2. 拉取独立免依赖 yt-dlp、ffmpeg、ffprobe 二进制（已 gitignore）
npm run fetch:bin

# 3. 启动开发环境
npm run dev
```

### 常用脚本

| 命令 | 说明 |
| :--- | :--- |
| `npm run typecheck` | 前后端 TypeScript 严格类型检查 |
| `npm run build` | 生产构建（`dist/` + `dist-electron/`） |
| `npm test` | 运行离线单元测试（`tests/unit.test.cjs`，CI 友好） |
| `npm run test:e2e` | 运行真实联网解析、裁剪下载、MP3 转码与重试 E2E 验证 |
| `npm run fetch:bin` | 自动下载校验引擎二进制（支持 `--platform=darwin\|win32 --arch=arm64\|x64`） |
| `npm run pack:ext` | 打包伴生扩展至 `release/xcast-companion-extension-v*.zip` |
| `npm run dist:mac` | 打包带 ad-hoc 深度签名的 macOS `.dmg` 与 `.zip` |
| `npm run dist:win` | 打包 Windows NSIS 安装包与绿色便携 `.exe` |

---

## 安全架构与开源协议

- **严格沙箱隔离**：渲染进程强制启用 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`。
- **仅限本地环回通信**：扩展桥接仅监听 `127.0.0.1:47821`，通过随机 Bearer Token 鉴权并严格校验域名白名单。
- **开源协议**：本项目基于 **GNU General Public License v3.0 (`GPL-3.0-only`)** 开源，详见 [`LICENSE`](LICENSE) 与 [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md)。
- **安全与贡献**：安全漏洞披露请参阅 [`SECURITY.md`](SECURITY.md)，参与贡献请参阅 [`CONTRIBUTING.md`](CONTRIBUTING.md)。
- **免责声明**：XCast 仅作为本地多媒体学习、无障碍字幕整理与个人合法授权内容归档工具。请严格遵守所在地区法律法规及目标平台的服务条款。
