/**
 * MCP 管理与真实握手测试（规范 V1 §7.4/§8/T22）。
 * MCP 服务器的持久化位置 = ZEUS 档案用户层 cordis.patch.yml 中的
 * @deepseek-ai/dsh-mcp-client insert 行（宿主重启后由 DSH 原生 MCP 客户端装载）。
 * 测试 = 真实握手：stdio 用换行分隔 JSON-RPC（initialize → initialized → tools/list），
 * 不做任何模拟应答；握手失败如实返回原因。
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { readPatch, upsertEntry, writePatch, type PatchEntry } from "./patch-io.js";

export interface McpServerSpec {
  id: string;
  serverName: string;
  transport: "stdio" | "http";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  failOnStartupError?: boolean;
  /** 可选的真实工具试调：仅当调用方显式给出工具名与参数时才执行 tools/call。 */
  testCall?: { name: string; args: Record<string, unknown> };
}

const MCP_CLIENT_PACKAGE = "@deepseek-ai/dsh-mcp-client";

function normalizeSpec(entry: PatchEntry): McpServerSpec | null {
  if (entry.name !== MCP_CLIENT_PACKAGE) return null;
  const config = (entry.config ?? {}) as Record<string, unknown>;
  const transport = config.transport === "http" ? "http" : "stdio";
  return {
    id: String(entry.id ?? config.serverName ?? "unnamed"),
    serverName: String(config.serverName ?? entry.id ?? "unnamed"),
    transport,
    command: typeof config.command === "string" ? config.command : undefined,
    args: Array.isArray(config.args) ? config.args.map(String) : undefined,
    env:
      config.env && typeof config.env === "object"
        ? Object.fromEntries(
            Object.entries(config.env as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
          )
        : undefined,
    url: typeof config.url === "string" ? config.url : undefined,
    failOnStartupError: config.failOnStartupError === true,
  };
}

export function listMcpServers(): { servers: McpServerSpec[]; parseError: string | null } {
  try {
    const { entries } = readPatch();
    const servers = entries
      .map(normalizeSpec)
      .filter((s): s is McpServerSpec => s !== null);
    return { servers, parseError: null };
  } catch (error) {
    // 含 !!js 表达式等手工内容时如实报告，不覆盖用户文件
    return { servers: [], parseError: error instanceof Error ? error.message : String(error) };
  }
}

export function upsertMcpServer(spec: McpServerSpec): { ok: true } {
  const config: Record<string, unknown> = {
    serverName: spec.serverName,
    transport: spec.transport,
    failOnStartupError: spec.failOnStartupError ?? false,
  };
  if (spec.transport === "stdio") {
    if (!spec.command) throw new Error("stdio 传输需要 command");
    config.command = spec.command;
    if (spec.args?.length) config.args = spec.args;
    if (spec.env && Object.keys(spec.env).length > 0) config.env = spec.env;
  } else if (!spec.url) {
    throw new Error("http 传输需要 url");
  } else config.url = spec.url;

  writePatch((entries) =>
    upsertEntry(entries, { id: spec.id, name: MCP_CLIENT_PACKAGE, config }),
  );
  return { ok: true };
}

export function removeMcpServer(id: string): { removed: boolean } {
  let removed = false;
  writePatch((entries) => {
    const next = entries.filter(
      (entry) => !(entry.name === MCP_CLIENT_PACKAGE && entry.id === id),
    );
    removed = next.length !== entries.length;
    return next;
  });
  return { removed };
}

// ===== 真实握手测试 =====

export interface McpTestResult {
  handshake: { ok: boolean; detail: string; serverInfo: string | null };
  tools: { ok: boolean; detail: string; names: string[] };
  /** 仅当 spec.testCall 显式给出时才有值；成败独立如实报告，不影响 tools.ok。 */
  call: { ok: boolean; detail: string } | null;
}

interface JsonRpcMessage {
  jsonrpc: "2.0";
  id?: number;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
}

function mcpTestTimeout(
  run: (signal: AbortSignal) => Promise<McpTestResult>,
  ms: number,
  onAbort?: () => void,
): Promise<McpTestResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    onAbort?.();
    controller.abort();
  }, ms);
  return run(controller.signal).finally(() => clearTimeout(timer));
}

