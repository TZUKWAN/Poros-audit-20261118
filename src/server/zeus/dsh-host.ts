/**
 * ZEUS 专属 DSH 原生宿主管理器（规范 V1 §9.1）。
 * 以独立档案（默认 DSH_HOME=<LOCALAPPDATA>/Zeus/dsh-home, profile=zeus）启动
 * dsh 0.2.2-rc.1 的 web 栈（dsh-base + dsh-web-app + 已安装 bundle），
 * 与用户现有 DSH 桌面档案完全隔离。web GUI 的 authenticatedUrl 从
 * stdout 的 `dsh web: <url>` 行解析（printUrl 默认开启）。
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureZeusPlugins } from "./plugins.js";
import { readPatch, writePatch, type PatchEntry } from "./patch-io.js";
import { DEFAULT_MAGPIE_BASEURL } from "./magpie.js";

export type DshHostState = "stopped" | "starting" | "running" | "failed";

export interface DshHostStatus {
  state: DshHostState;
  url: string | null;
  pid: number | null;
  profile: string;
  dshHome: string;
  lastError: string | null;
  startedAt: number | null;
}

const START_TIMEOUT_MS = 180_000;
const moduleDir = path.dirname(fileURLToPath(import.meta.url));

function workspaceRoot(): string {
  // 从产物位置（dist/src/server/zeus/dsh-host.js 或 src/zeus/dsh-host.ts）向上
  // 找到包含 vendor/dsh-cli 的项目根，避免对层级数的硬编码依赖。
  let current = moduleDir;
  for (let depth = 0; depth < 8; depth += 1) {
    if (existsSync(path.join(current, "vendor", "dsh-cli", "package.json"))) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  // 兜底：环境变量指定项目根
  const override = process.env.POROS_WORKSPACE_ROOT || process.env.ZEUS_WORKSPACE_ROOT;
  if (override && existsSync(override)) return override;
  throw new Error("未找到 ZEUS 项目根（vendor/dsh-cli 缺失），可用 ZEUS_WORKSPACE_ROOT 指定");
}

export function dshCliEntry(): string {
  const override = process.env.ZEUS_DSH_CLI;
  if (override && existsSync(override)) return override;
  const candidate = path.join(
    workspaceRoot(),
    "vendor",
    "dsh-cli",
    "node_modules",
    "@deepseek-ai",
    "dsh",
    "lib",
    "bin.js",
  );
  if (!existsSync(candidate))
    throw new Error("未找到 DSH 运行入口（vendor/dsh-cli），请先执行 vendor/dsh-cli 安装步骤");
  return candidate;
}

/**
 * 解析用于运行 DSH 宿主的真实 node 二进制。
 * DSH 的原生加载器拒绝 Electron 运行时指纹（electron-as-node 不可用），
 * 因此按优先级寻找真实 node.exe：显式 env → PATH → npx 缓存 → DSH 桌面运行时。
 */
export async function resolveDshNodeBinary(): Promise<string> {
  const candidates: string[] = [];
  if (process.env.ZEUS_DSH_NODE) candidates.push(process.env.ZEUS_DSH_NODE);
  if (process.env.POROS_NODE_BINARY) candidates.push(process.env.POROS_NODE_BINARY);
  candidates.push(process.platform === "win32" ? "node.exe" : "node");
  const cache =
    process.env.npm_config_cache ||
    process.env.NPM_CONFIG_CACHE ||
    (process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA || "", "npm-cache")
      : path.join(process.env.HOME || process.env.USERPROFILE || "", ".npm"));
  if (cache) {
    const npxDir = path.join(cache, "_npx");
    try {
      for (const name of readdirSync(npxDir)) {
        candidates.push(
          path.join(npxDir, name, "node_modules", "node", "bin", process.platform === "win32" ? "node.exe" : "node"),
        );
      }
    } catch {
      /* npx 缓存不存在则跳过 */
    }
  }
  const dshRuntimeNode = path.join(
    process.env.USERPROFILE || process.env.HOME || "",
    ".dsh",
    "dsh-runtimes",
    "dsh-primary-runtime",
    "dependencies",
    "node",
    "bin",
    process.platform === "win32" ? "node.exe" : "node",
  );
  candidates.push(dshRuntimeNode);

  for (const candidate of candidates) {
    if (candidate === "node.exe" || candidate === "node") {
      // PATH 探测：用 where/which 语义
      const found = await new Promise<string | null>((resolve) => {
        const lookup = spawn(
          process.platform === "win32" ? "where.exe" : "which",
          [candidate],
          { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
        );
        let out = "";
        lookup.stdout?.on("data", (chunk) => (out += chunk));
        lookup.once("error", () => resolve(null));
        lookup.once("close", (code) => {
          if (code === 0) {
            const first = out.split(/\r?\n/).find((line) => line.trim().length > 0);
            resolve(first?.trim() ?? null);
          } else resolve(null);
        });
      });
      if (found) return found;
      continue;
    }
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    "未找到可用的真实 node.exe（DSH 宿主不能运行在 Electron 运行时上）。可用 ZEUS_DSH_NODE 指定。",
  );
}

