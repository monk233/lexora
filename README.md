<p align="center">
  <img src="docs/images/logo.png" width="88" alt="Lexora 应用图标">
</p>

<h1 align="center">Lexora</h1>

<p align="center"><strong>划词、截图、翻译、聊天、笔记、录屏 —— 一个安静高效的 Windows 桌面 AI 助手。</strong></p>

<p align="center">
  <a href="LICENSE"><img alt="License: MITNC-1.0" src="https://img.shields.io/badge/License-MITNC--1.0-red.svg"></a>
  <img alt="Platform: Windows 10/11" src="https://img.shields.io/badge/platform-Windows%2010%2F11-0078d4">
  <a href="https://github.com/monk233/lexora/releases"><img alt="Release" src="https://img.shields.io/github/v/release/monk233/lexora?label=release"></a>
  <a href="https://www.deepseek.com/"><img alt="DeepSeek" src="https://img.shields.io/badge/DeepSeek-AI-4D6BFE"></a>
</p>

<p align="center">
  <a href="README.en.md">English</a> · <strong>简体中文</strong>
</p>

## 能做什么

Lexora 常驻系统托盘，在任意应用里选中文字、框选屏幕或按下快捷键，就能立刻翻译、提问、记笔记或录屏。无需切换窗口，不打断思路。

- **轻量便携**：单个 exe，无安装器；配置和笔记默认保存在程序旁的 `data/` 目录。
- **模型自由**：支持 DeepSeek、OpenAI 兼容接口，也支持本地离线 Qwen 模型。
- **隐私可控**：内容只发送到你选择的模型服务；API Key 使用 Windows DPAPI 加密保存。

## 功能亮点

| 功能 | 可以做什么 |
| --- | --- |
| **划词翻译与 AI 工具栏** | 在浏览器、Word、PDF、IDE 等任意应用中选中文字，立即翻译、总结、解释、润色、朗读、复制或搜索；支持自定义技能和拖拽排序。 |
| **截图与图片 AI** | 框选屏幕区域，提取文字、翻译、解释图片或调用自己的图片技能；支持标注、贴图置顶、长截图和颜色拾取。 |
| **快捷翻译** | `Alt+X` 呼出双栏翻译面板，自动识别语言，支持 38 种目标语言、流式译文、朗读和最近 500 条历史。 |
| **快捷聊天** | `Alt+Space` 呼出迷你聊天窗：多会话历史、图片提问、快捷指令、联网搜索、重新生成与分支、对话地图。 |
| **快捷笔记** | `Alt+R` 打开本地 Markdown 笔记：所见即所得编辑、标题/列表/待办/代码块/表格/公式、颜色与字号、图片/视频/音频/文件上传、可配置的 `/` 斜杠命令与划词工具栏、AI 改写与续写、自定义右键菜单。 |
| **快捷录屏** | `Alt+Q` 开始录制：显示器/窗口/自由框选，自定义画质与声音，自动聚焦、点击光圈、荧光边框，停止后直接预览并分享。 |
| **模型服务** | 在线可选 DeepSeek、Kimi、智谱、OpenCode Go、Ollama、LM Studio 等 OpenAI 兼容服务；本地内置 Qwen3.5，可选 CPU 或 GPU（Vulkan），按需加载、闲置释放。 |
| **主题与体验** | 76 种风格 × 64 套配色的主题库；中英文界面；流畅动效；托盘静默启动；自动检查更新。 |

## 界面一览

| 快捷翻译 | 划词 AI 面板 |
| :---: | :---: |
| ![快捷翻译](docs/images/quicktranslate.png) | ![划词 AI 面板](docs/images/picker.png) |
| **主题库** | **设置** |
| ![主题库](docs/images/theme-gallery.png) | ![设置](docs/images/settings.png) |

## 快速上手

1. 前往 [Releases](https://github.com/monk233/lexora/releases) 下载最新的 `Lexora-<版本>-win-x64.exe`，放到任意可写目录后双击运行。
2. 首次启动会静默驻留托盘；右键托盘图标选择「显示设置」。
3. 打开 **模型服务**：填写在线服务的 API Key，或下载本地模型离线使用。
4. 在任意应用选中文字，或使用下面的快捷键：

| 快捷键 | 功能 |
| --- | --- |
| `Alt+X` | 快捷翻译 |
| `Alt+Space` | 快捷聊天 |
| `Alt+R` | 快捷笔记 |
| `Alt+Q` | 快捷录屏 |
| `Win+Shift+X` | 区域截图与图片 AI |

> 快捷键都可以在设置中修改。Windows 11 可能把新托盘图标收进 `^` 溢出区，拖到任务栏即可常驻。系统需要 WebView2 Runtime（Windows 11 通常已自带）。

## 隐私与数据

- 默认数据目录为程序旁的 `data/`（不可写时回退到 `%APPDATA%\Lexora`），包含设置、笔记、会话、截图历史与日志。
- 笔记以 Markdown 保存在 `data/notes/`，可随时用其他编辑器打开或备份。
- API Key 使用 Windows DPAPI 加密保存，不会以明文写入设置文件。
- 所有模型请求只发往你选择的服务或本地模型引擎；应用不收集你的笔记和对话内容。

## 从源码构建

环境要求：Windows 10/11、Node.js 20+、Rust 1.85+、Visual Studio C++ 构建工具。

```powershell
npm ci
npm run build
# 产物：src-tauri/target/release/lexora.exe
```

测试与开发命令：

```powershell
npm run dev:web          # 仅启动前端开发服务
npm run typecheck:web    # TypeScript 类型检查
npm run build:web        # 构建前端资源
cd src-tauri; cargo test # Rust 后端测试
```

更完整的构建、端到端测试与发布流程见 [docs/building.md](docs/building.md)。

## 参与贡献

欢迎提交 [Issue](https://github.com/monk233/lexora/issues) 和 Pull Request。开始前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)；安全问题请私下反馈，不要公开可利用细节。文档与版本说明请遵循 [文档书写规范](docs/writing-style.md)。

## 致谢

感谢 **Taste Skill（design-taste-frontend）** 提供的设计方法与主题体系，让 Lexora 的界面能保持克制、清晰而有个性。

感谢 [DeepSeek](https://www.deepseek.com/) 提供的模型与技术支持。

感谢这些开源项目与社区：[Tauri](https://tauri.app/)、[Rust](https://www.rust-lang.org/)、[React](https://react.dev/)、[Vite](https://vite.dev/)、[Tailwind CSS](https://tailwindcss.com/)、[Rare UI](https://www.npmjs.com/package/@rare-ui/core)、[Lucide](https://lucide.dev/)、[llama.cpp](https://github.com/ggml-org/llama.cpp)、[Qwen3.5](https://qwen.ai/)、[rdev](https://github.com/Narsil/rdev)、[whatlang](https://github.com/greyblake/whatlang-rs)、[xcap](https://github.com/nashaofu/xcap)、[screenshot-stitch](https://github.com/moorbrook/screenshot-stitch)、[native-ocr](https://github.com/trypsynth/native-ocr)，以及所有提交反馈、测试和建议的贡献者。

项目主页：[GitHub](https://github.com/monk233/lexora) · [Releases](https://github.com/monk233/lexora/releases) · [Issues](https://github.com/monk233/lexora/issues) · [CHANGELOG](CHANGELOG.md) · [License](LICENSE)
