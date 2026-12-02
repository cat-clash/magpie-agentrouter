// 签到 outcome 契约测试：全部离线，禁止碰真实站点或真实 Key。
import assert from "node:assert/strict";
import test from "node:test";

import plugin from "../index.mjs";

const ctx = await plugin({}, {});
const checkin = ctx.auth.agentrouter.checkin;
const getAuth = async () => ({ type: "api", key: "sk-test-only" });

function mockFetch(status, body) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
  return () => { globalThis.fetch = original; };
}

test("首次签到成功 → claimed，并保留上游文案", async () => {
  const restore = mockFetch(200, { success: true, message: "签到成功 +100 积分", data: { credit: 100 } });
  try {
    const r = await checkin(getAuth);
    assert.equal(r.outcome, "claimed");
    assert.equal(r.credit, 100);
    assert.match(r.message, /签到成功/);
  } finally { restore(); }
});

test("当天重复签到 → done，不是 failed", async () => {
  const restore = mockFetch(200, { success: false, message: "今天已经签到过了" });
  try {
    const r = await checkin(getAuth);
    assert.equal(r.outcome, "done");
  } finally { restore(); }
});

test("站点未开放签到 → inactive，宿主不会无意义重试", async () => {
  const restore = mockFetch(404, { success: false, message: "not found" });
  try {
    const r = await checkin(getAuth);
    assert.equal(r.outcome, "inactive");
  } finally { restore(); }
});

test("需要人机验证 → captcha，保留可操作提示", async () => {
  const restore = mockFetch(403, { success: false, message: "captcha verification required" });
  try {
    const r = await checkin(getAuth);
    assert.equal(r.outcome, "captcha");
  } finally { restore(); }
});

test("网络/服务错误 → failed，允许宿主当天重试", async () => {
  const restore = mockFetch(503, { success: false, message: "upstream unavailable" });
  try {
    const r = await checkin(getAuth);
    assert.equal(r.outcome, "failed");
  } finally { restore(); }
});

test("无 Key → failed，且不发出请求", async () => {
  let called = false;
  const original = globalThis.fetch;
  globalThis.fetch = async () => { called = true; throw new Error("must not fetch"); };
  try {
    const r = await checkin(async () => ({ type: "api" }));
    assert.equal(r.outcome, "failed");
    assert.equal(called, false);
  } finally { globalThis.fetch = original; }
});
