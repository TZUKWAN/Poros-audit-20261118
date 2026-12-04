/**
 * ZEUS 档案 cordis.patch.yml 受控合并回归（审查问题：模型设置不得覆盖 MCP）。
 * 场景：
 * 1) 预置含 webserver / dsh-mcp-client / ui-settings 的 patch → 写入模型配置 →
 *    其余条目必须原样保留，仅 llm-pi-ai / agent-default-model 被更新；
 * 2) MCP 增删同样不得动模型条目；
 * 3) patch 无法解析（!!js）时写入必须整体拒绝且原文不变。
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readPatch } from "../../src/server/zeus/patch-io.js";
import { writeDshModelPatch } from "../../src/server/zeus/settings.js";
import { upsertMcpServer, removeMcpServer } from "../../src/server/zeus/mcp.js";
import { MODEL_DEFAULTS, type ModelSettings } from "../../src/server/zeus/settings.js";

let home: string;

function patchPath(): string {
  return path.join(home, "profiles", "zeus", "cordis.patch.yml");
}

function seedPatch(): void {
  mkdirSync(path.dirname(patchPath()), { recursive: true });
  writeFileSync(
    patchPath(),
    [
      "- id: webserver",
      "  config:",
      "    host: 127.0.0.1",
      "    port: 0",
      "- id: my-tool",
      '  name: "@deepseek-ai/dsh-mcp-client"',
      "  config:",
      "    serverName: my-tool",
      "    transport: stdio",
      "    command: node",
      "    args: [server.js]",
      "- id: ui-settings-general",
      '  name: "@deepseek-ai/dsh-client-ui-settings-general"',
      "  config:",
      "    welcomeNoticeVersion: 2026-09-28.1",
      "",
    ].join("\n"),
    "utf8",
  );
}

const MODEL: ModelSettings = {
  ...MODEL_DEFAULTS,
  magpieBaseUrl: "http://127.0.0.1:3425",
  defaultModel: "auto/glm-5.3-flash",
};

describe("zeus patch 受控合并", () => {
  beforeEach(() => {
    home = mkdtempSync(path.join(tmpdir(), "zeus-patch-test-"));
    process.env.ZEUS_DSH_HOME = home;
    process.env.ZEUS_DSH_PROFILE = "zeus";
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  it("写入模型配置保留 MCP 与其他条目（回归：模型覆盖 MCP）", () => {
    seedPatch();
    writeDshModelPatch(MODEL, ["auto/glm-5.3-flash"]);
    const { entries } = readPatch();
    const ids = entries.map((entry) => entry.id);
    expect(ids).toContain("webserver");
    expect(ids).toContain("my-tool");
    expect(ids).toContain("ui-settings-general");
    expect(ids).toContain("llm-pi-ai");
    expect(ids).toContain("agent-default-model");
    // MCP 条目原样
    const mcp = entries.find((entry) => entry.id === "my-tool");
    expect((mcp?.config as { command?: string }).command).toBe("node");
    // 模型条目已更新
    const llm = entries.find((entry) => entry.id === "llm-pi-ai");
    const providers = (llm?.config as { providers?: { magpie?: { baseURL?: string } } }).providers;
    expect(providers?.magpie?.baseURL).toBe("http://127.0.0.1:3425/v1");
    const agent = entries.find((entry) => entry.id === "agent-default-model");
    expect((agent?.config as { model?: string }).model).toBe("auto/glm-5.3-flash");
    // webserver 原样
    const web = entries.find((entry) => entry.id === "webserver");
    expect((web?.config as { port?: number }).port).toBe(0);
  });

  it("MCP 增删保留模型条目", () => {
    seedPatch();
    writeDshModelPatch(MODEL, ["auto"]);
    upsertMcpServer({
      id: "second",
      serverName: "second",
      transport: "stdio",
      command: "node",
      args: ["x.js"],
      failOnStartupError: false,
    });
    let ids = readPatch().entries.map((entry) => entry.id);
    expect(ids).toContain("llm-pi-ai");
    expect(ids).toContain("second");
    const removed = removeMcpServer("second");
    expect(removed.removed).toBe(true);
    ids = readPatch().entries.map((entry) => entry.id);
    expect(ids).toContain("llm-pi-ai");
    expect(ids).not.toContain("second");
  });

  it("patch 无法解析时写入被拒绝且原文不变", () => {
    seedPatch();
    const poisoned = readFileSync(patchPath(), "utf8") + "- id: hand-tuned\n  config: !!js/function \"() => {}\"\n";
    writeFileSync(patchPath(), poisoned, "utf8");
    const before = readFileSync(patchPath(), "utf8");
    expect(() => writeDshModelPatch(MODEL, ["auto"])).toThrow(/无法安全解析/);
    expect(readFileSync(patchPath(), "utf8")).toBe(before);
  });
});
