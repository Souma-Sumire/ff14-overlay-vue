import type {
  ColumnarEncounterData,
  EncounterActor,
  EncounterSkillHistory,
  Keigenn,
  KeySkillSnapshot,
  PerformanceType,
  RowPreCalculated,
  RowVO,
  Scope,
  SkillRosterPlayer,
  SkillScope,
  Status,
} from "@/types/keigennRecord2";
import {
  EFFECT_CODE_TO_VALUE,
  KEIGENN_STRIDE,
  ROW_FLAG_PVP,
  STATUS_FLAG_POV,
  STATUS_FLAG_PVP_STACKED,
  STATUS_FLAG_UNIVERSAL,
  TYPE_CODE_TO_VALUE,
  unpackEffectCode,
  unpackRowFlags,
  unpackShield,
  unpackTargetCount,
  unpackTargetIndex,
  unpackTypeCode,
} from "@/modules/keigennColumnar";
import { GLOBAL_SKILL_MAX_LEVEL } from "@/resources/globalSkills";
import { getJobResourceActionCost } from "@/resources/jobResourceActionCost";
import { DEFAULT_JOB_SORT_ORDER } from "@/resources/jobSortOrder";
import { keigenns } from "@/resources/keigenn";
import { keigennSkills } from "@/resources/keigennSkillResource";
import { getActionChinese } from "@/resources/logic/actionChinese";
import { completeIcon, stackUrl, statusData } from "@/resources/logic/status";
import { compareSame } from "@/utils/compareSaveAction";
import { calculateCharges } from "@/utils/cooldown";
import { idToSrc, parseDynamicValue } from "@/utils/dynamicValue";
import {
  multiplierEffect,
  universalVulnerableEnemy,
  universalVulnerableFriendly,
} from "@/utils/keigenn";
import { formatTimeMs } from "@/utils/time";
import Util from "@/utils/util";
import { getIconSrcByFullIcon, isActiveBlobUrl, rerouteImgSrc } from "@/utils/xivapi";

export const DEFAULT_JOB_SORT_INDEX = new Map<number, number>(
  DEFAULT_JOB_SORT_ORDER.map((job, idx) => [job, idx]),
);

const reductionColorCache = new Map<number, string>();

export function formatThousands(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const neg = value < 0;
  const n = Math.trunc(neg ? -value : value);
  if (n < 1000) return neg ? `-${n}` : String(n);
  const s = String(n);
  const len = s.length;
  let rem = len % 3;
  if (rem === 0) rem = 3;
  let out = s.slice(0, rem);
  for (let i = rem; i < len; i += 3) {
    out += `,${s.slice(i, i + 3)}`;
  }
  return neg ? `-${out}` : out;
}

export function getReductionColor(reduction: number): string {
  const roundedReduction = Math.round(reduction * 100) / 100;
  const cached = reductionColorCache.get(roundedReduction);
  if (cached !== undefined) return cached;

  const CURVE_CAP_PERCENTAGE = 0.5;
  const CURVE_POWER = 0.8;
  const GRAY_START = 132;
  const cappedReduction = Math.min(1, roundedReduction / CURVE_CAP_PERCENTAGE);
  const colorIndex = Math.min(9, Math.floor(cappedReduction * 10));
  const curvedProgress = (colorIndex / 9) ** CURVE_POWER;
  const r = GRAY_START + (50 - GRAY_START) * curvedProgress;
  const g = GRAY_START + (250 - GRAY_START) * curvedProgress;
  const b = GRAY_START + (200 - GRAY_START) * curvedProgress;

  const color = `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, 1)`;
  reductionColorCache.set(roundedReduction, color);
  return color;
}

const DEFAULT_STATUS_PERF: PerformanceType = { physics: 1, magic: 1, darkness: 1 };

const keigennByIdNum = new Map<number, Keigenn>();
for (let i = 0; i < keigenns.length; i++) {
  const k = keigenns[i]!;
  const entry = statusData[k.id];
  const fullIcon = entry ? completeIcon(entry[1]) : completeIcon(0);
  keigennByIdNum.set(k.id, { ...k, fullIcon } as Keigenn);
}

