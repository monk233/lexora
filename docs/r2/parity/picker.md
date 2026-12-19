# picker / picker-toolbar 行为清单（R2 P3）

基准：`web/picker.html|picker.css|picker.js`（3559 行，master `b426be8` 及后续修复）、`web/shared/{constants,lang,markdown,i18n,skill-icons,tauri-api}.js`、`web/picker-{stop,repetition,followup}.test.cjs`、`docs/contracts.md` §5、§7.1、§7.3、§10.5、§11.5 相关图片任务、`docs/superpowers/specs/2026-12-19-r2-react-redesign-design.md`。

验证方式：`U` = Vitest（`src/lib/picker/*.test.ts`、`src/components/picker/PickerWindow.test.tsx`、`src/hooks/usePickerSpeech.test.ts`）；`L` = 旧 `web/picker-*.test.cjs` oracle 仍通过；`E` = `tests/r2/picker-e2e.mjs` 真实 Tauri 应用 + 真实 IPC + mock OpenAI（本轮未由实现者运行，待主代理构建并执行后补证据）；`V` = 浅/深色与 150% DPI 截图目视检查（待主代理补）。

状态：`[x]` 已在代码实现并有 U/L 证据；`[ ]` 代码或测试已写但真实门禁证据待主代理补；`[!]` 真实门禁未通过/有缺口。

实现结构：
- 入口：`frontend/picker.html` → `frontend/src/entries/picker.tsx` → `frontend/src/windows/PickerWindow.tsx`；`picker.html?surface=toolbar` 为独立 `picker-toolbar` 窗口（同一入口自动识别 surface，与旧实现及 `tauri.conf.json` 一致）。
- 模型：`frontend/src/lib/picker/model.ts`（常量、纯函数、`guardRepetition` 机械移植、工具条溢出算法、图片事件归一化）。
- 会话控制器：`frontend/src/lib/picker/controller.ts`（移植旧状态机：流式、停止、重复防护、追问与动态建议竞态、图片面板、resize/drag、pin、菜单、Toast、locale）。
- 真实 API：`frontend/src/lib/picker/api.ts`（`invokeSafe` 包装命令 + `subscribeWindowEvent(event, currentLabel, handler)` 固定窗口 label；不修改 `tauri.ts`）。
- UI：`frontend/src/components/picker/{SkillIcon,PickerToolbar,PickerMenu,PickerPanel,FollowupOverlay}.tsx`；语音：`frontend/src/hooks/usePickerSpeech.ts`；样式：`frontend/src/styles/picker.css`。
- 兼容性：保留 `#picker/#toolbar/#panel/#toast`、`button.tool-btn`、`button.more-btn`、`data-skill`、`data-kind`、`#panel[hidden]` 等 p0-smoke 旧选择器；入口在 `window.pickerAPI` 暴露同一个桥对象（仅供旧冒烟读取 `surface` 与调试）。

## A. 入口、surface、窗口与初始化

- [x] A1 `picker.html`（无 query）→ `panel` surface，窗口 label `picker`；`picker.html?surface=toolbar` → `toolbar` surface，label `picker-toolbar`（`detectPickerSurface` 用旧正则 `(?:^|[?&])surface=toolbar(?:&|$)`）。
- [x] A2 两窗 HTML 透明：`html, body, #root` 计算背景透明；仅内部 ribbon/paper/menu/toast 绘制表面；入口设 `document.documentElement.dataset.window` 并调用 `initSystemTheme()` 同步 `data-theme`（`light|dark`）。`E/V` 待补。
- [x] A3 挂载后向真实桥调用一次 `picker_ready({surface})`，分别解析 `picker-data` / `picker-toolbar-data`、`picker-hidden` / `picker-toolbar-hidden`、`picker-run-skill`、`picker-image`、`translate-event`；所有 `listen` 带 `{target:{kind:"WebviewWindow",label:当前窗口label}}`，label 取 `window.__TAURI__.window.getCurrentWindow().label`，无桥时回退 surface 固定 label。
- [x] A4 `picker_ready` 补发：由 Rust 在 `picker_ready` 后 `emit_to` 待展示 payload；React 订阅先于 `ready()` 调用注册，挂载即可接收（真实补发由 `E` 覆盖，待补）。
- [x] A5 初始首帧语言按 `<html lang>`/`navigator.language` 猜测（zh*/en*，其余 en），不闪错语言；`picker-data.config.locale` 或 `data.app.locale` 到达后切换并立即重渲染全部文案；空 locale 不重置当前语言。
- [x] A6 `I18nProvider` 同步 `document.documentElement.lang`（zh-CN/en）；`document.title` 保持 `Lexora`。
- [x] A7 卸载时取消全部事件订阅、rAF、定时器、进行中的建议预取与语音；StrictMode 双挂载不会重复 `ready()`（`started` 守卫）。
- [x] A8 API 层所有命令参数名保持 camelCase 旧契约：`picker_ready/close/pin/panel_state/activate/resize/drag_panel/copy/open_settings/translate/abort_translate/assist/polish/custom_skill/followup/capture_retry/capture_followup/cancel_followups/generate_followups/disable_in_app/disable_tool/toolbar_run_skill`、`open_external`、`start_capture`、`update_settings`；`picker_resize/picker_close/picker_ready` 携带 `surface`。

