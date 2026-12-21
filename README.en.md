<p align="center">
  <strong>English</strong> · <a href="README.md">简体中文</a>
</p>

<p align="center">
  <img src="docs/images/logo.png" width="96" alt="Lexora app icon">
</p>

<h1 align="center">Lexora</h1>

<p align="center"><strong>A lightweight, focused AI translation and screenshot workspace for Windows</strong></p>

<p align="center">
  <a href="LICENSE"><img alt="License: MITNC-1.0" src="https://img.shields.io/badge/License-MITNC--1.0-red.svg"></a>
  <img alt="Platform: Windows 10/11" src="https://img.shields.io/badge/platform-Windows%2010%2F11-0078d4">
  <img alt="Tauri v2" src="https://img.shields.io/badge/Tauri-v2-24c5b9">
  <img alt="React 18" src="https://img.shields.io/badge/React-18-149eca">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5-3178c6">
  <a href="https://github.com/monk233/lexora/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/monk233/lexora/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/monk233/lexora/releases"><img alt="Release" src="https://img.shields.io/github/v/release/monk233/lexora?label=release"></a>
</p>

---

## Overview

Current stable release: **0.4.5** (2026-12-21) · [Changelog](CHANGELOG.md) · [Release page](https://github.com/monk233/lexora/releases/tag/v0.4.5)

**0.4.5 / Screen recording**: Settings → Assistants adds Screen recording preferences (auto-focus, cursor, output folder, FFmpeg detection; no shortcut hints there, schema **26**). Clicking Start recording or pressing Alt+Q opens a **floating capsule centered at the bottom of the primary display**: dropdowns choose source (monitor / window and browser tab / free region) and quality (resolution, fps, quality, countdown); microphone and volume icons start lit and toggle off independently (both tracks can be captured and mixed); an icon-only record button starts recording. The capsule and its popovers take their radius, surfaces, type and accent from the active Taste theme, including dark palettes and each style direction's shape; the settings page, control bar and region overlay are themed too. Capsule and preview are flush with no transparent outer margin or shadow; the collapsed capsule now fits its content instead of staying 660px wide, and drags by its grip or empty surface. An icon-only auto-focus dropdown (subtle / standard / strong / off, default standard) sits at the right of the capsule and uses one clean Focus glyph with increasing stroke weight/soft fill for strength and a slash when off. Focus/source/quality dropdowns are independent rounded floating cards separated from the capsule by an 8px gap instead of stretching to the capsule width; the focus dropdown sizes to its content and anchors directly above the focus button. Only the menu card plays a light 120ms entrance animation. The start panel is a fixed 660×540 transparent canvas with the capsule pinned centered at its bottom; source/quality/focus menus expand inside the canvas without resizing the native window. Transparent canvas areas are click-through (the backend dynamically toggles mouse hit-testing from the reported capsule/menu rectangles), eliminating resize flicker and panel jitter. Monitors show a friendly model name (e.g. `P275MV PLUS`). Clicking Free region enters selection immediately: it spans all displays, highlights windows and snaps on click, supports free dragging, and after mouse-up shows an icon-only bar anchored to the selection bottom-right that moves with the selection; no crosshair guides or top-of-screen text hint. When recording ends, a **frameless, playback-only preview** opens with a draggable custom title bar, minimize/close (the fullscreen/maximize button is gone), play/pause, a scrubber, file metadata, Delete and Show in folder — no editing feature or system-audio warning banner. Auto-focus now uses a faster crop/scale graph with ultrafast encoding, so rendering a finished clip is substantially quicker. The settings navigation entry is named Quick recording; the FFmpeg configuration is plain text showing the full resolved ffmpeg.exe path (long paths wrap instead of being truncated) beside a lightweight Check again button (no input-style border or version line underneath), and when FFmpeg is missing the Download button fetches, extracts and installs it into the data folder and references it automatically. While recording, a theme-accent fluorescent border outlines the selected monitor/window/region without entering the video and adopts the window’s settled bounds on first show; the countdown/timer/rendering capsule is centered at the top of the selected display, window, or free-region selection, filling its own window with theme colors and no transparent rim; the bar is compact at 220×36 logical, and errors are never shown inside it. Clicking Stop opens the recording preview immediately and shows rendering progress/loading inside that panel, switching to the finished clip when ready. The preview Delete button sits before Show in folder and removes the recording after a second inline confirmation and closes the preview window immediately. Recording preferences include switches for the pointer, fluorescent border, status capsule and the new default-on Click effects, ending with a single-row four-mode auto-focus control (off / subtle / standard / strong). Recording and focus encoding keep the pre-optimization R14 CPU FFmpeg path (capture libx264 veryfast, focus ultrafast); the later hardware-encoder, priority and adaptive-encoder tuning was rolled back, and the theme-accent fluorescent border glow is restored. The three auto-focus zoom levels remain subtly stronger at 1.30 / 1.50 / 1.85. With auto-focus and Click effects enabled, each real left click renders a real water-wave ripple in the finished video at the clicked position, tinted by the theme accent (powered by the open-source **Canvas UI Ripple** WebGL component; compact multi-ring water glints are tinted with the active theme accent, with a 2D alpha bridge and radial fade mask so there is no center dot, glow, square backdrop or residual tint). The effect can be disabled in recording preferences and is on by default. High-quality capture raises the bitrate budget: raw high CRF16, focus high CRF16 / maxrate100M (4K60 is no longer capped at 12M). Recording uses FFmpeg installed on the machine (auto-detected from PATH, LEXORA_FFMPEG, or the path in settings; no GPL binary is bundled inside the portable exe).

Lexora is a desktop AI translation and understanding tool for Windows. Select text in any application — a browser, Word, PDF reader, IDE and more — and a non-activating floating toolbar offers translation, summarization, explanation, polishing, read-aloud, copy and search. You can also capture a screen region and send the screenshot directly to OCR, translation, explanation or custom image skills.

**Highlights of the 0.4.5 / screen recording + quick chat & free tool services**

- **Screen recording**: independent capsule with source/quality/focus dropdowns, fixed transparent canvas with no expand flicker, region select and in-preview rendering progress, four auto-focus modes with theme-colored circular click ripples, compact control bar, FFmpeg auto-install and plain-text path.
- **Quick notes (R31)**: press `Alt+R` for the frameless notes workspace: collapsible searchable sidebar with favorites, folders, drag reorder and drag in/out; Notion-style BlockNote editor with Markdown autosave, inline rename, locked preview and `/` slash commands. Notes live as `.md/.markdown/.txt` under `notes/` in the data folder.
- **Quick chat mini window**: multi-session history with renaming, image chat, slash commands, regenerate/branch, persisted failed turns and per-request current-time context; user text messages also get copy and read-aloud icon buttons beneath the bubble (same TTS/system fallback and speaking animation; no regenerate/branch on user turns); a Rare UI Rail TOC-inspired conversation map with a paper-plane animation, hover previews and click-anywhere navigation.
- **Model service**: `/models` metadata trims context and uses provider-default max output; bundled local Qwen3.5 models now run at **32K context / 4096 max output** (vision included) with budgeted tool results; DeepSeek, OpenAI, Kimi, Zhipu and OpenCode presets with per-provider profiles.
- **Tool service**: DeepSeek Search / Fetch / TTS plus free or free-tier **SearXNG, Wikipedia, Tavily** web search and **Google Translate TTS, VoiceRSS** speech; provider selectors use each service's official brand marks (SearXNG, Wikipedia, Tavily, Google Translate, VoiceRSS, DeepSeek) instead of a generic globe, and the Google TTS label follows the UI language (Google 翻译 in Chinese → Google Translate in English); each provider's API-key editor sits directly below its selector, and every key is stored with Windows DPAPI.
- **Interface & interaction**: Rare UI AI status and streaming responses, Taste 2.6 themes, global motion toggle, the Rail TOC-style conversation map, accent-only Inline AI Status shimmer, immediate equalizer feedback for read-aloud, and the complete selection/screenshot/long-screenshot workbench.
- **Selection toolbar refinements**: overflowing skill sets are measured invisibly and the window is settled before the first visible paint, so the ribbon never visibly shrinks/jitters; the More menu is now a shadowless standalone theme-radius card with an 8px gap, content-fitted width aligned to the More button, and only the card plays a light 120ms fade/slide-in, without narrow-window clipping.
- **Reliability & release**: settings schema **23** migrates automatically; Stable/Preview update channels; one portable executable with no installer.

## Screenshots

<p align="center">
  <img src="docs/images/settings.png" alt="Lexora Settings overview with grouped navigation and status cards" width="720">
</p>
<p align="center"><sub>Settings · Overview — grouped navigation, model service status, selection behavior and shortcut cards</sub></p>

<p align="center">
  <img src="docs/images/quicktranslate.png" alt="Lexora Quick translate: two-column source and streaming translation" width="720">
</p>
<p align="center"><sub>Quick translate — a frameless two-column workbench summoned with Alt+X, with adaptive height</sub></p>

<p align="center">
  <img src="docs/images/picker.png" alt="Lexora AI result panel with source and target languages, original text, translation and follow-up input" width="360">
  &nbsp;&nbsp;
  <img src="docs/images/picker-skill-switch.png" alt="Lexora AI panel skill quick switch blooming icon-only skills from the top-left icon" width="360">
</p>
<p align="center"><sub>Left: AI result panel with streaming Markdown, language selectors and follow-ups. Right: radial skill quick switch.</sub></p>

<p align="center">
  <img src="docs/images/theme-gallery.png" alt="Lexora theme gallery: 76 styles and 64 palettes" width="720">
</p>
<p align="center"><sub>Theme gallery — 76 style directions × 64 palettes, synchronized across every window</sub></p>

<p align="center">
  <img src="docs/images/model-service.png" alt="Lexora Model service: online API preset and endpoint" width="720">
</p>
<p align="center"><sub>Model service — online API presets, endpoint, API key and model selection, or switch to local models</sub></p>

## Features

### Model service: online APIs and local offline models

- Works with any OpenAI-compatible endpoint and ships presets that fill in the endpoint while clearing the previous key and model:

  | Preset | Default endpoint |
  | --- | --- |
  | DeepSeek | `https://api.deepseek.com` |
  | ChatGPT (OpenAI) | `https://api.openai.com/v1` |
  | Moonshot Kimi (China site) | `https://api.moonshot.cn/v1` |
  | Zhipu GLM | `https://open.bigmodel.cn/api/paas/v4` |
  | OpenCode Go | `https://opencode.ai/inference/go/openai/v1` (models: `https://opencode.ai/inference/go/v1`) |
  | Ollama (local) | `http://127.0.0.1:11434/v1` |
  | LM Studio (local) | `http://127.0.0.1:1234/v1` |
  | Custom | Any OpenAI-compatible URL |

  OpenCode Go requests automatically include a stable `x-opencode-session` header. OpenCode's free tier is restricted to the official OpenCode client and rejects third-party clients, so an “OpenCode Free” preset is not offered; external clients should use paid models or an OpenCode Go subscription.
- Fetch available models from `/models` or enter a model name manually; test the connection from Settings; 38 translation target languages are available.
- **Local llama.cpp**: install the engine in the app and download or import GGUF models. Bundled **Qwen3.5 0.8B / 2B / 4B** variants (`Q4_K_M` and `Q3_K_M`, with vision projectors) share one manually selected model for every local AI task. Download progress, hardware recommendation labels and manual GGUF import are included. Pick **CPU** or **GPU (Vulkan)** manually; **Performance mode** (on by default) skips preloading at startup, wakes on the first request and unloads after an idle timeout of Never / 1 / 5 / 10 / 30 / 60 minutes (default 5) to release RAM and VRAM; Start / Stop / Restart plus automatic restart, idle unload and on-demand wake all show loading states.
- API keys and settings stay on your machine. Keys are encrypted with **Windows DPAPI** (CurrentUser scope + app entropy) in `secrets.json`; `settings.json` and renderer-facing state only carry an `apiKeySet` boolean, and saved keys can never be viewed again — only replaced or cleared. Data is sent only to the provider you configure or to the local engine.

### Selection capture and the AI result panel

- Trigger the toolbar by dragging a selection, double-clicking a word or triple-clicking a paragraph. Selections are read through UI Automation with a clipboard fallback (terminals use `Ctrl+Shift+C`, and rich clipboard data is handled). The toolbar never steals keyboard focus.
- Built-in text skills: **translate, summarize, explain, polish, read aloud, copy, search**; polish and screenshot can be toggled individually.
- The result panel renders streaming Markdown (headings, lists, code, tables, links) and supports copy, read aloud, stop, retry, pinning, dragging and adaptive height. Follow-up suggestions (up to three) and multi-turn conversations are generated dynamically with a character-budgeted context.
- A unified translation prompt covers sentences, paragraphs and single words. Explanation, summarization, polishing and image explanation each have editable prompts; custom skills support variables such as `{text}`, `{target}` and `{program}`.
- Automatic target language resolves from the detected or manually chosen source language and the current UI language. The target selector only lists concrete languages while the source selector keeps “Auto detect”. 38 languages are supported.
- Output protection: a conservative cross-chunk repetition detector stops runaway generations while preserving the first coherent output; legitimate repetition in translations/polish, code, tables and OCR is protected.
- **Skill quick switch**: click the skill icon at the top-left of the result panel to bloom icon-only options along an elliptical arc with staggered spring animation. Text panels list enabled result-producing text skills (translate, summarize, explain, polish and custom text skills); screenshot panels list enabled AI image skills (OCR, translate, explain image and custom image skills). Clicking an option reruns that skill immediately on the same selected text or last screenshot — no new selection or capture required.
- The trigger carries a permanent dropdown badge; hovering gives the button, icon and badge a springy squash-and-rebound bounce. The hover caption appears in free space at the top-right and never covers icons or the panel title.

### Quick translate panel

- Press **Alt+X** (configurable) to open a frameless standalone window with source text on the left and a streaming translation on the right. Supports `Ctrl+Enter`, language swap, copy, read aloud, pinning and elapsed-time display.
- Source language can be auto-detected offline across 38 languages or chosen manually. The target is a concrete language from 38 options — never a vague “Auto detect” entry.
- History keeps the latest 500 translations with search, single-item delete, confirmed clear and click-to-refill. Window height adapts smoothly, and the window hides on blur unless pinned.
- UI language changes apply immediately, with complete Chinese and English interface copy.

- **Quick notes (R31)**: press `Alt+R` for the frameless notes workspace: collapsible searchable sidebar with favorites, folders, drag reorder and drag in/out; Notion-style BlockNote editor with Markdown autosave, inline rename, locked preview and `/` slash commands. Notes live as `.md/.markdown/.txt` under `notes/` in the data folder.
### Quick chat mini window

- Press **Alt+Space** (remappable in Settings → Keyboard shortcuts) to open a frameless Taste-styled chat mini window. The header Pin keeps it pinned on top (pinned by default; when unpinned it hides on blur); drag to move, `Esc` to hide, and reopen to resume the conversation.
- Bubbles and the composer follow **Rare UI**'s Chat language: avatar + sender + bubble rows, hover-revealed copy/read icon actions, a Rare-styled controlled composer with auto-grow, focus border, springy send/stop controls and loading indicator. Colours, fonts and radii follow the selected Taste theme instead of hard-coded rounded corners.
- Uses the current model service: **DeepSeek, ChatGPT (OpenAI)** and the other compatible presets online, or Qwen3.5 locally (CPU / Vulkan GPU with Performance mode and idle unload); the Gemini preset was removed and legacy configs migrate automatically.
- Multi-turn streaming Markdown, send/stop, copy answer, read aloud, new chat; model context is trimmed to the latest 20 messages / 8,000 characters; multiple conversations persist in `data/chat-sessions.json` with a history drawer (switch, auto-title from the first question, preview, delete, new conversation) and one-time import of the legacy single-session file.
- **In-chat model dropdown**: clicking the model indicator expands a menu inside the window that lists only the local model and already-configured online services (unconfigured placeholders are hidden); online providers use official brand icons (DeepSeek, ChatGPT/OpenAI, Moonshot, Zhipu, Ollama, LM Studio, OpenCode, etc.) and custom endpoints use a neutral icon. Switching archives/restores each provider's URL, key and model; the footer's “Configure model services…” is the explicit route to Settings.
- **Left/right bubbles**: Lexora answers sit on the left with the app logo as avatar; user messages align to the right with their own bubble, following the selected theme.
- **Quick commands**: Settings → Quick chat includes a Quick commands list: built-in presets (Translate, Polish, Summarize, Explain, Code) can be enabled/disabled and their English prompts edited; custom commands can be added, renamed, edited and deleted. Rows show the command icon, edit/toggle/delete controls share one line, and custom commands have no restore-default action. Type `/` in the composer to open the command menu, keep typing to filter and navigate with arrow keys.
- **Command interaction & English prompt defaults**: Type `/` anywhere in the composer (e.g. “Please /translate this”) to open the filtered command menu. Selecting a command only removes the `/command` token and shows a command icon inside the input—no prompt text is inserted into the message. The English default prompt is applied to the model request only when sending, and the user bubble shows the command marker. Placeholder: “Type a message, or / for commands”. All preset prompts default to English in both UI languages and remain editable in Settings.
- **Reply actions**: every AI message now has Regenerate (re-request from the context before that reply, replacing it and any later messages) and Branch into a new chat (copy all messages through that AI reply into a new session and switch to it).
- **Rare UI motion**: the reply status row uses Rare UI's real `ai-status` component and follows backend status events in real time — Thinking, Researching, Analyzing, Writing, Done and Failed each have their own animated icon (twinkling sparkle, travelling magnifier, pulsing bars, writing pen, check mark, error shake); active states add a sweeping gradient label and timer. Streaming replies use `streaming-response` (character/word reveal, gliding caret, staggered fade); attribution is included under About → Rare UI (MIT + Commons Clause + Attribution).
- **Message scrolling & conversation map**: the message list hides its native scrollbar and uses a compact conversation map inspired by Rare UI **Rail TOC** (a paper plane flying along a rail to the current section): each message gets a theme-coloured tick (short for user, longer for assistant), the plane glides with a spring to the reading position and flips when moving up/down, read ticks and the progress rail use the theme accent, hover/focus shows a role + preview card, and clicking smoothly jumps to that message. A scroll-to-latest button remains when scrolled up.
- With a command selected in the composer, pressing **Backspace** at the start of the input (or anywhere while it is empty) removes the selected command.
- The default chat system prompt now reads like a warm, natural friend rather than a rigid assistant. The Settings navigation group “Translate” was renamed to “Assistants” (快捷助手).
- **Settings dropdowns**: provider presets use a custom menu with each provider's official logo; the model menu supports type-to-search, and fetched model lists persist in settings (`provider.online.models`, schema 19) and per provider profile, so they remain available after restart; switching presets clears the list for the new provider.
- **Borderless chat window**: the outer 8px transparent gutter, card outline/shadow and rounded corners were removed so the chat surface fills the native window.
- **Tools / 工具服务**: the settings page follows the normal single-column `PanelCard` layout (no inner left/right rails). The first card holds the DeepSeek credential (write-only key encrypted with Windows DPAPI, never viewable after saving, replace/clear; the “reuse DeepSeek model key” button and fallback are gone). Below it, “Web search” and “Text-to-speech” are separate capability cards; each has a **provider selector** (`tools.webProvider` / `tools.ttsProvider`, currently built-in DeepSeek, so new providers can be switched in place) plus its own switch and options: result count, read result pages, and the `stella` (female) / `tide` (male) voices. Copy is concise; everything is opt-in and billed separately.
- **Model limits follow provider/model defaults**: online requests no longer send a fixed `max_tokens` (the old global 1024 exhausted reasoning models and produced reasoning-only empty answers); the provider applies the selected model's default max output. When `/v1/models` exposes `context_length` / `context_window` / `max_input_tokens` and `max_completion_tokens` / `max_output_tokens`, it is stored in `provider.online.modelLimits` and used to trim chat history; otherwise a conservative budget is used while output still uses provider defaults. Bundled local Qwen3.5 models carry fixed built-in parameters (**32K context / 4096 output**, vision included) and no longer borrow the online `maxTokens`. With web tools enabled, history gets a smaller budget and total tool-result text is capped to the context window, so local models no longer hit `request exceeds available context size`. Failed AI messages keep their error bubble and are persisted in the session file, so they survive reopening the chat; subsequent requests never send failed turns to the model.
- **Current time context**: every chat request appends the host's current local date, weekday, exact time and timezone to the system prompt (never persisted into messages); the model can answer “today / now / a moment ago” accurately.
- **Get-key links and leaner key controls**: the API Key label in Model services and Tools has a “Get key” link that opens the provider console through `open_external` (DeepSeek, OpenAI, Kimi, Zhipu, OpenCode). The Model services key row drops its status icon/“encrypted, not viewable” caption; buttons are just “Save” and “Clear” without icons.
- **Native tool calling for web chat**: the composer's icon-only web-search toggle (beside the image button) lights up when pressed; hovering or focusing either button shows an explanatory tooltip. With it on, the model calls the native `web_search` / `web_fetch` function tools on its own, across multiple rounds, and cites sources in its answer. There is no synchronous pre-search before sending and the user message/history stays clean. Backend status events report the current query or URL so Inline AI Status can switch phases live.
- **Global read-aloud**: DeepSeek TTS is now the shared read-aloud backend across windows — quick-chat replies, quick-translate results and selection panel/toolbar read-aloud all prefer TTS and fall back to system speech on failure. Audio plays from a `blob:` URL released on stop/end, and the CSP allows `media-src 'self' blob: data:`. While loading/playing, every read-aloud icon becomes a four-bar equalizer with staggered bars (not a simple icon scale pulse) and returns to the speaker glyph when stopped. Composer tooltips are trimmed to “Add images” and “Web search”.
- Inline AI Status shimmer is painted directly on the `data-slot="ai-status-shimmer"` inner text span (`background-clip: text` plus a CSS `background-position` animation), so the first “Thinking” and later states use the same working layer. Picker/screenshot AI panel read-aloud switches to the live equalizer immediately on click instead of waiting for TTS synthesis or voice enumeration. Voice options follow the official DeepSeek API docs (`stella` / `tide` only; web-app `mira` / `echo` are not in the tools API enum), and their corners now inherit the Taste theme radius instead of a fixed value.
- **Feedback 5**: Inline AI Status shimmer now uses the theme accent (`var(--lx-accent)`) with a wider highlight band and a soft drop-shadow, so the sweep is clearly visible and follows the theme. Each history row has an edit icon left of delete for in-place renaming (Enter saves, Esc cancels, empty names rejected) via `chat_rename_session`. Local-model web search passes `--jinja` explicitly and uses a stronger tool instruction (it has real `web_search`/`web_fetch`, must never claim it cannot access the web); a real Qwen3.5-2B smoke called the native `web_search` without context overflow. Built-in local limits: **16,384 context tokens / 2,048 max output tokens**.
- **Feedback 6**: built-in local limits are doubled to **32,768 context / 4,096 max output tokens** (vision included). Time context is localized (zh/en) and, for local models, a short time hint is also prepended to the latest user message (`[当前系统时间：2026年12月20日 星期日 …]`) so small models no longer ignore the system-prompt clock and guess the wrong year. The whole conversation-map track is clickable: clicking anywhere jumps to the nearest message tick by vertical ratio (fast navigation without hitting tiny ticks). Inline AI Status drops the drop-shadow halo, narrows the highlight band to 38%–62%, and uses 250% background / 1.6s, leaving only the theme-accent text shimmer.
- **Feedback 7 (free tool providers)**: the Tools service adds free / free-tier providers selectable inside the Web search and Text-to-speech cards: **SearXNG** (free, no key; defaults to the public `https://searxng.world` instance, editable to any public/self-hosted instance that allows `format=json`), **Wikipedia** (free, no key; official MediaWiki API, picks Chinese/English by query), **Tavily** (free tier, 1,000 API credits per month, no credit card, API key required), **Google Translate TTS** (free, no key; 5 languages, long text split automatically), **VoiceRSS** (free tier, 350 requests/day, API key required). DeepSeek remains the paid default. Tavily/VoiceRSS keys are encrypted with Windows DPAPI in `secrets.json` and exposed only as `apiKeySet`; **the key editor now sits directly under the selected provider inside each capability card** (hidden for keyless free providers; DeepSeek appears inline wherever it is selected, and the separate top credential cards were removed). The HTTP client respects `HTTP(S)_PROXY` / `NO_PROXY` (localhost mock and self-hosted instances stay direct), and Wikipedia gets a descriptive `Lexora/0.4.4` User-Agent to avoid 429. Settings schema is now **23**. Conversation-map top-click fix: the whole track, plane, rail and top/bottom padding of the map are clickable and jump to the nearest tick by vertical position (verified with real mouse E2E).
- **Image conversations**: attach up to four PNG / JPEG / WebP images via the Image button, paste or drag-and-drop (automatically downscaled and encoded as JPEG); image-only turns are supported, thumbnails render in user bubbles, images persist with the session, online requests send `image_url` content and local multimodal models load the vision projector (mmproj).
- Streamlined UI: Pin is always the first header action; the empty-state explanatory copy and starter prompts, bottom shortcut hints, send-selection-to-chat and chat Quote-selection features were removed.
- The composer is a controlled Rare-UI-styled input (auto-grow, focus border, springy send/stop controls, localized accessible labels) to support image picking, paste, drag-and-drop and image-only sending.
- Settings → Quick chat: enable switch and system-prompt editor (built-in default restorable, response language follows the interface language automatically).

### Screenshot, annotation and AI image skills

- Press **Win+Shift+X** (configurable) to start a region capture. Each monitor shows a frozen screenshot overlay; drag to select, move the selection, resize with eight handles and inspect colors with the magnifier.
- The default screenshot toolbar enables `Pin / Shape / Arrow / Pen / Text / Mosaic / OCR / Translate / Explain / Long screenshot`. The numbering tool is off by default and can be enabled and reordered in Settings → Selection behavior → Toolbar skills. Long screenshot is enabled by default since 0.4.3, with automatic migration for the previous default configuration.
- Annotations include rectangle, ellipse, line, arrow, pen, text, numbering and mosaic; preset colors, an HSV color picker and an eyedropper; select, move, resize, rotate, delete, undo and redo. Annotations are composited into exported images.
- Clicking OCR, translate, explain or a custom image skill opens the AI result panel **centered on the selected region**, and it stays centered as content grows. Switching image skills reuses the captured image and OCR cache instead of taking another screenshot. Cross-monitor selections disable annotations and long screenshots but still allow copy, pin and AI image skills.
- Screenshot results support target-language changes, retry, follow-ups and a clipboard-image hint. Lexora's capture UI can be recorded or photographed by system tools.

### Pinned images and long screenshots

- **Pin** turns a selection or annotated image into a borderless, always-on-top window. Drag, zoom, copy, delete (two-step confirmation) and close with double-click or `Esc`. In edit mode you can keep annotating, run AI skills and export the image. Very tall pinned images stay readable at a suitable width and scroll inside the window.
- **Long screenshot** uses `screenshot-stitch` verified multi-frame stitching, with manual and automatic scrolling, vertical or horizontal capture, fixed header/footer and sidebar detection, and deduplication by changed-pixel ratio to avoid bad stitches from repeated scrolling.
- Clipboard output and pins use the verified full image. The live preview keeps aspect ratio with a 240 CSS px minimum width, scrolls for extremely tall captures and uses lossless PNG; a `library_verified` hit reuses the verified result to finish faster.
- Completion copies and pins the result; cancel restores the selection, toolbar and frozen screenshot. See [ROADMAP](ROADMAP.md) and [CHANGELOG](CHANGELOG.md) for known limitations and details.

### Themes, appearance and motion

- **Theme gallery**: 76 style directions control radius, typography, weights, tracking, scale, density and motion; 64 palettes control ground, surface, ink and accent and sync with Rare UI components. The default is **Horizon + Signal red, white**. The brand logo is fixed signal red and does not follow theme colors.
- Themes synchronize across Settings, the Picker window/toolbar, Quick translate, capture overlays and toolbars, color palette, Pin and long-screenshot preview/controls.
- **Interface animations** (App & startup → Interface animations, on by default): turning it off completely disables CSS animations, transitions and smooth scrolling and broadcasts the setting to all open windows.
- When on, motion includes staggered page/card entrances, elastic theme-gallery dialogs and card hover, a spring-gliding active navigation pill, switch thumbs that slide left/right with squash and rebound, toast pop-ins, dropdown/menu pop-outs, incremental streaming Markdown fade-ins with a caret, smooth adaptive-height transitions for Picker/Quick, the Q-bouncy quick-switch trigger and the radial skill bloom. `prefers-reduced-motion` is honored unless animations are explicitly enabled.

### Languages and portability

- Interface language: Follow system / 简体中文 / English. First launch picks a language from the Windows region and time zone; switching applies immediately without restart and covers Quick translate, Picker, capture, Pin, long screenshot, Settings and hints. A small number of low-level Rust diagnostic messages remain Chinese.
- **One portable executable**: about 13 MB in 0.4.3, no installer or extra runtime bundles. Starts silently in the system tray as a single instance, with optional launch at login, and can be exited from Settings.
- Data defaults to the `data/` folder beside the executable (restricted directories fall back to the application data folder). Engines, models, logs, settings, chat sessions and history stay local. Settings schema is **19**; older configurations normalize and migrate automatically while preserving custom skills.

### Automatic updates and release channels

- Settings → About → Version updates offers two channels: **Stable** (default) and **Preview**.
  - **Stable** considers only non-prerelease, non-draft releases and never offers preview builds.
  - **Preview** considers both stable releases and preview releases, selecting the highest eligible SemVer version. A stable release outranks its own `-rcN`; preview counters compare numerically (`rc10 > rc2 > rc1`), and drafts are always ignored.
- Version rules: stable releases use `vX.Y.Z`; previews use `vX.Y.Z-rcN` (`N` starts at 1, based on the current stable version). CI stamps the `-rcN` version into preview builds and publishes them as GitHub **prereleases**, never taking Latest.
- Lexora checks automatically shortly after launch and every six hours, and also on demand. A new version raises a native Windows notification; the About page shows Markdown release notes and can download, replace the current executable and restart while leaving `data/` untouched.

## Quick start

1. Download `Lexora-<version>-win-x64.exe` from [Releases](https://github.com/monk233/lexora/releases), place it in any writable folder and double-click it. The first launch is silent — no window appears.
2. Right-click the tray icon or double-click it and choose “Show settings”. Closing Settings keeps Lexora running in the tray; use “Quit Lexora” in Settings or the tray menu to exit completely. The refreshed tray menu follows the UI language (Open settings, Enable selection translation, Quick translate, Quick chat, Start recording, Quit Lexora); the old manual local-model start/stop entry is removed because local models load on demand and unload when idle.
3. Open **Settings → Application → Model service**:
   - **Online API**: choose a provider preset, enter the API key, click “Fetch models” to pick a model (or type one), then “Test connection”.
   - **Local models**: switch to Local model, download or import a GGUF model, manually select a Qwen3.5 model and click “Start”. The engine and models stay local and work offline.
4. Select any text to see the floating toolbar. Default shortcuts:
   - `Alt+X`: open Quick translate
   - `Alt+Space`: open Quick chat
   - `Win+Shift+X`: capture a region (then choose OCR, Translate, Explain, Long screenshot and more)
   - Shortcuts, toolbar skills, prompts, theme, interface animations and update channel can all be changed in Settings.

> Windows 11 hides new tray icons behind the “^” overflow area by default; drag the icon onto the taskbar to keep it visible. WebView2 Runtime is required (normally preinstalled on Windows 11; install Microsoft Edge WebView2 Runtime on Windows 10 if needed).

## Build and test from source

Prerequisites: Windows 10/11, **Node.js 20+** (CI uses Node 22), **Rust 1.85+**, Visual Studio C++ build tools and WebView2 Runtime.

```powershell
# 1. Install frontend dependencies
npm ci

# 2. Build (assembles the React frontend then compiles the Tauri release)
npm run build
# Output: src-tauri/target/release/lexora.exe

# 3. Produce the portable release executable
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-portable.ps1 -SkipBuild
# Output: dist/Lexora-<version>-win-x64.exe
```

Useful development and validation commands:

```powershell
npx tauri dev                 # development mode
npm run dev:web               # Vite-only frontend dev server
npm run build:web             # assemble frontend/dist only
npm run typecheck:web         # TypeScript type checking
npm run test:web              # Vitest frontend tests
cd src-tauri; cargo test      # Rust backend tests
```

> Before running `cargo test` or `cargo check` on its own, run `npm run build:web` once so Tauri can embed the generated `frontend/dist`.

`frontend/dist` is generated from the React multi-page Vite entries and embedded in the executable; the old zero-build native `web/` frontend is no longer used.

Real Tauri/WebView2 end-to-end checks (isolated data directories, real IPC and CDP-driven UI; covers Settings, Quick translate, Pin, Picker, capture and long screenshots):

```powershell
npm run build:e2e
node tests/r2/settings-e2e.mjs
node tests/r2/quicktranslate-e2e.mjs
node tests/r2/pin-e2e.mjs
node tests/r2/picker-e2e.mjs
node tests/r2/capture-e2e.mjs
node tests/r2/longshot-e2e.mjs
```

## Project structure

```text
frontend/
  src/
    windows/        React window entries (settings, quicktranslate, picker, capture, pin, longshot…)
    components/     Settings panels, Picker, quick translate, annotations, Taste theme gallery, etc.
    hooks/          Settings form, streaming translation, Picker/capture/preview controllers and state
    lib/            Models/skills/prompts, i18n, theme and motion preferences, OpenAI-compatible bridge
    styles/         Taste 2.6, theme variables, per-window styles and motion layer
  *.html            Vite multi-page entries
src-tauri/
  src/             Rust backend: selection capture, WGC screenshots/OCR, Pin, long screenshots, llama.cpp, Tauri commands, settings and updater
  tauri.conf.json  Tauri v2 configuration
tests/r2/          Real WebView2 CDP end-to-end tests
tests/mock-openai-server.js  Local OpenAI-compatible mock server
scripts/           Frontend assembly, portable build, icon/engine download and release notes scripts
docs/              Architecture, contracts, build/user docs; docs/images holds README screenshots
.github/workflows/ CI (tags or manual only) and Release workflow
```

Core stack: **Tauri v2 / Rust** (`rdev`, Windows UI Automation, `xcap` WGC, `native-ocr`, `screenshot-stitch`, `llama.cpp`, `whatlang`, `reqwest`, and more) + **React 18 / TypeScript / Vite / Tailwind CSS / Rare UI / Lucide**.

## Settings and data

- Settings file: `<data directory>/settings.json`, schema version **24**. Values are normalized, clamped and migrated on load/save; invalid fields fall back to defaults. Upgrades move a legacy default Quick-translate shortcut from `Alt+Space` to `Alt+X` so it no longer collides with the new chat shortcut; customised shortcuts stay unchanged. API keys are never written to settings: they are encrypted with Windows DPAPI (CurrentUser scope + app entropy) into `<data directory>/secrets.json`, settings and command responses expose only `apiKeySet`, and legacy plaintext keys are migrated out of the old settings file on startup. `provider.online.modelLimits` stores optional context/output limits published by `/models`; `tools.webProvider` and `tools.ttsProvider` store the selected provider per capability.
- Key switches: `app.animations` (interface motion, default `true`), `app.updateChannel` (`stable` by default / `preview`), `app.language` (`system` / `zh` / `en`), `picker.panelMode` (`auto` by default; legacy `scroll` remains compatible).
- Local inference: `provider.local.device` (`cpu` by default / `gpu` Vulkan), `provider.local.lowResource` (`true` by default: no startup preload, wake on demand), `provider.local.idleTimeoutMinutes` (`0` never unload, or `1/5/10/30/60`, default `5`).
- Quick chat: `chat.enabled` (default `true`), `chat.hotkey` (default `Alt+Space`), `chat.systemPrompt` (optional override; empty uses the built-in default), `chat.pinned` (default `true`, keep the mini window on top).
- Online service profiles: `provider.onlineProfiles` (introduced in schema 17) stores configured `baseUrl` / `modelsBaseUrl` / `apiKeySet` / `model` / `modelLimits` per provider, and incomplete profiles are pruned; switching presets in Settings or models in the chat dropdown archives and restores them automatically (each profile's key is looked up from the encrypted store by profile id). `chat.instructions` (schema 18) stores built-in and custom quick commands; `provider.online.models` and the per-profile `models` field (schema 19) persist the last successfully fetched model ids (deduplicated, capped at 300). Schema 21 moves model and tool keys to `secrets.json` with `apiKeySet` flags; schema 22 adds `modelLimits`, capability-level provider selection, and persisted error metadata on failed chat messages. Schema 23 adds free tool providers: `tools.searxng.instanceUrl`, `tools.google.tts`, `tools.tavily` and `tools.voicerss` (the latter two with encrypted `apiKeySet` keys).
- Screenshot skills: `picker.captureSkills` stores enabled entries in toolbar order; the current default includes `longshot` and excludes `number`. Image custom skills are enabled in the screenshot toolbar list, text custom skills in the text toolbar list.
- Update-channel resolution runs in the Rust backend; manual checks, update installation and the background auto-check read the same persisted setting. Switching channels clears old check results and ignores stale background events.
- Documentation: build and release process in [docs/building.md](docs/building.md), architecture in [docs/architecture.md](docs/architecture.md), behavior contracts in [docs/contracts.md](docs/contracts.md), and the user guide in [docs/user-guide.md](docs/user-guide.md).

## Contributing

Issues and pull requests are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md) before getting started (do not publicly disclose exploit details for security issues).

- Before submitting, run type checks, frontend tests or Rust tests relevant to your change. Changes touching real windows or IPC should add or run the matching `tests/r2/*-e2e.mjs` checks.
- Style: Rust follows `cargo fmt` and existing module conventions; TypeScript/React keeps types explicit and handles promise errors; UI copy is updated in both Chinese and English in `frontend/src/lib/i18n/messages.ts`.
- Commits follow Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`, etc.); release notes are generated from [CHANGELOG.md](CHANGELOG.md) and git history.

## Acknowledgements

Special thanks to **Taste Skill (`design-taste-frontend` 2.6)**: its design methodology, catalog of 76 styles and 64 palettes, tool-interface guidance, motion benchmarks and bundled fonts form the foundation of Lexora's Rare UI redesign and Taste 2.6 theme system.

Thanks as well to these open-source projects and communities: **Tauri**, **React**, **Vite**, **Tailwind CSS**, **Rare UI**, **Lucide**, **llama.cpp**, **Qwen3.5**, **rdev**, **whatlang**, **xcap**, **screenshot-stitch**, **native-ocr**, and everyone who contributes code, testing and feedback to Lexora.

## License

[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) © Lexora contributors (SPDX: `LicenseRef-MITNC-1.0`). MIT-style terms for everyone except Anthropic, PBC and its affiliates/Claude-related excluded parties; this is source-available, not OSI open source. Third-party dependencies, fonts and components keep their original licenses (see bundled LICENSE files and `SOURCES.md`).
