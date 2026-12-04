/**
 * ZEUS 动态模式目录（规范 V1 §2/§5.2/§9.2/附录A）。
 * 目录由三路真实来源合并：
 *  1) 内置适配器：首批六个模式的展示元数据（panelKey 来自各插件真实注册的 main 槽 key）；
 *  2) 运行时注册表：zeus-bridge 在 DSH 客户端运行时上报的 entriesOfSlot('main')；
 *  3) 静态扫描：读取 ZEUS 档案中真实安装的 bundle（dsh.client.platform=web），
 *     提取其 client 源里的面板 key 作为兜底。
 * 外壳不包含六项固定枚举判断：任何未在内置适配器中的运行时面板都会生成
 * 通用外部模式进入目录（T06 第七外部模式路径）。
 */
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { zeusDshHome, fetchPanelRegistry } from "./dsh-host.js";

export type LaunchKind = "document" | "workspace" | "singleInstance";

export interface ZeusModeAdapter {
  modeId: string;
  displayName: string;
  brandName?: string;
  description: string;
  aliases: string[];
  keywords: string[];
  categoryId: string;
  icon: string;
  panelKey: string;
  sourcePluginId?: string;
  launchKind: LaunchKind;
  /** 支持的操作集合（附录A capabilities） */
  capabilities: {
    create: boolean;
    continueWork: boolean;
    copy: boolean;
    export: boolean;
    multiInstance: boolean;
  };
  /** 进入该模式所需的额外依赖说明（缺依赖时展示，不阻断注册状态本身） */
  dependencyNote?: string;
}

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
  capabilities: ZeusModeAdapter["capabilities"];
  dependencyNote: string | null;
  availability: "ready" | "notInstalled";
  external: boolean;
  pinned: boolean;
  pinOrder: number | null;
  hidden: boolean;
}

/** 首批六个模式。panelKey 为各插件在 DSH main 槽真实注册的 key（见 dsh-plugin 各包的 client）。 */
export const BUILTIN_ADAPTERS: ZeusModeAdapter[] = [
  {
    modeId: "ppt",
    displayName: "PPT",
    brandName: "URANIA",
    description: "页面缩略图、可编辑演示稿、放映与导出",
    aliases: ["urania", "designcraft", "幻灯片", "演示", "slides"],
    keywords: ["ppt", "演示稿", "幻灯", "答辩", "汇报", "设计"],
    categoryId: "creation",
    icon: "presentation",
    panelKey: "designcraft",
    sourcePluginId: "designcraft",
    launchKind: "document",
    capabilities: { create: true, continueWork: true, copy: true, export: true, multiInstance: true },
  },
  {
    modeId: "research",
    displayName: "科研",
    brandName: "METIS",
    description: "资料库、来源核对、研究过程与稿件",
    aliases: ["metis", "学术", "论文", "文献"],
    keywords: ["科研", "论文", "文献", "综述", "引用", "学术"],
    categoryId: "research",
    icon: "research",
    panelKey: "metis-academic",
    sourcePluginId: "metis-academic-preset",
    launchKind: "workspace",
    capabilities: { create: true, continueWork: true, copy: false, export: true, multiInstance: true },
    dependencyNote: "需要 Python 环境（DSH 运行时自带）",
  },
  {
    modeId: "competition",
    displayName: "竞赛项目",
    brandName: "ARES",
    description: "赛事要求、项目材料、缺件检查与提交包",
    aliases: ["ares", "竞赛", "比赛", "挑战杯"],
    keywords: ["竞赛", "比赛", "参赛", "提交", "路演"],
    categoryId: "competition",
    icon: "trophy",
    panelKey: "ares-workbench",
    sourcePluginId: "ares",
    launchKind: "workspace",
    capabilities: { create: true, continueWork: true, copy: true, export: true, multiInstance: true },
    dependencyNote: "部分校验脚本需要 Python 环境",
  },
  {
    modeId: "simulation",
    displayName: "社会仿真",
    brandName: "POROS",
    description: "场景、参数、运行控制、回放与实验报告",
    aliases: ["poros", "大衍", "dayan", "仿真", "模拟"],
    keywords: ["仿真", "模拟", "社会", "推演", "agent", "扩散"],
    categoryId: "simulation",
    icon: "simulat",
    panelKey: "dayan",
    sourcePluginId: "dayan",
    launchKind: "workspace",
    capabilities: { create: true, continueWork: true, copy: false, export: true, multiInstance: true },
    dependencyNote: "进入仿真需要启动本地仿真服务（模式内提供启动入口）",
  },
  {
    modeId: "feed",
    displayName: "信息流",
    brandName: "MERCURY",
    description: "来源、条目、原文、摘要与简报",
    aliases: ["mercury", "资讯", "新闻", "订阅"],
    keywords: ["信息流", "新闻", "资讯", "订阅", "简报", "热点"],
    categoryId: "information",
    icon: "discover",
    panelKey: "mercury",
    sourcePluginId: "mercury",
    launchKind: "workspace",
    capabilities: { create: true, continueWork: true, copy: false, export: true, multiInstance: true },
  },
  {
    modeId: "modeling",
    displayName: "数学建模",
    brandName: "COEUS",
    description: "公式、数据、参数、求解与验证结果",
    aliases: ["coeus", "建模", "红都门学", "拟合", "求解"],
    keywords: ["建模", "数学", "求解", "拟合", "优化", "验证"],
    categoryId: "modeling",
    icon: "model",
    panelKey: "hongdu-menxue",
    sourcePluginId: "hongdu-menxue",
    launchKind: "workspace",
    capabilities: { create: true, continueWork: true, copy: false, export: true, multiInstance: true },
    dependencyNote: "求解后端需要 Python 环境（首次进入时自动准备）",
  },
];


