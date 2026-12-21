import type { ColumnarEncounterData } from "@/types/keigennRecord2";
import type { DamageEffect, DamageType } from "@/utils/flags";
import {
  FLAG_EFFECT_BLOCKED,
  FLAG_EFFECT_DAMAGE_DONE,
  FLAG_EFFECT_DODGE,
  FLAG_EFFECT_HEAL,
  FLAG_EFFECT_INSTANT_DEATH,
  FLAG_EFFECT_PARRIED,
  FLAG_TYPE_DARKNESS,
  FLAG_TYPE_DOT,
  FLAG_TYPE_HEAL,
  FLAG_TYPE_MAGIC,
  FLAG_TYPE_PHYSICS,
} from "@/utils/flags";

export const EFFECT_CODE_TO_VALUE: readonly (DamageEffect | "death")[] = [
  "damage done",
  "dodge",
  "blocked damage",
  "parried damage",
  "instant death",
  "heal",
  "death",
];

export const TYPE_CODE_TO_VALUE: readonly (DamageType | "death")[] = [
  "physics",
  "magic",
  "darkness",
  "dot",
  "heal",
  "death",
];

export const EFFECT_DAMAGE_DONE = FLAG_EFFECT_DAMAGE_DONE;
export const EFFECT_DODGE = FLAG_EFFECT_DODGE;
export const EFFECT_BLOCKED = FLAG_EFFECT_BLOCKED;
export const EFFECT_PARRIED = FLAG_EFFECT_PARRIED;
export const EFFECT_INSTANT_DEATH = FLAG_EFFECT_INSTANT_DEATH;
export const EFFECT_HEAL = FLAG_EFFECT_HEAL;
export const EFFECT_DEATH = 6;

export const TYPE_PHYSICS = FLAG_TYPE_PHYSICS;
export const TYPE_MAGIC = FLAG_TYPE_MAGIC;
export const TYPE_DARKNESS = FLAG_TYPE_DARKNESS;
export const TYPE_DOT = FLAG_TYPE_DOT;
export const TYPE_HEAL = FLAG_TYPE_HEAL;
export const TYPE_DEATH = 5;

export const ROW_FLAG_PVP = 1;
export const ROW_FLAG_AA = 2;
export const ROW_FLAG_DOT = 4;
export const ROW_FLAG_HEAL = 8;
export const ROW_FLAG_DEATH = 16;

export const STATUS_FLAG_POV = 1 << 8;
export const STATUS_FLAG_FRIENDLY = 1 << 9;
export const STATUS_FLAG_UNIVERSAL = 1 << 10;
export const STATUS_FLAG_PVP_STACKED = 1 << 11;

export const KEIGENN_STRIDE = 5;

export function isAutoAttackName(name: string): boolean {
  return (
    name === "攻击" || name === "攻擊" || name === "攻撃" || name === "Attack" || name === "attack"
  );
}

export function packRowMeta(
  effectCode: number,
  typeCode: number,
  shield: number,
  rowFlags: number,
  targetIndex: number,
  targetCount: number,
): number {
  const clampedShield = shield < 0 ? 0 : shield > 255 ? 255 : shield | 0;
  const clampedIdx = targetIndex < 0 ? 0 : targetIndex > 31 ? 31 : targetIndex | 0;
  const clampedCnt = targetCount < 0 ? 0 : targetCount > 31 ? 31 : targetCount | 0;
  return (
    ((effectCode & 0xf) |
      ((typeCode & 0xf) << 4) |
      (clampedShield << 8) |
      ((rowFlags & 0x3f) << 16) |
      (clampedIdx << 22) |
      (clampedCnt << 27)) >>>
    0
  );
}

export function unpackEffectCode(meta: number): number {
  return meta & 0xf;
}

export function unpackTypeCode(meta: number): number {
  return (meta >>> 4) & 0xf;
}

export function unpackShield(meta: number): number {
  return (meta >>> 8) & 0xff;
}

export function unpackRowFlags(meta: number): number {
  return (meta >>> 16) & 0x3f;
}

export function unpackTargetIndex(meta: number): number {
  return (meta >>> 22) & 0x1f;
}

export function unpackTargetCount(meta: number): number {
  return (meta >>> 27) & 0x1f;
}

function growFloat64(arr: Float64Array, nextCap: number): Float64Array {
  const next = new Float64Array(nextCap);
  next.set(arr);
  return next;
}