/** stdio 传输的真实握手：spawn → initialize → initialized → tools/list。 */
async function testStdioServer(spec: McpServerSpec): Promise<McpTestResult> {
  let liveProcess: ChildProcessWithoutNullStreams | null = null;
  return mcpTestTimeout(async (signal) => {
    const child = spawn(spec.command!, spec.args ?? [], {
      cwd: workspaceCwd(),
      env: { ...process.env, ...(spec.env ?? {}) },
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      signal,
    }) as ChildProcessWithoutNullStreams;
    liveProcess = child;

    const send = (message: JsonRpcMessage) => {
      child.stdin.write(JSON.stringify(message) + "\n");
    };

    const result: McpTestResult = {
      handshake: { ok: false, detail: "", serverInfo: null },
      tools: { ok: false, detail: "", names: [] },
      call: null,
    };

    return await new Promise<McpTestResult>((resolve) => {
      let buffer = "";
      let step: "init" | "tools" | "call" | "done" = "init";
      const finish = () => {
        child.kill("SIGKILL");
        resolve(result);
      };
      const timer = setTimeout(finish, 20000);
      child.stderr?.on("data", () => {});
      child.stdout?.on("data", (chunk: Buffer) => {
        buffer += chunk.toString();
        let index;
        while ((index = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (!line) continue;
          let message: JsonRpcMessage;
          try {
            message = JSON.parse(line) as JsonRpcMessage;
          } catch {
            continue;
          }
          if (step === "init" && message.id === 1) {
            if (message.error) {
              result.handshake.detail = `initialize 被拒绝：${message.error.message}`;
              clearTimeout(timer);
              finish();
              return;
            }
            const info = (message.result as { serverInfo?: { name?: string; version?: string } })?.serverInfo;
            result.handshake = {
              ok: true,
              detail: "initialize 握手成功",
              serverInfo: info ? `${info.name ?? "?"} ${info.version ?? ""}`.trim() : null,
            };
            step = "tools";
            send({ jsonrpc: "2.0", method: "notifications/initialized", params: {} });
            send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
          } else if (step === "tools" && message.id === 2) {
            if (message.error) {
              result.tools.detail = `tools/list 失败：${message.error.message}`;
              clearTimeout(timer);
              finish();
              return;
            }
            const tools = (message.result as { tools?: Array<{ name: string; inputSchema?: { required?: string[] } }> })?.tools ?? [];
            result.tools = {
              ok: true,
              detail: `发现 ${tools.length} 个工具`,
              names: tools.map((tool) => tool.name).slice(0, 30),
            };
            // tools/call 仅当调用方显式指定工具与参数（不自动挑选未知工具执行）
            if (!spec.testCall) {
              clearTimeout(timer);
              finish();
              return;
            }
            step = "call";
            send({
              jsonrpc: "2.0",
              id: 3,
              method: "tools/call",
              params: { name: spec.testCall.name, arguments: spec.testCall.args },
            });
          } else if (step === "call" && message.id === 3) {
            if (message.error) {
              result.call = { ok: false, detail: `调用失败：${message.error.message}` };
              clearTimeout(timer);
              finish();
              return;
            }
            const content = (message.result as { content?: Array<{ type: string; text?: string }> })?.content ?? [];
            const text = content.find((c) => c.type === "text")?.text ?? "";
            result.call = {
              ok: true,
              detail: `调用 ${spec.testCall!.name} 返回：${text.slice(0, 120) || "（无文本内容）"}`,
            };
            clearTimeout(timer);
            finish();
          }
        }
      });
      child.on("error", (error) => {
        result.handshake.detail = `进程启动失败：${error.message}`;
        clearTimeout(timer);
        finish();
      });
      child.on("close", (code) => {
        if (!result.handshake.ok && !result.handshake.detail)
          result.handshake.detail = `进程提前退出（code=${code ?? "?"}）`;
        clearTimeout(timer);
        finish();
      });

      send({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "zeus-mcp-test", version: "1.0.0" },
        },
      });
    });
  }, 20000, () => liveProcess?.kill("SIGKILL"));
}

