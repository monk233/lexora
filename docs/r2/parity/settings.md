# settings 行为清单与验收记录（R2 P4）

- 基准（oracle）：`web/index.html`、`web/settings.js`、`web/settings.css`、`web/shared/constants.js`、`web/shared/tauri-api.js`（`settingsAPI` / `quickAPI`）、`docs/contracts.md` §4/§5.1/§5.3/§5.4/§10.4、`docs/quick-translate.md` §7、`src-tauri/src/settings.rs`（schema 11）。
- 新实现：`frontend/index.html`、`frontend/src/entries/settings.tsx`、`frontend/src/windows/SettingsWindow.tsx`、`frontend/src/hooks/useSettingsForm.tsx`、`frontend/src/components/settings/**`、`frontend/src/lib/settings/**`、`frontend/src/styles/settings.css`。
- 验证方式：`U` = Vitest（jsdom + fake bridge，81 用例）；`E` = `tests/r2/settings-e2e.mjs` 真实 Tauri 应用（CDP + 真实 IPC + 本地 mock OpenAI / mock release API）；`V` = 浅/深色与 100%/150% DPI 截图目视检查（主代理补）。
- 状态：`[x]` = 已实现且由 `U` 覆盖；真实应用项 `[ ]` 待主代理在 `scripts/r2-manifest.json` 加入 `index` 并 `npm run build:e2e` 后运行 `node tests/r2/settings-e2e.mjs` / 截图，逐项勾选并附证据。`E` 脚本中的 A–I 对应下列章节。

## A. 入口、初始化与事件

- [x] A1 入口 `frontend/index.html` 仅挂载 `#root`；`entries/settings.tsx` 导入 `@rare-ui/core/styles.layer.css` + `globals.css` + `settings.css`，调用 `initSystemTheme()` 后渲染 `SettingsWindow`。（U：Shell 测试）
- [x] A2 首屏真实调用 `get_state`（经 `api.getState()` → `invokeSafe`）；`state not managed` 瞬态错误按 100/250/500ms 最多重试 3 次；其他失败 toast `settings.error.readSettings`（带错误文本）并显示加载态兜底，不挂载配置面板。（U：重试 3 次与失败回退用例）
- [x] A3 `state-changed` 订阅固定 `target: {kind:"WebviewWindow", label:"settings"}`；payload 含 `settings` 才应用；更新后重渲染全部面板（界面语言随 `app.language`/`app.locale` 即时切换）。（U：draft 保留、语言即时切换、overview 更新、卸载退订）
- [x] A4 `download-progress` 在窗口级 Provider 订阅（不随面板卸载）：按 `kind:id` 合并多个并发任务，活动状态覆盖快照，未知任务追加，终态移除并触发一次 `get_state`；引擎失败写全局 `localError`，模型失败 toast `settings.toast.downloadFailed`；用户取消（`/取消|cancel/i`）不当失败。（U：provider 下载/目录/隐藏面板引擎与模型失败用例）
- [x] A5 `toast` 事件 → toast 栈：最多保留最近 4 条，3.6s 自动消失，可手动关闭（`aria-label=common.close`），error 用 `role=alert`。（U：后端 toast 5 条保留 4 条 + 关闭）
- [x] A6 `update-progress` / `update-available` 在 About 面板挂载时即订阅（所有面板常驻 DOM、按 `hidden` 切换，事件不因切走而丢失）；`update-available` 更新信息并进入 available/latest；`update-progress` 仅在 downloading/ready 或安装进行中生效。（U：后台事件、安装进度用例）
- [x] A7 卸载时退订所有事件、清理 toast/防抖定时器、dispose 保存队列，避免卸载后 setState/迟到保存。（U：卸载退订用例）

## B. 保存状态机与字段草稿

- [x] B1 `save(patch)` 先同步乐观 `deepMerge(state.settings, patch)` 再入队；队列同一时间只有一个 `update_settings`，运行中到达的 patch 深度合并为下一请求。（U：burst 开关、队列单测）
- [x] B2 保存状态：`idle → saving → saved → 2200ms → idle`；仅当队列为空才显示 `saved`；`saving/saved/error/idle` 文案走 `settings.saveStatus.*`，后端 `message` 优先。（U：乐观开关、队列单测）
- [x] B3 失败：`error` 持久状态 + toast `settings.error.saveFailed`（`{error}` 取后端文本，空则 `settings.error.unknown`）+ `get_state` 回滚；若队列还有 patch，回滚完成后继续发送（失败不阻塞后续保存）；后续成功恢复 `saved`。（U：失败回滚 + 后续保存成功）
- [x] B4 文本字段：`useSettingsTextField` 本地 draft 500ms 防抖 → 生成 patch → `save`；`blur` 立即冲刷；单行 `Enter`、多行 `Ctrl/Cmd+Enter` 冲刷；`window.blur` 与 `visibilitychange(hidden)` 冲刷所有 draft；IME `compositionstart/end` 暂停/恢复防抖；重渲染/`state-changed` 期间不清空未提交 draft。（U：防抖 500ms/trim、blur、Enter、Ctrl+Enter、window blur、draft 保留）
- [x] B5 文本保存失败：刷新后丢弃同一 draft（字段回滚显示服务端值）并 toast；之后重新输入/聚焦可再次保存。（U：sk-bad 回滚 → sk-good 成功）
- [x] B6 单行输入 trim（`baseUrl`、离线自定义模型名、提示词）；`apiKey` 原样保存不 trim。（U：debounce/trim 用例）
- [x] B7 `restart_local` 仅调用 `flushQueue()`（已入队 patch，如本地选中模型），不冲刷无关文本 draft。（U：本地面板 restart 时在线 API Key 草稿仍保留且无 update_settings）
- [x] B8 卸载后不再触发迟到保存（draft 定时器清理 + 队列 dispose）。（U：卸载退订）

## C. 翻译服务：在线 API

