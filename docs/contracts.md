# Lexora 工程契约（Tauri v2 版）

本文件是并行开发期间的唯一接口契约。**实现必须与本文一致**；需要调整先通知 Lead 改本文件，再改代码。Electron 版设计稿（设置页字段、picke r行为）仍适用，技术栈已切换为 **Tauri v2 + Rust + 原生 HTML/CSS/JS**。

## 1. 目标与决策

把 `enterprise-ai-translator` 的划词工具抽取为独立开源 Windows 免安装应用 **Lexora**：

- 完整保留划词体验：拖动选词、双击/多击选词自动弹出工具栏；翻译（流式）、总结、解释、朗读、复制；结果面板（固定/关闭/目标语言/重试/停止，头部可拖动窗口）；菜单（本应用禁用、设置、禁用工具）；应用黑名单；技能配置/拖拽排序/提示词编辑；紧凑模式；多屏 DPI 定位；面板按内容缩放。划词触发不再依赖全局快捷键（截图与呼出快捷翻译另有全局快捷键，见 §7.2 / §7.4）。
- 双模式翻译：**在线**（任意 OpenAI 兼容 `/v1/chat/completions`，含 Ollama/LM Studio、OpenCode Go）与**本地**（内置 llama.cpp 引擎 = 按需下载，自管理 `llama-server.exe` + 用户下载/导入 GGUF）。
- 系统托盘后台运行、单实例、可选开机自启；关闭设置窗口进托盘。
- 免安装：`tauri build --no-bundle` 产出的单 exe（约 5–10MB）+ 可下载引擎/模型；发布资产直接是 exe（不再打 zip）。
- 无 Python / WebView2 安装包依赖（Win10 现代版本自带）。
- 原 enterprise-ai-translator 仓库保持不动。

已验证（见 `docs/spike-report.md`）：Rust 原生 UIA 取词在 Notepad/Chrome/Edge/Word 成功，5–30ms 热路径；150% DPI 下物理/逻辑坐标换算已确认。

## 2. 目录与归属（写作用域）

```
lexora/
├─ package.json                 [Lead]   @tauri-apps/cli
├─ src-tauri/
│  ├─ Cargo.toml                [Lead]   依赖；需新增依赖先找 Lead
│  ├─ build.rs tauri.conf.json  [T4]     T4 可调整窗口/打包配置
│  ├─ capabilities/default.json [T4]
│  ├─ icons/                    [Lead]
│  └─ src/
│     ├─ main.rs                [T4]     生命周期、插件、窗口事件、setup
│     ├─ commands.rs            [T4]     全部 #[tauri::command]
│     ├─ commands_state.rs?     [T4]     可拆分，StatePayload 结构体
│     ├─ windows.rs             [T4]     picker/settings 窗口几何与显隐
│     ├─ tray.rs                [T4]     托盘菜单
│     ├─ state.rs               [T4]     AppState（Lead 已给骨架，可改）
│     ├─ paths.rs               [Lead]   数据目录解析
│     ├─ logger.rs              [Lead]   滚动日志 + 脱敏
│     ├─ settings.rs            [Lead]   Settings 结构/归一化/持久化
│     ├─ win32.rs               [Lead]   光标/工作区/DPI FFI
│     ├─ engine.rs (+ engine/…) [T1]     翻译引擎公开接口 + 内部实现
│     └─ selection.rs(+selection/…)[T2]  全局钩子 + UIA 取词 + 触发
├─ web/                         [T3]     静态前端（无打包器）
│  ├─ index.html settings.css settings.js
│  ├─ picker.html picker.css picker.js
│  └─ shared/{constants.js,i18n.js,messages.zh.js,messages.en.js,skill-icons.js,lang.js,markdown.js,tauri-api.js}
├─ scripts/                     [T4]     fetch-llama.ps1 / build-portable.ps1（make_icons.py 归 Lead）
├─ .github/workflows/           [T4]     ci.yml / release.yml
├─ docs/                         [Lead]   契约、spike 报告、架构、用户/构建文档
├─ assets/                       [Lead]
└─ README.md LICENSE CHANGELOG.md CONTRIBUTING.md SECURITY.md [Lead]
```

- 只改自己名下文件；跨文件需求发消息给 Lead。
- 不引入前端框架/打包器；前端为原生 HTML/CSS/JS。
- 新增 Rust 依赖先找 Lead（Cargo.toml 由 Lead 维护）。
- 编译并行期：`cargo check` 可能因他人未完成文件报错，只处理自己文件的错误，其余忽略并在汇报中注明。

## 3. 数据目录（已实现 `paths.rs`）

- `LEXORA_DATA_DIR` 环境变量 > debug 模式 `<repo>/data` > `<exe目录>/data`（可写时） > `%APPDATA%\Lexora`。
- `LEXORA_MODEL_DIR` / `LEXORA_LLAMA_DIR` 覆盖模型/引擎目录。
- 结构：`settings.json`、`models/*.gguf`、`engine/llama-server.exe`、`logs/main.log`、`logs/model.log`、`logs/llama.log`、`cache/*.part`。

## 4. 设置 Schema（已实现 `settings.rs`，camelCase JSON）

```jsonc
{
  "version": 11,                             // v1→v2 补 polish/search；v2→v3 补 screenshot；v3→v4 补 capture；v4→v5 补 captureSkills/capturePrompts；v5→v6 把本地工具（pin/形状/箭头/画笔/文字/序号/马赛克/长截图）纳入 captureSkills 并移除 copy；保留 custom；v6→v7 增加 provider.local.selectedModel，旧配置迁移为空选择；v7→v8 增加单词查询提示词 picker.prompts.wordLookup；v8→v9 增加快捷翻译面板 quick 基础字段；v9→v10 增加 quick.sourceLang / quick.wordLookupPrompt；v10→v11 增加 app.language（system|zh|en，默认 system）。合并后 schema 11 = 0.4.2 的 10 + app.language
  "picker": {
    "enabled": true,
    "skills": ["translate","summarize","explain","read","copy","search"],
    "compact": true,
    "defaultTargetLang": "auto",          // auto + 38 种翻译目标语言（zh/en/zh-hant/yue/ja/…/ug）；auto 显示为「自动识别」
    "blacklist": [],                      // 进程名，可含 .exe
    "maxChars": 5000,
    "searchEngine": "google",             // google | baidu | bing（搜索技能）
    "panelMode": "auto",                  // auto = 无滚动条、窗口随内容变高；scroll = 固定窗口、面板内滚动
    "captureSkills": ["pin","shape","arrow","pen","text","mosaic","ocr","translate","explain"], // 截图工具条有序条目（放在工具条上的全部按钮，可任意开关/排序）：本地工具 pin/shape/arrow/pen/text/number/mosaic/longshot + AI/动作 ocr/translate/explain + 已启用自定义图片技能 id（custom-*）；copy 不再是工具条条目（确认=复制并退出）；显式 [] = 只保留撤销/重做/取消/确认
    "capturePrompts": {                    // 截图「翻译」「单词查询」「解释图片」的系统提示词覆写；空=系统默认
      "translate": "",                     // 支持 {target} / {language}
      "wordLookup": "",                    // OCR 结果为单个词/短语时自动使用；支持 {target}
      "explain": ""
    }
    "panelPinned": false,                 // 记住「钉住到桌面」偏好：后续结果面板默认钉住
    "prompts": {                          // 空字符串 = 使用系统默认提示词
      "translate": "",                    // 普通翻译（整句、段落）
      "wordLookup": "",                   // 单词查询（自动识别的单个词/短语）
      "summarize": "",
      "explain": "",
      "polish": ""
    },
    "customSkills": [                     // 用户自定义技能；prompt 必填
      {
        "id": "custom-mvmei8cru1n5",       // ^custom-[a-z0-9_-]{1,40}$，全局唯一
        "label": "提取关键词",              // <=20 字符
        "icon": "sparkles",                // 任意 Lucide key（^[a-z0-9-]{1,40}$，200 个可选）或旧 12 别名
        "kind": "text",                    // text | image；图片技能在截图中执行
        "prompt": "请从用户选中的文本中提取 5 个关键词：{text}"  // <=4000；支持 {text}/{target}/{language}/{program}/{app}
      }
    ]
  },
  "provider": {
    "mode": "online",                     // online | local
    "online": { "preset": "deepseek", "baseUrl": "https://api.deepseek.com", "apiKeySet": false, "model": "deepseek-chat",
                "models": ["deepseek-chat", "deepseek-reasoner"], // schema 19：上次拉取成功的模型 id（trim/去重，<=300 项，每项 <=200 字符）
                "modelLimits": { "deepseek-chat": { "contextWindow": 128000, "maxOutputTokens": 8192 } }, // schema 22：/models 可选返回的上下文与最大输出上限
                "timeoutMs": 60000, "temperature": 0.2, "maxTokens": 1024 },
    "onlineProfiles": {},                // schema 17：按服务商归档的 online 配置（key 为预设 id）；schema 21 起每项只带 apiKeySet，密文按预设 id 存于 secrets.json
    "local": { "selectedModel": "", "device": "cpu", "lowResource": true, "idleTimeoutMinutes": 5,
               "contextSize": 4096, "threads": 0, "gpuLayers": 0, "autoStart": true, "keepRunning": false }
  },
  "tools": {                              // schema 20：工具服务（独立计费）；schema 21：Key 只写，密文存于 secrets.json
    "webProvider": "deepseek",            // schema 23：deepseek | searxng | wikipedia | tavily
    "ttsProvider": "deepseek",            // schema 23：deepseek | google | voicerss
    "deepseek": {
      "apiKeySet": false,                 // 不再有 apiKey 字段；输入新 apiKey 的 patch 会被后端写入 DPAPI 密钥库后从设置中移除
      "web": { "enabled": true, "count": 5, "fetchPages": true }, // 全局能力开关/参数（schema 23 起跨 provider 共用，沿用旧字段名）
      "tts": { "enabled": false, "voiceId": "stella" } // 全局 TTS 开关；voiceId 仅 DeepSeek 使用：stella | tide
    },
    "tavily": { "apiKeySet": false },     // schema 23：免费额度搜索，密文 tools:tavily
    "searxng": { "instanceUrl": "https://searxng.world" }, // schema 23：免费无 Key；需允许 format=json
    "google": { "tts": { "enabled": false, "voiceId": "zh-CN" } }, // schema 23：Google 翻译免费 TTS，zh-CN/en-US/en-GB/ja-JP/ko-KR
    "voicerss": { "apiKeySet": false, "tts": { "enabled": false, "voiceId": "zh-cn" } } // schema 23：免费额度，密文 tools:voicerss；zh-cn/en-us/en-gb/ja-jp/ko-kr
  },
  "app": { "closeToTray": true, "startAtLogin": true, "theme": "system",
           "language": "system" },        // 界面语言：system | zh | en；system 启动时按 Windows 区域/时区解析
  "capture": {
    "regionShortcut": "Win+Shift+X"       // 截图快捷键（可改）；规范格式见 §10.3，非法值回退默认
  },
  "quick": {                              // 快捷翻译面板（schema 10 引入；契约见 §7.4）
    "enabled": true,
    "hotkey": "Alt+X",                    // 全局快捷键（规范格式；非法值回退 Alt+X）
    "sourceLang": "auto",                 // auto + SOURCE_LANGS（38 种目标语言 + 常见补充语言）
    "targetLang": "zh",                   // 38 种目标语言（不含 auto）
    "prompt": "",                         // 段落 / 长句提示词；空 = 内置默认
    "wordLookupPrompt": "",               // 单词 / 短语提示词；空 = 内置默认
    "pinned": false                       // 面板置顶偏好，重启后恢复
  },
  "chat": {                               // 快速聊天小窗（schema 15 引入；schema 16 增加 pinned）
    "enabled": true,
    "hotkey": "Alt+Space",                 // 全局快捷键（规范格式；非法值回退 Alt+Space）
    "systemPrompt": "",                   // 可选系统提示词覆盖；空 = 内置默认
    "pinned": true,                       // 钉在桌面置顶（默认 true；false 时失焦自动隐藏）
    "instructions": [                     // schema 18：/ 快捷指令（预设 5 项 + 自定义）
      { "id": "translate", "name": "", "prompt": "", "builtin": true, "enabled": true }
    ]
  }
}
```

本地模型选择字段：`settings.provider.local.selectedModel`（序列化路径为 `provider.local.selectedModel`）保存唯一本地模型选择；默认空字符串，v6→v7 迁移不自动填入模型。schema 14 新增本地设备与资源字段：`device` 为 `cpu`（默认，约 26MB CPU 引擎）或 `gpu`（约 30MB Vulkan 引擎，`-ngl 99`），非法值回退 `cpu`；`lowResource` 默认 `true`，应用启动时不预加载引擎，`keepRunning=true` 时首个本地请求自动按需加载；`idleTimeoutMinutes` 取 `0|1|5|10|30|60`（0 不卸载，默认 5），非法值回退 5。切换 `selectedModel` 或 `device` 时，运行/加载中的引擎自动重启；切换到未安装引擎的设备会停止旧引擎并清除 `keepRunning`。硬件检测只提供推荐标签和理由，不自动选择。

新配置和恢复默认采用上述开关与内置技能默认值（自定义技能仍保留定义与启用状态）；已保存的显式选择及顺序不变。旧配置缺失 skills/captureSkills 时沿用历史完整技能集合，缺失 compact/startAtLogin 时仍为 false；历史版本迁移保持原策略，不因新默认重新开启已关闭技能。

界面语言字段：`app.language` 取 `system|zh|en`，默认 `system`。归一化接受 `zh`/`zh-CN`、`en`/`en-US`/`en-GB`（大小写与空格容错），其他值（含空字符串）回退 `system`；归一化永不失败。生效语言由 `Settings::effective_language()` 解析：显式 `zh`/`en` 直接返回；`system` 先按 Windows 用户区域（`GetUserDefaultLocaleName`，`zh*`→`zh`、`en*`→`en`，`zh-Hant`/`zh-TW` 等一律归 `zh`），区域不支持时再按时区键（`GetDynamicTimeZoneInformation`：China/Taipei/Hong Kong/Singapore Standard Time→`zh`；GMT/UTC/W. Europe/Eastern/Central/Mountain/Pacific/Tokyo/Korea Standard Time→`en`），最后回退 `en`。首批仅提供简体中文与英文两种界面，不提供繁体或日语。`system` 只在运行时解析，配置文件里始终保存原始设置值。

快捷翻译字段：`quick` 块取 `{enabled, hotkey, sourceLang, targetLang, prompt, wordLookupPrompt, pinned}`。`hotkey` 归一化为规范组合键格式，非法值回退 `Alt+X`；`sourceLang` 必须 ∈ `SOURCE_LANGS`（`auto` + 38 种目标语言 + 常见补充语言），否则回退 `auto`；`targetLang` 必须 ∈ `TARGET_LANGS` 且 ≠ `auto`，否则回退 `zh`；`prompt` / `wordLookupPrompt` trim 后截断 4000 字符；`enabled` / `pinned` 为布尔值。该块由 0.4.2 的 schema 10 引入，合并后 schema 11 = 10 + `app.language`，旧配置升级只需 `#[serde(default)]` 补默认值。详见 §7.4 与 [quick-translate.md](quick-translate.md)。schema 16 迁移：旧配置（version < 16）中仍为旧默认 `Alt+Space` 的 `quick.hotkey` 自动改为 `Alt+X`；其它自定义组合保持不变。

快速聊天字段：`chat` 块取 `{enabled, hotkey, systemPrompt, pinned, instructions}`，schema 15 引入、schema 16 增加 `pinned`、schema 18 增加 `instructions`。`enabled` 默认 `true`；`hotkey` 默认 `Alt+Space`，规范化后非法值回退 `Alt+Space`，改动时同步独立热键线程，冲突保留旧值并返回错误/提示；schema 16 迁移把旧默认 `Ctrl+Alt+Space` 改为 `Alt+Space`；`systemPrompt` trim 后截断 4000 字符，空字符串使用内置聊天系统提示词并追加当前界面语言的回答语言说明，默认值由 `get_state.promptDefaults.chatSystem` 暴露；`pinned` 默认 `true`，`chat_set_pinned` 持久化并同步窗口置顶，取消钉住后聊天窗失焦自动隐藏。`instructions` 固定包含 5 个内置预设 `translate/polish/summarize/explain/code`（`builtin=true`，`name` 与显示用默认提示词由界面语言提供，`prompt` 仅存覆盖值，`enabled` 可配置），保留 `custom-<1..40>` 自定义项（`builtin=false`，`name` ≤20 字符，`prompt` ≤2000 字符，`enabled`；名称与提示词都为空则丢弃），最多 24 项；前端解析后的 `prompt` 为空的指令不进入 `/` 菜单。多会话保存于 `<data>/chat-sessions.json`（`{version:2, activeId, sessions:[{id,title,createdAt,updatedAt,messages}]}`）；旧 `<data>/chat-session.json` 首次载入自动导入为一条会话并删除旧文件。`messages` 仅接受 `user` / `assistant`；用户消息可带 `images: [{mime, data}]` 和可选 `instruction: {id, name, prompt}`（快捷指令标记：正文不插入提示词，仅随消息保存；engine 发送时把 `prompt` 应用到该条用户内容之前，持久化/下发给模型的大小计入 prompt 字符数）（无 `data:` 前缀的 base64；mime 仅 `image/jpeg|png|webp`，单图解码 ≤1.2MB、每消息 ≤4 张、允许 `content` 为空）。发给模型的上下文按最近 20 条、文本总计 8000 字符裁剪（单条正文最多 4000 字符，最多保留最新 4 张图片，不计图片 base64 进文本预算）；持久化保留最近 200 条、总计 800 万字符（含图片 base64）、最多 24 张图片，单条正文最多 40000 字符。

快速聊天会话/模型命令：`chat_ready` 返回 `{settings, locale, activeId, sessions, messages, providers, instructions, tools, provider}`，其中 `providers` 为模型下拉选项 `[{id, kind:"local"|"online", preset, detail, configured, current}]`（本地下拉项始终存在，在线项只返回 `online_profile_configured` 为真的已配置服务）；`chat_save_session(sessionId?, messages)` 保存并自动命名，返回 `{ok, activeId, sessions, messages}`；`chat_new_session`、`chat_select_session(id)`、`chat_delete_session(id)`、`chat_clear_session` 均返回同一会话视图（删除/切换/新建时中止当前流）；`chat_select_provider(id)` 直接切换模型服务：把当前已配置在线服务归档进 `provider.onlineProfiles`，选择非本地 id 时必须已有对应已配置档案（否则返回错误），持久化并广播 state，不打开设置窗口。`chat_send` 的最后一条须为 `user` 且至少含文本或图片；用户消息可带 `instruction: {id, name, prompt}`，engine 在构造模型请求时把其英文/自定义 prompt 应用于该条文本之前（正文、气泡与持久化仍保持用户原文）；有图片时 engine 以 OpenAI `content: [{type:"text"}, {type:"image_url", image_url:{url:"data:<mime>;base64,<data>"}}]` 形式发送，本地模式改用 `LocalRole::Vision` 加载 mmproj，纯图片回合自动附带当前界面语言的描述提示词。最新用户消息可带 `webAccess: true`（仅当次请求，不持久化）：engine 发送 `tools: [web_search, web_fetch]` + `tool_choice:"auto"`，非流式完成工具回合（最多 4 轮），`web_search` 可选按 `tools.deepseek.web.fetchPages` 自动抓取前 2 条结果正文，`web_fetch` 读取指定 URL；工具输出限制长度并按不可信数据处理。`chat-event` 在原有 `chunk` / `done` / `error` 之外新增 `{requestId, type:"status", state:"thinking"|"researching"|"analyzing"|"writing", detail}` 实时事件（detail 为当前检索词或 URL），前端 Inline AI Status 据此切换状态。在线服务商切换/配置归档：设置页切换 `provider.online.preset` 时（`update_settings`）先把前一已配置在线服务归档到 `provider.onlineProfiles`；schema 17 新增该 map（最多 16 项、key 小写化），仅保留 `base_url + model` 完整且云端服务有 Key（`api_key_set` 或旧 `api_key`）的已配置档案；schema 18 移除 `gemini` 预设并把旧 Gemini 配置迁移为自定义接口/清理默认地址。结果面板/聊天引用相关命令 `chat_attach_context`、`chat_attach_last_selection`、`chat_clear_context` 已按用户反馈移除。

**模型限额（schema 22）**：`provider.online.modelLimits` 为 `{modelId: {contextWindow?, maxOutputTokens?}}`，`list_online_models` 解析 `/models` 中可选的 `context_length` / `context_window` / `max_context_length` / `max_input_tokens` / `input_token_limit` 与 `max_completion_tokens` / `max_output_tokens` / `max_output_length` / `output_token_limit`（以及 OpenRouter 风格 `top_provider.*`）并一并返回 `limits`；设置面板拉取模型成功时保存映射（最多 300 项，`contextWindow` 512..4,000,000，`maxOutputTokens` 16..4,000,000）。`OnlineConfig.max_tokens = 0` 表示使用服务商默认最大输出，`chat_payload` 此时**省略** `max_tokens` 字段；在线所有任务按此规则（不再受已废弃的 `provider.online.maxTokens` 限制，该字段仍为兼容保留）。本地内置模型使用 `ModelSpec.contextWindow`（**32768**）与 `ModelSpec.maxOutputTokens`（**4096**），llama-server 上下文与本地 `OnlineConfig.max_tokens` 不再借用在线设置；视觉模型使用相同内置值（上下文下限 8192）。聊天历史按 `chat_context_char_budget(settings, tool_mode)`：有模型上下文元数据（本地为内置值）时，普通聊天用 `contextWindow * 3/4` 字符预算，工具回合用 `contextWindow * 5/16`；无元数据时沿用 8000 字符/20 条保守预算。工具回合另受 `tool_result_char_budget`（`contextWindow/2 - 4000`，限制在 1000..24000；无元数据为 24000）约束，同一轮累计工具结果超过剩余预算时由 `bounded_tool_result` 截断并加 `[tool output truncated]` 或 `[omitted]`。`chat::sanitize_messages_with_budget` 应用历史预算。

**失败消息持久化**：`ChatMessage` 增加可选 `error: {message, hint?}`（camelCase 序列化）。`sanitize_stored_messages`（`keep_errors=true`）保留失败 assistant 轮次，内容可为空；`sanitize_messages` / `chat_send` / 模型上下文剔除所有带 `error` 的轮次。`ChatWireMessage` 同步包含 `error`，`saveSession` 保存失败气泡，重新打开/切换会话后仍展示错误；`messageCount` 计入失败消息，标题/预览规则不变。

**时间上下文与 Key UI（反馈四）**：每次 `chat_stream` 在构造 system prompt 后面追加 `format_time_context()` 生成的当前本机时间块（`YYYY-MM-DD HH:mm:ss (Weekday, TimeZoneKey)`，Windows `GetLocalTime` + `system_timezone_key()`）；仅存在于本次请求的 system 消息，不写入用户消息/会话文件。模型服务与工具服务的 API Key 标签后附带「获取 Key / Get key」外链，`presets.ts` 的 `keyUrl` 映射：DeepSeek `https://platform.deepseek.com/api_keys`、OpenAI `https://platform.openai.com/api-keys`、Moonshot/Kimi `https://platform.kimi.com/console/api-keys`、智谱 `https://bigmodel.cn/usercenter/proj-mgmt/apikeys`、OpenCode Go `https://opencode.ai/console`；前端经 `api.openExternal`（`open_external` 命令）打开。模型服务 Key 区不渲染状态图标或 `onlineKey.savedBadge/unsavedBadge` 文案，按钮文案 `onlineKey.save = 保存/Save`、`onlineKey.clear = 清除/Clear` 且无图标。工具音色按官方 API `voice_id` 仅 `stella`/`tide`，按钮圆角继承 `--taste-radius`（不设固定值）。

**反馈五：重命名、对话地图、本地工具**：新增命令 `chat_rename_session(id, title)`，调用 `ChatStore::rename`：空白合并、trim、最多 36 字符、空名返回 `{ok:false,error}`；自定义标题持久化且后续 `save` 不再自动覆盖。前端 `ChatApi.renameSession(id, title)` 对应调用；历史抽屉每项操作顺序为 `chat-history-rename`（Pencil）→ `chat-history-delete`。消息区 `.cx-messages` 隐藏原生滚动条（`scrollbar-width:none`、`::-webkit-scrollbar{display:none}`），右侧 `ChatMap` 组件参考 Rare UI Rail TOC：每条消息 `data-chat-row-index` 对应刻度（最多抽样 24 个），`data-testid="chat-map-mark"` 悬浮/聚焦显示 `.cx-chat-map-preview`，点击平滑滚动到消息，`chat-map` 的 `data-scrollable`/`data-active-index` 暴露状态。`chat_stream` 本地启动参数显式含 `--jinja`；联网 system prompt 末尾追加 `WEB_TOOL_SYSTEM_PROMPT`（明确工具真实可用、不得声称无法联网）；工具 `function.arguments` 兼容字符串或对象。AI Status 的 `[data-slot="ai-status-shimmer"]` 渐变高光使用 `var(--lx-accent)`。

**反馈六**：本地内置 `ModelSpec` 翻倍为 `context_window=32768` / `max_output_tokens=4096`（6 个目录条目，视觉请求同样使用）。时间上下文改为按 `effective_language()` 本地化：中文输出 `当前系统本地时间是 2026年12月20日 星期日 …`，英文输出 `The current system local time is …`；本地模式下再为**最后一条 user 消息**前追加短提示 `[当前系统时间：…]` / `[Current system time: …]`，仅用于本次模型请求、不持久化。`chat-map-track`（`data-testid="chat-map-track"`）整条轨道可点击：点击非刻度区域时按 `clientY` 在轨道内的比例找到最近刻度并调用同一 `onJump(index)`，纸飞机/轨道线也触发跳转。`[data-slot="ai-status-shimmer"]` 去掉 `filter: drop-shadow`，渐变改为 `ink-muted 38% → accent 50% → ink-muted 62%`、背景 250% / 1.6s / 负 delay -0.55s，仅保留主题色文字流光，`background-color: transparent`。

