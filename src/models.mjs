// 模型目录：把 agentrouter 的模型名映射成 magpie / opencode 的模型定义。
// 关键点——两类协议要分开走：
//   claude-* 走 Anthropic 协议，base 为 https://agentrouter.org（不带 /v1）
//   其余走 OpenAI 兼容协议，base 为 https://agentrouter.org/v1
// loader 因此**不返回 baseURL**，把 base 的选择权交给模型级 provider.api。

import { BASE_ROOT, BASE_V1, staticModels, DEFAULT_MODEL } from "./constants.mjs";

export function familyOf(id) {
  if (/^claude/i.test(id)) return "anthropic";
  return "openai";
}

export function modelSpec(id, { family } = {}) {
  const fam = family || familyOf(id);
  const isAnthropic = fam === "anthropic";
  return {
    id,
    name: id,
    provider: isAnthropic
      ? { npm: "@ai-sdk/anthropic", api: BASE_ROOT }
      : { npm: "@ai-sdk/openai-compatible", api: BASE_V1 },
    // 站点未公开上下文长度，按各家族保守值标注，避免上层误判
    limit: { context: isAnthropic ? 200000 : 400000, output: 64000 },
    cost: { input: 0, output: 0 },
    options: { family: fam }
  };
}

export function catalogue(ids) {
  const list = (ids && ids.length ? ids : staticModels.map((m) => m.id)).slice();
  const map = {};
  for (const id of list) {
    if (typeof id !== "string" || !id) continue;
    const known = staticModels.find((m) => m.id === id);
    map[id] = modelSpec(id, { family: known?.family });
    if (map[id].options.family === "both") {
      // 同时支持两种协议的模型（glm / deepseek）默认走 OpenAI 兼容，稳定优先
      map[id].provider = { npm: "@ai-sdk/openai-compatible", api: BASE_V1 };
    }
  }
  if (!map[DEFAULT_MODEL]) map[DEFAULT_MODEL] = modelSpec(DEFAULT_MODEL);
  return map;
}

export function baseFor(id) {
  return familyOf(id) === "anthropic" ? BASE_ROOT : BASE_V1;
}
