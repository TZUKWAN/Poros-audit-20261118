/** ZEUS 外壳共享类型（与服务端 src/server/zeus/* 对应） */

export type LaunchKind = "document" | "workspace" | "singleInstance";

export interface CatalogMode {
  modeId: string;
  displayName: string;
  brandName: string | null;
  description: string;
  aliases: string[];
  keywords: string[];
  categoryId: string;
  icon: string;
  panelKey: string;
  sourcePluginId: string | null;
  sourceVersion: string | null;
  launchKind: LaunchKind;
  capabilities: {
    create: boolean;
    continueWork: boolean;
    copy: boolean;
    export: boolean;
    multiInstance: boolean;
  };
  dependencyNote: string | null;
  availability: "ready" | "notInstalled";
  external: boolean;
  pinned: boolean;
  pinOrder: number | null;
  hidden: boolean;
}

export interface ZeusWork {
  id: string;
  organizationId: string;
  modeId: string;
  title: string;
  status: "ACTIVE" | "ARCHIVED";
  conversationId: string | null;
  artifactRef: Record<string, unknown> | null;
  viewState: Record<string, unknown>;
  draft: string;
  stopRequested: boolean;
  lastOpenedAt: string;
  createdBy: string;
  createdAt: string;
}

export interface DshHostStatus {
  state: "stopped" | "starting" | "running" | "failed";
  url: string | null;
  pid: number | null;
  profile: string;
  dshHome: string;
  lastError: string | null;
  startedAt: number | null;
}

export interface PanelRegistryEntry {
  key: string;
  label: string | null;
  order: number | null;
  source: string;
}

export interface InstalledBundle {
  name: string;
  version: string | null;
  hasClient: boolean;
  bundle: boolean;
  linkTarget: string | null;
}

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
  appliedToHost: boolean;
  lastTestAt: string | null;
  lastTestSummary: Record<string, unknown> | null;
}

export interface MagpieTestResult {
  reachable: { ok: boolean; detail: string; ms: number };
  models: { ok: boolean; detail: string; count: number; sample: string[] };
  generation: {
    ok: boolean;
    detail: string;
    model: string | null;
    firstTokenMs: number | null;
    totalMs: number | null;
  };
}

/** 分类显示名（目录可扩展；未知分类显示原始 id） */
export const CATEGORY_LABELS: Record<string, string> = {
  creation: "创作",
  research: "研究",
  competition: "竞赛",
  simulation: "仿真",
  information: "资讯",
  modeling: "建模",
  other: "其他",
};

export function categoryLabel(id: string): string {
  return CATEGORY_LABELS[id] ?? id;
}
