/**
 * 团灭摘要：阈值、输入输出类型与列式数据的通用读取工具。
 *
 * 只读列式数据，不依赖 Vue / Pinia / 定时器 / 网络。
 */
import type {
  ColumnarEncounterData,
  EncounterSkillHistory,
  KeySkillSnapshot,
} from "@/types/keigennRecord2";
import {
  EFFECT_DEATH,
  EFFECT_DODGE,
  EFFECT_HEAL,
  ROW_FLAG_DEATH,
  ROW_FLAG_HEAL,
  unpackEffectCode,
  unpackRowFlags,
  unpackTargetCount,
  unpackTargetIndex,
} from "./keigennColumnar";

/** 所有阈值集中在此，便于审阅与边界测试 */
export const WIPE_THRESHOLDS = {
  /** 以最后一个可信死亡为终点向前回看的窗口（文案中的“6 秒内”） */
  deathWindowMs: 6000,
  chainMs: 60000,
  chainGapMs: 15000,
  waveMs: 3000,
  doubleHitMs: 250,
  /** 最后一个可信死亡距团灭信号的最大间隔 */
  maxLastDeathToWipeMs: 15000,
  /** 信号 / 战斗结束后仍接收尾部 25/37 证据的日志时间 */
  tailEvidenceMs: 3000,
  /** 致死关联：死亡前多久内的伤害 */
  lethalWindowMs: 2000,
  /** 部分 ACT 日志（含长动画狂暴）的 25 行比 21/22 晚约 3~4 秒。只为序号、零血与来源均匹配的行扩窗。 */
  confirmedLethalWindowMs: 4000,
  /** 同一时刻（毫秒内）多条候选视为并列 */
  simultaneousMs: 50,
  /** 死亡后多久之后的正血量结算才算复活证据（避免迟到的旧结算误判） */
  revivalMarginMs: 1000,
  /** 无施放序号时的“同一击”合并窗口 */
  sameHitFallbackWindowMs: 300,
  /** 历史基线最少样本数 */
  minBaselineSamples: 2,
  /** 基线最多读取的历史场次 */
  maxHistoryPulls: 30,
  /** “预计已转好”最多列出几项 */
  maxReadySkills: 2,
  /** 在此时间内用过的技能视为“用了但没覆盖”，不列出 */
  usedRecentlyMs: 30000,
} as const;

export type WipeThresholds = typeof WIPE_THRESHOLDS;

// #region 输入类型

export interface WipeTailDeath {
  actorId: string;
  actorName: string;
  /** 致死来源名（地形杀为空） */
  source: string;
  terrain: boolean;
  timestamp: number;
}

/** 战斗结束 / 团灭信号后收集的尾部证据，只包含归属确定的条目 */
export interface WipeTailEvidence {
  encounterKey: string;
  /** 260 脱战和 33 重置中较早的日志时间，之后的回满血不属于战斗内复活。 */
  revivalCutoff?: number;
  deaths: WipeTailDeath[];
  /** rowIdx → 迟到的 37 结算血量（按目标 ID + 完整序号匹配，不回写表格） */
  settledHpByRow: Map<number, number>;
  /** rowIdx → 施放序号（十六进制原文，同一次施放的多目标行相同） */
  sequenceByRow: Map<number, string>;
  /** 队员 37 正血量出现的时间（复活证据） */
  positiveHp: { actorId: string; timestamp: number }[];
  /** 本小队成员 ID 集合（排除 24 人联盟中的其他小队成员）；为空时不限制 */
  partyMemberIds?: ReadonlySet<string>;
}

export interface WipeHistoryPull {
  key: string;
  zoneName: string;
  data: ColumnarEncounterData;
  skillHistory?: EncounterSkillHistory;
}

