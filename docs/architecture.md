# 架构说明

Lexora 是 Windows 桌面划词翻译工具，使用 Tauri v2 构建：Rust 负责系统集成与翻译，WebView2 渲染 UI，发布为免安装单 exe。

## 进程与线程

```
lexora.exe
├─ 主线程 / Tauri runtime
│   ├─ settings 窗口（WebView2，index.html）
│   ├─ picker 结果面板窗口（WebView2，透明置顶，picker.html）
│   ├─ picker-toolbar 临时划词工具栏窗口（WebView2，透明置顶）
│   ├─ quicktranslate 快捷翻译窗口（WebView2，透明置顶，quicktranslate.html；监听 `quick-locale`）
│   ├─ capture-<n> 截图 overlay 窗口（每显示器一个，隐藏复用，capture.html）
│   ├─ longshot 长截图预览窗口（手动滚动时显示，longshot.html）
│   ├─ pin-<id> 钉图窗口（置顶无边框，pin.html）
│   ├─ 托盘菜单
│   ├─ Tauri 命令（翻译、设置、模型下载、窗口控制、截图/长截图/pin）
│   └─ 异步任务：reqwest 流式翻译、llama-server 启停、下载
├─ 输入钩子线程（rdev）
│   └─ 鼠标拖动/多击/外部点击判断 → channel
├─ 截图快捷键线程（RegisterHotKey 消息循环）
│   └─ 全局快捷键 → start_capture（单实例截图守卫）
├─ 快捷翻译快捷键线程（RegisterHotKey 消息循环）
│   └─ 全局快捷键 → quicktranslate 显隐（`quick_set_hotkey` 热更新）
├─ 长截图抓帧线程（每次会话一个，阻塞线程内使用 xcap）
│   └─ 定时抓选区 → 行/列重叠检测 → 双向拼接 → 预览窗口
├─ 取词线程（每次请求一个，可抛弃）
│   └─ Windows UI Automation(COM) 读取选中文本，1.5s 看门狗
└─ llama-server.exe（本地模式，子进程）
```

## 模块

| 模块 | 职责 |
| --- | --- |
| `main.rs` | Tauri Builder、插件、窗口事件、生命周期、退出清理 |
| `commands.rs` | 全部 `invoke` 命令；组装 `StatePayload` 广播前端 |
| `windows.rs` | picker 面板、临时工具栏、settings 与 capture overlay 的几何、显示/隐藏和 pending payload |
| `capture.rs` | 截图会话：热点单实例守卫、xcap 抓屏、overlay 复用、裁切/标注合成、剪贴板、技能分发、长截图 seed/拼接算法 |
| `quicktranslate.rs` | 快捷翻译面板：全局热键（默认 `Alt+X`）、窗口显隐与 Pin、`quick_translate` 流式任务、翻译历史存储（`quick-history.json`，上限 500）、源语言启发式检测、界面语言变化时向面板推送 `quick-locale` |
| `chat.rs` | 快速聊天小窗：全局热键（默认 `Alt+Space`）、窗口显隐/拖动/Pin 置顶、`chat-sessions.json` 多会话存储（迁移旧单会话）、文本/图片/指令元数据校验与裁剪、`chat-event` 流式事件与界面语言同步；模型下拉由 `commands::chat_select_provider` 与 `provider.onlineProfiles` 支撑，`/` 快捷指令由 `settings.chat.instructions` 提供并由 engine 在请求前应用提示词 |
| `longshot.rs` | 手动滚动长截图：预览窗口、后台抓帧线程、双向（行/列）拼接、方向切换、完成/取消 |
| `pin.rs` | 钉在桌面窗口：图片 registry、DPI 适配尺寸、置顶窗口、拖动/复制/关闭 |
| `updater.rs` | 检查 GitHub Release、下载并替换 exe、助手脚本重启（自更新） |
| `tray.rs` | 托盘图标与菜单（显示设置、启用划词、本地引擎启停、退出） |
| `state.rs` | `AppState`：paths、logger、settings store、engine、selection、翻译任务句柄 |
| `settings.rs` | 设置 schema（v11）、归一化、原子持久化（`settings.json`）、`effective_language()` |
| `locale.rs` | 界面语言检测：Windows 区域（`GetUserDefaultLocaleName`）→ 时区键（`GetDynamicTimeZoneInformation`）→ 英文兜底 |
| `paths.rs` | 便携数据目录解析（exe 同级 `data/` 优先，回退 `%APPDATA%`） |
| `logger.rs` | 10MB 滚动文件日志，保留一个历史分卷，API Key 脱敏 |
| `win32.rs` | Win32 FFI：光标、显示器工作区、DPI、透明窗口/捕获排除、焦点移交、DWM 过渡禁用 |
| `selection.rs` | `rdev` 全局钩子、拖选/多击判定、触发取词、外部点击与键盘操作隐藏 |
| `selection/uia.rs` | 原生 UI Automation COM 取词（`CUIAutomation8` + 超时 + 重试） |
| `engine.rs` | 引擎门面：在线/本地路由、状态、模型/引擎下载 |
| `engine/openai.rs` | OpenAI 兼容 `/chat/completions` SSE 流式客户端 |
| `engine/llama.rs` | `llama-server.exe` 子进程管理（端口、健康检查、日志、退出清理） |
| `engine/models.rs` | GGUF 模型扫描、下载、导入、删除、引擎 zip 安装 |
| `engine/prompts.rs` | 翻译/总结/解释/OCR/图片提示词与错误文案 |

## 截图 / 标注 / 长截图数据流

```
快捷键 / 托盘 / picker「截图」
  → invoke("start_capture")（已在截图则拒绝：单实例守卫，contract §11.11.2）
  → capture.rs：xcap 抓屏（RGBA）→ 缓存 session → JPEG data URL
  → emit "capture-armed" → capture.html 读取 capture_monitor_info 绘制冻结截图
  → capture_ready：显示 overlay（透明窗口，隐藏期间已准备好像素，无黑屏/闪屏）
  → 用户框选 → capture-annotate.js 在透明 canvas 上画标注（本地、可撤销）
  → 复制/确认/图片技能/pin：
      - renderToPng(selection) 生成透明标注层（物理像素尺寸）
      - Rust 裁切原始 RGBA + alpha 合成标注层 → 剪贴板 / AI / pin
```

- **标注**：`web/capture-annotate.js` 纯前端 canvas 引擎（形状/箭头/画笔/文字/序号/马赛克，选中/移动/缩放/旋转/删除，撤销重做，选区裁剪，吸色）。导出只含已提交标注。
- **overlay 可见性**：overlay 与其他 Lexora 窗口不做捕获排除，系统截图/录屏可拍到截图界面；截图窗口禁用 DWM 过渡，退出时单帧隐藏不闪烁。
- **长截图（手动滚动，contract §11.14）**：
  1. 点击「长截图」→ `longshot_start`：overlay 保持可见并设鼠标穿透；页面进入 live 模式（隐藏冻结图/手柄，保留选框与遮罩，选区内显示目标应用实时画面）。
  2. 后台线程约 8fps 抓选区（四周内缩 2 CSS px 避免选框入镜），与已拼接图同时尝试向后追加 / 向前插入（竖向行采样，横向旋转 90° 复用）；无重叠标记 stalled。
  3. 每次拼接 emit `longshot-progress {width,height,frames,revision,stalled}`；预览窗口按 revision 节流拉 `longshot_preview`（PNG 约 720 宽，缓存），双缓冲淡入显示。
  4. 完成 → 全分辨率图写剪贴板 + `pin::create_pin`；取消 → 恢复 overlay 交互/UI。全程不自动滚动。
- **钉在桌面**：`pin-<id>` 置顶无边框窗口，图片内存 registry；尺寸按 DPI 适配工作区（普通图等比缩放无滚动条，长图保持可读宽度窗口内滚动）。

## 取词数据流

1. 用户拖动选中文本，或双击/三击选中单词/段落。
2. `rdev` 钩子判断「位移 ≥ 拖动阈值 的左键抬起」或多击（同一位置、间隔 ≤ 双击时间），向取词通道投递请求（回调内只做轻量判断，窗口可见性一律读原子量，绝不调用 Tauri 窗口 API）。拖动/双击容差取系统 `SM_CXDRAG` / `SM_CXDOUBLECLK` 在该显示器 DPI 下的物理像素值。
3. 过滤：功能开关、自身进程、黑名单、同文本 400ms 去重；捕获进行中的新触发不丢弃，取词线程每次处理前把队列抽干只保留最新一次。
4. 独立线程创建 UIA COM 客户端（连接/事务超时 1.5s/1s），读取焦点元素的 TextPattern 选区；只有「有 TextPattern 但选区为空」才重试 2 次（间隔 150ms，等待应用提交选区），「无 TextPattern」立即结束；主线程 `recv_timeout(1.5s)` 看门狗，超时放弃。
5. UIA 取不到文本时（Firefox、微信/QQ、Excel、PDF 阅读器、canvas 界面、JetBrains 非编辑器区域）走剪贴板回退：`picker.clipboardFallback` 开启时合成复制快捷键（终端目标用 `Ctrl+Shift+C`，其余用 `Ctrl+C`），最多等 240ms；读到新文本后把原剪贴板文本写回，原剪贴板是图片/文件时无法还原，会保留复制到的文本。
6. 得到文本 + 鼠标物理坐标 + 显示器 scale。无面板或面板未固定时调用 `windows::show_picker` 在主 picker 中显示新工具栏并替换旧面板；已固定面板时调用 `windows::show_toolbar`，在独立 `picker-toolbar` 窗口中显示，不中止旧请求。
7. 点击翻译、总结、解释、润色或文本自定义技能时，临时工具栏才调用 `picker_toolbar_run_skill` 替换旧面板；朗读、复制、搜索、截图入口不会立即替换面板。截图结果生成时才替换。点击外部只隐藏临时工具栏，未固定面板在普通外部单击后延迟隐藏，划词动作会取消该隐藏。
8. 可观测性：每次失败都写带前台程序名的 `WARN`（3 秒节流），成功日志带「应用：<进程名>」，UI Automation 失败转用剪贴板回退时单独记一条 INFO。

## 翻译数据流

```
picker.js → invoke("picker_translate", {requestId,text,targetLang})
          → commands.rs 中止旧任务、spawn 任务
          → engine.translate_stream()（在线：reqwest SSE；本地：确保 llama-server ready 后同样走 SSE）\n          → model.log 记录调用开始与完成/失败/取消、耗时、分块和输出字符数
          → 每块 emit_to("picker","translate-event", {requestId,type:"chunk",text})
          → renderer 增量显示；错误 type:"error" 显示错误面板
```

总结/解释：`picker_assist` 非流式等待完整结果。文本长度：翻译取 `picker.maxChars`（默认 5000），总结/解释取 8000 字符。

## 动态追问

所有 AI 文字/图片技能通过 `generate_followups` 独立生成最多 3 条建议，不使用固定预设。多轮追问保留原文、独立初始回答及有序历史；普通追问保留最近 10 轮，单段最多 4000 字符、总文本预算 20000 字符。图片追问继续携带原图，建议使用精简文字上下文。

动态追问时序：主回答收到首个非空 chunk 后启动建议预取；每次最多 3 条。主回答或本轮追问完成时，已有预取结果立即展示，否则最多等待 3000 ms；超时取消并静默丢弃迟到结果，不显示固定建议。该截止仅限制前端等待时间，不保证实机模型能在 3 秒内成功生成建议。多轮追问继续保留原文、初始回答与历史；建议生成另用精简上下文（原文和初始回答各最多 800 字符，最近 6 轮每段最多 500 字符，总计最多 3000 字符，输出最多 80 tokens），普通多轮追问预算保持不变。

在线使用当前配置的在线模型；本地严格使用用户手动选择且完整安装的 Qwen3.5 本地模型。后端通过 picker payload 的 `config.suggestionsAvailable` 提供能力状态；不可用时前端静默隐藏建议区与追问入口，不发起建议调用。建议生成失败或输出无效时返回空列表，不影响主结果。

建议任务以 `requestId` 登记，通过 `cancel_followups` 取消；新 AI 请求等待旧建议任务取消，避免模型切换干扰。关闭、隐藏或切换会话使前端版本失效，迟到回包同时校验会话、请求版本与轮次，不覆盖新结果；同轮建议缓存，成功回答后刷新。

## 离线模型与引擎

- 引擎：llama.cpp 官方 `b13526` 发布包；CPU `win-cpu-x64`（约 26MB）解压到 `<data>/engine/`，GPU `win-vulkan-x64`（约 30MB）解压到 `<data>/engine-vulkan/`。安装成功后写入 `.lexora-engine-tag` 版本标记，旧标记在设置页提示更新。
- 模型：GGUF 放在 `<data>/models/`；仅内置 Qwen3.5 0.8B / 2B / 4B 的 Q4_K_M、Q3_K_M 六种翻译 / 通用 / 视觉选项，均从 ModelScope 下载（Apache-2.0），也支持手动导入 GGUF。Qwen3.5 各档搭配对应的 `mmproj-F16.gguf`，本地按模型规格区分投影器文件名，避免不同规格互相覆盖。
- 选模：翻译、通用文本和视觉任务共用用户手动选择的唯一 Qwen3.5 模型，持久化到 `settings.provider.local.selectedModel`（settings schema v11，JSON 中为 `provider.local.selectedModel`）。未选择时返回明确提示，不自动替选；CPU、内存和显存检测只用于推荐标签及理由。推荐梯度以内存与线程为主、显存可升档：显存 ≥10GB 且内存 ≥16GB、线程 ≥8，或内存 ≥32GB 且线程 ≥12 时为 4B Q4；内存 ≥24GB 且线程 ≥8 为 4B Q3；内存 ≥16GB 按线程为 2B Q4/Q3；内存 ≥8GB、线程 ≥6 为 0.8B Q4；其余为 0.8B Q3。内置引擎为 CPU 版，显存不影响实际推理速度。切换选择后需重启本地引擎。旧 Qwen2.5 文件保留，不再参与内置自动选择。
- 设备与启动参数：`provider.local.device` 手动选择 `cpu`（`engine/llama-server.exe`，`-ngl 0`）或 `gpu`（`engine-vulkan/llama-server.exe`，`-ngl 99`）。公共参数 `-m <model> --host 127.0.0.1 --port <free> -c <ctx> -t <threads> -np 1 -b 512 -ub 256 --no-warmup --no-webui`，视觉请求追加 `--mmproj <path>`（`-c` 至少 8192）。应用同一时刻只跑一个流，因此只用 1 个 server slot；512/256 的批大小与 `--no-warmup` 用来压低常驻内存与启动峰值。实测 0.8B Q4 在 CPU `-c 4096` 下私有内存约 0.9GB，2B 约 1.7GB。
- 内存按需加载：启动与文字/翻译任务不加载视觉投影器（省 0.2–0.7GB），首次截图视觉任务时重启并追加 `--mmproj`；之后文字请求复用该 server，不反复重启。投影器缺失时文字任务可用，视觉任务给出补下载提示。
- 性能模式与空闲卸载：`provider.local.lowResource`（界面显示为「性能模式」，默认 true）使应用启动时不后台恢复引擎；保留 `keepRunning` 时首个本地请求按需唤醒。`provider.local.idleTimeoutMinutes`（0 不卸载；1/5/10/30/60，默认 5）到期且无请求时停止 llama-server 释放内存/显存，保留 `keepRunning` 与「启动」记忆，下次请求或点「启动」重新加载；请求开始与每个流式分块都会刷新空闲计时。子进程绑定 `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` 的 Job Object，应用崩溃即由系统回收；PID 写入 `<data>/llama-server.pid`，下次启动仅在进程镜像等于本应用 CPU 或 GPU 引擎二进制时终止残留进程。所有停止/失败路径都 kill + wait 并删除 PID 文件。
- 模型切换：`provider.local.selectedModel` 改变后，运行/加载中的引擎由后台自动 restart 加载新模型（保留 keepRunning），设置页立即刷新状态；空闲停止或未启动时只清除已捕获选择，下次请求用新模型加载。
- 健康检查 `/health`，最长等待 90s；进程日志写 `logs/llama.log`；应用退出时停止子进程。

