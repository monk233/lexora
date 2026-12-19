# longshot + longshot-bar 行为清单（R2 P6）

基准：`web/longshot.html|js|css`、`web/longshot-bar.html|js|css`、`web/shared/tauri-api.js` 的 `window.longshotAPI`、`src-tauri/src/longshot.rs`、`docs/contracts.md` §11.6 与 §11.14–§11.14.4（§11.14.4 为最新权威）、`tests/e2e-longshot.ps1`。

验证方式：`U` = Vitest 单测/组件测试 + 类型检查（worker 内已执行）；`E` = `tests/r2/longshot-e2e.mjs` 真实调试应用 + 真实 Tauri IPC + CDP（脚本已落盘，**等待主代理执行并回填**）；`V` = 真实截图审阅（`.tmp-ui/r2-longshot-*.png`，**等待主代理执行后补**）。

> 实现时以旧代码/契约为准的两个事实：
> 1. `web/shared/tauri-api.js` 与 `src-tauri/src/main.rs` **没有 `longshot_ready`**。真实命令是 `longshot_state`（取尺寸/帧数/方向/autoscroll/revision/done）、`longshot_preview`（取 dataUrl + 尺寸/帧数）、`longshot_preview_ready`；全部按原名/原参数封装在 `frontend/src/lib/longshot/api.ts`。
> 2. 契约 §11.14.4 与旧 `tests/e2e-longshot.ps1` 要求预览窗**只有图片**（无按钮、状态胶囊、错误条、提示；`.longshot-meta/.longshot-error/.longshot-toast/.longshot-card` 数量为 0，选区蓝框 `#4f46e5`/2px）。因此新设计把「状态与操作分区」落在**两个窗口之间**：`longshot` = 主内容（成像、双层缓冲、纯预览），`longshot-bar` = 方向/自动滚动/进度/错误 toast/取消/完成。预览窗只在首帧前保留旧的深色占位胶囊 `正在拼接…`（新设计 token 重绘），首帧后移除。未删任何旧功能。

## 1. 入口、初始语言/主题与 IPC

- [x] L1 `longshot.html?lang=`：React 入口；`<html data-window="longshot">`；`html/body/#root` 计算背景透明；标题 `t("longshot.previewTitle")`；`?lang=` 优先，其次 `<html lang>`、`navigator.language`，最后 `zh`。`U`（真实 `E` 待跑）
- [x] L2 `longshot-bar.html?lang=`：React 入口；`<html data-window="longshot-bar">`；同样透明与语言规则；标题 `t("longshot.windowTitle")`。`U`（真实 `E` 待跑）
- [x] L3 主题：`initSystemTheme()` 把 `prefers-color-scheme` 映射为 `data-theme`；额外支持可选的 `?theme=light|dark` 强制覆盖（旧 Rust 只追加 `lang`，不传时行为与旧一致）。`U`
- [x] L4 `lib/longshot/api.ts` 按旧 `window.longshotAPI` 封装：`longshot_start{index,rect}`、`longshot_state{}`、`longshot_preview{}`、`longshot_preview_ready{}`、`longshot_autoscroll{enabled}`、`longshot_direction{direction}`、`longshot_finish{}`、`longshot_cancel{}`；参数强转与旧一致（`index: Number(index)||0`、`rect||{}`、`direction: String(direction ?? "vertical")`、`autoscroll` 仅 `=== true` 为真）。`U`
- [x] L5 事件固定目标 label：`subscribeWindowEvent(event, label)`；label 由 `window.__TAURI__.window.getCurrentWindow().label` → URL pathname → 调用方固定值（`longshot` / `longshot-bar`）解析，只接受这两个值。`longshot-progress`、`longshot-started`、`longshot-cancelled` 均带 `{kind:"WebviewWindow", label}` target，不使用默认 Any 目标。`U`
- [x] L6 所有命令经 `invokeSafe`；Tauri 缺失/命令 reject 统一变 `{ok:false,error}`，页面不抛未捕获异常；缺失可选方法时按旧 `apiCall` 的「长截图服务不可用」语义降级。`U`

## 2. `longshot` 预览窗（`hooks/useLongshotPreview` + `lib/longshot/preview-controller.ts`）

