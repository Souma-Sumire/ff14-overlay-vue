import type { DynamicValue } from "@/types/dynamicValue";
import type { FFIcon } from "@/types/fflogs";
import type { DamageEffect, DamageType } from "@/utils/flags";

export type Scope = "self" | "party" | "other";
export type SkillScope = Scope | "single";

export interface KeigennSkill {
  id: number;
  recast1000ms: DynamicValue;
  job: number[];
  minLevel: number;
  maxCharges?: DynamicValue;
  scope: SkillScope;
  duration?: DynamicValue;
}

export interface SkillRosterPlayer {
  id: string;
  job: number;
  name: string;
  level: number;
}

// 0: 施放技能 (val = timestamp); 1: 缩减最近施放冷却 (val = reduceMs); 2: 重置全部冷却
export type SkillCooldownEvent =
  | [ownerId: string, groupId: number, timestamp: number, op: 0]
  | [ownerId: string, groupId: number, reduceMs: number, op: 1]
  | [ownerId: "", groupId: 0, timestamp: 0, op: 2];

export interface SkillResourceSnapshot {
  resources?: Record<number, Record<string, number>>;
  schRecitation?: Record<string, boolean>;
  schLastRecitationUsed?: Record<string, number>;
}

export interface EncounterSkillHistory {
  rosters: SkillRosterPlayer[][];
  cooldownEvents: SkillCooldownEvent[];
  resourceSnapshots: SkillResourceSnapshot[];
}

export interface RowPreCalculated {
  reductionColor: string;
  amountDisplay: string;
  damageTypeClass: string;
  jobIconSrc: string;
  keigenns: {
    src: string;
    usefulClass: string;
    title: string;
    duration: string;
    isPov: boolean;
    effect: string;
  }[];
  originalDamageDisplay: string;
  hpPercent: number;
}

export interface RowVO {
  key: string;
  time: string;
  timestamp: number;
  id?: string;
  actionCN: string;
  action: string;
  source: string;
  target: string;
  targetId: string;
  targetIndex?: number;
  targetCount?: number;
  job: string;
  jobIcon: FFIcon;
  jobEnum: number;
  hasDuplicate: boolean;
  amount: number;
  keigenns: Status[];
  currentHp: number;
  settledHp?: number;
  syncedHp?: number;
  maxHp: number;
  effect: DamageEffect | "death";
  type: DamageType | "death";
  shield: string;
  povId: string;
  reduction: number;
  isPvP: boolean;
  skillCtx?: [rosterIdx: number, cdEventLen: number, resSnapIdx: number];
}

export interface KeySkillSnapshot {
  id: number;
  name: string;
  icon: string;
  recast1000ms: number;
  recastLeft: number;
  ready: boolean;
  ownerId: string;
  ownerName: string;
  ownerJob: number;
  ownerJobName: string;
  chargesReady?: number;
  maxCharges?: number;
  scope: Scope;
  isSingle?: boolean;
  jobResource?: number;
  resourceCost?: number;
  extraText?: string;
}

export interface AmountDetailData {
  source: string;
  targetName: string;
  targetIndex?: number;
  targetCount?: number;
  currentHp: number;
  hpPercent: number;
  shield: string;
  reduction: number;
  type: string;
  damageTypeClass: string;
  originalDamageDisplay: string;
}

export interface DeathRecapSummary {
  time: string;
  target: string;
  maxHpText: string;
  overkillText: string;
}

export interface DeathRecapStatusHint {
  src: string;
  name: string;
  source: string;
  duration: string;
}

export interface DeathRecapRow {
  key: string;
  timeStr: string;
  hpStr: string;
  hpPercent: number;
  shieldBar: number;
  amountStr: string;
  amountClass: string;
  actionCN: string;
  isKillBlow: boolean;
  iconSrc: string;
  keigenns: {
    src: string;
    usefulClass: string;
    title: string;
    duration: string;
    isPov: boolean;
    effect: string;
  }[];
  rawKeigenns?: Status[];
}