本地模型迁移兼容：旧 Hy-MT2 和 Qwen2.5 文件不自动删除，仅作为「其他本地模型」显示并支持手动删除，不再提供内置下载、自动选择或推荐。所有本地 AI 任务使用 `provider.local.selectedModel` 手动选择的 Qwen3.5；未选择时本地 AI 不可用，追问建议与入口静默隐藏。

## 设置与便携

`settings.json` 与模型/引擎都放在数据目录（默认 exe 同级 `data/`），解压到 U 盘或任意目录都能独立使用。数据目录不可写时回退 `%APPDATA%\Lexora`。设置 schema 为 **11**（0.4.2 的 10 之上新增 `app.language`），`app.language`（`system|zh|en`，默认 `system`）保存界面语言原始设置，`quick` 块保存快捷翻译面板设置。

## 界面语言与 i18n

界面语言的解析与注入分为检测、下发、渲染与提示词四层，全程不引入前端构建步骤：

1. **检测（Rust `locale.rs`）**：`settings.app.language` 为 `system` 时，先读 Windows 用户区域（`GetUserDefaultLocaleName`，`zh*`→`zh`、`en*`→`en`，`zh-Hant`/`zh-TW` 等一律归 `zh`），区域不支持再读时区键（`GetDynamicTimeZoneInformation`：China/Taipei/Hong Kong/Singapore Standard Time→`zh`；GMT/UTC/W. Europe/Eastern/Central/Mountain/Pacific/Tokyo/Korea Standard Time→`en`），仍无法判断回退 `en`。`Settings::effective_language()` 把 `system` 解析为 `zh|en`，显式 `zh`/`en` 直接生效；归一化接受 `zh`/`zh-CN`、`en`/`en-US`/`en-GB`，其他值回退 `system`（迁移不丢历史设置，v10→v11 只补默认值）。
2. **下发（Rust → 前端）**：`StatePayload.app.locale` 为生效语言，`app.languageSetting` 为原始设置（设置页下拉回显）。picker 从 `picker-data.config.locale` 初始化（截图结果面板同源）；`capture-*`、`pin-*`、`longshot`、`longshot-bar` 窗口在 URL 追加 `lang=<zh|en>`，首帧即用正确语言，避免闪一下错误语言；快捷翻译面板从 `quick_ready.locale` 初始化，界面语言变化时由 Rust 推送事件 `quick-locale`（`{locale:"zh"|"en"}`，窗口隐藏时也送达），面板收到后重渲染。
3. **渲染（`web/shared/i18n.js`，无构建步骤）**：纯静态 JS，在 `shared/constants.js` 与语言包之后、页面脚本之前以普通 `<script>` 加载；`LP.t(key, params)` 依次查当前包、`en` 包、key 本身，`LP.i18n.init/setLocale/applyStatic` 替换 `data-i18n*` 标记的静态文案；语言包 `messages.zh.js` / `messages.en.js` key 集合一致（由 `web/i18n.test.cjs` 校验）。切换语言后各窗口重渲染依赖语言的动态内容（面板标题、目标语言下拉、toast 等），无需重启。所有窗口仍是无 bundler 的静态资源；快捷翻译面板（`quicktranslate.html`）与设置页「快捷翻译」卡片同样使用语言包与 `LP.t`/`data-i18n`，面板从 `quick_ready.locale` 初始化、收到 `quick-locale` 后调用 `setLocale` 并重建下拉/历史/状态等动态文案，隐藏期间收到事件也在下次显示前完成切换。
4. **提示词的语言**：`engine/prompts.rs` 的默认总结/解释/图片解释/追问提示词用 `{answer}` 占位符，渲染为 `effective_language()` 对应的英文语言名（`zh`→`Simplified Chinese`、`en`→`English`）；自定义提示词含 `{answer}` 时替换，否则末尾追加 `Answer language: <name>.`。解释模式的单词查询释义使用本地语言，翻译目标仍由下拉/`auto` 决定（中文→英文、其他→中文，与界面语言无关）。`PROMPT_VERSION` 为 `12`，模型日志按解析结果记录模式/来源/版本，不记录正文。

## 安全与隐私

- 除「在线模式请求你配置的服务」与「下载引擎/模型」外不发起网络请求。
- API Key 只保存在本地 `settings.json`；日志写入前做脱敏。
- 前端为本地静态资源，无 CDN；窗口禁止导航到外部页面；外链仅经系统浏览器打开 https。
- `picker` 以透明置顶窗口运行，不注入其他进程；取词只读取 Windows 无障碍 API 暴露的选区。

## 已知限制

- 提权（管理员）运行的应用无法取词（Windows UIPI）；截图/长截图同样会被 UIPI 限制。
- 取词优先读 UI Automation TextPattern（Chrome/Edge/Chromium/Electron/JetBrains 编辑器/Terminal 等）。不暴露 TextPattern 的应用（Firefox、微信/QQ、Excel、多数 PDF 阅读器、canvas 界面、JetBrains 非编辑器区域）改用剪贴板回退：普通应用发 `Ctrl+C`，终端目标发 `Ctrl+Shift+C`（不打断命令）；读到文本后恢复原剪贴板文本，原剪贴板是图片/文件时会被复制到的文本覆盖且无法恢复。可在设置 → 划词行为中关闭「剪贴板兜底」。
- 剪贴板回退期间目标应用必须响应复制快捷键；被其他窗口遮挡、只读或拒绝 UIA/剪贴板的应用仍可能复制不到内容。
- 长截图依赖用户手动滚动目标应用：视频/动画、固定悬浮层、管理员窗口可能导致 stalled 或拼接错位；横向需目标内容支持左右滚动。
- 标注的文字/序号缩放按字号等比调整；极端单轴缩放时包围盒与实际字宽可能略有差异。
- 混合 DPI 多屏等场景见 `docs/spike-report.md` 的遗留风险。


## 提示词、读音与生成边界（schema 11）

`engine/prompts.rs` 的 `resolve_text_prompt()` 统一解析文本翻译/解释的提示词来源、模式和版本（`PROMPT_VERSION` = 12），日志直接使用解析结果。翻译使用两套提示词、由算法按输入形态自动切换：`picker.prompts.translate` 处理普通翻译，`picker.prompts.wordLookup` 处理被 `single_word_kind()` 判定为单个词或短语的输入（空值各自回退内置默认）。解释技能同样对候选词使用单词提示词，但词条释义语言取本地语言（`effective_language()`），而不是固定简体中文；其余解释走 `picker.prompts.explain`。没有单词查询模式字段，也没有离线读音模块。`default_prompts()` 暴露 translate/wordLookup/summarize/explain/polish 及截图动作默认提示词。

回答类技能统一用 `{answer}` 表示「本地语言」：默认总结、解释、图片解释与追问系统提示词都含该占位符，渲染时替换为语言英文名；自定义提示词含 `{answer}` 时同样替换，否则在末尾追加 `Answer language: <name>.`（`answer_language_prompt`）。模板本身保持英文以稳定模型遵循。`auto` 翻译目标仍按原文语言互补解析（中文→英文、其他→中文），界面语言不改变该规则。

候选判定保守且不验证拼写：ASCII 1–40 字母（可含撇号/连字符）的单词，或 1–4 个汉字且不含常见句子标记的短词；带空格、标点、URL、下划线、camelCase 代码标识及更长文本走普通任务。普通翻译提示词要求整段译入目标语言、只输出译文并保留 Markdown/代码结构；单词提示词要求 Markdown 词条（词头、读音、词性、至多 3 个义项、可选例句），释义使用目标语言，音标与拼音由模型生成，可能不准确；疑似错拼不得编造释义或读音。解释先给核心含义，最多 3 个必要要点，通常 150–250 字；总结 3–5 点，润色只给结果，图片解释聚焦关键可见信息，OCR 只逐字转录。长度是提示词目标，并非字符级硬截断。

`engine.rs` 对本地和在线调用统一计算有效输出预算：默认解释/图片解释 512、总结 768 tokens，均与用户配置上限取较小值；翻译（含单词/短语）、润色、自定义提示词、自由追问、OCR 沿用用户上限，不修改持久化配置。日志增加 `effective_max_tokens`、模式、来源和提示词版本，不记录提示词或回答正文。

循环保护在 `web/picker.js` 累计流式正文后执行，因而支持跨 chunk 检测。连续重复段落/列表项至少 3 次，或尾部周期重复至少 4 次时中止；周期扫描尾部窗口约 4096 字符、周期最长 1024 字符。翻译（含单词/短语）与其他 AI 技能都受保护；翻译/润色允许原文已有的合法重复。行内代码、代码围栏、缩进代码、表格、引用不参与检测，OCR 豁免。命中时保留首份内容并取消后端请求，前端标记 `finishReason: repetition`、`partial: true`，显示“检测到重复输出，已停止”，过滤迟到事件。这是前端启发式保护，并非 Rust 全链路新增的结束原因协议，也不保证识别全部循环。自动化测试验证预算和检测规则，不能证明真实模型的释义、读音或生成质量。

## R2 前端架构现状（2026-12-19）

`web/` 已被删除；所有前端窗口由 `frontend/` 的 Vite 多页 React 应用提供：`index`（settings）、`picker`（picker + picker-toolbar）、`quicktranslate`、`capture`、`longshot`、`longshot-bar`、`pin`。共享能力位于 `frontend/src/lib/`（`tauri.ts` 的 `invokeSafe` / `subscribeWindowEvent`、`i18n/`、`markdown.ts`、`theme.ts`、`annotation-editor.js` 及各窗口 model/controller），窗口位于 `frontend/src/windows/`，样式以 `frontend/src/styles/` 的 token 与窗口级 CSS 分层。Rust 侧命令、事件、settings schema 与窗口 label 保持不变；本文档前面关于 `web/*.js` 的段落可作为历史实现说明，迁移后的行为以各处 `docs/r2/parity/*.md` 与 `tests/r2/*-e2e.mjs` 为准。构建与测试命令见 `docs/building.md`。

### Taste 2.6 主题运行时（2026-12-19）

视觉基准由 `frontend/src/styles/tokens.css`（中性编辑式默认）与 `frontend/src/styles/taste.css`（覆盖各窗口）组成，字体为 `frontend/src/assets/fonts/` 的离线 Instrument Sans / Figtree / Familjen Grotesk / Public Sans。主题目录由 `scripts/generate-taste-data.mjs` 从本地 `design-taste-frontend` skill 的 `library/styles.json`（76 项）和 `library/palettes.json`（64 项）生成到 `frontend/src/lib/taste/taste-data.json`；`frontend/src/lib/taste/theme.ts` 负责组合 style + palette、派生 `--taste-*` / `--lx-*` / `--rare-*` 变量、localStorage 持久化与 BroadcastChannel 跨窗口同步。所有入口的 `initSystemTheme()` 只负责初始化该运行时（历史函数名保留）；默认主题为 **Horizon + Signal red, white**，palette 决定明暗、style 决定圆角/字体/密度/动效。旧的浅色/深色/跟随系统 UI 与 `lib/settings/theme.ts` 已删除，`app.theme` 仅作为旧 settings schema 字段保留、不再驱动界面。设置顶栏「主题」按钮打开 `ThemeGallery`（全部 76 风格 + 64 配色，可搜索/按 family 过滤）。

## R4 工具服务、密钥库与原生联网（schema 21，2026-12-20）

- **密钥库**：`src-tauri/src/secrets.rs` 是唯一的明文密钥持有者。`SecretStore::load` 从 `<data>/secrets.json` 读取 `{version, items}`，每项为 DPAPI 密文的 base64；`get` 仅由 Rust 内部调用。`SettingsStore::load` 把旧 `settings.json` 中的明文模型/工具 Key 迁移进 `secrets.rs`，`update_json` 在合并前用 `extract_patch_secrets` 捕获只写 Key，`get_runtime()` 才为引擎/工具调用注入明文。所有 `#[tauri::command]` 返回与前端状态都只使用 `SettingsStore::get()`（`apiKey` 被 `skip_serializing`，并保留 `apiKeySet`）；`reset_settings` 调用 `secrets.clear()`。`test_online` / `list_online_models` 的已保存 Key 回退只在请求 `baseUrl` 与活动服务地址一致时发生，避免草稿地址收到旧 Key。DPAPI 以外平台（仅测试/开发）不提供加密实现，应用为 Windows-only。
- **工具服务页面**：`frontend/src/components/settings/panels/ToolsPanel.tsx` 使用项目标准单列 `PanelCard` 布局：DeepSeek 凭证卡片（标题带 `ProviderIcon`，Key 只写）位于顶部，其后「联网搜索」「语音合成」两张能力卡片；每张能力卡片内用 `SegmentedControl` 选择 `tools.webProvider` / `tools.ttsProvider`，再显示该能力的开关与参数。`PROVIDERS` 注册表与新 provider 的凭证卡片是扩展点，不再使用上一版的自造左右侧栏或 rail。`web_enabled()` / `tts_enabled()` 同时判断所选 provider 与开关，前端 `getToolsTtsConfig` 只在 `ttsProvider === "deepseek"` 时启用 DeepSeek TTS。
- **联网调用链**：`ChatWindow` 的联网按钮只设置 `webAccess: true` 到最新用户 wire 消息；`engine.chat_stream` 在 `web_access` 时调用 `openai::chat_completion_tools`（`stream:false` + `tools`），循环最多 4 轮执行 `tools::run_chat_tool`；`web_search` 调 DeepSeek Search（可选顺带 Fetch 前 2 条结果正文），`web_fetch` 调 Fetch。最终答案再以短间隔伪分片送入既有 `StreamingResponse`。工具状态经 `chat-event` 的 `status` 事件（`thinking/researching/analyzing/writing` + detail）传到 `ChatWindow`，`AiStatus` 为其渲染对应动效图标与流光标签。旧 `webContext` 预检索注入仅在读旧会话消息时保留，当前发送不再生成。
- **朗读链路**：`lib/speech/tts.ts` 的 `synthesizeSpeech` 将后端 base64 WAV 转为 `blob:` URL 并返回 `revoke()`；`usePickerSpeech`、`useQuickSpeech`、`ChatWindow` 各自维护 `audioRef`/`audioUrlRef`，停止、结束、卸载或播放失败时解绑事件并释放 URL；失败自动回退系统 `speechSynthesis`。`tauri.conf.json` 的 CSP 包含 `media-src 'self' blob: data:`；`components/speech/SpeechIcon.tsx` 在 `speaking` 时渲染四段均衡器柱，`globals.css` 的 `lx-speak-bar` 让四段错峰伸缩，替换旧的整图标缩放。

## R4 反馈二：工具页、模型限额与失败消息（schema 22）