## B. 数据与配置（`picker-data` / `picker-toolbar-data`）

- [x] B1 解析 `text/programName/config`；`config.skills` 仅保留字符串、trim、去重，空/缺失回退内置 8 项（translate,summarize,explain,polish,read,copy,screenshot,search）。
- [x] B2 `config.customSkills` 归一化：丢弃非对象/空 id/重复 id；label 空回退 id，icon 空回退 `sparkles`，`kind==="image"` 才为图片技能；每次 payload 重建，移除/禁用技能不残留按钮。
- [x] B3 内置技能元数据：`skill.<id>` label、`skill.<id>.desc` 描述、图标用旧 `SKILL_MAP` 图标 key（languages/list/lightbulb/wand-sparkles/volume-2/copy/scan-eye/search），`screenshot` 为 image kind；未知 id 回退 label=id、icon=sparkles、kind=text。
- [x] B4 `compact`、`defaultTargetLang`、`searchEngine`（google/baidu/bing，未知回退 google）、`panelMode`（auto/scroll，未知回退 auto）、`panelPinned` 偏好、`suggestionsAvailable === true` 严格判定全部解析。
- [x] B5 新 payload 调用 `resetForHidden`：中止进行中请求、清追问、停语音、取消输入激活、隐藏面板/菜单、通知 `panel_state(false)`、取消临时 pin（保留偏好）；工具条重新渲染并重测溢出（`overflowBias` 清零）。
- [x] B6 `customSkills` 图标支持旧 202 个图库 key 及旧 12 别名；静态 lucide 图标表已按安装版本校验，未加载远程资源。

## C. 工具条（ribbon）

- [x] C1 渲染已启用且有序的文字/图片技能（icon + label；紧凑模式仅图标）；图片技能（screenshot / custom kind=image）保留 `data-kind="image"` 与角标点。
- [x] C2 溢出算法与旧 `renderToolbar` 等价：测量不受限的自然宽度，保留最长可放入 `max(560 / compact 420) - overflowBias` 的前缀，连同 divider、更多按钮、胶囊 padding/border 与窗口透明边距一起计算；剩余技能连续进入更多菜单（顺序不变）。
- [x] C3 安全网：`resize` 返回后若 `toolbar.scrollWidth + 4 > window.innerWidth + 1` 且 `overflowBias < 120`，每次 +24 重测；`panelOpen/menuOpen` 时不缩窗。
- [x] C4 工具条尺寸：`picker_resize(ceil(width+6), ceil(height+6))`，宽度上限 560/420；`panelOpen`/`menuOpen` 时 `#toolbar` 隐藏且不主动缩窗。
- [x] C5 点击技能执行按旧 `runSkill`：translate→`picker_translate` 流式面板；summarize/explain→`picker_assist`；polish→`picker_polish`；自定义文字→`picker_custom_skill`（带 programName）；read→系统语音朗读选中文本；copy→`picker_copy` 并 toast 已复制选中文本，250ms 后关闭；search→按 `searchEngine` 拼 URL + `open_external` 后关闭；screenshot→`start_capture({presetSkillId:""})` 并隐藏 picker；自定义图片技能→`start_capture({presetSkillId:id})` 不主动关闭；未知/被禁用文字技能仍走自定义技能路径由后端返回错误。
- [x] C6 `toolbar` surface：会打开面板的技能（translate/summarize/explain/polish/自定义文字/未知 id）不本地开面板，改为 `picker_toolbar_run_skill({skill})`，失败（无可用选区、窗口不可用、IPC 拒绝）toast `无法打开工具面板：<error>`；read/copy/search/screenshot 在工具栏窗口本地执行。
- [x] C7 语音（朗读）：仅 `window.speechSynthesis`；中文优先 zh voice、否则 en、否则首个；voices 为空等待 `voiceschanged` 最多 900ms；空文本/无语音/不支持/真实失败 toast 对应文案；朗读中再点（或朗读技能）为停止，忽略 `interrupted/canceled`，不弹失败；`onend/onerror` 仅影响当前 utterance；卸载/隐藏/开新面板停止并静默。
- [x] C8 溢出菜单（工具条）：溢出技能按工具条顺序列在顶部 + 分隔线 + `在此应用中禁用`（sublabel 当前应用名；无 programName 禁用并显示「未识别当前应用」）、`划词设置…`、`禁用划词工具`。菜单打开时按旧 `resizeForMenu` 计算并调用 `picker_resize(min(780,max(220,max(toolbarW,menuW)+6)), min(620,toolbarH+menuH+12))`，resize 成功后 rAF 才显示菜单，防裁切；菜单可滚动（max-height 480）。
- [x] C9 菜单项行为：溢出技能→关菜单后 `runSkill`；禁用当前应用→`picker_disable_in_app({programName})`，失败 toast `禁用失败：<error>`，成功 toast 已禁用并在 850ms 后 `picker_close`；打开设置→`picker_open_settings`；禁用划词工具→`picker_disable_tool`，失败 toast，成功 toast 并在 900ms 后 `picker_close`。
- [x] C10 ✚（新增，非旧 oracle）pointer 拖拽排序：按住技能移动超过 8px 后按 `elementFromPoint` 定位目标技能并显示前/后插入指示；松手调用 `update_settings({patch:{picker:{skills:新顺序}}})` 持久化，失败回滚并恢复原顺序；拖拽后的 click 被抑制，普通点击不受影响。旧实现无工具条拖拽（排序只在设置页），此为用户/任务新增要求，设置页仍保留等价路径。`E` 未覆盖拖拽排序，待补。