**反馈七（schema 23，免费工具服务）**：`WEB_PROVIDERS = deepseek | searxng | wikipedia | tavily`；`TTS_PROVIDERS = deepseek | google | voicerss`。`deepseek.web` / `deepseek.tts` 继续保存全局能力开关、结果数、`fetchPages` 与 DeepSeek 音色（`stella`/`tide`）；`google.tts.voiceId` 取 `zh-CN/en-US/en-GB/ja-JP/ko-KR`，`voicerss.tts.voiceId` 取 `zh-cn/en-us/en-gb/ja-jp/ko-kr`。`secrets.json` 新增 `tools:tavily`、`tools:voicerss`（`tools_secret_id(provider)`）；`SettingsStore::get_runtime` 解密注入，`update_json` 的 `tools.<provider>.apiKey` patch 自动落密文；公开状态仅 `apiKeySet`。`tools::web_ready` / `tts_ready` 同时识别明文（runtime）与 `apiKeySet`（public snapshot）；免费 provider 无需 Key。搜索适配：SearXNG `GET {instanceUrl}/search?q=…&format=json`（默认 `https://searxng.world`，可配置实例）；Wikipedia `https://{zh|en}.wikipedia.org/w/api.php`（`action=query&list=search`，UA `Lexora/0.4.5 (https://github.com/monk233/lexora)`）；Tavily `POST https://api.tavily.com/search`（Bearer key，`search_depth=basic`，`max_results<=10`）；DeepSeek 保持 `/v1/tools/search`。非 DeepSeek 的 `web_fetch` 走通用 `GET` + HTML 转纯文本。TTS 适配：DeepSeek `/v1/tools/tts`（wav）；Google `translate.google.com/translate_tts?client=tw-ob&ie=UTF-8&tl={voice}&q={chunk}`（MP3，180 字符分段、拼接）；VoiceRSS `api.voicerss.org`（MP3，`hl={voice}`，400 字符分段、拼接，错误体检测）；`tools_tts` 的 `voiceId` 覆盖值按 provider 校验/回退。`tools::client()` 显式读取 `HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy/ALL_PROXY/all_proxy` 配置 HTTP 代理并附加 `NO_PROXY` + localhost/127.0.0.1/::1 白名单，强制 HTTP/1.1。地图点击：`.cx-chat-map-track` 与 `<nav class="cx-chat-map">` 均绑定点击（track `stopPropagation`，nav 处理顶部/底部 padding），按 track 比例 clamp 后跳最近刻度。

**API Key 加密存储（schema 21）**：新增 `src-tauri/src/secrets.rs`，`SecretStore` 在数据目录读写 `secrets.json`（`{version:1, items:{id:base64(cipher)}}`）。每条 Key 用 Windows DPAPI `CryptProtectData` 加密，范围 `CurrentUser`，附加应用熵 `"Lexora API credentials v1"`，`CRYPTPROTECT_UI_FORBIDDEN`；模型 Key 的 id 为 `provider:online:<preset>`，工具 Key 为 `tools:deepseek`。`Settings::normalize()` 会清空 `apiKey` 并把非空旧值折算为 `apiKeySet`；`SettingsStore::load` 读取旧设置后调用 `migrate_legacy_keys` 将明文密文化，再 `sync_key_flags` 用密钥库重算所有 `apiKeySet`，`persist_initial_settings` 持久化不含明文的设置。`update_json` 在合并前用 `extract_patch_secrets` 取出 patch 中的 `provider.online.apiKey` / `provider.onlineProfiles.*.apiKey` / `tools.deepseek.apiKey`（空串表示删除）写入密钥库，随后把 patch 中的 key 字段移除；公开 `Settings::get()` 永不包含明文。`get_runtime()` 才把解密后的 Key 注入副本供 engine/tools 使用，绝不序列化给 IPC。在线服务号设置/测试时，若请求未带新 Key 且 `baseUrl` 与已保存的活动服务地址一致，`test_online` / `list_online_models` 才复用密钥库中的 Key；不匹配时不发送已存 Key。`reset_settings` 同时清空密钥库。工具 Key 不再复用模型 Key。

规则：归一化永不失败；非法值回退默认。运行时环境变量覆盖：`LEXORA_API_KEY`（覆盖 apiKey）、`LEXORA_LLAMA_URL`（引擎下载地址覆盖）、`LEXORA_UPDATE_API`（自更新 Release API 覆盖，仅测试用；覆盖时允许本地 http）、`LEXORA_TOOLS_API_BASE`（工具 API 地址覆盖，仅测试用）。

## 5. 前端 ↔ Rust 契约（T3/T4 共同遵守）

前端通过 `window.__TAURI__.core.invoke(command, args)` 与 `window.__TAURI__.event.listen(event, cb)`（`withGlobalTauri: true`）。命令名 snake_case，参数 camelCase，返回统一 `{ok,...}` 或抛出错误字符串由 Tauri 包装（前端 `try/catch` 取 `String(error)`）。

### 5.1 设置窗口命令

| command | args | 返回 |
| --- | --- | --- |
| `get_state` | — | `StatePayload` |
| `update_settings` | `{patch: object}` | `{state: StatePayload}`（失败 reject 字符串） |
| `reset_settings` | — | `{state}`（保留自定义技能定义与启用状态；其余恢复默认） |
| `test_online` | `{baseUrl, apiKey, model, timeoutMs}` | `TestResult` |
| `list_online_models` | `{baseUrl, apiKey}` | `{models: string[]}` |
| `download_engine` | — | `{ok}`（进度走 `download-progress` 事件） |
| `download_model` | `{id: string}` | `{ok, error?}` |
| `cancel_download` | `{id?: string}` | `{ok}`（id 为模型 id 或 `engine`；省略则取消全部） |
| `import_model` | — | `{ok, model?, error?}`（Rust 弹原生文件对话框） |
| `remove_model` | `{file: string}` | `{ok, error?}` |
| `start_local` / `stop_local` | — | `{ok, error?, hint?}` |
| `open_dir` | `{which: "data"|"models"|"logs"|"engine"}` | `{ok}` |
| `open_external` | `{url: string}` | `{ok}`（仅 https） |
| `set_start_at_login` | `{enabled: boolean}` | `{ok, error?}` |
| `quit_app` | — | — |
| `check_update` | — | `{ok, currentVersion, latestVersion, hasUpdate, assetName, assetUrl, notes, publishedAt, sizeBytes, error?, hint?}` |
| `install_update` | — | `{ok, version, error?, hint?}`（下载并替换当前 exe，约 1s 后应用退出并由助手脚本重启新版本） |

### 5.2 划词窗口命令

| command | args | 返回 |
| --- | --- | --- |
| `picker_ready` | — | `{ok}`（renderer 初始化完成；Rust 若有待展示数据则补发 `picker-data`） |
| `picker_close` | — | `{ok}` |
| `picker_pin` | `{pinned: boolean, remember?: boolean}` | `{ok, pinned}`（remember=true 时持久化 picker.panelPinned） |
| `picker_panel_state` | `{open: boolean}` | `{ok}`（面板打开时键盘/右键不再隐藏；点击外部未钉住仍隐藏） |
| `picker_activate` | `{active: boolean}` | `{ok}`（按需让 picker 可获取键盘焦点，用于继续提问输入） |
| `picker_resize` | `{width, height}` | `{x,y,width,height} \| null`（Rust 已应用 bounds 后返回逻辑像素） |
| `picker_drag_panel` | `{dx, dy}` | `{ok, x?, y?}`（逻辑像素 delta 移动窗口，面板标题栏拖动） |
| `picker_copy` | `{text: string}` | `{ok}` |
| `picker_open_settings` | — | `{ok}` |
| `picker_translate` | `{requestId, text, targetLang}` | `{ok, error?, hint?}`（随后 `translate-event` 流） |
| `picker_custom_skill` | `{requestId, skillId, text, programName}` | `{ok, error?, hint?}`（随后 `translate-event` 流；target 取设置默认目标语言） |
| `picker_polish` | `{requestId, text}` | `{ok, error?, hint?}`（随后 `translate-event` 流；内置润色技能） |
| `picker_abort_translate` | `{requestId}` | `{ok}` |
| `picker_assist` | `{requestId, action: "summarize"|"explain", text}` | `{ok, error?, hint?}`（随后 `translate-event` 流；总结/解释不再一次性返回） |
| `start_capture` | `{presetSkillId?: string}` | `{ok, monitors?, error?, hint?}`（隐藏 picker/设置，抓取所有显示器并创建 capture-* overlay） |
| `capture_monitor_info` | `{index: number}` | `{ok, dataUrl, width, height, index, preset?: {skillId,label}}`（PNG data URL，物理像素） |
| `capture_ready` | `{index: number}` | `{ok}`（overlay 已绘制截图后显示窗口；见 §10.1） |
| `capture_copy` | `{index, rect: {x,y,width,height}}` | `{ok, error?, hint?}`（crop→图片剪贴板→关闭 overlay） |
| `capture_skill` | `{requestId, index, rect, action: "ocr"|"translate"|"explain"|"custom", skillId?, targetLang?}` | `{ok, clipboard, error?, hint?}`（关闭 overlay→图片入剪贴板→picker 面板流式；见 §10.3） |
| `capture_retry` | `{requestId}` | `{ok, error?, hint?}`（用上一次截图重跑；`translate-event` 流） |
| `capture_followup` | `{requestId, question, previousAnswer, history}` | `{ok, error?, hint?}`（截图面板继续提问；`translate-event` 流） |
| `capture_close` | — | `{ok}`（销毁所有 capture-* overlay） |
| `capture_set_hotkey` | `{shortcut: string}` | `{ok, shortcut, error?, hint?}`（截图快捷键热更新；见 §10.4） |
| `generate_followups` | `{requestId, skill, source, initialAnswer, history:[{question,answer}]}` | `{ok:true, requestId, suggestions:string[]}`（独立非流式建议，最多 3 条；不可用、取消、失败或输出无效时为空列表） |
| `cancel_followups` | `{requestId}` | `{ok:true}` 或 `{ok:false,error}`（仅取消对应建议任务并等待其退出，最长等待 10 秒） |
| `picker_followup` | `{requestId, text, previousAnswer, question, history: [{question,answer}]}` | `{ok, error?, hint?}`（随后 `translate-event` 流；面板继续提问） |
| `picker_status` | — | `{mode, ready, configured, providerLabel, localState, hint}` |
| `picker_disable_in_app` | `{programName}` | `{ok, error?}` |
| `picker_disable_tool` | — | `{ok, error?}` |

### 5.3 事件（Rust → 前端）

| event | 目标 | payload |
| --- | --- | --- |
| `state-changed` | settings | `StatePayload` |
| `download-progress` | settings | `DownloadProgress`（可并发多个：engine 与各模型独立） |
| `update-progress` | settings | `{status:"downloading"\|"ready", received, total, percent}` |
| `toast` | settings | `{type:"success"|"error"|"info", message}` |
| `picker-data` | picker | `{text, programName, config:{skills,customSkills,compact,defaultTargetLang,searchEngine,suggestionsAvailable:boolean}}` |
| `picker-image` | picker | `{requestId, action, skillId, label, targetLang, clipboard, hint?}`（截图技能转结果面板；见 §10.5） |
| `capture-armed` | capture-* | `{index}`（overlay 窗口复用：新截图已就绪，页面重新初始化并拉取截图；见 §10.1） |
| `picker-hidden` | picker | `{}` |
| `translate-event` | picker | `{requestId, type:"chunk"|"error"|"done", text?, message?}` |

### 5.4 StatePayload

```jsonc
{
  "app": { "name":"Lexora", "version":"0.1.0", "platform":"windows", "packaged":true, "portable":false,
           "dataDir":"...", "modelsDir":"...", "logsDir":"...",
           "repoUrl":"https://github.com/monk233/lexora", "license":"MITNC-1.0",
           "locale":"zh",                 // 生效界面语言（zh|en，已解析 system）
           "languageSetting":"system" },  // 原始设置（system|zh|en），设置页回显
  "settings": { /* §4 */ },
  "engine": {
    "mode":"online", "ready":true, "hint":"", "providerLabel":"在线 · deepseek-chat",
    "onlineConfigured":true,
    "localState":"stopped",           // stopped|starting|ready|error
    "localModelFile":"", "localModelName":"", "localError":"", "engineAvailable":false
  },
  "models": [ {"file":"qwen2.5-1.5b-instruct-q4_k_m.gguf","name":"qwen2.5-1.5b-instruct-q4_k_m",
               "path":"...","sizeBytes":1117320736,"modifiedAt":1760000000000,"catalogId":"qwen2.5-1.5b"} ],
  "catalog": [ {"id":"qwen3.5-2b-q3-k-m","name":"Qwen3.5 2B Q3_K_M（翻译 / 通用 / 视觉）","description":"...","filename":"...",
                "sizeBytes":1117320736,"license":"Apache-2.0","languages":"多语言","recommended":true,"installed":false,"vision":true} ],
  "downloads": [],   // 正在进行的下载（可多个）
  "picker": {"visible":false,"pinned":false},
  "loginItem": {"supported":true,"enabled":false},
  "promptDefaults": {                       // 系统默认提示词，供设置页 textarea 预填
    "translate": "You are a professional translator. Translate the user's text into {target}. ...",
    "summarize": "You are a concise writing assistant. Summarize the user's text in {answer} in 3-5 key points. ...",
    "explain": "You are a knowledge assistant. Explain the user's text in {answer}: ..."
  }
}
```

`DownloadProgress`：`{kind:"engine"|"model", id, filename, received, total, percent, status:"downloading"|"verifying"|"failed"|"cancelled", error}`；同一时间可存在多个条目（不同模型并发下载，engine 也独立）。

### 5.5 PickerData.config

`{"skills":["translate","summarize","explain","polish","read","copy","search","custom-xxx"],"customSkills":[{"id":"custom-xxx","label":"提取关键词","icon":"sparkles"}],"compact":false,"defaultTargetLang":"auto","searchEngine":"google","locale":"zh"}`。customSkills 只下发已启用技能的元数据（不含 prompt）。`locale` 为生效界面语言（`zh|en`），picker 用它初始化 `shared/i18n.js`；空值不得把运行时重置为默认语言（§7.3）。

## 6. Rust 模块接口（已存骨架，按此实现）

### 6.1 `engine.rs`（T1，唯一公开接口；内部可拆 `engine/*.rs`）

```rust
pub struct EngineError { pub message: String, pub hint: String }
pub struct EngineStatus { mode, ready, hint, provider_label, online_configured,
                          local_state, local_model_file, local_model_name, local_error, engine_available }
pub struct TestResult { ok, latency_ms, models, model, error, hint }
pub struct ModelInfo { file, name, path, size_bytes, modified_at, catalog_id }        // camelCase 序列化
pub struct CatalogEntry { id, name, description, filename, size_bytes, license, languages, recommended, installed }
pub struct DownloadProgress { kind, id, filename, received, total, percent, status, error }

impl EngineService {
  pub fn new(paths: AppPaths, settings: Arc<SettingsStore>, logger: Logger) -> Self;
  pub fn status(&self) -> EngineStatus;
  pub async fn translate_stream(&self, text:&str, target_lang:&str)
      -> Result<BoxStream<'static, Result<String, EngineError>>, EngineError>;
  pub async fn assist_stream(&self, action:&str, text:&str)
      -> Result<BoxStream<'static, Result<String, EngineError>>, EngineError>;
  pub async fn followup_stream(&self, text:&str, previous:&str, question:&str, history:&[(String, String)])
      -> Result<BoxStream<'static, Result<String, EngineError>>, EngineError>;
  pub async fn custom_stream(&self, skill_id:&str, text:&str, target_lang:&str, program:&str)
      -> Result<BoxStream<'static, Result<String, EngineError>>, EngineError>;
  pub async fn polish_stream(&self, text:&str)
      -> Result<BoxStream<'static, Result<String, EngineError>>, EngineError>;
  pub async fn test_online(&self, base_url:&str, api_key:&str, model:&str, timeout_ms:u64) -> TestResult;
  pub async fn list_online_models(&self, base_url:&str, api_key:&str) -> Result<Vec<String>, EngineError>;
  pub fn installed_models(&self) -> Vec<ModelInfo>;
  pub fn catalog(&self) -> Vec<CatalogEntry>;
  pub fn download_state(&self) -> Vec<DownloadProgress>;
  pub async fn download_model(&self, app: tauri::AppHandle, id:&str) -> Result<ModelInfo, EngineError>;
  pub async fn install_engine(&self, app: tauri::AppHandle) -> Result<(), EngineError>;
  pub fn cancel_download(&self, id: Option<&str>);
  pub fn engine_installed(&self) -> bool;
  pub async fn start_local(&self) -> Result<(), EngineError>;
  pub async fn stop_local(&self) -> Result<(), EngineError>;
  pub async fn import_model(&self, path: PathBuf) -> Result<ModelInfo, EngineError>;
  pub fn remove_model(&self, file:&str) -> Result<(), EngineError>;
  pub fn models_dir(&self) -> &Path;
  pub fn engine_dir(&self) -> &Path;
}
```

实现要求：
- 在线：`{baseUrl}/chat/completions`，`stream:true`，SSE `data:` 行解析 `choices[0].delta.content`；非 SSE 响应按 JSON 兜底；超时/取消（abort）支持；错误映射中文 `message+hint`（401/404/429/5xx/网络/超时）。
- 本地：
  - `LocalRole::Translate` / `General` / `Vision` 共用 `settings.provider.local.selectedModel` 的手动选择。未选择时返回明确提示；缺少文件时提示安装对应模型，不回退到旧 Qwen2.5 或其他已安装 GGUF。
  - 用户手动选择唯一本地模型并持久化；硬件检测仅显示推荐标签和理由，不替用户选择。切换选择后需重启本地引擎。
  - 「停止」后 `local_desired=false`，后续请求**绝不自动启动**引擎，只返回「本地模型未启动」错误提示。所有本地 AI 任务复用用户手动选择的同一 Qwen3.5，不再按翻译与通用角色切换模型。
- 运行状态记忆：用户点「启动」成功后持久化 provider.local.keepRunning=true；点「停止」置 false；应用退出只停 llama-server，不改 keepRunning。下次启动若为 true 且引擎/模型已安装，后台自动恢复引擎（日志 `restoring local engine`）并通过 state-changed 刷新设置页与托盘。
  - 未安装当前设备引擎 → 错误提示下载对应 CPU/GPU 引擎；未安装模型 → 「下载/导入 GGUF」；启动前选空闲端口（TcpListener 127.0.0.1:0），设备来自 `provider.local.device`：CPU 用 `engine/llama-server.exe` + `-ngl 0`，GPU 用 `engine-vulkan/llama-server.exe` + `-ngl 99`；启动参数 `llama-server.exe -m <model> --host 127.0.0.1 --port <p> -c <ctxSize> -t <threads> -ngl <0|99> -np 1 -b 512 -ub 256 --no-warmup --no-webui`；视觉请求额外追加 `--mmproj <path>` 且 `-c` 至少 8192。轮询 `/health` 最长 90s，stderr 写 `logs/llama.log`。文字任务启动/复用不带视觉投影器的 server，首次视觉请求重启并加载投影器；之后文字请求复用该 server，不反复重启。
  - 性能模式与空闲卸载：`provider.local.lowResource=true`（界面显示「性能模式」，名称右上角通用 InfoTip 说明图标）时启动不恢复后台引擎；`keepRunning=true` 的首个本地请求自动唤醒（`local_desired=true` 并记录活动时间）。`idleTimeoutMinutes` 到期且无请求时停止 llama-server 释放全部模型内存/显存；`0` 表示不自动卸载；保留 keepRunning 与「启动」记忆，下次请求或点「启动」重新加载。请求开始与流式分块都会刷新空闲计时，长时间生成不会被误停。
  - 模型切换：`provider.local.selectedModel` 改变后，若本地引擎处于运行/加载状态（`keepRunning` 且 state 为 starting/ready），后台自动 restart_local 加载新模型并广播 state-changed；引擎已空闲停止或未启动时只清除已捕获的模型选择，下次请求用新模型加载。设置页提示「已切换模型，正在重启本地引擎」。
  - 孤儿进程与句柄：spawn 后把 PID 写入 `<data>/llama-server.pid`，并把子进程加入 `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` 的 Job Object，应用崩溃/被强杀时由系统回收；下次启动读取 PID 文件，仅当进程镜像路径与本应用 `engine/llama-server.exe` 或 `engine-vulkan/llama-server.exe` 一致才 TerminateProcess，之后删除文件。正常停止、启动失败与超时路径都会 kill + wait 回收句柄并删除 PID 文件。
- 提示词（系统默认值为英文，用户可在设置里逐个技能自定义，空字符串表示用默认）：
  - 翻译 system（普通任务）：`You are a professional translator. Translate the user's text into {target}. Write the entire translation in {target}. Output only the translation: no explanations, labels, notes or source text. Preserve paragraphs, lists, Markdown structure, code and placeholders; leave code and placeholders unchanged.`；单词/短语使用 `picker.prompts.wordLookup`，默认 `You are a careful dictionary assistant. ...`（词头、英文 IPA / 中文拼音、词性、至多 3 个义项、可选例句，释义使用目标语言）；算法按输入形态自动切换。`{target}`/`{language}` 替换为英文语言名（38 种翻译目标语言，如 Simplified Chinese / Traditional Chinese / Portuguese / Uyghur），自定义提示词若不含占位符则在末尾追加 `Target language: <name>.`。目标语言为 `auto` 时按原文语言互补解析（中文→英文、其他→中文），**与界面语言无关**（英文界面下英文原文仍译为中文）。
  - 总结 system：`You are a concise writing assistant. Summarize the user's text in {answer} in 3-5 key points. Preserve the central meaning without adding unsupported facts or repeating points.`
  - 解释 system：`You are a knowledge assistant. Explain the user's text in {answer}: start with one sentence stating the core meaning, add at most 3 necessary points and optionally one short example. Usually use 150-250 characters; simple content should be shorter. Avoid excessive background, repetition and unrelated detail.`
  - 图片解释 system：`You are a vision assistant. Explain the image in {answer} using Markdown: ...`（同样使用 `{answer}`；OCR 提示词无语言占位符，只逐字转录）。
  - `{answer}` 占位符：取值为本地语言的英文名（`settings.effective_language()`：`zh`→`Simplified Chinese`、`en`→`English`）。默认总结/解释/图片解释/追问系统提示词都用 `{answer}`；自定义提示词含 `{answer}` 时替换（`prompts::render_answer_language`），**不含时在末尾追加 `Answer language: <name>.`**（`prompts::answer_language_prompt`）。提示词模板本身保持英文，模型遵循更稳定。
  - 解释模式的单词/短语（候选词）走单词提示词，但词条释义语言取本地语言，而不是目标语言下拉；翻译模式的单词查询仍使用目标语言。`auto` 目标语言规则不受界面语言影响。
  - 文本截断：翻译取前 `picker.maxChars`；总结/解释取前 8000 字符；自定义提示词归一化后最多 4000 字符。
  - 自定义技能：从 `picker.customSkills` 按 id 查找（不存在/未启用返回明确错误），`prompts::render_custom_prompt` 把 `{text}`（选中文本）、`{target}`/`{language}`（目标语言英文名）、`{program}`/`{app}`（当前应用名，空为「未知应用」）替换进提示词；未知 `{...}` 原样保留；system 为渲染后的提示词，user 为选中文本；本地模型角色使用 General；流式事件与翻译一致。
  - 内置润色：`prompts::polish_messages(text, custom)` 优先使用 `picker.prompts.polish`，空则用 `DEFAULT_POLISH_PROMPT`（英文）；截断 `picker.maxChars`；General 角色；流式事件与翻译一致。
- 引擎下载：固定 `b13526`；CPU URL `https://github.com/ggml-org/llama.cpp/releases/download/b13526/llama-b13526-bin-win-cpu-x64.zip`（约 26MB，可用 `LEXORA_LLAMA_URL` 覆盖，解压到 `engine/`）；GPU（Vulkan）URL `https://github.com/ggml-org/llama.cpp/releases/download/b13526/llama-b13526-bin-win-vulkan-x64.zip`（约 30MB，可用 `LEXORA_LLAMA_GPU_URL` 覆盖，解压到 `engine-vulkan/`）。下载到 cache，zip 解压后把包含 `llama-server.exe` 的目录内容平铺到对应目录并写入 `.lexora-engine-tag`；旧引擎目录（b11851 或无标记）仍可运行，设置页提示更新。进度事件 `app.emit("download-progress", ...)`。
- 模型目录（仅六种 Qwen3.5，均使用 ModelScope）：
  | 模型 | 量化 | 能力 | 配套文件 |
  | --- | --- | --- | --- |
  | Qwen3.5 0.8B | Q4_K_M / Q3_K_M | 翻译 / 通用 / 视觉，手动选择 | 对应 mmproj-F16 |
  | Qwen3.5 2B | Q4_K_M / Q3_K_M | 翻译 / 通用 / 视觉，手动选择 | 对应 mmproj-F16 |
  | Qwen3.5 4B | Q4_K_M / Q3_K_M | 翻译 / 通用 / 视觉，手动选择 | 对应 mmproj-F16 |
  - Qwen3.5：`https://www.modelscope.cn/models/unsloth/Qwen3.5-{0.8B|2B|4B}-GGUF/resolve/master/<file>`；每个仓库的远程投影器名均为 `mmproj-F16.gguf`，本地按规格使用唯一名称，避免互相覆盖。
  - 许可证均 Apache-2.0；空下载 URL 跳过。Qwen3.5 的 `installed` 要求主文件和对应投影器都存在；主模型完成后继续下载投影器。
  - 本地模型迁移兼容：旧 Hy-MT2 和 Qwen2.5 文件不自动删除，仅作为「其他本地模型」显示并支持手动删除，不再提供内置下载、自动选择或推荐。所有本地 AI 任务使用 `provider.local.selectedModel` 手动选择的 Qwen3.5；未选择时本地 AI 不可用，追问建议与入口静默隐藏。
