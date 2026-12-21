import { parseActTimestampMs } from "@/utils/time";
import logDefinitions from "../../../cactbot/resources/netlog_defs";
import { BaseTracker } from "./baseTracker";

const WHM_ACTION_IDS = {
  AFFLATUS_SOLACE: 16531, // 安慰之心
  AFFLATUS_RAPTURE: 16534, // 狂喜之心
};

/**
 * 白魔法师资源追踪器（治疗百合）
 * - 初始 3 层，最大 3 层
 * - 进入战斗后每 20s 回复 1 层
 * - 安慰之心 / 狂喜之心 消耗 1 层
 */
export class WhiteMageTracker extends BaseTracker {
  // characterId -> current lilies (0-3)
  private lilies: Record<string, number> = {};
  // characterId -> whether currently in combat
  private inCombat: Record<string, boolean> = {};
  // characterId -> last lily generation timestamp
  private lastGenTime: Record<string, number> = {};

  protected cleanupRedundantPlayers() {
    for (const id in this.lilies) {
      if (!this.playerIds.has(id)) {
        delete this.lilies[id];
      }
    }
    for (const id in this.inCombat) {
      if (!this.playerIds.has(id)) {
        delete this.inCombat[id];
      }
    }
    for (const id in this.lastGenTime) {
      if (!this.playerIds.has(id)) {
        delete this.lastGenTime[id];
      }
    }
  }

  public reset() {
    this.lilies = {};
    this.inCombat = {};
    this.lastGenTime = {};
    this.stateVersion++;
  }

  public getResource(characterId: string): number | undefined {
    return this.lilies[characterId] ?? 3;
  }

  public override exportTrackedState() {
    const resources: Record<string, number> = {};
    for (const id of this.playerIds) {
      resources[id] = this.lilies[id] ?? 3;
    }
    return { resources };
  }

  public fill() {
    for (const id of this.playerIds) {
      this.lilies[id] = 3;
    }
    this.stateVersion++;
  }

  public override onTick(timestamp: number) {
    if (Number.isFinite(timestamp) && timestamp > 0) this.updateLilies(timestamp);
  }

  public override onCombat(inCombat: boolean, timestamp: number) {
    const validTs = Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null;
    if (validTs !== null) this.updateLilies(validTs);
    for (const id of this.playerIds) {
      if (inCombat) {
        if (!this.inCombat[id]) {
          this.inCombat[id] = true;
          if (validTs !== null) this.lastGenTime[id] = validTs;
        }
      } else if (this.inCombat[id]) {
        this.inCombat[id] = false;
        delete this.lastGenTime[id];
      }
    }
  }

  public override onAbility(sourceId: string, abilityId: number, timestamp: number) {
    if (!this.playerIds.has(sourceId)) return;
    const validTs = Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null;
    if (validTs !== null) this.updateLilies(validTs);
    if (!this.inCombat[sourceId]) {
      this.inCombat[sourceId] = true;
      if (validTs !== null) this.lastGenTime[sourceId] = validTs;
    }
    if (
      abilityId === WHM_ACTION_IDS.AFFLATUS_SOLACE ||
      abilityId === WHM_ACTION_IDS.AFFLATUS_RAPTURE
    ) {
      this.consumeLily(sourceId);
    }
  }

  public override onDeath(targetId: string) {
    if (this.playerIds.has(targetId)) {
      this.lilies[targetId] = 0;
      this.inCombat[targetId] = false;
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
    if (type !== "21" && type !== "22" && type !== "25" && type !== "260") return;

    const timestamp =
      parsedTimestamp !== undefined
        ? Number.isFinite(parsedTimestamp) && parsedTimestamp > 0
          ? parsedTimestamp
          : null
        : this.parseTimestamp(splitLine);
    if (timestamp !== null) this.updateLilies(timestamp);

    switch (type) {
      case "260": // InCombat
        {
          const isCombat =
            splitLine[logDefinitions.InCombat.fields.inACTCombat] === "1" ||
            splitLine[logDefinitions.InCombat.fields.inGameCombat] === "1";
          this.onCombat(isCombat, timestamp ?? 0);
        }
        break;

      case "21": // Ability
      case "22":
        {
          const sourceId = splitLine[logDefinitions.Ability.fields.sourceId]!;
          if (!this.playerIds.has(sourceId)) return;
          const id = Number.parseInt(splitLine[logDefinitions.Ability.fields.id]!, 16);
          this.onAbility(sourceId, id, timestamp ?? 0);
        }
        break;

      case "25": // Death
        this.onDeath(splitLine[logDefinitions.WasDefeated.fields.targetId]!);
        break;
    }
  }

  private updateLilies(now: number) {
    for (const id of this.playerIds) {
      if (!this.inCombat[id]) continue;

      const last = this.lastGenTime[id];
      if (!last) {
        this.lastGenTime[id] = now;
        continue;
      }

      const generations = Math.floor((now - last) / 20000);
      if (generations <= 0) continue;

      const current = this.getResource(id) ?? 3;
      const next = Math.min(3, current + generations);
      if (next !== current) {
        this.lilies[id] = next;
        this.stateVersion++;
      }
      this.lastGenTime[id] = last + generations * 20000;
    }
  }

  private consumeLily(characterId: string) {
    const current = this.getResource(characterId) ?? 3;
    const next = Math.max(0, current - 1);
    if (this.lilies[characterId] !== next) {
      this.lilies[characterId] = next;
      this.stateVersion++;
    }
  }

  private parseTimestamp(splitLine: string[]) {
    const timestampStr = splitLine[1];
    if (!timestampStr) return null;

    const timestamp = parseActTimestampMs(timestampStr);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return null;

    return timestamp;
  }
}