- **工具页规范化**：撤销 rail 后，页面由 `.st-panel`（flex column）内的三个标准 `PanelCard` 组成：DeepSeek 凭证卡片 + 联网搜索 + 语音合成；提供方/参数与项目其它设置共用 `Field`、`SegmentedControl`、`Switch`、`InfoBadge` 与 `Button`。能力→服务商的选择保存在 `tools.webProvider` / `tools.ttsProvider`，新增 provider 时扩展 `settings.rs` 的 `TOOL_PROVIDERS`、`ToolSettings` 的 provider 块与 `ToolsPanel` 的 `PROVIDERS` 注册表即可。OpenCode 品牌资产替换为官方 favicon 造型，并把 ProviderIcon 的全局尺寸规则放入 `globals.css`。
- **模型限额**：`OnlineSettings.model_limits: BTreeMap<String, ModelLimits>`（`context_window` / `max_output_tokens` 可选）由 `openai::list_models` 从 `/models` 的可选字段解析（`ModelList { models, limits }`），`list_online_models` 返回 `limits`，`OnlinePanel` 拉取成功后一并保存。`engine::online_config` 的 `max_tokens` 恒为 0，`openai::chat_payload` 与 `effective_max_tokens` 把 0 解释为“使用服务商默认”，不在请求中发送 `max_tokens`。`chat_context_window` 取模型元数据或本地内置值；`chat_context_char_budget(settings, tool_mode)` 普通聊天取 `contextWindow * 3/4`、联网工具回合取 `contextWindow * 5/16`，无元数据回退 8000 字符。本地 `ModelSpec` 固定 `context_window=32768` / `max_output_tokens=4096`，`llama.rs` 启动与 `local_config` 分别读取它们。联网时 `tool_result_char_budget` 给整轮所有工具结果分配 `contextWindow/2 - 4000` 字符（无元数据 24000，上限 24000），`bounded_tool_result` 截断超长结果，确保系统提示、工具 schema、历史、工具结果与回复共享 32K 窗口而不溢出。
- **状态流光与朗读即时反馈**：`components/ui/ai-status.tsx` 的 `Shimmer` 输出 `<span data-slot="ai-status-shimmer">`；渐变、`-webkit-background-clip: text`、透明文字填充与 `cx-ai-status-shimmer`（负 delay）全部直接作用在这个内层文本 span 上，外层 label 保持普通文字颜色。此前把渐变放在外层 label 会导致透明子文本不绘制扫光，因此最终方案是单层内层文本直接绘制。`usePickerSpeech` / `useQuickSpeech` 在点击朗读的同步阶段就 `setSpeaking(true)`，随后才异步取 TTS 配置/合成或枚举系统语音；取消、无语音或失败时恢复。
- **反馈四**：`engine.rs::current_time_context()` 每次聊天请求把 `GetLocalTime` 与系统时区组成的当前日期/星期/时间追加到 system prompt（不落盘）；`presets.ts` 新增 `keyUrl` / `apiKeyUrlFor` 供模型服务与工具服务「获取 Key」外链通过 `open_external` 打开；工具页音色按钮去掉固定 `border-radius`，由 Taste 全局 `--taste-radius` 控制；模型服务 Key 区只保留输入框与纯文字「保存」「清除」。
- **失败消息**：`chat::ChatMessage.error: Option<ChatError>`；`normalize_messages` 增加 `keep_errors` 参数，存储路径保留失败 assistant 轮次，模型上下文路径跳过所有 `error` 轮次。`ChatWindow.wireOf/fromWire` 与 `ChatWireMessage.error` 让失败气泡随 `chat_save_session` 持久化并在重新打开后恢复，`Inline AI Status` 仍显示“生成失败”。
- **朗读图标**：`SpeechIcon` 是 chat 消息朗读、快捷翻译结果/状态、picker 结果面板与工具栏共用的组件；播放/加载时以 4 根错峰 CSS 柱状条替代扬声器，遵循 `html[data-animations="off"]` 静态回退；聊天悬浮 tips 文案缩减为「添加图片」「联网搜索」。

## R4 反馈五：主题色流光、对话地图 2.0 与会话重命名（2026-12-20）

- **状态流光**：`.cx-ai-status[data-active] [data-slot="ai-status-shimmer"]` 直接绘制 `ink-muted → var(--lx-accent) → ink-muted` 渐变（反馈五曾加宽高光带并加 accent drop-shadow，反馈六按要求收敛为纯文字流光），仍只使用内层文本层，确保首次和所有活动状态一致且跟随主题。
- **对话地图**：`frontend/src/components/chat/ChatMap.tsx` 改编自 Rare UI Rail TOC（MIT + Commons Clause + Attribution，纸飞机沿轨道飞行）；`ChatWindow` 给每个消息 `<article data-chat-row-index>`，隐藏 `.cx-messages` 原生滚动条，地图位于 `.cx-conversation` 右侧 flex 列。`ChatMap` 通过 `scrollerRef` 读取各消息相对 `scrollHeight - clientHeight` 的归一化位置，生成最多 24 个刻度（用户短/助手长），以 `motion` 弹簧把纸飞机移动到当前滚动进度，上下移动翻转 180°/0°；刻度悬浮/聚焦用 `AnimatePresence` 显示角色 + 预览卡片，点击调用 `jumpToMessage` 平滑滚动。不可滚动时地图透明淡出但保留 34px 宽度，避免流式输出时布局抖动。
- **重命名**：`ChatStore::rename`（trim/合并空白/36 字符上限/拒绝空名，不改变 updated_at）+ `commands::chat_rename_session` + `ChatApi.renameSession`。`ChatWindow` 历史抽屉每项 `.cx-history-actions` 包含 `Pencil` 重命名按钮与 `Trash2` 删除按钮（重命名在左）；点击进入原地 `<input class="cx-history-rename-input">`，Enter/失焦提交、Esc 取消、空名报错保持编辑；自定义标题保存后 `save()` 不再自动重写。
- **本地工具调用**：`llama.rs::build_server_command` 显式添加 `--jinja`，保证 Qwen3.5 的 chat template 渲染 `tools` 与 `tool_calls`；`engine.rs` 联网系统提示 `WEB_TOOL_SYSTEM_PROMPT` 明确模型拥有 `web_search`/`web_fetch` 并禁止声称无法联网，实时/搜索类请求必须调用工具；工具参数兼容 JSON 字符串与对象。真实 Qwen3.5-2B GPU 冒烟确认 `chat native tools ... calls=web_search` 且无上下文溢出。


## R4 反馈六：本地时间提示、地图轨道点击与流光收敛（2026-12-20）

- **本地时间提示**：`LocalClock` 由 Windows `GetLocalTime` + `system_timezone_key()` 读取；`format_time_context(clock, locale)` 按 `effective_language()` 生成中/英文本地化权威时间说明（含年月日、星期、时分秒、时区），仍追加到 system prompt；本地模式额外用 `format_local_time_hint(clock, locale)` 生成短提示（中文 `[当前系统时间：2026年12月20日 星期日 18:45:09（…）…]`），由 `chat_stream` 仅插入到**最后一条 user 消息**的文本前（不持久化、不污染历史）。图片-only 回合同时保留图片描述 fallback，避免短提示替代 fallback。
- **本地模型限额翻倍**：`ModelSpec.context_window` 32768、`max_output_tokens` 4096（6 个 Qwen3.5 条目，含视觉）；`chat_context_char_budget` 本地普通 24576 字符 / 工具回合 10240 字符，`tool_result_char_budget` 12384 字符；worst-case 单测改为包含本地化时间文本 + 短提示并断言 < 32768。
- **对话地图点击**：`ChatMap` 的 `.cx-chat-map-track` 增加 `onClick`：非刻度区域按点击 Y 比例寻找最近刻度并调用 `onJump`，纸飞机/轨道线均可触发；`cursor: pointer`，E2E 新增点击轨道顶部跳转断言。
- **流光收敛**：删除 `filter: drop-shadow`，`background-color: transparent`，高光带收窄为 38%–62%、`background-size:250%`、周期 1.6s、负 delay -0.55s，只保留主题色 `--lx-accent` 文字流光，不再出现光晕/背景感。


## R4 反馈七：免费搜索/语音服务与地图点击修复（schema 23）

- **工具服务注册表**：`settings.rs` 新增 `WEB_PROVIDERS = deepseek | searxng | wikipedia | tavily`、`TTS_PROVIDERS = deepseek | google | voicerss`，以及 `KeyedToolsSettings`（Tavily）、`SearxngToolsSettings`（`instanceUrl`，默认 `https://searxng.world`）、`GoogleToolsSettings`（`tts.voiceId` 5 语种）、`VoiceRssToolsSettings`（API Key + `tts.voiceId` 5 语种）。`deepseek.web` / `deepseek.tts` 保留为全局能力开关/参数（结果数、fetchPages、TTS enabled、DeepSeek 音色）以兼容 schema 22。`Settings::normalize` 校验 provider 与音色白名单、规范化 SearXNG URL。`secrets.rs::tools_secret_id` 统一 `tools:<provider>`；`migrate_legacy_keys` / `extract_patch_secrets` / `sync_key_flags` / `get_runtime` 均覆盖 deepseek、tavily、voicerss。
- **tools.rs 适配器**：`web_enabled`/`tts_enabled` 为全局开关，`web_ready`/`tts_ready` 同时检查 runtime 明文 Key 与 public `apiKeySet`（修复 `chat_ready` 快照下 ready=false）。`web_search` / `run_chat_tool` 经 `search_provider` 分发：SearXNG JSON API、Wikipedia MediaWiki search API（按 CJK 选择 zh/en，专用 UA）、Tavily `/search`（Bearer）、DeepSeek 旧 `/v1/tools/search`。非 DeepSeek `web_fetch` 使用 `fetch_page_generic`：reqwest GET + 正则去 script/style/head/注释 + 块标签换行 + 实体解码 + 纯文本。`tts` 分发：DeepSeek `/v1/tools/tts`（WAV）、Google Translate TTS（MP3，按 180 字符/标点分段并拼接）、VoiceRSS（MP3，400 字符分段，检查 `audio/*` 或 MP3 magic，错误体解析）。`effective_tts_voice` 按 provider 校验覆盖音色；`status.tts.voiceId` 返回所选 provider 的音色。
- **网络代理**：`tools::client()` 强制 HTTP/1.1；读取 `HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy/ALL_PROXY/all_proxy`，存在时 `reqwest::Proxy::all(...).no_proxy(NoProxy::from_string(NO_PROXY + localhost,127.0.0.1,::1))`；解决 Windows 下 reqwest 不走环境代理导致 Wikipedia 429，以及本地 mock/自建 SearXNG 被代理的问题。Wikipedia 采用 `Lexora/0.4.5 (https://github.com/monk233/lexora)` UA（Wikimedia 对伪浏览器 UA 返回 429）。
- **ToolsPanel**：`WEB_PROVIDERS` / `TTS_PROVIDERS` 分段选项带 `st-tools-free-badge`（免费 / 免费额度）与动态 hint；SearXNG 显示实例 URL 输入（本地草稿，Enter/失焦提交）；Key 输入区（`Field` + 输入框 + 保存/清除 + 获取 Key 外链 + 已保存/未配置徽标）直接显示在各能力卡片中所选服务商下方（DeepSeek 在联网/语音选择时都会就地显示；Tavily / VoiceRSS 仅在各自被选中时显示；无需 Key 的 SearXNG/Wikipedia/Google 不显示），旧的顶部独立凭证卡片已移除；TTS 音色按 provider 渲染（DeepSeek 2 个、Google/VoiceRSS 各 5 个），写入各自 `tts.voiceId`。
- **对话地图点击修复**：`ChatMap` 抽出 `jumpToRatio(rawRatio)`；track 的 `onClick` 处理内部点击并 `stopPropagation()`，nav 的 `onClick` 处理顶部/底部 padding 点击（用 track rect 计算并 clamp 0..1）；刻度按钮自己的 onClick 仍生效。E2E C2b 用 CDP `Input.dispatchMouseEvent` 真实鼠标点击 track 顶部与 nav 顶部留白，均跳转到第一条消息；focus 前先 blur 以触发 onFocus 预览。


## R4 反馈八：Key 输入区移到服务商下方（2026-12-20）

- `ToolsPanel.tsx` 移除顶部 DeepSeek/Tavily/VoiceRSS 独立凭证卡片；`renderKeyFields(provider, capability)` 改为在「联网搜索」/「语音合成」能力卡片内、对应 `SegmentedControl` 之后渲染。仅当所选 provider 需要 Key 时显示（deepseek、tavily、voicerss）；SearXNG/Wikipedia/Google 不显示 Key 输入。DeepSeek 被两项能力同时选中时两处 Key 输入共用同一 `keyDrafts.deepseek` 与同一 DPAPI secret（`tools:deepseek`），保存/清除双向同步。DOM 测试 ID 改为按能力区分：`tools-web-api-key/save-key/clear-key/key-link/key-state/key-block` 与 `tools-tts-*`，避免两个 DeepSeek 输入重复 ID。设置 E2E B3 已同步断言：无顶部 `tools-provider-deepseek` 卡片、Key 块位于对应能力卡片内、Tavily/VoiceRSS 切换后就地切换 Key 块与获取 Key 链接。


## R5 录屏功能（schema 24）

- **后端**：`record.rs`（状态机/来源解析/区域覆盖层/FFmpeg 进程与停止/音频混流/鼠标遥测与 zoompan/编辑/热键线程/Job Object 清理）与 `record_audio.rs`（cpal 0.18，48k stereo PCM16 WAV）；`state.rs` 挂载 `RecordService`；`main.rs` 启动热键、setup、退出清理、命令注册；`selection.rs` 增加 `record_active` 门控，与截图互斥。
- **窗口**：`tauri.conf.json` 新增 `record-bar`、`record-select`、`record-preview` 静态隐藏窗口（bar/select 透明无边框置顶，bar capture-excluded/no-activate）；前端入口 `frontend/record-{bar,preview,select}.html` + `src/entries/record-*.tsx` + `src/windows/Record*Window.tsx` 与 `src/styles/record.css`。
- **设置前端**：`RecordPanel.tsx`（Hero 开始录制、来源、画质、声音、鼠标聚焦、保存/FFmpeg、快捷键）；`nav.ts` 加 record；`HotkeyRecorder/Panel` 加 record target 与 idPrefix；`lib/record/{types,api,format,locale}.ts` 统一 IPC/数据归一化；`lib/tauri.ts` 增加 convertFileSrc。
- **设计参考**：自动聚焦交互参考 OpenScreen（MIT）光标平滑/相机跟随思路；采用 FFmpeg zoompan 后处理而非自研 GPU 合成器，避免 Electron/native addon 与 GPL 静态链接。配置/动效沿用现有 `@rare-ui/core` + Motion。
- **已知边界**：FFmpeg 为外部依赖（不内置）；窗口/浏览器窗口按当前桌面矩形采集（遮挡/移动不跟踪）；无进程回环（仅默认输出设备 loopback）；自动聚焦为后处理重编码，长视频耗时与表达式压缩有上限；预览只读播放，无剪辑重编码（R8 移除）。


### R5 后续：开始面板与主题化改造

