import type {
  Encounter,
  EncounterSkillHistory,
  PerformanceType,
  SkillResourceSnapshot,
  SkillRosterPlayer,
} from "@/types/keigennRecord2";
import type { CLang, Lang } from "@/types/lang";
import type { Player } from "@/types/partyPlayer";
import actionChineseRaw from "@/resources/generated/actionChinese.json";
import { keigenns } from "@/resources/keigenn";
import { statusData } from "@/resources/logic/status";
import { ZoneInfo } from "@/resources/zoneInfo";
import { compareSame, getCompareSameSourceIds } from "@/utils/compareSaveAction";
import { formatTimeMs } from "@/utils/time";
import type { WipeTailEvidence } from "./wipeEvidence";
import { WIPE_THRESHOLDS } from "./wipeEvidence";
import ContentType from "../../cactbot/resources/content_type";
import {
  ColumnarTableBuilder,
  EFFECT_BLOCKED,
  EFFECT_DAMAGE_DONE,
  EFFECT_DEATH,
  EFFECT_DODGE,
  EFFECT_HEAL,
  EFFECT_INSTANT_DEATH,
  EFFECT_PARRIED,
  isAutoAttackName,
  packRowMeta,
  ROW_FLAG_AA,
  ROW_FLAG_DEATH,
  ROW_FLAG_DOT,
  ROW_FLAG_HEAL,
  ROW_FLAG_PVP,
  TERRAIN_DEATH_ACTION_CN,
  STATUS_FLAG_FRIENDLY,
  STATUS_FLAG_POV,
  STATUS_FLAG_PVP_STACKED,
  STATUS_FLAG_UNIVERSAL,
  TYPE_DARKNESS,
  TYPE_DEATH,
  TYPE_DOT,
  TYPE_HEAL,
  TYPE_MAGIC,
  TYPE_PHYSICS,
} from "./keigennColumnar";

export interface TrackedSkillMeta {
  id: number;
  minLevel: number;
}

export interface EngineOptions {
  parseAA: boolean;
  parseDoT: boolean;
  actionCN: boolean;
  lang: Lang;
}

export interface EnginePlayerSP extends Player {
  timestamp: number;
}

export interface EngineEntityInfo {
  job: number;
  timestamp: number;
  name: string;
  level: number;
}

export interface EnginePersistentState {
  povId: string;
  partyLogList: string[];
  entitiesMap: Record<string, EngineEntityInfo>;
  partyEventParty: EnginePlayerSP[];
  rsvData: Record<number, string>;
  zoneName: string;
}

interface KeigennStaticEntry {
  id: number;
  type: "multiplier" | "absorbed";
  isFriendly: boolean;
  canStack: boolean;
  perfPhysics: number;
  perfMagic: number;
  perfDarkness: number;
}

interface ActiveStatusEntry {
  effectIdNum: number;
  effectNameStr: string;
  sourceStr: string;
  sourceIdNum: number;
  count: number;
  expirationTimestamp: number;
  isFriendly: boolean;
  isUniversal: boolean;
  isPvpStacked: boolean;
  isAbsorbed: boolean;
  canStack: boolean;
  perfPhysics: number;
  perfMagic: number;
  perfDarkness: number;
}

export interface ActiveEncounterState {
  key: string;
  zoneName: string;
  duration: string;
  timestamp: number;
  builder: ColumnarTableBuilder;
  skillHistory: EncounterSkillHistory;
  abilityCache: Map<
    number,
    { actionIdx: number; actionCNIdx: number; idStrIdx: number; isAA: boolean; filterAA: boolean }
  >;
  sourceStrCache: Map<number, number>;
  effectStrCache: Map<number, number>;
  actorIdxCache: Map<number, number>;
}

/** 21/22 伤害行等待 37 结算血量回填 */
interface PendingSeqRow {
  enc: ActiveEncounterState;
  rowIdx: number;
}

const PENDING_SEQ_ROWS_MAX = 256;

const rawActionChinese = actionChineseRaw as unknown as Record<string, string>;

/** 33 ActorControl 中与团灭摘要相关的指令 */
export const ACTOR_CONTROL_WIPE_FADE_IN = 0x4000000f;
export const ACTOR_CONTROL_WIPE_LEGACY = 0x40000010;
export const ACTOR_CONTROL_VICTORY = 0x40000003;
export const ACTOR_CONTROL_VICTORY_VARIANT = 0x40000002;

/** 尾部证据：最多保留的条目数与日志时间窗口 */
const WIPE_TAIL_MAX_ITEMS = 256;
const WIPE_RECENT_SEQ_ROWS = 512;

/**
 * 实时引擎发出的团灭相关事件。只有构造时传入 onWipe 的实例会发出，
 * 且 processText（导入路径）期间一律静默。
 */
export type WipeEngineEvent =
  | {
      /** candidate 只启动收集窗口，分析时仍须确认近期死亡。 */
      kind: "wipe" | "candidate";
      /** 33 指令（0x4000000F / 0x40000010） */
      command: number;
      /** 信号行的日志时间（ms） */
      logTime: number;
      /** 收到信号时绑定的场次，定时器触发时不要重新读取“当前场次” */
      encounter: ActiveEncounterState;
      encounterKey: string;
      zoneName: string;
      /** 信号前 maxLastDeathToWipeMs 内的可信队员死亡数 */
      recentDeaths: number;
      /** 战斗结束 / 信号后仍在收集的尾部证据（同一对象会继续被追加，直到窗口关闭） */
      tail: WipeTailEvidence;
    }
  | { kind: "tail-update"; encounterKey: string }
  | { kind: "victory"; command: number; logTime: number; encounterKey: string }
  | { kind: "cancel"; reason: "zone-change" | "reset" | "combat-start" };

interface WipeTailState {
  enc: ActiveEncounterState;
  tail: WipeTailEvidence;
  signalAt?: number;
  /** `${targetIdNum}:${seqNum}` → rowIdx，仅属于 enc 的未结算行 */
  seqIndex: Map<string, number>;
  /** 日志时间上限，超过后丢弃新证据 */
  deadline: number;
}

/** 尾部证据索引的键；只在团灭收集窗口内使用，热路径用 pendingSeqRows 的两层数值键 */
function seqRowKey(targetIdNum: number, seqNum: number): string {
  return `${targetIdNum}:${seqNum}`;
}

const keigennStaticMap = new Map<number, KeigennStaticEntry>();
const trackedEffectIdSet = new Set<number>();
const vulnFriendlyIdSet = new Set<number>();
const vulnEnemyIdSet = new Set<number>();

for (let i = 0; i < keigenns.length; i++) {
  const k = keigenns[i]!;
  const perf: PerformanceType = k.performance;
  keigennStaticMap.set(k.id, {
    id: k.id,
    type: k.type,
    isFriendly: k.isFriendly,
    canStack: Boolean(k.canStack),
    perfPhysics: perf.physics,
    perfMagic: perf.magic,
    perfDarkness: perf.darkness,
  });
  trackedEffectIdSet.add(k.id);
}

{
  const regFriendly =
    /(?:耐性|防御力)(?:大幅)?(?:降低|提升|低下|下降)|受伤(?:加重|减轻)|体力(?:增加|衰减|减少)|伤害屏障/;
  const regEnemy = /(?:精神|力量|灵巧|智力){1,2}(?:大幅)?降低/;
  for (const key in statusData) {
    const tuple = statusData[key as unknown as number];
    if (!tuple) continue;
    const name = tuple[0];
    const id = Number(key);
    if (regFriendly.test(name)) {
      vulnFriendlyIdSet.add(id);
      trackedEffectIdSet.add(id);
    }
    if (regEnemy.test(name)) {
      vulnEnemyIdSet.add(id);
      trackedEffectIdSet.add(id);
    }
  }
}

// 绘灵法师涂层/油性涂层与学者秘策状态 ID
const PCT_STATUS_COAT = 3686;
const PCT_STATUS_GRASSA = 3687;
const SCH_STATUS_RECITATION = 1896;
trackedEffectIdSet.add(PCT_STATUS_COAT);
trackedEffectIdSet.add(PCT_STATUS_GRASSA);
trackedEffectIdSet.add(SCH_STATUS_RECITATION);

// 职业量谱相关技能 ID
const PLD_ATTACK = 7;
const PLD_SHELLTRON = 3542;
const PLD_HOLY_SHELLTRON = 25746;
const PLD_INTERVENTION = 7382;
const PLD_COVER = 27;

const SGE_DRUOCHOLE = 24296;
const SGE_KERACHOLE = 24298;
const SGE_IXOCHOLE = 24299;
const SGE_TAUROCHOLE = 24303;
const SGE_RHIZOMATA = 24309;

const SCH_AETHERFLOW = 166;
const SCH_DISSIPATION = 3587;
const SCH_ENERGY_DRAIN = 167;
const SCH_INDOM = 3583;
const SCH_SOIL = 188;
const SCH_EXCOG = 7434;
const SCH_RECITATION = 16542;

const WHM_SOLACE = 16531;
const WHM_RAPTURE = 16534;

const PCT_TEMPERA_COAT = 34685;

// 纯偏移解析工具（零字符串切片、零正则）
const fStart = new Int32Array(64);
const fEnd = new Int32Array(64);

function scanLineFields(
  text: string,
  lineStart: number,
  lineEnd: number,
  maxField: number,
): number {
  let pos = lineStart;
  let count = 0;
  while (count <= maxField) {
    const next = text.indexOf("|", pos);
    if (next === -1 || next >= lineEnd) {
      fStart[count] = pos;
      fEnd[count] = lineEnd;
      return count + 1;
    }
    fStart[count] = pos;
    fEnd[count] = next;
    count++;
    pos = next + 1;
  }
  return count;
}

function scanLineFieldsFrom(
  text: string,
  prevCount: number,
  lineEnd: number,
  maxField: number,
): number {
  if (prevCount <= 0) return 0;
  const lastEnd = fEnd[prevCount - 1]!;
  if (lastEnd >= lineEnd) return prevCount;
  let pos = lastEnd + 1;
  let count = prevCount;
  while (count <= maxField) {
    const next = text.indexOf("|", pos);
    if (next === -1 || next >= lineEnd) {
      fStart[count] = pos;
      fEnd[count] = lineEnd;
      return count + 1;
    }
    fStart[count] = pos;
    fEnd[count] = next;
    count++;
    pos = next + 1;
  }
  return count;
}

export function parseHexRange(text: string, s: number, e: number): number {
  if (s >= e) return -1;
  let val = 0;
  for (let i = s; i < e; i++) {
    const c = text.charCodeAt(i);
    let d: number;
    if (c >= 48 && c <= 57) d = c - 48;
    else if (c >= 65 && c <= 70) d = c - 55;
    else if (c >= 97 && c <= 102) d = c - 87;
    else return -1;
    val = val * 16 + d;
  }
  return val;
}

export function parseDecRange(text: string, s: number, e: number): number {
  if (s >= e) return -1;
  let val = 0;
  for (let i = s; i < e; i++) {
    const c = text.charCodeAt(i) - 48;
    if (c < 0 || c > 9) return -1;
    val = val * 10 + c;
  }
  return val;
}

function parseFloatMsRange(text: string, s: number, e: number): number {
  if (s >= e) return 0;
  let intPart = 0;
  let fracPart = 0;
  let fracDiv = 1;
  let inFrac = false;
  for (let i = s; i < e; i++) {
    const c = text.charCodeAt(i);
    if (c === 46) {
      inFrac = true;
      continue;
    }
    const d = c - 48;
    if (d < 0 || d > 9) return Number.parseFloat(text.slice(s, e)) * 1000 || 0;
    if (!inFrac) {
      intPart = intPart * 10 + d;
    } else if (fracDiv < 1000) {
      fracPart = fracPart * 10 + d;
      fracDiv *= 10;
    }
  }
  return intPart * 1000 + (fracPart * 1000) / fracDiv;
}

export function unscrambleDamageRange(text: string, s: number, e: number): number {
  const len = e - s;
  if (len <= 4) return 0;
  const highEnd = e - 4;
  let damage = parseHexRange(text, s, highEnd);
  if (damage < 0) return 0;
  if (text.charCodeAt(highEnd) === 52) {
    // third byte == 0x40
    const rightDamage = parseHexRange(text, e - 2, e);
    if (rightDamage >= 0) {
      damage = damage - rightDamage + (rightDamage << 16);
    }
  }
  return damage;
}

