# quicktranslate 行为清单（R2 P1）

基准：`web/quicktranslate.html|css|js`、`docs/quick-translate.md`、`web/quicktranslate.test.cjs`（截至 master `b426be8`）。

验证方式：`U` = Vitest 纯逻辑/组件测试；`E` = `tests/r2/quicktranslate-e2e.mjs` 真实 Tauri 应用（CDP、真实 IPC）；`V` = 浅/深色与 150% DPI 截图目视检查。每项在实现后勾选并在本文件记录证据。

## A. 启动、配置与语言

- [x] A1 首次挂载先猜测界面语言（`<html lang>` 或 `navigator.language`），`quick_ready.locale` 到达后覆盖。
- [x] A2 `quick_ready` 返回 `ok:false` 或 IPC 拒绝时显示错误 toast，不崩溃。
- [x] A3 读取 `quick.enabled/hotkey/sourceLang/targetLang/prompt/wordLookupPrompt/pinned`，非法源语言回退 `auto`，非法目标语言回退 `zh`。
- [x] A4 `quick-show` 重新调用 `quick_ready` 刷新配置、关历史、聚焦输入框，保留原文与译文；若隐藏导致后端中止了进行中流，显示时清理 translating 状态。
- [x] A5 `quick-locale` 事件（允许隐藏时到达）即时切换全部可见文案、tooltip、aria-label、语言名称、时间/耗时/历史摘要；译文、错误 backend 文案与输入内容不丢。
- [x] A6 切换语言后 `document.documentElement.lang` 与 `document.title` 更新。
- [x] A7 首帧挂载不出现重复 Provider 缺失或崩溃；卸载时取消全部事件订阅/定时器。
- [x] A8 `quick-show`/`quick-locale` 监听固定到 `quicktranslate` 窗口 label，不依赖默认 Any 目标。

## B. 顶栏、语言选择与窗口控制

- [x] B1 源语言下拉 = `auto` + 38 目标语言 + 28 补充源语言，代码去重，名称来自当前语言包 `language.<code>`，未知回退大写代码。
- [x] B2 目标语言下拉 = 38 种，无 `auto`，选中值来自配置，名称随语言切换。
- [x] B3 改变源语言立即调用 `quick_set_source_lang`，失败恢复旧值并 toast。
- [x] B4 改变目标语言立即调用 `quick_set_target_lang`，失败恢复旧值并 toast。
- [x] B5 源语言为 `auto` 或翻译中时交换按钮禁用；auto 的 title/aria 为“自动识别时无法交换语言，请先选择源语言”。
- [x] B6 交换：无译文时只交换源/目标语言并分别持久化、toast 新方向；有译文时同时把原文替换为译文并清空译文/耗时/错误/朗读，再交换语言，聚焦输入框。
- [x] B7 Pin 按钮 `aria-pressed` 反映状态；点击乐观切换并调用 `quick_pin`，失败回滚并 toast；成功以返回的 pinned 为准并 toast；呼出时恢复配置里的 pinned。
- [x] B8 历史按钮切换侧滑历史抽屉并同步 `aria-expanded`。
- [x] B9 关闭按钮调用 `quick_hide`，先停止朗读；`ok:false` 或 IPC 拒绝时 toast。
- [x] B10 顶栏空白区域按下左键可拖动窗口：使用 `screenX/screenY` 增量、rAF 合帧调用 `quick_drag_panel(dx,dy)`；按钮、下拉、输入、链接等交互元素不启动拖拽；mouseup、blur、按钮已释放或 shell 返回 `ok:false` 时结束；不在拖动时选中文本。

## C. 输入与翻译

- [x] C1 原文 textarea `maxLength=20000`，实际源文本状态保留；字符计数按 Unicode code point，与 Rust 一致；placeholder、aria、清空按钮、底部提示由语言包提供。
- [x] C2 `清空` 在翻译中禁用；点击停止朗读、中止进行中请求（不提示 stopped）、清空原文/译文/耗时/错误并聚焦输入框。
- [x] C3 点击“翻译”或 `Ctrl/Cmd+Enter` 启动；空/纯空白输入不调用后端，toast 并聚焦。
- [x] C4 输入经 trim 截断到 20000 code point 后传给 `quick_translate(requestId,text,targetLang,sourceLang)`；`sourceLang` 原样传 `auto` 或所选代码由后端检测。
- [x] C5 新请求替换上一轮：停止朗读，清空旧译文/错误/耗时，进入 loading，按钮变“停止”，源输入只读，源/目标选择器与清空禁用，交换禁用。
- [x] C6 流式 chunk 只接受当前 requestId 且处于 translating；增量拼接并流式渲染安全 Markdown，译文计数同步；流式期间自动跟随到底部（与旧实现一致），非流式时仅在滚动位置靠近底部时自动跟随。
- [x] C7 点击“停止”中止当前请求 `quick_abort_translate`，保留已生成部分并显示为终态，按钮恢复“翻译”，耗时重置 `—`，toast “已停止翻译”；之后迟到 chunk/done/error 全部忽略。
- [x] C8 `done` 只接受当前 requestId：结束 translating，耗时取 payload 合法毫秒四舍五入，否则用本地耗时为兜底；按钮恢复，聚焦输入框，刷新历史缓存。
- [x] C9 `error` 事件或 `quick_translate` 返回 `ok:false`/reject：保留已有部分、显示错误文案与 hint 和重试按钮，toast 错误并聚焦输入框；耗时重置；重试用当前输入重新发起新请求。
- [x] C10 单测覆盖跨请求隔离：旧请求的迟到 chunk/done/error、停止后的 done、重复 done 均不污染新状态或重复写历史；abort/done 不会错误地让新请求失效。
- [x] C11 翻译中再次触发翻译不重复调用（按钮为停止）；停止后可以重新翻译。
- [x] C12 翻译内容为空时的空态、loading 态、有内容 ready 态文案随语言切换。

