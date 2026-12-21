import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { KeigennLogEngine, type WipeEngineEvent } from "./keigennLogEngine";
import { analyzeWipe } from "./wipeAnalyzer";
import { WipeSummaryScheduler } from "./wipeSummaryScheduler";

// #region 合成日志行

const BASE = Date.parse("2026-01-01T20:00:00.000+08:00");

/** 偏移毫秒 → ACT 时间戳（同一小时内） */
function ts(ms: number): string {
  const total = ms;
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const f = total % 1000;
  const p = (n: number, w: number) => String(n).padStart(w, "0");
  return `2026-01-01T20:${p(m, 2)}:${p(s, 2)}.${p(f, 3)}0000+08:00`;
}

const BOSS = "40001234";
const PARTY = ["10000001", "10000002", "10000003", "10000004"];
const NAMES = ["Tank One", "Healer Two", "Melee Three", "Caster Four"];
const JOBS = [21, 24, 34, 25];

const L = {
  zone: (t: number, name = "测试副本") => `01|${ts(t)}|FFFF|${name}|hash`,
  start: (t: number) => `260|${ts(t)}|1|1|hash`,
  stop: (t: number) => `260|${ts(t)}|0|0|hash`,
  ac: (t: number, cmd: string) => `33|${ts(t)}|80037569|${cmd}|00|00|00|00|hash`,
  /** 21 敌方魔法伤害（flags 550003），伤害 hex 末尾补 0000 */
  hit(
    t: number,
    target: number,
    seq: string,
    opts: { idx?: number; cnt?: number; dmg?: number } = {},
  ) {
    const f: string[] = Array.from({ length: 48 }, () => "0");
    f[0] = "21";
    f[1] = ts(t);
    f[2] = BOSS;
    f[3] = "Boss";
    f[4] = "ABCD";
    f[5] = "Big Hit";
    f[6] = PARTY[target]!;
    f[7] = NAMES[target]!;
    f[8] = "550003";
    f[9] = `${(opts.dmg ?? 100000).toString(16).toUpperCase()}0000`;
    f[24] = "50000";
    f[25] = "100000";
    f[44] = seq;
    f[45] = String(opts.idx ?? target);
    f[46] = String(opts.cnt ?? PARTY.length);
    f[47] = "hash";
    return f.join("|");
  },
  death: (t: number, target: number, terrain = false) =>
    `25|${ts(t)}|${PARTY[target]}|${NAMES[target]}|${terrain ? "E0000000" : BOSS}|${terrain ? "" : "Boss"}|hash`,
  effect: (t: number, target: number, seq: string, hp: number) =>
    `37|${ts(t)}|${PARTY[target]}|${NAMES[target]}|${seq}|${hp}|100000|0|0|0|hash`,
};

function makeEngine(withWipe = true) {
  const events: WipeEngineEvent[] = [];
  const engine = new KeigennLogEngine(
    [],
    { parseAA: false, parseDoT: false, actionCN: true, lang: "zhCn" },
    withWipe ? { onWipe: (ev) => events.push(ev) } : undefined,
  );
  engine.setPrimaryPlayerFromOverlay(0x10000001);
  engine.setPartyFromOverlay(
    PARTY.map((id, i) => ({ id, name: NAMES[i]!, inParty: true, job: JOBS[i]!, level: 100 })),
  );
  const feed = (...lines: string[]) => lines.forEach((l) => engine.processLine(l));
  const wipes = () => events.filter((e) => e.kind === "wipe");
  return { engine, events, feed, wipes };
}

/** 一把：进本、开战、一次三人共享序号的 AoE（37 结算为 0）、三人死亡 */
function pullUntilDeaths(feed: (...l: string[]) => void, at = 10_000) {
  feed(L.start(at));
  for (const i of [0, 1, 2]) feed(L.hit(at + 20_000, i, "0000ABCD", { idx: i, cnt: 3 }));
  for (const i of [0, 1, 2]) feed(L.effect(at + 20_050, i, "0000ABCD", 0));
  for (const i of [0, 1, 2]) feed(L.death(at + 20_100 + i, i));
}