const universalByIdNum = new Map<number, { name: string; fullIcon: string }>();
for (const entry of universalVulnerableFriendly.values()) {
  universalByIdNum.set(entry.id, { name: entry.name, fullIcon: entry.fullIcon });
}
for (const entry of universalVulnerableEnemy.values()) {
  universalByIdNum.set(entry.id, { name: entry.name, fullIcon: entry.fullIcon });
}

function formatRemainCentisec(centisec: number): string {
  if (centisec < 0) return "";
  const remain = centisec / 100;
  return remain.toFixed(remain > 0.05 && remain < 0.95 ? 1 : 0);
}

const decodedRowCache = new WeakMap<ColumnarEncounterData, Map<number, RowVO>>();
const decodedRowLangCache = new WeakMap<ColumnarEncounterData, string>();

export function decodeColumnarRow(
  data: ColumnarEncounterData,
  rowIdx: number,
  locale?: string,
): RowVO {
  const langKey = locale ?? "";
  let map = decodedRowCache.get(data);
  if (!map || decodedRowLangCache.get(data) !== langKey) {
    map = new Map();
    decodedRowCache.set(data, map);
    decodedRowLangCache.set(data, langKey);
  }
  const existing = map.get(rowIdx);
  if (existing) {
    const settled = data.settledHps[rowIdx]!;
    if (settled >= 0 && existing.settledHp !== settled) {
      existing.settledHp = settled;
    }
    return existing;
  }

  const strings = data.strings;
  const actor: EncounterActor = data.actors[data.actorIdxs[rowIdx]!] ?? {
    id: "",
    name: "???",
    jobEnum: 0,
    hasDuplicate: false,
  };
  const jobEnum = actor.jobEnum;
  const jobCode = Util.jobEnumToJob(jobEnum);
  const job = Util.jobToFullName(jobCode, locale).simple2;
  const jobIcon = Util.jobEnumToIcon(jobEnum);

  const timestamp = data.timestamps[rowIdx]!;
  const meta = data.metaPacked[rowIdx]!;
  const effectCode = unpackEffectCode(meta);
  const typeCode = unpackTypeCode(meta);
  const shieldNum = unpackShield(meta);
  const rowFlags = unpackRowFlags(meta);
  const targetIndex = unpackTargetIndex(meta);
  const targetCount = unpackTargetCount(meta);
  const effect = EFFECT_CODE_TO_VALUE[effectCode] ?? "damage done";
  const type = TYPE_CODE_TO_VALUE[typeCode] ?? "physics";

  const kOffset = data.keigennOffsets[rowIdx]!;
  const kCount = data.keigennCounts[rowIdx]!;
  const keigennsList: Status[] = [];
  if (kCount > 0) {
    const buf = data.keigennBuf;
    for (let i = 0; i < kCount; i++) {
      const base = (kOffset + i) * KEIGENN_STRIDE;
      const effectIdNum = buf[base]!;
      const effectName = strings[buf[base + 1]!] ?? "";
      const sourceName = strings[buf[base + 2]!] ?? "";
      const flagsAndCount = buf[base + 3]!;
      const remainCentisec = buf[base + 4]!;
      const count = flagsAndCount & 0xff;
      const isPov = (flagsAndCount & STATUS_FLAG_POV) !== 0;
      const isUniversal = (flagsAndCount & STATUS_FLAG_UNIVERSAL) !== 0;
      const isPvpStacked = (flagsAndCount & STATUS_FLAG_PVP_STACKED) !== 0;

      let name = effectName;
      let statusType: Status["type"] = "multiplier";
      let performance: PerformanceType = DEFAULT_STATUS_PERF;
      let fullIcon = "";
      let canStack: boolean | undefined;

      if (isUniversal) {
        const u = universalByIdNum.get(effectIdNum);
        name = u?.name ?? effectName;
        fullIcon = u ? (count > 1 ? stackUrl(u.fullIcon, count) : u.fullIcon) : "";
        canStack = true;
      } else {
        const k = keigennByIdNum.get(effectIdNum);
        if (k) {
          name = k.name;
          statusType = k.type;
          performance = k.performance;
          fullIcon = isPvpStacked ? stackUrl(k.fullIcon, count) : k.fullIcon;
          canStack = k.canStack;
        }
      }

      keigennsList.push({
        type: statusType,
        name,
        count,
        effect: effectName,
        effectId: effectIdNum.toString(16).toUpperCase().padStart(2, "0"),
        source: sourceName,
        sourceId: "",
        target: actor.name,
        targetId: actor.id,
        expirationTimestamp:
          remainCentisec < 0 ? timestamp + 9999000 : timestamp + remainCentisec * 10,
        performance,
        fullIcon,
        isPov,
        remainingDuration: formatRemainCentisec(remainCentisec),
        canStack,
      });
    }
  }

  const settled = data.settledHps[rowIdx]!;
  const synced = data.syncedHps[rowIdx]!;
  const rosterIdx = data.skillRosterIdxs[rowIdx]!;

  const row: RowVO = {
    key: String(rowIdx),
    time: formatTimeMs(data.combatStartMs > 0 ? timestamp - data.combatStartMs : 0),
    timestamp,
    id: strings[data.idStrIdxs[rowIdx]!] ?? "",
    action: strings[data.actionStrIdxs[rowIdx]!] ?? "",
    actionCN: strings[data.actionCNStrIdxs[rowIdx]!] ?? "",
    source: strings[data.sourceStrIdxs[rowIdx]!] ?? "",
    target: actor.name,
    targetId: actor.id,
    targetIndex: targetIndex > 0 ? targetIndex : undefined,
    targetCount: targetCount > 0 ? targetCount : undefined,
    job,
    jobIcon,
    jobEnum,
    hasDuplicate: actor.hasDuplicate,
    amount: data.amounts[rowIdx]!,
    keigenns: keigennsList,
    currentHp: data.currentHps[rowIdx]!,
    settledHp: settled >= 0 ? settled : undefined,
    syncedHp: synced >= 0 ? synced : undefined,
    maxHp: data.maxHps[rowIdx]!,
    effect,
    type,
    shield: String(shieldNum),
    povId: data.povId,
    reduction: data.reductions[rowIdx]!,
    isPvP: (rowFlags & ROW_FLAG_PVP) !== 0,
    skillCtx:
      rosterIdx >= 0
        ? [rosterIdx, data.skillCdLens[rowIdx]!, data.skillResIdxs[rowIdx]!]
        : undefined,
  };

  if (map.size > 512) map.clear();
  map.set(rowIdx, row);
  return row;
}

