// AgentRouter 站点常量。所有端点均来自实测与官方文档：
//   OpenAI 兼容 : https://agentrouter.org/v1        （/chat/completions、/responses、/models）
//   Anthropic 兼容: https://agentrouter.org         （/messages，不带 /v1）
//   文档: https://agentrouter.org/docs/claude-code.html / docs/codex.html

export const PROVIDER = "agentrouter";
export const PROVIDER_NAME = "AgentRouter";

export const BASE_ROOT = "https://agentrouter.org";
export const BASE_V1 = "https://agentrouter.org/v1";

// 静态兜底目录：站点模型是动态上下线的，动态拉取失败时才用这份
export const staticModels = [
  { id: "gpt-6-astra", family: "openai", name: "GPT-6 Astra" },
  { id: "gpt-5.6-sol", family: "openai", name: "GPT-5.6 Sol" },
  { id: "claude-opus-5", family: "anthropic", name: "Claude Opus 5" },
  { id: "claude-opus-4-8", family: "anthropic", name: "Claude Opus 4.8" },
  { id: "glm-5.3", family: "both", name: "GLM-5.3" },
  { id: "deepseek-v4-flash", family: "both", name: "DeepSeek V4 Flash" }
];

export const DEFAULT_MODEL = "claude-opus-5";

// 站点 Turnstile 与邮箱验证均为关闭状态（/api/status 实测），注册侧只剩 OAuth 通道；
// 插件侧只需要 API Key，与本文件无关，保留注释供排查使用。
export const SITE_FACTS = {
  emailVerification: false,
  turnstile: false,
  passwordRegisterClosed: true
};
