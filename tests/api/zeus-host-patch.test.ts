/**
 * 宿主启动基础 patch 保证回归：ensureZeusHostPatch 写入 onboarding 完成标记
 * （不再弹「开始使用 / 登录 DeepSeek」）、欢迎通知版本、首启默认模型层；
 * 幂等；已有条目不覆盖；patch 含不可解析内容时跳过不阻塞。
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readPatch } from "../../src/server/zeus/patch-io.js";
import { ensureZeusHostPatch } from "../../src/server/zeus/dsh-host.js";

let home: string;

function patchPath(): string {
  return path.join(home, "profiles", "zeus", "cordis.patch.yml");
}

function seedPatch(text: string): void {
  mkdirSync(path.dirname(patchPath()), { recursive: true });
  writeFileSync(patchPath(), text, "utf8");
}

const EXISTING = [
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
  "",
].join("\n");

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "zeus-host-patch-test-"));
  process.env.ZEUS_DSH_HOME = home;
  process.env.ZEUS_DSH_PROFILE = "zeus";
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

describe("ensureZeusHostPatch", () => {
  it("补齐 onboarding 完成/欢迎通知/默认模型三条，且不动已有条目", () => {
    seedPatch(EXISTING);
    ensureZeusHostPatch();
    const { entries } = readPatch();
    const ids = entries.map((entry) => entry.id);
    expect(ids).toContain("webserver");
    expect(ids).toContain("my-tool");
    expect(ids).toContain("ui-settings-account");
    expect(ids).toContain("ui-settings-general");
    expect(ids).toContain("llm-pi-ai");
    expect(ids).toContain("agent-default-model");
    const account = entries.find((entry) => entry.id === "ui-settings-account");
    expect((account?.config as { step?: string }).step).toBe("done");
    expect((account?.config as { completion?: string }).completion).toBe("skipped");
  });

  it("幂等：重跑无变化；已有模型层不覆盖", () => {
    seedPatch(EXISTING);
    ensureZeusHostPatch();
    const first = readFileSync(patchPath(), "utf8");
    ensureZeusHostPatch();
    expect(readFileSync(patchPath(), "utf8")).toBe(first);
    // 用户自定义 magpie baseURL 保留
    const llm = readPatch().entries.find((entry) => entry.id === "llm-pi-ai");
    const baseURL = (llm?.config as { providers?: { magpie?: { baseURL?: string } } }).providers?.magpie
      ?.baseURL;
    expect(baseURL).toBeTruthy();
  });

  it("patch 无法解析时跳过（不抛错、原文不变）", () => {
    seedPatch(EXISTING + "- id: hand\n  config: !!js/function \"() => {}\"\n");
    const before = readFileSync(patchPath(), "utf8");
    expect(() => ensureZeusHostPatch()).not.toThrow();
    expect(readFileSync(patchPath(), "utf8")).toBe(before);
  });
});