- [x] P1 启动：先订阅 `longshot-progress` / `longshot-cancelled`，再 `longshot_state` → `state.ready=true` → 立即 `longshot_preview` → 启动 1s `longshot_state` 兜底轮询；订阅/读取失败不拆页面。`U`（真实 `E` 待跑）
- [x] P2 双缓冲：两个 `<img>`（`#longshot-image`、`#longshot-image-buffer`）叠放；新 data URL 先写入背面层（opacity 0、已布局 decode），`onload`/`decode()` 成功且 token 仍为最新后才加 `.is-front`；旧前层同一提交去掉 `.is-front`；无淡入/过渡；较旧的迟到大图被 render token 丢弃。首帧落在 buffer 层，与旧 `frontLayer=0 → backIndex=1` 顺序一致。`U`（真实 `E` 待跑）
- [x] P3 进度节流：`longshot-progress` 在 `width/height/frames` 变化、`revision` 未渲染、或浏览器预览模式（无 `__TAURI__.core`）时调用 `longshot_preview`；节流 80ms（旧 `PREVIEW_THROTTLE=80`，契约 ≤100ms）；在途请求只保留一个 queued 后续；payload 缺失/`revision` 不大于 `renderedRevision` 且无字段变化时不重复拉图。`U`
- [x] P4 状态兜底：每 1000ms 调 `longshot_state`；`revisionAdvanced`、无图且变化、或 `state.revision > renderedRevision` 时刷新；`!imageSrcLength` 立即补拉 preview；非终止态持续重排下一轮。`U`
- [x] P5 `longshot_preview_ready`：首帧 decode 并切换为前层后**只调一次**；无该方法时不报错，保持 `previewShown=false`；调用失败被吞掉（shell 3s 兜底）。`U`
- [x] P6 终止保护：`longshot-cancelled` → `cancelled=true`，清 80ms/1s 定时器，后续 progress、在途 preview 结果、late decode 全部忽略；`done`（尺寸/像素上限 `limit_reached`）同样为终止锁，不再轮询/拉图；重复取消幂等。`U`
- [x] P7 首帧占位：`#longshot-empty`（深墨半透明胶囊 + 暖纸文字 + 脉冲点，`role=status`）在无帧时显示 `t("longshot.stitching")`；首帧生效即移除；html/body/root/frame/img 背景均透明，不出现白底/白闪。`U`（真实 `E/V` 待跑）
- [x] P8 预览外观：`#longshot-frame` 贴满窗口、`border: 2px solid #4f46e5`（契约选区同色同粗，明确保留常量，不替换为朱砂）、圆角 12px、`overflow:hidden`、float shadow；`.longshot-image{position:absolute;inset:0;width:100%;height:100%;object-fit:fill}` 随 shell resize 等比填满；页面自身不调用 resize、不做滚动。`U`（真实 `E/V` 待跑）
- [x] P9 纯图片页：无 `button`、无 toolbar、无 `.longshot-meta/.longshot-error/.longshot-toast/.longshot-card`、无错误文案/状态文本；`longshot_state`/`longshot_preview` 失败时静默重试或等待（与旧一致）。`U`（真实 `E` 待跑）
- [x] P10 旧调试/回归钩子兼容：`window.__longshotState`（direction/width/height/frames/stalled/done/cancelled/ready/revision/renderedRevision/renders/frontLayer/lastRenderMs/stateCalls/previewCalls/progressEvents/imageSrcLength/previewShown 同旧字段）与 `window.__longshotRefresh()`（state→preview）。`U`

## 3. `longshot-bar` 控制条（`hooks/useLongshotBar.ts` + `windows/LongshotBarWindow.tsx`）

