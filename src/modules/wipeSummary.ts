/**
 * 团灭前关键事件摘要（纯函数分析模块）。
 *
 * 团减状态/技能 ID 映射收口在本模块内部，倍率直接复用 `src/resources/keigenn.ts`，
 * 不复制减伤倍率，也不依赖任何浏览器 / Vue / Pinia 运行时。
 */
import type {
  ColumnarEncounterData,
  EncounterSkillHistory,
  KeySkillSnapshot,
  PerformanceType,
  TailDeathRecord,
} from "@/types/keigennRecord2";
import { keigenns } from "@/resources/keigenn";
import {
  EFFECT_DEATH,
  EFFECT_DODGE,
  EFFECT_HEAL,
  EFFECT_INSTANT_DEATH,
  KEIGENN_STRIDE,
  ROW_FLAG_DEATH,
  ROW_FLAG_HEAL,
  TYPE_MAGIC,
  TYPE_PHYSICS,
  unpackEffectCode,
  unpackRowFlags,
  unpackTypeCode,
} from "./keigennColumnar";

/** 分析窗口阈值（集中定义，便于调优与测试） */
export const WIPE_SUMMARY_THRESHOLDS = {
  /** 从最后倒地回看的死亡聚簇窗口（ms） */
  deathWindowMs: 6000,
  /** 连续减员回溯的最长跨度（ms） */
  chainWindowMs: 60000,
  /** 连续减员相邻两次死亡允许的最大间隔（ms） */
  chainGapMs: 15000,
  /** 连续减员首波聚簇窗口（ms） */
  waveWindowMs: 3000,
  /** 同技能短时间连吃两次判定窗口（ms） */
  doubleHitMs: 250,
  /** 最后倒地距离团灭信号的最大间隔（ms） */
  maxLastDeathToWipeMs: 15000,
  /** 倒地前查找致死伤害的窗口（ms） */
  lethalWindowMs: 4000,
  /** 同一技能命中多人的时间聚簇窗口（ms） */
  sameHitWindowMs: 300,
  /** 最近施放过则视为“刚用过但未覆盖”，不再列为预计已转好（ms） */
  recentlyUsedMs: 30000,
  /** 历史基线最少样本场次 */
  minBaselineSamples: 2,
  /** 历史基线最多回看场次 */
  maxHistoryPulls: 30,
  /** 最多展示几个预计已转好的团减 */
  maxReadySkills: 2,
} as const;

export interface WipeHistoryPull {
  key: string;
  zoneId?: number;
  data: ColumnarEncounterData;
  skillHistory?: EncounterSkillHistory;
}

export interface WipeSummaryInput {
  data: ColumnarEncounterData;
  skillHistory?: EncounterSkillHistory;
  /** 团灭信号（33 行 4000000F/40000010）的时间戳（ms） */
  wipeTime: number;
  /** 当前区域 ID（用于同副本历史基线匹配） */
  zoneId?: number;
  /** 当前场次 key（排除自身） */
  encounterKey?: string;
  /** 260 脱战后 3 秒内迟到的 25 行死亡 */
  tailDeaths?: readonly TailDeathRecord[];
  /** 本小队成员 ID 集合（24 人本过滤联盟其他小队用，留空则不过滤） */
  partyMemberIds?: ReadonlySet<string>;
  /** 内存中的历史场次（可选，用于计算同队历史团减中位数） */
  history?: readonly WipeHistoryPull[];
}

export interface WipeSummaryAdapter {
  /** 还原某一行时刻的关键技能快照（页面侧复用 decodeColumnarRow + resolveRowKeySkills） */
  resolveKeySkills?: (
    data: ColumnarEncounterData,
    rowIdx: number,
    skillHistory?: EncounterSkillHistory,
  ) => KeySkillSnapshot[];
  /** 共享冷却分组（compareSame） */
  actionGroupOf?: (actionId: number) => number;
}

export interface WipeReadySkill {
  id: number;
  name: string;
  ownerId: string;
  ownerName: string;
  ownerJob: number;
  ownerJobName: string;
  /** 队内同职业有多人时为 true，渲染层可按是否开启匿名模式决定是否附带成员名 */
  duplicateJob: boolean;
}