/** 外部模式的自声明（§4 模式声明协议）：由插件 package.json 的 zeus.mode 提供。 */
export interface ModeDeclaration {
  launchKind?: LaunchKind;
  multiInstance?: boolean;
  availability?: CatalogMode["availability"];
  dependencyNote?: string;
}

interface StaticScanResult {
  /** panelKey → {plugin, version, declaration} */
  panels: Map<string, { plugin: string; version: string | null; declaration: ModeDeclaration | null }>;
}

/**
 * 静态扫描 ZEUS 档案：读取 profile package.json 的 dsh.profile.bundles 与
 * profile node_modules 下各 bundle 的真实 client 源，提取 main 槽注册 key。
 * 只读真实安装文件，不联网；解析失败按未安装处理。
 */
export function scanInstalledPanels(): StaticScanResult {
  const result: StaticScanResult = { panels: new Map() };
  let profileDir: string;
  try {
    profileDir = path.join(zeusDshHome(), "profiles", process.env.ZEUS_DSH_PROFILE || "zeus");
  } catch {
    return result;
  }
  const pkgPath = path.join(profileDir, "package.json");
  if (!existsSync(pkgPath)) return result;
  let bundles: string[] = [];
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
      dsh?: { profile?: { bundles?: string[] } };
    };
    bundles = pkg.dsh?.profile?.bundles ?? [];
  } catch {
    return result;
  }
  for (const bundle of bundles) {
    if (bundle.startsWith("@deepseek-ai/dsh-base") || bundle.startsWith("@deepseek-ai/dsh-web-app"))
      continue;
    const dir = path.join(profileDir, "node_modules", bundle);
    const manifestPath = path.join(dir, "package.json");
    if (!existsSync(manifestPath)) continue;
    let manifest: {
      name?: string;
      version?: string;
      exports?: Record<string, string | { default?: string }>;
      dsh?: { client?: { platform?: string } };
      zeus?: { mode?: ModeDeclaration };
    };
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch {
      continue;
    }
    if (manifest.dsh?.client?.platform !== "web") continue;
    const pluginName = manifest.name || bundle;
    const version = manifest.version ?? null;
    // client 源中 main 槽注册的 key（字面量提取；运行时注册表会覆盖此兜底）
    const clientEntry = manifest.exports?.["./client"];
    const clientPathRel =
      typeof clientEntry === "string" ? clientEntry : clientEntry?.default ?? null;
    if (!clientPathRel || typeof clientPathRel !== "string") continue;
    const clientPath = path.join(dir, clientPathRel);
    if (!existsSync(clientPath)) continue;
    try {
      const source = readFileSync(clientPath, "utf8");
      // 面板注册两种形态都要认（实测）：main 槽 register({name:'main',key:X})
      // 与 sidebar.panellist 槽 register({name:'sidebar.panellist',id:X})——后者是
      // designcraft/hongdu 等侧栏型插件的唯一声明处；children 子槽仍不认。
      const regex = /register\(\s*\{\s*name:\s*['"](?:main|sidebar\.panellist)['"]\s*,\s*(?:key|id):\s*(['"]([A-Za-z0-9._-]+)['"]|([A-Za-z_$][\w$]*))/g;
      let match: RegExpExecArray | null;
      const keys = new Set<string>();
      while ((match = regex.exec(source))) {
        const literal = match[2];
        if (literal) keys.add(literal);
        else if (match[3]) {
          // 常量来源：支持 `const X = 'k'` 与多声明符 `const A=1, X='k'` 等写法
          const name = match[3]!;
          const decl = source.match(new RegExp(`\\b${name}\\s*=\\s*['"]([^'"]+)['"]`));
          if (decl?.[1]) keys.add(decl[1]);
        }
      }
      for (const key of keys) {
        if (!result.panels.has(key))
          result.panels.set(key, { plugin: pluginName, version, declaration: manifest.zeus?.mode ?? null });
      }
    } catch {
      continue;
    }
  }
  return result;
}

export interface ModePreferenceRow {
  modeId: string;
  pinned: boolean;
  pinOrder: number | null;
  hidden: boolean;
  categoryOverride: string | null;
}

export interface InstalledBundle {
  name: string;
  version: string | null;
  hasClient: boolean;
  bundle: boolean;
  linkTarget: string | null;
}

/** 读取 ZEUS 档案真实安装的依赖清单（含 link 目标），供扩展管理展示。 */
export function listInstalledBundles(): InstalledBundle[] {
  const out: InstalledBundle[] = [];
  let profileDir: string;
  try {
    profileDir = path.join(zeusDshHome(), "profiles", process.env.ZEUS_DSH_PROFILE || "zeus");
  } catch {
    return out;
  }
  const pkgPath = path.join(profileDir, "package.json");
  if (!existsSync(pkgPath)) return out;
  let pkg: { dependencies?: Record<string, string>; dsh?: { profile?: { bundles?: string[] } } };
  try {
    pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  } catch {
    return out;
  }
  for (const [name, spec] of Object.entries(pkg.dependencies ?? {})) {
    const dir = path.join(profileDir, "node_modules", name);
    const manifestPath = path.join(dir, "package.json");
    let version: string | null = null;
    let hasClient = false;
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
        version?: string;
        exports?: Record<string, string | { default?: string }>;
        dsh?: { bundle?: unknown };
      };
      version = manifest.version ?? null;
      hasClient = Boolean(manifest.exports?.["./client"]);
      out.push({
        name,
        version,
        hasClient,
        bundle: manifest.dsh?.bundle !== undefined,
        linkTarget: spec.startsWith("link:") ? spec.slice(5) : null,
      });
    } catch {
      out.push({ name, version: null, hasClient: false, bundle: false, linkTarget: spec.startsWith("link:") ? spec.slice(5) : null });
    }
  }
  return out;
}