function growInt32(arr: Int32Array, nextCap: number): Int32Array {
  const next = new Int32Array(nextCap);
  next.set(arr);
  return next;
}

function growUint32(arr: Uint32Array | Uint16Array, nextCap: number): Uint32Array {
  const next = new Uint32Array(nextCap);
  next.set(arr);
  return next;
}

function growFloat32(arr: Float32Array, nextCap: number): Float32Array {
  const next = new Float32Array(nextCap);
  next.set(arr);
  return next;
}

function growUint16(arr: Uint16Array, nextCap: number): Uint16Array {
  const next = new Uint16Array(nextCap);
  next.set(arr);
  return next;
}

function growUint8(arr: Uint8Array, nextCap: number): Uint8Array {
  const next = new Uint8Array(nextCap);
  next.set(arr);
  return next;
}

export class ColumnarTableBuilder {
  public data: ColumnarEncounterData;
  private cap: number;
  private keigennCap: number;
  private nonHealCap: number;
  private deathCap: number;
  private stringMap = new Map<string, number>([["", 0]]);
  private actorKeyMap = new Map<string, number>();
  private seenNonHealAction = new Set<number>();
  private seenNonHealActionCN = new Set<number>();
  private seenAllAction = new Set<number>();
  private seenAllActionCN = new Set<number>();
  private seenNonHealActor = new Set<number>();
  private seenAllActor = new Set<number>();

  constructor(combatStartMs = 0, povId = "", initialCap = 256) {
    this.cap = initialCap;
    this.keigennCap = initialCap * 2;
    this.nonHealCap = Math.max(64, initialCap >> 1);
    this.deathCap = 16;

    const settledHps = new Int32Array(this.cap);
    settledHps.fill(-1);
    const syncedHps = new Int32Array(this.cap);
    syncedHps.fill(-1);
    const skillRosterIdxs = new Int16Array(this.cap);
    skillRosterIdxs.fill(-1);

    this.data = {
      formatVersion: 2,
      count: 0,
      combatStartMs,
      povId,
      strings: [""],
      actors: [],
      timestamps: new Float64Array(this.cap),
      amounts: new Int32Array(this.cap),
      currentHps: new Int32Array(this.cap),
      maxHps: new Int32Array(this.cap),
      settledHps,
      syncedHps,
      reductions: new Float32Array(this.cap),
      actorIdxs: new Uint16Array(this.cap),
      actionStrIdxs: new Uint32Array(this.cap),
      actionCNStrIdxs: new Uint32Array(this.cap),
      sourceStrIdxs: new Uint32Array(this.cap),
      idStrIdxs: new Uint32Array(this.cap),
      metaPacked: new Uint32Array(this.cap),
      keigennOffsets: new Uint32Array(this.cap),
      keigennCounts: new Uint8Array(this.cap),
      skillRosterIdxs,
      skillCdLens: new Int32Array(this.cap),
      skillResIdxs: new Int32Array(this.cap),
      keigennBuf: new Int32Array(this.keigennCap * KEIGENN_STRIDE),
      keigennLen: 0,
      nonHealIndices: new Int32Array(this.nonHealCap),
      nonHealCount: 0,
      deathIndices: new Int32Array(this.deathCap),
      deathCount: 0,
      dotCount: 0,
      nonHealActionStrIdxs: [],
      nonHealActionCNStrIdxs: [],
      allActionStrIdxs: [],
      allActionCNStrIdxs: [],
      nonHealActorIdxs: [],
      allActorIdxs: [],
    };
  }

  public internString(value: string): number {
    if (!value) return 0;
    let idx = this.stringMap.get(value);
    if (idx === undefined) {
      idx = this.data.strings.length;
      this.data.strings.push(value);
      this.stringMap.set(value, idx);
    }
    return idx;
  }

  public internActor(id: string, name: string, jobEnum: number, hasDuplicate: boolean): number {
    const key = `${id}|${jobEnum}|${hasDuplicate ? 1 : 0}|${name}`;
    let idx = this.actorKeyMap.get(key);
    if (idx === undefined) {
      idx = this.data.actors.length;
      this.data.actors.push({ id, name, jobEnum, hasDuplicate });
      this.actorKeyMap.set(key, idx);
    }
    return idx;
  }

