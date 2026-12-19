# R2 P0 Foundation Implementation Plan

> 对应规格：[R2 设计规格](../specs/2026-12-19-r2-react-redesign-design.md)。按任务勾选执行；每个任务完成后运行其验证命令。

**Goal:** 在不改动、不删除旧 `web/` 的前提下，搭好 React + Rare UI + shadcn/ui 新前端骨架、按迁移清单拼装的构建链、以及能启动真实 Tauri 应用的回归底座，并证明空清单时旧应用完整可用。

**Architecture:** 新前端位于 `frontend/`，Vite 多页构建。`scripts/r2-manifest.json` 记录已过门禁的入口名；`scripts/assemble-frontend.mjs` 把 `web/` 复制到 `frontend/dist`，再用 Vite 产物覆盖清单内入口的 HTML 与带哈希资源。P0 清单为空，因此产物必须与原 `web/` 等价。`tauri.conf.json` 指向拼装产物并在构建前运行拼装脚本。

**Tech Stack:** Node 26 / npm、React 18.3、TypeScript 5.9、Vite 8、Tailwind CSS 3.4、PostCSS、`@rare-ui/core@0.1.1`、shadcn/ui 源码组件、`lucide-react`、Vitest 5 + Testing Library + jsdom、Tauri v2 现有 debug 构建、现有 CDP/Win32 测试辅助脚本。

**Global Constraints:**

- 不修改、不删除受版本控制的 `web/`；不改变 Rust 业务逻辑、IPC、settings schema、CSP 与 `withGlobalTauri`。
- 生产构建不得依赖远程资源、CDN 或在线字体。
- `package.json` 不设置 `"type": "module"`，避免破坏现有 CommonJS 的 `.js` 测试/脚本；新脚本用 `.mjs`，配置文件用 `.ts` / `.cjs`。
- 只跑与 P0 相关的测试，不自动运行全量测试；CI 仍可在后续收尾统一调整。
- 不清理 `src-tauri/target` 等编译缓存；可清理被忽略的旧 `frontend/` 与根 `node_modules/` 后重新安装。

---

### Task 1: 清理旧构建残留并建立依赖与脚本

**Files:**
- Modify: `package.json`
- Generated: `package-lock.json`, `node_modules/`
- Delete (ignored only): `frontend/`, existing `node_modules/`

**Steps:**

- [x] 确认 `frontend/`、`node_modules/` 均为被忽略目录且 `web/` 受跟踪；删除前打印解析后的绝对路径。
- [x] 删除旧 `frontend/` 与旧 `node_modules/`，不碰 `web/`、`src-tauri/`、`dist/`。
- [x] 在 `package.json` 增加脚本：`dev:web`、`build:web`、`typecheck:web`、`test:web`。
- [x] 增加依赖：React 18.3.1、React DOM 18.3.1、`@rare-ui/core@0.1.1`、`lucide-react`、shadcn 基础依赖 `class-variance-authority`、`clsx`、`tailwind-merge`、`tailwindcss-animate`、`@radix-ui/react-slot`；开发依赖：Vite 8.3.8、`@vitejs/plugin-react`、TypeScript 5.9.3、Tailwind 3.4.19、PostCSS、Autoprefixer、Vitest 5.1.0、jsdom、Testing Library、类型包。版本以旧安装中可用的确切版本为准并在 lockfile 锁定。
- [x] 运行 `npm install`；验证 `npm ls react @rare-ui/core vite tailwindcss --depth=0`。

**Verify:** `npm ls --depth=0` 无 missing/invalid；`git status` 中没有 `web/` 变更。

### Task 2: 拼装构建与 Tauri 接入

**Files:**
- Create: `scripts/r2-manifest.json`（P0 内容为 `[]`）
- Create: `scripts/assemble-frontend.mjs`
- Modify: `src-tauri/tauri.conf.json`
- Modify: `.gitignore`

**Interfaces:**

`npm run build:web` 读取 `scripts/r2-manifest.json` 的入口名（不含 `.html`），调用 Vite 构建到 `frontend/.vite-out`，把 `web/` 复制到 `frontend/dist`，然后把清单内入口的 `.html` 与 `.vite-out/assets/` 覆盖/合并进 `frontend/dist`。清单为空时也运行 Vite（构建 smoke 入口用于验证骨架），但绝不覆盖任何旧文件。

**Steps:**