- [x] B1 启动：订阅 `longshot-progress`（固定 `longshot-bar` label）→ `longshot_state`；读取完成前所有按钮 `disabled`；成功后按返回填充方向/宽高/帧数/autoscroll；读取失败显示 `error`（优先 `result.error`，否则 `t("longshot.status.readFailed")`）+ `hint`（`：` 分隔），`data-tone="error"`、`role="alert"`；下一次 progress 或任一动作重绘实时读数。`U`（真实 `E` 待跑）
- [x] B2 方向 segmented：默认 `vertical`；两按钮 `[data-direction=vertical|horizontal]`、`id=ls-directions`、`is-active`、`aria-pressed`、`title=t("longshot.verticalHint"/"horizontalHint")`；点击未激活项乐观切换并 `busy` 锁全部按钮，`longshot_direction(next)` 成功后由 progress 事件确认；失败（`{ok:false}` 或 reject）回滚到另一侧，并 flash `t("longshot.toast.directionFailed")`（或 `error：hint`）；点击已激活项不调命令；`busy`/`done` 时忽略。`U`（真实 `E` 待跑）
- [x] B3 自动滚动 toggle：`#ls-autoscroll`（`aria-pressed`、`.is-active`、`title` 在 `autoscrollHint`/`stopAutoscrollHint` 间切换、`#ls-autoscroll-label` 文案在 `autoscroll`/`stopAutoscroll` 间切换）；乐观 `longshot_autoscroll{enabled:next}`，成功采用 `result.autoscroll === true`（无该字段视为 false，与旧一致）；progress 的 `autoscroll` 字段同步高亮；失败/reject/服务缺失回滚并 flash 对应错误；状态行 `statusAuto` 与 `status` 切换。`U`（真实 `E` 待跑）
- [x] B4 实时读数：`#ls-status` 文本严格为 `t("longshot.status",{frame:frames||1,width,height})`，autoscroll 开启时 `t("longshot.statusAuto", …)`；宽/高/帧数只被正数覆盖，0/null/缺省不抹掉已知值；`font-variant-numeric: tabular-nums lining-nums; font-feature-settings:"tnum" 1,"lnum" 1` 等宽数字；中文读数保持单行，较长英文自动滚动读数/错误可在 32px 槽内换到第二行（`-webkit-line-clamp: 2`），超长再省略，任何状态 `title` 均保留全文。`U`（真实 `E` 待跑）
- [x] B5 错误 toast：失败文案 `error || fallback` + 可选 `hint`（`t("common.detailSeparator")`）；在状态槽内以 `data-tone="error"` + 警示图标 + `role="alert"` 显示 2.6s（`LONGSHOT_TOAST_MS=2600`），期间 progress 只更新状态不覆盖错误；2.6s 后自动恢复实时读数（若已 done 则显示 done 文案）。`U`（真实 `E` 待跑）
- [x] B6 完成：`#ls-finish` → `longshot_finish`；pending 时 `busy` 禁用全部；成功 `done=true`、状态 `t("longshot.status.done")`（`已完成，正在钉在桌面…`）、所有按钮永久禁用（command 被 guard 拒绝）；之后的迟到 progress 仍更新调试快照但不覆盖 done 文案；`{ok:false}`/reject 解除 busy、可重试，并 flash `finishFailed` 或 `error：hint`。`U`（真实 `E` 待跑）
- [x] B7 取消：`#ls-cancel` → `longshot_cancel`；成功 `done=true` + `t("longshot.status.cancelled")`（`已取消长截图`）+ 全部禁用；失败解除 busy、可重试并 flash `cancelFailed`（含 error+hint/reject 详情）；不自行关闭窗口（由 Rust 销毁）。`U`（真实 `E` 待跑）
- [x] B8 旧调试钩子兼容：`window.__longshotBarState`（direction/frames/width/height/busy/ready/done/progressEvents/directionCalls/finishCalls/cancelCalls/autoscroll/autoscrollCalls/lastError 同旧字段）。`U`
- [x] B9 i18n：所有可见文案、`aria-label`、`title` 均走 `t(key)`；只使用现有 `longshot.*` / `common.cancel` / `common.detailSeparator` / `common.unknownError` key（未改共享语言包、未新增 key）；中英文由 `I18nProvider` 驱动并同步 `<html lang>`。`U`

## 4. 新视觉与交互状态

- [x] V1 控制条是单个暖纸胶囊（`background: var(--lx-bg)`，20px 圆角、暖色描边、双层 float shadow）；方向 segmented 为深墨文字 + 纸白选中态 + 朱砂强调（省去旧版可见的「选择方向」小标题，为英文长文案腾出宽度；可访问名由 `.ls-dir[aria-label=t("longshot.direction")]` 与 `#ls-directions[aria-label=t("longshot.direction.aria")]` 承担）；自动滚动开启为朱砂浅染高亮；完成用 Rare UI `Button hierarchy="primary"`（朱砂实底、纸白文字），取消用 Rare UI `Button hierarchy="tertiary-gray"` 叠加 danger 文字/hover；全部 32px 高、单行控件布局、与 660×56 固定窗口匹配（inset 4px → 652×48 胶囊）。`U`（真实 `V` 待跑）
- [x] V2 交互态：`hover`、`active`、`:focus-visible`（2px ring）、`:disabled`（opacity 0.42/0.45 + not-allowed）；`busy` 时胶囊底部 1px 朱砂流光（reduced-motion 下关闭）；`prefers-reduced-motion` 关闭全部过渡/动画。`U`
- [x] V3 深色：颜色全部走 `--lx-*` / Rare 语义变量 + `[data-theme="dark"] .ls-bar` 阴影/描边覆盖；无硬编码浅色文字（仅预览占位胶囊在深浅主题下都用深墨底 + 暖纸字，因为其位于任意用户的截图内容之上）。`U`（深色真实 `V` 待跑）
- [x] V4 单行不溢出：`ls-bar` 固定高度 `overflow:hidden`，方向组/自动滚动/操作按钮 `flex:0 0 auto`，状态槽 `flex:1 1 auto;min-width:0;text-overflow:ellipsis`；选中态/禁用态不改变布局（无 border 宽度跳变）。`U`（真实 100%/150% `E/V` 待跑）
- [x] V5 不抢焦点/不新增窗口行为：页面不调用 focus/setPosition/setSize/drag/close；窗口位置、置顶、skip_taskbar、NOACTIVATE、click-through 全由 Rust 既有 `longshot.rs` 持有，未改。`U`（真实 `E` 待跑）