- [x] C1 模式分段：`role=tablist` + `role=tab` + `aria-selected`；online/local 两个面板都保持挂载按 `hidden` 切换（切换不丢已拉取模型缓存/自定义模式/反馈）；切换写 `{provider:{mode}}`；顶部服务徽标按 `providerBadge` 旧分支顺序显示（onlineReady/onlineUnverified/onlineUnconfigured / localRunning/localStarting/localError/localStopped/localNoEngine）。（U：模式切换、providerBadge 全分支）
- [x] C2 预设下拉 8 项（deepseek/openai/moonshot/zhipu/opencode-go/ollama/lmstudio/custom）；提示语见 `settings.preset.<id>.hint`；未知 preset 值按 custom 回显。（U：预设单测/切换）
- [x] C3 切换预设：写入 `{preset, baseUrl, modelsBaseUrl, apiKey:"", model:""}`（custom 清空 URL；opencode-go 单独 modelsBaseUrl），同时取消 base-url/api-key/custom-model 未提交 draft、清空模型缓存与提示/测试徽标，输入框立即回显新预设值；不预填模型名。（U：预设切换 + 550ms 无迟到保存）
- [x] C4 baseUrl：`bindTextField` 草稿；编辑时清空模型提示/错误；保存 patch `{provider:{online:{baseUrl:trim}}}`；`apiKey` patch 原样。（U：防抖/清空提示）
- [x] C5 模型下拉：选项顺序 = 无已选时 `__none__` → 缓存模型（trim/去重）→ 已选值不在列表时 `当前: <model>` → 末尾 `__custom__`；选普通值保存 `{model:value}` 并退出自定义模式（取消自定义 draft）；选 `__custom__` 只进入模式不写后端，显示自定义输入框并 focus/select，初始值为当前已保存模型；自定义输入实为草稿，500ms/blur 保存 trim 值；blur 时为空或等于已保存模型则退出自定义模式并取消草稿（**相对旧实现的保护差异：不把空字符串写入 model，保留原模型；见 §O**）。（U：拉取/选择/自定义/退出/空值）
- [x] C6 拉取模型：busy 保护（ref + disabled + `settings.status.fetching`）；前端校验 baseUrl（空/非 http(s) 行内错误 `baseUrlRequired`/`baseUrlScheme`）；用**当前草稿**的 baseUrl/apiKey 调 `list_online_models`；成功按 `baseUrl\0apiKey` 内存缓存并提示 `modelsLoaded{count}` 或 `modelsEmpty`；失败展示 `error||fetchModels` 与 `hint||fetchModelsFallback`；缓存不落盘。（U：typed 参数、成功/空/失败/非法 URL）
- [x] C7 测试连接：用当前草稿 baseUrl/apiKey/model（自定义模式取自定义草稿 trim，否则已保存模型）及 `timeoutMs`（缺省 60000）调 `test_online`；busy/按钮文案 `settings.status.testing`；成功徽标 `连接成功 · <latency> ms · 可用模型 N`，返回模型清洗后写入缓存并提示 `modelsLoaded`；若当前 model 非空且不在返回列表，行内错误 `settings.error.modelMissing{model}`（徽标仍为连接成功）；失败徽标 `连接失败` + 行内错误 `error||testConnection` + 换行 hint；预检失败隐藏徽标且不发命令。（U：全部路径）
- [x] C8 API Key 显隐按钮 `aria-pressed`/`aria-label`/`title` 随状态切换 `settings.apiKey.show/hide`，切换后 focus 输入框。（U）
- [x] C9 连接中若模型缓存为空，仍显示 `模型 → 当前: mock...`/`__custom__` 选项；切换回已有模型后再次进入自定义模式显示最新已保存模型。（U）

## D. 翻译服务：本地模型

- [x] D1 引擎行：可用/下载中/缺失三态标题与副标题；缺失且非下载中显示「下载引擎」；下载中显示 `download-progress` 进度条、`received / total · N%`（verifying 显示 `settings.status.verifying`）与取消按钮；取消调用 `cancel_download{id:"engine"}`。（U：引擎下载、进度、verifying、取消、失败、安装后隐藏按钮）
- [x] D2 下载引擎：点击调用 `download_engine`，pending 防重入，失败（非取消）行内错误 `error||engineDownload`，终态触发刷新；下载事件来自窗口级订阅。（U）
- [x] D3 硬件推荐：摘要按 内存/线程/GPU/显存 拼接 `settings.hardware.*`（`formatBytes`），无信息时 `settings.hardware.none`；推荐理由 `settings.hardware.recommendation{reason}` 或缺省 `recommendationFallback`。（U：含标签本地化断言）
- [x] D4 已安装模型列表：每行名称/角色徽标（Qwen3.5=`modelRole.builtin`，其他=`modelRole.other`）/大小/推荐徽标（catalogId 命中硬件推荐）；Qwen3.5 行显示选择按钮：`selected`（选中且 catalog 完整安装）/`select`/`completeDownload`，不可选时 disabled，aria-label 用 `aria.currentModel`/`aria.selectModel`；点击未选中项保存 `{provider:{local:{selectedModel:catalogId}}}`；引擎 ready/starting/running 时 toast `settings.toast.modelSwitched`，已停止时不 toast。（U：选择、持久化、运行中切换 toast）
- [x] D5 非 Qwen3.5（`catalogId === ""`）旧/导入模型仅显示「删除」；首次点击进入确认态（`confirmDelete`，`data-armed="1"`），4 秒超时或二次点击调用 `remove_model{file}`；删除中 disabled；成功 toast `modelDeleted`，失败行内错误 `modelDelete`；均刷新 `get_state`。（U：删除二次确认 + 移除）
- [x] D6 选中模型提示：`catalog` 中对应 Qwen3.5 条目完整安装 → `hint.modelSelectionReady`，否则 `hint.modelSelectionMissing`。（U）
- [x] D7 模型目录：默认折叠，点击 `toggle-catalog` 切换 `aria-expanded` 与文案 `downloadModel`/`collapseCatalog`；打开后列出全部 catalog 条目（名称、vision 徽标、推荐徽标、描述、大小、量化标签（`quantLabel` 兼容 `-`/`_`）、license、languages）。（U：6 行与折叠）
- [x] D8 目录下载：`download_model{id}`；pending 防重复；行内进度条 + 文本（verifying→`status.verifying`；`mmproj-*`→`catalog.mmproj{percent}`；否则 `N%`），title=filename；`downloading` 时显示取消（`cancel_download{id}`），`verifying` 不显示取消；活动下载时隐藏下载按钮/已安装徽标；无活动下载且 installed 显示「已安装」，否则「下载」。（U：下载、取消、verifying、mmproj、失败回退）
- [x] D9 下载模型失败（非取消）：toast `settings.toast.modelDownloadFailed{error}` + 行内 `error||modelDownload` + hint；成功/终态刷新。`download-progress` 的 `failed`（kind=model）也走 toast，cancelled 不报错。（U）
- [x] D10 导入模型：`import_model`；失败行内 `error||importModel`，成功 toast `modelImported` + 刷新。（U）
- [x] D11 引擎运行控制：状态徽标（未启动/启动中/运行中/启动失败）；启动按钮 `start_local`、重启 `restart_local`（先 `flushQueue`，失败则行内 `error||restartLocal`，不调用 restart）、停止 `stop_local`；运行中显示重启/停止，启动/重启/停止期间按钮禁用与文案（`starting`/`restarting`）；错误显示 `error||fallback + hint`，无命令错误时显示 `state.engine.localError`；运行提示：ready/running→`hint.modelReady`，starting→`hint.modelLoading`，停止且 `keepRunning`→`hint.idleStopped`，否则 `hint.notStartedAuto`。（U：start/restart/stop、失败行内、keepRunning、quit-safe）
- [x] D12 本地空闲自动停止固定 10 分钟为后端策略，设置页不提供配置项（不新增 schema 字段）。（代码审查；与旧实现一致）

