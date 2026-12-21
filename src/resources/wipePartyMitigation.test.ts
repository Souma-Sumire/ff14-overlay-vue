import { describe, expect, it } from "vite-plus/test";
import { keigenns } from "@/resources/keigenn";
import { PARTY_MITIGATIONS } from "@/resources/wipePartyMitigation";

// 团灭摘要另存了“状态 ID → 团减”映射；这里保证它与现有的 keigenn 状态表保持一致。
describe("wipePartyMitigation 与现有数据一致", () => {
  const statusById = new Map(keigenns.map((k) => [k.id, k]));

  it("状态 ID 不重复", () => {
    const ids = PARTY_MITIGATIONS.map((e) => e.statusId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("非盾状态都收录在 keigenn 状态表中，且物理 / 魔法适用性一致", () => {
    for (const e of PARTY_MITIGATIONS) {
      if (e.kind === "shield") continue;
      const k = statusById.get(e.statusId);
      expect.soft(k, `${e.name} ${e.statusId}`).toBeDefined();
      if (!k) continue;
      expect.soft(e.physics, `${e.name} physics`).toBe(k.performance.physics < 1);
      expect.soft(e.magic, `${e.name} magic`).toBe(k.performance.magic < 1);
    }
  });
});
