import type {
  EncounterSkillHistory,
  KeySkillSnapshot,
  SkillRosterPlayer,
} from "@/types/keigennRecord2";
import { describe, expect, it } from "vite-plus/test";
import zhCn from "@/locales/zhCn.json";
import { keigenns } from "@/resources/keigenn";
import { PARTY_MITIGATIONS } from "@/resources/wipePartyMitigation";
import {
  ColumnarTableBuilder,
  EFFECT_DAMAGE_DONE,
  EFFECT_DEATH,
  EFFECT_HEAL,
  EFFECT_INSTANT_DEATH,
  packRowMeta,
  ROW_FLAG_DEATH,
  ROW_FLAG_HEAL,
  TYPE_DARKNESS,
  TYPE_DEATH,
  TYPE_HEAL,
  TYPE_MAGIC,
  TYPE_PHYSICS,
} from "./keigennColumnar";
import {
  analyzeWipe,
  buildWipeSummaryParts,
  countRowPartyMitigations,
  type WipeAnalysis,
  type WipeHistoryPull,
  type WipeTailEvidence,
  WIPE_THRESHOLDS,
} from "./wipeAnalyzer";

// #region 测试数据构造

const T0 = 1_700_000_000_000;

interface StatusSpec {
  id: number;
  src?: string;
  /** 剩余厘秒；0 = 已过期但仍保留，-1 = 常驻 */
  remain?: number;
}

interface HitSpec {
  t: number;
  target: string;
  source?: string;
  actionId?: string;
  action?: string;
  type?: number;
  effect?: number;
  settled?: number;
  statuses?: StatusSpec[];
  tIdx?: number;
  tCnt?: number;
  cdLen?: number;
}

const JOBS: Record<string, number> = {
  T1: 19,
  T2: 21,
  H1: 24,
  H2: 28,
  D1: 30,
  D2: 34,
  D3: 23,
  D4: 25,
};

class Enc {
  b: ColumnarTableBuilder;
  skillHistory: EncounterSkillHistory;
  constructor(
    start = T0,
    public roster: SkillRosterPlayer[] = defaultRoster(),
  ) {
    this.b = new ColumnarTableBuilder(start, "T1");
    this.skillHistory = { rosters: [roster], cooldownEvents: [], resourceSnapshots: [{}] };
  }
  get data() {
    return this.b.data;
  }
  private actor(id: string) {
    return this.b.internActor(id, `name-${id}`, JOBS[id] ?? 19, false);
  }
  hit(h: HitSpec): number {
    const b = this.b;
    const kOffset = b.data.keigennLen;
    for (const s of h.statuses ?? []) {
      b.pushStatus(
        s.id,
        b.internString(`status-${s.id}`),
        b.internString(s.src ?? ""),
        1,
        s.remain ?? 500,
      );
    }
    const r = b.appendRow(
      h.t,
      100000,
      50000,
      100000,
      -1,
      0,
      this.actor(h.target),
      b.internString(h.action ?? "Big Hit"),
      b.internString(h.action ?? "大招"),
      b.internString(h.source ?? "Boss"),
      b.internString(h.actionId ?? "ABCD"),
      packRowMeta(
        h.effect ?? EFFECT_DAMAGE_DONE,
        h.type ?? TYPE_MAGIC,
        0,
        0,
        h.tIdx ?? 0,
        h.tCnt ?? 0,
      ),
      kOffset,
      (h.statuses ?? []).length,
      0,
      h.cdLen ?? this.skillHistory.cooldownEvents.length,
      0,
    );
    if (h.settled !== undefined) b.setSettledHp(r, h.settled);
    return r;
  }
  heal(t: number, target: string, settled?: number): number {
    const b = this.b;
    const r = b.appendRow(
      t,
      5000,
      1,
      100000,
      -1,
      0,
      this.actor(target),
      b.internString("Cure"),
      b.internString("治疗"),
      b.internString("H1"),
      b.internString("78"),
      packRowMeta(EFFECT_HEAL, TYPE_HEAL, 0, ROW_FLAG_HEAL, 0, 0),
      b.data.keigennLen,
      0,
      0,
      this.skillHistory.cooldownEvents.length,
      0,
    );
    if (settled !== undefined) b.setSettledHp(r, settled);
    return r;
  }
  death(t: number, target: string, source = "Boss", terrain = false): number {
    const b = this.b;
    return b.appendRow(
      t,
      0,
      0,
      0,
      -1,
      0,
      this.actor(target),
      b.internString("Death"),
      b.internString(terrain ? "地形杀" : "死亡"),
      b.internString(terrain ? "地形杀" : source),
      0,
      packRowMeta(EFFECT_DEATH, TYPE_DEATH, 0, ROW_FLAG_DEATH, 0, 0),
      b.data.keigennLen,
      0,
      0,
      this.skillHistory.cooldownEvents.length,
      0,
    );
  }
  /** 一次击中多人的 AoE，并让 dead 中的人在 100ms 后死亡 */
  aoe(
    t: number,
    targets: string[],
    dead: Record<string, StatusSpec[]>,
    alive: StatusSpec[] = [],
    extra: Partial<HitSpec> = {},
  ): Record<string, number> {
    const rows: Record<string, number> = {};
    targets.forEach((id, i) => {
      const isDead = id in dead;
      rows[id] = this.hit({
        t: t + i,
        target: id,
        settled: isDead ? 0 : 20000,
        statuses: isDead ? dead[id] : alive,
        tIdx: i + 1,
        tCnt: targets.length,
        ...extra,
      });
    });
    for (const id of Object.keys(dead)) this.death(t + 100, id, extra.source ?? "Boss");
    return rows;
  }
  pull(key: string, zoneName = "测试副本"): WipeHistoryPull {
    return { key, zoneName, data: this.data, skillHistory: this.skillHistory };
  }
}