## E. 划词行为与技能

- [x] E1 开关：`picker.enabled`（默认 true）、`picker.compact`（`=== true`）、`picker.clipboardFallback`（`!== false`）→ 分别保存 `{picker:{enabled|compact|clipboardFallback}}`；页面直接读取草稿/乐观 state，立即回显。（U：三个开关）
- [x] E2 面板模式：`aria-pressed` 二选一（auto/scroll），保存 `{picker:{panelMode}}`；`aria-label`/`title` 取 `settings.panelMode.*Aria/*Title`。（U）
- [x] E3 技能标签页：`role=tab` + `aria-selected` + `aria-controls`；文本计数=全部文本行（8 内置 + 自定义文本技能，含未启用）；图片计数=已启用的合法 `captureSkills` 数量；两个列表均挂载，非活动加 `hidden`；图片列表为空且图片 tab 活动时显示 `settings.hint.captureEmpty`。（U：计数与空态）
- [x] E4 文本技能列表渲染顺序：已启用 ids（按 `picker.skills` 顺序，过滤未知/重复）→ 未启用内置按 `TEXT_SKILLS` 顺序 → 未启用自定义文本技能；内置技能含截图入口（8 项），自定义图片技能不出现在文本列表。每行：拖拽把手（仅启用可拖）、图标（内置/自定义图标库 SVG）、名称、描述（内置 `skill.*.desc`，自定义为折叠空白后的 prompt）、提示词/搜索配置/编辑/删除按钮、启用开关（`aria-label=settings.aria.enableSkill{name}`）。（U：行序、自定义技能行）
- [x] E5 文本技能启停：启用 → 追加到 `picker.skills`；禁用 → 若 `enabledSkills().length <= 1` 拒绝并 toast `settings.toast.keepOneSkill`（不写入），否则从 `picker.skills` 移除。（U：含最后一个不可禁用）
- [x] E6 文本拖拽排序（原生 HTML5 DnD）：按启用文本技能计算先后位置，支持向上/向下（按目标行上半/下半判定 before/after），经 `mergeCategoryOrder(storedOrder,"text",next,customMap)` 合并回 `picker.skills`，其他分类（如自定义图片技能）保留槽位与相对顺序；未知/重复 id 不被误删；原位/自我 drop 不产生写入。（U：向下、向上、原位不写、其他分类槽位保留；E2E：真实 DragEvent 后顺序持久化）
- [x] E7 搜索技能配置：搜索行齿轮按钮切换 `role=radiogroup` 面板（Google/Baidu/Bing 三个 `role=radio`，显示名称+host，选中 `aria-checked=true`）；点击保存 `{picker:{searchEngine}}`；再次点击折叠；含 `settings.hint.searchEngine`。（U）
- [x] E8 默认目标语言：`auto` + 38 种（共 39 项），标签 `settings.targetLang.<code>`，非法保存值回显 `auto`；变更保存 `{picker:{defaultTargetLang}}`。（U：选项数/持久化）
- [x] E9 应用黑名单：chips 展示 + 删除按钮（`aria-label=aria.removeBlacklist{name}`）；输入 Enter 或 blur 新增；trim；空不新增；单条 >120 字符 toast `processNameTooLong`；按小写去 `.exe` 去重（重复仅清空输入）；上限 200 条 toast `blacklistFull`；空输入 Backspace 删除最后一条；保存完整 `picker.blacklist`。（U：全路径）
- [x] E10 内置文本技能提示词：translate 两槽（translate/wordLookup）、summarize/explain/polish 各一槽；展开按钮 `data-prompt-toggle`、`aria-expanded`；编辑区默认值来自 `state.promptDefaults[slot]`；保存值 `normalizePrompt`（trim；空或与默认一致保存 `""`）；500ms/blur/Ctrl+Enter 冲刷；重置取消 draft、保存 `""`、回填默认、toast `settings.toast.promptReset`；折叠前先冲刷。（U：编辑/默认值归一化/Ctrl+Enter/重置/折叠/默认来自 promptDefaults）
- [x] E11 截图工具栏（图片 tab）：列表 id `capture-action-list`，行顺序=已启用 `captureSkills`（内置 11 项 + 自定义图片技能，小写归一、过滤未知）→ 未启用内置按默认顺序 → 未启用自定义图片技能；**允许显式 `[]`**（清空后仅确认/取消，显示空态提示）；开关按 `data-capture-toggle` 保存 `{picker:{captureSkills}}`；拖拽按启用 capture 顺序直接保存（同样按上下半判定 before/after）。（U：拖拽至首位、逐个禁用至 `[]`）
- [x] E12 截图内置动作提示词：`translate` 展开两槽（translate/wordLookup），`explain` 展开单槽；默认来自 `promptDefaults.captureTranslate/captureWordLookup/captureExplain`（与普通提示词默认区分）；编辑归一化保存 `{picker:{capturePrompts:{slot}}}`；重置保存 `""` 并 toast；属性 `data-capture-prompt-input/-reset`。（U）
- [x] E13 自定义技能编辑器：新建默认 kind=当前 skill 标签页、icon=sparkles、label/prompt 空、生成唯一 `custom-<base36>` id；校验顺序 名称必填（≤20，压缩空白）→ 提示词必填（文本/图片各自错误 key，≤4000）；错误显示于 `#custom-skill-error` 并 focus 首个非法字段；不支持非法草稿写入；`Esc` 关闭（IconPicker 展开时先清搜索/关面板）、`Ctrl/Cmd+Enter` 保存；保存后 toast `skillAdded`/`skillSaved{label}`，关闭编辑器并切到技能 kind 对应 tab。（U：校验、创建、编辑）
- [x] E14 自定义技能类型切换：保存时同步两工具栏：image → 从 `skills` 移除、加入 `captureSkills`（若已存在保留原位）；text → 从 `captureSkills` 移除、加入 `skills`（若已存在保留原位）；编辑保持 id/位置；自定义行在文本 tab 显示编辑/删除，在图片 tab 显示编辑/删除 + 图片类型徽标；`aria-expanded` 标出当前正在编辑的行。（U：text→image 同步与位置、编辑不重排）
- [x] E15 自定义技能删除：行内删除按钮与编辑器内删除按钮都走 4 秒二次确认（首次 `data-armed="1"` + `confirmDeleteAgain`，二次执行）；从 `customSkills` 移除并从 `skills`、`captureSkills` 两处清理；若文本 skills 变空则回填 Rust schema 11 默认文本技能 `DEFAULT_TEXT_SKILLS`（6 项，区别于旧前端 `DEFAULT_SKILLS` 全量；见 §O）；toast `skillDeleted{label}`；编辑中的技能被删时关闭编辑器。（U：行删除、编辑器删除；自定义技能删除清理）
- [x] E16 图标选择器：中文/英文包控制的标题/占位/aria；202 个本地 SVG 图标，搜索按 key 英文小写包含过滤；`role=radiogroup` + `role=radio` + `aria-checked`；当前选中前缀别名归一化（`wand→wand-sparkles`、`chat→message-circle` 等 12 旧别名；图库已有 key 优先，`pen/globe/book` 不再被别名覆盖）；未知 key 回退 `sparkles`；打开时清空搜索、聚焦搜索框、滚动选中项可见；Esc：有搜索先清搜索，空搜索/选择图标后关闭并把焦点还给切换按钮；无匹配显示 `settings.hint.iconEmpty`；不访问网络。（U：归一化单测 + 交互；E2E 未单独覆盖 IconPicker）
- [x] E17 提示词/图标/删除等长文案与空态在切换语言后即时重渲染；toast 按事件发生时的界面语言文案显示（与旧实现一致）。（U：语言切换中文→英文→中文）