- 新增静态窗口 `record-start` / `frontend/record-start.html` / `entries/record-start.tsx` / `RecordStartWindow.tsx` / `RecordStartWindow.test.tsx`：独立预录制面板承载来源（display/window/browser 窗口/region）、画质、声音与倒计时；`RecordStartApi` 封装 get_state/update_settings/record_sources/record_status/record_start/record_start_close/region API 与 `record-start-open`/`record-region-selected` 订阅。`record_open_start`/`record_start_close` 已注册，热键空闲态打开面板而非直接录制。
- `RecordPanel` 瘦身：移除来源/画质/声音加载与控件，只保留自动聚焦/光标、输出/FFmpeg、快捷键；hero 主按钮改调 `record_open_start`。导航记录项移到快捷助手（`quick → chat → record`）。
- `record.css` 全量重写为 Taste 主题 token 基线（默认浅色），RecordBar 用主题玻璃/表面，RecordSelect 保留功能性遮罩但主题化选区与确认条，去除「Lexora Studio」与重复小字；RecordPreview 后续在 R8 重做为无边框纯播放预览。
- 真实 CDP 复测：开始面板控件齐全 → 提交 → 控制条 → 预览 → 裁剪 0.4–1.6s 静音导出成功；区域框选 780×630 → 开始面板确认 → 强自动聚焦输出 594×480 H.264 成功；`settings-e2e` 13/13（无旧实例抢占热键时）。


### R5 反馈：悬浮胶囊开始面板与双路音频（schema 25）

- `record-start` 改为透明无边框置顶 660×72 胶囊窗口；`record.rs` 使用 xcap 主显示器矩形/DPI 计算底部居中位置（底边 44 逻辑 px），`record_start_set_height` 在 72..540 间调整高度并保持底边固定；`hotkey_toggle` 对已显示胶囊执行隐藏 toggle。
- 双路音频：`RecordSettings.microphone_enabled/system_audio_enabled` 控制两路 cpal `AudioRecorder`（`audio-mic.wav`/`audio-system.wav`）；两路有效时 `mix_audio_args` 生成 `adelay` + `amix normalize=1` 混音 WAV，再走既有 AAC 混流；失败自动降级单路或无声音；`RecordSession.audioMode` 记录实际组合。
- `RecordStartWindow.tsx` 重写为 `.rst-window/.rst-stack/.rst-capsule`：胶囊含 `record-start-close`、`record-start-source-trigger`、`record-start-quality-trigger`、`record-start-mic`、`record-start-volume`、`record-start-submit`（icon-only）；dropdown 打开时 `RecordStartApi.setHeight` 调整窗口高度；来源/画质 popover 复用原选项 testids；麦克风/音量本地状态提交时写入两个布尔字段；`RecordPanel.tsx` 删除快捷键 chip 与卡。
- 关键验证：真实 CDP 走通胶囊打开→source/quality dropdown 高度 500/460→麦克风/音量默认 true 切换 false/true→提交录制→控制条/预览/导出；框选 780×630 + 自动聚焦；`settings-e2e` 13/13（无旧实例时）。

### R8：主题化悬浮胶囊、无边框预览与移除剪辑

- **胶囊/下拉跟随主题形态**：`record.css` 的 `record-start` 区段删除固定 `999px`/`50%`/加大的圆角声明，胶囊、trigger、麦克风/音量开关、开始按钮、错误提示、popover、搜索框、列表 item、tag 与图标容器全部由 `taste.css` 的全局 `--taste-radius` 驱动；胶囊与菜单改为不透明主题表面 + `--lx-shadow-float`，开始按钮去掉彩色发光，展开态使用 `accent-soft`/`accent`，浏览器提示改为无底色的安静辅助行。
- **无边框预览**：`tauri.conf.json` 的 `record-preview` 改为 `decorations:false`、`shadow:true`（1180×800、min 900×640、resizable）。`RecordPreviewWindow.tsx` 不再使用侧边编辑卡：自定义 `.rcp-header` 通过 `window.__TAURI__.window.getCurrentWindow().startDragging()` 拖动，双击切换最大化，右上角 `Minus/Maximize2/X` 窗口按钮（`record-preview-minimize/maximize/close`）分别调用 minimize/toggleMaximize 与既有 `record_preview_close`；正文为大视频舞台 + 播放/暂停/时间/进度条 + 单行元信息 + 打开所在文件夹，播放结束保持末尾画面并可从头重播。
- **移除剪辑**：预览删除裁剪区间/双把手/秒数输入、静音开关、导出与结果/错误/echo 逻辑；前端删除 `RecordApi.edit`、`RecordEditInput/Result`、`formatClipDuration`/`formatSecondsInput`/`parseSecondsInput`、`EDITED_SESSION` 与 25 个中英文剪辑文案键。Rust 删除 `record_edit` 注册与 `edit_recording`/`edit_recording_blocking`/`edited_audio_mode`；`RecordSession.editedFrom` 仅作为旧会话兼容字段保留读取。
- **验证**：`npm run typecheck:web` 通过；录屏相关定向 vitest 51/51；`cargo check` 通过，`cargo test record::tests` 14 passed / 2 ignored；`record-e2e` 通过真实录制 → 预览 `readyState=4`、`isDecorated=false`、可播放、无编辑控件；浅色/深色（`black-crimson`）下胶囊与预览背景、圆角随 token 变化；`settings-e2e` 13/13。

### R9：录屏交互修复

- **预览大播放按钮**：Taste 全局 `button:active { transform: scale(0.975) }` 会覆盖按钮自带的 `translate(-50%,-50%)` 居中变换，按下时按钮向右下位移导致 mouseup 命中视频而不触发 click。`.rcp-big-play` 改为 `inset:0; margin:auto` 居中并移除 hover 缩放/transform transition；真实鼠标点击已验证开始播放。
- **无透明边框与拖动**：`record-start` 去掉窗口外圈 padding、阴影与透明空隙，胶囊 `height:72;width:100%` 铺满 660×72 窗口；新增 `.rst-drag-handle`（GripVertical）。共享 `frontend/src/lib/record/window.ts` 的 `recordWindowControls()`/`runRecordWindowAction()` 供胶囊与预览调用 `startDragging/minimize/toggleMaximize`；`capabilities/default.json` 补 `core:window:allow-start-dragging`、`allow-minimize`、`allow-toggle-maximize`、`allow-outer-position`、`allow-outer-size`、`allow-is-maximized`、`allow-is-minimized`。`record-preview` 的 `shadow:false`。
- **移除预览警告**：`RecordPreviewWindow` 不再渲染 `session.error`；该字段仍由后端记录。
- **显示器友好名**：`friendly_monitor_name()` 优先 friendly EDID 名称并过滤 Unknown/Generic PnP Monitor，回退将 `\\.\DISPLAYn` 清洗为 `显示器 n`；`enumerate_monitors` 使用该名称。
- **胶囊自适应与无闪烁**：`RecordStartWindow` 用 `ResizeObserver`/`useLayoutEffect` 测量 `.rst-stack` 实际高度并动态调用 `record_start_set_height`（逻辑 px 上限 540；实测 source 198、quality 268）；菜单与胶囊零间隙、全宽、同表面无阴影，外圈用 surface 吸收亚像素对齐差。后端 `set_start_panel_bounds` 用单次 `SetWindowPos(SWP_NOACTIVATE|SWP_NOZORDER)` 同时移动+缩放；`apply_start_panel_height_preserving_anchor` 从当前 outer_position/outer_size 计算新 y，保持当前拖动后的底边与 x，不再跳回主屏底部。
- **验证**：typecheck 通过；录屏相关 vitest 53/53；cargo check 通过；record::tests 15 passed/2 ignored；record-e2e 通过 OS 级真实鼠标拖动胶囊/预览、点击大播放、最大化/还原/最小化、下拉高度与锚点保持、友好显示器名、无警告/透明边框；settings-e2e 13/13。

### R10：录屏体验与框选优化

- **胶囊自适应宽度与动画**：`RecordStartWindow` 测量 `.rst-capsule-inner` 自然宽度（加胶囊 padding/border）与固定宽度的菜单（来源 620、画质 480），经 `RecordStartApi.setHeight(height,width?)` 发送；后端 `record_start_set_height(height,width?)` 归一化宽 240..660、高 72..540，`RuntimeSlot.start_panel_width` 记住折叠宽度供下次打开；`animate_start_panel_bounds` 以 ease-out cubic 在 180ms 内以 8ms 节拍逐帧 `SetWindowPos` 插值位置/尺寸，`START_PANEL_ANIMATION_GENERATION` 取消旧动画，锚点保持当前中心与底边（居中扩张/收缩）。`.rst-window` 始终填充主题表面以吸收亚像素差。
- **预览**：移除 `Maximize2`/全屏最大化按钮及 i18n 键，保留最小化、关闭、标题栏拖动、双击最大化。
- **聚焦加速**：`build_crop_focus_filter` 以 `crop=W:H:x='max(0,min(iw-W,(expr)*iw-W/2))':y=...,scale=...:flags=bicubic` 替代 `zoompan`，piecewise 表达式变量改为 `t`；`focus_args(...,quality)` 使用 `libx264 -preset ultrafast` 及分档 CRF/maxrate/bufsize（high 21/12M/24M、balanced 23/8M/16M、compact 25/6M/12M）；`raw_capture_args` 在同尺寸时省略 `-vf scale`。
- **自由框选**：`virtual_desktop_bounds` 计算所有显示器并集，`record_begin_region_select` 将 `record-select` 覆盖整个虚拟桌面；`capture_hover::window_rect_at_excluding` 支持排除自身窗口前缀，新命令 `record_region_hover_at(x,y)` 返回顶层可吸附窗口物理矩形（排除 `capture-*`/`record-*`）；前端 `RecordSelectWindow` 悬停高亮 `.rsel-hover`（尺寸标签），单击（位移<4px）吸附整窗，移动则为自由框选；删除十字辅助线 DOM/CSS；提示 i18n 更新。
- **验证**：typecheck；录屏相关 vitest 55/55；cargo check、record::tests 15 passed/2 ignored；record-e2e 默认与 FOCUS_BENCH 均通过。胶囊宽度 472、来源 620、画质 480；展开动画中间帧高度 133/191/235/264/283/292/296（physical），中心/底边保持；框选虚拟桌面 3840×2160、悬停窗口 1474×1217、点击吸附成功、自由拖动无十字线；预览无最大化按钮。聚焦基准 30s 1080p60 合成：旧 4.52s → 新 1.99s；真实 3.1s 强聚焦停录→成片 1325ms → 1057ms。

### R11：动画与框选打磨、胶囊自动聚焦

- **动画**：`START_PANEL_ANIMATION_MS=220`，`ease=1-(1-progress)^4`；后台线程调用 `windows::Win32::Media::timeBeginPeriod(1)`（Cargo.toml 启用 `Win32_Media`）与 6ms sleep，结束时 `timeEndPeriod(1)`。`START_PANEL_ANIMATION_TARGET` 保存上次物理目标矩形，`record_start_set_height` 发现目标完全相同即返回，避免 effect/ResizeObserver 回声重启动画。`.rst-stack` `align-items:center` 让固定宽菜单在宽度动画中对称居中；画质菜单因胶囊新增按钮加宽到 520（胶囊折叠约 510）。
- **框选**：`changeSourceKind("region")` 在更新 draft 后直接 `void pickRegion()`。`RecordSelectWindow` 的 drag 状态分 `select`/`move`：mousedown 命中已选矩形内部进入 move，mousemove 平移并 clamp 到虚拟桌面，mouseup 保持；`.rsel-actions-wrap` 改为 `left/top` 内联样式 + CSS `translateX(-100%)` 定位，右缘对齐选框右边、下方 8px、空间不足翻到上方；仅在 `(selection && !dragging) || error` 渲染。按钮只保留 X/Check 图标（`aria-label`/`title` 保留），纯 CSS opacity 入场避免 motion transform 覆盖；context error 重试按钮通过 `.rsel-context-error .rsel-btn` 保持文字宽度。
- **自动聚焦开关**：`StartDraft` 增加 `autoFocus`（`draftFrom` 读取、提交 patch 写回）；胶囊在音量后添加 `Focus` 图标的 `record-start-autofocus` 按钮（`aria-pressed` 来自 draft，默认 true）；i18n `record.start.autofocus.label`，每语言 1225 键。
- **验证**：typecheck；vitest 57/57；cargo check/record::tests 15 passed/2 ignored；record-e2e 默认与 FOCUS_BENCH 通过：胶囊宽 510、画质 520、动画多帧中间高度、框选自动打开、选框移动+浮条跟随右下角、图标按钮无文字、自动聚焦默认开/切换/录制 autoFocused=true；settings-e2e 13/13。

### R12：快速录屏导航、FFmpeg 组件、选框缩放、录制覆盖层

