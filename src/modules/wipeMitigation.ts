/**
 * 团灭摘要：团减计数、同队历史基线与“预计已转好”的团减。
 */
import type {
  ColumnarEncounterData,
  EncounterSkillHistory,
  KeySkillSnapshot,
} from "@/types/keigennRecord2";
import {
  PARTY_MITIGATION_BY_STATUS,
  PARTY_MITIGATIONS,
  type PartyMitigationEntry,
} from "@/resources/wipePartyMitigation";
import {
  EFFECT_INSTANT_DEATH,
  KEIGENN_STRIDE,
  TYPE_MAGIC,
  TYPE_PHYSICS,
  unpackEffectCode,
  unpackTypeCode,
} from "./keigennColumnar";
import { hasRevivalEvidence } from "./wipeDeathChain";
import {
  clusterInstances,
  dataHasStatuses,
  type DeathRec,
  rowActorId,
  rowStr,
  type WipeAnalyzerAdapter,
  type WipeAnalyzerInput,
  type WipeBaselineFact,
  type WipeEvidenceRef,
  type WipeHitFact,
  type WipeReadySkillFact,
  WIPE_THRESHOLDS,
} from "./wipeEvidence";

// #region 团减计数

export interface RowMitigation {
  count: number;
  statuses: string[];
  shields: string[];
  uncertain: boolean;
  /** 伤害类型不明（非物理 / 魔法）时为 false，无法判断哪些减伤生效 */
  typeKnown: boolean;
  activeStatusIds: Set<number>;
}

/**
 * 统计一行伤害上仍在生效、对该伤害类型有效的团队减伤。
 * 按 (状态, 来源名) 去重；同状态来源缺失时保守合并并标记不确定。
 * 剩余 0 的状态（引擎会保留过期 3 秒内的状态）不算。
 */
export function countRowPartyMitigations(data: ColumnarEncounterData, r: number): RowMitigation {
  const meta = data.metaPacked[r]!;
  const type = unpackTypeCode(meta);
  const typeKnown =
    (type === TYPE_PHYSICS || type === TYPE_MAGIC) &&
    unpackEffectCode(meta) !== EFFECT_INSTANT_DEATH;
  const byStatus = new Map<
    number,
    { entry: PartyMitigationEntry; named: Set<string>; uncertain: boolean }
  >();
  const shields = new Set<string>();
  const activeStatusIds = new Set<number>();
  const off = data.keigennOffsets[r]!;
  const cnt = data.keigennCounts[r]!;
  const buf = data.keigennBuf;
  for (let i = 0; i < cnt; i++) {
    const base = (off + i) * KEIGENN_STRIDE;
    const statusId = buf[base]!;
    const remain = buf[base + 4]!;
    // remainCentisec：-1 为长时间 / 常驻，0 为已到期但仍被保留
    if (remain === 0) continue;
    activeStatusIds.add(statusId);
    const entry = PARTY_MITIGATION_BY_STATUS.get(statusId);
    if (!entry) continue;
    if (entry.kind === "shield") {
      shields.add(entry.name);
      continue;
    }
    if (!typeKnown) continue;
    const applies = type === TYPE_PHYSICS ? entry.physics : entry.magic;
    if (!applies) continue;
    const src = rowStr(data, buf[base + 2]!);
    let g = byStatus.get(statusId);
    if (!g) {
      g = { entry, named: new Set(), uncertain: false };
      byStatus.set(statusId, g);
    }
    if (!src || g.named.has(src)) g.uncertain = true;
    if (src) g.named.add(src);
  }
  let count = 0;
  let uncertain = !typeKnown;
  const statuses: string[] = [];
  for (const g of byStatus.values()) {
    const n = Math.max(g.named.size, 1);
    if (g.uncertain) uncertain = true;
    count += n;
    for (let i = 0; i < n; i++) statuses.push(g.entry.name);
  }
  return { count, statuses, shields: [...shields], uncertain, typeKnown, activeStatusIds };
}

// #endregion

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  const v = s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
  return Math.round(v * 10) / 10;
}

