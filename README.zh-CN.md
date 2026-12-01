<!-- section:hero -->
<p align="center">
  <img src="./assets/logo.svg" alt="AGY Pulse Logo" width="64" height="64" />
</p>

<h1 align="center">AGY Pulse</h1>

<p align="center">
  <strong>面向 Google Antigravity 的非官方、严格只读、纯本地用量 / 速度 / 上下文与额度监控面板。</strong>
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  <a href="./ARCHITECTURE.md">架构设计</a> ·
  <a href="./SECURITY.md">安全边界</a> ·
  <a href="./docs/api.md">本地 API</a> ·
  <a href="./docs/local-overlay.md">本地配置覆盖</a> ·
  <a href="./UPSTREAM_DIFF.md">上游差异清单</a>
</p>

> **声明**：AGY Pulse 是基于 **GPL-3.0** 协议开源的独立非官方项目，与 Google LLC 或 Google Antigravity 无任何隶属或官方背书关系。本项目派生自 [`yuhuan-dev/antigravity-usage-monitor`](https://github.com/yuhuan-dev/antigravity-usage-monitor) `v1.5.5`（`710b09275f26a0028addcdf9b04194035e01eea2`），完整版权与修改说明见 [`NOTICE`](./NOTICE)。

---

<!-- section:highlights -->
## 为什么选择 AGY Pulse？

AGY Pulse **100% 保留上游核心只读遥测引擎**（Language Server RPC、SQLite/transcript 三级离线回退、10 分类上下文分析、4 大配额池 + Ultra `5x`/`20x` 徽标 + 租约预占估算、LOESS 趋势拟合、`>90d` 日历热力图、`.xlsx` 导出、零外部 npm 依赖），同时坚守只读与隐私安全红线：

- **零流量拦截**：永久移除 CloudCode Proxy（`SetCloudCodeURL` 彻底删除）。
- **零凭证 / OAuth 触碰**：移除 OAuth 登录、凭证保险箱与一键切号。
- **零宿主注入**：不开启 `--remote-debugging-port`、不修改 `app.asar`、不改写桌面快捷方式。
- **零外联网络请求**：移除在线自更新与远端价格表拉取（固定使用内置 `pricing-catalog.json`，由 `audit:oss` Gate 8 自动证明）。
- **零 CLI 配置改写**：绝不自动写入 `~/.gemini/antigravity-cli/settings.json`，仅提供只读 `cli-statusline.mjs --print` 片段生成。
- **单源计算与清晰可读体验**：统一 WCAG AA 高对比度浅/深色主题、5 档字号体系、7 档 `--ui-panel-zoom` 独立缩放、舒展/紧凑密度切换、一句话额度耗尽预测、蜂群工蜂异常徽标（`step_spike` / `stalled`）以及严格只读回环 `/pulse/v1/*` API。

---

<!-- section:comparison -->
## 与上游 `v1.5.5` 并排对比

AGY Pulse 站在 [`yuhuan-dev/antigravity-usage-monitor`](https://github.com/yuhuan-dev/antigravity-usage-monitor) 的坚实工程基础之上；两者共享核心遥测解析能力，并在安全边界与使用场景上各有取舍：

| 维度 | 上游 `v1.5.5` | AGY Pulse `v0.2.0` |
| --- | --- | --- |
| **核心只读遥测**（LS RPC、SQLite/transcript 三级回退、10 分类上下文、4 额度池、预占估算、LOESS、`>90d` 热力图、`.xlsx`） | 支持 | **100% 完整保留** |
| **零外部 npm 依赖（Node >= 22.5 纯 ESM）** | 支持 | **完整保留** |
| **宿主窗口注入（CDP 悬浮胶囊、快捷方式改写、宿主翻译包）** | 支持 | **永久移除**（仅使用官方 Sidecar `AUX_PANE` + 独立 Web） |
| **CloudCode 代理 / 上下文覆写 / OAuth 切号 / 跨端会话迁移** | 支持 | **永久移除**（恪守严格只读原则） |
| **外联网络（自动更新与云端同步价格表）** | 支持 | **永久移除**（零外联，固定内置 `pricing-catalog.json`） |
| **CLI 状态栏集成** | 自动写入 CLI `settings.json` | **只读 `--print` 配置片段生成器** |
| **一句话消耗速率预测 & 统一剩余百分比阈值** | — | **新增**（`quota-forecast.mjs` + `quota-thresholds.mjs`） |
| **只读回环 API（`/pulse/v1/*`）** | 仅内部 `/api/*` | **新增**（仅 `GET`、`405 Allow: GET`、零 CORS、字段白名单） |
| **视觉对比度、7 档缩放、密度切换与 2 级 4-Tab 设置** | 双主题、3 级嵌套设置 | **统一 WCAG AA 主题、7 档缩放、密度切换、2 级设置页** |
| **确定性 Demo 模式（`--demo` / `?demo=1`）** | — | **新增**（无需本机任何真实数据即可完整预览） |
| **纯 JSON 声明式本地覆盖（`~/.config/agy-pulse/local/`）** | — | **新增**（零本地 JS 执行） |
| **8 闸门自动化合规与安全审计（`npm run audit:oss`）** | — | **新增** |

---

<!-- section:quickstart -->
## 3 行快速启动

仅需 **Node.js `>= 22.5`**（使用内置 `node:sqlite` 与 `node:test`，无需 `npm install`）：

```bash
git clone https://github.com/Sven-21/agy-pulse-oss.git
cd agy-pulse-oss
node sidecars/panel/standalone.mjs --demo --port 8787
```

在浏览器打开 `http://127.0.0.1:8787` 即可体验确定性 Demo 模式（完整覆盖 4 额度池、耗尽预测、10 分类上下文、蜂群异常工蜂、9 类步骤异常与 120 天日历热力图）。

监控本机真实 Antigravity 会话时去掉 `--demo` 即可：
- **独立 Web 模式**：`node sidecars/panel/standalone.mjs --port 8787`（远程服务器可配合 `ssh -L 8787:127.0.0.1:8787` 零配置安全访问）。
- **Antigravity Sidecar 插件**：将仓库目录（或解压后的 `dist/agy-pulse.zip`）放入或软链至 Antigravity 插件目录，全入口原生兼容软链接启动。

---

<!-- section:surfaces -->
## 只读观测界面

### 1. 本地只读 HTTP API（`/pulse/v1/*`）

面向本地脚本、状态栏、tmux 插件与个人看板（严格 `127.0.0.1` 回环、仅 `GET`、零 CORS、零提示词内容泄露）：

```bash
curl -s http://127.0.0.1:8787/pulse/v1/health | jq .
curl -s http://127.0.0.1:8787/pulse/v1/quota | jq .
curl -s http://127.0.0.1:8787/pulse/v1/sessions | jq .
curl -s http://127.0.0.1:8787/pulse/v1/workers | jq .
```

完整字段说明及自定义前缀别名 `apiAliases` 见 [`docs/api.md`](./docs/api.md)。

### 2. 只读 CLI 状态栏片段（`--print`）

输出可直接粘贴至 `~/.gemini/antigravity-cli/settings.json` 的 `"statusLine"` JSON 片段，绝不自动改写宿主配置：

```bash
node sidecars/panel/cli-statusline.mjs --print --preset balanced --style bar
```

---

<!-- section:overlay -->
## 外部纯 JSON 声明式本地覆盖

支持在仓库外的 `~/.config/agy-pulse/local/` 中通过纯 JSON 自定义默认卡片布局、缩放、阈值、本地回环 API 别名或只读本地状态源（零本地 JS 执行，且与 `/pulse/v1/*` 严格隔离）：

```bash
mkdir -p ~/.config/agy-pulse/local
cp examples/local-overlay/profile.example.json ~/.config/agy-pulse/local/profile.json
cp examples/local-overlay/feeds.example.json ~/.config/agy-pulse/local/feeds.json
cp examples/local-overlay/sample-feed-data.json ~/.config/agy-pulse/local/sample-feed-data.json
```

完整 Schema 与安全约束见 [`docs/local-overlay.md`](./docs/local-overlay.md)。

---

<!-- section:development -->
## 构建、测试与 8 闸门合规审计

全部命令在 `sidecars/panel` 目录下零依赖运行：

```bash
cd sidecars/panel
npm run build         # 重新构建 app.js 与 styles.css 并校验 VERSION 同步
npm test              # 在隔离临时 HOME（禁用本地覆盖）下运行完整 node:test 套件
npm run test:overlay  # 基于 examples/local-overlay/ 运行本地覆盖契约测试
npm run audit:oss     # 运行 8 闸门泄露扫描、安全红线、GPL-3.0、API 与零外联证明
npm run pack:release  # 打包仅含运行时的 dist/agy-pulse.zip
```

> 注：旧版包含宿主悬浮注入与切号功能的上游截图已在 `v0.2.0` 中移除；可在本地启动 `npm run dev:demo` 截取全新的零隐私泄露演示图。

---

<!-- section:roadmap -->
## 后续路线图（规划中，v0.2.0 暂未实现）

- **v0.3.0**：失控工蜂检测 v2（相对 p90 步数、`$/min` 消耗速率、同类工具死循环检测）；可选只读 `hooks.json` 阈值提醒（`<=400ms` 纯缓存）；可选轻量 `pulse_budget` MCP 工具（约 100 token）与 MCP App 内联卡片实验。
- **v0.4.0**：可插拔只读多 Provider 额度适配器（Claude Code / Codex 标准本地路径，默认关闭）；`/pulse/v1/digest?week=` 周报导出；价格表来源 URL 溯源标注。

---

<!-- section:license -->
## 开源协议与致谢

本项目采用 **GNU General Public License v3.0（[`LICENSE`](./LICENSE)）** 协议发布。

- 上游原项目：[`yuhuan-dev/antigravity-usage-monitor`](https://github.com/yuhuan-dev/antigravity-usage-monitor)（`v1.5.5`，commit `710b09275f26a0028addcdf9b04194035e01eea2`）。
- 版权声明与修改记录：见 [`NOTICE`](./NOTICE) 与 [`UPSTREAM_DIFF.md`](./UPSTREAM_DIFF.md)。