- [x] 新增空数组清单。入口名限定为：`index`、`picker`、`quicktranslate`、`capture`、`longshot`、`longshot-bar`、`pin`；脚本遇到未知入口或缺失 HTML 必须非零退出。
- [x] 编写拼装脚本：清空并重建 `frontend/dist`；复制 `web/` 全部文件；若清单非空，合并 Vite `assets/` 并覆盖对应 HTML；永远不写 `web/`。
- [x] `.gitignore` 增加 `frontend/dist/`、`frontend/.vite-out/`（如仍被现有 `dist/` 覆盖则可省略重复项）。
- [x] `tauri.conf.json` 的 `build.frontendDist` 改为 `../frontend/dist`，`beforeBuildCommand` 为 `npm run build:web`，`beforeDevCommand` 为 `npm run build:web`。
- [x] 在 `frontend/` 尚不存在时不能单独跑通 Task 2 的 Vite 部分，此任务与 Task 3 一起验证。

**Verify:** `node --check scripts/assemble-frontend.mjs`；空清单构建后 `frontend/dist/index.html` 与 `web/index.html` 内容一致，全部旧文件存在。

### Task 3: 新前端骨架、token 与 Rare/shadcn 冒烟页

**Files:**
- Create: `frontend/tsconfig.json`、`frontend/vite.config.ts`、`frontend/vitest.config.ts`、`frontend/tailwind.config.cjs`、`frontend/postcss.config.cjs`
- Create: `frontend/smoke.html`、`frontend/src/entries/smoke.tsx`、`frontend/src/styles/tokens.css`、`frontend/src/styles/globals.css`
- Create: `frontend/src/components/ui/button.tsx`、`frontend/src/lib/utils.ts`
- Create: `frontend/src/components/lab/DesignLab.tsx`
- Create: `frontend/src/env.d.ts`

**Design decisions:**

- Tailwind `content` 扫描 `frontend/*.html` 与 `frontend/src/**/*.{ts,tsx}`；`corePlugins.preflight: false`，基础重置由 Rare 的 `styles.layer.css` 承担，再补充 Lexora 自己的透明窗 base 规则。
- 视觉 token 以 Rare UI 的 CSS 变量为底层，Lexora 语义变量 `--lx-*` 与 shadcn 使用的 `--background` / `--foreground` / `--primary` 等统一从它派生，写在 `tokens.css`。P0 先完成暖纸/深墨/单一强调色的浅深色映射与最小验证，窗口细化在 P1 起逐窗进行。
- 入口 TSX 的 CSS 导入顺序固定：`@rare-ui/core/styles.layer.css` → `./styles/globals.css`。
- shadcn `Button` 源码组件以 `cn()` 合并类名，使用 Lexora token 类；smoke 页同时渲染 Rare `Button`/`Badge`/`Tabs`（至少三种 Rare 组件真实使用）与 shadcn Button、Input/Textarea 等，证明两套都可用。
- `smoke` 入口只用于骨架验证与样式实验，不写入迁移清单，不进入拼装产物。

**Steps:**

- [x] 编写配置文件；Vite `root` 为 `frontend/`，构建输入固定包含 `smoke` 加清单内已存在的入口，`outDir: .vite-out`、`emptyOutDir: true`，`base` 使用默认 `/`，目标 Chromium 110。
- [x] 编写 token 与基础样式，确认 `html/body/#root` 高度与透明窗 base 辅助类就位。
- [x] 实现 shadcn `Button` 与 `cn`，实现 smoke 页展示 Typography、Rare 组件、shadcn 组件在浅色与深色下的状态。
- [x] 运行 `npm run typecheck:web` 与 `npm run build:web`，确认 `.vite-out/smoke.html` 与 assets 生成，`frontend/dist` 仍是完整旧站点且没有任何 smoke 文件。

**Verify:** `npm run typecheck:web` 通过；`npm run build:web` 退出码 0；`git status` 显示 `web/` 无修改。

### Task 4: 新前端测试底座

**Files:**
- Create: `frontend/src/test/setup.ts`
- Create: `frontend/src/components/lab/DesignLab.test.tsx`

**Steps:**

- [x] Vitest 配置：`environment: "jsdom"`、`setupFiles` 指向 `setup.ts`、`include: ["src/**/*.test.{ts,tsx}"]`、`css: true`、`globals: true`。`setup.ts` 引入 `@testing-library/jest-dom/vitest`。
- [x] 测试渲染 `DesignLab`：Rare Button/Badge/Tabs 与 shadcn Button 均可按 role/name 获取；点击 Tabs 后内容切换；`className` 合并保留基础类且去掉冲突类。
- [x] 运行 `npm run test:web`，保持测试只覆盖 P0 冒烟范围。