- 模型调用日志：`logs/model.log` 每次请求记录 call id、操作、provider、model、输入规模、开始、完成/失败/取消、耗时、分块数与输出字符数；不记录提示词或模型正文。`main.log`、`model.log`、`llama.log` 使用应用日志器，单文件写入达到 10MB 时滚动为 `.1`，只保留当前文件与一个最近分卷，更早分卷自动删除。
- SSE 空结果：若收到 `[DONE]`/EOF 但从未产生可见正文，必须返回错误，不能作为成功流结束。检测到仅 `reasoning_content`/`reasoning` 时提示推理模型可能耗尽最大输出 token；普通在线空响应提示重试、提高 token 或更换模型。单测覆盖 SSE 解析、空结果、URL 归一化、错误映射与 catalog 完整性。

### 6.2 `selection.rs`（T2，可拆 `selection/*.rs`）

```rust
pub struct PickerPayload { text, program_name, anchor_x, anchor_y, scale_factor, config: serde_json::Value } // camelCase
pub struct SelectionService {
  pub fn new(settings: Arc<SettingsStore>, logger: Logger) -> Self;
  pub fn start(&self, app: tauri::AppHandle);                 // 启动 rdev 钩子线程
  pub fn apply_settings(&self, settings: &Settings);          // 热更新
  pub fn set_picker_visible(&self, visible: bool);
  pub fn set_panel_pinned(&self, pinned: bool);
  pub fn last_selection(&self) -> Option<PickerPayload>;
  pub fn is_panel_pinned(&self) -> bool;
}
```

实现要求：
- `rdev::listen` 专用线程；回调只做状态判断 + channel send（<300ms）。触发方式包括鼠标与显式全局快捷键：
  - 抬起位移 ≥ 拖动阈值：拖动选词，触发 `TriggerSource::Mouse`；阈值取系统 `SM_CXDRAG`（默认 4 逻辑像素）在该鼠标位置显示器 DPI 下的物理值（`GetSystemMetricsForDpi`），不再写死 6px；同时记录鼠标按压/抬起期间光标是否为 `IDC_IBEAM`。
  - 抬起位移低于阈值：按多击处理（与上次释放同点 ± `SM_CXDOUBLECLK` 物理值 且间隔 ≤ `GetDoubleClickTime()` 时计数 +1），计数 ≥2 时触发 `TriggerSource::Click`，即双击/三击选词也能弹出工具栏；单次点击绝不触发 UIA。
  - 显式全局快捷键（`picker.hotkey`，默认 `Alt+C`，独立开关 `picker.hotkeyEnabled`）：通过 Win32 `RegisterHotKey` 监听，触发 `TriggerSource::Hotkey`，不受自动划词开关、`clipboardFallback`、`uiaOnlyApps` 与黑名单限制（仅过滤自身进程），在等待修饰键松开后可直接回退剪贴板取词。
  - 同文本 400ms 去重（显式快捷键跳过）；捕获进行中的新触发**不再丢弃**：动作线程照常入队，取词线程每次处理前把队列抽干只保留最新一次。
- 过滤：`picker.enabled=false`（仅自动鼠标触发）、自身进程（`std::process::id()` 对应 exe 名 `lexora.exe`）、黑名单进程（大小写/.exe 容错，显式快捷键跳过）、空文本。
- UIA 取词（移植 spike 代码，见 `E:\document\workspace\AIProjects\lingopick-spike\src\main.rs`）：`CoInitializeEx(MTA)` + `CoCreateInstance(CLSID_CUIAutomation8)` + `IUIAutomation2::SetConnectionTimeout(1500)/SetTransactionTimeout(1000)`；`GetFocusedElement` → TextPattern → `GetSelection` → `GetText(8192)`；失败按类型分类（`NoTextPattern` / `EmptySelection` / `Timeout` / `Unavailable`）：**只有 `EmptySelection` 重试 2 次（间隔 150ms，等待目标应用提交选区），`NoTextPattern` 立即放弃**；双击/多击触发（`TriggerSource::Click`）先检查鼠标位置元素的 UIA 控件类型，拒绝标题栏/按钮/树节点/标签页/滚动条/菜单项等非文本交互控件，且聚焦控件有有效边界矩形时要求双击点落在该矩形内（避免误读其他区域的旧选区）；无 TextPattern 时用 `ElementFromPoint(mouse)` 向上找最多 6 层；**每次取词在独立线程执行，recv_timeout(1500ms) 看门狗，超时放弃该线程（不 join）并返回失败**。
- 剪贴板回退（`picker.clipboardFallback`，默认开启）：自动路径**仅限鼠标拖选（`TriggerSource::Mouse`）、光标为 `IDC_IBEAM`、应用不在 `picker.uiaOnlyApps`（默认含 `explorer`、常见 JetBrains IDE、`devenv`、`excel`）且 UIA 为 `NoTextPattern` / `Unavailable` 时启用**；双击/多击、`EmptySelection`（UIA 已明确无选区）和 `Timeout` 不再合成复制键。发键前先做 60ms 静默观察防抖，若期间检测到用户已按键、移动点击/滚轮或按住修饰键/鼠标键则跳过回退。显式快捷键（`TriggerSource::Hotkey`，默认 `Alt+C`）绕过 `clipboardFallback` / `IDC_IBEAM` / `uiaOnlyApps` 限制，仅在 UIA 超时时放弃，并在等待修饰键松开后执行回退。合成快捷键使用 `VK_LCONTROL`/`VK_LSHIFT` + 扫描码 + 标记，钩子端按精确序列滤除自身合成按键，不误判为用户按键。读取阶段以 10ms 间隔先检查无锁 `GetClipboardSequenceNumber()`（不与前台应用抢剪贴板锁），忽略 `CF_HDROP` 文件/文件夹对象；等待/捕获期间若用户已按键或剪贴板序列号再度变化则**不覆盖/不恢复**用户剪贴板并跳过弹窗。快捷键按目标选择：终端目标发 `Ctrl+Shift+C`（Windows Terminal / JetBrains 终端 / mintty 的复制键，避免 `Ctrl+C` 打断正在运行的命令），其他应用发 `Ctrl+C`；终端判定 = 专用终端进程 `WindowsTerminal`/`conhost`/`mintty`/`alacritty`/`wezterm-gui`/`putty`/`Xshell`/`MobaXterm`/`Tabby`/`ConEmu`，或窗口类 `ConsoleWindowClass`/`CASCADIA_HOSTING_WINDOW_CLASS`/`mintty`。读取成功后且序列号未变时**把原剪贴板文本写回**；原剪贴板是图片/文件/图元（`CF_BITMAP`/`CF_DIB`/`CF_HDROP`/`CF_ENHMETAFILE`）时**仍会取词但不恢复**（无法以纯文本还原），日志注明。
- 全局快捷键独立开关：快捷键面板中 6 项全局快捷键（`picker.hotkeyEnabled`、`capture.hotkeyEnabled`、`quick.hotkeyEnabled`、`record.hotkeyEnabled`、`chat.hotkeyEnabled`、`notes.hotkeyEnabled`）均支持单独开启/关闭；关闭时立即注销系统 `RegisterHotKey` 但保留已保存的组合键，不隐藏对应面板。
- 失败可观测性：每次取词失败都写带前台程序名的 `WARN`（3 秒节流），成功日志带“应用：<进程名>”；不再按“没有选中文本”静默丢弃。
- 低级钩子回调内禁止阻塞：`DismissOnInput` 判定只读原子量（`picker_visible` / `toolbar_visible` / `panel_pinned` / `panel_open`），窗口可见性由 `windows.rs` 在 show/hide 时镜像到原子量；回调内不得调用 Tauri 窗口 API，否则超过 `LowLevelHooksTimeout` 会被系统摘钩。
- 锚点：鼠标物理坐标（释放点）；`scale_factor` 用 `win32::monitor_scale_factor(anchor_x, anchor_y)`；`config` 来自 settings 的 skills/compact/defaultTargetLang；随后调用 `crate::windows::show_picker(&app, &payload)`，并更新 `last_selection`。
- 外部点击隐藏：picker 可见且未固定时，全局左键按下若在 picker 窗口外 → `windows::hide_picker(&app)`；picker 内点击不隐藏。
- 不打断用户操作：picker 是 **非激活窗口**（`focusable: false`，`WS_EX_NOACTIVATE`），显示时不抢前台焦点，因此 Delete / Ctrl+C / Ctrl+X 等按键仍作用于用户原来的应用。未固定时，收到任意键盘输入、右键/中键 → `ActionRequest::DismissOnInput`，由动作线程自动隐藏工具栏；面板已固定时保持显示。**鼠标滚轮/触摸板滚动不隐藏工具栏**：滚轮事件照常送达光标下窗口（面板内滚动长内容，host 应用滚动页面），工具栏与功能面板保持显示。
- 隐藏时 `picker_hidden` 由 windows/main 层处理；本模块只负责判定。

### 6.3 `windows.rs` / `tray.rs` / `commands.rs` / `state.rs` / `main.rs`（T4）

- `windows::show_settings(app)`：显示/聚焦 settings（最小化还原）。
- `windows::show_picker(app, payload) -> bool`：按物理锚点 + 该显示器 scale 计算逻辑坐标，初始 440×56，`x = anchor/scale - 40`（限制工作区）、`y = anchor/scale + 12`，下方放不下翻到上方；clamp 到工作区；`show`（**不调用 `set_focus`**，picker 窗口配置 `focusable: false`）；`app.emit_to("picker","picker-data", payload)`；记录最近 payload 供 `picker_ready` 补发。
- `windows::resize_picker(app, w, h) -> Option<bounds>`：不再有 200–780×40–620 人工限制；非法/非正尺寸回退基础尺寸，合法值 1..=100000，位置 clamp 到**虚拟桌面**（所有显示器）内，面板可跨屏；设置 LogicalSize/Position 后返回最终 bounds。
- `windows::move_picker_by(app, dx, dy) -> Option<(f64, f64)>`：按逻辑像素 delta 移动 picker 窗口（结果面板标题栏拖动），clamp 到**虚拟桌面**（所有显示器）内，可自由拖到任意显示器，返回新的逻辑左上角坐标。
- `windows::hide_picker(app)`：隐藏 + 清空 pinned + emit `picker-hidden`。
- `is_picker_visible` / `picker_scale_factor`。
- tray 菜单：显示设置、启用划词（勾选，更新 settings）、本地引擎状态（未启动可「启动本地模型」）、退出。
- 主窗口（settings）关闭：`app.closeToTray=true` 则隐藏，否则退出（关闭事件在 main.rs 处理）。
- `picker` 窗口：blur 时若未 pinned 则隐藏；close 请求一律 prevent。
- 静默启动：双击 exe、开机自启都只在托盘挂载，不打开任何窗口；仅 `--show` 参数显式显示设置窗口。
- 应用退出：停 llama-server、停钩子、注销托盘。
- 单实例：第二次启动保持静默（不打开窗口）；第二次启动带 `--show` 时才显示设置窗口。
- 开机自启：`tauri-plugin-autostart`；portable（`PORTABLE_EXECUTABLE_DIR`）时 `supported=false`。
- 命令实现 §5.1/5.2；`update_settings` 后广播 `state-changed`、热更新 selection、刷新托盘。
- 翻译流：`picker_translate` 中 abort 旧任务，`spawn` 任务消费 `engine.translate_stream`，逐块 `emit_to("picker","translate-event", {requestId,type:"chunk",text})`，结束 `done`，错误 `error+message`；`picker_abort_translate` abort。
- 下载进度：把 `app.emit("download-progress", progress)` 传进 engine（engine 的 download 接口已收 AppHandle）。

### 6.4 `updater.rs`（自更新，Windows）

- 默认查询 `https://api.github.com/repos/monk233/lexora/releases/latest`（`User-Agent: Lexora/<版本>`，30s 超时）；测试可用环境变量 `LEXORA_UPDATE_API` 覆盖为本地 mock（覆盖时允许 http，仅本地测试使用）。应用启动 2 秒后由 Rust 后台静默检查一次，之后每 6 小时复查；发现较新版本时通过 Tauri notification 插件弹 Windows 系统通知，并把版本号写入数据目录 `update-notified-version` 去重。后台检查结果通过 `update-available` 推送设置页。自动检查失败不打断用户，手动检查仍显示错误。Release 正文按安全 Markdown 渲染，HTML 先转义，外链沿用 `open_external`。
- `UpdateInfo { currentVersion, latestVersion, hasUpdate, assetName, assetUrl, notes, publishedAt, sizeBytes }`（camelCase 序列化）；`version_is_newer` 按数字段比较，忽略 `v` 前缀与 prerelease/build。
- 资产选择：Release assets 中名称以 `Lexora-` 开头、含 `win-x64`、以 `.exe` 结尾的第一个；无资产时报错。
- `install_update`：重新 check → 校验 https（覆盖模式除外）→ 校验当前 exe 目录可写 → 流式下载到同目录临时文件（emit `update-progress`）→ 校验 MZ 头与大小 >1MB → 生成 `%TEMP%\lexora-update-*.ps1`（UTF-8 BOM，等待当前 pid 退出、把当前 exe 改名 `.old`、移动新 exe 到原路径、`Start-Process ... --show`，失败回滚并写 `update-error.log`）→ 隐藏窗口 spawn PowerShell → emit `ready` → 约 1.2s 后 `app.exit(0)`。
- 仅替换 exe，不动 exe 同级 `data/`；路径含空格/中文由脚本单引号转义处理。

### 6.5 脚本/CI（T4）

- `scripts/fetch-llama.ps1`：下载/解压引擎到 `src-tauri/../data/engine`（dev 用）或指定目录；支持 `-FromDir <已有llama.cpp目录>`；SHA 不校验但校验 zip 大小/解压后存在 llama-server.exe。
- `scripts/build-portable.ps1`：`npx tauri build --no-bundle` → 取 `src-tauri/target/release/lexora.exe`；复制为 `dist/Lexora-<version>-win-x64.exe`（单个 exe，不压缩、不打 zip；支持 `-SkipBuild`）。
- `scripts/release-notes.ps1`：从 `CHANGELOG.md` 对应版本小节生成排版化 Release 正文（缺失时退化为按 conventional-commit 分组的 git 提交列表）；`-OutputPath` 写出 Markdown。
- `.github/workflows/ci.yml`：仅 master/main 的 push 触发（PR 与非 master 推送不跑）；windows-latest，setup node 22 + Rust stable，`npm ci`（无 lock 则 npm install），`cargo test`，`tauri build --no-bundle`（不下载大模型）。
- `release.yml`：tag `v*` 触发；校验 tag 与 `tauri.conf.json` 版本一致，构建单 exe、生成 release notes、上传 exe 到 GitHub Release。

## 7. 前端规范（T3）

### 7.1 picker（复刻现有 UI）
- 从 `enterprise-ai-translator/electron/picker.html|picker.css|picker.js` 复制并改造：保留白主题工具栏、图标+文字、更多菜单、结果面板（标题/固定/关闭/语言选择）、loading 原文、流式译文、面板脚（朗读/复制/重试/停止，纯图标 + `title`）、错误面板、toast、Escape 层级、面板固定、内容自适应。
- 更多菜单只保留「在此应用中禁用」「划词设置…」「禁用划词工具」三项；不显示翻译服务状态块，也没有「关闭」项。
- 技能过多溢出时，溢出技能按顺序列在菜单顶部（技能项），其后用一条分隔线与「在此应用中禁用 / 划词设置… / 禁用划词工具」配置项隔开；菜单高度超出时可滚动。
- 工具栏宽度上限：普通模式 560px、compact 420px；超出宽度的技能收进更多菜单，避免窗口被屏幕边缘裁切。
- API 层换成 `web/shared/tauri-api.js`：
  - 实现 `window.pickerAPI`：`ready/onData/onHidden/close/pin/resize/dragPanel/copy/openSettings/translate/abortTranslate/onTranslateEvent/assist/customSkill/status/disableInApp/disableTool` 映射到 §5.2 命令与 §5.3 事件（`listen` 返回 unlisten）。
  - 翻译：`invoke("picker_translate", {requestId,text,targetLang})` 返回错误时展示错误面板；`translate-event` 处理 chunk/error/done。
  - 自定义技能：`invoke("picker_custom_skill", {requestId,skillId,text,programName})`，与翻译共用 `translate-event` 流与结果面板（Markdown、重试、复制、朗读、停止）；面板标题为技能名，目标语言控件隐藏。工具栏技能按钮图标来自 `LP.skillIconSvg`（内置技能用 `LP.SKILL_MAP[id].icon`，自定义用 icon），未知元数据回退 label=id/icon=sparkles。
  - 内置润色：`invoke("picker_polish", {requestId,text})`，与翻译共用流/面板（标题「润色」，语言控件隐藏）。
  - 内置搜索：读取 config.searchEngine，按 `LP.SEARCH_ENGINE_MAP[value].url + encodeURIComponent(text)` 生成 URL，`invoke("open_external", {url})` 后用系统浏览器打开并 `picker_close` 隐藏工具栏；无文本 toast 提示。
  - 结果区渲染 Markdown（安全子集，HTML 先转义）：标题、粗体/斜体/删除线、行内代码、代码块、有序/无序列表、引用、分隔线、表格、http(s) 链接（链接点击经 `open_external` 打开，不在 webview 内导航）；流式输出按 rAF 合并重渲染，用户向上翻阅时不强制滚到底部。
  - 朗读：优先使用「设置 → 工具服务」启用的 DeepSeek TTS（整段 WAV，经 `tools_tts` 返回 base64，前端转 `blob:` URL 播放并设置 `media-src 'self' blob: data:` CSP）；TTS 未启用、未选择 DeepSeek 服务商、无 Key、请求失败或 `audio.play()` 被拒绝时自动回退 `window.speechSynthesis`（Windows 系统语音）。无系统语音时提示「系统未安装可用的语音包：Windows 设置 → 时间和语言 → 语音」。朗读中再次点击是「停止朗读」，必须静默恢复按钮态，不提示失败（忽略 `interrupted`/`canceled` 错误），并释放当前 Object URL。快捷翻译与聊天回答复用同一 TTS 优先/系统回退策略；所有朗读图标通过共享 `SpeechIcon` 在加载/播放中显示四段错峰均衡器柱（`lx-speak-bar`），停止后恢复扬声器图标。
  - 面板脚按钮为纯图标（朗读/复制/重试/停止），名称只通过 `title` 与 `aria-label` 提供；无重试回调时隐藏重试，无 AI 流时不启用停止。所有 AI 流（翻译/总结/解释/润色/文字自定义技能/截图技能/继续提问）进行中启用「停止」：点击后先把请求标记为终止，再调用 `picker_abort_translate`（复用 `translate_task` 取消后端模型请求），已输出内容保留并追加「已停止生成」，之后的 chunk/error/done 一律忽略，重试入口保留。
  - 结果面板可通过标题栏空白处拖动整个工具窗口（`picker_drag_panel`，每次 mousemove 发送屏幕坐标差值的逻辑像素 delta）；按钮/语言下拉区域不触发拖动。
- 结果面板右下角提供缩放手柄：拖动调用 `picker_resize`（无最大限制；最小窗口 360×240，窗口位置 clamp 到虚拟桌面，可跨屏），尺寸写入 localStorage `lexora.panelSize`，下次打开沿用；手动调整后 `.panel` 填满窗口、内容自适应不再覆盖用户尺寸；双击手柄恢复自动大小。
- 面板模式（picker.panelMode）：`auto`（默认）固定宽度与滚动模式最小宽度一致，为 360px；窗口随内容自动变高，最大高度为 `min(当前屏幕可用高度-80px, 760px)`，隐藏缩放手柄；resize 合并为最多每 100ms 一次，且同一面板流式期间高度只增不减，避免闪烁；达到限高后 panel-body 隐藏滚动条并随流式内容自动滚到底部，用户向上滚动时暂停跟随，接近底部后恢复；`scroll` 使用固定窗口大小、可见滚动条，可拖拽缩放并记忆尺寸（不小于 360×240）。
- 面板粘滞与多表面：结果面板打开时后端 panel_open=true。面板已钉住时，新划词由一个独立临时 `picker-toolbar` 窗口显示，只更新暂存选区，不隐藏或中止面板；点击翻译、总结、解释、润色或文本自定义技能时才替换面板，朗读、复制、搜索、截图入口不立即替换，截图结果真正生成时才替换。面板未钉住时，新划词立即隐藏旧面板并显示新选区的工具栏。任意时刻最多一个结果面板。
- 工具栏胶囊在鼠标滚轮/触摸板滚动时自动隐藏；结果面板打开时 wheel 事件不隐藏面板。关闭结果面板时直接隐藏整个 picker（不再回退显示工具栏胶囊）。
- 面板尺寸与窗口一致：自动尺寸按可见 panel 高度计算，窗口底部不再有透明隐藏区；toast 显示在面板顶部覆盖，不额外占位。
- 继续提问/建议区为绝对定位的悬浮层，覆盖在面板正文底部、不占用布局高度；输入行与 chips 独立浮起；panel-body 动态留出底部 padding，保证末尾内容可滚动阅读。
- 所有 AI 文字/图片技能成功结果下方支持「继续提问」及最多 3 个模型动态生成的建议 chip，不使用固定预设；文字提交调用 `picker_followup`，图片调用 `capture_followup`，同一面板追加多轮流式问答（沿用 Markdown/复制/朗读/错误重试）。`picker_followup` / `capture_followup` 的 `previousAnswer` 始终传初始回答，`history` 传此前成功的问答轮次；初始回答独立保存，每轮成功后仅追加一组 `{question,answer}`，失败或重试不重复追加历史。
- `generate_followups` 根据 `skill`、原文 `source`、初始回答 `initialAnswer` 与多轮 `history` 生成建议。普通多轮追问保留最近 10 轮、单段最多 4000 字符、总文本预算 20000 字符；建议生成另用以下精简预算。图片建议使用文字上下文，图片追问仍携带原图。
- 动态追问时序：主回答收到首个非空 chunk 后启动建议预取；每次最多 3 条。主回答或本轮追问完成时，已有预取结果立即展示，否则最多等待 3000 ms；超时取消并静默丢弃迟到结果，不显示固定建议。该截止仅限制前端等待时间，不保证实机模型能在 3 秒内成功生成建议。多轮追问继续保留原文、初始回答与历史；建议生成另用精简上下文（原文和初始回答各最多 800 字符，最近 6 轮每段最多 500 字符，总计最多 3000 字符，输出最多 80 tokens），普通多轮追问预算保持不变。
- 在线建议使用已配置的在线模型；本地仅使用手动选择且完整安装的 Qwen3.5 本地模型。`picker-data.config.suggestionsAvailable` 在线按 API 配置判断，本地按所选模型与安装完整性判断；截图入口同样提供该字段。仅当字段严格为 `true` 时展示建议区与追问入口，否则静默隐藏、无提示、不调用建议模型。建议生成失败、取消或解析失败返回空列表，前端不显示错误。
- 建议 `requestId` 独立于主回答流，`cancel_followups` 取消对应任务；新 AI 请求等待旧建议取消。关闭、隐藏、换任务或切换语言使旧建议失效；迟到回包须同时通过会话、请求版本及轮次检查。同轮缓存建议，每轮成功回答后失效并刷新。
- 翻译使用两套提示词，由算法按输入形态自动切换，设置页都放在「翻译」技能下：`picker.prompts.translate` 处理整句/段落，`picker.prompts.wordLookup` 处理被判定为单个词或短语的输入；空值回退各自内置默认。解释技能同样按候选词切换（候选词使用单词提示词，其余用 `picker.prompts.explain`）。不用用户手动选模式，也没有独立的单词查询模式字段。截图与自定义技能使用各自提示词，不参与该切换。
- 候选判定是保守启发式：ASCII 1–40 字母（可含撇号/连字符）的单词，或 1–4 个汉字且不含常见句子标记（的/了/吗/呢/吧/我/你/他/她/它/是/在/把/被）的短词；带空格、标点、URL、下划线、camelCase 代码标识及更长文本走普通任务。候选不验证单词是否存在。
- 默认翻译提示词要求整段译入目标语言、只输出译文并保留 Markdown/代码结构；默认单词提示词要求 Markdown 词条：词头、读音（英文 IPA、中文带声调拼音）、词性与至多 3 个常见义项、可选 1 个短例，释义使用目标语言；`carzy` 等疑似错拼先提示可能拼错，不编造释义或读音。音标与拼音由模型生成，可能不准确。
- 解释默认一句核心含义、至多 3 要点、可选 1 例，通常 150–250 字（按本地语言计），简单内容更短；总结 3–5 点，润色只给结果，OCR 完整逐字转录且无解释长度限制。长度由提示词引导，不截断正文。解释/总结/图片解释与追问回答的语言由界面语言决定（§7.3）。
- `prompts::resolve_text_prompt(action, text, target, custom, word_lookup_prompt, answer_language)` 返回 `ResolvedPrompt { system, user, mode, prompt_source, prompt_version }`；`answer_language` 为生效界面语言代码（`zh`/`en`），模式为 translate/explain/summarize/word_lookup，来源为 default/custom，提示词版本为 **12**。日志直接使用解析结果，禁止自行重新分类。`default_prompts()` 暴露 translate/wordLookup/summarize/explain/polish 与截图动作默认提示词。
  - 目标语言下拉从 `LP.LANGUAGES`（38 种翻译目标语言）动态生成，不再硬编码 option。
  - 菜单「划词设置…」→ `invoke("picker_open_settings")`；「在此应用中禁用」「禁用划词工具」→ 对应命令。
