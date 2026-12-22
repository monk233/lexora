# Lexora 路线图

本文档列出计划中的方向，不是承诺时间表。优先级会随反馈与真实使用情况调整，已发布内容以 [CHANGELOG](CHANGELOG.md) 为准。

当前版本：**0.4.5**（2026-12-21）。

## 规划总览

| 编号 | 方向 | 状态 | 依赖 |
| --- | --- | --- | --- |
| R1 | 多语言支持、时区自动识别与本地语言输出 | 已实现（`feature/r1-localization`，[实施计划](docs/superpowers/plans/2026-10-29-r1-localization.md)） | — |
| R2 | 使用 Rare UI 重新设计工具面板 | 已完成：React + Rare UI/shadcn/ui 渐进替换，全部 8 个窗口切流，旧 `web/` 已删除（[规格](docs/superpowers/specs/2026-12-19-r2-react-redesign-design.md) · [P0 计划](docs/superpowers/plans/2026-12-19-r2-p0-foundation.md) · [P1 计划](docs/superpowers/plans/2026-12-19-r2-p1-quicktranslate.md) · [P2 计划](docs/superpowers/plans/2026-12-19-r2-p2-pin.md) · [P4 计划](docs/superpowers/plans/2026-12-19-r2-p4-settings.md) · [P6 计划](docs/superpowers/plans/2026-12-19-r2-p6-longshot.md)） | 已选 Vite + React + Rare UI + shadcn/ui |
| R3 | 历史记录 | 计划中（0.4.2 快捷翻译自带的历史不覆盖本项） | R1（多语言文案）可并行 |
| R4 | 快速聊天（快捷键呼出） | 已完成（2026-12-20）：小窗/Rare UI 风格、Pin 置顶、多会话历史、聊天内模型下拉（仅已配置服务 + 本地，官标图标）、图片对话、左右式气泡与 Logo 头像、预设/自定义快捷指令、系统提示词设置；按用户反馈移除 Gemini 预设、空态说明/推荐项与划词发送/引用；R3 全量任务历史仍为独立事项 | R1、R3（聊天会话列表已内置） |
| R5 | 网页翻译（浏览器扩展） | 计划中 | R1、本地 HTTP 服务 |

建议顺序：R1 → R3 → R4；R2、R5 涉及架构调整（前端构建链、本地服务与浏览器扩展），分别单独评估后再排期。

---

## R1 多语言支持与本地语言输出

### 目标

界面与 AI 输出都跟随用户本地语言，而不是固定简体中文。

### 已实现范围（`feature/r1-localization`）

- **界面语言**：`zh` / `en` 两套语言包（`web/shared/messages.zh.js` / `messages.en.js`），设置 → 应用与启动 → 界面语言（跟随系统 / 简体中文 / English），切换立即生效、无需重启；settings schema 11（在 0.4.2 的 10 之上）新增 `app.language`（`system|zh|en`）。
- **快捷翻译界面本地化（合并 0.4.2 后补齐）**：快捷翻译面板（`quicktranslate`）与设置页「快捷翻译」卡片文案已纳入语言包，随界面语言即时切换、无需重启，所有 web 窗口文案至此全部跟随界面语言。`quick_ready` 返回生效语言 `locale`；设置页切换语言时 Rust 向 quick 窗口推送 Tauri 事件 `quick-locale`（payload `{locale:"zh"|"en"}`，窗口隐藏时也送达），面板收到后重渲染。面板首帧先按 `<html lang>` / `navigator.language` 猜测，后端语言到达后覆盖；源/目标语言名（含源语言下拉额外 28 种语言）也来自语言包（`language.<code>` key）。
- **自动识别**：`src-tauri/src/locale.rs` 先读 Windows 区域（`GetUserDefaultLocaleName`），区域不支持时按系统时区键推断，最后回退英文；`zh-Hant` / `zh-TW` 暂映射到简体中文。
- **AI 输出语言**：解释、总结、图片解释、追问回答与解释模式的词条释义使用本地语言；默认提示词用 `{answer}` 占位符（`PROMPT_VERSION` 12），自定义提示词无占位符时追加 `Answer language: <name>.`。
- **与原计划的差异**：`auto` 翻译目标保持「中文→英文、其他→中文」的互补规则，不随界面语言变化（避免英文界面把英文原文译成英文）；提示词模板保留英文、未按语言各出一套默认值；日期/数字格式化沿用现状；界面首批不含繁体与日语。
- **已知限制**：仅 Rust 侧诊断/错误提示（本地引擎状态、下载错误、硬件推荐理由等后端错误/状态文案）尚未本地化，英文界面会原样显示中文；所有 web 窗口的界面文案（含快捷翻译面板与设置页「快捷翻译」卡片）与 AI 回答语言已完整本地化，后续迭代补齐后端文案。

### 范围

- **界面多语言（i18n）**：抽取所有可见文案为语言资源，首批提供简体中文与英文，后续按需求扩展；日期、数字与快捷键名称按区域格式化。
- **本地语言自动识别**：首次启动时按 Windows 区域设置与时区推断语言（`GetUserDefaultLocaleName`、`Intl.DateTimeFormat().resolvedOptions().locale`、时区 → 语言映射），设置页提供手动覆盖，并记住用户选择。
- **AI 输出语言**：目标语言为「自动识别」时保持语言互补（中文源→英文、其他→中文），不随界面语言变化；解释、总结、词条释义等原本固定简体中文的说明语言改为本地语言；默认提示词用 `{answer}` 占位符控制回答语言，`{target}` / `{language}` 占位符语义不变。
- **提示词默认值**：每个语言提供一套默认提示词，用户自定义值优先；迁移时保留历史自定义提示词。

