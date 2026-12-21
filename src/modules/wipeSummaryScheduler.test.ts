import { describe, expect, it } from "vite-plus/test";
import type { WipeEngineEvent } from "./keigennLogEngine";
import {
  WIPE_SUMMARY_COLLECT_MS,
  WIPE_SUMMARY_MAX_LATENCY_MS,
  type WipeSignalEvent,
  WipeSummaryScheduler,
  type WipeSummarySchedulerDeps,
  type WipeSummaryShown,
} from "./wipeSummaryScheduler";

/** 手动推进的假时钟 + 定时器 */
class FakeClock {
  t = 1000;
  private seq = 0;
  private timers = new Map<number, { at: number; fn: () => void }>();
  now = () => this.t;
  setTimer = (fn: () => void, ms: number) => {
    const id = ++this.seq;
    this.timers.set(id, { at: this.t + ms, fn });
    return id;
  };
  clearTimer = (h: unknown) => {
    this.timers.delete(h as number);
  };
  get active() {
    return this.timers.size;
  }
  advance(ms: number) {
    const target = this.t + ms;
    for (;;) {
      let next: [number, { at: number; fn: () => void }] | undefined;
      for (const e of this.timers)
        if (e[1].at <= target && (!next || e[1].at < next[1].at)) next = e;
      if (!next) break;
      this.timers.delete(next[0]);
      this.t = Math.max(this.t, next[1].at);
      next[1].fn();
    }
    this.t = target;
  }
}

function wipe(key: string, logTime = 0): WipeSignalEvent {
  return {
    kind: "wipe",
    command: 0x4000000f,
    logTime,
    encounter: {} as WipeSignalEvent["encounter"],
    encounterKey: key,
    zoneName: "测试副本",
    recentDeaths: 8,
    tail: {
      encounterKey: key,
      deaths: [],
      settledHpByRow: new Map(),
      sequenceByRow: new Map(),
      positiveHp: [],
    },
  };
}

function setup(over: Partial<WipeSummarySchedulerDeps<string>> = {}) {
  const clock = new FakeClock();
  const shown: WipeSummaryShown<string>[] = [];
  const spoken: string[] = [];
  const dropped: [string, string][] = [];
  const analyzed: string[] = [];
  const deps: WipeSummarySchedulerDeps<string> = {
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    enabled: () => true,
    analyze: (s) => {
      analyzed.push(s.encounterKey);
      return `summary:${s.encounterKey}`;
    },
    show: (s) => shown.push(s),
    speak: (r) => {
      spoken.push(r);
    },
    onDrop: (k, reason) => dropped.push([k, reason]),
    ...over,
  };
  const s = new WipeSummaryScheduler(deps);
  return { clock, s, shown, spoken, dropped, analyzed };
}