function defaultRoster(): SkillRosterPlayer[] {
  return Object.entries(JOBS).map(([id, job]) => ({ id, job, name: `name-${id}`, level: 100 }));
}

const ALL8 = Object.keys(JOBS);
const REPRISAL = { id: 1193, src: "name-T1" };
const ADDLE = { id: 1203, src: "name-D3" };
const KERACHOLE = { id: 2618, src: "name-H2" };
const SACRED_SOIL = { id: 299, src: "name-H1" };
const FEY_ILLUMINATION = { id: 317, src: "name-H1" };
const DIVINE_VEIL = { id: 1362, src: "name-T2" };
const RAMPART = { id: 1191, src: "name-T1" };

function analyze(e: Enc, wipeTime: number, extra: Partial<Parameters<typeof analyzeWipe>[0]> = {}) {
  return analyzeWipe({
    data: e.data,
    skillHistory: e.skillHistory,
    wipeTime,
    zoneName: "测试副本",
    encounterKey: "cur",
    ...extra,
  });
}

/** 用 zhCn.json 的模板按 vue-i18n 的 {name} 规则插值，验证最终文案 */
function renderZh(a: WipeAnalysis): string {
  const ws = (zhCn as unknown as { keigennRecord: { wipeSummary: Record<string, string> } })
    .keigennRecord.wipeSummary;
  return buildWipeSummaryParts(a)
    .map((p) => {
      const params: Record<string, string | number> = { ...p.params };
      if (p.key === "ready") {
        params.list = a.readySkills
          .map((s) => ws.readyItem!.replace("{job}", s.ownerJobName).replace("{skill}", s.name))
          .join(ws.listSep);
      }
      return ws[p.key]!.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k]));
    })
    .join("");
}

// #endregion

describe("wipeAnalyzer: 固定反例", () => {
  it("团减属性白名单与仓库 PvE 数据表一致，护盾单列", () => {
    expect(new Set(PARTY_MITIGATIONS.map((p) => p.statusId)).size).toBe(PARTY_MITIGATIONS.length);
    for (const entry of PARTY_MITIGATIONS) {
      const ref = keigenns.find((k) => k.id === entry.statusId)!;
      expect(ref).toBeDefined();
      if (entry.kind === "shield") {
        expect(ref.type).toBe("absorbed");
        continue;
      }
      expect(ref.performance.physics < 1).toBe(entry.physics);
      expect(ref.performance.magic < 1).toBe(entry.magic);
      expect(ref.isFriendly).toBe(entry.kind === "party");
    }
  });

  it("其他技能有状态记录，不能证明本次受击是零团减", () => {
    const e = new Enc();
    e.hit({ t: T0 + 10_000, target: "H2", statuses: [REPRISAL] });
    e.aoe(T0 + 58_000, ["D1"], { D1: [] });
    expect(analyze(e, T0 + 60_000)!.mitigation).toBeNull();
  });

  it("一击打中 8 人，6 名存活者有团减，2 名死者分别 0 和 1 个 → 最少 0 个", () => {
    const e = new Enc();
    e.aoe(T0 + 60_000, ALL8, { D1: [], D2: [REPRISAL] }, [REPRISAL, KERACHOLE, SACRED_SOIL]);
    const a = analyze(e, T0 + 65_000)!;
    expect(a).not.toBeNull();
    expect(a.downed).toHaveLength(2);
    expect(a.linkedCount).toBe(2);
    expect(a.mitigation!.min).toBe(0);
    expect(a.mitigation!.perVictim.map((v) => v.count).sort((x, y) => x - y)).toEqual([0, 1]);
    const text = renderZh(a);
    expect(text).toBe("6 秒内 2 人倒地，其中 2 人死于「大招」，这 2 人最少覆盖 0 个团减。");
    expect(text).toContain("最少覆盖 0 个");
    // 不出现责任 / 可避免性措辞
    expect(text).not.toMatch(/没交|该交|本可|避免|MT|ST/);
  });
});