  private ensureRowCapacity() {
    if (this.data.count < this.cap) return;
    const nextCap = this.cap * 2;
    const d = this.data;
    d.timestamps = growFloat64(d.timestamps, nextCap);
    d.amounts = growInt32(d.amounts, nextCap);
    d.currentHps = growInt32(d.currentHps, nextCap);
    d.maxHps = growInt32(d.maxHps, nextCap);
    const nextSettled = new Int32Array(nextCap);
    nextSettled.fill(-1);
    nextSettled.set(d.settledHps);
    d.settledHps = nextSettled;
    const nextSynced = new Int32Array(nextCap);
    nextSynced.fill(-1);
    nextSynced.set(d.syncedHps);
    d.syncedHps = nextSynced;
    d.reductions = growFloat32(d.reductions, nextCap);
    d.actorIdxs = growUint16(d.actorIdxs, nextCap);
    d.actionStrIdxs = growUint32(d.actionStrIdxs, nextCap);
    d.actionCNStrIdxs = growUint32(d.actionCNStrIdxs, nextCap);
    d.sourceStrIdxs = growUint32(d.sourceStrIdxs, nextCap);
    d.idStrIdxs = growUint32(d.idStrIdxs, nextCap);
    d.metaPacked = growUint32(d.metaPacked, nextCap);
    d.keigennOffsets = growUint32(d.keigennOffsets, nextCap);
    d.keigennCounts = growUint8(d.keigennCounts, nextCap);
    const nextRoster = new Int16Array(nextCap);
    nextRoster.fill(-1);
    nextRoster.set(d.skillRosterIdxs);
    d.skillRosterIdxs = nextRoster;
    d.skillCdLens = growInt32(d.skillCdLens, nextCap);
    d.skillResIdxs = growInt32(d.skillResIdxs, nextCap);
    this.cap = nextCap;
  }

  public ensureKeigennCapacity(extraCount: number) {
    const needed = this.data.keigennLen + extraCount;
    if (needed <= this.keigennCap) return;
    let nextCap = this.keigennCap * 2;
    while (nextCap < needed) nextCap *= 2;
    this.data.keigennBuf = growInt32(this.data.keigennBuf, nextCap * KEIGENN_STRIDE);
    this.keigennCap = nextCap;
  }

  public pushStatus(
    effectIdNum: number,
    effectNameStrIdx: number,
    sourceStrIdx: number,
    flagsAndCount: number,
    remainCentisec: number,
  ) {
    this.ensureKeigennCapacity(1);
    const base = this.data.keigennLen * KEIGENN_STRIDE;
    const buf = this.data.keigennBuf;
    buf[base] = effectIdNum;
    buf[base + 1] = effectNameStrIdx;
    buf[base + 2] = sourceStrIdx;
    buf[base + 3] = flagsAndCount;
    buf[base + 4] = remainCentisec;
    this.data.keigennLen++;
  }