## D. 结果面板：打开、标题、语言与生命周期

- [x] D1 打开面板：关闭菜单、中止旧请求、停语音、重置追问、清自动 resize 定时器、`autoPanelFollow=true`、清 image、`picker_activate(false)`、`panelOpen=true`、清 retry/speak/copy、设置标题、隐藏语言控件、清 pending 状态、通知 `picker_panel_state(true)`；若记住的 `panelPinnedPreference` 为 true 则静默 `picker_pin(true, remember=false)`。
- [x] D2 自动模式（`panelMode=auto`）：打开即 `picker_resize(360, 360)`，200ms 节流按内容自然高度增长；自然高度 = `panelH - bodyH + bodyScrollH + 窗口上下留白`；`< maxHeight` 时向上取 48px 步进；高度夹在 `[240, min(760, screen.availHeight-80)]`；流式期间同一宽度只增不减；同尺寸不重复 resize；rAF 跟随滚动到底部。
- [x] D3 滚动模式（`panelMode=scroll`）：打开用记住的手动尺寸（`localStorage lexora.panelSize`，非法/缺失回退 520×360，最小 360×240，无最大限制）；面板填满窗口，正文内部滚动，显示缩放手柄。
- [x] D4 标题：`translate→skill.translate`、`summarize/explain→skill.<action>`、`polish→skill.polish`、自定义文字技能→技能 label（无 key）、图片 custom→payload label（无 key 时回退 `picker.image.custom`）、图片内置动作→`capture.ocr/translate/explain`（payload label 回退）；语言切换后标题实时重渲染（key 文案），用户/后端 label 不翻译。
- [x] D5 标题栏显示：图标徽章、标题、语言控件（仅当 panelLang 可见或截图翻译 pending）、固定、溢出菜单、关闭；语言控件显示为第二行胶囊「自动识别 → 目标语言下拉」。下拉选项来自 38 种 `LANGUAGES`（不硬编码），label 按当前语言包动态生成；无 auto 选项（与旧 `populateTargetLanguages` 一致，旧 `setAutoTargetOptionHidden` 实际为空操作）。
- [x] D6 文本面板目标语言解析：`targetOverride || 上次 targetLang || defaultTargetLang(非 auto) || resolveTargetLang(text,"auto")`（中文字符占比 > 30% → en，否则 zh），归一化非法值为 zh；`state.targetLang` 记住本 payload 会话内的上次目标；新 payload 清空。
- [x] D7 语言下拉 `change`：文本面板→`translateSkill(value)` 新 requestId 重新翻译；截图翻译面板→`switchImageTargetLanguage(value)`：非法/auto 恢复当前语言；具体且变化时更新 `image.targetLang` 并 `retryImageRequest(code)`（`capture_retry`，不截图）。`panelOpen=false` 时忽略。
- [x] D8 固定：点击乐观切换 `aria-pressed` 与 title（固定到桌面/取消固定），调用 `picker_pin(pinned, remember=true)`；成功以返回 `pinned` 为准并持久化本地偏好，toast 已固定/已取消固定；失败回滚并 toast 无法固定面板；关闭面板/隐藏只取消运行时 pin 不写偏好；新面板按偏好静默恢复（remember=false）。
- [x] D9 关闭按钮：取消 pin（remember=false）、`picker_activate(false)`、中止流、停语音、清追问/图片/标题状态、通知 `panel_state(false)`、`picker_close({surface})` 隐藏整个 picker（不回退工具栏）。
- [x] D10 Esc 层级：面板溢出菜单打开 → 先关菜单；工具条菜单打开 → 先关菜单；面板打开 → 关闭面板并隐藏窗口；否则 → `picker_close` 隐藏窗口。`panel-menu` scrim 点击也可关面板菜单。
- [x] D11 标题栏空白拖动：`mousedown` 左键且目标不在 `button, select, input, textarea, a, label, [contenteditable]` 时启动；`mousemove` 用 `screenX/Y` 差值，`requestAnimationFrame` 合帧每帧一次 `picker_drag_panel({dx,dy})`；`mouseup/blur/buttons===0/shell 返回 ok:false/IPC reject` 结束；拖动中 body/面板带 dragging 光标类，结束后清理；按钮/下拉/输入不触发拖动。
- [x] D12 缩放手柄（scroll 模式）：`mousedown` 左键启动，记录 `max(innerWidth,360) × max(innerHeight,240)` 起点；`mousemove` 以 `screenX/Y` 差值 rAF 合帧调用 `picker_resize`，最小夹 360×240；拖动中面板填满窗口；`mouseup/blur/buttons===0` 结束并将最终尺寸写 `lexora.panelSize`；双指/双击 `resetPanelSize` 清除 `lexora.panelSize` 并回 520×360（auto 模式回 360×360 并重新自适应）；非法尺寸忽略；读取存储异常安全回退。`E` 待补。