**Verify:** `npm run test:web` 通过；不运行全量旧 `.test.cjs`。

### Task 5: 真实应用 P0 冒烟

**Files:**
- Create: `tests/r2/p0-smoke.mjs`
- Optional helper: `tests/r2/lib/cdp.mjs`（若现有 `tests/cdp-eval.mjs` 足够则直接复用，不新增抽象）

**Steps:**

- [x] 读取 `tests/e2e-cdp.mjs` / `tests/cdp-eval.mjs` 的启动与 CDP 写法；新脚本使用独立临时数据目录（`LEXORA_DATA_DIR`）、隔离 CDP 端口（如 9340）与 mock OpenAI 服务，不触碰真实用户数据。
- [x] 脚本启动 `src-tauri/target/debug/lexora.exe`，带 `--show` 便于验证设置页；轮询 `/json/list`，断言 `tauri.localhost` 下 `index.html`、`picker.html`、`picker.html?surface=toolbar`、`quicktranslate.html` 目标存在。
- [x] 用 `Runtime.evaluate` 检查设置页实际 DOM 已渲染（旧版标题/关键节点存在），工具栏与快捷翻译页面有内容且无未捕获加载错误；最后只结束本次启动的进程并清理临时数据。
- [x] 运行 `npm run build:debug`（Tauri 构建会触发拼装脚本）。若构建环境缺少依赖先修复构建，不改 Rust 业务。
- [x] 运行 `node tests/r2/p0-smoke.mjs`。

**Verify:** debug 构建成功；`p0-smoke.mjs` 全部断言通过。若无法真实启动，记录具体错误并停在 P0，不进入 P1。

### Task 6: 文档与状态收尾

**Files:**
- Modify: `ROADMAP.md`（R2 状态改为进行中，链接规格与计划）
- Update checkboxes in this plan as tasks complete
- Timeline: `r2-design` 完成，`r2-foundation` 完成后置 done 并开始 `r2-quicktranslate`

**Steps:**

- [x] 勾选本计划实际完成的步骤；未通过项不得勾选。
- [x] 提交 P0 代码与文档到 `feature/r2-react-redesign-v2` 并推送。
- [x] 在开始 P1 前先写 quicktranslate 行为清单与窗口计划。

**Verify:** 提交后 `git status` 干净；`scripts/r2-manifest.json` 仍为 `[]`（P0 不切换任何窗口）。

## P0 完成记录（2026-12-19）

- 配置文件因根 package 不设 `"type": "module"` 改为 `frontend/vite.config.mts` 与 `frontend/vitest.config.mts`；PostCSS/Tailwind 保持 `.cjs`。
- P0 清单为空时 Vite 仅构建 smoke 入口用于验证骨架，拼装脚本不把 smoke 产物复制进 `frontend/dist`；已有迁移入口后生产构建只包含清单入口与 smoke 之外的实际入口（`vite serve` 始终可预览 smoke）。
- 本机实测安装版本：React 18.3.1、Vite 8.4.4、Vitest 5.1.2、Tailwind 3.4.19、`@rare-ui/core` 0.1.1。smoke 产物（含全部展示组件）约 793.5 KB JS / 139.7 KB CSS（未压缩），仅作为后续按窗口观察包体的起点；真实窗口只导入所需组件并重新计量。
- `npm run typecheck:web`、`npm run test:web`（3/3）、`npm run build:web` 通过；空清单拼装产物与 `web/` 的 41 个文件 SHA-256 全部一致，且不含 smoke 文件。
- `npm run build:debug` 成功构建，但本机常驻另一个同名 identifier 的 Lexora 实例，直接启动会转发给它并退出。真实回归改用 `npm run build:e2e`（`scripts/r2-e2e-identifier.json` 临时 identifier，不进入发布配置），再运行 `node tests/r2/p0-smoke.mjs`：15/15 通过，覆盖四个初始窗口目标、真实 DOM、真实 Tauri IPC、mock OpenAI 联通与无加载错误。
- `tests/r2/lib/cdp.mjs` 提供后续窗口脚本可复用的 CDP 客户端；`tests/r2/p0-smoke.mjs` 仅使用隔离临时数据目录与端口，只清理自己启动的进程与临时目录。
