import { describe, expect, it } from "vite-plus/test";
import { processAbilityLine } from "@/utils/flags";
import { ROW_FLAG_AA, unpackRowFlags } from "./keigennColumnar";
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

function makeEngine(parseAA = false) {
  const engine = new KeigennLogEngine([], {
    parseAA,
    parseDoT: false,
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
      { parseAA: false, parseDoT: false, actionCN: true, lang: "zhCn" },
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

describe("parseAA 过滤", () => {
  it("中文表有非平 A 译名的 unknown_ 技能保留原名且不标记为平 A", () => {
    const engine = makeEngine(false);
    // 0xBAB0 在中文表里的译名为「岩石弹」
    engine.processLine(hit(2000, "00004000", undefined, "BAB0", "unknown_bab0"));
    const data = engine.getActiveEncounter().builder.data;
    expect(data.count).toBe(1);
    expect(data.strings[data.actionStrIdxs[0]!]).toBe("unknown_bab0");
    expect(data.strings[data.actionCNStrIdxs[0]!]).toBe("岩石弹");
    expect(unpackRowFlags(data.metaPacked[0]!) & ROW_FLAG_AA).toBe(0);
  });

  it("真正的平 A 与未收录的 unknown_ 技能在 parseAA=false 时会被过滤", () => {
    const engine = makeEngine(false);
    engine.processLine(hit(2000, "00004010", undefined, "7", "unknown_7"));
    engine.processLine(hit(2100, "00004011", undefined, "8C49", "unknown_8c49"));
    engine.processLine(hit(2200, "00004012", undefined, "FFFFFE", "unknown_fffffe"));
    engine.processLine(hit(2300, "00004013", undefined, "8", "攻击"));
    engine.processLine(hit(2400, "00004014", undefined, "9", "Attack"));
    const data = engine.getActiveEncounter().builder.data;
    expect(data.count).toBe(0);
  });

  it("parseAA=true 时保留平 A 与 unknown_ 技能，且名称与 ROW_FLAG_AA 保持一致", () => {
    const engine = makeEngine(true);
    engine.processLine(hit(2000, "00004020", undefined, "9", "Attack"));
    engine.processLine(hit(2100, "00004021", undefined, "8C49", "unknown_8c49"));
    engine.processLine(hit(2200, "00004022", undefined, "7", "unknown_7"));
    engine.processLine(hit(2300, "00004023", undefined, "BAB0", "unknown_bab0"));
    const data = engine.getActiveEncounter().builder.data;
    expect(data.count).toBe(4);
    expect(data.strings[data.actionStrIdxs[1]!]).toBe("攻击");
    expect(data.strings[data.actionCNStrIdxs[1]!]).toBe("攻击");
    expect(unpackRowFlags(data.metaPacked[1]!) & ROW_FLAG_AA).not.toBe(0);
    expect(data.strings[data.actionStrIdxs[2]!]).toBe("攻击");
    expect(data.strings[data.actionCNStrIdxs[2]!]).toBe("攻击");
    expect(unpackRowFlags(data.metaPacked[2]!) & ROW_FLAG_AA).not.toBe(0);
    expect(data.strings[data.actionStrIdxs[3]!]).toBe("unknown_bab0");
    expect(data.strings[data.actionCNStrIdxs[3]!]).toBe("岩石弹");
    expect(unpackRowFlags(data.metaPacked[3]!) & ROW_FLAG_AA).toBe(0);
  });
});