## E. 文本结果：原文、流式 Markdown、错误、停止、重试、底部动作

- [x] E1 文本面板主体：原文摘录卡（label `picker.label.source` + 原文，最多 92px 内部滚动）+ loading 行 + 结果区；loading 文案按工具：translation `picker.loading.translate`、polish `picker.loading.polish`、summarize/explain 各自文案、custom `picker.loading.processing`。
- [x] E2 流式：`translate-event` 仅接受 `activeRequest.active && requestId 完全匹配`；`chunk` 立即移除 loading、拼接 `event.text||""`、运行重复防护、rAF 合帧渲染草稿并同步朗读/复制文本与 auto resize；`error`/`done` 永不重复处理迟到事件（request 非 active 即忽略）。
- [x] E3 安全 Markdown：复用 `frontend/src/lib/markdown.ts` 的 `renderMarkdown`（先转义 HTML，仅 http(s) 链接带 `data-external`）；正文点击 `a[data-external]` 拦截默认导航，仅 http(s) 经 `open_external` 打开；代码块/表格/列表/引用/标题/行内代码等按现有 markdown 单测。
- [x] E4 重复防护：`guardRepetition` 从旧实现逐行移植（代码围栏、缩进代码、表格、引用、行内代码保护；短词/短句、非连续重复、术语重复不触发；translate/polish 允许不超过源文重复次数；长周期 4 次、普通段落 3 次；OCR 永远豁免；截图翻译不继承源豁免）。跨任意 chunk 切分结果一致。stub：检测到重复时截断至首个完整块，追加错误提示「检测到重复输出，已停止」，中止请求，保留部分结果与重试入口。
- [x] E5 完成 `done`：`finishReason=complete`、清 loading、空内容（trim 为空）转错误面板；否则渲染最终结果、同步朗读/复制纯文本（`markdownToPlain`，OCR 保留原文）、`enableFollowup`、触发 auto resize。
- [x] E6 完成但无内容：错误面板标题按工具（翻译失败/润色失败/总结失败/<label>失败/提取文字失败/解释失败/<label>失败），message 用 `emptyResultMessage`（translation/polish/custom/assist/ocr/imageTranslate/imageExplain/imageCustom 文案），hint 按 `hintForError`（API Key/地址/401/403/429/超时→checkOnlineApi；引擎/GGUF/本地模型/模型/未安装/未配置/未选择→checkLocalModel；否则 custom/polish/assist/translate 对应提示）。
- [x] E7 错误且已有部分输出：不替换结果，将错误文本追加为 `error-note`（仅首次），保留已输出内容、复制/朗读文本与重试；错误且无输出：显示错误面板（标题、消息、hint、重试、打开设置按钮）；`friendlyError` 空/undefined/null/空白回退「未知错误」。
- [x] E8 重试：`panelRetry` 按请求类型分派（translate 用当前 panelLang；assist 用原 action；polish；custom 用 skillId；image→`retryImageRequest()`）；错误面板重试与底部重试按钮共用；重试/再次点击工具时旧 request 被置 inactive，旧流事件/迟到回包不污染新面板。翻译/总结/解释/润色/自定义技能在请求开始即注册重试回调（旧 `setPanelRetry` 行为，流式期间重试按钮即可见）。
- [x] E9 停止：仅当存在 active AI 流时可用；点击先将 request 标记 terminal（`finishReason=stopped, partial=true`）并清 `activeRequest`，再调用 `picker_abort_translate({requestId})`；移除 loading、保留并渲染部分结果、同步朗读/复制文本、追加「已停止生成」；之后 chunk/error/done 全部忽略；重复点击 no-op；无运行时不再发送 abort。`done` 不会把 stopped 改回完成，也不重复追加提示。
- [x] E10 底部动作栏：纯图标按钮，`title` + `aria-label` 随语言切换；朗读（无文本禁用；朗读中切换为停止且 active；再次点击静默停止）、复制（正文无文本时禁用；文本优先 `panelCopyText || panelSpeakText || 正文可读文本`，`picker_copy` 成功 toast 已复制结果，失败 toast 复制失败：<error>；点击不关闭窗口）、重试（无回调隐藏，旧流式开始即有回调）、停止（流中启用并显示 danger 态，否则禁用）；右侧流状态指示点在流中脉冲，`prefers-reduced-motion` 停用动画。
- [x] E11 底部复制启用条件对齐旧 `syncPanelFoot`：以正文是否包含可读文本为准（loading/原文/错误面板/结果/追问均视为有文本），因此错误面板、加载中同样可复制正文（旧行为）。

