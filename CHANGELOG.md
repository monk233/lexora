# Changelog

本项目遵循 [Semantic Versioning](https://semver.org/) 与 [Keep a Changelog](https://keepachangelog.com/) 风格。

## [Unreleased]

### R18 反馈：固定透明画布彻底消除下拉闪烁、性能优化整体回滚到 R14、主题色圆形点击光圈与开关（默认开启）

- **不再 resize：固定 660×540 透明画布**：`record-start` 原生窗口配置/打开几何改为固定最大画布（逻辑660×540，150%下物理990×810），底部居中；胶囊、来源/画质/聚焦菜单都在这块画布内用 CSS/DOM 排布，打开/关闭下拉完全不调用 SetWindowPos 改尺寸。`record_start_set_height` 现在只记录胶囊拟合宽度并返回校验结果，不再驱动原生窗口动画或 resize；胶囊恢复 `width:fit-content` 居中固定在画布底部（E2E实测508.06×72，位于 y=468）。
- **透明区域点击穿透**：新增 `record_start_set_hit_regions`，前端在布局测量时上报可见 `.rst-capsule/.rst-menu/.rst-error-pill` 的窗口相对矩形；后端 `lexora-start-hit-test` 线程约每16ms读取全局光标，光标不在可见区域时对画布 `set_ignore_cursor_events(true)`，进入胶囊/菜单立即恢复交互；鼠标左键按下期间保持交互以不打断原生拖动；窗口隐藏时重置为可交互。E2E实测拖动、菜单展开期间窗口框始终为 `990×810` 物理像素、位置不变（SOURCE_BOUNDS_LOG无新 bounds 请求），来源/画质/聚焦菜单仍独立浮层且胶囊不移动；真实系统级拖动通过。
- **性能优化回滚到第一次优化前的 R14 行为**：
  - 原始录制恢复 `gdigrab` + `libx264 -preset veryfast -crf <quality> -pix_fmt yuv420p -r fps -movflags +faststart`；移除 AMF/NVENC/QSV 探测/试编码/缓存、低延迟 CBR、自适应预设、zerolatency、目标分辨率启动验证、320ms看门狗、低于前台优先级、`raw capture encoder`日志，不再有启动硬件校验延迟。
  - 自动聚焦恢复 `libx264 -preset ultrafast -crf/maxrate/bufsize`（R14 参数），移除 `-tune zerolatency`、`-filter_threads 0`、聚焦编码器基准选择/硬件编码分支/`focus encoder`日志。
  - 恢复 R14 荧光边框（2px主题色边框 + inset 1px描边 + 18px内发光），不再使用 R16 的轻量欠发光替代。
  - 保留与性能优化无关的 R16/R17 交互改动（更小录制条/条外错误、聚焦菜单锚定/内容自适应/放大强度1.30/1.50/1.85等）。R18 默认E2E（720p30）停录→成片约 **900–927ms**（回滚后的纯CPU路径）。
- **点击特效重做为圆形主题色光圈**：移除 R17 的 FFmpeg `drawbox` 方形点击特效及滤镜预算逻辑。新增独立 `record-click` 透明、置顶、点击穿透、不抢焦点的 **可被录制** 覆盖窗口（160×160逻辑，位于光标中心）；鼠标遥测检测到左键点击后 `show_record_click_effect` 定位到全局光标、显示并发送 `record-click-effect`；`RecordClickWindow` 用 CSS 绘制白色/主题色中心点 + 两圈向外扩散的圆形光环（460/500ms，scale 0.45→3.4，延迟75ms，颜色 `var(--lx-accent)`，带主题色发光），600ms后隐藏，连续点击按 generation 重置隐藏定时。仅当 `autoFocus && clickEffects` 开启时触发；覆盖窗口会被原始采集直接录下，因此最终聚焦成片里光圈位于点击处并跟随聚焦裁剪。E2E用 PowerShell 真实系统点击设置窗口标题栏，保留成片副本并提取1.1s帧确认捕获到红色主题圆形光圈。
- **录屏偏好新增「点击特效」开关**：`RecordSettings.clickEffects`（Rust/TS `clickEffects`，serde/default 与 `DEFAULT_RECORD_SETTINGS` 均为 `true`），设置页录屏偏好卡片在「录制状态胶囊」下方新增 Switch（`record-click-effects`），中文「点击特效」/English “Click effects”；单测验证默认开启与切换持久化 patch `{clickEffects:false/true}`。
- **验证**：`typecheck:web` 通过；录屏相关 vitest **61/61**；`cargo test record::tests` **16 passed / 2 ignored**（移除已不存在的硬件/FFmpeg点击测试）；`settings::tests` **62 passed**；`record-e2e` 默认通过且真实点击光圈成片可见；设置页 E2E及release构建结果见本轮交付说明。

### R17 反馈：下拉两阶段显示消除闪烁、采集编码目标分辨率验证与失败回退、开启聚焦时鼠标点击特效

- **下拉展开不再闪烁**：菜单打开改为两阶段显示：先以 `visibility:hidden` 的测量占位撑开布局，原生透明窗口完成一次性 resize；等两帧 `requestAnimationFrame` 让 WebView 在最终尺寸重绘完成后，才给菜单加 `.is-revealed` 并播放既定 120ms 轻动画。避免“可见菜单 + 透明窗口 resize”那一帧出现透明/重排闪烁；胶囊仍保持折叠宽度、不参与任何原生动画。来源/画质/聚焦三种菜单统一生效。
- **首次录制失败/硬件编码稳健性**：在原有“小尺寸试编码”外，新增 `hardware_encoder_supports_target`：按实际输出分辨率/帧率/画质/码率再试编码三帧，若驱动只在低分辨率可用而在4K失败，立即记录警告并回退 libx264；真实启动原始 FFmpeg 后额外观察最多320ms，硬件编码器在启动阶段异常退出或无法启动时会自动改以软件 x264 重试同一录制，不再让第一次录制直接以“FFmpeg 录制进程异常退出或未生成有效视频”失败；实际采用编码器仍记录在 `raw capture encoder=` 日志。R17 默认 E2E 停录→成片约 **651ms**；4K60 高质量+较强聚焦实测 `raw=h264_amf`、`focus=libx264`，3.117s 成片187帧无缺帧，停录→成片约 **1308ms**，约0.85MB。
- **开启聚焦时的鼠标点击特效**：复用鼠标遥测中已采集的 `click` 标记，在自动聚焦重编码滤镜链前插入 `drawbox` 点击反馈：每次按下鼠标在原始/缩放后坐标处显示白色中心点（430ms）及三阶段向外扩散的 **青色 0x00E5FF** 方环（30/56/88px@1080p 随输出高度等比缩放、透明度.95/.68/.38、持续约130/260/430ms），120ms 内重复标记去重；效果位于 crop 之前，因此会跟随聚焦放大裁剪区域。每点击约多条 drawbox，按29k命令行预算自动抽样限流并保留基础聚焦滤镜完整；仅在 `autoFocus` 开启且有轨迹时应用。新增单测验证滤镜生成/时间窗口/边界/长度上限，FFmpeg 实际滤镜链试跑通过。
- **验证**：`typecheck:web` 通过；录屏相关 vitest **61/61**；`cargo check` / `record::tests` **18 passed / 2 ignored**；`record-e2e` 默认与 `FOCUS_BENCH`、`settings-e2e` **13/13** 均通过（默认 E2E 重跑确认两阶段菜单、长路径两行、220×36条、删除关闭流程无回归）。

### R16 反馈：聚焦浮层锚定按钮与更轻动画、胶囊稳定不抖动、FFmpeg 强制换行、更小录制条、错误移出录制条、增强聚焦放大、弱核显性能优化

- **下拉动画与面板稳定**：`record_start_set_height` 增加 `animate: Option<bool>`；`RecordStartWindow` 所有布局更新传 `animate=false`，原生窗口立即切换高度/宽度，胶囊本身不做补间动画。菜单改为独立 CSS 入场 `rst-menu-in`（仅 120ms 淡入 + 3px 轻微上移，强度明显降低）；关闭/切换菜单只重绘菜单卡片。胶囊宽度在展开菜单期间锁定为折叠时窗口宽度（用 `--rst-capsule-width` 固定并在关闭时移除），同时 `ResizeObserver` 观察 `.rst-capsule-inner`，主题重载/字体变化后不会锁到旧宽度；胶囊不移动、不缩放，来源/画质浮层独立悬浮。E2E 验证原生高度无多帧补间、胶囊宽510不变、菜单动画0.12s。
- **聚焦下拉锚定与自适应宽度**：`.rst-focus-menu` 改为内容自适应（`width:max-content`，实测约108px，原固定208px）；新增触发按钮/菜单 ref，在布局测量中计算偏移，将菜单中心对齐聚焦强度按钮中心并在窗口内 clamp。E2E 实测菜单中心434.39 vs按钮中心434.36、右缘488.5<510，不再固定在窗口正中。同时去掉微小强度条后保留干净 Focus 图标（递增描边/淡填充、关闭斜杠）。
- **FFmpeg 长路径真正完整换行**：`.rec-ffmpeg-current` 使用 `flex:1 1 0; width:0; min-width:0` + `white-space:normal !important; overflow-wrap:anywhere !important; word-break:break-all !important; text-overflow:clip !important; overflow:visible`。E2E 注入141字符真实风格路径验证渲染为两行（height≈39.6px、clientWidth=scrollWidth=537、scrollHeight=clientHeight=40），截图确认无省略号/截断。
- **录制条再缩且不显示错误**：`record-bar` 由280×44 缩至 **220×36 logical**（物理330×54~56，实测 DOM 220×38、窗口330×56，最初630×114）；图标20、timer13px、来源8.5px，停止/重试按钮高22、倒计时环22/核心17。`RecordBarWindow` 移除 boot/stop/state 错误文案、重试按钮及录制条内错误状态 UI；错误只由预览面板（processing error）或设置页承载，状态 error 时不渲染条内容；停止命令失败保持正常计时且不显示错误。单测更新验证条内无 `record-bar-error`/重试/错误文字。
- **聚焦放大更强**：`focus_zoom` 三档由 subtle1.18 / standard1.32 / strong1.48 提升为 **subtle1.30 / standard1.50 / strong1.85**（约放大10%/14%/25%的视觉尺度），更强主体放大仍保持边界安全；单测同步。
- **弱核显/4K 性能进一步优化**：原始采集 FFmpeg 使用 `BELOW_NORMAL_PRIORITY_CLASS`，优先保障前台操作响应；`record-frame` 移除全屏 inset glow/box-shadow，改为轻量3px主题实色边框（降低核显合成负载）；生成阶段新增真实尺寸基准在 CPU ultrafast 与已验证硬件编码器之间择优（`benchmark_focus_encoder`，60帧 testsrc2，同尺寸/帧率/画质；硬件更快才使用并缓存；结果记日志 `focus encoder=...`），硬件聚焦使用 CBR 输出。本机实测：默认录制日志 `focus encoder=libx264 | raw capture encoder=h264_amf`，停录→成片约924–927ms；FOCUS_BENCH（1080p60 balanced强聚焦）`focus=libx264 | raw=h264_amf`，停录→成片约1186ms；真实应用4K60高质量+较强聚焦：`raw=h264_amf 3840x2160@60 high`，`focus=libx264`，3.117s 成片187帧=60fps无缺帧，停录→成片约1822ms，约0.94MB，提取帧清晰。无可用硬件仍回退优化后的CPU路径；NVENC/QSV仍未在本机实测。新增日志便于用户机器定位实际编码器。
- **验证**：`typecheck:web` 通过；录屏相关 vitest **61/61**；`cargo check` / `record::tests` **17 passed / 2 ignored**；`record-e2e` 默认与 `FOCUS_BENCH`、`settings-e2e` **13/13** 均通过。

### R15 反馈：独立浮层下拉与清晰聚焦图标、FFmpeg 路径完整换行、更小录制条、删除即关闭预览、硬件编码与性能优化

- **下拉浮层独立于胶囊**：`.rst-window` 改为透明背景；菜单改为自身带完整四边边框、完整主题圆角、`margin-bottom:8px` 间隙的独立浮卡，不再与胶囊拼成整宽面板。来源(620px)/画质(520px)展开时胶囊保持贴合自身宽度居中（不再 `width:100%` 拉满）；聚焦菜单仅 208px 宽，居中悬浮在 510px 胶囊上方，原生窗口保持胶囊宽度（实测 innerWidth510、menuWidth208、rootBg透明、圆角=themeRadius）。折叠态胶囊仍填满自身窗口。E2E 验证来源/画质/聚焦三种浮层均为独立圆角卡、8px 间隙与透明底。
- **聚焦图标重绘**：去掉遮在 `Focus` 图标右下角的微小强度条；统一使用干净的 Lucide `Focus` 图标，通过递增描边粗细与中心淡填充表达轻微(1.5)/标准(2.05)/较强(2.7)，关闭态降灰并叠加带表面描边的清晰斜杠；下拉行仍带文字标签与选中对勾，宽 208px、行高34、选中主题色软底。
- **FFmpeg 路径不截断**：`.rec-ffmpeg-current` 改 `white-space:normal; overflow:visible; overflow-wrap:anywhere; word-break:break-word; text-overflow:clip`，任意长路径完整换行显示；重新检测按钮顶端对齐。E2E 验证 `whiteSpace:normal`、`overflowWrap:anywhere`、`scrollWidth<=clientWidth` 且路径文本/标题完整。
- **录制条再次缩小**：`record-bar` 由 360×56 缩至 **280×44 logical**（物理 420×66，最初630×114），glyph24、字号11/14/9、倒计时环26/核心20、停止/重试按钮高24，仍填满窗口且保持主题/定位。E2E 实测 DOM 280×44、窗口420×66、主屏居中 `1710,36`。
- **删除确认后直接关闭预览**：二次点击「确认删除」成功调用 `record_delete_session` 后立即调用 `previewClose()` 隐藏预览窗口，不再停留空状态；删除失败仍恢复预览并报错。E2E 实测最小化与确认删除后 `previewVisible:false` 且录制文件已从磁盘删除；单测验证 previewClose 被调用。
- **录制卡顿/花屏与生成速度优化**：原始录制新增真实硬件 H.264 探测：解析 `ffmpeg -encoders` 并对 AMF/NVENC/QSV 逐一做 256×144 三帧试编码，选首个可用者并缓存；原始捕获使用低延迟硬件 CBR（AMF `h264_amf -quality speed -usage lowlatency_high_quality -rc cbr`，NVENC `p1/tune ll/zerolatency`，QSV `veryfast/look_ahead 0`），码率按分辨率×帧率×画质动态计算（high 0.06、balanced0.04、compact0.025 bpp，并有最低码率），避免 CPU 在高质量/4K 时被 x264 占满造成掉帧/花屏；无可用硬件时回退 libx264 并自动升为 veryfast/superfast/ultrafast + `-tune zerolatency`。聚焦生成保持 CPU ultrafast，增加 `-tune zerolatency` 与 `-filter_threads 0`。实测：E2E 默认日志 `raw capture encoder=h264_amf target=1280x720@30`，停录→成片约675ms；强聚焦基准 `h264_amf target=1920x1080@60 balanced`，停录→成片约926ms（R14约1178ms）；真实应用录制 **4K60 高质量+较强自动聚焦**：`h264_amf target=3840x2160@60 quality=high`，3.117s 成片输出 `3840×2160@60`，解码帧数 **187 = 3.117×60**（无缺帧），停录→成片 **1688ms**，成片约1.06MB，提取帧画面清晰无可见花屏；FFmpeg CLI 4K60 捕获180帧/3s，CPU x264 veryfast3.25s、AMF3.18s；4K聚焦12s CPU ultrafast约2.86s（AMF较慢，故保留CPU聚焦）。NVENC/QSV 路径已实现探测与参数但本机仅 AMD GPU，未硬件实测。
- **验证**：`typecheck:web` 通过；录屏相关 vitest **61/61**；`cargo check` / `record::tests` **17 passed / 2 ignored**；`settings::tests` **62 passed**；`record-e2e` 默认与 `FOCUS_BENCH`、`settings-e2e` **13/13** 均通过。

### R14 反馈：Alt+Q 默认快捷键、即时预览生成进度与删除、纯文本 FFmpeg、精简录制条、覆盖层开关、四档自动聚焦

- **默认快捷键 Alt+Q**：`DEFAULT_RECORD_SHORTCUT` 改为 `Alt+Q`，schema 升至 **26**；旧设置（version < 26）中仍为旧默认 `Alt+Shift+R` 的录制快捷键迁移为 `Alt+Q`，自定义快捷键保留。前端 `RECORD_FALLBACK`、快捷键提示文案、单测与原生注册测试（VK `0x51`，仅 Alt 无 Shift）同步；探针读取旧 schema fixture 迁移后得到 `Alt+Q`。
- **预览面板删除**：在「打开所在文件夹」前新增「删除」按钮（`record-delete`）。首次点击进入内联二次确认「确认删除」（3.5s 后自动取消），再次点击调用新命令 `record_delete_session`：仅删除后端追踪的最近录制文件（拒绝在录制/处理中删除），清除 `last_session`/`sessions` 并将运行时状态复位 idle，失败恢复状态并内联报错。前端删除前先卸载 `<video>` 等待 80ms 释放 Windows 文件句柄；成功后显示空状态。E2E 真实录制后两次点击删除，确认文件从磁盘移除且预览切为空状态。
- **停止后立即打开预览并显示生成进度**：`stop_and_wait` 在请求停止时立即隐藏状态胶囊/荧光边框、显示并聚焦预览窗口；处理循环设置 `processing` 后预览渲染居中的 spinner、`正在生成视频…`、封装说明、主题色进度条与百分比。`RecordRuntimeState` 新增可选 `progress` 字段（8→32→45→58→68→90→96），前端解析并实时更新；完成后预览自动替换为成片视频，处理失败显示错误面板。E2E 捕获 `PROCESSING_PREVIEW`（text 包含正在生成视频、progress=8%、无旧 video，overlay 均隐藏），默认停录→成片约 654ms，强聚焦基准约 1178ms。
- **FFmpeg 组件纯文本化**：去掉输入框式边框/背景/焦点环，改为 `.rec-ffmpeg-info` 纯文本路径（mono 次级文字）+ 透明无边框的「重新检测」轻量按钮；移除下方整行状态/版本小字及其 i18n 键（每语言 1238），状态仅保留顶部 badge/缺失提示/下载按钮。E2E 计算样式确认 `infoBorder:0px`、无背景无阴影、按钮无边框，版本行与 `record-ffmpeg-status` 均不存在。
- **录制条缩小**：`record-bar` 窗口由 420×76 缩为 **360×56 logical**（物理 540×84，原630×114），内部 glyph 38→30、标题/计时/来源字号及停止/重试按钮同步缩小；仍填满自身窗口、主题背景/圆角/无透明环。探针验证显示器/窗口/框选定位均以新宽度居中：主屏 `1650,36`、窗口 `1563,419`、框选 `570,186`。
- **录制偏好新增两开关**：后端 `RecordSettings` 新字段 `show_recording_frame`、`show_status_capsule`（serde 默认 true，前端 `showRecordingFrame`/`showStatusCapsule`），配置页依次在「显示鼠标光标」后新增 **荧光边框** 与 **录制状态胶囊**（命名选用「录制状态胶囊」）两个 Switch；`show_record_bar` 分别控制边框与状态胶囊显示。探针实测 both-off→frame/bar 均隐藏、frame-only→仅边框、bar-only→仅胶囊，全部通过；单测覆盖持久化 patch。
- **四档自动聚焦（设置页）**：保留 `autoFocus` + `focusStrength` 存储兼容，界面合并为单行 `关闭 | 轻微 | 标准 | 较强` SegmentedControl，位于录制偏好最后一项（在显示鼠标光标、荧光边框、录制状态胶囊之后），无旧 Switch/强度双行；选关闭写 `autoFocus:false`，选强度写 `autoFocus:true, focusStrength`。新增「关闭」文案，移除旧 `strengthLabel` 键。
- **四档自动聚焦（胶囊）**：自动聚焦图标按钮改为下拉触发器（`aria-haspopup="menu"`/`aria-expanded`/`data-focus-mode`），点击展开固定宽 236px 的 `.rst-focus-menu`，选项顺序 **轻微 | 标准 | 较强 | 关闭**，选中带主题色高亮与对勾，选择后自动收起并更新 draft；提交 patch 新增 `focusStrength`。图标主体统一为 Lucide `Focus`，以右下角 1/2/3 根递增强度条表示轻微/标准/较强，关闭态图标降灰并叠加斜杠。单测与 E2E 验证顺序、选中状态、菜单窗口向上展开、三种强度图标/关闭图标、保存值。
- **验证**：`typecheck:web` 通过；录屏相关 vitest **61/61**；`cargo check` / `record::tests` **16 passed / 2 ignored**；`settings::tests` **62 passed**；`record-e2e` 默认与 `FOCUS_BENCH` 通过；`settings-e2e` **13/13**；探针通过快捷键迁移、覆盖层可见性四种组合、三类来源定位及 FFmpeg 自动安装。

### R13 反馈：FFmpeg 路径只读展示与一键自动安装、窗口边框首显修复、录制条按来源定位

- **FFmpeg 配置**：移除手动路径输入框、草稿/保存逻辑和 placeholder 文案；原位置改为只读显示实际使用的 `ffmpeg.exe` 完整路径（后端 `resolve_ffmpeg_program` 将 PATH 中的 `ffmpeg` 解析为真实可执行路径，本机显示 `C:\Users\...\Microsoft\WinGet\Links\ffmpeg.exe`），状态行不再重复显示路径。缺失时按钮名称由「下载 FFmpeg」改为 **「下载」**，不再打开浏览器外链，而是调用新命令 `record_install_ffmpeg`：下载 `ffmpeg-static` b6.0 `ffmpeg-win32-x64.gz`（约 29.6MB，GitHub release），流式写盘后 gzip 解压到 `<dataDir>/tools/ffmpeg/bin/ffmpeg.exe`，用 `probe_ffmpeg` 校验版本并返回；前端将 `record.ffmpegPath` 保存为该路径、flush 队列并刷新状态，完成自动安装与引用。安装中禁用按钮并显示 spinner/「正在安装…」，失败内联显示错误不保存路径。真实探针下载安装耗时 **8.8s**，返回版本 `6.0-essentials_build-www.gyan.dev`，保存后 `record_status` 显示 `ffmpegAvailable:true` 且 `ffmpegPath` 为安装的完整路径。
- **窗口荧光边框首显尺寸**：定位到首次显示静态 `record-frame`/`record-bar` 窗口时，窗口初始化可能覆盖初次 `SetWindowPos`/`set_position`，导致窗口录制时边框停在默认/级联位置与尺寸（探针复现过 `202×150` 等错误值）。现在 `show` 之后立即应用定位，并在后台以 `[20,60,160,320,650,1200,2400,4000]ms` 延迟重施 bounds（`RECORD_FRAME_GENERATION`/`RECORD_BAR_GENERATION` 在隐藏或新会话时取消旧任务），bar 同样在显示后重施位置；`record-frame` 继续精确覆盖 `SourceBounds`、鼠标穿透与 capture-excluded。
- **录制条按来源定位**：新增纯函数 `record_bar_position`，统一按所选源 bounds 顶部中间位置计算（水平居中、顶部 24 logical px × scale），并 clamp 在所在显示器可见范围内：显示器与之前一致；窗口取窗口矩形顶部中间；自由框选取选框顶部中间。真实探针实测：主屏 `0,0,3840,2160` → bar `1605,36`；窗口 `0,0,3840,2088` → bar `1605,36`；窗口 `895,383,1877,1322` → bar `1518,419`；框选 `200,150,1280,720` → bar `525,186`；相应 frame 窗口全部与源矩形逐像素一致。新增 Rust 单测覆盖四类定位/clamp。
- **验证**：`typecheck:web` 通过；录屏相关 vitest **59/59**；`cargo check` / `record::tests` **16 passed / 2 ignored**；`record-e2e` 通过（只读 `CODE` 路径展示、统一主题控件、监视覆盖层/成片不含覆盖层）；三类来源覆盖层定位与真实 FFmpeg 下载安装由 `.tmp-ui/probe-window-overlay.mjs` 探针验证通过；`settings-e2e` **13/13**。

### R12 反馈：快速录屏导航、FFmpeg 缺失下载指引、选框缩放、录制主题条与荧光边框

- **导航改名与 FFmpeg 组件**：设置页侧栏导航与工作区标题中文改为「快速录屏」（英文 Quick recording）；FFmpeg 路径输入与「重新检测」合并为一个 `.rec-ffmpeg-control` 主题边框容器（输入 `border:0`/`outline:none`/`box-shadow:none`），聚焦时仅外层容器显示 `--lx-accent` 边框 + `3px --lx-accent-soft` 光环，按钮\n以 `1px` 分隔线相接；修复此前输入框和聚焦边框叠加/双边框问题。**缺少 FFmpeg** 时配置页除「未检测到 FFmpeg」外，新增安装提示与「下载 FFmpeg」按钮（打开 `https://www.gyan.dev/ffmpeg/builds/`）；启动时后端原本也返回安装/填写路径提示，需用户下载后加入 PATH 或填写 `ffmpeg.exe` 路径（不自动下载安装）。
- **自由框选缩放**：已选矩形新增 8 个可拖动缩放手柄（四角 + 四边，`record-select-handle-{nw,n,ne,e,se,s,sw,w}`），四角/边分别用对应 resize 光标；拖动实时调整大小并保持最小 64×64 物理像素、限制在虚拟桌面内；拖动期间隐藏手柄，松开后浮条继续跟随右下角。E2E 真实鼠标抓住右下角手柄由 220×200 放大到 260×230 CSS px，8 个手柄可见。
- **录制中/停止后胶囊主题化**：`.rec-bar-stage` 去掉透明 padding，`.rec-bar` 填满 record-bar 窗口（420×76 logical，物理 630×114），背景改纯 `--lx-surface`、圆角使用 Taste `--taste-radius`、移除 `box-shadow`/`backdrop-filter`/alpha 背景，内部图标底与按钮圆角同样跟随主题，消除一圈透明边框。
- **荧光边框与顶部状态胶囊**：新增 `record-frame` 透明窗口（独立入口、静态、`alwaysOnTop`、`skipTaskbar`、`focus:false`），后端在倒计时开始前按所选源 `SourceBounds` 精确铺到显示器/窗口/框选区域，并设置 `WDA_EXCLUDEFROMCAPTURE`、`WS_EX_NOACTIVATE` 与鼠标穿透；内容为 2px `--lx-accent` 边框 + 内侧荧光 `box-shadow`，跟随浅/深主题，不参与录制。`show_record_bar` 改为按所选源中心所在显示器定位：水平居中、距顶部 24 logical px；倒计时/录制计时/「正在生成视频…」处理状态均停留顶部中间，处理完成后与边框一起隐藏。E2E 实测：frame 窗口 `0,0,3840,2160` 与选中主屏一致，主题 accent 边框/内发光生效；bar 窗口 `1605,36,630,114` 位于 3840×2160@1.5 主屏顶部正中，DOM 填满 420×76、圆角=主题、背景=`rgb(245,245,245)`、`boxShadow:none`；停止后抓到 `processing` 状态且 bar/frame 仍可见，完成后两者 `isVisible=false`；从成片提取 0.8s 帧确认红框和顶部状态条**未出现在录制视频**中。
- **验证**：`typecheck:web` 通过；录屏相关 vitest **58/58**（新增 FFmpeg 缺失下载外链、8 向手柄缩放）；`cargo check` / `record::tests` **15 passed / 2 ignored**；`record-e2e` 通过（导航「快速录屏」、FFmpeg `focus-within` 单边框/光环、框选缩放手柄、覆盖层几何/主题/处理状态/隐藏、成片不含覆盖层）；`settings-e2e` **13/13**。

### R11 反馈：胶囊动画打磨、框选移动/图标浮条、胶囊自动聚焦开关

- **更平滑的胶囊动画**：缓动改为 220ms ease-out quartic（`1-(1-t)^4`），动画线程通过 `Win32_Media::timeBeginPeriod(1)` 获得 1ms 级定时器并以约 6ms 节拍插值；`.rst-stack` 居中对齐，窗口宽度从左/右对称展开时菜单不会偏向一侧。后端新增 `START_PANEL_ANIMATION_TARGET`：完全相同的目标矩形直接跳过，不再重启进行中的动画导致顿挫；折叠宽度因新增自动聚焦按钮增至约 510 logical px，画质菜单同步加宽到 520 保持大于胶囊。
- **自由框选交互**：点击来源面板的「自由框选」页签即自动调用 `record_begin_region_select` 进入桌面框选，无需再点「选择区域」；已选矩形内部按住可整体拖拽移动（保持宽高并限制在虚拟桌面内）；操作按钮改为仅图标（取消 X / 确认 Check，保留 aria-label/title，无可见文字），鼠标松开后浮动技能条显示在选框右下角（右对齐、下方 8px，底部放不下自动翻到上方），并随选框移动跟随；修复 Framer Motion transform 覆盖 CSS `translateX(-100%)` 导致浮条跑到右侧的问题，改为纯 CSS opacity 入场。
- **胶囊自动聚焦开关**：麦克风/音量后新增 Lucide `Focus` 图标按钮 `record-start-autofocus`，无文字，`aria-pressed` 默认 true（读取 `record.autoFocus`），点击本地切换，提交时随 `update_settings` patch 写入 `record.autoFocus`；`RecordPanel` 中的既有开关与设置值保持同步，i18n 新增 `record.start.autofocus.label`（中文「跟随鼠标自动聚焦」/英文 Auto-focus on cursor），每语言 1225 键。
- **验证**：`typecheck:web` 通过；录屏相关 vitest **57/57**（新增选中框拖动/浮条右下角跟随、图标化可访问名、胶囊自动聚焦默认开启/保存、点击自由框选自动进入）；`cargo check` / `record::tests` **15 passed / 2 ignored**；`record-e2e` 默认与 `FOCUS_BENCH` 均通过：胶囊宽 510、来源 620、画质 520，展开动画中间帧 `160→225→262→282→292→296` physical 且中心/底边稳定；框选点击页签即开，自由拖动后松开显示 2 个无文字图标按钮且右缘贴合选框、向下 8px，选区内拖动 (240,220)→(280,250) 浮条跟随右下角；自动聚焦按钮默认 `aria-pressed=true` 且无文字、录制 `autoFocused=true`；`settings-e2e` **13/13**。

### R10 反馈：胶囊宽度与过渡动画、移除全屏按钮、加速生成、自由框选重做

- **胶囊按内容自适应宽度 + 平滑动画**：前端测量 `.rst-capsule-inner` 自然宽度与菜单宽度并通过 `ResizeObserver` 上报；`record_start_set_height` 新增可选 `width`（逻辑 240..660），胶囊折叠时按内容贴合（本机实测宽 **472** 逻辑 px，原先固定 660 有大量空白），来源下拉 **620**、画质下拉 **480**；后端以另一条线程按 ease-out cubic 在 **180ms** 内插值 `x/y/width/height`，每帧单次 `SetWindowPos`、保持水平中心与底边锚点（拖动后仍保持），新目标会递增 generation 取消旧动画，因此展开/收起与切换显示器/窗口/自由框选时窗口平滑无跳动；折叠宽度写入 `RuntimeSlot.start_panel_width`，下次打开直接以贴合宽度出现。
- **移除预览全屏/最大化按钮**：删除 `RecordPreviewWindow` 的 `Maximize2` 按钮与 `record-preview-maximize`（及 `record.preview.maximize` 中英文案键，i18n 每语言 1224）；保留最小化、关闭、标题栏拖动与双击最大化。
- **加速生成视频**：自动聚焦改用 `crop`（逐帧 `t` 表达式平移）+`scale` 双三次重采样替代慢速 `zoompan`；聚焦编码改 `libx264 -preset ultrafast` 并按录制画质设置 CRF/码率上限（high 21/12M/24M，balanced 23/8M/16M，compact 25/6M/12M）；原生尺寸录制跳过恒等 `scale` 滤镜。30 秒 1080p60 合成素材聚焦基准 **4.52s → 1.99s（约 2.3×）**；真实 3.1s 1080p60 强自动聚焦停录→成片由 **1325ms → 1057ms**（短片段固定开销占比高），高运动素材输出体积受码率上限约束，真实桌面片段约 218KB。
- **自由框选重做**：`record_begin_region_select` 改为覆盖整个虚拟桌面（所有显示器并集，不透明遮罩外无十字线）；新增 `record_region_hover_at(x,y)`（排除 `capture-*`/`record-*` 自身窗口）返回物理坐标的顶层可吸附窗口；前端悬停高亮窗口+物理尺寸标签，单击直接吸附选中整个窗口，拖动仍可自由框选（跨显示器亦可），拖动时只绘制选区框，移除 `.rsel-cross-v/.rsel-cross-h` 十字辅助线；提示文案更新为「点击窗口吸附 · 拖动自由框选 · Enter 确认 · Esc 取消」。
- **验证**：`typecheck:web` 通过；录屏相关 vitest **55/55**（新增悬停/点击吸附、无十字线、预览无最大化按钮、错误横幅隐藏）；`cargo check` / `record::tests` **15 passed / 2 ignored**；`record-e2e` 通过：胶囊 472px、来源 620px、画质 480px，动画中间帧高度 133→191→235→264→283→292→296 physical 且中心/底边保持；框选 overlay 覆盖 3840×2160（2560×1440 CSS @1.5）、悬停高亮真实窗口 **1474×1217** 并点击吸附、拖动 0 条十字线；预览无最大化按钮、大播放按钮真实点击成功、最小化成功；聚焦基准 30s 4.52→1.99s、真实停录→完成 1325→1057ms；`settings-e2e` **13/13**。

### R9 反馈：录屏预览与悬浮胶囊交互修复

- **修复预览大播放按钮点击不播放**：Taste 全局 `button:active` 的 `scale(0.975)` 会覆盖按钮自身的 `transform: translate(-50%,-50%)`，按下时按钮向右下位移，`mouseup` 落到视频上导致不触发 `click`。改为 `inset:0; margin:auto` 居中并移除 hover 缩放/transform 过渡，按下缩放不再移动命中区域；保留底部播放按钮，真实鼠标点击大按钮已验证成功播放。
- **移除透明边框/阴影并支持拖动**：`record-start` 窗口 CSS 去掉外圈 padding 与浮层阴影，胶囊 `660×72` 铺满整个窗口，新增 `GripVertical` 拖动柄（`record-start-drag`），胶囊空白/拖动柄均可拖拽；Tauri capabilities 增加 `allow-start-dragging`、`allow-minimize`、`allow-toggle-maximize` 与读取窗口几何/状态的权限，`record-preview` 关闭系统阴影（`shadow:false`）且标题栏真实拖动成功、最大化/还原/最小化按钮实际生效。
- **移除预览系统声音警告横幅**：预览不再渲染 `session.error`；录制结果仍保留该字段用于状态/日志，预览只显示操作失败（如打开文件夹）错误。
- **友好显示器名称**：`enumerate_monitors` 优先使用 EDID 友好名（实测 `P275MV PLUS`），忽略 `Unknown/Generic PnP Monitor` 并回退把 `\\.\DISPLAY2` 清洗为 `显示器 2`；胶囊、录制 `sourceLabel` 与预览元信息不再显示设备路径。
- **胶囊下拉去透明空隙与闪烁**：窗口按实际渲染的菜单+胶囊内容高度自适应（实测 source 198 / quality 268 逻辑 px，而非固定 500/460），菜单与胶囊零间隙合并、同表面/无阴影，宽度铺满 660；Rust 以单次 `SetWindowPos` 原子移动+缩放替代分步 `set_size`/`set_position`，并让 `record_start_set_height` 保留当前（可能已拖动）的底部锚点，打开/关闭下拉不再跳回主屏底部或闪现空白。
- **验证**：`npm run typecheck:web` 通过；录屏相关定向 vitest **53/53**；`cargo check` 通过，`cargo test record::tests` **15 passed / 2 ignored**；`record-e2e` 通过：Windows 级真实鼠标拖动胶囊（(1425,1986)→(1260,1866)）与预览标题栏（(1035,444)→(1125,512)）、拖动后打开 source 高度 108→296 physical 保持底边 1974、关闭回 108；真实鼠标点击大播放按钮后 `paused=false`、进度前进；预览最大化/还原/最小化状态依次验证；胶囊与预览浅/深色主题、无阴影/警告横幅/剪辑控件所有断言通过；`settings-e2e` **13/13**（需停止旧 release 实例避免热键占用）。截图见 `.tmp-ui/r9-record-*.png`。

### R8 反馈：悬浮胶囊跟随主题、无边框预览重设计、移除剪辑

- **悬浮胶囊与下拉面板跟随主题形态**：`record.css` 移除胶囊、触发按钮、麦克风/音量开关、开始按钮、错误提示、popover、搜索框、选项卡片与标签上固定写死的 `999px` / `50%` / 加大的圆角，统一交由 Taste 全局 `--taste-radius` 控制；主题切换时圆角、背景、字体与强调色同步变化。胶囊/菜单改用不透明的 `--lx-surface` + 主题浮层阴影，去掉彩色发光与多余半透明层；展开中的 trigger 使用 `accent-soft` / `accent`，浏览器说明收敛为安静的一行辅助文字。
- **录制预览重设计为纯播放面板（无边框）**：`tauri.conf.json` 的 `record-preview` 改为 `decorations:false`（保留 resize 与系统阴影）；`RecordPreviewWindow.tsx` 重写为自定义无边框窗口：标题栏可拖动、双击最大化，右上角最小化/还原或最大化/关闭图标；正文只保留大幅视频舞台、播放/暂停、时间、可拖动进度条、键盘空格/方向键控制、单行元信息与「打开所在文件夹」。浅色/暗色与任意 Taste 风格直接通过 `--lx-*` / `--taste-*` 重绘，布局更安静、层级更少。
- **彻底移除剪辑能力**：删除预览窗的「简单剪辑」、双把手裁剪/秒数输入、静音导出、导出结果与相关错误/echo 逻辑；同时移除前端 `RecordApi.edit`、`RecordEditInput/Result`、剪辑格式化/解析辅助函数、`EDITED_SESSION` 测试夹具及 25 个中英文剪辑文案键（i18n 每语言 1224 键）；删除 Rust `record_edit` 命令注册、`edit_recording` / `edit_recording_blocking` 与仅用于剪辑结果音频分类的 `edited_audio_mode`。后端不再暴露剪辑命令，预览只读原录制文件。
- **验证**：`npm run typecheck:web` 通过；录屏相关定向 vitest（RecordPanel / RecordBar / RecordPreview / RecordSelect / RecordStart / i18n）**51/51**；`cargo check` 通过，`cargo test record::tests` **14 passed / 2 ignored**；`tests/r2/record-e2e.mjs` 通过：真实录制 1280×720 H.264 + AAC 后预览 `readyState=4`、可播放、`isDecorated=false`、无 export/trim/mute/剪辑文案；浅色 `tasteRadius=2px` 下胶囊/触发器/麦克风/开始按钮与预览舞台/按钮圆角均为 `2px`，切换到 `black-crimson` 深色主题后胶囊背景 `rgb(245,245,245)→rgb(15,15,15)`、预览背景 `rgb(253,253,253)→rgb(10,10,10)`；`settings-e2e` **13/13**。截图见 `.tmp-ui/r8-record-*.png`。

### R5 录屏功能与配置界面

- **设置页「录屏」**：入口移至「快捷助手」分组（快速聊天之后），现代单列卡片精简为：录制偏好（跟随鼠标自动聚焦与强度、显示光标）、保存与编码（输出目录选择/打开、FFmpeg 检测/路径覆盖）、快捷键录制（默认 `Alt+Shift+R`；`HotkeyRecorder` 新增 record 目标，HotkeyPanel 与录屏面板互斥，支持恢复默认与 domId 无冲突）；开始录制先打开独立开始面板。
- **独立开始面板 `record-start`**：设置页「开始录制」与全局热键空闲时先打开开始面板（`record_open_start`，取消 `record_start_close`）；面板承载录制来源（显示器 / 窗口与浏览器标签页 / 自由框选 + 窗口搜索 + 区域框选）、分辨率（原始/1080p/720p/480p）、帧率（24/30/60）、画质（高清/均衡/小体积 → CRF 18/22/26）、倒计时（关闭/3 秒/5 秒）、声音模式（系统声音 loopback / 麦克风 / 静音 + 麦克风设备选择），提交时保存设置后再 `record_start`，成功后自动隐藏。
- **录制后端**：新增 `src-tauri/src/record.rs` 服务与独立 Win32 热键线程；FFmpeg 外部进程（自动检测 PATH / `LEXORA_FFMPEG` / `record.ffmpegPath`）以 gdigrab 采集显示器、窗口/浏览器窗口物理矩形或区域，libx264 H.264 + MP4 faststart，分辨率缩放/帧率/CRF；新增 `record_audio.rs`（cpal WASAPI 默认输出 loopback 或麦克风 → 48kHz/16-bit/stereo WAV），停止时 FFmpeg 混流 AAC 160k；无音频/失败降级保留视频。录制与截图/长图互斥（selection `record_active` 门控），Job Object 绑定 FFmpeg 子进程，退出/重置清理临时目录与孤儿进程。
- **鼠标跟踪与自动聚焦**：录制时采集全局鼠标坐标与点击（30–60Hz），按采集源归一化并平滑；停止后用 FFmpeg `zoompan` 按鼠标轨迹平移的自动聚焦成片（subtle/standard/strong ≈ 1.18/1.32/1.48 缩放），超长录制自适应压缩表达式；失败保留未聚焦成片并记录 warning；支持显示/不显示鼠标光标与静音。
- **区域框选与控制条**：`record-select` 透明覆盖层定位到鼠标所在显示器，四块遮罩 + 主题色选区框、物理尺寸提示、确认/取消/Esc/Enter，返回全局物理坐标并保存 `sourceKind:"region"`（结果同时通知设置页与开始面板）；`record-bar` 主题化透明置顶控制条（排除出采集、不抢焦点）显示倒计时圆环、录制脉冲、本地平滑计时、来源与停止/取消。
- **主题化视觉重做**：录屏配置页、开始面板、控制条、预览编辑与框选层全部改用 `--lx-*` / `--taste-*` token 与现有设置页/Taste 规范，默认浅色主题、暗色自动跟随；移除硬编码深色影棚/永久黑色玻璃、装饰性「Lexora Studio」、大量小字说明与重复提示。
- **录制后预览与简单编辑**：`record-preview` 与主题一致的简洁工作台，经 Tauri asset protocol 播放本地 MP4（CSP 放行 `asset: http://asset.localhost`）；标题/单行元信息、播放/暂停/进度、双把手裁剪区间（秒级输入 + 最小时长/顺序修正）、静音导出、重新编码导出到同目录新文件（不覆盖原片）、导出结果与打开文件夹。
- **设置 schema 24**：新增 `RecordSettings`（record.hotkey/sourceKind/sourceId/sourceLabel/fps/resolution/quality/audioMode/microphoneId/showCursor/autoFocus/focusStrength/countdownSecs/outputDir/ffmpegPath）及 normalize/迁移；新增 15 个 IPC 命令与 `record-state`/`record-session-ready`/`record-region-selected` 事件（见 docs/contracts.md）；旧配置自动迁移保留自定义技能。`README`/`docs` 同步。
- **验证记录**：Rust `cargo check`、settings 62、record 10（+2 ignored）、record_audio 5（+1 ignored）、selection 16；真实 gdigrab 短录 MP4（H.264）+ AAC、zoompan 自动聚焦、trim+mute 编辑、cpal/WASAPI loopback 真录、窗口来源 + 默认麦克风真录（H.264 + AAC）均跑通。前端 typecheck 通过；定向 vitest 50/50（RecordPanel/Bar/Preview/Select/i18n/useSettingsForm），录屏+设置完整套件 126/126。真实 GUI CDP 联调（`.tmp-ui` 临时脚本，并收录 `tests/r2/record-e2e.mjs`）：设置页 → 开始录制 → 控制条 → 停止 → 预览播放（asset protocol）→ 裁剪 0.4–1.6s 静音导出 → ffprobe 验证 H.264 且无音频；区域框选 780×630 + 自动聚焦录制 → 480p H.264 输出成功；窗口来源（DeepSeek Harness 窗口）+ 默认麦克风「HECATE G1500 BAR」2.6s 录制 → 882×480 H.264 + AAC 输出成功。`settings-e2e` 导航断言已同步（12/13；快捷键 E 因本机 `Win+Shift+X` 被外部程序占用而失败，与本功能无关）。
- **已知限制**：窗口来源按窗口当前物理矩形捕获桌面区域，窗口被遮挡时录到遮挡后的内容，录制中移动/缩放不跟随；浏览器标签页以浏览器顶层窗口当前可见标签页表示（无法直接枚举单 tab）；系统声音仅默认输出设备 loopback；FFmpeg 需用户环境可用（不内置 GPL 二进制）；preview 的 trim 重编码为精确逐帧，长视频导出较慢。

### R5 反馈：悬浮胶囊开始面板、双路音频与精简配置页

- **配置页移除快捷键提示**：RecordPanel 删除 Hero 快捷键 chip 与底部「全局快捷键」卡片/HotkeyRecorder；录屏快捷键只在「快捷键」设置页维护（默认 Alt+Shift+R）。设置页保留 Hero 开始按钮、录制偏好、保存与编码。
- **悬浮胶囊开始面板**：`record-start` 改为 660×72 无边框透明置顶窗口（关闭任务栏/阴影），由后端定位到**主显示器底部居中**（底边距 44 逻辑 px）；打开 source/quality dropdown 时调用 `record_start_set_height({height})` 将窗口高度动态展开到 500/460（底边固定居中），收起回到 72；热键空闲时若胶囊可见则隐藏。胶囊从左到右：极简关闭图标、来源 dropdown（显示器/窗口与浏览器标签页/自由框选，含搜索、区域框选）、画质 dropdown（分辨率/帧率/画质/倒计时）、麦克风图标、音量图标、仅图标的开始录制按钮。全部跟随 Taste 主题 token、透明圆角胶囊、紧凑 popover。
- **麦克风/音量独立开关与双路混音（schema 25）**：`RecordSettings` 新增 `microphoneEnabled` / `systemAudioEnabled`（默认均 true）；胶囊麦克风/音量图标默认亮（Mic / Volume2），点击切换禁用态（MicOff / VolumeX 置灰）并可恢复，提交时随 patch 保存。后端按两个布尔值独立启动 WASAPI 系统 loopback 与麦克风 cpal 采集（两个 WAV），两路有效时 FFmpeg adelay+amix normalize=1 混为 48k stereo PCM WAV 再与视频混流 AAC 160k；单路失败保留另一路并 warning，都禁用纯视频；`RecordSession.audioMode` 记录 both/system/microphone/mute。保留 audioMode 字段兼容旧配置；SETTINGS_VERSION 25。
- **验证**：Rust `cargo check`，settings 62、record 15（+2 ignored）、record_audio 5（+1 ignored）通过；后端真实 smoke 覆盖双路混音/延迟/单路降级/编辑继承/主屏底居坐标与 DPI/高度命令/胶囊热键 toggle。前端 typecheck 通过，录屏+i18n 49/49，完整相关套件 137/137；i18n 1246/1246。真实 CDP record-e2e：配置页无快捷键提示 → 开始按钮打开 660×72 胶囊 → source dropdown 展开 500 → quality dropdown 展开 460/选项 → 麦克风/音量默认亮、点击变禁用再恢复 → 图标提交开始 → 控制条 → 预览 → 裁剪静音导出；区域 smoke：胶囊 source dropdown 框选 780×630 → 自动聚焦输出 594×480 H.264+AAC。`settings-e2e` **13/13** 通过。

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
