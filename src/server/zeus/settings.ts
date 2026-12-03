/**
 * ZEUS 设置持久化与 DSH 模型 patch 写入（规范 V1 §7.3/§7.4）。
 * 模型设置变更 → 重写 ZEUS 档案的 cordis.patch.yml（magpie provider +
 * agent-default-model）→ 宿主重启后生效。密钥经环境变量注入宿主进程，
 * 不写入 patch 文件。
 */
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { getDb } from "../db.js";
import type { Principal } from "../auth.js";
import { zeusDshHome, dshHost } from "./dsh-host.js";
import { DEFAULT_MAGPIE_BASEURL } from "./magpie.js";

export type ZeusSettingsKey = "general" | "model" | "files" | "extensions" | "about";

export interface GeneralSettings {
  theme: "system" | "light" | "dark";
  fontSize: "standard" | "large";
  newWorkOpenMode: "window" | "tab";
  closeRunningWork: "background" | "ask";
  restoreOnStart: boolean;
}

export interface ModelSettings {
  magpieBaseUrl: string;
  defaultModel: string | null;
  /** 是否已把 Magpie 写入 DSH 档案并重启宿主 */
  appliedToHost: boolean;
  lastTestAt: string | null;
  lastTestSummary: Record<string, unknown> | null;
}

export const GENERAL_DEFAULTS: GeneralSettings = {
  theme: "system",
  fontSize: "standard",
  newWorkOpenMode: "window",
  closeRunningWork: "background",
  restoreOnStart: true,
};

export const MODEL_DEFAULTS: ModelSettings = {
  magpieBaseUrl: DEFAULT_MAGPIE_BASEURL,
  defaultModel: null,
  appliedToHost: false,
  lastTestAt: null,
  lastTestSummary: null,
};

export async function readSettings<T>(p: Principal, key: ZeusSettingsKey, fallback: T): Promise<T> {
  const row = await getDb().zeusSetting.findUnique({
    where: { organizationId_userId_key: { organizationId: p.organizationId, userId: p.userId, key } },
  });
  if (!row) return fallback;
  return { ...fallback, ...(row.value as Partial<T>) };
}

export async function writeSettings<T extends object>(
  p: Principal,
  key: ZeusSettingsKey,
  value: T,
): Promise<T> {
  const db = getDb();
  const existing = await db.zeusSetting.findUnique({
    where: { organizationId_userId_key: { organizationId: p.organizationId, userId: p.userId, key } },
  });
  const merged = { ...(existing?.value as Partial<T> | undefined), ...value };
  await db.zeusSetting.upsert({
    where: { organizationId_userId_key: { organizationId: p.organizationId, userId: p.userId, key } },
    create: { organizationId: p.organizationId, userId: p.userId, key, value: merged as T },
    update: { value: merged as T },
  });
  return merged;
}

/**
 * 把模型配置写入 ZEUS 档案的 cordis.patch.yml。
 * 返回需要注入宿主进程的环境变量（密钥不落盘到 patch）。
 */
export function writeDshModelPatch(model: ModelSettings, models: string[]): Record<string, string> {
  const profileDir = path.join(zeusDshHome(), "profiles", process.env.ZEUS_DSH_PROFILE || "zeus");
  mkdirSync(profileDir, { recursive: true });
  const providerModels = (models.length > 0 ? models : ["default"])
    .slice(0, 200)
    .map(
      (id) => `          - id: ${JSON.stringify(id)}
            name: ${JSON.stringify(id)}`,
    )
    .join("\n");
  const patch = `# ZEUS 生成的模型层 patch（由设置页维护；手工改动会被下次保存覆盖）
- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      magpie:
        displayName: Magpie 网关
        apiKeyEnv: ZEUS_MAGPIE_API_KEY
        api: openai-completions
        baseURL: ${JSON.stringify(model.magpieBaseUrl.replace(/\/+$/, "") + "/v1")}
        models:
${providerModels}
        compat:
          supportsDeveloperRole: false
          supportsStore: false
          maxTokensField: max_tokens
- id: agent-default-model
  name: "@deepseek-ai/dsh-agent-default-model"
  config:
    provider: magpie
${model.defaultModel ? `    model: ${JSON.stringify(model.defaultModel)}` : "#    model: 由用户在设置中选择"}
`;
  writeFileSync(path.join(profileDir, "cordis.patch.yml"), patch, "utf8");
  return process.env.ZEUS_MAGPIE_API_KEY ? { ZEUS_MAGPIE_API_KEY: process.env.ZEUS_MAGPIE_API_KEY } : {};
}

/** 应用模型设置到宿主（写 patch + 重启 + 注入密钥环境）。 */
export async function applyModelToHost(model: ModelSettings, models: string[]): Promise<void> {
  const env = writeDshModelPatch(model, models);
  dshHost.setEnv(env);
  await dshHost.restart();
}
