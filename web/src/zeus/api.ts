/** ZEUS 外壳 API 封装：失败一律抛错，不吞异常（规范 §10.2 错误如实显示）。 */

import { getToken } from "../api.js";
import type {
  CatalogMode,
  DshHostStatus,
  GeneralSettings,
  InstalledBundle,
  MagpieTestResult,
  ModelSettings,
  PanelRegistryEntry,
  ZeusWork,
} from "./types.js";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getToken();
  const response = await fetch(path, {
    ...init,
    headers: {
      // 无 body 的 POST 不携带 JSON content-type，避免 Fastify 空 JSON 体校验 400
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  const body = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string } & T;
  if (!response.ok || body.ok === false) {
    throw new Error(body.error || `请求失败（HTTP ${response.status}）`);
  }
  return body;
}

export interface CatalogResponse {
  modes: CatalogMode[];
  registryAt: string | null;
  registrySource: "runtime" | "static" | "none";
  scaleTestCount: number;
}

export const zeusApi = {
  async modes(scaleTest = 0): Promise<CatalogResponse> {
    const query = scaleTest > 0 ? `?scaleTest=${scaleTest}` : "";
    return request<CatalogResponse>(`/api/zeus/modes${query}`);
  },
  async pin(modeId: string, pinned: boolean): Promise<void> {
    await request(`/api/zeus/modes/${encodeURIComponent(modeId)}/pin`, {
      method: "POST",
      body: JSON.stringify({ pinned }),
    });
  },
  /** 恢复默认常用：清除全部固定/排序偏好，目录回到内置默认六项。 */
  async resetPinnedModes(): Promise<void> {
    await request("/api/zeus/modes/preferences", { method: "DELETE" });
  },
  async reorder(order: string[]): Promise<void> {
    await request("/api/zeus/modes/reorder", {
      method: "POST",
      body: JSON.stringify({ order }),
    });
  },
  async setVisibility(modeId: string, hidden: boolean): Promise<void> {
    await request(`/api/zeus/modes/${encodeURIComponent(modeId)}/visibility`, {
      method: "POST",
      body: JSON.stringify({ hidden }),
    });
  },
  async works(modeId?: string): Promise<{ works: ZeusWork[] }> {
    const query = modeId ? `?modeId=${encodeURIComponent(modeId)}` : "";
    return request<{ works: ZeusWork[] }>(`/api/zeus/works${query}`);
  },
  async createWork(input: {
    modeId: string;
    title?: string;
    artifactRef?: Record<string, unknown> | null;
  }): Promise<{ work: ZeusWork }> {
    return request<{ work: ZeusWork }>("/api/zeus/works", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  async work(id: string): Promise<{ work: ZeusWork }> {
    return request<{ work: ZeusWork }>(`/api/zeus/works/${encodeURIComponent(id)}`);
  },
  async patchWork(
    id: string,
    patch: { title?: string; draft?: string; viewState?: Record<string, unknown> },
  ): Promise<{ work: ZeusWork }> {
    return request<{ work: ZeusWork }>(`/api/zeus/works/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },
  async touchWork(id: string): Promise<void> {
    await request(`/api/zeus/works/${encodeURIComponent(id)}/opened`, { method: "POST" });
  },
  /** 创建副本：同模式独立新工作（草稿/视图状态随行）。 */
  async duplicateWork(id: string): Promise<{ work: ZeusWork }> {
    return request<{ work: ZeusWork }>(`/api/zeus/works/${encodeURIComponent(id)}/duplicate`, {
      method: "POST",
    });
  },
  async dsh(): Promise<{
    host: DshHostStatus;
    registry: { reportedAt: string | null; panels: PanelRegistryEntry[] };
    bundles: InstalledBundle[];
  }> {
    return request("/api/zeus/dsh");
  },
  async startDsh(): Promise<{ url: string | null; host: DshHostStatus }> {
    return request("/api/zeus/dsh/start", { method: "POST" });
  },
  async restartDsh(): Promise<{ url: string | null; host: DshHostStatus }> {
    return request("/api/zeus/dsh/restart", { method: "POST" });
  },
  async settings<K extends "general" | "model">(
    key: K,
  ): Promise<{ value: K extends "general" ? GeneralSettings : ModelSettings }> {
    return request(`/api/zeus/settings/${key}`);
  },
  async saveSettings<K extends "general" | "model">(
    key: K,
    value: K extends "general" ? GeneralSettings : Partial<ModelSettings>,
  ): Promise<{ value: K extends "general" ? GeneralSettings : ModelSettings }> {
    return request(`/api/zeus/settings/${key}`, {
      method: "PUT",
      body: JSON.stringify(value),
    });
  },
  async testModel(input: {
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    generate?: boolean;
  }): Promise<{ result: MagpieTestResult }> {
    return request("/api/zeus/model/test", { method: "POST", body: JSON.stringify(input) });
  },
  async applyModel(models: string[]): Promise<{ host: DshHostStatus }> {
    return request("/api/zeus/model/apply", {
      method: "POST",
      body: JSON.stringify({ models }),
    });
  },
  async mcpServers(): Promise<{
    servers: Array<{
      id: string;
      serverName: string;
      transport: "stdio" | "http";
      command?: string;
      args?: string[];
      env?: Record<string, string>;
      url?: string;
      failOnStartupError?: boolean;
    }>;
    parseError: string | null;
  }> {
    return request("/api/zeus/mcp");
  },
  async addMcpServer(spec: {
    id: string;
    serverName: string;
    transport: "stdio" | "http";
    command?: string;
    args?: string[];
    url?: string;
  }): Promise<{ note: string }> {
    return request("/api/zeus/mcp", { method: "POST", body: JSON.stringify(spec) });
  },
  async removeMcpServer(id: string): Promise<void> {
    await request(`/api/zeus/mcp/${encodeURIComponent(id)}`, { method: "DELETE" });
  },
  async testMcpServer(spec: {
    id: string;
    serverName: string;
    transport: "stdio" | "http";
    command?: string;
    args?: string[];
    url?: string;
  }): Promise<{
    result: {
      handshake: { ok: boolean; detail: string; serverInfo: string | null };
      tools: { ok: boolean; detail: string; names: string[] };
    };
  }> {
    return request("/api/zeus/mcp/test", { method: "POST", body: JSON.stringify(spec) });
  },
};
