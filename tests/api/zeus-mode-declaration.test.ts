/**
 * 模式声明协议回归（§4）：外部模式行为由插件 package.json 的 zeus.mode
 * 自声明决定，不再硬编码 workspace/multiInstance/ready 默认。
 * 真实文件构造：临时档案 + 两个假插件（一个带声明、一个不带）。
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildCatalog, scanInstalledPanels } from "../../src/server/zeus/mode-catalog.js";

let home: string;

function makePlugin(name: string, declaration: unknown | null): void {
  const dir = path.join(home, "profiles", "zeus", "node_modules", name);
  mkdirSync(dir, { recursive: true });
  const manifest: Record<string, unknown> = {
    name,
    version: "1.0.0",
    exports: { "./client": "./client.js" },
    dsh: { client: { platform: "web" } },
  };
  if (declaration) manifest.zeus = { mode: declaration };
  writeFileSync(path.join(dir, "package.json"), JSON.stringify(manifest), "utf8");
  writeFileSync(
    path.join(dir, "client.js"),
    "window.__ModuleLoader__.load({ id: '" + name + "', factory() { ctx.slots.register({ name: 'main', key: '" + name + "' }); } });",
    "utf8",
  );
}

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "zeus-decl-test-"));
  process.env.ZEUS_DSH_HOME = home;
  process.env.ZEUS_DSH_PROFILE = "zeus";
  mkdirSync(path.join(home, "profiles", "zeus"), { recursive: true });
  writeFileSync(
    path.join(home, "profiles", "zeus", "package.json"),
    JSON.stringify({ dsh: { profile: { bundles: ["declared-plugin", "plain-plugin"] } } }),
    "utf8",
  );
  makePlugin("declared-plugin", {
    launchKind: "singleInstance",
    multiInstance: false,
    availability: "notInstalled",
    dependencyNote: "需要本地仿真引擎",
  });
  makePlugin("plain-plugin", null);
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

describe("模式声明协议", () => {
  it("扫描读出 zeus.mode 声明", () => {
    const scan = scanInstalledPanels();
    expect(scan.panels.get("declared-plugin")?.declaration?.launchKind).toBe("singleInstance");
    expect(scan.panels.get("plain-plugin")?.declaration).toBeNull();
  });

  it("外部模式卡片按声明覆盖默认（无声明保持保守默认）", async () => {
    const { modes } = await buildCatalog([]);
    const declared = modes.find((m) => m.modeId === "ext-declared-plugin");
    expect(declared?.launchKind).toBe("singleInstance");
    expect(declared?.capabilities.multiInstance).toBe(false);
    expect(declared?.availability).toBe("notInstalled");
    expect(declared?.dependencyNote).toBe("需要本地仿真引擎");
    const plain = modes.find((m) => m.modeId === "ext-plain-plugin");
    expect(plain?.launchKind).toBe("workspace");
    expect(plain?.capabilities.multiInstance).toBe(true);
    expect(plain?.availability).toBe("ready");
    expect(plain?.dependencyNote).toBeNull();
  });
});
