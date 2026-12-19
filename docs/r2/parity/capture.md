# capture 行为清单（R2 P5）

基准：`web/capture.html`、`web/capture.css`、`web/capture.js`（当前 4417 行 oracle）、`web/shared/tauri-api.js` 的 `window.captureAPI` / `window.longshotAPI`、`frontend/src/lib/annotation-editor.js`（`web/capture-annotate.js` 的机械 ESM 移植）、`docs/contracts.md` §10 / §11（含 §11.14 当前长截图契约）。

验证方式：

- `U` = `frontend/src/lib/capture/model.test.ts`、`color.test.ts` 与 `frontend/src/hooks/useCaptureSession.test.tsx`（jsdom + fake `CaptureApi` + 真实 `CaptureAnnotate` 引擎状态机；**不是**真实 Tauri 证据）。
- `T` = 独立 tsconfig 仅包含 capture 源码与测试的 `tsc --noEmit`；以及全项目 `tsc` 的 capture 相关错误过滤。
- `E` = `tests/r2/capture-e2e.mjs`（真实 Tauri/CDP 脚本，已写入并 `node --check`，**尚未执行**：任务禁止本 worker 构建/启动真实应用；待主代理加 manifest、重建 debug exe 后运行）。
- `V` = 真实截图审阅（待 `E` 运行后由主代理补充）。
- 实现状态：`[x]` = 代码已实现且有单测/脚本覆盖；`[ ]` = 真实窗口门禁或主代理后续步骤，尚未验证。

## 1. 入口、挂载与事件

- [x] 入口 `frontend/capture.html`（保持文件名与 `?monitor=&lang=`）→ `src/entries/capture.tsx` → `CaptureWindow`；`document.documentElement.dataset.window = "capture"`；`initSystemTheme()`；只加载 Rare layer、globals、`capture.css`。`U`（jsdom 挂载）`T`
- [x] 初始语言取 URL `?lang=`，否则文档/本机语言；启动后 `get_state.app.locale` 回写 `I18nProvider`；所有文案随 locale 重渲染。`U`（默认 zh；英文由共享 i18n key 提供）`T`
- [x] URL `monitor` 只用于本页身份（`capture-${monitor}`）；**不**用事件 payload 覆盖自己的 index；所有事件订阅固定到当前 label（`subscribeWindowEvent(event, "capture-${monitor}", …)`）。`U`（fake API 回调）`T`
- [x] `capture_monitor_info(index)` 轮询：120ms 间隔、75 次尝试、每次独立 generation 守卫；成功后 `dataUrl` 赋给常驻 `<img>`，等 `<img>` 解码后进入 ready 流程；图片失败/超时/服务不可用走错误条（无全屏 loading）。`U`（失败重试、超时由真实 9s 预算测试覆盖）`T`
- [x] `<img>` 加载后：记录物理 `width/height`、显示器 `x/y` 原点、`preset`；重置为选择阶段无选区；`loadLayout`；显示选择提示；`afterPaint`（双 rAF + 300ms 定时兜底）后调用 `capture_ready(index)`（失败重试 3 次×150ms，最终仍标记已上报）。`U` `T`
- [x] 页面首次加载主动拉取一次（不依赖 `capture-armed` 是否早于页面启动）；重复 `capture-armed` 重置整场会话。`U`
- [x] 每次 armed/初始 `beginCapture`：generation 递增、取消轮询与 hover/loupe/hint/toast/broadcast 定时器、清空 shot/选区/owner/layout/hover/拖拽/busy/preset/长截图/错误/颜色面板/标注/工具/undo history、`closed=false`、默认工具条序、重新 `get_state`（compact、captureSkills、customSkills、defaultTargetLang、locale）、重新轮询 monitor。`U`（armed 重入、generation/armedCount/readyCount 递增、标注重置）`E` 待跑
- [x] `capture_layout` 加载 monitors + bounds；失败保留单显示器 fallback；迟到响应按 generation 丢弃。`U`（真实 API 响应由 fake 提供）`T`
- [x] 错误条：本地化 key（`capture.loadFailed` / `capture.loadFailedDetail` / `capture.waitTimeout` / `capture.serviceUnavailable`）+ 后端 detail；重试按钮重新 `beginCapture`，关闭按钮 `cancelCapture`。`U` `T`
- [x] `window.__captureState` / `window.__captureEditor` 诊断全局（旧页面同样暴露；`capture-e2e.mjs` 使用）。`U` `E` 脚本
- [ ] 真实应用：React capture 入口已进 `scripts/r2-manifest.json`、重建 debug exe、`capture_ready` 后窗口真实可见且无白闪。待主代理。