### 涉及模块

`web/index.html`、`web/settings.js`、`web/quicktranslate.html|js`、`web/shared/constants.js`、`src-tauri/src/settings.rs`（新增 `app.language` 字段与迁移）、`src-tauri/src/engine/prompts.rs`（默认提示词按语言选择）、`src-tauri/src/engine/hardware.rs` 等原含硬编码中文文案的模块、文档。

### 验收

- 切换语言后设置页、工具栏、面板、截图与钉图窗口文案全部更新，无残留硬编码中文。
- 首次启动按系统区域选择语言；手动选择后跨重启保持。
- 英文环境下解释/总结输出英文，词条释义使用英文，翻译目标「自动识别」解析到英文。
- 历史自定义提示词升级后不丢失。

### 风险与未决

- 文案量与布局：英文文案更长，工具栏与面板需要重新校验溢出与截断。
- 时区与语言不是一一对应（如 `Asia/Shanghai` 可能对应简体或繁体中文），需要保守的映射表与手动覆盖。

---

## R2 使用 Rare UI 重新设计工具面板

### 目标

统一当前分散在 `web/` 下的手写 CSS/JS 界面，建立一致的设计系统与组件层，重做划词工具栏、结果面板、截图 overlay、设置页与钉图窗口的视觉与交互。

### 范围