function rosterKey(
  skillHistory: EncounterSkillHistory | undefined,
  rosterIdx: number,
): string | null {
  const roster = rosterIdx >= 0 ? skillHistory?.rosters[rosterIdx] : undefined;
  if (
    !roster?.length ||
    roster.some((p) => !p.id || !(p.job > 0)) ||
    new Set(roster.map((p) => p.id)).size !== roster.length
  )
    return null;
  return roster
    .map((p) => `${p.id}:${p.job}`)
    .sort()
    .join(",");
}

export function computeBaseline(
  input: WipeAnalyzerInput,
  hit: WipeHitFact,
  hitRow: number,
  evidence: WipeEvidenceRef[],
): WipeBaselineFact | null {
  const { data, skillHistory, history } = input;
  if (!history || history.length === 0) return null;
  const curRoster = rosterKey(skillHistory, data.skillRosterIdxs[hitRow]!);
  if (!curRoster || !hit.source || !hit.actionId || !input.zoneName) return null;
  if (skillHistory?.rosters.some((_, i) => rosterKey(skillHistory, i) !== curRoster)) return null;
  const curInstances = clusterInstances(data, hit.source, hit.actionId, input.tail?.sequenceByRow);
  const occurrence = curInstances.findIndex((inst) => inst.includes(hitRow));
  if (occurrence < 0) return null;
  const victimIds = hit.victims.map((v) => v.actorId);

  const pulls = history
    .filter(
      (p) =>
        p.zoneName === input.zoneName &&
        p.data !== data &&
        p.key !== input.encounterKey &&
        p.data.combatStartMs < data.combatStartMs,
    )
    .sort((a, b) => b.data.combatStartMs - a.data.combatStartMs)
    .slice(0, WIPE_THRESHOLDS.maxHistoryPulls);

  const samples: number[] = [];
  const refs: WipeEvidenceRef[] = [];
  const seenKeys = new Set<string>();
  const seenStarts = new Set<number>();
  for (const p of pulls) {
    if (!p.key || seenKeys.has(p.key) || seenStarts.has(p.data.combatStartMs)) continue;
    const rosters = p.skillHistory?.rosters ?? [];
    if (rosters.length === 0) continue;
    // 名单不清（中途换人）或与本次不同即排除
    let rosterOk = true;
    for (let i = 0; i < rosters.length; i++) {
      if (rosterKey(p.skillHistory, i) !== curRoster) {
        rosterOk = false;
        break;
      }
    }
    if (!rosterOk) continue;
    if (p.data.keigennLen === 0) continue; // 状态记录不完整
    const inst = clusterInstances(p.data, hit.source, hit.actionId)[occurrence];
    if (!inst || !inst.some((r) => dataHasStatuses(p.data, r))) continue;
    const sampleRows: WipeEvidenceRef[] = [];
    let min = Infinity;
    let ok = true;
    for (const id of victimIds) {
      const r = inst.find((x) => rowActorId(p.data, x) === id);
      if (r === undefined) {
        ok = false;
        break;
      }
      const m = countRowPartyMitigations(p.data, r);
      if (
        !m.typeKnown ||
        m.uncertain ||
        unpackTypeCode(p.data.metaPacked[r]!) !== unpackTypeCode(data.metaPacked[hitRow]!) ||
        rosterKey(p.skillHistory, p.data.skillRosterIdxs[r]!) !== curRoster
      ) {
        ok = false;
        break;
      }
      min = Math.min(min, m.count);
      sampleRows.push({
        kind: "baseline-row",
        encounterKey: p.key,
        rowIdx: r,
        actorId: id,
        timestamp: p.data.timestamps[r]!,
        mitigationCount: m.count,
      });
    }
    if (!ok || !Number.isFinite(min)) continue;
    seenKeys.add(p.key);
    seenStarts.add(p.data.combatStartMs);
    refs.push(...sampleRows);
    samples.push(min); // 每场一个样本
  }
  if (samples.length < WIPE_THRESHOLDS.minBaselineSamples) return null;
  evidence.push(...refs);
  return { median: median(samples), samples: samples.length };
}