// #endregion

describe("团灭信号绑定", () => {
  it("33 先于 260：绑定当前场次，携带最近死亡数与同一击序号", () => {
    const { engine, feed, wipes } = makeEngine();
    feed(L.zone(0));
    pullUntilDeaths(feed);
    feed(L.ac(32_000, "4000000F"));
    expect(wipes()).toHaveLength(1);
    const ev = wipes()[0]!;
    if (ev.kind !== "wipe") throw new Error("unreachable");
    expect(ev.encounterKey).toBe(ts(10_000));
    expect(ev.zoneName).toBe("测试副本");
    expect(ev.logTime).toBe(BASE + 32_000);
    expect(ev.recentDeaths).toBe(3);
    expect(new Set(ev.tail.sequenceByRow.values())).toEqual(new Set(["0000ABCD"]));
    expect(ev.encounter).toBe(engine.getActiveEncounter());

    // 引擎输出直接交给分析器：三人同一击（按序号合并）
    const a = analyzeWipe({
      data: ev.encounter.builder.data,
      skillHistory: ev.encounter.skillHistory,
      wipeTime: ev.logTime,
      zoneName: ev.zoneName,
      encounterKey: ev.encounterKey,
      tail: ev.tail,
    })!;
    expect(a.downed).toHaveLength(3);
    expect(a.linkedCount).toBe(3);
    expect(a.hit!.merge).toBe("sequence");
    expect(a.hit!.source).toBe("Boss");
  });

  it("260 先于 33：仍归属刚结束的场次", () => {
    const { feed, wipes } = makeEngine();
    feed(L.zone(0));
    pullUntilDeaths(feed);
    feed(L.stop(31_000), L.ac(32_000, "4000000F"));
    const ev = wipes()[0];
    expect(ev?.kind === "wipe" ? ev.encounterKey : null).toBe(ts(10_000));
  });

  it("重复信号（4000000F 后 40000010）都绑定同一场次，由调度器去重", () => {
    const { feed, wipes } = makeEngine();
    feed(L.zone(0));
    pullUntilDeaths(feed);
    feed(L.ac(32_000, "4000000F"), L.stop(32_500), L.ac(33_000, "40000010"));
    const keys = wipes().map((e) => (e.kind === "wipe" ? e.encounterKey : ""));
    expect(keys).toEqual([ts(10_000), ts(10_000)]);
  });

  it("没有最近队员死亡时不发信号（进本、无战斗重置、过期信号）", () => {
    const { feed, wipes } = makeEngine();
    feed(L.zone(0), L.ac(1_000, "4000000F")); // 进本时没有场次
    feed(L.start(10_000), L.hit(20_000, 0, "00000001"), L.ac(25_000, "40000010"));
    expect(wipes()).toHaveLength(0);
    feed(L.death(26_000, 0), L.ac(26_000 + 15_001, "40000010"));
    expect(wipes()).toHaveLength(0);
  });

  it("未知 33 指令忽略", () => {
    const { feed, events } = makeEngine();
    feed(L.zone(0));
    pullUntilDeaths(feed);
    events.length = 0;
    for (const cmd of ["40000001", "40000007", "4000000C", "80000001", "40000011"]) {
      feed(L.ac(31_000, cmd));
    }
    expect(events).toHaveLength(0);
  });

  it("胜利指令产生 victory 事件（40000003 与 40000002）", () => {
    const { feed, events } = makeEngine();
    feed(L.zone(0));
    pullUntilDeaths(feed);
    events.length = 0;
    feed(L.ac(31_000, "40000002"), L.ac(31_500, "40000003"));
    expect(events.map((e) => e.kind)).toEqual(["victory", "victory"]);
  });

  it("切区域、立刻开下一把、重置都发出取消", () => {
    const { engine, feed, events } = makeEngine();
    feed(L.zone(0));
    pullUntilDeaths(feed);
    feed(L.ac(32_000, "4000000F"), L.stop(33_000), L.start(40_000));
    expect(events.at(-1)).toEqual({ kind: "cancel", reason: "combat-start" });
    feed(L.zone(50_000, "别的地方"));
    expect(events.at(-1)).toEqual({ kind: "cancel", reason: "zone-change" });
    engine.resetAll();
    expect(events.at(-1)).toEqual({ kind: "cancel", reason: "reset" });
  });
});

