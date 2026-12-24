# Changelog

本项目遵循 [Semantic Versioning](https://semver.org/) 与 [Keep a Changelog](https://keepachangelog.com/) 风格。

## [Unreleased]

### R39.46：媒体/普通文件复制剪切真正写入系统剪贴板（CF_HDROP + PNG/DIB + 文本）

- **纠正 R39.45 理解偏差**：右键媒体/普通文件的复制/剪切需要把实际文件内容写入**系统剪贴板**，而不只是文件名文本/应用内剪贴板。保留内部媒体节点以便应用内重新粘贴，同时新增真实系统剪贴板写入。
- **Rust 新命令 `notes_copy_media_to_clipboard(name, url, text)`**（`notes.rs`，已在 `main.rs` 注册）：
  - 输入来源：`data:` URL 解码（`base64`）、`http(s)` 下载（reqwest 20s 超时）、`file://` 读取；写临时文件到 `%TEMP%\lexora-clipboard\<pid>-<ms>\<sanitized name>`；按 MIME 自动补扩展名，过滤非法路径字符，限制 180 字符。
  - 媒体文本确定：优先 `name`，其次 caption，再次 URL 文件名；普通文件（PDF 等）保留原文件名。
  - 图片同时编码为 PNG 和 CF_DIB（BMP 40 字节头 + BGRA 底向上像素）；普通文件仅文件列表 + 文本。
- **Win32 `win32.rs::write_clipboard_files`**：一次 `EmptyClipboard` 写入 `CF_HDROP`（DROPFILES + UTF-16 双 null 终止路径列表）、`CF_UNICODETEXT`（文件名/URL）、图片额外注册 `"PNG"` 格式与 `CF_DIB`；沿用 OpenClipboard 重试/CloseClipboard。
- **前端**：`BlockContextMenu.copyPayload` 媒体/文件节点改调 `invokeSafe("notes_copy_media_to_clipboard", {name,url,text})`；成功即真实系统文件剪贴板，失败才退回 `navigator.clipboard.writeText(plainText)`；剪切仍在复制成功后删除节点。
- **真实系统剪贴板验证**（远程调试真实 notes.html）：
  - 右键图片 → 复制：Windows clipboard 格式含 `FileDrop, UnicodeText, PNG, DeviceIndependentBitmap, Bitmap`；`GetText()=测试图.png`；FileDrop 文件 `…\Temp\lexora-clipboard\...\测试图.png` 存在 3250 bytes；`GetImage()` 可得 `800×400` 位图。
  - 右键 PDF 文件节点 → 复制：格式 `FileDrop, UnicodeText`；`GetText()=report.pdf`；FileDrop 文件 `…\report.pdf` 存在 31 bytes，内容为 `%PDF-1.4…%%EOF`。
  - 菜单打开/关闭 active 仍为编辑器，`ERRORS []`。
- **验证**：`cargo check --release`、`typecheck:web`、`npm run build` 通过。
- **发布**：Windows x64 release `23,690,752 bytes`，SHA-256 `05720A012B43D05F18779914C46DDCD9697BF6EA3ADCDEFD2C7B53D6489D9A66`。

### R39.45：右键菜单保持编辑器焦点、媒体/文件复制剪切、AI 技能配置按划词行为设计重做

- **1) 自定义右键菜单打开时保持用户光标聚焦**：
  - `NotesPlateEditor` 捕获右键时不再调用 `blockSelection.set`（避免改变选区/高亮），改为通过 `notesContextMenuTarget.ts` 仅记录被右击块的 `data-block-id`；编辑器 `selection`/caret 原样保留。
  - `BlockContextMenu`：`ContextMenuContent` 增加 `onOpenAutoFocus preventDefault` 并在打开时 `editor.tf.focus({ preventScroll: true })`；`onPointerDown preventDefault` 阻止点击菜单项时抢焦点；`onCloseAutoFocus` 不再调用旧 `blockSelection.focus()`，非 AI 操作完成后重新 `editor.tf.focus({ preventScroll: true })`。
  - 实测：菜单打开时 `document.activeElement` 为编辑器 textbox（非 menu）；复制/剪切媒体或文件后 active 仍为 textbox，光标位置保持。
  - 真实 WebView2 回归（远程调试真实 notes.html）：聚焦后左键+右键 → 9 项菜单且 active 为编辑器 textbox，`focus:true`。
- **2) 自定义右键菜单复制/剪切支持媒体与普通文件**：
  - `block-context-menu.tsx` 递归识别右击块内的 `img/video/audio/file` 节点，媒体文本从 `name`、`caption` 或非 data URL 提取；新增 `notesMediaClipboard.ts` 保存深拷贝媒体节点与 plainText。
  - 复制：媒体/文件节点写入内部剪贴板 + `navigator.clipboard.writeText(name/caption/url)`（不再因纯文本为空直接 return）；普通文本仍写文本并清空媒体剪贴板。剪切：先复制再从目标块路径删除节点；删除/对齐同样按右击块路径执行，不受当前 caret 所在块影响。
  - 普通「粘贴」：若剪贴板文本仍匹配复制时的媒体 plainText，则在光标处重新插入克隆媒体节点（空段落替换原段、否则插入下一块）；「粘贴为纯文本」仍走文本。
  - 实测：图片节点（`测试图.png`）复制 → clipboard `测试图.png`、图片保留；剪切 → 图片从文档移除且 clipboard 更新；`report.pdf` 文件节点复制 → `report.pdf`、剪切 → 文件块移除；`ERRORS []`。
- **3) 快捷笔记 AI 技能配置按划词行为设计重做**：
  - 新增 `components/settings/notes/NotesAiSkillsConfig.tsx`，替换旧 inline 编辑列表。布局与划词行为一致：
    - 顶部 `.st-skill-tabs-row`：`SegmentedControl mode="tab"` 切换「划词改写 / 光标续写」（带启用数量徽标）+ 右侧「添加划词技能 / 添加光标技能」按钮（`notes-skill-tab-selection/cursor`、`notes-skill-add-${mode}`）。
    - `.st-skill-list` + `.st-skill-item` 卡片行：拖拽手柄（`st-skill-handle`，仅启用项可拖）、模式图标、名称 + 内置/自定义徽标、提示词摘要描述、编辑按钮、自定义删除（两步确认 `useArmedConfirm`，armed 图标状态）、Switch；复用 `useDragReorder` 的 before/after 插入指示线与仅启用项内重排。
    - 内置技能编辑：点编辑展开 `.st-skill-prompt` 内联提示词编辑区（保留 `notes-skill-prompt-${id}` / `notes-skill-reset-${id}` 与原保存/重置逻辑）。
    - 自定义创建：点添加打开 `.st-editor` 编辑器卡片（`notes-skill-editor`）：交互分类选择、名称 Input、提示词 InputArea、说明与错误提示；空名称/提示词校验并聚焦首个错误字段；Ctrl/Cmd+Enter 保存，Esc 取消；保存后切到对应 mode 页签。
    - 自定义编辑：行编辑按钮打开同一编辑器，带名称/提示词预填与 `data-armed` 两步删除；保存更新原 id；删除同步关闭编辑器。
  - 新增 i18n key `settings.notes.aiSkillsEditorNew/Edit`（中英文，总键 1524）。
  - 更新 `NotesPanel.test.tsx`：内置技能分组/提示词编辑与重置；新增测试覆盖打开 AI 技能 Tab、模式 Tab、编辑器空值校验、创建、编辑、两步删除；拖拽排序改用共享 `useDragReorder`（emojify → improve 前置）+ 拖拽测试通过。i18n 17 + NotesPanel 9 = 26 项通过。
- **验证**：`typecheck:web`、`build:web`、`npm run build` 通过；媒体/文件复制剪切探针、常规右键探针、真实 WebView2 聚焦右键回归通过。
- **发布**：Windows x64 release `23,636,480 bytes`，SHA-256 `EB70281F749204CBFA929771F7F7F439AC2AC2A65882C515DC93DCCE61F5D0F8`。

### R39.44：修复触摸屏 Windows 右键 Trigger 被卸载与笔记聚焦时事件被 Plate 拦截；Tab 不再吸顶

- **1) 设置页 Tab 头不需要固定定位**：`settings.css` 移除 `.st-notes-tabs` 的 `position: sticky; top: 0; z-index: 4`，恢复普通文档流；保留胶囊激活态和横向换行。
- **2) 重启后原生右键 / 刷新后自定义菜单消失**：
  - **根因 A（原生旧进程/设置持久性）**：R39.42 已通过 Rust `SetAreDefaultContextMenusEnabled(false)` 关闭 notes 窗口 WebView2 默认菜单；本轮用远程调试真实 WebView2 复测：全新启动后右键不再产生原生菜单 HWND。
  - **根因 B（触摸屏 Windows 无 Trigger）**：真实 WebView2 报告 `navigator.maxTouchPoints = 10`，`BlockContextMenu` 里 `if (isTouch) return children` 直接不渲染 Radix ContextMenuTrigger；有触摸屏的笔记本鼠标右键因此永远没有自定义菜单。删除该提前返回（不再受 maxTouchPoints 影响），Trigger 始终挂载；`useIsTouchDevice` 不再参与右键菜单。
  - **根因 C（笔记聚焦时 Plate 吞事件）**：真实 WebView2 抓事件发现 `contextmenu` 是 trusted+bubbles，但 `@platejs/selection` 的每块 `onContextMenu`（`addOnContextMenu`）在编辑器已聚焦且目标块未进入 block selection 时调用 `event.stopPropagation()`，导致事件到不了 Radix Trigger 和 React 根。
  - **修复 C**：`NotesPlateEditor` 根增加 `onContextMenuCapture`：捕获阶段对真实 contextmenu `preventDefault` + `stopPropagation`，如未展开文本选区先选中右击块的 `data-block-id`（不破坏已有文本选区），然后在下一任务在 `.slate-editor` 上派发带 `__notesContextReplay` 标记的 bubbling `MouseEvent('contextmenu')`；重放事件不再提前 preventDefault，让 `.w-full` 上的 Radix Trigger 正常打开 9 项自定义菜单；根 bubble `onContextMenu` 仍兜底 preventDefault。gutter/根空白继续由 pointerup 合成回退（目标 `.w-full`）。
  - **根因 D（重复合成）**：pointerup 处理原先在 `contextmenu` 到达前清空 pending ref，`markSeen` 标记不到真实事件，导致额外合成一次；改为 pending 保留到 timer 结束再清理，真实 `contextmenu` 存在时不再重复合成。
  - **真实 WebView2 验证**：以 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223` + 临时 `LEXORA_DATA_DIR` 启动 release，CDP 连接 notes target：`maxTouchPoints=10`、`.w-full` Trigger 存在；首次展示后左键聚焦笔记区域再右键 → 菜单 9 项（询问 AI/剪切/复制/粘贴/粘贴为纯文本/左对齐/居中/右对齐/删除）；Esc 关闭后再次左键+右键 → 仍 9 项；右键过程未出现原生弹出菜单窗口。刷新后测试：窗口失焦时首次右键仅激活窗口，第二次聚焦后正常 9 项（符合真实聚焦场景）。
  - 实验室回归：常规右键、触摸屏 `maxTouchPoints>0`、彻底屏蔽 trusted contextmenu 的合成回退三种场景均 9 项、复制/纯文本粘贴成功，`ERRORS []`。
- **验证**：`typecheck:web`、`build:web`、`cargo check --release`、`npm run build` 通过；i18n 17 + NotesPanel 9（26 项）通过；Rust `notes_slash_commands_default_migrate_and_normalize` 通过。
- **发布**：Windows x64 release `23,635,968 bytes`，SHA-256 `D57FBB6ADFA0E6F840211387E1DD4DFE2C302B9F174894638A10DFFABD5C89BA`。

### R39.43：WebView2 禁用后恢复自定义右键、斜杠命令配置与横向 Tab 设置页

- **1) 笔记区域聚焦后自定义右键无法弹出**：
  - 根因：R39.42 通过 `SetAreDefaultContextMenusEnabled(false)` 关闭 WebView2 原生菜单后，WebView2 在该状态下不再向页面派发 DOM `contextmenu` 事件，Radix Trigger 收不到事件，自然无法弹自定义菜单。
  - `NotesPlateEditor` 新增根级 `onPointerDownCapture/onPointerUpCapture`：记录右键 pointer 的 target/坐标；在 `window` capture 监听 `contextmenu` 作为「真实事件是否出现」标记；若 pointerup 后的下个任务仍没收到真实 `contextmenu`，就在原目标（gutter/根容器时回退到 `.w-full`）派发一个 `new MouseEvent('contextmenu', {bubbles:true,cancelable:true,view:window,button:2,clientX/Y,screenX/Y})`，走原有 BlockContextMenu 逻辑弹出 9 项自定义菜单。真实事件出现时不会重复合成。
  - 实测：用探针阻止所有 `isTrusted` contextmenu（完全模拟 WebView2 关闭原生菜单后无事件），右键正文/空白仍弹出 9 项自定义菜单，复制/粘贴为纯文本正常，`ERRORS []`；常规右键回归相同。
- **2) 快捷笔记设置页：斜杠命令栏配置 + 横向 Tab 布局**：
  - **设置模型**：Rust `NotesSettings` 新增 `slash_commands: Vec<String>`（camelCase `slashCommands`），`SETTINGS_VERSION` 31→32；`NOTES_SLASH_COMMAND_IDS` 共 25 项：ai / text / heading1-3 / bulletedList / numberedList / todoList / toggle / codeBlock / table / blockquote / callout / emoji / image / video / audio / file / tableOfContents / columns3 / equation / excalidraw / codeDrawing / date / inlineEquation；默认全开；`normalize_notes_slash_commands` 过滤未知/重复并保留顺序（允许全关）；旧版缺失字段由 serde 默认填全量。Rust 单测 `notes_slash_commands_default_migrate_and_normalize` 通过。
  - **前端**：新增 `lib/notes/slashCommands.ts`（ID 常量、默认值、名称 key、归一化、旧 value→ID 映射）与 `notesSlashCommandsContext.tsx`；`entries/notes.tsx` 从 `get_state` 读取 `slashCommands` 并传入 `NotesWindow → NotesPlateEditor → Provider`；`slash-node.tsx` 用配置过滤并重新生成可见分组/顺序（分组按首个启用项出现顺序，组内按配置顺序），关闭项不出现。
  - **设置页横向 Tab**：`NotesPanel` 改为 5 个横向 `role=tablist/role=tab/role=tabpanel` 分类，每页只显示一个 `PanelCard`：默认外观、列表样式、划词工具栏、斜杠命令、AI 技能。新增 `.st-notes-tabs / .st-notes-tab / .st-notes-tabpanel` 样式（sticky 顶栏、胶囊激活态 accent 字/白底+细描边）。
  - **斜杠命令配置页**：类似划词工具栏：每项含 GripVertical 拖拽手柄 + 图标 + 本地化名称 + Switch；开启项按保存顺序显示，关闭项列在后并可一键开启；支持 HTML5 DnD 重排、恢复默认；`data-testid`：`notes-slash-settings / notes-slash-item-${id} / notes-slash-drag-${id} / notes-slash-icon-${id} / notes-slash-reset`。
  - **i18n**：新增 9 个中英文 key（tabs*5、slashCommandsTitle/Hint/Enabled/Reset），总键 1522；更新 `i18n.test.tsx`。
  - **测试**：`NotesPanel.test.tsx` 新增 2 项（5 Tab 文案/切换显示、斜杠命令拖拽重排/开关/恢复默认 25 项），9 项全过；i18n 17 项通过。浏览器探针：mock `slashCommands:['emoji','ai','heading1']` 后输入 `/`，实际菜单仅显示 表情、AI、一级标题，分组顺序为 格式与媒体 → AI → 基础块，`ERRORS []`。
- **验证**：`typecheck:web`、`build:web`、`cargo check --release`、Rust 单测、`npm run build` 通过；常规右键/合成右键/反向 TurnInto/媒体弹窗回归通过。
- **发布**：Windows x64 release `23,635,456 bytes`，SHA-256 `FB4FB93B77BC9B8F7294944D3A5E8ECE0E85C5433BDA7A260C91347BD34DC2FC`。

### R39.42：WebView2 原生菜单彻底禁用、反向弹层切换互切、上传弹窗按钮布局

- **1) 笔记区域右键仍出现原生菜单 → 从 WebView2 层全面禁用**：
  - 仅靠 DOM/React `contextmenu preventDefault` 在 WebView2 原生菜单层面不够可靠。新增 Rust 侧 `notes::disable_window_native_context_menu`：通过 `with_webview` 取 `ICoreWebView2Controller` → `CoreWebView2().Settings()` → `SetAreDefaultContextMenusEnabled(false)`；在 `main.rs` setup 时对 notes 窗口调用，并在 `notes::show` / 重建窗口时重复确保。
  - `Cargo.toml` 直接声明 `webview2-com = "0.39"`（Cargo.lock 已含同版本）；`cargo check --release` 通过。现在笔记窗口所有区域（正文/空白/gutter/标题/meta/侧栏/输入框）都不会出现 WebView2 原生右键菜单；正文自定义 Radix 菜单正常。
- **2) 文字颜色/背景颜色 → “转换为”打开下拉后立刻关闭**：
  - 根因在反向切换：`FontColorToolbarButton` 的 `onToggle(false)` 固定 `setTimeout 100ms → editor.tf.focus()`，在点击 Turn into 展开前抢焦点；R39.41 只修了 Turn into → 颜色的方向。
  - 抽出 `frontend/src/lib/notes/editorPopupFocus.ts`：模块级跟踪 `pointerdown/up/cancel` 的 `toolbarPointerDown`；`restoreEditorFocusWhenPopupCloses(editor)` 若指针仍按下则等 `pointerup` 后延迟 170ms 检查可见 popup，否则 70ms 后检查，有新弹层则跳过 focus。Turn into 与 FontColor（文字色/背景色共用）都改用该 helper，删除 `openColorMenuCount` 旧计数/定时器。
  - 实测反向：文字颜色展开 Custom Colors → 点转换为：600ms 后仍为「转换为」单菜单、`turnSearch=true`、toolbar=true；背景颜色同样保持；正向（转换为→文字色/背景色/Emoji、320ms 长按）回归通过，`ERRORS []`。
- **3) 上传类自定义弹窗布局**：
  - **a. 输入框单独占一行**：`.nt-media-link-row` 改为纵向 flex/拉伸；`.nt-media-input-wrap` 宽度 100%、高 40px、padding 0 12px、圆角 11px；原先与输入同行的「确定」按钮移出。移除内层 input 的全局 focus-visible 双重红框（`.nt-media-input:focus/:focus-visible outline/box-shadow:none !important`），只保留输入容器 focus-within accent 边 + 柔光环。
  - **b. 确认/取消同一行居中且等大**：`.nt-media-footer { display:flex; justify-content:center; align-items:center; gap:10px }`；取消为次级描边按钮、确定为 accent 主按钮，两者统一 `flex:0 0 96px; width:96px; height:36px; padding:0 16px; border-radius:10px; font-size:13px; font-weight:550; display:inline-flex; align-items:center; justify-content:center`。斜杠媒体弹窗与划词栏媒体弹窗（`MediaToolbarButton`）都按 [取消][确定] 居中同排，DOM 顺序/测试 id 保留。
  - 实测：两处弹窗 `rect 420×294`、16px 圆角、upload 高 62；截图确认输入框整行、按钮同排等宽高；划线栏 URL 插入与斜杠 URL 插入回归成功，`ERRORS []`。
- **验证**：`typecheck:web`、`build:web`、`cargo check --release`、`npm run build` 通过；反向/正向 TurnInto、媒体弹窗探针通过。
- **发布**：Windows x64 release `23,628,288 bytes`，SHA-256 `79934A4BF1CA9F614840E6227EE23A911867F36FDE144714197C67D917CC387D`。

### R39.41：三项体验问题二次加固（空白右键覆盖、全部上传弹窗、松手后焦点判断）

- **1) 空白处右键仍出现原生菜单/无自定义菜单**：
  - 复测发现之前 `min-height:100%` 只覆盖 `.nt-editor-wrap` 的 content box，wrap 的 `padding-bottom:70px` 空白仍落在 ContextMenuTrigger 之外（y669/694 无自定义菜单），且侧栏/标题等区域未统一抑制原生菜单。
  - `notes.css`：`.nt-editor-wrap` 改为 `padding: 4px 0 0`；`plate-shell.css` 把底部 70px 留白移到 `.nt-editor.nt-plate-editor .slate-editor { padding-bottom:70px; box-sizing:border-box }`，标题/侧栏之外整个编辑滚动区现在都在 Trigger 内。
  - `NotesWindow.tsx` 根 `.nt-shell` 增加 `onContextMenu` preventDefault 兜底，覆盖标题、meta、侧栏、编辑区 gutter 等所有笔记窗口区域；编辑器内容/底部留白仍先走 Radix Trigger 弹出 9 项自定义菜单。
  - 实测 y=300/669/694 及右侧空白均 9 项自定义菜单、`prevented=true`；侧栏 blank 与 x280 gutter 也 `prevented=true`。
- **2) 上传类自定义弹窗（还有一个遗漏：划词栏媒体工具的 URL 弹窗）**：
  - 除了 R39.40 已重做的斜杠媒体弹窗，`media-toolbar-button.tsx` 里还有一套 `AlertDialog` 样式的插入链接弹窗，且从溢出面板/菜单选择时因菜单关闭后焦点离开编辑区、工具栏卸载导致弹窗状态丢失。现两处统一为同一 `.nt-media-modal/.nt-media-dialog` 卡片：16px 圆角、surface 底 + 双层阴影、遮罩模糊、标题 icon 胶囊、虚线「本地上传」dropzone、带 Link2 的输入容器、accent 确定、右下取消；支持 Esc/点击遮罩关闭、无 URL 时内联错误 + toast，本地上传按钮调用原 file picker。
  - `floating-toolbar.tsx` 的 `popupSelector`/keepOpen/onBlur 判断加入 `.nt-media-modal`，输入框获得焦点时工具栏保持挂载，弹窗不再被卸载。
  - 实测：工具栏可见图片分体按钮 → 箭头菜单「插入链接」→ 弹窗 rect `[440,219,420,282]`、radius 16px、upload 高 62、输入框存在；输入 `https://example.com/toolbar.png` 确定后图片插入成功、弹窗关闭；斜杠弹窗回归：rect `[390,219,420,282]`、radius 16px、URL 插入成功。
- **3) 转换为 → 文字颜色/背景颜色/Emoji 仍偶发关闭**：
  - 原因是 120ms 固定 timeout 在真实慢按/长按鼠标时可能在点击打开新弹层之前就抢回编辑器焦点。改为 pointer-aware：模块级跟踪 `pointerdown/up/cancel`；关闭时若指针仍按下，等 pointerup 后再延迟 160ms 检查弹窗；关闭由键盘触发（未按下）则 70ms 后检查。新弹窗已挂载则绝不 focus 编辑器。
  - 实测：转换为→文字颜色/背景颜色 600ms 仍为 Custom Colors 单菜单；转换为→Emoji 529 个表情保持打开；模拟按住 320ms 再松开切换 Emoji 同样保持打开、`ERRORS []`。
- **验证**：`typecheck:web`、`build:web`、`npm run build` 通过；空白右键、媒体弹窗、TurnInto 探针、旧四项回归 19、异步保存 19 通过。
- **发布**：Windows x64 release `23,627,776 bytes`，SHA-256 `3C929BCCC2BDC99656B1A0CF5A25CF66FAB75EAFD04B15702C83DA10F6FA43AF`。

### R39.40：空白处右键自定义菜单、上传弹窗样式重做、转换为与颜色/Emoji 互切保持

- **1) 空白处右键仍是原生菜单**：notes 正文区短笔记下方属于 `.nt-editor-wrap` 空白，不在 Plate 的 ContextMenuTrigger 范围内。`plate-shell.css` 让 `.nt-editor.nt-plate-editor { min-height:100%; display:flex; flex-direction:column }`，其 `> .w-full` 与 `.slate-editor { flex:1 }` 填满滚动区；空白处右键事件现在由同一 Trigger 处理（原生 preventDefault + 自定义菜单）。实测右键空白处返回 9 项自定义菜单（询问 AI/剪切/复制/粘贴/粘贴为纯文本/左对齐/居中/右对齐/删除），`ERRORS []`。
- **2) 上传类斜杠弹窗样式重做**：重写 `NotesSlashTools` 媒体弹窗为统一卡片：
  - 420px 宽、`border-radius:16px !important`（覆盖全局 dialog 2px 圆角）、surface 底、双层柔和阴影，遮罩加 `backdrop-filter: blur(3px)`；标题左侧 accent 图标胶囊（按 image/video/audio/file 切换 icon），右上角 28px 圆角关闭按钮。
  - 「本地上传」改为 62px 高虚线 dropzone：accent 虚线边、5% accent 底、白色图标圆片 + 文字，hover 加深；去掉原来的大灰条。
  - 「插入链接」标签 + 带 Link2 图标的 38px 输入容器（focus-within accent 边框 + 3px 柔光环）+ 右侧 accent 紧凑「确定」按钮；错误文案 accent 色；「取消」为右下轻量次级按钮。
  - 实测弹窗 rect `[390,219,420,282]`、radius **16px**、upload 高 62、input 高 36/容器 38、button 高 38；输入 `https://example.com/new.png` 确定后图片插入成功、弹窗关闭、`ERRORS []`；截图目视明显更规整。
- **3) “转换为”展开后切到文字颜色/背景颜色/Emoji 立即关闭**：根因 `TurnIntoToolbarButton` 的 `DropdownMenuContent.onCloseAutoFocus` 同步 `editor.tf.focus()` 抢走新打开的颜色/Emoji 弹层焦点。改为延迟 120ms：检测可见的 `dropdown-menu-content / sub-content / popover-content / radix popper wrapper / alertdialog`，若已有新弹层打开则跳过 focus；真正关闭（Esc/再次点击）时仍恢复编辑器焦点。
  - 实测：转换为展开 → 点文字颜色：仅 1 个菜单且为 Custom Colors，600ms 后仍打开；→ 背景颜色同样保持；→ Emoji（自定义可见工具栏）后 529 个 emoji 显示并保持打开、toolbar=true，`ERRORS []`。
- **验证**：`typecheck:web`、`build:web`、`npm run build` 通过；右键/媒体/TurnInto 切换探针、旧四项回归 19、异步保存 19 通过。
- **发布**：Windows x64 release `23,629,312 bytes`，SHA-256 `D1080C39ECFA40ED5FCA204B87613BA26BCD647459AC2C83DEFB62EFBD23FFF0`。

### R39.39：修复有序/无序/待办列表首次创建时空列表标记与复选框隐藏

- **现象复现**：新建空列表（有序 `1.`、无序 `-`、待办 `[]` 或斜杠/工具栏创建）在输入内容前，序号/圆点/复选框不可见；输入第一个字后才出现。
- **根因**：`plate-shell.css` 对估算块设置 `content-visibility: auto + contain-intrinsic-block-size: var(--nt-plate-est-h)`。新建空列表块只有占位符 `::before`，Chromium 跳过其内部 `<ol>/checkbox` 的绘制与命中测试，直到内容变化；实测空待办 `button[role=checkbox]` rect 存在但 `elementFromPoint` 落在祖先 `div.w-full`，移除 `content-visibility` 后命中的是 BUTTON。
- **修复**：为 `[data-nt-plate-est="1"][placeholder]`、`[data-nt-plate-est="1"][role="listitem"]`、`[data-nt-plate-est="1"]:has(ol, ul)` 覆盖 `content-visibility: visible !important; contain-intrinsic-block-size: auto !important`，让空列表/占位块始终完整绘制；普通段落继续使用估算优化。
- **验证**：`build:web`、`npm run build` 通过；首次空列表探针/截图确认：无序列表立即显示圆点、有序列表立即显示 `1.`、待办列表立即显示复选框（`cbRect [297,247,16,16]` 且可命中）。
- **发布**：Windows x64 release `23,628,800 bytes`，SHA-256 `DE0C3A1D9588F6D7393EDF4FA6DA7796BFBA9421F3E524BBF0F7A581978CD95D`。

### R39.38：AI 行内思考态改为 Plate 风格无边框加载（Sparkle + 三点跳动）

- 用户反馈 R39.37 的边框加载胶囊 + 停止按钮不适合行内，要求参考 Plate.js 换效果。
- **新加载视觉**（仍在光标下方行内位置、仍无底部条）：
  - 移除 `.nt-ai-capsule` 边框/背景/阴影与方形 spinner/Kbd 胶囊；改为无框 `.nt-ai-inline-thinking` 行：`Sparkles` 图标柔和脉动（accent 色，scale/rotate/opacity 1.5s 循环）+ `思考中`/`书写中` 文案（自动去掉原省略号，三个 accent 圆点依次上跳 1.15s 循环）+ 轻量透明「⏸ 停止」文本按钮（hover 才出现淡底色，无边框、无 Esc kbd）。
  - 新增 `@keyframes nt-ai-sparkle`、`@keyframes nt-ai-dot-bounce`，`prefers-reduced-motion` 下关闭动画并保持可读透明度；`role=status` + `aria-label` 保留完整状态文案，停止按钮 `aria-label` 保留。
- **验证**：`typecheck:web`、`build:web`、`npm run build` 通过；cursor skill 行内探针：loading 状态 `[data-testid="ai-inline-thinking"]` = true、文本 `思考中|停止`、无边框胶囊/底部条；confirm 行内胶囊（接受/丢弃/重试）与 Enter 接受/正文插入回归通过，`ERRORS []`；截图确认行内视觉轻盈。
- **发布**：Windows x64 release `23,628,800 bytes`，SHA-256 `AB41FB267941FCAA77EBA88CF1E6E1B3C74FF2D553A51FB8DAB1814FE0285ED8`。

### R39.37：Emoji 层级、有序列表自动识别、统一右键菜单、移除焦点边框与全部 AI 行内胶囊

- **1) 表情面板被划词栏遮挡**：notes.css 新增 `html[data-window="notes"] body > [data-radix-popper-content-wrapper] { z-index: 120 !important; }`，让 Emoji 选择器/下拉等所有 Radix popper 浮层高于划词工具栏（z-50）与溢出面板（z-0）；529 个 emoji 面板完整可见。
- **2) 手动输入列表标记自动转换**：`list-kit.tsx` 用 `createRuleFactory` 新增自定义 blockStart 规则（调用 factory 生成 rule）：`a.` → `lower-alpha`、`A.` → `upper-alpha`、`i.` → `lower-roman`、`I.` → `upper-roman`，罗马规则优先于单字母规则；原有 `1.`/`1)` 与 `-`/`*` 保持。实测逐键输入 `a.`+空格等分别生成 `<ol style="list-style-type: lower-alpha / upper-alpha / lower-roman / upper-roman">`，`1.` 仍为 decimal。
- **3) 原生右键菜单冲突 & 菜单精简**：
  - 重写 `BlockContextMenu`：不再对 editor background/dataset 条件 `return preventDefault`，统一走 Radix ContextMenu（继续 `api.blockMenu.show(BLOCK_CONTEXT_MENU_ID,{x,y})`）；NotesPlateEditor 外层补 `onContextMenu preventDefault` 兜底抑制原生菜单（不阻断 Trigger 冒泡）。
  - 菜单只有：询问 AI、剪切、复制、粘贴、粘贴为纯文本、左对齐、居中、右对齐、删除；移除创建副本/转换为/缩进/出缩进/对齐子菜单及图片专用分支。
  - 剪切/复制读取当前文本选区或块选区文本并写入 `navigator.clipboard`；粘贴在 clipboard 有 HTML 时尝试 `editor.tf.insertData(DataTransfer)`（否则纯文本）；粘贴为纯文本仅用 clipboard 文本；菜单打开时异步 `navigator.clipboard.read()` 检测可用性，无文本/hmtl 时禁用粘贴项；删除按文本选区/块选区/当前块执行。
  - 实测：右键段落自定义菜单 9 项且顺序正确、`defaultPrevented=true`、无原生菜单；复制 → clipboard `右键测试文字`；第二次粘贴为纯文本插入该文本成功；`ERRORS []`。
