/**
 * 常用固定默认语义回归（审查复现：取消一个内置模式不得清空其余默认固定）。
 * buildCatalog 为纯函数：直接传入偏好行验证三种场景。
 */
import { describe, it, expect } from "vitest";
import { buildCatalog, type ModePreferenceRow } from "../../src/server/zeus/mode-catalog.js";

const row = (partial: Partial<ModePreferenceRow> & { modeId: string }): ModePreferenceRow => ({
  pinned: true,
  pinOrder: 1,
  hidden: false,
  categoryOverride: null,
  ...partial,
});

const pinnedBuiltins = (modes: Awaited<ReturnType<typeof buildCatalog>>["modes"]) =>
  modes.filter((m) => !m.external && m.pinned).map((m) => m.modeId);

describe("buildCatalog 固定默认", () => {
  it("无偏好：首批内置模式默认固定", async () => {
    const { modes } = await buildCatalog([]);
    const pinned = pinnedBuiltins(modes);
    expect(pinned).toContain("ppt");
    expect(pinned.length).toBe(6);
  });

  it("仅取消固定 PPT：其余内置默认固定保留（回归：不再清空）", async () => {
    const { modes } = await buildCatalog([row({ modeId: "ppt", pinned: false, pinOrder: null })]);
    const ppt = modes.find((m) => m.modeId === "ppt");
    expect(ppt?.pinned).toBe(false);
    const pinned = pinnedBuiltins(modes);
    expect(pinned.length).toBe(5);
    expect(pinned).not.toContain("ppt");
    expect(pinned).toContain("research");
    expect(pinned).toContain("simulation");
  });

  it("仅固定一个外部模式：内置默认固定不受影响", async () => {
    const baseline = await buildCatalog([]);
    const extId = baseline.modes.find((m) => m.external)?.modeId;
    if (!extId) return; // 测试环境未扫到外部面板时跳过（有专门规模验收覆盖）
    const { modes } = await buildCatalog([row({ modeId: extId, pinned: true, pinOrder: 1 })]);
    // 内置 6 项默认固定不被一条外部偏好清空
    expect(modes.filter((m) => !m.external && m.pinned).length).toBe(6);
    expect(modes.find((m) => m.modeId === extId)?.pinned).toBe(true);
  });

  it("重新固定已取消的模式：回到用户记录", async () => {
    const { modes } = await buildCatalog([
      row({ modeId: "ppt", pinned: true, pinOrder: 2 }),
      row({ modeId: "research", pinned: false, pinOrder: null }),
    ]);
    expect(modes.find((m) => m.modeId === "ppt")?.pinned).toBe(true);
    expect(modes.find((m) => m.modeId === "research")?.pinned).toBe(false);
    expect(modes.find((m) => m.modeId === "simulation")?.pinned).toBe(true);
  });
});