interface CachedRowPreCalculated {
  iconType: number;
  statusCN: boolean;
  value: RowPreCalculated;
}

const rowPreCalculatedCache = new WeakMap<RowVO, CachedRowPreCalculated>();

export function getRowPreCalculated(
  row: RowVO,
  iconType: number,
  statusCN: boolean,
): RowPreCalculated {
  const cached = rowPreCalculatedCache.get(row);
  if (cached && cached.iconType === iconType && cached.statusCN === statusCN) {
    return cached.value;
  }

  // 兼容旧版 IndexedDB 已持久化的 preCalculated：首次渲染时惰性修正金额与失效 blob 图标
  if (row.preCalculated) {
    const legacy = row.preCalculated;
    legacy.amountDisplay = formatThousands(row.amount);
    const keigenns = legacy.keigenns;
    for (let i = 0; i < keigenns.length; i++) {
      const k = keigenns[i]!;
      if (k.src.startsWith("blob:") && !isActiveBlobUrl(k.src)) {
        const fullIcon = row.keigenns[i]?.fullIcon;
        k.src = fullIcon ? getIconSrcByFullIcon(fullIcon) : "";
      } else {
        k.src = rerouteImgSrc(k.src);
      }
    }
    rowPreCalculatedCache.set(row, { iconType, statusCN, value: legacy });
    return legacy;
  }

  const { amount, maxHp, currentHp, shield, type, reduction } = row;
  const shieldValue = Math.round((maxHp * +shield) / 100);
  const hpPercent = maxHp > 0 ? Math.round((currentHp / maxHp) * 100) : 0;
  const originalDamage =
    (amount && reduction < 1 && Math.round((amount + shieldValue) / (1 - reduction))) || 0;

  const keigenns: RowPreCalculated["keigenns"] = [];
  for (let i = 0; i < row.keigenns.length; i++) {
    const v = row.keigenns[i]!;
    keigenns.push({
      src: getIconSrcByFullIcon(v.fullIcon),
      usefulClass: multiplierEffect(v, type as any),
      title: `${statusCN ? v.name : v.effect}(${v.source})`,
      duration: v.remainingDuration ?? "",
      isPov: v.isPov,
      effect: v.effect,
    });
  }

  const preCalculated: RowPreCalculated = {
    reductionColor: getReductionColor(reduction),
    amountDisplay: formatThousands(amount),
    damageTypeClass: row.effect === "heal" ? "is-heal" : type,
    jobIconSrc: getCachedJobIconUrl(row.jobIcon, iconType),
    keigenns,
    originalDamageDisplay: formatThousands(originalDamage),
    hpPercent,
  };
  rowPreCalculatedCache.set(row, { iconType, statusCN, value: preCalculated });
  return preCalculated;
}