- **导航/FFmpeg**：i18n `settings.record.nav/title` 改为「快速录屏」/Quick recording；`RecordPanel` 用 `.rec-ffmpeg-control` 包住路径 `<input class="st-input rec-ffmpeg-input">` 与 `.rec-ffmpeg-check`「重新检测」按钮，外层负责唯一 1px 边框、主题圆角与 `:focus-within` accent 边框 + 3px accent-soft 光环，输入自身 border/outline/box-shadow 清零，按钮仅保留左边分隔线。`ffmpegState==="missing"` 时渲染 `.rec-ffmpeg-missing` 安装提示与 `record-ffmpeg-download`，通过 `form.api.openExternal("https://www.gyan.dev/ffmpeg/builds/")` 打开下载页；i18n 1227 键/语言。
- **选框缩放**：`RecordSelectWindow` drag ref 增加 `mode:"resize"` 与 `dir: ResizeDir`；选区渲染 8 个 `.rsel-handle-* /`record-select-handle-*`（`pointer-events:auto`，父选区仍 none），`onMouseDown` stopPropagation 后进入 resize；mousemove 按方向修改 left/top/right/bottom，最小 `MIN_SELECTION_PHYSICAL/dpr` CSS px 并 clamp 到虚拟桌面；松开保留选区，浮条继续定位右下角。
- **录制条主题化**：`.rec-bar-stage` padding0，`.rec-bar` 高 100%、背景 `var(--lx-surface)`、`border-radius:var(--taste-radius)`、无阴影/无 backdrop-filter，内部 glyph/按钮圆角同步 var；bar 窗口仍为 420×76 logical，填充整个窗口无透明环。
- **record-frame 覆盖层**：新增静态透明窗口 `record-frame`（frontend/record-frame.html + entries/record-frame.tsx + RecordFrameWindow，vite entry、`src-tauri/tauri.conf.json`、capability、record::on_setup/is_record_window/on_window_close 均登记）。`show_record_bar(app,&SourceBounds)`：按 `monitor_for_point(bounds center)` 选屏，bar 位于该 monitor 顶部中间（x 居中，y=monitor.y+24 logical*scale）；`show_record_frame` 用 `set_hwnd_start_bounds` 精确铺满源 bounds，Tauri `set_ignore_cursor_events(true)` + Win32 `set_capture_excluded(true)`/`set_no_activate`，CSS `.rec-frame` 2px accent 边框 + 内发光，沿用主题 tokens。`hide_record_bar` 同时隐藏 frame。倒计时/录制/处理共用同一 bar；成片后 hide。
- **验证**：typecheck、vitest 58/58、cargo check + record::tests 15 passed/2 ignored、record-e2e、settings-e2e 13/13；E2E 几何/主题/处理状态/隐藏及成片提取帧（无边框/条）见 CHANGELOG R12。

### R13：FFmpeg 自动安装/只读路径、覆盖层首显重定位与按源顶部居中

- **FFmpeg**：`RecordPanel` 删除输入框/草稿状态，只读 `<code data-testid="record-ffmpeg-path">` 展示 `statusInfo.ffmpegPath || record.ffmpegPath`；状态行仅保留版本等文本不重复路径。`RecordApi.installFfmpeg()` 调 `record_install_ffmpeg`（async command 返回 `Result<Value,String>`）。后端 `resolve_ffmpeg_program` 在 PATH 中查找 `ffmpeg.exe` 返回完整路径并用于探测。`install_ffmpeg_tool` 用 reqwest 流式下载 `https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-win32-x64.gz` 到 `<dataDir>/tools/ffmpeg/ffmpeg-static-6.0-win32-x64.gz`，`flate2::read::GzDecoder` 解压到 `tools/ffmpeg/bin/ffmpeg.exe`（临时文件后 rename），`probe_ffmpeg` 校验；`FFMPEG_INSTALLING` AtomicBool 防止重复并发。前端成功后 `saveRecord({ffmpegPath})` + `form.flushQueue()` + `refreshStatus()`；失败显示 `record-ffmpeg-install-error`。
- **覆盖层首显**：`show_record_frame`/`show_record_bar` 在 `window.show()` 后重新应用 bounds/position，并启动带 generation 的后台线程按 `[20,60,160,320,650,1200,2400,4000]ms` 重施定位，隐藏/新会话递增 `RECORD_FRAME_GENERATION`/`RECORD_BAR_GENERATION` 取消旧线程；`position_record_frame` 用 `set_hwnd_start_bounds`，bar 用 Tauri `set_position`。
- **按源定位**：`record_bar_position(bounds, monitor, width, height)` → `x=bounds.x+(bounds.width-width)/2`、`y=bounds.y+24*scale`，clamp 到所在 monitor；显示器/窗口/自由框选共用；`show_record_bar` 从 `monitor_for_point` 取 scale/monitor 后调用。
- **验证**：probe 三类+两种窗口尺寸全部 frame/bar 精确匹配；真实下载安装 8.8s 成功并保存；vitest 59/59；record::tests 16 passed/2 ignored；record-e2e 与 settings-e2e 通过。

### R14：Alt+Q、预览即时进度/删除、纯文本 FFmpeg、紧凑录制条、四档自动聚焦与覆盖层开关

- **快捷键/迁移**：`SETTINGS_VERSION=26`，`DEFAULT_RECORD_SHORTCUT="Alt+Q"`；`normalize` 中对 `original_version<26 && hotkey=="Alt+Shift+R"` 迁移为 `Alt+Q`，自定义保留；前端 `RECORD_FALLBACK="Alt+Q"` 与提示文案同步。
- **预览生成流程**：`RecordRuntimeState` 新增 `progress: Option<u8>`（serde default/skip none），`set_processing_progress` 在 raw 停止/音频处理/混音/聚焦/发布阶段更新8→32→45→58→68→90→96并 emit。`stop_and_wait` 的 Wait 分支立即 `hide_record_bar`+`show_record_preview`；pipeline 进入 processing 同样 show preview/hide bar。前端 `RecordPreviewBody` 在 `runtime.status==="processing"` 时以 `.rcp-processing`（spinner/标题/说明/.rcp-progress role=progressbar/百分比）替代旧视频，finished/session-ready 后回到正常播放；处理错误显示独立面板。
- **删除**：新命令 `record_delete_session`（仅 last_session，拒绝 active/starting），从 `last_session`/`sessions` 移除、finished→idle、emit idle、tray refresh；删除失败恢复会话与状态。预览按钮 `record-delete` 位于 `record-open-folder` 前，二次点击确认；删除前卸载 video 等80ms释放句柄；失败恢复旧 session 并内联 `record-action-error`。
- **FFmpeg/条/偏好**：FFmpeg 改为 `.rec-ffmpeg-info` 纯文本 + 透明 `.rec-ffmpeg-check`，删除 `record-ffmpeg-status` 与版本小字；i18n 每语言1238。`record-bar` 配置 `360×56` logical，CSS glyph/timer/按钮同比缩小；定位纯函数尺寸泛化自动适配。`RecordSettings` 新增 serde(default=true) `show_recording_frame`/`show_status_capsule`，`show_record_bar(app,bounds,show_bar,show_frame)` 分别控制 frame/bar。设置页偏好顺序：显示鼠标光标、荧光边框、录制状态胶囊、四档聚焦；旧 autoFocus+focusStrength 仍为存储记录，四档 UI 映射 off/subtle/standard/strong。
- **胶囊聚焦下拉**：`MenuId` 加 `focus`，`RECORD_START_HEIGHTS.focusMenu=260`；`.rst-focus-menu` 宽236、四项轻微/标准/较强/关闭；`FocusModeIcon` 渲染 Focus + 三根强度条或关闭斜杠；`selectFocusMode` 更新 draft.autoFocus/focusStrength 并收起菜单，提交 patch 增 `focusStrength`；`.rst-stack`测量/动画自动包含该菜单。
- **验证**：typecheck；vitest61/61；record::tests16 passed/2 ignored；settings::tests62 passed；record-e2e默认与FOCUS_BENCH、settings-e2e13/13、探针（迁移Alt+Q、三开关组合、覆盖层定位、FFmpeg安装）均通过。

### R15：独立浮层菜单与聚焦图标、FFmpeg 长路径换行、紧凑录制条、删除关闭预览、硬件编码

- **胶囊浮层**：`.rst-window` 透明；`.rst-menu` 改独立完整圆角/四边边框 + `margin-bottom:8px`；折叠胶囊 `width:100%` 填满自身窗口，source/quality 展开时胶囊 `width:fit-content` 保持内容宽度居中；focus 菜单宽208px 保持在510px胶囊上方、原生窗口不增宽。
- **聚焦图标**：`FocusModeIcon` 移除 meter bars，统一 Lucide Focus，按 mode 设置 strokeWidth 1.5/2.05/2.7/1.7 与 fillOpacity 0.08/0.16/0.3/0；off 叠加 `.rst-focus-off-slash`。
- **FFmpeg**：`.rec-ffmpeg-current` block + white-space normal + overflow-wrap anywhere + word-break break-word，完整换行；`.rec-ffmpeg-info` align flex-start。
- **录制条**：config 280×44 logical；CSS glyph24/title11/timer14/sub9/ring26±core20/buttons24。
- **删除关闭**：RecordPreview delete 成功在 `deleteSession` 后 `await api.previewClose()`，后端 hide_record_preview。
- **硬件编码**：`H264RawEncoder{Amf,Nvenc,Qsv,X264}`；`detect_raw_h264_encoder` 解析 `-encoders` 并对候选做 lavfi 256×144三帧试编码，结果按 tool.program 缓存于 `H264_ENCODER_CACHE`。`append_hardware_h264_args`：AMF h264_amf quality speed/usage lowlatency_high_quality/rc cbr/nv12；NVENC p1/tune ll/cbr/bufsize/zerolatency/yuv420p；QSV veryfast/look_ahead0/cbr/bufsize/nv12。`raw_hardware_bitrates` bpp high0.06 balanced0.04 compact0.025、min high4000/balanced2500/compact1500 kbps。`raw_capture_args_with_encoder` 硬件分支写入 CBR 参数；X264 fallback 依据像素与 fps 选择 ultrafast/superfast/veryfast + `-tune zerolatency`。`start_capture_resources` 使用检测结果并记录 `raw capture encoder=...`。`focus_args` 增 `-filter_threads 0`、`-tune zerolatency`。
- **验证**：见 CHANGELOG R15；E2E 默认/聚焦基准/设置页、4K60高质量强聚焦真实应用探针 187帧无缺帧、成片提取帧无可见花屏。

### R16：聚焦浮层锚点与轻动画、稳定胶囊、强制换行、220×36条、无条内错误、增强聚焦与自适应性能

- **胶囊布局**：`record_start_set_height(height,width,animate?)`；前端传 `animate=false` 即立即 set bounds 并 bump generation；菜单只保留 CSS 120ms `rst-menu-in`（opacity+translateY3px）。`RecordStartWindow` 展开时用 `capsuleLockWidthRef` 把折叠窗口宽度写入 `--rst-capsule-width` 锁住胶囊，关闭移除；ResizeObserver 同时观察 stack 与 capsuleInner。
- **聚焦菜单**：`focusTriggerRef/focusMenuRef/focusMenuOffset`，测得 trigger/menu rect 后按 `triggerCenter - menuWidth/2` clamp 到视口再转换为相对居中位置的 `left`；避免反馈环使用 `(innerWidth-menuWidth)/2` 作为 base。CSS width:max-content，实测108px。
- **FFmpeg**：`.rec-ffmpeg-current` flex1 1 0/width0/min-width0 + 强制 normal/anywhere/break-all/clip；E2E注入141字符验证两行。
- **录制条/错误**：config220×36；CSS尺寸更新；RecordBarWindow 删除 bootError/stopError/detailOf/错误分支/retry，error状态return null；失败静默保留正常计时。
- **聚焦**：focus_zoom subtle1.30/standard1.50/strong1.85（原1.18/1.32/1.48）。
- **性能**：raw child SetPriorityClass BELOW_NORMAL_PRIORITY_CLASS；`.rec-frame` border3px accent、box-shadow none。`FOCUS_ENCODER_CACHE` + `select_focus_encoder` 在真实输出尺寸用60帧testsrc2基准CPU ultrafast vs已验证硬件CBR，择优缓存；`focus_args_with_encoder`硬件分支用raw_hardware_bitrates + append_hardware_h264_args，再复制音频/faststart；StartPlan.focus_encoder记录；日志 `focus encoder=...`。
- **验证**：typecheck、vitest61、record tests17/2 ignored、E2E默认/FOCUS_BENCH、settings13/13；4K60高质量强聚焦实测 frames187等。

### R17：菜单两阶段揭示、硬件编码目标分辨率验证与软件回退、聚焦点击特效

- **两阶段菜单**：`revealedMenuKey` state；打开菜单先渲染 `.rst-menu`（`visibility:hidden` 仍占布局），layout effect 发 `setHeight(...,false)`；useEffect 等两次 requestAnimationFrame 后设置 `revealedMenuKey=layoutKey`，CSS `.rst-menu.is-revealed` 才 visible + 120ms `rst-menu-in`。关闭/切换清除旧 key；消除透明窗口 resize 与可见菜单同帧的闪烁。
- **硬件原始编码稳健性**：`hardware_encoder_supports_target(tool,encoder,w,h,fps,quality)` 用实际目标分辨率三帧 lavfi color 试编码；失败记录 warn 并回退 X264。`start_capture_resources` spawn 硬件 FFmpeg 后观察最多320ms，若 `try_wait` 退出或 spawn 失败则 kill/wait、删除 raw 路径、encoder=X264 重新 spawn；日志记录实际编码器。`select_focus_encoder`仍按真实尺寸基准择优。
- **点击特效**：`TelemetryPoint.click` 已有；`click_box_filter`生成 `drawbox`（白色中心点 + 三阶段0x00E5FF青色方环，enable between(t,...)）；`build_click_effect_filters` 按高度缩放尺寸/thickness、去重120ms内点击；`append_click_effects` 在 `build_focus_filter` 结果前插入并受 `MAX_FOCUS_FILTER_CHARS` 预算限流；pipeline 仅在 autofocus 时调用，效果位于 crop 之前随聚焦放大。
- **验证**：record tests18 passed/2 ignored（含点击滤镜）、vitest61/61、默认/FOCUS_BENCH E2E、4K60高质量强聚焦探针输出187帧、R17 4K停录→成片约1308ms，FFmpeg实测drawbox语法成功。

### R18：固定透明画布与动态点击穿透、性能回滚到 R14、可录制圆形点击光圈

- **固定画布**：`record-start` config 660×540；`START_PANEL_CANVAS_WIDTH/HEIGHT`；`open_start_panel` 用固定画布调用 apply_start_panel_geometry；`record_start_set_height` 只校验并记录折叠宽度，不调用 SetWindowPos。前端胶囊回到 width:fit-content，不再使用 --rst-capsule-width；菜单两阶段 revealed key保留但期间无原生 resize。
- **命中测试**：`StartHitRegion`、`record_start_set_hit_regions`、`START_PANEL_HIT_REGIONS`；前端在 measure 时上报 .rst-capsule/.rst-menu/.rst-error-pill 的 viewport 相对矩形；`start_start_panel_hit_test` 线程每~16ms用 cursor_physical + window.outer_position + scale_factor 判断是否在区域；不在且左键未按住→set_ignore_cursor_events(true)，进入或按住→false；隐藏重置 false。
- **性能回滚**：恢复 R14 raw_capture_args（libx264 veryfast/crf/pix_fmt yuv420p/r/movflags）、focus_args（libx264 ultrafast/crf/maxrate/bufsize/pix_fmt yuv420p/a copy/movflags），删除 H264RawEncoder、hardware detect/args/caches、focus encoder benchmark/cache、lower priority、启动硬件验证与 watch dog 与相应测试；frame CSS 恢复 R14 2px accent + inset 1px + 18px glow。保留 R16 聚焦 zoom 1.30/1.50/1.85 与 R18 固定画布/220×36条等非性能回滚改动。
- **点击光圈**：新窗口记录 record-click（160×160透明置顶不删捕获、click-through/noactivate）；`RecordClickWindow` 订阅 record-click-effect、CSS two rings+core var(--lx-accent)；`show_record_click_effect` 按光标定位/显示/emit/generation 600ms隐藏；`hide_record_click_effect` 并入 hide_record_bar；`start_mouse_tracker(bounds, Option<AppHandle>)` 在检测到 click 后触发，仅 `plan.settings.auto_focus && click_effects` 时传入 AppHandle；`click_effects` 默认 true 存 RecordSettings；RecordPanel Switch。
- **验证**：E2E真实系统点击成片1.1s帧可见红色主题圆形光圈；固定画布拖动/菜单全程990×810物理不变；vitest61、record tests16/2 ignored、settings tests62等。

### R19：框选去提示、点击光圈精简、停止先停采集后开预览、质量码率提升

- **自由框选**：删除 RecordSelectWindow .rsel-hint/MousePointer2 与 record.select.hint 双语言 keys、CSS。
- **点击光圈**：RecordClickWindow 仅两个 .rec-click-ring；CSS 移除 core/box-shadow/filter/backdrop-filter，transparent 强制；keyframes 动画 width/height+margin 而非 transform scale，保持2px/3px crisp描边。
- **停止时序**：LoopExit::Stop 初始只 hide_record_click_effect，保持 capture-excluded bar/frame；child wait 退出后若 generation 匹配，log `raw capture stopped after … ms; preview revealed after FFmpeg exit`，再 hide_record_bar + show_record_preview；stop_and_wait StopAction::Wait 不再立刻 show_preview/hide_bar，仅隐藏 click；之后音频收尾/mux/focus 继续向预览发进度。
- **质量**：quality_crf high16/balanced19/compact24；focus_args high(crf16,maxrate100M,buf200M)/balanced(19,50M,100M)/compact(24,20M,40M)，preset ultrafast 不变；raw preset veryfast 不变。测试更新。
- **验证**：typecheck、vitest61、record tests16/2 ignored、默认E2E（stop→finished约898ms、RAW_STOP_PREVIEW_ORDER日志、实际点击帧两圈无点/无底）、4K60高质量强聚焦探针187帧。

### R20：点击水波纹采用现成开源 lwkripple

- 依赖：`lwkripple@0.1.0`（MIT，zero-dependency；wave-equation simulation，WebGL2 优先、Canvas2D 回退）。
- `RecordClickWindow`：mount 时 `ripple(host,{preset:'pond',hover:false,click:false,auto:false,layer:'over',zIndex:0,opacity:1,intensity:1.15,radius:17,strength:1.25,speed:1.35,lifetime:0.72,edges:'absorb',renderer:'auto',reducedMotion:'ignore',pauseOffscreen:false,highlight,shadow})`；不传 color，保持透明水体。收到 `record-click-effect` 时解析 `--lx-accent` 计算主题色高光/阴影，`controller.update` 后 `controller.drop(center,center,1.0,17)`，销毁时 destroy。
- 覆盖窗200×200逻辑尺寸；`show_record_click_effect` generation 950ms隐藏；保留透明、置顶、点击穿透、可录制属性；删除手写圆环CSS。
- 验证：typecheck、vitest61/61、record tests16/2 ignored、E2E真实系统点击成片抽帧为水波纹、无矩形底。

### R21：点击水波纹改用成熟开源 Canvas UI Ripple 组件

- 移除 `lwkripple`；从官方注册表 https://canvasui.dev/r/ripple-react.json 引入 `frontend/src/components/canvasui/Ripple.tsx`（WebGL2 水波组件，https://github.com/DavidHDev/canvas-ui ，MIT + Commons Clause；随附 Ripple.LICENSE.md 与来源/修改头注释）。
- 仅在官方源码新增可选 `tint` 选项与 `uTint` uniform：无内容纹理透明模式下 glint 颜色与当前 `--lx-accent` 混合，保留原波动模拟/色散/高光着色器与组件 API。
- `RecordClickWindow` 调用导出 `createRipple`，参数 amplitude1.15/speed0.72/wavelength42/rings3/decay1.05/refraction0/dispersion0.25/shine1.65/trigger none/interval0/tint 主题色；点击事件 `setOptions({tint})`+ `splash(width/2,height/2,1.2)`。输出 canvas 位于透明200×200覆盖窗，约950ms隐藏；source/content 隐藏不显示。
- 验证：typecheck、vitest61/61、record tests16/2 ignored、默认E2E真实点击成片抽帧为多层红色水波高光、无矩形背景。

### R22：水波纹透明桥接/边缘遮罩/缩小

- record-click 窗口逻辑120×100（Windows最小宽实测135CSS），Canvas UI Ripple参数 amplitude0.9/speed0.55/wavelength20/rings3/decay1.7/shine1.9。
- Ripple.tsx透明模式：glintMask smoothstep(0.03,0.28,glint) + edgeMask 1-smoothstep(0.62,0.94,radiusNorm基于min(uResolution)/2) + 预乘输出；每帧clear。新增 preserveDrawingBuffer。
- RecordClickWindow：WebGL输出离屏opacity0，2D可见canvas逐rAF drawImage桥接（burstEnd=performance.now()+1400，结束clear并停）；显示canvas clip-path circle + border-radius50%。E2E读2D canvas ImageData验证cornerMax0、alpha非零比18.6%、bg transparent、maxA217。
- 验证：typecheck、vitest61/61、record tests16/2 ignored、默认E2E通过 stop→finish928ms。

### R23：划词工具栏防溢出不抖动 + 更多菜单悬浮卡片

- PickerToolbar: settled state; data-settled; layout effect resets settled false + measures; passive effect resize→rAF guard; guard changed overflowBias keeps hidden; else setSettled(true); CSS .pk-toolbar[data-settled="false"] visibility hidden.
- PickerMenu: height toolbar+menu+8+padding; resize promise then two rAF setVisible; width content-fit; PickerWindow root data-menu-open; stage width100vw/height100vh/max prevents Chromium min-layout320 overflow clipping.
- CSS pk-menu min-width0, max-width340, width max-content, margin-top2 margin-right7, theme radius, box-shadow none; stage menu-open hides toolbar shadow; 120ms ease-out opacity+translateY3; taste override box-shadow none too.
- E2E: overflow sampler visible stage only [5 skills,388px]; menu right282.9<290, labels<=290, bottom<innerHeight, shadow none. picker-e2e15/15; vitest44/44.

### R24：划词表面延迟首次显示，消除 WebView2 透明窗显示/反复 resize 闪烁

- windows.rs PENDING_SURFACE_SHOW (Mutex<Vec<String>>), mark/take/clear helpers. show_selection_surface: if visible hide; mark pending; set base size/position while hidden; no immediate show. resize_picker_surface: compare outer_size/outer_position, skip identical SetWindowPos; take pending -> show once at measured final size. hide_toolbar/hide_picker clear pending. Frontend R23 settled guard unchanged.
- 验证：picker-e2e15/15（溢出可见阶段仅5项宽388、菜单 right282.9<290）；windows::tests4 passed；picker/controller vitest44/44。

### R25：工具服务官方图标与 Google TTS 本地化

- ProviderIcon.tsx: BRAND_SVGS add searxng/wikipedia/tavily raw svg; BRAND_IMAGES map google→official Google gstatic 48x48 PNG, voicerss→official voicerss.org favicon PNG; render img inside cx-provider-official-icon size15 with data-brand; wikipedia fill currentColor; assets SOURCES.md records URLs. Unknown providers still fallback Globe2.
- ToolsPanel TTS_PROVIDERS google adds nameKey settings.tools.ttsProviderName.google; providerOptions renders t(nameKey) or name; zh Google翻译 / en Google Translate; i18n count1239.
- 验证：typecheck；i18n17/17；settings-e2e13/13 断言7个provider均有icon无globe回退及English显示Google Translate；截图r4-tools-web/tts。

### R26：系统托盘菜单更新

- tray.rs: MENU_TOGGLE_LOCAL/toggle_local_engine removed; labels_for(english) TrayLabels localized; build_menu items show settings, picker check, separator, quick translate(enabled quick), quick chat(enabled chat), start record always, separator, quit; setup tooltip localized; handle_menu_event quicktranslate::show/chat::show/record::open_start_panel; open_recording_panel logs rejection.
- 单测 tray::tests tray_labels_follow_language_and_omit_manual_local_model_start。

### R27：项目许可证 MITNC-1.0

- 根 LICENSE = MIT + NO CLAUDE License (MITNC-1.0) 官方全文（the-shop/mitnc），版权行 Lexora contributors；SPDX LicenseRef-MITNC-1.0。package.json license=SEE LICENSE IN LICENSE；Cargo.toml license-file=../LICENSE；commands app.license=MITNC-1.0；AboutPanel/SettingsWindow/fake-api/测试同步。第三方许可不改。

### R28：划词工具栏静置自动隐藏修复

- R24 deferred show 后，resize_picker_surface 实际 window.show() 时重置 LAST_SHOWN=Instant::now()，使 FOCUS_GUARD 从实际显示开始；否则旧时间戳过期会让非激活窗的 Focused(false) 触发 hide_picker/hide_toolbar。
- 验证 windows::tests4 passed；picker-e2e15/15。

### R29：划词工具栏自动隐藏根因修复

- rdev 重复上报 KeyPress(CapsLock)（无实际输入）触发 DismissOnInput；R28 仅延迟1.2s守卫。selection/hook.rs key_dismisses_picker 忽略 CapsLock/NumLock/ScrollLock/Shift/Ctrl/Alt/AltGr/Meta；handle_key_press 仍更新修饰状态；保留 R28 显示守卫与 R24 延迟显示。
- 探针：真实后端 show_picker 后监测10s保持 visible；修复前hidden1331ms。hook tests10 passed，windows tests4 passed，picker-e2e15/15。

### R30：快捷聊天用户消息复制/朗读操作

- ChatWindow canCopy now applies to both roles when !streaming && content.trim().length>0; showActions = !streaming && (canCopy || !isUser); user actions use data-testid chat-user-copy/chat-user-speak, aria labels chat.userCopy/chat.userSpeak, same copyMessage/toggleSpeak; regenerate/branch only assistant. CSS cx-msg-row.is-user .cx-msg-actions right aligned opacity.72 visible default, hover/focus/pressed opacity1.
- i18n count1241. 验证 typecheck、ChatWindow/i18n30/30、chat-e2e12/12（用户复制真实API+地图真实鼠标悬停）。

### R31：快捷助手与快捷笔记

- 设置导航/标题：快捷聊天、快捷录屏、快捷笔记（NotesPanel 占位）；HotkeyTarget 增加 notes，默认 Alt+R；notes hotkey 线程独立 HOTKEY_ID 0x4E54，notes_set_hotkey/sync_hotkey/broadcast_state 接入；tauri.conf 新增无边框 notes 窗口（1060×720, min760×520, visible false, transparent），capability 白名单加入 notes，关闭隐藏。
- notes.rs：数据目录 notes/ 扫描子目录与 md/markdown/txt；sidecar .lexora-notes.json 保存 favorites/noteOrder/folderOrder；命令 notes_list/read/create/save/rename/delete/set_favorite/create_folder/delete_folder/move/reorder，路径校验拒绝 ..、隐藏/绝对路径，重命名/移动处理重名。
- NotesWindow.tsx：BlockNoteView+useCreateBlockNote（zh/en 词典），Markdown 加载/550ms 防抖保存；侧栏收藏/全量搜索/文件夹折叠/DnD HTML5；锁定状态 editable=false；I18nProvider 从 get_state 同步 locale；NotesWindow.css 主题覆盖（无红焦点框、Mantine 菜单/斜杠菜单主题化）。
- 验证见 CHANGELOG R31；BlockNote/Mantine 依赖 MPL-2.0。

### R32：笔记交互打磨

- notes.rs NotesMeta 增加 created/styles；NoteStyle{font,smallFont,fullWidth,toc}；NoteSummary/NoteContent 输出 createdAt/updatedAt/style；notes_set_style；移动/重命名/删除同步 maps。
- NotesWindow：自定义确认 alertdialog；笔记三点菜单（外观布局/删除）；收藏 filter 渲染修复；排序 select+方向；未分类移到文件夹后；创建/更新时间展示；最大化按钮；目录提取 h1-h3；BlockNote uploadFile data URL + sideMenu hoverMargin140；notes.css 去边框/focus ring、代码块主题化、TOC、菜单/弹窗样式、侧边控件 26px。

### R33：笔记收藏分区/右侧菜单/主题排序

- NotesWindow：全部筛选不渲染 favorites section，favorites 只在收藏 tab；unpinned=非收藏，all 只显示非收藏；更多按钮移到 .nt-main 顶层 .nt-doc-more + .nt-doc-menu，作用于 activeNote；文件夹删除仅在 folderTotal===0 时渲染；锁定移除 unlock-hint 按钮；排序改为自定义 nt-sort-menu（button/listbox），CSS 跟随 theme tokens。

### R34：大文档性能与 Markdown 排版

- NotesEditor=memo(BlockNoteView)，style classes 移到 nt-editor-wrap；flushSave 延迟 blocksToMarkdownLossy；updateHeadings 仅目录需要时执行，TOC 点击按 heading id 索引当前 DOM 并直接设置 nt-editor-wrap.scrollTop（瞬时）。
- CSS：fullwidth width100/max-width:none padding clamp；主题排版 H1-H6/链接/行内代码/列表/待办/引用/分割线/代码块/表格/媒体；loadEditor 兼容修复 ^+- 列表伪影。
- 92KB CHANGELOG 探针切换 20-133ms；650KB 压力 10881 blocks 可用但重排秒级。

### R35：默认阅读列加宽

- `.nt-shell` 新增 `--nt-measure: 1000px` 与 `--nt-gutter: clamp(32px, 4vw, 56px)`；`.nt-doc-head`、`.nt-editor` 的宽度与左右内边距改用这两个变量，非全宽时居中且更宽；全宽规则（`width:100% !important`、`padding-inline: clamp(28px,4vw,72px)`）不变。
- headless Chrome + mock Tauri bridge 探针：1920 视口正文 888px（此前 664px），1600 视口正文占预览区 66.2%，1060 默认窗口正文 717px，760 窄窗正文 480px；全宽/目录几何不变。

### R36：Pretext 高度预估与屏幕外块跳过排版

- 新依赖 `@chenglou/pretext@1.0.0`（`@chenglou/pretext/rich-inline`）；新模块 `frontend/src/lib/notes/pretextLayout.ts` 导出 `PretextBlockLayout`。
- 估算：按 DOM 原型读取每种块（paragraph/heading/bulletListItem/numberedListItem/checkListItem/quote/toggleListItem）的 canvas font、line-height、letter-spacing、padding/margin/border 与 `::before` marker 宽度；纯文本 `prepare()+layout()`，含行内格式走 `prepareRichInline()+measureRichInlineStats()`（STRONG/B/EM/I/CODE 用计算样式与实际 padding 作 extraWidth）；嵌套列表按 group margin（22px）扣减宽度并累加子块；不可估算类型不标记。字体 profile 缓存按 DOM 节点保存 prepared 句柄；宽度改变只重算 `layout()`；编辑由根 `.bn-editor` 上的 MutationObserver 标脏最近块及祖先；字体探针（canvas measureText 固定串）变化才重测对应 profile；`loadingdone` 调 `clearCache()`。字体/字号等 profile 变化导致的重估以 8ms 时间片逐帧处理；内容编辑 180ms 防抖。
- 应用：`NotesWindow.tsx` 在 `.nt-editor-wrap` 挂载 `PretextBlockLayout`（`hasActiveNote` 生命周期），在 `handleEditorChange` 调 `requestSoon(180)`，并在 note/style/theme/editorLoading 变化时 `requestNow()`。写 `data-nt-est` 与 `--nt-est-h`。`notes.css` R36：`.nt-editor .bn-block-outer, .bn-block-content { transition: none !important }`，`@supports (content-visibility:auto)` 下仅 `.nt-editor .bn-editor > .bn-block-group > .bn-block-outer[data-nt-est]` 应用 `content-visibility:auto` 与 `contain-intrinsic-block-size: var(--nt-est-h,100px)`。
- 探针：`.tmp-ui/notes-lab.mjs`（headless Chrome + mock Tauri bridge）、`probe-notes-perf.mjs`、`probe-r36-feature.mjs`；基线来自 `326cf7a` 独立 worktree 构建产物。结果记录于 CHANGELOG R36。

### R37：媒体块 Markdown 往返

- `frontend/src/lib/notes/mediaMarkdown.ts`：`serializeNoteMarkdown(blocks, toMarkdown)` 顶层 image（仅当 `previewWidth` 存在）、video、file 块先替换为随机 nonce 的段落 token，导出后替换回 BlockNote 自身 HTML 解析器支持的 raw HTML：`<img width>` / `<figure><img width><figcaption>`；`<video src data-name width controls>` / `<figure><video …><figcaption>`；`<embed src data-name>` / `<figure><a href>…</a><figcaption>`。token 只含字母数字，避免 Markdown 转义与正文碰撞。无预览宽度的图片及音频沿用原导出。
- `restoreLegacyVideoBlocks(blocks)`：递归扫描 image 块，`url` 以 `data:video/` 开头或路径以 mp4/m4v/webm/mov/ogv 结尾（后接 `?`/`#`/结尾）时改为 video 块，保持 props 与 children，不改原数组。
- `NotesWindow.tsx`：`loadEditor` 解析后恢复旧视频；`flushSave` 用 `serializeNoteMarkdown`。
- 验证：vitest 新模块 8/8；`.tmp-ui/probe-media-roundtrip.mjs` 三轮新实例打开/保存、`.tmp-ui/probe-media-resize.mjs` 真实鼠标拖拽缩放手柄保存重开（宽 220→260）。结果记录于 CHANGELOG R37。