export function decodeFlagsPacked(flag: number): number {
  let effectCode: number;
  const lowByte = flag & 0xff;
  const lowNib = flag & 0xf;
  if (lowByte === 0x33) {
    effectCode = EFFECT_INSTANT_DEATH;
  } else if (lowNib === 1) {
    effectCode = EFFECT_DODGE;
  } else if (lowNib === 3) {
    effectCode = EFFECT_DAMAGE_DONE;
  } else if (lowNib === 4) {
    effectCode = EFFECT_HEAL;
  } else if (lowNib === 5) {
    effectCode = EFFECT_BLOCKED;
  } else if (lowNib === 6) {
    effectCode = EFFECT_PARRIED;
  } else {
    effectCode = EFFECT_DAMAGE_DONE;
  }

  if (effectCode === EFFECT_HEAL) {
    return (TYPE_HEAL << 4) | EFFECT_HEAL;
  }

  const nib4 = (flag >>> 16) & 0xf;
  let typeCode = TYPE_PHYSICS;
  if (
    (flag >= 0x10000 && nib4 >= 1 && nib4 <= 4 && (lowNib === 3 || lowNib === 5)) ||
    lowNib === 1 ||
    lowNib === 6
  ) {
    typeCode = TYPE_PHYSICS;
  } else if (flag === 0xe || (flag >= 0x50000 && nib4 === 5)) {
    typeCode = TYPE_MAGIC;
  } else if (
    flag === 0x3 ||
    (flag >= 0x103 && flag <= 0x903 && lowByte === 0x03 && ((flag >>> 8) & 0xf) <= 9) ||
    (flag >= 0x60000 && nib4 === 6)
  ) {
    typeCode = TYPE_DARKNESS;
  }
  return (typeCode << 4) | effectCode;
}

export function decodeFlagsInt(flag: number): { effectCode: number; typeCode: number } {
  const packed = decodeFlagsPacked(flag);
  return { effectCode: packed & 0xf, typeCode: (packed >>> 4) & 0xf };
}

function matchHandledTypeCode(text: string, pos: number, lineEnd: number): number {
  const rem = lineEnd - pos;
  if (rem < 3) return -1;
  const c0 = text.charCodeAt(pos);
  const c1 = text.charCodeAt(pos + 1);
  const c2 = text.charCodeAt(pos + 2);
  if (c2 === 124) {
    if (c0 === 50) {
      // 21, 22, 24, 25, 26
      if (c1 === 49) return 21;
      if (c1 === 50) return 22;
      if (c1 === 52) return 24;
      if (c1 === 53) return 25;
      if (c1 === 54) return 26;
      return -1;
    }
    if (c0 === 51) {
      // 30, 33, 37, 38, 39
      if (c1 === 48) return 30;
      if (c1 === 51) return 33;
      if (c1 === 55) return 37;
      if (c1 === 56) return 38;
      if (c1 === 57) return 39;
      return -1;
    }
    if (c0 === 48) {
      // 01, 02, 03, 04
      if (c1 === 49) return 1;
      if (c1 === 50) return 2;
      if (c1 === 51) return 3;
      if (c1 === 52) return 4;
      return -1;
    }
    if (c0 === 49 && c1 === 49) return 11;
    return -1;
  }
  if (rem >= 4 && c0 === 50 && c1 === 54 && text.charCodeAt(pos + 3) === 124) {
    if (c2 === 48) return 260;
    if (c2 === 50) return 262;
  }
  return -1;
}

function langToCactbotLang(lang: Lang): CLang {
  if (lang === "en") return "en";
  if (lang === "ja") return "ja";
  return "cn";
}

function isAutoAttackRange(text: string, s: number, e: number): boolean {
  const len = e - s;
  if (len === 2) {
    const c0 = text.charCodeAt(s);
    const c1 = text.charCodeAt(s + 1);
    return (c0 === 0x653b && c1 === 0x51fb) || (c0 === 0x653b && c1 === 0x6483);
  }
  if (len === 6) {
    const c0 = text.charCodeAt(s);
    return (
      (c0 === 65 || c0 === 97) &&
      text.charCodeAt(s + 1) === 116 &&
      text.charCodeAt(s + 2) === 116 &&
      text.charCodeAt(s + 3) === 97 &&
      text.charCodeAt(s + 4) === 99 &&
      text.charCodeAt(s + 5) === 107
    );
  }
  return false;
}

function matchesParseAAFilter(action: string): boolean {
  return /^攻击|攻撃|[Aa]ttack$/.test(action);
}

const rsvKeyPattern = /^_rsv_(\d+)_/;

export class KeigennLogEngine {
  private options: EngineOptions;
  private trackedSkillMinLevel = new Map<number, number>();

  // 时间戳分钟基准缓存（按字符码比对，零 slice）
  private tsLen = 0;
  private tsDotPos = -1;
  private tsTzStart = 0;
  private tsMinBaseMs = 0;
  private tsSample = "";

  // 持久化运行时状态
  private povId = "";
  private povIdNum = -1;
  private partyLogList: string[] = [];
  private entitiesMap: Record<string, EngineEntityInfo> = {};
  private entitiesByIdNum = new Map<number, EngineEntityInfo>();
  private partyEventParty: EnginePlayerSP[] = [];
  private partyEventByIdNum = new Map<number, EnginePlayerSP>();
  private rsvData: Record<number, string> = {};
  private zoneName = "";
  private isPvP = false;
  private combatTimeStamp = 0;

  // 队伍与职业缓存
  private partyIdNumSet = new Set<number>();
  private partyIdStrByNum = new Map<number, string>();
  private jobDupCache = new Map<number, { jobEnum: number; hasDuplicate: boolean; name: string }>();
  private currentRosterIdx = -1;

  // 战斗态数据（全数值键，零字符串分配）
  private shieldByIdNum = new Map<number, number>();
  private latestHpByIdNum = new Map<number, number>();
  // 序号 → 目标 ID → 待结算行。不能合成 targetIdNum * 2^32 + seqNum 单键：
  // 玩家 ID ≥ 0x10000000，乘积约 2^60，超出 2^53 后相邻序号会落到同一个键上
  private pendingSeqRows = new Map<number, Map<number, PendingSeqRow>>();
  private pendingSeqCount = 0;
  private statusFriendly = new Map<number, Map<number, ActiveStatusEntry>>();
  private statusEnemy = new Map<string, Map<number, ActiveStatusEntry>>();

  // 跨场次冷却携带缓存（每技能最多留最近 3 次）
  private carryCooldowns = new Map<number, Map<number, number[]>>();

  // 内联 6 职业量谱追踪器（纯整数键）
  private trackedPld = new Set<number>();
  private trackedDrk = new Set<number>();
  private trackedWhm = new Set<number>();
  private trackedSch = new Set<number>();
  private trackedSge = new Set<number>();
  private trackedPct = new Set<number>();

  private pldGauge = new Map<number, number>();
  private drkMp = new Map<number, number>();
  private sgeStacks = new Map<number, number>();
  private sgeLastGen = new Map<number, number>();
  private schStacks = new Map<number, number>();
  private schRecitation = new Map<number, boolean>();
  private schLastRecUsed = new Map<number, number>();
  private whmLilies = new Map<number, number>();
  private whmInCombat = new Map<number, boolean>();
  private whmLastGen = new Map<number, number>();
  private pctShields = new Map<number, { type: 0 | 1; expiresAt: number }>();
  private pctPending = new Map<number, number>();
  private resVersion = 0;
  private lastCapturedResVersion = -1;

  // 场次列表（索引 0 为最新场次）
  private encounters: ActiveEncounterState[] = [];
  private onEncounterCreated?: (enc: ActiveEncounterState) => void;
  private onEncounterFinished?: (enc: ActiveEncounterState) => void;
  private onRowAppended?: (enc: ActiveEncounterState) => void;
  private onRowUpdated?: (enc: ActiveEncounterState) => void;
  private onWipe?: (ev: WipeEngineEvent) => void;

  // 团灭摘要：动态开关、导入期间静默、刚结束场次、尾部证据与本小队成员快照
  private wipeTrackingEnabled = true;
  private wipeSilent = 0;
  private livePull = false;
  private wipePartyIdNumSet = new Set<number>();
  private wipePartyIdStrSet = new Set<string>();
  private lastEnded: { enc: ActiveEncounterState; zoneName: string; endedAt: number } | null = null;
  private wipeTail: WipeTailState | null = null;
  private recentRowSeqEnc: ActiveEncounterState | null = null;
  private recentRowSeq = new Map<number, string>();
  private partyPositiveHpAt = new Map<number, number>();

  constructor(
    trackedSkills: TrackedSkillMeta[],
    options: EngineOptions,
    callbacks?: {
      onEncounterCreated?: (enc: ActiveEncounterState) => void;
      onEncounterFinished?: (enc: ActiveEncounterState) => void;
      onRowAppended?: (enc: ActiveEncounterState) => void;
      onRowUpdated?: (enc: ActiveEncounterState) => void;
      /** 仅实时引擎传入；导入 Worker / 本地导入引擎不应传入 */
      onWipe?: (ev: WipeEngineEvent) => void;
    },
  ) {
    this.options = { ...options };
    this.onEncounterCreated = callbacks?.onEncounterCreated;
    this.onEncounterFinished = callbacks?.onEncounterFinished;
    this.onRowAppended = callbacks?.onRowAppended;
    this.onRowUpdated = callbacks?.onRowUpdated;
    this.onWipe = callbacks?.onWipe;

    const trackedDecIds = new Set<number>();
    for (let i = 0; i < trackedSkills.length; i++) {
      const s = trackedSkills[i]!;
      trackedDecIds.add(s.id);
      this.trackedSkillMinLevel.set(s.id, s.minLevel);
      const g = compareSame(s.id);
      if (g !== s.id) {
        trackedDecIds.add(g);
        const existing = this.trackedSkillMinLevel.get(g);
        if (existing === undefined || s.minLevel < existing) {
          this.trackedSkillMinLevel.set(g, s.minLevel);
        }
      }
    }
    for (const srcId of getCompareSameSourceIds()) {
      const group = compareSame(srcId);
      if (trackedDecIds.has(group)) {
        const minLv = this.trackedSkillMinLevel.get(group) ?? 1;
        this.trackedSkillMinLevel.set(srcId, minLv);
      }
    }

    this.encounters.push(this.createEmptyActiveEncounter("init", -1));
  }

  public updateOptions(partial: Partial<EngineOptions>) {
    Object.assign(this.options, partial);
  }

  public resetAll() {
    this.combatTimeStamp = 0;
    this.povId = "";
    this.povIdNum = -1;
    this.partyLogList = [];
    this.entitiesMap = {};
    this.entitiesByIdNum.clear();
    this.partyEventParty = [];
    this.partyEventByIdNum.clear();
    this.rsvData = {};
    this.zoneName = "";
    this.isPvP = false;
    this.shieldByIdNum.clear();
    this.latestHpByIdNum.clear();
    this.clearPendingSeqRows();
    this.statusFriendly.clear();
    this.statusEnemy.clear();
    this.carryCooldowns.clear();
    this.clearResourceTrackers();
    this.invalidateJobCache();
    this.encounters = [this.createEmptyActiveEncounter("init", -1)];
    this.closeWipeTail();
    this.emitWipe({ kind: "cancel", reason: "reset" });
  }

  public importPersistentState(state: Partial<EnginePersistentState>) {
    if (state.povId) {
      this.povId = state.povId;
      this.povIdNum = parseHexRange(state.povId, 0, state.povId.length);
    }
    if (state.partyLogList) this.partyLogList = state.partyLogList;
    if (state.entitiesMap) {
      this.entitiesMap = state.entitiesMap;
      this.entitiesByIdNum.clear();
      for (const id in this.entitiesMap) {
        const num = parseHexRange(id, 0, id.length);
        if (num >= 0) this.entitiesByIdNum.set(num, this.entitiesMap[id]!);
      }
    }
    if (state.partyEventParty) {
      this.partyEventParty = state.partyEventParty;
      this.partyEventByIdNum.clear();
      for (let i = 0; i < this.partyEventParty.length; i++) {
        const p = this.partyEventParty[i]!;
        const num = parseHexRange(p.id, 0, p.id.length);
        if (num >= 0) this.partyEventByIdNum.set(num, p);
      }
    }
    if (state.rsvData) this.rsvData = state.rsvData;
    if (state.zoneName) this.zoneName = state.zoneName;
    this.invalidateJobCache();
  }

  public exportPersistentState(): EnginePersistentState {
    return {
      povId: this.povId,
      partyLogList: this.partyLogList,
      entitiesMap: this.entitiesMap,
      partyEventParty: this.partyEventParty,
      rsvData: this.rsvData,
      zoneName: this.zoneName,
    };
  }

  public setPartyFromOverlay(party: Player[]) {
    const now = Date.now();
    this.partyEventParty = party.map((v) => ({ ...v, timestamp: now }));
    this.partyEventByIdNum.clear();
    for (let i = 0; i < this.partyEventParty.length; i++) {
      const p = this.partyEventParty[i]!;
      const num = parseHexRange(p.id, 0, p.id.length);
      if (num >= 0) this.partyEventByIdNum.set(num, p);
    }
    this.invalidateJobCache();
  }

  public setPrimaryPlayerFromOverlay(charId: number | string) {
    const hex = Number(charId).toString(16).toUpperCase();
    this.povId = hex;
    this.povIdNum = parseHexRange(hex, 0, hex.length);
    this.invalidateJobCache();
  }