  public appendRow(
    timestamp: number,
    amount: number,
    currentHp: number,
    maxHp: number,
    syncedHp: number,
    reduction: number,
    actorIdx: number,
    actionStrIdx: number,
    actionCNStrIdx: number,
    sourceStrIdx: number,
    idStrIdx: number,
    metaPacked: number,
    keigennOffset: number,
    keigennCount: number,
    skillRosterIdx: number,
    skillCdLen: number,
    skillResIdx: number,
  ): number {
    this.ensureRowCapacity();
    const d = this.data;
    const idx = d.count++;
    d.timestamps[idx] = timestamp;
    d.amounts[idx] = amount;
    d.currentHps[idx] = currentHp;
    d.maxHps[idx] = maxHp;
    d.syncedHps[idx] = syncedHp;
    d.reductions[idx] = reduction;
    d.actorIdxs[idx] = actorIdx;
    d.actionStrIdxs[idx] = actionStrIdx;
    d.actionCNStrIdxs[idx] = actionCNStrIdx;
    d.sourceStrIdxs[idx] = sourceStrIdx;
    d.idStrIdxs[idx] = idStrIdx;
    d.metaPacked[idx] = metaPacked;
    d.keigennOffsets[idx] = keigennOffset;
    d.keigennCounts[idx] = keigennCount;
    d.skillRosterIdxs[idx] = skillRosterIdx;
    d.skillCdLens[idx] = skillCdLen;
    d.skillResIdxs[idx] = skillResIdx;

    const flags = unpackRowFlags(metaPacked);
    const isHeal = (flags & ROW_FLAG_HEAL) !== 0;
    const isDeath = (flags & ROW_FLAG_DEATH) !== 0;
    if ((flags & ROW_FLAG_DOT) !== 0) {
      d.dotCount = (d.dotCount ?? 0) + 1;
    }

    if (!this.seenAllAction.has(actionStrIdx)) {
      this.seenAllAction.add(actionStrIdx);
      d.allActionStrIdxs.push(actionStrIdx);
    }
    if (!this.seenAllActionCN.has(actionCNStrIdx)) {
      this.seenAllActionCN.add(actionCNStrIdx);
      d.allActionCNStrIdxs.push(actionCNStrIdx);
    }
    if (!this.seenAllActor.has(actorIdx)) {
      this.seenAllActor.add(actorIdx);
      d.allActorIdxs.push(actorIdx);
    }

    if (!isHeal) {
      if (d.nonHealCount >= this.nonHealCap) {
        this.nonHealCap *= 2;
        d.nonHealIndices = growInt32(d.nonHealIndices, this.nonHealCap);
      }
      d.nonHealIndices[d.nonHealCount++] = idx;

      if (!this.seenNonHealAction.has(actionStrIdx)) {
        this.seenNonHealAction.add(actionStrIdx);
        d.nonHealActionStrIdxs.push(actionStrIdx);
      }
      if (!this.seenNonHealActionCN.has(actionCNStrIdx)) {
        this.seenNonHealActionCN.add(actionCNStrIdx);
        d.nonHealActionCNStrIdxs.push(actionCNStrIdx);
      }
      if (!this.seenNonHealActor.has(actorIdx)) {
        this.seenNonHealActor.add(actorIdx);
        d.nonHealActorIdxs.push(actorIdx);
      }
    }

    if (isDeath) {
      if (d.deathCount >= this.deathCap) {
        this.deathCap *= 2;
        d.deathIndices = growInt32(d.deathIndices, this.deathCap);
      }
      d.deathIndices[d.deathCount++] = idx;
    }

    return idx;
  }

  public setSettledHp(rowIdx: number, hp: number) {
    if (rowIdx >= 0 && rowIdx < this.data.count) {
      this.data.settledHps[rowIdx] = hp;
    }
  }

  /** 生成紧凑裁剪副本，消除预留尾部空槽，用于 IndexedDB 持久化或 Worker 零拷贝传输 */
  public toTrimmedData(): ColumnarEncounterData {
    const d = this.data;
    const n = d.count;
    const kLen = d.keigennLen;
    return {
      formatVersion: 2,
      count: n,
      combatStartMs: d.combatStartMs,
      povId: d.povId,
      strings: d.strings.slice(),
      actors: d.actors.slice(),
      timestamps: d.timestamps.slice(0, n),
      amounts: d.amounts.slice(0, n),
      currentHps: d.currentHps.slice(0, n),
      maxHps: d.maxHps.slice(0, n),
      settledHps: d.settledHps.slice(0, n),
      syncedHps: d.syncedHps.slice(0, n),
      reductions: d.reductions.slice(0, n),
      actorIdxs: d.actorIdxs.slice(0, n),
      actionStrIdxs: d.actionStrIdxs.slice(0, n),
      actionCNStrIdxs: d.actionCNStrIdxs.slice(0, n),
      sourceStrIdxs: d.sourceStrIdxs.slice(0, n),
      idStrIdxs: d.idStrIdxs.slice(0, n),
      metaPacked: d.metaPacked.slice(0, n),
      keigennOffsets: d.keigennOffsets.slice(0, n),
      keigennCounts: d.keigennCounts.slice(0, n),
      skillRosterIdxs: d.skillRosterIdxs.slice(0, n),
      skillCdLens: d.skillCdLens.slice(0, n),
      skillResIdxs: d.skillResIdxs.slice(0, n),
      keigennBuf: d.keigennBuf.slice(0, kLen * KEIGENN_STRIDE),
      keigennLen: kLen,
      nonHealIndices: d.nonHealIndices.slice(0, d.nonHealCount),
      nonHealCount: d.nonHealCount,
      deathIndices: d.deathIndices.slice(0, d.deathCount),
      deathCount: d.deathCount,
      dotCount: d.dotCount,
      nonHealActionStrIdxs: d.nonHealActionStrIdxs.slice(),
      nonHealActionCNStrIdxs: d.nonHealActionCNStrIdxs.slice(),
      allActionStrIdxs: d.allActionStrIdxs.slice(),
      allActionCNStrIdxs: d.allActionCNStrIdxs.slice(),
      nonHealActorIdxs: d.nonHealActorIdxs.slice(),
      allActorIdxs: d.allActorIdxs.slice(),
    };
  }
}

