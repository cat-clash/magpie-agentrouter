// magpie-agentrouter 入口
// 结构参考：cat-clash/magpie-marvis 的 index.mjs（config / auth / provider 三段式）
// 文档依据：https://usemagpie.ai/docs/zh/plugins

import { configHook, authHooks, providerModels } from "./src/hooks.mjs";
import {
  PROVIDER,
  PROVIDER_NAME,
  BASE_ROOT,
  BASE_V1,
  staticModels,
  DEFAULT_MODEL
} from "./src/constants.mjs";
import { catalogue, familyOf, baseFor } from "./src/models.mjs";

/**
 * magpie 插件入口：导出 async 函数，返回钩子集合。
 * @param {object} input 宿主上下文（保留签名兼容）
 * @param {object} options 插件选项
 */
export const AgentRouterPlugin = async (input, options = {}) => {
  return {
    // config 钩子：声明供应商与默认模型目录
    config: configHook(),

    // auth 钩子：API Key 登录、请求注入、额度、签到
    auth: authHooks(input, options),

    // provider 钩子：models 为函数时按账号动态解析，失败回落 config 里的静态目录
    provider: {
      id: PROVIDER,
      models: async (provider, ctx) => providerModels(provider, ctx)
    }
  };
};

// magpie / OpenCode 以命名导出发现插件；default 保留以兼容其他加载方式。
export default AgentRouterPlugin;

export const _internal = {
  PROVIDER,
  PROVIDER_NAME,
  BASE_ROOT,
  BASE_V1,
  staticModels,
  DEFAULT_MODEL,
  catalogue,
  familyOf,
  baseFor
};