- 初始尺寸 440×56，白色卡片边缘透明；`picker_ready` 在 DOM 就绪后调用一次。
- 截图结果面板（`picker-image`，见 §10.5）：复用文字技能面板的全部结构与功能（标题/钉住/关闭、语言控件仅 translate、Markdown 流式、朗读/复制/重试/停止、继续提问、resize grip），不新增截图专用面板；OCR 动作以纯文本渲染。

### 7.2 设置页（新建，简洁好用）
- 单窗口、原生标题栏、单页六张卡片（无侧栏/标签页）：**翻译服务**、**划词行为**、**快捷翻译**、**快捷键**、**应用与启动**、**关于**；「快捷翻译」卡片的内容与顺序见 §7.4。
- 翻译服务：
  - 分段控件「在线 API / 本地模型」立即保存 mode。
- 在线：预设下拉（DeepSeek/OpenAI/Moonshot/智谱/OpenCode Go/Ollama/LM Studio/自定义）、服务地址、API Key（**只写**：`type=password` 新 Key 输入框 + 「保存 Key」按钮，无显示/隐藏切换；已保存时显示「已加密保存 · 不可查看」标记与「清除」按钮，输入框始终为空）、模型名下拉（[拉取模型] 通过 `list_online_models` 拉取 `/models`，并保留「自定义模型…」手填兜底）、[测试连接]（显示延迟/模型列表/错误）、状态徽标。切换预设不清空已加密保存的其他服务商 Key（每个预设独立保存、切回恢复），只切换服务地址并清空模型名与模型缓存，**不自动填充模型名**；已知预设只填服务地址。OpenCode Go 预设（`provider.online.preset = "opencode-go"`）额外保存 `modelsBaseUrl = https://opencode.ai/inference/go/v1`（其 `/models` 与 `/chat/completions` 路径不同），发往该预设的所有请求自动附带 `x-opencode-session: lexora-<16位hex>` 请求头（进程内稳定，用于路由与 prompt caching）；客户端 `User-Agent` 固定为 `Lexora/<版本>`。`modelsBaseUrl` 为空时回退 `baseUrl`。
  - 本地：引擎下载、进度/取消与状态；已安装模型列表；唯一本地模型手动选择并保存；硬件推荐标签和理由；模型目录仅提供六种 Qwen3.5，支持并行下载及分别取消，视觉投影器随主模型下载；[导入 GGUF]、[启动]/[停止]、错误提示。未选择时所有本地 AI 任务不可用，不自动替选；切换选择需重启本地引擎。所有本地 AI 任务共用所选 Qwen3.5。停止后请求不自动启动；应用重启按 keepRunning 恢复运行状态。
- 划词行为：启用开关、紧凑模式开关（紧跟启用开关、右对齐）、面板模式（紧跟紧凑模式：滚动/自适应，保存 `picker.panelMode`）、技能开关 + 拖拽排序（无上下箭头）…（其余同前）。**技能按「文字技能 / 图片技能」两个 Tab 分类展示（第四轮修正）：文字技能 Tab = 内置文字技能 + 「截图」入口技能 + 自定义文字技能；图片技能 Tab = 单一列表（截图工具条全部有序条目：钉在桌面 / 形状 / 箭头 / 画笔 / 文字 / 序号 / 马赛克 / 提取文字 / 翻译 / 解释图片 / 长截图 + 自定义图片技能，顺序与开关保存 `picker.captureSkills`，可全部关闭；“翻译/解释图片”可编辑系统提示词 `picker.capturePrompts`，其余条目无提示词按钮；不再有「复制」条目）；文字技能 Tab 的「截图」行不带「图片」徽标**；两个分类各自独立开关与排序，Tab 内拖动只重排该分类并保留另一分类相对顺序）、每行显示技能图标（内置用 `LP.SKILL_MAP[id].icon`，自定义用自定义图标）、技能提示词编辑（行内展开 textarea，默认填充系统默认英文提示词，支持重置默认；translate 支持 `{target}` 占位符；支持 translate/summarize/explain/polish）、自定义技能管理（[添加技能] 打开内联表单：**图标选择器默认紧凑显示当前图标预览 +「更换图标」，点击展开 200 个 Lucide 图标 + 名称搜索过滤**；名称 ≤20、提示词必填 ≤4000、变量提示 `{text}/{target}/{language}/{program}/{app}`；支持编辑、删除二次确认）、搜索配置（搜索行「配置」按钮展开 Google/百度/Bing，保存 `picker.searchEngine`）、默认目标语言（auto 显示「自动识别」，共 38 种语言）、黑名单 chip 输入（回车添加/可删除）。截图快捷键可配置（见 §10.4）。恢复默认设置保留自定义技能与已下载模型/引擎。「开机自启」「关闭窗口后驻留托盘」两个开关行与划词开关一致：标签/开关垂直居中、开关靠右。
- 快捷键（第二轮反馈起独立成卡片，不再放在「划词行为」内）：卡片头「快捷键」+ 说明「配置 Lexora 的全局快捷键。」；内含「截图快捷键」录制器——显示当前组合（如「Win + Shift + X」），点击后提示「请按下新的快捷键…（Esc 取消）」，按下「修饰键 + 主键」即调用 `capture_set_hotkey` 保存并立即生效；Esc 取消；冲突时内联提示并保留旧值；「恢复默认」还原 `Win+Shift+X`；保存 `capture.regionShortcut`。同一卡片在截图快捷键之后还有「呼出快捷翻译」录制器：默认显示 `Alt + Space`，录制/取消/冲突提示与截图快捷键一致（冲突时内联提示并保留旧值），「恢复默认」还原 `Alt+Space`，保存走 `quick_set_hotkey`。
- 应用与启动：开机自启（portable 不支持时置灰说明）、关闭窗口后驻留托盘、界面语言（跟随系统 / 简体中文 / English，保存 `app.language`，选择后立即重新渲染各窗口文案，不重启）、打开数据/模型/日志/引擎目录、退出程序。
- 关于：版本、Tauri/Rust 版本、MITNC-1.0（MIT + NO CLAUDE License）、GitHub 链接、引擎与模型状态。
- 关于 → 检查更新：按钮调用 `check_update`；有新版本时展示版本号/更新说明（截断）/大小/发布时间，并提供「下载并更新」「稍后」；下载中显示进度条（`update-progress`），完成后提示「应用即将重启」；失败展示可操作错误与 hint。更新过程替换当前 exe 并自动重启（`--show` 打开设置）。
- 交互：改动即自动保存（文本 500ms 防抖），顶部短暂「已保存」；错误内联不弹模态；下载进度实时更新。
- 视觉：系统字体栈 `Segoe UI`/`Microsoft YaHei UI`；背景 `#f6f7f9`，卡片白 + 1px `#e5e7eb` 边框 + 12px 圆角；主色 `#4f46e5`；支持 `prefers-color-scheme: dark`；控件高 32–36px；不用渐变/大阴影。
- 安全：HTML 带 CSP（`default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'`），无内联脚本；外链经 `open_external`。

### 7.3 界面多语言（i18n，无构建步骤）

- 运行时 `web/shared/i18n.js`：在 `shared/constants.js` 与语言包之后、页面脚本之前加载（普通 `<script>`，不引入打包器）。暴露 `LP.t(key, params)`（当前包 → `en` 包 → key，`{name}` 插值）、`LP.i18n.init(locale)`、`LP.i18n.setLocale(locale) -> bool`（未知值返回 `false` 且不切换）、`LP.i18n.currentLocale()`、`LP.i18n.applyStatic(root)`。所有 DOM 访问都有 `typeof document` 守卫，Node 单测可直接 `vm` 加载。
- 语言包 `web/shared/messages.zh.js` / `web/shared/messages.en.js` 挂到 `LP.messages.zh|en`；两包 key 集合必须完全一致（由 `web/i18n.test.cjs` 校验），新增文案必须同时加入两个包；缺失 key 回退英文包再回退 key 本身。
- 静态文案用 `data-i18n`、`data-i18n-html`、`data-i18n-title`、`data-i18n-aria-label`、`data-i18n-placeholder` 标记，由 `init()` / `applyStatic()` 统一替换。HTML 里写死的英文文案只是初始化前的占位符（pre-init placeholder），运行期以语言包为准。
- 动态/格式化文案（状态、错误、toast、带变量的标题）调用 `LP.t(key, params)`；语言变化后页面必须重新渲染依赖语言的动态内容（如结果面板标题、目标语言下拉选项、技能名回退文案），不能只靠首次 `applyStatic`。
- 语言注入：设置页读 `StatePayload.app.locale`（生效语言）与 `app.languageSetting`（下拉回显）；划词/截图结果 picker 读 `picker-data.config.locale`（`picker-image` 路径回退 `data.app.locale`）；`capture-*`、`pin-*`、`longshot`、`longshot-bar` 窗口由 Rust 在 URL 追加 `lang=<zh|en>`，页面从 `<html lang>` / `location.search` 取首帧语言；语言变化时重建/刷新这些窗口或重新应用 `setLocale`。
- 快捷翻译窗口（`quicktranslate`）：`quick_ready` 返回 `locale`（`zh|en`，已解析 `system`），面板启动/显示刷新配置时据此调用 `LP.i18n.init(locale)`；首帧先按 `<html lang>`（其次 `navigator.language`）猜测，后端语言到达后覆盖。设置页切换语言后，Rust 向该窗口 `emit_to("quicktranslate", "quick-locale", {locale})`，窗口隐藏时也送达，面板收到后立即 `setLocale` 并重渲染依赖语言的动态文案（不改写已输入的原文/译文）。
- 语言名统一走 `LP.languageLabel(code)`（`language.<code>` key）：翻译目标 38 种、快捷翻译源语言下拉额外 28 种（`SOURCE_LANGS` 超出 `TARGET_LANGS` 的部分）都在两个语言包中有对应名称，未知代码回退大写代码；语言变化后下拉选项与历史/检测结果显示随之刷新。
- 首帧猜测仅用于避免错误语言闪一下：`<html lang>` 优先于 `navigator.language`，后端语言到达后以 `init()` 覆盖。
- 切换语言立即生效、无需重启；`system` 只在后端解析，前端只接收 `zh|en`。

### 7.4 快捷翻译面板（quicktranslate）

详细契约见 [quick-translate.md](quick-translate.md)。摘要：

- 独立窗口 label `quicktranslate`（`quicktranslate.html`），默认隐藏；全局快捷键默认 `Alt+X`（设置 `quick.hotkey`，可改；schema 16 迁移旧默认 `Alt+Space`），按下切换显隐；`Esc` 与关闭按钮只隐藏窗口，失焦不隐藏；隐藏时中止进行中的流。
- 窗口为**无边框透明浮层**（decorations false / transparent true / shadow false），白色圆角卡片 + 顶栏拖动；高度由渲染端按内容自适应并调用 `quick_resize`（高 clamp `[420, min(760, 屏幕可用高度-80)]`，宽固定 900，两栏内部滚动且滚动条隐藏）；顶栏空白可拖动窗口（`quick_drag_panel`）。
- 命令：`quick_ready` / `quick_open` / `quick_hide` / `quick_pin` / `quick_set_hotkey` / `quick_set_source_lang` / `quick_set_target_lang` / `quick_translate`（携带 `sourceLang`）/ `quick_abort_translate` / `quick_history_list` / `quick_history_delete` / `quick_history_clear` / `quick_copy` / `quick_open_settings` / `quick_resize` / `quick_drag_panel`；`quick_ready` 额外返回生效语言 `locale`（见 §7.3）。
- 事件：`translate-event`（chunk/error/done，定向 `quicktranslate` 窗口，done 带 `elapsedMs`）、`quick-show`、`quick-locale`（`{locale:"zh"|"en"}`，界面语言切换时推送，窗口隐藏时也送达）。
- 设置 schema 11：`quick` 块由 0.4.2 的 schema 10 引入，合并后 schema 11 = 10 + `app.language`；字段为 `quick: {enabled, hotkey, sourceLang, targetLang, prompt, wordLookupPrompt, pinned}`，目标语言 38 种（不含 auto），源语言为 `auto` + 38 种 + 常见补充语言（`SOURCE_LANGS`）。
- 源语言：下拉默认「自动识别」，可显式选择并记忆；自动识别用离线检测（`whatlang`，低置信/短文本回退脚本启发式），历史里的 `sourceLang` 恒为实际解析语言（不再把拉丁语系统一判成英语）。
- 翻译历史 `<data>/quick-history.json`：最多 500 条、最新在前；`quick_translate` 正常 `done` 后写入（取消/失败不写）。
- 提示词分两套：`quick.prompt`（段落/长句）与 `quick.wordLookupPrompt`（单词/短语），空时分别使用 `DEFAULT_QUICK_TRANSLATE_PROMPT` / `DEFAULT_QUICK_WORD_TRANSLATE_PROMPT`；均支持 `{source}` / `{target}` 占位符（语言英文名），按输入自动切换词条/段落模式。
- 渲染端：双栏（原文输入 / 流式 Markdown 译文）、源/目标语言下拉、字数、`Ctrl+Enter`、停止/重试、复制与朗读为图标按钮（悬浮显示名称）、耗时为秒并按界面语言格式化（`耗时 1.1 秒` / `Took 1.1s`）、Pin、历史浮层（搜索/单条删除/清空/回填）。
- 设置页卡片顺序：翻译服务 → 划词行为 → **快捷翻译 → 快捷键** → 应用与启动 → 关于；「快捷翻译」卡片含启用开关、两个提示词编辑区（段落/单词，可重置）、清空历史；**呼出快捷键统一放在「快捷键」卡片**（截图快捷键之后，录制/冲突提示/恢复默认，保存走 `quick_set_hotkey`）。
- 界面文案：快捷翻译面板与设置页「快捷翻译」卡片的用户可见文案均由 `web/shared/messages.zh.js` / `messages.en.js` 提供，与 §7.3 其他窗口一致，随界面语言即时切换、无需重启；面板通过 `quick_ready.locale` 初始化、监听 `quick-locale` 事件重渲染，源/目标语言名称取自 `language.<code>` key。其**输出语言**仍由目标语言下拉决定，与界面语言无关。

## 8. 验收


- 自动更新：mock Release（新版本 + exe 资产）下「检查更新」显示新版本信息；「下载并更新」下载到同目录临时文件、替换当前 exe 并自动重启新版本；当前版本目录不可写、下载无效、无 win-x64 资产时给出可操作错误。
- `cargo test`（设置、SSE、catalog、日志脱敏等纯函数）通过。
- `cargo check` 无错误；`npx tauri build --debug --no-bundle` 产出 exe。
- 启动 exe：静默启动、托盘出现、不弹窗口；`--show` 才显示设置；拖选/双击/多击选词在某应用触发 picker；picker 菜单/面板/固定可用（菜单不含服务状态与关闭项）；划词触发不再依赖全局快捷键（截图与呼出快捷翻译的全局快捷键见 §7.2 / §7.4）。
- picker 不干扰操作：弹出后前台窗口仍是原应用，Delete/Ctrl+C/Ctrl+X 正常生效；未固定时按任意键、右键自动隐藏工具栏，但鼠标滚轮/触摸板滚动**不会**隐藏；结果面板可用标题栏拖动窗口位置；面板内长内容可滚动阅读；朗读中再次点击为停止且不报错；AI 流进行中点击「停止」立即结束生成、保留已输出内容并显示「已停止生成」。
- Markdown：翻译/总结/解释结果按 Markdown 渲染（标题、列表、代码块、引用、表格、链接等），HTTPS 链接通过 `open_external` 打开；HTML 注入被转义。
- AI 输出统一流式：翻译、总结、解释、润色、自定义技能都通过 `translate-event` 增量渲染（不是等完整结果后一次性显示）。
- 自定义技能：设置页新增/编辑/删除后，picker 工具栏立即出现对应按钮（图标+名称），点击后流式返回、面板标题为技能名；提示词变量在后端替换；空提示词/非法 id 被后端归一化丢弃；未启用技能被点击时返回明确错误；图标可从 200 个 Lucide 图标中选择（旧 12 key 兼容）。
- 内置润色：工具栏「润色」流式返回 Markdown，默认英文提示词；设置页可编辑/重置；本地走 General 模型。
- 内置搜索：工具栏「搜索」按 `picker.searchEngine` 打开系统浏览器搜索选中文本（Google/百度/Bing，URL 编码正确）；设置页可切换引擎。
- 设置迁移/重置：version 1 旧配置升级后自动补上润色与搜索且保留 custom 技能；`reset_settings` 后自定义技能定义与启用状态仍在。
- 设置页：在线模型可按 `/models` 拉取并下拉选择；切换服务商预设会清空上一预设的 Key/模型且不自动填模型名；技能可拖拽排序（设置窗口 `dragDropEnabled: false` 保证 Windows 上 HTML5 拖拽可用）；技能列表显示图标；自定义技能可增删改；技能提示词可编辑与重置（默认英文）；默认目标语言显示「自动识别」；不再有文字技能全局快捷键；本地模型支持手动选择。
- 本地模型目录仅提供 Qwen3.5 0.8B / 2B / 4B（各有 Q4_K_M / Q3_K_M），均从 ModelScope 下载；翻译、通用与视觉共用手动选择，硬件推荐不替选。
- 提示词生效：自定义提示词保存后，下一次翻译/总结/解释请求使用自定义 system prompt；空值回退系统默认。
- 在线模式：填 mock/真实 OpenAI 兼容服务后「测试连接」成功；picker 翻译流式显示。
- 本地模式：安装引擎 + 下载完整 Qwen3.5、手动选择后启动成功，翻译流式返回；总结/解释可用；未选择时明确提示，切换选择后重启生效。
- 截图（§10）：快捷键开图无黑屏 loading；选区内拖动可平移、手柄可缩放；工具条与划词工具条同为白色主题；点击提取文字/翻译/解释图片/图片技能后截图关闭、图片入剪贴板、picker 结果面板流式输出且具备朗读/复制/重试/停止/继续提问；本地安装完整并手动选择 Qwen3.5 后可解释图片；设置页可录制截图快捷键并立即生效、冲突时提示。
- 截图第二轮（§10.7/§10.8）：连续截图复用 overlay 窗口、无重建延迟与闪烁；提取文字默认走视觉模型（日志路径可见），视觉不可用才回退 Windows OCR；设置页快捷键为独立卡片；全屏选区内拖拽直接开始新框选。
- 构建 release：`scripts/build-portable.ps1` 产出单个 `dist/Lexora-<version>-win-x64.exe`；双击运行后静默驻留托盘，数据写入 exe 同级 data/；Release 正文由 `scripts/release-notes.ps1` 生成排版化 changelog。
- 界面语言（schema 11）：设置 → 应用与启动切换 English / 简体中文后，`system` 在中文区域显示简体中文、英文区域显示英文，无法判断回退英文；设置页（含「快捷翻译」卡片）、工具栏、结果面板、截图工具条、长截图、钉图与快捷翻译面板文案立即更新且无残留旧语言；`settings.json` 中 `version` 为 11、`app.language` 保存原始设置值，schema 10 及更旧配置升级不丢提示词、技能与 `quick` 块。
- AI 语言：界面为英文时解释/总结/图片解释/追问回答与解释模式词条释义为英文，界面为中文时为简体中文；自定义提示词不含 `{answer}` 时末尾追加 `Answer language: <name>.`；`auto` 翻译目标仍为中文→英文、其他→中文，不受界面语言影响。


## 10. 截图（v0.2.3 第三轮反馈，权威契约）

历史轮次：v0.2.1 无黑屏/白色工具条/面板化/本地视觉/可配置快捷键；v0.2.2 复用+透明+JPEG 性能、全屏拖拽语义、快捷键独立卡片、VL 文字提取。
本轮（第三轮反馈）：截图不再关闭设置/工具面板窗口；设置页图片技能与文字技能分 Tab；提取文字恢复流式输出；图片翻译可切换目标语言并修正源/目标语言显示。

### 10.1 快速启动、无闪烁（overlay 复用 + 透明窗口 + 并行预编码）
目标：把「按快捷键 → overlay 可见」压到 ~300ms 级别，且任何一帧都不出现黑白闪烁。

- **overlay 窗口复用**：`capture-<index>` 窗口第一次截图时创建，之后 `capture_close`/技能执行**只隐藏不销毁**；下次 `start_capture` 若显示器数量与几何一致则直接复用（webview 常驻 = 省掉冷启动/窗口创建）。显示器布局变化（数量/坐标/尺寸）时才销毁重建。
- **窗口透明**：`create_capture_window` 使用 `transparent(true)` + 透明背景色 + `shadow(false)`、`visible(false)`；页面 body/根容器背景透明，只在 `<img>` 与遮罩层上绘制。避免 `show()` 首帧白底/黑底闪烁。
- **不隐藏自身窗口、且拍进截图（第五轮修正）**：截图期间设置窗口与划词工具面板保持打开，**并会被包含在冻结截图里**（用户明确要求；不做窗口排除、不隐藏）。唯一在此之前执行的是隐藏上一轮遗留的 overlay 窗口。
- **输入抑制**：截图进行中 `SelectionService::set_capture_active(true)`；此状态下 picker 的 blur-hide 与全局钩子的 dismiss/outside-click 一律忽略，避免截图过程把工具面板/面板关掉。`capture_close`/`capture_skill`/`capture_copy` 结束时置回 false。
- **并行预编码**：`start_capture` 先清 Session 并确保 overlay 已创建（webview 在后台开始加载），随后 `xcap` 抓取所有显示器，`spawn_blocking` 并行把每块屏编码为 **JPEG data URL（质量约 85）** 存入 `Session`。JPEG 替代 PNG：编码、IPC、webview 解码均快数倍，overlay 只用于显示；裁切/OCR/视觉请求始终从内存里的原始 `RgbaImage` 取像素，无损。
- **arm 事件**：抓屏完成、`Session` 就绪后，Rust 向每个 overlay 窗口 emit `capture-armed {index}`；页面收到后重新初始化（重置选区/面板/错误状态）并拉取 `capture_monitor_info`。页面首次加载时同样主动拉取（配合 8–10s 轮询直到 Session 就绪）。页面身份**只取自身 URL 的 `monitor`**：监听器必须把 target 固定到当前窗口（`{ kind: "WebviewWindow", label }`），且不得用事件 payload 覆盖自己的 index——Tauri 的默认 `Any` 监听也会收到发给其他 overlay label 的 `emit_to` 事件。
- `<img>.onload` 后计算尺寸、渲染 UI，并调用 **`capture_ready(index)`**；Rust 收到后 `show()` 对应 overlay（index 0 同时 `set_focus`）。
- 兜底：Rust 在 `start` 后 2500ms 只 `show()` 尚未 `capture_ready` 的 overlay（`ready_monitors` 按显示器记录；单个健康 overlay 不会掩盖另一个未就绪的显示器）。
- overlay 页面**不显示**任何全屏 loading；仅当图片加载失败时显示白色错误条（重试/关闭）。抓屏期间窗口保持隐藏，因此没有黑屏过程。
- 隐藏的 overlay 窗口不参与合成，因此抓屏不会把上一张截图/工具条拍进去；被 `WDA_EXCLUDEFROMCAPTURE` 排除的自身窗口也不会被拍进去。