## 2. 截图显示、选区、吸附与放大镜

- [x] 冻结截图铺满视口（`position:fixed; inset:0; width/height:100%; object-fit:fill`）；透明 `html/body/#root/.capture-root`；**没有**全屏 loading。`T`（CSS 声明）+ `U`（挂载/隐藏状态，jsdom 无真实布局与像素）；真实计算样式/像素透明待 `E` 脚本与 `V`
- [x] 四片遮罩 `#mask-top/left/right/bottom` 镂空选区；选择阶段有 hover 时镂空并显示 hover 高亮；拖拽预览/确认选区/跨屏本地片段均按全局物理选区的本屏 CSS 交集绘制。`U`（`maskPiecesFor` / 窗口 DOM）`T`
- [x] 选择阶段 mousedown 拖动创建选区：起点/终点转全局物理坐标，指针移出本屏/窗口仍按物理坐标归一化；`<4 CSS px` 视为单击；小于 `8×8` 物理像素的拖动被丢弃并回选择阶段。`U`（4px/8px 边界由模型与集成测试覆盖）`E` 脚本
- [x] 单击（未移动）：`capture_hover_at` 查询吸附窗口（整窗矩形可跨屏）；若返回无效/无窗口则回退当前显示器整屏；迟到响应按 generation/sequence/phase/drag 丢弃。`U`（无 hover 回退整屏；有 hover 的 API 分支由几何/逻辑代码覆盖，真实桌面吸附待 `E` 脚本可扩展）`T`
- [x] 编辑阶段选区内 mousedown = 移动（保持尺寸），clamp 到 `layoutBounds` 或单屏 fallback；若本屏交集已铺满视口（全屏选区例外），选区内 mousedown 重新开始框选。`U`（移动、clamp 模型、全屏重画）`E` 脚本（移动）
- [x] 8 个锚点（`nw n ne e se s sw w`）resize：四角自由缩放、四边单轴；最小 `8×8` 物理像素；clamp 到虚拟桌面 bounds；跨屏选区可跨屏缩放（几何模型支持）。`U`（8 方向+边界+100%/150% 换算）`E` 脚本（se / w / nw 真实指针）
- [x] 轮廓只画真实落在本屏的边；手柄只在编辑阶段、且位置落于本屏 `[-8, W+8]` 内显示；跨屏时其他屏片段不显示重复手柄。`U`（`selectionOutlineFor` / `handleVisible`）`T`
- [x] 高 DPI：本地 CSS 与全局物理坐标用 `devicePixelRatio` 换算；导出用会话物理原始尺寸映射（`imageWidth/viewport`，不是 JPEG 解码尺寸）生成 `index+rect` 本地物理矩形，同时始终附带全局物理 `globalRect: selection`。`U`（150% DPI 模型 & 选区/复制参数）`E` 待跑（真实 150% DPI 环境）
- [x] 选区/工具条 owner：owner = 选区右下角所在显示器（否则最大相交面积）；只有 owner 页面显示工具条、属性栏、尺寸标签；非 owner 页面 `hidden`。`U`（跨屏 owner=1 时本页 bar/size 隐藏）`T`
- [x] 跨屏选区：标注工具与长截图禁用（title 换为 `capture.crossScreenAnnotate` / `capture.crossScreenLongshot`）；已有标注被清除并提示 `capture.toast.crossScreenAnnotations`；正在激活的工具退出；复制/钉图/技能仍可用并带 `globalRect`。`U`（跨屏移动触发清标注+toast+禁用+复制参数）`T`
- [x] hover 吸附：`mousemove` 40ms 节流，latest-sequence-wins，`capture_hover_at` 返回全局 rect → 本地交集高亮；`mouseout`/离开窗口清 hover；armed 后 `capture_cursor` 若 `active=true` 且光标在本屏，主动请求一次吸附（热键后无需移动鼠标）。`U`（cursor-on-mount → hover 高亮测试；remote hover 预览通道）`E` 真实桌面窗口吸附待人工/扩展
- [x] 跨 overlay 选区同步：`capture-selection-state` 全局 emit（28ms 节流），`{phase, rect(global), owner}`；hover 预览用负 owner 通道 `-2 - monitor`；收到 selecting 清屏/重进选择阶段；收到 editing 显示本屏片段与 owner 工具条；自己的回显/拖拽中预览被忽略。`U`（remote editing/hover 广播测试）`E` 多显示器双窗口待跑（当前脚本单显示器）
- [x] QQ 取色放大镜：15×15 物理像素最近邻放大 + 网格 + 中心高亮；显示物理坐标 `(x,y)`、`#RRGGBB`；跟指针右下 18px 并在边缘翻转/夹紧；指针在工具条/属性栏/弹层/选区手柄/工具激活/吸色时隐藏；`C` 广播复制色号（只由显示放大镜的页面写剪贴板并以 `capture_copy_text` 写入）；`capture-copy-color` 监听；复制后提示 1.2s 恢复。`U`（显示、采样、C 广播、复制提示、mouseout 隐藏；真实 `capture_copy_text` 待 `E` 可扩展）`T`
- [x] 光标状态：选择/拖拽 crosshair、悬停选区 move、工具激活 crosshair、吸色 crosshair、live 长截图 default；`blur`/`pointercancel` 时结束拖拽（选择中丢弃预览，move/resize 提交最终矩形并广播）；`mousemove buttons===0` 自动收尾防卡死；`contextmenu` preventDefault（并取消吸色）；window resize 重算本地片段/重建 hover；退化视口（<32px）忽略。`U`（Esc/取消/绘制流程间接覆盖；resize 逻辑 `T`）`E` 部分覆盖
- [ ] 真实多显示器：两块屏两个 capture window 的片段、owner、拖拽跨屏、8 手柄分布、hover 预览、像素级跨屏复制。`U` 只覆盖几何/单窗口模拟；真实多屏待有环境的主代理补跑。
- [ ] 真实窗口吸附 `capture_hover_at` 在真实桌面窗口（设置窗/picker/浏览器/桌面/任务栏）上的行为。待 `E` 环境可加真实悬停步骤或人工清单。

