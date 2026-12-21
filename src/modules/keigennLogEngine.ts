import type {
  Encounter,
  EncounterSkillHistory,
  SkillRosterPlayer,
  TailDeathRecord,
} from "@/types/keigennRecord2";
import type { CLang, Lang } from "@/types/lang";
import type { Player } from "@/types/partyPlayer";
import actionChineseRaw from "@/resources/generated/actionChinese.json";
import { ZoneInfo } from "@/resources/zoneInfo";
import { compareSame, getCompareSameSourceIds } from "@/utils/compareSaveAction";
import {
  decodeFlagsPacked,
  isAttackFlagLowByte,
  isHealFlagLowByte,
  isShiftFlagInt,
  parseHexRange,
  unscrambleDamageRange,
} from "@/utils/flags";
import {
  keigennById,
  trackedKeigennEffectIds,
  universalVulnerableEnemyById,
  universalVulnerableFriendlyById,
} from "@/utils/keigenn";
import { formatTimeMs } from "@/utils/time";
import ContentType from "../../cactbot/resources/content_type";
import { JOB_RESOURCE_TRACKER_EFFECT_IDS, JobResourceManager } from "./jobResourceTracker";
import {
  ColumnarTableBuilder,
  EFFECT_BLOCKED,
  EFFECT_DAMAGE_DONE,
  EFFECT_DEATH,
  EFFECT_INSTANT_DEATH,
  EFFECT_HEAL,
  EFFECT_PARRIED,
  isAutoAttackName,
  packRowMeta,
  ROW_FLAG_AA,
  ROW_FLAG_DEATH,
  ROW_FLAG_DOT,
  ROW_FLAG_HEAL,
  ROW_FLAG_PVP,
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
  zoneId?: number;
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

export type { TailDeathRecord };

export interface ActiveEncounterState {
  key: string;
  zoneId?: number;
  durationMs: number;
  readonly duration: string;
  timestamp: number;
  builder: ColumnarTableBuilder;
  skillHistory: EncounterSkillHistory;
  wipeTime?: number;
  tailDeaths: TailDeathRecord[];
  partyMemberIds?: string[];
  abilityCache: Map<
    number,
    { actionIdx: number; actionCNIdx: number; idStrIdx: number; isAA: boolean }
  >;
  sourceStrCache: Map<number, number>;
  effectStrCache: Map<number, number>;
  actorIdxCache: Map<number, number>;
}

export interface WipeSignalEvent {
  command: number;
  timestamp: number;
  encounter: ActiveEncounterState;
}

/** 21/22 伤害行等待 37 结算血量回填 */
interface PendingSeqRow {
  enc: ActiveEncounterState;
  rowIdx: number;
}

const PENDING_SEQ_ROWS_MAX = 256;

const rawActionChinese = actionChineseRaw as unknown as Record<string, string>;
const trackedEffectIdSet = new Set<number>(trackedKeigennEffectIds);
for (const id of JOB_RESOURCE_TRACKER_EFFECT_IDS) {
  trackedEffectIdSet.add(id);
}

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

export function resolveLocalizedZoneName(zoneId: number | undefined, lang: Lang): string {
  if (!zoneId) return "";
  const zoneInfo = ZoneInfo[zoneId];
  if (!zoneInfo?.name) return "";
  const cLang = langToCactbotLang(lang);
  const localized =
    zoneInfo.name[cLang] ?? zoneInfo.name.cn ?? `${zoneInfo.name.en} / ${zoneInfo.name.ja}`;
  return localized && localized !== "Unknown" ? localized : "";
}

const rsvKeyPattern = /^_rsv_(\d+)_/;

export class KeigennLogEngine {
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
  private zoneId: number | undefined;
  private isPvP = false;
  // 脱战后仍保留最近一场供读取，只有进行中的场次接收战斗记录。
  private activeCombat: ActiveEncounterState | undefined;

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

  // 6 职业量谱追踪器（统一复用 JobResourceManager，零 split 直达）
  private resourceManager = new JobResourceManager();
  private lastCapturedResVersion = -1;

  // 场次列表（索引 0 为最新场次）
  private encounters: ActiveEncounterState[] = [];
  private onEncounterCreated?: (enc: ActiveEncounterState) => void;
  private onEncounterFinished?: (enc: ActiveEncounterState) => void;
  private onRowAppended?: (enc: ActiveEncounterState) => void;
  private onRowUpdated?: (enc: ActiveEncounterState) => void;
  private onWipe?: (ev: WipeSignalEvent) => void;
  private isBatchImport = false;
  private lastCombatEndTs = 0;
  private lastEndedEncounter: ActiveEncounterState | undefined;

  constructor(
    trackedSkills: TrackedSkillMeta[],
    callbacks?: {
      onEncounterCreated?: (enc: ActiveEncounterState) => void;
      onEncounterFinished?: (enc: ActiveEncounterState) => void;
      onRowAppended?: (enc: ActiveEncounterState) => void;
      onRowUpdated?: (enc: ActiveEncounterState) => void;
      onWipe?: (ev: WipeSignalEvent) => void;
    },
  ) {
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

  public resetAll() {
    this.activeCombat = undefined;
    this.povId = "";
    this.povIdNum = -1;
    this.partyLogList = [];
    this.entitiesMap = {};
    this.entitiesByIdNum.clear();
    this.partyEventParty = [];
    this.partyEventByIdNum.clear();
    this.rsvData = {};
    this.zoneId = undefined;
    this.isPvP = false;
    this.shieldByIdNum.clear();
    this.latestHpByIdNum.clear();
    this.clearPendingSeqRows();
    this.statusFriendly.clear();
    this.statusEnemy.clear();
    this.carryCooldowns.clear();
    this.clearResourceTrackers();
    this.invalidateJobCache();
    this.lastCombatEndTs = 0;
    this.lastEndedEncounter = undefined;
    this.encounters = [this.createEmptyActiveEncounter("init", -1)];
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
    if (state.zoneId) this.zoneId = state.zoneId;
    this.invalidateJobCache();
  }

  public exportPersistentState(): EnginePersistentState {
    return {
      povId: this.povId,
      partyLogList: this.partyLogList,
      entitiesMap: this.entitiesMap,
      partyEventParty: this.partyEventParty,
      rsvData: this.rsvData,
      zoneId: this.zoneId,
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

  public syncCombatDataFromOverlay(durationStr: string) {
    if (this.activeCombat) return null;

    const parts = durationStr.split(":").map(Number);
    let durationMs = 0;
    if (parts.length === 3) {
      durationMs = (parts[0]! * 3600 + parts[1]! * 60 + parts[2]!) * 1000;
    } else if (parts.length === 2) {
      durationMs = (parts[0]! * 60 + parts[1]!) * 1000;
    }

    const startTime = Date.now() - durationMs;
    return this.startCombat(String(startTime), startTime, durationMs);
  }

  private startCombat(key: string, startTime: number, durationMs = 0) {
    if (!Number.isFinite(startTime) || startTime <= 0 || durationMs < 0) return null;
    this.clearPendingSeqRows();
    this.lastCombatEndTs = 0;
    this.lastEndedEncounter = undefined;
    const cur = this.encounters[0]!;
    let created = false;
    if (cur.builder.data.count !== 0) {
      const next = this.createEmptyActiveEncounter(key, startTime);
      this.encounters.unshift(next);
      created = true;
    } else {
      cur.skillHistory = this.createSkillHistorySeed();
      cur.wipeTime = undefined;
      cur.tailDeaths = [];
      cur.partyMemberIds = undefined;
      this.currentRosterIdx = -1;
      this.lastCapturedResVersion = -1;
    }

    const active = this.encounters[0]!;
    active.zoneId = this.zoneId;
    active.timestamp = startTime;
    active.durationMs = durationMs;
    active.key = key;
    active.builder.data.combatStartMs = startTime;
    active.builder.data.povId = this.povId;
    this.activeCombat = active;
    if (created) this.onEncounterCreated?.(active);
    return active;
  }

  public appendTestRow(): ActiveEncounterState {
    let active = this.encounters[0];
    if (!active || active.key === "init") {
      const now = Date.now();
      active = this.createEmptyActiveEncounter("test", now);
      active.builder.data.combatStartMs = this.activeCombat?.timestamp ?? now;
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
    this.appendEncounterRow(
      "test",
      Date.now(),
      -1,
      actorIdx,
      actionIdx,
      actionCNIdx,
      meta,
      sourceIdx,
      12345,
      50000,
      100000,
      idIdx,
      0.1,
    );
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
        zoneId: e.zoneId,
        duration: e.duration,
        timestamp: e.timestamp,
        formatVersion: 2,
        rowCount: e.builder.data.count,
        columnar: trim ? e.builder.toTrimmedData() : e.builder.data,
        skillHistory: e.skillHistory,
        ...(e.wipeTime !== undefined
          ? {
              wipeTime: e.wipeTime,
              ...(e.tailDeaths.length > 0 ? { tailDeaths: e.tailDeaths.slice() } : {}),
              ...(e.partyMemberIds && e.partyMemberIds.length > 0
                ? { partyMemberIds: e.partyMemberIds.slice() }
                : {}),
            }
          : {}),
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

  public processText(text: string, shouldStop?: () => boolean) {
    this.isBatchImport = true;
    try {
      const len = text.length;
      let pos = 0;
      while (pos < len) {
        let end = text.indexOf("\n", pos);
        if (end === -1) end = len;
        const lineEnd = end > pos && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
        const typeCode = matchHandledTypeCode(text, pos, lineEnd);
        if (typeCode !== -1) {
          this.processLineRange(text, pos, lineEnd, typeCode);
          if (shouldStop?.()) return;
        }
        pos = end + 1;
      }
    } finally {
      this.isBatchImport = false;
    }
  }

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
      zoneId: undefined,
      durationMs: 0,
      get duration() {
        return formatTimeMs(this.durationMs);
      },
      timestamp,
      builder: new ColumnarTableBuilder(timestamp > 0 ? timestamp : 0, this.povId),
      skillHistory: this.createSkillHistorySeed(),
      tailDeaths: [],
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
    this.resourceManager.clear();
  }

  private resetResourceStates() {
    this.resourceManager.reset();
  }

  private handleCooldownReduce = (ownerId: string, skillId: number, reduceMs: number) => {
    const ownerNum = parseHexRange(ownerId, 0, ownerId.length);
    if (ownerNum >= 0) {
      const hist = this.carryCooldowns.get(ownerNum)?.get(skillId);
      if (hist && hist.length > 0) {
        hist[hist.length - 1] = hist[hist.length - 1]! - reduceMs;
      }
    }
    this.activeCombat?.skillHistory.cooldownEvents.push([ownerId, skillId, reduceMs, 1]);
  };

  private invalidateJobCache() {
    this.jobDupCache.clear();
    this.currentRosterIdx = -1;
    const active = this.encounters[0];
    if (active) active.actorIdxCache.clear();

    this.partyIdNumSet.clear();
    this.partyIdStrByNum.clear();
    if (this.povIdNum >= 0) {
      this.partyIdNumSet.add(this.povIdNum);
      this.partyIdStrByNum.set(this.povIdNum, this.povId);
    }
    for (let i = 0; i < this.partyLogList.length; i++) {
      const id = this.partyLogList[i]!;
      const num = parseHexRange(id, 0, id.length);
      if (num >= 0) {
        this.partyIdNumSet.add(num);
        this.partyIdStrByNum.set(num, id);
      }
    }
    for (let i = 0; i < this.partyEventParty.length; i++) {
      const p = this.partyEventParty[i]!;
      const num = parseHexRange(p.id, 0, p.id.length);
      if (num >= 0) {
        this.partyIdNumSet.add(num);
        this.partyIdStrByNum.set(num, p.id);
      }
    }

    // 同步 6 职业追踪器成员集合
    const partyByJob = new Map<number, string[]>();
    for (const idNum of this.partyIdNumSet) {
      const ev = this.partyEventByIdNum.get(idNum);
      const ent = this.entitiesByIdNum.get(idNum);
      const useEnt = (ent?.timestamp ?? 0) > (ev?.timestamp ?? 0);
      const job = useEnt ? (ent?.job ?? ev?.job ?? 0) : (ev?.job ?? ent?.job ?? 0);
      if (job > 0) {
        const idStr = this.partyIdStrByNum.get(idNum) ?? idNum.toString(16).toUpperCase();
        let list = partyByJob.get(job);
        if (!list) {
          list = [];
          partyByJob.set(job, list);
        }
        list.push(idStr);
      }
    }
    this.resourceManager.updateParty(partyByJob);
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

    const resVer = this.resourceManager.getStateVersion();
    if (resVer !== this.lastCapturedResVersion || sh.resourceSnapshots.length === 0) {
      sh.resourceSnapshots.push(this.resourceManager.captureSnapshot());
      this.lastCapturedResVersion = resVer;
    }
  }

  // 直接传递列值，批量导入时无需为每条记录构造中间对象。
  private appendEncounterRow(
    kind: "ability" | "tick" | "death" | "test",
    timestamp: number,
    targetIdNum: number,
    actorIdx: number,
    actionIdx: number,
    actionCNIdx: number,
    metaPacked: number,
    sourceStrIdx: number,
    amount = 0,
    currentHp = 0,
    maxHp = 0,
    idStrIdx = 0,
    reduction = 0,
    kOffset = 0,
    kCount = 0,
    seqNum = -1,
  ) {
    const enc = kind === "test" ? this.encounters[0] : this.activeCombat;
    if (!enc) return;
    const withSkills = kind === "ability" || kind === "death";
    if (withSkills) this.syncRowSkillCtx(enc);
    const syncedHp =
      kind === "ability" || kind === "tick" ? (this.latestHpByIdNum.get(targetIdNum) ?? -1) : -1;
    const rowIdx = enc.builder.appendRow(
      timestamp,
      amount,
      currentHp,
      maxHp,
      syncedHp,
      reduction,
      actorIdx,
      actionIdx,
      actionCNIdx,
      sourceStrIdx,
      idStrIdx,
      metaPacked,
      kOffset,
      kCount,
      withSkills ? this.currentRosterIdx : -1,
      withSkills ? enc.skillHistory.cooldownEvents.length : 0,
      withSkills ? enc.skillHistory.resourceSnapshots.length - 1 : -1,
    );
    if (seqNum >= 0) this.putPendingSeqRow(seqNum, targetIdNum, { enc, rowIdx });
    if (kind !== "test") this.advanceDuration(enc, timestamp);
    this.onRowAppended?.(enc);
  }

  private advanceDuration(enc: ActiveEncounterState, timestamp: number) {
    const elapsed = timestamp - enc.timestamp;
    if (Number.isFinite(elapsed) && elapsed > enc.durationMs) enc.durationMs = elapsed;
  }

  /** 解析当前本小队成员 ID（优先 PartyChanged.inParty，回退 11 行所属 8 人切片，兼容离线导入） */
  private resolveOwnPartyMemberIds(): string[] | undefined {
    if (this.partyEventParty.length > 0) {
      const ids = this.partyEventParty.filter((p) => p.inParty && p.id).map((p) => p.id);
      if (ids.length > 0) return ids;
    }
    if (this.partyLogList.length > 0) {
      if (this.partyLogList.length <= 8) return this.partyLogList.slice();
      const povIdx = this.povId ? this.partyLogList.indexOf(this.povId) : -1;
      const start = povIdx >= 0 ? Math.floor(povIdx / 8) * 8 : 0;
      return this.partyLogList.slice(start, start + 8);
    }
    return undefined;
  }

  private stopCombat(timestamp: number) {
    const active = this.activeCombat;
    if (!active) return;
    this.advanceDuration(active, timestamp);
    this.activeCombat = undefined;
    this.lastCombatEndTs = timestamp;
    this.lastEndedEncounter = active;
    this.statusFriendly.clear();
    this.statusEnemy.clear();
    this.shieldByIdNum.clear();
    this.latestHpByIdNum.clear();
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

  private processLineRange(text: string, lineStart: number, lineEnd: number, typeCode: number) {
    // 33 ActorControl (Wipe)
    if (typeCode === 33) {
      const n = scanLineFields(text, lineStart, lineEnd, 3);
      if (n > 3) {
        const cmdS = fStart[3]!;
        const cmdE = fEnd[3]!;
        if (cmdE - cmdS === 8 && text.charCodeAt(cmdS) === 52) {
          // 仅比对 40000003 / 40000010 / 4000000F，绝不越过 lineEnd 扫描全文
          const cmd = parseHexRange(text, cmdS, cmdE);
          if (cmd === 0x40000003 || cmd === 0x40000010 || cmd === 0x4000000f) {
            this.resetResourceStates();
            this.carryCooldowns.clear();
            this.shieldByIdNum.clear();
            this.latestHpByIdNum.clear();
            this.statusFriendly.clear();
            this.statusEnemy.clear();
            const enc = this.activeCombat ?? this.lastEndedEncounter;
            this.activeCombat?.skillHistory.cooldownEvents.push(["", 0, 0, 2]);
            if (cmd === 0x40000003) {
              this.clearPendingSeqRows();
              this.lastCombatEndTs = 0;
              this.lastEndedEncounter = undefined;
            } else if (
              enc &&
              enc.key !== "init" &&
              enc.builder.data.count > 0 &&
              enc.wipeTime === undefined
            ) {
              const timestamp = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
              enc.wipeTime = timestamp;
              enc.partyMemberIds = this.resolveOwnPartyMemberIds();
              if (!this.isBatchImport && this.onWipe) {
                this.onWipe({
                  command: cmd,
                  timestamp,
                  encounter: enc,
                });
              }
            }
          }
        }
      }
      return;
    }

    // 37 EffectResult
    if (typeCode === 37) {
      const n = scanLineFields(text, lineStart, lineEnd, 9);
      if (this.resourceManager.hasPendingTimeCheck() && n > 1) {
        const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
        if (ts > 0) this.resourceManager.tick(ts, this.handleCooldownReduce);
      }
      if (n <= 5 || text.charCodeAt(fStart[2]!) !== 49) return;
      const targetIdNum = parseHexRange(text, fStart[2]!, fEnd[2]!);
      if (targetIdNum < 0) return;
      if (n > 9 && fEnd[9]! > fStart[9]!) {
        const shield = parseDecRange(text, fStart[9]!, fEnd[9]!);
        if (shield >= 0) this.shieldByIdNum.set(targetIdNum, shield);
      }
      const hp = parseDecRange(text, fStart[5]!, fEnd[5]!);
      if (hp >= 0) {
        this.latestHpByIdNum.set(targetIdNum, hp);
        if (fEnd[4]! > fStart[4]!) {
          const seqNum = parseHexRange(text, fStart[4]!, fEnd[4]!);
          if (seqNum >= 0) {
            const matched = this.takePendingSeqRow(seqNum, targetIdNum);
            if (matched) {
              matched.enc.builder.setSettledHp(matched.rowIdx, hp);
              this.onRowUpdated?.(matched.enc);
            }
          }
        }
      }
      return;
    }

    // 38 StatusEffect (Shield & HP)
    if (typeCode === 38) {
      const n = scanLineFields(text, lineStart, lineEnd, 9);
      if (this.resourceManager.hasPendingTimeCheck() && n > 1) {
        const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
        if (ts > 0) this.resourceManager.tick(ts, this.handleCooldownReduce);
      }
      if (n <= 9 || text.charCodeAt(fStart[2]!) !== 49) return;
      const targetIdNum = parseHexRange(text, fStart[2]!, fEnd[2]!);
      if (targetIdNum < 0) return;
      const shield = parseDecRange(text, fStart[9]!, fEnd[9]!);
      if (shield >= 0) this.shieldByIdNum.set(targetIdNum, shield);
      if (this.activeCombat) {
        const hp = parseDecRange(text, fStart[5]!, fEnd[5]!);
        if (hp >= 0) this.latestHpByIdNum.set(targetIdNum, hp);
      }
      return;
    }

    // 39 NetworkUpdateHP
    if (typeCode === 39) {
      const hasHpTracker = this.resourceManager.hasHpTrackers();
      const hasPending = this.resourceManager.hasPendingTimeCheck();
      if (!this.activeCombat && !hasHpTracker && !hasPending) return;
      const n = scanLineFields(text, lineStart, lineEnd, 6);
      if (hasPending && n > 1) {
        const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
        if (ts > 0) this.resourceManager.tick(ts, this.handleCooldownReduce);
      }
      if (n <= 4 || text.charCodeAt(fStart[2]!) !== 49) return;
      const targetIdNum = parseHexRange(text, fStart[2]!, fEnd[2]!);
      if (targetIdNum < 0) return;
      if (hasHpTracker && n > 6) {
        const targetIdStr = this.partyIdStrByNum.get(targetIdNum);
        if (targetIdStr && this.resourceManager.isTrackedPlayer(targetIdStr)) {
          const mp = parseDecRange(text, fStart[6]!, fEnd[6]!);
          if (mp >= 0) this.resourceManager.handleMpUpdate(targetIdStr, mp);
        }
      }
      if (this.activeCombat) {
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
      if (this.resourceManager.hasPendingTimeCheck()) {
        const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
        if (ts > 0) this.resourceManager.tick(ts, this.handleCooldownReduce);
      }
      if (effectIdNum < 0 || !trackedEffectIdSet.has(effectIdNum)) return;
      n = scanLineFieldsFrom(text, n, lineEnd, 9);
      if (n <= 9) return;

      const targetChar = text.charCodeAt(fStart[7]!);
      if (targetChar !== 49 && targetChar !== 52) return;
      const isFriendlyTarget = targetChar === 49;
      const targetIdNum = parseHexRange(text, fStart[7]!, fEnd[7]!);
      if (targetIdNum < 0) return;

      const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
      const durMs = parseFloatMsRange(text, fStart[4]!, fEnd[4]!);

      // 学者秘策与绘灵法师涂层追踪（统一交给 JobResourceManager）
      if (isFriendlyTarget && this.resourceManager.hasEffectTrackers()) {
        const targetIdStr = this.partyIdStrByNum.get(targetIdNum);
        if (targetIdStr && this.resourceManager.isTrackedPlayer(targetIdStr)) {
          this.resourceManager.handleGainEffect(targetIdStr, effectIdNum, ts, durMs);
        }
      }

      const staticK = keigennById.get(effectIdNum);
      let isUniversal = false;
      if (staticK) {
        if (isFriendlyTarget !== staticK.isFriendly) return;
      } else {
        const isVuln = isFriendlyTarget
          ? universalVulnerableFriendlyById.has(effectIdNum)
          : universalVulnerableEnemyById.has(effectIdNum);
        if (!isVuln) return;
        isUniversal = true;
      }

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
        canStack: isUniversal ? true : Boolean(staticK!.canStack),
        perfPhysics: isUniversal ? 1 : staticK!.performance.physics,
        perfMagic: isUniversal ? 1 : staticK!.performance.magic,
        perfDarkness: isUniversal ? 1 : staticK!.performance.darkness,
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
      if (this.resourceManager.hasPendingTimeCheck()) {
        const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
        if (ts > 0) this.resourceManager.tick(ts, this.handleCooldownReduce);
      }
      if (effectIdNum < 0 || !trackedEffectIdSet.has(effectIdNum)) return;
      n = scanLineFieldsFrom(text, n, lineEnd, 8);
      if (n <= 8) return;

      const targetChar = text.charCodeAt(fStart[7]!);
      if (targetChar === 49) {
        const targetIdNum = parseHexRange(text, fStart[7]!, fEnd[7]!);
        if (targetIdNum < 0) return;
        this.statusFriendly.get(targetIdNum)?.delete(effectIdNum);

        if (this.resourceManager.hasEffectTrackers()) {
          const targetIdStr = this.partyIdStrByNum.get(targetIdNum);
          if (targetIdStr && this.resourceManager.isTrackedPlayer(targetIdStr)) {
            const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
            this.resourceManager.handleLoseEffect(
              targetIdStr,
              effectIdNum,
              ts,
              this.handleCooldownReduce,
            );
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
      const hasAnyTracker = this.resourceManager.hasActiveTrackers();
      const enc = this.activeCombat;
      if (!enc && !hasAnyTracker) return;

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
      const sourceIdStr = srcChar === 49 ? this.partyIdStrByNum.get(sourceIdNum) : undefined;
      const isTrackedSource = Boolean(
        sourceIdStr && this.resourceManager.isTrackedPlayer(sourceIdStr),
      );
      const hasPending = this.resourceManager.hasPendingTimeCheck();

      if (!targetIsParty && !isTrackedSkill && !isTrackedSource && !hasPending) {
        return;
      }

      const timestamp = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
      if (timestamp > 0) this.resourceManager.tick(timestamp, this.handleCooldownReduce);

      if (isTrackedSource && sourceIdStr) {
        let currentMp: number | undefined;
        if (this.resourceManager.needsFullAbilityFields(sourceIdStr)) {
          fullCount = scanLineFieldsFrom(text, fullCount, lineEnd, 46);
          if (fullCount > 36) {
            const mp = parseDecRange(text, fStart[36]!, fEnd[36]!);
            if (mp >= 0) currentMp = mp;
          }
        }
        this.resourceManager.handleAbility(sourceIdStr, abilityIdDec, timestamp, currentMp);
      }

      if (!enc) return;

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
          enc.skillHistory.cooldownEvents.push([ownerId, groupId, timestamp, 0]);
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
        if (isShiftFlagInt(flagInt)) {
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
      const isHealFlag = isHealFlagLowByte(lowByte);
      const isAttackFlag = !isHealFlag && isAttackFlagLowByte(lowByte);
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
          action = text.slice(abS, abE);
          // 仅当中文表无译名或译名确认为平 A 时才将 unknown_ 归一化为「攻击」，避免误伤已收录技能
          if (action.includes("unknown_") && (!hasCn || isAutoAttackName(cn!))) {
            action = action.replace(/unknown_.*/, "攻击");
          }
        }
        const actionCN = hasCn ? cn! : action;
        abMeta = {
          actionIdx: builder.internString(action),
          actionCNIdx: builder.internString(actionCN),
          idStrIdx: builder.internString(text.slice(fStart[4]!, fEnd[4]!)),
          isAA: isAutoAttackName(action) || isAutoAttackName(actionCN),
        };
        // 含 _rsv_ 且未命中字典时不缓存，等待后续 262 补齐
        if (!action.startsWith("rsv_")) {
          enc.abilityCache.set(abilityIdDec, abMeta);
        }
      }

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
      const calcReduction = !isHeal && effectCode !== EFFECT_INSTANT_DEATH && effectCode !== 1;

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

      const seqNum =
        fullCount > 44 && fEnd[44]! > fStart[44]!
          ? parseHexRange(text, fStart[44]!, fEnd[44]!)
          : -1;
      this.appendEncounterRow(
        "ability",
        timestamp,
        targetIdNum,
        actorIdx,
        abMeta.actionIdx,
        abMeta.actionCNIdx,
        metaPacked,
        sourceStrIdx,
        amount,
        currentHp,
        maxHp,
        idStrIdx,
        reduction,
        kOffset,
        kCount,
        seqNum,
      );
      return;
    }

    // 24 NetworkDoT / HoT
    if (typeCode === 24) {
      const n = scanLineFields(text, lineStart, lineEnd, 8);
      if (this.resourceManager.hasPendingTimeCheck() && n > 1) {
        const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
        if (ts > 0) this.resourceManager.tick(ts, this.handleCooldownReduce);
      }
      const enc = this.activeCombat;
      if (!enc || n <= 8 || text.charCodeAt(fStart[2]!) !== 49) return;
      const targetIdNum = parseHexRange(text, fStart[2]!, fEnd[2]!);
      if (!this.partyIdNumSet.has(targetIdNum)) return;

      const wS = fStart[4]!;
      const wE = fEnd[4]!;
      if (wE - wS !== 3) return;
      const w0 = text.charCodeAt(wS);
      const isHoT = w0 === 72 && text.charCodeAt(wS + 1) === 111 && text.charCodeAt(wS + 2) === 84;
      const isDoT =
        !isHoT && w0 === 68 && text.charCodeAt(wS + 1) === 111 && text.charCodeAt(wS + 2) === 84;
      if (!isHoT && !isDoT) return;

      const effectIdNum = parseHexRange(text, fStart[5]!, fEnd[5]!);
      const isMicrocosmos = isHoT && effectIdNum === 0xa9e;
      const amount = Math.max(0, parseHexRange(text, fStart[6]!, fEnd[6]!));
      const timestamp = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
      const currentHp = Math.max(0, parseDecRange(text, fStart[7]!, fEnd[7]!));
      const maxHp = Math.max(0, parseDecRange(text, fStart[8]!, fEnd[8]!));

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
      this.appendEncounterRow(
        "tick",
        timestamp,
        targetIdNum,
        actorIdx,
        actionIdx,
        actionCNIdx,
        metaPacked,
        0,
        amount,
        currentHp,
        maxHp,
      );
      return;
    }

    // 25 WasDefeated (Death)
    if (typeCode === 25) {
      const n = scanLineFields(text, lineStart, lineEnd, 5);
      if (n <= 5) return;
      const targetIdNum = parseHexRange(text, fStart[2]!, fEnd[2]!);
      const timestamp = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
      if (timestamp > 0) this.resourceManager.tick(timestamp, this.handleCooldownReduce);

      // 更新死亡角色量谱清零
      const targetIdStr = this.partyIdStrByNum.get(targetIdNum);
      if (targetIdStr && this.resourceManager.isTrackedPlayer(targetIdStr)) {
        this.resourceManager.handleDeath(targetIdStr);
      }
      this.shieldByIdNum.delete(targetIdNum);

      if (!this.partyIdNumSet.has(targetIdNum)) return;
      const enc = this.activeCombat;
      if (!enc) {
        const tailEnc = this.lastEndedEncounter;
        if (
          tailEnc &&
          this.lastCombatEndTs > 0 &&
          timestamp >= this.lastCombatEndTs &&
          timestamp - this.lastCombatEndTs <= 3000 &&
          tailEnc.tailDeaths.length < 32
        ) {
          const srcIdNum = parseHexRange(text, fStart[4]!, fEnd[4]!);
          const isTerrain = srcIdNum === 0xe0000000;
          tailEnc.tailDeaths.push({
            actorId: text.slice(fStart[2]!, fEnd[2]!),
            actorName: text.slice(fStart[3]!, fEnd[3]!),
            source: isTerrain ? "" : text.slice(fStart[5]!, fEnd[5]!),
            terrain: isTerrain,
            timestamp,
          });
          if (!this.isBatchImport) this.onRowUpdated?.(tailEnc);
        }
        return;
      }

      const srcIdNum = parseHexRange(text, fStart[4]!, fEnd[4]!);
      const isTerrain = srcIdNum === 0xe0000000;
      const builder = enc.builder;
      const sourceStrIdx = isTerrain
        ? builder.internString("地形杀")
        : builder.internString(text.slice(fStart[5]!, fEnd[5]!));
      const actorIdx = this.getActorIdx(enc, targetIdNum, text, fStart[3]!, fEnd[3]!);
      const actionIdx = builder.internString("Death");
      const actionCNIdx = builder.internString(isTerrain ? "地形杀" : "死亡");
      const metaPacked = packRowMeta(
        EFFECT_DEATH,
        TYPE_DEATH,
        0,
        (this.isPvP ? ROW_FLAG_PVP : 0) | ROW_FLAG_DEATH,
        0,
        0,
      );

      this.appendEncounterRow(
        "death",
        timestamp,
        targetIdNum,
        actorIdx,
        actionIdx,
        actionCNIdx,
        metaPacked,
        sourceStrIdx,
      );
      return;
    }

    // 260 InCombat
    if (typeCode === 260) {
      const n = scanLineFields(text, lineStart, lineEnd, 3);
      if (n <= 3) return;
      const inACT = text.charCodeAt(fStart[2]!) === 49;
      const inGame = text.charCodeAt(fStart[3]!) === 49;
      const timestamp = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
      if (timestamp > 0) {
        this.resourceManager.tick(timestamp, this.handleCooldownReduce);
        this.resourceManager.handleCombat(inACT || inGame, timestamp);
      }

      if (inACT || inGame) {
        if (this.activeCombat) return;
        this.startCombat(text.slice(fStart[1]!, fEnd[1]!), timestamp);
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
      this.zoneId = Number.isFinite(zoneId) && zoneId > 0 ? zoneId : undefined;
      const zoneInfo = ZoneInfo[zoneId];
      this.isPvP = Boolean(zoneInfo && zoneInfo.contentType === ContentType.Pvp);
      this.carryCooldowns.clear();
      this.resetResourceStates();
      this.clearPendingSeqRows();
      const ts = this.parseTimestampRange(text, fStart[1]!, fEnd[1]!);
      this.stopCombat(ts);
      this.lastCombatEndTs = 0;
      this.lastEndedEncounter = undefined;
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