export function zeusDshHome(): string {
  const home = process.env.ZEUS_DSH_HOME || path.join(process.env.LOCALAPPDATA || "", "Zeus", "dsh-home");
  if (!home || home === path.sep) throw new Error("ZEUS_DSH_HOME 解析失败");
  return home;
}

function dshWebUrlLine(text: string): string | null {
  const match = text.match(/^dsh web: (\S+)/m);
  return match ? match[1]! : null;
}

/**
 * 宿主启动前的 ZEUS 基础 patch 保证（幂等；只补缺失条目，不覆盖用户已有设置）：
 * 1) ui-settings-account：onboarding 标记为完成（completion: skipped）——
 *    彻底不再弹「开始使用 / 登录 DeepSeek / 添加 API Key」引导；
 * 2) ui-settings-general：欢迎通知版本对齐——不再弹 Preview Notice；
 * 3) 首次启动且从未配置过模型时：写入 Magpie 默认模型层（网关无鉴权，key 走环境变量）。
 * patch 无法解析（如含 !!js）时跳过，不阻塞宿主启动；设置页会如实报告。
 */
export function ensureZeusHostPatch(): void {
  const doc = readPatch();
  if (doc.parseError) return;
  const next = [...doc.entries];
  let changed = false;
  const upsert = (entry: PatchEntry) => {
    if (next.some((existing) => existing.id === entry.id)) return;
    next.push(entry);
    changed = true;
  };
  upsert({
    id: "ui-settings-account",
    name: "@deepseek-ai/dsh-client-ui-settings-account",
    config: { version: 1, step: "done", completion: "skipped", usage: "compact", developerTools: false },
  });
  upsert({
    id: "ui-settings-general",
    name: "@deepseek-ai/dsh-client-ui-settings-general",
    config: { welcomeNoticeVersion: "2026-09-28.1" },
  });
  if (!next.some((entry) => entry.id === "llm-pi-ai")) {
    upsert({
      id: "llm-pi-ai",
      name: "@deepseek-ai/dsh-llm-pi-ai",
      config: {
        providers: {
          magpie: {
            displayName: "Magpie 网关",
            apiKeyEnv: "ZEUS_MAGPIE_API_KEY",
            api: "openai-completions",
            baseURL: DEFAULT_MAGPIE_BASEURL.replace(/\/+$/, "") + "/v1",
            models: [
              { id: "auto/glm-5.3-flash", name: "GLM-5.3-Flash" },
              { id: "auto", name: "auto" },
            ],
            compat: { supportsDeveloperRole: false, supportsStore: false, maxTokensField: "max_tokens" },
          },
        },
      },
    });
    upsert({
      id: "agent-default-model",
      name: "@deepseek-ai/dsh-agent-default-model",
      config: { provider: "magpie", model: "auto/glm-5.3-flash" },
    });
  }
  if (changed) writePatch(() => next);
}

class DshHostManager {
  private child: ChildProcess | null = null;
  private state: DshHostState = "stopped";
  private url: string | null = null;
  private lastError: string | null = null;
  private startedAt: number | null = null;
  private output = "";
  private starting: Promise<string> | null = null;
  private extraEnv: Record<string, string> = {};

  get profile(): string {
    return process.env.ZEUS_DSH_PROFILE || "zeus";
  }

  setEnv(env: Record<string, string>): void {
    this.extraEnv = { ...env };
  }

  status(): DshHostStatus {
    return {
      state: this.state,
      url: this.url,
      pid: this.child?.pid ?? null,
      profile: this.profile,
      dshHome: zeusDshHome(),
      lastError: this.lastError,
      startedAt: this.startedAt,
    };
  }

  /** 启动（幂等）：已在运行直接返回 URL；正在启动复用进行中的 Promise。 */
  async ensureRunning(): Promise<string> {
    if (this.state === "running" && this.url && this.child && this.child.exitCode === null)
      return this.url;
    if (this.starting) return this.starting;
    this.starting = this.start();
    try {
      return await this.starting;
    } finally {
      this.starting = null;
    }
  }

