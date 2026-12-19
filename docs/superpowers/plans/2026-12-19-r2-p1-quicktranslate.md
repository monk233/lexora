# R2 P1 quicktranslate Implementation Plan

> 对应规格：[R2 设计规格](../specs/2026-12-19-r2-react-redesign-design.md)；行为清单：[quicktranslate parity](../../r2/parity/quicktranslate.md)。

**Goal:** 用 React + Rare UI + shadcn/ui 全新重做 quicktranslate 双栏工作台（含侧滑历史、拖动、自适应高度、朗读、流式/停止/重试），行为对等并通过真实 Tauri 门禁后单独切流。

**Architecture:** 新入口 `frontend/quicktranslate.html` → `QuickTranslateWindow`。纯逻辑放 `src/lib/quick/model.ts`，真实 IPC 封装放 `src/lib/quick/api.ts`，状态/事件/窗口行为在 `src/hooks/useQuickTranslate.ts`，组件在 `src/components/quick/`。共享语言包/语言表/Markdown 从旧 `web/shared` 机械移植为 TS（`src/lib/i18n/`、`src/lib/markdown.ts`）。Rare UI 做主控件与视觉基线，shadcn 补 Select/图标按钮等精控组件。旧 `web/quicktranslate.*` 不动，作为 oracle。

**Tech Stack:** 现有 P0 前端（React 18 / TS / Vite / Tailwind / Rare UI 0.1.1 / shadcn 源码 / Vitest）+ 现有真实 Tauri/CDP 测试底座。

**Global Constraints:**

- 不改 Rust、settings schema、IPC 命令/事件名、窗口 label（`quicktranslate`）或 query。
- 界面文案全部走 `frontend/src/lib/i18n`，zh/en 即时切换；无硬编码可见文本。
- 不把旧 `web/quicktranslate.js` 的简化版当参考；以 master 旧实现 + docs/quick-translate.md + 旧测试为准。差异需在 parity 记录。
- 只跑相关测试，不自动跑全量；真实 Tauri 测试用 `npm run build:e2e` 的隔离 identifier 变体，不杀用户实例。
- 只有全部门禁通过才写入 `scripts/r2-manifest.json`；失败则旧窗口继续生效。

---

### Task 1: 共享 i18n 语言包、语言表与安全 Markdown

**Files:** `frontend/src/lib/i18n/messages.ts`、`languages.ts`、`index.tsx` + tests；`frontend/src/lib/markdown.ts` + test。

- [x] 从 `web/shared/messages.{zh,en}.js` 精确生成 TS 语言包（全量 key）与 38 语言表。
- [x] 实现 `Locale`、`normalizeLocale`、`translate`、`I18nProvider`、`useI18n`，effect 同步 `<html lang>`。
- [x] 机械移植 `renderMarkdown` / `markdownToPlain`，保留转义与安全 URL 过滤。
- [x] Vitest：key 集合一致、插值/回退/Provider、Markdown XSS 与基本块语法。

**Verify:** 相关 Vitest 全部通过。

### Task 2: 纯模型与真实 quickAPI

**Files:** `frontend/src/lib/quick/model.ts`、`model.test.ts`、`api.ts`。

**Interfaces:**

- `QuickConfig/QuickHistoryEntry/QuickReadyResult/QuickResult/QuickApi` 类型；
- 模型导出：`MAX_CHARS=20000`、`MAX_HISTORY=500`、`EXTRA_SOURCE_LANGS`、`buildSourceLanguages(t)`、`normalizeSourceLang`、`normalizeTargetLang`、`countChars`、`detectSourceLang`、`filterHistory`、`formatHistoryTime`、`formatElapsed`、`makeRequestId`、`normalizeInput`、`singleLine`、`historyMeta`、`shortHistorySummary`/空态 key 等；
- `quickAPI` 实现 `ready/open/hide/pin/setTargetLang/setSourceLang/translate/abortTranslate/historyList/historyDelete/historyClear/copy/openSettings/resize/dragPanel/onTranslateEvent/onShow/onLocale`；`invoke` 失败转 `{ok:false,error}`；`on*` 固定 `{target:{kind:"WebviewWindow",label:"quicktranslate"}}`，返回 dispose，处理 await 前的取消。
- 测试可注入 `QuickApi`，不依赖真实 `window.__TAURI__`。

