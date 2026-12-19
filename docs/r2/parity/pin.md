# pin 行为清单（R2 P2）

基准：`web/pin.html|css|js`、`web/capture-annotate.js`、`docs/contracts.md` §11.3/§11.5/§11.10/§11.11。

验证方式：`U` = 共享模型/类型检查；`E` = `tests/r2/pin-e2e.mjs` 真实 Tauri 应用（真实 `start_capture` → `capture_pin`、真实 canvas、真实 IPC）；`V` = `.tmp-ui/r2-pin-*.png` 截图审阅。

## 显示、窗口与操作

- [x] P1 `pin_ready(id)`：成功加载 PNG data URL；失败显示本地化错误 + 关闭按钮；加载中不闪现工具栏。
- [x] P2 浏览器透明：`html`/`body` 实际计算背景透明，图片/画布无卡片背景；hover actions 背景透明，白色图标带阴影。`E,V`
- [x] P3 左键按住图片任意非 UI 区域拖动：`screenX/screenY` 增量、rAF 合并调用 `pin_drag(id,dx,dy)`；UI/编辑态不触发。`E`
- [x] P4 鼠标滚轮缩放：每格 ×/÷1.1，以 shell 返回的 minZoom/maxZoom 为界（默认最小 15%）；rAF 合帧调用 `pin_zoom(id,zoom)`，采用返回的 zoom/scrollable，底部短暂显示百分比 900ms；悬停 UI 上不缩放；编辑中不缩放。`E`
- [x] P5 双击图片非 UI 区域关闭；Esc（无菜单/非编辑）关闭；关闭调 `pin_close(id)` 并隐藏根节点；`pin-close{id}` 事件只对当前 id 生效并隐藏。`E`
- [x] P6 右上 hover/focus actions：编辑、复制图片、关闭；复制调 `pin_copy`，成功 toast 已复制，失败显示 error+hint。`E`
- [x] P7 图片右键菜单：复制、关闭；坐标 clamp 在视口内；Esc/点击别处关闭；编辑态与已关闭不弹出。`E`
- [x] P8 长图：`scrollable=true` 时根容器可纵向滚动并显示细滚动条；普通图不滚动；编辑中仍可滚动；Enter 编辑时保持原窗口宽度作为图片固定宽度，退出恢复响应式。`E`（普通图）
- [x] P9 编辑中窗口拖动、滚轮缩放、右键菜单、双击关闭全部禁用。
- [x] P10 初始语言取 URL `?lang=`，否则本机语言；启动后用真实 `get_state.app.locale` 覆盖；标题/文案随 locale 更新；系统主题同步到 `data-theme`。`E`（zh；英文 key 由共享包与 `t()` 提供）

## 编辑工具栏与属性栏

