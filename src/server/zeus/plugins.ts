/**
 * 内置插件装配（规范 V1 §4「内置 DSH，不借用开发机目录」）。
 * ZEUS 专属插件（zeus / zeus-bridge / zeus-seventh-mode）随安装包分发在
 * dsh-plugin/ 下；宿主启动前把它们 junction 装入 DSH 档案的
 * profiles/<profile>/node_modules，并在 package.json 里登记依赖与 bundles，
 * 保证干净机器上不需要任何开发目录即可装载。
 */
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { zeusDshHome } from "./dsh-host.js";

/** 随包分发的 ZEUS 专属插件（zeus-bridge 为外壳核心依赖）。 */
export const ZEUS_BUILTIN_PLUGINS = ["zeus", "zeus-bridge", "zeus-seventh-mode"] as const;

export interface PluginInstallResult {
  linked: string[];
  present: string[];
  missing: string[];
}

/** 插件源目录：安装包 workspace 内 dsh-plugin/（开发环境即仓库内 dsh-plugin/）。 */
export function zeusPluginSourceDir(): string {
  return process.env.ZEUS_PLUGIN_SOURCE || path.join(process.cwd(), "dsh-plugin");
}

function profileDir(): string {
  return path.join(zeusDshHome(), "profiles", process.env.ZEUS_DSH_PROFILE || "zeus");
}

interface ProfilePackage {
  name?: string;
  private?: boolean;
  dependencies?: Record<string, string>;
  dsh?: { profile?: { bundles?: string[] } };
  [key: string]: unknown;
}

/** 把内置插件 junction 进档案 node_modules，并登记 dependencies 与 bundles。幂等。 */
export function ensureZeusPlugins(): PluginInstallResult {
  const result: PluginInstallResult = { linked: [], present: [], missing: [] };
  const sourceDir = zeusPluginSourceDir();
  const dir = profileDir();
  const modulesDir = path.join(dir, "node_modules");
  mkdirSync(modulesDir, { recursive: true });

  const packageFile = path.join(dir, "package.json");
  let pkg: ProfilePackage = { name: `dsh-profile-${process.env.ZEUS_DSH_PROFILE || "zeus"}`, private: true };
  if (existsSync(packageFile)) {
    try {
      pkg = JSON.parse(readFileSync(packageFile, "utf8")) as ProfilePackage;
    } catch {
      // package.json 损坏时重建骨架（node_modules 里的 junction 保留）
      pkg = { name: `dsh-profile-${process.env.ZEUS_DSH_PROFILE || "zeus"}`, private: true };
    }
  }
  pkg.dependencies ??= {};
  pkg.dsh ??= { profile: { bundles: [] } };
  pkg.dsh.profile ??= { bundles: [] };
  let bundlesChanged = false;

  for (const name of ZEUS_BUILTIN_PLUGINS) {
    const source = path.join(sourceDir, name);
    if (!existsSync(path.join(source, "package.json"))) {
      result.missing.push(name);
      continue;
    }
    const link = path.join(modulesDir, name);
    const already = existsSync(path.join(link, "package.json"));
    if (!already) {
      // Windows junction 不需要管理员权限；目标始终指向随包源目录
      symlinkSync(source, link, "junction");
      result.linked.push(name);
    } else {
      result.present.push(name);
    }
    const dependencyRef = `link:${source}`;
    if (pkg.dependencies[name] !== dependencyRef) {
      pkg.dependencies[name] = dependencyRef;
      bundlesChanged = true;
    }
    const bundles = pkg.dsh!.profile!.bundles!;
    if (!bundles.includes(name)) {
      // zeus-bridge 紧跟基础 bundle，其余按传入顺序追加
      const bridgeIndex = name === "zeus-bridge" ? Math.min(2, bundles.length) : bundles.length;
      bundles.splice(bridgeIndex, 0, name);
      bundlesChanged = true;
    }
  }

  if (result.missing.length === ZEUS_BUILTIN_PLUGINS.length) {
    throw new Error(`内置插件源目录缺失（${sourceDir}）：安装包不完整或 ZEUS_PLUGIN_SOURCE 配置错误`);
  }
  if (result.linked.length > 0 || bundlesChanged) {
    writeFileSync(packageFile, JSON.stringify(pkg, null, 2) + "\n", "utf8");
  }
  return result;
}