describe("wipeAnalyzer: 死亡与复活", () => {
  it("排除已确认复活的死亡，终点为最后一个可信死亡，每人只保留最后一次", () => {
    const e = new Enc();
    // H1 早先死亡后被复活（之后有正结算血量），最后又死
    e.hit({ t: T0 + 10_000, target: "H1", settled: 0 });
    e.death(T0 + 10_100, "H1");
    e.hit({ t: T0 + 40_000, target: "H1", settled: 30000 }); // 复活证据
    // D4 死后被复活（尾部 37 正血量），不应计入
    e.hit({ t: T0 + 55_000, target: "D4", settled: 0 });
    e.death(T0 + 55_100, "D4");
    // 最后一波
    e.aoe(T0 + 58_000, ["H1", "D1", "D2"], { H1: [], D1: [], D2: [] });
    const tail: WipeTailEvidence = {
      encounterKey: "cur",
      deaths: [],
      settledHpByRow: new Map(),
      sequenceByRow: new Map(),
      positiveHp: [{ actorId: "D4", timestamp: T0 + 57_000 }],
    };
    const a = analyze(e, T0 + 62_000, { tail })!;
    expect(a.downed.map((d) => d.actorId).sort()).toEqual(["D1", "D2", "H1"]);
    expect(a.windowEnd).toBe(T0 + 58_100);
  });

  it("受到治疗、旧血量不算复活证据", () => {
    const e = new Enc();
    e.hit({ t: T0 + 55_000, target: "D4", settled: 0 });
    e.death(T0 + 55_100, "D4");
    e.heal(T0 + 56_000, "D4", 5000); // 治疗行的结算不算
    e.aoe(T0 + 58_000, ["D1"], { D1: [] });
    const a = analyze(e, T0 + 60_000)!;
    expect(a.downed.map((d) => d.actorId).sort()).toEqual(["D1", "D4"]);
  });

  it("本人新的主动施放算复活证据", () => {
    const e = new Enc();
    e.hit({ t: T0 + 55_000, target: "D4", settled: 0 });
    e.death(T0 + 55_100, "D4");
    e.skillHistory.cooldownEvents.push(["D4", 7549, T0 + 57_000, 0]);
    e.aoe(T0 + 58_000, ["D1"], { D1: [] });
    const a = analyze(e, T0 + 60_000)!;
    expect(a.downed.map((d) => d.actorId)).toEqual(["D1"]);
  });

  it("没有足够近的死亡时不把旧死亡说成最后一波", () => {
    const e = new Enc();
    e.aoe(T0 + 10_000, ["D1"], { D1: [] });
    expect(analyze(e, T0 + 10_100 + WIPE_THRESHOLDS.maxLastDeathToWipeMs + 1)).toBeNull();
    expect(analyze(e, T0 + 10_100 + WIPE_THRESHOLDS.maxLastDeathToWipeMs)).not.toBeNull();
  });

  it("6 秒窗口边界：恰好 6000ms 计入，6001ms 不计入", () => {
    const e = new Enc();
    e.death(T0 + 50_000 - 1, "D3");
    e.death(T0 + 50_000, "D2");
    e.death(T0 + 56_000, "D1");
    const a = analyze(e, T0 + 57_000)!;
    expect(a.downed.map((d) => d.actorId).sort()).toEqual(["D1", "D2"]);
  });

  it("尾部 25 死亡计入倒地人数（与表内死亡按人去重）", () => {
    const e = new Enc();
    e.aoe(T0 + 58_000, ["D1"], { D1: [] });
    const tail: WipeTailEvidence = {
      encounterKey: "cur",
      deaths: [
        {
          actorId: "D1",
          actorName: "name-D1",
          source: "Boss",
          terrain: false,
          timestamp: T0 + 58_100,
        },
        {
          actorId: "H2",
          actorName: "name-H2",
          source: "Boss",
          terrain: false,
          timestamp: T0 + 60_500,
        },
      ],
      settledHpByRow: new Map(),
      sequenceByRow: new Map(),
      positiveHp: [],
    };
    const a = analyze(e, T0 + 60_000, { tail })!;
    expect(a.downed.map((d) => d.actorId).sort()).toEqual(["D1", "H2"]);
    expect(a.downed.find((d) => d.actorId === "H2")!.fromTail).toBe(true);
  });
});