export interface WipeAnalyzerInput {
  data: ColumnarEncounterData;
  skillHistory?: EncounterSkillHistory;
  /** 第一个有效团灭信号的日志时间 */
  wipeTime: number;
  zoneName: string;
  encounterKey?: string;
  tail?: WipeTailEvidence;
  /** 同区域更早的场次（仅内存数据），由调用方提供 */
  history?: readonly WipeHistoryPull[];
}

export interface WipeAnalyzerAdapter {
  /** 行的关键技能快照（页面里是 decodeColumnarRow + resolveRowKeySkills） */
  resolveKeySkills?: (
    data: ColumnarEncounterData,
    rowIdx: number,
    skillHistory?: EncounterSkillHistory,
  ) => KeySkillSnapshot[];
  /** 共享冷却分组（compareSame），默认原样返回 */
  actionGroupOf?: (actionId: number) => number;
}

// #endregion

// #region 输出类型

export type WipeConfidence = "high" | "medium" | "low";

export interface WipeLethalFact {
  rowIdx: number;
  /** 确认方式：结算血量为 0 / 明确即死 */
  confirmedBy: "settled-zero" | "instant-death";
  /** 死亡行来源与伤害来源是否一致；死亡行无来源时为 null */
  sourceMatches: boolean | null;
}

export interface WipeDeathFact {
  actorId: string;
  actorName: string;
  timestamp: number;
  /** 表内死亡行；尾部死亡为 -1 */
  rowIdx: number;
  terrain: boolean;
  source: string;
  fromTail: boolean;
  lethal: WipeLethalFact | null;
  /** 未能关联的原因（只能说“倒地”或“死前受到”） */
  unlinkedReason?:
    | "terrain"
    | "no-damage"
    | "no-settled-evidence"
    | "ambiguous"
    | "source-mismatch"
    | "contradicted";
}

export interface WipeHitVictim {
  actorId: string;
  actorName: string;
  rowIdx: number;
}

export interface WipeHitFact {
  source: string;
  actionId: string;
  action: string;
  actionCN: string;
  timestamp: number;
  sequence?: string;
  merge: "sequence" | "window";
  /** 关联到这一击的死亡（只算本次倒地者） */
  victims: WipeHitVictim[];
}

export interface WipeVictimMitigation {
  actorId: string;
  count: number;
  statuses: string[];
  uncertain: boolean;
}

export interface WipeMitigationFact {
  /** 关联死者中团减数最少者的数量 */
  min: number;
  perVictim: WipeVictimMitigation[];
  uncertain: boolean;
  /** 团队盾单列，不计入团减，也不反推盾值 */
  shields: string[];
}

export interface WipeBaselineFact {
  median: number;
  samples: number;
}

export interface WipeReadySkillFact {
  actionId: number;
  name: string;
  ownerId: string;
  ownerName: string;
  ownerJob: number;
  ownerJobName: string;
  /** 本队存在多名同职业队员时为 true，展示层可附带角色名以区分具体人员 */
  duplicateJob: boolean;
}

export interface WipeEvidenceRef {
  kind: "death-row" | "tail-death" | "lethal-row" | "tail-settled" | "sequence" | "baseline-row";
  /** 历史行须带场次键，按 rowIdx 可复查该行的状态与来源。 */
  encounterKey?: string;
  mitigationCount?: number;
  rowIdx: number;
  actorId: string;
  timestamp: number;
}

export interface Collapse {
  total: number;
  seconds: number;
  linked: number;
  repeat: number;
  action: string;
  actionCN: string;
  deaths: DeathRec[];
  hitRows: number[];
  repeatRows: number[];
}

export interface WipeAnalysis {
  collapse?: Collapse;
  encounterKey?: string;
  wipeTime: number;
  /** 窗口终点：最后一个可信队员死亡 */
  windowEnd: number;
  downed: WipeDeathFact[];
  terrainCount: number;
  hit: WipeHitFact | null;
  /** 关联到 hit 的人数 */
  linkedCount: number;
  mitigation: WipeMitigationFact | null;
  baseline: WipeBaselineFact | null;
  readySkills: WipeReadySkillFact[];
  confidence: WipeConfidence;
  evidence: WipeEvidenceRef[];
}