describe("尾部证据", () => {
  it("迟来的旧伤害正血量结算不算死亡后复活", () => {
    const { feed, wipes } = makeEngine();
    feed(
      L.zone(0),
      L.start(10_000),
      L.hit(28_000, 0, "0000AAA0"),
      L.hit(30_000, 0, "0000AAA1"),
      L.effect(30_050, 0, "0000AAA1", 0),
      L.death(30_100, 0),
      L.effect(31_200, 0, "0000AAA0", 5000),
      L.ac(32_000, "4000000F"),
    );
    const ev = wipes()[0]!;
    if (ev.kind !== "wipe") throw new Error("missing wipe signal");
    expect(
      analyzeWipe({
        data: ev.encounter.builder.data,
        wipeTime: ev.logTime,
        zoneName: ev.zoneName,
        tail: ev.tail,
      })?.linkedCount,
    ).toBe(1);
  });

  it("下一场开始后，上一场的 25 和使用相同序号的 37 都被丢弃", () => {
    const { engine, feed } = makeEngine();
    feed(
      L.zone(0),
      L.start(10_000),
      L.hit(30_000, 0, "00000001"),
      L.stop(30_100),
      L.start(31_000),
      L.hit(31_050, 0, "00000001"),
      L.effect(30_200, 0, "00000001", 0),
      L.death(30_300, 0),
    );
    const data = engine.getActiveEncounter().builder.data;
    expect(data.deathCount).toBe(0);
    expect(data.settledHps[0]).toBe(-1);
  });

  it("脱战后、淡入前回满血也不算战斗中复活", () => {
    const { feed, wipes } = makeEngine();
    feed(L.zone(0));
    pullUntilDeaths(feed);
    feed(L.stop(31_100), L.effect(31_300, 0, "0000DCBA", 100000), L.ac(32_000, "4000000F"));
    const ev = wipes()[0]!;
    if (ev.kind !== "wipe") throw new Error("missing wipe signal");
    expect(
      analyzeWipe({
        data: ev.encounter.builder.data,
        wipeTime: ev.logTime,
        zoneName: ev.zoneName,
        tail: ev.tail,
      })?.downed,
    ).toHaveLength(3);
  });

  it.each([true, false])("全部死亡和结算都迟到，仍只显示一次（先脱战 %s）", (stopFirst) => {
    const { feed, events, engine } = makeEngine();
    feed(L.zone(0), L.start(10_000), L.hit(30_000, 0, "F1234567"));
    const stop = L.stop(30_200);
    const signal = L.ac(30_300, "4000000F");
    feed(...(stopFirst ? [stop, signal] : [signal, stop]));
    const timers: (() => void)[] = [];
    const shown: number[] = [];
    const scheduler = new WipeSummaryScheduler<number>({
      enabled: () => true,
      now: () => 0,
      setTimer: (fn) => timers.push(fn),
      clearTimer: () => {},
      analyze: (s) =>
        analyzeWipe({
          data: s.encounter.builder.data,
          encounterKey: s.encounterKey,
          zoneName: s.zoneName,
          wipeTime: s.logTime,
          tail: s.tail,
        })?.linkedCount ?? null,
      show: ({ result }) => {
        shown.push(result);
      },
    });
    for (const ev of events) scheduler.handle(ev);
    feed(L.effect(30_100, 0, "F1234567", 0), L.death(30_150, 0));
    for (const fn of timers) fn();
    expect(shown).toEqual([1]);
    expect(engine.getActiveEncounter().builder.data.count).toBe(1);
  });

  it("重置后的回满血不能抹掉团灭前的死亡", () => {
    const { feed, wipes } = makeEngine();
    feed(L.zone(0));
    pullUntilDeaths(feed);
    feed(L.ac(32_000, "4000000F"), L.stop(32_100));
    for (const i of [0, 1, 2]) feed(L.effect(32_200, i, "0000DCBA", 100000));
    const ev = wipes()[0]!;
    if (ev.kind !== "wipe") throw new Error("missing wipe signal");
    const a = analyzeWipe({
      data: ev.encounter.builder.data,
      skillHistory: ev.encounter.skillHistory,
      wipeTime: ev.logTime,
      encounterKey: ev.encounterKey,
      zoneName: ev.zoneName,
      tail: ev.tail,
    });
    expect(a?.linkedCount).toBe(3);
  });

  it("CombatData 提前开下一把时，也取消旧场次的待发摘要", () => {
    const { engine, feed, events } = makeEngine();
    feed(L.zone(0));
    pullUntilDeaths(feed);
    feed(L.ac(32_000, "4000000F"), L.stop(32_100));
    engine.syncCombatDataFromOverlay("测试副本", "00:01");
    expect(events.at(-1)).toEqual({ kind: "cancel", reason: "combat-start" });
  });

  it("战斗结束后迟到的 37 / 25 只进尾部证据，不回写表格", () => {
    const { engine, feed, wipes } = makeEngine();
    feed(L.zone(0), L.start(10_000));
    feed(L.hit(30_000, 0, "00000010"), L.hit(30_000, 3, "00000010", { idx: 1 }));
    feed(L.death(30_100, 0));
    const enc = engine.getActiveEncounter();
    const data = enc.builder.data;
    const countBefore = data.count;
    feed(L.ac(31_000, "4000000F"), L.stop(31_500));
    // 结算晚到：P1 的 37 在信号之后
    feed(L.effect(31_600, 0, "00000010", 0));
    // 战斗结束后 P4 死亡
    feed(L.death(32_000, 3));
    // 超过尾部截止（信号后 3 秒）的证据不收
    feed(L.death(34_600, 2));
    const ev = wipes()[0]!;
    if (ev.kind !== "wipe") throw new Error("unreachable");
    expect(data.count).toBe(countBefore);
    expect(data.settledHps[0]).toBe(-1);
    expect([...ev.tail.settledHpByRow]).toEqual([[0, 0]]);
    expect(ev.tail.deaths.map((d) => d.actorId)).toEqual(["10000004"]);
    expect(ev.tail.deaths[0]!.source).toBe("Boss");

    const a = analyzeWipe({
      data,
      skillHistory: enc.skillHistory,
      wipeTime: ev.logTime,
      zoneName: ev.zoneName,
      tail: ev.tail,
    })!;
    expect(a.downed.map((d) => d.actorId)).toEqual(["10000001", "10000004"]);
    expect(a.linkedCount).toBe(1);
  });

  it("33 先于 260 到达且 400ms 后才收到 25/37 时，仍能唤醒调度器并仅展示与播报一次", () => {
    let now = 0;
    const timers: Array<{ at: number; fn: () => void; cancelled: boolean }> = [];
    const shown: Array<{ key: string; linked: number }> = [];
    const spoken: string[] = [];
    const scheduler = new WipeSummaryScheduler<NonNullable<ReturnType<typeof analyzeWipe>>>({
      now: () => now,
      setTimer: (fn, ms) => {
        const t = { at: now + ms, fn, cancelled: false };
        timers.push(t);
        return t;
      },
      clearTimer: (h) => {
        (h as { cancelled: boolean }).cancelled = true;
      },
      enabled: () => true,
      analyze: (sig) =>
        analyzeWipe({
          data: sig.encounter.builder.data,
          skillHistory: sig.encounter.skillHistory,
          wipeTime: sig.logTime,
          zoneName: sig.zoneName,
          tail: sig.tail,
        }),
      show: ({ encounterKey, result }) =>
        shown.push({ key: encounterKey, linked: result.linkedCount }),
      ttsEnabled: () => true,
      speak: (r) => {
        spoken.push(r.hit?.action ?? "unknown");
      },
    });
    const advance = (ms: number) => {
      const target = now + ms;
      while (true) {
        const next = timers
          .filter((t) => !t.cancelled && t.at <= target)
          .sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        next.cancelled = true;
        now = next.at;
        next.fn();
      }
      now = target;
    };

    const engine = new KeigennLogEngine(
      [],
      { parseAA: false, parseDoT: false, actionCN: true, lang: "zhCn" },
      { onWipe: (ev) => scheduler.handle(ev) },
    );
    engine.setPrimaryPlayerFromOverlay(0x10000001);
    engine.setPartyFromOverlay(
      PARTY.map((id, i) => ({ id, name: NAMES[i]!, inParty: true, job: JOBS[i]!, level: 100 })),
    );
    engine.processLine(L.zone(0));
    engine.processLine(L.start(10_000));
    engine.processLine(L.hit(20_000, 0, "00000077"));
    // 0ms: 33 先于 260，且此时尚无死亡 -> candidate
    engine.processLine(L.ac(20_100, "4000000F"));
    // 400ms: 首次分析为空，进入 retry
    advance(400);
    expect(shown).toHaveLength(0);
    // 600ms: 尚未收到 260，迟到的 37 与 25 写入正常战斗表并唤醒 retry
    advance(200);
    engine.processLine(L.effect(20_650, 0, "00000077", 0));
    engine.processLine(L.death(20_700, 0));
    advance(60);
    expect(shown).toHaveLength(1);
    expect(shown[0]!.linked).toBe(1);
    expect(spoken).toEqual(["Big Hit"]);
    // 800ms: 收到 260 后不会二次展示或播报
    advance(140);
    engine.processLine(L.stop(20_900));
    advance(500);
    expect(shown).toHaveLength(1);
    expect(spoken).toHaveLength(1);
  });

  it("37 携带无效 HP 时不提前消费待结算行，后续合法结算仍可回填", () => {
    const { engine, feed } = makeEngine();
    feed(L.zone(0), L.start(10_000));
    feed(L.hit(20_000, 0, "00000088"));
    // 空 HP 不应消费待结算记录
    feed(`37|${ts(20_050)}|${PARTY[0]}|${NAMES[0]}|00000088||100000|0|0|0|hash`);
    feed(L.effect(20_100, 0, "00000088", 0));
    expect(engine.getActiveEncounter().builder.data.settledHps[0]).toBe(0);
  });

  it("同一目标相邻序号的结算不会串行（字符串键）", () => {
    const { engine, feed } = makeEngine();
    feed(L.zone(0), L.start(10_000));
    feed(L.hit(20_000, 0, "00000001"), L.hit(20_100, 0, "00000002"));
    feed(L.effect(20_200, 0, "00000002", 0), L.effect(20_300, 0, "00000001", 5000));
    const s = engine.getActiveEncounter().builder.data.settledHps;
    expect([s[0], s[1]]).toEqual([5000, 0]);
  });
});

