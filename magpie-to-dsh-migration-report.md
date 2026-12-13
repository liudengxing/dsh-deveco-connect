# magpie → DSH 插件：可迁移能力建议

> 背景：`magpie-deveco`（magpie 商店插件，直连上游）是我们 `dsh-deveco-connect`（DSH 插件，管理本地 17128 代理）的"兄弟实现"。两者接的是同一个上游（华为 DevEco Code / CodeGenie），但形态不同——magpie 侧是**无代理直连供应商插件**，DSH 侧是**代理生命周期管理插件**。本报告把 magpie 侧（含竞品 `magpie-deveco-auth`）已验证、且能反向迁移回 DSH 的能力挑出来，按价值/成本排序。

---

## 0. 先看两边现状（决定"能不能迁"）

| 维度 | DSH 插件 `dsh-deveco-connect`（前身） | magpie 插件 `magpie-deveco` |
|---|---|---|
| 形态 | 管理本地 `opencode-deveco` 代理（127.0.0.1:17128）；provider 注册在 profile 的 `llm-pi-ai` | 无代理直连上游；provider 由插件 `config` 钩子注入 |
| 认证 | 通过代理的 `/v2/login` 打开浏览器，凭据存在代理的 `jwt.json` | 插件内 OAuth + **JWT 手动导入**，token 存 magpie auth store |
| 续期 | 代理自己负责；插件只读 jwt `exp` 判断 `auth_state` | `auth.refresh` + 401 单次无感刷新 |
| 模型清单 | 静态：profile yml 里写死 + 插件 `BOOTSTRAP_MODELS` | 动态拉 `/codeGenie/modelConfig` |
| 用量/积分 | ❌ 无 | ✅ `auth.usage`（积分余额 + 回退时/周/月额度） |
| 协议修正 | 由代理 `opencode-deveco` 内部处理 | ✅ 代码可见（`openai-normalize` / `vision-routing`） |
| 上下文溢出 | 由代理处理（需确认） | ✅ `OverLimitRequestBody→context_length_exceeded` |
| 地区/实名 | 无显式拦截 | ✅ 欧洲时区 451 + 实名检查 |
| UI | ✅ 完整设置页（账号面板 + 启停 + 看门狗计数 + 模型目录） | 无（magpie 商店卡片即全部 UI） |

**关键结论：** DSH 插件已有很强的"代理管理 + 设置页"能力，反而是 **magpie 侧缺 UI**。所以迁移不是单向抄——真正值得从 magpie 迁到 DSH 的，是**代理层之外、magpie 插件已自己实现且验证过的逻辑**，以及**去掉对代理的强依赖**这件事本身。

---

## 1. 高价值 / 低风险（建议优先做）

### 1.1 动态模型清单（替换静态 BOOTSTRAP_MODELS + yml 写死）
- **现状痛点**：DSH 侧模型清单是"profile yml 手写 + `BOOTSTRAP_MODELS` 兜底"，用户换账号/上游新增模型时清单过期，设置页显示与真实可用模型不一致。
- **迁移方案**：把 magpie 的 `getDevecoProviderConfig(token)` + `exposedModelId` 逻辑搬到 DSH 插件 host 端，在 `/status` 路由里**实时**返回账号真实模型清单（含上下文窗口、`input_modalities`），设置页从 `/status` 读，不再写死。provider 的 `models` 仍走 yml（DSH 配置层是覆盖语义，provider 不能继承运行时清单），但**设置页展示改为动态**，并可选给用户"复制推荐 yml 片段"的按钮。
- **成本**：中（复用 `lib/vendor/models.js`，DSH 侧加一个 fetch + 解析）。**风险**：低（只影响展示，不动 provider 注册）。

### 1.2 上下文溢出报错的"兜底翻译"
- **现状痛点**：DSH 走本地代理，溢出目前依赖代理内部把所有 `OverLimitRequestBody` 都已翻译干净——这点需验证；若代理某版本漏了，DSH 的 Agent 层看到的会是原始 400，无法自动压缩。
- **迁移方案**：在 DSH 的 `llm/stream` 或 `tools/*` 之外不合适；更实际的是**在代理侧补齐**（既然代理是我们自带的 vendor）。即：把 magpie 的 `lib/overflow.mjs`（`isContextOverflowPayload` / `rewriteContextOverflowSseLine` / `rewriteContextOverflowBody`）**移植进 `vendor/opencode-deveco` 代理的响应路径**，而不是 DSH 插件层。DSH 插件层不碰推理流是最稳妥的。
- **成本**：中。**风险**：低—中（改代理，需回归测试代理老用例）。**收益**：Agent 遇长上下文能自动压缩而非硬报错。

### 1.3 欧洲时区 451 + 实名认证的前置提示
- **现状痛点**：DSH 侧用户若在欧洲时区或未实名，表现为登录后首次推理才 403，找不到原因。
- **迁移方案**：在 DSH 设置页 `/status` 或登录动作里**前置检查**：`Intl.DateTimeFormat().resolvedOptions().timeZone` 判欧时区 → 直接在账号面板红字提示；登录回调里读 `realName` → 未实名给明确文案。文案直接复用 magpie 的 `lib/region.mjs`。
- **成本**：低（纯前端提示 + 少量 host 逻辑）。**风险**：极低。**建议：最先做。**