## F. 快捷翻译

- [x] F1 启用开关 `quick.enabled`（默认 `!== false`）保存 `{quick:{enabled}}`。（U；E2E）
- [x] F2 两个提示词编辑区：段落/长句 `#quick-prompt`（默认 `promptDefaults.quickTranslate`）与单词/短语 `#quick-word-prompt`（默认 `promptDefaults.quickTranslateWordLookup`）；支持 `{source}`/`{target}` 提示（`settings.quick.promptHintDetail`/`wordPromptHintDetail`）与 placeholder `settings.quick.promptPlaceholder`；保存 `{quick:{prompt}}`/`{quick:{wordLookupPrompt}}`，归一化（trim；空或等于默认→`""`）；重置按钮 `#quick-prompt-reset`/`#quick-word-prompt-reset`（文案 `settings.quick.resetPrompt`）取消 draft、写 `""`、回填默认并 toast `settings.toast.promptReset`；`Ctrl/Cmd+Enter` 冲刷。（U：编辑、sentinel、Ctrl+Enter、两个重置；E2E）
- [x] F3 清空历史按钮 `#quick-history-clear`（危险样式）：4 秒二次确认 `settings.quick.confirmClear`；调用 `quick_history_clear`；成功 toast `settings.quick.toast.historyCleared`；失败 toast `settings.quick.error.clearFailed{error||common.unknownError}`；`live=false` 预览不调用命令并在按钮下方显示 `settings.quick.error.apiUnsupported`。（U：成功、失败、预览）
- [x] F4 不提供 `quick.sourceLang/targetLang/pinned` 的编辑控件（由快捷翻译面板自身维护，schema 字段保持原样，不发无关 patch）。（代码审查 + U：quick patch 仅含 enabled/prompt/wordLookupPrompt）

## G. 快捷键（全局录制）

- [x] G1 两行：截图 `capture.regionShortcut`（缺省/空回退 `Win+Shift+X`）与快捷翻译 `quick.hotkey`（回退 `Alt+Space`）；显示 `formatShortcut`（`Ctrl + Alt + P`）。（U）
- [x] G2 同一时刻仅允许一个录制：一个录制时另一个按钮 disabled/忽略点击；`onRecordingChange` 维护。（U）
- [x] G3 录制中 `window` 捕获阶段 keydown（`capture:true`）：IME composing 忽略；`preventDefault + stopPropagation`；`repeat` 忽略；裸修饰键（Control/Shift/Alt/Meta/OS/AltGraph）继续等待且不报错；Esc/Esc 取消并清错误；主键字母大写、数字、F1–F24、命名键（Space/Tab/Enter/Backspace/Insert/Delete/Home/End/PageUp/PageDown/方向键/PrintScreen）；`event.key` 为空时回退物理 `code`（KeyX/DigitN/Fn）。（U：单测 + 窗口集成；E2E 真实 KeyboardEvent）
- [x] G4 非法：未知主键行内错误 `settings.error.hotkeyUnsupportedKey` + hint `hint.hotkeySupportedKeys`；已知主键无修饰行内 `settings.error.hotkeyModifierRequired` + hint `hint.hotkeyModifierRequired`；录制保持激活、不写后端。（U；E2E）
- [x] G5 有效组合：修饰键顺序固定 Win→Ctrl→Alt→Shift；立即结束录制进入 saving（按钮禁用，`settings.hotkey.saving` + savingAriaWithLabel）；调用 `capture_set_hotkey`（截图）或 `quick_set_hotkey`（快捷翻译）；成功以返回 `shortcut`（否则用提交值）更新显示、清错误、toast `settings.toast.hotkeySaved`/`quickHotkeySaved`，后端 `state-changed` 后以新值/重置值同步；失败保留旧显示、恢复旧值、行内 `error||settings.error.hotkeySave` + 换行 hint。（U：成功、失败保留旧值）
- [x] G6 恢复默认按钮：记录/保存中禁用；点击以默认组合走提交路径（不发录制态），成功后显示默认组合并 toast；失败同样保留旧值并显示错误。（U）
- [x] G7 录制中 `window.blur` 取消并清错；按钮再次点击也可取消（旧实现点击录制按钮忽略；此处提供额外取消路径，Esc 行为不变；见 §O）。（U）
- [x] G8 录制器可访问名称：`recordingAriaWithLabel`/`savingAriaWithLabel`/`currentAriaWithLabel`，title 为 `recordingTitle` 或 `settings.action.captureHotkeyTitle`/`quickHotkeyTitle`；恢复默认 aria-label 用 `settings.action.restoreDefault`（旧分支引用的 `restoreAriaWithValue` 在语言包中不存在，已避免使用；见 §N）。（U：aria/title 断言）

