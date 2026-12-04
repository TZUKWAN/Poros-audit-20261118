/**
 * 内置插件装配回归：junction 写入 node_modules、package.json 登记
 * dependencies + dsh.profile.bundles、幂等重跑、源缺失时如实报错。
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ensureZeusPlugins, zeusPluginSourceDir } from "../../src/server/zeus/plugins.js";

let home: string;

function profileDir(): string {
  return path.join(home, "profiles", "zeus");
}

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "zeus-plugins-test-"));
  process.env.ZEUS_DSH_HOME = home;
  process.env.ZEUS_DSH_PROFILE = "zeus";
  delete process.env.ZEUS_PLUGIN_SOURCE;
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

describe("ensureZeusPlugins", () => {
  it("junction 三插件并登记 bundles 与依赖", () => {
    const result = ensureZeusPlugins();
    expect(result.missing).toEqual([]);
    expect(result.linked.sort()).toEqual(["zeus", "zeus-bridge", "zeus-seventh-mode"]);
    for (const name of ["zeus", "zeus-bridge", "zeus-seventh-mode"]) {
      expect(existsSync(path.join(profileDir(), "node_modules", name, "package.json"))).toBe(true);
    }
    const pkg = JSON.parse(readFileSync(path.join(profileDir(), "package.json"), "utf8"));
    expect(Object.keys(pkg.dependencies)).toContain("zeus-bridge");
    expect(pkg.dsh.profile.bundles).toContain("zeus-bridge");
    // 三个内置 bundle 全部登记
    for (const name of ["zeus", "zeus-bridge", "zeus-seventh-mode"]) {
      expect(pkg.dsh.profile.bundles).toContain(name);
    }
  });

  it("幂等：重跑不再新建链接，bundle 不重复", () => {
    ensureZeusPlugins();
    const again = ensureZeusPlugins();
    expect(again.linked).toEqual([]);
    expect(again.present.length).toBe(3);
    const pkg = JSON.parse(readFileSync(path.join(profileDir(), "package.json"), "utf8"));
    const bundles = pkg.dsh.profile.bundles.filter((b: string) => b === "zeus-bridge");
    expect(bundles.length).toBe(1);
  });

  it("已存在的 package.json 保留其他依赖与 bundles 顺序", () => {
    mkdirSync(profileDir(), { recursive: true });
    writeFileSync(
      path.join(profileDir(), "package.json"),
      JSON.stringify({
        name: "dsh-profile-zeus",
        private: true,
        dependencies: { ares: "link:D:/somewhere/ares" },
        dsh: { profile: { bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"] } },
      }),
      "utf8",
    );
    ensureZeusPlugins();
    const pkg = JSON.parse(readFileSync(path.join(profileDir(), "package.json"), "utf8"));
    expect(pkg.dependencies.ares).toBe("link:D:/somewhere/ares");
    expect(pkg.dsh.profile.bundles).toEqual([
      "@deepseek-ai/dsh-base",
      "@deepseek-ai/dsh-web-app",
      "zeus-bridge",
      "zeus",
      "zeus-seventh-mode",
    ]);
  });

  it("源目录缺失时如实报错", () => {
    process.env.ZEUS_PLUGIN_SOURCE = path.join(tmpdir(), "zeus-no-such-plugins-" + Date.now());
    expect(() => ensureZeusPlugins()).toThrow(/内置插件源目录缺失/);
  });

  it("源目录解析默认指向仓库 dsh-plugin", () => {
    expect(zeusPluginSourceDir()).toBe(path.join(process.cwd(), "dsh-plugin"));
  });
});
