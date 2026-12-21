import { describe, expect, it } from "vite-plus/test";
import {
  decodeFlagsPacked,
  isShiftFlagInt,
  processAbilityLine,
  processFlags,
  unscrambleDamageRange,
} from "@/utils/flags";
import { ColumnarTableBuilder, ROW_FLAG_AA, ROW_FLAG_DOT, unpackRowFlags } from "./keigennColumnar";
import { KeigennLogEngine } from "./keigennLogEngine";

/** 偏移毫秒 → ACT 时间戳（同一小时内） */
function ts(ms: number): string {
  const p = (n: number, w: number) => String(n).padStart(w, "0");
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `2026-01-01T20:${p(m, 2)}:${p(s, 2)}.${p(ms % 1000, 3)}0000+08:00`;
}

const BOSS = "40001234";
const PLAYER = "10000001";
const PLAYER2 = "10000002";
const NAME = "Tank One";
const NAME2 = "Healer Two";

/** 21/22 敌方魔法伤害（flags 550003），伤害 hex 末尾补 0000；leadFlag 给出时伤害放在第二效果槽 */
function hit(
  t: number,
  seq: string,
  leadFlag?: string,
  actionId = "ABCD",
  actionName = "Big Hit",
  opts: { lineType?: "21" | "22"; targetId?: string; targetName?: string } = {},
): string {
  const f: string[] = Array.from({ length: 48 }, () => "0");
  f[0] = opts.lineType ?? "21";
  f[1] = ts(t);
  f[2] = BOSS;
  f[3] = "Boss";
  f[4] = actionId;
  f[5] = actionName;
  f[6] = opts.targetId ?? PLAYER;
  f[7] = opts.targetName ?? NAME;
  if (leadFlag) {
    f[8] = leadFlag;
    f[10] = "550003";
    f[11] = "186A00000";
  } else {
    f[8] = "550003";
    f[9] = "186A00000";
  }
  f[24] = "50000";
  f[25] = "100000";
  f[44] = seq;
  f[45] = "0";
  f[46] = "1";
  f[47] = "hash";
  return f.join("|");
}

function effect(t: number, seq: string, hp: number, targetId = PLAYER, targetName = NAME): string {
  return `37|${ts(t)}|${targetId}|${targetName}|${seq}|${hp}|100000|0|0|0|hash`;
}

function makeEngine() {
  const engine = new KeigennLogEngine([], {
    actionCN: true,
    lang: "zhCn",
  });
  engine.setPrimaryPlayerFromOverlay(0x10000001);
  engine.setPartyFromOverlay([
    { id: PLAYER, name: NAME, inParty: true, job: 21, level: 100 },
    { id: PLAYER2, name: NAME2, inParty: true, job: 24, level: 100 },
  ]);
  engine.processLine(`01|${ts(0)}|FFFF|测试副本|hash`);
  engine.processLine(`260|${ts(1000)}|1|1|hash`);
  return engine;
}