## H. 应用、启动、主题与重置

- [x] H1 界面语言下拉 `#app-language`（system/zh/en；非法值回显 system）：保存 `{app:{language}}`；显式 zh/en 立即乐观切换（导航/标题/全部文案/html lang/document.title 即时变），system 使用后端 `app.locale`；失败回滚到旧语言并 toast；持久化保存原始 `system|zh|en` 不写解析后的 locale。（U：中→英→system→zh、失败回滚）
- [x] H2 主题（新增 UI，非旧 settings.js 功能）：顶栏三态图标按钮 `#theme-system|#theme-light|#theme-dark`（`aria-pressed`），保存 `{app:{theme}}` 并立即设置 `html[data-theme]`；system 跟随并监听 `prefers-color-scheme` 变化；加载时读取已保存 `app.theme`；深/浅背景切换由 Lexora/Rare token 驱动。（U：即时切换、持久化、加载回显、主题变化；E2E：深/浅背景变化 + system 跟随）
- [x] H3 开机自启开关 `#start-at-login`：状态来自 `state.loginItem.enabled/supported`（不读 `app.startAtLogin`）；支持时切换调用 `set_start_at_login{enabled}`（不写 settings patch）；挂起时禁用并乐观显示，成功后 `get_state` 刷新；失败弹回原值并 toast `settings.error.startAtLogin{error||unknown}`；便携模式/不支持时禁用、hint 用 `settings.login.portableHint`、显示 `#start-at-login-note`（`settings.login.portableNote`）；支持时 hint 为 `settings.hint.startAtLogin`。（U：成功、失败弹回、便携禁用；E2E：便携禁用与提示）
- [x] H4 关闭到托盘开关 `#close-to-tray`：保存 `{app:{closeToTray:checked}}`，默认按 `!== false` 显示。（U）
- [x] H5 数据目录按钮（`data-open-dir=data|models|logs|engine`）：`open_dir{which}`；live 时失败 toast `error||settings.error.openDir`；非 live 仅 info toast `settings.toast.previewNoOpenDir` 且不调用命令。（U；E2E 仅检查按钮存在/其他测试不点击真实 shell，A/B 不涉及打开目录）
- [x] H6 重置设置 `#reset-settings`：4 秒二次确认（`confirmReset`）；调用 `reset_settings`；成功 `applyState(result.state)` + toast `resetDone`（按重置后的生效语言本地化）；后端保留自定义技能定义与启用列表（schema 约定），其他回默认；失败 toast `settings.error.resetSettings{error||unknown}` 且解除确认态；确认态 4 秒后自动解除。（U：保留自定义技能 + 默认回滚、失败、二次确认；E2E：真实 reset_settings）
- [x] H7 退出应用 `#quit-app`：4 秒二次确认（`confirmQuit`）；live 调用 `quit_app`；非 live 仅 info toast `settings.toast.previewNoQuit` 不调用。（U；真实退出由人工门禁/不自动执行）
- [x] H8 重置设置的二次确认倒计时/取消由 `useArmedConfirm` 单测（组件行为在 U 中间接覆盖：首次不调用/二次调用/成功后解除；4s 超时由 hook 计时器实现）。（U）

## I. 关于与更新

- [x] I1 构建信息：版本 `v<version>` 或 `—`；平台按 `platformLabel`（Windows/未知平台 + 便携版/安装版/开发版）；license（缺省 MITNC-1.0）；引擎摘要 `engineInstalled/Missing · localRunning/localStarting/localStopped` 或 `onlineReady/onlineNotReady`；数据目录全文 + title；本地模型摘要 `modelsCount{count,name}`/`modelsNone`；随 state-changed 更新。（U：含 model 数变化）
- [x] I2 数据目录「打开」`#open-data-dir` → `open_dir{which:"data"}`；非 live 仅预览 toast 不调用命令；仓库按钮 `#open-repo` → `open_external{url:state.app.repoUrl||REPO_URL}`，非 live 仅预览 toast。（U；E2E 不点击外链/目录以免启动外部程序）
- [x] I3 检查更新 `#check-update`：调用 `check_update`；防重入与 downloading/ready 期间禁用；`checking` 状态禁用按钮 + `status.checkingUpdate`；`latest` 显示 `update.latest{version}` 或 `latestNoVersion`；`available` 显示 `update.available*{version,current}`（三条版本 key 按旧分支选择）、更新 notes、meta（本地时间 `publishedAt` 格式化、`formatBytes(sizeBytes)`、title=assetName）、操作按钮（安装/稍后）；成功且 `hasUpdate` 时调用一次 `notify_update_available{version}`；`latest`/失败不调用。（U：available、latest、error、rejected；E2E：真实 mock release）
- [x] I4 Release notes：`updateNotesText` 统一 CRLF，并在无真实换行时解码字面 `\r\n|\n|\r`；`renderMarkdown` 安全渲染（HTML 先转义、仅允许 http(s) 链接）；notes 超过 240 字符时显示展开/收起按钮（`aria-expanded`、`is-clamped` 淡出遮罩）；展开/收起仅切换 class 与按钮文案；短 notes 不显示按钮；notes 内链接点击拦截并走 `open_external`，不在 WebView 内导航；raw `<script>` 被转义不执行。（U：长 notes 展开/链接打开/HTML 转义；E2E：真实 release payload）
- [x] I5 安装更新 `#install-update`：进入 `downloading`、进度 0%、check 按钮禁用（`updating`）；`update-progress` 事件更新百分比（缺 percent 时按 received/total；ready 强制 100% 并进入 ready）；`ready` 状态文案 `update.ready`、按钮 `restartingSoon`；成功额外 toast `updateReady`；失败（`ok:false` 或 reject）进入 `error`、错误 key `updateDownload`，显示 `error||unknown` + 换行 hint，check 按钮恢复。安装/下载/ready 中忽略 dismiss 与重复检查/安装。（U：进度/ready/失败；真实安装替换 exe 不自动执行）
- [x] I6 稍后 `#dismiss-update`：仅非 downloading/ready 可执行，回到 idle、隐藏状态区、清空 info 与 notes 展开态。（U：dismiss 后 idle + notes 移除）
- [x] I7 后台 `update-available`：About 面板常驻订阅；收到合法结果（非 `ok:false`）设置 info/notes 折叠/available 或 latest；切到 About 即显示，无需重新检查。（U：overview 时事件到达 → 切 About 显示 available + 短 notes 无展开按钮）