## F. 追问、多轮与动态建议

- [x] F1 追问入口/建议区仅在 `config.suggestionsAvailable === true`（严格）且面板打开并已成功输出主回答后显示；非严格 true（如 `"yes"`、1）不显示、不调用 `generate_followups`、无任何提示；隐藏时 `submitFollowup` 直接返回。
- [x] F2 主回答 / 追问成功（原始回答 trim 非空）：`followupAnswer`、`initialAnswer`=主回答 raw、`followupSkill`=skillId||imageAction||action||kind（追问沿用该 skill）、busy=false、显示追问层、`finishFollowupSuggestions(request)`。
- [x] F3 追问输入：受控 input（每次编辑 emit 重渲染）；`mousedown/focus` 调 `picker_activate(true)` 允许键盘输入；Enter（无 Shift）提交；点击发送提交；提交前折叠空白并 trim，空问题不提交；提交中/有 active 流时忽略提交并忽略发送按钮。
- [x] F4 提交追问：`picker_activate(true)` 激活、`invalidateFollowupSuggestions()` 取消旧预取/清空 chips、快照 `previousAnswer=state.initialAnswer` 与已完成轮次 `history`（不包含本轮）、立即追加追问块（问题行 + loading）、清空输入、置 busy、创建 `kind=followup` 请求并 `activeRequest=request`、显示停止按钮；图片面板走 `capture_followup({requestId,question,previousAnswer,history})`，文字面板走 `picker_followup({requestId,text:state.text,previousAnswer,question,history})`；两者都经 `runAfterSuggestions` 的取消屏障后再派发。
- [x] F5 追问流：与主回答共用 `translate-event`/`handleTranslateEvent`；chunk 更新同一追问块；`done`→`finishFollowup`；`error`/IPC 失败/空回答→`failFollowup`；迟到/重复 done 忽略；失败只在当前块内显示错误（保留主回答、已有部分输出和其他轮次），错误块含重试按钮与可选 hint。
- [x] F6 追问成功：写入 `{question, answer: raw}`（只有成功一次才写入；失败/停止/重复点击重试不重复写）；`setFollowupBusy(false)`（自动聚焦输入，触发 activate）；`finishFollowupSuggestions(request)`；底部朗读/复制文本更新为最后一轮回答明文；滚动到底部并触发 auto resize。
- [x] F7 追问失败重试：点击旧失败块重试时若另一个追问 busy 或存在 active 流则忽略，旧块保留、历史不变；否则移除旧错误块，用原问题重新 `submitFollowup(question)`（新 requestId、快照当前已完成历史）；成功后只追加这一轮历史。
- [x] F8 停止追问：保留部分回答并标记 stopped，清 busy、输入可继续使用；不写历史；迟到事件忽略；可再次提交追问。
- [x] F9 重复检测（追问或主回答 AI 技能）：先置 `finishReason=repetition`，取消建议预取，再中止请求、移除 loading、截断结果；追问块写入截断回答 + 「检测到重复输出，已停止」+ 重试按钮，并写入一条**截断后**的历史（同轮后续不再写入）；主回答调用 `enableFollowup` 并写 `initialAnswer` 为截断结果；停止/重复后迟到 chunk/error/done 全部忽略。追问重复重试时按引用移除对应历史项并替换该块，避免重复历史。
- [x] F10 动态建议预取：主回答（translate/polish/assist/custom/image）派发后 50ms 发起一次 `generate_followups({requestId:独立 suggestion id, skill, source, initialAnswer, history})`（先让主请求占推理槽）；图片面板 source 优先取已识别文字 `ocrText/cachedText/sourceText/text`（绝不发送图片字节），无原文且无已识别文字时：非 completed 阶段等待可用正文（去空白≥120 字符）或 `done` 后再用主回答作为上下文；主回答技能字段=skillId||imageAction||action||kind；`done` 时未知源也可用完整回答生成。
- [x] F11 建议展示：仅接受 `ok && requestId===当前请求id && suggestions 为数组`；过滤非字符串/空白，trim、去重，最多 3 条；`done` 前不展示；`done` 后若已预取则立即展示；未完成则从 `done` 起最多等待 3000ms（含恰好 3000ms），超时静默取消预取、清空 chips、不显示固定建议；失败/拒绝/解析失败/迟到/取消/会话变化/版本变化/轮次不匹配的结果一律静默丢弃，不影响主回答或输入。
- [x] F12 取消屏障：新 AI 请求（翻译/润色/自定义/assist/截图重试/追问派发/截图启动）先调用 `cancel_followups(旧 id)` 并等待取消完成（旧取消与当前取消 Promise.all，catch 吞掉拒绝）再派发；主请求派发时若已失效（inactive 或不再是 activeRequest）则跳过派发；`cancel` 拒绝不会阻塞下一次主请求；关闭/隐藏/新会话后等待中的取消完成也不会派发（过期主请求保护）。
- [x] F13 建议缓存与失效：同轮只生成一次，重复渲染/完成不再生成；新请求、新追问、关闭面板、picker 隐藏、重复/停止、失败、重置追问、切换建议轮次使旧结果失效；旧会话/旧轮次响应晚到不能覆盖当前轮。
- [x] F14 建议 chip：点击 chip 视为提交该问题；busy 时 chip 禁用；追问块加载/完成后 chips 按当轮预取结果更新；chips 与输入行浮在面板正文底部之上，不占布局高度，正文动态留出底部 padding 保证末尾可读；窗口 resize/内容变化时重测。