## 5. 与旧/规格的差异审查

- **功能删减：无。** 方向切换、自动滚动、进度、取消、完成、预览双缓冲、首帧 ready、迟到事件锁、错误 toast、i18n、调试钩子全部保留。
- **视觉重排（规格允许，无需逐项确认）**：控制条由旧白卡/靛蓝强调/红绿按钮改为暖纸胶囊/朱砂强调/深墨文字；错误 toast 改为状态槽内联显示 + 警示图标；预览框由 2px 圆角改为 12px 圆角（蓝框颜色/粗细不变）。
- **规格 §5 表格中 `longshot` 行的「状态与操作分区」**：按契约 §11.14.4 解释为两个窗口的职责分区（预览纯图像、控制条承载状态/操作），未在预览窗新增状态 DOM；否则会违反最新契约与旧 `tests/e2e-longshot.ps1` 的 `PREVIEW_NO_PROMPTS`。**这是对规格初步方向的收敛，不改变旧行为。**
- **`longshot_ready(id)`（任务描述提及）不存在**于 `web/shared/tauri-api.js` 或 Rust；已实现真实 `longshot_state`/`longshot_preview` 等价能力，不虚构命令。
- **唯一行为上的小改进**：旧控制条在 `finish`/`cancel` 失败分支里 `busy=false` 后要等 2.6s 定时器才调用 `updateUi()` 重新启用按钮；新实现随 React 状态立即重新启用，错误 toast 仍保持 2.6s。功能等价且更合理。
- **预览窗仍不显示错误/状态**（旧即如此）；若 `longshot_state` 持续失败，预览保持占位胶囊并继续 1s/80ms 重试，无新增可见文案。

## 6. 验证记录

### 已执行（本 worker，2026-12-19）

- **Vitest 单测/组件测试：5 文件 51/51 通过**（`npx vitest run --config frontend/vitest.config.mts src/lib/longshot src/windows/LongshotBarWindow.test.tsx src/windows/LongshotWindow.test.tsx`）：
  - `frontend/src/lib/longshot/model.test.ts`（13）：`positiveNumber` 取整/非正/非数、方向归一/取反、`applyLongshotState` 不抹除已知值/忽略失败结果、`?lang`/`?theme`/初始语言回退、失败文案/异常文案、状态参数、双层轮换。
  - `frontend/src/lib/longshot/preview-controller.test.ts`（11）：启动 state+preview、state 失败仍拉图、缺失 API 降级、80ms 合并节流、1s 兜底轮询与 revision 追赶、首帧失败后兜底恢复、在途只排队一次、取消锁（迟到事件/定时器/在途 preview 丢弃）、`done` 终止、停止订阅/dispose 迟到 state、浏览器预览模式差异。
  - `frontend/src/lib/longshot/api.test.ts`（6）：12 条命令名/参数/强转逐项断言、reject → `{ok:false,error}`、无 Tauri 降级、事件固定 `WebviewWindow` target label、label 解析顺序（实时 label→URL→固定值）、退订。
  - `frontend/src/windows/LongshotBarWindow.test.tsx`（13）：zh/en 首屏与 title/aria、ready 前禁用、方向乐观切换+busy 锁+progress 同步+失败回滚/2.6s toast 恢复、自动滚动开关/回退/缺字段/缺失方法、完成成功/失败/重试与 done 终态、取消成功/失败、boot 读取失败与 progress 恢复、状态文案 error+hint、等宽数字样式钩子、`window.__longshotBarState`。
  - `frontend/src/windows/LongshotWindow.test.tsx`（8）：启动真实调用顺序、背面层 decode→promote、只调一次 `previewReady`、第二次 revision 双层交换、`__longshotRefresh`、取消锁、`done` 终止、state 失败仍成像且无错误 DOM、英文占位、空 dataUrl 忽略、无按钮/无提示 DOM。