## 3. 选区工具条与真实命令

- [x] `#capture-bar` 固定在选区外侧：默认右下对齐工具条下方；下方放不下翻到上方；上下都不够则贴选区内底部并 clamp；全部限制在视口 `EDGE_PAD=10` 内；拖动选区/缩放期间隐藏，结束后恢复。`U`（`layoutBarPosition` 数学 + 真实条不遮选区断言脚本）`E` 待跑
- [x] 可配置按钮完全由 `get_state.settings.picker.captureSkills` 决定顺序/显隐：内置 `pin, shape, arrow, pen, text, number, mosaic, ocr, translate, explain, longshot` + `customSkills` 中 `kind=image` 且 `id` 以 `custom-` 开头的启用自定义技能；未知值（含已退役 `copy`）与重复丢弃；缺失/非数组回退全部默认；显式 `[]` 只留固定按钮。`U`（默认顺序、自定义顺序/过滤、空列表、armed 重置等）`T`
- [x] 分组分隔线只插在相邻不同类型之间（pin / 绘图工具 / 动作与自定义技能 / longshot）；首尾不插；`#capture-bar-items` 内动态按钮按配置顺序 DOM 排序。`U` `T`
- [x] 预设图片技能：`capture_monitor_info.preset {skillId,label}` 非空时显示在最前（`#capture-preset` + `#capture-preset-sep`），并从配置列表去重；点击以 `action:"custom", skillId:preset.skillId` 调 `capture_skill`；缺失 label 回退 `capture.imageSkill`。`U`（预设按钮、去重、点击参数）`T`
- [x] 固定按钮：`#capture-undo`、`#capture-redo`、cancel（红）、confirm（绿、最右）；confirm 文案 `capture.confirm`、cancel `common.cancel`；undo/redo disabled 由 `history + busy/longshot` 决定；全部 `data-action` 在 busy 时禁用（cancel 除外）。`U` `T`
- [x] compact 模式：`bar.classList` 带 `compact` / `is-compact`；CSS 隐藏 `.label` 文本但保留 DOM/title/aria-label；属性栏不受 compact 影响。`U`（class 与 DOM）`T`；真实视觉 `V` 待
- [x] 工具/长截图跨屏或 busy 时 disabled 与 title 提示；pin/动作/confirm 只受 busy 影响；preset 受 busy/longshot 影响。`U`（跨屏 disabled/title 测试；状态函数单测）`T`
- [x] 动作映射：confirm → `copyImage`；ocr/translate/explain → `capture_skill`（空 skillId、`targetLang` 取 `defaultTargetLang` 或 `auto`）；custom → `capture_skill(action:"custom", skillId)`；pin → `capture_pin`；longshot → 手动长截图（见 §5）；undo/redo → 引擎；cancel → `capture_close`。`U`（copy/pin/skill/undo/redo/cancel/长截图参数与调用）`T`；真实 AI 结果/剪贴板图像内容 `E` 待补
- [x] 导出：复制/确认、钉图、图片技能、preset 前调用 `editor.renderToPng(selection CSS rect)`，无标注传 `""`；有标注传 PNG data URL；`capture_copy/pin/skill` 参数同时带 `index`、本地物理 `rect`、`annotations`、`globalRect: selection`。`U`（confirm/pin/ocr/translate/explain 参数断言；空标注断言）`E` 脚本（pin 真实标注像素采样、confirm 真实调用）待跑
- [x] 结果处理：copy 成功不 toast/不主动置 closed（由 shell 隐藏，下次 armed 重置）；copy 失败 `capture.toast.copyFailed` 带 error+hint 并恢复 busy；skill 成功不 toast，失败 `capture.toast.processFailed`（fallback `capture.toast.requestFailed`）；pin 成功 `capture.toast.pinned` 后 `closeOverlay()` 调 `capture_close`，失败 `capture.toast.pinFailed` 保留界面；同步抛错和 rejected Promise 都按 `errorMessage` 处理；迟到响应按 generation/closed 丢弃。`U`（copy 失败 toast、pin 失败保留、pin 成功关闭、skill 失败 toast；成功复制流程）`T`
- [x] `capture_close` 取消：有激活工具先退出工具；清理轮询/hover/loupe/hint/toast/broadcast 定时器、清拖拽/loupe/toast/错误/颜色面板/长截图状态、`closed=true`、调 `capture_close`；不主动清空 undo history（下次 armed 清空）；`is-closed` 隐藏根节点。`U`（Esc 取消、取消按钮脚本）`E` 部分待跑