## J. 新旧视觉与布局（全新 UI/交互）

- [x] J1 全新 DOM 与 CSS：左侧分组导航（`aside.st-side` + 3 个可见分组标签 + 7 个 `button[data-nav]`，`aria-current="page"`）、顶栏（编辑序号、标题/描述、主题切换、保存状态 pill）、右侧唯一可见工作区（`[data-panel]` 仅活动项不带 `hidden`，其余常驻但 `hidden`）；不复用旧 `web/index.html` 卡片 DOM、类名或 `web/settings.css` 选择器。（U：导航/工作区结构断言；E2E A/A2）
- [x] J2 Lexora token 视觉：暖纸底/浅色表面卡片/深墨文字/朱砂强调（全部通过 `tokens.css` 的 `--lx-*` 与 Rare 变量）；1px 边框、克制圆角与阴影；成功/警告/错误语义色在浅/深色均有 `--st-ok/warn/danger` 变体；`settings.css` 无远程字体/图片/CDN。（代码审查；真实截图 V 待主代理）
- [x] J3 Rare UI 真实使用：Rare `Switch`（全部开关）、`Input`（在线 URL/API Key/自定义模型/自定义技能名/图标搜索）、`InputArea`（全部提示词文本域）、`Button`（下载引擎、模型选择/下载/取消/恢复默认、目录切换、快捷键显示等）、`Badge`（所有状态/元信息徽标）；shadcn `Button` 用于主要/危险/图标动作；选择框使用受控原生 `<select>`（39 语言与模型/预设可键盘检索，避免 Radix portal 在设置窗口的焦点/裁剪问题）。
- [x] J4 状态样式：hover / active / focus-visible / disabled 对按钮、开关、分段、链接、选择器、输入、图标按钮、chips；loading/empty/error/saving 均有明确位置；`prefers-reduced-motion: reduce` 关闭动画与过渡。
- [x] J5 窗口尺寸：常规有边框窗口、不透明纸面背景（`html/body` 非透明，内容由 shell/card 绘制）；最小 820×620 由 `tauri.conf.json` 保留（`minWidth:820,minHeight:620`）；窄至 900px 时侧栏/内边距收紧、字段纵向堆叠、工具行可换行；内容区独立滚动且无横向溢出。（U：jsdom 结构；E2E A1/A2 检查布局与无横向溢出；真实 820×620、DPI/深浅色 V 待主代理）
- [x] J6 可访问性：导航按钮 `aria-current`；保存状态 `role=status aria-live=polite`；toast `role=alert/status`、最多 4 条、有关闭按钮；错误 `role=alert`；进度 `role=progressbar` + `aria-valuenow`；技能/图标单选 `role=radiogroup/radio` + `aria-checked`；标签页 `role=tab/tablist` + `aria-selected/aria-controls`；图标按钮均有 `aria-label/title`；自定义技能行键盘 Enter/Delete/Esc 可用；Focus-visible 统一 ring。

## K. 真实应用门禁（待主代理执行并勾选）

命令（在 `scripts/r2-manifest.json` 加入 `"index"` 且 `npm run build:e2e` 后）：

```powershell
node tests/r2/settings-e2e.mjs
```

`tests/r2/settings-e2e.mjs` 使用隔离临时数据目录、`tests/mock-openai-server.js` 与本地 mock release API（`LEXORA_UPDATE_API=http://127.0.0.1:<port>/releases?per_page=100`，返回含正式版/预览版/草稿的 Release 列表），不下载引擎/模型、不安装更新、不注册开机自启、不打开外部链接；退出时清理子进程与临时目录。检查项：

- [ ] E-A1 真实启动 `--show` 显示带边框设置窗；`.st-shell` 填满窗口、背景非透明、无横向溢出；导航 7 项 + 至少 2 个分组标签；初始仅 overview；保存状态 idle；服务徽标 `data-tone=ok`。
- [ ] E-A2 逐项点击 nav：唯一可见面板与 `aria-current`、标题更新、无溢出；overview 按钮可跳到翻译服务。
- [ ] E-B1 真实 `test_online` 成功徽标含延迟；`list_online_models` 提示与选项；选 `__custom__` 聚焦输入框→保存自定义模型→切回已有模型关闭自定义输入且草稿不复活；API Key 显隐。
- [ ] E-B2 500ms 防抖真实落盘且 baseUrl trim；预设切 openai 清 key/model 并回显；切回 custom 恢复 mock 配置；空地址预检行内错误。
- [ ] E-C1 开关/面板模式/文本技能/真实 DragEvent 排序/搜索引擎/目标语言/黑名单/提示词编辑重置；图片 tab 截图提示词；自定义技能校验→创建→改图片类型→删除二次确认→工具栏同步。
- [ ] E-D 快捷翻译启用开关、两提示词编辑/重置、清空历史二次确认与 toast。
- [ ] E-E 快捷键：仅修饰键不报错、无修饰键/不支持键行内错误、Esc 取消保留旧值；Ctrl+Alt+F11/Ctrl+Alt+F10 通过真实 `capture_set_hotkey`/`quick_set_hotkey` 注册成功并持久化；恢复默认写回 Win+Shift+X / Alt+Space。
- [ ] E-F 语言即时中↔英（导航/标题/html lang）；主题 dark/light/system 真实切换且 body 背景变化；便携模式开机自启禁用并提示；创建自定义技能→重置设置二次确认→默认恢复且自定义技能保留。
- [ ] E-G 关于版本/平台/引擎/数据目录；真实 `check_update` 命中 mock release → available 显示 9.9.9；notes Markdown 渲染、`<script>` 被转义不执行、外链渲染、长 notes 展开/收起；稍后回到 idle。
- [ ] E-H 本地面板可切换、硬件摘要与真实 6 条目录渲染（不触发下载）。
- [ ] E-I 运行期间无 `Runtime.exceptionThrown` / `console.error` / `Log.entryAdded error`。
- [ ] E-J 真实窗口 V：浅色/深色主题、100% 与 150% DPI 截图检查（无溢出/截断/重叠，卡片与控件层次清晰，滚动条正常，焦点可见）。
- [ ] E-K 真实切流回归：拼装构建后旧窗口与新设置窗共存（切换设置语言后 quicktranslate/picker 文案跟随；tray 菜单/快捷键仍工作）；`npm run build:web` 成功；产物大小与 exe 记录；切流提交由主代理完成。

