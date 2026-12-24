# 贡献指南

感谢参与 Lexora！本项目是 Tauri v2 + Rust + 原生前端的小工具，代码保持简洁、可读、可直接构建。

## 开发环境

见 [docs/building.md](docs/building.md)。提交前请确保：

```powershell
npm install
cd src-tauri
cargo test
cargo check
npx tauri build --debug --no-bundle
```

## 代码规范

- Rust：`cargo fmt` 格式化；模块职责见 [docs/architecture.md](docs/architecture.md) 与 [docs/contracts.md](docs/contracts.md)。
- 前端：原生 HTML/CSS/JS，不引入框架或打包器；使用 `web/shared/tauri-api.js` 访问后端。
- 用户可见文案用中文（设置/错误提示），代码注释用英文。
- 新增依赖需在 PR 中说明理由，保持体积与安全可控。
- 不提交模型、引擎二进制、`data/`、`target/`。

## 提交信息

沿用 Conventional Commits：

```
feat(picker): support custom target languages
fix(engine): handle SSE chunks split inside UTF-8 sequences
docs: update portable build guide
```

## 文档规范

`README.md` / `README.en.md` / `CHANGELOG.md` 以及每次版本说明必须遵循 [文档书写规范](docs/writing-style.md)：

- README 只保留用户视角的产品定位、重点功能、截图、快速上手、隐私、构建、贡献、致谢与官方链接；不把版本长文、内部实现、schema 版本号或测试数量放进 README。
- CHANGELOG **中文在上、English below**；每个版本只写 3–6 条用户能感知的重点，用结果描述，不写内部轮次、文件/函数/CSS 细节。
- 中英文文档同步更新；发布前用 `scripts/release-notes.ps1` 校验版本小节可被读取。

## 提 Issue

请附上：

- Windows 版本、显示缩放比例、应用版本（设置 → 关于）
- 复现步骤
- 相关日志：`data/logs/main.log`、`data/logs/llama.log`（注意先删除 API Key）
- 涉及取词时，说明目标应用名称与版本

## 提 PR

1. Fork 仓库并从 `main` 切分支。
2. 保持改动聚焦，一个 PR 解决一个问题。
3. 更新相关文档（README / docs）。
4. 通过 CI（`.github/workflows/ci.yml`）。

## 许可

提交的代码默认以 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) 许可发布（SPDX：`LicenseRef-MITNC-1.0`；source-available，非 OSI 开源）。
