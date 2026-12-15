# 更新日志

本文件记录 `dsh-deveco-connect` 的重要变更。格式遵循 [Keep a Changelog](https://keepachangelog.com/)，
每个版本标注变更的**原因**，而不只是列改动。

## [0.2.2] - 2026-12-15

### Added

- **欧洲时区 / 实名前置提示（P0）**：设置页账号面板现在会红字提示欧洲时区不可用
  （`Europe/*` 或常见欧洲缩写时区），以及账号未完成华为实名认证。**为什么**：这类问题原本只在
  登录后首次推理时以 403/451 报错，用户找不到原因；前置提示把原因直接摆到设置页。判据与文案
  复用同源 magpie 插件的 `lib/region.mjs`，不另起炉灶。
- **动态模型清单（P1）**：`/status` 实时读取账号真实模型清单（`id`、上下文窗口、输入模态），
  设置页「模型目录」不再只显示写死值，并新增「复制推荐 llm-pi-ai 配置」按钮，一键复制带正确
  `contextWindow` / `input` 的 provider 片段。**为什么**：写死的清单在上游新增模型或换账号时会
  过期，与真实可用模型不一致，用户按清单配置会出错。provider 注册仍在 profile 的 yml。
- **JWT 手动导入（P1）**：新增 `POST /v2/import-jwt`（代理）与 `/plugins/dsh-deveco-connect/import-jwt`
  （宿主）路由，设置页加入「粘贴 JWT 登录」入口。**为什么**：浏览器 OAuth 登录依赖能打开本机
  `127.0.0.1`，在远程桌面 / 无浏览器环境无法完成；粘贴 JWT 让这类环境也能补救登录，校验复用代理
  已有的 `getUserInfoFromJwt`（含地区与实名检查）。
- 回归测试：`test/region.test.mjs` 覆盖时区判据、区域警示优先级与 JWT 提取边界。**为什么**：
  这些判据是用户可见的兜底逻辑，改动时容易静默回归。

### Changed

- **DSH 0.3 兼容声明**：`engines.dsh` 从 `>=0.2.0-rc.2 <0.3.0` 改为 `^0.3.0-rc.2`，
  明确支持 0.3.0-rc.2、0.3.0 正式版及后续 0.3.x。**为什么**：旧范围没有把 0.3 系列写进支持范围，
  0.3.0 正式版会直接拒绝加载；新范围在 0.3.0-rc.2 上已实测主机工具、设置页 slot、路由认证和内置代理可用。
- **统一对外简介**：npm `description`、DSH 语言包、README 与社区市场索引条目统一为
  「将 DevEco Code 模型通过本地代理接入 DSH，支持浏览器登录或通过 JWT 手动导入。」
  **为什么**：旧介绍冗长且各处不一致，新简介直接说明接入方式与两种登录方式。

### Fixed

- **DSH 0.3.0-rc.2 路由认证兼容**：插件路由认证优先通过 `connection.authentication` 注入取得连接服务并调用
  `connection.admit(req)`，同时保留旧 `requestRejection` 回退。**为什么**：新版改用 `admit` 契约，
  沿用旧接口会让状态页和操作请求被误判为未授权。
- **Node 22 下测试命令兼容**：`npm test` 显式列出三个测试文件，不再把 `test/` 目录交给 `node --test`。
  **为什么**：Node 22 不接受目录参数，GitHub Actions 发布校验会报 `Cannot find module .../test`；
  显式文件在 Node 22/26、Windows/Linux 上行为一致。同时让 `resolveNodeExecutable` 可注入路径实现、
  单测显式使用 `path.win32`，不再让 Linux CI 用 POSIX 语义断言 Windows 路径。
- **启动不再依赖 PATH 里的 node**：`start-windows.ps1` 原来 `Start-Process -FilePath "node"`，DSH 从
  快捷方式启动、PATH 不含 node 时直接失败。现在插件解析绝对 node 路径（`DEVECO_NODE_EXE` → DSH 自带
  node → `process.execPath` → Electron 宿主 + `ELECTRON_RUN_AS_NODE=1`）传给脚本，并轮询等待最多
  15 秒。**为什么**：这是最初「启动失败」的根因，vendor 原样搬过来一直没修。
- **重启竞态修复**：`stop-windows.ps1` 现在会先结束占用端口的代理所属的 node 守护进程
  （命令行含 `daemon.js`），不再依赖本 vendor 目录的 pid 文件——否则另一份 checkout 的旧守护进程
  会在代理被杀后把它重新拉起。`stopProxy` 在判定停止成功或回退 WMI 前等待端口释放（最多 3 秒）；
  `start` / `restart` 只有在端口上响应的代理版本等于本包 vendor 版本时才判 `ok`。**为什么**：
  旧守护进程占着 17128 时，新守护进程子进程报 `EADDRINUSE` 反复退出，而重启仍误报成功。
- **启动脚本不再拖满 30 秒**：`runPowerShellFile` 改用 `spawn` 并以 `exit` 事件结算，不再等
  PowerShell 拉起的常驻守护进程继承的 stdout/stderr 管道关闭（`execFile` 会一直等到 30s 超时）。
  **为什么**：`start` / `restart` 明明成功却要卡满 30 秒，叠加停止耗时就超过前端 60 秒超时。
- **过期代理检测**：代理 `/v2/status` 返回 `proxy_version`，插件对比自带 vendor 版本，不一致时状态页
  提示重启；旧代理进程占着 17128 时不会再被误当成新版启动成功。
- **看门狗连续超时重启**：连续 3 次探测超时后按掉线处理并重启，避免代理挂死后看门狗永久不救。
- **操作串行化**：start / stop / restart 统一进一条 promise 队列，不再用分开的单飞锁并发交叉。
- **`/status` 并行探测**：`fetchStatus` 与 `fetchModels` 用 `Promise.all`，最坏耗时从 8 s 降到 4 s；
  不再把 `apiKey` 返回给前端；新增显式 `modelsSource: 'live' | 'bootstrap'` 字段。
- **配置片段使用真实 provider**：设置页「复制推荐 llm-pi-ai 配置」改用状态里的 `provider` 与
  `baseURL`（bearer 仍是代理忽略的占位默认值 `deveco-local`）；输入模态按 DSH 支持的
  `text` / `image` 过滤（代理上报的 `video` 会被剔除），并同步 README 示例：GLM-5.3 为 `[text]`。
- **JWT 粘贴框体验**：输入 JWT 不再误清「已复制配置」提示；导入按钮在请求中禁用并显示进度，
  非 2xx 会显示服务端返回的具体错误。
- **状态页说明**：标注模型清单由代理缓存最长约 1 小时；文档补齐 `import_jwt`、`/import-jwt` 路由与
  `provider` / `baseURL` / `models` 配置项。
- 新增 `test/proxy.test.mjs` 与 `test/client.test.mjs`：覆盖 `deriveAuthState`、`normalizeModelRows`、
  `resolveNodeExecutable`、`isLoopbackRequest` 与客户端 `buildYmlSnippet`。

## [0.1.3] - 2026-12-13

### Added

- `engines.dsh` 声明兼容范围 `>=0.2.0-rc.2 <0.3.0`。**为什么**：DSH 插件市场的社区索引按
  `engines.dsh` 过滤插件，不声明会被直接排除，无法被「发现」页或社区索引收录。

## [0.1.2] - 2026-12-13

### Changed

- 重写介绍（`description`、`displayName`、`locale/{zh,en}.json`、README 开头），从「代理进程管理」
  视角改为「接入什么、每次刷新做什么、输入能力」的能力视角。**为什么**：原描述看不出插件实际
  解决的问题，用户无法判断它是否满足需求。

## [0.1.1] - 2026-12-13

### Changed

- 修正状态探测：改为直连代理的 `baseURL/status`，并预置模型对齐代理真实目录（`GLM-5.3-DevEco`、
  `DeepSeek-V4.1-Flash-1017`）。**为什么**：原状态路由硬编码旧端口，会误报代理不可达；预置模型
  与代理实际目录不一致会导致模型选择器里出现不存在的条目。

## [0.1.0] - 2026-12-13

### Added

- 首次发布：将本机登录的 DevEco Code 模型接入 DSH。内置 `opencode-deveco` 代理（`127.0.0.1:17128`），
  提供代理进程管理（启动/停止/重启/看门狗/华为 OAuth 登录登出）、`deveco_proxy` 工具、设置页与
  状态路由，模型提供方注册在 profile 的 `llm-pi-ai` 配置里。**为什么**：DSH 需要一条把 DevEco Code
  模型接进来、并能在界面上看到运行状态与登录有效期的通路。