describe("wipeAnalyzer: 致死关联", () => {
  it.each([
    { ms: 4000, seq: "00123456", source: "Boss", linked: 1 },
    { ms: 4001, seq: "00123456", source: "Boss", linked: 0 },
    { ms: 2500, seq: "00000000", source: "Boss", linked: 0 },
    { ms: 2500, seq: "00123456", source: "", linked: 0 },
    { ms: 2500, seq: "00123456", source: "Clone", linked: 0 },
  ])("扩展窗口只接纳有来源、序号和零血结算的受击 %o", ({ ms, seq, source, linked }) => {
    const e = new Enc();
    const r = e.hit({ t: T0 + 50_000, target: "D1", settled: 0 });
    e.death(T0 + 50_000 + ms, "D1", source);
    const tail: WipeTailEvidence = {
      encounterKey: "cur",
      deaths: [],
      settledHpByRow: new Map(),
      positiveHp: [],
      sequenceByRow: new Map([[r, seq]]),
    };
    expect(analyze(e, T0 + 54_000, { tail })?.linkedCount).toBe(linked);
  });

  it("即死标志与正血量结算冲突时不下结论", () => {
    const e = new Enc();
    e.aoe(T0 + 58_000, ["D1"], { D1: [REPRISAL] }, [], {
      effect: EFFECT_INSTANT_DEATH,
      settled: 123,
    });
    const a = analyze(e, T0 + 60_000)!;
    expect(a.hit).toBeNull();
    expect(a.downed[0]?.unlinkedReason).toBe("contradicted");
  });

  it.each([{ type: TYPE_DARKNESS }, { effect: EFFECT_INSTANT_DEATH }])(
    "伤害属性不适用时省略团减数 %o",
    (extra) => {
      const e = new Enc();
      e.aoe(T0 + 58_000, ["D1"], { D1: [REPRISAL] }, [], extra);
      const a = analyze(e, T0 + 60_000)!;
      expect(a.linkedCount).toBe(1);
      expect(a.mitigation).toBeNull();
      expect(renderZh(a)).not.toContain("团减");
    },
  );

  it("不能用另一场的尾部结算补全当前的致死证据", () => {
    const e = new Enc();
    const r = e.hit({ t: T0 + 58_000, target: "D1" });
    e.death(T0 + 58_100, "D1");
    const tail: WipeTailEvidence = {
      encounterKey: "old",
      deaths: [],
      settledHpByRow: new Map([[r, 0]]),
      sequenceByRow: new Map(),
      positiveHp: [],
    };
    expect(analyze(e, T0 + 60_000, { tail })!.hit).toBeNull();
  });

  it("一行缺序号不能把两个已知序号的攻击串成同一击", () => {
    const e = new Enc();
    const rows = e.aoe(T0 + 58_000, ["D1", "D2", "D3"], { D1: [], D2: [], D3: [] });
    const tail: WipeTailEvidence = {
      encounterKey: "cur",
      deaths: [],
      settledHpByRow: new Map(),
      positiveHp: [],
      sequenceByRow: new Map([
        [rows.D1!, "AA"],
        [rows.D3!, "BB"],
      ]),
    };
    const victims = analyze(e, T0 + 60_000, { tail })!.hit!.victims.map((v) => v.actorId);
    expect(victims.includes("D1") && victims.includes("D3")).toBe(false);
  });

  it("全零序号 00000000 视为无效序号，按时间窗口保守分组且不标为 sequence", () => {
    const e = new Enc();
    const r1 = e.hit({ t: T0 + 50_000, target: "D1", settled: 0 });
    const r2 = e.hit({ t: T0 + 51_000, target: "D2", settled: 0 });
    e.death(T0 + 50_100, "D1");
    e.death(T0 + 51_100, "D2");
    const tail: WipeTailEvidence = {
      encounterKey: "cur",
      deaths: [],
      settledHpByRow: new Map(),
      positiveHp: [],
      sequenceByRow: new Map([
        [r1, "00000000"],
        [r2, "00000000"],
      ]),
    };
    const a = analyze(e, T0 + 52_000, { tail })!;
    // 间隔 1000ms > 300ms，不能因为都是 00000000 而合并为同一击
    expect(a.linkedCount).toBe(1);
    expect(a.hit?.merge).toBe("window");
    expect(a.hit?.sequence).toBeUndefined();
  });

  it("没有序号时，同一击的总跨度不能因中间行超过 300ms", () => {
    const e = new Enc();
    for (const [i, id] of ["D1", "D2", "D3"].entries()) {
      e.hit({ t: T0 + 58_000 + i * 250, target: id, settled: 0, tIdx: i + 1, tCnt: 3 });
      e.death(T0 + 58_100 + i * 250, id);
    }
    expect(analyze(e, T0 + 60_000)!.linkedCount).toBeLessThan(3);
  });

  it("没有可信结算血量时不关联，只说倒地", () => {
    const e = new Enc();
    e.hit({ t: T0 + 58_000, target: "D1" }); // 无 settled
    e.death(T0 + 58_100, "D1");
    e.death(T0 + 58_200, "D2"); // 没有任何伤害记录
    const a = analyze(e, T0 + 60_000)!;
    expect(a.hit).toBeNull();
    expect(a.downed.map((d) => String(d.unlinkedReason)).sort()).toEqual([
      "no-damage",
      "no-settled-evidence",
    ]);
    expect(renderZh(a)).toBe("6 秒内 2 人倒地，未能关联致死技能。");
  });

  it("迟到的 37 结算（尾部证据）可以确认致死", () => {
    const e = new Enc();
    const r = e.hit({ t: T0 + 58_000, target: "D1" });
    e.death(T0 + 58_100, "D1");
    const tail: WipeTailEvidence = {
      encounterKey: "cur",
      deaths: [],
      settledHpByRow: new Map([[r, 0]]),
      sequenceByRow: new Map(),
      positiveHp: [],
    };
    const a = analyze(e, T0 + 60_000, { tail })!;
    expect(a.linkedCount).toBe(1);
    expect(a.evidence.some((x) => x.kind === "tail-settled")).toBe(true);
  });

  it("明确即死可确认；结算血量为正视为矛盾证据；来源不一致不关联", () => {
    const e = new Enc();
    e.hit({ t: T0 + 58_000, target: "D1", effect: EFFECT_INSTANT_DEATH });
    e.death(T0 + 58_100, "D1");
    e.hit({ t: T0 + 58_000, target: "D2", settled: 12000 });
    e.death(T0 + 58_100, "D2");
    e.hit({ t: T0 + 58_000, target: "D3", settled: 0, source: "Add" });
    e.death(T0 + 58_100, "D3", "Boss");
    const a = analyze(e, T0 + 60_000)!;
    const by = Object.fromEntries(a.downed.map((d) => [d.actorId, d]));
    expect(by.D1!.lethal?.confirmedBy).toBe("instant-death");
    expect(by.D2!.unlinkedReason).toBe("contradicted");
    expect(by.D3!.unlinkedReason).toBe("source-mismatch");
  });

  it("超过 2 秒的伤害不关联；地形杀单列", () => {
    const e = new Enc();
    e.hit({ t: T0 + 55_000, target: "D1", settled: 0 });
    e.death(T0 + 58_000, "D1");
    e.death(T0 + 58_100, "D2", "", true);
    const a = analyze(e, T0 + 60_000)!;
    expect(a.hit).toBeNull();
    expect(a.terrainCount).toBe(1);
    expect(renderZh(a)).toBe("6 秒内 2 人倒地，未能关联致死技能。其中 1 人为地形杀。");
  });

  it("同一时刻两个不同来源都确认致死时视为来源不明", () => {
    const e = new Enc();
    e.hit({ t: T0 + 58_000, target: "D1", settled: 0, source: "A" });
    e.hit({ t: T0 + 58_010, target: "D1", settled: 0, source: "B" });
    e.death(T0 + 58_100, "D1", "");
    const a = analyze(e, T0 + 60_000)!;
    expect(a.downed[0]!.unlinkedReason).toBe("ambiguous");
  });
});