interface RosterSkillSkeleton {
  id: number;
  groupId: number;
  name: string;
  icon: string;
  recast1000ms: number;
  recastMs: number;
  ownerId: string;
  ownerName: string;
  ownerJob: number;
  ownerJobName: string;
  maxCharges: number;
  scope: SkillScope;
  resourceCost?: number;
}

const rosterSkeletonCache = new WeakMap<
  SkillRosterPlayer[],
  { locale: string; list: RosterSkillSkeleton[] }
>();
const rowKeySkillsCache = new WeakMap<RowVO, { locale: string; list: KeySkillSnapshot[] }>();

function getRosterSkeleton(roster: SkillRosterPlayer[], locale?: string): RosterSkillSkeleton[] {
  const langKey = locale ?? "";
  const cached = rosterSkeletonCache.get(roster);
  if (cached && cached.locale === langKey) return cached.list;

  const list: RosterSkillSkeleton[] = [];
  for (let pIdx = 0; pIdx < roster.length; pIdx++) {
    const player = roster[pIdx]!;
    const level = player.level || GLOBAL_SKILL_MAX_LEVEL;
    const ownerJobName = Util.jobToFullName(Util.jobEnumToJob(player.job), locale).simple2!;
    for (let sIdx = 0; sIdx < keigennSkills.length; sIdx++) {
      const skill = keigennSkills[sIdx]!;
      if (skill.minLevel > level || !skill.job.includes(player.job)) continue;
      const id = parseDynamicValue(skill.id, level);
      const recast = parseDynamicValue(skill.recast1000ms, level);
      list.push({
        id,
        groupId: compareSame(id),
        name: getActionChinese(id) || "Unknown",
        icon: idToSrc(id),
        recast1000ms: recast,
        recastMs: recast * 1000,
        ownerId: player.id,
        ownerName: player.name,
        ownerJob: player.job,
        ownerJobName,
        maxCharges: parseDynamicValue(skill.maxCharges || 1, level) || 1,
        scope: skill.scope,
        resourceCost: getJobResourceActionCost(id),
      });
    }
  }

  rosterSkeletonCache.set(roster, { locale: langKey, list });
  return list;
}

const SCH_JOB_ENUM = 28;
const SCH_INDOM_ID = 3583;
const SCH_EXCOG_ID = 7434;
const SCH_RECITATION_RECAST_MS = 90000;