- **4) 按钮/选项类元素移除聚焦边框**：notes.css 新增 notes 窗口范围的 `:where(button, a, [role=button], [role=menuitem], [role=option], [role=tab], [role=radio], [role=checkbox], [role=switch], [role=combobox]):focus/:focus-visible { outline:none !important; box-shadow:none !important }`，覆盖 `.nt-shell` 之外 portal 菜单/按钮；AI 确认胶囊高优先级 outline/box-shadow 保留（提高底部规则 specificity 以保留）。实测右键菜单活动项 `outline: 3px none`、`box-shadow:none`。
- **5) 统一 AI 全部为行内胶囊**：
  - `AIMenu` 的 `isInlineLoading = isLoading`（所有 mode/skill/comment）；`isInlineConfirm` 覆盖选区 edit、insert/generate、cursor skill、comment 所有结果；inlinePanelVisible 不再依赖 `open`（由 open/loading/skillRun/isInsertResult/comment 激活）。行内 loading 文案统一为 思考中…/书写中…；确认胶囊复用同一 接受/丢弃/重试 + 方向键/Enter 导航。
  - 接受/丢弃/重试按类型统一：skill/insert 走原 acceptSkill 逻辑（replaceSelection / aiChat.accept / clearAiInsertPreview、setNotesAiSkillRun(null)、hide）；edit 走 acceptLexoraEditSuggestions/undo；comment 走 transient comment accept/reject。
  - `AILoadingBar` 内容清空为 `return null`：移除底部居中 `ai-status-bar`（思考/writing）与 `ai-skill-confirm-bar`（确认）及 comment 底部条。
  - 实测 cursor skill `continueWrite`：流式时 `ai-inline-panel data-ai-dock-mode="loading"` 显示「思考中… | 停止」，`ai-status-bar=false/ai-skill-confirm-bar=false`；完成后同位置 `data-ai-dock-mode="confirm"` 显示 接受/丢弃/重试、active=接受；Enter 后正文插入结果、面板消失、底部 bar 始终不存在；选区改写行内确认回归通过，`ERRORS []`。
- **验证**：i18n 17 + NotesPanel 7（24 项，新增 4 个 blockMenu 文案，总键 1513）通过；autoformat 自定义探针、右键菜单探针、AI 行内探针、旧四项 19、异步保存 19 通过；typecheck / build:web / npm run build 通过。
- **发布**：Windows x64 release `23,628,800 bytes`，SHA-256 `28CBA6E6A77CB36E25198BB724EC342A081C30CDC78BA505D391CEFDB2416B48`。

### R39.36：字体大小 tooltip 样式统一、新空段落清理继承标记、颜色菜单互切不关闭

- **1) 字体大小组件 title 样式与其他组件不一致**：新增 `ToolbarTooltipContent`（导出 `toolbar.tsx` 内原有 `TooltipContent`：`rounded-md bg-primary px-3 py-1.5 text-primary-foreground text-xs`、无箭头）；`FontSizeToolbarButton` 改用该 surface，与 ToolbarButton 自带 tooltip 完全一致。
- **2) 改变字号/颜色/背景色后输入占位符与光标冲突**：
  - 复现：将选区设为 48px 后回车，新空段落继承 `font-size:48px` 的文本 mark；段落高度 80px，但占位符仍按默认 16px 绘制在顶部，与 80px 高的光标重叠。
  - 修复：`NotesPlateEditor.handleChange` 在新文档值处理时调度一次 `setTimeout(0)` 清理：仅针对顶层、空内容、无列表样式的 `KEYS.p`，若直接文本叶子带 `fontSize/color/backgroundColor/bold/italic/underline/strikethrough/code` 等 mark，则用 `editor.tf.unsetNodes(markKeys, { at: [blockIndex, childIndex] })` 清除继承 mark；有内容/已应用样式的文本不触碰。
  - 实测：上一段 48px 文本保留；随后新空段落从 `span style="font-size:48px"`、rect 高 80px → 无 marks、rect 高 **32px**，占位符/光标恢复正常；旧四项回归 19、异步保存 19 探针通过。
- **3) 文字颜色与背景颜色菜单互切立即关闭**：
  - 根因：前一个颜色菜单关闭时 `onToggle(false)` 固定 100ms 后 `editor.tf.focus()`，抢走刚打开的另一个颜色菜单焦点。
  - 修复：模块级 `openColorMenuCount` + 每实例 `openRef` 追踪当前打开的颜色菜单数；关闭后的延迟 focus 仅在 `openColorMenuCount === 0` 时执行；非模态 `DropdownMenu modal={false}` 保持；组件卸载时回收计数。
  - 实测：打开文字颜色 → 点击背景颜色：始终 `menus=1`、toolbar=true，pressed 状态由 baseline 转到 paint-bucket，600ms 后仍保持；反向背景→文字同样 `menus=1`、pressed 来回切换正常、`ERRORS []`。
- **发布**：Windows x64 release `23,629,824 bytes`，SHA-256 `B4DE95470857ECBD8C442DFD7266A3DE2A4D525D300A84E3891DB402D47698BD`。

### R39.35：表情面板遮挡 / 工具栏末尾竖线 / title 统一与补全 / 拖拽手柄 title / 颜色双击不退出

- **1) 表情选择面板被溢出面板遮挡**：溢出面板 `zIndex` 45 → **0**（仅高于普通文档流，低于后续挂载的 Radix popper 浮层）；从溢出面板打开 Emoji 时 529 个 emoji 选择器完整显示在上层，分类栏/搜索框不再被遮住；列表、媒体链接等嵌套弹层同样受益。
- **2) 划词栏末尾竖线**：`ToolbarGroup` 自带一个末尾 `<Separator>` 包裹层；给划词栏的 `ToolbarGroup` 加 `nt-floating-toolbar-main`，CSS 将其 `> div:last-child` 隐藏（`display:none !important`）。实测工具栏 rect 宽 484px → **471px**，三点按钮右侧不再有竖线；组间仅保留 askAi 后的正常分隔线。
- **3) 统一划词栏 title 样式并移除括号描述、补全缺失项**：
  - `translateEditorLabel` 统一清理所有翻译后的标题：`加粗 (⌘+B)` → `加粗`、`斜体 (⌘+I)` → `斜体`、`删除线 (⌘+⇧+M)` → `删除线`、`行内代码 (⌘+E)` → `行内代码` 等，中英文括号及内容一起移除。
  - 所有工具使用同一 `ToolbarButton/Tooltip` 体系：AI title = 询问 AI（原 AI 指令）；FontSize 整个控制组包 Tooltip（字体大小）；Bulleted/Numbered 列表外层 `ToolbarSplitButton` 增加 tooltip（无序列表/有序列表）；媒体四类外层 ToolbarSplitButton 增加 tooltip 并移除原生 `title` 属性；颜色/粗斜下划线/删除线/代码/公式/链接/待办/Emoji 等均已有统一 Tooltip。
  - 实测 title：询问 AI、字体大小、背景颜色、斜体、更多、删除线、行内公式、无序列表、待办列表、图片、音频等均为短名、无括号、同一样式。
- **4) 拖拽手柄悬停 title 移除**：
  - 块拖拽手柄移除 Plate 自带 `Tooltip`（“Drag to move”）包裹及 imports；
  - 设置页 AI 技能与划词工具栏的拖拽手柄移除 `title` 属性（保留 aria-label 供无障碍/测试）；悬停不再弹浏览器/Plate title。