describe("wipeAnalyzer: 同一击合并", () => {
  it("同名分身：序号不同不合并，选关联死亡最多的实例", () => {
    const e = new Enc();
    const r1 = e.hit({ t: T0 + 58_000, target: "D1", settled: 0, source: "Clone" });
    const r2 = e.hit({ t: T0 + 58_010, target: "D2", settled: 0, source: "Clone" });
    const r3 = e.hit({ t: T0 + 58_020, target: "D3", settled: 0, source: "Clone" });
    for (const id of ["D1", "D2", "D3"]) e.death(T0 + 58_100, id, "Clone");
    const tail: WipeTailEvidence = {
      encounterKey: "cur",
      deaths: [],
      settledHpByRow: new Map(),
      sequenceByRow: new Map([
        [r1, "1A2B"],
        [r2, "1A2C"],
        [r3, "1A2C"],
      ]),
      positiveHp: [],
    };
    const a = analyze(e, T0 + 60_000, { tail })!;
    expect(a.downed).toHaveLength(3);
    expect(a.linkedCount).toBe(2);
    expect(a.hit!.merge).toBe("sequence");
    expect(a.hit!.sequence).toBe("1A2C");
    expect(renderZh(a)).toContain("6 秒内 3 人倒地，其中 2 人死于「大招」");
  });

  it("无序号时，连续两击（同名来源、间隔 1 秒）不合并；并列时取最近的一击", () => {
    const e = new Enc();
    e.hit({ t: T0 + 57_000, target: "D1", settled: 0 });
    e.death(T0 + 57_100, "D1");
    e.hit({ t: T0 + 58_000, target: "D2", settled: 0 });
    e.death(T0 + 58_100, "D2");
    const a = analyze(e, T0 + 60_000)!;
    expect(a.linkedCount).toBe(1);
    expect(a.hit!.victims[0]!.actorId).toBe("D2");
    expect(a.hit!.merge).toBe("window");
  });

  it("无序号时，targetIndex 相同不合并（不是同一次施放）", () => {
    const e = new Enc();
    e.hit({ t: T0 + 58_000, target: "D1", settled: 0, tIdx: 1, tCnt: 2 });
    e.hit({ t: T0 + 58_050, target: "D2", settled: 0, tIdx: 1, tCnt: 2 });
    e.death(T0 + 58_100, "D1");
    e.death(T0 + 58_150, "D2");
    const a = analyze(e, T0 + 60_000)!;
    expect(a.linkedCount).toBe(1);
  });
});

describe("wipeAnalyzer: 团减计数", () => {
  it("物理伤害不计只减魔法的团减；魔法伤害计入", () => {
    const e = new Enc();
    const phys = e.hit({
      t: T0,
      target: "D1",
      type: TYPE_PHYSICS,
      statuses: [FEY_ILLUMINATION, REPRISAL],
    });
    const magic = e.hit({
      t: T0,
      target: "D2",
      type: TYPE_MAGIC,
      statuses: [FEY_ILLUMINATION, REPRISAL],
    });
    expect(countRowPartyMitigations(e.data, phys).count).toBe(1);
    expect(countRowPartyMitigations(e.data, magic).count).toBe(2);
  });

  it("盾单列、个人减伤与已过期状态不计", () => {
    const e = new Enc();
    const r = e.hit({
      t: T0,
      target: "D1",
      statuses: [DIVINE_VEIL, RAMPART, { ...ADDLE, remain: 0 }, { ...KERACHOLE, remain: -1 }],
    });
    const m = countRowPartyMitigations(e.data, r);
    expect(m.count).toBe(1);
    expect(m.statuses).toEqual(["坚角清汁"]);
    expect(m.shields).toEqual(["圣光幕帘"]);
  });

  it("按 (状态, 来源) 去重；来源缺失时保守合并并标记不确定", () => {
    const e = new Enc();
    const r1 = e.hit({
      t: T0,
      target: "D1",
      statuses: [REPRISAL, REPRISAL, { id: 1193, src: "name-T2" }],
    });
    expect(countRowPartyMitigations(e.data, r1).count).toBe(2);
    const r2 = e.hit({ t: T0, target: "D2", statuses: [REPRISAL, { id: 1193, src: "" }] });
    const m2 = countRowPartyMitigations(e.data, r2);
    expect(m2.count).toBe(1);
    expect(m2.uncertain).toBe(true);
  });

  it("整场没有状态数据时不输出团减数（缺失不等于 0）", () => {
    const e = new Enc();
    e.aoe(T0 + 58_000, ["D1"], { D1: [] });
    const a = analyze(e, T0 + 60_000)!;
    expect(a.mitigation).toBeNull();
    expect(renderZh(a)).toBe("6 秒内 1 人倒地，其中 1 人死于「大招」。");
  });
});