### 10.2 overlay 交互（QQ 式选择阶段 + 编辑阶段）
- **全局物理选区**：选区以虚拟桌面**物理坐标**（`state.selection`）为准，因此可以跨多个显示器框选，也可以在编辑阶段跨显示器移动/缩放。每个 overlay 只渲染与本屏相交的片段（遮罩镂空、四条边只画真正落在本屏的边、8 个手柄只显示落在本屏的），所有 overlay 通过 `capture-selection-state` 广播同步（`{phase, rect, owner}`，28ms 节流）。工具栏/尺寸标签/hint 只出现在选区右下角所在显示器（owner）。
- **选择阶段（进入截图后的默认状态）**：无选区、无工具栏；整屏暗遮罩，鼠标所在窗口自动吸附高亮（`capture_hover_at` 按 z-order 取顶层窗口，优先 DWM 扩展边框；排除本进程/桌面/任务栏/工具窗/最小化/cloaked/空标题/过小窗口）。鼠标可自由跨显示器移动：每个 overlay 只高亮与本屏相交的部分，物理坐标用 `capture_monitor_info` 的显示器原点换算到本屏 CSS；鼠标离开本屏（`mouseout`）时清除本屏吸附。
- **QQ 取色放大镜**：选择/编辑阶段鼠标旁跟随一个组件——上方 15×15 物理像素放大（最近邻 + 网格 + 中心高亮框），下方显示物理坐标 `(x, y)`、色值 `#RRGGBB` 与「按 C 复制色号」；`C` 通过 `capture_copy_text` 写入剪贴板并提示「已复制」。键盘焦点只落在一个 overlay 上，而鼠标可以停在另一台显示器，因此 `C` 由焦点页通过 `capture-copy-color` 广播给所有 overlay，只有**当前显示放大镜**的页面执行复制（无需先点击那块屏幕）。靠近屏幕边缘自动翻转/夹紧，鼠标在工具栏/颜色面板/标注工具激活时隐藏。
- **确认选区**：单击 = 选中吸附窗口（整个窗口矩形，可跨屏），单击空白桌面/任务栏 = 当前显示器全屏；两者都会显示工具栏并进入编辑阶段。拖动超过 4 CSS px = 自由框选（预览框 + 尺寸标签，可跨屏），松开后显示工具栏；全局坐标按 `capture_layout` 的虚拟屏 bounds clamp。
- **编辑阶段**：选区按全局裁切，跨屏时由 Rust `crop_global` 逐显示器拼接（未覆盖的屏幕间隙填黑）；标注与长截图只支持单显示器，**跨屏选区时这两类按钮自动禁用**（标注工具 disabled，长截图提示不支持）。
- **选区内拖动平移**：`mousedown` 落在本屏可见片段内（工具条/手柄除外）→ move 模式；`mousemove` 用全局坐标平移矩形、尺寸不变、clamp 到虚拟屏 bounds；松开后广播最终矩形并按右下角重新选 owner。
- **全屏选区例外**：当本屏片段已经铺满整个视口（没有平移空间）时，选区内 `mousedown` 直接进入「重画」模式（按下即开始新的框选）。
- 选区外 `mousedown` 拖动 = 重画；8 手柄 resize；最小 8×8 物理像素；Esc/取消关闭；右键菜单阻止默认。
- **跨屏互斥**：任一 overlay 开始新选择时广播 `capture-selection-state {phase:"selecting", rect:null}`，其他 overlay 丢弃自己的选区与标注、回到选择阶段。
- hint：选择阶段「点击窗口选择 · 拖动框选 · Esc 取消」；编辑阶段「拖动选区移动 · 拖动边角调整 · Esc 取消」，3.2s 后淡出。
- 紧凑模式（`picker.compact`）同样作用于截图工具条：只显示图标、隐藏文字标签。
- 工具条样式与 `picker.css` 的 `.toolbar` 完全一致（白色卡片）：白底 `#fff`、1px `#e2e8f0`、圆角 12px、按钮高 32、字号 12.5、文字 `#475569`、hover `#f1f5f9`、主色 `#4f46e5`、取消按钮红色 `#dc2626`；阴影收敛（参考 picker `--shadow-float`）。尺寸标签/hint/toast 同样白色主题。
- 工具条条目：**可配置按钮全部按设置 `picker.captureSkills` 顺序渲染**——本地工具（钉在桌面/形状/箭头/画笔/文字/序号/马赛克/长截图）、AI 动作（提取文字/翻译/解释图片）与**已启用的自定义图片技能**（custom-*，图标/名称来自技能定义，点击=以 `action:"custom"` 执行该技能）；preset 图片技能（若有）显示在最前且不重复。撤销/重做/取消/确认固定显示（确认在最右，绿色）：确认 = 裁切图写入剪贴板并退出截图（`capture_copy`），取消 = 直接退出。所有可配置条目都可关闭，此时只显示撤销/重做/取消/确认。
  - 「复制」→ `capture_copy`：裁切图写系统图片剪贴板并关闭全部 overlay（不打开面板）。
  - 「提取文字」「翻译」「解释图片」、preset 图片技能 → `capture_skill`（见 10.3）；Rust 关闭 overlay 并打开 picker 结果面板，**不允许出现截图框选与面板同时显示**。

### 10.3 命令契约（替换旧 `capture_ocr` / `capture_ai`）
| command | args | 返回 |
| --- | --- | --- |
| `start_capture` | `{presetSkillId?}` | `{ok, monitors, error?, hint?}` |
| `capture_monitor_info` | `{index}` | `{ok, dataUrl, width, height, x, y, index, preset?, error?, hint?}`（dataUrl 为 JPEG；width/height 为物理像素原始尺寸；x/y 为显示器物理原点，供窗口吸附坐标换算） |
| `capture_hover_at` | `{x, y}` | `{ok, rect: {x, y, width, height} \| null}` — 物理坐标下最顶层可吸附窗口（QQ 选择阶段）；无截图会话时 rect 恒为 null |
| `capture_cursor` | — | `{ok, x, y, active}` — 物理光标位置 + 当前是否有截图会话 |
| `capture_layout` | — | `{ok, monitors:[{index,x,y,width,height}], bounds:{x,y,width,height}}` — 物理显示器布局（跨屏选区 clamp/owner 判定）；无会话时 `ok:false` |
| `capture_copy_text` | `{text}` | `{ok, error?, hint?}` — 写文本剪贴板（放大镜「C」复制色号） |
| `capture_ready` | `{index}` | `{ok}` — overlay 图片已绘制，显示窗口 |
| `capture_copy` | `{index, rect, annotations?, globalRect?}` | `{ok, error?, hint?}` — 裁切图入剪贴板并隐藏 overlay；`globalRect`（物理虚拟屏矩形）存在时跨屏拼接裁切 |
| `capture_skill` | `{requestId, index, rect, action, skillId?, targetLang?, annotations?, globalRect?}` | `{ok, clipboard, error?, hint?}` |
| `capture_pin` | `{index, rect, annotations?, globalRect?}` | `{ok, id, width, height, error?, hint?}` — `globalRect` 时钉跨屏拼接图 |
| `capture_retry` | `{requestId, targetLang?}` | `{ok, error?, hint?}` — 用上一张截图重跑当前动作；`targetLang` 仅对 translate 生效（切换目标语言） |
| `capture_followup` | `{requestId, question, previousAnswer, history:[{question,answer}]}` | `{ok, error?, hint?}` |
| `capture_close` | — | `{ok}` — 隐藏 overlay 窗口（保留复用）+ 清空 Session + 结束 capture_active |
| `capture_set_hotkey` | `{shortcut}` | `{ok, shortcut, error?, hint?}` — 见 10.4 |

- 事件：`capture-armed {index}`（Rust → capture-*）在每次 `start_capture` 抓屏完成后发送，用于复用窗口的重新初始化（见 10.1）。
- `action`：`"ocr" | "translate" | "explain" | "custom"`；`custom` 必须是已启用的 `kind=image` 自定义技能，否则同步返回明确错误。
- `capture_skill` 行为（顺序固定）：
  1. 从 Session 裁切矩形（无效则错误）；
  2. 把裁切图写入系统图片剪贴板（失败时 `clipboard=false`，流程继续）；
  3. 保存 `LastCapture { image, action, skillId, targetLang, label, ocrText:None }` 供重试/追问；
  4. `windows::hide_capture_windows`（隐藏复用）；`windows::show_picker` 以**选区右下角的物理坐标**为锚点显示 picker（`text=""`、`programName="截图"`、config 同划词 picker）；设置/工具面板不隐藏（见 10.1）；
  5. emit `picker-image`（见 10.5）；
  6. 立即返回 `{ok:true, clipboard}`；
  7. 后台流式任务（注册到 `state.translate_task`，遵循 picker 的「同时只有一个流」与 abort 逻辑）：
     - `ocr`：**视觉模型转写并流式输出**——`engine.vision_stream(data_url, DEFAULT_OCR_PROMPT)` 的 chunk 原样逐块 emit（不再收集后一次性输出），结束后 `done` 并把全文缓存到 LastCapture.ocrText；视觉不可用、或首个 chunk 之前失败/输出为空 → 回退 Windows OCR（单 chunk 全文 + done）；
     - `translate`：先用视觉模型转写（收集完整文本，缓存到 LastCapture.ocrText；不可用/失败回退 Windows OCR）→ `resolve_target_lang` 得到实际目标语言 → 先 emit `translate-event {type:"target", targetLang}`（picker 用它显示真实目标语言）→ `engine.translate_stream(text, target)` 流式；
     - `explain`：`engine.vision_stream(image_data_url, DEFAULT_EXPLAIN_IMAGE_PROMPT)`；
     - `custom`：`engine.vision_stream(data_url, render_image_prompt(skill.prompt, target))`；
     - 事件统一为 **`translate-event`**（`{requestId, type:"chunk"|"target"|"error"|"done", text?, targetLang?, message?, hint?}`）发往 picker 窗口。
- 「视觉可用」判定 = `EngineService::can_use_vision()`：在线模式要求已配置服务地址与模型；本地模式要求手动选择的 Qwen3.5（主文件 + 对应 mmproj-F16）已安装（未启动时请求会得到「本地模型未启动」错误，由面板展示）。
- `capture_retry`：先 `state.abort_translate()`；若传入 `targetLang` 且动作为 translate，先更新 LastCapture.targetLang 再重跑；其余按 LastCapture 重跑同一动作（ocr/translate 重新提取；explain/custom 重新发送图片），事件同上，requestId 用调用参数。
- `capture_followup`：explain/custom 用新增的 `engine.vision_followup_stream(image_data_url, previous_answer, question, history)`（system 解释提示 + 图片 + 初始回答 + 多轮历史 + 新问题）；ocr/translate 用 `engine.followup_stream(ocrText, previous_answer, question, history)`；事件同上。
- `capture_close` 不清 `LastCapture`（重试/追问仍可用），下一次 `start_capture` 或 `new capture` 时覆盖释放。

### 10.4 快捷键（可配置）
- 设置字段 `capture.regionShortcut`，默认 `"Win+Shift+X"`；`SETTINGS_VERSION = 4`。
- 规范格式：修饰键按固定顺序 `Win`、`Ctrl`、`Alt`、`Shift`，后接主键，用 `+` 连接，例如 `"Win+Shift+X"`、`"Ctrl+Alt+P"`。主键取值：`A`–`Z`、`0`–`9`、`F1`–`F24`、`PrintScreen`、`Space`、`Tab`、`Enter`、`Esc`、`Backspace`、`Insert`、`Delete`、`Home`、`End`、`PageUp`、`PageDown`、`Up`、`Down`、`Left`、`Right`。至少一个修饰键；非法值归一化回默认。
- `settings.rs` 提供 `pub const DEFAULT_REGION_SHORTCUT: &str` 与 `pub fn normalize_shortcut(raw: &str) -> String`（带单元测试）。
- `capture_set_hotkey(shortcut)`：normalize → 与当前相同直接 `ok`；否则通知热键线程 `UnregisterHotKey` + `RegisterHotKey`（带 `MOD_NOREPEAT`），失败则恢复旧快捷键并返回 `{ok:false, error:"快捷键注册失败（可能已被其他程序占用）", hint:"请换一个组合键后重试"}`；成功后 `settings.update_json({"capture":{"regionShortcut":...}})` 并 broadcast `state-changed`，返回规范化字符串。
- 设置页配置入口：独立「快捷键」卡片（不再放在「划词行为」卡片内），见 §7.2。
- 热键线程：`WM_APP+1` 自定义消息触发重注册（`PostThreadMessageW`），结果通过 mpsc 回传；启动时按设置注册（失败仅记日志，不影响应用启动）。通用 `update_settings`/`reset_settings` 修改了 `capture.regionShortcut` 时也会同步重注册。

### 10.5 事件 `picker-image`（Rust → picker）
```jsonc
{
  "requestId": "capture-...",   // 与后续 translate-event 的 requestId 相同
  "action": "ocr | translate | explain | custom",
  "skillId": "",                 // custom 时为技能 id
  "label": "提取文字 | 翻译 | 解释图片 | <自定义技能名>",
  "targetLang": "auto",          // translate 的目标语言（其他动作忽略）
  "clipboard": true,              // 图片是否已写入剪贴板
  "hint": "截图已复制到剪贴板"      // 可空
}
```
- picker 收到后：关闭菜单/重置旧面板 → `openPanel(label)`；按 action：
  - `ocr`：纯文本面板（loading 文案「正在识别文字…」；**流式逐块追加纯文本**，支持朗读/复制/重试/停止/追问）；
  - `translate`：翻译面板（**目标语言控件可用**，源语言固定显示「自动识别」）；收到 `translate-event {type:"target"}` 后把控件显示更新为实际解析出的目标语言；用户切换目标语言 → 新 requestId + `capture_retry{targetLang}` 重新翻译；
  - `explain`/`custom`：AI 面板（隐藏语言控件；流式 Markdown）。
- 请求进行中仍有 loading；chunk 增量渲染；error 显示可操作错误 + 重试；done 后显示「继续提问」输入区；
- 「重试」→ 新 requestId + `capture_retry`（translate 带当前目标语言）；「追问」→ `capture_followup`；「停止」→ `picker_abort_translate`（复用 `translate_task`）；关闭面板/切换技能 → abort（`picker_abort_translate` 复用 `translate_task` 机制）。
- 面板完全复用文字技能面板（`panel-head` 标题/语言/钉住/关闭、`panel-body` Markdown、`panel-foot` 朗读/复制/重试/停止、follow-up 浮层、resize grip），不新增截图专用面板样式。
- `picker-data` 仍会先到（`text=""`），picker 必须兼容空 text：不报错、工具栏可渲染，随后被 `picker-image` 切到面板。
- `translate-event` 的 `type` 扩展为 `"chunk" | "target" | "error" | "done"`；`target` 携带 `targetLang`（语言代码），仅图片翻译会发。

### 10.6 本地视觉（item 5）
- 本地视觉与通用任务共用用户手动选择的 Qwen3.5（0.8B / 2B / 4B，各有 Q4_K_M / Q3_K_M），不再自动选择 Qwen2.5-VL。模型及对应 mmproj-F16 从 ModelScope 下载。
- 投影器远程文件名为 `mmproj-F16.gguf`，本地文件名按规格唯一，下载路径与本地文件名须分别处理；同规格的两种量化可共用对应投影器。
- `ModelSpec` 提供 `vision` 与 `mmproj` 信息；`CatalogEntry` 标记视觉能力；`scan_models` 过滤 `mmproj-*.gguf`（不当作独立模型）；`installed` 要求主文件与对应投影器都存在。
- 下载：主模型完成后继续下载 mmproj（同一个模型 id；进度事件先主文件后投影器，`filename` 字段区分；任一失败整体失败并清理临时文件）。
- `LocalRole` 增加 `Vision`；`model_for_role(Vision)` 只使用手动选择且「主文件 + 对应 mmproj 都存在」的 Qwen3.5，文字角色（Translate/General）只需要主文件；`llama.rs::ensure_model` 增加 `mmproj: Option<&str>` 与 `need_vision` 参数，视觉请求启动参数追加 `--mmproj <path>` 且 `-c` 至少 8192，文字请求不带投影器；文字请求可复用已带投影器的运行中 server（不降级），视觉请求要求投影器配置一致；模型或投影器变化时重启进程。
- `EngineService::vision_stream`：本地未选择 Qwen3.5 模型时明确提示去设置选择；文件不完整时提示下载所选 Qwen3.5 及对应投影器，不自动替选；在线模式保持原逻辑。
- 本地模式「翻译」不再被拒绝（OCR + 文本翻译）；`capture.rs` 删除「本地模式一律报错」。

### 10.7 性能与无闪烁验收（第二轮）
- 同一显示器连续截图时使用已创建的 overlay 窗口（日志可见 reuse），不再每次重建 webview。
- 「按快捷键 → overlay 可见」在 150% DPI 单屏机器上目标 ≤ 400ms（原实现约 700ms）；编码使用 JPEG（日志/代码可见），裁切图像素仍来自原始 RGBA。
- 窗口透明 + 隐藏期间不显示：出现瞬间即为截图画面，无白闪/黑闪；隐藏的 overlay 不会被拍进新截图。
- 桌面内容为动态视频/硬件合成窗口时，抓屏结果不应出现大块纯黑（若偶发，允许重抓一次，见实现说明）。

### 10.8 文字提取改用视觉模型（第二轮）
- 「提取文字」不再直接使用 Windows OCR：优先 `engine.vision_stream(data_url, DEFAULT_OCR_PROMPT)` 转写（在线视觉模型 / 本地手动选择的 Qwen3.5），结果以纯文本面板显示（朗读/复制/重试/停止/追问不变）。
- 视觉不可用（在线未配置且本地无 VL 模型）**或视觉请求失败/未返回文本**时回退 Windows OCR，保证功能仍可用；日志注明走了哪条路径与回退原因。
- 「翻译」同样优先用视觉模型转写后再翻译（缓存转写文本供重试/追问），视觉不可用时回退 Windows OCR + 文本翻译。
- 新增 `DEFAULT_OCR_PROMPT`（engine/prompts.rs，英文，要求逐字转写、保留换行、不翻译/不总结/不加代码围栏），由 `engine.rs` 重新导出；`EngineService::can_use_vision()` 判定视觉可用性。

### 10.9 验收（本轮）
- 快捷键按下后不再出现黑屏 loading；overlay 出现时已是截图画面。
- 选区内按住拖动可平移；手柄可缩放；尺寸标签同步。
- 工具条为白色主题，与划词工具条一致。
- 点击「提取文字/翻译/解释图片/自定义图片技能」后：截图 overlay 立即关闭、图片在剪贴板、picker 弹出结果面板流式输出；无「面板 + 框选」同屏。
- 结果面板具备朗读/复制/重试/停止/流式/继续提问；错误有可操作提示。
- 在线视觉模型可解释图片；本地安装完整并手动选择 Qwen3.5 后可本地解释图片；本地模式下翻译截图文字可用。
- 设置页可录制并保存新的截图快捷键，立即生效；冲突时提示且保留旧快捷键。
- 第三轮（§10.1/§10.3/§10.5）：截图期间设置窗口与划词工具面板保持打开、不被拍进截图；设置页工具栏技能分「文字/图片」Tab 且各自独立开关排序；提取文字流式输出；图片翻译可切换目标语言，且面板显示的目标语言与实际一致。
- 第四轮（§10.1/§10.2）：从工具面板点击「截图」后工具面板不再自行关闭，截图结束后保持可见；截图工具条按钮顺序/启用由设置 `picker.captureSkills` 控制；设置页「截图」入口技能归入文字技能分类，图片技能分类改为「复制/提取文字/翻译/解释图片」+ 自定义图片技能；隐藏截图窗口不再触发 2.5s 兜底（WebView2 后台节流被禁用）。
- 第五轮（§10.1/§10.2）：设置窗口与划词工具面板会出现在冻结截图里（不再排除、不隐藏）；文字技能 Tab 的「截图」行不再显示「图片」徽标；截图工具条可关闭全部 4 个动作，此时仅显示「确认 / 取消」，确认 = 复制图片并退出截图、取消 = 直接退出。
- 第六轮（§4/§7.2/§10.2）：截图工具条条目由 `picker.captureSkills` 统一有序管理（内置动作 + 自定义图片技能，自定义图片技能不再出现在文字工具栏）；图片技能 Tab 为单一列表、不区分自带/自定义；紧凑模式对截图工具条生效；「翻译」「解释图片」支持编辑系统提示词（`picker.capturePrompts`）；工具条末尾为「取消」「确认」，确认绿色且最右。
- 第七轮（§4/§7.2/§11.2/§11.5）：钉在桌面普通图片不再出现滚动条（长图才可在窗口内滚动，滚动条复用项目样式）；移除「清除标注」按钮；形状/箭头/画笔/文字/序号/马赛克/长截图/钉在桌面 全部纳入「图片技能」分类（可开关、拖动排序，toolbar 按 captureSkills 渲染）；「复制」从图片技能分类移除（确认=复制并退出仍保留）。
- `cargo test` 通过（新增 normalize_shortcut / catalog / 参数构造单测）；`cargo check` 无错误；`node --check` 全部通过。

## 11. 截图标注与基础工具（v0.3，权威契约）

参考 QQ 截图的基础工具：形状、箭头、画笔、文本/序号、马赛克、长截图、钉在桌面、撤回/重做。**全部为本地操作，不涉及 AI**。标注在截图 overlay 内完成，导出时把标注栅格化进图片（复制/确认/图片技能/钉在桌面都带标注）。

### 11.1 工具清单
| tool id | 名称 | 行为 | 可调属性 |
| --- | --- | --- | --- |
| `shape` | 形状 | 拖动绘制：矩形/椭圆/直线（形状子模式 `rect`/`ellipse`/`line`）；矩形/椭圆支持描边/填充两种模式，直线仅描边 | 颜色、粗细 1–20、填充模式 |
| `arrow` | 箭头 | 拖动绘制带箭头的直线 | 颜色、粗细 1–20 |
| `pen` | 画笔 | 按住自由绘制折线路径 | 颜色、粗细 1–20 |
| `text` | 文本 | 单击定位输入文字（textarea 浮层），Enter 或点击别处确认、Esc 取消 | 颜色、字号 12–72、粗体、文字背景色（可关闭） |
| `number` | 序号 | 单击放置自动递增的数字（圆形底色） | 序号颜色/底色、字号、粗体 |
| `mosaic` | 马赛克 | 按住涂抹像素化区域（块大小可调） | 块大小 2–30 |
| `longshot` | 长截图 | 见 11.6（按钮，不是绘制工具） | — |
| `pin` | 钉在桌面 | 见 11.5（按钮） | — |

- 撤回/重做：至少 50 步；`Ctrl+Z` / `Ctrl+Y`（文本输入中不拦截）。
- 默认属性：颜色 `#ef4444`、粗细 4、填充模式 `outline`、字号 24、非粗体、文字背景关闭、马赛克块 8。
- 颜色面板固定 8 个色块：`#ef4444 #f59e0b #84cc16 #3b82f6 #ffffff #6b7280 #111827` + 自定义取色器（`input[type=color]`）。

### 11.2 工具条 / 属性栏 DOM 契约（`web/capture.html`）
工具条仍是 `#capture-bar`，children 顺序（从左到右）：
0. 工具条可配置按钮全部由 `picker.captureSkills` 决定顺序与显隐（pin、标注工具、ocr/translate/explain、longshot、custom-*）；`undo/redo/cancel/confirm` 固定显示。以下为默认顺序：
1. `#capture-pin`（钉在桌面，`data-action="pin"`，label「钉在桌面」）
2. `.capture-bar-sep`
3. 标注工具按钮组（`data-tool`）：`shape`（含 `data-shape-mode` 下拉：矩形/椭圆/直线）、`arrow`、`pen`、`text`、`number`、`mosaic`；class `tool-btn capture-tool`；当前激活的工具加 `.is-active`。
4. `.capture-bar-sep`
5. 现有 `picker.captureSkills` 动作按钮（copy/ocr/translate/explain/custom，动态渲染，保持顺序/显隐/compact 逻辑）。
6. `#capture-longshot`（`data-action="longshot"`，label「长截图」）
7. `.capture-bar-sep`
8. `#capture-undo`（`data-action="undo"`）与 `#capture-redo`（`data-action="redo"`），disabled 由 JS 控制。
9. `.capture-bar-sep`
10. `data-action="cancel"`（取消，红）
11. `data-action="confirm"`（确认，绿色，最右，复制并退出）

属性栏 `#capture-palette`（位于工具条**上方**，默认 `hidden`；放不下时放工具条下方）：
- `#palette-colors`：8 个 `.palette-color[data-color]` 按钮 + `#palette-color-input`（type=color）+ `#palette-color-value`（当前色文字，可选）。
- `#palette-width`（range 1–20）+ `#palette-width-value`。
- `#palette-fill`（形状专用 segmented）：`[data-fill="outline"]` 描边 / `[data-fill="fill"]` 填充；形状模式为 line 时隐藏。
- `#palette-font-size`（range 12–72）+ `#palette-font-size-value`；`#palette-bold`（文本/序号开关按钮）；`#palette-text-bg`（文本背景色按钮组，含「无背景」，data-bg-color=""）。
- `#palette-mosaic-size`（range 2–30）+ `#palette-mosaic-size-value`。
- 控件显隐由当前工具决定；属性栏与工具条同为白色主题、圆角 12、1px `#e2e8f0` 边框。**不提供「清除标注」按钮**（撤回/重做即可；切截图时自动清空）。
- 紧凑模式（`picker.compact`）只影响工具条按钮 label；属性栏不受影响。
- 工具激活时 `body.annotating`；画布 `#capture-annotations` 位于截图 `<img>` 之上、遮罩之下，透明、覆盖整个视口。

### 11.3 标注引擎模块 `web/capture-annotate.js`（新文件）
```js
var editor = window.CaptureAnnotate.create({
  canvas: HTMLCanvasElement,          // 全屏透明 canvas（#capture-annotations）
  image: HTMLImageElement,            // 截图 <img>（用于马赛克取样）
  getSelection: function () {},       // 返回 CSS 选区 {x,y,width,height} 或 null
  onHistoryChange: function (state) {} // {canUndo, canRedo, hasAnnotations}
});
editor.setTool(idOrNull)   // "shape"|"arrow"|"pen"|"text"|"number"|"mosaic"|null（null=选区模式）
editor.getTool()
editor.setOption(key, value) // key: color|width|shapeMode("rect"|"ellipse"|"line")|fill("outline"|"fill")|fontSize|bold|textBg|mosaicSize
editor.getOptions()
editor.setShapeMode(mode)  // 便捷方法，等同 setOption("shapeMode", mode)
editor.undo(); editor.redo(); editor.canUndo(); editor.canRedo(); editor.clear();
editor.hasAnnotations() -> bool
editor.renderToPng(rectCss) -> string|null
```
- `renderToPng`：返回 data URL；画布尺寸 = `round(rect.width * scaleX) × round(rect.height * scaleY)`，`scaleX = image.naturalWidth / viewportWidth`（Y 同理）；内容为**透明背景 + 已绘制标注**（马赛克从 `image` 取样）；无标注返回 `null`。前端调用方保证只导出选区内的标注（按选区裁剪）。
- 工具激活时 canvas 接管 pointer 事件，选区拖拽/缩放暂停；工具按钮/palette 点击不进入绘制。
- 尺寸/位置使用 CSS 像素；HiDPI 画布 backing store = CSS × devicePixelRatio，绘制清晰。
- 标注与选区独立：移动/缩放选区不改变已有标注位置。
- 文本输入：在点击位置浮出 textarea（白底、与主题一致），Enter 提交（Shift+Enter 换行）、Esc 取消、blur 提交。