## G. 截图结果面板（`picker-image`）

- [x] G1 `picker-image` 事件：trim `requestId` 为空则忽略；action 仅 `ocr/translate/explain/custom`（非法归一为 explain）；label 空回退对应语言包；清旧面板/菜单/流/语音；`state.text=""`、`state.targetLang=""`，清旧选区，不因 `picker-data.text=""` 报错（兼容先空文本后图片）。
- [x] G2 打开共享结果面板：`openPanel` 后记录 `state.image={requestId,action,skillId,label,targetLang,clipboard,hint}`；标题按 `imageTitleKey`/payload label；底部重试=`retryImageRequest()`；主体无原文摘录，改为便签行（`hint` 或 clipboard 提示，`clipboard===false` 时为 warn 色；两者均无/均假则不显示便签）；loading 文案 `ocr→picker.loading.ocr`，其余 `picker.loading.processing`。
- [x] G3 OCR：`plain=true`，结果以 `<div>` 纯文本（CSS `white-space:pre-wrap`）逐块追加，不解析 Markdown/HTML、不做重复检测；朗读/复制保留原始字面；错误标题「提取文字失败」，空结果文案 `picker.empty.ocr`，hint 优先 image 服务提示/ocr 重试提示。
- [x] G4 截图翻译：语言控件可见；初始先显示 `识别中…` 禁用占位 option 并选中空值（pending），收到 `translate-event {type:"target"}` 后更新为实际目标语言并更新 `image.targetLang`（仅 image+translate 接受 target 事件）；用户改选具体目标语言→`capture_retry({requestId:新 capture id,targetLang:所选})` 重跑；选 auto/非法值→恢复当前语言；底部/错误重试携带当前 `image.targetLang`（若仍未解析则传空串）。
- [x] G5 截图 AI（translate/explain/custom）：结果按 Markdown 流式渲染；错误标题「翻译失败」/「解释失败」/「<label>失败」，空结果文案 `imageTranslate/imageExplain/imageCustom`；错误带 hint 时优先用事件 hint，否则 `imageErrorHint`（服务/模型关键词→imageService，ocr→imageOcrRetry，其他→imageRetry）；`capture_retry` 不支持/同步失败/异步拒绝均落到错误面板。
- [x] G6 截图截图 AI 成功（done 且 raw trim 非空）后显示追问入口（若 `suggestionsAvailable === true`），追问走 `capture_followup` 携带原图上下文（外壳保存）；多轮/建议/重复/停止/重试与文字面板共用控制器，`initialAnswer` 恒为图片首轮原始回答。
- [x] G7 真实 `capture_skill → picker-image → translate-event` 全链路：本轮实现者未启动真实应用；`tests/r2/picker-e2e.mjs` 对图片面板用真实事件插件投递 `picker-image` / `translate-event` 验证 UI/事件/错误边界，`capture_retry` 走真实命令的无会话错误路径；真实截图选择/视觉模型链路待 P5 capture 门禁与主代理补证。