describe("wipeAnalyzer: 历史基线", () => {
  function historicalPull(start: number, minMits: StatusSpec[][], roster?: SkillRosterPlayer[]) {
    const e = new Enc(start, roster);
    // 第 1 次大招（无关），第 2 次大招是对照的那一击
    e.hit({ t: start + 10_000, target: "D1", statuses: [REPRISAL] });
    const targets = ["D1", "D2"];
    targets.forEach((id, i) =>
      e.hit({ t: start + 30_000 + i, target: id, statuses: minMits[i] ?? [] }),
    );
    return e;
  }

  function currentPull() {
    const e = new Enc(T0);
    e.hit({ t: T0 + 10_000, target: "D1", statuses: [REPRISAL] });
    e.aoe(T0 + 30_000, ["D1", "D2", "H1"], { D1: [], D2: [REPRISAL] }, [REPRISAL]);
    return e;
  }

  it("样本不足 2 个时省略", () => {
    const cur = currentPull();
    const h1 = historicalPull(T0 - 600_000, [
      [REPRISAL, ADDLE, KERACHOLE],
      [REPRISAL, ADDLE, KERACHOLE],
    ]);
    const a = analyze(cur, T0 + 32_000, { history: [h1.pull("h1")] })!;
    expect(a.baseline).toBeNull();
  });

  it("同一场历史重复加载也只能贡献一个样本", () => {
    const cur = currentPull();
    const h = historicalPull(T0 - 600_000, [[REPRISAL], [REPRISAL]]);
    expect(analyze(cur, T0 + 32_000, { history: [h.pull("h"), h.pull("h")] })!.baseline).toBeNull();
  });

  it("历史来源缺失的样本不能用来凑中位数", () => {
    const cur = currentPull();
    const a = historicalPull(T0 - 900_000, [[REPRISAL], [REPRISAL]]);
    const b = historicalPull(T0 - 600_000, [[REPRISAL], [{ id: 1193 }]]);
    expect(analyze(cur, T0 + 32_000, { history: [a.pull("a"), b.pull("b")] })!.baseline).toBeNull();
  });

  it("同区域、同名单、同来源 + 技能 + 第几次：取死者在每场的最小值，再取中位数", () => {
    const cur = currentPull();
    const h1 = historicalPull(T0 - 900_000, [
      [REPRISAL, ADDLE, KERACHOLE],
      [REPRISAL, ADDLE],
    ]); // min 2
    const h2 = historicalPull(T0 - 600_000, [
      [REPRISAL, ADDLE, KERACHOLE],
      [REPRISAL, ADDLE, KERACHOLE, SACRED_SOIL],
    ]); // min 3
    const h3 = historicalPull(T0 - 300_000, [
      [REPRISAL, ADDLE, KERACHOLE, SACRED_SOIL],
      [REPRISAL, ADDLE, KERACHOLE, SACRED_SOIL],
    ]); // min 4
    const otherZone = historicalPull(T0 - 200_000, [[], []]);
    const swapped = defaultRoster().map((p) => (p.id === "D4" ? { ...p, job: 31 } : p));
    const otherRoster = historicalPull(T0 - 100_000, [[], []], swapped);
    const branch = new Enc(T0 - 50_000); // 没打到第 2 次大招
    branch.hit({ t: T0 - 40_000, target: "D1", statuses: [] });
    const a = analyze(cur, T0 + 32_000, {
      history: [
        h1.pull("h1"),
        h2.pull("h2"),
        h3.pull("h3"),
        otherZone.pull("oz", "别的副本"),
        otherRoster.pull("or"),
        branch.pull("br"),
      ],
    })!;
    expect(a.baseline).toEqual({ median: 3, samples: 3 });
    const refs = a.evidence.filter((ev) => ev.kind === "baseline-row");
    expect(refs).toHaveLength(6);
    expect(refs.map((r) => r.encounterKey)).toEqual(["h3", "h3", "h2", "h2", "h1", "h1"]);
    expect(refs.map((r) => r.mitigationCount)).toEqual([4, 4, 3, 4, 3, 2]);
    expect(renderZh(a)).toBe(
      "6 秒内 2 人倒地，其中 2 人死于「大招」，这 2 人最少覆盖 0 个团减（本队历史中位数 3 个）。",
    );
  });

  it("历史场次缺少本次死者的那一行时排除该场", () => {
    const cur = currentPull();
    const mk = (start: number) => {
      const e = new Enc(start);
      e.hit({ t: start + 10_000, target: "D1", statuses: [REPRISAL] });
      e.hit({ t: start + 30_000, target: "D1", statuses: [REPRISAL] }); // 没有 D2
      return e;
    };
    const a = analyze(cur, T0 + 32_000, {
      history: [mk(T0 - 900_000).pull("a"), mk(T0 - 600_000).pull("b")],
    })!;
    expect(a.baseline).toBeNull();
  });

  it("本次覆盖未低于历史中位数（含 0 对 0）时不附带历史中位数文案", () => {
    const cur = currentPull();
    const h1 = historicalPull(T0 - 600_000, [[RAMPART], [RAMPART]]);
    const h2 = historicalPull(T0 - 300_000, [[RAMPART], [RAMPART]]);
    const a = analyze(cur, T0 + 32_000, { history: [h1.pull("h1"), h2.pull("h2")] })!;
    expect(a.baseline).toEqual({ median: 0, samples: 2 });
    expect(renderZh(a)).not.toContain("本队历史中位数");
  });
});