## D. 译文操作

- [x] D1 复制按钮无译文禁用；点击用 `quick_copy(raw)`，成功 toast copied，失败 toast 后端错误或 copyFailed。
- [x] D2 朗读按钮无译文禁用；点击把 Markdown 转为纯文本用 `speechSynthesis` 朗读；选择中文/英文 voice，voice 列表为空时等待最多 900ms 的 voiceschanged。
- [x] D3 朗读中按钮显示停止朗读 label 与 `aria-pressed=true`，再次点击静默取消；无 voice 或真实失败 toast 对应文案，被取消的 utterance 不报错。
- [x] D4 新翻译、清空、交换、历史回填、隐藏、卸载时停止朗读；`onend`/`onerror` 只影响当前 utterance。
- [x] D5 耗时占位 `quick.elapsedNone`，合法正数按 `quick.elapsed` + `quick.elapsedSeconds` 格式化一位小数；0/无效显示占位。
- [x] D6 结果区 Markdown 链接、代码块、表格、列表、行内强调与转义按 markdown.ts 合同渲染，模型输出不可注入 HTML/脚本。
- [x] D7 结果区 loading 指示与空态标题/提示来自语言包。

## E. 历史

- [x] E1 打开历史时显示已有缓存并调用 `quick_history_list` 刷新；只接受 entries 数组，最多前 500 条；历史加载失败不打断翻译且不弹错误。
- [x] E2 历史行元信息：本地时间 `YYYY/MM/DD HH:MM`、实际源语言 → 目标语言本地化名称；空/auto 源语言不显示为 auto，未知显示大写代码。
- [x] E3 原文/译文摘要折叠空白为单行、超过 120 字符截断加省略号，空文本显示 `quick.history.emptyText`。
- [x] E4 搜索框输入即时按 source/target 大小写不敏感过滤；空态区分无历史与无匹配；底部摘要区分总数与过滤后数量。
- [x] E5 单条删除调用 `quick_history_delete(id)`，成功移除并 toast deleted，失败/拒绝 toast 错误。
- [x] E6 “清空历史”首次点击进入 4 秒确认态（文案 confirmClear），超时或关闭/重开抽屉恢复；再次点击才调用 `quick_history_clear`，成功清列表并 toast success，失败 toast 并保留列表。
- [x] E7 点击历史条目回填：原文用 normalizeInput(entry.source)，译文 entry.target，耗时 entry.elapsedMs，清错误，停止正在进行的流与朗读；目标语言设为 entry.targetLang 并持久化；源语言按合同回填 entry.sourceLang（若可作为源语言选中；auto 不设）。
- [x] E8 历史回填后关闭抽屉并聚焦输入框；可立即复制/朗读/继续追问式翻译。
- [x] E9 抽屉支持：Esc 先关；点击遮罩关；关闭按钮关；打开时聚焦搜索框，关闭时焦点回输入框；标题/搜索 placeholder/aria/清空/删除/空态/摘要文案全部随语言切换。
- [x] E10 完成翻译后刷新历史缓存；隐藏再显示不丢历史；翻译失败/停止不主动写历史（由 Rust 保证，前端不伪造）。

## F. 窗口、样式与可访问性