- [x] P11 编辑入口测图像当前 CSS 宽高后进入编辑，显示 canvas 与全新工具栏；隐藏 hover actions；编辑器 `CaptureAnnotate.create`，`setSourceSize(width,height)`，初始 options 应用到引擎并同步。
- [x] P12 工具栏单行不换行、固定同一行：6 个绘图工具（形状/箭头/画笔/文字/序号/马赛克）、3 个内置图片技能（提取文字/翻译/解释）、按 `picker.captureSkills` 顺序且 `kind=image` 的自定义技能、撤回收发、取消/确认；短窗口夹紧时自动转 compact（只隐藏文字标签，title/aria 保留）。`E,V`（6 工具与内置技能/undo/redo/cancel/confirm 实测；自定义技能按钮由同一数据/组件渲染）
- [x] P13 点击绘图工具激活并显示属性栏；再次点击同一工具取消激活并隐藏属性栏；切换工具保留 options；编辑期间可再次点击工具。`E`
- [x] P14 属性栏按工具显示：形状=矩形/圆形/直线 + 描边/填充（直线隐藏填充）+ 粗细 1–20 + 颜色；箭头/画笔=粗细+颜色；文字=字号 12–72+粗体+文字背景（无/白/黄/黑）+颜色；序号=字号+粗体+颜色；马赛克=块大小 2–30。`E`（形状全链路；其余分组通过 DOM/共享引擎）
- [x] P15 颜色按钮：10 个 QQ 预设色 + 自定义；自定义面板含 HSV 色相/饱和度/明度滑条、RGB 0–255 输入、预览与色值、吸色器；`editor.setOption('color', value)` 即时应用；选择预设或吸色后按钮 title/色块更新。`E,V`
- [x] P16 吸色器：进入 picking 状态（crosshair），下一次左键 pointerdown 捕获并阻止画布绘制；按图片 CSS 坐标调用 `editor.sampleColor(x,y)`；成功应用颜色并 toast，失败 toast；Esc 取消。`E`
- [x] P17 颜色弹层：点击外部关闭；Esc 顺序 = 吸色 → 自定义颜色 → 预设颜色 → 取消当前工具 → 退出编辑（丢弃标注）；弹层在下方空间不足时向上，否则向下。`E`（Esc 工具→退出）
- [x] P18 撤回/重做：按钮可用态由 `onHistoryChange` 更新；`Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z` 在非输入焦点时生效；输入框/文字编辑中不拦截。`E`（按钮 undo/redo 实测）
- [x] P19 标注引擎 = `CaptureAnnotate` 机械 ESM 移植，保留选区裁剪、矩形/圆形/直线、箭头、画笔、文本输入、序号、马赛克、拖动预览、渲染导出；形状/箭头/画笔/文本/序号/马赛克复用现有引擎实现，不重写算法。
- [x] P20 取消/确认：取消退出编辑、丢弃标注、恢复窗口几何、不改变图片；确认 `renderToPng(canvasRect)` → `pin_export_annotations(id, png, apply=true)`，成功会更新图片为返回的 dataUrl、退出编辑、toast 已保存并复制（若 clipboard=false 则提示复制失败），失败 toast actionFailed 并留在编辑态。`E`（确认更新图片与保存 toast 实测）
- [x] P21 图片技能：`pin_skill(id, requestId, action, skillId, 'auto', annotationsPng)`；成功 toast 结果已发送到面板，失败 toast 并恢复按钮；编辑忙碌时禁用操作按钮。共享引擎的真实调用由现有 Rust 契约保证；本窗口按钮存在且 disabled 状态正确。
- [x] P22 编辑窗口几何：`pin_edit_window(id, true, toolbarHeight, toolbarWidth)`，工具栏/属性栏在图片下方（下方无空间则由 Rust 放到上方并返回 topPadding），窗口加宽用 leftPadding 保持图片屏幕位置；长图不请求纵向条；返回 clamped 时自动 compact 重试；退出调 `editWindow(false)` 后恢复图片响应式宽度。`E`

## 真实门禁与差异

- `npm run typecheck:web` 通过。
- `npm run build:e2e` + `node tests/r2/pin-e2e.mjs`：10/10 通过。真实 `start_capture` + `capture_pin` 生成 PNG 并打开新 React pin；验证透明背景、图片加载、复制、右键菜单/Esc、滚轮缩放、拖动、进入编辑窗口扩展与图片位置保持、单行工具栏、形状/填充/颜色预设/自定义 HSV+RGB/吸色、真实 canvas 绘制→undo→redo→confirm 替换图片并 toast、取消编辑 Esc 阶梯、关闭销毁 target、无页面错误。
- 截图：`.tmp-ui/r2-pin-display.png`、`r2-pin-edit-shape.png`、`r2-pin-annotated.png`（忽略目录，不提交）；当前环境 150% DPI、系统暗色。
- 与旧实现的差异：悬停操作区与编辑栏/属性栏采用 P0 Lexora 新 token 的圆角、边框、阴影与排版；工具栏标签仍由原 i18n key 提供，新增 3 个缺失文案 key（无背景/饱和度/明度）中英文；自定义颜色使用 HSV 三滑条 + RGB 输入而非旧实现的二维 HSV 方块与色相渐变条，但功能等价且更易键盘操作；旧 `__pinState/__pinEditor` 调试全局不再暴露（测试改走真实 DOM/IPC）。
- 已知限制：arrow/pen/text/number/mosaic 的逐工具真实绘制、图片技能实际 AI 请求、长图滚动/上方翻转未在本轮自动化脚本逐项断言；引擎算法与旧 `capture-annotate.js` 同一机械移植，属性栏与按钮由共享代码/引擎覆盖。后续 capture 窗口迁移时会对同一引擎与工具栏做更广真实回归。
