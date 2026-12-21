import type { CooldownReduceCallback, ResourceTracker } from "@/types/JobResource";
import type { SkillResourceSnapshot } from "@/types/keigennRecord2";
import { DarkKnightTracker } from "./jobs/darkKnight";
import { PaladinTracker } from "./jobs/paladin";
import { PCT_TRACKED_STATUS_IDS, PictomancerTracker } from "./jobs/pictomancer";
import { SageTracker } from "./jobs/sage";
import {
  getScholarRecitationExtraText,
  isScholarRecitationFree,
  SCH_TRACKED_STATUS_IDS,
  ScholarTracker,
} from "./jobs/scholar";
import { WhiteMageTracker } from "./jobs/whiteMage";

const SCH_JOB_ENUM = 28;

export const JOB_RESOURCE_TRACKER_EFFECT_IDS: readonly number[] = [
  ...SCH_TRACKED_STATUS_IDS,
  ...PCT_TRACKED_STATUS_IDS,
];

export function isSnapshotResourceReady(
  jobEnum: number,
  ownerId: string,
  skillId: number,
  cost: number,
  snapshot?: SkillResourceSnapshot,
): boolean {
  if (
    jobEnum === SCH_JOB_ENUM &&
    isScholarRecitationFree(skillId) &&
    snapshot?.schRecitation?.[ownerId]
  ) {
    return true;
  }
  return (snapshot?.resources?.[jobEnum]?.[ownerId] ?? 0) >= cost;
}

export function getSnapshotResourceExtraText(
  jobEnum: number,
  ownerId: string,
  skillId: number,
  timestamp: number,
  snapshot?: SkillResourceSnapshot,
): string {
  if (jobEnum !== SCH_JOB_ENUM) return "";
  return getScholarRecitationExtraText(
    skillId,
    timestamp,
    snapshot?.schLastRecitationUsed?.[ownerId],
  );
}

interface JobResourceTrackerDefinition {
  job: number;
  tracker: new () => ResourceTracker;
}

const JOB_RESOURCE_TRACKER_DEFINITIONS: JobResourceTrackerDefinition[] = [
  { job: 28, tracker: ScholarTracker }, // SCH
  { job: 19, tracker: PaladinTracker }, // PLD
  { job: 40, tracker: SageTracker }, // SGE
  { job: 32, tracker: DarkKnightTracker }, // DRK
  { job: 42, tracker: PictomancerTracker }, // PCT
  { job: 24, tracker: WhiteMageTracker }, // WHM
];

export const JOB_RESOURCE_TRACKER_SUPPORTED_JOBS = new Set<number>(
  JOB_RESOURCE_TRACKER_DEFINITIONS.map((item) => item.job),
);

export function hasJobResourceTracker(job: number) {
  return JOB_RESOURCE_TRACKER_SUPPORTED_JOBS.has(job);
}

/**
 * 职业资源管理器
 * 负责统一管理不同职业的量谱模拟器 (Tracker)，并提供统一的资源查询 API
 */
export class JobResourceManager {
  private allTrackers: Map<number, new () => ResourceTracker> = new Map();
  private activeTrackers: Map<number, ResourceTracker> = new Map();
  private activeTrackerList: Array<{ job: number; tracker: ResourceTracker }> = [];
  private trackedPlayerIds: Set<string> = new Set();
  private drkPlayerIds: Set<string> = new Set();
  private abilityTrackers: ResourceTracker[] = [];
  private effectTrackers: ResourceTracker[] = [];
  private hpTrackers: ResourceTracker[] = [];
  private combatTrackers: ResourceTracker[] = [];
  private pictoTracker: PictomancerTracker | null = null;
  private managerVersion = 0;

  constructor() {
    JOB_RESOURCE_TRACKER_DEFINITIONS.forEach(({ job, tracker }) => {
      this.allTrackers.set(job, tracker);
    });
  }

  private rebuildDispatchLists() {
    this.abilityTrackers.length = 0;
    this.effectTrackers.length = 0;
    this.hpTrackers.length = 0;
    this.combatTrackers.length = 0;
    this.pictoTracker = null;
    for (let i = 0; i < this.activeTrackerList.length; i++) {
      const { job, tracker } = this.activeTrackerList[i]!;
      if (job === 19 || job === 24 || job === 28 || job === 32 || job === 40) {
        this.abilityTrackers.push(tracker);
      }
      if (job === 28 || job === 42) {
        this.effectTrackers.push(tracker);
      }
      if (job === 32) {
        this.hpTrackers.push(tracker);
      }
      if (job === 24) {
        this.combatTrackers.push(tracker);
      }
      if (job === 42) {
        this.pictoTracker = tracker as PictomancerTracker;
      }
    }
  }