## 4. 标注（引擎复用 + React 工具栏/属性栏）

- [x] `CaptureAnnotate.create({canvas, image, getSelection, onHistoryChange})` 仅创建一次并绑定常驻 `<img>`/`<canvas>`；`getSelection` 返回当前选区在本屏的 CSS 交集或 `null`；`setSourceSize(会话物理宽高)` 保持导出物理尺寸；armed 时 `reset()` + `setTool(null)`；`canvas.hidden` 仅在 `shotReady && (tool || hasAnnotations)` 时取消隐藏；标注/高亮/选区层级按旧 z-index 约定（截图1、画布11、遮罩10、hover11、选区12、手柄14、工具条30、属性栏31、颜色弹层70、loupe35、toast60、error70、进度80）。`U`（引擎绘制/撤回/重做/canvas 可见性）`T`
- [x] 6 个绘图工具：shape / arrow / pen / text / number / mosaic，按 `captureSkills` 顺序/显隐；点击激活并显示属性栏；**再次点击已激活工具**退出工具并隐藏属性栏；切换工具保留 options/已绘制标注；隐藏（被设置关闭）的工具不可激活（切换设置时若当前工具被禁用会自动退出）。`U`（shape 切换、再点退出、text/mosaic 切换、配置顺序）`T`
- [x] 属性栏分组/顺序（§11.10.5）：shape = `[矩形|圆形|直线]` → `[描边|填充]`（line 隐藏）→ 粗细(1–20) → 颜色；arrow/pen = 粗细 → 颜色；text = 字号(12–72) → 粗体 → 文字背景 → 颜色；number = 字号 → 粗体 → 颜色；mosaic = 块大小(2–30)、无颜色组。值为 `N px` 文本。`U`（DOM 分组断言、line 隐藏 fill、mosaic 无颜色、宽度/字号/块大小/粗体/textBg 选项）`E` 脚本（shape 分组、circle/line/rect、fill、width、RGB）待跑
- [x] 颜色面板（§11.10.3）：`#palette-color-button` 色块+chevron → `#palette-color-popover`（10 个 QQ 预设 `.palette-color[data-color]`、当前色 `.is-active`、`#palette-color-custom` 彩虹入口）；`#palette-custom-color`：`#palette-hsv` 二维饱和度/明度区（拖动，含 `#palette-hsv-cursor`）、`#palette-hue` 色相条（拖动，`#palette-hue-thumb`）、`#palette-rgb-r/g/b` 数字（0–255，实时）、`#palette-custom-preview` 预览、hex 文字、`#palette-eyedropper` 吸管入口；RGB 输入聚焦时允许清空/多字符输入（本地 draft），失焦恢复 clamp 值。`U`（面板结构、10 预设、选色、自定义、RGB 修改应用；HSV/hue 拖动由指针 getBoundingClientRect 实现，jsdom 无布局未测拖动，真实 `E` 未脚本化）`T`
- [x] 弹层方向/定位：预设与自定义面板 `position:fixed`，相对颜色按钮下方展开；下方空间不足翻到上方；水平 clamp 在视口内；点击外部（document pointerdown capture，不在面板/触发按钮/颜色组内）关闭；点击颜色按钮在 preset 与关闭之间切换，从 custom 点颜色按钮回 preset；自定义内点预设也不关闭属性栏。`U`（弹出/选色关闭/自定义切换/Esc/外部点击关闭；定位纯函数单测）`T`；真实布局翻转 `V/E` 待
- [x] 吸色器：`startColorPicking`（`sampleColor` 不可用→`capture.toast.pickColorUnavailable`）；关闭所有颜色面板；`pickingColor=true` + body `.picking-color` crosshair；document capture-phase `pointerdown` 左键阻止默认/传播，用 `editor.sampleColor(clientX, clientY)` 对冻结截图取色；成功 `setOption("color", rgb)` + `capture.toast.colorPicked` success 2.2s，失败 `capture.toast.colorUnavailable` error；任何终止都恢复 picking false；Esc 或右键取消。`U`（进入吸色、真实 pointerdown capture 取色、应用颜色 + toast、Esc 取消、右键 contextmenu preventDefault 并取消）`E` 脚本（真实指针点击截图取色）待跑
- [x] 键盘：`Ctrl/Cmd+Z` 撤回、`Ctrl/Cmd+Y` / `Ctrl/Cmd+Shift+Z` 重做（仅非输入焦点）；选区模式下 `Delete/Backspace` 删除选中标注、`Esc` 取消选中/草稿/文字输入/变换由引擎 document capture 优先处理（`stopPropagation`）；之后 `Esc` 顺序：取消吸色 → 关闭 custom → 关闭 preset → 退出工具 → `cancelCapture()`；`Escape` 在 live 长截图期间无效。`U`（按钮 undo/redo、Ctrl+Z/Y/Shift+Z、Esc 阶梯、吸色 Esc）`E` 脚本 Esc 阶梯待跑
- [x] 标注历史按钮与引擎同步：`onHistoryChange` 更新 history 状态 + canvas 可见性；按钮 disabled 与 `canUndo/canRedo`；selected 注释/文字输入等引擎自有 UI 不参与导出（引擎 §11.12 已移植逻辑保持不变）。`U`（undo→redo 按钮状态；空历史禁用）`T`
- [x] 选区移动/缩放后已有标注按新选区裁剪显示（React 在 move/resize 过程中调用引擎 `selectAnnotationAt(-1,-1)` 触发重渲染，不改引擎文件）；文字输入 textarea 由引擎直接 append 到 body，React 不卸载/干扰（z-index 9000 inline）。`T`；真实裁剪视觉待 `V`
- [ ] 真实窗口逐工具绘制验证：rect/circle/line × outline/fill、arrow（含真实手绘）、pen、text（textarea 输入/Enter/Shift+Enter/Esc/blur）、number 递增、mosaic 实时涂抹、选中/移动/旋转/删除、文字背景/粗体/字号。`E` 脚本实际画了真实 circle(fill)+arrow；其余由共享引擎（与 PinWindow 同一 `annotation-editor.js`）与选项 DOM/单测覆盖，主代理可扩展该脚本或列入人工清单。
- [ ] 150% DPI / 深浅主题真实截图审阅（属性栏/弹层/颜色面板未截断、颜色可读、选中/hover/focus 可见）。待 `V`。

