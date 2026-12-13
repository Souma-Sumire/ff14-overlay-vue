import { parseActTimestampMs } from "@/utils/time";
import logDefinitions from "../../../cactbot/resources/netlog_defs";
import { BaseTracker } from "./baseTracker";

const SGE_ACTION_IDS = {
  DRUOCHOLE: 24296, // 灵橡清汁
  KERACHOLE: 24298, // 坚角清汁
  IXOCHOLE: 24299, // 寄生清汁
  TAUROCHOLE: 24303, // 白牛清汁
  RHIZOMATA: 24309, // 根素
};

export class SageTracker extends BaseTracker {
  // characterId -> current stacks (0-3)
  private stacks: Record<string, number> = {};
  // characterId -> last generation timestamp
  private lastGenTime: Record<string, number> = {};

  protected cleanupRedundantPlayers() {
    for (const id in this.stacks) {
      if (!this.playerIds.has(id)) {
        delete this.stacks[id];
        delete this.lastGenTime[id];
      }
    }
  }

  public reset() {
    this.stacks = {};
    this.lastGenTime = {};
    this.stateVersion++;
  }

  public getResource(characterId: string): number | undefined {
    return this.stacks[characterId] ?? 3;
  }

  public override exportTrackedState() {
    const resources: Record<string, number> = {};
    for (const id of this.playerIds) {
      resources[id] = this.stacks[id] ?? 3;
    }
    return { resources };
  }

  public fill() {
    const now = Date.now();
    for (const id of this.playerIds) {
      this.stacks[id] = 3;
      this.lastGenTime[id] = now;
    }
    this.stateVersion++;
  }

  public processLine(
    type: string,
    splitLine: string[],
    _cooldownTracker?: Record<string, Record<number, number[]>>,
    parsedTimestamp?: number,
  ) {
    // 并不是每一行都有时间戳或者我们关注的来源
    // 我们主要在 Ability 的时候更新，因为资源读取通常也在 Ability 发生时
    if (type !== "21" && type !== "22" && type !== "25") return;

    switch (type) {
      case "21": // Ability
      case "22":
        {
          const sourceId = splitLine[logDefinitions.Ability.fields.sourceId]!;
          if (!this.playerIds.has(sourceId)) return; // 只跟踪对应的贤者玩家

          const timestamp =
            parsedTimestamp !== undefined ? parsedTimestamp : parseActTimestampMs(splitLine[1]);
          if (Number.isNaN(timestamp)) return;

          this.updateStacks(sourceId, timestamp);

          const id = Number.parseInt(splitLine[logDefinitions.Ability.fields.id]!, 16);

          // 消耗蛇胆
          if (
            id === SGE_ACTION_IDS.DRUOCHOLE ||
            id === SGE_ACTION_IDS.KERACHOLE ||
            id === SGE_ACTION_IDS.IXOCHOLE ||
            id === SGE_ACTION_IDS.TAUROCHOLE
          ) {
            this.consumeStack(sourceId);
          }
          // 获得一个蛇胆
          else if (id === SGE_ACTION_IDS.RHIZOMATA) {
            this.addStack(sourceId);
          }
        }
        break;

      case "25": // Death
        {
          const targetId = splitLine[logDefinitions.WasDefeated.fields.targetId]!;
          if (this.playerIds.has(targetId)) {
            this.stacks[targetId] = 0;
            delete this.lastGenTime[targetId];
            this.stateVersion++;
          }
        }
        break;
    }
  }

  private updateStacks(characterId: string, now: number) {
    if (!this.lastGenTime[characterId]) {
      this.lastGenTime[characterId] = now;
      if (this.stacks[characterId] === undefined) {
        this.stacks[characterId] = 3;
      }
      return;
    }

    const elapsed = now - this.lastGenTime[characterId];
    const generations = Math.floor(elapsed / 20000);

    if (generations > 0) {
      const current = this.stacks[characterId] ?? 0;
      const next = Math.min(3, current + generations);
      if (next !== current) {
        this.stacks[characterId] = next;
        this.stateVersion++;
      }
      this.lastGenTime[characterId] += generations * 20000;
    }
  }

  private consumeStack(characterId: string) {
    const current = this.stacks[characterId] || 0;
    if (current > 0) {
      this.stacks[characterId] = current - 1;
      this.stateVersion++;
    }
  }

  private addStack(characterId: string) {
    const current = this.stacks[characterId] || 0;
    const next = Math.min(3, current + 1);
    if (next !== current) {
      this.stacks[characterId] = next;
      this.stateVersion++;
    }
  }
}