- **类型检查**：`npx tsc --noEmit -p frontend/tsconfig.json` 中所有 `longshot|Longshot` 文件 **0 error**；全项目当时仍有其他并行 worker 文件错误（`PickerWindow.test.tsx`、`picker/controller.test.ts`、`settings-core.test.ts`、`capture/model.test.ts` 等），主代理需在并行合并后复跑全量 typecheck。
- **E2E 脚本**：`tests/r2/longshot-e2e.mjs` 已落盘并通过 `node --check`。覆盖：真实 `start_capture → longshot_start(index,rect)`；两目标 URL `?lang=zh`；透明计算样式；控制条 660×56 窗口/胶囊圆角阴影/无溢出/五个控件同排；预览真实 JPEG decode + 蓝框 `rgb(79,70,229)`/2px + 无按钮/无提示/空 body 文字；控制条初始状态与等宽数字、真实 `longshot_state` 对齐；点击横向/竖向 → 真实 `longshot_direction` → 真实 `longshot-progress` revision → 预览换层重渲染；真实 `longshot_autoscroll` 开/关 → aria/label/title/状态行/state 对齐；真实 `longshot_finish` → pin 目标出现 + 双 longshot 目标销毁 + 会话结束；第二次进入点击取消 → 双目标销毁 + capture overlay 目标仍在 + 会话结束；页面无异常/console.error。另存截图 `r2-longshot-bar-initial/horizontal.png`、`r2-longshot-preview-initial/horizontal.png` 到 `.tmp-ui/`（忽略目录）。
- **未执行（按任务约束）**：未运行 `npm run build:web` / `npm run build:e2e`、未启动真实应用或执行 E2E、未改 `scripts/r2-manifest.json`（由主代理统一切换与构建）。

### 真实应用门禁（待主代理执行并回填）

- [ ] 把 `longshot`、`longshot-bar` 加入 `scripts/r2-manifest.json` 后 `npm run build:web` 成功，Vite 生成两个 HTML 入口与共享资源。
- [ ] `npm run build:e2e` + `node tests/r2/longshot-e2e.mjs` 全部 PASS，记录实际 `INFO bar=... preview=... dpr=...`。
- [ ] 真实截图审阅：浅色/深色、100%/150% DPI 下控制条单行不截断、无白底/漏样式、focus-visible 可见；预览蓝框 2px/圆角与图像填满无白边。保存 `.tmp-ui/r2-longshot-*.png`（或主代理新命名）并勾选。
- [ ] 真实多帧增长链路：手动滚动 / 自动滚轮使 `frames` 从 1 增长、预览逐帧换层且无闪烁；自动滚动需真实光标位于选区内（契约 §11.14.4），可复用旧 `tests/e2e-longshot.ps1` 的 Win32 流程，或人工补证。
- [ ] 真实点击完成后的 pin 整图展示（pin 窗口门禁）；真实 Esc 取消（Rust 全局轮询 `VK_ESCAPE`，旧 `e2e-longshot.ps1` 的 `ESC_CANCEL_WORKED`）。
- [ ] 拼装构建后与未迁移/已迁移窗口共存冒烟（`p0-smoke` / 主代理的共存检查）。

### 已知缺口与限制

- `tests/r2/longshot-e2e.mjs` 不驱动真实桌面滚动：多帧增长未在 Node E2E 内断言，改用真实 `longshot_direction` 触发 revision 进度事件证明「progress→预览刷新」；增长与去重由 Rust 既有实现与 `tests/e2e-longshot.ps1` / 人工门禁覆盖。
- 预览 `longshot_preview_ready` 的「隐藏窗口首帧后显示」依赖真实窗口可见性；单测证明只调用一次、首帧 decode 后调用；真实隐藏→显示由 E2E/旧脚本验证。
- 100%/150% DPI、深色真实截图、真实桌面透明合成效果尚未人工看片（本 worker 未启动真实应用）；单测只验证 DOM/行为，不替代真实视觉门禁。
- E2E 直接调用 `longshot_start`（与 `capture_pin` 同思路）绕过真实鼠标拖选与 capture 工具条点击；真实拖选到长截图的完整旧链路仍由 `tests/e2e-longshot.ps1` 或主代理冒烟覆盖。
- 共享 i18n 语言包/`tauri.ts`/`scripts/r2-manifest.json`/`package.json`/Rust/`web/` 均未改；新入口切流由主代理完成。
