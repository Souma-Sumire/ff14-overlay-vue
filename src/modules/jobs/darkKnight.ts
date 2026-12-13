import logDefinitions from "../../../cactbot/resources/netlog_defs";
import { BaseTracker } from "./baseTracker";

export class DarkKnightTracker extends BaseTracker {
  // characterId -> current mp
  private mp: Record<string, number> = {};

  protected cleanupRedundantPlayers() {
    for (const id in this.mp) {
      if (!this.playerIds.has(id)) {
        delete this.mp[id];
      }
    }
  }

  public reset() {
    this.mp = {};
    this.stateVersion++;
  }

  public getResource(characterId: string): number | undefined {
    return this.mp[characterId] ?? 10000;
  }

  public override exportTrackedState() {
    const resources: Record<string, number> = {};
    for (const id of this.playerIds) {
      resources[id] = this.mp[id] ?? 10000;
    }
    return { resources };
  }

  public fill() {
    for (const id of this.playerIds) {
      this.mp[id] = 10000;
    }
    this.stateVersion++;
  }

  public processLine(
    type: string,
    splitLine: string[],
    _cooldownTracker: Record<string, Record<number, number[]>> = {},
  ) {
    switch (type) {
      case "21": // Ability
      case "22":
        {
          const sourceId = splitLine[logDefinitions.Ability.fields.sourceId]!;
          if (!this.playerIds.has(sourceId)) return;

          const currentMp = Number.parseInt(splitLine[logDefinitions.Ability.fields.currentMp]!);
          if (!Number.isNaN(currentMp) && this.mp[sourceId] !== currentMp) {
            this.mp[sourceId] = currentMp;
            this.stateVersion++;
          }
        }
        break;

      case "39": // NetworkUpdateHP
        {
          const sourceId = splitLine[logDefinitions.NetworkUpdateHP.fields.id]!;
          if (this.playerIds.has(sourceId)) {
            const sourceMp = Number.parseInt(
              splitLine[logDefinitions.NetworkUpdateHP.fields.currentMp]!,
            );
            if (!Number.isNaN(sourceMp) && this.mp[sourceId] !== sourceMp) {
              this.mp[sourceId] = sourceMp;
              this.stateVersion++;
            }
          }
        }
        break;

      case "25": // Death
        {
          const targetId = splitLine[logDefinitions.WasDefeated.fields.targetId]!;
          if (this.playerIds.has(targetId) && this.mp[targetId] !== 0) {
            this.mp[targetId] = 0;
            this.stateVersion++;
          }
        }
        break;
    }
  }
}