/**
 * 合并目录：内置适配器 + 运行时注册表 + 静态扫描 + 用户偏好。
 * 搜索在目录完成后的前端进行（数据量 ≤ 数百条，本地字符串匹配）。
 */
export async function buildCatalog(
  prefs: ModePreferenceRow[],
): Promise<{ modes: CatalogMode[]; registryAt: string | null; registrySource: "runtime" | "static" | "none" }> {
  const [registry, staticScan] = await Promise.all([fetchPanelRegistry(), Promise.resolve(scanInstalledPanels())]);
  const prefByMode = new Map(prefs.map((p) => [p.modeId, p]));

  // 内置模式的默认固定是**每模式独立**的临时默认（§2.1）：某模式没有用户偏好
  // 记录时按首批默认固定（稳定顺序 = 内置适配器声明顺序）；用户一旦固定/取消
  // 该模式（产生该模式的偏好记录），以该模式的记录为准——其余未调整过的模式
  // 仍保留默认固定，不会被一条偏好清空。
  const virtualDefaults = new Map<string, { pinned: boolean; pinOrder: number }>(
    BUILTIN_ADAPTERS.map((adapter, index) => [adapter.modeId, { pinned: true, pinOrder: index + 1 }]),
  );

  const runtimeKeys = new Set(registry.panels.map((p) => p.key));
  const staticKeys = new Set(staticScan.panels.keys());
  const registrySource: "runtime" | "static" | "none" =
    runtimeKeys.size > 0 ? "runtime" : staticKeys.size > 0 ? "static" : "none";

  const labelByKey = new Map(registry.panels.map((p) => [p.key, p.label]));

  const modes: CatalogMode[] = [];
  const prefOf = (modeId: string): ModePreferenceRow | undefined => {
    const row = prefByMode.get(modeId);
    if (row) return row;
    const fallback = virtualDefaults?.get(modeId);
    return fallback
      ? {
          modeId,
          pinned: fallback.pinned,
          pinOrder: fallback.pinOrder,
          hidden: false,
          categoryOverride: null,
        }
      : undefined;
  };
  for (const adapter of BUILTIN_ADAPTERS) {
    const installed = runtimeKeys.has(adapter.panelKey) || staticKeys.has(adapter.panelKey);
    const staticInfo = staticScan.panels.get(adapter.panelKey);
    const pref = prefOf(adapter.modeId);
    modes.push({
      modeId: adapter.modeId,
      displayName: adapter.displayName,
      brandName: adapter.brandName ?? null,
      description: adapter.description,
      aliases: adapter.aliases,
      keywords: adapter.keywords,
      categoryId: pref?.categoryOverride || adapter.categoryId,
      icon: adapter.icon,
      panelKey: adapter.panelKey,
      sourcePluginId: adapter.sourcePluginId ?? staticInfo?.plugin ?? null,
      sourceVersion: staticInfo?.version ?? null,
      launchKind: adapter.launchKind,
      capabilities: adapter.capabilities,
      dependencyNote: adapter.dependencyNote ?? null,
      availability: installed ? "ready" : "notInstalled",
      external: false,
      pinned: pref?.pinned ?? false,
      pinOrder: pref?.pinOrder ?? null,
      hidden: pref?.hidden ?? false,
    });
    prefByMode.delete(adapter.modeId);
  }

  // 外部模式：运行时/静态注册里出现、但内置适配器未覆盖的面板。
  // DSH 内建面板（会话/插件管理/计划任务等）属于宿主内部面板，不生成模式卡片（§5.2）。
  const externalKeys = new Set<string>([...runtimeKeys, ...staticKeys]);
  for (const adapter of BUILTIN_ADAPTERS) externalKeys.delete(adapter.panelKey);
  const builtinPanelKeys = new Set([
    "conversation",
    "plugins",
    "schedules",
    "settings",
    "terminal",
    "files",
    "workbench",
  ]);
  for (const key of externalKeys) {
    if (key === "zeus" || key === "zeus-bridge" || builtinPanelKeys.has(key)) continue;
    const modeId = `ext-${key}`;
    const staticInfo = staticScan.panels.get(key);
    // 模式行为由插件自声明决定（§4 声明协议），缺省才用保守默认
    const decl = staticInfo?.declaration ?? null;
    const pref = prefOf(modeId);
    modes.push({
      modeId,
      displayName: labelByKey.get(key) || staticInfo?.plugin || key,
      brandName: null,
      description: "由外部插件注册的原生专业界面",
      aliases: [key],
      keywords: [key, staticInfo?.plugin ?? ""].filter(Boolean),
      categoryId: pref?.categoryOverride || "other",
      icon: "extension",
      panelKey: key,
      sourcePluginId: staticInfo?.plugin ?? null,
      sourceVersion: staticInfo?.version ?? null,
      launchKind: decl?.launchKind ?? "workspace",
      capabilities: {
        create: true,
        continueWork: true,
        copy: false,
        export: false,
        multiInstance: decl?.multiInstance ?? true,
      },
      dependencyNote: decl?.dependencyNote ?? null,
      availability: decl?.availability ?? "ready",
      external: true,
      pinned: pref?.pinned ?? false,
      pinOrder: pref?.pinOrder ?? null,
      hidden: pref?.hidden ?? false,
    });
    prefByMode.delete(modeId);
  }

  // 稳定排序：常用区在前端按 pinOrder；目录默认按显示名（zh 区域语义由前端 collator 处理）+ modeId
  modes.sort((a, b) => (a.displayName === b.displayName ? a.modeId.localeCompare(b.modeId) : a.displayName.localeCompare(b.displayName, "zh-Hans-CN")));
  return { modes, registryAt: registry.reportedAt, registrySource };
}