describe("37 结算血量回填", () => {
  it("同一目标的相邻序号分别回填到各自的伤害行", () => {
    const engine = makeEngine();
    engine.processLine(hit(2000, "00001000"));
    engine.processLine(hit(2010, "00001001"));
    engine.processLine(effect(2050, "00001000", 50000));
    engine.processLine(effect(2060, "00001001", 30000));

    const data = engine.getActiveEncounter().builder.data;
    expect(data.count).toBe(2);
    expect(Array.from(data.settledHps.subarray(0, 2))).toEqual([50000, 30000]);
  });

  it("未匹配的序号不会回填", () => {
    const engine = makeEngine();
    engine.processLine(hit(2000, "00002000"));
    engine.processLine(effect(2050, "00002001", 10000));

    const data = engine.getActiveEncounter().builder.data;
    expect(data.count).toBe(1);
    expect(data.settledHps[0]).toBe(-1);
  });

  it("22 多目标同序号与 37 逆序结算均能准确回填", () => {
    const engine = makeEngine();
    engine.processLine(
      hit(2000, "00002100", undefined, "ABCD", "Raidwide", {
        lineType: "22",
        targetId: PLAYER,
        targetName: NAME,
      }),
    );
    engine.processLine(
      hit(2000, "00002100", undefined, "ABCD", "Raidwide", {
        lineType: "22",
        targetId: PLAYER2,
        targetName: NAME2,
      }),
    );
    // 逆序先结算 PLAYER2，再结算 PLAYER
    engine.processLine(effect(2050, "00002100", 42000, PLAYER2, NAME2));
    engine.processLine(effect(2060, "00002100", 61000, PLAYER, NAME));

    const data = engine.getActiveEncounter().builder.data;
    expect(data.count).toBe(2);
    expect(Array.from(data.settledHps.subarray(0, 2))).toEqual([61000, 42000]);
  });

  it("超过 256 条待结算记录后淘汰最早条目", () => {
    const engine = makeEngine();
    for (let i = 0; i < 260; i++) {
      const seq = (0x5000 + i).toString(16).toUpperCase().padStart(8, "0");
      engine.processLine(hit(2000 + i * 10, seq));
    }
    // 最早的第 0 条已被淘汰，第 259 条仍在队列中
    engine.processLine(effect(6000, "00005000", 12345));
    engine.processLine(effect(6010, "00005103", 54321));

    const data = engine.getActiveEncounter().builder.data;
    expect(data.settledHps[0]).toBe(-1);
    expect(data.settledHps[259]).toBe(54321);
  });

  it("命中待结算行时触发 onRowUpdated，未命中时不触发", () => {
    let updates = 0;
    const engine = new KeigennLogEngine(
      [],
      { actionCN: true, lang: "zhCn" },
      { onRowUpdated: () => updates++ },
    );
    engine.setPrimaryPlayerFromOverlay(0x10000001);
    engine.setPartyFromOverlay([
      { id: PLAYER, name: NAME, inParty: true, job: 21, level: 100 },
      { id: PLAYER2, name: NAME2, inParty: true, job: 24, level: 100 },
    ]);
    engine.processLine(`01|${ts(0)}|FFFF|测试副本|hash`);
    engine.processLine(`260|${ts(1000)}|1|1|hash`);
    engine.processLine(hit(2000, "00006000"));
    engine.processLine(effect(2050, "00006001", 40000));
    expect(updates).toBe(0);
    engine.processLine(effect(2060, "00006000", 50000));
    expect(updates).toBe(1);
  });
});

describe("切图职业量谱追踪", () => {
  it("脱战切图后保留已知队伍成员的量谱追踪", () => {
    const engine = makeEngine();
    // 白魔（PLAYER2）施放安慰之心（0x4093 = 16531），百合应从 3 减为 2
    const cast = hit(2000, "00007000", undefined, "4093", "Afflatus Solace", {
      targetId: PLAYER,
      targetName: NAME,
    }).split("|");
    cast[2] = PLAYER2;
    cast[3] = NAME2;
    engine.processLine(cast.join("|"));
    engine.processLine(hit(2100, "00007001"));

    const snaps = engine.getActiveEncounter().skillHistory.resourceSnapshots;
    expect(snaps.at(-1)?.resources?.[24]?.[PLAYER2]).toBe(2);
  });
});

describe("21 伤害效果槽", () => {
  it("第一槽是带高位标志的 0x0E 前置效果时，读取第二槽的伤害", () => {
    for (const lead of ["E", "E80E"]) {
      const engine = makeEngine();
      engine.processLine(hit(2000, "00003000", lead));
      const data = engine.getActiveEncounter().builder.data;
      expect.soft(data.count, lead).toBe(1);
      expect.soft(data.amounts[0], lead).toBe(100000);
    }
  });

  it("processAbilityLine 按低字节 0x0E 跳读第二槽，且不误跳 1E", () => {
    for (const lead of ["E", "E80E"]) {
      const res = processAbilityLine(hit(2000, "00003001", lead).split("|"));
      expect.soft(res.isAttack, lead).toBe(true);
      expect.soft(res.amount, lead).toBe(100000);
    }
    const nonShift = processAbilityLine(hit(2000, "00003002", "1E").split("|"));
    expect(nonShift.isAttack).toBe(false);
    expect(nonShift.amount).toBe(0);
  });

  it("连续两个 0x0E 前置槽时，KeigennLogEngine 与 processAbilityLine 均读取第三槽伤害", () => {
    const f = hit(2000, "00003003", "5FB0E").split("|");
    f[10] = "17410E";
    f[11] = "0";
    f[12] = "550003";
    f[13] = "186A00000";
    const line = f.join("|");

    const engine = makeEngine();
    engine.processLine(line);
    const data = engine.getActiveEncounter().builder.data;
    expect(data.count).toBe(1);
    expect(data.amounts[0]).toBe(100000);

    const res = processAbilityLine(f);
    expect(res.isAttack).toBe(true);
    expect(res.amount).toBe(100000);
  });
});

