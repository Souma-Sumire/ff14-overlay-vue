import type { CooldownReduceCallback, ResourceTracker } from "@/types/JobResource";

export abstract class BaseTracker implements ResourceTracker {
  protected playerIds: Set<string> = new Set();
  protected stateVersion = 0;
  private readonly playerMaps: Map<string, unknown>[] = [];

  /** 按角色独立保存的状态，统一在离队、转职和重置时清理。 */
  protected createPlayerMap<T>(): Map<string, T> {
    const state = new Map<string, T>();
    this.playerMaps.push(state);
    return state;
  }

  public getStateVersion(): number {
    return this.stateVersion;
  }

  public updateTrackedPlayers(playerIds: string[]): void {
    this.playerIds = new Set(playerIds);
    for (const state of this.playerMaps) {
      for (const id of state.keys()) {
        if (!this.playerIds.has(id)) state.delete(id);
      }
    }
    this.stateVersion++;
  }

  public reset(): void {
    for (const state of this.playerMaps) state.clear();
    this.stateVersion++;
  }

  public abstract processLine(
    type: string,
    splitLine: string[],
    cooldownTracker?: Record<string, Record<number, number[]>>,
    timestamp?: number,
    onCooldownReduce?: CooldownReduceCallback,
  ): void;
  public abstract getResource(characterId: string): number | undefined;
  public onAbility?(
    sourceId: string,
    abilityId: number,
    timestamp: number,
    currentMp?: number,
  ): void;
  public onGainEffect?(
    targetId: string,
    effectId: number,
    timestamp: number,
    durationMs: number,
  ): void;
  public onLoseEffect?(
    targetId: string,
    effectId: number,
    timestamp: number,
    cooldownTracker?: Record<string, Record<number, number[]>>,
    onCooldownReduce?: CooldownReduceCallback,
  ): void;
  public onMpUpdate?(targetId: string, currentMp: number): void;
  public onDeath?(targetId: string): void;
  public onCombat?(inCombat: boolean, timestamp: number): void;
  public onTick?(
    timestamp: number,
    cooldownTracker?: Record<string, Record<number, number[]>>,
    onCooldownReduce?: CooldownReduceCallback,
  ): void;
  public exportTrackedState?(): {
    resources?: Record<string, number>;
    schRecitation?: Record<string, boolean>;
    schLastRecitationUsed?: Record<string, number>;
  };
  public isReady?(characterId: string, skillId: number, cost: number): boolean;
  public getExtraText?(
    characterId: string,
    skillId: number,
    timestamp: number,
    allCooldowns: Record<number, number[]>,
  ): string;
}