/** http(streamable) 传输的真实握手：单次 POST initialize + tools/list。 */
async function testHttpServer(spec: McpServerSpec): Promise<McpTestResult> {
  return mcpTestTimeout(
  async (signal) => {
    const result: McpTestResult = {
      handshake: { ok: false, detail: "", serverInfo: null },
      tools: { ok: false, detail: "", names: [] },
      call: null,
    };
    const post = async (body: JsonRpcMessage) => {
      const response = await fetch(spec.url!, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        signal,
        body: JSON.stringify(body),
      });
      const text = await response.text();
      if (!response.ok)
        throw new Error(`HTTP ${response.status}${text ? `：${text.slice(0, 160)}` : ""}`);
      // streamable 响应可能是 SSE 帧，提取 data 行
      const line = text
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .find((l) => l.includes('"id"'));
      return JSON.parse(line ?? text) as JsonRpcMessage;
    };
    try {
      const init = await post({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "zeus-mcp-test", version: "1.0.0" },
        },
      });
      if (init.error) {
        result.handshake.detail = `initialize 被拒绝：${init.error.message}`;
        return result;
      }
      const info = (init.result as { serverInfo?: { name?: string; version?: string } })?.serverInfo;
      result.handshake = {
        ok: true,
        detail: "initialize 握手成功",
        serverInfo: info ? `${info.name ?? "?"} ${info.version ?? ""}`.trim() : null,
      };
      const tools = await post({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
      if (tools.error) {
        result.tools.detail = `tools/list 失败：${tools.error.message}`;
        return result;
      }
      const list = (tools.result as { tools?: Array<{ name: string }> })?.tools ?? [];
      result.tools = {
        ok: true,
        detail: `发现 ${list.length} 个工具`,
        names: list.map((tool) => tool.name).slice(0, 30),
      };
      // tools/call 仅当调用方显式指定工具与参数（不自动挑选未知工具执行）
      if (spec.testCall) {
        const call = await post({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: spec.testCall.name, arguments: spec.testCall.args },
        });
        if (call.error) {
          result.call = { ok: false, detail: `调用失败：${call.error.message}` };
        } else {
          const content = (call.result as { content?: Array<{ type: string; text?: string }> })?.content ?? [];
          const text = content.find((c) => c.type === "text")?.text ?? "";
          result.call = { ok: true, detail: `调用 ${spec.testCall.name} 返回：${text.slice(0, 120) || "（无文本内容）"}` };
        }
      }
    } catch (error) {
      if (!result.handshake.ok)
        result.handshake.detail = error instanceof Error ? error.message : String(error);
      else result.tools.detail = error instanceof Error ? error.message : String(error);
    }
    return result;
  },
  30000,
  );
}

export async function testMcpServer(spec: McpServerSpec): Promise<McpTestResult> {
  if (spec.transport === "stdio") return testStdioServer(spec);
  return testHttpServer(spec);
}

function workspaceCwd(): string {
  // MCP 子进程工作目录：优先项目根；环境值可能来自 deployment.env 的
  // workspaces 目录（未必存在），spawn 带不存在的 cwd 会报 ENOENT。
  const candidates = [process.cwd(), process.env.POROS_WORKSPACE_ROOT, process.env.ZEUS_WORKSPACE_ROOT, process.env.USERPROFILE || process.env.HOME || ""];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return process.cwd();
}