  /** 根据当前队伍职业动态开启 Tracker，并同步清理离队/切职业成员 */
  public updateParty(partyInfo: Map<number, string[]>) {
    let addedTracker = false;
    this.trackedPlayerIds.clear();
    this.drkPlayerIds.clear();
    for (const [job, tracker] of this.activeTrackers.entries()) {
      if (!partyInfo.has(job)) {
        tracker.updateTrackedPlayers([]);
      }
    }
    for (const [job, ids] of partyInfo.entries()) {
      const TrackerClass = this.allTrackers.get(job);
      if (TrackerClass) {
        let tracker = this.activeTrackers.get(job);
        if (!tracker) {
          tracker = new TrackerClass();
          this.activeTrackers.set(job, tracker);
          this.activeTrackerList.push({ job, tracker });
          this.managerVersion++;
          addedTracker = true;
        }
        tracker.updateTrackedPlayers(ids);
        for (let i = 0; i < ids.length; i++) {
          const id = ids[i]!;
          this.trackedPlayerIds.add(id);
          if (job === 32) this.drkPlayerIds.add(id);
        }
      }
    }
    if (addedTracker) {
      this.rebuildDispatchLists();
    }
  }

  /** 完全清空所有 Tracker 实例（通常在战斗结束或页面切换时） */
  public clear() {
    if (this.activeTrackers.size > 0) {
      this.activeTrackers.clear();
      this.activeTrackerList.length = 0;
      this.trackedPlayerIds.clear();
      this.drkPlayerIds.clear();
      this.abilityTrackers.length = 0;
      this.effectTrackers.length = 0;
      this.hpTrackers.length = 0;
      this.combatTrackers.length = 0;
      this.pictoTracker = null;
      this.managerVersion++;
    }
  }

  /** 重置所有活跃 Tracker 的数据状态（不销毁实例） */
  public reset() {
    for (let i = 0; i < this.activeTrackerList.length; i++) {
      this.activeTrackerList[i]!.tracker.reset();
    }
    this.managerVersion++;
  }

  /** 将所有活跃 Tracker 的资源填满（用于 debug） */
  public fill() {
    for (let i = 0; i < this.activeTrackerList.length; i++) {
      this.activeTrackerList[i]!.tracker.fill?.();
    }
    this.managerVersion++;
  }

  public hasActiveTrackers(): boolean {
    return this.activeTrackerList.length > 0;
  }

  public isTrackedPlayer(id: string): boolean {
    return this.trackedPlayerIds.has(id);
  }

  public hasPendingTimeCheck(): boolean {
    return this.pictoTracker?.hasPendingTransitions() ?? false;
  }

  public hasHpTrackers(): boolean {
    return this.hpTrackers.length > 0;
  }

  public needsFullAbilityFields(sourceId: string): boolean {
    // 仅暗黑骑士追踪器在 21/22 行需要读取第 36 列 currentMp，其余追踪器均只需前 6 列
    return this.drkPlayerIds.has(sourceId);
  }

  public hasEffectTrackers(): boolean {
    return this.effectTrackers.length > 0;
  }

  /** 获取聚合状态版本号，供按需快照去重 */
  public getStateVersion(): number {
    let ver = this.managerVersion;
    for (let i = 0; i < this.activeTrackerList.length; i++) {
      ver += this.activeTrackerList[i]!.tracker.getStateVersion?.() ?? 0;
    }
    return ver;
  }

  /** 导出当前活跃职业的紧凑量谱快照 */
  public captureSnapshot(): SkillResourceSnapshot {
    let resources: Record<number, Record<string, number>> | undefined;
    let schRecitation: Record<string, boolean> | undefined;
    let schLastRecitationUsed: Record<string, number> | undefined;

    for (let i = 0; i < this.activeTrackerList.length; i++) {
      const { job, tracker } = this.activeTrackerList[i]!;
      const exported = tracker.exportTrackedState?.();
      if (!exported) continue;
      if (exported.resources) {
        if (!resources) resources = {};
        resources[job] = exported.resources;
      }
      if (exported.schRecitation) schRecitation = exported.schRecitation;
      if (exported.schLastRecitationUsed) schLastRecitationUsed = exported.schLastRecitationUsed;
    }

    return {
      ...(resources ? { resources } : {}),
      ...(schRecitation ? { schRecitation } : {}),
      ...(schLastRecitationUsed ? { schLastRecitationUsed } : {}),
    };
  }