/** 连续减员回溯结果（当团灭由更早一波减员滚雪球引发时产出） */
export interface WipeCollapseSummary {
  action: string;
  actionCN: string;
  /** 最初那一波被该技能击倒的人数 */
  firstWaveVictims: number;
  /** 其中短时间内连吃两次该技能的人数 */
  doubleHitCount: number;
  /** 从首波倒地到最后倒地的总跨度（秒） */
  spanSeconds: number;
  /** 整条减员链上的总倒地人数（去重） */
  totalDowned: number;
}

export interface WipeSummaryResult {
  /** 窗口内倒地人数（去重、排除已复活） */
  downedCount: number;
  /** 其中地形杀人数 */
  terrainCount: number;
  /** 窗口时长秒数（文案中展示用） */
  windowSeconds: number;
  /** 主致死技能（无法确定时为 null） */
  mainHit: {
    action: string;
    actionCN: string;
    victimCount: number;
    /** 死者中最少的有效团减覆盖数（伤害属性不明或即死时为 null） */
    minPartyMitigations: number | null;
    /** 本队历史团减中位数（仅当样本 >= 2 且本次低于中位数时返回） */
    baselineMedian: number | null;
  } | null;
  /** 60 秒逆向连续减员摘要（非滚雪球场次为 null） */
  collapse: WipeCollapseSummary | null;
  /** 致死时刻预计已转好的有效团减技能（由渲染层按匿名去重后再截断至 maxReadySkills） */
  readySkills: WipeReadySkill[];
}

// 死斗 / 行尸走肉 / 死而不僵 / 超火流星：无结算血量回填时避免误判为致死伤害
const INVINCIBLE_STATUS_IDS = new Set([409, 810, 811, 1836]);

// 仅登记团减 [statusId, actionId?, actionMinLevel?]，倍率统一从 keigenn.ts 读取，避免入侵公共状态表
const PARTY_MITIGATION_REFS: readonly (readonly [
  statusId: number,
  actionId?: number,
  minLevel?: number,
])[] = [
  [1176, 7385], // 武装
  [1894, 16471], // 暗黑布道
  [1839, 16160], // 光之心
  [1873, 16536], // 节制
  [299, 188], // 野战治疗阵
  [317, 16538], // 异想的幻光
  [1875], // 炽天的幻光
  [2711, 25868], // 怒涛之计
  [849, 3613], // 命运之轮
  [2618, 24298], // 坚角清汁
  [3003, 24310], // 整体论
  [1934, 7405], // 行吟
  [1951, 16889], // 策动
  [1826, 16012], // 防守之桑巴
  [2707, 25857], // 抗死
  [1193, 7535], // 雪仇
  [1195, 7549], // 牵制
  [1203, 7560], // 昏乱
  [860, 2887], // 武装解除
  [3896, 16559, 100], // 太阳星座（由 100 级中间学派触发）
];

const keigennPerfById = new Map<number, PerformanceType>();
for (const entry of keigenns) {
  if (entry.type === "multiplier") {
    keigennPerfById.set(entry.id, entry.performance);
  }
}

const PARTY_STATUS_PERF = new Map<number, PerformanceType>();
const PARTY_SKILL_META = new Map<number, { perf: PerformanceType; minLevel?: number }>();
for (const [statusId, actionId, minLevel] of PARTY_MITIGATION_REFS) {
  const perf = keigennPerfById.get(statusId);
  if (!perf) continue;
  PARTY_STATUS_PERF.set(statusId, perf);
  if (actionId !== undefined) {
    PARTY_SKILL_META.set(actionId, { perf, minLevel });
  }
}

interface DeathEntry {
  actorId: string;
  timestamp: number;
  rowIdx: number;
  terrain: boolean;
  source: string;
}

function isDamageRow(data: ColumnarEncounterData, rowIdx: number): boolean {
  const meta = data.metaPacked[rowIdx]!;
  const flags = unpackRowFlags(meta);
  if (flags & (ROW_FLAG_HEAL | ROW_FLAG_DEATH)) return false;
  const effect = unpackEffectCode(meta);
  return effect !== EFFECT_HEAL && effect !== EFFECT_DEATH && effect !== EFFECT_DODGE;
}