## 5. 长截图

**与任务草稿的差异（按当前 oracle 实现）**：旧 `web/capture.js` 与 contracts §11.14 已经改为**手动滚动长截图**：点击长截图调用 `longshot_start {index, rect}`，监听全局 `longshot-started` / `longshot-cancelled`，进入 live 模式（`body.is-longshot-live`，隐藏冻结截图/标注/手柄/工具条/属性栏/hint/toast，保留选区边框+外侧遮罩，overlay 由 Rust 置 click-through，用户手动滚动，结果由 longshot 控制条窗口完成/取消）。旧自动 `capture_longshot` 仅作 deprecated fallback 保留。本实现以当前 oracle 为准，并保留了任务要求的旧 fallback 路径：

- [x] 点击 `#capture-longshot[data-action="longshot"]`：校验配置启用、`canInteract && !busy && !longshotActive`；跨屏选区 → `toast capture.crossScreenLongshot` info 1.8s，不调用后端；无手动/旧 API → `capture.toast.longshotUnavailable`；否则 `busy=true` 并调用真实 `longshot_start(index, 当前本屏物理 rect)`（`src-tauri/src/longshot.rs`，overlay 保持可见并 click-through）。`U`（成功/失败/跨屏禁用；真实 longshotStart 参数测试）`E` 脚本 K 待跑
- [x] `longshot-started`（全局 emit，固定目标 listener 可收）与 `longshot_start` 成功返回都可进入 live 模式（幂等）：`longshotActive=true, busy=false, longshotLegacy=false`；隐藏 bar/palette/hint/loupe/toast/progress/handles/size/canvas/shot，selection/mask 保留；Esc 在 live 期间不取消截图。`U`（进入 live 状态、bar 隐藏、body class；CSS 规则见 `capture.css`）`E` 脚本 K 检查 body class、bar hidden、冻结截图 display none、选区/遮罩仍在待跑
- [x] `longshot-cancelled`：若 `!longshotActive && !busy` 忽略；否则退出 live、清 `longshotActive/longshotLegacy/longshotProgress/busy`、恢复冻结截图/选区/工具条/属性栏（工具若仍激活则属性栏恢复）；toast `capture.toast.longshotCancelled` info 1.8s；选区保持不变可继续标注/确认。`U`（restore 状态/bar 恢复/toast、选区不变）`E` 脚本 K 调 `longshot_cancel` 验证恢复待跑
- [x] `longshot_start` 失败/拒绝：`busy=false`，toast `capture.toast.longshotStartFailed`（error+hint 拼接）；不改选区/工具，可再次点击。`U`（失败分支 toast 文案与 busy/可交互恢复）`T`
- [x] **旧自动 fallback**（仅当注入 API 没有 `longshotStart` 但有 `captureLongshot` 时）：立即进入 `longshotActive=true, longshotLegacy=true, longshotProgress={frame:0,height:0}` 的等待态；`capture-longshot-progress {frame,height}` 更新进度；`#capture-longshot-progress` 显示 spinner + `capture.longshotProgress` + `capture.longshotFrame` 中的数字替换为帧号；`capture-longshot-done {ok:true}` → `closeOverlay()`；`{ok:false,error,hint}` → 退出等待态、`busy=false`、toast `capture.toast.processFailed`（带 error+hint）；invoke 拒绝/返回 `ok:false` 同样退出等待态并 toast `capture.toast.longshotStartFailed`/恢复。该进度条在正常手动路径永远 `hidden`（旧 §11.14 已移除自动长截图，`capture.longshotProgress` / `longshotFrame` 文案保留供旧 fallback 使用）。`U`（legacy fallback 进度显示/帧号/失败 toast/恢复；ok:true 分支由代码与 `onLegacyDone` 单测路径间接覆盖，未单独断言）`T`
- [ ] 真实后端手动长截图完整体验：进入 live、真实滚动目标应用、拼接预览、完成→剪贴板+pin、取消→恢复选区、无自动滚动。本 worker 不跑真实应用；`E` 脚本 K 只有 start + cancel；拼接/预览/完成属于 P6 longshot 窗口与既有 Rust 逻辑（未改）。
- [ ] 真实 `capture_longshot` fallback（deprecated，真实后端默认不会使用）：未在 e2e 覆盖，仅 jsdom fake API 单测。