  public syncCombatDataFromOverlay(zone: string | undefined, durationStr: string) {
    if (this.combatTimeStamp > 0) return null;
    this.beginWipeTracking();
    if (zone) this.zoneName = zone;

    const parts = durationStr.split(":").map(Number);
    let durationMs = 0;
    if (parts.length === 3) {
      durationMs = (parts[0]! * 3600 + parts[1]! * 60 + parts[2]!) * 1000;
    } else if (parts.length === 2) {
      durationMs = (parts[0]! * 60 + parts[1]!) * 1000;
    }

    const startTime = Date.now() - durationMs;
    const key = String(startTime);
    const cur = this.encounters[0]!;
    let created = false;
    if (cur.builder.data.count !== 0) {
      const next = this.createEmptyActiveEncounter(key, startTime);
      this.encounters.unshift(next);
      created = true;
    } else {
      cur.skillHistory = this.createSkillHistorySeed();
      this.currentRosterIdx = -1;
      this.lastCapturedResVersion = -1;
    }

    const active = this.encounters[0]!;
    active.zoneName = this.zoneName;
    active.timestamp = startTime;
    active.key = key;
    active.builder.data.combatStartMs = startTime;
    active.builder.data.povId = this.povId;
    this.combatTimeStamp = startTime;
    if (created) this.onEncounterCreated?.(active);
    return active;
  }

  public appendTestRow(): ActiveEncounterState {
    let active = this.encounters[0];
    if (!active || active.key === "init") {
      const now = Date.now();
      active = this.createEmptyActiveEncounter("test", now);
      active.builder.data.combatStartMs = this.combatTimeStamp || now;
      active.builder.data.povId = "test-id";
      this.encounters.unshift(active);
      this.onEncounterCreated?.(active);
    }
    const b = active.builder;
    const actorIdx = b.internActor("test-id", "测试角色", 19, false);
    const actionIdx = b.internString("test");
    const actionCNIdx = b.internString("测试技能");
    const sourceIdx = b.internString("环境伤害");
    const idIdx = b.internString("unknown");
    const meta = packRowMeta(
      EFFECT_DAMAGE_DONE,
      TYPE_PHYSICS,
      10,
      this.isPvP ? ROW_FLAG_PVP : 0,
      0,
      0,
    );
    b.appendRow(
      Date.now(),
      12345,
      50000,
      100000,
      -1,
      0.1,
      actorIdx,
      actionIdx,
      actionCNIdx,
      sourceIdx,
      idIdx,
      meta,
      0,
      0,
      -1,
      0,
      -1,
    );
    this.onRowAppended?.(active);
    return active;
  }

  public getActiveEncounter(): ActiveEncounterState {
    return this.encounters[0]!;
  }

  public getActiveEncountersAsEncounters(trim = false): Encounter[] {
    const out: Encounter[] = [];
    for (let i = 0; i < this.encounters.length; i++) {
      const e = this.encounters[i]!;
      out.push({
        key: e.key,
        zoneName: e.zoneName,
        duration: e.duration,
        timestamp: e.timestamp,
        formatVersion: 2,
        rowCount: e.builder.data.count,
        columnar: trim ? e.builder.toTrimmedData() : e.builder.data,
        skillHistory: e.skillHistory,
      });
    }
    return out;
  }

  public processLine(line: string) {
    const len = line.length;
    if (len < 3) return;
    const end = line.charCodeAt(len - 1) === 13 ? len - 1 : len;
    const typeCode = matchHandledTypeCode(line, 0, end);
    if (typeCode !== -1) {
      this.processLineRange(line, 0, end, typeCode);
    }
  }

  public processText(text: string) {
    const len = text.length;
    let pos = 0;
    // 导入 / 批量回放路径：不得触发团灭摘要或 TTS
    if (this.wipeTail) this.emitWipe({ kind: "cancel", reason: "reset" });
    this.closeWipeTail();
    this.wipeSilent++;
    try {
      while (pos < len) {
        let end = text.indexOf("\n", pos);
        if (end === -1) end = len;
        const lineEnd = end > pos && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
        const typeCode = matchHandledTypeCode(text, pos, lineEnd);
        if (typeCode !== -1) {
          this.processLineRange(text, pos, lineEnd, typeCode);
        }
        pos = end + 1;
      }
    } finally {
      this.wipeSilent--;
    }
  }

  // #region 团灭摘要：信号绑定与尾部证据

  /** 动态开关团灭追踪：关闭时释放尾部缓存，避免实时解析热路径承担额外开销 */
  public setWipeTrackingEnabled(enabled: boolean) {
    if (this.wipeTrackingEnabled === enabled) return;
    this.wipeTrackingEnabled = enabled;
    if (!enabled) this.closeWipeTail();
  }

  private emitWipe(ev: WipeEngineEvent) {
    if (!this.onWipe || !this.wipeTrackingEnabled || this.wipeSilent > 0) return;
    this.onWipe(ev);
  }

  private closeWipeTail() {
    this.wipeTail = null;
    this.lastEnded = null;
    this.recentRowSeqEnc = null;
    this.recentRowSeq.clear();
    this.partyPositiveHpAt.clear();
    this.livePull = false;
  }

  private beginWipeTracking() {
    const cancel = !!(this.wipeTail || this.lastEnded);
    this.closeWipeTail();
    this.livePull = !!this.onWipe && this.wipeTrackingEnabled && this.wipeSilent === 0;
    if (cancel) this.emitWipe({ kind: "cancel", reason: "combat-start" });
  }

  /** 信号或战斗结束时，为刚结束 / 正在结束的场次开启有界的尾部证据窗口 */
  private openWipeTail(enc: ActiveEncounterState, logTime: number): WipeTailState {
    const deadline = logTime + WIPE_THRESHOLDS.tailEvidenceMs;
    const cur = this.wipeTail;
    if (cur && cur.enc === enc) {
      // 重置或脱战以后的回满血不能作为战斗中复活的证据。
      cur.tail.revivalCutoff = Math.min(cur.tail.revivalCutoff ?? logTime, logTime);
      this.adoptPendingSeqRows(cur);
      return cur;
    }
    const tail: WipeTailEvidence = {
      encounterKey: enc.key,
      revivalCutoff: logTime,
      deaths: [],
      settledHpByRow: new Map(),
      sequenceByRow: new Map(),
      positiveHp: [],
      partyMemberIds: this.wipePartyIdStrSet.size > 0 ? new Set(this.wipePartyIdStrSet) : undefined,
    };
    if (this.recentRowSeqEnc === enc) {
      for (const [rowIdx, seq] of this.recentRowSeq) tail.sequenceByRow.set(rowIdx, seq);
    }
    for (const [idNum, ts] of this.partyPositiveHpAt) {
      const actorId = this.partyIdStrByNum.get(idNum);
      if (actorId && (this.wipePartyIdNumSet.size === 0 || this.wipePartyIdNumSet.has(idNum))) {
        tail.positiveHp.push({ actorId, timestamp: ts });
      }
    }
    const state: WipeTailState = { enc, tail, seqIndex: new Map(), deadline };
    this.adoptPendingSeqRows(state);
    this.wipeTail = state;
    return state;
  }

  /** 把即将被清空的 pendingSeqRows 中属于该场次的条目转入尾部索引 */
  private adoptPendingSeqRows(state: WipeTailState) {
    for (const [seqNum, byTarget] of this.pendingSeqRows) {
      for (const [targetIdNum, entry] of byTarget) {
        if (entry.enc !== state.enc) continue;
        if (state.seqIndex.size >= WIPE_TAIL_MAX_ITEMS) return;
        state.seqIndex.set(seqRowKey(targetIdNum, seqNum), entry.rowIdx);
      }
    }
  }

  private wipeTailAccepts(logTime: number): WipeTailState | null {
    const t = this.wipeTail;
    if (!t) return null;
    if (!(logTime >= t.enc.timestamp) || logTime > t.deadline) return null;
    return t;
  }

  /** 统计场次中 [from, to] 内的可信队员死亡（表内死亡行 + 尾部死亡，排除 24 人联盟其他小队） */
  private countRecentPartyDeaths(enc: ActiveEncounterState, from: number, to: number): number {
    const data = enc.builder.data;
    const filterParty = this.wipePartyIdStrSet.size > 0;
    let n = 0;
    for (let i = data.deathCount - 1; i >= 0; i--) {
      const rowIdx = data.deathIndices[i]!;
      const ts = data.timestamps[rowIdx]!;
      if (ts >= from && ts <= to) {
        if (filterParty) {
          const actorIdx = data.actorIdxs[rowIdx]!;
          const actorId = data.actors[actorIdx]?.id;
          if (!actorId || !this.wipePartyIdStrSet.has(actorId)) continue;
        }
        n++;
      }
    }
    const t = this.wipeTail;
    if (t && t.enc === enc) {
      for (const d of t.tail.deaths) {
        if (d.timestamp >= from && d.timestamp <= to) {
          if (!filterParty || this.wipePartyIdStrSet.has(d.actorId)) n++;
        }
      }
    }
    return n;
  }

  /** 解析 33 信号应归属的场次：同区域正在进行的场次，或被 260 刚结束、尚未开下一把的场次 */
  private resolveWipeTarget(logTime: number): ActiveEncounterState | null {
    const cur = this.encounters[0];
    if (!this.livePull || this.isPvP || !cur || cur.key === "init" || logTime < cur.timestamp)
      return null;
    if (this.combatTimeStamp > 0) {
      return cur.zoneName === this.zoneName ? cur : null;
    }
    const le = this.lastEnded;
    if (
      le &&
      le.enc === cur &&
      le.zoneName === this.zoneName &&
      logTime - le.endedAt <= WIPE_THRESHOLDS.maxLastDeathToWipeMs &&
      le.endedAt - logTime <= WIPE_THRESHOLDS.tailEvidenceMs
    )
      return cur;
    return null;
  }

  // #endregion

  private createSkillHistorySeed(): EncounterSkillHistory {
    const cooldownEvents: EncounterSkillHistory["cooldownEvents"] = [];
    for (const [ownerNum, bySkill] of this.carryCooldowns) {
      const ownerId = this.partyIdStrByNum.get(ownerNum) ?? ownerNum.toString(16).toUpperCase();
      for (const [groupId, hist] of bySkill) {
        for (let i = 0; i < hist.length; i++) {
          cooldownEvents.push([ownerId, groupId, hist[i]!, 0]);
        }
      }
    }
    return {
      rosters: [],
      cooldownEvents,
      resourceSnapshots: [],
    };
  }

  private createEmptyActiveEncounter(key: string, timestamp: number): ActiveEncounterState {
    this.currentRosterIdx = -1;
    this.lastCapturedResVersion = -1;
    return {
      key,
      zoneName: "",
      duration: "00:00",
      timestamp,
      builder: new ColumnarTableBuilder(timestamp > 0 ? timestamp : 0, this.povId),
      skillHistory: this.createSkillHistorySeed(),
      abilityCache: new Map(),
      sourceStrCache: new Map(),
      effectStrCache: new Map(),
      actorIdxCache: new Map(),
    };
  }

  private parseTimestampRange(text: string, s: number, e: number): number {
    const len = e - s;
    if (len < 20) return Number.NaN;
    if (len === this.tsLen) {
      const sample = this.tsSample;
      // 从易变位（分、时、日、月、年、时区）逆序比对，99.5% 连续行零切片命中
      if (
        text.charCodeAt(s + 15) === sample.charCodeAt(15) &&
        text.charCodeAt(s + 14) === sample.charCodeAt(14) &&
        text.charCodeAt(s + 12) === sample.charCodeAt(12) &&
        text.charCodeAt(s + 11) === sample.charCodeAt(11) &&
        text.charCodeAt(s + 9) === sample.charCodeAt(9) &&
        text.charCodeAt(s + 8) === sample.charCodeAt(8) &&
        text.charCodeAt(s + 6) === sample.charCodeAt(6) &&
        text.charCodeAt(s + 5) === sample.charCodeAt(5) &&
        text.charCodeAt(s + 3) === sample.charCodeAt(3) &&
        text.charCodeAt(s + 2) === sample.charCodeAt(2) &&
        text.charCodeAt(s + this.tsTzStart) === sample.charCodeAt(this.tsTzStart) &&
        (this.tsTzStart + 2 >= len ||
          (text.charCodeAt(s + this.tsTzStart + 1) === sample.charCodeAt(this.tsTzStart + 1) &&
            text.charCodeAt(s + this.tsTzStart + 2) === sample.charCodeAt(this.tsTzStart + 2))) &&
        text.charCodeAt(e - 1) === sample.charCodeAt(len - 1)
      ) {
        const s1 = text.charCodeAt(s + 17) - 48;
        const s2 = text.charCodeAt(s + 18) - 48;
        if (s1 >= 0 && s1 <= 5 && s2 >= 0 && s2 <= 9) {
          if (this.tsDotPos === 19) {
            const fracLen = this.tsTzStart - 20;
            const d1 = fracLen >= 1 ? text.charCodeAt(s + 20) - 48 : 0;
            const d2 = fracLen >= 2 ? text.charCodeAt(s + 21) - 48 : 0;
            const d3 = fracLen >= 3 ? text.charCodeAt(s + 22) - 48 : 0;
            if (d1 >= 0 && d1 <= 9 && d2 >= 0 && d2 <= 9 && d3 >= 0 && d3 <= 9) {
              return this.tsMinBaseMs + (s1 * 10 + s2) * 1000 + d1 * 100 + d2 * 10 + d3;
            }
          } else {
            return this.tsMinBaseMs + (s1 * 10 + s2) * 1000;
          }
        }
      }
    }

    const str = text.slice(s, e);
    const parsed = Date.parse(str);
    if (Number.isNaN(parsed)) return Number.NaN;

    if (str.charCodeAt(10) === 84 && str.charCodeAt(16) === 58) {
      const s1 = str.charCodeAt(17) - 48;
      const s2 = str.charCodeAt(18) - 48;
      if (s1 >= 0 && s1 <= 5 && s2 >= 0 && s2 <= 9) {
        const dotPos = str.charCodeAt(19) === 46 ? 19 : -1;
        let tzIdx = dotPos === 19 ? 20 : 19;
        while (tzIdx < len) {
          const c = str.charCodeAt(tzIdx);
          if (c < 48 || c > 57) break;
          tzIdx++;
        }
        if (tzIdx < len) {
          let ms = 0;
          if (dotPos === 19) {
            const fracLen = tzIdx - 20;
            const d1 = fracLen >= 1 ? str.charCodeAt(20) - 48 : 0;
            const d2 = fracLen >= 2 ? str.charCodeAt(21) - 48 : 0;
            const d3 = fracLen >= 3 ? str.charCodeAt(22) - 48 : 0;
            ms = d1 * 100 + d2 * 10 + d3;
          }
          this.tsSample = str;
          this.tsLen = len;
          this.tsDotPos = dotPos;
          this.tsTzStart = tzIdx;
          this.tsMinBaseMs = parsed - ((s1 * 10 + s2) * 1000 + ms);
        }
      }
    }
    return parsed;
  }