### 11.4 导出与命令扩展
- 前端在「复制/确认/图片技能/钉在桌面」前调用 `renderToPng(selection)`；无标注传空值。
- `capture_copy {index, rect, annotations?}`：Rust 裁切原图 → 若 `annotations` 存在，解码 PNG 并 alpha 合成（尺寸不一致时缩放到裁切尺寸）→ 写剪贴板 → 关闭 overlay。
- `capture_skill {requestId, index, rect, action, skillId?, targetLang?, annotations?}`：同上合成后的图片用于剪贴板与 AI（OCR/转写/视觉均使用合成图）。
- `capture_pin {index, rect, annotations?} -> {ok, id, width, height, error?, hint?}`：合成 → 存入内存 registry（可多个）→ 创建 pin 窗口（见 11.5）。
- `capture_longshot {index, rect} -> {ok, width, height, pinId?, frames?, error?, hint?}`：见 11.6。长截图忽略标注（v1 文档注明）。
- pin 命令：`pin_ready {id} -> {ok, dataUrl, width, height, scrollable, zoom, minZoom, maxZoom, error?}`（`scrollable` = 图片高于窗口、需窗口内滚动，用于 pin.js 精确控制滚动条，普通图片为 false；`zoom` 为当前滚轮缩放，1.0 = 原图 1:1 物理像素）、`pin_drag {id, dx, dy} -> {ok}`、`pin_zoom {id, zoom} -> {ok, zoom, minZoom, maxZoom, width, height, scrollable, error?, hint?}`（滚轮缩放：**左上角为锚点**，最小 15%，**放大无产品上限**，仅受系统窗口尺寸上限约束）、`pin_skill {id, requestId, action, skillId?, targetLang?, annotations?} -> {ok, clipboard, error?, hint?}`（对钉图运行图片技能，结果流入 picker 面板）、`pin_export_annotations {id, annotations?, apply} -> {ok, clipboard, width, height, dataUrl?, error?, hint?}`（合成标注写剪贴板；`apply=true` 同时替换钉图并返回新 PNG）、`pin_copy {id} -> {ok, error?, hint?}`、`pin_close {id} -> {ok}`。
- 事件（Rust → capture-*）：`capture-longshot-progress {frame, height}`、`capture-longshot-done {ok, width, height, pinId?, error?}`；Rust → pin-*：`pin-close {id}`。

### 11.5 钉在桌面
- 每个 pin 一个窗口 label `pin-<id>`：无边框、透明、always on top、skip_taskbar、resizable=false、visible=false（先建后显示）。宽度 = 图片物理宽度 / DPI，最大不超过工作区宽 70%；高度 = min(图片逻辑高度, 工作区高 70%)——超长图（长截图）保持可读宽度、窗口内容可滚动，不整体缩成细条。**位置 = 截图选区左上角**（单显示器用 `monitor 原点 + rect`，跨显示器用 `globalRect` 原点；自动滚动长截图用 `origin + crop`，手动长截图用 `geometry.selection_screen`），clamp 到该点所在显示器工作区；`create_pin(anchor=None)` 才退化为光标居中（内部兜底）。这样点「钉在桌面」后图片停在原选区位置，不会跟着截图工具栏（选区下方）的光标往下跳。
- 普通图片（高度未超出窗口）**不显示滚动条**：`body` 默认 `overflow: hidden`，仅当图片实际高度大于窗口时由 `pin.js` 加 `is-scrollable` 类启用滚动；滚动条复用项目现有样式（8px、透明轨道、圆角 999 的 `--border-strong` 滑块，hover `--text-faint`）。
- `pin.html`（新文件）：加载后调用 `pinAPI.ready(id)` 取图并显示；鼠标按住任意位置拖动窗口（`pin_drag` 增量，位置 clamp 到虚拟桌面，可拖到任意显示器）；**鼠标滚轮缩放**（`pin_zoom`，每格约 10%，最小 15%、放大无产品上限——以**图片左上角**为锚点，底部短暂显示百分比；长图高度仍受工作区 70% 上限并用滚动条浏览，滚轮留给缩放）；双击关闭；Esc 关闭；悬停右上角显示三个**图标按钮**「编辑」「复制」「关闭」——该操作区的**背景完全透明**（无卡片/边框/阴影，白色图标加阴影以便在任意图片上辨认）；右键菜单含「复制」「关闭」。
- **钉图编辑模式**：点击「编辑」图标进入——图片上方叠加标注画布（复用 `capture-annotate.js`），出现**与截图工具栏同一组件设计**的白色卡片工具栏（图标 + 文字、32px 按钮、分隔线）：形状（点击即激活工具，属性栏提供矩形/圆形/直线子模式）、箭头、画笔、文字、序号、马赛克、撤回（Ctrl+Z）/重做（Ctrl+Y）、提取文字/翻译/解释图片（`pin_skill`，结果流入 picker 面板）、**已启用的自定义图片技能**（与截图工具栏同序）、取消（红色图标）、确认（绿色图标 + 文字）。**点击已激活的工具再次点击即退出该工具**（与截图工具栏一致）。
  - **标注属性栏（palette）与截图完全一致**：激活任一绘图工具后，工具栏下方出现截图同款属性栏（同一 DOM 结构 + 同一套 CSS + 同一套交互，直接复用 `capture-palette` / `palette-*` 类名与 id）：形状工具 = 形状子模式（矩形/圆形/直线）+ 描边/填充 + 粗细滑块 + 颜色；箭头/画笔 = 粗细 + 颜色；文字 = 字号 + 粗体 + 文字背景 + 颜色；序号 = 字号 + 粗体 + 颜色；马赛克 = 块大小。颜色按钮打开同一套 10 色预设下拉 + 「自定义」HSV/色相/RGB/预览面板 + **吸管**（在钉图上取色，`editor.sampleColor`，与截图取色同交互）。属性栏左对齐工具栏、位于工具栏下方（`PALETTE_GAP=8`），工具切换时组显隐与截图规则相同（直线隐藏填充、马赛克隐藏颜色），值/激活态实时同步。
  - **单行靠左**：工具栏与截图工具栏一致——**固定一行、靠左排列、永不换行**。进入编辑时 Rust `pin_edit_window {id, editing, toolbarHeight, toolbarWidth}` 同时做三件事：① 把钉图窗口加高一条透明条（优先在图片下方；下方空间不足时在图片上方，并返回 `topPadding` 让渲染端把图片下移）；② 把窗口**加宽到单行工具栏/属性栏的最大宽度**（向右扩，工作区右边不够时整体左移并返回 `leftPadding`，渲染端用 padding-left 保持图片屏幕位置不变；返回 `clamped` 表示工作区宽度受限，渲染端退化为紧凑图标模式后重试一次）；③ 按属性栏是否显示动态加高/缩回透明条，工具栏随之上移，让属性栏始终位于工具栏正下方（与截图布局一致）。图片在编辑期间保持进入前的 CSS 尺寸（`--pin-image-width`），只有透明区域变多。工具栏 `left = leftPadding + 8px`，对齐图片左边缘。长图（窗口内滚动）没有垂直外置条（`toolbarHeight=0`），属性栏浮在图片上，但仍会加宽窗口以保持单行。
  - **紧凑模式**：`picker.compact` 下工具栏只显示图标（隐藏文字标签），高度/宽度随之变化时重新测量并调整外置条尺寸；工作区确实放不下时自动退化为紧凑模式（仅本次编辑）。属性栏不受 compact 影响（与截图一致）。
  - 取消按钮图标红色、确认按钮图标/文字绿色（与截图工具栏一致）。编辑期间禁止窗口拖动、滚轮缩放、右键菜单与双击关闭；**Esc 顺序与截图一致：吸管 → 自定义颜色面板 → 预设颜色下拉 → 取消当前工具 → 退出编辑并丢弃标注**。退出编辑恢复原窗口几何后才撤销图片固定宽度/padding，避免图片闪烁拉伸。
- `window.pinAPI = { ready(id), drag(id,dx,dy), copy(id), close(id) }`（tauri-api.js 提供 + mock）。
- 关闭 pin 不退出截图流程（截图 overlay 已关闭）。

### 11.6 长截图（v1）
- 前置：已有选区；点击「长截图」后 capture overlay 隐藏（必须释放焦点/让滚轮到达下层应用，且 overlay 不进入帧），前端仍接收进度事件但窗口不可见。
- ~~capture 窗口自身需 `WDA_EXCLUDEFROMCAPTURE` 排除~~（第十二轮起作废：overlay 不排除，见 §11.11.1；长截图抓帧前隐藏 overlay）。
- Rust 流程：取 session 首帧裁切选区 → 循环最多 30 帧：光标移到选区中心 → SendInput 滚轮向下（3 格）→ 150ms → `xcap` 抓同显示器 → 裁切区域 → 在已拼接图底部 10%–90% 范围内按行像素差找最佳重叠（阈值内）→ 拼接新增行；停止条件：无重叠 / 与上帧相同 / 超过 30000px 高 / 30 帧。
- 结束：合成 PNG 写剪贴板 + 创建 pin 窗口展示（超长图窗口内滚动）+ emit `capture-longshot-done`；capture 前端收到 done 后关闭 overlay。失败：先重新显示 overlay，再 emit done{ok:false,error}（前端 toast，选区可继续操作）。
- 日志：`longshot: frames=N height=H stop=no-overlap|same-frame|max-height|max-frames`，每帧另有 `longshot frame=N same=... overlap=... height=...`。重叠判定用稠密采样平均差异（容忍平滑滚动的亚像素偏移）。
- v1 限制：只向下滚动；依赖目标应用响应滚轮（UIPI/管理员窗口、视频/动画内容、固定悬浮窗会失败或错位）；忽略标注图层。

### 11.7 撤回/重做与键盘
- `Ctrl+Z` 撤回、`Ctrl+Y`/`Ctrl+Shift+Z` 重做；工具激活时 `Esc` 优先取消当前绘制，其次退出工具，最后取消截图。
- 工具切换保留已绘制标注；清除全部可另设（palette 提供「清除标注」按钮 `#palette-clear`，需二次确认或直接清除+可撤销）。

### 11.8 验收
- 形状（矩形/椭圆/直线 × 描边/填充）、箭头、画笔、文本（含背景色/粗体/字号）、序号（递增）、马赛克均可绘制，颜色/粗细可调；标注后复制/确认/图片技能/钉在桌面导出的图片包含标注（像素级合成、位置正确）。
- 撤回/重做按钮与 Ctrl+Z/Ctrl+Y 生效，按钮禁用态正确。
- 钉在桌面：可拖动、双击/Esc 关闭、复制/关闭按钮可用；大图按比例适配屏幕。
- 长截图：自动滚动并拼接，结果生成 pin 窗口 + 复制到剪贴板；停止条件与日志正确。
- 不破坏既有：选区移动/缩放、复制/提取文字/翻译/解释图片/自定义图片技能、紧凑模式、确认/取消、overlay 复用与性能。
- `cargo test` 通过；`cargo check` 无错误；`node --check` 全部通过。

## 11.10 第十一轮修订：工具子菜单、形状布局与颜色面板（权威）

参考 QQ 截图的操作手感，对 §11.2/§11.3 做如下**覆盖性**修订。

### 11.10.1 弹出层方向
- 点击标注工具（shape/arrow/pen/text/number/mosaic）后，属性栏 `#capture-palette` 默认出现在 `#capture-bar` **下方**（水平对齐工具条），当下方可用高度 < 属性栏高度 + 8px 时自动改为上方。
- 属性栏内的弹层（颜色面板 `#palette-color-popover`、自定义颜色面板 `#palette-custom-color`）默认从触发按钮**向下**展开；下方空间不足时向上展开。弹层定位需 clamp 在视口内。
- 任何弹层点击外部关闭；Esc 优先关闭最上层弹层，再退工具，最后取消截图。

### 11.10.2 形状工具布局（`capture.html` / `capture.css`）
- 删除 `select#capture-shape-mode`，改为形状子菜单按钮组 `#palette-shapes`（位于属性栏最左）：
  `button[data-shape="rect"]` 矩形、`button[data-shape="circle"]` 圆形、`button[data-shape="line"]` 直线；当前模式 `.is-active`。
- **椭圆统一改名「圆形」**：内部 shapeMode 值用 `rect|circle|line`（`ellipse` 仅作为旧值别名兼容，不再展示）。
- 直线（line）是独立可见的形状项；选择 line 时隐藏「填充」组。
- 形状属性栏顺序（QQ 风格）：`[矩形|圆形|直线] | [颜色按钮] [粗细] | [填充]`；箭头/画笔顺序：`[颜色按钮] [粗细]`；文字：`[颜色按钮] [字号] [粗体] [文字背景]`；序号：`[颜色按钮] [字号] [粗体]`；马赛克：`[块大小]`。

### 11.10.3 颜色面板（QQ 风格，所有绘图工具共用）
- 颜色按钮 `#palette-color-button`：显示当前颜色色块 `#palette-color-swatch` + 下拉箭头；点击展开 `#palette-color-popover`（默认向下、空间不足向上）。
- 预设色块：10 个 `button.palette-color[data-color]`（QQ 常用色：`#f44336 #ff9800 #ffeb3b #8bc34a #00bcd4 #2196f3 #9c27b0 #ffffff #9e9e9e #000000`），当前色带选中描边。
- 自定义颜色入口 `#palette-color-custom`（彩虹色块）：点击展开自定义颜色面板 `#palette-custom-color`（默认向上/向下自适应，与 popover 同方向策略）：
  - `#palette-hsv`：HSV 饱和度/明度渐变取色区（尺寸约 180×130，白色到纯色到黑），内部光标 `#palette-hsv-cursor`；
  - `#palette-hue`：色相滑条（0–360，彩虹渐变），滑块 `#palette-hue-thumb`；
  - RGB 数字输入 `#palette-rgb-r` / `#palette-rgb-g` / `#palette-rgb-b`（0–255，改动实时生效）；
  - 预览色块 `#palette-custom-preview`；
  - 吸色器按钮 `#palette-eyedropper`；
  - 支持拖动取色区/色相条实时更新颜色，Esc/点击外部关闭。
- **吸色器**：点击 `#palette-eyedropper` 进入吸色模式：`body.picking-color`、光标 crosshair、所有工具暂停绘制；点击截图任意位置用冻结截图取样（`CaptureAnnotate.sampleColor(x, y)`，返回 `#rrggbb`）并应用到当前工具颜色；Esc/右键取消吸色。
- 颜色/面板状态在工具切换间保留（与现有 options 一致）；「无颜色」不适用。

### 11.10.4 交互与验收
- 属性栏与弹层均为白色主题（沿用现有样式 token），圆角 12、边框 `#e2e8f0`、阴影轻量；紧凑模式仍只影响工具条 label。
- 验收：点击形状→属性栏在工具条下方，含矩形/圆形/直线三个按钮；切换三者绘图正确（圆形画圆/椭圆，直线无填充组）；颜色按钮展开面板在下方（底部空间不足时翻到上方）；面板含 10 预设色 + 自定义入口；自定义面板含 HSV 区/色相条/RGB 输入/吸色器；吸色器点截图可取到该像素颜色并应用；所有绘图工具都有颜色按钮且拖动宽度即时生效；console 无错误。
## 11.11 第十二轮修订：截图界面可见性、重复触发与实时预览（权威）

### 11.11.1 截图界面不再对其它截图/录屏隐藏
- capture overlay 窗口**不得**设置 `WDA_EXCLUDEFROMCAPTURE`（或任何捕获排除）：系统截图、第三方截图工具与录屏软件应能正常拍到 Lexora 的截图界面（用户明确要求）。
- 长截图在抓帧前隐藏 overlay（`hide_capture_windows`）即可，不依赖捕获排除。
- 设置窗口、picker 面板继续不排除（第五轮语义不变）。

### 11.11.2 单实例截图守卫（QQ 行为）
- 已有截图会话（overlay 已 armed/显示中，未 close/copy/skill 结束）时再次触发截图（热键 / picker「截图」按钮 / 命令 `start_capture`）必须被拒绝：
  - `start_capture` 返回错误：message「已经在截图了。」hint「请先完成当前截图（或按 Esc 取消）后再试。」；
  - 不重置/替换当前 session，不隐藏当前 overlay，不重新抓屏；
  - 日志记录 `screenshot capture ignored: a capture is already active`。
- 长截图运行中仍按 §11.6 拒绝并提示。

### 11.11.3 标注拖动实时预览
- 形状（矩形/圆形/直线）、箭头、画笔：鼠标按下后拖动过程中**实时绘制**当前图形（pointermove 时更新画布），松开鼠标才把该图形提交为一步可撤销的标注；`pointercancel` / 绘制中 Esc 丢弃未提交图形。
- 导出（`renderToPng`）与截图动作只包含已提交标注，不含拖动中的草稿。
- 马赛克保持实时涂抹；文字/序号仍为点击即提交。

### 11.11.4 验收
- 用系统截图（Win+Shift+S）或录屏工具时能看到 Lexora 截图界面；
- 截图界面已显示时再次按截图快捷键/点截图按钮：不重新抓屏、不重置界面，给出已存在的提示；
- 形状/箭头/画笔拖动时图形实时跟随，松开后 undo 一步可撤掉整个图形；导出不含草稿。
### 11.10.5 第十三轮修订：形状属性栏布局与实心填充
- 形状属性栏顺序：`[矩形|圆形|直线]` → `[描边|填充]` → `[粗细]` → `[颜色按钮]`（**颜色在选择器最后**）；删除描边/填充前的「填充」文字说明。
- 形状按钮、描边/填充按钮、颜色按钮保持同一视觉高度（约 32px），同一行垂直居中对齐。颜色按钮为 `46×32` 横向按钮：左侧 20×20 色块、右侧 10×10 下拉箭头，两者垂直居中且中间留 5px（参考 QQ 布局，第十四轮修订）。
- 其它绘图工具属性栏也把颜色控件放最后：arrow/pen = 粗细 → 颜色；text = 字号 → 粗体 → 文字背景 → 颜色；number = 字号 → 粗体 → 颜色；mosaic 无颜色。
- 填充模式（`fill="fill"`）的矩形/圆形必须**实心填充且不透明度 100%**（alpha=1.0）；描边仍按当前颜色/宽度。拖动预览、已提交标注、`renderToPng` 导出三处一致；描边模式内部保持透明。
### 11.10.6 第十五轮修订：QQ 风格箭头
- 箭头（`arrow`）绘制改为 QQ 截图样式：**实心三角形箭头 + 锥形尾巴**。
  - 尾部从起点附近的近零宽度线性张宽到箭头底部的窄颈；
  - 头部为实心三角形，底边明显宽于尾颈（形成两侧倒钩/barbs），尖端即拖动终点；尾颈（靠近三角处的尾部宽度）约为头部底边的 1/2（第十六轮加宽，避免尾锥过细）；
  - 头部长度随线宽缩放（宽度越大头部越大），但不超过箭头总长的一半；全部使用当前颜色实心填充，无描边。
- 拖动实时预览、已提交标注、`renderToPng` 导出共用同一绘制函数，三者形状必须一致。
### 11.11.5 第十七轮修订：标注不得超出框选范围
- 所有标注（形状/箭头/画笔/文本/序号/马赛克）只能出现在选区矩形内：
  - 渲染时对画布做选区裁剪，选区外的像素保持透明（不受已有标注影响）；
  - 拖拽起点必须在选区内，拖拽过程中指针可移出选区但图形坐标被 clamp 在选区边界（QQ 行为）；
  - 文本/序号点击在选区外时不产生标注；
  - 选区移动/缩放后已有标注按选区裁剪显示；
  - 导出（renderToPng）本来就按选区裁切，行为不变。
- 选区为空（尚未框选）时不启用裁剪（保持旧行为）。
## 11.12 第十八轮修订：标注选中、移动、形变与旋转（权威）
- 所有标注类型（rect/circle/line/arrow/pen/text/number）都可**点击选中**并支持**移动 / 缩放（形变）/ 旋转**。
- 数据结构：每个标注新增 `rotation`（弧度，默认 0）；缩放直接改写几何字段，旋转渲染时应用。
- 命中测试：考虑线宽/文字 bounding box/画笔路径附近容差；有旋转时先把点反旋到未旋转坐标再判定。
- 选中 UI（画布上绘制，不参与导出、不受选区裁剪）：
  - 虚线/主色边框包围盒 + 8 个缩放柄（四角 + 四边中点）+ 1 个旋转柄（上边中点上方约 24px，圆形箭头图标）。
  - 拖动内部 = 移动；拖动角柄 = 自由缩放；拖动边柄 = 单轴缩放；拖动旋转柄 = 绕包围盒中心旋转（Shift 吸附 15°可选）。
  - 点击空白 = 取消选中，并恢复原有选区拖拽/移动/缩放行为。
- 键盘：`Delete`/`Backspace` 删除选中标注；`Esc` 优先级：取消选中 → 关闭弹层 → 退出工具 → 取消截图。
- 工具激活时：绘制行为不变；**新绘制的标注不自动选中**（第十九轮修订）——之后点击已有标注即可重新选中并显示手柄（工具激活或未激活都支持；工具激活时点击已有标注=选中并拖动移动，空白处仍开始新绘制）；选中标注的手柄即使在工具激活时也可拖动；在选中标注内部拖动 = 移动该标注（不新建图形）。
- 缩放几何规则：rect/circle 改 x/y/w/h；line/arrow 缩放两端点；pen/mosaic 对点集按包围盒缩放；text/number 按包围盒缩放位置与字号（保持可读比例）。
- 所有变换（移动/缩放/旋转/删除）都提交为一步 undo；redo 正常。导出（renderToPng）与画布显示一致（含 rotation 后的几何）。
- 与 §11.11.5 裁剪的关系：标注本身仍裁剪到选区；选中手柄与边框可画在选区外且不裁剪。
### 11.12.1 第二十轮修订：文字框垂直居中与变换实时反馈
- 文字/序号标注的选中包围盒与文字块垂直居中：文字以「每行中线」为基线绘制，包围盒高度 = `lineHeight * 行数`（含背景 padding），文字在框内上下居中，不再顶部对齐留白。
- 变换（移动/缩放/旋转）拖动过程中，选中虚线框与 8+1 个手柄必须**实时跟随**（使用变换预览几何），不再等鼠标松开才更新；`getSelectedBounds`/`getSelectionHandles` 在拖动中返回预览几何。
### 11.13 第二十一轮修订：退出截图无闪烁
- capture overlay 与 picker/settings 窗口创建后设置 `DWMWA_TRANSITIONS_FORCEDISABLED`（禁用 DWM 打开/关闭过渡）。否则 hide 时透明 overlay 会淡出约 150ms，表现为退出截图时闪一下/抖动。
- 验收：屏幕录制 60fps 回放退出瞬间，overlay 应在**单帧内**消失（无多帧淡出），退出后画面稳定（除被捕获内容自身变化外）。
## 11.14 第二十二轮修订：QQ 式手动滚动长截图（权威）
- 交互流程：有选区时点击工具条「长截图」→ capture overlay 隐藏 → 在选区**侧边**（优先左侧，空间不足放右侧）出现长截图预览窗口；用户**手动滚动**目标应用，预览实时显示已拼接长图；预览窗口提供滚动方向（竖向/横向）、完成、取消。
- 全程**不再自动滚动**：不使用 SendInput 滚轮 / SetCursorPos 滚屏；目标应用由用户自己滚动。
- 预览窗口（新窗口 label `longshot`）：无边框、置顶、skip_taskbar、不抢前台焦点（WS_EX_NOACTIVATE；点击控件仍可用）；宽约 340–420 逻辑像素，高 ≤ 工作区 70%；垂直对齐选区顶部并 clamp 工作区。内容：方向 segmented（竖向/横向，默认竖向）＋ 完成/取消 ＋ 当前拼接图预览（等比缩放完整显示）＋ 尺寸/帧数/提示（如「请缓慢滚动页面以拼接长截图」，stalled 时提示滚动过快/方向不符）。
- 命令（在 tauri-api 中暴露为 `window.longshotAPI`）：
  - `longshot_start {index, rect} -> {ok,width,height,direction}`：隐藏 capture overlay、裁切首帧、启动后台抓帧循环、创建并显示预览窗口。
  - `longshot_state {} -> {ok,width,height,frames,direction,stalled,done}`。
  - `longshot_preview {} -> {ok,dataUrl,width,height}`：当前拼接图 PNG data URL（前端按需轮询，尺寸未变化可跳过）。
  - `longshot_direction {direction:"vertical"|"horizontal"} -> {ok}`：切换方向并以当前选区帧重置拼接。
  - `longshot_finish {} -> {ok,width,height,pinId?,error?,hint?}`：停止循环、写剪贴板、创建 pin 窗口（§11.5）、销毁预览窗口。
  - `longshot_cancel {} -> {ok}`：停止循环、销毁预览窗口、重新显示 capture overlay，并向 capture-* emit `longshot-cancelled`。
  - 事件：`longshot-progress {width,height,frames,stalled}` → longshot 窗口；`longshot-cancelled` → capture-*。
- 拼接规则：循环约 8fps 抓取选区帧；与当前拼接图相同则跳过；按方向寻找 10%–90% 范围内的最佳重叠（竖向=行采样、横向=列采样，容忍平滑滚动亚像素差异），追加不重复部分；无可靠重叠时不追加并标记 `stalled=true`（继续尝试后续帧）；方向切换重置。内存/尺寸上限：竖向高度 ≤ 30000，横向宽度 ≤ 40000，总像素 ≤ 64MP，超限停止追加并提示。
- 完成/取消兼容：完成后复制+钉图；取消恢复截图 overlay，用户可继续框选/标注/确认。旧自动滚动 `capture_longshot` 不再由 UI 调用（保留但标注 deprecated）。
- 验收：长页面选区→点长截图→预览窗口出现在选区侧边（左/右自适应）；手动缓慢竖向滚动时预览图持续增长且拼接无缺行/重复；切横向在宽内容上滚动可横向增长；完成→剪贴板+钉图；取消→回到截图 overlay；全程无自动滚动；console/日志无错误。