describe("wipeAnalyzer: 预计已转好", () => {
  function snap(
    id: number,
    ownerId: string,
    extra: Partial<KeySkillSnapshot> = {},
  ): KeySkillSnapshot {
    return {
      id,
      name: `skill-${id}`,
      icon: "",
      recast1000ms: 60,
      recastLeft: 0,
      ready: true,
      ownerId,
      ownerName: `name-${ownerId}`,
      ownerJob: JOBS[ownerId] ?? 0,
      ownerJobName: `job-${ownerId}`,
      chargesReady: 1,
      maxCharges: 1,
      scope: "party",
      ...extra,
    };
  }

  it("只列有记录、主人存活、该击未生效、近期未用过的团减，最多 2 个", () => {
    const e = new Enc();
    const cd = e.skillHistory.cooldownEvents;
    cd.push(["T1", 7535, T0 + 1_000, 0]); // 雪仇：有记录，早已转好 → 列出
    cd.push(["T2", 16471, T0 + 2_000, 0]); // 暗黑布道：有记录 → 列出
    cd.push(["D1", 7405, T0 + 50_000, 0]); // 行吟：10 秒前用过（用了但没覆盖）→ 不列
    cd.push(["D3", 7560, T0 + 3_000, 0]); // 昏乱：主人已死 → 不列
    cd.push(["H2", 24298, T0 + 4_000, 0]); // 坚角清汁：在该击上生效 → 不列
    // 牵制（D2）没有记录 → 不列；即刻咏唱不是团减 → 不列
    e.hit({ t: T0 + 40_000, target: "D3", settled: 0 });
    e.death(T0 + 40_100, "D3");
    e.aoe(T0 + 60_000, ["D1", "D2"], { D1: [KERACHOLE], D2: [] });
    const snaps = [
      snap(7535, "T1"),
      snap(16471, "T2"),
      snap(7405, "D1"),
      snap(7560, "D3"),
      snap(24298, "H2"),
      snap(7549, "D2"),
      snap(7561, "H1"),
      snap(16160, "T2", { ready: false, chargesReady: 0 }),
      snap(3613, "H1", { resourceCost: 1, jobResource: undefined }),
    ];
    const a = analyzeWipe(
      {
        data: e.data,
        skillHistory: e.skillHistory,
        wipeTime: T0 + 62_000,
        zoneName: "测试副本",
      },
      { resolveKeySkills: () => snaps },
    )!;
    expect(a.readySkills.map((s) => s.actionId)).toEqual([7535, 16471]);
    const text = renderZh(a);
    expect(text).toContain("预计已转好：job-T1的「skill-7535」、job-T2的「skill-16471」。");
    expect(text).not.toMatch(/没交|该交/);
  });

  it("缺少冷却历史时不列出（引擎默认满充能）", () => {
    const e = new Enc();
    e.aoe(T0 + 60_000, ["D1"], { D1: [] });
    const a = analyzeWipe(
      { data: e.data, skillHistory: e.skillHistory, wipeTime: T0 + 61_000, zoneName: "测试副本" },
      { resolveKeySkills: () => [snap(7535, "T1")] },
    )!;
    expect(a.readySkills).toEqual([]);
  });

  it.each([
    { id: 16538, owner: "H2", at: 1000, reason: "仅作用魔法的技能" },
    { id: 7535, owner: "T1", at: -1000, reason: "开战前带入的冷却" },
    { id: 7535, owner: "T1", at: 61000, reason: "乱序到达的未来施放" },
  ])("物理受击时排除 $reason", ({ id, owner, at }) => {
    const e = new Enc();
    e.skillHistory.cooldownEvents.push([owner, id, T0 + at, 0]);
    e.aoe(T0 + 60_000, ["D1"], { D1: [KERACHOLE] }, [], { type: TYPE_PHYSICS });
    const a = analyzeWipe(
      { data: e.data, skillHistory: e.skillHistory, wipeTime: T0 + 62_000, zoneName: "测试副本" },
      { resolveKeySkills: () => [snap(id, owner)] },
    )!;
    expect(a.readySkills).toEqual([]);
  });

  it("全局重置（op 2）之前的记录不算", () => {
    const e = new Enc();
    e.skillHistory.cooldownEvents.push(["T1", 7535, T0 + 1_000, 0], ["", 0, 0, 2]);
    e.aoe(T0 + 60_000, ["D1"], { D1: [] });
    const a = analyzeWipe(
      { data: e.data, skillHistory: e.skillHistory, wipeTime: T0 + 61_000, zoneName: "测试副本" },
      { resolveKeySkills: () => [snap(7535, "T1")] },
    )!;
    expect(a.readySkills).toEqual([]);
  });

  it("同职业多名队员转好同一技能时保留各自人员并标记 duplicateJob", () => {
    const e = new Enc();
    e.skillHistory.cooldownEvents.push(
      ["D1", 7560, T0 + 1_000, 0],
      ["D2", 7560, T0 + 2_000, 0],
      ["T1", 7535, T0 + 3_000, 0],
    );
    e.aoe(T0 + 60_000, ["D3"], { D3: [RAMPART] });
    const a = analyzeWipe(
      { data: e.data, skillHistory: e.skillHistory, wipeTime: T0 + 61_000, zoneName: "测试副本" },
      {
        resolveKeySkills: () => [
          snap(7560, "D1", { ownerJob: 36, ownerJobName: "青魔", ownerName: "青魔甲" }),
          snap(7560, "D2", { ownerJob: 36, ownerJobName: "青魔", ownerName: "青魔乙" }),
        ],
      },
    )!;
    expect(a.readySkills).toEqual([
      expect.objectContaining({
        actionId: 7560,
        ownerId: "D1",
        ownerName: "青魔甲",
        ownerJobName: "青魔",
        duplicateJob: true,
      }),
      expect.objectContaining({
        actionId: 7560,
        ownerId: "D2",
        ownerName: "青魔乙",
        ownerJobName: "青魔",
        duplicateJob: true,
      }),
    ]);
  });

  it("非重复职业的已转好技能标记 duplicateJob=false", () => {
    const e = new Enc();
    e.skillHistory.cooldownEvents.push(["T1", 7535, T0 + 1_000, 0]);
    e.aoe(T0 + 60_000, ["D3"], { D3: [RAMPART] });
    const a = analyzeWipe(
      { data: e.data, skillHistory: e.skillHistory, wipeTime: T0 + 61_000, zoneName: "测试副本" },
      {
        resolveKeySkills: () => [
          snap(7535, "T1", { ownerJob: 19, ownerJobName: "骑士", ownerName: "骑士甲" }),
        ],
      },
    )!;
    expect(a.readySkills[0]?.duplicateJob).toBe(false);
  });
});

