# DeepSeek 工具 API 调研与接入建议

调研日期：2026-12-20。资料来自 DeepSeek 官方文档：
- 网页搜索与抓取：https://api-docs.deepseek.com/zh-cn/guides/search/
- 语音合成：https://api-docs.deepseek.com/zh-cn/guides/tts/

> 本文是架构与产品决策调研，其中的「复用 DeepSeek 模型 Key」「应用层预检索（RAG）」是当时的候选方案。最终实现已按后续反馈调整：工具 Key 独立只写并经 Windows DPAPI 加密存储，不再复用模型 Key；聊天联网改为模型原生 `tools` / function calling（`web_search` / `web_fetch`，最多 4 轮，在首次显式点击联网图标后由模型按需调用）；TTS 接入聊天、快捷翻译与划词朗读并统一回退系统语音。当前实现细节见 `docs/architecture.md` 与 `docs/contracts.md`。

## 1. 网页搜索 Search API

- Endpoint：`POST https://api.deepseek.com/v1/tools/search`
- 鉴权：`Authorization: Bearer <DeepSeek API Key>`，`Content-Type: application/json`。
- 请求：`query`（必填，1–10000 字符）、`count`（1–50，默认 10）、`need_content`（默认 false）、`ori_question`（用户原始问题，帮助理解意图）、`localization`（优先本地化结果的 IP）。
- 响应：`results[]`，字段 `title`、`url`、`snippet`、`summary`（约 600–800 字符，适合给模型读）、`content`（仅在 `need_content=true` 时返回正文）、`site_name`、`site_icon`、`date`、`authority`（0–4）、`rerank_score`（0–3，≥1.5 为优质结果）。
- 搜索语法：`site:` / `-site:`、`-` 排除、`"..."` 精确匹配、`lang:`、`after:` / `before:`。
- 限制与计费：账号级 Search QPS 100；按成功请求计费（仅 HTTP 200 且 `results` 非空），5 元 / 1000 次；失败、无结果、超时不计费。`count` 不影响价格。
- 注意：这是**客户端直接调用**的原始工具 API，计费独立于模型 token；若改用「联网工具」由模型服务端搜索，则只计模型 token，但能力与协议绑定 DeepSeek 模型。

## 2. 网页抓取 Fetch API

- Endpoint：`POST https://api.deepseek.com/v1/tools/fetch`，同一 Bearer 鉴权。
- 请求：`url`（必填，HTTP/HTTPS，含 host，不可带用户名/密码，<=8192 字符）。
- 响应：`{title, content}`，`content` 为转换后的 Markdown 正文。
- 限制与计费：账号级 Fetch QPS 25（目标域名另有独立 QPS）；成功且有正文才计费，5 元 / 1000 次。错误：400 参数、401 Key、402 余额、403 安全策略拒绝、404 无可用正文/被站点策略拦截、408、413、429、5xx/504；只读请求，402 需充值，4xx 不应原样重试。
- 内容受目标站点可用性和访问策略影响，不是「任意页面必抓」。

## 3. 语音合成 TTS

- 整段合成：`POST https://api.deepseek.com/v1/tools/tts`，JSON `{text, voice_id?, format?, filter_markdown?}`；响应体流式返回 `audio/wav`（默认）或 `audio/pcm`（24 kHz、16 位、单声道）。`text` 非空且最多 10000 计费字符、请求体 <=64 KiB；`voice_id` 为 `stella`（海星，默认女声）或 `tide`（暗潮，男声）；`filter_markdown` 默认 true；不支持语速调节与断点续传；单次最长 30 分钟音频。
- WebSocket 流式：`wss://api.deepseek.com/v1/tools/tts`，查询参数 `voice_id`、`format=pcm|opus`（默认 pcm；opus 为裸包，不是 Ogg 文件）、`filter_markdown`；发送 `{"event":"text","text":"..."}`，最后 `{"event":"finish_text"}`；二进制帧为音频；结束文本消息 `{"event":"finish","code":"success|...","message":"..."}`。60 秒内未收到文字会结束会话；单次会话 <=30 分钟、<=10000 计费字符 / 64 KiB。
- 语种自动识别，支持 zh/yue/en/ja/ko/ms/ar/id/th/vi；无 speed 参数。
- 限制与计费：每账号最多 50 个并发请求；429/503/504 重试；400 可能为无可读文本或内容审核失败；汉字计 2 个字符，其他字符 1 个；10,000 字符标价 3 元，当前限时 5 折约 1.5 元。

## 4. 配置分类建议：新增「工具服务 / Tools」独立分类

**建议新增独立分类，而不是塞进模型服务商预设或系统提示词。**

理由：
1. Search/Fetch/TTS 都固定使用 `api.deepseek.com` 的 Bearer Key，与当前对话模型（DeepSeek / OpenAI / Moonshot / 本地模型）无绑定关系；放进服务商预设会让用户误以为切换模型会影响工具。
2. 计费独立且按次/字符计费，需要独立的启用开关、额度提示与用量心理预期，默认全部关闭。
3. 三组能力触发入口不同：搜索/抓取属于快捷聊天；TTS 属于全局朗读（划词结果朗读、聊天朗读）；需要独立配置语音、音色、开关。

