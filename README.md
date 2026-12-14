**简体中文** | [English](README.en.md)

# dsh-deveco-connect

将本机登录的 **DevEco Code 模型**（DeepSeek V4.1、GLM-5.3）接入 DSH：自动拉起并守护本地代理、
掉线自愈，状态页每次刷新读取运行状态、登录有效期与模型清单，支持文字与图片输入。

代理是 `opencode-deveco`（`127.0.0.1:17128`），**随包自带**；零非内建依赖，任何解析路径都能加载。

## 它做什么

- **代理进程管理**：启动 / 停止 / 重启 / 60 秒看门狗 / 华为 OAuth 登录登出。
  显式「停止」会暂停看门狗，代理保持关闭直到再次启动。启动时自动解析 node 的绝对路径
  （显式 `DEVECO_NODE_EXE` → DSH 自带 node → Electron 宿主），不依赖 PATH。
  看门狗连续 3 次探测超时也会重启真正挂死的代理；设置页发现端口上的代理版本与插件不一致时会提示重启。
- **`deveco_proxy` 工具**：`status | start | stop | restart | login | logout | import_jwt`，
  与设置页共用同一套服务。
- **设置页 + 状态路由**：`/plugins/dsh-deveco-connect/{status,start,stop,restart,login,logout,import-jwt}`，
  只接受回环请求。
- **JWT 粘贴登录**：无浏览器 / 远程桌面环境可 `POST /import-jwt` 或直接在设置页粘贴 JWT 登录。
- **自带 vendor**：`vendor/opencode-deveco/` 随包分发，代理根目录优先用它，
  找不到再回退到原 `dsh-connect-deveco` 的 vendor 树，也可用 `DEVECO_PROXY_ROOT`
  或配置项 `proxyRoot` 覆盖。

## provider 在哪里注册

**不在本包里。** `deveco` 模型提供方写在 **profile 的 `cordis.patch.yml`** 的
`llm-pi-ai` 块里：

```yaml
- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      deveco:
        displayName: DevEco Code
        api: openai-completions
        baseURL: http://127.0.0.1:17128/v2
        headers:
          authorization: Bearer deveco-local
        models:
          - id: DeepSeek-V4.1-Flash-1017
            name: DeepSeek V4.1 Flash 1017 (DevEco)
            contextWindow: 1048576
            input: [text, image]
          - id: GLM-5.3-DevEco
            name: GLM-5.3 (DevEco)
            contextWindow: 170000
            input: [text]
```

> 模态以代理 `/v2/models` 的实测值为准（这里 GLM-5.3 仅 text）；DSH 的 `input` 只接受
> `text` / `image`，上游若多报 `video` 等模态会被「复制推荐 llm-pi-ai 配置」自动过滤掉。

DSH 的配置层是**覆盖**不是深合并：bundle 补丁写进 `llm-pi-ai` 的 `providers` 会被
profile 层整块顶掉，所以 provider 必须写在 profile 这一层。本包的 `cordis.patch.yml`
只插入自己一行，不碰 `llm-pi-ai`。

## 结构

| 文件 | 作用 |
| --- | --- |
| `lib/index.js` | Host 端：注册状态/操作路由、`deveco_proxy` 工具、看门狗 |
| `lib/client.js` | Client 端：设置页（账号面板 + 代理控制 + 模型信息） |
| `lib/proxy-manager.js` | 代理管理：启动/停止/重启/登录/登出/看门狗/WMI 兜底 |
| `cordis.patch.yml` | 只 insert 自己一行 |
| `stop-proxy-wmi.ps1` | 跨完整性边界停止代理的 WMI 兜底脚本 |
| `vendor/opencode-deveco/` | 自带的 opencode-deveco 代理树 |
| `locale/{zh,en}.json` | 插件列表里的标题与描述 |
| `icon.svg` | 插件图标 |

## 配置项

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `proxyRoot` | 自动 | 代理根目录；默认用包自带 vendor，回退原插件 vendor |
| `enabled` | `true` | 状态页展示用 |
| `provider` | `deveco` | 状态页「复制推荐配置」使用的 provider id |
| `baseURL` | `http://127.0.0.1:17128/v2` | 状态页「复制推荐配置」使用的端点 |
| `models` | 内置两个 | 静态兜底模型清单（代理不可用或未登录时展示） |

## 安装

三种方式任选：

**npm**（推荐，包已发布到 npm）：

```
dsh plugin add dsh-deveco-connect
```

**GitHub**：

```
dsh plugin add github:liudengxing/dsh-deveco-connect
```

**本地链接**（开发调试时）：用 `plugin_manager` 的 `install_bundle` 装本目录，
或直接软链进 profile 的 `node_modules`。

装完重启 DSH（新包的 JS 模块要重新加载）。重启后，profile 的 `llm-pi-ai` 配置里的
`deveco` provider 生效，模型选择器出现 `DevEco Code` 下的
`DeepSeek V4.1 Flash 1017 (DevEco)` 与 `GLM-5.3 (DevEco)`。

## 排错

- **模型不在选择器里**：检查 profile 的 `cordis.patch.yml` 的 `llm-pi-ai` 块里是否有
  `providers.deveco`，以及代理是否已启动（设置页点「启动」）。
- **胶囊显示「未登录」/「授权已过期」**：在设置页点「重新登录」完成华为授权。
- **请求 401**：`headers.authorization` 的 Bearer 值与代理要求不一致。默认
  `Bearer deveco-local`，代理忽略该值；若改过需两边对齐。
- **代理没起来**：确认 `vendor/opencode-deveco/` 完整，或设置 `DEVECO_PROXY_ROOT`
  指向已有的代理树。
