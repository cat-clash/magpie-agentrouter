# magpie-agentrouter

AgentRouter（[agentrouter.org](https://agentrouter.org)）的 **magpie / OpenCode 供应商插件**。
一个 API Key 同时打通两类协议：

| 协议 | Base URL | 走的模型 |
|---|---|---|
| OpenAI 兼容 | `https://agentrouter.org/v1` | `gpt-6-astra`、`gpt-5.6-sol`、`glm-5.3`、`deepseek-v4-flash` |
| Anthropic 兼容 | `https://agentrouter.org`（**不带 `/v1`**） | `claude-opus-5`、`claude-opus-4-8`、`glm-5.3`、`deepseek-v4-flash` |

插件负责三件事：**登录（API Key）**、**按模型自动分流协议**、**额度与签到**。

---

## 安装

magpie 支持 npm 包、git 仓库、本地文件夹三种形态：

```bash
# 本地文件夹（开发态）
magpie plugin add C:\path\to\magpie-agentrouter

# git 仓库（发布后）
magpie plugin add github:cat-clash/magpie-agentrouter

# 启用 / 重载
magpie plugin on agentrouter
magpie provider on agentrouter
```

重载顺序注意：`plugin off` 会把 provider 置为 off，需要随后 `provider on` 恢复。

## 登录

```bash
magpie accounts add agentrouter          # 交互式，按提示粘贴 sk-... Key
# 或
magpie accounts login agentrouter --key sk-xxxxxxxx
```

Key 获取：登录 agentrouter.org → 控制台 → 令牌（`/console/token`）→ 新建令牌。
**服务端 API Key（`sk-` 前缀）** 才可用，控制台里其他形式的账号令牌不能直接调模型。

多账号会自动存进 `~/.config/magpie/plugin-auth.json`，按 `id#xxxxxx` 区分，
可用 `magpie accounts alias agentrouter <email> <别名>` 改显示名。

## 切换模型

```bash
magpie claude agentrouter/claude-opus-5     # Claude Code 走 Anthropic 协议
magpie codex  agentrouter/gpt-6-astra       # Codex 走 OpenAI 兼容协议
magpie gemini agentrouter/glm-5.3
```

## 设计要点

### 1. 协议分流靠「模型级 provider」，不靠 loader.baseURL

magpie 解析 Base URL 的优先级是：

```
loader.baseURL  >  model.provider.api  >  provider.api
```

为了同时服务两类协议，本插件的 `loader` **不返回 `baseURL`**，只给 `apiKey` / `headers` / `fetch`，
把基址决定权下放给模型定义：

```js
claude-*  → { npm: "@ai-sdk/anthropic",         api: "https://agentrouter.org"    }
其余      → { npm: "@ai-sdk/openai-compatible", api: "https://agentrouter.org/v1" }
```

这样一份 Key、一个 provider，`/messages` 与 `/chat/completions` 两条链路都能用。

### 2. 动态模型目录 + 静态兜底

`provider.models()` 先 `GET /v1/models` 拉真实目录，失败就回落 `src/constants.mjs` 里的静态表。
站点模型是**动态上下线**的（营运动作很频繁），静态表只保证插件永远有可用项，不代表站点现状。

### 3. 失败处理按状态码分类，不做一刀切

| 状态码 | 含义 | 插件行为 |
|---|---|---|
| 401 | Key 失效 | 抛 `signIn = "expired"`，提示重新登录 |
| 403 / 404 | 该模型被拒 / 不存在 | **原样回落**，不标记账号失效 |
| 429 | 限流 | 交给 magpie 的重试与账号切换 |
| 5xx | 站点抖动 | 原样上抛，不吞错 |

### 4. 额度展示

优先 `GET /api/user/self`（站点自身账户接口，`quota_per_unit = 500000` 由 `/api/status` 实测得出），
失败则回落 OpenAI 计费端点 `/v1/dashboard/billing/*`，全失败返回空窗口而不是报错——
额度查不到不应该影响账号能不能用。

### 5. 签到

`POST /api/user/check_in`。在 Magpie「设置 → 每日签到」开启 AgentRouter 后，宿主每天自动调用；首次领取返回 `claimed`，当天重复调用返回 `done`，站点关闭活动返回 `inactive`。需要人机验证时返回 `captcha`，不会反复请求。

---

## 已知事实（实测，2026-11-28）

抓 `https://agentrouter.org/api/status` 得到的站点配置：

| 配置项 | 值 | 影响 |
|---|---|---|
| `email_verification` | `false` | 邮箱注册无需收验证码 |
| `turnstile_check` | `false` | 注册表单没有人机校验 |
| **密码注册** | **已关闭** | `POST /api/user/register` 返回「管理员关闭了通过密码进行注册，请使用第三方账户验证的形式进行注册」 |
| `github_oauth` | `true` | 支持 GitHub 第三方登录注册 |
| `linuxdo_oauth` | `true` | 支持 LinuxDO 第三方登录注册 |
| `quota_per_unit` | `500000` | 额度换算基准（500000 quota = $1） |
| `quota_for_inviter/invitee` | `25000000` | 邀请双边各 $50 额度 |

结论：**当前站点唯一注册通道是第三方 OAuth**，密码注册这条路已被服务端关死。
批量注册的可行链路是 GitHub OAuth / LinuxDO OAuth，不是「邮箱 + 密码」。

## 排障

| 现象 | 原因 | 处理 |
|---|---|---|
| `503 无可用渠道` | 模型名写错或已下线 | 模型名必须与定价页**完全一致**（含连字符） |
| `401 unauthorized` | `sk-` Key 错 / 已删除 | 重新 `magpie accounts login` |
| 走 Claude 报 404 | Base URL 误加了 `/v1` | Anthropic 协议基址是 `https://agentrouter.org` |
| 走 GPT 报 404 | Base URL 少了 `/v1` | OpenAI 兼容基址是 `https://agentrouter.org/v1` |
| 额度一直显示「未返回额度信息」 | Key 无 `api/user/self` 权限 | 不影响调用，只是不显示 |

## 开发

```bash
node tests/smoke.mjs          # 离线自检：钩子结构、模型分流、Key 格式化
node --check index.mjs        # 语法校验
node --check src/hooks.mjs
```

## License

MIT
