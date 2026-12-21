import { parseActTimestampMs } from "@/utils/time";
import logDefinitions from "../../../cactbot/resources/netlog_defs";
import { BaseTracker } from "./baseTracker";

const SCH_ACTION_IDS = {
  AETHERFLOW: 166, // 以太超流
  DISSIPATION: 3587, // 转化
  ENERGY_DRAIN: 167, // 能量吸收
  INDOMITABILITY: 3583, // 不屈不挠之策
  SACRED_SOIL: 188, // 野战治疗阵
  EXCOGITATION: 7434, // 深谋远虑之策
  RECITATION: 16542, // 秘策
};

const SCH_STATUS_IDS = {
  RECITATION: 1896, // 秘策
};

const SCH_RECITATION_RECAST_MS = 90000;

export const SCH_TRACKED_STATUS_IDS: readonly number[] = [SCH_STATUS_IDS.RECITATION];

export function isScholarRecitationFree(skillId: number): boolean {
  return skillId === SCH_ACTION_IDS.INDOMITABILITY || skillId === SCH_ACTION_IDS.EXCOGITATION;
}

export function getScholarRecitationExtraText(
  skillId: number,
  timestamp: number,
  lastUsed?: number,
): string {
  if (!isScholarRecitationFree(skillId) || !lastUsed || lastUsed <= 0) return "";
  const recFreeAt = lastUsed + SCH_RECITATION_RECAST_MS;
  return timestamp < recFreeAt ? Math.ceil((recFreeAt - timestamp) / 1000).toString() : "";
}

export class ScholarTracker extends BaseTracker {
  // characterId -> current stacks (0-3)
  private stacks: Record<string, number> = {};
  // characterId -> has recitation buff
  private recitation: Record<string, boolean> = {};
  // characterId -> last usage of Recitation
  private lastRecitationUsed: Record<string, number> = {};

  protected cleanupRedundantPlayers() {
    for (const id in this.stacks) {
      if (!this.playerIds.has(id)) {
        delete this.stacks[id];
        delete this.recitation[id];
        delete this.lastRecitationUsed[id];
      }
    }
  }

  public reset() {
    this.stacks = {};
    this.recitation = {};
    this.lastRecitationUsed = {};
    this.stateVersion++;
  }

  public getResource(characterId: string): number | undefined {
    return this.stacks[characterId] ?? 0;
  }

  public override exportTrackedState() {
    const resources: Record<string, number> = {};
    let schRecitation: Record<string, boolean> | undefined;
    let schLastRecitationUsed: Record<string, number> | undefined;
    for (const id of this.playerIds) {
      resources[id] = this.stacks[id] ?? 0;
      if (this.recitation[id]) {
        if (!schRecitation) schRecitation = {};
        schRecitation[id] = true;
      }
      const lastRec = this.lastRecitationUsed[id];
      if (lastRec) {
        if (!schLastRecitationUsed) schLastRecitationUsed = {};
        schLastRecitationUsed[id] = lastRec;
      }
    }
    return { resources, schRecitation, schLastRecitationUsed };
  }

  public fill() {
    for (const id of this.playerIds) {
      this.stacks[id] = 3;
    }
    this.stateVersion++;
  }

  public isReady(characterId: string, skillId: number, cost: number): boolean {
    // 如果有秘策，且技能是不屈(3583)或深谋(7434)，则无视消耗
    if (this.recitation[characterId] && isScholarRecitationFree(skillId)) {
      return true;
    }
    return (this.stacks[characterId] ?? 0) >= cost;
  }

  public getExtraText(
    characterId: string,
    skillId: number,
    timestamp: number,
    _allCooldowns: Record<number, number[]>,
  ): string {
    return getScholarRecitationExtraText(skillId, timestamp, this.lastRecitationUsed[characterId]);
  }

  public override onAbility(sourceId: string, abilityId: number, timestamp: number) {
    if (!this.playerIds.has(sourceId)) return;
    if (abilityId === SCH_ACTION_IDS.RECITATION) {
      this.lastRecitationUsed[sourceId] = timestamp;
      this.stateVersion++;
    }
    if (abilityId === SCH_ACTION_IDS.AETHERFLOW || abilityId === SCH_ACTION_IDS.DISSIPATION) {
      if (this.stacks[sourceId] !== 3) {
        this.stacks[sourceId] = 3;
        this.stateVersion++;
      }
      return;
    }
    if (isScholarRecitationFree(abilityId)) {
      if (!this.recitation[sourceId]) {
        this.consumeStack(sourceId);
      }
    } else if (
      abilityId === SCH_ACTION_IDS.ENERGY_DRAIN ||
      abilityId === SCH_ACTION_IDS.SACRED_SOIL
    ) {
      this.consumeStack(sourceId);
    }
  }

  public override onGainEffect(targetId: string, effectId: number) {
    if (!this.playerIds.has(targetId)) return;
    if (effectId === SCH_STATUS_IDS.RECITATION && !this.recitation[targetId]) {
      this.recitation[targetId] = true;
      this.stateVersion++;
    }
  }

  public override onLoseEffect(targetId: string, effectId: number) {
    if (!this.playerIds.has(targetId)) return;
    if (effectId === SCH_STATUS_IDS.RECITATION && this.recitation[targetId]) {
      delete this.recitation[targetId];
      this.stateVersion++;
    }
  }

  public override onDeath(targetId: string) {
    if (!this.playerIds.has(targetId)) return;
    let changed = false;
    if (this.stacks[targetId] !== 0) {
      this.stacks[targetId] = 0;
      changed = true;
    }
    if (this.recitation[targetId]) {
      delete this.recitation[targetId];
      changed = true;
    }
    if (changed) this.stateVersion++;
  }

  public processLine(
    type: string,
    splitLine: string[],
    _cooldownTracker?: Record<string, Record<number, number[]>>,
    parsedTimestamp?: number,
  ) {
    switch (type) {
      case "21": // Ability
      case "22":
        {
          const sourceId = splitLine[logDefinitions.Ability.fields.sourceId]!;
          if (!this.playerIds.has(sourceId)) return;
          const id = Number.parseInt(splitLine[logDefinitions.Ability.fields.id]!, 16);
          const timestamp =
            id === SCH_ACTION_IDS.RECITATION
              ? parsedTimestamp !== undefined
                ? parsedTimestamp
                : parseActTimestampMs(splitLine[logDefinitions.Ability.fields.timestamp])
              : (parsedTimestamp ?? 0);
          this.onAbility(sourceId, id, timestamp);
        }
        break;

      case "26": // GainsEffect
        this.onGainEffect(
          splitLine[logDefinitions.GainsEffect.fields.targetId]!,
          Number.parseInt(splitLine[logDefinitions.GainsEffect.fields.effectId]!, 16),
        );
        break;

      case "30": // LosesEffect
        this.onLoseEffect(
          splitLine[logDefinitions.LosesEffect.fields.targetId]!,
          Number.parseInt(splitLine[logDefinitions.LosesEffect.fields.effectId]!, 16),
        );
        break;

      case "25": // Death
        this.onDeath(splitLine[logDefinitions.WasDefeated.fields.targetId]!);
        break;
    }
  }

  private consumeStack(characterId: string) {
    const current = this.stacks[characterId] || 0;
    if (current > 0) {
      this.stacks[characterId] = current - 1;
      this.stateVersion++;
    }
  }
}