### R38：Notion 皮肤与 toggle-aware 高度估算

- `notes.css` 追加 R38 段：`html[data-window="notes"]` 上定义 `--nt-*` 设计 token（浅色/暗色 `[data-theme="dark"]` 两套），`--nt-menu-bg` 等可穿透 `<body>` portal；覆盖侧栏/标题栏/头部/正文/标题 H1–H6/折叠标题（`.bn-toggle-frame`、`.bn-toggle-button`、`.bn-toggle-slot > .bn-block-group`）/列表 marker/复选框/引用/代码块（含 `::after { content: attr(data-language) }` 语言标）/表格/媒体/文件卡/拖拽手柄；向 `.nt-main .nt-editor.bn-root` 注入 BlockNote Mantine 变量（`--bn-toolbar-*`、`--bn-suggestion-menu-*`、`--bn-menu-*`、`--bn-side-menu-*`、`--bn-toggle-*`、`--bn-file-*`、`--bn-form-popover-*`、`--bn-tooltip-*`），并直接样式化 `.bn-formatting-toolbar`、`.bn-toolbar-select`、`.bn-suggestion-menu`、`.bn-side-menu`。纯样式层，无 JS schema 或数据变更。
- `pretextLayout.ts`：`BlockCache` 增加 `toggleButton / childDepthDelta / childAddsToggleOffset`；`buildBlock` 识别 `.bn-toggle-frame` 并从 `.bn-toggle-slot > .bn-block-content` 取自身节点、`.bn-toggle-slot > .bn-block-group` 取子块；`readProfile` 增加 toggle 变体 key 与 frame padding；宽度计算减 chevron 偏移（按钮宽+column-gap，实测 26px），子块 `depth` 不自增、继承 toggle 偏移；`aria-expanded=false` 时跳过子块高度；`wrap` 捕获 click 监听 `.bn-toggle-button`，`contentObserver` 的 `attributeFilter` 增加 `aria-expanded`；`requestSoon(0)` 下一帧重估。列表 marker 修正为继承字号/行高、不再撑高行盒。
- 验证见 CHANGELOG R38；截图脚本 `.tmp-ui/skin-shots.mjs` 使用 mock Tauri bridge + localStorage Taste palette（`white-signal-red`/`black-crimson`），覆盖 page/toolbar/slash 状态。

