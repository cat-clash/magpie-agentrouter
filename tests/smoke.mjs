// 离线自检：不联网也能验证插件骨架是否正确。
//   node tests/smoke.mjs
// 覆盖：入口导出、config 结构、auth 钩子必填项、模型协议分流、loader 不返回 baseURL。

import assert from "node:assert/strict";
import plugin, { _internal } from "../index.mjs";
import { familyOf, catalogue, baseFor } from "../src/models.mjs";
import { authHeaders } from "../src/http.mjs";
import { BASE_ROOT, BASE_V1, PROVIDER } from "../src/constants.mjs";

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push(["PASS", name]);
  } catch (err) {
    results.push(["FAIL", name + " :: " + (err?.message || err)]);
  }
}

const ctx = await plugin({}, {});

check("provider id 一致", () => assert.equal(_internal.PROVIDER, PROVIDER));

check("返回 config / auth / provider 三钩子", () => {
  assert.ok(ctx.config, "config 缺失");
  assert.ok(ctx.auth, "auth 缺失");
  assert.ok(ctx.provider, "provider 缺失");
});

check("config 声明 provider 与 models", () => {
  const p = ctx.config.provider[PROVIDER];
  assert.ok(p, "config.provider.agentrouter 缺失");
  assert.ok(Object.keys(p.models).length > 0, "models 为空");
  assert.equal(p.api, BASE_V1);
});

check("auth 钩子含 methods / loader / usage", () => {
  const a = ctx.auth[PROVIDER];
  assert.ok(Array.isArray(a.methods) && a.methods.length > 0, "methods 空");
  assert.equal(a.methods[0].type, "api");
  assert.equal(typeof a.loader, "function");
  assert.equal(typeof a.usage, "function");
  assert.equal(typeof a.checkin, "function");
});

check("provider 钩子暴露 models 函数", () => {
  assert.equal(typeof ctx.provider.models, "function");
});

check("claude 走 Anthropic 基址（无 /v1）", () => {
  assert.equal(familyOf("claude-opus-5"), "anthropic");
  assert.equal(baseFor("claude-opus-5"), BASE_ROOT);
  assert.ok(!baseFor("claude-opus-5").endsWith("/v1"));
});

check("gpt / glm / deepseek 走 OpenAI 兼容基址", () => {
  for (const id of ["gpt-6-astra", "glm-5.3", "deepseek-v4-flash"]) {
    assert.equal(baseFor(id), BASE_V1, id);
  }
});

check("catalogue 给每个模型挂 provider.npm", () => {
  const map = catalogue(["claude-opus-5", "gpt-6-astra", "unknown-model"]);
  assert.equal(map["claude-opus-5"].provider.npm, "@ai-sdk/anthropic");
  assert.equal(map["gpt-6-astra"].provider.npm, "@ai-sdk/openai-compatible");
  assert.ok(map["unknown-model"], "未知模型也应生成条目");
  for (const spec of Object.values(map)) {
    assert.ok(spec.provider.api, "缺少 api");
    assert.ok(spec.limit.context > 0, "缺少 limit");
  }
});

check("catalogue 空输入回落静态目录且含默认模型", () => {
  const map = catalogue([]);
  assert.ok(map[_internal.DEFAULT_MODEL], "默认模型缺失");
});

check("loader 不返回 baseURL（协议分流前提）", async () => {
  // loader 是 async，这里只校验其返回值来源不含 baseURL 字段声明
  const src = String(ctx.auth[PROVIDER].loader);
  assert.ok(!/baseURL\s*:/.test(src), "loader 不应硬编码 baseURL");
});

check("apiKey 同时注入 Bearer 与 x-api-key", () => {
  const h = authHeaders("sk-test");
  assert.equal(h.get("authorization"), "Bearer sk-test");
  assert.equal(h.get("x-api-key"), "sk-test");
  assert.ok(h.get("user-agent").includes("magpie-agentrouter"));
});

let failed = 0;
for (const [state, line] of results) {
  if (state === "FAIL") failed++;
  console.log(`${state}  ${line}`);
}
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
