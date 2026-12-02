// magpie 三个钩子的实现：config / auth / provider。
// 约定遵守 usemagpie.ai/docs/zh/plugins：
//   config 钩子声明供应商与默认模型
//   auth 钩子声明登录方式、请求注入(loader)、额度(usage)、签到(checkin)
//   provider 钩子按账号返回可用模型
// 失败处理铁律：非 2xx 一律原样交给上层，403/404 说明模型被拒而非登录失效，401 才标记账号。

import { PROVIDER, PROVIDER_NAME, BASE_ROOT, BASE_V1, DEFAULT_MODEL, staticModels } from "./constants.mjs";
import { authHeaders, probeKey, listModels, fetchUserSelf, fetchBilling, withTimeout, readJson, UA } from "./http.mjs";
import { catalogue } from "./models.mjs";

const ICON =
  "data:image/svg+xml;base64," +
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0f172a"/>' +
      '<path d="M16 44 L32 18 L48 44" stroke="#38bdf8" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="32" cy="47" r="3.5" fill="#f472b6"/></svg>',
    "utf8"
  ).toString("base64");

/**
 * config 钩子：注册供应商、默认模型与模型目录。
 * 实测结论（magpie 0.1.x）：config 钩子必须**返回** {provider: {...}}，
 * mutate cfg 的写法在插件宿主里不生效（provider 不会出现在 magpie providers）。
 */
export function configHook() {
  return {
    provider: {
      [PROVIDER]: {
        name: PROVIDER_NAME,
        npm: "@ai-sdk/openai-compatible",
        api: BASE_V1,
        env: ["AGENTROUTER_API_KEY"],
        models: catalogue(staticModels.map((m) => m.id)),
        options: {
          baseURL: BASE_V1,
          anthropicBaseURL: BASE_ROOT
        }
      }
    }
  };
}