export function computeReadySkills(
  input: WipeAnalyzerInput,
  adapter: WipeAnalyzerAdapter,
  hit: WipeHitFact,
  allDeaths: DeathRec[],
  victimActive: Set<number>[],
): WipeReadySkillFact[] {
  const { data, skillHistory, tail } = input;
  if (!adapter.resolveKeySkills || !skillHistory) return [];
  const groupOf = adapter.actionGroupOf ?? ((id: number) => id);
  const firstVictim = hit.victims[0];
  if (!firstVictim) return [];
  const row = firstVictim.rowIdx;
  const hitTs = data.timestamps[row]!;
  const hitType = unpackTypeCode(data.metaPacked[row]!);
  const cdLen = Math.min(data.skillCdLens[row]!, skillHistory.cooldownEvents.length);
  if (!(cdLen >= 0)) return [];

  const mitByGroup = new Map<number, PartyMitigationEntry>();
  for (const e of PARTY_MITIGATIONS) {
    if (e.kind === "shield" || !(hitType === TYPE_PHYSICS ? e.physics : e.magic)) continue;
    for (const a of e.actions) mitByGroup.set(groupOf(a), e);
  }

  // 本场最近一次全局重置之后的冷却记录
  let resetIdx = -1;
  for (let i = 0; i < cdLen; i++) if (skillHistory.cooldownEvents[i]![3] === 2) resetIdx = i;

  let snaps: KeySkillSnapshot[];
  try {
    snaps = adapter.resolveKeySkills(data, row, skillHistory);
  } catch {
    return [];
  }
  const partySet = tail?.partyMemberIds;
  const inParty = (id: string) => !partySet || partySet.size === 0 || partySet.has(id);

  const jobOwners = new Map<number, Set<string>>();
  const addJobOwner = (job: number, id: string) => {
    if (!(job > 0) || !id || !inParty(id)) return;
    let set = jobOwners.get(job);
    if (!set) {
      set = new Set();
      jobOwners.set(job, set);
    }
    set.add(id);
  };
  const rosterIdx = data.skillRosterIdxs[row] ?? -1;
  const roster = rosterIdx >= 0 ? skillHistory.rosters[rosterIdx] : undefined;
  if (roster) {
    for (const p of roster) addJobOwner(p.job, p.id);
  }
  for (const s of snaps) addJobOwner(s.ownerJob, s.ownerId);

  const out: WipeReadySkillFact[] = [];
  const seen = new Set<string>();
  for (const s of snaps) {
    const group = groupOf(s.id);
    const entry = mitByGroup.get(group);
    if (!entry) continue;
    if (s.scope !== "party" || !s.ready || !s.ownerId || !inParty(s.ownerId)) continue;
    if (s.chargesReady !== undefined && s.chargesReady < 1) continue;
    if (s.resourceCost !== undefined && s.jobResource === undefined) continue; // 资源未知
    const key = `${s.ownerId}|${group}`;
    if (seen.has(key)) continue;

    let records = 0;
    let usedRecently = false;
    for (let i = resetIdx + 1; i < cdLen; i++) {
      const ev = skillHistory.cooldownEvents[i]!;
      if (ev[3] !== 0 || ev[0] !== s.ownerId || groupOf(ev[1]) !== group) continue;
      if (ev[2] < data.combatStartMs || ev[2] > hitTs) continue;
      records++;
      if (hitTs - ev[2] < WIPE_THRESHOLDS.usedRecentlyMs) usedRecently = true;
    }
    // 没有记录时引擎默认满充能，不能据此说“已转好”
    if (records === 0 || usedRecently) continue;
    if (victimActive.some((set) => set.has(entry.statusId))) continue;

    // 技能主人在这一击时必须活着
    const ownerDead = allDeaths.some(
      (d) =>
        d.actorId === s.ownerId &&
        d.timestamp <= hitTs &&
        !hasRevivalEvidence(s.ownerId, d.timestamp, hitTs, data, tail, skillHistory),
    );
    if (ownerDead) continue;

    seen.add(key);
    out.push({
      actionId: s.id,
      name: s.name,
      ownerId: s.ownerId,
      ownerName: s.ownerName,
      ownerJob: s.ownerJob,
      ownerJobName: s.ownerJobName,
      duplicateJob: (jobOwners.get(s.ownerJob)?.size ?? 0) > 1,
    });
  }
  out.sort(
    (a, b) =>
      a.ownerJob - b.ownerJob || a.actionId - b.actionId || a.ownerId.localeCompare(b.ownerId),
  );
  return out.slice(0, WIPE_THRESHOLDS.maxReadySkills);
}