export function resolveRowKeySkills(
  row: RowVO,
  skillHistory?: EncounterSkillHistory,
  locale?: string,
): KeySkillSnapshot[] {
  const langKey = locale ?? "";
  const cached = rowKeySkillsCache.get(row);
  if (cached && cached.locale === langKey) return cached.list;

  if (row.skillCtx && skillHistory) {
    const [rosterIdx, cdEventLen, resSnapIdx] = row.skillCtx;
    const roster = skillHistory.rosters[rosterIdx];
    if (!roster || roster.length === 0) {
      rowKeySkillsCache.set(row, { locale: langKey, list: [] });
      return [];
    }

    const skeleton = getRosterSkeleton(roster, locale);
    const cdMap = new Map<string, Map<number, number[]>>();
    const events = skillHistory.cooldownEvents;
    const limit = Math.min(cdEventLen, events.length);
    for (let i = 0; i < limit; i++) {
      const ev = events[i]!;
      const op = ev[3];
      if (op === 2) {
        cdMap.clear();
      } else if (op === 0) {
        let bySkill = cdMap.get(ev[0]);
        if (!bySkill) {
          bySkill = new Map();
          cdMap.set(ev[0], bySkill);
        }
        let hist = bySkill.get(ev[1]);
        if (!hist) {
          hist = [];
          bySkill.set(ev[1], hist);
        }
        hist.push(ev[2]);
      } else if (op === 1) {
        const hist = cdMap.get(ev[0])?.get(ev[1]);
        if (hist && hist.length > 0) {
          hist[hist.length - 1] = hist[hist.length - 1]! - ev[2];
        }
      }
    }

    const resSnap = resSnapIdx >= 0 ? skillHistory.resourceSnapshots[resSnapIdx] : undefined;
    const targetId = row.targetId;
    const timestamp = row.timestamp;
    const snapshots: KeySkillSnapshot[] = [];

    for (let i = 0; i < skeleton.length; i++) {
      const item = skeleton[i]!;
      if (item.scope === "self" && item.ownerId !== targetId) continue;
      const scope: Scope =
        item.scope === "single" ? (item.ownerId === targetId ? "self" : "other") : item.scope;
      const history = cdMap.get(item.ownerId)?.get(item.groupId);
      const { charges: chargesReady, recastLeft: recastLeftMs } = history
        ? calculateCharges(history, timestamp, item.maxCharges, item.recastMs)
        : { charges: item.maxCharges, recastLeft: 0 };
      const recastLeft = recastLeftMs > 0 ? Math.ceil(recastLeftMs / 1000) : 0;

      let jobResource: number | undefined;
      let isResourceReady = true;
      if (item.resourceCost !== undefined) {
        jobResource = resSnap?.resources?.[item.ownerJob]?.[item.ownerId];
        if (
          item.ownerJob === SCH_JOB_ENUM &&
          (item.id === SCH_INDOM_ID || item.id === SCH_EXCOG_ID) &&
          resSnap?.schRecitation?.[item.ownerId]
        ) {
          isResourceReady = true;
        } else {
          isResourceReady = (jobResource ?? 0) >= item.resourceCost;
        }
      }

      let extraText = "";
      if (
        item.ownerJob === SCH_JOB_ENUM &&
        (item.id === SCH_INDOM_ID || item.id === SCH_EXCOG_ID)
      ) {
        const lastRec = resSnap?.schLastRecitationUsed?.[item.ownerId] ?? 0;
        if (lastRec > 0) {
          const recFreeAt = lastRec + SCH_RECITATION_RECAST_MS;
          if (timestamp < recFreeAt) {
            extraText = String(Math.ceil((recFreeAt - timestamp) / 1000));
          }
        }
      }

      snapshots.push({
        id: item.id,
        name: item.name,
        icon: item.icon,
        recast1000ms: item.recast1000ms,
        recastLeft,
        ready: chargesReady > 0 && isResourceReady,
        ownerId: item.ownerId,
        ownerName: item.ownerName,
        ownerJob: item.ownerJob,
        ownerJobName: item.ownerJobName,
        chargesReady,
        maxCharges: item.maxCharges,
        scope,
        isSingle: item.scope === "single" ? true : undefined,
        jobResource,
        resourceCost: item.resourceCost,
        extraText,
      });
    }

    rowKeySkillsCache.set(row, { locale: langKey, list: snapshots });
    return snapshots;
  }

  // 兼容旧版持久化数据：仅在悬停查看时惰性修复失效 blob 图标
  const legacy = row.preCalculated?.sortedSkills ?? row.keySkills ?? [];
  for (let i = 0; i < legacy.length; i++) {
    const s = legacy[i]!;
    if (s.icon.startsWith("blob:") && !isActiveBlobUrl(s.icon)) {
      s.icon = idToSrc(s.id);
    } else {
      s.icon = rerouteImgSrc(s.icon);
    }
  }
  rowKeySkillsCache.set(row, { locale: langKey, list: legacy });
  return legacy;
}

export const invincibleEffect = [
  Number(409).toString(16).toUpperCase(), // 死斗
  Number(810).toString(16).toUpperCase(), // 行尸走肉
  Number(811).toString(16).toUpperCase(), // 死而不僵
  Number(1836).toString(16).toUpperCase(), // 超火流星
];