/** auth 钩子：API Key 登录 + 请求注入 + 额度 + 签到。 */
export function authHooks(_input, _options = {}) {
  return {
    [PROVIDER]: {
      provider: PROVIDER,
      icon: ICON,
      maxConcurrency: 4,

      methods: [
        {
          type: "api",
          label: "AgentRouter API Key",
          placeholder: "sk-...（agentrouter.org → 控制台 → 令牌）",
          async authorize(auth) {
            const key = String(auth?.key || "").trim();
            if (!key) throw new Error("API Key 不能为空");
            const probe = await probeKey(key);
            if (probe.valid === false) {
              const err = new Error(`AgentRouter 拒绝了这个 Key（HTTP ${probe.status}）`);
              err.signIn = "expired";
              throw err;
            }
            // 网络不可达时不阻塞登录，交给首次真实请求暴露问题
            return { key, label: auth?.label || undefined };
          }
        }
      ],

      /**
       * loader：只注入 apiKey / headers / fetch，**不返回 baseURL**。
       * 这样 claude-* 模型能落到 https://agentrouter.org（Anthropic 协议），
       * 其余模型落到 https://agentrouter.org/v1（OpenAI 兼容），一套 Key 两类协议。
       */
      async loader(getAuth) {
        const auth = await getAuth();
        const key = auth?.key || auth?.apiKey || "";
        return {
          apiKey: key,
          headers: {
            "user-agent": UA,
            "x-agentrouter-client": "magpie-agentrouter/0.1.0"
          },
          fetch: async (input, init = {}) => {
            const headers = authHeaders(key, init.headers || {});
            headers.set("x-agentrouter-client", "magpie-agentrouter/0.1.0");
            return fetch(input, { ...init, headers });
          }
        };
      },

      /** 额度：先试站点自身账户接口，再兜底 OpenAI 计费端点；全失败返回空窗口而不是报错。 */
      async usage(getAuth) {
        const auth = await getAuth();
        const key = auth?.key || auth?.apiKey || "";
        if (!key) return { error: "no key", windows: [] };

        const self = await fetchUserSelf(key);
        if (self) {
          const quotaPerUnit = 500000; // /api/status 实测：quota_per_unit = 500000
          const used = Number(self.used_quota ?? 0);
          const remain = Number(self.quota ?? 0);
          const total = used + remain;
          const usd = (q) => Math.round((q / quotaPerUnit) * 100) / 100;
          const windows = [
            {
              name: "账户额度",
              used: total > 0 ? Math.min(1, used / total) : 0,
              resetsAt: null,
              span: 30 * 24 * 3600
            }
          ];
          return {
            plan: `${self.username || self.display_name || "AgentRouter"} · 剩余 $${usd(remain)} / 总 $${usd(total)}`,
            windows
          };
        }

        const billing = await fetchBilling(key);
        if (billing?.subscription) {
          const hard = Number(billing.subscription.hard_limit_usd ?? 0);
          const usedUsd = Number((billing.usage?.total_usage ?? 0) / 100);
          return {
            plan: `$${usedUsd.toFixed(2)} / $${hard.toFixed(2)}`,
            windows: [
              {
                name: "本月用量",
                used: hard > 0 ? Math.min(1, usedUsd / hard) : 0,
                resetsAt: null,
                span: 30 * 24 * 3600
              }
            ]
          };
        }
        return { error: "AgentRouter 未返回额度信息", windows: [] };
      },

      /** 每日签到：返回 magpie 的 outcome 契约，供 Settings → Daily check-in 自动调用。 */
      async checkin(getAuth) {
        const auth = await getAuth();
        const key = auth?.key || auth?.apiKey || "";
        if (!key) return { outcome: "failed", message: "未登录" };
        const t = withTimeout(15000);
        try {
          const res = await fetch(`${BASE_ROOT}/api/user/check_in`, {
            method: "POST",
            headers: authHeaders(key, { "content-type": "application/json", accept: "application/json" }),
            body: "{}",
            signal: t.signal
          });
          const body = await readJson(res);
          const message = body?.message || body?.msg || body?._raw || `HTTP ${res.status}`;
          if (res.ok && body?.success) {
            const credit = Number(body?.data?.credit ?? body?.credit);
            return { outcome: "claimed", ...(Number.isFinite(credit) && credit > 0 ? { credit } : {}), message };
          }
          if (/已经签到|已签到|already.?checked|already.?signed|重复签到/i.test(message)) {
            return { outcome: "done", message };
          }
          if (/aliyun_waf|Access Verification|captcha|verification|验证/i.test(message)) return { outcome: "captcha", message: String(message).slice(0, 300) };
          if (res.status === 404) return { outcome: "inactive", message: "上游未开放每日签到" };
          if (res.status === 403) return { outcome: "inactive", message: "当前账号没有签到权限" };
          return { outcome: "failed", message: String(message).slice(0, 300) };
        } catch (err) {
          return { outcome: "failed", message: String(err?.message || err) };
        } finally {
          t.done();
        }
      }
    }
  };
}

/** provider 钩子：按账号动态返回模型目录。 */
export function modelsHook() {
  return Object.fromEntries(
    staticModels.map((m) => [
      m.id,
      {
        id: m.id,
        name: m.name,
        limit: { context: m.family === "anthropic" ? 200000 : 400000, output: 64000 },
        cost: { input: 0, output: 0 }
      }
    ])
  );
}

export async function providerModels(provider, ctx = {}) {
  const auth = ctx?.auth;
  if (!auth || auth.type !== "api") return provider.models;

  const key = auth.key || auth.apiKey || "";
  const probe = await listModels(key);
  if (!probe.ok) {
    // 401 才代表登录失效；403/404 是模型被拒，原样回落
    if (probe.status === 401) {
      const err = new Error("AgentRouter 登录已失效，请重新填入 Key");
      err.signIn = "expired";
      throw err;
    }
    return provider.models;
  }

  const base = catalogue(probe.ids);
  const out = {};
  for (const [id, spec] of Object.entries(base)) {
    out[id] = {
      id,
      name: id,
      limit: spec.limit,
      cost: spec.cost,
      provider: spec.provider
    };
  }
  return out;
}

export { ICON, DEFAULT_MODEL, PROVIDER, PROVIDER_NAME };
