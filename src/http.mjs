// 统一的 HTTP 层：所有对 agentrouter.org 的调用都从这里出去。
// 目的：把超时、UA、错误体解析、429/5xx 抖动处理集中在一处，钩子里只写业务。

import { BASE_ROOT, BASE_V1 } from "./constants.mjs";

export const UA = "magpie-agentrouter/0.1.1 (+https://github.com/cat-clash/magpie-agentrouter)";
export const DEFAULT_TIMEOUT_MS = 20000;

export function withTimeout(ms = DEFAULT_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error(`timeout after ${ms}ms`)), ms);
  return { signal: ctrl.signal, done: () => clearTimeout(timer) };
}

export function authHeaders(key, extra = {}) {
  const h = new Headers(extra);
  if (key) {
    h.set("authorization", `Bearer ${key}`);
    // New API 系网关同时认 x-api-key，Anthropic 兼容端点要求它
    if (!h.has("x-api-key")) h.set("x-api-key", key);
  }
  if (!h.has("user-agent")) h.set("user-agent", UA);
  return h;
}

export async function readJson(res) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { _raw: text };
  }
}

/** GET /v1/models，返回 id 数组；任何异常都返回 null，由调用方回落静态目录。 */
export async function listModels(key, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const t = withTimeout(timeoutMs);
  try {
    const res = await fetch(`${BASE_V1}/models`, {
      method: "GET",
      headers: authHeaders(key),
      signal: t.signal
    });
    if (!res.ok) return { ok: false, status: res.status, body: await readJson(res) };
    const body = await readJson(res);
    const ids = (body?.data || [])
      .map((m) => (typeof m === "string" ? m : m?.id))
      .filter((s) => typeof s === "string" && s.length > 0);
    return { ok: true, ids };
  } catch (err) {
    return { ok: false, status: 0, body: { error: String(err?.message || err) } };
  } finally {
    t.done();
  }
}

/**
 * New API 站点自身账户信息，用于额度展示。
 * /api/user/self 需要的是「系统访问令牌」（控制台里生成），sk- 形式的 API Key 不一定被接受，
 * 因此这里失败即静默，绝不阻塞登录。
 */
export async function fetchUserSelf(key, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const t = withTimeout(timeoutMs);
  try {
    const res = await fetch(`${BASE_ROOT}/api/user/self`, {
      method: "GET",
      headers: authHeaders(key, { accept: "application/json" }),
      signal: t.signal
    });
    if (!res.ok) return null;
    const body = await readJson(res);
    if (!body?.success || !body?.data) return null;
    return body.data;
  } catch {
    return null;
  } finally {
    t.done();
  }
}

/** OpenAI 兼容计费端点，兜底拿额度（很多 New API 站点保留此路径）。 */
export async function fetchBilling(key, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const t = withTimeout(timeoutMs);
  const out = {};
  try {
    const sub = await fetch(`${BASE_V1}/dashboard/billing/subscription`, {
      method: "GET",
      headers: authHeaders(key),
      signal: t.signal
    });
    if (sub.ok) out.subscription = await readJson(sub);

    const usage = await fetch(`${BASE_V1}/dashboard/billing/usage`, {
      method: "GET",
      headers: authHeaders(key),
      signal: t.signal
    });
    if (usage.ok) out.usage = await readJson(usage);
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  } finally {
    t.done();
  }
}

/** 探测 key 是否可用：一次极小的 models 调用即可判定 401/403。 */
export async function probeKey(key, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const r = await listModels(key, timeoutMs);
  if (r.ok) return { valid: true, models: r.ids };
  if (r.status === 401) return { valid: false, reason: "invalid_key", status: 401, body: r.body };
  if (r.status === 403) return { valid: false, reason: "forbidden", status: 403, body: r.body };
  if (r.status === 0) return { valid: null, reason: "network", body: r.body };
  return { valid: null, reason: "unexpected", status: r.status, body: r.body };
}