## 6. 透明、主题、DPI、可访问性与 i18n

- [x] 透明：`html[data-window="capture"]`、`body`、`#root`、`.capture-root` 明确 `background: transparent !important`；`html/body/#root` 100% 高度、`overflow:hidden`；截图/遮罩/卡片之外不绘制任何不透明底层；无全屏 loading 或白底错误页（错误条是浮动卡片）。`T` 静态规则 + `U` 挂载；真实计算样式/白色首帧待 `E/V`
- [x] 新视觉：暖纸/深墨 Lexora token（Rare 语义别名派生）用于工具条、属性栏、弹层、尺寸标签、hint、toast、错误条、进度条；单一朱砂强调色 `--cv-accent: var(--lx-accent)`；遮罩保持中性暗色，loupe 保持深色以便在任意截图上可读；工具条/属性栏两行独立卡片、外置不遮选区；选区 2px 强调色边框 + 白色细 halo、角点方形锚点、边中点胶囊锚点。`T`；视觉审阅 `V` 待
- [x] 深浅主题：全部表面/文字/边框/危险/成功使用 Lexora 或 Rare 语义变量（`--lx-*`/`--rare-text-success`）并提供浅色 fallback；`initSystemTheme()` 驱动 `html[data-theme]`；深浅切换时无需 JS 重设色值。`T`；真实深浅截图 `V` 待
- [x] 150% DPI：几何全部用 CSS 像素或按 `devicePixelRatio` 转换；布局断言（bar/palette/popover/loupe/size label）用 `innerWidth/innerHeight` CSS 尺寸；无固定物理像素导致的溢出预期。`U`（模型 dpr 1.5 用例）`E` 脚本按真实 `devicePixelRatio` 计算期望（待跑）
- [x] i18n：全部用户可见文本来自 `t(key)`（标签、title/aria、hint、toast、错误、进度、吸色器、loupe、弹层 aria）；语言从 `?lang=` / `get_state` 到达后立即重渲染；日期无。复用现有 key `capture.*`、`common.cancel/close/retry/unknownError/detailSeparator`；「无背景」复用现有 `pin.textBg.none`（capture 命名空间没有该文案，按任务不改共享 i18n，故引用已有 key）。`T`；中英切换真实窗口 `E/V` 待补（单测默认 zh）
- [x] 可访问性：工具条 `role=toolbar` + `aria-label`；工具按钮 `aria-pressed`、`aria-label`、title，compact 时 label 仍在 DOM（CSS 隐藏）；属性栏 `role=toolbar`/分组 `role=group` + aria-label；shape/fill/bold 等 toggle 有 `aria-pressed`；颜色按钮 `aria-haspopup=dialog`/`aria-expanded`；预设/自定义弹层 `role=dialog` + aria-label；吸管/关闭/重试为真实 `<button type=button>`；toast/hint/长截图进度 `role=status aria-live=polite`；错误条 `role=alert`；原生 range/number 有 label/aria-label；`focus-visible` 2px ring；`prefers-reduced-motion` 关闭动画/过渡。`U` 部分 DOM/aria 断言 `T`；真实键盘 Tab 顺序与视觉 focus `V/E` 待补
- [x] 所有浮层 `pointer-events:none`（遮罩/hover/选区边/loupe/hint/toast/size label），只有按钮、手柄、画布、色块/滑块可交互；弹层/工具条 `z-index` 高于画布/选区，不遮挡选区内容（默认外置布局）。`U`（bar 不遮选区脚本待跑）`E` 待跑
- [ ] 真实窗口 100% 与 150% DPI、浅色与深色、150%/100% 文字截断/溢出、hover/focus/disabled 视觉审阅。待主代理 `V`。

