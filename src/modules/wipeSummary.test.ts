import type { EncounterSkillHistory, KeySkillSnapshot } from "@/types/keigennRecord2";
import { describe, expect, it } from "vite-plus/test";
import {
  ColumnarTableBuilder,
  EFFECT_DAMAGE_DONE,
  EFFECT_DEATH,
  packRowMeta,
  ROW_FLAG_DEATH,
  TYPE_DEATH,
  TYPE_MAGIC,
  TYPE_PHYSICS,
} from "./keigennColumnar";
import { KeigennLogEngine, type WipeSignalEvent } from "./keigennLogEngine";
import { analyzeWipeSummary, countRowPartyMitigations } from "./wipeSummary";

function createBuilder(combatStartMs = 1000) {
  return new ColumnarTableBuilder(combatStartMs, "10000001");
}

function addDamageRow(
  b: ColumnarTableBuilder,
  opts: {
    ts: number;
    actorId: string;
    actorName: string;
    job?: number;
    action?: string;
    actionCN?: string;
    actionId?: string;
    source?: string;
    damageType?: number;
    settledHp?: number;
    statuses?: { id: number; name: string; source: string; remainCentisec?: number }[];
  },
): number {
  const actorIdx = b.internActor(opts.actorId, opts.actorName, opts.job ?? 19, false);
  const actionIdx = b.internString(opts.action ?? "Raidwide");
  const actionCNIdx = b.internString(opts.actionCN ?? "全屏攻击");
  const sourceIdx = b.internString(opts.source ?? "Boss");
  const idIdx = b.internString(opts.actionId ?? "8A01");
  const offset = b.data.keigennLen;
  const statuses = opts.statuses ?? [];
  for (const s of statuses) {
    b.pushStatus(
      s.id,
      b.internString(s.name),
      b.internString(s.source),
      0,
      s.remainCentisec ?? 1000,
    );
  }
  const meta = packRowMeta(EFFECT_DAMAGE_DONE, opts.damageType ?? TYPE_MAGIC, 0, 0, 0, 1);
  const rowIdx = b.appendRow(
    opts.ts,
    90000,
    80000,
    100000,
    -1,
    0,
    actorIdx,
    actionIdx,
    actionCNIdx,
    sourceIdx,
    idIdx,
    meta,
    offset,
    statuses.length,
    0,
    0,
    0,
  );
  if (opts.settledHp !== undefined) {
    b.setSettledHp(rowIdx, opts.settledHp);
  }
  return rowIdx;
}

function addDeathRow(
  b: ColumnarTableBuilder,
  opts: {
    ts: number;
    actorId: string;
    actorName: string;
    job?: number;
    source?: string;
    terrain?: boolean;
  },
): number {
  const actorIdx = b.internActor(opts.actorId, opts.actorName, opts.job ?? 19, false);
  const actionIdx = b.internString("Death");
  const actionCNIdx = b.internString(opts.terrain ? "地形杀" : "死亡");
  const sourceIdx = b.internString(opts.terrain ? "地形杀" : (opts.source ?? "Boss"));
  const meta = packRowMeta(EFFECT_DEATH, TYPE_DEATH, 0, ROW_FLAG_DEATH, 0, 0);
  return b.appendRow(
    opts.ts,
    0,
    0,
    0,
    -1,
    0,
    actorIdx,
    actionIdx,
    actionCNIdx,
    sourceIdx,
    0,
    meta,
    0,
    0,
    0,
    0,
    0,
  );
}

function makeSnapshot(
  partial: Partial<KeySkillSnapshot> &
    Pick<KeySkillSnapshot, "id" | "name" | "ownerId" | "ownerName" | "ownerJob" | "ownerJobName">,
): KeySkillSnapshot {
  return {
    icon: "",
    recast1000ms: 90,
    recastLeft: 0,
    ready: true,
    scope: "party",
    ...partial,
  };
}