describe("静默路径", () => {
  it("导入中途截断的战斗不会被下一条实时 33 误用", () => {
    const { engine, feed, events } = makeEngine();
    const lines = [L.zone(0)];
    pullUntilDeaths((...more) => lines.push(...more));
    engine.processText(lines.join("\n"));
    feed(L.ac(32_000, "4000000F"));
    expect(events).toEqual([]);
  });

  it("processText（导入 / 批量回放）不触发任何团灭事件", () => {
    const lines: string[] = [];
    const feed = (...l: string[]) => lines.push(...l);
    feed(L.zone(0));
    pullUntilDeaths(feed);
    feed(L.ac(32_000, "4000000F"), L.stop(33_000), L.start(40_000), L.zone(50_000));
    const { engine, events } = makeEngine();
    engine.processText(lines.join("\r\n"));
    expect(events).toHaveLength(0);
    // 表格照常生成
    expect(engine.getActiveEncountersAsEncounters().some((e) => (e.rowCount ?? 0) > 0)).toBe(true);
  });

  it("24 人联盟中 inParty=false 的其他小队成员不混入本小队团灭摘要", () => {
    const { engine, feed, events } = makeEngine();
    engine.setPartyFromOverlay([
      { id: "10000001", name: "Tank One", inParty: true, job: 19, level: 100 },
      { id: "10000002", name: "Healer Two", inParty: true, job: 24, level: 100 },
      { id: "10000099", name: "Alliance Outsider", inParty: false, job: 19, level: 100 },
    ]);
    feed(L.zone(0), L.start(10_000));
    // 只有联盟外人死亡，本小队无人死亡
    feed(`25|${ts(25_000)}|10000099|Alliance Outsider|40001234|Boss|hash`);
    feed(L.ac(26_000, "4000000F"));
    const ev = events.find(
      (e): e is Extract<WipeEngineEvent, { kind: "wipe" | "candidate" }> =>
        e.kind === "wipe" || e.kind === "candidate",
    );
    expect(ev?.recentDeaths ?? 0).toBe(0);
    if (ev) {
      const a = analyzeWipe({
        data: ev.encounter.builder.data,
        skillHistory: ev.encounter.skillHistory,
        wipeTime: ev.logTime,
        zoneName: ev.zoneName,
        tail: ev.tail,
      });
      expect(a).toBeNull();
    }
  });

  it("setWipeTrackingEnabled(false) 关闭后不触发团灭事件且释放尾部缓存", () => {
    const { engine, feed, events } = makeEngine();
    engine.setWipeTrackingEnabled(false);
    feed(L.zone(0));
    pullUntilDeaths(feed);
    feed(L.ac(32_000, "4000000F"), L.stop(33_000), L.death(33_500, 3));
    expect(events).toHaveLength(0);
    // 重新开启后下一场恢复正常
    engine.setWipeTrackingEnabled(true);
    feed(L.start(40_000));
    feed(L.hit(50_000, 0, "00000099"), L.effect(50_050, 0, "00000099", 0), L.death(50_100, 0));
    feed(L.ac(51_000, "4000000F"));
    expect(events.some((e) => e.kind === "wipe")).toBe(true);
  });

  it("不传 onWipe 的引擎（导入 Worker）照常工作", () => {
    const { engine, feed } = makeEngine(false);
    feed(L.zone(0));
    pullUntilDeaths(feed);
    feed(L.ac(32_000, "4000000F"), L.stop(33_000), L.death(33_500, 3));
    expect(engine.getActiveEncounter().builder.data.count).toBe(6);
  });
});