### R39：Plate.js 迁移（内核、AI、媒体与 Pretext）

- `frontend/src/registry/` 是 Plate 官方 registry（`platejs.org/r/*.json`）的复制层，负责节点 UI/插件 kit；`components/notes/plate-kit.ts` 是 Lexora 的插件清单。`components/notes/NotesPlateEditor.tsx` 封装 `Plate/PlateContent`、DOM Range 选区工具栏、媒体粘贴/拖放、AI 面板；`NotesWindow.tsx` 通过 ref 调用 `getMarkdown/setMarkdown/getValue/focus`，不再直接依赖 BlockNote。
- Markdown 管线（`components/notes/plateMarkdown.ts`）：只启用 `remark-gfm`（`remark-mdx` 会吞掉 CHANGELOG 后续块）；`deserializeNoteMarkdown()` 依次 `normalizePlateMediaValue()`、`convertLegacyDetails()`；`serializeNoteValue()` 委托 `MarkdownPlugin` 并使用 `plateMediaMarkdown.ts` 的自定义 raw-HTML 规则（img/video/audio/file/toggle）。媒体输入通过 `plateMediaInsert.ts`（FileReader → data URL）插入真实 Plate 节点，图片自然宽度限幅 120–720px。
- 折叠：Plate `toggle` 节点保存 `level/open/id`，自定义 `ToggleElement` 维护本地显示状态并同步 `open` 节点属性；旧 `<details>`/`<summary>` raw HTML 解析为 toggle + 子块。验证口径：点击折叠后 `aria-expanded=false`、子块 `display:none`、序列化不含 `open`；再次展开恢复。
- AI：Rust `commands::notes_ai_send/notes_ai_abort` 复用 `EngineService::chat_stream` 和当前聊天模型选择，使用独立 `AppState.notes_ai_task`，以 `notes-ai-event` 定向发往 `notes` 窗口；前端 `lib/notes/aiApi.ts`、`components/notes/plateAi.ts`、`NotesAiPanel.tsx` 构成提示词、流式状态、预览与替换/插入。事件 payload 与 `chat-event` 同形状（`requestId/type: chunk|status|done|error/text/message/hint`）；不改变现有 `chat_send` 的会话或持久化逻辑。
- Pretext：`lib/notes/platePretextLayout.ts` 的 `PlatePretextBlockLayout` 只处理顶层纯文本 `.slate-p`/`.slate-h1..h6`（无嵌套元素），用 `--nt-plate-est-h` + `data-nt-plate-est="1"`；CSS 在 `.nt-plate-content > [data-nt-plate-est="1"]` 上应用 `content-visibility:auto` 和 `contain-intrinsic-block-size`。复杂块不加标记。旧 `pretextLayout.ts` 保留为历史实现，NotesWindow 不再引用。
- 验证见 CHANGELOG R39；已知限制：Pretext 仍按纯文本测量（行内代码/链接可能差一行，平均误差 1.24px、最大 25.44px），真实 AI provider 的 E2E 仍需在有模型的桌面环境验证；分支尚未合入 master。

### R39.1：Plate 预览版修复

- 笔记切换：`NotesPlateEditor.setMarkdown()` 直接替换 `editor.children` 并清空 `selection/marks/operations/history` 后调用 `editor.onChange()`，避免 `editor.tf.setValue` 的 `replaceNodes` 逐块 operation 触发列表插件对不存在相邻路径的 `api.node` 错误报文（整棵 265KB 文档被 JSON.stringify 400+ 次）。`onChange` suppress 从同步标志改为当前 macrotask 定时器（Plate 在下一 commit 回调），切换空笔记不再发出 `notes_save`；输入/替换等操作照常保存。
- 表格：移除 `registry/components/editor/transforms.ts` 中 `SuggestionPlugin.suggestion.withoutSuggestions` 包装（我们未注册 suggestion 插件，斜线插入表格会 TypeError）；`TooltipProvider` 包住整个 `PlateContent` 子树（表格/媒体/链接工具条的 Tooltip 不再因无 Provider 崩溃）。
- Pretext：`platePretextLayout.ts` 仅给无嵌套列表的顶层段落/标题 `content-visibility:auto`；带 `role=listitem` 或包含 `ol/ul/checkbox` 的 wrapper 不标，marker/checkbox 不再被 paint containment 裁切。估算器用 `MutationObserver` 的 dirty 集只重算被改块，只有首次/宽度/字体/整树替换才全量；`NotesPlateEditor` 用 `memo(forwardRef(...))` 隔离父状态重渲染。当前 CHANGELOG 416 顶层块中 65 个可估文本块误差 ≤0.11px（列表等 351 块保持正常渲染）。
- AI：续写主按钮改为「接续到原文」（在捕获选区末尾原位插入，多段余下内容落为后置段落）；其它预设沿用替换/插入下方。

### R39.2：AI 官方 AIKit 交互

- `frontend/src/registry/` 通过 Plate 官方 registry 物化 `ai-kit.tsx`、`ai-menu.tsx`、`ai-chat-editor.tsx`、`ai-node.tsx`、`ai-toolbar-button.tsx`、`cursor-overlay-kit.tsx`（及上游 UI/kit 文件）；`frontend/src/registry/components/editor/plugins/comment-kit.tsx` 仅为官方 AI menu 导入的 `commentPlugin` 提供真实导出，未注册评论插件、隐藏 Comment 项。`plate-kit.ts` 追加 `BlockSelectionPlugin` 与 `AIKit`；`AIKit` 不再展开上游 `MarkdownKit`，继续使用项目自己的 GFM-only `MarkdownPlugin` 与 `NOTES_MEDIA_MARKDOWN_RULES`。
- `use-chat.ts`（覆盖为 Lexora 版本）：用 `@ai-sdk/react useChat` + `DefaultChatTransport` 自定义 fetch；把 `notesAiAPI` 事件转成 AI SDK UIMessage SSE（chunk → text-delta）。从请求 `ctx` 的 children/selection 提取上下文（临时 Plate editor），最终提示词由 `extractNotesAiContext` + 任务文本构造。`notes_ai_send` 与 `notes_ai_abort` IPC 语义不变。
- `NotesPlateEditor` 只保留编辑器外壳与选区工具栏，AI 按钮/`/ai` 调用 `AIChatPlugin.show()`；AI 草稿由 AIKit `withoutSaving` 写入，`handleChange` 在 streaming 或 `!isSaving()` 时不立即保存，零延迟检查后若 AI 节点已清空（Accept/Discard）再通知 NotesWindow 保存；`AIAnchorElement` 渲染隐藏 children 消除 React Slate 警告。
- 默认 AI 菜单语义：选区命令→chat 模式预览 `AIChatEditor`，Accept 调 `replaceSelectionAIChat`；光标命令→insert 模式 `streamInsertChunk` 内联预览；菜单项 `toolName` 统一 generate（不实现 comments/diff 工具）。验证见 CHANGELOG R39.2。

### R39.3：Plate Playground 官方 UI/EditorKit 全量对齐

- `frontend/src/registry/` 从官方 `plate-playground-template` 同步 UI / plugins / hooks / lib；`plate-kit.ts` 按官方 `EditorKit` 装配（省略 `CopilotKit`，其余 AI/BasicBlocks/CodeBlock/Table/Toggle/Toc/Media/Callout/Column/Math/Date/Link/Mention/BasicMarks/Font/List/Align/LineHeight/Discussion/Comment/Suggestion/Slash/Autoformat/CursorOverlay/BlockMenu/Dnd/Emoji/ExitBreak/TrailingBlock/Docx/BlockPlaceholder/FixedToolbar/FloatingToolbar 全在）；`MarkdownPlugin` 仍用 Lexora GFM-only + raw HTML 媒体规则，`use-chat.ts` 仍用 Lexora transport，`ai-kit` 与 `ai-menu` 保留 toolName generate/隐藏 Comment 的补丁。`media-file-node` 保留 data URL 允许；`toggle-node` 改为官方视觉 + 原生 toggle openIds + legacy details 本地回退。
- `NotesPlateEditor.tsx` 不再包含自定义工具栏/斜线菜单/皮肤；渲染官方 `Editor`（`@/registry/ui/editor`）挂载 EditorKit 的 Fixed/Floating toolbar 插件输出。`plate-notes.css` 删除；`plate-shell.css` 只有布局宽度、外观模式、锁定隐藏工具栏与 Pretext 属性规则。
- `PlatePretextBlockLayout` 已适配官方 wrappers（`root > .relative.group > .slate-blockWrapper > div > [data-slate-node="element"]`）：只对纯文本段落/标题加 `content-visibility:auto`，跳过列表/复杂块；`CHANGELOG` 67/428 文本块获得估算，误差 ≤0.01px；dirty-only MutationObserver 与 8ms 时间片保留。切换/编辑门控、媒体、AI 草稿保存语义沿用 R39.1/R39.2。
- 验证见 CHANGELOG R39.3；已知未接：CopilotKit、Excalidraw/Code Drawing 交互、真实 LLM E2E。

### R39.4：官方 UI 回归修复

- `plate-kit.ts` 不装 `FixedToolbarKit`；`FloatingToolbar` 保持官方按钮组成但由 DOM Selection range 定位（fixed，portal body）。`registry/ui/toolbar.tsx` 的 `ToolbarButton`/`withTooltip`、`ToolbarToggleItem` 与 `registry/ui/button.tsx` 的 `Button` 已 forwardRef（React18 下 Radix asChild 必须）。
- Markdown：`plate-kit.ts` 的 MarkdownPlugin 配置 `remarkMath/remarkGfm/remarkEmoji/remarkMdx/remarkMention`、`plainMarks [suggestion, comment]`；`plateMarkdown.ts` 增加 `escapeMdxUnsafeAngles`（仅代码区外非法标签起始 `<` 转义），保持 GFM-only 语义同时允许 Callout/Column/TOC/Date/公式 MDX 节点往返且不截断 CHANGELOG。`registry/ui/comment.tsx` 的 onAddComment 改为批处理 mark 更新后再更新 discussions option；`block-discussion.tsx` 对 text leaf 透传；`table-node.tsx` 的 cell background 改 Tailwind3 变量任意值。
- React 仍为 18.3.1（修复 refs 后官方模板组件兼容）；`npm run typecheck:web`/`build:web` 通过。

### R39.5：官方组件补充实装与样式兼容

- `plate-kit.ts` 增加 `ExcalidrawKit`、`CodeDrawingKit`；不再注册 Footnote base plugins。`excalidraw-node.tsx` 自管懒加载与 debounce 保存（避免官方 hook 在 React18 mount 时 stale Slate element），`code-drawing-kit.tsx` 使用官方 `CodeDrawingElement`；`plateMediaMarkdown.ts` 的 `drawingRule(tag)` 把 `excalidraw`/`code_drawing` 节点编码为 `<tag payload="base64(JSON of non-id/children fields)" />` 并反解。
- 样式：`inline-combobox.tsx` z-index `z-[1000]`；`calendar.tsx` 将 `(--cell-size)` v4 简写换成 `[var(--cell-size)]`；`suggestion-toolbar-button.tsx` 激活态显式绿色背景/文字；`plate-shell.css` 增补中文斜体 `font-synthesis:style` 与 `.slate-code_block .hljs-*` 配色。`slash-node.tsx`/`insert-toolbar-button.tsx` 删除 Footnote 项。

### R39.6：Ask AI 技能配置与编辑器多语言

- 数据：Rust `settings.rs` 新增 `NotesAiSkill { id, name, prompt, builtin, enabled, mode }` 与 `NotesSettings.ai_skills`，默认内置 11 个（6 selection + 5 cursor），规范化恢复内置、校验自定义 id `notes-custom-*`、名称≤20、提示词≤4000、最多 30 条；前端 `lib/notes/aiSkills.ts` 镜像规范化与 i18n 默认名称/提示词。`NotesPanel` 提供启用、提示词编辑/重置、自定义新增/删除/分类切换；`SettingsFormProvider` 保存 `notes.aiSkills`，`NotesRoot` 从 `get_state` 同步经 `NotesWindow`/`NotesPlateEditor` 的 `NotesAiSkillsProvider` 传给 editor。
- AI：`ai-menu.tsx` 中 `AIMenuItems` 从上下文技能生成启用项（selection→`mode:'chat'`，cursor→`mode:'insert'`，`toolName:'generate'`）；结果态保留官方 Accept/Discard/Insert below/Try again。`use-chat.ts` `buildLexoraPrompt` 将 `{editor}` 替换为 `extractNotesAiContext` 文本（上下文已在编辑器侧通过 `ctx.children/selection` 携带）；Prompt 不再含未解析占位符。
- UI：`ai-menu.tsx` Popover 改 `w-max min-w-[240px] max-w-[560px]`。多语言键独立于 `lib/i18n/notesMessages.ts`（118 对键，并入 MESSAGES）；`slash-node/turn-into-toolbar-button/floating-toolbar-buttons`、`link-toolbar-button/more/equation/comment/suggestion-toolbar-button`、`ai-menu`、`link-toolbar`、`date-node`、`excalidraw-node` 接入 `useI18n`/`translateEditorLabel`；日期 `Calendar` 使用 date-fns locale；Excalidraw 传 `langCode`。

### R39.7：Ask AI 定位与加载反馈