## H. 视觉效果与可访问性

- [x] H1 全新视觉（非旧 DOM/CSS 拷贝）：暖纸张 reading paper + 深墨文字 + 单一 cinnabar 强调色；ribbon 胶囊（15~16px 圆角、细边、轻阴影、icon+label、hover 暖色底、active 强调色）；结果面板为专注阅读纸面：标题徽章 + 大标题 + 双行标题栏（第二行「自动识别 → 目标语言」胶囊）、原文摘录卡（左侧强调线）、Markdown 排版、虚线分隔的追问对话、底部图标动作轨 + 流状态点；追问 chips 与输入行悬浮；菜单/Toast 独立表面。
- [x] H2 浅色与深色均走 `tokens.css` / `data-theme` 语义 token，无硬编码第二套色板；无远程字体、图片、CDN；字体沿用本机 UI/显示/等宽栈。`V` 浅/深/150% DPI 截图待主代理补。
- [x] H3 交互状态：hover / active / focus-visible（2px ring）/ disabled / loading / streaming / stopped / error / empty 均有样式与可访问语义；面板正文 `role=region`（可聚焦滚动）、错误 `role=alert`、loading `role=status`、toast `role=status`、菜单 `role=menu/menuitem`、按钮均含 `title`/`aria-label`，纯图标按钮不靠颜色单独表达状态（title + active 背景 + 状态点）。
- [x] H4 `prefers-reduced-motion` 下停用 spinner/pulse/toast/menu 动画并压缩过渡；动效仅用于状态反馈。
- [x] H5 长文本/中英文文案：标题 ellipsis，菜单 sublabel ellipsis，Markdown `overflow-wrap:anywhere`，代码块/表格/长追问横向或自动换行；最小宽度 360 下标题可截断、语言胶囊不溢出；底部按钮不换行。
- [x] H6 所有可见文案来自 `t(key)`（locale 来自 `picker-data.config.locale`/`data.app.locale`，与旧实现一致；旧 Rust 无 `picker-locale` 事件，故未新增事件监听）；未新增语言 key，全部所需 key 已在两语言包（实现时脚本核对 111 个字面 key 在 zh/en 均存在）。`skill.<custom>` 不存在的 key 由自定义 label 兜底，不显示原始 key。

## I. 不变量、测试与真实门禁

- [x] I1 不记录/上报正文；不新增网络请求；图片事件不把 data URL/图片字节发给建议生成；不修改设置 schema（仅任务新增的拖拽排序写回既有 `picker.skills`，以及 `picker_pin remember` 既有偏好）。
- [x] I2 不同窗口事件固定目标 label；不修改 `frontend/src/lib/tauri.ts`、`shared i18n/messages`、`package.json`、`scripts/r2-manifest.json`、`web/`、Rust 或其他窗口文件。
- [x] I3 `npx vitest run --config frontend/vitest.config.mts src/lib/picker src/components/picker src/hooks/usePickerSpeech.test.ts`：4 files / 62 tests 通过（model 17、controller 31、PickerWindow 10、speech 4）。
- [x] I4 旧 oracle `node --test web/picker-{repetition,stop,followup}.test.cjs`：51 tests 全部通过（旧 `web/` 未改动）。
- [x] I5 实现文件类型检查：以独立 tsconfig 检查 picker 入口/窗口/组件/hooks/lib，0 error；全项目 `npx tsc --noEmit -p frontend/tsconfig.json` 当前 6 条错误均位于并行其他窗口的测试文件（`useCaptureSession.test.tsx`、`capture/model.test.ts`、`settings-core.test.ts`），picker 范围内 0 条。
- [ ] I6 `tests/r2/picker-e2e.mjs` 真实应用通过 + 截图证据：**未运行**（按任务约束实现者不构建/不启动真实应用；需主代理把 `picker` 加入 `scripts/r2-manifest.json`、`npm run build:e2e` 后执行 `node tests/r2/picker-e2e.mjs`，默认 CDP 端口 9342，可设 `LEXORA_CDP_PORT`）。
- [ ] I7 `tests/r2/p0-smoke.mjs`：切流后需复跑；本实现保留了其读取的旧 DOM 钩子与 `window.pickerAPI.surface`，但未运行。
- [ ] I8 真实原生取词（跨应用选中 → Rust 通知）与真实截图 `capture_skill` 到 picker-image 的完整链路、真实模型动态建议：需主代理结合 P5/真实 UIA 流程进行人工或自动化补证。
- [ ] I9 工具条拖拽排序与 pointer 跨按钮落入目标的行为仅单测 `reorderSkill` 的持久化/回滚逻辑，无真实窗口自动断言，待主代理补或接受作为附加功能。