**Verify:** 模型 Vitest 覆盖：语言列表/归一化、码点计数与输入截断、历史过滤与畸形数据、耗时/时间格式、单行摘要（中英文标签）、请求 ID 唯一前缀。

### Task 3: 事件安全的状态机、历史、朗读、拖动与自适应高度

**Files:** `frontend/src/hooks/useQuickTranslate.ts`（或 `useQuickSession.ts` + 独立模块）、`useQuickSpeech.ts`、`useQuickDrag.ts`、`useQuickAutoHeight.ts` 及相关测试。

- [x] reducer/状态：`config/source/raw/translating/requestId/elapsedMs/error/status`；所有异步结果带 requestId/世代守卫。
- [x] 订阅 `translate-event`/`quick-show`/`quick-locale` → `quick_ready`；事件回调用 refs 保持最新状态，effect 依赖稳定。
- [x] start/stop/done/error/retry 行为与清单 C1–C12 一致；停止与隐藏中止后迟到事件不污染；`quick-show` 清理被后端中止的 translating。
- [x] 语言变更乐观更新 + 失败回滚；Pin 乐观 + 回滚；swap 行为含译文交换/禁用逻辑。
- [x] 历史加载/搜索/删除/清空 4s 武装/回填/关闭/焦点；错误 toast。
- [x] Speech：纯文本（markdownToPlain）、voice 选择/超时、静默取消、toast；所有停止触发点。
- [x] 拖拽：topbar 非交互区域左键 mousedown，rAF 增量调用 dragPanel，mouseup/blur/buttons 0/ok:false 结束并清理监听。
- [x] 自适应高度：测量新布局 chrome + 内容自然高度，clamp `[420, min(760, screen.availHeight-80)]`，120ms 节流，同高度跳过，调用 `resize(900,height)`；窗口 resize/字体/语言/内容变化重新计算。

**Verify:** 单元测试注入 fake API 覆盖 stream 竞态与 stop/abort 后迟到事件；hooks 测试可用 jsdom fake timers。

### Task 4: 全新双栏工作台 UI 与样式

**Files:** `frontend/quicktranslate.html`、`frontend/src/entries/quicktranslate.tsx`、`frontend/src/windows/QuickTranslateWindow.tsx`、`frontend/src/components/quick/*`、`frontend/src/styles/quicktranslate.css`，必要时新增 `frontend/src/components/ui/select.tsx` 等 shadcn 包装。

**Visual direction:** 暖纸/深墨/朱砂延续 P0 token；固定 900 宽透明窗，外层透明留白 + 内部 shell；顶栏语言切换与 Pin/历史/关闭分组，原文与译文为两块独立纸面卡片（新布局结构，不复用旧 ID/DOM）；原文卡片底部提示 + 翻译/停止主按钮；译文卡片空/加载/内容/错误态；底部耗时与复制/朗读图标动作；历史为右侧滑出抽屉 + 遮罩层，底部 4s 确认清空。

- [x] HTML 只保留 title/favicon/root/entry script；不引用旧 CSS/JS/语言包。
- [x] `document.documentElement.dataset.window = "quicktranslate"`，透明 base 不绘制 document 背景；内部卡片绘制全部表面。
- [x] Rare `Button`/`Badge`/`InputArea`（若 API 合适）等真实使用；shadcn Select/自定义图标按钮等精控；统一 token、hover/focus/disabled。
- [x] 滚动条隐藏、自动跟随、响应式 640 宽可用、中英长文案不溢出。
- [x] 所有可交互元素有 data-testid 或 accessible name 便于 E2E（如 `quick-source`、`quick-target-lang`、`quick-translate`、`quick-result`、`quick-history-drawer` 等）。

**Verify:** `npm run typecheck:web`、`npm run build:web`（先暂不写清单）；真实 Tauri 或 preview 截图审阅后调整。

### Task 5: 真实 Tauri 回归与切流

**Files:** `tests/r2/quicktranslate-e2e.mjs`（扩展 `tests/r2/lib/cdp.mjs`/`p0-smoke.mjs` 可复用部分，不重复造轮子）、行为清单勾选、`scripts/r2-manifest.json`。