### 11.14.1 第二十三轮修订：长截图 1:1 参考设计（覆盖 §11.14）
- 进入长截图后**不再隐藏整个 capture overlay**：选区内显示目标应用的**实时画面**（隐藏冻结截图 `<img>`，保持窗口透明），选区边框/外侧暗色遮罩保持可见；选区外元素（工具条/属性栏/裁切手柄）隐藏，避免遮挡与误捕获；overlay 窗口设置 `ignore_cursor_events(true)`，让滚轮/点击穿透到目标应用（用户能自由上下/左右来回滚动）。
- 事件：Rust emit `longshot-started {index}` → capture-* 进入 live 模式（body class `is-longshot-live`，隐藏截图 img 与手柄）；`longshot-cancelled` → 退出 live 模式并恢复冻结截图/手柄/工具条（既有）。完成时关闭 capture 会话/overlay（既有）。
- 抓帧区域在选区基础上四周内缩约 2 CSS px（物理按 DPI 换算），避免把选区边框画进长图。
- **双向滚动**：竖向允许向下/向上来回滚动，横向允许向左/向右来回滚动。每帧与已拼接图同时尝试「向后追加」和「向前插入」（竖向=行；横向=列，沿用 90° 旋转复用），选择有效重叠的方向拼接；无有效重叠→stalled（提示滚动过快/方向不符），继续尝试。
- **平滑预览**：`longshot-progress {width,height,frames,revision,stalled}` 每次拼接后立即发送（带单调递增 revision）；前端收到后按 revision 拉取 `longshot_preview`（节流 ≤ 100ms）刷新，使用双缓冲/解码后切换 `<img>`，避免闪烁卡顿；`longshot_preview` 下采样到约 720px 宽（面板显示足够清晰），返回完整 width/height。
- 其余：方向切换（竖向/横向）仍重置拼接；完成→全分辨率图写剪贴板+pin；取消→停止、恢复 overlay 交互与 UI。全程无自动滚动。
- 验收：长截图时选区内可见应用实时内容与蓝色选框，滚轮可直接滚动目标应用（上下/左右来回均可）；侧边预览随滚动平滑增长（无卡顿/闪烁，≤100ms 级刷新）；抓帧不含选区边框；完成/取消行为正确。

### 11.14.2 第二十四轮修订：QQ 式控制栏 / 动态预览 / 高速拼接 / 完整展示（覆盖前两节）
- **控制栏独立窗口**（label `longshot-bar`，页面 `longshot-bar.html`）：进入长截图后它出现在**主截图选区正下方**（与截图工具栏同一位置，空间不足时上方，水平对齐并 clamp 工作区），内容为「选择方向 [竖向|横向] ｜ 第 N 帧 · 宽×高 ｜ 取消（红） 完成（绿）」。它必须是独立可点击窗口：capture overlay 在长截图期间整体 `ignore_cursor_events(true)`（滚轮要传给目标应用），overlay 上的按钮点不到。预览窗口顶部不再有任何控制项。
- **预览窗口重做**（label `longshot`，页面 `longshot.html`）：**不透明**无边框窗口（透明窗口每次 resize 都走 DWM alpha 合成，增长时会闪；改为不透明白底），窗口内只有拼接图（双缓冲切换、无淡入过渡），**没有任何状态胶囊 / 错误条 / 提示**。宽度固定 472 逻辑 px（加倍，内容清晰可读）；**高度随拼接图比例动态调整**（`preview_window_size_for`：内容高 = (宽-12)×图高/图宽 + 12，上限 = min(86% 工作区, 920)，且不超过选区顶部到工作区底部的空间）；Rust 在拼接后节流 resize（**变化 ≥6px 且间隔 ≥140ms** 才调 `set_size`，避免每帧 resize 造成闪烁）。窗口仍垂直对齐选区顶部、放选区侧边（左优先后右侧）。
- **预览 PNG 恒定额度**：`longshot_preview` 不再按固定宽度缩放整图，而是把拼接图**非等比缩放（`Stitched::resized_to`）到预览窗口的内容框物理像素尺寸**（≈690×≤1360），因此长图再长，单帧 PNG 尺寸/编码耗时/IPC 数据量也保持恒定。
- **高速/鲁棒拼接**：抓帧 ~25fps（40ms 间隔，抓完立即下一帧，抓取本身更慢时全速）；最小重叠从 10% 降到 **3%**（快速滚动时步长大也能匹配）；重叠搜索改为两阶段：对**每个**候选做稀疏评分（不漏真实值）→ 前 24 个候选做密集精确评分 → 在「几乎同样好」的候选里选**最接近上一帧步长（expected）**的那个（重复文本行不会拼错位置）。连续 3 帧无匹配才置 `stalled`（单帧撕裂静默跳过），不限制用户滚动速度。方向切换后下一帧以**当前屏幕内容**重新同步（`resync`），不再卡在最初首帧导致后续无法拼接。
- **完成后完整展示**：长截图钉图（§11.5 `pin_display_size`）优先「整图适配」：整个长图缩放到工作区高度 92% 内，宽度不窄于 120 逻辑 px 时直接完整显示（无滚动条）；更极端的细长图才保持可读宽度并在窗口内滚动（高度上限同样提高到 92%）。
- 验收：`tests/e2e-longshot.ps1` —— 控制栏出现在选区下方（x 对齐、y = 选区底 + 4~10）、预览窗口宽 472 且高度随滚动增长、无 stalled、方向切换后继续滚动仍能拼接、完成后 pin 无滚动条且图片高度 = 窗口高度（整图可见）。

### 11.14.3 第二十五轮修订：无白闪启动 + 自动滚动（ShareX 式）+ 抗干扰匹配
- **预览无白闪启动**：预览窗口创建时 `visible(false)`，开始长截图只显示控制栏；前端 `longshot.html` 在**首张预览图 decode 并切换后**调用 `longshot_preview_ready`，Rust 才 `show()` 预览窗口（show 后把焦点还给选区下的应用）。抓帧线程有 3 秒兜底：若前端异常未上报，也会自动显示预览。这样不会出现"开始长截图先闪一下白色预览窗"。
- **自动滚动模式**（控制栏新增「自动滚动」toggle，参考开源的 ShareX Scrolling Capture 思路）：开启后由 shell 自己滚动目标应用——每个周期把光标移到选区中心（`SetCursorPos`），发送滚轮 `SendInput`（竖向 `MOUSEEVENTF_WHEEL`、横向 `MOUSEEVENTF_HWHEEL`，每次 3 格，正数=向下/向右），等待 240ms 让页面渲染稳定后再抓帧拼接；因此每帧位移固定、无滚动动画期，重叠匹配几乎不会失败。连续 2 帧完全相同（页面到底）时自动退出自动滚动。手动滚动始终可用（可随时叠加/接管）。`longshot_state` 与 `longshot-progress` 增加 `autoscroll` 字段，控制栏按钮据此高亮；完成/取消/方向切换时自动滚动随会话复位。
- **抗干扰匹配**：重叠评分的横向采样跳过左右各约 4%（`overlap_sample_x`），避免选区里的滚动条滑块、窗口边框/阴影在滚动时污染差异值；重叠阈值从 3.0 放宽到 **7.0**（`LONGSHOT_OVERLAP_MAX_MEAN_DIFF`），容忍网页滚动中的抗锯齿/小动画/重渲染差异——被拒绝的一帧就是永远丢失的内容，宁可宽松再用 `expected` 步长消歧。
- 新增命令：`longshot_preview_ready {} -> {ok, shown}`、`longshot_autoscroll {enabled} -> {ok, autoscroll}`（`window.longshotAPI.previewReady()` / `.autoscroll(enabled)`）。
- 验收：e2e —— 点击「自动滚动」4 秒内 `frames` 从 1 涨到 6、`height` 564→1819 且 `autoscroll=true`；关闭后手动滚动继续拼接到 12 帧；完成后 pin 整图可见。

### 11.14.4 第二十六轮修订：选区同色边框预览 / 连续 WGC 抓帧 / 慢速且不夺鼠标的自动滚动 / Esc 取消（覆盖前三节）
- **预览外观与位置**：预览窗口为**全透明**窗口（无白底/白卡片），图片外只有一圈 **2px `#4f46e5` 边框（与截图选区边框同色同粗细）**。位置在**选区侧边靠下、与选区底部对齐**（右侧优先，右侧空间不足放左侧，最后 clamp 工作区）；窗口**高度固定**（≤选区高、≤min(62% 工作区, 760)），**宽度 = 高度 × 拼接图宽高比**（随长图变长而变窄，最小 90），图片填满窗口（`object-fit: fill`，无 letterbox）。窗口随每次拼接节流 resize（≥6px 且 ≥200ms），不再保留固定尺寸的透明大窗口。
- **预览编码**：预览用 **JPEG（质量 78）**，目标尺寸 = 窗口物理尺寸（窗口比例=图片比例），单帧通常 ~120KB（旧 PNG 可达 1MB+），解码/刷新更顺滑。
- **连续 WGC 抓帧（关键修复）**：不再每帧调用 `Monitor::capture_image()`（反复创建/销毁 GraphicsCaptureSession 在真实桌面会 stall/超时，导致预览永远停在第 1 帧）。改为长截图开始时建立**一个持续的 `video_recorder` WGC 会话**，屏幕变化时推帧，抓帧线程取最新帧裁剪拼接；会话不可用时回退到逐帧抓取。显示器改用 `Monitor::from_point(选区中心)` 选择（避免坐标匹配失败后错拿第 1 台显示器）；抓帧/裁剪失败只记日志、**永不停止抓帧线程**。
- **自动滚动调整**：速度放慢（每次 **2 格** + **520ms** 渲染稳定等待）；**不再移动鼠标**（用户可自由移动）；只有光标位于选区内时才发送滚轮——光标尚未进入选区时**等待**（点击控制栏后鼠标在选区外），进入后开始滚动，**移出选区即停止**；按钮文字在「自动滚动 ↔ 停止滚动」间切换（`aria-pressed` 同步）；到页底（连续 2 次无新帧）自动停止；手动滚动始终可用。
- **Esc 取消**：抓帧线程每轮用 `GetAsyncKeyState(VK_ESCAPE)` 轮询（低位标志保留按下事件，40~500ms 轮询不会漏），长截图期间按 **Esc 立即取消**并恢复截图 overlay（overlay 是 click-through，收不到键盘事件，必须全局轮询）。
- **长图钉图取整修复**：`create_pin` 的窗口高度改由"窗口宽 × 图片宽高比"推导（不再两侧独立取整），消除了整图适配时底部被裁 4~5px、误判出现滚动条的问题。
- 验收：`tests/e2e-longshot.ps1` —— 预览固定宽 560、蓝框 `rgb(79,70,229)`/2px、无任何提示 DOM；自动滚动 5 秒 `frames` 1→8 且按钮 `aria-pressed=true`/文字「停止滚动」；手动滚动继续到 19 帧；完成后 pin 图片高 = 窗口高且无滚动条；重建长截图后按 Esc 两个长截图窗口消失（`ESC_CANCEL_WORKED=True`）。


### schema 8：两套翻译提示词与生成保护补充契约

- 翻译按输入形态自动切换两套提示词：普通任务用 `picker.prompts.translate`，候选单词/短语用 `picker.prompts.wordLookup`（均空值回退默认）；解释技能的候选词也使用单词提示词。截图「翻译」复用同一分类逻辑，使用 `picker.capturePrompts.translate` / `picker.capturePrompts.wordLookup`。没有独立读音服务、读音数据或读音命令，读音完全来自模型输出。
- 本地/在线默认任务有效输出预算为 `min(用户上限, 任务预算)`：`explain/vision_explain=512`、`summarize=768` tokens。翻译（含单词/短语）、润色、自定义提示词、自由追问和 OCR 沿用用户上限；不改写配置。日志记录 `effective_max_tokens` 及实际模式、来源、版本，不记录正文。
- 前端累计流式正文检测跨 chunk 重复，覆盖翻译（含单词/短语）及其他 AI 技能；连续重复段落/列表项至少 3 次、周期重复至少 4 次触发，翻译/润色参考原文合法重复。行内/围栏/缩进代码、表格和引用受保护，OCR 豁免。中止时保留首份内容、取消后端请求，前端标记 `finishReason=repetition`、`partial=true`，提示“检测到重复输出，已停止”；迟到事件不得覆盖终态。此标记不代表后端事件协议新增结束原因。
- 上述长度目标和保守循环检测不构成模型质量保证。自动化测试不能证明任意真实模型不会编造释义、读音或循环；需另做本地、在线真实模型冒烟。


**反馈八（Key 输入区位置）**：`ToolsPanel` 不再渲染顶部独立 `tools-provider-deepseek/tavily/voicerss` 凭证卡片。Key 编辑区改由 `renderKeyFields(provider, capability)` 在 `tools-provider-web` / `tools-provider-tts` 的 `SegmentedControl` 之后渲染，仅在 provider 为 deepseek / tavily（web）或 deepseek / voicerss（tts）时出现；测试 ID 前缀 `tools-web-*` / `tools-tts-*`（`-api-key`、`-save-key`、`-clear-key`、`-key-link`、`-key-state`、`-key-block`，后者带 `data-provider`）。DeepSeek 在两处同时显示时共享 `keyDrafts.deepseek` 与 `tools:deepseek` 密文。


## R5 录屏（schema 24）

- **设置**：`SETTINGS_VERSION = 24`；`Settings.record: RecordSettings`（camelCase）：`hotkey`（默认 Alt+Shift+R，normalize_shortcut 校验）、`sourceKind` (`monitor|window|region`)、`sourceId`、`sourceLabel`、`fps` (24/30/60)、`resolution` (`source|1080p|720p|480p`)、`quality` (`high|balanced|compact` → libx264 CRF 18/22/26)、`audioMode` (`system|microphone|mute`)、`microphoneId`、`showCursor`、`autoFocus`、`focusStrength` (`subtle|standard|strong`)、`countdownSecs` (0..5)、`outputDir`、`ffmpegPath`。旧 schema 无 record 时 serde default 迁移。`update_settings`/`reset_settings` 同步录屏热键与活动录制清理。
- **命令**：`record_status() -> {ok, ffmpegAvailable, ffmpegPath, ffmpegVersion?, outputDir, state}`；`record_sources() -> {ok, monitors[], windows[], microphones[], outputs[], defaultOutput, outputDir}`（monitor id `monitor-<index>`、window id 为 HWND 十进制、browser 窗口 kind="browser"）；`record_choose_dir(current?)`、`record_begin_region_select()`、`record_region_context()`、`record_region_result({x,y,width,height})`（全局物理坐标，≥64×64，保存 region 设置并发 `record-region-selected`）、`record_region_cancel()`；`record_start({sourceKind?,sourceId?,sourceLabel?})`、`record_stop() -> {ok,session?}`、`record_state() -> {ok,state}`、`record_last_session()`、`record_open_folder({path?})`、`record_preview_close()`、`record_set_hotkey({shortcut})`。R8 起不再注册 `record_edit`。
- **运行时状态**：`RecordRuntimeState {status:idle|countdown|recording|processing|finished|error, sessionId?, elapsedMs, remainingMs?, sourceLabel, error?, hint?, outputPath?}`；`RecordSession {id,path,name,createdAt,durationMs,width,height,fps,sizeBytes,sourceKind,sourceLabel,audioMode,autoFocused,editedFrom?,error?}`（path 返回去 `\\?\` 前缀的普通路径）。事件：`record-state` 发给 `settings`/`record-bar`/`record-preview`；`record-session-ready` 发给 `record-preview`/`record-bar`；`record-region-selected` 发给 `settings`。
- **窗口/资产**：静态窗口 `record-bar`（420×76 透明无边框置顶，capture-excluded/no-activate）、`record-select`（透明覆盖层，定位到鼠标所在显示器）、`record-preview`（1180×800、min 900×640、可缩放、R8 起 `decorations:false`/`shadow:true` 无边框）；capabilities 加入三个 label。assetProtocol enable + 输出目录运行时 allow_directory；CSP img-src/media-src 加 `asset: http://asset.localhost`。
- **录制/自动聚焦**：FFmpeg 路径优先 `LEXORA_FFMPEG` → `record.ffmpegPath` → PATH `ffmpeg`；gdigrab + libx264 + AAC；系统声为 WASAPI 默认输出 loopback，麦克风按 cpal 设备 id；鼠标遥测归一化后生成 FFmpeg zoompan 逐段表达式；区域遮罩/选区返回全局物理坐标。


### R5 录屏补充：开始面板（schema 仍 24）

- 新增窗口 `record-start`（`record-start.html`，1040×760 居中原生标题栏，hidden），capabilities 加入；命令 `record_open_start()` 打开/聚焦开始面板（录制中/处理中/截图进行中拒绝并给出 error/hint），并发 `record-start-open`（to `record-start`）；`record_start_close()` 隐藏开始面板。
- 流程：设置页「开始录制」与热键空闲态不再直接录制，改调 `record_open_start`；开始面板加载 `get_state`/`record_sources`/`record_status`，用户确认来源/画质/声音后先 `update_settings({patch:{record:{sourceKind,sourceId,sourceLabel,fps,resolution,quality,audioMode,microphoneId,countdownSecs}}})` 再 `record_start({sourceKind,sourceId,sourceLabel})`；`record_start` 成功后后端隐藏开始面板。`record_region_selected` 现同时 emit 到 `settings` 与 `record-start`。
- 设置页 `RecordPanel` 仅保留录制偏好（autoFocus/focusStrength/showCursor）、保存与编码（outputDir/ffmpegPath）、快捷键；来源/画质/声音控件整体迁入开始面板。导航 `record` 移至快捷助手分组（顺序 overview,quick,chat,record,picker,provider,tools,hotkey,app,about）。
- 主题：record.css 重写为 `--lx-*`/`--taste-*` token；默认浅色、暗色自动跟随；仅框选遮罩保留功能性的半透明黑/白对比描边。


### R5 反馈更新（schema 25）：悬浮胶囊与双路音频

- `SETTINGS_VERSION = 25`；`RecordSettings` 新增 camelCase `microphoneEnabled`（默认 true）、`systemAudioEnabled`（默认 true）；旧的 `audioMode` 保留兼容但采集逻辑忽略之。`record_start` 按两布尔值采集系统 loopback 与/或麦克风，双路有效时 FFmpeg `adelay` + `amix=inputs=2:duration=longest:dropout_transition=0:normalize=1` 混为 48k stereo PCM，再与视频混流 AAC；`RecordSession.audioMode` 为 both/system/microphone/mute。
- `record-start` 窗口改为 660×72 逻辑尺寸、无边框/透明/置顶/跳过任务栏/无阴影；`record_open_start` 定位主显示器底部居中（底边 44 逻辑 px）。新增 `record_start_set_height({height:number}) -> {ok,height}`：宽固定 660，高 clamp 72..540，保持主显示器底部居中（供 dropdown 展开/收起）。热键空闲时若胶囊可见则隐藏，否则打开；`record_start` 成功后隐藏胶囊。
- 开始面板最终交互：关闭图标、来源 dropdown、画质 dropdown、麦克风图标（Mic/MicOff，默认亮）、音量图标（Volume2/VolumeX，默认亮）、仅图标开始按钮（无文案）；提交 patch 包含 microphoneEnabled/systemAudioEnabled/audioMode（派生）等；区域选择结果仍同时 emit 到 settings 与 record-start。
- RecordPanel 移除快捷键 chip/卡片；录屏快捷键仅由「快捷键」页的 HotkeyPanel 维护（`record_set_hotkey`，默认 Alt+Shift+R）。

### R8：胶囊跟随主题、无边框纯播放预览（schema 仍 25）

- `record-start` 胶囊、trigger、麦克风/音量按钮、开始按钮、错误提示、source/quality popover、搜索框、列表项、标签与图标容器不再声明固定圆角，统一由 `taste.css` 全局 `border-radius: var(--taste-radius) !important` 决定；surface 改用不透明 `--lx-surface`，`--lx-shadow-float` 仅用于悬浮层，移除彩色发光；展开 trigger 使用 `accent-soft`/`accent`。
- `record-preview` 无边框自定义标题栏：`.rcp-header` 左键 `startDragging()`、双击 `toggleMaximize()`；窗口按钮 `data-testid="record-preview-minimize|maximize|close"`，关闭仍走 `record_preview_close`。DOM 只保留 `record-preview-window/header/filename/state/loading/error/empty/retry/main/stage/video/big-play/video-error/play/scrub/video-time/meta/open-folder/action-error/close` 等播放与窗口节点；`record-trim-*`、`record-mute`、`record-export*`、`record-timeline` 全部不存在。
- 剪辑能力移除：删除 `record_edit` 命令及 `edit_recording`/`edit_recording_blocking`/`edited_audio_mode` Rust 实现；前端删除 `RecordApi.edit`、`RecordEditInput`/`RecordEditResult`、剪辑专用格式化/解析函数与中英文各 25 个文案键（i18n 每语言 1224 键，`i18n.test.tsx` 同步）。`RecordSession.editedFrom` 保留为旧数据兼容读取字段，不再由任何写路径产生。
- 主题验证：`record-e2e` 检查浅色 `--taste-radius=2px` 时胶囊/trigger/麦克风/开始按钮与预览 stage/play/open-folder/close 计算圆角一致为 `2px`，切换 `black-crimson` 后 `dataset.theme=dark` 且 `record-start` 胶囊背景与 `record-preview` 窗口/stage 背景切换为深色调色板；`isDecorated()===false`、预览视频 `readyState=4` 且实际播放进度前进。

### R9：录屏窗口交互与命名

- `tauri.conf.json`：`record-preview` 仍 `decorations:false`，`shadow:false`；`record-start` 仍 660×72 logical 初始窗口、透明/无阴影/专注。`capabilities/default.json` 增加 `core:window:allow-start-dragging`、`allow-minimize`、`allow-toggle-maximize`、`allow-outer-position`、`allow-outer-size`、`allow-is-maximized`、`allow-is-minimized`，使 frameless 窗口按钮与拖动真正可用。
- `record_sources().monitors[].name`：优先 EDID 友好名（过滤 `Unknown Monitor …` / `Generic PnP Monitor`），其次把 `\\.\DISPLAYn` 变为 `显示器 n`；同一名称进入 `record_start.sourceLabel`、`RecordSession.sourceLabel` 与预览元信息。
- `record_start_set_height({height})`：保持 660 逻辑宽，高度 clamp 72..540；新增保留当前 outer_position 的水平 x 与底边（拖动后展开仍保持锚点）。窗口几何通过 Win32 `SetWindowPos` 原子移动+缩放。
- 前端：`RecordStartWindow` 增加 `record-start-drag`，`.rst-capsule` 的空白/拖动柄 mousedown 调 `startDragging`；菜单与胶囊全宽贴合、无阴影/透明间隙，窗口按测量高度自适应（150% DPI 实测 source 198、quality 268 逻辑 px）。`RecordPreviewWindow` 大播放按钮改用 `inset:0;margin:auto` 居中且无 hover transform；header 拖动与最大化/还原/最小化按钮走 `recordWindowControls()`；预览不再显示 `session.error`（仍保留字段与后端数据），仅保留操作错误。
- i18n 新增 `record.start.drag`（zh 拖动录制面板 / en Drag recording panel），每语言 1225 键。
- 测试：`record-e2e.mjs` 使用 OS 级物理鼠标拖动并断言窗口 outerPosition 变化、拖动后下拉高度/底边锚点、真实大按钮播放、`isMaximized/isMinimized` 状态；预览与胶囊无 `.rcp-error` 警告/阴影，显示器名不含 DISPLAY 设备路径。

### R10：胶囊尺寸动画、生成加速、多屏框选

- `record_start_set_height({height,width?})`：width 可选（有限值 clamp 240..660），height 72..540；返回 `{ok,height,width}`。折叠状态的宽度存 `RuntimeSlot.start_panel_width`，`record_open_start` 以该宽度×72 贴合主屏底居中打开。可见窗口的调整通过后台线程 180ms 缓动动画（`START_PANEL_ANIMATION_GENERATION` 取消过期目标），保持当前中心 x 与底边；拖动后的位置在展开/收起时保持。
- 前端：`RecordStartApi.setHeight(height,width?)` 透传 width；`RecordStartWindow` 测量 `.rst-capsule-inner` 自然宽度及 `.rst-menu` 宽度并 Observed；来源菜单 620、画质菜单 480 logical；.rst-capsule 填满窗口且折叠宽度随内容（实测 472）。
- 预览：移除 `record-preview-maximize` 与 `record.preview.maximize`，保留 `record-preview-minimize`/`record-preview-close`；双击标题栏仍 toggleMaximize。
- 聚焦：`build_focus_filter` 生成 crop/scale 表达式；`focus_args(input,output,filter,quality)` 使用 ultrafast + 分档 CRF/maxrate/bufsize；`raw_capture_args` 在同输出尺寸时不再生成 `-vf scale`。
- 框选：`record_begin_region_select` 的 `RegionContext` 为虚拟桌面并集（originX/Y/width/height/scaleFactor）；新增命令 `record_region_hover_at({x,y}) -> {ok,rect?:{x,y,width,height}|null}`，参数为全局物理坐标。前端 `RecordApi.regionHover(x,y)`；悬停高亮 DOM `data-testid="record-select-hover"` 显示物理尺寸；无位移单击使用吸附矩形，拖动则为自由框选；`.rsel-cross-v/.rsel-cross-h` 已删除。
- i18n：新增 `record.start.drag`，删除 `record.preview.maximize`，每语言 1224 键；更新 `record.select.hint` 与 `record.start.source.regionHint`。

