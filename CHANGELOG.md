# Changelog

本项目遵循 [Semantic Versioning](https://semver.org/) 与 [Keep a Changelog](https://keepachangelog.com/) 风格。中文在上，English below。写法请遵循 [文档书写规范](docs/writing-style.md)。

# 中文

## [0.4.7] - 2026-12-30

### 新增

- **主动唤出划词工具条与快捷键开关**：新增全局快捷键 `Alt+C` 主动唤出划词工具条；所有全局快捷键均支持独立开关，并统一规范化快捷键名称。
- **搜索技能智能识别链接**：划词内容为网址时，触发搜索技能会直接在浏览器中打开链接，而非跳转搜索引擎。

### 修复

- **划词触发与复制体验**：修复任意双击误弹划词工具条，以及划词后按 `Ctrl+C` 复制失败甚至误输入字符 `c` 的问题；优化划词行为中搜索配置项的展示位置。
- **长截图滚动更完整**：修复滚动截图时漏掉部分画面的问题，优化平滑滚动、固定页眉/页脚/侧栏及超长页面下的连续拼接与自动滚动停靠体验。

## [0.4.6] - 2026-12-24

### 新增

- **快捷笔记全面升级**：本地 Markdown 笔记支持所见即所得编辑，标题、列表、待办、代码块、表格、公式、颜色、字号和图片/视频/音频/文件上传一应俱全。
- **可定制的输入体验**：`/` 斜杠命令和划词工具栏可在设置中自由开关、拖拽排序；自动识别有序/无序/待办列表及字母、罗马数字编号。
- **笔记 AI 与右键菜单**：AI 技能支持划词改写与光标续写，思考/书写状态和确认操作都以内联胶囊跟随光标；自定义右键菜单可复制、剪切、粘贴及对齐，媒体和普通文件会真正写入系统剪贴板。
- **界面优化**：快捷笔记设置改为横向分类 Tab；设置窗口、上传弹窗、表情选择器和工具栏更统一、更好用。

### 修复

- 修复快捷笔记右键菜单被原生菜单抢占、焦点丢失、媒体复制粘贴失效、列表标记首次隐藏、弹层互切关闭等问题。

## [0.4.5] - 2026-12-21

### 新增

- **快捷录屏**：按 `Alt+Q` 录制显示器、窗口、浏览器标签页或自由框选区域，支持画质、帧率、倒计时、麦克风和系统声音。
- 自动聚焦、点击光圈、荧光边框、录制状态胶囊等录制效果可自由开关；停止后直接预览并分享。
- 自动检测 FFmpeg，缺失时一键下载安装；本机无需手动配置即可开录。

## [0.4.4] - 2026-12-20

### 新增

- **快捷聊天**：`Alt+Space` 呼出迷你聊天窗，支持多会话、图片提问、快捷指令、联网搜索、重新生成、分支对话和对话地图。
- 联网搜索新增 SearXNG、Wikipedia、Tavily 等服务；语音新增 Google 翻译 TTS 与 VoiceRSS 等免费/免费额度选择。
- 在线/本地模型按上下文窗口智能裁剪对话，聊天响应更稳定。

## [0.4.4-rc1] - 2026-12-20

### 新增

- 本地引擎支持 **CPU / GPU（Vulkan）** 手动切换；默认性能模式按需启动，闲置自动释放内存和显存。
- 启动、停止、重启及自动卸载都会显示加载状态；Vulkan 引擎包可直接在应用内安装。

## [0.4.3] - 2026-12-19

### 新增

- 全新 **Taste 主题库**：76 种界面风格 × 64 套配色，设置、划词面板、翻译、截图、钉图和长截图即时同步。
- 设置与各工作窗口整体重设计，界面更清爽、留白更舒服；任务栏图标统一为 Lexora 品牌图标。
- 长截图、截图翻译和钉图编辑更可靠、更顺手。

## [0.4.2] - 2026-11-02

### 新增

- **快捷翻译面板**：`Alt+Space` 呼出双栏翻译，支持 38 种目标语言、自动识别源语言、流式译文、朗读、历史搜索与单条删除。
- 本地模型空闲自动停止，内存占用更低；模型回答可以随时停止并保留已生成内容。
- 离线语言识别更准确，新增跨分段重复输出保护，避免模型陷入循环。

## [0.4.1] - 2026-10-28

### 修复

- 修复全新安装首次启动时设置窗口无法读取配置的问题；配置保存只在单实例确认后执行，避免多实例并发写入。

## [0.4.0] - 2026-10-28

### 新增

- 内置 **Qwen3.5 本地模型**（0.8B / 2B / 4B，含视觉理解），可完全离线使用。
- AI 回答后自动生成最多 3 条追问建议，支持多轮追问。
- 自动检查更新、系统通知提醒、模型调用日志和本地模型管理功能。

## [0.3.0] - 2026-10-27

### 新增

- **截图标注**：矩形、圆形、直线、箭头、画笔、文字、序号、马赛克；支持选中、缩放、旋转、撤销/重做和取色器。
- **钉在桌面**：把截图和标注钉成置顶窗口，可拖动、滚轮缩放和二次编辑。
- **长截图**：手动滚动拼接超长网页或文档；截图支持跨显示器框选、窗口吸附和放大镜取色。
- 设置页可管理本地工具与自定义图片技能，支持开关和拖拽排序。

## [0.2.0] - 2026-10-25

### 新增

- AI 结果面板支持 **继续提问**，围绕原文与历史回答多轮追问。
- 单词翻译/解释改为词典式结果，并提供可点击的追问建议。
- 结果面板可拖动调整大小并记住尺寸；模型支持多个并行下载与单独取消。

## [0.1.0] - 2026-10-24

### 新增

- Lexora 首个公开版本：划词工具栏、翻译/总结/解释/润色/朗读/复制/搜索技能、流式 Markdown 结果面板。
- 支持在线 OpenAI 兼容模型（DeepSeek、OpenAI、Moonshot、智谱、Ollama、LM Studio 等）与本地离线模型。
- 支持 38 种翻译语言、自定义技能与提示词、图标选择、拖拽排序、Markdown 流式渲染、托盘驻留、自动更新和便携单文件发布。

# English

### [0.4.7] - 2026-12-30

#### Added

- **Manual selection toolbar hotkey and per-shortcut toggles**: added a global `Alt+C` hotkey to summon the selection toolbar on demand, independent enable/disable switches for all global hotkeys, and unified shortcut labels.
- **Smart link detection in Search**: triggering the Search skill on a URL opens the link directly in the browser instead of sending it to a search engine.

#### Fixed

- **Selection triggers and copying**: fixed false toolbar popups on arbitrary double-clicks and `Ctrl+C` copy races that could type `c`; moved the search engine settings directly under the Search skill.
- **More reliable scrolling screenshots**: fixed missed/skipped content while scrolling, improving continuous stitching for smooth scrolls, fixed headers/footers/sidebars, very long pages, and auto-scroll end detection.

### [0.4.6] - 2026-12-24

#### Added

- **Quick Notes, upgraded**: a local Markdown notes workspace with WYSIWYG editing for headings, lists, to-dos, code blocks, tables, equations, colors, font sizes and image/video/audio/file uploads.
- **A customizable typing experience**: toggle and drag-sort `/` slash commands and the selection toolbar; automatic list detection covers ordered, unordered and to-do lists, including letter and Roman-numeral markers.
- **Notes AI and a custom right-click menu**: AI skills for selection rewrites and cursor continuation, with inline thinking/writing status and confirmation capsules that follow the cursor. The custom menu supports cut, copy, paste and alignment; media and ordinary files are copied to the real system clipboard.
- **Refreshed UI**: Quick Notes settings now use horizontal category tabs, with cleaner, more consistent settings, upload dialogs, emoji picker and toolbar.

#### Fixed

- Fixed native context menus taking over, lost editor focus, broken media copy/paste, initially hidden list markers and popup switching that closed the newly opened menu.

### [0.4.5] - 2026-12-21

#### Added

- **Quick Record**: press `Alt+Q` to record a display, window, browser tab or custom region with quality, frame rate, countdown, microphone and system audio controls.
- Toggle auto-focus, click highlights, glowing border and recording status capsule; stop to preview and share immediately.
- Detects FFmpeg automatically and offers one-click installation when it is missing.

### [0.4.4] - 2026-12-20

#### Added

- **Quick Chat**: press `Alt+Space` for a compact chat window with multiple conversations, image questions, quick instructions, web search, regenerate, branches and a chat map.
- Added SearXNG, Wikipedia and Tavily web search plus Google Translate TTS and VoiceRSS speech options.
- Smarter context-window budgeting for online and local models keeps long conversations reliable.

### [0.4.4-rc1] - 2026-12-20

#### Added

- Manual **CPU / GPU (Vulkan)** selection for the local engine; the default performance mode loads on demand and releases memory and VRAM when idle.
- Loading states for start, stop, restart and idle unload; the Vulkan engine package installs inside the app.

### [0.4.3] - 2026-12-19

#### Added

- New **Taste theme library**: 76 interface styles × 64 palettes, synced instantly across settings, selection panel, translation, capture, pin and scrolling screenshot windows.
- Redesigned settings and workspaces with cleaner spacing and a consistent Lexora taskbar icon.
- More reliable scrolling screenshots, capture translation and pinned-image editing.

### [0.4.2] - 2026-11-02

#### Added

- **Quick Translate**: press `Alt+Space` for a two-pane translator with 38 target languages, automatic source detection, streaming results, read-aloud and searchable history with per-item deletion.
- Local models stop automatically when idle to save memory; AI answers can be stopped while keeping the generated text.
- Better offline language detection and cross-chunk repetition protection for model output.

### [0.4.1] - 2026-10-28

#### Fixed

- Fixed settings not loading on a fresh first launch; settings are persisted only after single-instance confirmation to avoid concurrent writes.

### [0.4.0] - 2026-10-28

#### Added

- Built-in **Qwen3.5 local models** (0.8B / 2B / 4B, including vision) for fully offline use.
- Up to three suggested follow-up questions after each AI answer, with multi-turn follow-ups.
- Automatic update checks, system notifications, model call logs and local model management.

### [0.3.0] - 2026-10-27

#### Added

- **Screenshot annotation**: rectangles, circles, lines, arrows, pen, text, step numbers and mosaic, with selection, resize, rotate, undo/redo and a color picker.
- **Pin to desktop**: pin screenshots with annotations as always-on-top windows; drag, zoom with the wheel and edit again.
- **Scrolling screenshots**: manually stitch long web pages or documents; cross-monitor selection, window snapping and a magnifier color picker.
- Manage built-in and custom image skills in Settings with switches and drag sorting.

### [0.2.0] - 2026-10-25

#### Added

- **Follow-up questions** in the AI result panel, using the source text and previous answers as context.
- Dictionary-style results for single-word translation and explanations, with clickable follow-up suggestions.
- Resizable result panel with remembered size; parallel model downloads with individual cancellation.

### [0.1.0] - 2026-10-24

#### Added

- First public Lexora release: selection toolbar with translate, summarize, explain, polish, read-aloud, copy and search skills, plus a streaming Markdown result panel.
- Online OpenAI-compatible models (DeepSeek, OpenAI, Moonshot, Zhipu, Ollama, LM Studio and more) and local offline models.
- 38 translation languages, custom skills and prompts, icon picker, drag sorting, Markdown streaming, tray residency, automatic updates and a portable single executable.