建议配置结构（后续新增 schema 版本）：

```jsonc
"tools": {
  "deepseek": {
    "apiKey": "",                 // 可提供「复用 DeepSeek 模型服务 API Key」；否则独立保存
    "webSearch": { "enabled": false, "count": 5, "fetchPages": false },
    "tts": { "enabled": false, "voiceId": "stella", "format": "wav", "filterMarkdown": true }
  }
}
```

设置 → 工具服务：Key、测试连接；网页搜索/抓取开关；TTS 开关、音色（海星/暗潮）与试听；显示计费说明与「每次搜索/朗读将产生 DeepSeek 费用」。

## 5. 快捷聊天接入网页搜索 + 抓取

**推荐第一版采用应用层预检索（RAG），而非仅依赖模型原生工具调用。** 原因：Lexora 支持 OpenAI 兼容服务商与本地模型，原生 `tools` 调用只有支持 function calling 的模型可用；应用层预检索对本地与所有在线模型一致。

流程：
1. 触发：输入框新增「联网」按钮/开关，或 `/search <问题>` 显式调用；默认不自动搜索，避免意外扣费。检测消息中的 URL 时提供「抓取此链接」动作。
2. 后端新增命令（Rust `reqwest`，Key 仅存在后端）：
   - `tools_web_search(query, count, oriQuestion)` → Search API，必要时并发调用 Fetch 抓取 top N 链接正文（需限流，避免一次触发过多费用）；返回结构化来源。
   - `tools_web_fetch(url)` → Fetch API，返回 `{title, content}`，限制正文注入长度（如 12000 字符）并缓存。
3. 上下文注入：将结果格式化为带编号的 `<web_sources>` 块（标题、URL、日期、摘要/正文摘录）追加到本次请求的 user 内容前或 system 后，明确告诉模型「优先依据来源回答，引用来源编号/链接；来源不足要说明」，不把来源伪装成用户原文；持久化可只存来源摘要元数据，不存大段正文。
4. UI：用 Rare UI `AiStatus` 的 `researching`（搜索）/ `writing` 状态展示阶段；回答下方显示可折叠来源卡片（标题、站点、URL、snippet），点击外部打开；失败降级为普通回答并显示错误（余额不足/限流/抓取失败）。模型能力：DeepSeek / 海螺 / 本地等支持工具调用的模型可后续升级为模型自行决定多轮 search/fetch；对本地模型保持预检索。
5. 风险：Search/Fetch 返回的网页内容是不可信数据，必须防提示注入（系统提示明确忽略网页中的指令）；抓取受站点策略影响；给正文做长度裁剪与来源数量上限。

## 6. 全局朗读接入 TTS

现状：朗读由前端 `window.speechSynthesis`（系统语音）完成——聊天框朗读与划词结果朗读各自调用。

建议：
1. 抽成统一 `speech` 服务/ hook：`speak(text, {engine})`，可选 `system`（默认，保留现有行为）或 `deepseek`（工具服务配置开启后）。
2. `deepseek` 引擎调用后端新命令 `tools_tts(text, voiceId)` → POST `/v1/tools/tts` 返回音频字节（后续可用 Tauri command 返回 base64 或 blob），前端用 `Audio`/`URL.createObjectURL` 播放；播放状态与停止逻辑统一，切换/关闭时释放 object URL 并 abort 当前请求；错误回退系统朗读并在界面提示。
3. 第一版用整段 HTTP（wav）即可覆盖「朗读回答/划词结果」；长文本按 ≤10000 计费字符分段（注意中文字符计 2，6000 汉字上限更安全）或限制单次朗读长度；结果按文本 hash 做内存/磁盘缓存以避免重复计费。
4. WebSocket 流式 TTS 仅在需要「模型还在生成时就边生成边朗读」时启用；WebSocket 不是必需的第一版能力，opus 还需额外解码封装。
5. 全局范围：划词结果朗读按钮、快速聊天 AI 消息朗读按钮统一调用新服务；设置 → 工具服务中配置音色并试听；未启用/无 Key 时无感回退系统语音，不阻断现有功能。
6. 注意：语音内容会发送到 DeepSeek 服务端；敏感文本应有明确提示或默认不发送；需确认用户授权与计费提示。

## 7. 结论与实施顺序

1. 先加独立「工具服务」分类 + Key/开关/计费提示（schema 新版本，默认关闭）。
2. 聊天联网：先做显式搜索 + URL 抓取的预检索链路与来源展示，再考虑 DeepSeek 原生 tool calling。
3. 朗读：统一系统/DeepSeek TTS 接口，先整段 WAV + 缓存 + 自动回退系统语音；流式 WebSocket 后续再做。