export interface Status {
  type: KeigennType;
  name: string;
  count: number;
  effect: string;
  effectId: string;
  source: string;
  sourceId: string;
  target: string;
  targetId: string;
  expirationTimestamp: number;
  performance: PerformanceType;
  fullIcon: string;
  isPov: boolean;
  remainingDuration?: string;
  canStack?: boolean;
}

export interface EncounterActor {
  id: string;
  name: string;
  jobEnum: number;
  hasDuplicate: boolean;
}

export interface ColumnarEncounterData {
  formatVersion: 2;
  count: number;
  combatStartMs: number;
  povId: string;
  strings: string[];
  actors: EncounterActor[];
  // 每行定长列
  timestamps: Float64Array;
  amounts: Int32Array;
  currentHps: Int32Array;
  maxHps: Int32Array;
  settledHps: Int32Array;
  syncedHps: Int32Array;
  reductions: Float32Array;
  actorIdxs: Uint16Array;
  actionStrIdxs: Uint32Array | Uint16Array;
  actionCNStrIdxs: Uint32Array | Uint16Array;
  sourceStrIdxs: Uint32Array | Uint16Array;
  idStrIdxs: Uint32Array | Uint16Array;
  // bits 0..3: effectCode, 4..7: typeCode, 8..15: shield(0..255), 16..21: rowFlags, 22..26: targetIndex, 27..31: targetCount
  metaPacked: Uint32Array;
  keigennOffsets: Uint32Array;
  keigennCounts: Uint8Array;
  skillRosterIdxs: Int16Array;
  skillCdLens: Int32Array;
  skillResIdxs: Int32Array;
  // 展平状态缓冲区：每条状态 5 个 int32 [effectIdNum, effectNameStrIdx, sourceStrIdx, flagsAndCount, remainCentisec]
  keigennBuf: Int32Array;
  keigennLen: number;
  // 预建视图索引（默认隐藏治疗 / 仅死亡 O(1) 直达）
  nonHealIndices: Int32Array;
  nonHealCount: number;
  deathIndices: Int32Array;
  deathCount: number;
  dotCount?: number;
  // 预采集的去重筛选选项索引（O(唯一项数) 生成表头下拉）
  nonHealActionStrIdxs: number[];
  nonHealActionCNStrIdxs: number[];
  allActionStrIdxs: number[];
  allActionCNStrIdxs: number[];
  nonHealActorIdxs: number[];
  allActorIdxs: number[];
}

export interface TailDeathRecord {
  actorId: string;
  actorName: string;
  source: string;
  terrain: boolean;
  timestamp: number;
}

export interface Encounter {
  key: string;
  zoneId?: number;
  duration: string;
  timestamp: number;
  formatVersion?: 2;
  rowCount?: number;
  columnar?: ColumnarEncounterData;
  skillHistory?: EncounterSkillHistory;
  wipeTime?: number;
  tailDeaths?: TailDeathRecord[];
  partyMemberIds?: string[];
}

export type KeigennType = "multiplier" | "absorbed";

export interface PerformanceType {
  physics: number;
  magic: number;
  darkness: number;
  unknown?: number;
}

export interface Keigenn {
  id: number;
  fullIcon: string;
  type: KeigennType;
  performance: PerformanceType;
  isFriendly: boolean;
  name: string;
  canStack?: boolean;
}

export interface CombatDataEvent {
  type: string;
  Encounter: OverlayEncounter;
  Combatant: OverlayCombatant;
  isActive: string | boolean;
}

export interface OverlayCombatant {
  [key: string]: OverlayCombatantDetail;
}