## L. 自动化测试证据（本任务已执行）

- [x] U1 `frontend/src/lib/settings/settings-core.test.ts`：26 用例全部通过（save-queue 串行合并/失败回滚/空队列；hotkeys 顺序与 code 回退/问题分类/显示；presets 8 项与 patch/URL 校验；skills 归一化/校验/ID/图标别名/计数/过滤/分类合并/同步 patch；online 选项与 sentinel；downloads 合并/清理/格式化）。
- [x] U2 `frontend/src/hooks/useSettingsForm.test.tsx`：12 用例全部通过（挂载 get_state、重试、失败回读、shell 导航、卸载退订；乐观保存/失败回滚/突发合并/500ms 防抖+blur+Enter 冲刷/草稿保留与失败回收/window blur 冲刷）。
- [x] U3 `frontend/src/hooks/useSettingsForm.provider.test.tsx`：11 用例全部通过（providerBadge 全分支；预设切换/拉取模型/连接测试/Key 显隐/模式切换；本地硬件、选择、运行中 toast、下载进度/取消/失败、目录下载/取消/verifying/mmproj、导入、删除二次确认、启动/停止/重启、失败与 keepRunning）。
- [x] U4 `frontend/src/hooks/useSettingsForm.picker.test.tsx`：12 用例全部通过（划词开关/面板模式；技能行序/最后技能保护；文本双向拖拽+跨分类槽位+原位 no-op；搜索配置；目标语言+黑名单全路径；文本/截图提示词默认/归一化/重置/Ctrl+Enter；自定义技能校验/创建/编辑/改类型/行删除/编辑器删除；截图技能拖拽与逐个禁用至 `[]`；快捷翻译两提示词+历史清空/失败/预览；快捷键捕获阶段、非法、Esc、互斥、blur、保存、后端拒绝保留旧值、恢复默认）。
- [x] U5 `frontend/src/hooks/useSettingsForm.app.test.tsx`：20 用例全部通过（语言即时切换/持久化/失败回滚；主题即时切换/加载回显；自启成功/失败/便携；目录按钮/预览；重置保留自定义技能/失败/退出预览；关于信息；检查更新 available/latest/error/rejected；安装进度/ready/失败；后台 update-available；overview 实时状态；后端 toast 栈与关闭；隐藏面板下引擎/模型下载失败处理）。
- [x] U6 合计：5 个测试文件、81 用例全部通过；`npx vitest run ...` 仅运行上述 5 个与本次改动相关文件（未运行全量测试）。
- [x] U7 `npx tsc --noEmit -p frontend/tsconfig.json`：exit 0，0 error（包含本次全部新增源码与测试；未过滤到任何自有文件错误）。
- [x] U8 `node --check tests/r2/settings-e2e.mjs`：语法检查通过。
- [ ] E1 以上 K 节真实应用检查与截图：**待主代理执行**后填写命令输出、截图路径与时间。

## M. 已知缺口 / 未在真实应用验证的内容

1. **真实应用与视觉**：本任务按约束未构建、未启动真实 Tauri 应用；`tests/r2/settings-e2e.mjs` 仅通过语法检查，未在本机执行。浅/深色与 100%/150% DPI 截图、真实窗口 820×620 最小尺寸、Windows 真实字体渲染与滚动条需主代理验收。
2. **真实下载/安装/系统集成**：引擎与模型真实下载（数百 MB/GB）、`import_model` 原生文件对话框、`install_update` 替换 exe 与重启、`set_start_at_login` 写注册表、`open_dir/open_external` 调起 shell 均未在自动化中触发；代码路径与错误处理由 U 覆盖，真实生效由主代理/人工门禁确认。
3. **行内文字复制等次要交互**：旧页面没有文本选择限制；新布局中标签/提示文本默认可选（`body` 未设 `user-select:none`），侧栏/顶栏按钮为原生 button；不影响功能。
4. **滚动位置保持**：不同面板滚动位置共用一个 `.st-content` 容器（切换 section 不重置滚动位置，可能停留在中间）；如需每个面板独立滚动记忆，可由主代理评审后调整。
5. **系统语言切换的乐观程度**：`app.language=system` 需等待后端返回解析后的 `app.locale` 后再切换文案（与旧实现一致，旧实现亦在后端广播后 `setLocale`）；显式 zh/en 已实现即时切换。
6. **焦点细节**：自定义技能编辑器打开时聚焦名称并滚动可见（jsdom `scrollIntoView` 可能为 no-op，真实浏览器可用）；Prompt 折叠/展开后不自动把焦点还给触发按钮（旧实现也未强制）；快捷键录制按钮点击可取消录制（额外路径，见 §O）。
7. **`app.theme` 对旧窗口的影响**：R2 已迁移的 quicktranslate/pin 仍调用 `initSystemTheme()` 仅跟随系统 `prefers-color-scheme`；本次仅设置窗口读取 `app.theme` 并设 `data-theme`。若主代理要求全局主题立即影响其它窗口，需要后续在共享层/各窗口接入（不属于本任务允许写作用域）。

