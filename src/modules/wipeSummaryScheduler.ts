/**
 * 团灭摘要调度：每个场次最多一次，收集约 400ms 迟到证据后分析并显示，3 秒硬上限。
 * 时钟与定时器全部注入，便于单测；延迟用单调时钟（performance.now）计算。
 */
import type { WipeEngineEvent } from "./keigennLogEngine";

export const WIPE_SUMMARY_COLLECT_MS = 400;
export const WIPE_SUMMARY_RETRY_DEBOUNCE_MS = 50;
export const WIPE_SUMMARY_MAX_LATENCY_MS = 3000;
const DONE_KEYS_LIMIT = 64;

export type WipeSignalEvent = Extract<WipeEngineEvent, { kind: "wipe" | "candidate" }>;

export interface WipeSummaryShown<T> {
  encounterKey: string;
  result: T;
  /** 第一个有效信号到显示的单调时钟延迟 */
  latencyMs: number;
}

export interface WipeSummarySchedulerDeps<T> {
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  /** 信号到达时和实际输出前都必须处于启用状态 */
  enabled: () => boolean;
  /** 同步分析；返回 null 表示不显示 */
  analyze: (signal: WipeSignalEvent) => T | null;
  show: (shown: WipeSummaryShown<T>) => void;
  /** 可选播报；失败不得影响显示 */
  speak?: (result: T) => Promise<unknown> | void;
  ttsEnabled?: () => boolean;
  /** 超时或分析异常时的诊断回调 */
  onDrop?: (encounterKey: string, reason: "timeout" | "error" | "empty") => void;
}

interface PendingWipe {
  key: string;
  signal: WipeSignalEvent;
  firstAt: number;
  timer: unknown;
}

interface RetryCandidate {
  signal: WipeSignalEvent;
  firstAt: number;
}

export class WipeSummaryScheduler<T> {
  private pending = new Map<string, PendingWipe>();
  /** 首次分析为空但在 3000ms 总时限内等待迟到尾部证据唤醒的场次 */
  private retry = new Map<string, RetryCandidate>();
  /** 已处理（显示 / 胜利取消 / 丢弃）的场次，防止重复信号再次触发 */
  private done = new Set<string>();

  constructor(private deps: WipeSummarySchedulerDeps<T>) {}

  handle(ev: WipeEngineEvent): void {
    if (ev.kind === "cancel") {
      this.cancelAll();
      return;
    }
    if (ev.kind === "victory") {
      this.cancel(ev.encounterKey);
      this.markDone(ev.encounterKey);
      return;
    }
    if (ev.kind === "tail-update") {
      const key = ev.encounterKey;
      const r = this.retry.get(key);
      if (!r || this.pending.has(key) || this.done.has(key)) return;
      if (!this.deps.enabled()) {
        this.retry.delete(key);
        this.markDone(key);
        return;
      }
      const remaining = WIPE_SUMMARY_MAX_LATENCY_MS - (this.deps.now() - r.firstAt);
      if (remaining <= 0) {
        this.retry.delete(key);
        this.markDone(key);
        return;
      }
      this.retry.delete(key);
      const entry: PendingWipe = { key, signal: r.signal, firstAt: r.firstAt, timer: undefined };
      entry.timer = this.deps.setTimer(
        () => this.fire(entry),
        Math.min(WIPE_SUMMARY_RETRY_DEBOUNCE_MS, remaining),
      );
      this.pending.set(key, entry);
      return;
    }
    const key = ev.encounterKey;
    // 重复信号不重启计时；已处理的场次不再触发
    if (this.pending.has(key) || this.done.has(key)) return;
    if (!this.deps.enabled()) {
      this.retry.delete(key);
      this.markDone(key);
      return;
    }
    // 新场次的信号到来时，旧场次的待显示/待重试任务作废（若同场次在 retry 中则保留原 firstAt）
    const existingRetry = this.retry.get(key);
    this.cancelAll();
    const firstAt = existingRetry?.firstAt ?? this.deps.now();
    const remaining = WIPE_SUMMARY_MAX_LATENCY_MS - (this.deps.now() - firstAt);
    if (remaining <= 0) {
      this.markDone(key);
      return;
    }
    const entry: PendingWipe = { key, signal: ev, firstAt, timer: undefined };
    entry.timer = this.deps.setTimer(
      () => this.fire(entry),
      Math.min(WIPE_SUMMARY_COLLECT_MS, remaining),
    );
    this.pending.set(key, entry);
  }

  /** 取消某场次的待显示任务（胜利、外部清空等） */
  cancel(key: string): void {
    this.retry.delete(key);
    const p = this.pending.get(key);
    if (!p) return;
    this.deps.clearTimer(p.timer);
    this.pending.delete(key);
    this.markDone(key);
  }

  /** 切区域、手动清空、导入、卸载、下一把开始时调用 */
  cancelAll(): void {
    this.retry.clear();
    for (const key of this.pending.keys()) this.cancel(key);
  }

  /** 导入 / 清空历史后旧场次键失去意义 */
  reset(): void {
    this.cancelAll();
    this.done.clear();
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  private markDone(key: string) {
    this.done.add(key);
    if (this.done.size > DONE_KEYS_LIMIT) {
      const oldest = this.done.values().next().value;
      if (oldest !== undefined) this.done.delete(oldest);
    }
  }

  private fire(p: PendingWipe) {
    const { key } = p;
    if (this.pending.get(key) !== p) return;
    this.pending.delete(key);
    this.markDone(key);
    if (!this.deps.enabled()) return;
    if (this.deps.now() - p.firstAt > WIPE_SUMMARY_MAX_LATENCY_MS) {
      this.deps.onDrop?.(key, "timeout");
      return;
    }
    let result: T | null;
    try {
      result = this.deps.analyze(p.signal);
    } catch {
      this.deps.onDrop?.(key, "error");
      return;
    }
    if (result === null) {
      // 仍在 3000ms 总时限内时，允许后续迟到的尾部 25/37 唤醒重试（不重启 firstAt）
      if (this.deps.now() - p.firstAt < WIPE_SUMMARY_MAX_LATENCY_MS) {
        this.done.delete(key);
        this.retry.set(key, { signal: p.signal, firstAt: p.firstAt });
      }
      this.deps.onDrop?.(key, "empty");
      return;
    }
    const latencyMs = this.deps.now() - p.firstAt;
    if (latencyMs > WIPE_SUMMARY_MAX_LATENCY_MS) {
      this.deps.onDrop?.(key, "timeout");
      return;
    }
    this.retry.delete(key);
    this.deps.show({ encounterKey: key, result, latencyMs });
    if (this.deps.speak && this.deps.ttsEnabled?.()) {
      try {
        const ret = this.deps.speak(result);
        if (ret && typeof (ret as Promise<unknown>).catch === "function") {
          (ret as Promise<unknown>).catch(() => {});
        }
      } catch {
        // 播报失败不影响显示
      }
    }
  }
}