function rowActorId(data: ColumnarEncounterData, rowIdx: number): string {
  return data.actors[data.actorIdxs[rowIdx]!]?.id ?? "";
}

function rowStr(data: ColumnarEncounterData, strIdx: number): string {
  return data.strings[strIdx] ?? "";
}

function isPerfEffective(perf: PerformanceType, damageType: number): boolean {
  if (damageType === TYPE_PHYSICS) return perf.physics < 1;
  if (damageType === TYPE_MAGIC) return perf.magic < 1;
  return false;
}

/** 死亡后若有正结算血量（非治疗行）或本人主动施放过技能，说明已被复活 */
function wasRevived(
  actorId: string,
  deathTs: number,
  untilTs: number,
  data: ColumnarEncounterData,
  skillHistory?: EncounterSkillHistory,
): boolean {
  for (let r = data.count - 1; r >= 0; r--) {
    const ts = data.timestamps[r]!;
    if (ts <= deathTs) break;
    if (ts > untilTs) continue;
    if (rowActorId(data, r) === actorId && isDamageRow(data, r) && data.settledHps[r]! > 0) {
      return true;
    }
  }
  if (skillHistory) {
    for (const ev of skillHistory.cooldownEvents) {
      if (ev[3] === 0 && ev[0] === actorId && ev[2] > deathTs && ev[2] <= untilTs) {
        return true;
      }
    }
  }
  return false;
}

/** Step 1：收集 60 秒内所有未复活倒地记录（合并迟到尾部 25 行），并切出最后 6 秒聚簇 */
function collectTrustedDeaths(
  data: ColumnarEncounterData,
  wipeTime: number,
  tailDeaths: readonly TailDeathRecord[] | undefined,
  partyMemberIds?: ReadonlySet<string>,
  skillHistory?: EncounterSkillHistory,
): DeathEntry[] {
  const minTs = Math.max(data.combatStartMs, wipeTime - WIPE_SUMMARY_THRESHOLDS.chainWindowMs);
  const deaths: DeathEntry[] = [];

  const deathCount = Math.min(data.deathCount, data.deathIndices.length);
  for (let i = 0; i < deathCount; i++) {
    const r = data.deathIndices[i]!;
    if (r < 0 || r >= data.count) continue;
    const actor = data.actors[data.actorIdxs[r]!];
    if (!actor) continue;
    if (partyMemberIds && partyMemberIds.size > 0 && !partyMemberIds.has(actor.id)) continue;

    const ts = data.timestamps[r]!;
    if (ts < minTs || ts > wipeTime + 3000) continue;
    if (wasRevived(actor.id, ts, wipeTime, data, skillHistory)) continue;

    const actionCN = rowStr(data, data.actionCNStrIdxs[r]!);
    const terrain = actionCN === "地形杀";
    deaths.push({
      actorId: actor.id,
      timestamp: ts,
      rowIdx: r,
      terrain,
      source: terrain ? "" : rowStr(data, data.sourceStrIdxs[r]!),
    });
  }

  if (tailDeaths) {
    for (const td of tailDeaths) {
      if (partyMemberIds && partyMemberIds.size > 0 && !partyMemberIds.has(td.actorId)) continue;
      if (td.timestamp < minTs || td.timestamp > wipeTime + 3000) continue;
      const dup = deaths.some(
        (d) => d.actorId === td.actorId && Math.abs(d.timestamp - td.timestamp) <= 50,
      );
      if (dup) continue;
      deaths.push({
        actorId: td.actorId,
        timestamp: td.timestamp,
        rowIdx: -1,
        terrain: td.terrain,
        source: td.source,
      });
    }
  }

  deaths.sort((a, b) => a.timestamp - b.timestamp || a.rowIdx - b.rowIdx);
  return deaths;
}