- `AIMenu.getAIAnchorRect` 从 `editor.api.toDOMRange(editor.selection)` 取选区或折叠光标 rect（回退 block DOM rect），以 Radix virtual anchor（`getBoundingClientRect`）定位 `PopoverContent`（bottom-start，sideOffset 6，collisionPadding 12）。流式期间更新 anchor 亦走同一 helper。
- `lib/notes/aiSkillRun.ts` 外部 store 保存 `skillRun`：`AIMenuItems` 选技能时置为 skill.id，手动输入 Enter/打开或关闭菜单时置 null。`AIMenu` 在 `isLoading && skillRun` 时返回 null；无技能的手动提问保留在选区下方，用 `useLastAssistantMessage` 文本有无切换 Thinking→Editing。`AILoadingBar` 由 `NotesPlateEditor` 直接挂载（不再依赖未渲染的 afterContainer slot），用 useLayoutEffect/ResizeObserver 计算 `.nt-editor-wrap` 中心，fixed bottom 24px，Thinking→Writing，完成/stop 隐藏；Stop 通过 `api.aiChat.stop()` 中止 transport 并触发 `notes_ai_abort`。

### R39.8：确认反馈分离与锚点更新

- 反馈 B：`AILoadingBar` 增加 `showSkillConfirm` 分支（skillRun && !loading && ready/error && has final text），渲染 `ai-skill-confirm-bar`（flex-row：接受/丢弃/重试；Accept 调 `replaceSelection` 或 `accept`，Discard `AIPlugin.ai.undo`，Retry `aiChat.reload` 并保留 skillRun 以重新显示状态条）。`AIMenu` 对 skillRun 完成态：cursor insert 直接 return null；selection chat 仅保留只读 `AIChatEditor` Popover 预览（open 固定、onOpenChange 无效），不再渲染 A 的输入/菜单。
- 反馈 A：`AIMenu` 完成时 effect 调 `getManualConfirmationAnchor`（展开选区取 editor selection rect；折叠光标优先 `getGeneratedEndAnchor` 取最后一个 AI leaf 末尾，否则 editor selection/getAIAnchorRect），监听 `selectionchange`/`resize`。`getAIAnchorRect` 继续用于打开时选区/折叠光标锚定与流式初始反馈。

### R39.9：崩溃捕获与笔记面板恢复

- `lib/crashLog.ts`：`installCrashLogging` 注册 `error`/`unhandledrejection` 并 hook `console.error` 生成 breadcrumb；`addCrashBreadcrumb` 在 AI menu/use-chat 关键节点记录；`reportFrontendCrash` 将 `{timestamp, window, kind, message, stack, componentStack?, breadcrumbs, href, userAgent}` 通过 `report_frontend_crash` 发给 Rust（失败写 localStorage）。Rust 将 payload JSON 写入 `logs/crash.log`（rotate 10MB）并在 `main.log` 记摘要；panic hook 同样写 crash.log。
- `NotesErrorBoundary` 包裹 NotesRoot 的 NotesWindow；componentDidCatch 上报 `react-error-boundary` + componentStack；fallback 提供 reload/retry，监听 `notes-show` 自动 reload。
- `notes::show` 遇 notes window 缺失记录日志并调用 `recreate_notes_window`（WebviewWindowBuilder：1060×720/min 760×520、transparent/decorations false/shadow false、notes.html）；`handle_destroyed` 记录 destruction；正常 show 记录日志。

### R39.10：AI Retry 崩溃根因修复

- 崩溃链：AI 技能完成后 `aiChat.reload()` → `BaseAIPlugin.ai.undo()` 删除预览块 → `streamInsertChunk` 仍按旧 `_blockPath` 取 `editor.api.node(_blockPath)[0]` → undefined 抛 TypeError；在 React 中冒泡被 ErrorBoundary 捕获。
- `ai-menu.tsx` 的 skill Retry 与 tryAgain 项在 reload 前 `setOption(AIChatPlugin,'_blockPath',null/_blockChunks=''/streaming=false)`；`ai-kit.tsx` onChunk 在 `streamInsertChunk` 前校验 `_blockPath` 节点存在（失效则清空、将 selection 放回末块/当前光标），首块 anchor 使用 selection fallback，所有流式插入异常 try/catch + `reportFrontendCrash('ai.stream.*')`；`NotesPlateEditor.setMarkdown` 切笔记先 `aiChat.stop()`/`hide({undo:false,focus:false})` 再替换 children。

### R39.11：多块首包/表格保护

- `streamInsertChunkSafe.ts` 重写官方多块首包路径：使用实际 children 数量差得到新增块数，末尾 `editor.api.node` 无结果时回退 `pathOfLastChild`；所有 `node(path)` 使用前判空，失效重置 `_blockPath=null` 并重走首块分支；ai-kit 切换调用该实现。
- `table-node.tsx` `EMPTY_TABLE_RESIZE_CONTEXT`：缺 `TableElement` provider 时表格单元仍渲染但 resize controls 变为 no-op，避免流式部分 table 导致的 ErrorBoundary。

### R39.12：选区 diff / 生成 preview 两套 AI 交互

- 选区交互：`AIMenuItems` selection skill 与 `AIMenu` 手动选区输入均 `toolName:'edit', mode:'chat'`；AIKit `onChunk` 调 `applyAISuggestions` 写入 SuggestionPlugin 节点；done 后 `AIMenu` 显示 input+Accept/Discard/Insert below/Try again（隐藏 `AIChatEditor` 保持 `aiEditor` 选项供 Insert below）；`getSuggestionEndAnchor` 以 suggestion leaves 的 min-left + max-bottom 作为 anchor，`avoidCollisions={false}` 固定 side bottom；`insertBelow` edit 分支调用 `insertBelowGenerate` fallback。
- 生成交互：光标 skill/manual 仍 `toolName:'generate', mode:'insert'` → `AILeaf` 紫色 inline preview；`AILoadingBar.showSkillConfirm` 仅 `isInsertResult`（insert 或 generate 非 chat）且完成后显示横向 3 按钮底部居中胶囊；无 skillRun 的手动光标输入也走该胶囊。`AIMenu` 对 insert/generate 结果返回 null。
- 保存：`NotesPlateEditor.hasPendingAiDraft` 识别 `suggestion_*` mark + AI preview nodes；草稿期跳过 `onChange` autosave，Accept/Discard 后再保存。

### R39.13：整段红/绿建议与 popover 视口约束

- `applyLexoraEditSuggestions.ts`：单块选区 edit 首包通过 `editor.tf.setNodes({...suggestion_<id>: {type:'remove'}, transient})` 标记原选区全部文本（原位红色），再以同一 suggestion id 在 `chatSelection.focus` `insertNodes` 一个 `type:'insert'` 的绿色文本节点；后续 chunk 只更新绿色节点 `text` 为完整累计内容；多块环境继续调用官方 `applyAISuggestions`。`discardLexoraEditSuggestions` 删绿色 insert 节点并 unset 红色 remove mark，保留用户历史。
- `AIMenu` `PopoverContent` 默认 Radix `avoidCollisions`（移除 false），`collisionPadding=12`，`style maxHeight: calc(100vh - 24px); overflowY: auto`；`Command` max-height 同步。短窗口自动 flip 到上方但完整显示。

### R39.14：多段/块选区的整段红绿

- `applyLexoraEditSuggestions` 不再限制 singleBlock：无 `chatSelection` 时用 `BlockSelectionPlugin.blockSelection.getNodes()` + `editor.api.nodesRange` 重建 range；用 `RangeApi.edges` 规范化起止点，setNodes 全选区 remove mark（同 id），在 range end insert 单绿色节点并以累计全文更新。
- `acceptLexoraEditSuggestions`：先 acceptAISuggestions；多块时以 `replaceNodes` 将绿色末尾块改为第一行段，剩余 `\n` 行作为新段落插入原位之后，并删除 start..end-1 中已被删空的红字段；最后 hide AI。单块 keep 原 accept 路径。

### R39.15：流式绿色 leaf 更新

- `applyLexoraEditSuggestions.updateGreenText` 不再 `tf.setNodes({text},{at:leafPath})`，改为保留 leaf 属性并用 `tf.replaceNodes({...firstNode,text:content},{at:firstPath})` 替换；后续每包都用累计全文替换同一绿色节点，确保 UI、Accept 与 hidden `AIChatEditor`（Insert below）内容一致。

### R39.16：非遮挡 footer 停靠

- `AIMenu` 计算 `isEditConfirmation = open && !isLoading && mode==='chat' && toolName==='edit' && messages.length>0 && content`。effect 对该状态设置 `.nt-main.style.paddingBottom='208px'`，保存 previousPadding 并在 cleanup 恢复；同时将 `.nt-editor-wrap.scrollTop` 调整使建议末尾位于视口内。`getDockedConfirmationAnchor` 返回 `{x:clamped suggestion left, y:wrapRect.bottom+8}`，Popover side bottom 后菜单落在 footer 中（top=wrap.bottom+14，高 174，底栏余量 20px）。
- `getSuggestionEndAnchor`/`getGeneratedEndAnchor` 使用 `getClientRects()` 汇总多行文本；virtual anchor x 动态夹在视口 12..width-252。PopoverContent 恢复 Radix 默认 collision（不再 `avoidCollisions={false}`）。

### R39.17：Footer AI bar（真实布局停靠）

- `NotesWindow.tsx` 在 `.nt-editor-wrap` 后渲染 `#nt-ai-dock.nt-ai-dock`；CSS `flex:0 0 auto`，`:empty{display:none}`，`notes.css` 提供 `.nt-ai-dock-inner`（居中 measure 卡片）、`.nt-ai-input-wrap`、`.nt-ai-skill-chip`、`.nt-ai-dock-chiprow` 样式。编辑区 flex:1 随之缩短，无覆盖。
- `AIMenu` hook `useNotesAiSkills` + `getElementById('nt-ai-dock')` → `createPortal`：command（输入+横向 skill chips）、loading（spinner+stop）、confirm（输入+Accept/Discard/Insert below/Try again）。`dockEl` 存在时旧 anchor/padding effects 直接跳过；无 dock 环境保留旧 Popover fallback。
- `NotesPlateEditor.getMarkdown()` 在 pending suggestion 时使用 `originalChildrenWithoutAiDraft()`（drop insert text nodes, strip suggestion* keys）临时替换 children 后序列化并恢复，避免 debounce timer 把红/绿草稿落盘。

### R39.18：行内极简胶囊（替代 footer dock）

- 布局：`NotesPlateEditor` `.nt-editor` 内新增 `#nt-ai-inline-layer.nt-ai-inline-layer`（absolute inset0，pointer-events:none，z-index:30）；实际面板 `.nt-ai-inline-panel` 在其中 absolute 并以内容坐标 `top=blockRect.bottom-layerRect.top+8, left=blockRect.left-layerRect.left, width≈blockRect.width` 定位，随滚动内容一起移动。`AIMenu` 将 portal 目标从已删除的 `#nt-ai-dock` 改为 `#nt-ai-inline-layer`。
- 预留：`getAiSuggestionBlock()` 取最后一个 suggestion leaf 的最近 `[data-slate-node="element"]`；`getAiCurrentBlock(editor)` 优先 editor.api.block(toDOMNode) 再 selection/fallback。layout effect 测量 panel 高度后设置目标块 `marginBottom = base + height + 10`、`.nt-editor.paddingBottom = base + height + 14`；ResizeObserver 在 More/loading/confirm 高度变化时重算。关闭/卸载恢复原始 inline style。`requestAnimationFrame` 检查 panel 与 `.nt-editor-wrap` 可视区域并调整 scrollTop。
- 组件/样式：command 用 `.nt-ai-composer` + input + chips；confirm 用 `.nt-ai-capsule`，默认只有 `✓接受 / ✕丢弃 / ↩重试 / ⋯`，More 展开 `.nt-ai-capsule-expand`（输入框 + 插入下方）；loading 用单行小胶囊。保留旧 Radix fallback 仅当 `#nt-ai-inline-layer` 不存在（lab 无 notes wrapper）。

### R39.19：旧浮动初始菜单 + 三按钮行内胶囊

- `inlinePanelVisible = dockEl && open && (isInlineLoading || isInlineConfirm)`；`isInlineLoading = isLoading && mode !== 'insert' && !skillRun && toolName !== 'comment'`（手动选区 edit 生成中）；`isInlineConfirm = !isLoading && messages.length > 0 && mode === 'chat' && toolName === 'edit'`。初始 command（messages 为空）不再进入 inline branch，回退到原 Radix `Popover` + `CommandPrimitive.Input` + `AIMenuItems` 纵向技能列表。
- Inline confirm JSX 仅保留 `.nt-ai-capsule-row` 内三个 `<button>`：Accept `.is-accept`、Discard、Retry；删除 More 状态/markup、展开输入、`insertDockResultBelow` 与隐藏 `AIChatEditor`。`.nt-ai-inline-layer` + 目标块 margin 预留 + auto-scroll 机制保持不变。

### R39.20：续写去重与 preview 丢弃兜底

- `streamInsertChunkSafe.normalizeContinueWritePreview(editor)`：遍历 `editor.children` 中 `node[AI_PREVIEW_KEY]` 顶层 preview blocks；清洗 `\u200b`/空白后，丢弃空块；顺序遍历，相同文本删后者，previous 是 current 真前缀（≥8）删 previous 并保留 current，current 是 previous 前缀则删 current。在 `aiChatPlugin.useHooks` 的 `useChatChunk.onFinish` 中，仅当 `mode==='insert' && activeSkillRun==='continueWrite'`（`useNotesAiSkillRun()`）时调用，然后 `aiChat.stop()`。
- `AIMenu.clearAiInsertPreview(editor)`：先 `editor.getTransforms(AIPlugin).ai.undo()`；再检查顶层 `AI_PREVIEW_KEY` blocks、`aiChatType` anchors、`TextApi` 的 `aiType` marks；有残留则 breadcrumb `ai.preview.forceCleanup` + `removeNodes/unsetNodes` 强制清理（`withoutSaving/withoutNormalizing`）。`AILoadingBar.discardSkill` 调它后 `setNotesAiSkillRun(null)` + `api.aiChat.hide({undo:false, focus:false})`；`retrySkill` 也先调它再 reset `_blockPath/_blockChunks/streaming` + `reload()`。

### R39.21：默认外观、技能提示词与笔记本地化

- 外观：`NotesSettings.default_style`（Rust `NoteStyle` 加 `custom_style`，schema v27）→ 前端 `NotesSettings.defaultStyle` / `NoteStyle.customStyle`。`NotesRoot` sync `defaultStyle` 传 `NotesWindow`；`resolveNoteStyle` 对无自定义样式（`customStyle` 非 true 且所有字段为默认）的笔记应用全局默认；`activeStyle` 用于 `main/wrap` class、字体、TOC、布局 effect、per-note appearance 与 `updateStyle`（保存 customStyle:true）。`NotesPanel` 顶部 PanelCard 默认外观（SegmentedControl font + 3 Field/Switch），下接 AI 技能 PanelCard。
- 右键：`.nt-main` `onContextMenu={preventDefault}` 阻止 WebView 原生菜单；媒体工具条/caption placeholders/Editor placeholder/BlockPlaceholderPlugin dynamic effect/BlockContextMenu 均走 i18n keys。
- Skills：`NOTES_AI_SKILL_PRESETS`/Rust `NOTES_AI_SKILL_PRESET_IDS` 为 9 项（6 selection + 3 cursor），移除 generateMdxSample/generateMarkdownSample；两语言 catalog 中 9 个 builtin prompt 均为英文优化版本，自定义 prompt 默认英文。