## N. i18n 复用与缺失 key 记录（未修改 `messages.ts`）

`frontend/src/lib/i18n/messages.ts` 已包含旧 settings 的 416 个 `settings.*` key 及 `quick.*`/`common.*`/`language.*`/`about.platform.*`/`capture.*`，本次实现所有可见文案/aria/title/placeholder 均经 `t(key)`。旧分支代码引用但当前语言包**不存在**、本次因此未使用的 key：

- `settings.hotkey.restoreAriaWithValue`（不存在的 key；恢复默认按钮的 `aria-label` 改用既有 `settings.action.restoreDefault`）
- `settings.hint.skillNameDuplicate`（不存在的 key；旧 settings.js 本身也没有重名校验，故不实现重名提示）

R2 新增 UI（导航分组、Overview、主题）无专用 key，按要求复用最接近的既有 key（报告如下，若主代理后续愿意扩大 i18n 范围可再替换）：

- Overview 导航项 & 顶栏标题：`settings.windowTitle`（"Lexora 设置" / "Lexora settings"）；Overview 副标题/hero 描述：`settings.page.subtitle`；hero eyebrow：`settings.page.title`。
- 导航分组标签：`settings.about.engine`（翻译引擎分组）、`settings.page.subtitle`（划词/快捷/快捷键分组）；Overview/关于分组不另设标题只用分隔线避免与条目同名。
- Overview 卡片动作按钮：`settings.action.open`（"打开" / "Open"）+ `aria-label="打开 <目标>"`。
- 主题切换组无障碍标签：`capture.background`（"背景" / "Background"）；三选项 `aria-label/title` 分别复用 `common.followSystem`（跟随系统）、`capture.color.white`（白色 / White → 浅色）、`capture.color.black`（黑色 / Black → 深色）。语义为"白色/黑色"而非"浅色/深色"，为语言包缺失下的折中；顶栏太阳/月亮/显示器图标承载直观语义，`data-theme-option`/`id=theme-*` 供自动化定位。
- 应用语言下拉选项：`common.followSystem`、`language.zh`（"中文" / "Chinese"）、`language.en`（"英语" / "English"），而非旧硬编码的「简体中文 / English」。
- 关于页 URL/协议文本（`github.com/monk233/lexora`、`MIT + NO CLAUDE License (MITNC-1.0)`）与 API 占位示例（`https://api.example.com/v1`、`sk-...`、`deepseek-chat`）为技术常量/示例，沿用旧实现硬编码。
- API 层兜底字符串 `操作失败`/`应用状态格式无效`/`测试连接失败` 为旧 `tauri-api.js` 桥的中文协议字符串（后端错误类文本），按旧行为保留。

## O. 与旧 `web/settings.js` 的差异/等价说明（需评审确认）

1. **视觉/布局全新**（规格要求）：左侧分组导航 + 顶栏 + 单工作区 + 卡片，不复用旧单列长卡片；所有旧入口/操作保留并可在 1–2 次点击内到达。旧 `web/` 原样保留可回退。
2. **自定义模型空值保护**：旧实现在自定义模型输入为空时 blur 仍会把 `""` 写入 `model`；新实现在 blur 为空或等于已保存模型时取消草稿并退出自定义模式，保留原模型（`__none__` 仍可写 `""`，但仅当当前无已保存模型时该选项出现，与旧下拉构造一致）。此为防止误清空模型的保护性差异（沿用旧分支修复）。
3. **删除自定义技能后文本技能为空时的回填**：旧前端回填 `DEFAULT_SKILLS`（含 polish/screenshot 的 7 项）；新实现回填 Rust schema 11 `default_skills()`（6 项，不含 polish/screenshot），符合 `docs/contracts.md` §4 "新配置和恢复默认采用……内置技能默认值"。
4. **图标别名解析**：旧 `validCustomIcon` 总是先套 12 个旧别名，导致图库中同名的 `pen/globe/book` 无法真正被选中（选 `pen` 实际保存/显示 `pen-line`）；新实现优先使用图库已有 key，仅对图库不存在的旧别名做映射（`wand→wand-sparkles`、`chat→message-circle` 等）。旧配置中的 `pen-line/earth/book-open` 等仍原样可显示。
5. **快捷键录制按钮第二次点击**：旧实现忽略；新实现可取消当前录制（与 Esc 等价并清错）；录制互斥、捕获阶段、非法提示、失败保留旧值、恢复默认均保持旧行为。
6. **打印/PrintScreen、IME composition**：旧实现录制遇到 IME composing 未显式忽略；新实现忽略 composing 事件避免误录（仅改进）；键位白名单/顺序与旧实现一致。
7. **重置/退出/删除等二次确认 4 秒超时**：与旧 `armDanger`/`armSkillDelete` 一致；确认态用 React state 而非修改 DOM，刷新重渲染不误解除（除非 4 秒到期/动作完成）。
8. **主题控制为新增**（旧 settings.js/schema 虽存 `app.theme` 但无 UI 修改入口；本次按任务要求新增三态切换并即时生效；不改变 schema）。
9. **事件订阅目标**：旧 `tauri-api.js` 使用默认 Any 目标；按契约 §4.3 与 `subscribeWindowEvent`，新设置窗所有订阅固定 `target: {kind:"WebviewWindow", label:"settings"}`（`download-progress` 由后端 `app.emit` 全局发送，仍被 settings label 监听接收）。
10. **API 封装**：旧页面通过全局 `window.settingsAPI`/`window.quickAPI`；新实现经 `lib/settings/api.ts`（内部 `invokeSafe` 与 `subscribeWindowEvent`），命令名/参数/返回 envelope 与 `web/shared/tauri-api.js` 完全一致（`update_settings`/`get_state`/`reset_settings` 接受 `{state}` 或扁平 payload）。
11. **Toast 数量/时长**：与旧一致（最多 4 条，3600ms，手动关闭为新增可访问性提升）。
12. **保存失败时文本字段**：旧实现在 `refreshState` 后由 DOM 重绘回滚（未聚焦字段）；新实现显式丢弃失败 draft 回到服务端值，一致；若用户在保存飞行中继续输入（draft 值已变化），迟到结果不会清掉新输入（旧实现未覆盖该竞态，新实现更稳）。