  private clearResourceTrackers() {
    this.trackedPld.clear();
    this.trackedDrk.clear();
    this.trackedWhm.clear();
    this.trackedSch.clear();
    this.trackedSge.clear();
    this.trackedPct.clear();
    this.resetResourceStates();
  }

  private resetResourceStates() {
    this.pldGauge.clear();
    this.drkMp.clear();
    this.sgeStacks.clear();
    this.sgeLastGen.clear();
    this.schStacks.clear();
    this.schRecitation.clear();
    this.schLastRecUsed.clear();
    this.whmLilies.clear();
    this.whmInCombat.clear();
    this.whmLastGen.clear();
    this.pctShields.clear();
    this.pctPending.clear();
    this.resVersion++;
  }

  private invalidateJobCache() {
    this.jobDupCache.clear();
    this.currentRosterIdx = -1;
    const active = this.encounters[0];
    if (active) active.actorIdxCache.clear();

    this.partyIdNumSet.clear();
    this.partyIdStrByNum.clear();
    this.wipePartyIdNumSet.clear();
    this.wipePartyIdStrSet.clear();
    if (this.povIdNum >= 0) {
      this.partyIdNumSet.add(this.povIdNum);
      this.partyIdStrByNum.set(this.povIdNum, this.povId);
      this.wipePartyIdNumSet.add(this.povIdNum);
      this.wipePartyIdStrSet.add(this.povId);
    }
    for (let i = 0; i < this.partyLogList.length; i++) {
      const id = this.partyLogList[i]!;
      const num = parseHexRange(id, 0, id.length);
      if (num >= 0) {
        this.partyIdNumSet.add(num);
        this.partyIdStrByNum.set(num, id);
        this.wipePartyIdNumSet.add(num);
        this.wipePartyIdStrSet.add(id);
      }
    }
    for (let i = 0; i < this.partyEventParty.length; i++) {
      const p = this.partyEventParty[i]!;
      const num = parseHexRange(p.id, 0, p.id.length);
      if (num >= 0) {
        this.partyIdNumSet.add(num);
        this.partyIdStrByNum.set(num, p.id);
        if (p.inParty === false && num !== this.povIdNum) {
          this.wipePartyIdNumSet.delete(num);
          this.wipePartyIdStrSet.delete(p.id);
        } else {
          this.wipePartyIdNumSet.add(num);
          this.wipePartyIdStrSet.add(p.id);
        }
      }
    }

    // 同步 6 职业追踪器成员集合
    this.trackedPld.clear();
    this.trackedDrk.clear();
    this.trackedWhm.clear();
    this.trackedSch.clear();
    this.trackedSge.clear();
    this.trackedPct.clear();
    const registerJob = (job: number, idNum: number) => {
      if (job === 19) this.trackedPld.add(idNum);
      else if (job === 32) this.trackedDrk.add(idNum);
      else if (job === 24) this.trackedWhm.add(idNum);
      else if (job === 28) this.trackedSch.add(idNum);
      else if (job === 40) this.trackedSge.add(idNum);
      else if (job === 42) this.trackedPct.add(idNum);
    };
    for (const idNum of this.partyIdNumSet) {
      const ev = this.partyEventByIdNum.get(idNum);
      const ent = this.entitiesByIdNum.get(idNum);
      const useEnt = (ent?.timestamp ?? 0) > (ev?.timestamp ?? 0);
      const job = useEnt ? (ent?.job ?? ev?.job ?? 0) : (ev?.job ?? ent?.job ?? 0);
      if (job > 0) registerJob(job, idNum);
    }

    // 清理已离队或已切职业成员的残留量谱状态，避免切回或重连时读到脏值
    const prune = (map: Map<number, unknown>, active: Set<number>) => {
      for (const idNum of map.keys()) {
        if (!active.has(idNum)) map.delete(idNum);
      }
    };
    prune(this.pldGauge, this.trackedPld);
    prune(this.drkMp, this.trackedDrk);
    prune(this.whmLilies, this.trackedWhm);
    prune(this.whmInCombat, this.trackedWhm);
    prune(this.whmLastGen, this.trackedWhm);
    prune(this.schStacks, this.trackedSch);
    prune(this.schRecitation, this.trackedSch);
    prune(this.schLastRecUsed, this.trackedSch);
    prune(this.sgeStacks, this.trackedSge);
    prune(this.sgeLastGen, this.trackedSge);
    prune(this.pctShields, this.trackedPct);
    prune(this.pctPending, this.trackedPct);
    this.resVersion++;
  }

  private resolveActorMeta(idNum: number): {
    jobEnum: number;
    hasDuplicate: boolean;
    name: string;
  } {
    const cached = this.jobDupCache.get(idNum);
    if (cached) return cached;

    const fromJobMap = this.entitiesByIdNum.get(idNum);
    const fromPartyEvent = this.partyEventByIdNum.get(idNum);
    const useJobMap = (fromJobMap?.timestamp ?? 0) > (fromPartyEvent?.timestamp ?? 0);
    const jobEnum = useJobMap
      ? fromJobMap?.job || fromPartyEvent?.job || 0
      : fromPartyEvent?.job || fromJobMap?.job || 0;
    const name =
      (useJobMap
        ? fromJobMap?.name || fromPartyEvent?.name
        : fromPartyEvent?.name || fromJobMap?.name) ?? "";

    let hasDuplicate = false;
    if (jobEnum > 0) {
      for (const otherIdNum of this.partyIdNumSet) {
        if (otherIdNum === idNum) continue;
        const oEnt = this.entitiesByIdNum.get(otherIdNum);
        const oEv = this.partyEventByIdNum.get(otherIdNum);
        const oUseEnt = (oEnt?.timestamp ?? 0) > (oEv?.timestamp ?? 0);
        const oJob = oUseEnt ? oEnt?.job || oEv?.job || 0 : oEv?.job || oEnt?.job || 0;
        if (oJob === jobEnum) {
          hasDuplicate = true;
          break;
        }
      }
    }

    const res = { jobEnum, hasDuplicate, name };
    this.jobDupCache.set(idNum, res);
    return res;
  }

  private getActorIdx(
    enc: ActiveEncounterState,
    idNum: number,
    text: string,
    nameStart: number,
    nameEnd: number,
  ): number {
    const cached = enc.actorIdxCache.get(idNum);
    if (cached !== undefined) return cached;
    const meta = this.resolveActorMeta(idNum);
    const idStr = this.partyIdStrByNum.get(idNum) ?? idNum.toString(16).toUpperCase();
    const targetName = meta.name || text.slice(nameStart, nameEnd) || "???";
    const idx = enc.builder.internActor(idStr, targetName, meta.jobEnum, meta.hasDuplicate);
    if (targetName !== "???" && meta.jobEnum > 0) {
      enc.actorIdxCache.set(idNum, idx);
    }
    return idx;
  }

  private getSourceStrIdx(
    enc: ActiveEncounterState,
    srcIdNum: number,
    text: string,
    s: number,
    e: number,
  ): number {
    if (srcIdNum >= 0 && srcIdNum !== 0xe0000000) {
      const cached = enc.sourceStrCache.get(srcIdNum);
      if (cached !== undefined) return cached;
      const str = text.slice(s, e) || "???";
      const idx = enc.builder.internString(str);
      enc.sourceStrCache.set(srcIdNum, idx);
      return idx;
    }
    return enc.builder.internString(text.slice(s, e) || "???");
  }

  private checkPctPending(now: number) {
    if (this.pctPending.size === 0) return;
    for (const [idNum, lostAt] of this.pctPending) {
      if (now - lostAt >= 300) {
        this.recordPctReduce(idNum, 60000);
        this.pctPending.delete(idNum);
      }
    }
  }

  private recordPctReduce(ownerNum: number, reduceMs: number) {
    const bySkill = this.carryCooldowns.get(ownerNum);
    const hist = bySkill?.get(PCT_TEMPERA_COAT);
    if (!hist || hist.length === 0) return;
    hist[hist.length - 1] = hist[hist.length - 1]! - reduceMs;
    const ownerId = this.partyIdStrByNum.get(ownerNum) ?? ownerNum.toString(16).toUpperCase();
    this.encounters[0]?.skillHistory.cooldownEvents.push([ownerId, PCT_TEMPERA_COAT, reduceMs, 1]);
  }

  private updateWhmLilies(now: number) {
    if (this.trackedWhm.size === 0) return;
    for (const idNum of this.trackedWhm) {
      if (!this.whmInCombat.get(idNum)) continue;
      const last = this.whmLastGen.get(idNum);
      if (!last) {
        this.whmLastGen.set(idNum, now);
        continue;
      }
      const gens = Math.floor((now - last) / 20000);
      if (gens <= 0) continue;
      const cur = this.whmLilies.get(idNum) ?? 3;
      const next = cur + gens > 3 ? 3 : cur + gens;
      if (next !== cur) {
        this.whmLilies.set(idNum, next);
        this.resVersion++;
      }
      this.whmLastGen.set(idNum, last + gens * 20000);
    }
  }

  private updateSgeStacks(idNum: number, now: number) {
    const last = this.sgeLastGen.get(idNum);
    if (!last) {
      this.sgeLastGen.set(idNum, now);
      if (!this.sgeStacks.has(idNum)) this.sgeStacks.set(idNum, 3);
      return;
    }
    const gens = Math.floor((now - last) / 20000);
    if (gens > 0) {
      const cur = this.sgeStacks.get(idNum) ?? 0;
      const next = cur + gens > 3 ? 3 : cur + gens;
      if (next !== cur) {
        this.sgeStacks.set(idNum, next);
        this.resVersion++;
      }
      this.sgeLastGen.set(idNum, last + gens * 20000);
    }
  }

  private captureResourceSnapshot(): SkillResourceSnapshot {
    let resources: Record<number, Record<string, number>> | undefined;
    let schRecitation: Record<string, boolean> | undefined;
    let schLastRecitationUsed: Record<string, number> | undefined;

    const writeJob = (job: number, ids: Set<number>, map: Map<number, number>, def: number) => {
      if (ids.size === 0) return;
      if (!resources) resources = {};
      const rec: Record<string, number> = {};
      for (const idNum of ids) {
        const idStr = this.partyIdStrByNum.get(idNum) ?? idNum.toString(16).toUpperCase();
        rec[idStr] = map.get(idNum) ?? def;
      }
      resources[job] = rec;
    };

    writeJob(19, this.trackedPld, this.pldGauge, 100);
    writeJob(32, this.trackedDrk, this.drkMp, 10000);
    writeJob(24, this.trackedWhm, this.whmLilies, 3);
    writeJob(40, this.trackedSge, this.sgeStacks, 3);
    writeJob(28, this.trackedSch, this.schStacks, 0);

    if (this.trackedSch.size > 0) {
      for (const idNum of this.trackedSch) {
        const idStr = this.partyIdStrByNum.get(idNum) ?? idNum.toString(16).toUpperCase();
        if (this.schRecitation.get(idNum)) {
          if (!schRecitation) schRecitation = {};
          schRecitation[idStr] = true;
        }
        const lastRec = this.schLastRecUsed.get(idNum);
        if (lastRec) {
          if (!schLastRecitationUsed) schLastRecitationUsed = {};
          schLastRecitationUsed[idStr] = lastRec;
        }
      }
    }

    return {
      ...(resources ? { resources } : {}),
      ...(schRecitation ? { schRecitation } : {}),
      ...(schLastRecitationUsed ? { schLastRecitationUsed } : {}),
    };
  }

