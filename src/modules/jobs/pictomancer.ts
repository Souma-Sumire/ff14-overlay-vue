import type { CooldownReduceCallback } from "@/types/JobResource";
import { parseActTimestampMs } from "@/utils/time";
import logDefinitions from "../../../cactbot/resources/netlog_defs";
import { BaseTracker } from "./baseTracker";

const PCT_ACTION_IDS = {
  TEMPERA_COAT: 34685, // 坦培拉涂层
  TEMPERA_GRASSA: 34686, // 油性坦培拉涂层
};

const PCT_STATUS_IDS = {
  TEMPERA_COAT: 3686, // 坦培拉涂层 (状态)
  TEMPERA_GRASSA: 3687, // 油性坦培拉涂层 (状态)
};

export const PCT_TRACKED_STATUS_IDS: readonly number[] = [
  PCT_STATUS_IDS.TEMPERA_COAT,
  PCT_STATUS_IDS.TEMPERA_GRASSA,
];

interface ActiveShield {
  type: "coat" | "grassa";
  expiresAt: number; // 预计自然结束的时间戳
}

/**
 * 绘灵法师资源追踪器
 * 主要逻辑：监控坦培拉涂层护盾是否因吸收伤害而提前破碎，并缩短其复唱时间。
 */
export class PictomancerTracker extends BaseTracker {
  // characterId -> 活跃护盾信息
  private activeShields: Record<string, ActiveShield> = {};
  // 记录刚刚消失的涂层，用于判定是破碎还是转化为油性。
  // characterId -> 消失时的日志时间戳
  private pendingTransitions: Record<string, number> = {};
  private pendingCount = 0;

  protected cleanupRedundantPlayers() {
    // 清理不再追踪的 ID
    for (const id in this.activeShields) {
      if (!this.playerIds.has(id)) {
        delete this.activeShields[id];
      }
    }
    for (const id in this.pendingTransitions) {
      if (!this.playerIds.has(id)) {
        delete this.pendingTransitions[id];
        this.pendingCount--;
      }
    }
  }

  public reset() {
    this.activeShields = {};
    this.pendingTransitions = {};
    this.pendingCount = 0;
  }

  public hasPendingTransitions(): boolean {
    return this.pendingCount > 0;
  }

  public getResource(_characterId: string): number | undefined {
    return undefined;
  }

  // 检查是否有等待判定的涂层已经超过了 300ms 观察期
  private checkPending(
    currentTimestamp: number,
    cooldownTracker?: Record<string, Record<number, number[]>>,
    onCooldownReduce?: CooldownReduceCallback,
  ) {
    for (const charId in this.pendingTransitions) {
      const lostAt = this.pendingTransitions[charId]!;
      if (currentTimestamp - lostAt >= 300) {
        // 观察期内没有观察到转化为油性，判定为破碎
        this.reduceCooldown(charId, 60000, cooldownTracker, onCooldownReduce);
        delete this.pendingTransitions[charId];
        this.pendingCount--;
      }
    }
  }

  public override onTick(
    timestamp: number,
    cooldownTracker?: Record<string, Record<number, number[]>>,
    onCooldownReduce?: CooldownReduceCallback,
  ) {
    if (this.pendingCount > 0 && Number.isFinite(timestamp) && timestamp > 0) {
      this.checkPending(timestamp, cooldownTracker, onCooldownReduce);
    }
  }

  public override onDeath(targetId: string) {
    delete this.activeShields[targetId];
    if (this.pendingTransitions[targetId] !== undefined) {
      delete this.pendingTransitions[targetId];
      this.pendingCount--;
    }
  }

  public override onGainEffect(
    targetId: string,
    effectId: number,
    timestamp: number,
    durationMs: number,
  ) {
    if (!this.playerIds.has(targetId)) return;
    if (effectId !== PCT_STATUS_IDS.TEMPERA_COAT && effectId !== PCT_STATUS_IDS.TEMPERA_GRASSA) {
      return;
    }
    if (!Number.isFinite(timestamp) || timestamp <= 0) return;

    if (effectId === PCT_STATUS_IDS.TEMPERA_COAT) {
      this.activeShields[targetId] = { type: "coat", expiresAt: timestamp + durationMs };
    } else {
      this.activeShields[targetId] = { type: "grassa", expiresAt: timestamp + durationMs };
      if (this.pendingTransitions[targetId] !== undefined) {
        delete this.pendingTransitions[targetId];
        this.pendingCount--;
      }
    }
  }