describe("战斗内的 AA 与 DoT 入库并打标", () => {
  const tick = (t: number, type: "DoT" | "HoT") =>
    `24|${ts(t)}|${PLAYER}|${NAME}|${type}|0|3E8|50000|100000|0|0|hash`;

  it("技能名称包含攻击字样时不误标为平 A", () => {
    const engine = makeEngine();
    engine.processLine(hit(2000, "00004010", undefined, "4FB4", "攻击：高功率激光"));
    engine.processLine(hit(2100, "00004011", undefined, "BAB0", "範囲攻撃"));
    engine.processLine(hit(2200, "00004012", undefined, "FFFFFE", "Heavy Attack"));
    const data = engine.getActiveEncounter().builder.data;
    expect(data.count).toBe(3);
    for (let i = 0; i < data.count; i++) {
      expect(unpackRowFlags(data.metaPacked[i]!) & ROW_FLAG_AA).toBe(0);
    }
  });

  it("战斗前后的持续伤害和治疗不产生空场次，也不追加到已结束的场次", () => {
    const engine = new KeigennLogEngine([], { actionCN: true, lang: "zhCn" });
    engine.setPrimaryPlayerFromOverlay(0x10000001);
    engine.processText(
      [tick(500, "DoT"), tick(600, "HoT"), `260|${ts(1000)}|1|1|hash`, tick(2200, "DoT")].join(
        "\n",
      ),
    );
    expect(engine.getActiveEncountersAsEncounters(true)).toMatchObject([
      { rowCount: 1, duration: "00:01", columnar: { dotCount: 1, nonHealCount: 1 } },
    ]);
    engine.processText(
      [tick(2400, "HoT"), `260|${ts(3000)}|0|0|hash`, tick(3500, "DoT"), tick(3600, "HoT")].join(
        "\n",
      ),
    );
    expect(engine.getActiveEncountersAsEncounters(true)).toMatchObject([
      { rowCount: 2, duration: "00:02", columnar: { dotCount: 1, nonHealCount: 1 } },
    ]);
  });

  it("乱序或无效的时间戳不回退场次时长，下一场独立计时", () => {
    const engine = makeEngine();
    engine.processLine(hit(11000, "00004013"));
    engine.processLine(tick(5000, "DoT"));
    expect(engine.getActiveEncounter().duration).toBe("00:10");
    engine.processLine(tick(6000, "HoT").replace(ts(6000), "invalid"));
    expect(engine.getActiveEncounter().duration).toBe("00:10");

    engine.processLine(tick(13000, "HoT"));
    engine.processLine(hit(9000, "00004014"));
    engine.processLine(`260|${ts(12000)}|0|0|hash`);
    expect(engine.getActiveEncounter().duration).toBe("00:12");

    engine.processLine(`260|${ts(15000)}|1|1|hash`);
    engine.processLine(tick(16000, "DoT"));
    expect(engine.getActiveEncounter().duration).toBe("00:01");
  });

  it("平 A、unknown_ 技能与 DoT 行均保留入库，且正确设置 ROW_FLAG_AA / ROW_FLAG_DOT / dotCount", () => {
    const engine = makeEngine();
    engine.processLine(hit(2000, "00004020", undefined, "9", "Attack"));
    engine.processLine(hit(2100, "00004021", undefined, "8C49", "unknown_8c49"));
    engine.processLine(hit(2200, "00004022", undefined, "7", "unknown_7"));
    engine.processLine(hit(2300, "00004023", undefined, "BAB0", "unknown_bab0"));
    engine.processLine(`24|${ts(2400)}|${PLAYER}|${NAME}|DoT|0|3E8|50000|100000|0|0|hash`);
    const data = engine.getActiveEncounter().builder.data;
    expect(data.count).toBe(5);
    expect(data.dotCount).toBe(1);
    expect(unpackRowFlags(data.metaPacked[0]!) & ROW_FLAG_AA).not.toBe(0);
    expect(data.strings[data.actionStrIdxs[1]!]).toBe("攻击");
    expect(data.strings[data.actionCNStrIdxs[1]!]).toBe("攻击");
    expect(unpackRowFlags(data.metaPacked[1]!) & ROW_FLAG_AA).not.toBe(0);
    expect(data.strings[data.actionStrIdxs[2]!]).toBe("攻击");
    expect(data.strings[data.actionCNStrIdxs[2]!]).toBe("攻击");
    expect(unpackRowFlags(data.metaPacked[2]!) & ROW_FLAG_AA).not.toBe(0);
    expect(data.strings[data.actionStrIdxs[3]!]).toBe("unknown_bab0");
    expect(data.strings[data.actionCNStrIdxs[3]!]).toBe("岩石弹");
    expect(unpackRowFlags(data.metaPacked[3]!) & ROW_FLAG_AA).toBe(0);
    expect(unpackRowFlags(data.metaPacked[4]!) & ROW_FLAG_DOT).not.toBe(0);
    expect(data.strings[data.actionStrIdxs[4]!]).toBe("DoT");
  });
});