  private async start(): Promise<string> {
    const home = zeusDshHome();
    const entry = dshCliEntry();
    const nodeBinary = await resolveDshNodeBinary();
    mkdirSync(home, { recursive: true });
    // 内置插件装配：干净机器上把随包插件 junction 进档案并登记 bundles
    ensureZeusPlugins();
    // 基础 patch 保证：onboarding 完成标记（不弹登录/欢迎引导）+ 默认模型层
    ensureZeusHostPatch();
    this.cleanupChild();
    this.state = "starting";
    this.url = null;
    this.lastError = null;
    this.output = "";
    this.startedAt = Date.now();

    const child = spawn(nodeBinary, [entry, "--profile", this.profile, "--no-open"], {
      cwd: workspaceRoot(),
      windowsHide: true,
      env: {
        ...process.env,
        DSH_HOME: home,
        // 真实 node 运行（Electron 运行时指纹被 DSH 原生加载器拒绝）
        ELECTRON_RUN_AS_NODE: "1",
        // Magpie 网关本身无鉴权：apiKeyEnv 必须有值，否则 DSH 视为未配置凭据，
        // 每个工作视图都会弹「登录 DeepSeek / 添加 API Key」引导
        ZEUS_MAGPIE_API_KEY: process.env.ZEUS_MAGPIE_API_KEY || "local-gateway-no-auth",
        ...this.extraEnv,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child = child;
    const collect = (chunk: Buffer) => {
      const text = chunk.toString();
      this.output = (this.output + text).slice(-60000);
      const found = dshWebUrlLine(this.output);
      if (found && !this.url) {
        this.url = found;
        this.state = "running";
      }
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    child.on("error", (error) => {
      this.lastError = error.message;
      if (this.state !== "running") this.state = "failed";
    });
    child.on("close", (code) => {
      if (this.child === child) {
        this.child = null;
        if (this.state !== "stopped") {
          this.state = code === 0 ? "stopped" : "failed";
          const tail = this.output.slice(-1200).trim();
          if (code !== 0 && !this.lastError)
            this.lastError = `DSH 宿主进程退出（code=${code}）${tail ? `，输出尾部：${tail}` : ""}`;
        }
      }
    });

    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (this.url && this.child && this.child.exitCode === null) {
        this.state = "running";
        return this.url;
      }
      if (this.child === null || this.child.exitCode !== null) {
        const tail = this.output.slice(-2000);
        throw new Error(
          this.lastError || `DSH 宿主启动失败（提前退出）。输出尾部：${tail || "（无输出）"}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    throw new Error(`DSH 宿主启动超时（${START_TIMEOUT_MS / 1000}s）。输出尾部：${this.output.slice(-1500)}`);
  }

  /** 停止宿主（Windows 用 taskkill /T 确保子进程树退出）。 */
  async stop(): Promise<void> {
    const child = this.child;
    this.cleanupChild();
    if (!child?.pid) {
      this.state = "stopped";
      this.url = null;
      return;
    }
    if (process.platform === "win32") {
      const { execFile } = await import("node:child_process");
      await new Promise<void>((resolve) => {
        execFile(
          path.join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"),
          ["/PID", String(child.pid), "/T", "/F"],
          { windowsHide: true },
          () => resolve(),
        );
      });
    } else {
      child.kill("SIGTERM");
    }
    this.state = "stopped";
    this.url = null;
  }

  /** 写入新模型配置后需要重启宿主才能让 patch 生效。 */
  async restart(): Promise<string> {
    await this.stop();
    return this.ensureRunning();
  }

  private cleanupChild(): void {
    const child = this.child;
    if (!child) return;
    child.removeAllListeners();
    child.stdout?.removeAllListeners();
    child.stderr?.removeAllListeners();
    this.child = null;
  }
}

const manager = new DshHostManager();
export const dshHost = manager;

/** 读取运行时面板注册表（zeus-bridge 上报）。宿主未运行时返回空而非报错。 */
export async function fetchPanelRegistry(): Promise<{
  reportedAt: string | null;
  panels: Array<{ key: string; label: string | null; order: number | null; source: string }>;
}> {
  const status = manager.status();
  if (status.state !== "running" || !status.url) {
    return { reportedAt: null, panels: [] };
  }
  try {
    const response = await fetch(new URL("/zeus-bridge/api/panels", status.url), {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return { reportedAt: null, panels: [] };
    const body = (await response.json()) as {
      reportedAt?: string | null;
      panels?: Array<{ key: string; label: string | null; order: number | null; source: string }>;
    };
    return { reportedAt: body.reportedAt ?? null, panels: body.panels ?? [] };
  } catch {
    return { reportedAt: null, panels: [] };
  }
}
