/**
 * ZEUS 设置持久化与 DSH 模型 patch 写入（规范 V1 §7.3/§7.4）。
 * 模型设置变更 → 重写 ZEUS 档案的 cordis.patch.yml（magpie provider +
 * agent-default-model）→ 宿主重启后生效。密钥经环境变量注入宿主进程，
 * 不写入 patch 文件。
 */
import { getDb } from "../db.js";
import type { Principal } from "../auth.js";
import { dshHost } from "./dsh-host.js";
import { DEFAULT_MAGPIE_BASEURL } from "./magpie.js";
import { readPatch, upsertEntry, writePatch } from "./patch-io.js";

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
 * 受控合并：仅 upsert llm-pi-ai 与 agent-default-model 两条，
 * 其余条目（webserver / dsh-mcp-client / ui-settings…）原样保留；
 * 解析失败或写入异常时不动原文件。密钥不落盘到 patch。
 */
export function writeDshModelPatch(model: ModelSettings, models: string[]): Record<string, string> {
  const doc = readPatch();
  if (doc.parseError) throw new Error(doc.parseError);
  const baseURL = model.magpieBaseUrl.replace(/\/+$/, "") + "/v1";
  const providerModels = (models.length > 0 ? models : ["default"]).slice(0, 200).map((id) => ({ id, name: id }));
  const agentConfig: Record<string, unknown> = { provider: "magpie" };
  if (model.defaultModel) agentConfig.model = model.defaultModel;
  writePatch((entries) =>
    upsertEntry(
      upsertEntry(entries, {
        id: "llm-pi-ai",
        name: "@deepseek-ai/dsh-llm-pi-ai",
        config: {
          providers: {
            magpie: {
              displayName: "Magpie 网关",
              apiKeyEnv: "ZEUS_MAGPIE_API_KEY",
              api: "openai-completions",
              baseURL,
              models: providerModels,
              compat: {
                supportsDeveloperRole: false,
                supportsStore: false,
                maxTokensField: "max_tokens",
              },
            },
          },
        },
      }),
      { id: "agent-default-model", name: "@deepseek-ai/dsh-agent-default-model", config: agentConfig },
    ),
  );
  return process.env.ZEUS_MAGPIE_API_KEY ? { ZEUS_MAGPIE_API_KEY: process.env.ZEUS_MAGPIE_API_KEY } : {};
}

/** 应用模型设置到宿主（写 patch + 重启 + 注入密钥环境）。 */
export async function applyModelToHost(model: ModelSettings, models: string[]): Promise<void> {
  const env = writeDshModelPatch(model, models);
  dshHost.setEnv(env);
  await dshHost.restart();
}