describe("连续减员回溯", () => {
  it.each([
    ["0012", 2],
    ["0011", 0],
    ["0000", 0],
  ] as const)("只统计不同有效序号 %s", (seq, expected) => {
    const e = new Enc();
    const tail: WipeTailEvidence = {
      encounterKey: "cur",
      deaths: [],
      settledHpByRow: new Map(),
      positiveHp: [],
      sequenceByRow: new Map(),
    };
    for (const id of ["D1", "D2"])
      tail.sequenceByRow.set(e.hit({ t: T0 + 30000, target: id, settled: 5000 }), "0011");
    for (const id of ["D1", "D2"])
      tail.sequenceByRow.set(e.hit({ t: T0 + 30100, target: id, settled: 0 }), seq);
    for (const id of ["D1", "D2"]) e.death(T0 + 30300, id);
    e.death(T0 + 38000, "D3");
    e.death(T0 + 45000, "D4", "", true);
    const a = analyze(e, T0 + 46500, { tail })!;
    expect(a.collapse?.total).toBe(4);
    expect(a.collapse?.repeat).toBe(expected);
    expect(renderZh(a).includes("连吃两次")).toBe(expected > 0);
  });
  it.each(["gap", "revive", "old"])("中断、复活或超时不串联 %s", (reason) => {
    const e = new Enc();
    const early = reason === "old" ? 1000 : 30000;
    e.aoe(T0 + early, ["D1", "D2"], { D1: [], D2: [] });
    if (reason === "revive") e.hit({ t: T0 + 35000, target: "D1", settled: 9000 });
    if (reason === "old") {
      e.death(T0 + 14000, "H1");
      e.death(T0 + 27000, "H2");
    }
    e.death(T0 + (reason === "gap" ? 47000 : 40000), "D3");
    e.death(T0 + 50000, "D4", "", true);
    expect(analyze(e, T0 + (reason === "old" ? 63000 : 52000))?.collapse).toBeUndefined();
  });
  it("仅无来源不猜地形杀", () => {
    const e = new Enc();
    e.death(T0 + 53000, "D1", "", true);
    expect(renderZh(analyze(e, T0 + 54000)!)).toContain("未记录来源");
  });
});
