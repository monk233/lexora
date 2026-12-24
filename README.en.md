<p align="center">
  <img src="docs/images/logo.png" width="88" alt="Lexora app icon">
</p>

<h1 align="center">Lexora</h1>

<p align="center"><strong>Translate, capture, chat, take notes and record your screen — a quiet, efficient AI assistant for Windows.</strong></p>

<p align="center">
  <a href="LICENSE"><img alt="License: MITNC-1.0" src="https://img.shields.io/badge/License-MITNC--1.0-red.svg"></a>
  <img alt="Platform: Windows 10/11" src="https://img.shields.io/badge/platform-Windows%2010%2F11-0078d4">
  <a href="https://github.com/monk233/lexora/releases"><img alt="Release" src="https://img.shields.io/github/v/release/monk233/lexora?label=release"></a>
  <a href="https://www.deepseek.com/"><img alt="DeepSeek" src="https://img.shields.io/badge/DeepSeek-AI-4D6BFE"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="README.md">简体中文</a>
</p>

## What it does

Lexora lives quietly in the Windows system tray. Select text in any app, capture part of the screen, or press a hotkey to translate, ask AI, write a note, or start recording — without breaking your flow.

- **Portable & lightweight**: one executable, no installer; settings and notes live next to it in `data/`.
- **Use any model**: online DeepSeek / OpenAI-compatible APIs, or a local offline Qwen model.
- **Private by design**: content goes only to the model provider you choose; API keys are encrypted with Windows DPAPI.

## Highlights

| Feature | What it does |
| --- | --- |
| **Selection toolbar & AI** | Select text in browsers, Word, PDFs, IDEs and more to translate, summarize, explain, polish, read aloud, copy or search. Custom skills and drag-to-sort supported. |
| **Screenshot & image AI** | Capture a region to extract text, translate, explain images or run your own image skills. Annotate, pin to desktop, take scrolling screenshots and pick colors. |
| **Quick Translate** | Press `Alt+X` for a two-pane translator with automatic language detection, 38 target languages, streaming results, read-aloud and the last 500 history entries. |
| **Quick Chat** | Press `Alt+Space` for a mini chat window with conversation history, image questions, slash instructions, web search, regenerate/branch and a chat map. |
| **Quick Notes** | Press `Alt+R` for local Markdown notes: WYSIWYG blocks, headings, lists, to-dos, code, tables, math, colors, font sizes, image/video/audio/file uploads, customizable `/` commands and selection toolbar, AI rewrite/continue and a custom right-click menu. |
| **Quick Record** | Press `Alt+Q` to record a display, window or selected region with audio, quality controls, auto-focus, click highlights and a glowing border. Preview immediately when done. |
| **Model services** | Online presets for DeepSeek, Kimi, Zhipu, OpenCode Go, Ollama, LM Studio and any OpenAI-compatible API; local Qwen3.5 with CPU or GPU (Vulkan), on-demand loading and idle unloading. |
| **Themes & polish** | 76 styles × 64 palettes, English/Chinese UI, smooth motion, tray-first startup and automatic updates. |

## Screenshots

| Quick Translate | Selection AI panel |
| :---: | :---: |
| ![Quick Translate](docs/images/quicktranslate.png) | ![Selection AI panel](docs/images/picker.png) |
| **Theme library** | **Settings** |
| ![Theme library](docs/images/theme-gallery.png) | ![Settings](docs/images/settings.png) |

## Quick start

1. Download the latest `Lexora-<version>-win-x64.exe` from [Releases](https://github.com/monk233/lexora/releases) and run it from any writable folder.
2. On first launch it stays quietly in the system tray. Right-click the tray icon and choose **Show settings**.
3. Open **Model services**: enter an online API key, or download a local model for offline use.
4. Select text in any app, or use a hotkey:

| Hotkey | Action |
| --- | --- |
| `Alt+X` | Quick Translate |
| `Alt+Space` | Quick Chat |
| `Alt+R` | Quick Notes |
| `Alt+Q` | Quick Record |
| `Win+Shift+X` | Region capture & image AI |

> Every hotkey can be changed in Settings. Windows 11 may place the tray icon under `^`; drag it onto the taskbar to keep it visible. WebView2 Runtime is required (usually included with Windows 11).

## Privacy & data

- By default everything lives in `data/` next to the executable (or `%APPDATA%\Lexora` if that folder isn't writable): settings, notes, conversations, capture history and logs.
- Notes are stored as Markdown in `data/notes/`, ready for any other editor or backup tool.
- API keys are encrypted with Windows DPAPI and never written in plain text to settings.
- Model requests go only to the provider or local engine you choose. Your notes and chats are not collected.

## Build from source

Requirements: Windows 10/11, Node.js 20+, Rust 1.85+, and Visual Studio C++ build tools.

```powershell
npm ci
npm run build
# Output: src-tauri/target/release/lexora.exe
```

Useful development commands:

```powershell
npm run dev:web          # frontend dev server
npm run typecheck:web    # TypeScript checks
npm run build:web        # build frontend assets
cd src-tauri; cargo test # Rust tests
```

See [docs/building.md](docs/building.md) for the full build, end-to-end test and release workflow.

## Contributing

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first and report security issues privately rather than in a public issue. For README and changelog updates, follow the [documentation style guide](docs/writing-style.md).

## Acknowledgements

Thanks to **Taste Skill (design-taste-frontend)** for the design approach and theme system that keep Lexora's interface calm, clear and distinctive.

Thanks to [DeepSeek](https://www.deepseek.com/) for the models and technical support.

Thanks to these open-source projects and communities: [Tauri](https://tauri.app/), [Rust](https://www.rust-lang.org/), [React](https://react.dev/), [Vite](https://vite.dev/), [Tailwind CSS](https://tailwindcss.com/), [Rare UI](https://www.npmjs.com/package/@rare-ui/core), [Lucide](https://lucide.dev/), [llama.cpp](https://github.com/ggml-org/llama.cpp), [Qwen3.5](https://qwen.ai/), [rdev](https://github.com/Narsil/rdev), [whatlang](https://github.com/greyblake/whatlang-rs), [xcap](https://github.com/nashaofu/xcap), [screenshot-stitch](https://github.com/moorbrook/screenshot-stitch), [native-ocr](https://github.com/trypsynth/native-ocr), and everyone who contributed feedback, tests and ideas.

Project links: [GitHub](https://github.com/monk233/lexora) · [Releases](https://github.com/monk233/lexora/releases) · [Issues](https://github.com/monk233/lexora/issues) · [CHANGELOG](CHANGELOG.md) · [License](LICENSE)