function hasInvincibleStatus(data: ColumnarEncounterData, rowIdx: number): boolean {
  const offset = data.keigennOffsets[rowIdx]!;
  const count = data.keigennCounts[rowIdx]!;
  const buf = data.keigennBuf;
  for (let i = 0; i < count; i++) {
    const base = (offset + i) * KEIGENN_STRIDE;
    if (buf[base + 4]! === 0) continue;
    if (INVINCIBLE_STATUS_IDS.has(buf[base]!)) return true;
  }
  return false;
}

/** Step 2：为某次倒地寻找最近的致死受击行（优先同来源确认致死，其次跨来源确认致死，最后兜底未结算致死/DoT） */
function findLethalDamageRow(data: ColumnarEncounterData, death: DeathEntry): number {
  if (death.terrain) return -1;
  const fromTs = death.timestamp - WIPE_SUMMARY_THRESHOLDS.lethalWindowMs;
  const startRow = death.rowIdx >= 0 ? death.rowIdx - 1 : data.count - 1;

  let confirmedCrossSource = -1;
  let inferredSameSource = -1;
  let inferredCrossSource = -1;

  for (let r = startRow; r >= 0; r--) {
    const ts = data.timestamps[r]!;
    if (ts < fromTs) break;
    if (ts > death.timestamp) continue;
    if (rowActorId(data, r) !== death.actorId || !isDamageRow(data, r)) continue;

    const settledHp = data.settledHps[r]!;
    const isZeroSettled = settledHp === 0;
    const isInstantDeath = unpackEffectCode(data.metaPacked[r]!) === EFFECT_INSTANT_DEATH;
    const hitSource = rowStr(data, data.sourceStrIdxs[r]!);
    const sourceMatch = !death.source || !hitSource || death.source === hitSource;

    if (isZeroSettled || isInstantDeath) {
      if (sourceMatch) return r;
      if (confirmedCrossSource < 0) confirmedCrossSource = r;
      continue;
    }

    // 24 行 DoT 无 37 回填，或 37 缺失/迟到时，基于受击前后血量兜底
    if (
      settledHp < 0 &&
      data.amounts[r]! > 0 &&
      data.currentHps[r]! - data.amounts[r]! <= 0 &&
      !hasInvincibleStatus(data, r)
    ) {
      if (sourceMatch) {
        if (inferredSameSource < 0) inferredSameSource = r;
      } else if (inferredCrossSource < 0) {
        inferredCrossSource = r;
      }
    }
  }

  if (confirmedCrossSource >= 0) return confirmedCrossSource;
  if (inferredSameSource >= 0) return inferredSameSource;
  return inferredCrossSource;
}

/** 将若干受击行按 (来源 + 技能 ID + 300ms 窗口) 聚合成“同一击” */
function groupSameHitRows(data: ColumnarEncounterData, rows: number[]): number[][] {
  const groups: number[][] = [];
  for (const r of rows) {
    const src = rowStr(data, data.sourceStrIdxs[r]!);
    const id = rowStr(data, data.idStrIdxs[r]!);
    const ts = data.timestamps[r]!;
    const existing = groups.find((g) => {
      const head = g[0]!;
      return (
        rowStr(data, data.sourceStrIdxs[head]!) === src &&
        rowStr(data, data.idStrIdxs[head]!) === id &&
        Math.abs(data.timestamps[head]! - ts) <= WIPE_SUMMARY_THRESHOLDS.sameHitWindowMs
      );
    });
    if (existing) existing.push(r);
    else groups.push([r]);
  }
  return groups;
}

/** Step 3：统计某受击行上生效且对当前伤害属性有效的团队减伤数（按状态+来源名去重） */
export function countRowPartyMitigations(
  data: ColumnarEncounterData,
  rowIdx: number,
): number | null {
  const meta = data.metaPacked[rowIdx]!;
  const damageType = unpackTypeCode(meta);
  const effect = unpackEffectCode(meta);
  if (
    (damageType !== TYPE_PHYSICS && damageType !== TYPE_MAGIC) ||
    effect === EFFECT_INSTANT_DEATH
  ) {
    return null;
  }

  const seen = new Set<string>();
  const offset = data.keigennOffsets[rowIdx]!;
  const count = data.keigennCounts[rowIdx]!;
  const buf = data.keigennBuf;

  for (let i = 0; i < count; i++) {
    const base = (offset + i) * KEIGENN_STRIDE;
    const statusId = buf[base]!;
    const remainCentisec = buf[base + 4]!;
    // remainCentisec === 0 表示已到期但被引擎短暂保留的状态，不计入
    if (remainCentisec === 0) continue;

    const perf = PARTY_STATUS_PERF.get(statusId);
    if (!perf || !isPerfEffective(perf, damageType)) continue;

    const sourceName = rowStr(data, buf[base + 2]!);
    seen.add(`${statusId}|${sourceName}`);
  }
  return seen.size;
}

