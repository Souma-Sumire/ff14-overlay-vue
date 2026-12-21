import logDefinitions from "../../../cactbot/resources/netlog_defs";
import { BaseTracker } from "./baseTracker";

const PLD_ACTION_IDS = {
  ATTACK: 7, // 攻击
  SHELLTRON: 3542, // 盾阵
  HOLY_SHELLTRON: 25746, // 圣盾阵
  INTERVENTION: 7382, // 干预
  COVER: 27, // 保护
};

export class PaladinTracker extends BaseTracker {
  // 忠义值（0～100）
  private readonly gauge = this.createPlayerMap<number>();

  public getResource(characterId: string): number | undefined {
    return this.gauge.get(characterId) ?? 100;
  }

  public override exportTrackedState() {
    const resources: Record<string, number> = {};
    for (const id of this.playerIds) {
      resources[id] = this.gauge.get(id) ?? 100;
    }
    return { resources };
  }

  public fill() {
    for (const id of this.playerIds) {
      this.gauge.set(id, 100);
    }
    this.stateVersion++;
  }

  public override onAbility(sourceId: string, abilityId: number) {
    if (!this.playerIds.has(sourceId)) return;
    if (abilityId === PLD_ACTION_IDS.ATTACK) {
      this.addGauge(sourceId, 5);
    } else if (
      abilityId === PLD_ACTION_IDS.SHELLTRON ||
      abilityId === PLD_ACTION_IDS.HOLY_SHELLTRON ||
      abilityId === PLD_ACTION_IDS.INTERVENTION ||
      abilityId === PLD_ACTION_IDS.COVER
    ) {
      this.consumeGauge(sourceId, 50);
    }
  }

  public override onDeath(targetId: string) {
    if (this.playerIds.has(targetId) && this.gauge.get(targetId) !== 0) {
      this.gauge.set(targetId, 0);
      this.stateVersion++;
    }
  }

  public processLine(type: string, splitLine: string[]) {
    switch (type) {
      case "21": // Ability
      case "22":
        {
          const sourceId = splitLine[logDefinitions.Ability.fields.sourceId]!;
          if (!this.playerIds.has(sourceId)) return;
          const id = Number.parseInt(splitLine[logDefinitions.Ability.fields.id]!, 16);
          this.onAbility(sourceId, id);
        }
        break;

      case "25": // Death
        this.onDeath(splitLine[logDefinitions.WasDefeated.fields.targetId]!);
        break;
    }
  }

  private consumeGauge(characterId: string, amount: number) {
    const current = this.getResource(characterId)!;
    const next = Math.max(0, current - amount);
    if (this.gauge.get(characterId) !== next) {
      this.gauge.set(characterId, next);
      this.stateVersion++;
    }
  }

  private addGauge(characterId: string, amount: number) {
    const current = this.getResource(characterId)!;
    const next = Math.min(100, current + amount);
    if (this.gauge.get(characterId) !== next) {
      this.gauge.set(characterId, next);
      this.stateVersion++;
    }
  }
}