export function trimColumnarData(d: ColumnarEncounterData): ColumnarEncounterData {
  const n = d.count;
  const kLen = d.keigennLen;
  if (
    d.timestamps.length === n &&
    d.keigennBuf.length === kLen * KEIGENN_STRIDE &&
    d.nonHealIndices.length === d.nonHealCount &&
    d.deathIndices.length === d.deathCount
  ) {
    return d;
  }
  return {
    formatVersion: 2,
    count: n,
    combatStartMs: d.combatStartMs,
    povId: d.povId,
    strings: d.strings,
    actors: d.actors,
    timestamps: d.timestamps.slice(0, n),
    amounts: d.amounts.slice(0, n),
    currentHps: d.currentHps.slice(0, n),
    maxHps: d.maxHps.slice(0, n),
    settledHps: d.settledHps.slice(0, n),
    syncedHps: d.syncedHps.slice(0, n),
    reductions: d.reductions.slice(0, n),
    actorIdxs: d.actorIdxs.slice(0, n),
    actionStrIdxs: d.actionStrIdxs.slice(0, n),
    actionCNStrIdxs: d.actionCNStrIdxs.slice(0, n),
    sourceStrIdxs: d.sourceStrIdxs.slice(0, n),
    idStrIdxs: d.idStrIdxs.slice(0, n),
    metaPacked: d.metaPacked.slice(0, n),
    keigennOffsets: d.keigennOffsets.slice(0, n),
    keigennCounts: d.keigennCounts.slice(0, n),
    skillRosterIdxs: d.skillRosterIdxs.slice(0, n),
    skillCdLens: d.skillCdLens.slice(0, n),
    skillResIdxs: d.skillResIdxs.slice(0, n),
    keigennBuf: d.keigennBuf.slice(0, kLen * KEIGENN_STRIDE),
    keigennLen: kLen,
    nonHealIndices: d.nonHealIndices.slice(0, d.nonHealCount),
    nonHealCount: d.nonHealCount,
    deathIndices: d.deathIndices.slice(0, d.deathCount),
    deathCount: d.deathCount,
    dotCount: d.dotCount,
    nonHealActionStrIdxs: d.nonHealActionStrIdxs,
    nonHealActionCNStrIdxs: d.nonHealActionCNStrIdxs,
    allActionStrIdxs: d.allActionStrIdxs,
    allActionCNStrIdxs: d.allActionCNStrIdxs,
    nonHealActorIdxs: d.nonHealActorIdxs,
    allActorIdxs: d.allActorIdxs,
  };
}

export function collectColumnarTransferables(d: ColumnarEncounterData): ArrayBuffer[] {
  return [
    d.timestamps.buffer as ArrayBuffer,
    d.amounts.buffer as ArrayBuffer,
    d.currentHps.buffer as ArrayBuffer,
    d.maxHps.buffer as ArrayBuffer,
    d.settledHps.buffer as ArrayBuffer,
    d.syncedHps.buffer as ArrayBuffer,
    d.reductions.buffer as ArrayBuffer,
    d.actorIdxs.buffer as ArrayBuffer,
    d.actionStrIdxs.buffer as ArrayBuffer,
    d.actionCNStrIdxs.buffer as ArrayBuffer,
    d.sourceStrIdxs.buffer as ArrayBuffer,
    d.idStrIdxs.buffer as ArrayBuffer,
    d.metaPacked.buffer as ArrayBuffer,
    d.keigennOffsets.buffer as ArrayBuffer,
    d.keigennCounts.buffer as ArrayBuffer,
    d.skillRosterIdxs.buffer as ArrayBuffer,
    d.skillCdLens.buffer as ArrayBuffer,
    d.skillResIdxs.buffer as ArrayBuffer,
    d.keigennBuf.buffer as ArrayBuffer,
    d.nonHealIndices.buffer as ArrayBuffer,
    d.deathIndices.buffer as ArrayBuffer,
  ];
}