describe("统一基元与列式索引回归", () => {
  it("flags 共享基元与 processFlags 口径一致", () => {
    expect(isShiftFlagInt(0xe80e)).toBe(true);
    expect(isShiftFlagInt(0x1e)).toBe(false);
    expect(unscrambleDamageRange("186A00000", 0, 9)).toBe(100000);
    expect(processFlags("550003")).toMatchObject({ effect: "damage done", type: "magic" });
    expect(processFlags("200004")).toMatchObject({ effect: "heal", type: "heal" });
    expect(decodeFlagsPacked(0x60003) & 0xf).toBe(0);
    expect((decodeFlagsPacked(0x60003) >>> 4) & 0xf).toBe(2);
  });

  it("列式字符串索引列使用 Uint32Array 可存储超过 65535 的索引", () => {
    const builder = new ColumnarTableBuilder(0, "", 4);
    expect(builder.data.actionStrIdxs).toBeInstanceOf(Uint32Array);
    expect(builder.data.actionCNStrIdxs).toBeInstanceOf(Uint32Array);
    expect(builder.data.sourceStrIdxs).toBeInstanceOf(Uint32Array);
    expect(builder.data.idStrIdxs).toBeInstanceOf(Uint32Array);
    builder.appendRow(0, 100, 100, 100, -1, 0, 0, 70000, 70001, 70002, 70003, 0, 0, 0, -1, 0, -1);
    expect(builder.data.actionStrIdxs[0]).toBe(70000);
    expect(builder.data.actionCNStrIdxs[0]).toBe(70001);
    expect(builder.data.sourceStrIdxs[0]).toBe(70002);
    expect(builder.data.idStrIdxs[0]).toBe(70003);
  });
});