### R11：胶囊自动聚焦按钮、框选移动与图标工具条

- `RecordSettings.autoFocus` 继续由 settings schema 保存（默认 true）；`record-start` 提交 patch 现包含 `autoFocus`；胶囊新按钮 `data-testid="record-start-autofocus"`，`aria-pressed` 表示状态，`aria-label/title` 为「跟随鼠标自动聚焦」/「Auto-focus on cursor」，无文本。
- `record_start_set_height` 目标去重：相同物理 x/y/width/height 的连续调用不重启动画；动画时长 220ms ease-out quartic、6ms 帧节拍 + `timeBeginPeriod(1)`。
- `RecordSelectWindow`：点击 `record-start-source-region` 即自动调用 `record_begin_region_select`；选框内 mousedown 进入 move 模式；`record-select-actions` 仅在选区完成（非拖动）或错误时出现，定位在选区右下角（右缘对齐、下方 8px 或上方翻转）；按钮 `record-select-cancel`/`record-select-confirm` 仅含 SVG 图标，文本为空，可访问名保留；无 `.rsel-cross-*`。
- i18n 新增 `record.start.autofocus.label`，每语言 1225 键。

### R12：FFmpeg 缺失下载入口、选区缩放手柄、record-frame/顶部录制条

- i18n 新增 `settings.record.ffmpeg.missingHint`、`settings.record.ffmpeg.download`，每语言 1227；`settings.record.nav/title` 中文「快速录屏」/英文 Quick recording。
- FFmpeg 缺失状态 DOM：`record-ffmpeg-missing`（提示）、`record-ffmpeg-download`（按钮，调用 `openExternal("https://www.gyan.dev/ffmpeg/builds/")`）；输入/按钮位于 `.rec-ffmpeg-control`，焦点环仅由外层控制。
- 选框缩放：新增 8 个 `data-testid="record-select-handle-{nw,n,ne,e,se,s,sw,w}"`，鼠标拖动改变选区大小，最小 64×64 物理像素并 clamp 到虚拟桌面；拖拽期间隐藏手柄与浮条，松开恢复。
- 新窗口 label `record-frame` / url `record-frame.html`：透明、无边框、alwaysOnTop、skipTaskbar、focus:false、初始隐藏；由后端在录制开始时定位到所选源物理 bounds（显示器/窗口/区域），并设置 capture-excluded + no-activate + ignore cursor events；`.rec-frame` 为主题 accent 2px 边框 + inset glow。
- `record-bar` 窗口保持 420×76 logical 但 DOM 填满全窗口、纯主题背景/主题圆角/无阴影；`show_record_bar` 定位改为所选源所在显示器顶部中间（水平居中，顶部 24 logical px），倒计时/录制/处理可见，完成后与 frame 一起隐藏。

### R13：FFmpeg 只读路径与自动安装、录制条按源顶部居中

- 设置页 FFmpeg 区域不再有可编辑 input；`record-ffmpeg-path` 为只读 CODE，显示实际解析后的 ffmpeg.exe 完整路径；「重新检测」仅刷新 status；缺失时按钮文案「下载」/Download（安装中「正在安装…」/Installing…），新命令 `record_install_ffmpeg() -> {ok,path,version}` 自动下载安装并返回路径，前端保存 `record.ffmpegPath`。
- i18n 删除 `settings.record.ffmpeg.placeholder`，新增 `settings.record.ffmpeg.installing`、`installError`，每语言 1228 键。
- 录制条定位规则：按源 bounds 顶部中间（水平居中、顶部 24 logical px × monitor scale，clamp to monitor）：monitor/window/region 三种来源一致；`record-frame` 精确覆盖同一 bounds。`show_record_frame`/`show_record_bar` 首显后延迟重施 bounds/position 以抵抗静态窗口初始化覆盖。

### R14：四档聚焦、覆盖层开关、即时预览与删除、Alt+Q

- `RecordSettings` 新字段 `showRecordingFrame`、`showStatusCapsule`（默认 true）；schema 版本26，旧默认 hotkey `Alt+Shift+R` 迁移 `Alt+Q`，自定义保留。autoFocus/focusStrength 字段保留，设置页四档单选映射 off→autoFocus=false、subtle/standard/strong→autoFocus=true+focusStrength。
- `RecordRuntimeState.progress?: number`（0..100），processing 时预览显示进度；停止后立即隐藏 record-bar/frame并显示 preview；完成切视频。
- 新命令 `record_delete_session() -> {ok}` 删除 last_session 文件并清空会话/状态；预览 `record-delete` 位于 `record-open-folder` 前，二次点击确认。
- `record-bar` 窗口360×56 logical（物理540×84 @1.5），DOM填满；FFmpeg配置无input/主题边框/版本状态行，纯文本code路径+轻量重新检测按钮；缺失时下载按钮/自动安装逻辑保持。
- 胶囊聚焦按钮 `record-start-autofocus` 变为下拉 trigger（data-focus-mode/aria-expanded），菜单 `record-start-focus-menu` 选项 testid `record-start-focus-{subtle,standard,strong,off}`，顺序轻微/标准/较强/关闭；提交 patch 增加 `focusStrength`。

### R15：浮层/图标/FFmpeg换行/条尺寸/删除关闭/硬件录制

- 浮层视觉：source/quality/focus 菜单均为独立圆角浮层（margin-bottom8px），胶囊不因来源/画质菜单拉宽；focus 菜单208px宽，原生窗口保持胶囊宽度；点击外部/Esc关闭行为不变。
- 聚焦图标：DOM `.rst-focus-icon[data-mode]` 内为单个 Lucide Focus `svg`（stroke-width 1.5/2.05/2.7/1.7），off 加 `.rst-focus-off-slash`。
- FFmpeg路径完整换行；`record-bar` 280×44 logical；预览删除确认成功调用 `record_preview_close` 直接隐藏预览。
- 录制原始编码探测顺序 AMF→NVENC→QSV→libx264，实际使用记日志；硬件编码 CBR 低延迟，软件回退 zerolatency+自适应预设；聚焦生成 zerolatency+filter_threads0。

### R16：浮层锚点/无原生动画、220×36条与条外错误、聚焦增强与自适应编码

- `record_start_set_height` 新可选参数 `animate: bool`；false 时原生窗口立即到位，不播放补间。菜单入场动画120ms（opacity+3px translateY）；聚焦菜单内容自适应并锚定聚焦触发按钮中心，clamp窗口内。
- 录制条220×36 logical；条内不渲染错误文本/重试/错误状态，错误仅在预览/设置页；`record-bar-error`/`record-bar-retry` 不再产生。
- focus_zoom: subtle1.30、standard1.50、strong1.85；FFmpeg长路径自动换行不截断。
- 原始采集FFmpeg低优先级；边框3px无glow；生成聚焦编码器按真实尺寸基准在CPU ultrafast与硬件间选择并缓存，日志记录 raw capture encoder / focus encoder。

### R17：菜单显示时机、硬件编码自动回退、点击特效

- 下拉菜单 DOM 在 resize 阶段先隐藏（无 `.is-revealed`），两帧后显示并播放120ms动画；胶囊宽度/位置不变。
- 硬件原始编码器须通过实际输出尺寸三帧验证，否则回退 libx264；启动320ms内硬件 FFmpeg 异常退出或无法启动时自动以 x264 重新开始采集。日志保持 `raw capture encoder=...` 与 `focus encoder=...`。
- 自动聚焦开启且有鼠标轨迹时，点击反馈由前置 drawbox 链生成：白点0.95、青色0x00E5FF三环（透明度0.95/0.68/0.38），时窗0~430ms；超29k字符预算自动等间隔抽样。

### R18：固定画布命中测试、R14编码回滚、圆形点击光圈开关

- `record-start` 原生窗口固定逻辑660×540，`record_start_set_height` 不改变窗口几何。`record_start_set_hit_regions([{x,y,width,height}])` 接收窗口内相对逻辑坐标；只对这些区域及鼠标按下期间响应，其他透明区域穿透。
- 原始录制恢复 libx264 veryfast+CRF+yuv420p；聚焦恢复 libx264 ultrafast+CRF/maxrate/bufsize；无硬件编码/低优先级/zerolatency/自适应选择；荧光边框恢复主题色发光。
- RecordSettings 新增 `clickEffects: bool = true`（设置页「点击特效」/“Click effects”开关）。仅 autoFocus && clickEffects 时，鼠标左键点击触发 record-click 覆盖窗口：透明置顶点击穿透、可被录制、主题色两圈圆形扩散+中心点约0.5s，600ms隐藏。

### R19：框选无顶部提示、仅圆形描边光圈、停止预览时序、高画质参数

- 自由框选 overlay 不再渲染顶部文字提示；其余吸附/框选/手柄/操作条/Esc/Enter 不变。
- record-click 仅两圈主题色圆形描边（14→112px，3/2px，460/500ms，延迟75ms），无中心点、无box-shadow/背景/模糊。
- 停止录屏：预览窗在原始 gdigrab/FFmpeg 子进程退出前保持隐藏；bar/frame capture-excluded可继续显示直到raw退出；停止命令不提前显示预览。
- quality_crf high16 balanced19 compact24；focus_args high CRF16 maxrate100M buf200M、balanced19/50M/100M、compact24/20M/40M。

### R20：点击水波纹组件

- 新增运行时依赖 `lwkripple=0.1.0`（MIT）；record-click 内容以 `ripple()` controller 实现真实水波，`preset pond`，仅 click-effect 事件触发 `drop(中心)`，高光/阴影由当前主题 `--lx-accent` 动态计算，无 color 填充；覆盖窗200×200，隐藏延时950ms。

### R21：Canvas UI Ripple 点击特效

- `RecordClickWindow` 使用 vendored Canvas UI Ripple（WebGL2）`createRipple`；参数见 architecture R21；主题色 `tint` 为本地最小适配；组件许可证文件保留。lwkripple 不在依赖中。

### R22：Canvas UI Ripple 适配契约

- 透明水波纹只显示内部圆形区域：glint阈值+径向edgeMask，预乘alpha，离屏WebGL转可见2D canvas，显示canvas圆形clip；120×100逻辑窗（宽度可能被系统最小宽钳制为约135）；仍透明置顶点击穿透可录制，950ms隐藏。E2E RIPPLE_ALPHA断言四角alpha0且透明背景。

### R23：划词工具栏溢出/更多菜单

- 工具栏 data-settled=false 时不可见；只有原生窗口 resize 与防裁切检查通过后首次可见，可见后同一数据下按钮数量不变。
- 更多菜单为无阴影独立主题圆角卡片（宽max-content约146px、gap8px、右对齐更多按钮），stage100vw防止窄窗裁切；仅菜单120ms ease-out opacity+translateY(3px→0)，原生窗口先resize后两帧重绘再揭示。

### R24：Picker 首次显示时机

- show_picker/show_toolbar 不再直接显示透明窗口；渲染器调用 picker_resize 后，窗口才在最终测量几何首次显示。resize相同尺寸/位置跳过原生设置；隐藏表面清理 pending。

### R25：工具服务品牌图标与本地化名称

- web/tts provider id 对应官方图标：deepseek svg、searxng svg、wikipedia svg(currentColor)、tavily svg、google PNG、voicerss PNG；选择器内不得出现 Globe2 fallback。
- tts google 显示名由 settings.tools.ttsProviderName.google 提供（zh: Google 翻译, en: Google Translate）。

### R26：系统托盘菜单项目

- 菜单顺序固定为设置、启用划词、分隔线、快速翻译、快速聊天、快速录屏、分隔线、退出；无本地模型启停项。快速翻译/聊天根据对应 enabled 设置置灰；本地化随 settings.app.language。

### R27：许可证契约

- app state license 返回 MITNC-1.0；关于页/侧栏显示 MITNC-1.0，协议文字 MIT + NO CLAUDE License (MITNC-1.0)。根 LICENSE 为 MITNC-1.0 全文，第三方组件与依赖保留原许可证。

### R28：显示守卫时间

- 划词窗口延迟首次显示时，失焦保护期必须从实际 show 时刻起算；正常的外部点击/键盘/滚轮/失焦关闭语义不变。

### R29：输入关闭工具栏的键过滤

- 仅非修饰/非锁键的 KeyPress 触发键盘关闭工具栏；CapsLock/NumLock/ScrollLock、Shift/Ctrl/Alt/AltGr/Meta 不触发。其他关闭行为不变。

### R30：快捷聊天操作栏

- 用户文本消息（非流式）下方显示复制/朗读图标，不显示重新生成/分支；仅图片消息不显示空操作栏。复制与朗读复用助手消息能力、反馈与 aria-pressed；图标按钮默认轻量可见。

### R31：快捷笔记契约

- settings.notes.hotkey 默认 Alt+R；notes_set_hotkey 失败保留旧值并返回 error/hint。
- notes 数据目录为 <data>/notes；分类文件夹=目录；笔记=md/markdown/txt；sidecar=.lexora-notes.json。notes 窗口关闭隐藏，不销毁；面板快捷键 Alt+R 切换显示。
- 用户文本消息 Notes UI 语言跟随 backend locale；锁定预览不可编辑；自动保存 Markdown；斜杠菜单中文词条。

### R34：笔记外观与目录

- 全宽开启时编辑内容铺满预览区（留安全边距）；目录点击瞬时滚动到对应标题；Markdown 导入兼容修复 +- 列表伪影。

### R35：笔记默认阅读列

- 未开启全宽时，标题区与编辑区最大宽度 1000px 并居中，左右内边距 `clamp(32px, 4vw, 56px)`（≤760px 视口为 28px）；全宽模式与目录右侧预留位规则保持不变。

### R36：快捷笔记屏幕外块排版

- 可估算的文本类顶层块（段落/标题/无序·有序·待办·折叠列表/引用）携带 `data-nt-est` 与 `--nt-est-h`，由 `content-visibility: auto` 在远离视口时跳过排版，估算高度保持滚动条与滚动锚定稳定；`codeBlock`、表格、分割线、媒体等不加标记、始终正常渲染。
- 估算由 `@chenglou/pretext` 的画布测量 + 富文本断行完成；编辑停顿后才重估受影响块；窗口/全宽/目录宽度变化复用缓存句柄；字体/字号/主题字体切换分帧重估。支持 `content-visibility` 的 Chromium 生效，不支持时所有块按原样布局。

### R37：快捷笔记媒体块格式

- 顶层视频块保存为 `<video src="…" data-name="…" width="…" controls></video>`（带图注包 `<figure>` + `<figcaption>`）；自定义过显示宽度的图片保存为 `<img src="…" alt="…" width="…">`（带图注包 `<figure>`）；文件块无图注保存为 `<embed src="…" data-name="…">`、有图注保存为 `<figure><a href="…">名称</a><figcaption>…</figcaption></figure>`。URL/名称/图注做 HTML 转义。未缩放且无图注的图片仍为标准 Markdown 图片；音频沿用 raw `<audio>`。
- 重新打开时上述 HTML 由 BlockNote HTML 解析器还原为相同块类型、名称、图注与 `previewWidth`；旧版被写成 `![name](data:video/…)` 的 image 块自动迁移为 video 块。嵌套层级中（非顶层）的媒体块不使用本映射，沿用 BlockNote 原导出行为。

### R38：快捷笔记 Notion 皮肤契约

- 快捷笔记（仅 `html[data-window="notes"]`）采用 Notion 风格的皮肤 token 与组件样式；颜色、强调色跟随当前 Taste palette，浅色/暗色分别由 `data-theme` 切换；块类型下拉、斜线菜单等 body portal 继承同一套 `--nt-*` token。
- 折叠标题：chevron 按钮 24×24，hover 圆底，展开时仅 SVG 旋转 90°；折叠子内容与标题文本列对齐，展开/折叠后的块高估时须与真实高度一致，点击 toggle 后下一帧刷新估算。列表 marker 不改变行盒高度；正文/列表行高 1.68；不可估算块（代码块/表格/分割线/媒体）保持原样渲染。
- 换肤不改变笔记存储格式、布局宽度（侧栏 256px、阅读列上限 1000px）、快捷键或交互语义；R36 的 `content-visibility` 与 R37 的媒体往返契约继续成立。
- R39（分支 `feat/notes-plate`）：笔记仍存 Markdown（R37 raw-HTML 媒体契约不变，由 Plate 自定义 markdown 规则输出/恢复）；旧 `<details>` 转 Plate `toggle` 并可往返。新增 `notes_ai_send(requestId, messages)` / `notes_ai_abort(requestId)` 命令，事件 `notes-ai-event` 仅定向到 `notes` 窗口，复用现有 `engine.chat_stream` 与模型配置；独立 `notes_ai_task` 不与 `chat_task` 共用，不要求额外外部服务。未配置模型时返回与聊天窗口一致的错误/提示并以 `type:error` 事件结束。
- R39.1：切换笔记不再写盘（仅用户编辑触发 save）；程序化切换通过直接替换 Plate children 完成并清空 undo/redo，不产生可撤销的跨笔记操作。AI 续写的「接续到原文」在捕获 range 的 focus 处插入，无 range 时与「插入下方」相同；其它 AI 动作语义不变（改写/精简/翻译→替换选区，解释/自定义→插入下方，均可丢弃）。
- R39.2：AI 交互以 Plate 官方 AIKit 为准：选区/光标菜单、chat 预览、inline 流式预览、Accept/Discard/Insert below/Try again；评论与 AI suggestions diff 不启用，所有菜单命令通过 `notes_ai_send` 以 generate 文本结果返回。AI 草稿写操作带 `withoutSaving`，不在流式阶段触发 `notes_save`；Accept/Discard 清理完毕后保存最终文档。`notes_ai_send` / `notes_ai_abort` 及 `notes-ai-event` 协议保持 R39 定义。
- R39.3：编辑器 UI/交互统一采用 Plate Playground 官方组件与默认英文菜单（Blocks、Fixed/Floating toolbar、斜线菜单、BlockMenu/Dnd）；Lexora 只保留外壳、笔记/Markdown 持久化、媒体 data-URL 粘贴、AI Lexora transport 与 Pretext 适配。CopilotKit、Excalidraw/Code Drawing 交互与 AI Comment/diff 暂不提供；官方菜单中这些项保留占位但不会调用外部服务。
- R39.4：顶部固定栏移除，仅保留划词浮动工具栏；划词栏按选区 viewport rect 定位。Markdown 可用 official MDX 节点（Callout/Column/TOC/Date/公式）且解析前安全转义非标签 `<`，不得截断旧长笔记；Comment 草稿/提交不崩溃；Table 背景色使用 `bg-[var(--cellBackground)]`；Suggestion 与 Code 语言切换沿用官方行为。
- R39.5：Excalidraw/Code Drawing 为真实可用节点；Markdown 使用 `<excalidraw payload="base64(...)"/>` 与 `<code_drawing payload="base64(...)"/>` 持久化节点数据（payload 为去掉 id/children/type 后的字段对象），复开恢复画布/代码与预览；Footnote 菜单项与插件不再提供。Command 面板 z-index 1000 不透明；Date 日历 32px 网格；斜体允许合成；Suggestion 激活态可见；Code Block token 按语言低亮着色。
- R39.6：`settings.notes.aiSkills` 是 Ask AI 菜单的唯一技能源（Rust 与前端均有默认+规范化）：内置技能名称/提示词按界面语言解析，`prompt` 非空覆盖默认，启用项按 `mode` 分为划词改写（selection → chat 预览/Accept 替换）与光标续写（cursor → insert 内联流式）。AI prompt 中 `{editor}` 必须由 transport 替换为选中文本/当前上下文，不得把字面占位符发给模型。编辑器可见文案（Command 面板、划词栏、Turn into、AI 菜单、Link 浮层、Date 日历）跟随 `useI18n().locale`；切换语言/技能在 NotesRoot focus 或 notes-show 时同步。
- R39.7：Ask AI 菜单必须锚定当前选区/光标 rect（bottom-start），不得固定在笔记列中央；选区手动 Ask AI 输入的 loading 反馈留在选区正下方（Thinking→Editing）；通过 Ask AI 技能或斜线 AI 技能发起的请求必须显示笔记区（不含侧栏）底部居中的全局状态条（Thinking→Writing），完成或停止后隐藏；Stop 必须 abort 请求。两类反馈不可同时出现。
- R39.8：技能请求完成后在笔记区底部居中显示独立的三横向按钮确认条（接受/丢弃/重试），不得复用反馈 A 的输入/菜单确认；划词技能可另保留只读预览卡，光标技能完成后无附加菜单；接受替换/确认并保存，丢弃撤销 AI 预览，重试重新发起。反馈 A 的确认菜单必须在完成时及选区/窗口变化后跟随当前选区/光标，或内联生成内容的末尾位置，不能固定在旧初始锚点或笔记区中间。
- R39.9：笔记窗口任何 uncaught error / unhandled rejection / React render error 必须写入 `<data>/logs/crash.log`（含时间戳、kind、message、stack、componentStack、最近 AI breadcrumbs）；UI 崩溃不得留下不可恢复的白屏——ErrorBoundary fallback 支持重试/重新加载，notes-show 自动 reload；WebView2/window 销毁导致 notes 窗口缺失时 Alt+R/show 必须重建窗口而非静默失败。
- R39.10：AI 重试前必须清空流式块状态（`_blockPath/_blockChunks/streaming`）；流式插入遇到失效路径/解析异常不得冒泡为 React 崩溃，须重置锚点或记录 `ai.stream.*` 后继续/结束；切换笔记前必须中止并清理正在进行的 AI 流与预览，不得跨笔记写入。
- R39.11：多块流式首包不得用预期块数盲算末尾路径——实际插入块数少于预期/被 normalization 合并时必须回退到有效子块并更新 `_blockPath/_blockChunks`；表格单元缺少 resize provider 时不得抛出 `TableResizeContext is missing`，应以降级 no-op resize 渲染。
- R39.12：选区型 AI 交互（选区技能与手动划词 Ask AI）必须以 Plate inline suggestion diff 直接写入正文：红=原选区、绿=AI 建议；确认菜单（含 Ask AI 输入、接受/丢弃/插入下方/重试）必须位于选区/建议下方，不得翻到上方；未接受的 diff 不得进入 autosave，Accept 后保存最终文本、Discard 恢复原文。AI command/光标生成必须以紫色 inline preview 展示，完成后使用笔记区底部居中的三按钮确认胶囊（不弹 AIMenu）。
- R39.13：单块选区改写必须以**整段原选区红色 remove suggestion 保持原位 + 完整 AI 改写在红色之后绿色 insert suggestion** 的顺序展示，不得用字符级 diff 交错红绿；绿色随流式只更新累计全文。任何确认面板必须完整显示在视口内（正常高度优先在选区下方；空间不足时允许 flip/shift 并在超矮窗口内部滚动），不得被底边/容器裁切。Discard/Try again/Insert below 必须清理 transient suggestions 且不破坏用户历史。
- R39.14：R39.13 的顺序保证同样适用于跨多段文字选区与块选区（不得退回字符级 diff）；多段 Accept 后绿色内部换行必须成为正常段落，红字删除后的空段不得残留，未选中前缀/后缀应保留。
- R39.15：流式 edit 的绿色 insert suggestion 必须每一包更新为累计完整 AI 文本（不得停留首包）；Accept 与 Insert below 使用的绿色内容必须与流式展示及最终 assistant 全文一致。
- R39.16：选区 edit 完成态确认面板不得以浮层覆盖正文/绿色建议；必须在编辑器视口下方占用真实布局空间（底栏停靠/缩减编辑区），任何窗口尺寸下 menu 完整位于视口内，长内容时可滚动编辑区查看。Accept/Discard 后必须恢复原始布局 padding。
- R39.17：所有 AI 菜单/操作优先渲染到笔记布局内 `#nt-ai-dock` footer（真实 flex 空间，非浮层）；编辑区自动让位且内容永不被遮挡，任何窗口高度 footer 完整可见；command 用紧凑输入+横向 chips，confirm 用单行输入+四操作，loading 用 spinner+Stop。debounce save 在存在 pending suggestion 时必须只保存原始文本投影，绝不落盘红/绿草稿。
- R39.18：取消底部 footer；选区 edit 完成后以红/绿建议末尾的极简行内胶囊提供 `接受 / 丢弃 / 重试 / 更多(⋯)`，更多才展开输入与插入下方。面板必须位于目标块下方且通过临时 margin/padding 预留真实空间，不覆盖任何段落或建议；内容超出可视区时自动滚动使其完整显示。初始提问为同位置紧凑 composer（输入+技能 chips）。R39.17 中 footer 相关要求由本条取代；draft-safe autosave 继续有效。
- R39.19（覆盖 R39.18 中 UI 部分）：初始 Ask AI / `/ai` 菜单恢复为原浮动 Popover（输入+纵向技能列表）；edit 完成态行内胶囊只保留 `接受 / 丢弃 / 重试` 三按钮，不得显示 More/展开输入/插入下方。行内 loading 小胶囊保留；面板不遮挡/不截断及 draft-safe autosave 要求继续有效。
- R39.20：`continueWrite` 生成结束必须抑制相邻重复/preview 前缀复读（只留完整一个），且不得误删真正不同内容的段落；Discard 必须彻底移除 AI preview blocks、anchor、AI marks 并恢复原文，Retry 必须先清旧 preview 再生成；不得因残留 preview 出现双份内容。
- R39.21：笔记区域禁止 WebView 原生右键菜单；媒体工具条、caption/editor/block placeholder、块右键菜单等可见文字必须随界面 locale 切换。默认内置技能仅 9 个（不含 generateMdxSample/generateMarkdownSample），默认 prompt 为英文优化文本；NotesSettings 持久化 `defaultStyle`（font/smallFont/fullWidth/toc）并在设置页顶部编辑，笔记在无自定义外观时应用默认外观，单篇覆盖必须保留。