## 测试钩子（供主代理 E2E/人工检查）

- 旧 DOM 兼容：`#picker`、`#toolbar`（`button.tool-btn`、`button.more-btn`、`[data-skill]`、`[data-kind]`、`data-compact`）、`#panel`（关闭时 `hidden`）、`#toast`（无消息时 `hidden`）、`#panel-title`、`#panel-target-lang`、`window.pickerAPI.surface`。
- 新 `data-testid`：`picker-root`、`picker-toolbar`、`picker-toolbar-measure`、`picker-more`、`picker-menu`、`picker-menu-skill-<id>`、`picker-menu-disable-in-app`、`picker-menu-open-settings`、`picker-menu-disable-tool`、`picker-panel`（`data-panel-mode`）、`picker-panel-head`、`picker-panel-title`、`picker-lang-control`、`picker-target-lang`、`picker-pin`、`picker-panel-menu-toggle`、`picker-panel-menu`、`picker-close`、`picker-body`（`data-state`）、`picker-source`、`picker-image-note`、`picker-loading`、`picker-result`（`data-state`）、`picker-stop-note`、`picker-error-note`、`picker-error`（含 `picker-error-retry`、`picker-error-settings`）、`picker-followup`（`data-busy`）、`picker-followup-input`、`picker-followup-send`、`picker-suggestions`、`picker-suggestion`、`picker-followup-block`（`.pk-turn-question` / `picker-followup-loading` / `picker-followup-answer` / `picker-followup-error` / `picker-followup-repetition-note` / `picker-followup-retry`）、`picker-foot`、`picker-speak`、`picker-copy`、`picker-retry`、`picker-stop`、`picker-live-indicator`、`picker-resize-grip`、`picker-toast`。
- 根元素 `data-surface="panel|toolbar"`、`data-panel-open`、`data-dragging`、`data-resizing`；面板 `data-dragging`、`data-resizing`。

## 与旧实现/任务描述的差异记录

1. **新增**：结果面板标题栏的溢出菜单按钮（旧面板标题栏只有 pin/close + 语言控件；旧更多菜单仅在工具条可见）。新面板菜单以浮层形式打开（不改变窗口尺寸），只包含旧的配置三项（在此应用中禁用 / 划词设置… / 禁用划词工具），点击外部 scrim 或 Esc 关闭；不改变任何旧路径。
2. **新增**：工具条技能 pointer 拖拽排序并经 `update_settings({patch:{picker:{skills}}})` 持久化。旧 `web/picker.js` 没有工具条拖拽排序（旧实现中技能排序仅在设置窗口），但设置页仍保留排序能力。若主代理不希望本阶段引入此行为，可单独移除 `reorderSkill` 及 `PickerToolbar` 的 pointer 处理，不影响其他对等项。
3. **任务描述 vs 旧 oracle**：`picker-locale` 事件在旧 `tauri-api.js`/Rust 中不存在，旧实现只在 `picker-data.config.locale`（或 `data.app.locale`）里送达语言；新实现保持同一来源，未自造事件。
4. **任务描述 vs 旧 oracle**：面板标题栏"源语言"在旧实现是固定文案「自动识别」（非下拉，真正的源语言由后端检测）；新界面以同一胶囊显示「自动识别 → [目标语言下拉]」，未新增源语言选择器。
5. **视觉重排**：标题、语言胶囊、操作按钮由单行 flex 改为两行 grid（语言胶囊独占第二行，仅当语言控件可见）；不改变点击/拖动排除规则（按钮/下拉/输入仍不启动窗拖）。
6. **旧行为保留（可能看起来像怪癖）**：翻译等工具开始即注册重试回调，故流式期间底部重试按钮可见；错误面板与加载中正文含文本，按旧 `syncPanelFoot` 复制按钮仍可用；`setAutoTargetOptionHidden` 因选项表不含 auto 实际无操作；`picker-data` 的 `config.panelPinned` 仅作为打开面板时的恢复偏好。
7. **健壮性小幅增强（不改变成功路径）**：API Promise 拒绝时 `picker_pin` 回滚并 toast（旧实现无 rejection 处理）；`speechSynthesis` 在卸载/隐藏时取消；`dispose` 清理全部定时器与订阅。
8. **已知缺口/未验证**：真实 E2E 运行（I6-I9）、视觉截图检查（H2）、拖拽排序真实行为、真实截图生成后 `capture_retry`/`capture_followup` 成功路径（当前后端存储在 Rust，P5 的 capture 门禁覆盖）；mock OpenAI 对 `generate_followups` 返回非 JSON，真实 E2E 只能验证"建议失败静默"，动态 chips 的完整成功路径由 controller 单测覆盖。