/** Step 4：60 秒逆向连续减员回溯（检测“先被某技能击倒几人 → 持续减员团灭”） */
function traceCollapse(
  data: ColumnarEncounterData,
  trustedDeaths: DeathEntry[],
  windowEnd: number,
  recentDownedCount: number,
): WipeCollapseSummary | null {
  const { chainGapMs, deathWindowMs, waveWindowMs, doubleHitMs } = WIPE_SUMMARY_THRESHOLDS;

  // 从最后倒地往前追溯，相邻间隔 <= 15s 的死亡视为同一条减员链
  const chain: DeathEntry[] = [];
  let prevTs = windowEnd;
  for (let i = trustedDeaths.length - 1; i >= 0; i--) {
    const d = trustedDeaths[i]!;
    if (prevTs - d.timestamp > chainGapMs) break;
    chain.push(d);
    prevTs = d.timestamp;
  }
  chain.reverse();

  // 去重保留每人最早倒地（反映减员起点）
  const firstByActor = new Map<string, DeathEntry>();
  for (const d of chain) {
    if (!firstByActor.has(d.actorId)) firstByActor.set(d.actorId, d);
  }
  const uniqueChain = [...firstByActor.values()].sort((a, b) => a.timestamp - b.timestamp);
  if (uniqueChain.length < 3) return null;

  const firstTs = uniqueChain[0]!.timestamp;
  const lastTs = uniqueChain[uniqueChain.length - 1]!.timestamp;
  // 若全部死亡都集中在最后 6 秒内，按常规单波摘要输出即可，不重复报连续减员
  if (lastTs - firstTs <= deathWindowMs) return null;

  const firstWave = uniqueChain.filter((d) => d.timestamp <= firstTs + waveWindowMs);
  const lethalRows = firstWave.map((d) => findLethalDamageRow(data, d)).filter((r) => r >= 0);
  if (lethalRows.length === 0) return null;

  const groups = groupSameHitRows(data, lethalRows).sort((a, b) => b.length - a.length);
  const mainWave = groups[0]!;
  // 首波仅 1 人倒地但末尾 6 秒一波带走 >= 3 人时，以末尾主波摘要为主，避免掩盖 0 团减全屏
  if (mainWave.length < 2 && recentDownedCount >= 3) return null;
  const repRow = mainWave[0]!;
  const actionId = rowStr(data, data.idStrIdxs[repRow]!);
  const source = rowStr(data, data.sourceStrIdxs[repRow]!);

  // 检查首波受害者中，有多少人在致死前 250ms 内连吃两次同技能
  let doubleHitCount = 0;
  for (const r of mainWave) {
    const actorId = rowActorId(data, r);
    const ts = data.timestamps[r]!;
    for (let j = r - 1; j >= 0; j--) {
      if (ts - data.timestamps[j]! > doubleHitMs) break;
      if (
        rowActorId(data, j) === actorId &&
        isDamageRow(data, j) &&
        rowStr(data, data.idStrIdxs[j]!) === actionId &&
        rowStr(data, data.sourceStrIdxs[j]!) === source
      ) {
        doubleHitCount++;
        break;
      }
    }
  }

  return {
    action: rowStr(data, data.actionStrIdxs[repRow]!),
    actionCN: rowStr(data, data.actionCNStrIdxs[repRow]!),
    firstWaveVictims: mainWave.length,
    doubleHitCount,
    spanSeconds: Math.max(1, Math.round((lastTs - firstTs) / 1000)),
    totalDowned: uniqueChain.length,
  };
}