describe("wipeSummary", () => {
  it("从 keigenn.ts 准确统计有效团减：排除个人减伤、过期状态及属性不匹配的减伤", () => {
    const b = createBuilder();
    const rowIdx = addDamageRow(b, {
      ts: 10000,
      actorId: "10000001",
      actorName: "MT",
      damageType: TYPE_PHYSICS,
      settledHp: 0,
      statuses: [
        { id: 1193, name: "雪仇", source: "MT" }, // 物理有效团减
        { id: 1193, name: "雪仇", source: "MT" }, // 同来源重复，应去重
        { id: 1195, name: "牵制", source: "D1" }, // 物理有效团减
        { id: 2707, name: "抗死", source: "D4" }, // 仅魔法有效，物理不计
        { id: 1191, name: "铁壁", source: "MT" }, // 个人减伤，不计
        { id: 1873, name: "节制", source: "H1", remainCentisec: 0 }, // 已到期，不计
      ],
    });
    expect(countRowPartyMitigations(b.data, rowIdx)).toBe(2);
  });

  it("归并同一致死技能、取死者最少团减、过滤已复活与联盟外成员并统计地形杀", () => {
    const b = createBuilder(1000);
    // 早期死亡后被复活（之后有 settledHp > 0 的伤害行）
    addDeathRow(b, { ts: 5000, actorId: "10000001", actorName: "MT" });
    addDamageRow(b, { ts: 20000, actorId: "10000001", actorName: "MT", settledHp: 50000 });

    // 最后一波：D1(1团减) 和 D2(0团减) 死于同一全屏魔法，H1 地形杀，联盟外成员 X 应被忽略
    addDamageRow(b, {
      ts: 50000,
      actorId: "10000002",
      actorName: "D1",
      actionCN: "超级全屏",
      damageType: TYPE_MAGIC,
      settledHp: 0,
      statuses: [{ id: 1193, name: "雪仇", source: "MT" }],
    });
    addDeathRow(b, { ts: 50400, actorId: "10000002", actorName: "D1" });

    addDamageRow(b, {
      ts: 50050,
      actorId: "10000003",
      actorName: "D2",
      actionCN: "超级全屏",
      damageType: TYPE_MAGIC,
      settledHp: 0,
      statuses: [],
    });
    addDeathRow(b, { ts: 50450, actorId: "10000003", actorName: "D2" });

    addDeathRow(b, { ts: 51000, actorId: "10000004", actorName: "H1", terrain: true });
    addDeathRow(b, { ts: 51100, actorId: "10000099", actorName: "联盟外成员" });

    const res = analyzeWipeSummary({
      data: b.data,
      wipeTime: 53000,
      partyMemberIds: new Set(["10000001", "10000002", "10000003", "10000004"]),
    });

    expect(res).not.toBeNull();
    expect(res!.downedCount).toBe(3);
    expect(res!.terrainCount).toBe(1);
    expect(res!.mainHit).toEqual({
      action: "Raidwide",
      actionCN: "超级全屏",
      victimCount: 2,
      minPartyMitigations: 0,
      baselineMedian: null,
    });
  });

  it("60 秒连续减员回溯：识别首波技能、连吃两次与总跨度", () => {
    const b = createBuilder(1000);
    // 20s 时刻首波：D1 连吃两次「强腕的神气」倒地，D2 吃一次倒地
    addDamageRow(b, {
      ts: 20000,
      actorId: "10000002",
      actorName: "D1",
      actionCN: "强腕的神气",
      actionId: "9001",
      settledHp: 10000,
    });
    addDamageRow(b, {
      ts: 20100,
      actorId: "10000002",
      actorName: "D1",
      actionCN: "强腕的神气",
      actionId: "9001",
      settledHp: 0,
    });
    addDeathRow(b, { ts: 20300, actorId: "10000002", actorName: "D1" });
    addDamageRow(b, {
      ts: 20120,
      actorId: "10000003",
      actorName: "D2",
      actionCN: "强腕的神气",
      actionId: "9001",
      settledHp: 0,
    });
    addDeathRow(b, { ts: 20350, actorId: "10000003", actorName: "D2" });

    // 32s 时刻后续继续减员至团灭
    addDeathRow(b, { ts: 32000, actorId: "10000004", actorName: "H1" });
    addDeathRow(b, { ts: 40000, actorId: "10000001", actorName: "MT" });

    const res = analyzeWipeSummary({ data: b.data, wipeTime: 42000 });
    expect(res?.collapse).toEqual({
      action: "Raidwide",
      actionCN: "强腕的神气",
      firstWaveVictims: 2,
      doubleHitCount: 1,
      spanSeconds: 20,
      totalDowned: 4,
    });
  });

  it("同副本同阵容历史中位数基线：仅在样本 >= 2 且本次低于中位数时返回", () => {
    const roster = [
      { id: "10000001", job: 19, name: "MT", level: 100 },
      { id: "10000002", job: 24, name: "H1", level: 100 },
    ];
    const makePull = (startMs: number, mitCount: number) => {
      const b = createBuilder(startMs);
      const statuses = [
        { id: 1193, name: "雪仇", source: "MT" },
        { id: 1873, name: "节制", source: "H1" },
        { id: 1203, name: "昏乱", source: "D4" },
      ].slice(0, mitCount);
      addDamageRow(b, {
        ts: startMs + 10000,
        actorId: "10000001",
        actorName: "MT",
        actionCN: "全屏大招",
        actionId: "9100",
        settledHp: mitCount === 0 ? 0 : 40000,
        statuses,
      });
      if (mitCount === 0) {
        addDeathRow(b, { ts: startMs + 10400, actorId: "10000001", actorName: "MT" });
      }
      return {
        key: String(startMs),
        zoneId: 1234,
        data: b.data,
        skillHistory: { rosters: [roster], cooldownEvents: [], resourceSnapshots: [] },
      };
    };

    const p1 = makePull(1000, 3);
    const p2 = makePull(20000, 2);
    const cur = makePull(50000, 0);

    const res = analyzeWipeSummary({
      data: cur.data,
      skillHistory: cur.skillHistory,
      wipeTime: 62000,
      zoneId: 1234,
      encounterKey: cur.key,
      history: [p1, p2],
    });
    expect(res?.mainHit?.minPartyMitigations).toBe(0);
    expect(res?.mainHit?.baselineMedian).toBe(2.5);
  });

  it("预计已转好团减：排除已死亡持有人、最近30秒内施放、属性无效技能，并标记重复职业", () => {
    const b = createBuilder(1000);
    // MT 在全屏前已经倒地
    addDeathRow(b, { ts: 40000, actorId: "10000001", actorName: "MT" });

    // 物理全屏致死
    addDamageRow(b, {
      ts: 50000,
      actorId: "10000002",
      actorName: "D1",
      damageType: TYPE_PHYSICS,
      settledHp: 0,
    });
    addDeathRow(b, { ts: 50500, actorId: "10000002", actorName: "D1" });

    const history: EncounterSkillHistory = {
      rosters: [],
      // 玩家 B 在 45000ms（5秒前）刚放过昏乱 7560，应排除
      cooldownEvents: [["10000006", 7560, 45000, 0]],
      resourceSnapshots: [],
    };

    const res = analyzeWipeSummary(
      { data: b.data, skillHistory: history, wipeTime: 52000 },
      {
        resolveKeySkills: () => [
          // MT 已死，排除
          makeSnapshot({
            id: 7535,
            name: "雪仇",
            ownerId: "10000001",
            ownerName: "MT",
            ownerJob: 19,
            ownerJobName: "骑士",
          }),
          // 抗死 25857 只对魔法有效，物理伤害排除
          makeSnapshot({
            id: 25857,
            name: "抗死",
            ownerId: "10000004",
            ownerName: "RDM",
            ownerJob: 35,
            ownerJobName: "赤魔",
          }),
          // 刚放过的昏乱，排除
          makeSnapshot({
            id: 7560,
            name: "昏乱",
            ownerId: "10000006",
            ownerName: "成员B",
            ownerJob: 36,
            ownerJobName: "青魔",
          }),
          // 同职业另一名存活青魔的昏乱，应保留并标记 duplicateJob: true
          makeSnapshot({
            id: 7560,
            name: "昏乱",
            ownerId: "10000005",
            ownerName: "成员A",
            ownerJob: 36,
            ownerJobName: "青魔",
          }),
        ],
      },
    );

    expect(res?.readySkills).toHaveLength(1);
    expect(res?.readySkills[0]).toMatchObject({
      id: 7560,
      ownerName: "成员A",
      ownerJobName: "青魔",
      duplicateJob: true,
    });
  });

  it("实时与批量导入一致：33 团灭、迟到 37 回填、脱战后 25 死亡与 24 人本 11 行小队切片完全等价", () => {
    const liveEvents: WipeSignalEvent[] = [];
    const batchEvents: WipeSignalEvent[] = [];
    const liveEngine = new KeigennLogEngine([], { onWipe: (ev) => liveEvents.push(ev) });
    const batchEngine = new KeigennLogEngine([], { onWipe: (ev) => batchEvents.push(ev) });

    const hitFields = Array.from({ length: 48 }, () => "0");
    hitFields[0] = "21";
    hitFields[1] = "2026-12-21T10:00:05.0000000+08:00";
    hitFields[2] = "40000001";
    hitFields[3] = "Boss";
    hitFields[4] = "8A01";
    hitFields[5] = "全屏";
    hitFields[6] = "10000001";
    hitFields[7] = "MT";
    hitFields[8] = "710003";
    hitFields[9] = "15F90000";
    hitFields[24] = "10000";
    hitFields[25] = "100000";
    hitFields[44] = "00000010";
    // 11 行模拟 16 人联盟，前 8 人为本小队（含 POV 10000001）
    const allianceIds = Array.from({ length: 16 }, (_, i) =>
      (0x10000001 + i).toString(16).toUpperCase(),
    );
    const fullLogLines = [
      "02|2026-12-21T10:00:00.0000000+08:00|10000001|MT|",
      `11|2026-12-21T10:00:00.1000000+08:00|16|${allianceIds.join("|")}|`,
      "03|2026-12-21T10:00:00.2000000+08:00|10000001|MT|13|64|0000|0|0|0|100000|100000|",
      "260|2026-12-21T10:00:01.0000000+08:00|1|1|1|1|",
      hitFields.join("|"),
      "33|2026-12-21T10:00:08.0000000+08:00|800375A1|40000010|00|00|00|00|",
      "33|2026-12-21T10:00:08.5000000+08:00|800375A1|4000000F|00|00|00|00|",
      "37|2026-12-21T10:00:08.2000000+08:00|10000001|MT|00000010|0|100000|10000|10000|0|",
      "260|2026-12-21T10:00:08.3000000+08:00|0|0|0|0|",
      "25|2026-12-21T10:00:08.6000000+08:00|10000001|MT|40000001|Boss|",
    ];

    // 批量导入路径：不触发实时播报回调，但完整保留 wipeTime / tailDeaths / partyMemberIds / settledHp
    batchEngine.processText(fullLogLines.join("\n"));
    expect(batchEvents).toHaveLength(0);

    // 实时路径：40000010 与 4000000F 同场只触发一次 onWipe
    for (const line of fullLogLines) {
      liveEngine.processLine(line);
    }
    expect(liveEvents).toHaveLength(1);
    expect(liveEvents[0]!.command).toBe(0x40000010);

    const liveEnc = liveEngine.getActiveEncountersAsEncounters(true)[0]!;
    const batchEnc = batchEngine.getActiveEncountersAsEncounters(true)[0]!;
    expect(batchEnc.wipeTime).toBe(liveEnc.wipeTime);
    expect(batchEnc.tailDeaths).toEqual(liveEnc.tailDeaths);
    expect(batchEnc.partyMemberIds).toEqual(allianceIds.slice(0, 8));
    expect(batchEnc.partyMemberIds).toEqual(liveEnc.partyMemberIds);
    expect(batchEnc.columnar!.settledHps[0]).toBe(0);

    const liveSummary = analyzeWipeSummary({
      data: liveEnc.columnar!,
      skillHistory: liveEnc.skillHistory,
      wipeTime: liveEnc.wipeTime!,
      tailDeaths: liveEnc.tailDeaths,
      partyMemberIds: new Set(liveEnc.partyMemberIds),
    });
    const batchSummary = analyzeWipeSummary({
      data: batchEnc.columnar!,
      skillHistory: batchEnc.skillHistory,
      wipeTime: batchEnc.wipeTime!,
      tailDeaths: batchEnc.tailDeaths,
      partyMemberIds: new Set(batchEnc.partyMemberIds),
    });
    expect(batchSummary).toEqual(liveSummary);
    expect(batchSummary?.downedCount).toBe(1);
    expect(batchSummary?.mainHit?.action).toBe("全屏");

    // 过本 40000003 不记录 wipeTime 也不触发 onWipe
    liveEvents.length = 0;
    liveEngine.resetAll();
    for (const line of fullLogLines.slice(0, 5)) {
      liveEngine.processLine(line);
    }
    liveEngine.processLine("33|2026-12-21T10:00:07.0000000+08:00|800375A1|40000003|00|00|00|00|");
    expect(liveEvents).toHaveLength(0);
    expect(liveEngine.getActiveEncountersAsEncounters()[0]!.wipeTime).toBeUndefined();
  });

  it("联盟过滤覆盖 readySkills 与历史基线，且未结算致死与跨来源致死可正确回退", () => {
    const roster = [
      { id: "10000001", job: 19, name: "MT", level: 100 },
      { id: "10000099", job: 24, name: "联盟外", level: 100 },
    ];
    const makePull = (startMs: number, mtMits: number) => {
      const b = createBuilder(startMs);
      const statuses = [
        { id: 1193, name: "雪仇", source: "MT" },
        { id: 1873, name: "节制", source: "H1" },
      ].slice(0, mtMits);
      addDamageRow(b, {
        ts: startMs + 10000,
        actorId: "10000001",
        actorName: "MT",
        actionCN: "大AOE",
        actionId: "9200",
        source: "分身实体",
        settledHp: mtMits === 0 ? undefined : 40000,
        statuses,
      });
      // 联盟外成员无团减，不应拉低本小队历史基线
      addDamageRow(b, {
        ts: startMs + 10020,
        actorId: "10000099",
        actorName: "联盟外",
        actionCN: "大AOE",
        actionId: "9200",
        source: "分身实体",
        settledHp: 30000,
        statuses: [],
      });
      if (mtMits === 0) {
        // 25 行来源与 21/22 分身实体不同，且未收到 37 回填（settledHp = -1）
        addDeathRow(b, {
          ts: startMs + 10300,
          actorId: "10000001",
          actorName: "MT",
          source: "本体",
        });
      }
      return {
        key: String(startMs),
        zoneId: 1234,
        data: b.data,
        skillHistory: { rosters: [roster], cooldownEvents: [], resourceSnapshots: [] },
      };
    };

    const p1 = makePull(1000, 2);
    const p2 = makePull(20000, 2);
    const cur = makePull(50000, 0);

    const res = analyzeWipeSummary(
      {
        data: cur.data,
        skillHistory: cur.skillHistory,
        wipeTime: 62000,
        zoneId: 1234,
        encounterKey: cur.key,
        partyMemberIds: new Set(["10000001"]),
        history: [p1, p2],
      },
      {
        resolveKeySkills: () => [
          makeSnapshot({
            id: 16536,
            name: "节制",
            ownerId: "10000099",
            ownerName: "联盟外",
            ownerJob: 24,
            ownerJobName: "白魔",
          }),
          makeSnapshot({
            id: 7535,
            name: "雪仇",
            ownerId: "10000001",
            ownerName: "MT",
            ownerJob: 19,
            ownerJobName: "骑士",
          }),
        ],
      },
    );

    expect(res?.mainHit).toMatchObject({
      actionCN: "大AOE",
      minPartyMitigations: 0,
      baselineMedian: 2,
    });
    expect(res?.readySkills.map((s) => s.ownerId)).toEqual(["10000001"]);
  });

  it("首波仅 1 人倒地但末尾 6 秒一波击杀 >= 3 人时，保留主波减伤摘要而非被 collapse 覆盖", () => {
    const b = createBuilder(1000);
    addDamageRow(b, {
      ts: 20000,
      actorId: "10000001",
      actorName: "MT",
      actionCN: "死刑",
      actionId: "9301",
      settledHp: 0,
    });
    addDeathRow(b, { ts: 20200, actorId: "10000001", actorName: "MT" });

    for (const [id, name] of [
      ["10000002", "D1"],
      ["10000003", "D2"],
      ["10000004", "H1"],
    ] as const) {
      addDamageRow(b, {
        ts: 32000,
        actorId: id,
        actorName: name,
        actionCN: "零减全屏",
        actionId: "9302",
        settledHp: 0,
      });
      addDeathRow(b, { ts: 32300, actorId: id, actorName: name });
    }

    const res = analyzeWipeSummary({ data: b.data, wipeTime: 34000 });
    expect(res?.collapse).toBeNull();
    expect(res?.mainHit).toMatchObject({
      actionCN: "零减全屏",
      victimCount: 3,
      minPartyMitigations: 0,
    });
  });

  it("太阳星座（中间学派 16559）仅在占星等级 >= 100 时纳入预计已转好团减", () => {
    const runWithLevel = (level: number) => {
      const b = createBuilder(1000);
      addDamageRow(b, {
        ts: 20000,
        actorId: "10000001",
        actorName: "MT",
        damageType: TYPE_MAGIC,
        settledHp: 0,
      });
      addDeathRow(b, { ts: 20300, actorId: "10000001", actorName: "MT" });
      const history: EncounterSkillHistory = {
        rosters: [[{ id: "10000002", job: 33, name: "AST", level }]],
        cooldownEvents: [],
        resourceSnapshots: [],
      };
      return analyzeWipeSummary(
        { data: b.data, skillHistory: history, wipeTime: 21000 },
        {
          resolveKeySkills: () => [
            makeSnapshot({
              id: 16559,
              name: "中间学派",
              ownerId: "10000002",
              ownerName: "AST",
              ownerJob: 33,
              ownerJobName: "占星",
            }),
          ],
        },
      );
    };

    expect(runWithLevel(90)?.readySkills).toHaveLength(0);
    expect(runWithLevel(100)?.readySkills.map((s) => s.id)).toEqual([16559]);
  });
});