  private syncRowSkillCtx(enc: ActiveEncounterState): void {
    const sh = enc.skillHistory;
    if (this.currentRosterIdx === -1) {
      const players: SkillRosterPlayer[] = [];
      for (const idNum of this.partyIdNumSet) {
        const idStr = this.partyIdStrByNum.get(idNum) ?? idNum.toString(16).toUpperCase();
        const ev = this.partyEventByIdNum.get(idNum);
        const ent = this.entitiesByIdNum.get(idNum);
        if (!ev && !ent) continue;
        const useEnt = (ent?.timestamp ?? 0) > (ev?.timestamp ?? 0);
        const job = useEnt ? ent?.job || ev?.job || 0 : ev?.job || ent?.job || 0;
        const level = useEnt ? ent?.level || ev?.level || 0 : ev?.level || ent?.level || 0;
        const name = (useEnt ? ent?.name || ev?.name : ev?.name || ent?.name) || "Unknown";
        players.push({ id: ev?.id || idStr, job, name, level });
      }
      const prev = sh.rosters.at(-1);
      if (
        prev &&
        prev.length === players.length &&
        prev.every(
          (p, i) =>
            p.id === players[i]!.id &&
            p.job === players[i]!.job &&
            p.level === players[i]!.level &&
            p.name === players[i]!.name,
        )
      ) {
        this.currentRosterIdx = sh.rosters.length - 1;
      } else {
        sh.rosters.push(players);
        this.currentRosterIdx = sh.rosters.length - 1;
      }
    }

    if (this.resVersion !== this.lastCapturedResVersion || sh.resourceSnapshots.length === 0) {
      sh.resourceSnapshots.push(this.captureResourceSnapshot());
      this.lastCapturedResVersion = this.resVersion;
    }
  }

  private stopCombat(timestamp: number) {
    if (this.combatTimeStamp === 0) return;
    const active = this.encounters[0]!;
    active.duration = formatTimeMs(timestamp - this.combatTimeStamp);
    this.combatTimeStamp = 0;
    if (this.livePull) {
      // 260 先于 33 的顺序：先保留刚结束场次的尾部证据（清空 pendingSeqRows 之前）
      this.lastEnded = { enc: active, zoneName: active.zoneName, endedAt: timestamp };
      if (timestamp > 0) this.openWipeTail(active, timestamp);
    }
    this.statusFriendly.clear();
    this.statusEnemy.clear();
    this.shieldByIdNum.clear();
    this.latestHpByIdNum.clear();
    this.clearPendingSeqRows();
    this.invalidateJobCache();
    this.onEncounterFinished?.(active);
  }

  private clearPendingSeqRows() {
    this.pendingSeqRows.clear();
    this.pendingSeqCount = 0;
  }

  private putPendingSeqRow(seqNum: number, targetIdNum: number, row: PendingSeqRow) {
    let byTarget = this.pendingSeqRows.get(seqNum);
    if (!byTarget) {
      byTarget = new Map();
      this.pendingSeqRows.set(seqNum, byTarget);
    }
    if (!byTarget.has(targetIdNum)) this.pendingSeqCount++;
    byTarget.set(targetIdNum, row);
    // 按插入顺序淘汰最早的序号组，上限与原先一致
    while (this.pendingSeqCount > PENDING_SEQ_ROWS_MAX) {
      const oldest = this.pendingSeqRows.entries().next().value;
      if (!oldest) break;
      this.pendingSeqCount -= oldest[1].size;
      this.pendingSeqRows.delete(oldest[0]);
    }
  }

  private takePendingSeqRow(seqNum: number, targetIdNum: number): PendingSeqRow | undefined {
    const byTarget = this.pendingSeqRows.get(seqNum);
    const row = byTarget?.get(targetIdNum);
    if (!row) return undefined;
    byTarget!.delete(targetIdNum);
    this.pendingSeqCount--;
    if (byTarget!.size === 0) this.pendingSeqRows.delete(seqNum);
    return row;
  }

  /**
   * 33 信号绑定。胜利（40000003 / 40000002）只用于取消待显示摘要；
   * 只在同区域实战中启动收集。近期死亡行全部迟到时先保留候选。
   */
  private bindWipeSignal(cmd: number, logTime: number): WipeEngineEvent | null {
    const isWipe = cmd === ACTOR_CONTROL_WIPE_FADE_IN || cmd === ACTOR_CONTROL_WIPE_LEGACY;
    const isVictory = cmd === ACTOR_CONTROL_VICTORY || cmd === ACTOR_CONTROL_VICTORY_VARIANT;
    if (!isWipe && !isVictory) return null;
    if (!(logTime > 0)) return null;
    const enc = this.resolveWipeTarget(logTime);
    if (!enc) return null;
    if (isVictory) {
      return { kind: "victory", command: cmd, logTime, encounterKey: enc.key };
    }
    const recentDeaths = this.countRecentPartyDeaths(
      enc,
      logTime - WIPE_THRESHOLDS.maxLastDeathToWipeMs,
      logTime + WIPE_THRESHOLDS.tailEvidenceMs,
    );
    if (recentDeaths === 0) {
      const { count, timestamps } = enc.builder.data;
      if (
        !count ||
        Math.abs(logTime - timestamps[count - 1]!) > WIPE_THRESHOLDS.maxLastDeathToWipeMs
      )
        return null;
    }
    const state = this.openWipeTail(enc, logTime);
    // 260 可能先到。首次 33 才开始收集计时，重复信号不续期。
    if (state.signalAt === undefined) {
      state.signalAt = logTime;
      state.deadline = logTime + WIPE_THRESHOLDS.tailEvidenceMs;
    }
    return {
      kind: recentDeaths > 0 ? "wipe" : "candidate",
      command: cmd,
      logTime,
      encounter: enc,
      encounterKey: enc.key,
      zoneName: enc.zoneName,
      recentDeaths,
      tail: state.tail,
    };
  }