/** 构造同阵容签名（按成员 ID:职业 排序拼接） */
function buildRosterKey(
  skillHistory: EncounterSkillHistory | undefined,
  rosterIdx: number,
): string | null {
  const roster = rosterIdx >= 0 ? skillHistory?.rosters[rosterIdx] : undefined;
  if (!roster || roster.length === 0) return null;
  return roster
    .map((p) => `${p.id}:${p.job}`)
    .sort()
    .join(",");
}

const occurrenceCache = new WeakMap<
  ColumnarEncounterData,
  { count: number; byKey: Map<string, number[][]> }
>();

/** 将某场战斗中同一技能（source + actionId）的所有受击行按 300ms 聚合成“第 0, 1, 2... 次释放” */
function clusterSkillOccurrences(
  data: ColumnarEncounterData,
  source: string,
  actionId: string,
): number[][] {
  let cached = occurrenceCache.get(data);
  if (!cached || cached.count !== data.count) {
    cached = { count: data.count, byKey: new Map() };
    occurrenceCache.set(data, cached);
  }
  const cacheKey = `${source}\0${actionId}`;
  const hit = cached.byKey.get(cacheKey);
  if (hit) return hit;

  const sourceIdx = data.strings.indexOf(source);
  const actionIdIdx = data.strings.indexOf(actionId);
  if (sourceIdx < 0 || actionIdIdx < 0) {
    const empty: number[][] = [];
    cached.byKey.set(cacheKey, empty);
    return empty;
  }

  const windowMs = WIPE_SUMMARY_THRESHOLDS.sameHitWindowMs;
  const groups: number[][] = [];
  let curGroup: number[] | null = null;
  let curHeadTs = 0;

  for (let r = 0; r < data.count; r++) {
    if (data.sourceStrIdxs[r] !== sourceIdx || data.idStrIdxs[r] !== actionIdIdx) continue;
    if (!isDamageRow(data, r)) continue;
    const ts = data.timestamps[r]!;
    // 伤害行按时间递增写入，直接单遍聚类避免二次分配与查找
    if (curGroup && Math.abs(ts - curHeadTs) <= windowMs) {
      curGroup.push(r);
    } else {
      curGroup = [r];
      curHeadTs = ts;
      groups.push(curGroup);
    }
  }

  cached.byKey.set(cacheKey, groups);
  return groups;
}

/** Step 5：计算同副本、同阵容历史场次中该技能同次序释放的团减中位数 */
function computeBaselineMedian(
  input: WipeSummaryInput,
  hitRowIdx: number,
  currentMinMit: number,
): number | null {
  const { data, skillHistory, history, zoneId, encounterKey, partyMemberIds } = input;
  if (!history || history.length === 0 || !zoneId) return null;

  const curRoster = buildRosterKey(skillHistory, data.skillRosterIdxs[hitRowIdx]!);
  const source = rowStr(data, data.sourceStrIdxs[hitRowIdx]!);
  const actionId = rowStr(data, data.idStrIdxs[hitRowIdx]!);
  if (!curRoster || !source || !actionId) return null;

  const curOccurrences = clusterSkillOccurrences(data, source, actionId);
  const occurrenceIdx = curOccurrences.findIndex((inst) => inst.includes(hitRowIdx));
  if (occurrenceIdx < 0) return null;

  const pulls = history
    .filter(
      (p) =>
        p.zoneId === zoneId &&
        p.data !== data &&
        p.key !== encounterKey &&
        p.data.combatStartMs < data.combatStartMs,
    )
    .sort((a, b) => b.data.combatStartMs - a.data.combatStartMs)
    .slice(0, WIPE_SUMMARY_THRESHOLDS.maxHistoryPulls);

  const filterByParty = Boolean(partyMemberIds && partyMemberIds.size > 0);
  const samples: number[] = [];
  for (const pull of pulls) {
    const occs = clusterSkillOccurrences(pull.data, source, actionId);
    const rows = occs[occurrenceIdx];
    if (!rows || rows.length === 0) continue;
    if (buildRosterKey(pull.skillHistory, pull.data.skillRosterIdxs[rows[0]!]!) !== curRoster) {
      continue;
    }

    let minMit: number | null = null;
    for (const r of rows) {
      if (filterByParty && !partyMemberIds!.has(rowActorId(pull.data, r))) continue;
      const c = countRowPartyMitigations(pull.data, r);
      if (c === null) continue;
      minMit = minMit === null ? c : Math.min(minMit, c);
    }
    if (minMit !== null) samples.push(minMit);
  }

  if (samples.length < WIPE_SUMMARY_THRESHOLDS.minBaselineSamples) return null;
  samples.sort((a, b) => a - b);
  const mid = samples.length >> 1;
  const med = samples.length % 2 ? samples[mid]! : (samples[mid - 1]! + samples[mid]!) / 2;
  const rounded = Math.round(med * 10) / 10;
  // 仅在当次明显低于平时且中位数 > 0 时提示，避免噪音
  return rounded > 0 && currentMinMit < rounded ? rounded : null;
}

