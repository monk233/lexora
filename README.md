<p align="center">
  <a href="README.en.md">English</a> · <strong>简体中文</strong>
</p>

<p align="center">
  <img src="docs/images/logo.png" width="96" alt="Lexora 应用图标">
</p>

<h1 align="center">Lexora</h1>

<p align="center"><strong>轻量、专注的 Windows 划词翻译与截图 AI 工作台</strong></p>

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

## 简介

当前正式版：**0.4.5**（2026-12-21） · [更新日志](CHANGELOG.md) · [发布页面](https://github.com/monk233/lexora/releases/tag/v0.4.5)

**0.4.5 / 快捷录屏**：设置 → 快捷助手新增「录屏」配置（仅录制偏好：自动聚焦/显示光标、输出目录、FFmpeg 检测；不含快捷键提示，录屏快捷键只在「快捷键」页修改；schema **26**）。点击「开始录制」或按 Alt+Q 在**主显示器底部居中弹出悬浮胶囊**：通过 dropdown 选择来源（显示器/窗口与浏览器标签页/自由框选）与画质（分辨率/帧率/画质/倒计时），麦克风与音量图标默认点亮、可分别点击切换禁用/静音（两路可同时录制并混音），右侧仅图标的开始录制按钮。胶囊与 popover 的圆角、表面、字体和强调色完全跟随当前 Taste 主题（含暗色与不同风格半径）；录屏配置页、控制条与框选层同样主题化。胶囊与预览均无透明外边距/阴影；折叠胶囊按内容自适应宽度（不再固定 660 的宽空白），可通过左侧拖动柄或空白处移动；胶囊右侧有自动聚焦图标下拉（轻微/标准/较强/关闭，默认标准，无文字；统一 Focus 图标以递增描边粗细/淡填充区分强度，关闭态降灰加斜杠）；聚焦/来源/画质下拉都是独立圆角浮层，与胶囊间隔8px，不随胶囊同宽拉伸；聚焦下拉内容自适应宽度并锚定在聚焦按钮正上方，只有菜单卡片做120ms轻微入场动画。开始面板使用固定 660×540 透明画布，胶囊固定底部居中，来源/画质/聚焦菜单都在画布内展开，不改变原生窗口大小；画布透明区域点击穿透（后端按胶囊/菜单可见区域动态切换命中测试），彻底避免 resize 闪烁与面板抖动。显示器优先显示友好型号名（如 `P275MV PLUS`）。点击「自由框选」直接进入框选：覆盖全部显示器，悬停高亮窗口并单击吸附、拖动自由框选，松开后仅图标的操作条贴在选框右下角并随选区拖动移动，不显示十字辅助线或屏幕顶部文字提示。录制结束后打开**无边框、纯播放的录制预览**：自定义标题栏可拖动并支持最小化/关闭（已移除全屏/最大化按钮），只保留播放/暂停/进度、元信息、删除与打开所在文件夹，不提供剪辑功能，也不显示系统声音警告横幅。自动聚焦改用更快的 crop/scale + ultrafast 编码，成片明显更快。设置页导航名为「快捷录屏」，FFmpeg 配置以纯文本展示实际使用的 ffmpeg.exe 完整路径（超长路径自动换行不截断）与轻量「重新检测」按钮（无输入框边框、无下方版本小字）；缺失时点击「下载」会自动下载、解压安装到数据目录并引用该 FFmpeg。录制时在所选显示器/窗口/框选区域显示不参与录制的主题色荧光边框，并可自动适配窗口首显后的实际尺寸；倒计时/计时/生成中胶囊分别定位在所选显示器屏幕顶部中间、所选窗口顶部中间、选框顶部中间，胶囊按主题填充自身窗口、无透明外圈，录制条缩小到 220×36 logical，且错误提示不再显示在录制条中；点击停止后立即打开录制预览并在面板内显示生成进度与加载效果，完成后自动切到成片；预览的删除按钮位于打开所在文件夹之前，需二次点击确认，删除录制文件后直接关闭预览窗口。设置页录制偏好含显示鼠标光标、荧光边框、录制状态胶囊、点击特效四个开关（点击特效默认开启），最后一项为单行四档自动聚焦（关闭/轻微/标准/较强）。录制/聚焦编码保持 R14 的纯 CPU FFmpeg 路径（录制 libx264 veryfast、聚焦 ultrafast），后续硬件编码/优先级/编码器自适应等性能优化已整体回滚；荧光边框恢复主题色发光效果。自动聚焦三档放大为轻微1.30/标准1.50/较强1.85；开启聚焦效果且开启点击特效时，每次真实鼠标左键点击会在成片对应位置显示跟随主题色的真实水波纹动效（使用开源 **Canvas UI Ripple** WebGL 水波组件，小尺寸多层水波纹按当前主题强调色着色；经2D透明桥接与径向透明边缘遮罩，无中心圆点、无光晕/方形底或残留底色；点击特效可在录屏偏好中关闭，默认开启）。高画质录制提升码率预算：原始 high CRF16，聚焦 high CRF16 / maxrate100M（4K60不再受12M上限限制）。录屏编码使用本机 FFmpeg（PATH 自动检测、LEXORA_FFMPEG 或设置中路径覆盖；不随便携 exe 内置 GPL 二进制）。

Lexora 是一款面向 Windows 的桌面 AI 翻译与理解工具。在浏览器、Word、PDF、IDE 等任意应用中选中文字即可唤起非激活浮动工具栏，完成翻译、总结、解释、润色、朗读、复制、搜索；也可以框选屏幕区域，直接把截图交给 OCR、翻译、解释或自定义图片技能。

**0.4.5 / 快捷录屏 + 快捷聊天与免费工具服务亮点**

- **快捷录屏**：独立胶囊与来源/画质/聚焦下拉、固定透明画布无闪烁、框选与预览生成进度、四档自动聚焦与主题色圆形点击光圈、小录制条、FFmpeg 自动安装与纯文本路径。
- **快捷聊天小窗**：多会话历史与重命名、图片对话、快捷指令、回答重新生成/分支、失败消息持久化、每轮当前时间上下文；用户发送的消息下方同样提供复制与朗读图标按钮，沿用 TTS/系统语音与朗读动画。对话地图导航支持纸飞机轨道动画、悬浮预览与整条轨道点击跳转。
- **模型服务**：在线 `/models` 元数据裁剪上下文与默认最大输出；本地 Qwen3.5 内置 **32K 上下文 / 4096 最大输出**（含视觉），联网工具结果按上下文预算截断；DeepSeek、OpenAI、Kimi、智谱、OpenCode 等预设与档案切换。
- **工具服务**：DeepSeek 联网搜索/Fetch/TTS；新增 **SearXNG、Wikipedia、Tavily** 免费/免费额度搜索与 **Google 翻译 TTS、VoiceRSS** 免费/免费额度语音；服务商选择器全部使用官方品牌图标（SearXNG/Wikipedia/Tavily/Google 翻译/VoiceRSS/DeepSeek），Google 翻译名称随界面语言切换（English → Google Translate）；API Key 输入区直接位于所选服务商下方，全部 Key 经 Windows DPAPI 加密保存。
- **界面与交互**：Rare UI AI 状态与流式回答、Taste 2.6 主题库、全局动效开关、Rare UI Rail TOC 风格对话地图、Inline AI Status 主题色文字流光、朗读均衡器即时反馈、划词/截图工具栏与长截图等完整工作台能力。
- **划词工具栏优化（0.4.5 后续）**：技能超过展示上限时先隐藏测量/定宽再一次显示，溢出收起不再抖动；「更多」改为无阴影的独立主题圆角浮卡，间隔8px、内容自适应、右缘对齐更多按钮，仅卡片做120ms轻量淡入上移，窄窗口不裁切。
- **可靠性与发布**：设置 schema **23** 自动迁移；正式版/预览版更新渠道；单个便携 exe，无需安装器。

## 界面预览

<p align="center">
  <img src="docs/images/settings.png" alt="Lexora 设置 · 概览：分组导航与状态卡片" width="720">
</p>
<p align="center"><sub>设置 · 概览 — 分组导航、模型服务状态、划词行为与快捷键卡片</sub></p>

<p align="center">
  <img src="docs/images/quicktranslate.png" alt="Lexora 快捷翻译：双栏原文与流式译文" width="720">
</p>
<p align="center"><sub>快捷翻译 — 默认 Alt+X 呼出的无边框双栏工作台，自适应高度</sub></p>

<p align="center">
  <img src="docs/images/picker.png" alt="Lexora 划词 AI 结果面板：源语言与目标语言、原文与译文、追问输入" width="360">
  &nbsp;&nbsp;
  <img src="docs/images/picker-skill-switch.png" alt="Lexora AI 面板技能快切：从左上角图标放射展开纯图标技能选项" width="360">
</p>
<p align="center"><sub>左：AI 结果面板（流式 Markdown、语言选择、追问）　右：技能快切放射展开</sub></p>

<p align="center">
  <img src="docs/images/theme-gallery.png" alt="Lexora 主题库：76 种风格与 64 套配色" width="720">
</p>
<p align="center"><sub>主题库 — 76 种风格 × 64 套配色，所有窗口即时同步</sub></p>

<p align="center">
  <img src="docs/images/model-service.png" alt="Lexora 模型服务：在线 API 预设与服务地址" width="720">
</p>
<p align="center"><sub>模型服务 — 在线 API 预设、服务地址、API Key 与模型选择；也可切换到本地模型</sub></p>

## 核心特性

### 模型服务：在线 API + 本地离线

- 支持任意 OpenAI 兼容接口，并提供开箱即用的服务商预设，切换预设自动填入服务地址、清空旧 Key 与模型名：

  | 预设 | 默认服务地址 |
  | --- | --- |
  | DeepSeek | `https://api.deepseek.com` |
  | ChatGPT（OpenAI） | `https://api.openai.com/v1` |
  | Moonshot Kimi（中国站） | `https://api.moonshot.cn/v1` |
  | 智谱 GLM | `https://open.bigmodel.cn/api/paas/v4` |
  | OpenCode Go | `https://opencode.ai/inference/go/openai/v1`（模型列表 `https://opencode.ai/inference/go/v1`） |
  | Ollama（本机） | `http://127.0.0.1:11434/v1` |
  | LM Studio（本机） | `http://127.0.0.1:1234/v1` |
  | 自定义 | 任意 OpenAI 兼容地址 |

  OpenCode Go 请求自动附带稳定的 `x-opencode-session` 会话头。官方免费档（OpenCode Free）仅允许 OpenCode 客户端访问，第三方客户端会被拒绝，因此不提供该预设；外部客户端请使用付费模型或 OpenCode Go 订阅。
- 可从服务端 `/models` 拉取模型列表，也可手动填写模型名；支持「测试连接」与 38 种翻译目标语言。
- **本地 llama.cpp**：应用内安装引擎并下载/导入 GGUF 模型。内置 **Qwen3.5 0.8B / 2B / 4B**（各含 `Q4_K_M`、`Q3_K_M`，带视觉投影器），所有本地 AI 任务共用用户手动选择的同一个模型；支持下载进度、硬件推荐标签与 GGUF 手动导入。可手动选择 **CPU** 或 **GPU（Vulkan）** 推理设备；**性能模式**（默认开启）启动时不预加载模型、首次请求按需唤醒，闲置自动卸载可选不自动/1/5/10/30/60 分钟（默认 5 分钟）以释放内存与显存；启动/停止/重启以及自动重启、自动卸载、按需启动均显示 loading。
- API Key 经 **Windows DPAPI（CurrentUser 范围，应用附加熵）** 加密后保存在数据目录的 `secrets.json`，`settings.json` 与发往前端的设置只包含 `apiKeySet` 布尔标记；保存后输入框清空、不再回显，只能替换或清除。数据只发送到用户选择的在线服务或本地引擎。

### 划词与 AI 结果面板

- 拖动选词、双击单词、三击段落均可触发；采用 UI Automation 读取选区，取不到时回退剪贴板（终端正确使用 `Ctrl+Shift+C`，并处理富文本剪贴板），工具栏不抢键盘焦点。
- 内置文字技能：**翻译、总结、解释、润色、朗读、复制、搜索**；偏好润色/截图可单独开启。
- 结果面板支持流式 Markdown（标题、列表、代码块、表格、链接）、复制、朗读、停止、重试、图钉固定、拖动与自适应高度；提供动态追问建议（最多 3 条）与多轮追问，上下文按字符预算裁剪。
- 统一翻译提示词：单句、段落与单词使用同一套翻译提示词；解释、总结、润色、图片解释各有独立提示词编辑器，自定义技能支持 `{text}`、`{target}`、`{program}` 等变量。
- 自动目标语言：结合检测/手动指定的源语言与当前界面语言自动解析为具体语言；目标下拉仅保留具体语言，源语言保留「自动识别」。支持 38 种语言。
- 输出保护：保守的跨 chunk 重复输出检测会在模型陷入循环时停止并保留首份内容；翻译/润色参考原文的合法重复及代码、表格、OCR 等不会误伤。
- **技能快切**：点击面板左上角当前技能图标，从图标中心沿椭圆弧以 stagger + spring 动画放射展开纯图标技能选项；文字面板列出已启用的可出结果文字技能（翻译/总结/解释/润色/自定义文字技能），截图面板列出已启用的图片 AI 技能（OCR/翻译/解释图片/自定义图片技能）。点击即原地切换：文字技能复用当前选区，图片技能复用已截取的图像，无需重新划词或截图。
- 入口按钮常驻下拉角标，悬浮时按钮、图标与角标联动做 Q 弹跳动；悬浮标题显示在右上留白区，不与图标或面板标题重叠。

### 快捷翻译面板

- 全局快捷键 **Alt+X**（可在设置中修改）呼出独立无边框窗口；左侧输入、右侧流式译文，支持 `Ctrl+Enter` 翻译、交换语言、复制、朗读、Pin 置顶与耗时显示。
- 源语言自动识别（离线检测 38 种语言，可手动指定），目标语言从 38 种具体语言中选择，目标值不再保留含糊的「自动识别」。
- 翻译历史保留最近 500 条，支持搜索、单条删除、二次确认清空与点击回填；高度随内容平滑自适应，失焦自动隐藏（Pin 置顶时保持显示）。
- 界面语言切换即时生效，中英文双语文案完整。

- **快捷笔记（R31）**：按 `Alt+R` 呼出无边框快捷笔记面板；左侧可折叠列表支持搜索/收藏/文件夹、拖动排序与移入移出；右侧 Notion 风格 BlockNote 块编辑器支持 Markdown 自动保存、重命名、锁定预览和 `/` 斜杠命令。笔记以 `.md/.markdown/.txt` 保存在数据目录 `notes/`（文件夹即分类），收藏/顺序在隐藏 sidecar。
### 快捷聊天小窗

- 全局快捷键 **Alt+Space**（可在「设置 → 快捷键」录制/恢复）呼出无边框 Taste 风格聊天小窗；顶栏 Pin 可钉在桌面置顶（默认钉住，取消后失焦自动隐藏）；可拖动、`Esc` 关闭、再次呼出恢复会话。
- 对话气泡与输入框采用 **Rare UI** 的 Chat 设计语言：头像 + 发送者 + 气泡、悬浮显示的复制/朗读图标按钮、受控输入框的自适应高度/聚焦描边/发送与停止按钮弹性动效、加载动画；所有颜色、字体与圆角跟随用户所选 Taste 主题，不再写死圆角。
- 使用当前模型服务对话：在线可选 **DeepSeek、ChatGPT（OpenAI）** 及原有兼容预设，本地使用 Qwen3.5（CPU / GPU Vulkan，遵循性能模式与闲置卸载）；服务商预设不再包含 Gemini（旧配置自动迁移）。
- 多轮流式 Markdown、发送/停止、复制回答、朗读、新对话；上下文按最近 20 条、8000 字符裁剪；多会话历史保存在 `data/chat-sessions.json`，顶栏历史抽屉可切换、按首条提问自动命名、预览、删除或新建；旧单会话文件自动迁移。
- **聊天内模型下拉**：点击标题栏模型指示直接在窗内展开下拉，仅列出本地模型和已经配置好的在线服务（不再显示未配置的占位服务）；各在线服务使用官方图标（DeepSeek、ChatGPT/OpenAI、Moonshot、智谱、Ollama、LM Studio、OpenCode 等），自定义接口使用通用图标。可直接切换并自动归档/恢复各服务的地址、Key 与模型；下拉底部提供「配置模型服务…」显式进入设置。
- **左右式气泡**：Lexora 回答靠左并使用应用 Logo 作为头像，用户消息靠右对齐；AI 气泡与用户气泡分别位于消息列两侧，颜色、字体与圆角跟随所选主题。
- **快捷指令**：设置 → 快捷聊天新增「快捷指令」配置，包含可启用/停用及编辑英文提示词的预设指令（翻译、润色、总结、解释、代码），以及可新增、命名、编辑、删除的自定义指令；配置行展示指令图标，编辑/开关/删除按钮位于同一行，自定义指令不提供恢复默认。聊天输入框键入 `/` 调出指令列表，支持继续输入过滤与上下键选择。
- **指令交互与默认提示词**：可在输入框任意位置（如「请帮我 /翻译」）键入 `/` 调出指令菜单并过滤；选中后只移除 `/指令` 文本并在输入框显示指令图标，不把提示词插入正文，真正发送时才将英文默认提示词应用到模型请求；消息气泡显示所用指令标记。输入框占位符为「发消息，或输入 / 使用指令」。所有预设指令默认提示词均为英文（中文/英文界面一致），可在设置中编辑。
- **回答操作**：每条 AI 消息下方新增「重新生成」（以该条之前的上下文重新请求并替换该回答及后续消息）和「在新对话中分支」（复制截至该条 AI 回答的全部消息到新会话并切换过去）。
- **Rare UI 动效**：回答状态行使用 Rare UI 的真实 `ai-status` 组件，按后端实时事件依次展示「正在思考 / 正在联网调研 / 正在分析资料 / 正在撰写回答 / 已完成 / 生成失败」，每个状态都有对应的动效图标（星芒闪烁、搜索镜位移、柱状脉冲、书写笔迹、对勾、错误抖动），活动状态带扫光渐变文字与计时；流式回答使用 `streaming-response` 的逐词/逐字显现、滑动光标与渐入效果；附 MIT + Commons Clause + Attribution 署名（见「关于」→ Rare UI）。
- **消息滚动与对话地图**：消息区隐藏原生滚动条，右侧使用参考 Rare UI **Rail TOC**（纸飞机沿轨道飞向当前章节）的对话地图：每个消息对应一枚主题色刻度（用户短、助手长），纸飞机随阅读位置沿轨道弹簧滑行并在上下移动时翻转朝向，已读刻度与进度轨道使用主题强调色；悬浮/聚焦刻度显示角色与消息预览卡片，点击平滑跳到对应消息。上滚时右下角仍保留回到底部按钮。
- 输入框选中指令后，在输入框开头按 **Backspace** 可直接删除已选指令（输入框有文字时只在行首触发，正文为空时任意 Backspace 均可移除）。
- 默认系统提示词改为更自然、有温度的朋友式表达，减少机械、模板化措辞；设置导航中的分组由「翻译」更名为「快捷助手」（英文 Assistants）。
- **设置下拉**：服务商预设改为自定义下拉，每个选项前显示对应官方品牌 Logo；模型下拉支持输入搜索过滤，拉取到的模型列表会写入配置（`provider.online.models`，schema 19）并随档案持久化，重启后仍可选；切换预设时清空新服务商的旧模型列表。
- **无透明边框**：快捷聊天窗口去掉外层 8px 透明留白、卡片描边/阴影和圆角，填满整个原生窗口。
- **工具服务 / Tools**：设置沿用普通设置页的单列 `PanelCard` 布局（不再使用左右侧栏）。顶部是服务商凭证卡片（DeepSeek，Key 只写、DPAPI 加密保存、保存后不可查看，可替换或清除；不再提供「复用 DeepSeek 模型 Key」）；下方「联网搜索」「语音合成」各为一张能力卡片，每张卡片内都有**服务商选择器**（`tools.webProvider` / `tools.ttsProvider`，当前内置 DeepSeek，后续每新增一个提供商即可在同一位置切换）以及自己的开关与参数：结果条数、读取结果正文、`stella`（海星女声）/ `tide`（暗潮男声）音色。文案精简，独立计费、默认按需触发。
- **模型参数按服务商/模型默认**：在线请求不再发送固定 `max_tokens`（旧的全局 1024 会耗尽推理模型的输出预算导致只有推理没有正文），交由服务商按当前模型使用默认最大输出。`/v1/models` 若返回 `context_length` / `context_window` / `max_input_tokens` 与 `max_completion_tokens` / `max_output_tokens` 等元数据会保存进 `provider.online.modelLimits` 并据此裁剪聊天上下文；未返回时用保守预算并继续依赖服务商默认。本地 Qwen3.5 模型在目录中内置固定参数（**32K 上下文 / 4096 输出**，视觉模型同样适用），不再借用在线设置的 `maxTokens`；开启联网时历史预算收紧到上下文窗口的 5/16，整轮工具结果总长也按上下文窗口截断（本地约 12.1K 字符），避免本地模型因工具输出撑爆上下文（如 `request exceeds available context size`）。失败的 AI 消息会保留错误气泡并持久化到会话文件，重新打开聊天仍能看到；后续请求不会把失败轮次发给模型。
- **当前时间上下文**：每次聊天请求都会在 system prompt 注入服务端本机当前的日期、星期、具体时间与时区（不写入用户消息或会话历史），模型能正确处理“今天、现在、刚才”等相对时间问题。
- **获取 Key 与精简操作区**：模型服务与工具服务的 API Key 标签后有「获取 Key」链接，点击通过 `open_external` 打开对应服务商控制台（DeepSeek、OpenAI、Kimi、智谱、OpenCode 等）。模型服务 Key 操作区移除状态图标与“已加密保存 · 不可查看”小字，按钮精简为「保存」「清除」（无图标）。
- **聊天联网（原生 tool calling）**：快捷聊天输入框图片旁新增联网搜索图标（仅图标，点击高亮；图片与联网按钮悬浮/聚焦时显示说明 tips）。开启后模型通过原生 `tools` / `function calling` 自主调用 `web_search` 与 `web_fetch`，可多轮检索并在回答中引用来源；不再在发送前同步预检索，发送不再卡顿，用户消息与持久化历史保持干净。后端通过事件实时上报检索词与抓取 URL，Inline AI Status 随之切换阶段。
- **全局朗读**：DeepSeek TTS 现在是全窗口统一的朗读后端：快捷聊天回答、快捷翻译结果、划词结果面板与工具栏朗读均优先使用 TTS，失败自动回退系统语音。TTS 音频通过 `blob:` URL 播放并在停止/结束时释放；网页 CSP 通过 `media-src 'self' blob: data:` 放行。播放期间所有朗读图标切换为四段动态均衡器波形（每段错峰伸缩），不再是整颗图标缩放；停止后恢复扬声器图标。聊天输入框图片/联网按钮的悬浮提示精简为「添加图片」「联网搜索」。
- Inline AI Status 的流光直接绘制在 `data-slot="ai-status-shimmer"` 内层文本上（`background-clip: text` + CSS `background-position` 动画），首次「正在思考」与后续状态同一层生效；划词/截图 AI 面板的朗读点击后立即切换到均衡器波形，不必等待 TTS 合成或系统语音列表加载。语音合成音色按 DeepSeek 官方 API 文档保留 `stella` / `tide` 两项（网页版的 `mira` / `echo` 暂不在工具 API `voice_id` 枚举中），音色按钮圆角跟随 Taste 主题而非固定值。
- **反馈五**：Inline AI Status 流光改用主题强调色（`var(--lx-accent)`）、更宽高光带与轻微 drop-shadow，扫光更明显且随主题切换；历史对话每项在删除图标左侧新增编辑图标，可原地重命名（Enter 保存、Esc 取消、空名拒绝），后端 `chat_rename_session` 持久化自定义标题；本地模型联网增加 `--jinja` 显式参数与更强的系统工具说明（明确拥有 `web_search`/`web_fetch`、不得声称无法联网），真实 Qwen3.5-2B 冒烟已触发原生 `web_search` 且不再出现上下文溢出。本地模型当前内置 **16384 上下文 tokens / 2048 最大输出 tokens**。
- **反馈六**：本地内置上下文与最大输出翻倍为 **32768 / 4096**（含视觉模型）；时间上下文改为中英文本地化并在**本地模型最新用户消息前**再注入一条短时间提示（`[当前系统时间：2026年12月20日 星期日 …]`），解决小模型忽略 system prompt 里的时间而答错年份的问题。对话地图整条轨道都可点击：点击任意位置按纵向比例跳到最近的消息刻度（纸飞机仍可拖动滚动跟随），快速跳转无需精确点中小刻度。Inline AI Status 去掉 `drop-shadow` 背景光晕、收窄高光带（38%–62%）、背景 250% / 1.6s，仅保留主题色文字流光。
- **反馈七（工具服务免费化）**：工具服务新增免费/免费额度服务商并可在「联网搜索」「语音合成」能力卡片内切换：**SearXNG**（免费、无需 Key，默认公共实例 `https://searxng.world`，可在设置中改公共/自建实例，需允许 `format=json`）、**Wikipedia**（免费、无需 Key，官方 MediaWiki API，按查询自动选择中文/英文）、**Tavily**（免费额度，每月 1,000 API credits，无需信用卡，需要 API Key）、**Google 翻译 TTS**（免费、无需 Key，5 种语言、长文本自动分段）、**VoiceRSS**（免费额度，每天 350 次请求，需要 API Key）；DeepSeek 仍保留为付费默认。Tavily / VoiceRSS 的 Key 同样经 Windows DPAPI 加密保存（`secrets.json`，公开设置仅 `apiKeySet`）；**Key 输入区直接放在对应能力卡片中所选服务商下方**（无需 Key 的免费服务商不显示，DeepSeek 在联网/语音选择它时同样就地显示，取消顶部独立凭证卡片）。网络客户端兼容 `HTTP(S)_PROXY` / `NO_PROXY`（本地 mock 与自建实例直连）；Wikipedia 使用可识别的 `Lexora/0.4.4` User-Agent 避免被 429。设置 schema 升至 **23**。对话地图修复「点击顶部不跳转」：整条 track、纸飞机、轨道线及地图顶部/底部留白均可点击，按点击纵向位置选最近刻度并平滑跳转（真实鼠标 E2E 验证）。
- **图片对话**：输入区「图片」按钮、粘贴或拖放可添加最多 4 张 PNG / JPEG / WebP（自动缩放压缩为 JPEG），支持仅图片发送；用户气泡显示图片缩略图，图片随会话保存；在线以 `image_url` 内容发送，本地多模态模型自动加载视觉投影器（mmproj）。
- 界面精简：顶栏 Pin 固定为第一个按钮；移除空态文字说明与推荐问题、底部快捷键提示文本，以及划词/结果「发送到聊天」和聊天「引用划词」功能。
- 输入区为跟随 Rare UI 视觉的受控输入框（自适应高度、聚焦描边、发送/停止按钮弹性动效、本地化的发送/停止无障碍标签），以支持图片选择、粘贴、拖放与仅图片发送。
- 设置 → 快捷聊天：启用开关与系统提示词编辑器（默认提示词可恢复，回答语言自动跟随界面语言）。

### 截图、标注与 AI 图片技能

- 默认快捷键 **Win+Shift+X** 启动区域截图；多显示器各自显示冻结截图叠加层，支持拖动框选、移动选区、8 个锚点缩放与放大镜取色。
- 截图工具栏默认开启：`Pin / 形状 / 箭头 / 画笔 / 文本 / 马赛克 / OCR / 翻译 / 解释 / 长截图`；序号工具默认关闭，可在「设置 → 划词行为 → 工具栏技能」启用或排序。长截图自 0.4.3 起默认开启，旧默认配置自动迁移。
- 标注：矩形 / 圆形 / 直线、箭头、画笔、文本、序号、马赛克；预设色 + HSV 自定义色 + 吸色器；支持选中、移动、缩放、旋转、删除、撤回/重做，并合成进导出图片。
- 点击 OCR、翻译、解释或自定义图片技能后，AI 结果面板在**框选区域的中心**打开并随内容增长保持居中；图片切换在已捕获的截图上复用 OCR 缓存，不重复截屏。跨屏选区禁用标注与长截图，但支持复制、Pin 与图片 AI 技能。
- 截图流支持目标语言重选、重试、追问、剪贴板图片提示与「图片已复制到剪贴板」反馈；系统截图/录屏可正常拍到 Lexora 截图界面。

### 钉在桌面与长截图

- **Pin**：把选区或带标注的图片钉成无边框置顶窗口；支持拖动、缩放、复制、删除（两步确认）、双击/`Esc` 关闭；编辑模式下可继续标注、运行 AI 技能并导出图片。超长图保持可读宽度并在窗口内滚动。
- **长截图**：基于 `screenshot-stitch` 的多帧验证拼接，支持手动滚动与自动滚动采集、竖向/横向拼接、固定页眉页脚与侧栏检测、变化像素比例去重，避免重复滚动导致的错拼。
- 剪贴板与 Pin 使用验证后的完整成图；预览实时显示并保持宽高比，最小宽度 240 CSS px，极长图可滚动预览；预览与导出使用无损 PNG，`library_verified` 命中时直接复用已验证结果加快完成。
- 长截图完成后自动复制并钉图，取消则恢复选区、工具条与冻结截图。具体的已知限制见 [ROADMAP](ROADMAP.md) 与 [CHANGELOG](CHANGELOG.md)。

### 外观、主题与动效

- **主题库**：76 种风格控制圆角、字体、字重、字距、尺度、密度和动效；64 套配色控制 ground / surface / ink / accent 并同步 Rare UI 组件；默认 **Horizon + Signal red, white**。品牌 Logo 固定朱红色，不随主题着色。
- 全窗口同步覆盖设置、Picker 主窗口/工具栏、快捷翻译、截图叠加层与工具条、Palette、Pin、长截图预览和控制栏。
- **界面动画开关**（设置 → 应用与启动 → 界面动画，默认开启）：关闭时彻底停用 CSS 动画、过渡与平滑滚动，并同步到所有已打开窗口。
- 开启时的动效包括：页面/卡片错落入场、主题库弹性弹窗与卡片悬浮、导航活跃 pill 弹簧滑动、Switch 滑块左右移动 + 挤压回弹、Toast 弹入、下拉/菜单弹出、Streaming Markdown 增量淡入与光标、Picker/Quick 窗口自适应高度平滑过渡、技能快切 Q 弹入口与放射绽放等。`prefers-reduced-motion` 仅在未显式开启动画时生效。

### 界面语言与便携性

- 界面语言：跟随系统 / 简体中文 / English；首次启动按 Windows 区域与时区判断，切换立即生效无需重启。快捷翻译、Picker、截图、Pin、长截图、设置与提示文案均已覆盖；极少数 Rust 后端诊断文案仍为中文。
- **单个便携 exe**：当前版本约 13 MB，免安装、无依赖安装器；启动后静默驻留系统托盘、单实例运行，可选开机自启；可在设置里退出程序。
- 数据默认保存在程序旁的 `data/` 目录（受限目录会自动回退到应用数据目录）；引擎、模型、日志、设置、聊天会话、截图历史和加密后的 `secrets.json` 都在本地。设置 schema 当前为 **24**（`modelLimits` 模型元数据、`tools.webProvider` / `tools.ttsProvider` 能力级服务商选择、持久化的失败消息错误字段、免费搜索/TTS 服务商与 Tavily/VoiceRSS 加密 Key 标记、`record` 录屏配置），旧版本配置会自动规范化迁移并保留自定义技能；旧 `settings.json` 中的明文 Key 在启动时迁移进 DPAPI 密钥库并从设置文件清除。

### 自动更新与发布渠道

- 设置 → 关于 → 版本更新支持 **正式版**（默认）与 **预览版** 两个渠道：
  - **正式版**：只接受非预发布、非草稿的稳定 Release；不会检查到预览版。
  - **预览版**：同时考虑正式版与预览版 Release，按 SemVer 选择最高可用版本；同核心版本下正式版高于其 `-rcN`，`rc10 > rc2 > rc1` 数字计数，草稿始终忽略。
- 版本号规则：正式版为 `vX.Y.Z`；预览版为 `vX.Y.Z-rcN`（`N` 从 1 递增，基础版本等于当前正式版版本），CI 会为预览版嵌入 `-rcN` 版本并发布为 GitHub **prerelease**，不占用 Latest。
- 启动后自动检查并按每 6 小时复查，也支持手动检查；发现更新时弹出原生 Windows 通知，关于页可查看 Markdown 更新说明，并下载替换当前 exe 后重启，`data/` 不受影响。

## 快速开始

1. 打开 [Releases](https://github.com/monk233/lexora/releases) 下载 `Lexora-<version>-win-x64.exe`，放到任意可写目录后双击运行（首次静默启动，不弹窗口）。
2. 右键托盘图标或双击托盘图标选择「显示设置」；关闭设置窗口后继续驻留托盘，要完全退出请使用设置页「退出程序」或托盘菜单「退出 Lexora」。托盘右键菜单已更新为显示设置、启用划词、快速翻译、快捷聊天、快捷录屏、退出 Lexora，并跟随界面语言；不再提供手动启停本地模型选项（本地模型按需自动加载/卸载）。
3. 打开 **设置 → 应用 → 模型服务**：
   - **在线 API**：选择服务商预设 → 填入 API Key → 点「拉取模型」选择模型（或手填）→「测试连接」。
   - **本地模型**：选择「本地模型」→ 下载/导入 GGUF 模型 → 手动选择 Qwen3.5 模型 → 点「启动」。引擎和模型都安装在本地，可断网使用。
4. 选中任意文字即可见到浮动工具栏；也可使用默认快捷键：
   - `Alt+X`：呼出快捷翻译面板
   - `Alt+Space`：呼出快捷聊天小窗
   - `Win+Shift+X`：区域截图（可拖动框选，再点 OCR / 翻译 / 解释 / 长截图等）
   - 快捷键、工具栏技能、提示词、主题、界面动画与更新渠道都可以在设置中调整。

> Windows 11 默认把新托盘图标放入「^」溢出区，可将其拖到任务栏常驻。需要 WebView2 Runtime（Windows 11 通常已内置，Windows 10 可安装 Microsoft Edge WebView2 Runtime）。

## 从源码构建与测试

环境要求：Windows 10/11、**Node.js 20+**（CI 使用 Node 22）、**Rust 1.85+**、Visual Studio C++ 构建工具以及 WebView2 Runtime。

```powershell
# 1. 安装前端依赖
npm ci

# 2. 构建（会先组装 React 前端，再编译 Tauri release）
npm run build
# 产物：src-tauri/target/release/lexora.exe

# 3. 生成发布用便携单文件
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-portable.ps1 -SkipBuild
# 产物：dist/Lexora-<version>-win-x64.exe
```

开发与校验脚本：

```powershell
npx tauri dev                 # 开发模式
npm run dev:web               # 仅 Vite 前端开发服务
npm run build:web             # 仅组装前端到 frontend/dist
npm run typecheck:web         # TypeScript 类型检查
npm run test:web              # Vitest 前端测试
cd src-tauri; cargo test      # Rust 后端测试
```

> 单独运行 `cargo test` 或 `cargo check` 前，请先执行一次 `npm run build:web`，让 Tauri 编译时能读取嵌入的 `frontend/dist`。

`frontend/dist` 已由 React 前端多页面入口生成，并被嵌入可执行文件；仓库不再使用旧版无构建的原生 `web/` 前端。

真实 Tauri/WebView2 端到端测试（隔离数据目录、真实 IPC 与 CDP 驱动，覆盖设置、快捷翻译、Pin、Picker、截图与长截图）：

```powershell
npm run build:e2e
node tests/r2/settings-e2e.mjs
node tests/r2/quicktranslate-e2e.mjs
node tests/r2/pin-e2e.mjs
node tests/r2/picker-e2e.mjs
node tests/r2/capture-e2e.mjs
node tests/r2/longshot-e2e.mjs
```

## 项目结构

```text
frontend/
  src/
    windows/        React 窗口入口（settings、quicktranslate、picker、capture、pin、longshot…）
    components/     设置面板、Picker、快捷翻译、标注、Taste 主题库等组件
    hooks/          设置表单、翻译流、Picker/截图/预览控制器与状态
    lib/            模型/技能/提示词、i18n、主题与动效偏好、OpenAI 兼容桥接
    styles/         Taste 2.6、主题变量、各窗口样式与动效层
  *.html            Vite 多页面入口
src-tauri/
  src/             Rust 后端：取词、截图/WGC/OCR、Pin、长截图、llama.cpp、Tauri 命令、设置与更新器
  tauri.conf.json  Tauri v2 配置
tests/r2/          WebView2 CDP 真实端到端测试
tests/mock-openai-server.js  本地 OpenAI 兼容 mock 服务
scripts/           前端组装、便携构建、图标/引擎下载、发布说明脚本
docs/              架构、契约、构建与使用文档；docs/images 为 README 截图
.github/workflows/ CI（仅 tag 或手动触发）与 Release 工作流
```

核心技术栈：**Tauri v2 / Rust**（`rdev`、Windows UI Automation、`xcap` WGC、`native-ocr`、`screenshot-stitch`、`llama.cpp`、`whatlang`、`reqwest` 等）+ **React 18 / TypeScript / Vite / Tailwind CSS / Rare UI / Lucide**。

## 设置与数据

- 设置文件：`<数据目录>/settings.json`，schema 版本 **24**；启动和每次保存时自动规范化、截断并迁移旧字段，字段非法时回退默认值。API Key 不写入设置文件，而是经 Windows DPAPI 加密后存入 `<数据目录>/secrets.json`，渲染进程与命令返回值只看到 `apiKeySet`。`provider.online.modelLimits` 保存 `/models` 返回的模型上下文窗口与最大输出上限；`tools.webProvider` / `tools.ttsProvider` 保存每项能力当前选用的服务商。旧版本迁移会把仍为旧默认值的快捷翻译 `Alt+Space` 改为 `Alt+X`，避免与新的聊天快捷键冲突；已自定义的快捷键保持不变。
- 关键开关：`app.animations`（界面动画，默认 `true`）、`app.updateChannel`（`stable` 默认 / `preview`）、`app.language`（`system` / `zh` / `en`）、`picker.panelMode`（`auto` 默认；兼容旧 `scroll` 手动模式）。
- 本地推理：`provider.local.device`（`cpu` 默认 / `gpu` Vulkan）、`provider.local.lowResource`（默认 `true`，启动不预加载、首次请求按需唤醒）、`provider.local.idleTimeoutMinutes`（`0` 不自动卸载，或 `1/5/10/30/60`，默认 `5`）。
- 快捷聊天：`chat.enabled`（默认 `true`）、`chat.hotkey`（默认 `Alt+Space`）、`chat.systemPrompt`（可选系统提示词覆盖，空使用内置默认）、`chat.pinned`（默认 `true`，钉在桌面置顶）。
- 在线服务档案：`provider.onlineProfiles`（schema 17 引入）按服务商保存已配置的 `baseUrl` / `modelsBaseUrl` / `apiKey` / `model` 等，未配置完整的档案会被清理；设置页切换预设或聊天窗模型下拉切换时自动归档与恢复。`chat.instructions`（schema 18）保存预设与自定义快捷指令；`provider.online.models` 及档案内 `models`（schema 19）持久化上次成功拉取的模型 ID 列表（去重、最多 300 项）。
- 截图技能：`picker.captureSkills` 按工具栏顺序保存启用项；当前默认包含 `longshot`，不包含 `number`。图片类自定义技能与文字类自定义技能分别在截图工具栏和文字工具栏启用。
- 更新渠道解析在 Rust 后端完成，手动检查、安装更新和后台自动检查都读取同一份持久化设置；切换渠道会清除旧检查结果并忽略过期后台事件。
- 文档索引：构建与发布流程见 [docs/building.md](docs/building.md)，架构见 [docs/architecture.md](docs/architecture.md)，行为契约见 [docs/contracts.md](docs/contracts.md)，用户使用指南见 [docs/user-guide.md](docs/user-guide.md)。

## 参与贡献

欢迎提交 Issue 和 Pull Request！开始前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [SECURITY.md](SECURITY.md)（安全问题请勿公开披露可利用细节）。

- 提交前优先运行与改动相关的类型检查、前端测试或 Rust 测试；涉及前端窗口/真实 IPC 的改动请补充或运行对应的 `tests/r2/*-e2e.mjs`。
- 代码风格：Rust 按 `cargo fmt` 与项目既有模块风格；TypeScript/React 保持类型明确、无未处理 Promise 错误；界面文案同时更新 `frontend/src/lib/i18n/messages.ts` 中英文。
- 提交信息遵循 Conventional Commits（`feat:` / `fix:` / `docs:` / `chore:` 等）；发布说明由 [CHANGELOG.md](CHANGELOG.md) 与提交历史生成。

## 致谢

特别感谢 **Taste Skill（`design-taste-frontend` 2.6）**：其设计方法、76 种风格与 64 套配色目录、工具界面规范、动效基准及随附字体，是 Lexora Rare UI 重设计与 Taste 2.6 主题系统的基础。

同时感谢这些开源项目与社区：**Tauri**、**React**、**Vite**、**Tailwind CSS**、**Rare UI**、**Lucide**、**llama.cpp**、**Qwen3.5**、**rdev**、**whatlang**、**xcap**、**screenshot-stitch**、**native-ocr**，以及所有为 Lexora 贡献代码、测试与建议的开发者。

## License

[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) © Lexora contributors（SPDX：`LicenseRef-MITNC-1.0`）。本项目采用 MIT 风格许可，但明确排除 Anthropic, PBC 及其关联方/Claude 等排除对象，属于 source-available（非 OSI 开源）；第三方依赖、字体及组件继续保留各自原许可证（见各依赖/组件内 LICENSE 与 `frontend/src/assets/brands/SOURCES.md`）。