- 采用 [Rare UI](https://www.npmjs.com/package/@rare-ui/core)（React 设计系统，含组件与设计 token；亦提供 [shadcn registry](https://github.com/swamimalode07/rare-ui) 源码复制方式）。
- 建立主题 token：颜色、字号、间距、圆角、阴影、动效时长；深色/浅色与系统主题跟随。
- 重做：划词工具栏（紧凑/展开）、结果面板（标题、语言切换、流式内容、追问、朗读/复制/重试/停止）、截图工具条与标注面板、设置页、钉图窗口。
- 保持现有行为契约不变：非激活浮层、窗口尺寸自适应、快捷键、透明窗口、无 CDN、离线可用。

### 技术前置（需先评估）

当前前端是**无构建步骤的静态 JS/CSS**，直接放进 Tauri 资源。引入 Rare UI（React）需要先选择其一：

1. **引入构建链**：Vite + React + Tailwind（或 CSS-in-JS），构建产物输出到 `web/`，Tauri `frontendDist` 不变。需要评估打包体积、启动时间与 WebView2 兼容性。
2. **只取设计 token 与源码**：通过 shadcn registry 复制组件源码，转成静态 HTML/CSS/JS，避免 React 运行时。工作量更大但保持零构建。

### 验收

- 所有窗口统一使用同一套 token 与组件，深浅色主题一致，150% DPI 下无模糊与错位。
- 工具栏与面板交互不回退（拖拽排序、调整大小、钉住、追问、快捷键）。
- 打包体积与冷启动时间在设定预算内（待定，建议单文件 exe 增幅 ≤ 2 MB）。

### 风险

- React 运行时与打包体积增加，可能影响 Tauri 单文件便携版体积与内存。
- 迁移周期长，需按窗口分批替换并保持功能可用；透明窗口与置顶行为在自定义组件下需要重新验证。

---

## R3 历史记录

### 目标

保存划词翻译与 AI 任务的结果，支持检索、收藏、复用与清理，默认全部本地存储。

> **与 0.4.2 快捷翻译历史的关系**：0.4.2 的快捷翻译面板自带最近 500 条快捷翻译历史（见 [quick-translate.md](docs/quick-translate.md)），只覆盖快捷翻译的最近记录，不含本项要求的完整任务记录、检索分页、收藏、导出与容量/保留策略，因此不视为 R3 已交付，R3 仍为计划中。

### 范围

- 记录内容：原文、动作（翻译/解释/总结/润色/自定义）、结果、目标语言、时间、来源应用（可选匿名）、模型与 provider 摘要。
- 存储：优先 SQLite（`rusqlite`，单文件 `data/history.db`），或 JSON + 内存索引（数据量小时更简单）；需要索引、分页与全文搜索。
- 容量与保留：默认上限条数与保留天数可配，超限自动清理；支持手动删除单条、清空全部、导出 Markdown/JSON。
- 隐私：历史不上传、不写日志正文；可选「不在历史中记录」的应用黑名单（复用现有划词黑名单）。
- 入口：设置页「历史记录」或独立窗口；支持从历史重新打开结果面板、继续追问、重新翻译。

### 涉及模块

新增 Rust 存储层与 Tauri 命令（`history_list` / `history_delete` / `history_clear` / `history_export`），`AppState` 注入；设置 schema 增加历史开关与保留策略；前端新增历史列表与详情视图；`docs/contracts.md` 增加命令契约。

### 验收

- 每次 AI 任务完成后写入一条记录，失败/取消按策略记录或不记录。
- 重启应用后历史保留；搜索、分页、删除、清空、导出可用。
- 关闭历史或触发上限后不写入/自动清理，数据库文件大小受控。
- 敏感应用黑名单生效，不记录原文。

### 风险与未决

- SQLite 会增加二进制体积与跨版本迁移成本；需确定 schema 版本策略。
- 历史含用户原文，默认保留期与加密需求需要在安全文档中明确（本地明文 vs DPAPI 加密）。

---

## R4 快速聊天（快捷键呼出）

### 已实现（2026-12-20）

- `chat` 小窗：无边框浮窗，可拖动，`Esc` 或关闭按钮隐藏，再次呼出保留会话；**Pin 置顶**固定为顶栏第一个按钮（默认钉住，可在「设置」持久化；取消钉住后失焦自动隐藏）。所有颜色、字体、圆角跟随用户所选 Taste 主题。
- **聊天内模型下拉**：点击标题栏模型指示在窗内展开下拉，仅列出本地模型与已配置完成的在线服务；在线服务使用官方品牌图标（DeepSeek、OpenAI/ChatGPT、Moonshot、智谱、Ollama、LM Studio、OpenCode），自定义接口使用通用图标。显示当前模型名与勾选，直接切换不跳设置；下拉底部「配置模型服务…」才显式进入设置。`provider.onlineProfiles` 只保留已配置服务，切换时自动归档/恢复。
- 对话气泡与输入框采用 **Rare UI** Chat 风格：受控输入框（自适应高度、聚焦描边、发送/停止按钮弹性动效、本地化无障碍标签）、`LoadingIndicator` 思考动画、悬浮复制/朗读图标动作；**左右式气泡**：AI 靠左、用户靠右，Lexora 头像使用应用 Logo。空态只保留 Logo 与标题，已移除底部快捷键提示；消息区隐藏原生滚动条，使用参考 Rare UI **Rail TOC** 的对话地图（纸飞机沿轨道弹簧滑行、主题色刻度与已读进度、悬浮预览、点击跳转），上滚时保留回到底部按钮。
- **快捷指令**：`chat.instructions` 保存 5 个预设指令（翻译/润色/总结/解释/代码）和自定义指令；设置界面每行显示指令图标，编辑/开关/删除按钮同一行，提示词默认全部为英文，自定义指令无恢复默认按钮。输入框任意位置可键入 `/` 过滤并选择指令；选中后仅移除 token 并在输入框显示指令图标，不插入提示词正文；**在输入框开头按 Backspace（或正文为空时）可直接删除已选指令**；发送时随消息保存 `instruction` 元数据，由 engine 将提示词应用到模型请求，气泡显示指令标记。占位符为「发消息，或输入 / 使用指令」。设置分组改名「快捷助手 / Assistants」。
- 默认系统提示词改为温暖、自然、像朋友一样的表达，避免机械模板化回答，仍要求回答语言跟随界面语言。
- **回答操作与动效**：每条 AI 消息下方增加重新生成与在新对话中分支按钮；状态行使用 Rare UI 官方 `ai-status`（Inline AI Status）组件并随后端实时事件在思考/联网调研/分析资料/撰写回答/完成/失败之间切换，每种状态有对应动效图标，活动状态带扫光文字；流式回答使用 `streaming-response`（Streaming Response）组件；聊天窗去除外层透明留白与边框。服务商预设下拉带官方 Logo，模型下拉支持搜索，拉取结果持久化到 `provider.online.models`（schema 19）。
- **图片对话**：输入区「图片」按钮、剪贴板粘贴和拖放支持最多 4 张 PNG/JPEG/WebP，前端缩放到最长边 1280 并重编码 JPEG；支持仅图片发送、附件预览/移除与消息内缩略图显示；图片随会话持久化，在线以 `image_url` 发送，本地多模态自动使用 Vision 角色加载 mmproj，纯图片回合自动补充提示词。
- 全局快捷键：快速聊天默认 **`Alt+Space`**，快捷翻译默认 **`Alt+X`**，可在「设置 → 快捷键」中录制与恢复默认；独立热键线程支持运行时重注册，失败保持原快捷键并返回冲突提示；设置 `chat.enabled=false` 时注销热键并隐藏窗口。schema 16 迁移会把旧默认 `Alt+Space` 的快捷翻译改为 `Alt+X`，避免冲突，已自定义组合保持不变。
- 模型服务支持：**DeepSeek**、**ChatGPT（OpenAI）** 及其他预设/自定义接口均可配置；**移除 Gemini 预设**（旧配置自动迁移为自定义接口并清理默认 Gemini 地址，若本地已选模型则回退到本地模式）；本地使用已配置的 Qwen3.5（CPU 或 GPU/Vulkan，按性能模式与闲置卸载策略管理）。
- 多轮聊天：流式 Markdown（复用 `StreamingMarkdown` 增量渲染）、发送/停止、复制回答、朗读（DeepSeek TTS 优先，失败回退系统语音）、新对话；模型上下文按最近 20 条、8000 字符上限裁剪（图片不计入文本预算、最多保留最新 4 张），持久化保留最近 200 条 / 800 万字符、最多 24 张图片。
- **多会话历史**：聊天窗顶栏新增对话历史抽屉，可一键切换、自动按首条提问命名、显示时间/消息数/预览、删除单条、新建对话；会话持久化到 `<data>/chat-sessions.json`，旧 `<data>/chat-session.json` 单会话首次启动自动导入并清理。
- **按反馈移除**：结果面板「发送到聊天」按钮、聊天窗「引用划词」按钮与引用上下文链路均已删除，恢复简洁输入区与结果面板。
- 设置页新增「快速聊天」分区：启用开关、系统提示词编辑器（带内置默认提示词展示、保存防抖与恢复默认），`promptDefaults.chatSystem` 暴露默认值；快捷键仍在「快捷键」分区。
- **工具服务 / Tools**：独立设置分类使用标准单列 `PanelCard`：DeepSeek 凭证卡片 + 「联网搜索」「语音合成」两张能力卡片；每张能力卡片内提供「服务商」选择器（`tools.webProvider` / `tools.ttsProvider`，当前内置 DeepSeek，后续 provider 可直接接入），参数紧凑且文案精简。DeepSeek 工具 Key 独立、只写，移除「复用 DeepSeek 模型 Key」按钮与回退。支持结果条数、读取前两条正文、TTS 开关与 `stella`/`tide` 音色，独立计费、默认不触发。聊天输入框图片/联网按钮仅图标并带简洁悬浮 tips；OpenCode 图标换为官方品牌样式并全局统一 ProviderIcon 尺寸。
- **API Key 加密**：模型与工具 Key 经 Windows DPAPI 加密存入 `secrets.json`；设置与渲染进程只看到 `apiKeySet`，保存后不可查看，仅可替换或清除；旧明文 Key 启动迁移后从 `settings.json` 清除。
- **原生 tool calling 联网**：移除发送前同步预检索，开启联网图标后由模型通过 `web_search` / `web_fetch` 原生工具自主多轮搜索与抓取并引用来源；工具状态（检索词、抓取 URL）实时推送到 Inline AI Status。
- **全局朗读修复**：TTS 音频统一以 `blob:` URL 播放并释放，CSP 放行 `media-src 'self' blob: data:`；快捷翻译补齐 TTS 接入，聊天/快捷翻译/划词面板与工具栏朗读统一优先 DeepSeek TTS、失败回退系统语音；朗读 icon（`SpeechIcon`）在加载/播放中切换为四段错峰伸缩的均衡器柱，替代整颗图标缩放。
- **模型限额与失败消息**：在线请求省略 `max_tokens` 使用服务商默认最大输出；`/models` 返回的上下文/最大输出元数据保存到 `provider.online.modelLimits` 并按上下文窗口裁剪聊天历史；本地 Qwen3.5 内置固定 **32K 上下文 / 4096 输出**（含视觉）；联网工具回合历史预算收紧到 5/16，并按上下文窗口截断累计工具结果（本地约 12.1K 字符），修复本地模型 `request exceeds available context size`。AI 失败消息带 `error` 持久化，重开聊天仍显示「生成失败」，但不进入模型上下文。
- 首次状态流光只保留单层动画渐变并即时播放；`usePickerSpeech` / `useQuickSpeech` 在点击朗读时立刻进入 speaking 状态，等待 TTS/系统语音期间均衡器动画即时可见。
- 设置 schema 升至 **22**：在 schema 21（加密 `secrets.json`、只写 `apiKeySet`）基础上新增 `provider.online.modelLimits`、`tools.webProvider` / `tools.ttsProvider`、`ChatMessage.error`；中英文界面文案与文档同步。
- **反馈四**：Inline AI Status 渐变与动画改到内层 `[data-slot="ai-status-shimmer"]` 文本 span 上，所有活动状态（含首次思考）统一可见发光；每次聊天请求向 system prompt 注入本机当前日期/星期/时间/时区（不落盘）；模型服务 Key 行移除状态小字与图标、按钮改为纯文字「保存」「清除」；模型服务与工具服务 API Key 标签后新增「获取 Key」外链（按服务商映射官方控制台）；音色按钮去掉固定圆角，跟随 `--taste-radius`；DeepSeek 官方工具 API 只提供 `stella`/`tide` 两个音色（`mira`/`echo` 为网页版灰度音色，不加入工具页）。
- **反馈五**：Inline AI Status 流光改用主题色 `--lx-accent`、加宽高光带并加主题色微光；对话地图 2.0（Rare UI Rail TOC 动效：纸飞机随滚动弹簧滑行、悬浮预览、点击跳转、隐藏原生滚动条）；历史对话支持重命名（`chat_rename_session`、铅笔图标位于删除左侧、原地输入）；本地模型联网显式 `--jinja` 与更强工具指令，真实 Qwen3.5-2B 冒烟确认调用 `web_search`；内置本地模型参数 16384 上下文 / 2048 最大输出。
- **反馈六**：本地模型上下文与最大输出翻倍到 **32768 / 4096**（含视觉）；时间上下文中英文本地化，并为本地模型在最新用户消息前追加短时间提示，修复小模型答错年份；对话地图整条轨道可点击，点击任意位置跳到最近消息刻度；Inline AI Status 去掉 drop-shadow 光晕、收窄高光带，只保留主题色文字流光。
- **反馈七**：工具服务加入免费/免费额度服务商：搜索可选 **SearXNG**（免费无 Key，默认 `searxng.world`，可改公共/自建实例）、**Wikipedia**（免费无 Key，官方 MediaWiki API）、**Tavily**（每月 1,000 免费 credits，需 Key）；TTS 可选 **Google 翻译 TTS**（免费无 Key，5 种语言）、**VoiceRSS**（每天 350 次免费请求，需 Key）；DeepSeek 仍为付费默认，Tavily/VoiceRSS Key 同样 DPAPI 加密，设置 schema **23**。HTTP 客户端兼容 `HTTP(S)_PROXY` / `NO_PROXY`；Wikipedia 使用可识别 UA 避免 429。对话地图修复顶部点击：整条轨道、纸飞机、轨道线及顶部/底部留白均可点击跳转，真实鼠标 E2E 验证。

### 后续可扩展（不属于本次 R4 验收）

- R3 的全量划词/AI 任务历史、收藏、检索分页与导出（聊天会话列表已独立落地，不依赖 R3）
- 会话置顶与跨设备同步（当前不做云同步）

### 目标

不经过划词，按全局快捷键呼出轻量聊天窗口，直接与 AI 多轮对话。

### 范围

- 全局快捷键（默认 `Alt+Space`，可配置，冲突时提示）呼出/隐藏聊天窗口。
- 窗口：无边框、置顶、可拖动、`Esc` 关闭；支持 Markdown 流式渲染、复制、朗读、停止生成。
- 对话：多轮上下文、会话列表（与 R3 历史打通）、清空/新建会话；在线与本地 provider 共用现有配置。
- ~~可把划词结果「发送到聊天」继续讨论；聊天提问可引用最近一次划词内容。~~（2026-12-20 按用户反馈撤回，不再提供）
- Prompt：系统提示词可配置，默认使用本地语言（依赖 R1）。

### 涉及模块

`src-tauri/src/windows.rs`（新窗口与快捷键注册）、`src-tauri/src/capture.rs` 的全局快捷键注册机制复用、`engine.rs` 复用聊天流式接口与建议/取消逻辑、`web/chat.html` + `web/chat.js`（可复用 picker 的 Markdown/流式组件）、`settings.rs` 增加快捷键与会话设置。

### 验收

- 任意应用内按快捷键在 300 ms 内呼出聊天窗口，不抢焦点以外的系统快捷键；再次按下隐藏。
- 多轮对话流式输出，可停止、复制、朗读；本地与在线均可使用。
- 关闭应用后无残留窗口与进程；会话按 R3 策略持久化或明确不持久化。

### 风险与未决

- 本地模型（CPU 版）多轮聊天首 token 延迟与上下文增长后的速度。
- 全局快捷键与现有截图快捷键、系统快捷键冲突的处理策略。
- 聊天窗口与 picker 面板的焦点/隐藏规则需要统一，避免两个浮层互相抢占。

---

## R5 网页翻译（浏览器扩展）

### 目标

在浏览器里识别当前网页并整页翻译，复用 Lexora 已配置的在线或本地模型，保持隐私与离线可用。

### 方案对比

- **推荐：浏览器扩展 + 本机服务**。扩展读取页面文本块，调用 Lexora 在本机回环地址提供的 HTTP API（随机端口 + 会话令牌鉴权），由桌面端完成翻译。可精确控制段落边界、懒加载、双语对照与样式隔离，且能离线复用本地模型。
- 备选：桌面端通过 UI Automation 读取浏览器页面。浏览器 DOM 与 UIA 树几乎不一一对应，动态页面、多标签、Shadow DOM 都会失效，不建议作为主方案。

### 范围

- **浏览器扩展（Manifest V3，Chrome / Edge 优先，后续 Firefox）**：
  - content script 提取可见文本块（段落、标题、列表项、表格单元、代码块排除），按 token 预算分批，`IntersectionObserver` 视口懒翻译，`MutationObserver` 增量翻译 SPA 动态内容。
  - 展示模式：双语对照（原文 + 译文，可切换仅译文）、悬停/点击单段翻译、整页开关、目标语言切换；样式经 Shadow DOM 隔离并适配暗色站点。
  - 站点规则：按域名记住开关与目标语言、站点黑名单、仅在用户点击扩展图标后激活（默认不自动翻译）。
- **桌面端本地 HTTP 服务**：
  - 仅监听 `127.0.0.1`，随机端口，启动时生成本次会话令牌；扩展首次连接需在 Lexora 设置页确认（配对码或一键授权），拒绝其他本机程序的未授权调用。
  - 提供 `GET /health`、`POST /translate`（流式或分块返回）、`GET /languages`；复用现有 `EngineService` 的在线/本地 provider 与提示词路由（句子翻译走翻译提示词）。
  - 并发与限流：单扩展连接、每批段落上限、超时与取消；本地 CPU 模型按顺序处理，避免多请求互相抢资源。
  - 隐私：页面文本只发送到本机；默认不记录 URL 与页面内容（与 R3 历史记录可选打通、默认关闭）；不引入任何云端遥测。
- **设置页**：网页翻译开关、本机服务端口、配对状态、扩展安装指引、站点规则。

### 涉及模块

新增 `browser-extension/`（`manifest.json`、`content/`、`background/`、`popup/`、构建脚本）；Rust 新增本机 HTTP 服务（axum 或 hyper，独立任务与状态）、配对令牌存储于设置；`settings.rs` 增加网页翻译配置与迁移；`web/index.html` 增加设置区块；`docs/contracts.md` 增加服务端 API 契约；`docs/user-guide.md` 增加扩展安装与使用说明。

### 验收

- 新闻、文档、论坛、维基、代码文档 5 类站点整页双语翻译可用，滚动加载不卡顿、无反复翻译抖动。
- 本地模型模式下断网可用；扩展未授权时服务拒绝请求；关闭扩展或停用开关后无任何请求。
- SPA 页面（如 Discourse、GitHub）动态加载的内容可继续翻译；代码块、输入框、`contenteditable` 不被翻译。
- 服务仅回环监听，进程退出后端口释放；令牌不写入日志。

### 风险与未决

- 浏览器扩展发布与商店审核（Chrome Web Store / Edge Add-ons），Firefox 需要额外 manifest 适配。
- 本机 HTTP 服务的安全边界（同机其他程序访问、端口扫描），需要令牌 + 来源校验（`Origin`/扩展 ID）。
- 大页面 token 成本与延迟：需要分页/分批策略与「仅翻译可见区域」默认；本地 CPU 模型整页翻译可能较慢，需明确进度与可取消。
- 页面样式兼容：双语对照可能破坏布局，需要按站点降级或使用浮动翻译层。

---

## 非目标

- 云同步、账号体系与跨设备历史。
- 移动端与 macOS 版本。
- 在翻译请求中引入在线遥测或云端词典。

## 参与

对某一项有想法或想认领，欢迎在 issue 中讨论；新方向会先补充到本文档再实施。


## R5 录屏功能与配置界面（实现中）

- 设置 → 录屏：来源（显示器 / 窗口与浏览器标签页 / 自由框选）、分辨率/帧率/画质/倒计时、系统声音/麦克风/静音、输出目录、FFmpeg 检测/路径覆盖、鼠标跟随自动聚焦（zoompan，subtle/standard/strong）、录屏快捷键（默认 Alt+Shift+R，独立热键线程）。
- `record.rs` / `record_audio.rs`：FFmpeg gdigrab + libx264/AAC 混流、cpal WASAPI loopback/麦克风 → WAV、鼠标遥测、自动聚焦后处理、区域透明覆盖层、`record-bar` 控制条、`record-preview` 无边框主题化纯播放预览（R8 移除剪辑、静音导出与 `record_edit`）、asset protocol 本地视频、Job Object + 临时目录清理、与截图/长图互斥。
- 设置 schema 24；前后端单测与真实 CDP 冒烟见 CHANGELOG；已知边界：窗口按当前桌面矩形采集、浏览器仅当前可见标签页、无进程 loopback、FFmpeg 外部依赖。

- R9：录屏预览大播放按钮点击修复（去 transform 居中/hover 缩放）；胶囊/预览去除透明外框与阴影、可拖动；预览最大化/还原/最小化生效；移除系统声音警告横幅；显示器使用友好名；胶囊下拉按内容自适应、原子 SetWindowPos、保留拖动锚点消除闪烁。

- R10：折叠胶囊按内容自适应宽度（472 logical），下拉独立宽度（来源 620/画质 480）并按内容高度适配，180ms ease-out 动画且保持中心/底边；移除预览全屏/最大化按钮；自动聚焦改 crop/scale + ultrafast + 码率上限（30s 基准 4.52s→1.99s）；自由框选覆盖多显示器，悬停高亮+单击吸附窗口、拖动自由框选、无十字辅助线。

- R11：胶囊动画升级为 220ms ease-out quartic + 高精度 6ms 帧节拍 + 相同目标去重；胶囊新增 Focus 图标自动聚焦开关（默认开、提交保存）；点击自由框选自动进入 overlay，已选矩形可拖动，操作条仅保留图标并贴合选区右下角跟随移动（下方/上方自适应）。

- R12：设置导航「快速录屏」；FFmpeg 路径/重新检测合并单一主题边框与 focus-within 光环，缺失时提示并提供下载入口（gyan.dev）；自由选框增加 8 向缩放手柄；录制/处理胶囊填满自身窗口并跟随 Taste 主题、无透明边框；新增 capture-excluded 的 record-frame 主题色荧光边框，状态胶囊固定在所选源所在屏幕顶部正中，成片不包含两者。

- R13：FFmpeg 配置只读显示实际 ffmpeg.exe 路径；缺失时「下载」自动下载安装 ffmpeg-static 6.0 到数据目录并写入/引用配置；修复 record-frame/record-bar 首显定位被初始化覆盖导致的窗口边框尺寸不一致；录制条按显示器/窗口/选框各自顶部中间定位（24 logical px 顶部 margin + 屏幕 clamp）。

- R14：默认录制快捷键 Alt+Q（旧默认迁移，schema26）；预览新增二次确认删除按钮与停止后即时生成进度/spinner/进度条；FFmpeg组件改纯文本路径并移除版本行；录制条缩小到360×56 logical；录制偏好新增荧光边框/录制状态胶囊开关；自动聚焦合并为关闭/轻微/标准/较强四档（设置页单行最后一项，胶囊图标下拉轻微/标准/较强/关闭，强度条/关闭斜杠区分）。

- R15：来源/画质/聚焦下拉改为独立圆角浮层并与胶囊留8px间隙（不随胶囊拉宽）；聚焦图标去掉微小强度条，改用干净 Focus 图标+递增描边/淡填充+关闭斜杠；FFmpeg路径长文本自动换行；录制条再缩为280×44 logical；预览确认删除后直接关闭；原始录制优先真实硬件H264（AMF/NVENC/QSV）低延迟CBR并缓存探测，软件回退zerolatency/自适应预设，聚焦增zerolatency，改善高画质4K卡顿掉帧花屏与生成速度。

- R16：聚焦下拉内容自适应约108px并展开在聚焦按钮正上方，菜单120ms轻动画、胶囊无原生窗口动画且锁定宽度不抖动；FFmpeg长路径强制break-all换行实测两行；录制条缩到220×36 logical且彻底移除条内错误/重试；自动聚焦放大提升为1.30/1.50/1.85；采集进程降优先级、边框改轻量实色、生成阶段基准选择CPU ultrafast或硬件编码器并记录日志，针对12线程+AMD核显4K60场景降低卡顿/花屏/生成耗时。

- R17：菜单两阶段隐藏测量→resize→两帧后揭示并播放120ms轻动画，消除下拉展开闪烁；硬件编码按实际目标分辨率验证+启动320ms异常自动回退x264，降低首次录制失败；自动聚焦开启时成片为鼠标左键点击叠加白点+青色三阶段扩散环特效（受滤镜长度预算限流）。

- R18：开始面板改固定660×540透明画布+动态点击穿透命中测试，菜单展开完全不改原生窗口大小以彻底消除闪烁；录制/聚焦性能优化回滚至R14纯CPU libx264路径并恢复主题荧光边框；点击特效从FFmpeg方框改为单独可录制的主题色圆形扩散光圈覆盖窗；录屏偏好新增「点击特效」开关默认开启。

- R19：移除自由框选屏幕顶部文字提示；点击特效去掉中心圆点与所有光晕/模糊背景只留两圈主题色清晰圆形描边；停止录制先隐藏可录制点击光圈并等待原始采集退出后再显示预览，避免预览被录进成片尾部；高画质 raw CRF18→16，聚焦高质量 CRF21/12M→CRF16/100M（balanced19/50M、compact24/20M）修复4K60花屏模糊。

- R20：点击特效改用 MIT 开源水波纹库 lwkripple@0.1.0 的真实波动物理模拟与主题色高光/阴影，替换手写圆环 CSS；无水体底色/矩形背景/中心点。

- R21：点击特效替换为网上成熟开源的 Canvas UI Ripple（WebGL2 水波组件，约6k stars），官方源码+许可证入库，仅加主题色 tint；成片出现清晰多层主题色水波纹。

- R22：缩小Canvas UI Ripple覆盖窗与波长/衰减，增加透明模式高光阈值、径向透明边缘、预乘输出、WebGL→2D透明桥接及圆形clip，彻底消除方形背景与残留底色。

- R23：划词工具栏溢出技能先隐藏测量/定宽/防裁切，首次可见即最终按钮集合，消除抖动；更多下拉重做为参考录屏浮层的独立无阴影主题圆角卡片，8px间隔、内容自适应、右对齐更多按钮、仅卡片120ms轻动画并修复窄窗右侧裁切。

- R24：划词 picker/picker-toolbar 原生窗口延迟到前端测量完成、首次 resize 后一次性显示；相同尺寸/位置不再重复 SetWindowPos，消除工具栏出现时连续闪烁。

- R25：工具服务服务商选择器换用官方品牌图标（含 Tavily/Google 翻译/VoiceRSS 官网资源，Wikipedia 适配深浅主题），Google 翻译名称随界面语言切换为 Google Translate。

- R26：托盘右键菜单更新为显示设置/启用划词/快速翻译/快速聊天/快速录屏/退出并支持中英文；移除启动/停止本地模型选项，本地模型保持按需加载与闲置卸载。

- R27：项目许可证改为 MITNC-1.0（MIT + NO CLAUDE，SPDX LicenseRef-MITNC-1.0），同步 LICENSE、npm/Cargo 元数据、应用关于/侧栏显示、README/贡献指南与测试；保留第三方原许可声明。

- R28：修复延迟首次显示后 FOCUS_GUARD 时间戳过早导致工具栏静置自动隐藏的问题，实际 show 时重置 LAST_SHOWN。

- R29：修复 rdev 持续重复 KeyPress(CapsLock) 导致划词工具栏在守卫期后自动隐藏；过滤锁键与修饰键，真实按键仍关闭。

- R30：快捷聊天用户消息下方增加复制与朗读图标按钮，复用剪贴板/ TTS与朗读动画，右对齐默认可见；用户消息不显示重新生成/分支。

- R31：快捷助手改名为快捷聊天/快捷录屏；新增快捷笔记配置占位、Alt+R 全局热键、无边框主题化笔记面板（BlockNote Notion 风格编辑 + 可折叠搜索/收藏/文件夹/拖动侧栏 + Markdown 本地自动加载保存 + 锁定预览 + 斜杠菜单）。

- R32：快捷笔记交互修复与完善：去边框/焦点框、三点菜单与外观布局（字体/字号/全宽/目录）、自定义删除确认、收藏筛选/星色、创建更新时间和排序、未分类置底、窗口最大化、Block 控件更易点击、代码块主题化、本地上传/粘贴媒体文件。

- R33：快捷笔记收藏与全部列表分离、右侧预览区悬浮三点菜单、非空文件夹禁删及空文件夹确认文案、移除锁定预览底部提示、排序下拉框主题化。

- R34：快捷笔记大文档外观切换性能优化（memo 编辑器/外层样式类/延迟 Markdown 序列化）、全宽铺满、目录即时跳转、Markdown 主题排版与 +- 列表兼容修复。

- R35：快捷笔记默认（非全宽）阅读列加宽至 1000px，左右留白改为 `clamp(32px, 4vw, 56px)` 响应式，全宽模式不变。

- R36：引入 `@chenglou/pretext` 估算快捷笔记每个文本块高度，配合 `content-visibility: auto` + `contain-intrinsic-block-size` 跳过屏幕外块排版；时间片重估与选择性失效降低大文档输入、窗口缩放、字体/字号切换卡顿。

- R37：快捷笔记媒体持久化——导出时用 BlockNote 可回读的 raw HTML 保留视频类型、图片/视频缩放宽度、图注与文件块；打开时自动把旧版视频 Markdown 图片迁移回视频块。

- R38：快捷笔记 Notion 风格换肤——重做标题/正文/列表/折叠标题/引用/代码/表格/附件排版与墨色浮动工具栏、斜线菜单、块类型下拉、块手柄及侧栏；Pretext 估算适配 toggle heading 折叠/展开。
- R39：快捷笔记迁移 Plate.js（分支 `feat/notes-plate`）——Plate 53.6.1 内核、官方 UI kit、Notion 皮肤映射、R37 媒体 raw HTML 往返、媒体粘贴插入、旧折叠标题迁移、Lexora 通道 AI 写作面板（续写/改写/精简/翻译/解释/自定义、流式预览、替换/插入）与 Slate DOM 版 Pretext 高度估算。
- R39.1：Plate 预览版回归修复——切换笔记不再触发虚假保存（异步 onChange suppress），以直接 children 交换绕过 setValue 的 ListPlugin O(n²) 路径序列化（CHANGELOG→空笔记 ~20ms）；修复斜线插入表格缺少 SuggestionPlugin 与表格 TooltipProvider 崩溃；Pretext 排除列表 wrapper 恢复 marker/checkbox，改为 dirty-only 估高并 memo 编辑器；续写支持原位接续。
- R39.2：AI 交互对齐 Plate 官方 AIKit 默认体验——官方 AI 菜单（选区命令、内联流式/选区预览、Accept/Discard/Insert below/Try again、mod+j、/ai）、AI SDK transport 桥接 Lexora 现有 `notes_ai_send` 流；不再使用自建 AI 面板。
- R39.3：完整对齐 Plate Playground 官方 UI/插件栈——官方 Blocks、FixedToolbar/FloatingToolbar 及按钮、官方英文斜线菜单（AI/Basic blocks/Advanced/Inline）、BlockMenu/DnD/官方 EditorKit（除 CopilotKit）；去掉自建 Notion CSS 与自绘工具栏；保留 Lexora Markdown/媒体/AI 通道并适配 Pretext 到官方 wrapper DOM。
- R39.4：修复官方模板在 React 18 + Lexora 的落地回归：去掉顶部固定栏、官方划词栏改真实 Selection 定位、Toolbar/Button 补 forwardRef、Markdown 补 remarkMath/MDX/plainMarks 与 MDX-safe `<` 清洗、Comment 变换顺序/文本节点判空、表格 Tailwind3 背景变量语法。
- R39.5：Command 面板 z-index/不透明背景；中文斜体字体合成；Suggestion 激活态可见；Date 日历 Tailwind3 任意值尺寸；Code Block lowlight 配色；实装 Excalidraw 画布与 Code Drawing（含 Markdown base64 payload 往返）；移除 Footnote。
- R39.6：Ask AI 面板自适应宽度；AI 技能移入快捷笔记设置页（内置+自定义、可改提示词、按划词改写/光标续写分类、启用/删除/重置）；AI 菜单动态按技能与交互模式执行，修复 `{editor}` 占位符与上下文；编辑器划词栏/斜线菜单/Turn into/AI 菜单/Link/Date/Excalidraw 跟随界面语言。
- R39.7：Ask AI 菜单按 Slate 选区/折叠光标 rect 用 virtual anchor 定位；选区手动提问显示就近 Thinking→Editing 反馈；技能（划词或斜杠）使用笔记区底部居中固定状态条 Thinking→Writing，完成/停止隐藏且 Stop abort 生效。
- R39.8：技能反馈完成后使用笔记区底部居中横向三按钮（接受/丢弃/重试）独立确认条，不再复用反馈 A 的菜单；反馈 A 确认锚点随当前光标/展开选区或内联生成的末尾位置更新，并跟随选区变化/窗口缩放。
- R39.9：笔记 AI 崩溃捕获与恢复——前端全局 error/rejection/breadcrumb/AI 生命周期写入 `logs/crash.log`，NotesWindow 加 ErrorBoundary fallback（重载/恢复/Alt+R 自动重载），Rust panic hook 写 crash.log，notes 窗口销毁后 Alt+R 可重建。
- R39.10：按 crash.log 修复 AI 重试崩溃——重试前清 `_blockPath/_blockChunks/streaming`；ai-kit `streamInsertChunk` 前校验路径失效并重锚、全部流式异常上报不冒泡；切笔记前中止并清理 AI 流。
- R39.11：修复多块首包流式插入——`streamInsertChunkSafe` 按实际新增块数推算末尾并兜底最后子块；table 缺 TableResizeContext 时 no-op 降级，避免 MDX/表格样例生成中途崩溃。
- R39.12：差异化 AI 交互——选区 AI 用 Plate inline diff（红原文/绿改进）直接写正文 + 下方确认菜单（Accept/Discard/Insert below/Try again）；光标 AI command 用紫色 inline preview + 底部居中确认胶囊；草稿建议不自动保存。
- R39.13：确认面板碰撞翻转+限高滚动，短窗口不遮挡；选区改写改为整段原选区红 + 完整 AI 结果绿紧随其后（不再字符级交错），custom suggestion 清理接入 Discard/Try again/Insert below。
- R39.14：自定义整段红/绿扩展到多段文字选区与块选区（按文档顺序 range edges）；多段/多块 Accept 将绿色换行恢复为段落并移除被删红字留下的空段。
- R39.15：修复流式 edit 绿色 suggestion 只显示首包——`updateGreenText` 改用 `replaceNodes` 替换 leaf，使绿色全文、Accept 与 Insert below 内容一致。
- R39.16：edit 完成态确认面板非遮挡停靠——`.nt-main` 临时 208px 底栏 + editor-wrap 缩短/自动滚动，面板固定在编辑器视口下方，长文和 520px 矮窗口均完整且不覆盖内容。
- R39.17：调研 Plate/Notion/ReadMe/Floating UI 后，改为真实布局内的 footer AI bar：command chips / loading / confirm 三态紧凑卡片，编辑区自动让位，永不遮挡/不截断；修复 debounce 保存竞态。
- R39.18：用户选择极简行内胶囊——取消 footer，红/绿建议末尾放 `✓接受 ✕丢弃 ↩重试 ⋯` 小胶囊，`⋯` 才展开输入与插入下方；内容坐标绝对覆盖 + 临时 margin 预留 + 自动滚动，短窗完整显示且不遮挡。
- R39.19：初始 Ask AI / `/ai` 菜单改回之前的浮动面板（输入+纵向技能列表）；完成态行内胶囊精简为只保留 `接受 / 丢弃 / 重试` 三按钮。
- R39.20：`continueWrite` 增加严格不复读 prompt + preview 重复段/前缀去重兜底；Discard/Retry 增加 `clearAiInsertPreview` 强制清理残留 preview/anchor/ai mark 并避免二次 undo。
- R39.21：笔记区原生右键菜单拦截；媒体/占位符/块菜单本地化；9 个内置提示词英文优化并移除 MDX/Markdown 示例技能；新增默认外观设置（字体/小字号/全宽/目录）并在设置页顶部提供选择。
