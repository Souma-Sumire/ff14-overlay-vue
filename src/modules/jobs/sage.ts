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
    for (const state of [this.stacks, this.lastGenTime]) {
      for (const id in state) {
        if (!this.playerIds.has(id)) delete state[id];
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

  public override onAbility(sourceId: string, abilityId: number, timestamp: number) {
    if (!this.playerIds.has(sourceId) || Number.isNaN(timestamp)) return;
    this.updateStacks(sourceId, timestamp);
    if (
      abilityId === SGE_ACTION_IDS.DRUOCHOLE ||
      abilityId === SGE_ACTION_IDS.KERACHOLE ||
      abilityId === SGE_ACTION_IDS.IXOCHOLE ||
      abilityId === SGE_ACTION_IDS.TAUROCHOLE
    ) {
      this.consumeStack(sourceId);
    } else if (abilityId === SGE_ACTION_IDS.RHIZOMATA) {
      this.addStack(sourceId);
    }
  }

  public override onDeath(targetId: string) {
    if (this.playerIds.has(targetId)) {
      this.stacks[targetId] = 0;
      delete this.lastGenTime[targetId];
      this.stateVersion++;
    }
  }

  public processLine(
    type: string,
    splitLine: string[],
    _cooldownTracker?: Record<string, Record<number, number[]>>,
    parsedTimestamp?: number,
  ) {
    if (type !== "21" && type !== "22" && type !== "25") return;

    switch (type) {
      case "21": // Ability
      case "22":
        {
          const sourceId = splitLine[logDefinitions.Ability.fields.sourceId]!;
          if (!this.playerIds.has(sourceId)) return;
          const timestamp =
            parsedTimestamp !== undefined ? parsedTimestamp : parseActTimestampMs(splitLine[1]);
          if (Number.isNaN(timestamp)) return;
          const id = Number.parseInt(splitLine[logDefinitions.Ability.fields.id]!, 16);
          this.onAbility(sourceId, id, timestamp);
        }
        break;

      case "25": // Death
        this.onDeath(splitLine[logDefinitions.WasDefeated.fields.targetId]!);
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