export function isLethal(row: RowVO): boolean {
  // 2%血量以下才算，因为有时候伤害判定的瞬间如果有奶（自动回血？）导致没死，会误报为致死攻击。
  return (
    row.currentHp - row.amount < -row.maxHp * 0.02 &&
    !row.keigenns.some((k) => invincibleEffect.includes(k.effectId))
  );
}

export function getJobIconUrl(jobIcon: string, type: number): string {
  if (!jobIcon) return "";
  const jobName = jobIcon.replaceAll(/([A-Z])/g, " $1").trim();
  return `https://souma.diemoe.net/resources/img/cj${type}/${jobName}.png`;
}

const cachedJobIconMap = new Map<string, string>();

export function getCachedJobIconUrl(jobIcon: string, iconType: number): string {
  if (!jobIcon) return "";
  const cacheKey = `${jobIcon}|${iconType}`;
  const cached = cachedJobIconMap.get(cacheKey);
  if (cached !== undefined) return cached;
  const resolved = rerouteImgSrc(getJobIconUrl(jobIcon, iconType));
  cachedJobIconMap.set(cacheKey, resolved);
  return resolved;
}

const SCOPE_ORDER: Record<Scope, number> = { party: 0, other: 1, self: 2 };

export function getEffectiveJobOrder(customJobOrder?: number[]): number[] {
  if (!customJobOrder || customJobOrder.length === 0) return DEFAULT_JOB_SORT_ORDER;
  const seen = new Set<number>();
  const result: number[] = [];
  for (const job of customJobOrder) {
    if (!seen.has(job)) {
      seen.add(job);
      result.push(job);
    }
  }
  for (const job of DEFAULT_JOB_SORT_ORDER) {
    if (!seen.has(job)) {
      seen.add(job);
      result.push(job);
    }
  }
  return result;
}

export function sortKeySkills(
  skills: KeySkillSnapshot[],
  customJobOrder?: number[],
  customJobSkillOrder?: Record<number, number[]>,
): KeySkillSnapshot[] {
  let jobIndexMap: Map<number, number>;
  if (!customJobOrder || customJobOrder.length === 0) {
    jobIndexMap = DEFAULT_JOB_SORT_INDEX;
  } else {
    const effectiveJobOrder = getEffectiveJobOrder(customJobOrder);
    jobIndexMap = new Map<number, number>();
    effectiveJobOrder.forEach((job, idx) => jobIndexMap.set(job, idx));
  }

  const skillRankCache = new Map<number, Map<number, number>>();
  const getSkillRank = (jobEnum: number, skillId: number): number => {
    const normalizedJob = Util.baseJobEnumConverted(jobEnum);
    let rankMap = skillRankCache.get(normalizedJob);
    if (!rankMap) {
      rankMap = new Map<number, number>();
      const list = customJobSkillOrder?.[normalizedJob] ?? customJobSkillOrder?.[jobEnum];
      if (list) {
        list.forEach((id, idx) => rankMap!.set(id, idx));
      }
      skillRankCache.set(normalizedJob, rankMap);
    }
    return rankMap.get(skillId) ?? Number.MAX_SAFE_INTEGER;
  };

  return [...skills].sort((a, b) => {
    if (a.scope !== b.scope) return SCOPE_ORDER[a.scope] - SCOPE_ORDER[b.scope];
    if (a.ownerJob !== b.ownerJob) {
      const idxA =
        jobIndexMap.get(Util.baseJobEnumConverted(a.ownerJob)) ??
        jobIndexMap.get(a.ownerJob) ??
        Number.MAX_SAFE_INTEGER;
      const idxB =
        jobIndexMap.get(Util.baseJobEnumConverted(b.ownerJob)) ??
        jobIndexMap.get(b.ownerJob) ??
        Number.MAX_SAFE_INTEGER;
      if (idxA !== idxB) return idxA - idxB;
    }
    const rankA = getSkillRank(a.ownerJob, a.id);
    const rankB = getSkillRank(b.ownerJob, b.id);
    if (rankA !== rankB) return rankA - rankB;
    if (a.recast1000ms !== b.recast1000ms) return b.recast1000ms - a.recast1000ms;
    return a.id - b.id;
  });
}