export interface OverlayCombatantDetail {
  n: string;
  t: string;
  name: string;
  duration: string;
  DURATION: string;
  damage: string;
  "damage-m": string;
  "damage-b": string;
  "damage-*": string;
  "DAMAGE-k": string;
  "DAMAGE-m": string;
  "DAMAGE-b": string;
  "DAMAGE-*": string;
  "damage%": string;
  dps: string;
  "dps-*": string;
  DPS: string;
  "DPS-k": string;
  "DPS-m": string;
  "DPS-*": string;
  encdps: string;
  "encdps-*": string;
  ENCDPS: string;
  "ENCDPS-k": string;
  "ENCDPS-m": string;
  "ENCDPS-*": string;
  hits: string;
  crithits: string;
  "crithit%": string;
  crittypes: string;
  misses: string;
  hitfailed: string;
  swings: string;
  tohit: string;
  TOHIT: string;
  maxhit: string;
  MAXHIT: string;
  "maxhit-*": string;
  "MAXHIT-*": string;
  healed: string;
  "healed%": string;
  enchps: string;
  "enchps-*": string;
  ENCHPS: string;
  "ENCHPS-k": string;
  "ENCHPS-m": string;
  "ENCHPS-*": string;
  critheals: string;
  "critheal%": string;
  heals: string;
  cures: string;
  maxheal: string;
  MAXHEAL: string;
  maxhealward: string;
  MAXHEALWARD: string;
  "maxheal-*": string;
  "MAXHEAL-*": string;
  "maxhealward-*": string;
  "MAXHEALWARD-*": string;
  damagetaken: string;
  "damagetaken-*": string;
  healstaken: string;
  "healstaken-*": string;
  powerdrain: string;
  "powerdrain-*": string;
  powerheal: string;
  "powerheal-*": string;
  kills: string;
  deaths: string;
  threatstr: string;
  threatdelta: string;
  Last10DPS: string;
  Last30DPS: string;
  Last60DPS: string;
  Job: string;
  ParryPct: string;
  BlockPct: string;
  IncToHit: string;
  OverHealPct: string;
  DirectHitPct: string;
  DirectHitCount: string;
  CritDirectHitCount: string;
  CritDirectHitPct: string;
  overHeal: string;
  damageShield: string;
  absorbHeal: string;
}

export interface OverlayEncounter {
  n: string;
  t: string;
  title: string;
  duration: string;
  DURATION: string;
  damage: string;
  "damage-m": string;
  "damage-*": string;
  "DAMAGE-k": string;
  "DAMAGE-m": string;
  "DAMAGE-b": string;
  "DAMAGE-*": string;
  dps: string;
  "dps-*": string;
  DPS: string;
  "DPS-k": string;
  "DPS-m": string;
  "DPS-*": string;
  encdps: string;
  "encdps-*": string;
  ENCDPS: string;
  "ENCDPS-k": string;
  "ENCDPS-m": string;
  "ENCDPS-*": string;
  hits: string;
  crithits: string;
  "crithit%": string;
  misses: string;
  hitfailed: string;
  swings: string;
  tohit: string;
  TOHIT: string;
  maxhit: string;
  MAXHIT: string;
  "maxhit-*": string;
  "MAXHIT-*": string;
  healed: string;
  enchps: string;
  "enchps-*": string;
  ENCHPS: string;
  "ENCHPS-k": string;
  "ENCHPS-m": string;
  "ENCHPS-*": string;
  heals: string;
  critheals: string;
  "critheal%": string;
  cures: string;
  maxheal: string;
  MAXHEAL: string;
  maxhealward: string;
  MAXHEALWARD: string;
  "maxheal-*": string;
  "MAXHEAL-*": string;
  "maxhealward-*": string;
  "MAXHEALWARD-*": string;
  damagetaken: string;
  "damagetaken-*": string;
  healstaken: string;
  "healstaken-*": string;
  powerdrain: string;
  "powerdrain-*": string;
  powerheal: string;
  "powerheal-*": string;
  kills: string;
  deaths: string;
  CurrentZoneName: string;
  Last10DPS: string;
  Last30DPS: string;
  Last60DPS: string;
}