// #endregion

export interface DeathRec {
  actorId: string;
  actorName: string;
  timestamp: number;
  rowIdx: number;
  terrain: boolean;
  source: string;
  fromTail: boolean;
}
export function rowActorId(data: ColumnarEncounterData, r: number): string {
  return data.actors[data.actorIdxs[r]!]?.id ?? "";
}

export function rowStr(data: ColumnarEncounterData, idx: number): string {
  return data.strings[idx] ?? "";
}

export function settledOf(
  data: ColumnarEncounterData,
  r: number,
  tail: WipeTailEvidence | undefined,
): number | undefined {
  const t = tail?.settledHpByRow.get(r);
  if (t !== undefined) return t;
  const v = data.settledHps[r]!;
  return v >= 0 ? v : undefined;
}

export function isDamageRow(data: ColumnarEncounterData, r: number): boolean {
  const meta = data.metaPacked[r]!;
  const flags = unpackRowFlags(meta);
  if (flags & (ROW_FLAG_HEAL | ROW_FLAG_DEATH)) return false;
  const eff = unpackEffectCode(meta);
  return eff !== EFFECT_HEAL && eff !== EFFECT_DEATH && eff !== EFFECT_DODGE;
}

/** 判断施放序号是否有效（排除空串及全零占位如 "00000000"） */
export function isValidSequence(seq?: string): seq is string {
  return Boolean(seq && !/^0+$/.test(seq));
}

// #region 施放实例（无序号时的回退聚类）

/** 同一施放只接受相容的目标行。缺序号或全零序号的行独立回退，不能把两个不同施放串起来。 */
export function groupHitRows(
  data: ColumnarEncounterData,
  rows: number[],
  sequences?: ReadonlyMap<number, string>,
): number[][] {
  rows.sort((a, b) => data.timestamps[a]! - data.timestamps[b]! || a - b);
  const latest = new Map<string, number[]>();
  const groups: number[][] = [];
  for (const r of rows) {
    const meta = data.metaPacked[r]!;
    const idx = unpackTargetIndex(meta);
    const count = unpackTargetCount(meta);
    const rawSeq = sequences?.get(r);
    const seq = isValidSequence(rawSeq) ? rawSeq : undefined;
    const key = [data.sourceStrIdxs[r], data.idStrIdxs[r], seq ?? ""].join("|");
    let group = latest.get(key);
    if (
      !group ||
      (!seq &&
        (data.timestamps[r]! - data.timestamps[group[0]!]! >
          WIPE_THRESHOLDS.sameHitFallbackWindowMs ||
          group.some((prev) => {
            const other = data.metaPacked[prev]!;
            const otherCount = unpackTargetCount(other);
            return (
              rowActorId(data, prev) === rowActorId(data, r) ||
              (idx > 0 && idx === unpackTargetIndex(other)) ||
              (count > 0 && otherCount > 0 && count !== otherCount)
            );
          })))
    ) {
      group = [];
      groups.push(group);
      latest.set(key, group);
    }
    group.push(r);
  }
  return groups;
}

export function clusterInstances(
  data: ColumnarEncounterData,
  source: string,
  actionId: string,
  sequences?: ReadonlyMap<number, string>,
): number[][] {
  const rows: number[] = [];
  for (let r = 0; r < data.count; r++) {
    if (!isDamageRow(data, r)) continue;
    if (rowStr(data, data.idStrIdxs[r]!) !== actionId) continue;
    if (rowStr(data, data.sourceStrIdxs[r]!) !== source) continue;
    rows.push(r);
  }
  return groupHitRows(data, rows, sequences);
}

// #endregion

export function dataHasStatuses(data: ColumnarEncounterData, r: number): boolean {
  return (
    data.keigennCounts[r]! > 0 &&
    data.keigennOffsets[r]! + data.keigennCounts[r]! <= data.keigennLen
  );
}