const REPLAY = fileURLToPath(
  new URL("../../cactbot/docs/logs/TheAbyssalFractureExtreme.log", import.meta.url),
);

describe("公开样本回放", () => {
  it.skipIf(!existsSync(REPLAY))(
    "真实受击和死亡行加合成 33，核对 27 次零血结算与致死技能",
    () => {
      // 这三场都过本。截在下面的 25 行之后，仅为检验致死关联追加合成 33。
      // 每对为公开文件中从 1 开始的 [死亡行, 受击行]，以 37 的目标、序号、零血及 25 来源人工核对。
      const pairs = [
        [13866, 13638],
        [13884, 13675],
        [15027, 14919],
        [15031, 14920],
        [15406, 15280],
        [27664, 27526],
        [33720, 33544],
        [42552, 42447],
        [49275, 49077],
        [49359, 49218],
        [50422, 50298],
        [50424, 50292],
        [50425, 50296],
        [58163, 58012],
        [68190, 68069],
        [83909, 83734],
        [85050, 84965],
        [85790, 85642],
        [85794, 85643],
        [101100, 100897],
        [101801, 101684],
        [104181, 103983],
        [104462, 104318],
        [104463, 104317],
        [104464, 104321],
        [104465, 104319],
        [104468, 104320],
      ] as const;
      const lines = readFileSync(REPLAY, "utf8").split(/\r?\n/);
      for (const [deathLine, hitLine] of pairs) {
        let matched = false;
        const engine = new KeigennLogEngine(
          [],
          { parseAA: false, parseDoT: false, actionCN: true, lang: "zhCn" },
          {
            onWipe: (ev) => {
              if (ev.kind !== "wipe") return;
              const data = ev.encounter.builder.data;
              const a = analyzeWipe({
                data,
                skillHistory: ev.encounter.skillHistory,
                wipeTime: ev.logTime,
                encounterKey: ev.encounterKey,
                zoneName: ev.zoneName,
                tail: ev.tail,
              });
              const hit = lines[hitLine - 1]!.split("|");
              const row = a?.downed.find((d) => d.actorId === hit[6])?.lethal?.rowIdx;
              matched =
                row !== undefined &&
                data.settledHps[row] === 0 &&
                ev.tail.sequenceByRow.get(row) === hit[44] &&
                data.strings[data.idStrIdxs[row]!] === hit[4];
              if (deathLine === 104468 && row !== undefined) {
                // 五人被三个同名分身击杀。序号分别是 11483、11484、11485，人数为 1、3、1。
                expect(a?.downed).toHaveLength(5);
                expect(a?.linkedCount).toBe(3);
                expect(a?.hit?.sequence).toBe("00011484");
              }
            },
          },
        );
        const start = deathLine >= 71099 ? 71099 : deathLine >= 35934 ? 35934 : 1;
        for (let n = start; n <= deathLine; ++n) engine.processLine(lines[n - 1]!);
        engine.processLine(
          [
            "33",
            lines[deathLine - 1]!.split("|")[1],
            "80037569",
            "4000000F",
            "00",
            "00",
            "00",
            "00",
            "hash",
          ].join("|"),
        );
        expect(matched, "死亡行 " + deathLine + " 应关联受击行 " + hitLine).toBe(true);
      }
    },
    15000,
  );

  it.skipIf(!existsSync(REPLAY))(
    "TheAbyssalFractureExtreme.log 没有团灭信号：不产生团灭事件、摘要或播报",
    () => {
      const events: WipeEngineEvent[] = [];
      let t = 0;
      const timers: { at: number; fn: () => void }[] = [];
      const shown: unknown[] = [];
      const spoken: unknown[] = [];
      const scheduler = new WipeSummaryScheduler<string>({
        now: () => t,
        setTimer: (fn, ms) => timers.push({ at: t + ms, fn }),
        clearTimer: () => {},
        enabled: () => true,
        ttsEnabled: () => true,
        analyze: () => "x",
        show: (s) => shown.push(s),
        speak: (r) => {
          spoken.push(r);
        },
      });
      const engine = new KeigennLogEngine(
        [],
        { parseAA: false, parseDoT: false, actionCN: true, lang: "zhCn" },
        {
          onWipe: (ev) => {
            events.push(ev);
            scheduler.handle(ev);
          },
        },
      );
      const text = readFileSync(REPLAY, "utf8");
      let lines = 0;
      for (const line of text.split("\n")) {
        engine.processLine(line);
        lines++;
      }
      t += 10_000;
      for (const tm of timers) if (tm.at <= t) tm.fn();
      expect(lines).toBeGreaterThan(100_000);
      expect(events.filter((e) => e.kind === "wipe")).toHaveLength(0);
      expect(shown).toHaveLength(0);
      expect(spoken).toHaveLength(0);
      // 样本里的 40000003 是胜利
      expect(events.filter((e) => e.kind === "victory")).toHaveLength(3);
    },
  );
});