  public override onLoseEffect(
    targetId: string,
    effectId: number,
    timestamp: number,
    cooldownTracker?: Record<string, Record<number, number[]>>,
    onCooldownReduce?: CooldownReduceCallback,
  ) {
    if (!this.playerIds.has(targetId)) return;
    if (effectId !== PCT_STATUS_IDS.TEMPERA_COAT && effectId !== PCT_STATUS_IDS.TEMPERA_GRASSA) {
      return;
    }
    if (!Number.isFinite(timestamp) || timestamp <= 0) return;

    const shield = this.activeShields[targetId];
    if (effectId === PCT_STATUS_IDS.TEMPERA_COAT) {
      if (shield?.type === "coat") {
        if (shield.expiresAt - timestamp > 500) {
          if (this.pendingTransitions[targetId] === undefined) this.pendingCount++;
          this.pendingTransitions[targetId] = timestamp;
        }
        delete this.activeShields[targetId];
      }
    } else if (shield?.type === "grassa") {
      if (shield.expiresAt - timestamp > 500) {
        this.reduceCooldown(targetId, 30000, cooldownTracker, onCooldownReduce);
      }
      delete this.activeShields[targetId];
    }
  }

  public processLine(
    type: string,
    splitLine: string[],
    cooldownTracker: Record<string, Record<number, number[]>> = {},
    parsedTimestamp?: number,
    onCooldownReduce?: CooldownReduceCallback,
  ) {
    const isEffectLine = type === "26" || type === "30";
    if (!isEffectLine && this.pendingCount === 0) return;

    let timestamp = parsedTimestamp;
    if (this.pendingCount > 0) {
      if (timestamp === undefined) {
        timestamp = parseActTimestampMs(splitLine[1]);
      }
      if (Number.isFinite(timestamp) && timestamp > 0) {
        this.checkPending(timestamp, cooldownTracker, onCooldownReduce);
      }
    }

    if (!isEffectLine) return;

    if (type === "26") {
      const targetId = splitLine[logDefinitions.GainsEffect.fields.targetId]!;
      if (!this.playerIds.has(targetId)) return;
      const effectId = Number.parseInt(splitLine[logDefinitions.GainsEffect.fields.effectId]!, 16);
      if (effectId !== PCT_STATUS_IDS.TEMPERA_COAT && effectId !== PCT_STATUS_IDS.TEMPERA_GRASSA) {
        return;
      }
      if (timestamp === undefined) timestamp = parseActTimestampMs(splitLine[1]);
      const durationStr = splitLine[logDefinitions.GainsEffect.fields.duration];
      const durationMs = durationStr ? Number.parseFloat(durationStr) * 1000 : 0;
      this.onGainEffect(targetId, effectId, timestamp, durationMs);
    } else {
      const targetId = splitLine[logDefinitions.LosesEffect.fields.targetId]!;
      if (!this.playerIds.has(targetId)) return;
      const effectId = Number.parseInt(splitLine[logDefinitions.LosesEffect.fields.effectId]!, 16);
      if (effectId !== PCT_STATUS_IDS.TEMPERA_COAT && effectId !== PCT_STATUS_IDS.TEMPERA_GRASSA) {
        return;
      }
      if (timestamp === undefined) timestamp = parseActTimestampMs(splitLine[1]);
      this.onLoseEffect(targetId, effectId, timestamp, cooldownTracker, onCooldownReduce);
    }
  }

  /**
   * 缩短指定角色的坦培拉涂层技能 CD
   * @param characterId
   * @param amountMs 缩减的毫秒数 (普通涂层为 60000, 油性为 30000)
   * @param cooldownTracker
   */
  private reduceCooldown(
    characterId: string,
    amountMs: number,
    cooldownTracker?: Record<string, Record<number, number[]>>,
    onCooldownReduce?: CooldownReduceCallback,
  ) {
    if (cooldownTracker) {
      const history = cooldownTracker[characterId]?.[PCT_ACTION_IDS.TEMPERA_COAT];
      if (history && history.length > 0) {
        // 通过回溯最后一次技能施放的时间戳来“伪造”CD 进度
        const lastIdx = history.length - 1;
        history[lastIdx] = (history[lastIdx] ?? 0) - amountMs;
      }
    }
    onCooldownReduce?.(characterId, PCT_ACTION_IDS.TEMPERA_COAT, amountMs);
  }
}