- [x] F1 窗口透明：`html`/`body` 实际计算背景透明；只有内部 shell 卡片绘制表面/边框/阴影；6–8px 透明内边距给阴影留空间。
- [x] F2 固定宽度 900；高度按内容变化并在 `[420, min(760, screen.availHeight-80)]` 内，节流约 120ms 调 `quick_resize(900,height)`，同高度不重复调用；内容超上限内部滚动且不显示滚动条（滚动条隐藏）。
- [x] F3 新界面为全新双栏工作台布局：顶栏语言与窗口控制、独立原文/译文卡片、底部动作；不是旧 CSS 或旧 DOM 复制；Rare UI 组件用于按钮/输入/开关/图标动作/Tabs 等适配场景，shadcn 用于精控控件，视觉统一。
- [x] F4 浅色与深色（`data-theme`）逐项可读，不出现白底盖透明窗、文字溢出/截断、重叠；150% DPI 截图正常。
- [x] F5 hover/active/focus-visible/disabled/loading 状态齐全；按钮有可访问名称；不靠颜色单独传达状态；`prefers-reduced-motion` 下不强制动画。
- [x] F6 中英文长文案不撑破顶栏/按钮/卡片；最小 640 宽仍为可用双栏或明确适配。
- [x] F7 仅使用本机字体与离线资源；无远程 CDN/字体/图片。

## G. 真实应用与切流

- [x] G1 `npm run typecheck:web` 通过；相关 Vitest（新组件/模型 + legacy `quicktranslate.test.cjs` 仍通过）。
- [x] G2 `npm run build:e2e` 后 `tests/r2/quicktranslate-e2e.mjs` 在真实 Tauri 应用中通过：初始真实 DOM、`quick_ready` 配置、locale 事件、真实翻译 streaming/stop/retry（mock OpenAI SSE）、语言持久化、Pin、历史列表/回填/删除/清空、复制/失败路径、drag/resize IPC、Esc/关闭隐藏、透明背景计算样式。
- [x] G3 视觉证据：已审阅 zh 浅色空态/有译文、zh 深色有译文/长文滚动、en 深色历史抽屉截图；当前环境为 150% DPI（900 CSS px 窗口截图为 1350×630 / 1350×1140）。错误态/流式/主题切换另由实机 DOM 断言与 CSS 状态检查覆盖。
- [x] G4 所有窗口冒烟：加入迁移清单后旧窗口（settings/picker/toolbar）仍加载，`node tests/r2/p0-smoke.mjs` 通过，新 quicktranslate 目标真实渲染为 React。
- [x] G5 清单 `scripts/r2-manifest.json` 仅加入 `quicktranslate`；回退只需移除它重建；旧 `web/` 未改。

## P1 验收记录（2026-12-19）

- `npm run typecheck:web` 通过。
- 新前端相关 Vitest（i18n/markdown、quick model/state、speech hook、QuickTranslateWindow）：6 files / 69 tests 全部通过。
- 旧 oracle `node --test web/quicktranslate.test.cjs`：21/21 通过，`web/` 未改动。
- `npm run build:e2e` + `node tests/r2/quicktranslate-e2e.mjs`：16/16 通过。覆盖真实 Tauri 新界面挂载、透明计算样式、真实在线流式（mock HTTP 服务）、loading→ready、复制成功、停止后迟到忽略、失败/重试恢复、源/目标语言真实持久化、`quick-locale` 保留译文、交换、Pin、历史搜索/回填/删除/二次确认清空、长历史回填触发 420→760 高度与内部滚动、清空后回落到 420、真实拖动改变 screenX/Y、Esc 仅关抽屉、关闭按钮隐藏与 `quick_open` 恢复、页面无 console.error/未捕获异常。
- 切流后 `node tests/r2/p0-smoke.mjs`：15/15 通过；settings/picker/toolbar 仍为旧实现且可用，quicktranslate 已是新 React 入口。
- 视觉截图保存在忽略目录 `.tmp-ui/r2-quick-*.png`：浅色空态/有译文、深色有译文/历史抽屉、深色长文自适应高度。未提交二进制截图。

### 与旧实现的差异说明

- 界面全新：双栏工作台（左原文、右译文纸面卡片）、历史改为右侧滑抽屉、原生语言下拉统一样式、Rare UI Button 与 shadcn Button 共用 Lexora token。
- 主题：旧页面用 `prefers-color-scheme`；新入口按系统媒体查询同步设置 `data-theme`，Rare UI 与 Lexora token 一起切换（本机系统偏深色时自动为深色）。
- 历史回填按 `docs/quick-translate.md` §6 回填实际 `sourceLang`（旧 JS 实际只回填 targetLang）；这是按契约补齐，不是删减功能。
- 隐藏窗口或 `quick-show` 时若后端已中止流，前端会清理 translating 状态，避免旧实现在热键隐藏后重新呼出卡在“停止”态。
- 已知限制：实际扬声器输出无法自动听验，朗读逻辑由单测（voice 选择、纯文本、静音取消、真实失败提示）与既有 `speechSynthesis` 路径覆盖；剪贴板实际内容由真实 `quick_copy` 成功 toast 与现有 Rust 命令保证，未读取系统剪贴板比对。