## 7. API 封装与测试

- [x] `frontend/src/lib/capture/api.ts`：用共享 `invokeSafe` 包装 `capture_monitor_info`、`capture_ready`、`capture_copy`、`capture_skill`、`capture_pin`、`capture_close`、`capture_layout`、`capture_copy_text`、`capture_hover_at`、`capture_cursor`、`longshot_start`、deprecated `capture_longshot`、`get_state`；用 `subscribeWindowEvent(event, capture-${monitor}, handler)` 固定所有事件目标；`broadcastSelection` / `broadcastCopyColor` 通过 `window.__TAURI__.event.emit` 全局发送；`createCaptureApi(monitor)` 可注入，默认 `captureAPI` 绑定 URL monitor。未改 `tauri.ts`。`T`
- [x] Vitest（仅相关）：`src/lib/capture/model.test.ts` 36、`color.test.ts` 10、`src/hooks/useCaptureSession.test.tsx` 31，共 **77 passed**（2026-12-19，本机 `npx vitest run --config frontend/vitest.config.mts src/hooks/useCaptureSession.test.tsx src/lib/capture`，约 12s）。`U`
- [x] 独立 `tsc --noEmit`（临时 tsconfig 包含 capture 源码 + 测试 + annotation d.ts）：**0 errors**。全项目 `npx tsc --noEmit -p frontend/tsconfig.json` 最终一次运行 **exit 0 / 0 errors**（期间曾见并行 worker 的 `frontend/src/lib/settings/settings-core.test.ts` 两处 TS2493 中间态，已由对方修复；本 worker 未改该文件）。
- [x] `tests/r2/capture-e2e.mjs` 已写入（真实 Tauri/CDP：启动隔离数据目录 debug exe → `start_capture` → 连接 `/capture.html?monitor=0` → 真实鼠标拖拽创建/移动/se·w·nw 缩放 → 工具条顺序/属性栏/预设色/自定义 RGB → 真实 canvas 画填充圆 → undo/redo → 吸色器真实点击 → Esc 阶梯取消 → armed 复用重置 → shape 填充标注 + `capture_pin` + pin 图片像素采样确认蓝色标注合成 → 关闭 pin → arrow 标注确认复制 → 取消按钮 → 再次 armed → 长截图 live + `longshot_cancel` 恢复 → 页面异常/console.error 收集，并输出 `.tmp-ui/r2-capture-*.png`）。`node --check` 通过。**未执行**（任务禁止本 worker 构建/启动真实应用）。
- [ ] 主代理：把 `capture` 加入 `scripts/r2-manifest.json` → `npm run build:e2e` → `node tests/r2/capture-e2e.mjs`；依赖新 React pin 入口（manifest 已含 `pin`）验证 pin 合成像素；根据结果补 §7 `E/V`、修真实问题后再切流/提交。