### 1.4 JWT 手动导入（无头 / 远程补救登录）
- **现状痛点**：DSH 侧登录完全依赖代理起本地回调服务 + 打开本机浏览器；在**远程桌面 / 无浏览器 / 浏览器打不开 127.0.0.1** 的场景下无法登录。
- **迁移方案**：设置页加一个"粘贴 JWT Token"入口 → POST 给代理的新端点（代理 vendor 里加一个 `POST /v2/import-jwt`，内部走 magpie 的 `getUserInfoFromJwt` 校验 + 落 `jwt.json`）。DSH 插件 host 暴露一个 `/import-jwt` 路由转发即可。
- **成本**：中（要动代理加端点）。**风险**：低。**收益**：解决一类真实"装得上但登录不了"的环境。

---

## 2. 中价值（视需求）

### 2.1 用量 / 积分面板（magpie 的 `auth.usage` → DSH 设置页）
- **迁移方案**：magpie 的 `lib/usage.mjs`（`credit/query` 优先，回退 `queryUsageQuota` 时/周/月窗口）**几乎可原样搬到 DSH host 端**，新增 `/usage` 路由，设置页账号面板下加一行"额度：已用 X / 总量 Y，↻重置时间"。
- **注意**：需要 access token。DSH 侧 token 在代理手里，要么让代理新增 `/v2/usage` 转发，要么插件自己拿 jwt 换。**推荐让代理提供 `/v2/credit`，DSH 插件只做展示**，职责清晰。
- **成本**：中。**风险**：低。**收益**：用户能直观看到"还剩多少额度"，与 magpie 侧对齐。

### 2.2 协议修正逻辑"下沉到代理并显式化"
- magpie 侧把 `openai-normalize`（`developer→system`、`tool_choice→required`、`max_completion_tokens→max_tokens` 钳制、`enable_thinking`）与 `vision-routing`（历史旧图→`[图片]`）写得清楚、可测。DSH 侧这些逻辑在 vendor 代理里但**不可见、无独立单测**。
- **迁移方案**：把 magpie 的 `test` 思路带过来——为 vendor 代理的这些修正补一套 **golden 用例回归**（magpie 已有 40 项，涉及溢出/时区/usage 的直接抄）。不是"搬代码"，是"搬测试"，提升防回归能力。
- **成本**：低（写测试）。**风险**：无。**收益**：长期稳定性。

---

## 3. 不建议迁移 / 需谨慎

- **"直连上游、去掉本地代理"这一路线本身**：这是我们**已在 magpie 侧验证过**的另一条路，但对 DSH 插件**不建议**照搬。原因：DSH 的 provider 层（`llm-pi-ai`）是纯 OpenAI-compatible HTTP 客户端，**没有插件可注入的自定义 fetch 钩子**（magpie 有 `auth.loader` 返回 `fetch`）。要在 DSH 侧直连，就得把 Bearer 注入 + DevEco 私有头 + 队列槽释放全部塞进 provider 配置或一个中转层——反而比保留代理更脆弱。**代理是 DSH 侧的合理架构，保留。**
- **多账号 UI**：magpie 的 `deveco-auth` 支持多账号，但 DSH 的 profile 模型是单 profile 单凭据，强上多账号要动 profile 语义，收益低。
- **`auth.refresh` / `refreshLead`**：这是 magpie 供应商接口的概念，DSH 无对应钩子；DSH 侧续期交给代理即可，不必迁。

---

## 4. 建议的落地顺序

| 优先级 | 事项 | 位置 | 工作量 | 风险 |
|---|---|---|---|---|
| P0 | 欧时区 451 + 实名前置提示 | DSH 设置页 + host | 小 | 极低 |
| P1 | 动态模型清单（设置页实时） | DSH host `/status` | 中 | 低 |
| P1 | JWT 手动导入 | 代理新端点 + DSH 路由 | 中 | 低 |
| P2 | 用量/积分面板 | 代理 `/v2/credit` + DSH 面板 | 中 | 低 |
| P2 | 溢出翻译补进代理 + 回归测试 | vendor 代理 | 中 | 低-中 |
| P3 | 协议修正 golden 用例 | DSH/vendor 测试 | 小 | 无 |

---

## 5. 一句话总结

> DSH 插件强在"代理管理 + 设置页"，magpie 插件强在"认证/清单/用量/容错的具体实现"。**最值得迁的是四件"用户体验兜底"：欧时区/实名前置提示、动态模型清单、JWT 补救登录、额度展示**——都能复用 magpie 侧已写好并测过的代码，且不必动 DSH 的代理架构。**不建议**把"直连无代理"迁回 DSH，那会与 DSH 的 provider 层设计相冲。

---

*报告依据：`dsh-deveco-connect` 的 `lib/index.js` / `lib/proxy-manager.js` / `lib/client.js` / `README.md`，`magpie-deveco` 的 `lib/{usage,overflow,region}.mjs` 与 `index.mjs`，以及竞品 `magpie-deveco-auth` 的 README/源码结构。*