describe("JobResourceManager 统一追踪回归", () => {
  it("学者秘策免消耗并在死亡时清理秘策状态", () => {
    const schId = "10000003";
    const engine = new KeigennLogEngine([], {
      actionCN: true,
      lang: "zhCn",
    });
    engine.setPrimaryPlayerFromOverlay(0x10000003);
    engine.setPartyFromOverlay([{ id: schId, name: "SCH", inParty: true, job: 28, level: 100 }]);
    engine.processLine(`01|${ts(0)}|FFFF|测试副本|hash`);
    engine.processLine(`260|${ts(1000)}|1|1|hash`);
    // 以太超流 (0xA6 = 166) -> 3 层
    const flow = hit(1200, "00000001", undefined, "A6", "Aetherflow", {
      targetId: schId,
      targetName: "SCH",
    }).split("|");
    flow[2] = schId;
    flow[3] = "SCH";
    engine.processLine(flow.join("|"));
    // 获得秘策状态 (0x768 = 1896)
    engine.processLine(`26|${ts(1300)}|768|秘策|15.00|${schId}|SCH|${schId}|SCH|00|0|0|hash`);
    // 施放不屈不挠之策 (0xDFF = 3583) 不应消耗以太超流层数
    const indom = hit(1400, "00000002", undefined, "DFF", "Indomitability", {
      targetId: schId,
      targetName: "SCH",
    }).split("|");
    indom[2] = schId;
    indom[3] = "SCH";
    engine.processLine(indom.join("|"));
    engine.processLine(
      hit(1500, "00000003", undefined, "ABCD", "Hit", { targetId: schId, targetName: "SCH" }),
    );
    const snapBeforeDeath = engine.getActiveEncounter().skillHistory.resourceSnapshots.at(-1);
    expect(snapBeforeDeath?.resources?.[28]?.[schId]).toBe(3);
    expect(snapBeforeDeath?.schRecitation?.[schId]).toBe(true);

    // 死亡后层数归零且秘策状态清除
    engine.processLine(`25|${ts(1600)}|${schId}|SCH|${BOSS}|Boss|hash`);
    const snapAfterDeath = engine.getActiveEncounter().skillHistory.resourceSnapshots.at(-1);
    expect(snapAfterDeath?.resources?.[28]?.[schId]).toBe(0);
    expect(snapAfterDeath?.schRecitation?.[schId]).toBeUndefined();
  });

  it("绘灵涂层提前破碎触发 60s 冷却缩减事件", () => {
    const pctId = "10000004";
    const engine = new KeigennLogEngine([{ id: 34685, minLevel: 10 }], {
      actionCN: true,
      lang: "zhCn",
    });
    engine.setPrimaryPlayerFromOverlay(0x10000004);
    engine.setPartyFromOverlay([{ id: pctId, name: "PCT", inParty: true, job: 42, level: 100 }]);
    engine.processLine(`01|${ts(0)}|FFFF|测试副本|hash`);
    engine.processLine(`260|${ts(1000)}|1|1|hash`);
    // 获得坦培拉涂层状态 (0xE66 = 3686) 持续 10s
    engine.processLine(`26|${ts(1200)}|E66|坦培拉涂层|10.00|${pctId}|PCT|${pctId}|PCT|00|0|0|hash`);
    // 2s 后提前失去涂层
    engine.processLine(`30|${ts(3200)}|E66|坦培拉涂层|0.00|${pctId}|PCT|${pctId}|PCT|00|0|0|hash`);
    // 再过 500ms 触发观察期结算（非油性转化）
    engine.processLine(
      hit(3700, "00000010", undefined, "ABCD", "Hit", { targetId: pctId, targetName: "PCT" }),
    );

    const reduceEv = engine
      .getActiveEncounter()
      .skillHistory.cooldownEvents.find((ev) => ev[3] === 1 && ev[0] === pctId);
    expect(reduceEv).toEqual([pctId, 34685, 60000, 1]);
  });

  it("切职业后清理旧职业追踪状态", () => {
    const pid = "10000005";
    const engine = new KeigennLogEngine([], {
      actionCN: true,
      lang: "zhCn",
    });
    engine.setPrimaryPlayerFromOverlay(0x10000005);
    engine.setPartyFromOverlay([{ id: pid, name: "Player", inParty: true, job: 19, level: 100 }]);
    engine.processLine(`01|${ts(0)}|FFFF|测试副本|hash`);
    engine.processLine(`260|${ts(1000)}|1|1|hash`);
    engine.processLine(
      hit(1100, "00000020", undefined, "ABCD", "Hit", { targetId: pid, targetName: "Player" }),
    );
    expect(
      engine.getActiveEncounter().skillHistory.resourceSnapshots.at(-1)?.resources?.[19]?.[pid],
    ).toBe(100);

    // 切换为黑骑 (32)
    engine.setPartyFromOverlay([{ id: pid, name: "Player", inParty: true, job: 32, level: 100 }]);
    engine.processLine(
      hit(1200, "00000021", undefined, "ABCD", "Hit", { targetId: pid, targetName: "Player" }),
    );
    const snap = engine.getActiveEncounter().skillHistory.resourceSnapshots.at(-1);
    expect(snap?.resources?.[19]?.[pid]).toBeUndefined();
    expect(snap?.resources?.[32]?.[pid]).toBe(10000);
  });
});