describe("WipeSummaryScheduler", () => {
  it("收集期间关闭摘要，即使 TTS 开着也不显示或播报", () => {
    let enabled = true;
    const { clock, s, shown, spoken } = setup({ enabled: () => enabled, ttsEnabled: () => true });
    s.handle(wipe("a"));
    clock.advance(200);
    enabled = false;
    clock.advance(300);
    expect({ shown, spoken }).toEqual({ shown: [], spoken: [] });
  });

  it("关闭时收到的第一条信号不可在重新开启后由重复信号补播", () => {
    let enabled = false;
    const { clock, s, shown } = setup({ enabled: () => enabled });
    s.handle(wipe("a"));
    enabled = true;
    s.handle(wipe("a"));
    clock.advance(500);
    expect(shown).toEqual([]);
  });

  it("收集 400ms 后显示一次，延迟在 3 秒内", () => {
    const { clock, s, shown } = setup();
    s.handle(wipe("a"));
    clock.advance(WIPE_SUMMARY_COLLECT_MS - 1);
    expect(shown).toHaveLength(0);
    clock.advance(1);
    expect(shown).toEqual([{ encounterKey: "a", result: "summary:a", latencyMs: 400 }]);
    expect(shown[0]!.latencyMs).toBeLessThanOrEqual(WIPE_SUMMARY_MAX_LATENCY_MS);
  });

  it("重复信号不重启计时，也不会再次显示", () => {
    const { clock, s, shown, analyzed } = setup();
    s.handle(wipe("a"));
    clock.advance(300);
    s.handle(wipe("a")); // 4000000F 后又来 40000010
    clock.advance(100);
    expect(shown).toHaveLength(1);
    expect(shown[0]!.latencyMs).toBe(400);
    s.handle(wipe("a"));
    clock.advance(1000);
    expect(shown).toHaveLength(1);
    expect(analyzed).toEqual(["a"]);
  });

  it("胜利取消待显示的摘要，之后同场次的团灭信号也不再触发", () => {
    const { clock, s, shown } = setup();
    s.handle(wipe("a"));
    s.handle({ kind: "victory", command: 0x40000003, logTime: 0, encounterKey: "a" });
    clock.advance(1000);
    s.handle(wipe("a"));
    clock.advance(1000);
    expect(shown).toHaveLength(0);
    expect(clock.active).toBe(0);
  });

  it.each(["zone-change", "reset", "combat-start"] as const)("%s 取消待显示的摘要", (reason) => {
    const { clock, s, shown } = setup();
    s.handle(wipe("a"));
    s.handle({ kind: "cancel", reason } satisfies WipeEngineEvent);
    clock.advance(1000);
    expect(shown).toHaveLength(0);
    expect(s.pendingCount).toBe(0);
  });

  it("下一场的信号使上一场的待显示任务作废", () => {
    const { clock, s, shown } = setup();
    s.handle(wipe("a"));
    clock.advance(100);
    s.handle(wipe("b"));
    clock.advance(1000);
    expect(shown.map((x) => x.encounterKey)).toEqual(["b"]);
  });

  it("超过 3 秒硬上限时不显示（时钟被阻塞的情况）", () => {
    const { clock, s, shown, dropped } = setup();
    s.handle(wipe("a"));
    clock.t += WIPE_SUMMARY_MAX_LATENCY_MS + 1; // 事件循环被卡住，定时器迟到
    clock.advance(0);
    expect(shown).toHaveLength(0);
    expect(dropped).toEqual([["a", "timeout"]]);
  });

  it("分析本身太慢也不显示", () => {
    const clock = new FakeClock();
    const shown: unknown[] = [];
    const dropped: string[] = [];
    const s = new WipeSummaryScheduler<string>({
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      enabled: () => true,
      analyze: () => {
        clock.t += WIPE_SUMMARY_MAX_LATENCY_MS;
        return "late";
      },
      show: (x) => shown.push(x),
      onDrop: (_, r) => dropped.push(r),
    });
    s.handle(wipe("a"));
    clock.advance(WIPE_SUMMARY_COLLECT_MS);
    expect(shown).toHaveLength(0);
    expect(dropped).toEqual(["timeout"]);
  });

  it("分析返回 null 或抛错时不显示，也不影响下一场", () => {
    let mode: "null" | "throw" | "ok" = "null";
    const { clock, s, shown, dropped } = setup({
      analyze: (sig) => {
        if (mode === "null") return null;
        if (mode === "throw") throw new Error("boom");
        return `ok:${sig.encounterKey}`;
      },
    });
    s.handle(wipe("a"));
    clock.advance(500);
    mode = "throw";
    s.handle(wipe("b"));
    clock.advance(500);
    mode = "ok";
    s.handle(wipe("c"));
    clock.advance(500);
    expect(dropped).toEqual([
      ["a", "empty"],
      ["b", "error"],
    ]);
    expect(shown.map((x) => x.result)).toEqual(["ok:c"]);
  });

  it("TTS 默认关闭：没有 ttsEnabled 时不播报", () => {
    const { clock, s, shown, spoken } = setup();
    s.handle(wipe("a"));
    clock.advance(500);
    expect(shown).toHaveLength(1);
    expect(spoken).toHaveLength(0);
  });

  it("TTS 开启时播报；同步抛错或异步失败都不影响显示", async () => {
    const order: string[] = [];
    let fail: "sync" | "async" = "sync";
    const { clock, s, shown } = setup({
      ttsEnabled: () => true,
      show: (x) => order.push(`show:${x.encounterKey}`),
      speak: (r) => {
        order.push(`speak:${r}`);
        if (fail === "sync") throw new Error("no cactbot");
        return Promise.reject(new Error("tts failed"));
      },
    });
    s.handle(wipe("a"));
    expect(() => clock.advance(500)).not.toThrow();
    fail = "async";
    s.handle(wipe("b"));
    clock.advance(500);
    await Promise.resolve();
    expect(order).toEqual(["show:a", "speak:summary:a", "show:b", "speak:summary:b"]);
    expect(shown).toHaveLength(0); // show 被覆盖，结果记录在 order
  });

  it("关闭设置时不调度", () => {
    const { clock, s, shown, analyzed } = setup({ enabled: () => false });
    s.handle(wipe("a"));
    clock.advance(1000);
    expect(shown).toHaveLength(0);
    expect(analyzed).toHaveLength(0);
    expect(clock.active).toBe(0);
  });

  it("reset 清空已处理记录（导入 / 清空历史后）", () => {
    const { clock, s, shown } = setup();
    s.handle(wipe("a"));
    clock.advance(500);
    s.reset();
    s.handle(wipe("a"));
    clock.advance(500);
    expect(shown).toHaveLength(2);
  });

  it("400ms 首次分析为空后，3000ms 内迟到的 tail-update 可唤醒重试且仅展示与播报一次", () => {
    let ready = false;
    const spoken: string[] = [];
    const { clock, s, shown } = setup({
      analyze: (sig) => (ready ? `summary:${sig.encounterKey}` : null),
      ttsEnabled: () => true,
      speak: (r) => {
        spoken.push(r);
      },
    });
    s.handle({ ...wipe("a"), kind: "candidate" });
    clock.advance(400);
    expect(shown).toHaveLength(0);

    // 600ms 时迟到证据到达
    clock.advance(200);
    ready = true;
    s.handle({ kind: "tail-update", encounterKey: "a" });
    s.handle({ kind: "tail-update", encounterKey: "a" });
    clock.advance(60);
    expect(shown).toHaveLength(1);
    expect(shown[0]!.latencyMs).toBe(650);
    expect(spoken).toEqual(["summary:a"]);

    // 已展示后再来 tail-update 不会二次触发
    s.handle({ kind: "tail-update", encounterKey: "a" });
    clock.advance(100);
    expect(shown).toHaveLength(1);
    expect(spoken).toHaveLength(1);
  });

  it("超过 3000ms 总时限或收到 victory/cancel 后，迟到 tail-update 不再唤醒", () => {
    let ready = false;
    const { clock, s, shown } = setup({
      analyze: (sig) => (ready ? `summary:${sig.encounterKey}` : null),
    });
    s.handle({ ...wipe("a"), kind: "candidate" });
    clock.advance(400);
    s.handle({ kind: "victory", command: 0x40000003, logTime: 0, encounterKey: "a" });
    ready = true;
    s.handle({ kind: "tail-update", encounterKey: "a" });
    clock.advance(100);
    expect(shown).toHaveLength(0);

    // 另一场超过 3000ms
    ready = false;
    s.handle({ ...wipe("b"), kind: "candidate" });
    clock.advance(400);
    clock.advance(2700);
    ready = true;
    s.handle({ kind: "tail-update", encounterKey: "b" });
    clock.advance(100);
    expect(shown).toHaveLength(0);
  });
});