/** 直接在列式时间轴中反向扫描死亡前 20 秒内同目标的伤治索引 */
export function collectDeathRecapRowIndices(
  data: ColumnarEncounterData,
  deathRowIdx: number,
  windowMs = 20000,
): number[] {
  if (deathRowIdx < 0 || deathRowIdx >= data.count) return [];
  const targetActorIdx = data.actorIdxs[deathRowIdx]!;
  const targetId = data.actors[targetActorIdx]?.id ?? "";
  const deathTime = data.timestamps[deathRowIdx]!;
  const startTime = deathTime - windowMs;
  const result: number[] = [];

  // 时间戳单调递增，向上/向下小范围扫描即可覆盖同毫秒或紧邻记录
  for (let i = deathRowIdx; i >= 0; i--) {
    const ts = data.timestamps[i]!;
    if (ts < startTime) break;
    if (ts > deathTime) continue;
    if ((unpackRowFlags(data.metaPacked[i]!) & ROW_FLAG_DEATH) !== 0) continue;
    const aIdx = data.actorIdxs[i]!;
    if (aIdx === targetActorIdx || data.actors[aIdx]?.id === targetId) {
      result.push(i);
    }
  }
  for (let i = deathRowIdx + 1; i < data.count; i++) {
    const ts = data.timestamps[i]!;
    if (ts > deathTime) break;
    if (ts < startTime) continue;
    if ((unpackRowFlags(data.metaPacked[i]!) & ROW_FLAG_DEATH) !== 0) continue;
    const aIdx = data.actorIdxs[i]!;
    if (aIdx === targetActorIdx || data.actors[aIdx]?.id === targetId) {
      result.push(i);
    }
  }
  return result;
}

/** 直接在列式时间轴中查找死亡前最后一条同目标记录 */
export function findLastRowIndexBeforeDeath(
  data: ColumnarEncounterData,
  deathRowIdx: number,
): number {
  if (deathRowIdx < 0 || deathRowIdx >= data.count) return -1;
  const targetActorIdx = data.actorIdxs[deathRowIdx]!;
  const targetId = data.actors[targetActorIdx]?.id ?? "";
  const deathTime = data.timestamps[deathRowIdx]!;
  for (let i = deathRowIdx - 1; i >= 0; i--) {
    if ((unpackRowFlags(data.metaPacked[i]!) & ROW_FLAG_DEATH) !== 0) continue;
    const aIdx = data.actorIdxs[i]!;
    if (
      (aIdx === targetActorIdx || data.actors[aIdx]?.id === targetId) &&
      data.timestamps[i]! < deathTime
    ) {
      return i;
    }
  }
  return -1;
}

// 死斗 / 行尸走肉 / 死而不僵 / 超火流星：无结算血量回填时避免误判为致死伤害
export const INVINCIBLE_STATUS_IDS = new Set([409, 810, 811, 1836]);
const LETHAL_LOOKBACK_MS = 4000;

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

/** 在列式时间轴中查找死亡行对应的致死伤害行索引（地形杀或找不到时返回 -1） */
export function findLethalRowIndexForDeath(
  data: ColumnarEncounterData,
  deathRowIdx: number,
): number {
  if (deathRowIdx < 0 || deathRowIdx >= data.count) return -1;
  const actionCN = data.strings[data.actionCNStrIdxs[deathRowIdx]!] ?? "";
  if (actionCN === "地形杀") return -1;

  const actorId = data.actors[data.actorIdxs[deathRowIdx]!]?.id ?? "";
  const deathTs = data.timestamps[deathRowIdx]!;
  const deathSource = data.strings[data.sourceStrIdxs[deathRowIdx]!] ?? "";
  const fromTs = deathTs - LETHAL_LOOKBACK_MS;

  let confirmedCrossSource = -1;
  let inferredSameSource = -1;
  let inferredCrossSource = -1;

  for (let r = deathRowIdx - 1; r >= 0; r--) {
    const ts = data.timestamps[r]!;
    if (ts < fromTs) break;
    if (ts > deathTs) continue;
    if ((data.actors[data.actorIdxs[r]!]?.id ?? "") !== actorId) continue;

    const meta = data.metaPacked[r]!;
    const flags = unpackRowFlags(meta);
    if (flags & (ROW_FLAG_HEAL | ROW_FLAG_DEATH)) continue;
    const effect = unpackEffectCode(meta);
    if (effect === EFFECT_HEAL || effect === EFFECT_DEATH || effect === EFFECT_DODGE) continue;

    const settledHp = data.settledHps[r]!;
    const isZeroSettled = settledHp === 0;
    const isInstantDeath = effect === EFFECT_INSTANT_DEATH;
    const hitSource = data.strings[data.sourceStrIdxs[r]!] ?? "";
    const sourceMatch = !deathSource || !hitSource || deathSource === hitSource;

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