  private processLineRange(text: string, lineStart: number, lineEnd: number, typeCode: number) {
    // 33 ActorControl (Wipe)
    if (typeCode === 33) {
      const n = scanLineFields(text, lineStart, lineEnd, 3);
      if (n > 3) {
        const cmdS = fStart[3]!;
        const cmdE = fEnd[3]!;
        if (cmdE - cmdS === 8 && text.charCodeAt(cmdS) === 52) {
          // 只在当前 33 行的命令字段内解析。
          const cmd = parseHexRange(text, cmdS, cmdE);
          // 团灭摘要：必须在下面清空状态之前绑定场次、时间与指令
          let wipeEv: WipeEngineEvent | null = null;
          if (this.onWipe && this.wipeSilent === 0) {
            wipeEv = this.bindWipeSignal(cmd, this.parseTimestampRange(text, fStart[1]!, fEnd[1]!));
          }
          if (cmd === 0x40000003 || cmd === 0x40000010 || cmd === 0x4000000f) {
            this.resetResourceStates();
            this.carryCooldowns.clear();
            this.shieldByIdNum.clear();
            this.latestHpByIdNum.clear();
            this.clearPendingSeqRows();
            this.statusFriendly.clear();
            this.statusEnemy.clear();
            if (this.combatTimeStamp > 0) {
              this.encounters[0]?.skillHistory.cooldownEvents.push(["", 0, 0, 2]);
            }
          }
          if (wipeEv) this.emitWipe(wipeEv);
        }
      }
      return;
    }

    // 37 EffectResult
    if (typeCode === 37) {
      const n = scanLineFields(text, lineStart, lineEnd, 9);
      if (this.pctPending.size > 0 && n > 1) {
        const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
        if (ts > 0) this.checkPctPending(ts);
      }
      if (n <= 5 || text.charCodeAt(fStart[2]!) !== 49) return;
      const targetIdNum = parseHexRange(text, fStart[2]!, fEnd[2]!);
      if (targetIdNum < 0) return;
      const resultTime = this.livePull ? this.parseTimestampRange(text, fStart[1]!, fEnd[1]!) : 0;
      if (this.livePull && resultTime < this.combatTimeStamp) return;
      const hp = parseDecRange(text, fStart[5]!, fEnd[5]!);
      const seqNum = parseHexRange(text, fStart[4]!, fEnd[4]!);
      // 仅在 hp 合法时才消费待结算记录，避免空/非法 HP 导致后续合法结算无法回填
      const matched =
        seqNum >= 0 && hp >= 0 ? this.takePendingSeqRow(seqNum, targetIdNum) : undefined;
      const tailSeqKey =
        seqNum >= 0 && !matched && this.wipeTail ? seqRowKey(targetIdNum, seqNum) : undefined;
      if (tailSeqKey && this.wipeTail!.seqIndex.has(tailSeqKey)) {
        // 已重置场次的迟到结算不回写表格，也不更新下一场的血量或护盾缓存。
        const seqKey = tailSeqKey;
        const t = this.wipeTailAccepts(resultTime);
        const row = t?.seqIndex.get(seqKey);
        if (
          t &&
          row !== undefined &&
          hp >= 0 &&
          resultTime >= t.enc.builder.data.timestamps[row]!
        ) {
          t.tail.settledHpByRow.set(row, hp);
          t.seqIndex.delete(seqKey);
          if (hp === 0) this.emitWipe({ kind: "tail-update", encounterKey: t.enc.key });
        }
        return;
      }
      if (n > 9 && fEnd[9]! > fStart[9]!) {
        const shield = parseDecRange(text, fStart[9]!, fEnd[9]!);
        if (shield >= 0) this.shieldByIdNum.set(targetIdNum, shield);
      }
      if (hp >= 0) {
        this.latestHpByIdNum.set(targetIdNum, hp);
        if (matched) {
          // 这里按原事件的时刻判断复活，避免迟到的旧伤害或治疗结算被当作新行动。
          matched.enc.builder.setSettledHp(matched.rowIdx, hp);
          this.onRowUpdated?.(matched.enc);
          if (hp === 0 && this.wipeTail?.enc === matched.enc) {
            this.emitWipe({ kind: "tail-update", encounterKey: matched.enc.key });
          }
        } else if (
          this.livePull &&
          !this.wipeTail &&
          hp > 0 &&
          (this.wipePartyIdNumSet.size > 0
            ? this.wipePartyIdNumSet.has(targetIdNum)
            : this.partyIdNumSet.has(targetIdNum))
        ) {
          this.partyPositiveHpAt.set(targetIdNum, resultTime);
        }
      }
      return;
    }

    // 38 StatusEffect (Shield & HP)
    if (typeCode === 38) {
      const n = scanLineFields(text, lineStart, lineEnd, 9);
      if (this.pctPending.size > 0 && n > 1) {
        const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
        if (ts > 0) this.checkPctPending(ts);
      }
      if (n <= 9 || text.charCodeAt(fStart[2]!) !== 49) return;
      const targetIdNum = parseHexRange(text, fStart[2]!, fEnd[2]!);
      if (targetIdNum < 0) return;
      const shield = parseDecRange(text, fStart[9]!, fEnd[9]!);
      if (shield >= 0) this.shieldByIdNum.set(targetIdNum, shield);
      if (this.combatTimeStamp !== 0) {
        const hp = parseDecRange(text, fStart[5]!, fEnd[5]!);
        if (hp >= 0) this.latestHpByIdNum.set(targetIdNum, hp);
      }
      return;
    }

    // 39 NetworkUpdateHP
    if (typeCode === 39) {
      const hasDrk = this.trackedDrk.size > 0;
      if (this.combatTimeStamp === 0 && !hasDrk && this.pctPending.size === 0) return;
      const n = scanLineFields(text, lineStart, lineEnd, 6);
      if (this.pctPending.size > 0 && n > 1) {
        const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
        if (ts > 0) this.checkPctPending(ts);
      }
      if (n <= 4 || text.charCodeAt(fStart[2]!) !== 49) return;
      const targetIdNum = parseHexRange(text, fStart[2]!, fEnd[2]!);
      if (targetIdNum < 0) return;
      if (hasDrk && n > 6 && this.trackedDrk.has(targetIdNum)) {
        const mp = parseDecRange(text, fStart[6]!, fEnd[6]!);
        if (mp >= 0 && this.drkMp.get(targetIdNum) !== mp) {
          this.drkMp.set(targetIdNum, mp);
          this.resVersion++;
        }
      }
      if (this.combatTimeStamp !== 0) {
        const hp = parseDecRange(text, fStart[4]!, fEnd[4]!);
        if (hp >= 0) this.latestHpByIdNum.set(targetIdNum, hp);
      }
      return;
    }

    // 26 GainsEffect（先扫前 2 列看 effectId，直接过滤 ~90% 无关状态）
    if (typeCode === 26) {
      let n = scanLineFields(text, lineStart, lineEnd, 2);
      if (n <= 2) return;
      const effectIdNum = parseHexRange(text, fStart[2]!, fEnd[2]!);
      if (this.pctPending.size > 0) {
        const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
        if (ts > 0) this.checkPctPending(ts);
      }
      if (effectIdNum < 0 || !trackedEffectIdSet.has(effectIdNum)) return;
      n = scanLineFieldsFrom(text, n, lineEnd, 9);
      if (n <= 9) return;

      const targetChar = text.charCodeAt(fStart[7]!);
      if (targetChar !== 49 && targetChar !== 52) return;
      const isFriendlyTarget = targetChar === 49;
      const targetIdNum = parseHexRange(text, fStart[7]!, fEnd[7]!);
      if (targetIdNum < 0) return;

      // 学者秘策与绘灵法师涂层追踪
      if (isFriendlyTarget) {
        if (effectIdNum === SCH_STATUS_RECITATION && this.trackedSch.has(targetIdNum)) {
          if (!this.schRecitation.get(targetIdNum)) {
            this.schRecitation.set(targetIdNum, true);
            this.resVersion++;
          }
        } else if (
          (effectIdNum === PCT_STATUS_COAT || effectIdNum === PCT_STATUS_GRASSA) &&
          this.trackedPct.has(targetIdNum)
        ) {
          const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
          if (ts > 0) {
            const durMs = parseFloatMsRange(text, fStart[4]!, fEnd[4]!);
            if (effectIdNum === PCT_STATUS_COAT) {
              this.pctShields.set(targetIdNum, { type: 0, expiresAt: ts + durMs });
            } else {
              this.pctShields.set(targetIdNum, { type: 1, expiresAt: ts + durMs });
              this.pctPending.delete(targetIdNum);
            }
          }
        }
      }

      const staticK = keigennStaticMap.get(effectIdNum);
      let isUniversal = false;
      if (staticK) {
        if (isFriendlyTarget !== staticK.isFriendly) return;
      } else {
        const isVuln = isFriendlyTarget
          ? vulnFriendlyIdSet.has(effectIdNum)
          : vulnEnemyIdSet.has(effectIdNum);
        if (!isVuln) return;
        isUniversal = true;
      }

      const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
      const durMs = parseFloatMsRange(text, fStart[4]!, fEnd[4]!);
      const count = parseHexRange(text, fStart[9]!, fEnd[9]!);
      const safeCount = count > 0 ? count : 0;
      const sourceIdNum = parseHexRange(text, fStart[5]!, fEnd[5]!);
      const effectNameStr = text.slice(fStart[3]!, fEnd[3]!);
      const sourceStr = text.slice(fStart[6]!, fEnd[6]!);

      const entry: ActiveStatusEntry = {
        effectIdNum,
        effectNameStr,
        sourceStr,
        sourceIdNum,
        count: safeCount,
        expirationTimestamp: ts + durMs,
        isFriendly: isFriendlyTarget,
        isUniversal,
        isPvpStacked: !isUniversal && this.isPvP && safeCount > 1 && safeCount <= 16,
        isAbsorbed: !isUniversal && staticK!.type === "absorbed",
        canStack: isUniversal ? true : staticK!.canStack,
        perfPhysics: isUniversal ? 1 : staticK!.perfPhysics,
        perfMagic: isUniversal ? 1 : staticK!.perfMagic,
        perfDarkness: isUniversal ? 1 : staticK!.perfDarkness,
      };

      if (isFriendlyTarget) {
        let map = this.statusFriendly.get(targetIdNum);
        if (!map) {
          map = new Map();
          this.statusFriendly.set(targetIdNum, map);
        }
        map.set(effectIdNum, entry);
      } else {
        const targetName = text.slice(fStart[8]!, fEnd[8]!);
        let map = this.statusEnemy.get(targetName);
        if (!map) {
          map = new Map();
          this.statusEnemy.set(targetName, map);
        }
        map.set(effectIdNum, entry);
      }
      return;
    }

    // 30 LosesEffect（先扫前 2 列看 effectId，直接过滤 ~90% 无关状态）
    if (typeCode === 30) {
      let n = scanLineFields(text, lineStart, lineEnd, 2);
      if (n <= 2) return;
      const effectIdNum = parseHexRange(text, fStart[2]!, fEnd[2]!);
      if (this.pctPending.size > 0) {
        const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
        if (ts > 0) this.checkPctPending(ts);
      }
      if (effectIdNum < 0 || !trackedEffectIdSet.has(effectIdNum)) return;
      n = scanLineFieldsFrom(text, n, lineEnd, 8);
      if (n <= 8) return;

      const targetChar = text.charCodeAt(fStart[7]!);
      if (targetChar === 49) {
        const targetIdNum = parseHexRange(text, fStart[7]!, fEnd[7]!);
        if (targetIdNum < 0) return;
        this.statusFriendly.get(targetIdNum)?.delete(effectIdNum);

        if (effectIdNum === SCH_STATUS_RECITATION && this.schRecitation.get(targetIdNum)) {
          this.schRecitation.delete(targetIdNum);
          this.resVersion++;
        } else if (
          (effectIdNum === PCT_STATUS_COAT || effectIdNum === PCT_STATUS_GRASSA) &&
          this.trackedPct.has(targetIdNum)
        ) {
          const shield = this.pctShields.get(targetIdNum);
          if (shield) {
            const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
            if (effectIdNum === PCT_STATUS_COAT && shield.type === 0) {
              if (shield.expiresAt - ts > 500) this.pctPending.set(targetIdNum, ts);
              this.pctShields.delete(targetIdNum);
            } else if (effectIdNum === PCT_STATUS_GRASSA && shield.type === 1) {
              if (shield.expiresAt - ts > 500) this.recordPctReduce(targetIdNum, 30000);
              this.pctShields.delete(targetIdNum);
            }
          }
        }
      } else {
        const targetName = text.slice(fStart[8]!, fEnd[8]!);
        this.statusEnemy.get(targetName)?.delete(effectIdNum);
      }
      return;
    }

    // 21 / 22 Ability / NetworkAOEAbility
    if (typeCode === 21 || typeCode === 22) {
      const hasAnyTracker =
        this.trackedPld.size > 0 ||
        this.trackedDrk.size > 0 ||
        this.trackedWhm.size > 0 ||
        this.trackedSch.size > 0 ||
        this.trackedSge.size > 0 ||
        this.pctPending.size > 0;
      if (this.combatTimeStamp === 0 && !hasAnyTracker) return;

      // 先仅扫描前 6 列即可判断是否丢弃或做非暗黑骑士的 Boss 攻击快路径
      let fullCount = scanLineFields(text, lineStart, lineEnd, 6);
      if (fullCount <= 6) return;

      const srcChar = text.charCodeAt(fStart[2]!);
      const tgtChar = text.charCodeAt(fStart[6]!);
      const sourceIdNum = parseHexRange(text, fStart[2]!, fEnd[2]!);
      const abilityIdDec = parseHexRange(text, fStart[4]!, fEnd[4]!);
      const targetIdNum = parseHexRange(text, fStart[6]!, fEnd[6]!);
      const targetIsParty = tgtChar === 49 && this.partyIdNumSet.has(targetIdNum);

      const isTrackedSkill = srcChar === 49 && this.trackedSkillMinLevel.has(abilityIdDec);
      const isPldSrc = this.trackedPld.has(sourceIdNum);
      const isDrkSrc = this.trackedDrk.has(sourceIdNum);
      const isWhmSrc = this.trackedWhm.has(sourceIdNum);
      const isSchSrc = this.trackedSch.has(sourceIdNum);
      const isSgeSrc = this.trackedSge.has(sourceIdNum);

      if (
        !targetIsParty &&
        !isTrackedSkill &&
        !isPldSrc &&
        !isDrkSrc &&
        !isWhmSrc &&
        !isSchSrc &&
        !isSgeSrc &&
        this.pctPending.size === 0
      ) {
        return;
      }

      const timestamp = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
      if (this.pctPending.size > 0 && timestamp > 0) this.checkPctPending(timestamp);
      if (this.trackedWhm.size > 0 && timestamp > 0) this.updateWhmLilies(timestamp);

      // 内联 6 职业量谱更新
      if (isPldSrc) {
        if (abilityIdDec === PLD_ATTACK) {
          const cur = this.pldGauge.get(sourceIdNum) ?? 100;
          const next = cur + 5 > 100 ? 100 : cur + 5;
          if (next !== cur) {
            this.pldGauge.set(sourceIdNum, next);
            this.resVersion++;
          }
        } else if (
          abilityIdDec === PLD_SHELLTRON ||
          abilityIdDec === PLD_HOLY_SHELLTRON ||
          abilityIdDec === PLD_INTERVENTION ||
          abilityIdDec === PLD_COVER
        ) {
          const cur = this.pldGauge.get(sourceIdNum) ?? 100;
          const next = cur - 50 < 0 ? 0 : cur - 50;
          if (next !== cur) {
            this.pldGauge.set(sourceIdNum, next);
            this.resVersion++;
          }
        }
      } else if (isSgeSrc) {
        this.updateSgeStacks(sourceIdNum, timestamp);
        if (
          abilityIdDec === SGE_DRUOCHOLE ||
          abilityIdDec === SGE_KERACHOLE ||
          abilityIdDec === SGE_IXOCHOLE ||
          abilityIdDec === SGE_TAUROCHOLE
        ) {
          const cur = this.sgeStacks.get(sourceIdNum) ?? 0;
          if (cur > 0) {
            this.sgeStacks.set(sourceIdNum, cur - 1);
            this.resVersion++;
          }
        } else if (abilityIdDec === SGE_RHIZOMATA) {
          const cur = this.sgeStacks.get(sourceIdNum) ?? 0;
          const next = cur + 1 > 3 ? 3 : cur + 1;
          if (next !== cur) {
            this.sgeStacks.set(sourceIdNum, next);
            this.resVersion++;
          }
        }
      } else if (isSchSrc) {
        if (abilityIdDec === SCH_RECITATION) {
          this.schLastRecUsed.set(sourceIdNum, timestamp);
          this.resVersion++;
        }
        if (abilityIdDec === SCH_AETHERFLOW || abilityIdDec === SCH_DISSIPATION) {
          if (this.schStacks.get(sourceIdNum) !== 3) {
            this.schStacks.set(sourceIdNum, 3);
            this.resVersion++;
          }
        } else if (abilityIdDec === SCH_INDOM || abilityIdDec === SCH_EXCOG) {
          if (!this.schRecitation.get(sourceIdNum)) {
            const cur = this.schStacks.get(sourceIdNum) ?? 0;
            if (cur > 0) {
              this.schStacks.set(sourceIdNum, cur - 1);
              this.resVersion++;
            }
          }
        } else if (abilityIdDec === SCH_ENERGY_DRAIN || abilityIdDec === SCH_SOIL) {
          const cur = this.schStacks.get(sourceIdNum) ?? 0;
          if (cur > 0) {
            this.schStacks.set(sourceIdNum, cur - 1);
            this.resVersion++;
          }
        }
      } else if (isWhmSrc) {
        if (!this.whmInCombat.get(sourceIdNum)) {
          this.whmInCombat.set(sourceIdNum, true);
          this.whmLastGen.set(sourceIdNum, timestamp);
        }
        if (abilityIdDec === WHM_SOLACE || abilityIdDec === WHM_RAPTURE) {
          const cur = this.whmLilies.get(sourceIdNum) ?? 3;
          if (cur > 0) {
            this.whmLilies.set(sourceIdNum, cur - 1);
            this.resVersion++;
          }
        }
      }

      if (isDrkSrc) {
        fullCount = scanLineFieldsFrom(text, fullCount, lineEnd, 46);
        if (fullCount > 36) {
          const mp = parseDecRange(text, fStart[36]!, fEnd[36]!);
          if (mp >= 0 && this.drkMp.get(sourceIdNum) !== mp) {
            this.drkMp.set(sourceIdNum, mp);
            this.resVersion++;
          }
        }
      }

      if (this.combatTimeStamp === 0) return;

      // 冷却记录
      if (isTrackedSkill) {
        const minLv = this.trackedSkillMinLevel.get(abilityIdDec)!;
        const ent = this.entitiesByIdNum.get(sourceIdNum);
        const ev = this.partyEventByIdNum.get(sourceIdNum);
        const useEnt = (ent?.timestamp ?? 0) > (ev?.timestamp ?? 0);
        const level = (useEnt ? ent?.level || ev?.level : ev?.level || ent?.level) || 999;
        if (level >= minLv) {
          const groupId = compareSame(abilityIdDec);
          let bySkill = this.carryCooldowns.get(sourceIdNum);
          if (!bySkill) {
            bySkill = new Map();
            this.carryCooldowns.set(sourceIdNum, bySkill);
          }
          let hist = bySkill.get(groupId);
          if (!hist) {
            hist = [];
            bySkill.set(groupId, hist);
          }
          hist.push(timestamp);
          if (hist.length > 3) hist.shift();
          const ownerId =
            this.partyIdStrByNum.get(sourceIdNum) ?? sourceIdNum.toString(16).toUpperCase();
          this.encounters[0]?.skillHistory.cooldownEvents.push([ownerId, groupId, timestamp, 0]);
        }
      }

      if (!targetIsParty) return;

      // 继续增量扫描到第 9 列读取 flags 与 damage（仅在出现 shift flag 时续扫到第 13 列）
      if (fullCount <= 9) {
        fullCount = scanLineFieldsFrom(text, fullCount, lineEnd, 9);
        if (fullCount <= 9) return;
      }
      let flagFieldIdx = 8;
      let flagInt = parseHexRange(text, fStart[flagFieldIdx]!, fEnd[flagFieldIdx]!);
      // 跳过前置状态/占位槽（最多两槽，0x0E 高位可非零，如 E80E 后的 750003 或摆脱双 0x0E 后的治疗）
      for (let i = 0; i < 2; i++) {
        if (
          flagInt === 0x3e ||
          flagInt === 0x113 ||
          flagInt === 0x213 ||
          flagInt === 0x313 ||
          flagInt === 0xa10 ||
          (flagInt & 0xff) === 0x0e
        ) {
          if (fullCount <= 13) fullCount = scanLineFieldsFrom(text, fullCount, lineEnd, 13);
          flagFieldIdx += 2;
          if (flagFieldIdx + 1 < fullCount) {
            const shifted = parseHexRange(text, fStart[flagFieldIdx]!, fEnd[flagFieldIdx]!);
            if (shifted >= 0) flagInt = shifted;
          }
        } else {
          break;
        }
      }
      if (flagInt < 0) return;

      const lowByte = flagInt & 0xff;
      const isHealFlag = lowByte === 0x04;
      const isAttackFlag =
        !isHealFlag &&
        (lowByte === 0x03 ||
          lowByte === 0x01 ||
          lowByte === 0x05 ||
          lowByte === 0x06 ||
          lowByte === 0x36);
      if (!isHealFlag && !isAttackFlag) return;

      const dmgFieldIdx = flagFieldIdx + 1;
      const amount = unscrambleDamageRange(text, fStart[dmgFieldIdx]!, fEnd[dmgFieldIdx]!);
      const isHeal = isHealFlag && amount > 0;
      const isDamage = isAttackFlag && amount >= 0 && (this.isPvP || srcChar === 52);
      if (!isHeal && !isDamage) return;

      // 确认需要落盘后才续扫到第 46 列读取血量与序号
      if (fullCount <= 46) {
        fullCount = scanLineFieldsFrom(text, fullCount, lineEnd, 46);
      }

      const enc = this.encounters[0]!;
      const builder = enc.builder;

      // 技能名称查表（同 abilityIdDec 零切片复用）
      let abMeta = enc.abilityCache.get(abilityIdDec);
      if (!abMeta) {
        const abS = fStart[5]!;
        const abE = fEnd[5]!;
        const cn = rawActionChinese[abilityIdDec];
        const hasCn = Boolean(cn && cn !== "");
        let action: string;
        if (abE - abS > 5 && text.charCodeAt(abS) === 95 && text.startsWith("_rsv_", abS)) {
          const rawName = text.slice(abS, abE);
          const m = rawName.match(/^_rsv_(?<id>\d+)_/);
          if (m) {
            const rsvId = Number(m.groups?.id);
            action = (this.rsvData[rsvId] ?? rawName.match(/^_(?<id>rsv_\d+)_/)?.groups?.id)!;
          } else {
            action = rawName;
          }
        } else {
          if (isAutoAttackRange(text, abS, abE)) {
            action = text.slice(abS, abE);
          } else {
            action = text.slice(abS, abE);
            // 仅当中文表无译名或译名确认为平 A 时才将 unknown_ 归一化为「攻击」，避免误伤已收录技能
            if (action.includes("unknown_") && (!hasCn || isAutoAttackName(cn!))) {
              action = action.replace(/unknown_.*/, "攻击");
            }
          }
        }
        const actionCN = hasCn ? cn! : action;
        const isAA = isAutoAttackName(action) || isAutoAttackName(actionCN);
        const filterAA = isAA || matchesParseAAFilter(action);
        abMeta = {
          actionIdx: builder.internString(action),
          actionCNIdx: builder.internString(actionCN),
          idStrIdx: builder.internString(text.slice(fStart[4]!, fEnd[4]!)),
          isAA,
          filterAA,
        };
        // 含 _rsv_ 且未命中字典时不缓存，等待后续 262 补齐
        if (!action.startsWith("rsv_")) {
          enc.abilityCache.set(abilityIdDec, abMeta);
        }
      }

      if (!this.options.parseAA && abMeta.filterAA) return;

      const flagsPacked = decodeFlagsPacked(flagInt);
      const effectCode = flagsPacked & 0xf;
      const typeCode = (flagsPacked >>> 4) & 0xf;
      const currentHp =
        fullCount > 24 ? Math.max(0, parseDecRange(text, fStart[24]!, fEnd[24]!)) : 0;
      const maxHp = fullCount > 25 ? Math.max(0, parseDecRange(text, fStart[25]!, fEnd[25]!)) : 0;
      const sourceStrIdx = this.getSourceStrIdx(enc, sourceIdNum, text, fStart[3]!, fEnd[3]!);
      const actorIdx = this.getActorIdx(enc, targetIdNum, text, fStart[7]!, fEnd[7]!);
      const idStrIdx = abMeta.idStrIdx;

      // 直接将有效减伤/易伤写入紧凑 Int32Array，同步计算减伤率（零中间数组/零对象）
      const kOffset = builder.data.keigennLen;
      let kCount = 0;
      let reductionMultiplier = 1;
      const calcReduction =
        !isHeal && effectCode !== EFFECT_INSTANT_DEATH && effectCode !== EFFECT_DODGE;

      const friendlyMap = this.statusFriendly.get(targetIdNum);
      if (friendlyMap && friendlyMap.size > 0) {
        for (const st of friendlyMap.values()) {
          const remainMs = st.expirationTimestamp - timestamp;
          if (remainMs <= -3000) continue;
          const displayMs = remainMs > 0 ? remainMs : 0;
          const remainCentisec = displayMs >= 999000 ? -1 : Math.round(displayMs / 10);
          let effStrIdx = enc.effectStrCache.get(st.effectIdNum);
          if (effStrIdx === undefined) {
            effStrIdx = builder.internString(st.effectNameStr);
            enc.effectStrCache.set(st.effectIdNum, effStrIdx);
          }
          let srcIdx =
            st.sourceIdNum >= 0 && st.sourceIdNum !== 0xe0000000
              ? enc.sourceStrCache.get(st.sourceIdNum)
              : undefined;
          if (srcIdx === undefined) {
            srcIdx = builder.internString(st.sourceStr);
            if (st.sourceIdNum >= 0 && st.sourceIdNum !== 0xe0000000) {
              enc.sourceStrCache.set(st.sourceIdNum, srcIdx);
            }
          }
          const flagsAndCount =
            (st.count & 0xff) |
            (st.sourceIdNum === this.povIdNum ? STATUS_FLAG_POV : 0) |
            STATUS_FLAG_FRIENDLY |
            (st.isUniversal ? STATUS_FLAG_UNIVERSAL : 0) |
            (st.isPvpStacked ? STATUS_FLAG_PVP_STACKED : 0);
          builder.pushStatus(st.effectIdNum, effStrIdx, srcIdx, flagsAndCount, remainCentisec);
          kCount++;
          if (calcReduction && !st.isAbsorbed) {
            const perf =
              typeCode === TYPE_PHYSICS
                ? st.perfPhysics
                : typeCode === TYPE_MAGIC
                  ? st.perfMagic
                  : typeCode === TYPE_DARKNESS
                    ? st.perfDarkness
                    : 1;
            const stackCnt = st.canStack && st.count >= 1 && st.count <= 16 ? st.count : 1;
            reductionMultiplier *= 1 - (1 - perf) * stackCnt;
          }
        }
      }

      if (this.statusEnemy.size > 0 && srcChar === 52) {
        const enemyName = builder.data.strings[sourceStrIdx]!;
        const enemyMap = this.statusEnemy.get(enemyName);
        if (enemyMap && enemyMap.size > 0) {
          for (const st of enemyMap.values()) {
            const remainMs = st.expirationTimestamp - timestamp;
            if (remainMs <= -3000) continue;
            const displayMs = remainMs > 0 ? remainMs : 0;
            const remainCentisec = displayMs >= 999000 ? -1 : Math.round(displayMs / 10);
            let effStrIdx = enc.effectStrCache.get(st.effectIdNum);
            if (effStrIdx === undefined) {
              effStrIdx = builder.internString(st.effectNameStr);
              enc.effectStrCache.set(st.effectIdNum, effStrIdx);
            }
            let srcIdx =
              st.sourceIdNum >= 0 && st.sourceIdNum !== 0xe0000000
                ? enc.sourceStrCache.get(st.sourceIdNum)
                : undefined;
            if (srcIdx === undefined) {
              srcIdx = builder.internString(st.sourceStr);
              if (st.sourceIdNum >= 0 && st.sourceIdNum !== 0xe0000000) {
                enc.sourceStrCache.set(st.sourceIdNum, srcIdx);
              }
            }
            const flagsAndCount =
              (st.count & 0xff) |
              (st.sourceIdNum === this.povIdNum ? STATUS_FLAG_POV : 0) |
              (st.isUniversal ? STATUS_FLAG_UNIVERSAL : 0) |
              (st.isPvpStacked ? STATUS_FLAG_PVP_STACKED : 0);
            builder.pushStatus(st.effectIdNum, effStrIdx, srcIdx, flagsAndCount, remainCentisec);
            kCount++;
            if (calcReduction && !st.isAbsorbed) {
              const perf =
                typeCode === TYPE_PHYSICS
                  ? st.perfPhysics
                  : typeCode === TYPE_MAGIC
                    ? st.perfMagic
                    : typeCode === TYPE_DARKNESS
                      ? st.perfDarkness
                      : 1;
              const stackCnt = st.canStack && st.count >= 1 && st.count <= 16 ? st.count : 1;
              reductionMultiplier *= 1 - (1 - perf) * stackCnt;
            }
          }
        }
      }

      let reduction = 0;
      if (calcReduction) {
        let flagMultiplier = 1;
        if (effectCode === EFFECT_BLOCKED) flagMultiplier = 0.8;
        else if (effectCode === EFFECT_PARRIED) flagMultiplier = 0.85;
        reduction = 1 - reductionMultiplier * flagMultiplier;
      }

      const shield = this.shieldByIdNum.get(targetIdNum) ?? 0;
      const targetIndex =
        fullCount > 45 ? Math.max(0, parseDecRange(text, fStart[45]!, fEnd[45]!)) + 1 : 0;
      const targetCount =
        fullCount > 46 ? Math.max(0, parseDecRange(text, fStart[46]!, fEnd[46]!)) : 0;

      const rowFlags =
        (this.isPvP ? ROW_FLAG_PVP : 0) |
        (abMeta.isAA ? ROW_FLAG_AA : 0) |
        (isHeal ? ROW_FLAG_HEAL : 0);
      const metaPacked = packRowMeta(
        effectCode,
        typeCode,
        shield,
        rowFlags,
        targetIndex,
        targetCount,
      );

      this.syncRowSkillCtx(enc);
      const syncedHp = this.latestHpByIdNum.get(targetIdNum) ?? -1;

      const rowIdx = builder.appendRow(
        timestamp,
        amount,
        currentHp,
        maxHp,
        syncedHp,
        reduction,
        actorIdx,
        abMeta.actionIdx,
        abMeta.actionCNIdx,
        sourceStrIdx,
        idStrIdx,
        metaPacked,
        kOffset,
        kCount,
        this.currentRosterIdx,
        enc.skillHistory.cooldownEvents.length,
        enc.skillHistory.resourceSnapshots.length - 1,
      );

      if (fullCount > 44 && fEnd[44]! > fStart[44]!) {
        const seqNum = parseHexRange(text, fStart[44]!, fEnd[44]!);
        if (seqNum >= 0) {
          this.putPendingSeqRow(seqNum, targetIdNum, { enc, rowIdx });
          if (this.livePull && seqNum > 0) {
            this.recentRowSeqEnc = enc;
            this.recentRowSeq.set(rowIdx, text.slice(fStart[44]!, fEnd[44]!));
            if (this.recentRowSeq.size > WIPE_RECENT_SEQ_ROWS) {
              const oldest = this.recentRowSeq.keys().next().value;
              if (oldest !== undefined) this.recentRowSeq.delete(oldest);
            }
          }
        }
      }

      enc.duration = formatTimeMs(timestamp - this.combatTimeStamp);
      this.onRowAppended?.(enc);
      return;
    }

    // 24 NetworkDoT / HoT
    if (typeCode === 24) {
      const n = scanLineFields(text, lineStart, lineEnd, 8);
      if (this.pctPending.size > 0 && n > 1) {
        const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
        if (ts > 0) this.checkPctPending(ts);
      }
      if (n <= 8 || text.charCodeAt(fStart[2]!) !== 49) return;
      const targetIdNum = parseHexRange(text, fStart[2]!, fEnd[2]!);
      if (!this.partyIdNumSet.has(targetIdNum)) return;

      const wS = fStart[4]!;
      const wE = fEnd[4]!;
      if (wE - wS !== 3) return;
      const w0 = text.charCodeAt(wS);
      const isHoT = w0 === 72 && text.charCodeAt(wS + 1) === 111 && text.charCodeAt(wS + 2) === 84;
      const isDoT =
        !isHoT && w0 === 68 && text.charCodeAt(wS + 1) === 111 && text.charCodeAt(wS + 2) === 84;
      if (!isHoT && (!isDoT || !this.options.parseDoT)) return;

      const effectIdNum = parseHexRange(text, fStart[5]!, fEnd[5]!);
      const isMicrocosmos = isHoT && effectIdNum === 0xa9e;
      const amount = Math.max(0, parseHexRange(text, fStart[6]!, fEnd[6]!));
      const timestamp = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
      const currentHp = Math.max(0, parseDecRange(text, fStart[7]!, fEnd[7]!));
      const maxHp = Math.max(0, parseDecRange(text, fStart[8]!, fEnd[8]!));

      const enc = this.encounters[0]!;
      const builder = enc.builder;
      const actionIdx = builder.internString(isMicrocosmos ? "Microcosmos" : isHoT ? "HoT" : "DoT");
      const actionCNIdx = isMicrocosmos ? builder.internString("小宇宙") : actionIdx;
      const actorIdx = this.getActorIdx(enc, targetIdNum, text, fStart[3]!, fEnd[3]!);
      const shield = this.shieldByIdNum.get(targetIdNum) ?? 0;
      const metaPacked = packRowMeta(
        isHoT ? EFFECT_HEAL : EFFECT_DAMAGE_DONE,
        isHoT ? TYPE_HEAL : TYPE_DOT,
        shield,
        (this.isPvP ? ROW_FLAG_PVP : 0) | (isHoT ? ROW_FLAG_HEAL : ROW_FLAG_DOT),
        0,
        0,
      );
      const syncedHp = this.latestHpByIdNum.get(targetIdNum) ?? -1;

      builder.appendRow(
        timestamp,
        amount,
        currentHp,
        maxHp,
        syncedHp,
        0,
        actorIdx,
        actionIdx,
        actionCNIdx,
        0,
        0,
        metaPacked,
        0,
        0,
        -1,
        0,
        -1,
      );
      this.onRowAppended?.(enc);
      return;
    }

    // 25 WasDefeated (Death)
    if (typeCode === 25) {
      const n = scanLineFields(text, lineStart, lineEnd, 5);
      if (n <= 5) return;
      const targetIdNum = parseHexRange(text, fStart[2]!, fEnd[2]!);
      const timestamp = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
      if (this.livePull && timestamp < this.combatTimeStamp) return;
      if (this.pctPending.size > 0 && timestamp > 0) this.checkPctPending(timestamp);
      if (this.trackedWhm.size > 0 && timestamp > 0) this.updateWhmLilies(timestamp);

      // 更新死亡角色量谱清零
      if (this.trackedDrk.has(targetIdNum) && this.drkMp.get(targetIdNum) !== 0) {
        this.drkMp.set(targetIdNum, 0);
        this.resVersion++;
      }
      if (this.trackedPld.has(targetIdNum) && this.pldGauge.get(targetIdNum) !== 0) {
        this.pldGauge.set(targetIdNum, 0);
        this.resVersion++;
      }
      if (this.trackedSge.has(targetIdNum)) {
        this.sgeStacks.set(targetIdNum, 0);
        this.sgeLastGen.delete(targetIdNum);
        this.resVersion++;
      }
      if (this.trackedSch.has(targetIdNum)) {
        if (this.schStacks.get(targetIdNum) !== 0 || this.schRecitation.get(targetIdNum)) {
          this.schStacks.set(targetIdNum, 0);
          this.schRecitation.delete(targetIdNum);
          this.resVersion++;
        }
      }
      if (this.trackedPct.has(targetIdNum)) {
        this.pctShields.delete(targetIdNum);
        this.pctPending.delete(targetIdNum);
      }
      if (this.trackedWhm.has(targetIdNum)) {
        this.whmLilies.set(targetIdNum, 0);
        this.whmInCombat.set(targetIdNum, false);
        this.whmLastGen.delete(targetIdNum);
        this.resVersion++;
      }
      this.shieldByIdNum.delete(targetIdNum);

      if (this.combatTimeStamp === 0) {
        // 战斗已结束：不写表，只为刚结束的场次记录归属确定的本小队尾部死亡
        const t = this.wipeTailAccepts(timestamp);
        const inWipeParty =
          this.wipePartyIdNumSet.size > 0
            ? this.wipePartyIdNumSet.has(targetIdNum)
            : this.partyIdNumSet.has(targetIdNum);
        if (t && inWipeParty && t.tail.deaths.length < WIPE_TAIL_MAX_ITEMS) {
          const actorId = this.partyIdStrByNum.get(targetIdNum);
          if (actorId) {
            const srcIdNum = parseHexRange(text, fStart[4]!, fEnd[4]!);
            const terrain = srcIdNum === 0xe0000000;
            t.tail.deaths.push({
              actorId,
              actorName: text.slice(fStart[3]!, fEnd[3]!),
              source: terrain ? "" : text.slice(fStart[5]!, fEnd[5]!),
              terrain,
              timestamp,
            });
            this.emitWipe({ kind: "tail-update", encounterKey: t.enc.key });
          }
        }
        return;
      }
      if (!this.partyIdNumSet.has(targetIdNum)) return;

      const srcIdNum = parseHexRange(text, fStart[4]!, fEnd[4]!);
      const isTerrain = srcIdNum === 0xe0000000;
      const enc = this.encounters[0]!;
      const builder = enc.builder;
      const sourceStrIdx = isTerrain
        ? builder.internString(TERRAIN_DEATH_ACTION_CN)
        : builder.internString(text.slice(fStart[5]!, fEnd[5]!));
      const actorIdx = this.getActorIdx(enc, targetIdNum, text, fStart[3]!, fEnd[3]!);
      const actionIdx = builder.internString("Death");
      const actionCNIdx = builder.internString(isTerrain ? TERRAIN_DEATH_ACTION_CN : "死亡");
      const metaPacked = packRowMeta(
        EFFECT_DEATH,
        TYPE_DEATH,
        0,
        (this.isPvP ? ROW_FLAG_PVP : 0) | ROW_FLAG_DEATH,
        0,
        0,
      );

      this.syncRowSkillCtx(enc);

      builder.appendRow(
        timestamp,
        0,
        0,
        0,
        -1,
        0,
        actorIdx,
        actionIdx,
        actionCNIdx,
        sourceStrIdx,
        0,
        metaPacked,
        0,
        0,
        this.currentRosterIdx,
        enc.skillHistory.cooldownEvents.length,
        enc.skillHistory.resourceSnapshots.length - 1,
      );
      this.onRowAppended?.(enc);
      if (
        this.wipeTail?.enc === enc &&
        (this.wipePartyIdNumSet.size === 0 || this.wipePartyIdNumSet.has(targetIdNum))
      ) {
        this.emitWipe({ kind: "tail-update", encounterKey: enc.key });
      }
      return;
    }

    // 260 InCombat
    if (typeCode === 260) {
      const n = scanLineFields(text, lineStart, lineEnd, 3);
      if (n <= 3) return;
      const inACT = text.charCodeAt(fStart[2]!) === 49;
      const inGame = text.charCodeAt(fStart[3]!) === 49;
      const timestamp = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
      if (this.pctPending.size > 0 && timestamp > 0) this.checkPctPending(timestamp);
      if (this.trackedWhm.size > 0 && timestamp > 0) {
        this.updateWhmLilies(timestamp);
        const isCombat = inACT || inGame;
        for (const idNum of this.trackedWhm) {
          if (isCombat) {
            if (!this.whmInCombat.get(idNum)) {
              this.whmInCombat.set(idNum, true);
              this.whmLastGen.set(idNum, timestamp);
            }
          } else if (this.whmInCombat.get(idNum)) {
            this.whmInCombat.set(idNum, false);
            this.whmLastGen.delete(idNum);
          }
        }
      }

      if (inACT || inGame) {
        if (this.combatTimeStamp > 0) return;
        // 新一把开始：旧场次的尾部证据与待显示摘要全部作废
        this.beginWipeTracking();
        const key = text.slice(fStart[1]!, fEnd[1]!);
        const cur = this.encounters[0]!;
        let created = false;
        if (cur.builder.data.count !== 0) {
          const next = this.createEmptyActiveEncounter(key, timestamp);
          this.encounters.unshift(next);
          created = true;
        } else {
          cur.skillHistory = this.createSkillHistorySeed();
          this.currentRosterIdx = -1;
          this.lastCapturedResVersion = -1;
        }
        const active = this.encounters[0]!;
        this.combatTimeStamp = timestamp;
        active.zoneName = this.zoneName;
        active.timestamp = timestamp;
        active.key = key;
        active.builder.data.combatStartMs = timestamp;
        active.builder.data.povId = this.povId;
        if (created) this.onEncounterCreated?.(active);
        return;
      }
      this.stopCombat(timestamp);
      return;
    }

    // 01 ChangeZone
    if (typeCode === 1) {
      const n = scanLineFields(text, lineStart, lineEnd, 3);
      if (n <= 3) return;
      const zoneId = parseHexRange(text, fStart[2]!, fEnd[2]!);
      this.zoneName = text.slice(fStart[3]!, fEnd[3]!);
      const zoneInfo = ZoneInfo[zoneId];
      if (zoneInfo?.name) {
        const cLang = langToCactbotLang(this.options.lang);
        const localized =
          zoneInfo.name[cLang] ?? zoneInfo.name.cn ?? `${zoneInfo.name.en} / ${zoneInfo.name.ja}`;
        if (localized && localized !== "Unknown") this.zoneName = localized;
      }
      this.isPvP = Boolean(zoneInfo && zoneInfo.contentType === ContentType.Pvp);
      this.carryCooldowns.clear();
      this.resetResourceStates();
      const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
      this.stopCombat(ts);
      this.closeWipeTail();
      this.emitWipe({ kind: "cancel", reason: "zone-change" });
      return;
    }

    // 11 PartyList
    if (typeCode === 11) {
      const n = scanLineFields(text, lineStart, lineEnd, 30);
      if (n <= 2) return;
      const partyCount = Math.max(0, parseDecRange(text, fStart[2]!, fEnd[2]!));
      const ids: string[] = [];
      for (let i = 0; i < partyCount; i++) {
        const fIdx = 3 + i;
        if (fIdx < n && fEnd[fIdx]! > fStart[fIdx]!) {
          ids.push(text.slice(fStart[fIdx]!, fEnd[fIdx]!));
        }
      }
      this.partyLogList = ids;
      this.invalidateJobCache();
      return;
    }

    // 02 ChangedPlayer
    if (typeCode === 2) {
      const n = scanLineFields(text, lineStart, lineEnd, 2);
      if (n <= 2) return;
      this.povId = text.slice(fStart[2]!, fEnd[2]!);
      this.povIdNum = parseHexRange(text, fStart[2]!, fEnd[2]!);
      this.invalidateJobCache();
      return;
    }

    // 03 AddedCombatant
    if (typeCode === 3) {
      const n = scanLineFields(text, lineStart, lineEnd, 5);
      if (n <= 5) return;
      const idNum = parseHexRange(text, fStart[2]!, fEnd[2]!);
      // 绝本转阶段/小怪重刷会复用 4000xxxx 实体 ID，生成新实体时立刻失效源名缓存
      if (idNum >= 0) this.encounters[0]?.sourceStrCache.delete(idNum);
      const job = parseHexRange(text, fStart[4]!, fEnd[4]!);
      if (job <= 0) return;
      const idStr = text.slice(fStart[2]!, fEnd[2]!);
      const name = text.slice(fStart[3]!, fEnd[3]!);
      const level = Math.max(0, parseHexRange(text, fStart[5]!, fEnd[5]!));
      const timestamp = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
      const info: EngineEntityInfo = { job, timestamp, name, level };
      this.entitiesMap[idStr] = info;
      if (idNum >= 0) this.entitiesByIdNum.set(idNum, info);
      if (text.charCodeAt(fStart[2]!) === 49) {
        this.invalidateJobCache();
      }
      return;
    }

    // 04 RemovedCombatant
    if (typeCode === 4) {
      const n = scanLineFields(text, lineStart, lineEnd, 2);
      if (n <= 2) return;
      const idNum = parseHexRange(text, fStart[2]!, fEnd[2]!);
      if (idNum >= 0) this.encounters[0]?.sourceStrCache.delete(idNum);
      if (text.charCodeAt(fStart[2]!) !== 49) return;
      const idStr = text.slice(fStart[2]!, fEnd[2]!);
      const existed = idStr in this.entitiesMap;
      if (existed) Reflect.deleteProperty(this.entitiesMap, idStr);
      if (idNum >= 0) {
        this.entitiesByIdNum.delete(idNum);
        this.statusFriendly.delete(idNum);
        this.shieldByIdNum.delete(idNum);
        this.latestHpByIdNum.delete(idNum);
      }
      if (existed || this.partyIdNumSet.has(idNum)) {
        this.invalidateJobCache();
      }
      return;
    }

    // 262 RSVData
    if (typeCode === 262) {
      const n = scanLineFields(text, lineStart, lineEnd, 5);
      if (n <= 5) return;
      const rsvKey = text.slice(fStart[4]!, fEnd[4]!);
      const rsvValue = text.slice(fStart[5]!, fEnd[5]!);
      if (rsvKey && rsvValue) {
        const m = rsvKeyPattern.exec(rsvKey);
        if (m) {
          this.rsvData[Number(m[1])] = rsvValue;
          this.encounters[0]?.abilityCache.clear();
        }
      }
    }
  }
}