## 8. 已知差异与缺口（如实）

1. **长截图路径以当前 oracle/§11.14 为准**：真实 UI 调用 `longshot_start` 并进入 live 等待手动滚动；`capture_longshot`/`capture-longshot-progress|done` 仅作旧 shell fallback 保留，进度胶囊正常路径隐藏。任务描述若仍按旧「自动滚动长截图」检查，请以本节与旧 `capture.js` 4417 行为准。
2. **自动滚动长截图/预览/拼接/完成** 的后端逻辑和 `longshot`、`longshot-bar` 窗口（P6）不在本任务范围，未改；`capture-e2e.mjs` 的 K 只验证进入 live 和取消恢复，不验证真实滚动拼接/完成→pin。
3. **多显示器真实双窗口** 未验证：`model.test.ts` 与 jsdom 覆盖跨屏几何/owner/禁用/复制参数，但真实两屏的 `capture-selection-state` 跨页回环与像素拼接需有双屏环境的主代理补 `E`。单显示器完整交互是已实现目标。
4. **真实窗口门禁、视觉审阅、真实 AI 技能、真实剪贴板图像读取、真实主题/DPI 150% 截图** 未由本 worker 执行；e2e 脚本尽力覆盖核心链路但尚未跑，不能视为通过。
5. **调试全局** 保留了旧页面的 `window.__captureState`（快照，含 selection/phase/options 等）与 `window.__captureEditor`（引擎实例），供 CDP 与排查；新 PinWindow 已移除其调试全局，capture 因 e2e 需要而保留。
6. **视觉/交互细节差异**：新视觉使用 Lexora 暖纸/深墨 token 与朱砂强调色（不再照搬旧 `#4f46e5` 靛蓝工具条/选区）；选区手柄在绘图工具激活时隐藏（旧版显示但不可拖动，CSS 易误触）；确认按钮为浅绿底 pill 且最右；错误条重试/关闭文案用 `common.retry/common.close`；属性栏滑块值保留 `4 px` 形式；颜色面板锚定/翻转纯函数与原旧定位公式一致（`layoutFloatingPanelPosition`），但颜色按钮 `aria-label` 固定 `capture.color`、title 带当前色值 `capture.colorWithValue`（旧 pushColor 会同时改 aria-label）。这些为等价或纯视觉调整，无功能删减。
7. **自定义技能图标**：`frontend/src/lib/capture/skillIcons.ts` 由 `web/shared/skill-icons.js` 自动生成（202 个 SVG + legacy aliases + fallback），保持设置里 `customSkills[].icon` 的精确图标；未改 `web/`。
8. `capture-palette` / `capture-bar` / `capture-selection` 等始终保留在 DOM 并用 `hidden` 控制显隐（与旧页一致）；预设/自定义颜色弹层是条件挂载（旧的 `hidden` 元素）——若有旧脚本在弹层关闭后仍 `querySelector('#palette-color-popover').hidden` 会取不到节点；新 e2e 用存在性判断。