- [x] E2E 启动隔离 identifier 变体 + 临时数据目录 + mock OpenAI SSE；等 quicktranslate 目标真实挂载。
- [x] 断言初始配置/语言/透明背景计算样式；用真实事件/输入（React 原生值 setter + input/mouse 事件）触发翻译，记录请求与流式 DOM/计数/耗时/停止/重试/错误；检查 mock 服务收到请求。
- [x] 真实语言切换（可通过真实 IPC 更新 settings 触发 `quick-locale` 或评估事件）→ 全量可见文案变英文、HTML lang/title、选项名称更新，译文不丢。
- [x] 真实源/目标持久化：`quick_set_*` 后 `get_state` 读取 settings.quick；切换语言/Pin 用真实命令；history list/delete/clear/backfill；copy 真实剪贴板（可选）。
- [x] 真实 drag：模拟 topbar mousedown/mousemove/up 后检查窗口 screenX/Y 变化且 API 被调用；真实 resize：输入长文本后检查窗口实际高度/ clamped 值变高且 ≤760，内部滚动出现；验证 history overlay Esc/backdrop/close。
- [x] 多状态截图（zh/en 浅/深、空/流式/完成/错误/历史）；真实截图目视检查并修正样式问题。
- [x] 写入 `scripts/r2-manifest.json = ["quicktranslate"]`，重建后运行 `tests/r2/quicktranslate-e2e.mjs` + `node tests/r2/p0-smoke.mjs`（确认旧窗口仍在、新窗口为 React）。
- [x] 运行相关旧测试 `node --test web/quicktranslate.test.cjs`、新 Vitest、typecheck；不跑无关/全量测试。
- [x] parity 勾选并记录证据/差异；更新 ROADMAP 可选说明；提交并推送。

**切流条件：** 任一功能/竞态/透明/滚动/拖动/真实持久化失败则修复后重跑；不通过不写入清单。

## P1 完成记录（2026-12-19）

- 共享层：`frontend/src/lib/i18n/{messages,languages,index}.*`、`frontend/src/lib/markdown.ts`，全量 839 key 双语包与 38 语言表；安全 Markdown 机械移植。
- quick 模型/IPC/状态：`frontend/src/lib/quick/{model,state,api,model.test,state.test}.ts`、`frontend/src/lib/tauri.ts`、`frontend/src/lib/theme.ts`。
- hooks：`useQuickTranslate`（事件订阅、请求守卫、历史、语言/Pin、toast、键盘）、`useQuickSpeech`、`useQuickDrag`。
- UI：`frontend/quicktranslate.html`、`src/entries/quicktranslate.tsx`、`src/windows/QuickTranslateWindow.tsx`、`src/components/quick/*`、`src/styles/quicktranslate.css`。语言选择器采用原生 select + 统一样式以保留 67 项键盘搜索与 Windows 可用性；Rare UI Button 与 shadcn Button 同时实际使用。
- 测试：新前端相关 6 files / 69 tests 通过；旧 `web/quicktranslate.test.cjs` 21/21 通过；`npm run typecheck:web` 通过。
- 真实门禁：`tests/r2/quicktranslate-e2e.mjs` 16/16 通过（真实 Tauri/IPC/mock OpenAI SSE，覆盖透明、流式、停止、错误重试、locale、交换、Pin、历史、自适应高度、拖动、隐藏/显示、真实复制成功提示与无页面错误）。`tests/r2/p0-smoke.mjs` 适配为新旧入口快照兼容后 15/15 通过。
- 实机截图审阅：浅色空态、浅色完成态、深色完成态、深色历史抽屉、深色长文 760 高度滚动。截图位于忽略目录 `.tmp-ui/`，不提交二进制。
- 切流：`scripts/r2-manifest.json` 仅含 `quicktranslate`；旧 `web/` 源码未改。回退只需移除该入口并重新构建。
- 未自动化的剩余人工项：真实扬声器听验（由单测覆盖 speechSynthesis 状态/voice/失败逻辑）；最小 640 宽仅由 CSS 窄屏规则与代码审查覆盖（Rust 当前固定渲染 900 宽度）。