/** Step 6：筛选致死时刻预计已转好且对本次伤害有效的团减技能 */
function findReadyPartyMitigations(
  data: ColumnarEncounterData,
  hitRowIdx: number,
  skillHistory: EncounterSkillHistory | undefined,
  deadBeforeHit: ReadonlySet<string>,
  partyMemberIds: ReadonlySet<string> | undefined,
  adapter: WipeSummaryAdapter,
): WipeReadySkill[] {
  if (!adapter.resolveKeySkills) return [];
  const damageType = unpackTypeCode(data.metaPacked[hitRowIdx]!);
  if (damageType !== TYPE_PHYSICS && damageType !== TYPE_MAGIC) return [];

  const filterByParty = Boolean(partyMemberIds && partyMemberIds.size > 0);
  const snapshots = adapter
    .resolveKeySkills(data, hitRowIdx, skillHistory)
    .filter((s) => !filterByParty || partyMemberIds!.has(s.ownerId));
  const hitTs = data.timestamps[hitRowIdx]!;
  const groupOf = adapter.actionGroupOf ?? ((id: number) => id);

  const rosterIdx = data.skillRosterIdxs[hitRowIdx]!;
  const roster = rosterIdx >= 0 ? skillHistory?.rosters[rosterIdx] : undefined;
  const levelByOwner = new Map<string, number>();
  if (roster) {
    for (const p of roster) {
      if (p.level > 0) levelByOwner.set(p.id, p.level);
    }
  }

  // 统计队内同职业人数，仅用于决定是否附带角色名
  const ownersByJob = new Map<number, Set<string>>();
  for (const s of snapshots) {
    let set = ownersByJob.get(s.ownerJob);
    if (!set) {
      set = new Set();
      ownersByJob.set(s.ownerJob, set);
    }
    set.add(s.ownerId);
  }

  const results: WipeReadySkill[] = [];
  const seen = new Set<string>();

  for (const s of snapshots) {
    if (!s.ready || deadBeforeHit.has(s.ownerId)) continue;
    const skillMeta = PARTY_SKILL_META.get(s.id);
    if (!skillMeta || !isPerfEffective(skillMeta.perf, damageType)) continue;
    if (skillMeta.minLevel !== undefined) {
      // 与 getRosterSkeleton 一致：未获取到等级时默认按满级处理，获取到真实等级时严格校验
      const ownerLevel = levelByOwner.get(s.ownerId) ?? 100;
      if (ownerLevel < skillMeta.minLevel) continue;
    }

    // 最近 30 秒内用过则排除（可能已交但未覆盖到死者）
    if (skillHistory) {
      const groupId = groupOf(s.id);
      const usedRecently = skillHistory.cooldownEvents.some(
        (ev) =>
          ev[3] === 0 &&
          ev[0] === s.ownerId &&
          ev[1] === groupId &&
          ev[2] <= hitTs &&
          hitTs - ev[2] <= WIPE_SUMMARY_THRESHOLDS.recentlyUsedMs,
      );
      if (usedRecently) continue;
    }

    const dedupeKey = `${s.ownerId}|${s.id}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    results.push({
      id: s.id,
      name: s.name,
      ownerId: s.ownerId,
      ownerName: s.ownerName,
      ownerJob: s.ownerJob,
      ownerJobName: s.ownerJobName,
      duplicateJob: (ownersByJob.get(s.ownerJob)?.size ?? 0) > 1,
    });
  }

  return results;
}

/** 分析一次团灭，返回结构化摘要；近期无可信倒地记录时返回 null */
export function analyzeWipeSummary(
  input: WipeSummaryInput,
  adapter: WipeSummaryAdapter = {},
): WipeSummaryResult | null {
  const { data, skillHistory, wipeTime, tailDeaths, partyMemberIds } = input;
  const trustedDeaths = collectTrustedDeaths(
    data,
    wipeTime,
    tailDeaths,
    partyMemberIds,
    skillHistory,
  );
  if (trustedDeaths.length === 0) return null;

  const lastDeathTs = trustedDeaths[trustedDeaths.length - 1]!.timestamp;
  if (wipeTime - lastDeathTs > WIPE_SUMMARY_THRESHOLDS.maxLastDeathToWipeMs) return null;

  // 最后 6 秒窗口内按人去重（保留每人最后一次死亡）
  const byActor = new Map<string, DeathEntry>();
  for (const d of trustedDeaths) {
    if (d.timestamp >= lastDeathTs - WIPE_SUMMARY_THRESHOLDS.deathWindowMs) {
      byActor.set(d.actorId, d);
    }
  }
  const recentDeaths = [...byActor.values()].sort((a, b) => a.timestamp - b.timestamp);
  const terrainCount = recentDeaths.filter((d) => d.terrain).length;
  const collapse = traceCollapse(data, trustedDeaths, lastDeathTs, recentDeaths.length);
  const windowSeconds = Math.round(WIPE_SUMMARY_THRESHOLDS.deathWindowMs / 1000);

  // 滚雪球场次直接输出首波起因，跳过末尾历史基线与技能快照计算
  if (collapse) {
    return {
      downedCount: recentDeaths.length,
      terrainCount,
      windowSeconds,
      mainHit: null,
      collapse,
      readySkills: [],
    };
  }

  // 将非地形杀倒地关联到致死伤害行并聚合同一击
  const lethalRows = recentDeaths.map((d) => findLethalDamageRow(data, d)).filter((r) => r >= 0);
  const groups = groupSameHitRows(data, lethalRows).sort(
    (a, b) => b.length - a.length || data.timestamps[b[0]!]! - data.timestamps[a[0]!]!,
  );
  const bestGroup = groups[0];

  if (!bestGroup) {
    return {
      downedCount: recentDeaths.length,
      terrainCount,
      windowSeconds,
      mainHit: null,
      collapse: null,
      readySkills: [],
    };
  }

  const repRow = bestGroup[0]!;
  const hitTs = data.timestamps[repRow]!;

  let minPartyMitigations: number | null = null;
  for (const r of bestGroup) {
    const count = countRowPartyMitigations(data, r);
    if (count === null) continue;
    minPartyMitigations =
      minPartyMitigations === null ? count : Math.min(minPartyMitigations, count);
  }

  const baselineMedian =
    minPartyMitigations !== null ? computeBaselineMedian(input, repRow, minPartyMitigations) : null;

  // 排除在本次致死前已经倒地的成员，避免把死人的技能列为“预计已转好”
  const deadBeforeHit = new Set<string>();
  for (const d of trustedDeaths) {
    if (d.timestamp < hitTs && !wasRevived(d.actorId, d.timestamp, hitTs, data, skillHistory)) {
      deadBeforeHit.add(d.actorId);
    }
  }

  const readySkills = findReadyPartyMitigations(
    data,
    repRow,
    skillHistory,
    deadBeforeHit,
    partyMemberIds,
    adapter,
  );

  return {
    downedCount: recentDeaths.length,
    terrainCount,
    windowSeconds,
    mainHit: {
      action: rowStr(data, data.actionStrIdxs[repRow]!),
      actionCN: rowStr(data, data.actionCNStrIdxs[repRow]!),
      victimCount: bestGroup.length,
      minPartyMitigations,
      baselineMedian,
    },
    collapse: null,
    readySkills,
  };
}