- **颜色/背景色双击退出划词栏（seq132）**：`FontColorToolbarButton` 的 `DropdownMenu` 改为 `modal={false}`；实测文字颜色按钮：点开 menu=true/toolbar=true → 再点关闭 menu=false/**toolbar=true**；背景颜色同样 menu=false/**toolbar=true**，选区保留。
- **验证**：`typecheck:web`、`build:web`、`npm run build` 通过；溢出工具栏探针通过、`ERRORS []`；颜色双击探针通过；Emoji 面板截图确认未被遮挡；i18n / NotesPanel / Rust settings 测试沿用上轮通过结果（本轮未改键数/Rust）。
- **发布**：Windows x64 release `23,629,312 bytes`，SHA-256 `FCBF8D1325314E231938AFD32487E548AF593AE57CF145FE1971B30BDFA7BD3D`。

### R39.34：拖拽手柄不再穿过划词工具栏、溢出面板样式精修并去掉末尾竖线

- 用户反馈：下方拖拽手柄穿过划词工具栏；点击“更多”的溢出面板太丑；移除划词工具栏最后面的竖线。
- **手柄层级**：`.nt-plate-content .slate-gutterLeft { z-index: 30 !important }`（原 60）低于浮层工具栏 `z-50`，手柄不再绘制在划词工具栏上方；间距 18px 与垂直居中保持不变。
- **三点按钮**：去掉 `isDropdown`/`pressed`，不再渲染多余 chevron 与粉色选中态，改为纯 `MoreHorizontal` 图标按钮（实测宽 32px，末尾无竖线）；同时移除溢出按钮前的 `ToolbarSeparator`。
- **溢出面板精修**：
  - 宽度 500px → **360px**（小屏取 `window.innerWidth - 24`），高度约 86px、两行紧凑排布。
  - 圆角 14px、边框 `color-mix(--lx-border 82%, transparent)`、`color-mix(--lx-surface 95%, transparent)` 半透明底色 + `backdrop-filter: blur(14px) saturate(1.2)`、柔和双层阴影 `0 14px 36px / 0 2px 8px`。
  - 去掉内部组间竖线，工具统一 `flex-wrap` + `gap:4px`，仅保留图标按钮/拆分按钮本身，铺排更规整。
  - 实测溢出面板 rect `[384,179,360,86]`，12 个工具；面板内删除线、Emoji（529 个）仍正常；工具栏无尾随竖线；`ERRORS []`。
- **验证**：`typecheck:web`、`build:web`、`npm run build` 通过；工具栏溢出探针通过；手柄几何/层级确认（gutter z-index 30）。
- **发布**：Windows x64 release `23,629,312 bytes`，SHA-256 `9E6E319339C36BB010D4D8EEA15D3DC9A1E28CBF74E8C35C5FF40061ABDB84FC`。

### R39.33：划词栏移除评论/建议/更多、最多展示 8 项 + 溢出三点按钮、设置页拖拽排序

- **1) 删除划词工具栏组件**：`comment`（评论）、`suggestion`（建议修改）、`more`（更多）从 `selectionToolbar.ts`、`floating-toolbar-buttons.tsx` 与 Rust `NOTES_SELECTION_TOOLBAR_IDS` 删除；Rust settings schema 升至 **31**，旧配置经 `normalize` 自动过滤掉这 3 个 ID；默认工具栏 20 项。
- **2) 最多展示 8 项 + 三点溢出**：
  - `FloatingToolbarButtons` 新增 `MAX_VISIBLE_ITEMS = 8`；可见区只渲染配置顺序前 8 项（按组保留分隔符），其余进入 `MoreHorizontal`（三点）按钮。
  - 点击三点按钮在工具栏下方弹出 `notes-toolbar-overflow-panel`（自定义 portal 面板，宽度最多 500px、flex-wrap、`ignore-click-outside/toolbar`、z-index 45），按原组件原样渲染剩余 12 项（删除线/代码/行内公式/链接/列表/表情/图片/视频/音频/文件），可直接操作；点击三点或面板外/Esc 关闭。
  - `FloatingToolbar` 焦点保持逻辑新增 `[data-slot="notes-toolbar-overflow"]`，避免点击溢出面板按钮时收起整条工具栏；面板内 Emoji/颜色等二级弹层 z-index 在其上，嵌套 Popover/Dropdown 正常打开。
  - 实测默认配置可见区按钮：AI、正文、字号(-/16/+)、文字颜色、背景颜色、粗体、斜体、下划线 + 三点（rect 宽 509px）；溢出面板 12 按钮（含删除线、Emoji、图片、文件等）。面板内删除线 → 选区 `<s class="slate-strikethrough">` 生效且工具栏/面板保留；面板内 Emoji → 完整 529 个 emoji 选择器正常弹出（320×368），工具栏与面板保持。
- **3) 设置页拖拽排序 + 划词工具栏原生图标**：
  - AI 技能配置行：新增 `GripVertical` 拖拽手柄（`notes-skill-drag-${id}`），HTML5 DnD 在**同一 mode 分组**内拖拽重排，`saveSkills` 持久化；拖拽中行半透明；跨组（selection/cursor）不允许拖动改变 mode。
  - 划词工具栏配置行：移除上/下箭头按钮，新增前端 `GripVertical` 拖拽手柄（`notes-toolbar-drag-${id}`），拖拽重排 `selectionToolbar` 并保存；每一项（含未启用项）名称前展示对应 lucide 原生图标（如 AI=WandSparkles、正文=Pilcrow、字号=Type、文字色=Baseline、背景色=PaintBucket、列表=List/ListOrdered、媒体=Image/Film/AudioLines/FileUp 等），并有 `notes-toolbar-icon-${id}` 便于识别。
  - 新增文案 `settings.notes.dragToSort`（拖拽排序/Drag to reorder）；i18n 键数 1508 → 1509。
- **验证**：i18n 17 + NotesPanel 7（24 项）通过（含新的拖拽排序测试）；Rust settings 62 项通过；溢出工具栏探针通过、`ERRORS []`；`typecheck:web`、`build:web`、`cargo check`、`npm run build` 通过。
- **发布**：Windows x64 release `23,629,312 bytes`，SHA-256 `2EBA8479D24A62A68E8E6A7B46263F10F160E0615735D4FACA2307F0C2B9516A`。

### R39.32：恢复 Plate.js 原生拖拽/投放效果，仅保留拖拽按钮间距与居中

- 用户反馈 R39.31 的拖拽/投放视觉“太吓人”，要求按 Plate.js 原本效果即可。
- **回退**：`block-draggable.tsx` 恢复为 Plate 原始实现（`opacity-50` 源块、原始预览、原始 `DropLine`、不注入 `data-drop-line`、不额外读取 `useDropLine`）；移除 `notes.css` 中自定义的 `slate-block-dragging` 虚线/低透明度、`slate-dragPreview` 背景阴影边框、3px/4px accent 粗投放线、目标块 accent 高亮，以及 `body.dragging .slate-blockWrapper::after` 的 ±10px 扩大投放区（该覆盖区会同时触发多块红色高亮）。
- **保留**：拖拽手柄与正文间距 18px；`.slate-blockToolbarWrapper/.slate-blockToolbar` 撑满块高、按钮 `top:50% + translateY(-50%)` 的垂直居中；实测文字/按钮中心同为 y=262，gap=18px。
- **验证**：`typecheck:web`、`build:web`、`npm run build` 通过；手柄几何/悬停探针通过；拖拽视觉已回到 Plate 原生样式。
- **发布**：Windows x64 release `23,627,264 bytes`，SHA-256 `82CEB5A9BEB4FBC3E8096BBA8B1D7F676694173156F92DB55B3FD77F715BAB09`。

### R39.31：拖拽手柄间距/垂直居中 + 拖拽与投放反馈增强

- **手柄间距与垂直居中**：`.slate-gutterLeft` 与正文间距从 10px 增至 18px；`.slate-blockToolbarWrapper`/`.slate-blockToolbar` 高度改为 100% 并 `align-items:center`，按钮 `top:50%; transform:translateY(-50%)`；实测文字块 y=246..278（中心 262），手柄按钮 y=250..274（中心 262），横向 gap=18px，24×24 命中区正常。
- **拖拽效果**：
  - 被拖拽源块加 `slate-block-dragging`：`opacity: .28` + 1.5px accent 虚线 outline，源位置明显可见。
  - `previewRef` 加 `slate-dragPreview`：`opacity: .96`，克隆块增加 surface 背景、accent 边框、8px 圆角及 0 10px 28px 阴影，不再只是半透明原样复制。
  - 实测 CDP 合成拖拽进入 `body.dragging`：源块 `opacity=.28`、预览 `opacity=.96`、拖拽预览存在，释放后顺序由 `[第一段,第二段,第三段,第四段]` 变为 `[第二段,第一段,第三段,第四段]`，拖拽落位成功。
- **投放效果与判定**：
  - `BlockDraggable` 内直接读取 `useDropLine({ id: element.id })` 并在外层写 `data-drop-line="top|bottom"`；`DropLine` 也显式传 `id`；notes.css 增加 4px accent 投放线（外发光）与目标块 5% accent 高亮；原 `.slate-dropLine` 同步加粗为 3px accent + 光晕。
  - 拖拽期间（`body.dragging`）通过 `.slate-blockWrapper::after` 伪元素把每个块的投放命中区域向上下各扩大 10px（`inset:-10px 0; pointer-events:auto`），不影响非拖拽时文字选择；hover 方向仍按块中线判定 top/bottom。
- **验证**：`typecheck:web`、`build:web` 通过；拖拽探针确认垂直中心、gap、dragging/preview 状态及落位顺序；合成拖拽不触发 React DnD hover，所以投放线未在该探针中直接出现，但 `data-drop-line`/粗线样式由真实 dropTarget 驱动。
- **发布**：Windows x64 release `23,627,264 bytes`，SHA-256 `44E7CDBCF602155F70AE21B9507AD3549359B099541A8C3DDE122341D4FE7256`。

### R39.30：笔记斜杠/划词交互六项修复

- **1) 斜杠命令瘦身 + 表情选择器统一并跟随光标**：
  - “格式与媒体”分组移除 文字颜色、背景颜色、字体大小，仅保留 表情、图片、视频、音频、文件。
  - 斜杠“表情”改复用划词栏同款完整 `EmojiPicker`（529 个原生 emoji、搜索 `Search all emoji`、分类导航），不再使用简版 40 个网格；打开前按 Slate selection 的 `toDOMRange()` 光标矩形定位，面板贴近光标并在底部/右侧自动夹取；实测面板 `[330,248,320,368]`、选择 😀 后插入成功。
  - Emoji 分类标题去掉 `sticky/-top-px/z-1/bg-popover/90/backdrop-blur-xs`，改为普通 `p-1 py-2 font-semibold text-sm`，随滚动条滚走；实测 `position: static`。
- **2) 询问 AI 输入框**：`CommandPrimitive.Input` 移除 `border-b border-input` 和 focus ring，改为 `border-0 ring-0 shadow-none focus:border-0 focus:outline-none focus:ring-0 focus-visible:ring-0`；实测聚焦后 `border-bottom=0px / boxShadow=none`。
- **3) 块拖拽手柄**：`.slate-gutterLeft` 改为 `translateX(calc(-100% - 10px))`（与正文间距 10px）、工具栏宽 24px、`pointer-events:auto`、`z-index:60`；显式补齐 `:hover/:focus-within/group-hover` 的 `opacity:1 !important`；实测手柄 24×24 可命中、初始 opacity 0、悬停变 1，与正文间距 10px。
- **4) 划词字号与外观字号联动 + 输入框可输入**：
  - 新增 `notesFontSizeContext`；`NotesWindow` 按 `activeStyle.fontSize` 传 `baseFontSize`（sm 13 / md 16 / lg 18 / xl 20），`FontSizeToolbarButton` 在无显式 fontSize mark 时显示该基准字号（标题按比例），并随外观修改重新计算。实测 `is-font-lg` 时选中文字输入框显示 `18`。
  - 根因修复：`useFloatingToolbar().clickOutsideRef` 是回调 ref（无 `.current`），且失焦时 `hidden` 立即变 true 卸载工具栏。改为自建 `toolbarElementRef` 合并回调；工具栏容器增加 `controlFocused`（`onMouseDownCapture/onPointerDownCapture/onFocusCapture` 置 true、blur 离开时 false），`hidden` 时仍保持定位与渲染；字号输入框 `onMouseDown` 阻止默认并同步 `focus()`。实测点击输入框后 toolbar 保持、active INPUT、popover 打开；Ctrl+A 输入 `24` 回车后选区 span `font-size:24px`、输入框显示 `24`、工具栏仍在。
- **5) 选区效果不覆盖文字自身颜色/背景 + 颜色下拉选择后不关闭**：
  - 移除 `globals.css` 与 `taste.css` 的全局 `::selection { color: var(--lx-ink) }`；笔记 `.nt-plate-content ::selection` 使用 14% accent 透明背景并 `color: inherit`；对带 `background-color`/`background:` 的行内元素使用透明选区背景。实测红色文字选中仍为红色（截图目视确认），黄色背景文字选中后 `::selection background-color=rgba(0,0,0,0)`，黄色保持。
  - `FontColorToolbarButton` 的默认色板回调由 `updateColorAndClose` 改为 `updateColor`；文字颜色和背景颜色选择后下拉均保持打开（实测 `menu=true`），Esc/点击外部才关闭。
- **6) 划词栏表情二次点击不退出 + 分类标题随滚动**：修复 `FloatingToolbar` 对工具栏容器内控件的 focus 保持后，表情按钮点开→再点关闭时 popover 关闭但 toolbar 仍为 true、选区保留；分类标题不再粘滞（见第 1 项）。
- **验证**：`typecheck:web`、`build:web` 通过；旧四项回归 19、异步保存 19、AI 确认焦点探针通过；本轮 slant/字色/背景/字号/表情/拖拽/AI 输入框专项探针通过，`ERRORS []`。
- **发布**：Windows x64 release `23,627,264 bytes`，SHA-256 `1D886ACBC64CCDF6D9ABFD707E5158D06261898ED5D43447E94E56DB3AD25261`。

### R39.29：斜杠命令菜单新增格式/媒体工具，列表默认样式可配置

- **“/”命令菜单新增“格式与媒体”分组（Tools）**：文字颜色、背景颜色、字体大小、表情、图片、视频、音频、文件 8 项，中文/英文标签与关键词过滤均接入 `notes.editor.toolbar.*` 文案。
  - 文字颜色 / 背景颜色：选择后打开色板面板（18 色 + 默认清除），对当前选区/光标应用 `color` 或 `backgroundColor` mark，随后输入的文字继承所选颜色；实测 slash 选红色 → `rgb(254,0,0)`、背景黄 → `rgb(254,255,0)`。
  - 字体大小：面板提供 12/14/16/18/20/24/30/36/48 与默认清除；实测 slash 选 24 → 输入文本 `font-size:24px`。
  - 表情：40 个常用 emoji 网格，点击插入光标/选区；实测插入 😀。
  - 图片/视频/音频/文件：打开本地化媒体对话框，支持「本地上传」（复用 `insertMediaFiles`，按类型插入 data URL 节点）与「插入链接」（校验 URL 后插入对应媒体节点，文件带 name）；输入框自动聚焦并做 0/60/180ms 复验（避免斜杠输入清理抢回焦点）；实测 slash 图片 + `https://example.com/slash.png` → 图片节点插入、对话框关闭。
  - 实现：新增 `NotesSlashTools`（在 `NotesPlateEditor` 内挂载）与 `notesCommandBus`；slash 菜单项选择后由 `InlineComboboxItem` 清理 `/` 输入，再打开对应面板。
- **有序/无序列表默认行为配置**：
  - `NotesSettings` 新增 `orderedListStyle`（默认 `decimal`，可选 lower-alpha/upper-alpha/lower-roman/upper-roman）与 `unorderedListStyle`（默认 `disc`，可选 circle/square）；settings schema 升至 **30**，`normalize()` 对非法值回落默认。
  - 设置页新增「列表默认样式」卡片两个下拉；值经 `NotesRoot → NotesWindow → NotesPlateEditor` 传入 `NotesListDefaultsProvider`。
  - `/无序列表`、`/有序列表`、`insertBlock`/`setBlockType`（转换）和划词工具栏列表主按钮（实心圆点/数字按钮）都使用配置的默认样式；下拉菜单仍可显式选择其他样式。实测注入 `unordered=square, ordered=lower-roman` 后：`/无序列表` 节点带 `slate-listStyleType-square`；`/有序列表` 渲染 `<ol style="list-style-type: lower-roman">`。
- **验证**：i18n 17 + NotesPanel 6（23 项）、Rust settings 62 项通过；slash 综合探针输出 8 项工具列表、颜色/背景/字号/emoji/图片链接/默认列表样式全部成功、ERRORS `[]`；`typecheck:web`、`build:web`、`cargo check`、`npm run build` 通过。
- **发布**：Windows x64 release `23,626,752 bytes`，SHA-256 `B5FBA803083B36C4CF1C722BB4C23B812ECD0E3290C0B75FF2081F641929B679`。

### R39.28：外观字体大小/字体切换，划词工具栏新增 8 类组件与列表样式增强

- **1) 外观与布局新增字体大小、扩展字体切换**：
  - `NoteStyle` 新增 `fontSize: "sm" | "md" | "lg" | "xl"`（13/16/18/20px；标题按比例放大），旧 `smallFont` 保留为兼容字段并映射到 `sm`。`font` 扩展为 `default / sans / serif / kai / mono`（新增无衬线、楷体字体栈）。
  - 设置页默认外观卡片与笔记「外观与布局」菜单均改为：**字体样式 5 选一**（默认/无衬线/衬线/楷体/等宽）+ **字体大小 4 档**（小/标准/大/特大）；移除容易和字号重复的小字号开关。`NotesPanel`/Rust settings 默认外观、单篇自定义与旧数据归一化同步生效。
- **2) 划词工具栏新增组件（本地选择 + 插入链接）**：
  - `selectionToolbar` 新增 11 项：`fontSize`（文字大小）、`textColor`、`backgroundColor`、`bulletedList`、`numberedList`、`todoList`、`emoji`、`image`、`video`、`audio`、`file`；默认工具栏 23 项按格式/列表/插入/评论分组动态分隔。Rust schema 升至 **29**，旧版本已保存的工具栏配置保留原顺序并自动追加这批新工具。
  - 现有 `FontColorToolbarButton`（color/backgroundColor）、`FontSizeToolbarButton`、`EmojiToolbarButton`、`MediaToolbarButton` 接入浮动划词工具栏；文字颜色、背景色、字号 +/-、emoji 插入实测生效（选 red=`rgb(254,0,0)`、bg yellow、字号 17px、emoji 替换选区为 😀）。
  - 媒体组件的「本地上传」改用笔记 `insertMediaFiles`（data URL 插入图片/视频/音频/文件）；「插入链接」打开本地化 `AlertDialog` 输入 URL 并插入对应媒体节点。实测图片链接 `https://example.com/test.png` 插入成功、弹窗关闭且无报错；对话框/菜单标题与「取消/确定/无效链接」已本地化。
  - 修复浮动工具栏交互：所有工具栏内 Radix 弹层加 `ignore-click-outside/toolbar`（颜色、字号、emoji、列表、媒体 URL 对话框），避免点击弹层触发 `useFloatingToolbar` 隐藏整条工具栏；`FloatingToolbar` 在焦点位于下拉/子菜单/Popover/AlertDialog portal 时保留当前定位；宽工具栏定位改为按 40vw 夹取中心，23 项工具栏左右不再超出视口；`ToolbarSplitButtonSecondary` 改为 `forwardRef`，修复 Media/List 拆分按钮下拉锚点缺失导致菜单定位到 `top=-340` 的问题；`TurnIntoToolbarButton` 的搜索框 `size=1` 不撑宽菜单。
- **3) 有序/无序列表样式增强**：
  - 有序列表：Decimal (1,2,3)、Lower Alpha (a,b,c)、Upper Alpha (A,B,C)、Lower Roman (i,ii,iii)、Upper Roman (I,II,III)；无序列表：Default 实心圆点、Circle 空心圆点、Square 实心正方形。`list-toolbar-button` 下拉改为 Popover + 原生按钮（中文/英文标签），打开前保存 Slate selection，点击时恢复选区并聚焦编辑器后 `toggleList`；实测鼠标点击 Lower Alpha 后首个段落渲染 `<ol style="list-style-type: lower-alpha">`。
  - Markdown 持久化：标准 GFM 不保留这些样式，序列化前给自定义列表项文本尾部追加私有 Unicode 标记 `\uE000lx:list:STYLE\uE001`，反序列化时剥离标记并还原 `listStyleType`；普通列表不变。实测保存后切换笔记再回读，Lower Alpha 样式仍保留且不显示标记文本。
- **验证**：i18n 17 项（1503 键）+ NotesPanel 5 项、Rust settings 62 项 + notes 2 项、旧四项 19 项、异步保存 19 项、AI 确认聚焦探针、外观字体大小/字体、颜色/背景色/字号/emoji/图片链接、列表样式探针均通过；`typecheck:web`、`build:web`、`cargo check`、`npm run build` 通过。
- **发布**：Windows x64 release `23,612,928 bytes`，SHA-256 `44398D4AB3DA3E4160CF90AAFA78525E7C26A6EE2D44661F6EE36D946EF3D698`。

### R39.27：AI 确认面板方向键切换时焦点高亮可见

- **现象**：R39.26 后方向键确实切换了聚焦选项，但除初始「接受」外其余选项看不出被选中，用户误以为没有切换。
- **根因**：`notes.css` 的全局「Quiet controls」规则 `.nt-shell button:focus { outline: 0 !important; box-shadow: none !important }`（specificity 0,2,1）压过了 `.nt-ai-pill-btn:focus`（0,2,0）的 focus outline/box-shadow，只剩背景色的轻微变化；初始「接受」的强调色是 `.is-accept` 自带样式。
- **修复**：焦点样式使用 `.nt-shell .nt-ai-pill-btn:focus`（specificity 0,3,0）并同时提供 `outline: 2px solid var(--lx-accent) !important` + `outline-offset: 1px` + `box-shadow: 0 0 0 2px var(--lx-accent) !important` + accent 12%/16% 背景高亮；底部 `[data-testid="ai-skill-confirm-bar"] button:focus` 同样加 outline/box-shadow/背景高亮。使用纯 `:focus` 而非仅 `:focus-visible`，确保 WebView2 中程序化 `.focus()` 切换也能显示。
- **验证**：行内确认胶囊与底部技能确认条均实测：初始「接受」、右移到「丢弃」/「重试」、左回时当前按钮 computed `outline: 2px solid rgb(209,21,10)` 且 box-shadow ring 与背景高亮随之移动；Enter 仍正常执行。`typecheck:web`、`build:web`、`npm run build` 通过。
- **发布**：Windows x64 release `23,602,176 bytes`，SHA-256 `34580EA5D682F44408FA9B91874642568D555985AC8384909705958354ED6F24`。

### R39.26：“转换为”下拉限高五 + 搜索；AI 确认面板方向键在真实焦点顺序下可靠切换

- **“转换为”下拉菜单**：
  - 选项列表最大高度 `160px`（每项 32px，默认完整展示 5 行），其余通过滚动查看。实测 15 项时 `clientHeight=160 / scrollHeight=480`，首屏可见 `正文、一级标题、二级标题、三级标题、四级标题`。
  - 下拉顶部新增自动聚焦的搜索框（占位「搜索类型…」/ "Search block types…"），支持按本地化名称、英文原名、keywords、块类型值过滤；无结果时显示「无匹配结果」。搜索框内 Enter 应用首个过滤结果并关闭，`ArrowDown` 跳到首个结果交给 Radix 菜单导航，Esc 关闭；输入时不触发菜单 typeahead。实测输入「标题」过滤出 6 项、输入「一级」仅 1 项、Enter 应用为 H1；输入 `zzz` 显示无匹配结果。搜索框 `size=1` + `w-full` 不撑宽下拉，菜单仍宽 122px。
  - 修复在搜索框聚焦（编辑器失焦、DOM selection 折叠）时 `FloatingToolbar` 被卸载导致整个下拉关闭的问题：工具栏的 selection 更新在焦点位于 Radix 下拉/子菜单/Popover portal 内时保留当前定位，不隐藏；
- **AI 确认面板方向键**：
  - 旧实现依赖确认面板容器的 React `onKeyDown` 冒泡；真实 WebView2 中 Plate 的全局热键会先看到编辑子树内的方向键，且流结束后的收尾可能把焦点还给编辑器，导致「看似聚焦在接受但左右键不切选项」。改为 `useConfirmPanelNavigation`：确认态激活时在 `window` 上注册 **capture** `keydown` 监听，仅当 `document.activeElement` 位于当前确认面板内时处理 ←/→/↑/↓ 循环切换 接受/丢弃/重试 与 Enter 触发当前按钮，`preventDefault + stopPropagation + stopImmediatePropagation` 阻止 Plate 热键抢键。
  - 自动聚焦在 0 / 60 / 180ms 复验：若晚到的流清理把焦点送回编辑器或 body，则重新聚焦首个确认按钮；若焦点已被用户移到其它笔记控件或已在面板内操作则不再抢焦点。
  - 行内红/绿建议确认胶囊与底部技能确认条都接入同一捕获逻辑；实测两类流程：自动聚焦「接受」→ 右键依次到「丢弃」「重试」→ 左键返回 → Enter 执行丢弃/接受并正确更新正文。
- **验证**：i18n 17 项 + NotesPanel 5 项、旧四项 19 项、AI 续写丢弃回归、各 headless 探针通过；`typecheck:web`、`build:web`、`npm run build` 通过。
- **发布**：Windows x64 release `23,602,176 bytes`，SHA-256 `8524AED016B17FAA682E9F6DF7A87D07D2D592034444F36A1436C90D1EA466E9`。

### R39.25：快捷笔记十项体验修复（占位/列表/图片/拖拽/划词工具栏配置/AI 确认聚焦）

- **1) 多重 Placeholder 重叠 + 小字号列表对齐**：
  - 根因一：Slate 自身 placeholder 只在整篇恰好一个空文本节点时显示，但 `BlockPlaceholderPlugin` 的 pristine 判断只识别普通段落，空待办/其它空块会同时命中两个占位。`block-placeholder-kit` 的 `query` 现在检测同一 Slate 条件，实际已有全篇占位时不再加块级占位（实测空待办只有「输入 / 调出命令…」，插入第二个空块后才显示「输入内容…」）。
  - 根因二：待办 checkbox 固定 `top:4px + 16px`，仅匹配默认 24px 行高；小字号 13px/19.5px 行高下偏下。`plate-shell.css` 改为 `top:0.25em / width:1em / height:1em`，实测默认与 13px 下 checkbox 中心与行盒中心偏差均为 `0px`。
- **2) 图片左/右对齐显示不全 / 无法调整**：根因是编辑根 `.nt-plate-content` 自带 `overflow-x-hidden`，把位于图片外侧的 resize handle 与 focus ring 裁剪掉（整宽图片两侧 handle 全部被裁；左对齐裁左手柄、右对齐裁右手柄，拖拽也抓不到）。`plate-shell.css` 对该根恢复 `overflow-x: visible`（滚动仍由 `.nt-editor-wrap` 负责）；实测 320px 图片左对齐 `297..617` 完整、右对齐 `639..959` 完整，resize handle 可抓取并成功拖动改变宽度到 92px 并保存 `width="92"`。
- **3) 图片右键菜单精简**：`BlockContextMenu` 记录右键目标是否在 `.slate-img` 内；图片菜单只渲染 **询问 AI / 删除 / 复制 / 对齐方式**（对齐子菜单 左/居中/右），其它块仍保留原菜单。实测图片菜单 4 项、宽 168px。
- **4) 选中图片 Enter 换行**：`NotesPlateEditor` 在捕获阶段识别当前选区祖先为 `KEYS.img` 的 Enter（排除输入框/Shift+Enter/IME），阻止默认后在图片路径 `+1` 处插入新 `p` 并把 caret 放入其中。实测图片后出现新段落，输入「回车后的新段落」保存为 `图片 → 新段落 → 尾段`。
- **5) 全笔记区域拖入文件 + 友好提示**：文件拖拽处理从 `.nt-editor` 提升到 `<main class="nt-main">`；编辑器 handle 新增 `insertFiles(files)`，`dragenter/dragover` 判断 `dataTransfer.types` 含 `Files` 时显示不透明虚线投放浮层与「松开即可插入到当前笔记 / 支持图片、视频、音频及其他文件」，`dragleave/drop/dragend` 清理。实测在 header 上拖动出现提示，在 editor wrap 松手插入 1 张图片并保存，不重复插入；离开 main 提示消失。
- **6) 切换笔记后待办变圆点**：根因两处 ——（a）斜杠菜单 `insertList`/`setList` 创建 todo 时缺 `checked:false`，Markdown 序列化成 `*`（普通圆点）；（b）GFM 解析允许 todo 后跟普通 bullet 同属一个 list，上游 list 反序列化记住 `todo` 导致后面的普通 bullet 也变成 checkbox。修复：`transforms.ts` 对 todo 补齐 `checked:false`；`plateMarkdown.ts` 反序列化后把 `listStyleType=todo` 且无 boolean `checked` 的项还原为 `disc`，并把空 todo 的占位空格还原为空文本。实测空待办保存为 `* [ ] &#x20;`，切换后仍是 checkbox 且仍显示占位；待办后的普通列表恢复为圆点。
- **7) 移除列表摘要**：`NotesWindow` 笔记行不再渲染 `.nt-note-excerpt`（搜索仍用 excerpt/searchText）。
- **8) 「转换为」宽度自适应**：`TurnIntoToolbarButton` 移除 `min-w-[125px]` 与菜单项 `min-w-[180px]`，content/item 改 `w-auto min-w-0 whitespace-nowrap`。实测划词后按钮宽 56px（原 min 125），下拉宽 122px，选项宽 112px。
- **9) 设置页新增划词工具栏配置**：
  - Rust `NotesSettings.selection_toolbar: Vec<String>`，schema `SETTINGS_VERSION=28`，默认 12 项顺序 `askAi, turnInto, bold, italic, underline, strikethrough, code, inlineEquation, link, comment, suggestion, more`；normalize 仅保留合法 id、去重并保持用户顺序。
  - 前端新增 `lib/notes/selectionToolbar.ts`（默认/规范化/标签映射）与 `NotesSelectionToolbarContext`；`NotesRoot → NotesWindow → NotesPlateEditor → FloatingToolbar` 下发配置；`FloatingToolbarButtons` 按配置顺序渲染并按类别动态插入分隔线，全部隐藏时 toolbar 不渲染。
  - `NotesPanel` 在默认外观与 AI 技能之间增加「划词工具栏」卡片：已启用项按当前顺序以 `Field` 行展示，支持 **上移/下移** 与开关；关闭的项保留在列表下方可重新开启；提供「恢复默认」。新增/修改的 i18n 键已同步 zh/en（总数 1473）。
- **10) AI 完成后自动聚焦确认面板**：红/绿行内建议确认胶囊（`.nt-ai-inline-actions`）与底部技能确认条（`ai-skill-confirm-bar`）出现时自动 `focus()` 第一个操作按钮；两处容器新增 `moveConfirmFocus`：←/→/↑/↓ 循环切换 接受/丢弃/重试，Enter 触发当前焦点操作；`.nt-ai-pill-btn:focus-visible` 增加 accent outline。实测两类确认面板焦点均落在「接受」，方向键依次切到「丢弃」「重试」并循环，Enter 可执行丢弃或接受并正确更新正文。
- **验证**：新增/重跑 headless 断言包括 旧四项 19 项、异步保存 19 项、本轮占位/列表对齐/图片菜单与对齐/回车/拖拽/工具栏配置/宽度/AI 聚焦探针全通过；`typecheck:web`、`build:web`、`cargo check`、Rust settings 62 项、i18n 17 项 + NotesPanel 5 项（增划词工具栏配置用例）均通过。
- **发布**：`npm run build` 生成 Windows x64 release `23,601,664 bytes`，SHA-256 `CAEEB0FDFAE0380E00F1F841D9641722BC8140F8ED2FFE41C3C1C00DC7E0EA76`。

### R39.24：切换笔记先切到目标笔记壳层，再在目标笔记内显示加载态

- **问题**：R39.23 虽然把保存移到后台，但 `openNote` 仍先 `await api.read(id)`、再更新 `activeNote`，期间旧笔记标题与界面留在屏幕上并叠加 spinner；慢读或大笔记解析时用户看到「旧笔记 + 转圈」数秒，误以为还在保存旧笔记。
- **立即切换目标外壳**：`openNote` 现在先利用侧栏已有的 `NoteSummary` 立即更新 `activeId / activeNote / titleDraft / 活跃行 / 外观 style`，并清 `menu / appearance / locked`；随后才 `await api.read(id)` 读取并渲染目标内容。读取/解析期间界面已经是目标笔记标题与元信息。
- **加载态显示在目标笔记内**：
  - `nt-editor-loading` 改为 `background: var(--lx-bg)` 的不透明遮罩覆盖编辑区视口（切换时重置 `scrollTop=0`），旧笔记内容不再露出；同时禁用编辑区键盘事件，避免加载期间误改隐藏的旧文档；`pointer-events: auto` 阻止点击穿透。
  - spinner 下增加本地化文字 `t("notes.loading")`（「正在读取笔记…」/ "Loading notes…"），与「保存中…」状态明确区分。
  - 读取失败时 `revertToPrevious()` 回退到切换前的笔记标题与状态；旧笔记内容全程未被修改（编辑器在加载期间不换文档），回退后内容仍在。
  - 若目标笔记仍有未完成保存的内存快照（`pendingHere`），直接 `setValue(pending.value)` 回载并排队重试，不读旧磁盘、不显示加载遮罩。
- **减少切换无关重渲染**：`NotesPlateEditor` 的 `memo` 比较忽略 `initialMarkdown` 变化（该 prop 只用于首次挂载 seed；后续切换通过 `setMarkdown/setValue` 命令式换文档），避免父组件更新 `latestMarkdownRef` 时带着旧文档整棵重渲染。
- **验证**（mock `notes_read` 延迟 1400ms）：点击后 **7ms** 标题已切到目标笔记；加载遮罩位于目标笔记内、背景不透明、文字「正在读取笔记…」；约 **1413ms** 目标内容到达且遮罩消失；旧笔记编辑仍在后台正确落盘。异步保存 19 项、四项修复 19 项、AI 续写/丢弃/重试回归、`typecheck:web`、`build:web`、`npm run build` 全过。
- **发布**：`npm run build` 生成 Windows x64 release `23,593,984 bytes`，SHA-256 `2D5CA8D7C04030646011372E533F2B0B37658F41BAABC952FD91AA87BEE7AA06`。

### R39.23：切换笔记异步保存（快照后后台串行写盘，不阻塞切换且不丢数据）

- **问题**：此前 `openNote` 在切走前 `await flushSave()`，要等整篇 Markdown 序列化和磁盘写入都完成；低配机器 / 大笔记上点击其它笔记就会卡住。`newNote` 同样在创建前等待保存。
- **同步捕获、后台序列化与写盘**：
  - `NotesPlateEditor` 新增 `getSaveValue()`：只取当前 `editor.children` 引用（有红/绿 AI suggestion 草稿时投影为原文，不把草稿写盘），并新增 `setValue()` 直接回载快照。
  - `plateMarkdown.ts` 新增 `serializeNoteValueSnapshot(value)`，用现有 scratch editor 在后台任务里序列化快照；与旧实时序列化对富文本（标题/列表/引用/代码块/表格/链接/粗斜体）比对输出逐字节一致。
  - `NotesWindow` 用 `pendingSavesRef` 保存每个笔记最新未落盘快照、`saveChainRef` 让同一笔记的多次写盘串行（旧快照不会覆盖新快照）。`capturePendingSave()` 只同步抓取轻量 value 引用；`startPendingSave()` 才做 Markdown 生成与 `api.save`。切笔记时先换入目标笔记，并等新笔记绘制完成（双 `requestAnimationFrame`，隐藏窗口 80ms 兜底）后再在后台保存旧笔记。
  - `openNote` 不再 `await flushSave()`；若切回的笔记仍有待写快照，直接用 `setValue(pending.value)` 载入内存最新内容，不读旧磁盘文件；待写完成后转「已保存」。后台保存完成只更新对应笔记的 `updatedAt`，不覆盖当前笔记的保存状态。失败时保留未落盘快照；回到该笔记或再次离开时重试。
  - `newNote` 同样先捕获旧笔记再异步创建，新笔记立即可见；`rename` / `delete` / 锁定与关闭按钮仍保持需要的保存顺序或主动 flush（关闭按钮隐藏前会发起未落盘快照保存）。
- **验证**：
  - 异步保存 6 场景 19 项断言全过：模拟 1100ms 慢写盘时切换仅 107ms（写盘仍在进行）；切回未完成保存的笔记 9ms 即显示含已输入文字的内存快照；保存中再次编辑最终落盘为新内容且写盘顺序正确；模拟首次保存失败后回载未保存文本并重试成功；关闭按钮能保存待落盘编辑；富文本结构保留。
  - 既有四项修复 19 项断言、AI 续写去重/丢弃/重试回归通过；`typecheck:web`、`build:web`、`npm run build` 通过。
- **发布**：`npm run build` 生成 Windows x64 release `23,593,472 bytes`，SHA-256 `C4110E250ECB38519540F25F9AE21122B7C18BE42B58994BA49CC66EF9EED428`。

### R39.22：笔记四项体验修复（占位居中 / 最大化闪回 / 斜杠首尾循环 / 无变更不保存）

- **1) Placeholder 垂直居中**：根因是 Slate 把 placeholder 内联在 `top:0`（对齐段落 padding 上沿），而笔记段落有 `padding:4px 0`，占位文字比光标高约 4px；官方 `**:data-slate-placeholder` 工具类在当前 Tailwind 3 构建中未生成。`plate-shell.css` 增 `.nt-plate-content [data-slate-placeholder="true"] { top:50% !important; transform:translateY(-50%) }`。实测占位框 `182.28..206.28`、光标框 `184.28..204.28`，中心同为 `194.28`（差 0px）。
- **2) 双击标题栏最大化闪回**：`NotesWindow` 标题栏移除 `data-tauri-drag-region`，避免 Tauri `drag.js` 在第二次 mousedown 调 `internal_toggle_maximize` 后 React `onDoubleClick` 又调用 `toggleMaximize`（两次切换相抵，最大化后立刻还原），同时第二次 mousedown 不再重复 `startDragging`。标题栏改由 React 统一处理：`onMouseDown` 仅 `detail===1` 时 `preventDefault + startDragging`，`onDoubleClick` 只切换一次。Mock 实测：单击 drag=1/toggle=0；双击 drag 只增 1、toggle 恰好 1 且 `is-maximized` 为 true；再双击还原（toggle=2）。
- **3) 斜杠菜单首尾循环只需按一次**：根因是 Ariakit 只在相邻移动时把 active item 滚入视口。首项按 ↑ 实际已切到末项、末项按 ↓ 实际已切到首项，但弹层未滚动所以看起来没动；再按一次才触发滚动。`InlineComboboxContent` 在循环 `setActiveId` 后下一帧对新的 `[data-active-item="true"]` 调 `scrollIntoView({block:'nearest'})`。实测首项 `AI` 按 ↑ 一次 → `行内公式` 且 scrollTop 0→436 可见；末项按 ↓ 一次 → `AI` 且滚回可见。
- **4) 跳过 selection-only 变更，消除光标移动/切换笔记的多余保存**：`NotesPlateEditor.handleChange` 现在比对 `editor.children` 引用，纯光标/点击导致 selection 操作直接忽略；`setMarkdown` 文档替换时同步 `handledValueRef`。此前 Plate 对 selection-only 也触发 onChange，点击段落或方向键就把 `dirtyRef` 置真，550ms 后整篇 `getMarkdown()` 序列化并写盘（内容完全没变），切换笔记时 `flushSave` 又会再保存一次；低配机器因此卡顿。实测：点击/方向键 0 次保存；真实输入自动保存 1 次；自动保存完成后切换笔记 0 次额外保存；仍有未落盘的真实编辑时切换仅 flush 一次，不丢数据。
- 验证：headless Chrome 19 项断言全部通过；AI 续写去重/丢弃、完成后重试两轮回归无错误；`typecheck:web`、`build:web`、`npm run build` 通过。
- **发布**：`npm run build` 生成 Windows x64 release `23,591,936 bytes`，SHA-256 `D8385FE749C824FEDE1EF333AE26F76DD4A74E9362A1CAB0436D67380045D7FE`。

### R39.21：笔记右键/本地化/提示词与默认外观配置页

- **1) 移除笔记区域原生右键菜单**：`NotesWindow` 的 `.nt-main` 增加 `onContextMenu={(event)=>event.preventDefault()}`，在 Bubble 阶段拦截编辑区/图片/媒体的 WebView 原生菜单（如“将图像另存为/复制图像/…”），同时不阻断 Plate `BlockContextMenu` 自身的自定义菜单事件。实测在图片上派发 `contextmenu`：`dispatchReturn=false`、`defaultPrevented=true`。
- **2) 补齐笔记组件界面语言**：
  - 媒体工具条 `media-toolbar.tsx`：Edit link / Caption / Paste embed placeholder / 删除媒体 aria 全部走 `t()`；实测中文说明占位为「输入说明文字…」。
  - 所有媒体节点 `media-image-node / audio / video / embed / file` 的 caption 占位改为 `notes.editor.media.captionPlaceholder`；`media-preview-dialog` 下载按钮 aria 本地化。
  - `NotesPlateEditor` 的 Editor placeholder 改为 `notes.editor.placeholder`；新增 effect 将 `BlockPlaceholderPlugin.placeholders[p]` 随 `t("notes.editor.blockPlaceholder")` 更新。实测空笔记 placeholder 为「输入 / 调出命令，或直接开始写作…」，新空块的 `placeholder` 属性为「输入内容…」。
  - `BlockContextMenu` 的 Ask AI / Delete / Duplicate / Turn into / Paragraph / Heading / Blockquote / Code Drawing / Indent / Outdent / Align 等标签本地化；新增 zh/en 媒体、占位符、块菜单、默认外观文案；i18n 计数 1465（17 项测试通过）。
- **3) 优化全部笔记 AI 提示词 + 默认英文 + 移除两个示例技能**：
  - Rust `NOTES_AI_SKILL_PRESET_IDS` 从 11→9，移除 `generateMdxSample`、`generateMarkdownSample`；前端 `NOTES_AI_SKILL_PRESETS` 同步移除；normalize 只保留 9 个内置技能（selection 6 + cursor 3），旧设置中的两个内置项被自动丢弃。
  - 9 个内置技能默认 prompt（zh/en catalog 均存英文，避免中英混用）全部重写为更明确英文指令：improveWriting（clarity/flow/tone + preserve meaning/language/formatting）、emojify、makeLonger、makeShorter、fixSpelling、simplifyLanguage、continueWrite（严格 one new sentence/no repeat）、summarize、explain。自定义新技能默认 prompt 同步改英文。
  - Rust settings schema version 26→27，默认技能与测试期望同步；新增 `defaultStyle`（见第 4 点）。`NotesPanel.test` 更新为 cursor 3 项、prompt 含 `clarity` 并通过；Rust settings 62 项通过。
- **4) 参考划词行为配置页重做快捷笔记配置页，顶部默认外观**：
  - 设置 schema：Rust `NotesSettings.default_style: NoteStyle`（serde camelCase `defaultStyle`）；`NoteStyle` 新增 `customStyle`（Rust `custom_style`，旧持久化缺省 false）；`notes_set_style` 保存时置 `customStyle=true`。Rust `normalize` 校验 defaultStyle.font 为 default/serif/mono。前端 `NotesSettings.defaultStyle`、`NoteStyle.customStyle`、`DEFAULT_NOTE_STYLE`/`normalizeNoteStyle` 同步；fake API 默认值同步。
  - `NotesRoot` 从 `get_state.settings.notes.defaultStyle` 同步并传给 `NotesWindow`。`NotesWindow` 用 `resolveNoteStyle(style, defaults)`：无 style、`customStyle=false` 且全默认的旧笔记跟随全局默认；单篇笔记自定义（非默认字段或 customStyle=true）覆盖默认。全宽/字体（衬线/等宽）/小字号/目录 class 与编辑器、TOC 生成、布局重排均基于 resolved `activeStyle`；默认目录开启后会自动 requestAnimationFrame 更新 headings 并显示 TOC（实测 `.nt-main is-fullwidth`、`.nt-editor-wrap is-serif is-small is-fullwidth has-toc`、TOC 显示「目录 / 默认外观测试 / 二级标题」）。`updateStyle` 基于 resolved 默认值写回并标记 `customStyle:true`。
  - `NotesPanel` 重排为与 `PickerPanel` 一致的多 PanelCard：顶部第一张卡片 `默认外观`，含字体样式 `SegmentedControl`（默认/衬线/等宽）与 3 个 `Field + Switch`（小字号、全宽、目录，复用 `notes.fontSmall/Desc`、`notes.fullWidth/Desc`、`notes.toc/Desc`），变更通过 `form.save({notes:{defaultStyle:{...}}})` 保存；第二张卡片为 AI 技能分组。新增测试验证切换默认字体 `serif` 与开启小字号写入 `notes.defaultStyle`；前端 NotesPanel+i18n 21 项通过。
- **发布**：`npm run build` 生成 Windows x64 release `23,591,424 bytes`，SHA-256 `760D375C8B58F0EA1BF66D26CC94B4DCA66B51B3DBD506D69CB7599B7A2786B6`。

### R39.20：续写重复内容去重；丢弃 preview 兜底清理

- **现象复现**：cursor `/ai` → `continueWrite` 时，小模型有时会先输出一个截断前缀段，再换行重写完整句，或直接输出两段相同句子；最终紫色 preview 出现两条重复/前缀重复内容。
- **防止模型复读**：更新 zh/en `notes.skill.continueWrite.prompt`，更明确要求「紧接最后一句只续写一个新句子；不要重复/改写/复述上文；不要多版本/引号」。中文：紧接最后一句续写一个新句子，只输出这个新句子本身，不复述上文、不给多版本、不加引号；英文同步。
- **Preview 去重兜底**：`streamInsertChunkSafe.ts` 新增 `normalizeContinueWritePreview(editor)`，在 `ai-kit.tsx` 的 `useChatChunk.onFinish` 中（仅 `mode='insert' && activeSkillRun='continueWrite'`）执行，只处理带 `AI_PREVIEW_KEY` 的 preview blocks：
  - 删除空/仅零宽 `\u200b` 的 preview 占位块；
  - 相邻 preview 文本相同 → 保留一条；
  - 前块是后块的真前缀（≥8 字符）→ 删除截断前缀，保留完整长句；
  - 后块是前块的前缀 → 删除后块；
  - 只操作 preview，不动用户原文；随后正常 `aiChat.stop()`，Accept/Discard 仍按 preview 范围工作。
- **Discard 兜底保证真正移除**：新增 `clearAiInsertPreview(editor)`：先执行官方 `ai.undo()` 取消 preview/恢复原文；随后检查剩余 top-level `AI_PREVIEW_KEY` preview blocks、`aiChat` anchor、`ai` text marks，如仍存在则记录 `ai.preview.forceCleanup` 并强制删除/剥离；`AILoadingBar` 底部胶囊 Discard 使用该 helper 后 `aiChat.hide({undo:false, focus:false})`（不再二次 history undo），Retry 也先用该 helper 清理旧 preview 再 reload。
- **验证**：
  - 连续两条相同 preview 句（mock model 复读）：流式中出现重复；完成后 `purpleCount=1`、final body 仅一句、`confirm` 按钮正常出现；既有文本未改动。
  - 截断前缀段 + 完整句（mock model 分段复读）：完成后 `purpleCount=1`，仅保留完整长句；点击 Discard 后 `purple=[]`、body 恢复 `前缀重复\n今天天气格外好\n尾段。`、`confirm=false`、无 fallback/errors。
  - 非同句的两段续写（“第一句前半，第一句后半。”+“第二段独立内容。”）保持两段不误删；`Stop→Retry` 不同响应时旧 preview 被移除、只出现新内容；`typecheck:web`、`build:web` 通过。
- **发布**：`npm run build` 生成 Windows x64 release `23,584,256 bytes`，SHA-256 `A010AAB005C25530457FD80EFD04A8BB05D02CE23C506596F0924ABF78A82D59`。

### R39.19：初始 Ask AI 菜单改回浮动样式；确认胶囊只保留三按钮

- **初始 Ask AI / 技能菜单改回之前的浮动面板**：`AIMenu` 的 inline layer 分支现在只处理 `isInlineLoading`（手动选区 edit 生成中）与 `isInlineConfirm`（edit 完成）；`messages.length === 0` 的初始 command 状态不再渲染 `nt-ai-composer`，而是走原有 Radix Popover（与 R39.16 之前一致：锚定选区/光标下方，输入框 + 纵向技能列表）。实测选区 Ask AI：`[data-ai-menu-content]` `[330,319,570,585]`、6 个技能项、无 inline composer；光标 `/ai`：`[330,351,570,585]`、5 个光标技能项；选择 `continueWrite` 后正常进入底部状态条/紫色内容/底部确认胶囊。
- **确认胶囊只保留前三个按钮**：inline confirm 不再渲染 `⋯` / More、不再展开输入框、不再提供「插入下方」隐藏区；始终只显示 `✓ 接受`、`✕ 丢弃`、`↩ 重试`（`.nt-ai-capsule-row`）。移除了相关未用 handler/hidden `AIChatEditor`；inline loading 小胶囊（spinner + 思考中/编辑中 + 停止）保留。手动选区 loading 仍为行内小胶囊，完成后切三按钮确认胶囊。
- **验证**：重构后选区流程确认胶囊 `[330,328,1226,364]`、`buttons=["接受","丢弃","重试"]`、`moreToggle=false`、`moreInput=false`、`overlap=false`、`inside=true`，Accept 正常替换并保存；初始浮动菜单与光标 `/ai` 流程截图回归正常；`typecheck:web`、`build:web` 通过。
- **发布**：`npm run build` 生成 Windows x64 release `23,583,744 bytes`，SHA-256 `3AA6E5CD50DCF25450B1B4A58154882F8C83B8446556F0E311138478D7562FB7`。

### R39.18：按选定方案改为极简行内胶囊（红/绿建议末尾）

- **用户选择 A**：不再使用底部大条 footer；改回贴近内容的极简行内胶囊。参考 [Notion AI](https://www.notion.com/help/guides/notion-ai-for-docs) / [ReadMe inline agent](https://docs.readme.com/main/docs/inline-ai) / [Nomi PR](https://github.com/aqm857886159/Nomi/pull/1264) 的 inline edit 审阅模式：结果以红/绿写在正文，确认操作轻量地跟着建议。
- **无浮层裁切/遮挡**：`NotesPlateEditor` 在 `.nt-editor`（position:relative）内增加 `#nt-ai-inline-layer` 绝对定位层；`AIMenu` 通过 `createPortal` 渲染到该层。面板坐标按**目标块底部 + 8px** 内容坐标计算（随文档一起滚动，不 fixed，不依赖窗口坐标/碰撞翻转），并为目标块临时增加 `margin-bottom = 原值 + 面板高度 + 10px`、`.nt-editor` 临时增加 `padding-bottom` 预留真实空间，后文被顶下去；超出视口时自动调整 `.nt-editor-wrap.scrollTop` 显示完整面板。关闭/切换时恢复原 margin/padding。
- **视觉与交互**：
  - `data-testid="ai-inline-composer"`：选区/光标初始提问面板——小圆角 surface 卡片内含单行输入框 + 横向胶囊技能 chips（`.nt-ai-skill-chip`），贴在当前块下方。
  - `data-testid="ai-inline-panel"` + `data-ai-dock-mode="confirm"`：完成后只在红/绿建议末尾显示**极简胶囊**：`✓ 接受`（accent 浅底）、`✕ 丢弃`、`↩ 重试`、`⋯ 更多`；不再直接铺开大输入框与 Insert below。
  - 点击 `⋯` 才展开输入行 +「插入下方」；点击外部/提交/接受/丢弃后收起或关闭。`⋯` 为 28px 圆形 icon button，有 `aria-expanded`/`aria-label="更多"`。
  - `loading`：单行小胶囊 spinner + `思考中…/编辑中…` + Stop；手动选区提问使用 inline 胶囊。技能请求加载仍走底部状态条；紫色 AI command 仍走底部居中确认胶囊。
  - 新增 zh/en `notes.editor.ai.more`（i18n 计数 1451）。
- **验证**：
  - `1200×760`：command panel `[305,328,1151,419]`，target block bottom=319、tail top=420，`overlapParagraphs=false`；confirm 胶囊 `[305,328,1151,364]`、tail top=365；点击 More 后 panel `[305,328,1151,445]`、tail top=446，全部无重叠。
  - `1200×360` 矮窗口：command `[305,258,1151,349]`、wrap scrollTop=70；confirm `[305,265,1151,301]`、wrap scrollTop=63；More `[305,232,1151,349]`、scrollTop=96；`inside=true`、`overlapParagraphs=false`、errors 0。
  - 操作回归：Accept → 最终文本/保存；Discard → 原文恢复；Retry → `sends=2`、loading 后确认胶囊重现且 saved 仍原文；More→Insert below → 原文保留、下方插入结果并保存；手动选区 Enter → loading 小胶囊 → 红/绿 confirm；光标 `/ai` → 行内 composer 光标技能 chips → 紫色内容 + 底部胶囊。`typecheck:web`、`build:web` 通过。
- **发布**：`npm run build` 生成 Windows x64 release `23,584,256 bytes`，SHA-256 `E107CFFA7ACFC47AF3F2537CC4902B053DFA9B1C42E1E3EC9DC494D7F23D7D06`。

### R39.17：调研后重构为底部 AI 编辑栏（非浮层、非遮挡、不可截断）

- **调研思路**：
  - [Plate AI docs](https://platejs.org/docs/ai)：AIKit 以 `AIMenu` 浮动命令面板 + `applyAISuggestions` inline suggestion + `withAIBatch`/`tf.ai.undo` 为核心；浮动定位本身不适合长内容/矮窗口。
  - [Notion AI for docs](https://www.notion.com/help/guides/notion-ai-for-docs)：划词 `Edit with AI` 就地改写，提供 accept / discard / try again；强调在正文内完成审阅。
  - [ReadMe - The Agent in the Editor](https://docs.readme.com/main/docs/inline-ai)：选区后在浮动工具条输入指令，结果以 inline diff 审阅，可 accept / revert / 继续指令。
  - [Floating UI size](https://floating-ui.com/docs/size)：浮层应结合 clipping context、`size` 限制可用高度 + flip/shift，或者放进不受 overflow 裁剪的 portal/布局；纯定位无法同时满足“紧邻长内容、完全不遮挡、任何窗口不截断”。
  - [Nomi PR 设计讨论](https://github.com/aqm857886159/Nomi/pull/1264)：参考 Notion/Cursor inline edit 形态——选中后紧凑操作条、就地 diff、Enter 接受 / Esc 放弃、继续输入追加要求。
- **采用方案：布局内 footer docked AI bar**（不再使用浮动菜单覆盖正文）：
  - `NotesWindow` 在 `.nt-editor-wrap` 之后增加真实布局节点 `<div id="nt-ai-dock" className="nt-ai-dock" />`（flex:0 0 auto）；`.nt-editor-wrap` 保持 flex:1，AI 面板打开时编辑区自动让出 footer 高度，内容永不被面板覆盖；窗口变矮时编辑区继续收缩，footer 永远在窗口内。
  - `AIMenu` 通过 `createPortal` 把界面渲染进 `#nt-ai-dock`（notes 环境 `dockEl` 存在时不走 Radix Popover 定位，原 Popover 仅保留为无 dock 的 lab fallback）。三种紧凑状态：
    - `data-ai-dock-mode="command"`：输入框 + 横向胶囊技能 chips（主题色 hover/accent 边框，可横向滚动；无技能显示 `notes.editor.ai.noSkills`）。
    - `="loading"`：spinner + `思考中…/编辑中…` + Stop；手动选区提问在 dock 内显示（技能请求仍由底部状态条显示）。
    - `="confirm"`：单行输入框 + Accept / Discard / Insert below / Try again 图标文字按钮；隐藏 `AIChatEditor` 保持 Insert below 可用。
  - 视觉：footer 顶部分隔线 + 居中 `min(measure,100%)` 圆角 14px surface 卡片，input 34px，chips 26px 胶囊；按钮 reset 不再影响 dock 卡片外观（styles/notes.css `.nt-ai-dock*`）。
  - 保留 `getSuggestionEndAnchor` 等旧锚点逻辑仅作 fallback；旧 `.nt-main` 临时 padding 逻辑在 dock 存在时跳过。
- **补充修复：debounce save 草稿竞态**：Retry 时 discard 会触发 onChange 调度 550ms 保存，若新建议在计时器前已出现，flushSave 会序列化草稿。`NotesPlateEditor.getMarkdown()` 在 `hasPendingAiDraft` 时通过 `originalChildrenWithoutAiDraft()`（丢弃 type=insert 的绿色节点、剥离 `suggestion*` 标记）只序列化原始文本投影，save 完恢复 live children；重试后 saved 保持原文。
- **验证**：
  - `1400×950` 选区流程：command dock `[328,848,1328,937]`、editor wrap bottom=839=dock top=839；confirm dock `[328,883,1328,937]`、wrap bottom=874=dock top=874、main bottom=949 < viewport 950；`oldPopover=false`、无 console 错误。截图中 footer 输入+胶囊/chips 清晰且完全不覆盖正文。
  - 矮窗口 `1400×520`：command `[328,418,1328,507]`（wrap bottom=409=dock top）、confirm `[328,453,1328,507]`（wrap bottom=444），均在 viewport 520 内且不重叠。
  - Dock actions 全部测试：Accept → 最终文本并保存；Discard → 原文恢复；Retry → 状态条/`sends=2` 后重新进入 confirm，saved 仍为原文；手动选区提问 Enter → `loading` dock → 红/绿 confirm；光标 `/ai` → cursor chips `continueWrite` → 紫色内容 + 底部胶囊，dock 自动清空。
  - `typecheck:web`、`build:web` 通过。
- **发布**：`npm run build` 生成 Windows x64 release `23,582,720 bytes`，SHA-256 `A6729248F242594232570DD63DDA2C7A0B912DCAB7714694FBE391E1D130C249`。

### R39.16：确认面板改为非遮挡的底部停靠区

- **问题**：选区 AI 改写结果很长时，靠近选区的浮层会压在绿色改写文字/后续正文上；即使自动滚动/翻转，也仍会遮住部分内容。用户要求「不遮挡内容 + 展示在下方 + 不被窗口截断」。
- **方案**：选区 edit 完成态确认面板（`isEditConfirmation`：chat + edit + done）不再用浮层覆盖正文，而是**停靠在编辑器视口下方的专属底栏**：
  - 由 `AIMenu` effect 在 `.nt-main` 上临时 `paddingBottom: 208px`（保持原 inline 值并在关闭/卸载时恢复）；`.nt-main` flex column 内 `.nt-editor-wrap` 自动缩短，为面板腾出真实布局空间，不覆盖任何正文/建议。
  - `getDockedConfirmationAnchor` 以 `wrapRect.bottom + 8` 为 y（side bottom + 6、208px 底栏内留 14px 间距），x 优先跟随建议左边界并夹在 `.nt-main` left+24 与 right-252 之间；正文太长时把 `.nt-editor-wrap` scrollTop 调整到建议末尾之上可见。
  - `getSuggestionEndAnchor` / `getGeneratedEndAnchor` 改用 `getClientRects()` 逐行取边界（多行建议 `bottom=max`、`left=min`、purple 末尾 right/bottom），避免 span 多行 bbox 与视觉末尾不一致；virtual anchor getBoundingClientRect 时按视口宽度夹紧 x。
  - 移除上一版 padding-bottom/自动滚动草稿逻辑；PopoverContent 恢复 Radix 默认碰撞检测（初始 Ask AI 命令菜单在底部仍可正常可见）。`isEditConfirmation` 通过 `data-ai-edit-dock="true"` 标记。
- **几何验证**：
  - 长输出（4 段流式）窗口 `1100×620`：`.nt-editor-wrap` bottom=411，菜单 `[301,425,541,599]`，`inside=true`、`overlap=false`（与所有 suggestion leaf 无交集，且 wrap.bottom < menu.top），`mainPad=208px`，main bottom=619 > menu bottom=599。
  - 矮窗口 `1100×520`：wrap bottom=311，菜单 `[301,325,541,499]`，`inside=true`、`overlap=false`，编辑器自动滚动 `scrollTop=159` 把绿色末尾滚入可见区域。
  - 单块 Accept/Discard/Insert below/Retry 回归：菜单在底部停靠后仍全部通过；`typecheck:web`、`build:web` 通过。
- **发布**：`npm run build` 生成 Windows x64 release `23,581,696 bytes`，SHA-256 `7389D761EB41D94386C64E80843FF94528AF7963A0CE60C842DE5E63F3F16B22`。

### R39.15：修复流式改写绿色建议只停留在首包

- **复现与根因**：多 chunk edit 流（如 `今天` → `今天天气真好` → `，阳光正好，适合出门走走。`）时绿色 suggestion 只显示首包「今天」；但隐藏 `AIChatEditor` 使用完整 `content`，所以「插入下方」插入完整一句话，而「接受」只接受绿色节点里残留的「今天」。定位到 `updateGreenText` 用 `editor.tf.setNodes({ text: content }, { at: path })` 更新绿色 inline text leaf 未可靠生效/触发渲染；绿色节点未随累计全文更新。
- **修复**：`updateGreenText` 改为保留现有 leaf 属性（suggestion key/transient mark 等），用 `editor.tf.replaceNodes({ ...firstNode, text: content }, { at: firstPath })` 整体替换绿色文本节点；多余被 normalization 拆出的绿色节点仍先清理。现在流式期间只改绿色累积全文，红色原选区保持不动。
- **验证**：
  - 三 chunk 流式：状态依次 green=`今天` → `今天天气真好` → `今天天气真好，阳光正好，适合出门走走。`；最终草稿 saved 仍为原文。
  - 完成后 Accept：`sugg=0`，正文/保存为完整 `今天天气真好，阳光正好，适合出门走走。`（不再只有首包「今天」）。
  - Insert below：原文保留，下方插入完整 `今天天气真好，阳光正好，适合出门走走。` 并保存，`sugg=0`。
  - `typecheck:web`、`build:web` 通过。
- **发布**：`npm run build` 生成 Windows x64 release `23,581,184 bytes`，SHA-256 `521C7F80D8A7275675A813EACD5A9852C59D593FAB3BA779B094662115AA2B56`。

### R39.14：多段选中时也整段红原文 + 绿结果续写

- **复现与根因**：R39.13 的自定义红/绿逻辑只用于单块（单段）文字选区；用户跨段划选时仍走官方 `applyAISuggestions → diffToSuggestions` 字符级 diff，因此截图里仍出现红/绿碎片交错。修正 `applyLexoraEditSuggestions`：只要存在 `chatSelection` 或可通过 `BlockSelectionPlugin` 的选中块重建 `nodesRange`，无论单段/多段/块选区都使用自定义 suggestion。
- **多段/块选区实现**：用 `RangeApi.edges(chatSelection)` 取文档顺序的 start/end（防反向拖选）；用 `setNodes(..., {at: range, marks:true})` 把选区内全部原文本标为同一 suggestion id 的 `remove`（红、原位不动），在文档顺序的 range end 处插入单个 `type:'insert'`（绿）文本节点，内容为完整累计 AI 结果；后续流式只更新绿色节点的累计全文。绿色紧接红色选区末尾之后，未选中的正文后缀保持在其后。
- **多段 Accept 清理**：新增 `acceptLexoraEditSuggestions` 并从菜单 Accept 分支调用：先用 `acceptAISuggestions` 接受；对多块选区把绿色文本内嵌的换行拆成真实段落（`replaceNodes` 替换最后选中块为第一段，多余行作为新 `p` 插在后面），然后删除前面被删除红字留下的空段；保留未选中的前后缀。避免空段/`​` 零宽字符/反斜杠转义残留。单块选区不拆分，沿用原行为。`Discard/Try again/Insert below/onOpenChange` 继续显式清理 custom suggestion。
- **验证**：
  - 跨两段选区（第一段整段 + 第二段前 14 字符）点击「改进写作」：DONE red=`["第一段：集中记录差异、取舍和待确认事项，方便后续接着处理。","第二段：差"]`，green=`["改写后的第一段，这是完整结果。\\n改写后的第二段，紧跟在原文后面。"]`；正文顺序为两段红色原文紧跟绿色完整结果，随后才是第二段未选中的「异部分汇总…」后缀；保存草稿仍为原文；菜单在选区下方 `[384,375]`。
  - 整两段选中后点击接受：`sugg=0`，最终正文/保存为 `# 多段选区\\n\\n改写后的第一段，这是完整结果。\\n\\n改写后的第二段，紧跟在原文后面。\\n\\n尾段。`，无空段零宽字符、无重复行、无错误；多段 Discard → 两段原文恢复、`sugg=0`、saved 原文。
  - 单块选区 Accept/Discard/Insert below/Try again 与光标 AI command 回归仍通过；`typecheck:web`、`build:web` 通过。
- **发布**：`npm run build` 生成 Windows x64 release `23,581,696 bytes`，SHA-256 `C40027701AD9718FD7BAB34C3727E63803D41399F82F06C1C0F0CADCB96B87C3`。

### R39.13：修复确认面板底边遮挡与红/绿建议顺序错乱

- **确认面板高度不足被遮挡**：`AIMenu` 的 `PopoverContent` 移除 `avoidCollisions={false}`，恢复 Radix 碰撞翻转/平移（`collisionPadding=12`）；加 `maxHeight: calc(100vh - 24px)`、`overflowY: auto`，并在 `Command` 加 `max-h-[calc(100vh-24px)] overflow-y-auto`。正常高度仍在选区下方；窗口高度不足时面板自动翻到选区上方但完整留在视口内。实测短窗口 `1300×560` 末段选区 near bottom：菜单 `[330,330,240,174]`、`inside=true`，四项「接受/丢弃/插入下方/重试」全部可见；正常 `1400×950` 菜单仍在选区下方 `[384,319]`。
- **红/绿文字顺序错乱根因**：此前选区 edit 走 Plate `applyAISuggestions` → `diffToSuggestions` 的字符/词级 diff，会把原句与改写句的公共片段拆散，导致红色/绿色交错（截图中的「方便后续接着处理」等片段错位）。
- **改为整段原选区红 + 完整 AI 结果绿续写**：新增 `applyLexoraEditSuggestions.ts`，单块选区（单段文本）edit 流式时：
  - 首包用 SuggestionPlugin 给**整个原选区**加 `type:'remove'` 的 suggestion（红、原位保留、strikethrough），共享一个 suggestion id；
  - 在选区 `focus`（红色原文之后）插入单个 `type:'insert'` 的绿色文本节点，初始为完整 chunk；后续 chunk 只替换绿色文本为累计全文，不再产生 diff 碎片；
  - 双色 transient 标记仍兼容 `acceptAISuggestions` / `rejectAISuggestions` / undo / crash 草稿检测。多块/块选区仍回退官方 `applyAISuggestions`（保持复杂结构支持）。
  - 新增 `discardLexoraEditSuggestions()` 清理 custom 红绿标记，接入静态 Discard、Try again、Insert below、AIMenu `onOpenChange(false)`；避免 `BaseAIPlugin.ai.undo` 对 custom 标记未清理导致丢弃/插入下方后仍残留建议。
- **验证**：
  - 选区 `improveWriting`：DONE 时 red=`["Formatting"]`、green=`["This formatting is much clearer."]`；正文顺序 `FormattingThis formatting is much clearer. applies...`（原红整段在前，绿完整结果紧随其后），草稿期 saved 保持原文；菜单 `[384,319,240,174]`。
  - Accept → 建议清空/最终文本与 saved 为 `This formatting is much clearer. applies...`；Discard → 建议清空/原文与 saved 恢复；Insert below → 建议清空、原文保留、下一段插入 AI 结果且 saved 包含两段；Try again → `sends=2`、loading 清旧建议、完成重新出现 2 个建议，fallback=false/errors 0。
  - 手动划词 Ask AI 同样 red 原选区+green 完整结果；短窗口 popover 完整可见（`final-ai-popover-short.png`）；`typecheck:web`、`build:web` 通过。
- **发布**：`npm run build` 生成 Windows x64 release `23,580,160 bytes`，SHA-256 `235BE6EAF74162D1A4714F3CC4EB7B1B5B1C1F487251F40FD9594250D6DADE2D`。

### R39.12：按 Plate 交互区分选区 AI diff（红/绿）与 AI command 生成（紫/底部胶囊）

- **选区交互改为 Plate 原生 inline diff suggestions**：
  - 选区技能（selection 类 skill）提交改为 `mode:'chat', toolName:'edit'`；手动划词 Ask AI 输入 Enter 同样用 `toolName:'edit'`；`ai-kit.tsx` 既有的 `applyAISuggestions(editor, content)` 分支现在生效，直接在笔记正文写入 SuggestionPlugin 节点（红 = 用户选中的原文 / 删除，绿 = AI 改进建议 / 插入），支持编辑器撤回。
  - 不再渲染选区技能的只读 `AIChatEditor` 预览卡；`AIMenu` 在 edit 完成后显示 Plate 式确认面板（Ask AI 输入框 + 接受/丢弃/插入下方/重试），并保留隐藏 `AIChatEditor` 只为 `Insert below` 提供 `aiEditor` 源；`insertBelow` 在纯文本选区（无 block selectedIds）时走 `insertBelowGenerate` fallback，实测正常插入到下一段。
  - `AIMenuItems` 对 `toolName==='edit' && mode==='chat'` 的结果固定使用 `selectionSuggestion` 菜单（保证含「插入下方」）。`getSuggestionEndAnchor()` 取 `.slate-suggestion / emerald-100 / red-100` 叶子的最左 left 与最大 bottom 作为 virtual anchor；PopoverContent 加 `avoidCollisions={false}`，确保确认面板在**所选文字/建议下方**，不再翻到光标上方。实测 selection rect left=384/bottom=313 → 菜单 `[384,319,240,174]`。
- **AI command / 光标生成保持紫色 inline preview + 底部胶囊**：
  - 光标技能 `/ai` 与手动光标 Ask AI 仍用 `mode:'insert', toolName:'generate'` → AILeaf 紫色内联预览；`AIMenu` 对 insert/generate 结果一律 return null；`AILoadingBar` 的 `showSkillConfirm` 不再要求 `skillRun`，只要 `isInsertResult`（`mode==='insert'` 或 generate 非 chat）且完成有文本，就在笔记区底部居中显示横向 **接受/丢弃/重试** 胶囊。选区 edit 结果不会出现底部胶囊。加载期 `showStatusBar` 覆盖 `skillRun`（含选区技能）、insert、comment；手动选区 edit 仍显示就近 Thinking→Editing 菜单。
- **修复 diff 草稿被自动保存**：`NotesPlateEditor` 新增 `hasPendingAiDraft()`，递归识别 `aiChat`/`ai:true` 与任意 `suggestion_*` mark；存在未接受的建议时 `handleChange` / `postAiCheck` 跳过 autosave。实测 diff 草稿期 `saved` 保持原文；Accept 后保存最终替换文本；Discard 保持/恢复原文；Retry 后重新生成建议且不落盘草稿。
- **验证（headless mock）**：
  - 选区 `improveWriting` 完成：suggestions=3、无 `ai-skill-confirm-bar`、无 fallback、菜单四项、位于选区下方 `[384,319]`；草稿保存为原文；Accept → 建议清空、正文与保存均为 `This formatting is much clearer. applies...`；Discard → 原文恢复；Insert below → 原文保留且下一段插入 AI 结果并保存；Try again → `sends=2`、loading 时建议清空/菜单隐藏、完成后建议=3/菜单恢复、无错误。
  - 光标技能多块 MDX/表格首包 + Retry 回归：仍 `bar:true, fb:false`、sends=1→2、table=1、errors 0。`typecheck:web`、`build:web` 通过。
- **发布**：`npm run build` 生成 Windows x64 release `23,579,648 bytes`，SHA-256 `3485107EDD9FE9B5DED4794E11463A1B92895F7EA9995681A6E6214F5CA48014`。

### R39.11：修复多块首包流式插入（insertError → TableResizeContext）崩溃

- **第二次崩溃日志证据**：`crash.log` 捕获先 `ai.stream.insertError: Cannot read properties of undefined (reading '1')`（`streamInsertChunk` 内被我们 R39.10 的 try-catch 接住、未冒泡），随后 47ms 出现 `react-error-boundary: TableResizeContext is missing`（渲染了未完成 table 子树）。操作仍是 `/ai → 生成 MDX 示例`（真实模型首个 chunk 含多块，包含 Markdown table/list/JSX）。
- **根因**：官方 `streamInsertChunk` 在首次 chunk 解析出多块时，用 `nextBlocks.length` 推算 `lastBlock = editor.api.node(getNextPath(path, nextBlocks.length))`；Markdown 多块经 Slate normalization 后实际新增块数可能少于预期（合并/规范化），`lastBlock` 为 undefined，读取 `[1]` 抛错；写入过程中留下部分 table 单元，随后 `TableCellElement` 脱离 `TableElement` provider 调用 `useTableResizeContext()` 抛 `TableResizeContext is missing`。
- **修复**：
  - 新增 `streamInsertChunkSafe.ts`（官方 `streamInsertChunk` 的 Lexora 修复版）：首次多块插入按 `editor.children.length` 前后差计算**实际新增块数**推算末尾路径，路径无效时回退到最后一个有效子块；所有 `editor.api.node(...)` 读取做存在性检查，失效则清空 `_blockPath/_blockChunks` 并从当前光标重新锚定；保留多块/单块/特殊块（code/table/equation）的 chunk 序列化逻辑。
  - `ai-kit.tsx` 改用 `streamInsertChunkSafe`；首块 anchor 路径改为无 selection 时 fallback 当前块；整个 `onChunk/onFinish` 异常捕获并上报 `ai.stream.*`。
  - `table-node.tsx`：`useTableResizeContext()` 缺少 provider 时返回 no-op context（`disableMarginLeft:true`、空 resize handlers），不再因瞬时/残留 table 子树使整个笔记面板崩溃；正常 table 的 resize 功能不变。
- **验证**：headless mock 首个 chunk 一次性返回多块 MDX/Markdown（Heading + MDX Callout + Table + List），再重试一次：`FIRST_DONE {fb:false, bar:true, sends:1, table:1}`，`SECOND_DONE {fb:false, bar:true, sends:2, table:1}`，console errors 0（`probe-ai-multiblock-first2.log`）；上一轮多块逐块 Retry 回归仍无错（`probe-retry-safe2.log`）。`typecheck:web`、`build:web`、`cargo check`、`npm run build` 通过。
- **发布**：`npm run build` 生成 Windows x64 release `23,579,648 bytes`，SHA-256 `74104AFA54ABB091A89887ED95659866F47043CB26D18E4D63F00253FF46EA73`。

### R39.10：根据 crash.log 定位并修复 AI「重试」崩溃

- **根因（崩溃日志证据）**：用户复现后 `logs/crash.log` 成功捕获 `react-error-boundary`：`TypeError: Cannot read properties of undefined (reading '0')`，breadcrumb 显示操作序列 `ai.skill.submit(generateMdxSample)` → `ai.request.done` → `ai.skill.retry(generateMdxSample)` → `ai.request.start` → 107ms 后崩溃，栈为 `AILoadingBar/onChunk → withoutSaving → withScrolling → streamInsertChunk`。定位到 Plate `streamInsertChunk` 在 `_blockPath` 非空时直接 `editor.api.node(_blockPath)[0]`：重试先 `ai.undo()` 撤掉上一轮预览块，而新首块/旧路径状态不同步导致路径失效（亦可能在流式中切笔记/删除预览块时触发）。
- **重试前清空状态**：底部技能确认条「重试」和手动确认菜单「Try again」调用 `aiChat.reload()` 前先把 `AIChatPlugin` 的 `_blockPath=null`、`_blockChunks=''`、`streaming=false`，强制下一轮从头建立预览路径。
- **流式插入防御**：`ai-kit.tsx` 的 `useChatChunk.onChunk`：① 首块插入 `aiChat` anchor 时改用安全路径 fallback（无 selection 时用当前 block 路径）；② 调 `streamInsertChunk` 前检查 `_blockPath` 对应节点是否存在，若已失效则记录 `ai.stream.staleBlockPath` breadcrumb 并重置 `_blockPath/_blockChunks`、必要时选中最后一个块，从当前光标重新锚定；③ 包住首块/插入/整段 onChunk/onFinish 的 try-catch，异常上报 `report_frontend_crash("ai.stream.*")` 而不是让 React 面板崩溃。
- **切笔记中止 AI**：`NotesPlateEditor.setMarkdown` 在交换 children 前先 `aiChat.stop()` + `aiChat.hide({undo:false,focus:false})` + 清 `notesAiSkillRun`，并记录 `notes.switch.cancelAi`，避免旧请求继续往新文档插入。
- **验证**：headless mock 回归「光标 `/ai → 生成 MDX 示例 → 确认条 → 重试」返回多块 MDX/Markdown（Callout/列表/标题），首轮确认条出现、重试后进入状态条、二轮完成确认条再次出现，`__sendCount=2`、无 `notes-crash-fallback`、console errors 0（`probe-retry-safe2.log`）；crashLog/ErrorBoundary 单测通过；`typecheck:web`、`build:web`、`cargo check`、`npm run build` 通过。
- **发布**：`npm run build` 生成 Windows x64 release `23,580,160 bytes`，SHA-256 `4C3CDC19F307041F8A45C4E4D1E1B0EEA4F164D838DF066C375482D294279EDB`。

### R39.9：笔记 AI 崩溃日志捕获与面板恢复

- **前端崩溃日志**：新增 `lib/crashLog.ts`，`entries/notes.tsx` 在渲染前调用 `installCrashLogging("notes")`：捕获 `window.error`、`unhandledrejection`、`console.error`（最近 40 条 breadcrumb），并记录 AI 生命周期（`ai.menu.open/close`、`ai.skill.submit/accept/discard/retry/stop`、`ai.manual.submit`、`ai.request.start/abort/done/error/sendFailed/exception`）。所有报告通过 Tauri command `report_frontend_crash` 写入 `<data>/logs/crash.log`（同时写一条摘要到 `main.log`）；bridge 不可用时保存到 `localStorage["lexora.lastCrash"]` 兜底。
- **React ErrorBoundary 恢复**：新增 `components/notes/NotesErrorBoundary.tsx` 包裹 `NotesWindow`；渲染/生命周期崩溃时显示可操作的故障页（标题、说明、重新加载笔记面板、尝试恢复当前面板、错误详情堆栈、日志位置），并上报 `kind=react-error-boundary`（含 `stack`/`componentStack`/breadcrumbs）；在 fallback 状态再次触发 `notes-show`（Alt+R/托盘）会自动 `location.reload()` 恢复，不必重启应用。新增 zh/en `notes.crash.*` 6 个文案键（i18n 计数 1450）。
- **Rust 侧兜底**：新增 `commands::report_frontend_crash`（payload 截断到 60k 字符、经 logger 脱敏；panic hook 也写入 `logs/crash.log`）；`notes::show` 在 notes 窗口丢失时记录日志并用 `WebviewWindowBuilder` 按原配置重建同 label 窗口；`notes::handle_destroyed` 记录销毁事件与原因提示；`notes_show` 正常日志输出。结构化捕获到 `window.error`、Promise rejection、boundary error、breadcrumbs、UA、URL、时间戳。
- **测试**：`crashLog.test.tsx` 2 项通过（window.error + breadcrumbs 上报到 `report_frontend_crash`；ErrorBoundary 渲染崩溃显示中文 fallback、上报 componentStack、点击「尝试恢复」后重新渲染成功）；i18n 17 项通过；`typecheck:web`、`build:web`、`cargo check` 通过。
- **发布**：`npm run build` 生成 Windows x64 release `23,580,160 bytes`，SHA-256 `93294DD0D9BBFE870ADC754FD8ACD510662CB112DA832F0B0725299B114CAFDA`。

### R39.8：反馈 B 底部三按钮确认、反馈 A 跟随光标/生成结束位置

- **反馈 B（技能）独立确认条**：`AILoadingBar` 在技能运行结束（`skillRun` 非空、非 loading、status ready/error、有最终文本）时不再让 AIMenu 复用反馈 A 的纵向菜单，而是在笔记区底部居中显示固定横向 **三按钮：接受 / 丢弃 / 重试**（`data-testid="ai-skill-confirm-bar"`，位于 `.nt-editor-wrap` 中心、bottom 24px）。划词技能仍保留只读结果预览卡 `AIChatEditor` 在选区处（无输入框/无按钮）；光标技能结果已内联在文档，不再弹任何 AIMenu。`AIMenu` 对 `skillRun` 分支在 loading 返回 null，完成后仅划词 chat 模式返回 `onOpenChange` 无效的只读预览 Popover，不再显示 A 的输入/确认菜单。
- **技能确认动作实测（mock 流）**：划词 `改进写作` 完成后确认条 `[707,880,242,46]`，三个按钮 x=714/794/872 同一 y=887 横向排列；点击「接受」→ `replaceSelectionAIChat` 替换选区、保存 `这一段是AI生成的结果内容。 applies ...`，确认条隐藏。光标 `/ai → 续写` 完成后同样横向三按钮、无 `[cmdk-root]`；点「重试」250ms 后重新进入 loading `思考中…` 且 `sendCount=2`，再次完成恢复确认条；点「丢弃」撤销内联预览、确认条消失、正文恢复原状。均无 console 错误。
- **反馈 A 确认锚点跟随光标/生成结束位置**：手动 Ask AI 完成时新增 effect 在非 loading 且已有结果时重算 anchor：优先当前 Slate 选区（保持展开选区位置），否则取当前光标，或 DOM 里最后一个 AI 生成文本叶（`.slate-ai / bg-purple-50` 等）的末尾 rect；并监听 `selectionchange`/`resize` 更新。实测手动光标提问内联生成后，最后生成叶 `[384,325,207,22]`（结束 x=591, y=347），确认菜单 `[591,375,240,142]` 出现在生成结束位置右下方；划词手动反馈仍锚定选区下方 `[384,319,240,38]`。不再停留在固定中心或旧的初始位置。
- **发布**：`npm run build` 生成 Windows x64 release `23,571,456 bytes`，SHA-256 `76A3F7C366FE4DFB62450964727CF2F262FD774445C3D59FB7278D4466A8822A`。

### R39.7：Ask AI 跟随光标定位与两种反馈形态

- **Ask AI 面板跟随光标/选区**：`ai-menu.tsx` 不再用整块 DOM 作为 Popover anchor（原先 `toDOMNode(block)` + `align=center` 导致菜单固定居中在笔记列中间）。新增 `getAIAnchorRect`：优先取 `editor.selection → editor.api.toDOMRange` 的选区 rect/折叠光标 rect（取不到时回退 block DOM rect），用 Radix virtual anchor 的 `getBoundingClientRect` 传给 `PopoverAnchor`；`PopoverContent` 改 `align=start / side=bottom / sideOffset=6 / collisionPadding=12`。实测划词菜单出现在选区左下方 `rect x=384,y=319`（选区 left=384,bottom=313）；`/ai` 光标菜单出现在光标位置 `x=384,y=351`，不再在笔记列中间。
- **反馈形态 A：选区手动 Ask AI 提问（不选技能）**：输入问题回车时清除 skill-run 标记，AIMenu 保留在选区/光标正下方作为紧凑 loading 条；`isLoading` 文案改为按 `useLastAssistantMessage().text` 是否存在判断——首个 chunk 前 `思考中…`，收到文本后 `编辑中…`。实测 `[data-testid=ai-status-bar]` 不存在；`rect [384,319,240,38]`：T120 `思考中…`，T570 `编辑中…`，完成后出现 `接受/丢弃/插入下方/重试`。
- **反馈形态 B：Ask AI 技能（划词技能或斜杠 `/ai` 技能）**：
  - 新增 `lib/notes/aiSkillRun.ts`（`useSyncExternalStore` 小 store）记录本次请求是否是配置技能。技能 `onSelect` 标记 `skill.id`；手动输入/重新打开菜单/关闭时清空。`AIMenu` 在 loading 且技能运行时返回 null（不在光标处叠两条反馈）。
  - `AILoadingBar` 现在显式挂在 `NotesPlateEditor` 的 Plate 上下文里（之前 AIKit `afterContainer` 只被 PlateContainer 渲染，我们的自定义 wrapper 没渲染它，导致底部状态条从未出现）。样式改为 `position: fixed`，`left` 由 `.nt-editor-wrap`（不含侧栏）的实时 rect 中心计算（ResizeObserver/resize 更新），`bottom: 24px; transform: translateX(-50%); z-index: 60`；文案用最后一个 assistant 文本有/无判断 `思考中…` → `书写中…`；底栏含转圈、`停止`按钮与 `Esc`。完成或点击停止后 `isLoading=false` 自动隐藏；停止会调用 `api.aiChat.stop()` → transport abort → `notes_ai_abort`。
  - 实测（mock 600/1000/1700ms）：划词技能点击后底栏 `[722,880,213,46]`（中心 828.5，与笔记区 328..1328 中心一致）：Thinking→Writing→1700ms 后底栏消失并出现结果 `接受/丢弃/插入下方/重试`；`/ai` 的 `续写` 同样显示底栏 Thinking→Writing→完成隐藏；手动选区提问不显示底栏，只在选区下显示 Thinking→Editing。点击底栏 Stop：`__aborted=true`、底栏隐藏、流停止，无错误。
- **发布**：`npm run build` 生成 Windows x64 release `23,570,944 bytes`，SHA-256 `20F97261DF11AC53C0E5CA0472DFC675FC4E3DF8C10ECB8F5733E9D7B50D21B7`。

### R39.6：Ask AI 技能配置、点击交互修复与编辑器多语言

- **Ask AI 面板自适应宽度**：`ai-menu.tsx` 去掉 `width = anchorElement.offsetWidth` 的全列宽，改为 `w-max min-w-[240px] max-w-[min(92vw,560px)]`；实测划词菜单宽度由整栏（~888px）缩为 240px，随内容自适应且最高 560px。
- **AI 技能移入快捷笔记配置页**：
  - 新增 `lib/notes/aiSkills.ts`、`notesAiSkillsContext.tsx`，设置 schema 增加 `notes.aiSkills`（Rust `NotesAiSkill` + `ai_skills`，normalize/默认内置 11 个）。内置划词技能 6 个：`improveWriting / emojify / makeLonger / makeShorter / fixSpelling / simplifyLanguage`；内置光标技能 5 个：`generateMdxSample / generateMarkdownSample / continueWrite / summarize / explain`。每个技能有 `enabled`、可修改 `prompt`（留空恢复内置默认）、自定义技能可设 `name`、删除、在「划词改写 / 光标续写」间切换分类。
  - `NotesPanel.tsx` 替换原占位页：按交互分类展示内置与自定义技能，支持启用开关、铅笔展开/折叠提示词编辑、内置技能恢复默认、添加划词/光标技能、自定义删除与分类切换；`settings.css` 增补样式。目标测试 `NotesPanel.test.tsx` 3 项通过（中文/英文分组渲染、内置提示词修改+重置、添加/删除自定义光标技能）。
  - `NotesRoot` 在 `get_state`/`notes-show`/窗口 focus 时读取 `settings.notes.aiSkills`，传给 `NotesWindow → NotesPlateEditor → NotesAiSkillsProvider`；AI 菜单按上下文选择当前启用技能：有选区显示 `mode=selection` 技能组，光标/空行显示 `mode=cursor` 技能组；无启用技能给出设置引导。
- **Ask AI 技能交互与 Plate 对齐**：
  - AI 菜单不再使用写死的 `cursorCommand/selectionCommand`，改为配置技能。**划词技能**以 `mode: 'chat'` 提交：AIChatEditor 预览，Accept/Discard/Insert below/Try again；**光标技能**以 `mode: 'insert'` 提交：光标处 inline 流式插入，Accept/Discard/Try again。结果态继续使用官方 suggestion 菜单（已本地化）。
  - 修复技能不工作根因：`use-chat.ts` 的 `buildLexoraPrompt` 之前把 `{editor}` 原样发给模型（Continue writing / Add a summary / Explain 的内置提示词都含占位符）。现在把 `{editor}` 替换为 `extractNotesAiContext` 得到的选中文本/当前段落/全文尾部上下文；无占位符的 prompt 仍自动附加上下文。实测 mock 流下光标 `continueWrite`、`generateMarkdownSample`、`summarize` 发送的 prompt 已不含 `{editor}`，分别带当前上下文/重要内容；划词自定义技能返回预览并展示 `Accept/Discard/Insert below/Try again`；自定义 `notes-custom-long` 与内置提示词覆盖均从配置读取生效，禁用技能从菜单隐藏。
- **跟随界面语言多语言**：新增 `lib/i18n/notesMessages.ts`（zh/en 各 118 个键，合并入 `MESSAGES`；`i18n.test.tsx` 计数更新为 1444，17 项通过）。已本地化：编辑器划词工具栏 `Ask AI` 与格式/评论/建议/链接/公式/More；官方斜线 Command 面板分组与全部条目；Turn into 下拉与 tooltip；AI 菜单输入占位、等待/编辑/写入/停止、结果操作、技能名称与提示词；Link 浮层占位/编辑；Date 日历（date-fns `zhCN/enUS`）与 Today/Yesterday/Tomorrow/Pick a date；Excalidraw `langCode`。`NotesRoot` 在 focus/notes-show 重新同步 locale 与技能，切换界面语言后编辑器文案随之更新。实测 `locale=en` 显示 `Selection rewrite / Improve writing / Ask AI anything...`，`locale=zh` 显示 `光标续写 / 续写 / 添加摘要 / 解释说明`。
- **发布**：`npm run build` 生成 Windows x64 release `23,570,432 bytes`，SHA-256 `085750564BA26FE495D8D62241FDF1B7AA902628D33C4EBCAF50BDD1BDA0DFC4`。

### R39.5：Command 层级、斜体/Suggestion、Date、语法高亮、Excalidraw/Code Drawing

- **Command 面板层级**：`inline-combobox.tsx` 的 `z-500` 不是 Tailwind 3 默认类，未生成 z-index，菜单被后续文本/表格盖住。改为 `z-[1000]` + `border` + 官方 `bg-popover` 不透明背景；实测 `z-index:1000`、背景不透明、无 Footnote 项、可见文本正常。
- **斜体 / Suggestion**：
  - 斜体 mark 正常生成 `<em class="slate-italic">`，但 Rare UI 全局 `font-synthesis:none` 使无 italic face 的中文字体看起来不倾斜；`plate-shell.css` 为笔记内 `em/i/.slate-italic` 开 `font-synthesis:style`（computed `fontStyle:italic; fontSynthesis:style`），保留原字体。
  - Suggestion 按钮之前用 `text-brand/80`，`brand` 在 Tailwind 配色中为 `var(--lx-accent)`（不支持 `/80` alpha 修饰），选中态无可见变化。改为 `aria-pressed` + 激活时 `bg-emerald-100 text-emerald-700`；实测点击前后 computed `bg` transparent→`rgb(209,250,229)`、color 墨色→`rgb(4,120,87)`，输入文字显示绿色 suggestion mark，保存 Markdown 不写 suggestion mark。
- **Date 日历错乱**：`calendar.tsx` 使用 Tailwind v4 的 `size-(--cell-size)/h-(--cell-size)/px-(--cell-size)/w-(--cell-size)/min-w-(--cell-size)`，Tailwind 3 不生成导致周/日无固定格宽。改为 `[var(--cell-size)]` 任意值；实测日历面板 248×291、七个 weekdays 各 32px 等宽、day button 32×32 对齐，月份导航/选中日正常；截图 `final-date-calendar.png`。
- **Code Block 语法高亮**：`code-block-node.tsx` 的 `**:[.hljs-*]` v4 变体在 Tailwind 3 不生成，lowlight 实际已生成 token class 但无配色。`plate-shell.css` 补 GitHub 风格 `.hljs-keyword/string/number/comment/attr/name/...` 配色；实测 TS：`const` rgb(215,58,73)、字符串 rgb(3,47,98)、数字 rgb(0,92,197)、注释 rgb(106,115,125)；切语言保存 ```` ```javascript ```` 后 token 随语言重算。
- **Excalidraw 实装**：新增 `registry/ui/excalidraw-node.tsx`、`plugins/excalidraw-kit.tsx` 并注册 `ExcalidrawKit`；懒加载真实 `@excalidraw/excalidraw` 画布（`h-[480px]`）。官方 `useExcalidrawElement` 同步写回在 React 18 mount 时触发 Slate stale element（`Unable to find the path for Slate node`），改为按 element id 解析最新路径 + 用户交互后 350ms debounce 写回 `data`；初始 mount 回调忽略。实测真实画布出现，选 Rectangle 拖拽画矩形，保存 `<excalidraw payload="...">`，base64 解码 `elements:1,type:"rectangle"`，无错误；复开 `<excalidraw payload>` 可还原画布。Markdown 新增 `excalidraw` rule（payload 属性 base64 JSON）。
- **Code Drawing 实装**：新增 `plugins/code-drawing-kit.tsx`，使用官方 `CodeDrawingElement`；实测斜线插入后显示 Mermaid 代码输入 + 预览 + 删除按钮；输入 `graph TD; A-->B;` 后右侧渲染节点图（img 输出），保存 `<code_drawing payload="...">`，解码 `data:{drawingType:"Mermaid",drawingMode:"Both",code:"graph TD; A-->B;"}`；复开回填 textarea 并恢复预览。Markdown 新增 `code_drawing` rule（同 payload 属性）。
- **移除 Footnote**：斜线菜单与 Insert 菜单的 Footnote 项删除，`BaseFootnoteReferencePlugin/BaseFootnoteDefinitionPlugin` 不再注册；斜线面板实测 `hasFootnote:false`。
- **发布**：`npm run build` 生成 Windows x64 release `23,526,912 bytes`，SHA-256 `487D415985E0871D1ABCBBB80E4DD80483505C6D0ECE3A51039A55BD336D9090`。

### R39.4：修复官方 Plate UI 回归（顶部栏/划词栏/Block 操作）

- **移除顶部固定栏**：`plate-kit.ts` 不再装 `FixedToolbarKit`，只保留官方 `FloatingToolbarKit` 划词栏；标题区下方不再出现横向滚动工具栏。
- **划词栏位置 + React 18 兼容**：官方模板按 React 19 写，`ToolbarButton`/`ToolbarToggleItem`/`Button` 未 `forwardRef`；React 18 下 Radix `asChild` 丢 ref，导致所有 Dropdown/Popover 的 anchor 为 null（菜单/弹出层停在 `translate(0,-200%)` 或屏幕外，Text 下拉、Link、Comment、More、代码语言、表格颜色/边框等全部失效）。三个组件补 `forwardRef` 后下拉/弹层恢复定位。官方 `FloatingToolbar` 的 `@floating-ui/react` 虚拟参考在 React18/当前 webview 下仍停在 (0,0)，改为按 DOM Selection range 计算 fixed 坐标（上方放不下自动下方，滚动/resize 更新，portal 到 body）；官方 `Toolbar`/`FloatingToolbarButtons` 外观与按钮保持。实测划词栏在选区正上方；Text 下拉在 trigger 下方 (241,321) 展开；More 显示 `Keyboard input / Superscript / Subscript`；Link 弹出并实际插入 `[这是斜体测试](https://example.com)`；斜体按钮生成 `<em class="slate-italic">` 并保存 `_这是斜体测试_`。
- **数学/内联/高级块保存错误**：`MarkdownPlugin` 补官方 `remarkMath`、`remarkMdx`、`remarkEmoji`、`remarkMention` 与 `plainMarks: [suggestion, comment]`，补 `BaseFootnoteReferencePlugin/BaseFootnoteDefinitionPlugin`。修复 `Cannot handle unknown node inlineMath`（行内/块公式）、`mdxJsxFlowElement`（Callout/TOC/Column）、`mdxJsxTextElement`（Date）导致的保存失败；公式弹层、Date、Callout、TOC、3 columns 现在正常插入并保存。`remarkMdx` 遇到正文比较符号 `<290` 会让 Plate 回退成部分解析（CHANGELOG 被吞）；`deserializeNoteMarkdown` 现只对代码区外不能作为合法标签开头的 `<` 转成 `&lt;`，CHANGELOG 恢复完整（437 wrappers / 67 headings，Pretext 68 块），媒体 3 轮往返仍一致。
- **Comment 崩溃**：真实根因是 `CommentCreateForm.onAddComment` 在 Slate 文本标记变换完成前就调用 `editor.setOption(discussionPlugin,'discussions',...)`，`BlockDiscussion` 重渲染读到已被 `setNodes(split:true)` 替换掉的旧 text leaf，Slate `findPath` 抛 `Unable to find the path for Slate node: {"text":"这是斜体","comment_draft":true,"comment":true}`；且 `BlockDiscussion` 的 `aboveNodes` 包裹所有节点（含 text leaf）。修复：Slate 变换用 `withoutNormalizing` 批处理并先完成 comment mark 更新，再更新 discussions 选项；`BlockDiscussion` 对 text leaf 直接返回 children；输入框 reset 放到最后。实测添加评论不再崩溃，评论标记/计数正常。
- **Suggestion 工具**：原按钮点击实际已切换 `isSuggesting`（`text-brand` class 生效），但此前 comment/suggestion/unknown inline 保存问题叠加导致观感无效；补 `plainMarks` 后打开 Suggestion edits 输入的建议实时显示且保存 Markdown 不写 suggestion mark（原文档保持）。实测切换前后 `text-brand` false→true，输入「建议新增」无异常。
- **Code Block 语言**：按钮 ref 修复后 Popover 正常打开搜索框和官方语言列表，实测由 `ts` 切换为 `JavaScript`，保存为 ```` ```javascript ````。
- **Table 背景/边框**：单元格 `bg-(--cellBackground)` 是 Tailwind v4 写法，Tailwind 3 不生成；改成 `bg-[var(--cellBackground)]`（`table-node.tsx` + static）。实测选颜色 #999999 后 `--cellBackground:#999999`、computed `rgb(153, 153, 153)`；Cell borders 下拉正常展开，取消 Border Top 后 `::before` `border-top-width` 由边框变 `0px`。
- **发布**：`npm run build` 生成 Windows x64 release `19,983,872 bytes`，SHA-256 `3A2845E743D487F4B96C9BB97277FD019F6D3785C83921D02FD98FCCDA7E72B9`。

### R39.3：完整对齐 Plate Playground 官方 UI 与插件栈

- **不再保留自建编辑器皮肤/工具栏/中文斜线菜单**：同步官方 `udecode/plate-playground-template` 的 `components/ui`、`components/editor/plugins`、hooks、lib（191 个文件，路径重写进 `frontend/src/registry`，缺失依赖 `@platejs/docx`、`@platejs/docx-io`、`@platejs/juice`、`@platejs/excalidraw`、`@radix-ui/react-context-menu`、`html2canvas-pro`、`pdf-lib`、`radix-ui`、`cn`、`@faker-js/faker` 已安装）。
- **官方 EditorKit 全部接入**：`components/notes/plate-kit.ts` 现在按官方 Playground 装配 `AIKit, BasicBlocks, CodeBlock, Table, Toggle, Toc, Media, Callout, Column, Math, Date, Link, Mention, BasicMarks, Font, List, Align, LineHeight, Discussion, Comment, Suggestion, Slash, Autoformat, CursorOverlay, BlockMenu, Dnd, Emoji, ExitBreak, TrailingBlock, Docx, BlockPlaceholder, FixedToolbarKit, FloatingToolbarKit`；唯一省略 `CopilotKit`（依赖 Next 的 `/api/ai/copilot` 与 faker 流式 mock），Markdown 继续用 Lexora GFM-only + R37 raw HTML 规则（避免 remarkMdx 吞 CHANGELOG）。Lexora 的 `use-chat.ts` Lexora transport 与 AI 菜单 `toolName: 'generate'` 映射保持。
- **Blocks/Command 面板/划词工具栏已改为官方组件**：
  - Blocks：官方 `heading-node/paragraph-node/block-list/blockquote-node/code-block-node/table-node/media-*-node/callout-node/column-node/equation-node/toggle-node/toc-node` 等上游组件与默认 Tailwind 样式；删除自建 `plate-notes.css`（不再有 R38 Notion 覆盖、自定义 R38 标题/表格/代码卡/胶囊工具栏 CSS）；`plate-shell.css` 只保留布局宽度、外观模式（serif/mono/small/fullwidth/lock）和 Pretext 估算接点。
  - 划词工具栏：官方 `FloatingToolbar` + `FloatingToolbarButtons`（`Ask AI / Text 下拉 / B I U S code / 行内公式 / Link / Comment / Suggestion / More`），固定顶部 `FixedToolbar` + `FixedToolbarButtons`（Undo/Redo、AI、import/export、插入、转块、字号、标记、颜色、对齐、列表/折叠、链接/表格/emoji、媒体、缩进行高、更多）。
  - Command 面板：官方 `slash-node` + `inline-combobox` 英文默认分组与条目（AI / Basic blocks: Text, Heading 1-3, Bulleted/Numbered/To-do list, Toggle, Code Block, Table, Blockquote, Callout / Advanced blocks: TOC, 3 columns, Equation, Excalidraw, Code Drawing / Inline: Date, Footnote, Inline Equation），官方 `.slate-blockToolbar`/`BlockMenuKit`/`DndKit` 块手柄与上下文菜单。
- **适配与新栈验证**：`NotesPlateEditor` 仅保留 Plate 挂载、笔记加载/保存、data-URL 媒体 paste/drop、AI 草稿保存门控；官方 `Editor`（variant none）直接渲染 EditorKit。`typecheck:web`、`build:web` 通过。官方英文斜线菜单 12 个条目（Table、Callout、TOC、3 columns、Equation、Excalidraw、Code Drawing、Date、Footnote、Inline Equation、Toggle、Code Block）逐项点击无异常、页面不崩；官方选区工具栏 `Ask AI` 走官方 selection 菜单→Improve writing→mock 流→预览→Accept/Discard/Insert below/Try again 实测通过；媒体 3 轮往返仍通过；`/ai` 光标内联流式仍通过；空笔记切换仍不发 `notes_save`（~6-9ms）；CHANGELOG 428 个顶层 wrapper 中 67 个纯文本段落/标题获 Pretext 估算，误差 ≤0.01px 级别（新版官方 wrapper DOM 已适配；列表/复杂块不加 content-visibility）；大→空切换 ~47ms，空→CHANGELOG ~299ms（一次 238ms long task，官方全量插件后比精简栈重）。截图：`official-selection-toolbar.png`、`official-slash-menu.png`、`official-dom.png`、`official-ai-*.png`。
- **保留限制**：Excalidraw/Code Drawing 菜单条目存在但未配置对应交互插件（与模板依赖一致，点击生成空占位）；CopilotKit 未接入；AI Comment/diff 工具未接 Lexora（Comment 菜单项隐藏、edit→generate）；旧 `<details>` 转 toggle 仍保留本地回退折叠；真实模型调用仍待用户实测。`npm run build` 生成 Windows x64 release `20,552,704 bytes`，SHA-256 `CB530EF1AB546A60096271DDBB95C0754D8CD0ACE185291C3D3E12119FF55795`。

### R39.2：AI 交互回归 Plate 官方 AIKit 默认体验

- **不再自造 AI 面板**：删除 `NotesAiPanel.tsx` 与 `plateAi.ts` 自定义 AI 面板；接入官方 `ai-kit.tsx`、`ai-menu.tsx`、`ai-chat-editor.tsx`、`ai-node.tsx`、`ai-toolbar-button.tsx`、`cursor-overlay-kit.tsx` 与 `use-chat.ts` 结构（`plate-kit` 装配 `AIKit` + `BlockSelectionPlugin`，保留自建 `MarkdownPlugin`，不复用会重新引入 remarkMdx 的官方 MarkdownKit）。选区工具栏 AI 按钮、斜线 `/ai` 菜单项都直接调用 `editor.getApi(AIChatPlugin).aiChat.show()`；官方 `mod+j` 快捷键可用。
- **官方菜单与流式状态机**：Selection 菜单显示官方默认命令 `Improve writing / Emojify / Make longer / Make shorter / Fix spelling & grammar / Simplify language`；光标菜单显示 `Generate MDX sample / Generate Markdown sample / Continue writing / Add a summary / Explain`；英文标签与 Plate 默认一致。选区命令生成时在 `AIChatEditor` 预览并显示 `Accept / Discard / Insert below / Try again`；光标 `Continue writing` 走 AIKit 原生 `streamInsertChunk` 内联流式预览，结束后同样可 Accept/Discard/Try again。`Accept` 替换选区或保留内联结果，`Discard` 丢弃，`Try again` 重发。评论菜单项与 `edit` diff 工具未接入（无评论系统，菜单命令统一映射到 `generate`；隐藏 Comment 项）。
- **Lexora 传输**：`frontend/src/registry/components/editor/use-chat.ts` 用 `@ai-sdk/react` 的 `useChat` + `DefaultChatTransport`，自定义 fetch 把 `notesAiAPI` 的 Rust `notes-ai-event` 流转换成 AI SDK UIMessage SSE 协议（`start/start-step/text-start/text-delta/text-end/finish-step/finish/[DONE]`）；请求同时带 `ctx.children/selection/toolName`；`extractNotesAiContext` 用临时 Plate editor 提取选区或当前块/全文末尾文本，构造 Lexora 提示词（不再需要 Next API / Vercel Gateway / 外部服务）。停止/取消会调用 `notes_ai_abort`。空白/无选区时仍可生成（上下文为当前块或全文末尾）。
- **预发布观察（mock 流）**：`probe-plate-ai-official-flow`/`accept`/`cursor-accept`：选区 `Improve writing` → 流式 `Editing...` → 预览显示 → `Accept` 替换选区且 Markdown 保存；`/ai` 真实鼠标选中 → 光标菜单 → `Continue writing` → 流式文本实时出现在文档 → `Accept` 后保存最终内容；草稿 `withoutSaving` 不触发自动保存；`AIPlugin` 的 `aiChat` anchor 渲染补齐了 children，消除 `renderElement didn't render the children ...` 报错；无控制台错误。真实 Rust 模型调用仍待用户实测（沿用 notes_ai_send，payload 未变）。`npm run build` 生成 Windows x64 release `19,715,072 bytes`，SHA-256 `CFD1F2151A9B5EF5BB66A2C03E80DB19399B6D81DDAB4C9FDC5A5CB6A3515B0B`。

### R39.1：Plate 预览版回归修复（切换卡顿、表格崩溃、列表标记、重排）

- **切换笔记卡顿**：根因一，Plate 的 `onChange` 在 `setValue()` 后的下一 commit 才回调，旧的同步 suppress 失效，导致每次切换都触发一次无意义的 `notes_save`；改为跨 macrotask 的 suppress 定时器，空笔记互相切换实测不再发出 `notes_save`。根因二，`editor.tf.setValue` 实际走 `replaceNodes(at: [], children: true)`，每个块产生一个 remove/insert operation，Plate ListPlugin 对每个 operation 都用 `api.node(next(path))` 并抛出/序列化整棵 265KB 文档（一次切换 400+ 次 JSON.stringify，约 600ms）；改为直接 `editor.children = nextValue` + 清空 selection/marks/operations/history + `editor.onChange()`。CHANGELOG→空笔记实测 780ms/763ms long task → **约 20ms、无 long task**；空笔记→CHANGELOG 约 200ms（一个 140ms long task，明显优于之前 ~900ms）。
- **表格崩溃**：`insertBlock` 调用了未注册的 `SuggestionPlugin.suggestion.withoutSuggestions`，在斜线插入表格（以及其它走该分支的块）时立即 `TypeError`；移除 transforms 中两处无用建议包装。另把 `TooltipProvider` 从仅包选区工具栏扩到整个编辑器（含 PlateContent 渲染的表格工具条/Tooltip），避免表格渲染后 `Tooltip must be used within TooltipProvider` 的二次崩溃。headless 验证 `/table` 插入成功、点击单元格输入「单元格内容」保存正常、无前端异常。
- **列表前缀/checkbox 消失**：Pretext 对顶层 `.slate-p` 加 `content-visibility:auto`，建立 paint containment 后把列表块盒外的 marker/checkbox 裁掉；现在明确排除 `role=listitem`/包含 `ol,ul,checkbox` 的列表 wrapper，复杂块同样不标。复测无序/有序/待办前缀与红色选中 checkbox 全部恢复。
- **重排卡顿**：`PlatePretextBlockLayout` 从“每次输入后全量 getComputedStyle + 估高”改为 dirty-only：MutationObserver 只标脏被改顶层块，全量只发生在首次/宽度或字体变化/结构替换；`NotesPlateEditor` 用 `memo(forwardRef(...))` 隔离父窗口 saveState 等重渲染。CHANGELOG 打字 10 字 wall ~63ms、收窄/还原均在 1s 观察窗口内无 long task；估高范围仅普通段落/标题，**65/416 顶层块**获估算，65 块真实高度平均误差 0.09px、最大 0.11px、0 >0.5px（R39 初版 407/407 估算中 18 块差一行；现以覆盖率换 marker/checkbox 正确与更准的文本块）。
- **AI 手感小改**：续写结果的主按钮改为「接续到原文」，在捕获的选区/段落末尾原位追加，不再先拆成新段落（无捕获 range 时仍回退为插入下方）；其余 AI 交互逻辑保持。
- **验证**：`typecheck:web`、`build:web`；列表 marker 恢复截图；表格插入/输入测试；AI mock 流式/替换/保存；切换+编辑保存（切换不产生 `notes_save`，输入才保存为 `新内容`）；CHANGELOG 估高/输入/收窄/切换性能探针；无前端异常。`npm run build` 生成 Windows x64 release `19,539,456 bytes`，SHA-256 `B71422C31A7AC02F97AB3628A642DF784DDF38B620549A3B27319A6FA8076494`。

### R39：快捷笔记迁移 Plate.js（Phase 0–3 首轮完成）

- **内核切换**：`NotesWindow` 由 BlockNote/Mantine 切到 Plate 53.6.1（`@platejs/react`/Slate），`notes` 入口移除 `@blocknote/mantine/style.css`，依赖移除 `@blocknote/core|mantine|react` 与 `@mantine/core|hooks`。`frontend/src/registry/` 由 Plate 官方 registry 复制（组件、插件 kit、shadcn 基础件）；`components/notes/plate-kit.ts` 装配块/行内样式/链接/列表/缩进/代码/表格/媒体/斜线/折叠/Markdown 插件。
- **Markdown 兼容**：`plateMarkdown.ts` 负责反序列化/序列化；发现 `remark-mdx` 会把真实 CHANGELOG 后续内容吞进首个列表项（407 顶层块 → 5 块），改为仅 `remark-gfm` 并用 raw HTML block 归一化。`plateMediaMarkdown.ts` 恢复 R37 格式：`<img width>`/`<figure><img>`/`<video data-name width>`/`<figure><video>`/`<audio>`/`<embed>`/`<figure><a>` 与旧 `![x](data:video/…)` 加载为真正 Plate 媒体节点；保存时用 raw `html` mdast 输出 R37 风格 HTML，三轮 set→serialize 字节一致（图片宽度/名称/图注/视频/音频/文件）。不再保留原 BlockNote 导出路径。
- **Notion UI**：新增 `plate-notes.css`，复用 R38 `--nt-*` token，把 Plate DOM（`.slate-h1…h6`、`.slate-p`、`[role=listitem]`、`.slate-code_block`、`.slate-table`、`.slate-img` 等）映射为原视觉；选区工具栏改为自建 DOM Range fixed 定位墨色胶囊（块类型下拉、加粗/斜体/下划线/删除线/行内代码、列表/待办/缩进、链接、AI）；斜线菜单与块类型菜单中文化并换 Notion 皮肤；serif/mono/small/full-width/锁定模式映射到 Plate DOM。
- **媒体插入**：`plateMediaInsert.ts` 通过 FileReader 读取 data URL，粘贴/拖入/斜线选择文件插入 img/video/audio/file；图片按自然尺寸限制（最小 120、最大 720px），文件节点允许 `data:` URL 下载。实测粘贴 PNG+TXT 自动保存为 R37 raw HTML 并可点击。
- **折叠标题**：旧 `<details open><summary><h3>…</h3></summary>…</details>` 递归迁移为 Plate `toggle` 节点（保留 H1–H6 level、open、子块与 id）；`ToggleElement` 使用本地 state + 节点 `open` 持久化，点击折叠实测 `aria-expanded=false`、子块 `display:none`，保存为无 `open` 的 `<details>`；展开后可再次折叠。原 details 展开内容往返保留。
- **AI（Lexora 现有通道）**：Rust 新增 `notes_ai_send` / `notes_ai_abort`（`cargo check` 通过），复用 `engine.chat_stream` 与当前模型配置，独立 `notes_ai_task` 槽位，事件只发 `notes` 窗口（`notes-ai-event`），不打断聊天窗口；前端 `notesAiAPI` + `NotesAiPanel` 提供 ✨AI 选区按钮与 `/ai` 斜线入口：续写/改写/精简/翻译/解释 + 自定义指令、流式预览、停止/重试、替换选区/插入下方（Markdown 解析成块）、Ctrl+Z 可撤销。headless Chrome + mock 事件流端到端通过；真实模型 E2E 尚未跑。
- **Pretext 适配**：新增 `platePretextLayout.ts`（挂载于 `.nt-editor-wrap`），对顶层纯文本段落/标题/列表项用 Pretext `prepare/layout` 估高写 `--nt-plate-est-h`，CSS `content-visibility:auto` + `contain-intrinsic-block-size`；MutationObserver/ResizeObserver/字体加载失效与 8ms 时间片。CHANGELOG 407/407 顶层块均获估算，平均误差 1.24px、最大 25.44px（18 块 >0.5px，主要跨行行内代码；R38 BlockNote 版本为 ≤0.2px）。复杂块（引用/代码卡/表格/媒体/折叠）不加 content-visibility。旧的 `pretextLayout.ts` 仅保留历史参考（不再由 NotesWindow 引用）。
- **验证**：`typecheck:web`、`build:web` 通过；真实 CHANGELOG 407 顶层块、63 个目录项、末目录跳转落底；锁定/解锁 contenteditable 切换；serif/mono/small/fullwidth 计算样式正确；媒体 3 轮往返；AI mock 流式/替换/保存；无前端异常。`npm run build` 生成 Windows x64 release `19,542,528 bytes`，SHA-256 `A3ED8125AA23A879613866FAB8242FADAC14309E8483C5E30834C6535DD35CEE`。分支 `feat/notes-plate`，master 保持 R38 `99a785f` 不自动合并。

### R38：快捷笔记 Notion 风格换肤（纯样式层，不换编辑器）

- **视觉方向**：「安静的纸面、精确的墨色、紧凑的浮动墨色胶囊」——保留 BlockNote/Tiptap 与 Taste 调色板（浅色/暗色都跟随 `--lx-*`），只重做视觉语言。设计 token 挂在 `html[data-window="notes"]`（`--nt-panel / --nt-hair / --nt-menu-bg / --nt-float-*` 等），因此挂在 `<body>` 下的 Mantine portal（块类型下拉、斜线菜单、浮层）与主界面共享同一套颜色。
- **排版与内容**：修正默认 H1 选择器缺失导致的超大标题（H1 74.25px → 30px/700；H2 23px/680；H3 18.5px/660；H4 15.5px、H5 14.5px、H6 13px muted）；正文统一 15px / `line-height: 1.68`、柔和墨色 `--nt-ink-soft`，标题保持纯 ink；链接、行内代码、分割线、引用（中性 3px 竖线、无背景）、代码块（圆角浅灰卡 + 右上语言标签）、表格（圆角外框、 hairline 单元格、表头浅底、hover 行）、媒体与文件附件卡（图标+名称+图注）统一重做；拖拽缩放手柄从黑色长条改为 5px 主题色胶囊；选区高亮降为 16% accent。
- **折叠标题与列表**：toggle heading 改为 24px 互动区、13px chevron 仅旋转 SVG，hover 淡墨圆底；子内容与标题文字列对齐（不再额外 24px 缩进），嵌套列表保留 24px 缩进与 `--nt-indent-guide` 细引导线。无序/有序标记 26px 等宽列（圆点放大 1.22× 视觉、序号 0.84em tabular-nums），列表行高 1.68 不再被 marker 撑高；自定义 16px 圆角复选框（选中主题色 + 对勾、已完成文字删除线）；正文 `p` 行高与列表统一。
- **编辑器控件**：浮动格式工具栏改为 36px 高深色墨色胶囊（浅色下 #262624、暗色下 #2b2b29 + hairline 描边与柔和投影），按钮 28×28/圆角 6px，块类型按钮自动宽度 `段落 ▾`，图标 16px 白色；选中/按下用半透明白底而非默认 Mantine 蓝/白块；按内容分组插入细分隔线。块类型下拉与侧栏操作菜单统一圆角 10px、4px 内边距、30px 行高的菜单项；斜线菜单改为近白/抬升深色的 12px 圆角面板，32px 图标瓦片（当前项 accent 淡染）、清晰标题/副标题、灰色快捷键、分组小标题；块手柄 `+ / ⋮⋮` 为 24px 低对比按钮，hover 显现；文档标题 27–36px/700、元信息更安静。
- **侧栏与外壳**：Taste 面板混色 + hairline 分隔；新建按钮/搜索/筛选 tab/区块标签/笔记行改为 Notion 式安静 hover 与圆角；当前笔记使用中性选中底 + 左侧 2px accent 竖条，星标与关键动作保留 accent；标题栏品牌与窗口控制收敛为 28px 圆角图标。未改动原布局宽度、快捷键、数据格式。
- **Pretext 适配**：`pretextLayout.ts` 支持 toggle heading（`bn-toggle-frame > bn-toggle-slot > bn-block-content`）：新增 toggle 专用样式 profile（计入 frame padding）、chevron 偏移（24px + 2px gap），toggle 子块不再多计一级缩进；折叠时按 `aria-expanded=false` 不累加子块高度，点击 toggle 后下一帧重估；`MutationObserver` 增加监听 `aria-expanded`。修复列表 marker 因字体增大而撑高行盒的 5px 误差。
- **验证**：`typecheck:web`、`build:web`、`mediaMarkdown.test.ts` **8/8**；CHANGELOG 估算 372/372 顶层块与真实高度误差 ≤0.2px（变窄后 370/372 ≤0.5px，1 个跨行行内代码块多估一行 25.3px）；toggle 探测：折叠 60.34 vs 60.33px、展开 325.34 vs 325.20px、再折叠 60.34 vs 60.33px；目录中部跳转落点 20px、块菜单/斜线菜单/锁定解锁正常，无前端异常。媒体往返（图片宽度/图注/视频/文件/音频）与 220→260px 拖拽持久化复测通过。预览截图：`.tmp-ui/final-light-page.png`、`final-dark-page.png`、`final-light-toolbar.png`、`final-dark-toolbar.png`、`final-light-slash.png`、`final-dark-slash.png`。

### R37：快捷笔记媒体持久化（视频重开可用、图片宽度/图注与文件块不丢）

- **根因**：保存走 `blocksToMarkdownLossy`——视频被降级为 `![文件名](url)`，重开时被解析成 image 块，`<img src="data:video/…">` 自然显示为破图；图片/视频的 `previewWidth`（拖拽缩放手柄改的显示宽度）不进入 Markdown；带图注 `<figure>` 的外链导出也会丢掉 `<img width>`；file 块退化为普通链接。`note.content` 直接读回该 Markdown，所以离开笔记再打开即复现。
- **修复**：新增 `frontend/src/lib/notes/mediaMarkdown.ts`。`serializeNoteMarkdown` 在导出前把顶层 image/video/file 块临时替换为唯一 token（普通段落，避免改动用户正文），调用 BlockNote 导出后把 token 替换成 BlockNote HTML 解析器原生支持的 raw HTML：有宽度的图片 → `<img src alt width>`（有图注时包 `<figure><figcaption>`）、视频 → `<video src data-name width controls>`（有图注时 `<figure>`）、文件 → 无图注 `<embed src data-name>` / 有图注 `<figure><a href>…</a><figcaption>…</figcaption></figure>`；URL/alt/图注均做 HTML 转义，图注换行转 `&#10;`。无宽度且无图注/普通图片继续输出标准 Markdown `![alt](url)`，纯文字笔记导出路径不变。`NotesWindow.flushSave` 改用它生成保存内容。
- **旧文件兼容**：`loadEditor` 解析 Markdown 后调用 `restoreLegacyVideoBlocks`，把旧版导出的 `data:video/…` 或 `.mp4/.webm/.mov/.m4v/.ogv` URL 的 image 块（含子层）转回 video 块并保留 name/caption/previewWidth；旧文件里已丢失的图片宽度无法凭空恢复，重新拖拽调整后即可持久化。
- **验证**：`typecheck:web`、`build:web`；新增 `mediaMarkdown.test.ts` **8/8**；真实 notes 编辑器探针：带图注/宽度图片 220→拖拽缩放到 260 → 保存 Markdown 含 `width="260"` → 新编辑器重新打开 `data-preview-width=260` 且渲染 260px；含普通图片、图注宽度图片、视频、图注视频、旧格式视频、音频、文件（有/无图注）的笔记经两次「编辑-保存-新实例重开」后共 8 个媒体块类型/名称/宽度/图注全部保持，目录文字保留，无前端异常。

### R36：用 Pretext 文本测量消除快捷笔记大文档重排卡顿

- **引入 Pretext**：新增 `@chenglou/pretext@^1.0.0`（MIT，纯 JS/TS 画布文本测量与断行库，零 DOM reflow）。`frontend/src/lib/notes/pretextLayout.ts` 用其 `prepare/layout` 测量纯文本块、`prepareRichInline/measureRichInlineStats` 测量含粗体/斜体/链接/行内代码的富文本块，按当前字体、字号、行高、字距、块类型与可用宽度算出每个顶层块的精确高度；结果写入 `--nt-est-h`。
- **屏幕外跳过排版**：`notes.css` 给带估算高度的顶层 `.bn-block-outer[data-nt-est]` 设置 `content-visibility: auto; contain-intrinsic-block-size: var(--nt-est-h)`，远离视口的块不再参与浏览器文字排版与绘制；`codeBlock`、表格、分割线、媒体等无法可靠估算的块不加标记、保持原样渲染。`PretextBlockLayout` 挂载在 `.nt-editor-wrap`：`MutationObserver` 只把编辑涉及的块及祖先标脏，打字停顿 180ms 后才重估该块；`ResizeObserver` 仅响应宽度变化；Web 字体 `loadingdone` 后用画布探针宽度只重测实际受影响的字体 profile；字体/字号切换按 8ms 时间片分帧重估，不产生单个长任务。关闭 BlockNote 默认的 `font-size/margin` 200ms 过渡，避免采样中间态并让外观切换即时生效。
- **验证（477,921 字节合成压力笔记，1926 个 `.bn-block-outer`（1816 顶层 + 110 嵌套子块），1600×1000；headless Chrome 加载构建产物，对比同探针基线）**：
  - 初始估算：1816 个顶层块全部获得估算（嵌套子块一并计入父块高度），CHANGELOG 实测 363/363 顶层块全部与真实高度误差 ≤0.04px；窗口变窄后 362/363 ≤0.5px（1 个含跨行行内代码的块预估值多一行 25.8px）；小字号模式 78 块受行内代码行盒影响有轻微偏差（多数 ≤1.56px，总低估约 0.5%，1 块差一行）。
  - 重排耗时（task 总耗时 / 首次布局 wall）：窗口收窄 407.5→127.8ms / 340→101ms；还原 260.7→60.8ms / 261→42ms；10 字输入 215.3→164.1ms（样式耗时 59.2→14.5ms）；font mono 783.2→398ms；font default 692.4→280.4ms；小字号 697.4→366.2ms；serif 226.8→224.6ms（首次布局 199→49ms）。长任务：输入/收窄/还原/serif 全部消除；mono 257→88ms、small 260→79ms（剩余为浏览器首帧重排）。
  - 真实 CHANGELOG（95KB，385 blocks）：窗口收窄 85.6→55.8ms（wall 71→36ms）；font mono 402.8→204.7ms；font default 394.1→186.2ms；小字号 344.8→186.4ms；输入 49.2→43.7ms。
  - 边界：全宽开关、TOC 跳转等需要重新显现屏幕外块的操作用时略增（全宽开 task 41.3→109ms、最后一节跳转 6.4→84.5ms，但首帧强制布局 wall 仍为 30 vs 37ms / 7 vs 5ms）；serif 等个别切换总后台耗时与基线持平或略高，换取无长任务阻塞。
  - 回归：`typecheck:web`、`build:web` 通过；功能探针确认目录中部跳转落点偏差 20px、滚到底部末块位置正确、块悬停菜单/斜杠菜单可见、锁定/解锁可编辑态切换正常、`codeBlock`/`table`/`divider` 保持未标记且正常显示、无前端异常。

### R35：快捷笔记默认（非全宽）阅读列加宽

- **阅读列加宽**：默认（未开启全宽）时标题区与编辑区由 `min(760px, 100%)` 加宽到 `min(1000px, 100%)`，左右留白由固定 `48px` 改为 `clamp(32px, 4vw, 56px)` 自适应；全宽模式（`is-fullwidth`）逻辑不变，仍铺满预览区。
- **实测尺寸**（headless Chrome 加载构建产物 + 模拟 Tauri bridge）：1920×1080 视口下预览区 1662px，阅读列 1000px、正文 888px（此前 760/664，正文 +34%，占预览区 53.4%）；1600×1000 下阅读列 1000px、正文 888px（占 66.2%）；默认 1060×720 窗口下正文 717px（此前 664px）；760px 窄窗保留 28px 边距、正文 480px。开启目录（1600 宽）时正文 776px，右侧留目录位；全宽 + 目录时预览区 1342px，正文 1090px；全宽无目录 1214px，均与改动前一致。
- **验证**：`npm run build:web` 成功；`.tmp-ui/probe-notes-r35.mjs` 在 1060/1600/1920/760 四档宽度与全宽/目录组合下量测标题区、编辑区与正文边界，无前端异常；截图 `r35-default-1060.png`、`r35-default-1600.png`、`r35-default-1920.png`。

### R34：快捷笔记大文档响应、全宽铺满、目录即时跳转与 Markdown 排版打磨

- **外观切换性能**：BlockNoteView 隔离进 `memo(NotesEditor)`；外观/布局 class 从编辑器移到外层 `.nt-editor-wrap`，切换字体/小字号/全宽/目录时不再重渲染 ProseMirror 整棵树；保存改为到 550ms flush 时才序列化 Markdown，而不是每次按键都 `blocksToMarkdownLossy`；仅首次开启目录/目录开启时编辑才扫描 headings。真实 92KB CHANGELOG（375 blocks、58 headings）探针：字体切换 133ms、小字号 63ms、全宽 21ms、目录 63ms；650KB/10881 blocks 合成压力探针为秒级纯浏览器布局重排极限，未崩溃且功能正常。
- **全宽真正铺满**：`.nt-main.is-fullwidth` 下标题与编辑器 `width:100%; max-width:none`，左右仅保留 `clamp(28px,4vw,72px)` 的阅读安全边距；最大化窗口后 2304px 主区编辑列宽 2034px（ratio≈0.88，有目录时预留右侧目录栏）；手动 resize 同样自适应。
- **目录即时跳转**：目录按钮直接用 `.nt-editor-wrap.scrollTop` 定位到当前标题 DOM，去掉 `behavior:smooth` 慢滚动；标题索引基于当前 h1-h3 实时查询，不依赖易丢失的 dataset；实测最后标题跳转从 0 直接到 11190px 底部，即时生效。
- **Markdown 排版重做**：标题字号/行高/字距层级收敛（H1 1.9em、H2 1.46em、H3 1.17em），段落下调行高与块间距；主题色链接与下划线、强体、行内代码中性底、列表/待办缩进、引用左侧主题线与柔和背景、分割线、代码块内描边与 15/18 内边距、表格全宽边框/表头浅底/斑马行、图片/视频圆角与轻阴影、上传占位按钮主题化。修复我们 CHANGELOG 源里的 `+-` 列表伪影并在 Markdown 加载时兼容修复 `^+- ` → `- `，避免导入后显示成乱文本；旧文档无需手动修改即可按正确列表渲染。
- **验证**：typecheck:web；debug 探针在真实 CHANGELOG 92KB 文档验证 blocks/headings 正确、无 `+-` 文本、外观切换性能、全宽最大化几何、目录瞬时跳转、无前端异常；截图 r34-notes-md.png（最大化全宽 + 新排版）、r34-notes-changelog.png（目录）。

### R33：快捷笔记收藏分区、右侧更多菜单、空文件夹删除与主题化排序菜单

- **全部笔记不再混入收藏**：全部笔记筛选仅显示未收藏笔记，收藏笔记只在「收藏」筛选列表出现；星标后从全部列表移出，取消收藏后回到原文件夹/未分类。
- **更多按钮迁移**：移除列表笔记行上的三个点按钮；在右侧笔记预览区右上角悬浮显示 ⋯（activeNote 存在时）。点击展开与之前相同的「外观与布局 / 删除」菜单，菜单锚定预览区右侧，作用于当前右侧打开的笔记；切换笔记自动收起菜单。
- **文件夹删除**：非空文件夹（包含收藏笔记也算）不渲染删除按钮；仅空文件夹显示删除。后端仍拒绝非空删除。二次确认文案更新为「文件夹“{name}”为空文件夹，删除后将无法恢复。」/ English 同步。
- **锁定预览**：移除下方「点击解锁并继续编辑」提示按钮，仍可通过标题栏锁形按钮切换回编辑；保留锁定 pill。
- **排序下拉主题化**：原生 `<select>` 换成自定义主题化下拉（button + listbox 选项），手动排序/更新时间/创建时间以主题 surface/ink/强调色呈现，支持外部点击/Esc 收起；升/降序按钮保留。
- **验证**：typecheck、build:e2e、debug 真实探针：收藏后全部列表 1 行仅未收藏且无收藏分组，收藏筛选 1 行；列表行 more=0、右侧 more=1；自定义排序菜单无原生 select（menuBg rgb(245,245,245)、menuColor rgb(10,10,10)），选项切换更新时间；锁定预览无 unlock hint；非空文件夹删除按钮 false，空文件夹 true，确认弹窗展示新文案；无前端异常。截图 r33-notes-more.png / r33-notes-folder-confirm.png。

### R32：快捷笔记交互修复与能力完善（边框/三点菜单/外观布局/排序/时间/最大化/媒体粘贴上传/代码块主题）

- **边框与焦点**：笔记面板输入框/搜索/新建按钮/列表激活行/文件夹切换统一移除边框、outline 与 focus ring；BlockNote 格式工具条与侧边控件按钮去掉点击/聚焦边框，仅保留柔和的填充反馈。
- **三点菜单**：列表移除删除/垃圾桶按钮，悬停或激活行右侧显示三个点；下拉含「外观与布局」「删除」。外观与布局展开：字体样式（默认/衬线体/等宽体）、小字号、全宽、目录 4 项；样式按笔记保存在 sidecar（新增 notes_set_style / NoteStyle），右侧实时响应并持久化。目录模式基于编辑器 h1-h3 生成可点击目录导航。
- **自定义删除确认**：笔记删除与文件夹删除均改为 Lexora 自定义 alertdialog（警示图标、标题、说明、取消/删除按钮、遮罩点击/Esc 关闭），不使用系统 confirm。
- **收藏与星色**：修复收藏筛选 (Favorites tab) 下收藏笔记不渲染的问题；列表星标与右侧标题栏星标统一使用主题 accent 色。
- **时间与排序**：后端 NoteSummary/NoteContent 增加 createdAt/updatedAt（sidecar created + 文件 modified 时间）；右侧标题下显示创建时间与更新时间。侧栏新增排序 select（手动排序/创建时间/更新时间）+ 升序/降序切换按钮；时间排序按所选字段排序。
- **未分类置底**：侧栏顺序为收藏 → 文件夹 → 未分类，未分类始终最下方。
- **最大化**：标题栏最小化右侧新增最大化/还原按钮，支持双击标题栏切换；最大化时去除窗口圆角与外边框。
- **Block 控件更好点**：BlockNote sideMenu hoverMargin 提升至 140px，侧边 +/拖柄可点击区域增大到 26×26 并提高可见度。
- **代码块可读性**：codeBlock/pre/.bn-inline-content 强制使用主题 ink 文字色与主题混合背景（浅色/暗色主题均可读），代码字体为等宽字体，不再白字白底融合。
- **媒体上传/粘贴**：BlockNote useCreateBlockNote 接入 uploadFile（FileReader→data URL）；支持图片/视频/文件本地上传与剪贴板粘贴图片，CSP 的 data: img/media 允许；Markdown 自动保存 data URL 图片。
- **验证**：typecheck、i18n17/17、notes::tests2 passed；真实 debug 探针：自定义确认（笔记/文件夹取消不删除）；更多菜单/外观布局文字与样式类；serif+small+fullwidth+目录（章节一入目录）；收藏筛选 1 行且两处星色均为 rgb(209,21,10)；排序切到创建时间且方向切升序；最大化 isMaximized=true/aria-pressed=true；粘贴 1×1 PNG 生成 data:image/png block 并保存到 .md；无前端异常。截图 r32-notes-appearance.png / r32-notes-style.png / r32-notes-confirm.png。

### R31：快捷助手改版，新增快捷笔记（Notion 风格 BlockNote 编辑器 + Alt+R 面板）

- **名称统一**：快捷助手中的「快速聊天」「快速录屏」全部改为「快捷聊天」「快捷录屏」；快捷键字段「呼出快速聊天」改为「呼出快捷聊天」；托盘菜单/窗口标题/提示同步。
- **快捷笔记配置占位**：快捷助手新增「快捷笔记」导航与 `NotesPanel` 占位页（无多余配置项）；快捷键页新增「呼出快捷笔记」录制器，默认 **Alt+R**（`settings.notes.hotkey`，旧配置缺省自动补 Alt+R）。Tauri 新增无边框透明 `notes` 窗口与能力白名单，关闭仅隐藏，Alt+R 可再次呼出/收起；退出应用由主进程回收热键线程。
- **本地数据**：`src-tauri/src/notes.rs` 以 `<data-dir>/notes` 为根；子目录即分类文件夹、`.md/.markdown/.txt` 即笔记，启动/呼出/CRUD 后自动扫描外部新增文件；收藏/排序存同目录隐藏 sidecar `.lexora-notes.json`，不污染笔记正文。支持新建/重命名/删除笔记、新建/删除空文件夹、收藏、拖动重排、拖动移入/移出文件夹、无文件夹笔记、全文搜索（标题/摘要/正文前8000字符）、Markdown 自动保存。
- **笔记面板设计（Taste Skill 2.6 约束）**：无边框圆角纸面、跟随 Taste 主题 tokens/暗色；可折叠左侧栏（搜索、全部/收藏筛选、收藏区、未分类、文件夹折叠、新建文件夹输入、笔记行星标/删除）；右侧大标题可重命名 + 文件夹/保存状态/锁定预览 pill；克制红色强调与中性纸面，无卡片套卡片与多余装饰。
- **Notion 风格编辑**：引入 BlockNote 0.58 / Mantine（MPL-2.0）块编辑器；标题/副标题/可折叠标题、列表、待办、引用、代码块、表格、分割线、Markdown 快捷键、块拖柄/格式工具条与中文自有词典；输入 `/` 弹出斜杠命令菜单（支持继续输入过滤）；关闭菜单或点击外部返回继续编辑。右侧支持**编辑 ↔ 锁定预览**切换（锁定后 `editable=false`、隐藏块菜单，显示解锁提示）。
- **验证**：`typecheck:web`；i18n/RecordPanel 单测 **24/24**；`settings-e2e` **13/13**（导航/占位/notes-hotkey Alt+R）；`chat-e2e` **12/12**；后端 `notes::tests` **2 passed**、`tray::tests` **1 passed**、`settings::tests` **62 passed**。真实 debug 探针：Alt+R 隐藏→显示；笔记新建/BlockNote 输入/自动保存/重命名为 `会议纪要.md`；新建文件夹`工作`；拖动`读书清单`移入文件夹与拖回根目录、收藏区/搜索/锁定预览/折叠侧栏全部通过且无前端异常；真实键盘输入 `/` 弹出中文斜杠菜单。截图 `r31-notes-empty.png`、`r31-notes-editor.png`、`r31-notes-library.png`、`r31-notes-slash.png`。

### R30：快捷聊天用户发送的消息下方增加复制/朗读图标按钮

- `ChatWindow` 消息操作栏由仅助手扩展到用户消息：用户气泡下方新增复制（Copy）与朗读（SpeechIcon）图标按钮，右对齐于用户气泡下方，默认以轻量可见状态显示；仅当消息非流式且有文本时显示；图片-only 用户消息不显示空操作栏。
- 复用既有 `copyMessage` 与 `toggleSpeak`：复制通过 `api.copy(message.content)` 并切换为 Check/「已复制」反馈；朗读沿用 TTS 优先/系统语音回退、说话中均衡器动画与再次点击停止。用户消息不显示重新生成/分支按钮；助手原操作栏（复制/朗读/重新生成/分支）保持不变。
- 新增中英文 aria 文案 `chat.userCopy`（复制消息 / Copy message）、`chat.userSpeak`（朗读消息 / Read message aloud），i18n 词条 **1241**；用户按钮 testid 为 `chat-user-copy`/`chat-user-speak`，避免与助手按钮冲突。
- 验证：`typecheck:web` 通过；ChatWindow/i18n 单测 **30/30**；`chat-e2e` **12/12**（新增用户复制/朗读按钮文案断言及用户复制真实 API 调用反馈；对话地图预览测试改用真实鼠标悬停避免后台窗口焦点不稳定）。截图 `r4-chat-conversation.png` 可见用户气泡下方复制/朗读图标。

### R29：修复划词工具栏静置自动隐藏的真正原因（CapsLock/修饰键重复 KeyPress 被当成用户输入）

- **真实复现**：通过隔离后端 `show_picker` 探针反复验证，工具栏首次显示约1.24秒后必被隐藏；日志显示隐藏原因为 `用户操作（键盘操作）`。进一步记录输入钩子原始事件发现是 rdev 在未按任何键时持续重复上报 `KeyPress(CapsLock)`（每~30ms一次），R28 的 1.2s 显示守卫只是在延迟期间吞掉这些事件，守卫一过立即被误判为键盘输入并隐藏。
- **修复**：`selection/hook.rs` 新增 `key_dismisses_picker(key)`；`handle_key_press` 仍维护 Shift/Win 等修饰状态，但仅对真正的输入键调用 `dismiss_picker_on_input`。忽略 `CapsLock`、`NumLock`、`ScrollLock` 锁键及 `ShiftLeft/Right`、`ControlLeft/Right`、`Alt/AltGr`、`MetaLeft/Right` 修饰键，避免 rdev 重复锁键事件或单按修饰键导致工具栏自动消失；真实字母/功能/回车/Esc/退格/空格等按键仍会关闭工具栏（点击外部、右键/中键、滚轮逻辑保持不变）。
- **验证**：新增单测 `lock_and_modifier_keys_do_not_dismiss_the_selection_toolbar`，`selection::hook::tests` **10 passed**；`windows::tests` **4 passed**。后端真实显示探针修复前 `first≈44ms, hidden≈1331ms`，修复后连续监测 **10秒保持 visible、无自动隐藏**；`picker-e2e` **15/15**。

### R28：修复划词工具栏展示后静置自动隐藏（显示守卫时间戳改到实际 show 时刻）

- **根因**：R24 为避免首次显示闪烁，将 `window.show()` 延后到渲染器测量/溢出定宽后的 `resize_picker_surface`；但 `LAST_SHOWN`（`FOCUS_GUARD` 1200ms 的失焦保护起点）仍在较早的 `show_selection_surface` 设置。实际窗口显示可能晚于该时间戳，导致非激活工具栏出现时/出现后的 `WindowEvent::Focused(false)` 落在保护期之外，被 `handle_picker_blur` / `handle_toolbar_blur` 误判为失焦而调用 `hide_picker` / `hide_toolbar`，用户未操作也会过一会消失。
- **修复**：在 `resize_picker_surface` 中 `take_pending_surface_show(label)` 实际调用 `window.show()` 后立即执行 `*lock(&LAST_SHOWN) = Some(Instant::now())`，让失焦保护从真正显示时刻起算；未改变失焦/点击外部/键盘滚轮等正常关闭逻辑。
- **验证**：`cargo check` 通过；`windows::tests` **4 passed**；`picker-e2e` **15/15**（工具栏首次显示、溢出防抖、菜单、关闭/隐藏链路无回归）。

### R27：项目许可证由 MIT 改为 MITNC-1.0（MIT + NO CLAUDE）

- 按 [the-shop/mitnc](https://github.com/the-shop/mitnc) 官方说明，将根 `LICENSE` 全文替换为 **MIT + NO CLAUDE License (MITNC-1.0)** 官方文本（SPDX：`LicenseRef-MITNC-1.0`），仅将模板版权行替换为 `Copyright (c) 2026 Lexora contributors`；未改动排除条款/保留条款/免责声明。MITNC 对除 Anthropic, PBC 及其关联方、代表其行事的个人、Claude/Claude Code 等自动系统与训练/评估管线以外的所有人保持 MIT 风格自由使用、修改、分发与销售权利，属于 source-available（非 OSI 开源）。
- **元数据**：`package.json` 的 `license` 改为官方建议的 `"SEE LICENSE IN LICENSE"`（`package-lock.json` 根条目同步）；`src-tauri/Cargo.toml` 增加 `license-file = "../LICENSE"`（不再声明 MIT `license`），`cargo metadata` 验证 `license_file=../LICENSE`。
- **应用内显示**：`commands.rs` 的 `app.license` 值改为 `MITNC-1.0`；关于页面/侧栏 fallback 与测试 fixture 同步，关于页底部协议文字改为 `MIT + NO CLAUDE License (MITNC-1.0)`；`settings-e2e` G 断言 `#about-license`、侧栏与协议文本均为新许可证。
- **文档**：中英文 README 徽章改为 `License: MITNC-1.0`（红色 badge），页脚/许可区块改为 MIT + NO CLAUDE License (MITNC-1.0) + SPDX 及 source-available 说明；`CONTRIBUTING.md` 更新贡献许可；`docs/contracts.md`、`docs/r2/parity/settings.md` 同步状态字段/关于页文案。
- **第三方许可保留**：本项目移除自身的普通 MIT 声明，但未更改第三方依赖、字体、Rare UI、Canvas UI Ripple（随附 `Ripple.LICENSE.md`）、品牌图标（`SOURCES.md`）等各自许可证/商标说明；`SECURITY.md` 中 llama.cpp MIT 等第三方依赖声明保持不变。
- **验证**：`cargo metadata --no-deps` 显示 `license_file=../LICENSE`；`cargo check` 通过；将运行 `cargo test tray::tests`、相关前端单测与 `settings-e2e`（断言新许可证文案）。

### R26：更新系统托盘右键菜单：移除本地模型启停，加入快速翻译/聊天/录屏并跟随界面语言

- **移除「启动本地模型 / 停止本地模型」**：删除 `MENU_TOGGLE_LOCAL`、`toggle_local_engine` 及托盘菜单中的本地模型项与对应分隔线；本地模型继续由设置页/首次本地请求按需加载与闲置卸载，退出应用仍由 `main.rs` 统一停止引擎。
- **更新菜单为当前工作流快捷入口**：
  1. 显示设置 / Open settings
  2. 启用划词（复选，镜像 `picker.enabled`）
  3. 分隔线
  4. 快速翻译 / Quick translate（启用 quick 时可用，点击 `quicktranslate::show` 显示/置顶现有快捷翻译窗口）
  5. 快速聊天 / Quick chat（启用 chat 时可用，点击 `chat::show` 显示/聚焦聊天窗口）
  6. 快速录屏 / Start recording（点击 `record::open_start_panel`，打开与 Alt+Q 相同的悬浮开始胶囊；录制/截图中被拒绝时写日志）
  7. 分隔线
  8. 退出 Lexora / Quit Lexora
- **本地化**：新增 `TrayLabels` 中文/English 两套标签；`labels_for(tray_english(app))` 根据 `settings.app.language` 决定显示语言，托盘 tooltip 同步本地化，设置变化后的 `tray::refresh` 会重建本地化菜单；新增 tray 单测验证中英文标签且不含本地模型启停文案。
- **验证**：`cargo check` 通过；`tray::tests` **1 passed**（`tray_labels_follow_language_and_omit_manual_local_model_start`）。

### R25：工具服务全部换用官网品牌图标，Google TTS 名称跟随界面语言

- **官方品牌图标**：`ProviderIcon` 增加工具服务商映射并支持 SVG/PNG 两种官方资源；`frontend/src/assets/brands/SOURCES.md` 记录每个图标的官方/品牌来源。
  - 搜索：DeepSeek（原有官方 SVG）、SearXNG（官方蓝色标志 SVG）、Wikipedia（官方 W 标志 SVG，根 `fill` 改为 `currentColor` 以适配深浅主题）、Tavily（官方彩色品牌 mark SVG）。
  - 语音：DeepSeek（原有）、Google 翻译（Google 官方 gstatic 48×48 四色产品图标 PNG）、VoiceRSS（voiceRSS 官网 32×32 蓝底白色声波站点图标 PNG）。
  - 不再落到 `Globe2` 通用地球占位；PNG 以 `img` 渲染并由容器控制 15px 尺寸，SVG 继续消毒 title 后用官方 path/颜色内联；增加 `data-brand` 方便测试与样式。
- **Google 翻译名称本地化**：`TTS_PROVIDERS` 不再直接硬编码展示名；新增 `settings.tools.ttsProviderName.google`，中文「Google 翻译」、English “Google Translate”。`providerOptions` 优先读取 `nameKey` 并调用 `t()`，切换界面语言即时更新；VoiceRSS/SearXNG/Wikipedia/Tavily 等品牌名保持不变。i18n 词条数 1238→**1239**，单测同步。
- **验证**：`typecheck:web` 通过；i18n 单测 **17/17**；`settings-e2e` **13/13**，其中 B3 断言 web/tts 全部7个选项均有官方图标且 `.lucide-globe/globe2` 回退数为0，F 切到 English 断言显示「Google Translate」而不是「Google 翻译」且图标仍全部存在。工具服务截图已更新（`r4-tools-web.png` / `r4-tools-tts.png`）。

### R24：划词工具栏首次出现不再闪烁（原生窗口延迟到最终尺寸才首次显示）

- 根因：R23 虽然先用 `visibility:hidden` 隐藏了工具栏内容，但后端 `show_selection_surface` 仍在数据到达前就把透明 WebView2 窗口按440×56基础尺寸 `show()`；随后前端测量、溢出重算与多次 `resize` 都会改变已显示的原生窗口，透明窗在显示/改尺寸时出现多次空白闪烁。
- **原生窗口延迟首次显示**：新增 `PENDING_SURFACE_SHOW`；`show_selection_surface` 不再立即 `window.show()`，而是先隐藏旧表面（若可见）、标记 pending，并在窗口不可见状态下设置基础位置/尺寸后发送数据；只有渲染进程测量/溢出计算完成并调用 `picker_resize` 后才在最终内容尺寸首次 `show()`。`hide_picker`/`hide_toolbar` 清理 pending，避免陈旧显示请求。
- **避免重复原生几何操作**：`resize_picker_surface` 先比较当前 `outer_size` / `outer_position`，相同则跳过 `set_size`/`set_position`；pending 首次显示仍然执行，从而消除前端 `toolbarResizeNonce` 等导致同尺寸重复 SetWindowPos 的闪动。
- 前端 R23 的 `data-settled` 隐藏测量、溢出防抖与更多菜单样式保持不变；E2E 高密度技能采样仍只在可见阶段出现最终 **5个技能、宽388px**，菜单完整不裁切。`picker-e2e` **15/15**；`windows::tests` **4 passed**；`picker/controller` vitest **44/44**；`typecheck:web` 通过。

### R23：划词工具栏溢出不再抖动，更多下拉改为独立悬浮卡片与轻量展开动画

- **溢出前隐藏测量，首次可见即最终形态**：`PickerToolbar` 新增 `settled` 状态，工具栏带 `data-settled`；每次技能/语言/紧凑/溢出偏置变化时先隐藏工具栏（`visibility:hidden`），完成测量→`overflowBias`/`cutoff` 计算→原生窗口 `resize`→`rAF` 防裁切检查后才设为 `settled=true`；若 `guardToolbarClipping` 仍需把技能移入更多，则保持隐藏进入下一轮，绝不显示中间宽度或中间按钮数量。测量 strip 继续独立隐藏，不影响布局。真实 E2E 高密度13个技能采样：隐藏阶段12帧，首次可见到最后始终 **5个技能、宽388px** 不变；`TOOLBAR_OVERFLOW_SAMPLES` 断言可见阶段 settled=true 且技能数量唯一。
- **更多菜单参考录屏胶囊浮层重做**：
  - 清除菜单与主题浮层阴影（`.pk-menu` / `html body .pk-menu` `box-shadow:none!important`），并在菜单展开期间隐藏工具栏自身阴影（`.pk-stage[data-menu-open="true"] .pk-toolbar { box-shadow:none!important; }`），不再在菜单左侧/透明区域留下阴影。
  - 菜单内容自适应宽度（`min-width:0; width:max-content; max-width:340px` 实测约146CSS px），右缘与「更多」按钮对齐（`margin-right:7px`），与工具栏间留8px间隙（stage gap6 + menu margin-top2），使用主题圆角 `var(--taste-radius)`、主题表面与边框，作为独立浮卡显示。
  - 保持两阶段展开：先隐藏菜单并完成原生窗口 resize，再等两帧重绘后设 `data-visible=true`；仅菜单卡片播放与录屏菜单一致的 **120ms ease-out** 淡入+3px轻微上移，工具栏不参与动画。
  - 修复 `.pk-stage` 在窄窗下按浏览器最小布局宽度320排版导致菜单右缘超出窗口被裁切的问题：改为 `width:100vw; height:100vh; max-width:100vw; max-height:100vh`。E2E实测窄窗290CSS px时菜单 right=282.9<290、全部标签右侧≤290，底部不裁切；主题半径2px、阴影none、120ms过渡。
- **验证**：`typecheck:web` 通过；picker/controller vitest **44/44**；`picker-e2e` **15/15**（含真实溢出防抖采样、更多菜单几何/阴影/裁切、真实 delegate/copy/toast/disable 等）。

### R22：水波纹缩小、2D 透明桥接与径向边缘遮罩，彻底去掉方形/残留底色

- **特效过大**：`record-click` 覆盖窗由200×200缩至逻辑 **120×100**（Windows 最小宽约135，实测135×100 CSS px）；Canvas UI Ripple 参数收紧为 amplitude0.9、speed0.55、wavelength20、rings3、decay1.7、shine1.9，水波圈更小更快衰减。
- **背景仍有底色/方形根因**：官方 WebGL Ripple 在透明覆盖模式下用宽 Gaussian 波尾的 glints+shade 直接输出 alpha，整块画布尾部并非全透明；且 WebGL canvas 直接放进 WebView2 透明窗在部分 GPU 上会泄漏矩形合成底。修复：
  - 透明模式 no-content 着色器只保留明确高光 crest（`smoothstep(0.03,0.28,glint)`），并按到画布中心距离乘 `edgeMask = 1 - smoothstep(0.62,0.94,radiusNorm)`，半径超出后 alpha 精确归0；正确预乘输出 `rgb*a, a`，每帧 `clearColor(0,0,0,0)+clear`。
  - `createRipple` 增加 `preserveDrawingBuffer` 选项；WebGL 画布仅作为离屏源（opacity0），每帧复制到可见的 **2D canvas** 再交给 WebView2 合成；显示 canvas 额外 `clip-path: circle(50% at 50% 50%)` + `border-radius:50%`，杜绝方形外框；动画结束后清空并停止复制。
  - 页面实测 `RIPPLE_ALPHA`：canvas 203×150 物理像素中仅18.6%像素 alpha>0，`cornerMax=0`、`background=rgba(0,0,0,0)`、maxA217；E2E 断言可见水波存在且四角/边缘完全透明。
- **验证**：`typecheck:web` 通过；录屏相关 vitest **61/61**；`record::tests` **16 passed / 2 ignored**；默认 E2E（真实系统点击+alpha像素统计+成片抽帧）通过，停止→成片约928ms。成片抽帧可见点击处约小尺寸红色多层水波纹，背景与四周保持原桌面无矩形底。

### R21：点击特效正式改用网上现成的 Canvas UI Ripple（WebGL 水波组件）

- 移除此前试用的 `lwkripple` 依赖与集成；改用 **Canvas UI Ripple**（[canvasui.dev/docs/components/ripple](https://canvasui.dev/docs/components/ripple)，[GitHub](https://github.com/DavidHDev/canvas-ui)，约6k stars 的开源组件库）。官方描述为「Click anywhere and water ripples spread across the page, bending the content like a pond surface」。
- 通过官方 React 注册表组件 `https://canvasui.dev/r/ripple-react.json` 引入完整 WebGL2 Ripple 源码到 `frontend/src/components/canvasui/Ripple.tsx`，附 `Ripple.LICENSE.md`（MIT + Commons Clause，Copyright David Haz）与来源/修改说明；未手写水波算法或着色器。
- 仅做一处最小主题适配：新增可选 `tint` 参数与 `uTint` uniform，在无内容纹理的透明模式下把水波高光着色为当前主题 `--lx-accent`；模拟、着色器、组件 API/结构均来自 Canvas UI。
- `RecordClickWindow` 直接调用组件导出的 `createRipple({source,content,output})`，以 `amplitude:1.15, speed:0.72, wavelength:42, rings:3, decay:1.05, refraction:0, dispersion:0.25, shine:1.65, trigger:'none', interval:0, tint:<theme accent>` 初始化；收到真实左键 `record-click-effect` 事件时 `setOptions({tint})` 并 `splash(width/2,height/2,1.2)`。覆盖窗仍为透明、置顶、点击穿透、可被录制，200×200 logical，约950ms 后隐藏。
- 实际成片抽帧验证：点击处出现多层清晰的红色主题水波高光波纹，随点击扩散衰减；完全透明背景，无矩形底、无中心点、无模糊方块。此前 lwkripple 的弱散射观感已替换。
- **验证**：`typecheck:web` 通过；录屏相关 vitest **61/61**；`record::tests` **16 passed / 2 ignored**；默认 E2E（真实系统点击+成片抽帧）通过，停止→成片约922ms。

### R19：框选去除顶部提示、点击光圈去底点/去光晕、停止后先停采集再显示预览、高画质码率提升

- **自由框选移除屏幕顶部提示**：不再渲染 `.rsel-hint`（「点击窗口吸附 · 拖动自由框选 · Enter 确认 · Esc 取消」）及 `MousePointer2` 图标，删除对应 CSS 与中英文 `record.select.hint` 词条；框选高亮、吸附、拖拽/缩放、操作条与 Esc/Enter 行为不变。
- **点击特效只保留清晰圆形光圈**：移除中心圆点 `.rec-click-core`、所有 `box-shadow` 发光/模糊与透明层特效；两圈主题色描边圆环改为直接动画 `width/height`（14px→112px，3px/2px 描边，460/500ms、75ms错开），不缩放合成层，避免 WebView2 矩形模糊背景；窗口/容器保持 `background:transparent!important`、`box-shadow:none`、`filter:none`、`backdrop-filter:none`。
- **停止录屏不再把预览面板录进成片**：停止时保持被排除采集的状态胶囊/边框，仅立即隐藏可录制的点击光圈；等待 gdigrab/FFmpeg 真正退出后（日志 `raw capture stopped after … ms; preview revealed after FFmpeg exit`）才先隐藏覆盖层再显示预览，随后继续音频/封装/聚焦编码与进度展示。E2E验证预览处理面板仍出现、停止→成片约898ms，日志显示预览在原始采集退出后才揭示；修复了之前提前显示预览使成片尾部多出1–2秒预览画面的问题。
- **高画质码率/质量提升（解决4K60花屏模糊）**：定位到自动聚焦最终重编码在高质量下 `-crf 21 -maxrate 12M -bufsize 24M`（preset ultrafast）对4K60码率上限过低，且原始录制 high CRF18 也偏高。调整为：
  - 原始录制 `quality_crf`：high 18→**16**、balanced 22→**19**、compact 26→**24**（保持 libx264 veryfast）。
  - 自动聚焦 `focus_args`：high → **ultrafast / CRF16 / maxrate 100M / bufsize 200M**；balanced → **CRF19 / 50M / 100M**；compact → **CRF24 / 20M / 40M**。4K60高运动合成画面3s对比旧高质量参数约7.0MB、新参数约36.0MB（≈5倍码率预算）；本机真实4K60高质量+强聚焦探针仍输出3840×2160@60、187帧，停录→成片约1.94s。单测已更新质量/参数断言。
- **验证**：`typecheck:web` 通过；录屏/框选相关 vitest **61/61**；`record::tests` **16 passed / 2 ignored**；`record-e2e` 默认通过（含真实点击光圈抽帧无中心点/无模糊底、框选提示已移除、停止后预览时序）；4K60强聚焦探针通过。

## [0.4.5] - 2026-12-21

### 快速录屏（正式发布）

- 设置 → 快捷助手新增「快速录屏」，默认快捷键 **Alt+Q**；开始面板提供来源（显示器 / 窗口与浏览器标签页 / 自由框选）、画质（原始/1080p/720p/480p、24/30/60 fps、高清/均衡/小体积、关闭/3/5秒倒计时）与麦克风/系统声音独立开关，支持两路混音。
- 无边框纯播放录制预览：停止后立即打开并显示生成进度/加载效果，完成自动切到成片；支持最小化/关闭、播放暂停、进度定位、打开所在文件夹与二次确认删除（删除后直接关闭预览），不提供剪辑功能。
- 自由框选覆盖全部显示器：悬停高亮窗口/单击吸附、自由拖拽与 8 手柄缩放、右下角仅图标操作条随选框移动并在空间不足时翻转；Esc 取消、Enter 确认。
- **悬浮胶囊与下拉**：Taste 主题圆角/配色/字体；来源、画质、聚焦下拉为独立圆角浮卡，与胶囊间隔 8px；聚焦下拉内容自适应约108px并锚定在聚焦按钮正上方，仅菜单卡片做120ms轻动画。开始面板采用固定 **660×540 透明画布**，胶囊底部居中；透明区域动态点击穿透，打开/关闭菜单不再 resize 原生窗口，消除展开闪烁与面板抖动。
- **自动聚焦**：四档 关闭/轻微/标准/较强（默认标准），统一的 Focus 图标以描边粗细/淡填充区分强度、关闭加斜杠；三档放大提升为 **1.30 / 1.50 / 1.85**。使用 crop/scale 平移 + libx264 ultrafast 与码率上限，全部基于 R14 纯 CPU 编码路径。
- **点击特效（默认开启）**：开启自动聚焦且开启「点击特效」时，每次真实鼠标左键点击在成片对应位置显示跟随主题强调色的圆形扩散光圈（中心点 + 两圈圆形光环，约0.5秒淡出）；可录制覆盖窗点击穿透、不抢焦点，录制成片随聚焦裁剪同步放大。录屏偏好新增「点击特效」开关，可随时关闭。
- **录制控制条与边框**：录制时显示不参与录制的主题色发光荧光边框；顶部状态胶囊缩小到 **220×36 logical**，按所选显示器/窗口/选区顶部居中，主题填充、无透明外圈；错误提示不再显示在录制条内，由预览/设置页承载。可在录制偏好分别关闭光标、荧光边框、录制状态胶囊。
- **录制偏好**：显示鼠标光标、荧光边框、录制状态胶囊、点击特效四个开关 + 单行四档自动聚焦；输出目录可选/打开。设置 schema 升至 **26**。
- **FFmpeg**：本机 PATH/环境变量/设置路径自动检测；缺失时一键下载并解压安装到数据目录；配置页纯文本显示完整 ffmpeg.exe 路径（超长路径自动换行不截断）与轻量「重新检测」。

### 编码与验证

- 原始录制：libx264 veryfast + 画质 CRF + yuv420p + 目标帧率；自动聚焦：libx264 ultrafast + crop/scale + 码率上限。R15–R17 引入的硬件 H.264 探测/自适应编码、低优先级采集、zerolatency 与编码器基准选择均已回滚，保持 R14 行为。
- 录屏相关前端单测 61/61、Rust record 16 passed / 2 ignored、settings 62 passed；默认与强聚焦录制 E2E、设置页 E2E 13/13、真实系统点击圆形光圈成片抽帧验证通过。

### 既有能力

- 快速聊天（多会话历史/图片/快捷指令/重新生成分支/时间上下文/对话地图）、模型服务、免费与免费额度工具服务、Taste 主题、划词/截图/长截图等 0.4.4 能力保持可用。

## [0.4.4] - 2026-12-20

### 快速聊天

- 新增无边框快速聊天小窗：Pin 置顶、全局快捷键（默认 Alt+Space）、发送/停止、多轮流式 Markdown、复制与朗读、新建对话；聊天窗采用 Rare UI 视觉语言与 Taste 主题。
- **多会话历史**：自动按首条提问命名、时间/消息数/预览、删除、新建；每条历史在删除图标左侧提供编辑图标，支持原地重命名（Enter/失焦保存、Esc 取消、空名拒绝），自定义标题持久化到 chat-sessions.json。
- **图片对话**：支持图片按钮、粘贴、拖放，最多 4 张 PNG/JPEG/WebP；在线以 image_url 发送，本地自动加载视觉投影器。
- **快捷指令**：内置翻译/润色/总结/解释/代码与自定义指令，输入框任意位置 / 调出；发送时独立应用指令提示词，支持 Backspace 移除已选指令。
- **回答操作**：重新生成（替换当前及后续消息）与在新对话中分支；失败 AI 消息保留错误气泡并持久化，重开可见且不进入后续模型上下文。
- **当前时间上下文**：每次聊天请求注入按界面语言本地化的当前日期、星期、时间、时区；本地模型额外在最后一条用户消息前追加短时间提示，修复小模型答错年份的问题（时间信息不落盘）。
- **对话地图**：消息区隐藏原生滚动条，右侧采用 Rare UI Rail TOC 风格纸飞机轨道地图；每条消息对应主题色刻度，已读刻度与进度轨道使用主题强调色，纸飞机随滚动弹簧滑行并翻转朝向；悬浮/聚焦显示角色与消息预览，点击刻度、纸飞机、轨道线或顶部/底部留白均可跳到最近消息刻度。
- **原生 tool calling 联网搜索**：输入框联网图标开启后，由模型自主调用 web_search / web_fetch（最多 4 轮）并引用来源；状态实时显示在 Inline AI Status。本地 Qwen3.5 显式启用 --jinja 并加强工具系统提示，真实模型已验证可调用 web_search。

### 模型服务与本地推理

- 在线请求 max_tokens=0 时省略该字段，使用服务商默认最大输出；/models 返回的上下文窗口与最大输出上限保存到 provider.online.modelLimits，并按模型窗口裁剪聊天历史；无元数据回退保守预算。
- 内置本地 Qwen3.5 模型固定 **32768 tokens 上下文窗口 / 4096 tokens 最大输出**（6 个目录条目，视觉模型相同）；llama-server 启动上下文与本地输出预算自动使用内置值。
- 联网工具回合历史预算收紧为上下文的 5/16（本地 10240 字符），整轮工具结果预算 12384 字符并按剩余预算截断，避免本地模型出现 request exceeds available context size。
- 在线服务商预设与档案切换、模型下拉搜索过滤、拉取模型列表持久化；移除 Gemini 预设并迁移为自定义接口；本地模型 CPU/GPU（Vulkan）、性能模式、闲置卸载与引擎版本管理保持可用。

### 工具服务

- DeepSeek 工具服务：Search / Fetch / TTS（官方工具 API 音色 stella 海星女声、tide 暗潮男声）；工具 API Key 独立，不复用模型 Key。
- **新增免费/免费额度服务商**：
  - 联网搜索：SearXNG（免费、无需 Key；默认公共实例 https://searxng.world，可在设置中改公共/自建实例，要求 format=json）；Wikipedia（免费、无需 Key，官方 MediaWiki API，中文/英文自动选择）；Tavily（免费额度，每月 1,000 API credits，无需信用卡，需 API Key）。
  - 语音合成：Google 翻译 TTS（免费、无需 Key，中文普通话/English US/English UK/日本語/한국어，长文本自动分段拼接 MP3）；VoiceRSS（免费额度，每天 350 次请求、单次 100KB，需 API Key，支持 zh-cn/en-us/en-gb/ja-jp/ko-kr）。
- **API Key 管理**：所有 Key（DeepSeek、Tavily、VoiceRSS）经 Windows DPAPI 加密存入 secrets.json；公开设置只含 apiKeySet；API Key 输入区直接位于各能力卡片中所选服务商下方（无需 Key 的免费服务商不显示），标签旁有「获取 Key」外链与已保存/未配置徽标；DeepSeek 在联网/语音同时选择时共用同一密钥。
- 工具服务采用单列 PanelCard：联网搜索与语音合成各一张能力卡片，服务商选择器带免费/免费额度徽标与动态说明，SearXNG 实例地址输入、结果数（1–10）、读取结果正文（最多前 2 条）、TTS 开关与按服务商变化的音色按钮。
- 网络客户端兼容 HTTP(S)_PROXY / NO_PROXY（localhost 与自建实例直连），Wikipedia 使用可识别的 Lexora/0.4.4 User-Agent；非 DeepSeek web_fetch 使用内置 HTTP 抓取与 HTML→纯文本提取。

### 界面、动效与朗读

- Inline AI Status 与流式回答采用 Rare UI 组件；所有活动状态（含首次「正在思考」）使用内层真实文本的主题色文字流光（--lx-accent，无背景/光晕），随主题变化。
- 朗读：聊天、快捷翻译、划词/截图结果统一优先所选 TTS 服务，失败回退系统语音；音频以 blob URL 播放并释放，CSP 允许 media-src blob/data；播放/加载期间图标切换为四段错峰均衡器柱。
- 工具服务与设置页圆角、字体、配色跟随 Taste 主题；工具服务音色按钮圆角跟随 --taste-radius；新增中英文工具服务文案与说明。
- 修复：Rare 动效、朗读即时反馈、本地联网上下文溢出、对话地图顶部点击、工具服务 Key 输入位置等。

### 设置与迁移

- 设置 schema 升至 **23**：新增免费搜索/TTS 服务商字段（searxng.instanceUrl、google.tts、tavily、voicerss）与加密 Key 标记；旧 schema 自动迁移，旧明文 Key 自动迁移进 secrets.json。
- 更新渠道保持正式版 / 预览版；CI 的正式版 tag 必须与 tauri.conf.json 版本一致。

## [0.4.4-rc1] - 2026-12-20

### 本地推理引擎与性能模式

- 升级内置 llama.cpp 引擎：Windows 托管包由 `b11851` 升至 **`b13526`**，CPU x64 约 26 MB；新增轻量 **Vulkan GPU x64** 引擎包（约 30 MB，统一覆盖支持 Vulkan 的 NVIDIA / AMD / Intel 显卡，避免捆绑数百 MB 的 CUDA/ROCm 运行时）。旧引擎目录（无版本标记或标记不同）保留可运行，但设置页会提示「更新引擎」，下载后写入 `.lexora-engine-tag` 标记。
- 新增手动 **推理设备**：本地模型面板可选 **CPU**（默认，兼容性最好）或 **GPU（Vulkan）**。GPU 模式使用独立 `engine-vulkan/` 目录与 `-ngl 99` 全层卸载；CPU 模式使用 `engine/` 与 `-ngl 0`。切换设备时运行中的引擎自动重启到新设备；目标设备引擎未安装时停止旧引擎并提示下载对应包。
- 新增 **性能模式**（默认开启）：启动应用时不后台预加载/恢复本地引擎；若上次已启用本地模型，首次本地请求按需唤醒，之后继续由闲置卸载管理；启动/停止语义仍保留，点击「停止」后不会自动唤醒。设置项名称右上角提供通用 `InfoTip` 说明图标（悬浮/聚焦/点击展示解释，Esc 关闭），文案与内部字段 `lowResource` 对应关系保持不变。
- 本地运行时「启动」「停止」「重启」按钮增加默认 loading：显示旋转 spinner 与「启动中… / 停止中… / 重启中…」文案，操作期间禁用并保留最短反馈时长；不添加额外增强动效。自动切换设备/模型触发的重启、闲置自动卸载、请求触发的按需启动也会由后端推送 `restarting / stopping / starting` 过渡状态，界面同样显示对应 loading；状态通知器在应用启动时安装到 `EngineService`，`stop_idle_local` 的 `stopping` 状态至少保持约 200 ms 以便 UI 可见。
- 性能模式 tooltip 使用 `document.body` Portal 与 fixed 视口坐标，并在窗口边缘自动夹取，避免被设置面板或滚动容器裁切；说明文案改为「开启后不会提前加载本地模型，首次使用时才加载；闲置后自动释放内存和显存。关闭后，应用启动时会提前加载上次的本地模型，首次响应更快，但会持续占用资源。」
- 闲置自动卸载改为可配置：`provider.local.idleTimeoutMinutes` 支持不自动卸载 / 1 / 5 / 10 / 30 / 60 分钟，默认 **5 分钟**（原固定 10 分钟）；到期后停止 `llama-server` 释放内存与显存，下次请求或点「启动」重新加载。设置结构文档同步为 schema **14**（`device`、`lowResource`、`idleTimeoutMinutes`）。
- 引擎目录/版本/状态与清理适配双设备：`AppPaths` 增加 `engine-vulkan`，陈旧进程清理同时核对 CPU/GPU 两个二进制路径；`EngineStatus` 增加 `engineOutdated`，设置页按当前设备显示安装/更新/下载文案。

## [0.4.3] - 2026-12-19

### Taste 2.6 主题系统

- 按 design-taste-frontend 2.6 重做前端基准视觉：克制的编辑式工作区、充足留白、中性近白/深墨配色与单一青绿强调；移除上一版工业风中的巨型 `01/02` 编号、红色顶线、大写等宽标签、装饰边线与卡片套路。
- 新增「主题库」：设置顶栏 **主题** 入口打开全屏画廊，内置 Taste `styles.json` 全部 **76 种风格方向** 与 `palettes.json` 全部 **64 套配色**（76 × 64 = 4864 种组合）。风格控制圆角、字体、字重、字距、尺度、密度与动效；配色控制 ground/surface/ink/accent 并同步 Rare UI 组件。
- 默认主题为 **Horizon + Signal red, white**；主题选择保存在 localStorage，通过 BroadcastChannel/storage 事件即时同步到 settings、picker、picker-toolbar、quicktranslate、capture、longshot、longshot-bar、pin 全部窗口。设置顶栏原有的浅色/深色/跟随系统切换已移除，全部窗口只跟随 Taste 主题的配色明暗；「恢复默认主题」会回到 Horizon + Signal red, white。
- 概览页去重与排版统一：侧栏只保留品牌图标，导航项改为「概览」，内容区只显示一次页面标题；移除重复的 hero 大标题和四张卡片上的重复「打开」文字（保留 aria-label）；「本地模型」不再同时作为模式值和卡片标题/值重复出现，统一为「已安装模型」+「{count} 个 · {name}」；所有概览卡片主值统一 15px、标签统一 13px。
- 参考 Taste docs 的 kind 与工具界面原则重组任务分类：侧栏分为「翻译」（翻译服务、快捷翻译）、「划词与截图」（划词行为、快捷键）、「应用」（应用与启动、关于），概览独立置顶。移除设置侧栏/顶栏/卡片/输入框/picker/quick/截图/长截图等常驻硬边框，改用留白、浅色表面和柔和浮动阴影区分层次；品牌 Logo 固定朱红不随主题变色。
- 全局统一细滚动条样式（隐藏原先生硬的原生粗滚动条）；Picker 目标语言和快捷翻译源/目标语言改为主题化 `TasteSelect` 自定义下拉（保留隐藏原生 select 镜像以兼容自动化）。快捷翻译重排为等宽 50/50 双栏、等高内容区与对齐的标题/底部栏，移除中缝线。
- 细节修正：Logo 的 SVG 直接绑定固定朱红/浅色，彻底不依赖主题变量；侧栏品牌文字恢复为 Logo 右侧的「Lexora」，概览页移除右上方重复的「Lexora 设置」标题（其它分区仍显示各自页面标题）；概览四张卡片全部改为 label/value 两列行，仅模块标题保持半粗体，所有值/标签为常规字重；本地模型「运行状态」徽标与按钮保持单行；快捷翻译外壳铺满窗口、去掉外围透明留边与圆角框，移除译文空态说明文字；翻译历史搜索改为单一焦点内环，消除嵌套边框。
- 移除「面板模式」设置控件（自适应为默认）；文本翻译、快捷翻译与截图翻译统一只保留并使用一个翻译提示词，单字/短语不再切换到独立词典提示词（解释类技能仍保留其单词释义路径）；快捷翻译与截图翻译的单词提示词 UI 已移除。截图放大镜改用 requestAnimationFrame 合并移动、`useLayoutEffect` 绘制和 `translate3d` 合成定位以消除跟随卡顿；遮罩切块与选区边缘统一取整，修复拖动选区底部 1px 黑线；划词结果面板铺满窗口并去除外围透明留白/圆角阴影框。
- 截图工具栏确认按钮改用当前主题 accent / accent-soft 与主题字体/圆角；Picker 工具栏窗口同样铺满窗口（STAGE_PADDING=0，无透明留白/圆角/阴影）；统一应用图标（朱红 Lexora 标，重新生成 png/ico）；Picker 结果面板头部改为单行「标题｜目标语言｜操作」；移除划词行为「默认目标语言」控件，默认由 Picker 面板自动识别；自动目标改为识别输入/划词语言：非界面语言→译为界面语言，等于界面语言→译为英文；快捷翻译新增目标语言「自动识别」并设为默认，后端/前端统一应用该规则；移除快捷翻译源/结果字符统计显示。
- 钉图编辑窗口按工具栏/属性栏实际尺寸扩展，去掉 4–8px 透明留白、圆角与阴影；`build.rs` 监听 `icons/*` 变化，修复 release 继续嵌入旧紫色图标的问题（重新构建后标题栏/任务栏均为朱红 Lexora 图标）；Picker/Pin/Capture 工具图标统一使用设置页同一套 SVG（修正 pen/mosaic/explain/longshot 与自定义技能图标不一致）；快捷翻译窗口失去焦点自动隐藏（置顶 pin 时保持显示）；Picker 顶部目标语言下拉加入「自动识别」选项并保持可手动切换，截图翻译也支持切回自动识别。
- 任务栏图标修复：Tauri 默认只设置窗口小图标（ICON_SMALL），现启动时通过 `ExtractIconExW` + `WM_SETICON` 为所有窗口同时设置 ICON_BIG 与 ICON_SMALL，任务栏不再回退旧紫色图标；Picker/截图翻译面板头部改为与快捷翻译一致的双下拉「源语言 → 目标语言」，源语言默认自动识别且可手动切换，目标语言保持自动/手动可选，文本翻译与截图翻译均支持重新解析目标语言。
- 目标语言下拉（快捷翻译、Picker、截图翻译）移除「自动识别」选项，仅保留具体语言；源语言下拉仍保留自动识别；目标在自动模式下直接显示解析后的具体语言（如中文/英文），手动选择后固定。
- 长截图重构：引入 `screenshot-stitch` 作为离线/自动滚动的多帧验证拼接引擎（固定页眉页脚、小范围 2D 漂移、重复内容严格校验；无法确认链路时回退增量结果），并补充固定侧栏检测与单次保留（避免每屏重复侧栏）。自动滚动改为点击即滚动，不要求鼠标悬停在选区内：注入前把光标移入选区并聚焦目标窗口；每步等待 WGC 帧真正稳定后再拼接，避免半滚动/动画中帧；结束时自动停止并回放验证后的成图。预览模糊修复三处根因：`preview_target_size` 之前误把窗口屏幕坐标当尺寸（已改按逻辑尺寸×DPI），预览缩放由最近邻改为 Lanczos3，编码由低质 JPEG 改为无损 PNG；同时修正 WGC 帧 alpha=0 导致的预览变暗，并在长截图期间对遮罩覆盖层启用 `WDA_EXCLUDEFROMCAPTURE` 防止遮罩被拍进成图。
- 长截图二轮修复：预览最小宽度从 90 提升到 240 CSS px，并保持宽高比（宽图缩高、不拉伸；极长图按最小宽度满宽显示并可纵向滚动，预览按窗口物理像素无损编码，最高 6000px）；每帧（含手动来回滚动）都对去重后的唯一帧做验证重组，预览与最终导出一致；帧历史按"变化像素比例"去重，修复同一位置反复上下滚动生成重复帧导致图库拒绝而回退错拼的问题，并补横向重复滚动测试；自动滚动每步稳定采样，垂直双向与横向旋转复用同一验证；`library_verified` 命中时点击完成不再同步重算，直接导出已验证成图，显著缩短完成等待。
- 模型目录列表行与标题增加左右 12px 内边距，文字/下载按钮不再贴边；修复任务栏旧图标根因：开始菜单 `Lexora.lnk` 仍指向旧安装版本并保留旧 AppUserModelID 图标缓存，现保留旧安装目标不变，但将共享快捷方式图标位置刷新到 `%LOCALAPPDATA%\Lexora\notification\lexora.ico`（新版朱红标）、同步更新通知图标 PNG 与 AUMID 注册项，并调用 `SHChangeNotify` 刷新 Shell/任务栏图标缓存。
- 全局动效层：新增 `app.animations` 设置（默认开启）及「应用与启动 → 界面动画」开关，立即写入 `html[data-animations=on/off]` 并通过 localStorage + BroadcastChannel 同步到所有窗口；关闭时以 0 时长禁用全部 CSS 动画/过渡/平滑滚动。Rare-UI 风格动效覆盖：按钮/开关/分段控件的弹簧按压与悬浮、设置卡片与导航的错落入场/悬浮抬升、主题画廊弹窗与样式卡/调色板/色块动效、快捷翻译左右面板与 toast、Picker 面板/工具条/菜单/建议 chip、截图工具条/调色板/选区手柄、Pin 工具条与色板、长截图控制条与状态抖动、进度条流光、保存/提示脉冲；保留 `prefers-reduced-motion` 仅在未显式开启时生效。
- 动效体验修正：关闭动画现在用更高优先级 `animation:none/transition:none` 彻底停用（包括 Switch 滑块和长截图按钮等带 `!important` 的规则），并由 Rust `app-animations-changed` 全局事件同步所有窗口；导航栏隐藏滚动条并禁止横向溢出，活跃项改为单一共享 pill 弹性滑动（FLIP 式测量），移除导航图标旋转/循环脉冲等花哨动效，收敛全站按压缩放/卡片悬浮/色块摆动幅度；Rare Switch 增加基于独立 `scale` 的按下挤压回弹、弹簧滑块与勾选光圈扩散；修复快捷翻译输入框双焦点环，统一为编辑器容器单一内嵌 accent 焦点环，并清理 Picker 追问输入框与 TasteSelect 触发器的重复焦点样式。
- 动效再精修：Picker 面板「更多」菜单从旧双行头部 `top:86px` 改为单行头部 `top:52px`，与按钮对齐不再悬空错位；Switch 滑块改为显式左右位移（`translateX(0)→16px/20px`，380ms 弹簧缓动）并保留轻微挤压/光圈；AI Streaming 输出统一改用 `StreamingMarkdown` 增量 DOM morph：已存在段落原地更新不闪烁，新出现的 Markdown 块/元素以一次性 `lx-stream-enter`（上浮+淡入+去模糊）入场，流式期间显示 accent 光标，并接入 Picker 主译文、追问回答、快捷翻译；Picker、Quick 的窗口自适应高度改为约 20ms 一帧的指数缓动连续 resize（关闭动画时瞬切），消除流式输出时高度阶梯跳动与闪动。
- 长截图技能改为默认开启：`default_capture_skills()` 只排除 `number`，新安装/重置后的默认截图工具栏包含 `pin/shape/arrow/pen/text/mosaic/ocr/translate/explain/longshot`；settings schema 升至 12，v11 且仍保留完整旧默认九项的配置自动追加 `longshot`（自定义/禁用列表不强制改变）；前端设置默认值、fake API 与测试同步更新。
- 更新渠道（正式版/预览版）：`app.updateChannel` 默认 `stable`，设置 schema 升至 13；「关于 → 版本更新」新增正式版/预览版分段选择并即时保存。更新器改为读取 GitHub Releases 列表并按更新渠道筛选：正式版只接受非预览、非草稿 Release；预览版同时接受正式版与预览版 Release，按 SemVer 选择最高版本（支持 `-rcN` 数字计数、`0.4.3 > 0.4.3-rc10 > 0.4.3-rc2 > 0.4.3-rc1`，草稿始终忽略）；手动检查、安装更新与后台自动检查均使用当前渠道，切换渠道时清理旧检查结果并忽略过期的后台通知；Rust 全局 `UpdateInfo` 载荷附带所选 `channel`。发布规则：`.github/workflows/release.yml` 支持正式版 `vX.Y.Z` 与预览版 `vX.Y.Z-rcN` tag，预览版基础版本必须等于当前正式版版本，仅 CI 工作区临时写入 `-rcN` 版本用于构建，自动发布为 GitHub prerelease 且不占用 Latest；补充 `docs/building.md` 与更新器/前端/设置 E2E 测试。
- 在线 API 服务商预设地址核对：DeepSeek 预设及默认服务地址更新为官方当前推荐根地址 `https://api.deepseek.com`（后端 `normalize_base_url` 仍兼容补全 `/v1`；OpenAI、Moonshot Kimi、智谱 GLM、OpenCode Go、Ollama、LM Studio 地址经官方文档核对保持不变）。OpenCode Free 调研结论：官方文档明确免费档聊天模型仅限 OpenCode 客户端使用，第三方客户端即使携带 API key 也会被拒（实测匿名调用返回 `429 FreeUsageLimitError`、无效凭据返回 `401`），需要伪装 OpenCode 客户端身份才可能绕过且不稳定，因此不新增 `OpenCode Free` 预设，保留面向第三方客户端的 `OpenCode Go` 预设。
- 设置导航调整：将「翻译服务」更名为「模型服务」（含面板标题、概览/错误提示等文案，英文 `Model service`），并将「模型服务」与「快捷键」都移动到「应用」分组下；新分组顺序为概览 / 翻译（快捷翻译）/ 划词与截图（划词行为）/ 应用（模型服务、快捷键、应用与启动、关于）。
- 修复截图 AI 技能（翻译/解释/OCR/自定义图片技能）结果面板总在选区右下侧打开：截图选区 anchor 由右下角改为选区中心（单屏与跨屏选择均居中），`PickerPayload.centered` 标记让面板初始及每次随内容/流式高度 resize 时都围绕选区中心重新居中并限制在工作区内；手动拖动面板后退出自动居中，文本划词工具栏与 Pin 技能保持原有定位。新增真实截图 E2E 检查面板窗口中心与选区物理中心一致。
- AI 结果面板新增「技能快切」：点击左上角当前技能图标，以放射状 bloom（图标从图标中心沿椭圆弧逐个旋转弹出，stagger 72ms/38ms，spring 回弹）展开纯图标选项（与工具栏技能图标一致，仅悬浮/可访问标签显示名称）；文字面板列出已启用的可出结果文字技能（翻译/总结/解释/润色/自定义文字技能），截图面板列出已启用的图片 AI 技能（OCR/翻译/解释图片/自定义图片技能），不显示只读/复制/搜索/截图等非面板技能；点击选项原地重跑：文字技能复用当前选区文本，图片技能通过新增 `capture_switch_skill` 复用后端 `LastCapture` 图片与 OCR 缓存（支持 OCR/翻译/解释/自定义图片技能，无需重新截图）；支持 Esc/点击毛玻璃遮罩关闭；`PickerConfig` 新增 `captureSkills`，自定义技能元数据按文字/图片各自启用列表下发；active 图标随当前技能高亮，自定义技能显示其自身图标。
- 技能快切体验精修：移除展开时的 sonar 同心圆环；左上角入口常驻 accent 圆形下拉角标（展开时翻转向上），明显提示可点击；鼠标悬浮入口时按钮、内部技能图标与角标联动做 Q 弹跳动（`pk-skill-trigger-boing` 560ms：上跳 -5px + 挤压拉伸 1.16/0.94 → 回弹 0.92/1.08 → 二次小跳 → 稳态 1.06；图标旋转摆动 `pk-skill-icon-bop`；角标跳跃 `pk-skill-caret-hop`），同时增强 accent 描边、背景着色、外圈光晕与悬浮阴影。
- 修复技能快切悬浮标题重复/遮挡：移除选项与入口的原生 `title` 属性（不再与自定义 tooltip 双重叠加），移除逐选项伪元素气泡（不再盖住相邻图标）；改为画布右上留白区唯一共享 caption（`picker-skill-bloom-caption`），随 hover/focus 图标淡入并显示当前技能名，移开/失焦立即收起，长名称省略且保留完整 `aria-label`。
- 离线打包 Taste 自带字体 Instrument Sans、Figtree、Familjen Grotesk、Public Sans（含 OFL 许可证）；新增 `scripts/generate-taste-data.mjs` 用于从本地 Taste skill 刷新主题目录。

### R2 前端重设计

- 全部 8 个窗口迁移到 Vite + React + TypeScript + Tailwind 多页前端（`frontend/`），Rare UI 与 shadcn/ui 源码组件共用 Lexora 暖纸/深墨/朱砂 token；全新设置页左侧导航工作区、划词胶囊与结果纸面、双栏快捷翻译、钉图/标注属性栏、长截图胶囊控制条。旧 `web/` 静态前端、迁移清单与过时测试已删除。
- 各窗口真实 Tauri/CDP 回归脚本位于 `tests/r2/`：quicktranslate 16/16、pin 10/10、picker 14/14、settings 11/11、capture 12/12、longshot 9/9。新增前端 Vitest 套件与 CI typecheck/test 步骤。
- 为让 picker 隐藏流程与真实显示状态一致，`core:window:allow-show` 加入默认 capability；所有页面仍受 CSP `script-src 'self'` 与本地资源约束，无 CDN、无遥测、settings schema 保持 11。

### Added

- 界面多语言：首批简体中文与英文，覆盖设置页、划词工具栏、结果面板、截图工具条、长截图预览/控制栏与钉图窗口；首次启动按 Windows 区域与时区自动识别界面语言（`zh-Hant`/`zh-TW` 等繁体区域暂用简体中文，无法判断时回退英文），设置 → 应用与启动可手动选择「跟随系统 / 简体中文 / English」，切换立即生效、无需重启。settings schema 升为 **11**（在 0.4.2 已发布的 `10` 之上新增 `app.language`，取值 `system|zh|en`，默认 `system`）。
- AI 默认以本地语言输出：解释、总结、图片解释、追问回答与解释模式的词条释义使用界面语言；默认提示词改用 `{answer}` 占位符，自定义提示词不含占位符时追加 `Answer language: <name>.`。翻译目标「自动识别」规则保持不变（中文→英文、其他→中文），不随界面语言变化。

### Changed

- 设置页、划词工具栏、结果面板、截图工具条、长截图预览/控制栏与钉图窗口的用户可见文案迁移到语言包（`web/shared/messages.zh.js` / `messages.en.js`，key 集合一致），前端保持无构建步骤；语言变化后各窗口立即重渲染依赖语言的动态文案（语言为 `system` 时由后端解析为 `zh|en` 后下发）。
- Rust 后端诊断/错误文案仍为中文（仅影响后端错误与状态提示），前端界面至此全部本地化：快捷翻译面板与设置页「快捷翻译」卡片的用户可见文案纳入语言包，随界面语言即时切换、无需重启；`quick_ready` 返回生效语言 `locale`，设置页切换语言时向 `quicktranslate` 窗口推送事件 `quick-locale`（payload `{locale:"zh"|"en"}`，窗口隐藏时也送达），面板收到后重渲染；源/目标语言名称（含源语言下拉额外 28 种语言）同样取自语言包（`language.<code>` key）。settings schema 保持 **11**，提示词版本保持 **12**。
- 提示词版本升为 12：默认总结/解释/图片解释/追问系统提示词使用 `{answer}`；提示词模板本身仍为英文，由占位符或 `Answer language` 后缀驱动输出语言。日志继续记录模式、来源与版本，不记录正文。

### Fixed

- 划词在多个应用中不灵敏：不暴露 UI Automation TextPattern 的应用（火狐、微信/QQ、Excel、多数 PDF 阅读器、canvas 界面、JetBrains 非编辑器区域）改为默认走「剪贴板兜底」——合成一次复制快捷键读取选区（普通应用 `Ctrl+C`，终端 `Ctrl+Shift+C`，不会打断命令），读完把原剪贴板文本恢复；原剪贴板是图片/文件时仍能取词，但会被复制到的文本覆盖（无法按文本还原）。新增设置项 `picker.clipboardFallback`（设置 → 划词行为，默认开启）。
- 拖动/双击判定改为读取系统 `SM_CXDRAG` / `SM_CXDOUBLECLK` 在当前显示器 DPI 下的物理像素值（原先写死 6px：100% 缩放下太钝，非 100% 缩放下又偏松）。
- 取词进行中再次划词不再被静默丢弃：动作线程照常入队，取词线程每次处理前抽干队列只保留最新一次。
- 低级鼠标/键盘钩子回调不再调用 Tauri 窗口 API（面板可见性改为原子量镜像），避免回调超过 `LowLevelHooksTimeout` 被系统跳过/摘钩后整体失灵。
- 每次取词失败都写入带应用名的日志（3 秒节流），不再静默吞掉「没有选中文本」；成功日志也带上应用名。UI Automation 无文本选区时不再空等 3 次重试，直接进入剪贴板兜底。
- 首次划词时 picker 的失焦保护窗口从 250ms 提升到 1200ms，避免冷启动首帧未就绪就把工具栏隐藏。

## [0.4.2] - 2026-11-02

### Added

- 本地引擎内存优化：默认启动参数改为 `-np 1 -b 512 -ub 256 --no-warmup`；文字任务默认不加载视觉投影器（省 0.2–0.7GB），首次截图/图片任务才按需加载并复用。
- 本地引擎空闲自动停止（固定 10 分钟，不提供配置）：无请求到期后停止 llama-server 释放内存，保留「启动」记忆，下次请求或点「启动」自动重新加载。
- 切换本地模型时运行中的引擎自动重启并加载新模型（设置页提示「正在重启本地引擎」），不再需要手动重启；已空闲停止或未启动时只清除旧选择，下次请求用新模型加载。
- 孤儿进程与句柄回收：子进程绑定 `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` Job Object（应用崩溃由系统回收），PID 写入 `<data>/llama-server.pid` 并在下次启动时仅终止镜像路径匹配本应用引擎的残留进程；停止/失败/超时路径统一 kill + wait 并清理 PID 文件。
- 前端流式循环保护覆盖跨 chunk 的重复段落、列表项和周期重复；触发后取消请求、保留首份内容，提示“检测到重复输出，已停止”。翻译/润色参考原文合法重复；代码、表格、引用受保护，OCR 豁免。迟到事件不覆盖中止结果。
- AI 结果面板底部新增「停止」按钮：翻译、总结、解释、润色、自定义文字技能、截图技能（提取文字/翻译/解释/图片技能）与「继续提问」的流式回答都能在生成途中停止。点击后立即中止后端模型请求并停止前端渲染，已生成的内容保留并标记「已停止生成」，可直接重试或复制。
- 新增快捷翻译面板：按全局快捷键（默认 `Alt+Space`，可在设置 → 快捷键中修改）呼出无边框翻译浮层，白色圆角卡片 + 顶栏可拖动，高度随内容自适应（超出后面板内滚动、隐藏滚动条）；左侧输入原文、右侧流式 Markdown 译文；源语言默认自动识别，也可显式选择并记忆；目标语言 38 种可选并记忆；支持 `Ctrl+Enter`、复制（图标）、朗读译文（图标，再次点击停止）、耗时（单位秒）、翻译中停止与重试。窗口可 Pin 置顶并在重启后恢复；`Esc`、顶栏 × 或再次按快捷键隐藏。
- 快捷翻译源语言检测：自动识别改用离线语言检测，可区分瑞典语、丹麦语、德语、法语等拉丁语系语言（短文本与低置信度回退字符脚本），修复拉丁语系文本在历史里一律显示英语的问题；历史与实际请求都记录解析后的源语言。
- 快捷翻译历史：最近 500 条自动保存到 `data/quick-history.json`，记录原文、译文、源/目标语言、时间与耗时；面板内可搜索、单条删除、清空全部，点击历史条目回填原文与译文。
- 快捷翻译设置：设置页新增「快捷翻译」卡片（位于「快捷键」卡片之上），含启用开关、两套自定义提示词（「段落 / 长句」与「单词 / 短语」，均支持 `{source}` / `{target}`，留空用内置默认，翻译时按输入自动切换）与清空历史。
- 设置页「快捷键」卡片统一管理所有全局快捷键：截图快捷键与呼出快捷翻译（默认 `Alt+Space`，可录制、冲突提示并保留旧值、恢复默认）。

### Changed

- AI 结果面板底部「朗读 / 复制 / 重试 / 停止」四个按钮改为纯图标展示，名称改为悬浮 `title` 与无障碍标签，不再显示文字。
- 本地引擎实测私有内存（Windows，无请求稳态）：0.8B Q4 + `-c 4096` 从约 1.4GB 降到约 0.9GB，2B Q4 从约 2.2GB 降到约 1.7GB；`-c 8192` 场景降幅更大（0.8B 约 4.7GB → 2.6GB，2B 约 5.5GB → 1.7GB）。文字任务首次视觉请求需 1–3 秒加载投影器；空闲停止后首次请求同样需要重新加载模型。未做 KV 量化与上下文预设。
- 翻译拆成两套提示词，由算法按输入形态自动切换，设置页都放在「翻译」技能下：普通翻译使用 `picker.prompts.translate`，自动识别到单个单词或短语时使用新增的 `picker.prompts.wordLookup`（schema 8，默认空，历史提示词保留）。图片技能的「翻译」同样提供 `picker.capturePrompts.translate` / `picker.capturePrompts.wordLookup` 两套提示词并复用同一自动切换。普通翻译只输出译入目标语言的译文并保留 Markdown/代码结构；单词提示词输出词条（词头、英文 IPA / 中文拼音、词性、至多 3 个常见义项、可选例句），音标与拼音由模型生成，`carzy` 等疑似错拼先提示、不编造释义或读音。没有单词查询模式字段，自定义图片技能不参与该切换。
- 硬件推荐梯度放宽：显存 ≥10GB 且内存/线程充足，或内存 ≥32GB 且 ≥12 线程时推荐 4B Q4；内存 ≥24GB 推荐 4B Q3；16GB 以上按线程推荐 2B Q4/Q3。不再一律停在 2B；内置引擎仍为 CPU 版，显存只作展示与升档参考。
- 解释通常 150–250 字、最多 3 个必要要点；总结 3–5 点；润色只输出结果；图片解释保持简洁；OCR 只逐字转录。
- 本地和在线请求按默认任务设置输出预算：解释/图片解释 512、总结 768 tokens，与用户上限取较小值；翻译（含单词查询）、润色、自定义提示词、自由追问和 OCR 沿用用户上限，不改写持久化配置。模型日志记录有效预算和实际提示词模式、来源、版本，不记录正文。
- 模型生成的音标与拼音可能不准确，较小的模型也可能输出偏离词条格式或目标语言（0.8B 实测只做直译，2B 可遵循词条格式）；循环检测也不保证识别全部重复，自动化测试只能验证实现规则，模型实际质量仍需本地与在线模型冒烟验证。

## [0.4.1] - 2026-10-28

### Fixed

- 修复全新目录首次启动时，设置窗口在 `AppState` 调用 `manage()` 注册前调用 `get_state`，导致 `state not managed`、无法读取设置的问题。状态现在在窗口创建前注册；首次设置读取遇到该错误时进行短暂重试。
- 初始化设置持久化延后到单实例确认之后，避免并发实例写入 `settings.json`；持久化失败时记录警告日志，便于排查。

## [0.4.0] - 2026-10-28

### Added

- 内置 Qwen3.5 0.8B / 2B / 4B 本地模型，各提供 Q4_K_M、Q3_K_M，共六种选择；模型与对应 mmproj-F16 视觉投影器均从 ModelScope 下载，统一承担翻译、通用文本与视觉理解。
- 所有 AI 文字/图片技能支持模型动态生成最多 3 条追问建议，替代固定预设；追问保留原文、初始回答与最近多轮历史，每轮成功回答后刷新建议。
- 应用启动后自动检查新版本，每 6 小时静默复查；发现新版本时通过原生 Windows 系统通知显示 Lexora 应用身份，按版本持久化去重，驻留托盘时也可通知。关于页使用安全 Markdown 渲染发布说明，支持标题、列表、代码块与链接。
- 新增 `logs/model.log`，记录模型调用的 call id、操作、provider/model、输入规模、耗时、分块数、输出字符数与成功/失败/取消状态，不记录提示词或回答正文。`main.log`、`model.log`、`llama.log` 按 10MB 轮转，仅保留当前文件和一个最近历史分卷，轮转时删除更旧分卷。
- 模型管理提供残留模型文件删除按钮，运行中的本地引擎提供重启按钮。

### Changed

- 所有本地 AI 任务共用用户手动选择的唯一 Qwen3.5，持久化到 `provider.local.selectedModel`；未选择或文件不完整时不自动替选。设置 schema 升为 v7，旧配置迁移为空选择；切换模型后需重启本地引擎。
- 硬件检测只提供推荐标签与理由，不自动选模；推荐算法采用更保守的 CPU、内存与显存评估，优先推荐较易流畅运行的小模型与量化档位，实际速度仍取决于设备和任务。
- 动态追问在主回答收到首个非空 chunk 后预取；回答完成时已有结果立即展示，否则最多等待 3000 ms，超时取消并静默丢弃迟到结果。该机制是展示等待截止，不保证模型在实机上 3 秒内完成生成，不回退固定建议。
- 建议生成使用独立精简预算：原文和初始回答各最多 800 字符，最近 6 轮每段最多 500 字符，总计最多 3000 字符，输出最多 80 tokens。普通多轮追问保留最近 10 轮，单段最多 4000 字符，总文本预算 20000 字符；通过请求取消与会话版本校验防止旧建议覆盖新会话。本地未选择或未完整安装模型时，静默隐藏建议区与追问入口，建议失败不提示。
- 自适应结果面板固定宽度为与滚动面板最小宽度一致的 `360px`，高度按内容增长并受屏幕可用高度限制（最多 `760px`）；达到上限后隐藏滚动条并自动跟随内容，用户向上滚动时暂停跟随。
- 新配置默认启用划词工具、紧凑模式、自适应面板、开机自启与驻留托盘；默认关闭文字技能中的截图、润色，以及图片技能中的序号、长截图。保留已有用户技能选择。

### Fixed

- 合并面板 resize 请求，流式输出期间高度只增不减，修复自适应面板长回答时闪动、抖动与内容显示不全。
- 未 Pin 的工具/技能面板在面板外鼠标按下时立即隐藏，不再等待松开或额外延迟；新划词也会隐藏未固定面板。已 Pin 面板在新划词时保留，由独立临时工具栏展示新选区；点击需要展开结果面板的技能时替换旧面板，保持结果面板同时只有一个。
- 改进截图窗口吸附对小窗口的识别；点击已吸附窗口即可选中，吸附区域与手动框选一样高亮。
- 统一截图工具栏与设置页的长截图图标；修复跨屏选区返回单屏后工具仍显示“跨屏选区暂不支持标注”的提示残留。
- 箭头使用无缝连接的绘制轮廓，消除箭头头部与尾部连接处的白色细线。

### Removed

- Hy-MT2、Qwen2.5 / Qwen2.5-VL 移出内置模型目录，不再提供内置下载、自动选择或推荐。旧文件不自动删除，作为“其他本地模型”保留，可在模型管理中手动删除。

## [0.3.0] - 2026-10-27

### Added

- **截图标注工具（纯本地）**：形状（矩形 / 圆形 / 直线，描边与实心填充）、箭头（实心三角头 + 锥形尾）、画笔、文本（颜色 / 字号 / 粗体 / 文字背景）、序号（自动递增）、马赛克；拖动实时预览，颜色支持 10 个预设、自定义 HSV 取色面板与吸色器，粗细可调。
- **标注编辑**：点击标注即可选中，显示 8 个缩放柄 + 旋转柄；支持移动、自由/单轴缩放、旋转（Shift 吸附 15°）与 `Delete` 删除；新画的标注不会自动选中；所有变换一步撤销/重做，标注裁剪在框选范围内。
- **钉在桌面**：把框选（含标注）钉成无边框置顶窗口，可拖动、复制，双击/`Esc` 关闭；超长图保持可读宽度并在窗口内滚动。
- **长截图（手动滚动）**：点击后选区保持可见（实时显示目标应用），侧边出现预览窗口（左/右自适应、不抢焦点）；用滚轮上下/左右来回滚动即可实时拼接，支持竖向/横向方向切换；完成后复制并弹出钉图窗口，「取消」恢复截图界面。全程不自动滚动。
- **截图界面可见性**：截图 overlay 不再对系统截图/录屏隐藏；已在截图时再次触发截图会被拒绝（提示「已经在截图了」），不会重复抓屏。
- 设置页「图片技能」统一列表：本地工具 + 提取文字/翻译/解释图片 + 自定义图片技能，均可开关与拖动排序（`picker.captureSkills`）；「翻译」「解释图片」可编辑系统默认提示词。
- 属性栏布局：形状 → 描边/填充 → 粗细 → 颜色；颜色按钮色块在左、下拉箭头在右；取色面板默认向下、空间不足自动翻上。
- **OpenCode Go 服务商预设**：设置 → 翻译服务新增 OpenCode Go。服务地址 `https://opencode.ai/inference/go/openai/v1`，模型列表从独立的 `https://opencode.ai/inference/go/v1/models` 拉取；请求自动附带 `x-opencode-session` 会话请求头与 `Lexora/<版本>` User-Agent。新增设置字段 `provider.online.modelsBaseUrl`（旧设置文件自动兼容，为空时回退服务地址）与 `tests/e2e-opencode-headers.ps1` 回归脚本。
- **截图选择阶段**：进入截图后不再默认全屏选区；鼠标所在窗口自动吸附高亮，高亮可跨显示器移动；点击窗口或拖动框选后才显示截图工具栏，点击空白桌面/任务栏即全屏选区；同一时刻仅一个显示器有选区（在另一屏开始新选择会清空旧选区）。新增 `capture_hover_at`（物理坐标 → 顶层窗口吸附矩形）、`capture_cursor` 命令，`capture_monitor_info` 返回显示器物理原点 `x`/`y`。
- **取色放大镜**：选择/编辑阶段鼠标旁显示放大镜，放大指针周围 15×15 像素（最近邻 + 网格 + 中心高亮），显示物理坐标与 `#RRGGBB` 色值；`C` 键复制色号（`capture_copy_text`），靠边自动翻转。
- **跨显示器框选与跨屏移动**：选区为全局物理矩形，可拖过显示器边界框选，也可在编辑阶段跨显示器移动/缩放；各 overlay 只渲染自己的一段（边/手柄按全局位置显示），工具栏跟随选区右下角所在显示器。`crop_global` 逐显示器拼接（间隙填黑），`capture_copy`/`capture_skill`/`capture_pin` 增加可选 `globalRect` 参数，跨屏时禁用标注与长截图；新增 `capture_layout` 返回物理显示器布局。
- **钉图滚轮缩放**：在钉图上滚动缩放，每格约 10%，最小 15%，**放大无上限**（仅受系统窗口尺寸约束）；以图片**左上角**为缩放锚点，底部短暂显示百分比，保持跨屏可拖动。新增 `pin_zoom` 命令，`pin_ready` 返回 `zoom`/`minZoom`/`maxZoom`。
- **钉图编辑模式**：钉图右上角新增编辑 / 复制 / 关闭三个图标按钮，操作区背景完全透明（白色图标 + 阴影，无卡片/边框/阴影）。点击「编辑」后在图片上叠加标注画布，并唤出与截图工具栏同组件的白色卡片工具栏：形状、箭头、画笔、文字、序号、马赛克、撤回（Ctrl+Z）/重做（Ctrl+Y）、提取文字/翻译/解释图片、已启用的自定义图片技能、取消（红色图标）、确认（绿色图标）。工具栏显示在图片外（Rust 临时加高透明条，优先在图片下方、空间不足时在上方并保持图片屏幕位置；长图保持覆盖），固定单行、靠左排列、不换行；窗口按工具栏宽度加宽（工作区不足时左移并用 `leftPadding` 保持图片位置，受限则退化为紧凑模式）。点击已激活的工具即退出该工具；紧凑模式（`picker.compact`）下只显示图标。
- **钉图标注属性栏（与截图一致）**：激活绘图工具后，工具栏下方出现与截图同款的属性栏（复用同一 DOM 结构/CSS/交互）：形状（矩形/圆形/直线子模式）、描边/填充、粗细、字号、粗体、文字背景、颜色下拉（10 色预设 + 自定义 HSV/色相/RGB 面板 + 从钉图取色的吸管）、马赛克块大小；组显隐、值同步、点击外部关闭、Esc 逐级关闭均与截图一致。Rust 按属性栏显隐动态加高/缩回透明条，属性栏位于工具栏正下方。Esc 顺序：吸管 → 颜色面板 → 取消工具 → 退出编辑。新增 `pin_skill`、`pin_export_annotations`、`pin_edit_window`（新增 `toolbarWidth` 参数与 `leftPadding`/`clamped` 返回）命令。

### Changed

- 修复在线 SSE 收到 `[DONE]` 但未返回正文时仍被当作成功的问题。推理模型只产生 `reasoning_content` 时现在会明确提示输出 token 不足或更换模型；`model.log` 也会记录为 error，不再让前端误报“引擎不可用”。

- 截图工具条完全由 `picker.captureSkills` 驱动（含自定义图片技能；自定义图片技能只在截图工具条出现，不再进入文字工具栏）；旧配置自动迁移到设置 v6。
- 「复制」不再作为图片技能条目：确认按钮即「复制并退出」。
- 退出截图不再闪烁/抖动：截图 overlay 与 picker/设置窗口禁用 DWM 过渡，隐藏时单帧消失。
- 文字/序号标注的选中框与文字垂直居中（每行中线基线）；移动/缩放/旋转时选中框与手柄实时跟随鼠标。
- 长截图抓帧区域内缩 2 CSS px，避免蓝色选框被拼进长图；侧边预览改为事件驱动（revision）+ 双缓冲淡入，预览图下采样到约 720 宽。
- 单测扩充到 242 个（截图拼接、方向、pin、设置迁移、标注几何等纯逻辑）。
- CI 仅在推送 release tag（`v*`）或手动触发时运行；推送 master/main 不再触发（发布工作流仍由 tag 触发）。
- 长截图预览窗位置调整为选区侧边靠下、与选区底部对齐（右侧优先、左侧兜底）；窗口高度固定，宽度按拼接图宽高比随长度变窄（最小 90），图片填满窗口；不再保留固定尺寸的大透明窗。
- **文案精简**：设置页字段说明、模型目录描述、错误提示与工具按钮提示去掉解释性从句，只保留功能/用途（如面板模式改为「滚动：固定高度、内容内滚；自适应：窗口随内容变高」）；文本技能中的「截图」点击后隐藏划词工具栏（与「复制」一致）。
- **文档精简**：README、CHANGELOG、release notes、用户指南、构建与架构文档删除口号、理念叙述与「参考/仿」来源说明，保留功能、命令与参数等技术事实。

### Fixed

- 修复截图黑屏加载、出现瞬间白闪、裁切柄/工具条布局错位、选区拖动与缩放判定等历史问题。
- 修复钉在桌面普通图片出现滚动条的问题（只有长图需要窗口内滚动）。
- 修复 HUD 输入框聚焦时 `Delete` 误删标注、拖动标注误拖选区等交互冲突。
- **连接测试误判**：部分 OpenAI 兼容服务（如 OpenCode Go 的推理模型）在探针的极小 `max_tokens` 下返回 `finish_reason: "length"` 且 `content` 为空，之前被当成「服务返回的结果缺少文本内容」判为失败。现在连接测试只要求 HTTP 成功且响应包含非空 `choices`（探针 `max_tokens` 提到 16），空内容也算连接可用。
- **长截图：控制栏与预览**：控制栏移到主截图选区下方的独立窗口（方向切换 / 取消 / 完成 + 帧数尺寸），预览窗口只留拼接图；预览改为不透明窗口、宽度加倍（472 逻辑 px）、随拼接长度自动增高（Rust 节流 resize：≥6px 且 ≥140ms），去掉状态胶囊、错误条、深色棋盘格、页脚等提示；预览 PNG 按窗口内容框尺寸编码（长图再长，编码/传输量恒定）。抓帧约 25fps，最小重叠降到 3%，两阶段重叠匹配 + 上一帧步长消歧（快速滚动不误拼，不再要求慢速滚动；连续 3 帧无匹配才提示）；方向切换后从当前屏幕重新同步。完成后钉图把整张长图缩放到工作区高度内完整显示（极端细长图才保留可读宽度 + 滚动）。
- **长截图：无白闪启动 + 自动滚动 + 抗干扰匹配**：预览窗口创建时隐藏，首张拼接图渲染完成后才显示，不再闪白窗。控制栏新增「自动滚动」：由 shell 按稳定步长滚动目标应用（竖向/横向滚轮，每步等页面渲染稳定 240ms 后再抓帧），位移固定，连续两帧无变化自动停止；手动滚动仍可随时使用。重叠匹配横向采样跳过左右各 4%（滚动条/边框不干扰评分），重叠阈值 3.0 → 7.0。新增 `longshot_preview_ready`、`longshot_autoscroll` 命令与 `longshotAPI.previewReady()/autoscroll()`；新增 `tests/e2e-longshot.ps1` 回归脚本。
- **长截图：同色边框预览 + 连续抓帧修复 + 慢速免鼠标自动滚动 + Esc 取消**：预览窗口改为全透明、无白底，只保留一圈与截图选区同色同粗细（2px `#4f46e5`）的边框；窗口尺寸固定（宽 ≤560、高 ≤760/62% 工作区），图片按 contain 缩放、蓝框跟随可见图片，长图越长预览越窄；位置改到截图框下方（控制栏下方），空间不足时上方/侧边；窗口不再 resize。预览改用 JPEG（质量 78，约 120KB/帧）。修复「滚动了但始终不拼接」：不再每帧新建 WGC 截图会话（反复创建会 stall/超时），改为持续 `video_recorder` 捕获会话 + `Monitor::from_point` 选屏 + 抓帧失败不停线程。自动滚动改慢（2 格 + 520ms 稳定等待）、不移动鼠标、光标在选区内才滚动（进入前等待、离开即停），按钮文字在「自动滚动/停止滚动」间切换。长截图期间按 Esc 取消（全局 `GetAsyncKeyState` 轮询，overlay click-through 也能取消）。钉图长图整图适配的窗口高度改按渲染比例推导，消除底部几像素裁切误判滚动条。
- 多显示器截图：修复只有副屏 overlay 可见、主屏无法框选。复用窗口的 `capture-armed` 事件在默认 `Any` 监听下也会收到发给其他 overlay 的 `emit_to` 事件，最后一个显示器索引覆盖了每个页面的身份，导致所有页面都拉取副屏截图并只显示副屏；同时 2.5s 兜底被单个已就绪窗口抑制，主屏 overlay 永不出现。
- 多显示器取色：鼠标移到另一台显示器（未点击）时按 `C` 不复制色号。键盘焦点仍在原显示器 overlay；现在 `C` 通过 `capture-copy-color` 广播给所有 overlay，由当前显示放大镜的页面执行复制。
- 面板与钉图跨屏：picker 工具栏/结果面板、钉图窗口拖动时被 clamp 在单个显示器工作区，无法拖到另一台显示器；现统一 clamp 到虚拟桌面（所有显示器）边界，可跨屏拖动（resize 同步放宽）。
- 钉在桌面位置：点击「钉在桌面」后钉图窗口出现在原截图选区位置（左上角对齐），不再以光标为中心（截图工具栏在选区下方，光标会导致图片跳到下方）。单显示器/跨显示器/自动滚动长截图/手动长截图四条路径都改用选区原点；无锚点时才退化为光标居中。
- **钉图长图整图适配**：整图模式同时要求宽度 ≥120 逻辑像素且不低于原图宽度的 5%，避免超宽长图被缩成细条（这类图保持可读宽度并在窗口内滚动）；普通长截图与 9:1 纵向长图仍整图展示。

### Removed

- 图片技能分类中的「复制」条目（确认按钮保留复制并退出）。
- 属性栏「清除标注」按钮（用撤回/重做即可，切换新截图自动清空）。

## [0.2.0] - 2026-10-25

### Added

- 结果面板支持「继续提问」：翻译/总结/解释/润色/自定义技能完成后，可基于原文与历史回答继续多轮流式对话。
- 单个英文单词的翻译/解释改为词典式结果（释义、音标、核心含义及用法、高频场景），并给出 3 个可点击的追问建议。
- 结果面板支持拖拽调整窗口大小并记住尺寸（localStorage，双击手柄恢复自动大小）。
- 模型支持同时下载多个，下载进度按模型分别展示，可按任务取消。
- 记住结果面板「钉住到桌面」偏好：固定过一次后，后续结果面板默认钉住。

### Changed

- 修复在线 SSE 收到 `[DONE]` 但未返回正文时仍被当作成功的问题。推理模型只产生 `reasoning_content` 时现在会明确提示输出 token 不足或更换模型；`model.log` 也会记录为 error，不再让前端误报“引擎不可用”。

- 截图快捷键使用 Win+Shift+X（与 Windows 自带的 Win+Shift+S 区分）。
- 模型目录移除「推荐」标签；本地运行状态不再显示当前模型名，状态与启动/停止按钮改为靠最右布局。
- CI 仅监听 master/main 的 push；PR 与非 master 分支推送都不触发 CI。
- 鼠标滚轮/触摸板滚动时自动隐藏工具栏胶囊；结果面板打开时滚动仍保留面板。
- 结果面板打开后键盘、右键、滚轮不再隐藏面板；未钉住时点击面板外部仍隐藏，钉住则保持。
- 关闭结果面板时直接隐藏整个 picker，不再回退弹出工具栏胶囊。
- 面板尺寸取消 780×620 / 360×240 等人工限制，可自由调整并记忆；窗口自动尺寸与可见面板一致，底部不再有透明隐藏区。
- 继续提问/建议区改为透明悬浮样式，输入行与建议 chips 独立浮起。

### Fixed

- 修复结果面板下方存在不可拖动透明隐藏区：自动尺寸按可见面板高度计算，toast 移到面板顶部。
- 修复面板调整大小受上下限限制：现在可自由调整尺寸。
- 修复继续提问输入框无法输入：点击输入框时按需激活 picker 窗口获取键盘焦点。
- 修复工具栏胶囊滚动不隐藏、结果面板滚动反而隐藏的问题。

## [0.1.0] - 2026-10-24

### Added

- 在线 API 模型改为下拉选择：新增「拉取模型」按钮，通过 `/models` 接口获取可用模型；服务端不支持时可选「自定义模型…」手动填写。
- 工具栏技能支持拖拽排序，移除上下箭头按钮。
- 每个大模型技能（翻译/总结/解释）支持编辑提示词：行内展开文本域，默认填入系统默认英文提示词，可自动保存、可「重置为默认」；翻译提示词支持 `{target}` 占位符。
- 双击单词 / 三击段落选词也会弹出划词工具栏（单次点击不触发）。
- 本地模型目录改为两个模型：腾讯混元 Hy-MT2 1.8B（翻译模型，ModelScope 下载）与 Qwen2.5 3B（通用模型）。
- 本地模型下载源优先 ModelScope，Hugging Face 作为回退。
- 翻译目标语言扩展到 38 种（Hy-MT2 官方支持的语言，含繁体中文、粤语、藏语、哈萨克语、蒙古语、维吾尔语等）。
- 划词工具栏结果面板支持拖动标题栏移动窗口位置。
- 翻译/总结/解释结果支持 Markdown 渲染：标题、粗体/斜体、行内代码与代码块、有序/无序列表、引用、分隔线、表格、http(s) 链接（经系统浏览器打开）；流式输出实时渲染，长内容可在面板内滚动。
- 支持自定义工具栏技能：可选图标、名称、必填提示词（支持 `{text}`/`{target}`/`{language}`/`{program}`/`{app}` 变量）；设置页可添加/编辑/删除/排序/启停，picker 工具栏即时显示并流式执行。
- 设置页技能列表为每个技能显示对应图标（内置技能与自定义技能）。
- 新增系统默认技能「润色」：默认英文提示词，润色选中文本，提示词可在设置中编辑/重置；在线/本地均走流式 Markdown 结果。
- 新增系统默认技能「搜索」：选中文字后按设置好的搜索引擎在默认浏览器打开搜索；支持 Google / 百度 / Bing，设置页「搜索」行配置。
- 自定义技能图标选择器扩展到 200 个（Lucide 图标库，支持按名称搜索、网格滚动、选中高亮）。
- 工具栏技能过多时自动收进「更多」面板：工具栏宽度受控不再被裁切，更多面板内技能项与配置项之间以分隔线隔开，菜单可滚动。
- 自定义技能编辑器图标区域改为紧凑设计：默认只显示当前图标预览 +「更换图标」，点击后展开 200 图标搜索面板，选中即收起。
- 关于页新增「检查更新」：可查询 GitHub 最新 Release，下载新 exe、替换当前程序并自动重启（免安装单文件，保留 data 目录）。
- 在线翻译：任意 OpenAI 兼容接口，预设 DeepSeek / OpenAI / Moonshot / 智谱 / Ollama / LM Studio / 自定义，支持测试连接与模型列表。
- 本地离线翻译：内置 llama.cpp 引擎下载器与 GGUF 模型管理，支持下载官方模型或导入本地 GGUF。
- 设置页：翻译服务、划词行为、应用与启动、关于四个分区，自动保存与实时状态。
- 系统托盘后台运行、单实例、可选开机自启、便携数据目录。
- 免安装构建脚本与 GitHub Actions CI/Release（Release 直接提供单个 exe）。

### Changed

- 修复在线 SSE 收到 `[DONE]` 但未返回正文时仍被当作成功的问题。推理模型只产生 `reasoning_content` 时现在会明确提示输出 token 不足或更换模型；`model.log` 也会记录为 error，不再让前端误报“引擎不可用”。

- 总结与解释改为流式输出：所有 AI 结果（翻译/总结/解释/润色/自定义技能）通过同一流式通道增量渲染，不再等待完整结果。
- 记住本地 llama.cpp 引擎的运行状态：点「启动」后退出应用，下次启动会在后台自动恢复；点「停止」清除记忆，退出程序本身不会清除。
- 「应用与启动」里的开机自启 / 关闭窗口后驻留托盘开关行改为与划词开关一致的样式：标签与开关垂直居中、开关靠右。
- 设置页「紧凑模式」移动到「启用划词工具」下方；开关与标签/描述垂直居中并靠右对齐。
- 项目更名为 **Lexora**（原 LingoPick），同步更新应用名、exe 名、包名、identifier、托盘/窗口标题、GitHub 仓库与文档；旧链接由 GitHub 自动跳转。
- 启用全新几何抽象 Logo（选中括号 + 菱形透镜，无文字），替换应用/托盘/站点图标。
- README 重写为产品简介（特性、快速开始、致谢），并更新截图。
- 设置版本升级到 2：旧配置自动补上「润色」「搜索」两个默认技能，自定义技能与顺序保留。
- 点「恢复默认设置」只重置普通设置，不再删除自定义技能（定义与启用状态均保留）。
- 启动逻辑改为静默后台：双击 exe、开机自启、二次启动都只在系统托盘挂载，不再自动弹出设置窗口；需要窗口时通过托盘菜单/双击托盘图标打开，或用 `--show` 参数显式启动。
- 自动构建产物改为单个 exe：Release 直接上传 `Lexora-<version>-win-x64.exe`，不再打包 zip；`scripts/build-portable.ps1` 只产出这一份 exe。
- Release 正文改为读取本文件对应版本小节生成排版化 changelog，不再只放一个 Full Changelog 链接；新增 `scripts/release-notes.ps1`，并在打 tag 时校验版本号一致性。
- 系统默认提示词改为英文；目标语言在提示词中使用英文语言名（如 Simplified Chinese）。
- 默认目标语言下拉中 `auto` 显示为「自动识别」。
- 划词工具栏「更多」菜单精简：移除翻译服务状态块与「关闭」项，保留「在此应用中禁用」「划词设置…」「禁用划词工具」。
- 切换在线服务商预设时清空上一个预设的 API Key、模型名与模型缓存；不再自动填充模型名，已知预设只填服务地址。
- 划词工具栏改为非激活浮层：弹出时不抢键盘焦点，Delete / Ctrl+C / Ctrl+X 等操作照常作用于原应用；未固定时按键、右键或点击别处会自动隐藏。
- 本地模型不再需要手动选择：设置页移除模型下拉，只展示已安装模型；启动后按功能自动选择（翻译用 Hy-MT2，总结/解释用 Qwen2.5 3B，缺少首选模型时回退到已安装模型）。
- 点击「停止」后本地引擎保持停止，翻译/总结不会再自动启动；需要重新点击「启动」。
- 朗读按钮改为开关：朗读中再次点击是停止朗读，不再提示「朗读失败」。

### Fixed

- 检查更新时若当前已是最新版本，不再因历史 Release 缺少 Lexora-*.exe 资产而报错。
- 修复技能过多时「更多」按钮仍可能被窗口裁切：工具栏宽度改为按未受限的自然宽度测量，并把分隔线/更多按钮/窗口内边距全部计入预算；若仍检测到裁切会自动再收纳一个技能。
- 修复仅拖动选词能弹出工具栏、多次点击选中文字不弹工具栏的问题。
- 修复设置页技能拖拽排序在真实鼠标操作下无效：设置窗口关闭 `dragDropEnabled`，避免 WebView2 的文件拖放处理器拦截 HTML5 拖拽。

### Removed

- 设置项 `app.firstRunDone`（静默启动后不再需要首次运行标记）。
- 全局快捷键功能及相关设置项 `picker.shortcut`（Ctrl+Shift+D 不再触发划词工具栏）。
- 本地模型选择项 `provider.local.modelFile`（改为按功能自动选择模型）。