  /** 推进时间相关状态（如白魔百合跳时、绘灵涂层破碎观察期） */
  public tick(timestamp: number, onCooldownReduce?: CooldownReduceCallback) {
    if (this.activeTrackerList.length === 0 || !Number.isFinite(timestamp) || timestamp <= 0)
      return;
    if (this.pictoTracker?.hasPendingTransitions()) {
      this.pictoTracker.onTick?.(timestamp, undefined, onCooldownReduce);
    }
    for (let i = 0; i < this.combatTrackers.length; i++) {
      this.combatTrackers[i]!.onTick?.(timestamp);
    }
  }

  public handleAbility(sourceId: string, abilityId: number, timestamp: number, currentMp?: number) {
    for (let i = 0; i < this.abilityTrackers.length; i++) {
      this.abilityTrackers[i]!.onAbility?.(sourceId, abilityId, timestamp, currentMp);
    }
  }

  public handleGainEffect(
    targetId: string,
    effectId: number,
    timestamp: number,
    durationMs: number,
  ) {
    for (let i = 0; i < this.effectTrackers.length; i++) {
      this.effectTrackers[i]!.onGainEffect?.(targetId, effectId, timestamp, durationMs);
    }
  }

  public handleLoseEffect(
    targetId: string,
    effectId: number,
    timestamp: number,
    onCooldownReduce?: CooldownReduceCallback,
  ) {
    for (let i = 0; i < this.effectTrackers.length; i++) {
      this.effectTrackers[i]!.onLoseEffect?.(
        targetId,
        effectId,
        timestamp,
        undefined,
        onCooldownReduce,
      );
    }
  }

  public handleMpUpdate(targetId: string, currentMp: number) {
    for (let i = 0; i < this.hpTrackers.length; i++) {
      this.hpTrackers[i]!.onMpUpdate?.(targetId, currentMp);
    }
  }

  public handleDeath(targetId: string) {
    for (let i = 0; i < this.activeTrackerList.length; i++) {
      this.activeTrackerList[i]!.tracker.onDeath?.(targetId);
    }
  }

  public handleCombat(inCombat: boolean, timestamp: number) {
    for (let i = 0; i < this.combatTrackers.length; i++) {
      this.combatTrackers[i]!.onCombat?.(inCombat, timestamp);
    }
  }

  /** 按日志行类型定向分发给真正关心的活跃 Tracker，避免全量广播 */
  public processLine(
    type: string,
    splitLine: string[],
    cooldownTracker?: Record<string, Record<number, number[]>>,
    timestamp?: number,
    onCooldownReduce?: CooldownReduceCallback,
  ) {
    if (this.activeTrackerList.length === 0) return;
    if (this.pictoTracker?.hasPendingTransitions() && type !== "26" && type !== "30") {
      this.pictoTracker.processLine(type, splitLine, cooldownTracker, timestamp, onCooldownReduce);
    }

    let targets: ResourceTracker[] | null = null;
    if (type === "21" || type === "22" || type === "25") {
      targets = this.abilityTrackers;
    } else if (type === "26" || type === "30") {
      targets = this.effectTrackers;
    } else if (type === "39") {
      targets = this.hpTrackers;
    } else if (type === "260") {
      targets = this.combatTrackers;
    }

    if (!targets || targets.length === 0) return;
    for (let i = 0; i < targets.length; i++) {
      targets[i]!.processLine(type, splitLine, cooldownTracker, timestamp, onCooldownReduce);
    }
  }

  /** 获取指定职业角色的资源数值 */
  public getResource(jobEnum: number, characterId: string): number | undefined {
    const tracker = this.activeTrackers.get(jobEnum);
    if (tracker) {
      return tracker.getResource(characterId);
    }
    return undefined;
  }

  /**
   * 判定资源是否满足技能要求
   * 优先使用 Tracker 的自定义逻辑，否则回退到通用的消耗判定
   */
  public isResourceReady(
    jobEnum: number,
    characterId: string,
    skillId: number,
    cost: number,
  ): boolean {
    const tracker = this.activeTrackers.get(jobEnum);
    if (tracker && tracker.isReady) {
      return tracker.isReady(characterId, skillId, cost);
    }
    const resource = this.getResource(jobEnum, characterId) ?? 0;
    return resource >= cost;
  }

  /** 获取技能图标上需要显示的额外文本 */
  public getExtraText(
    jobEnum: number,
    characterId: string,
    skillId: number,
    timestamp: number,
    allCooldowns: Record<number, number[]>,
  ): string {
    const tracker = this.activeTrackers.get(jobEnum);
    if (tracker && tracker.getExtraText) {
      return tracker.getExtraText(characterId, skillId, timestamp, allCooldowns);
    }
    return "";
  }
}
