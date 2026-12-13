import type { Job, Role } from "../../cactbot/types/job";
import type { FFIcon as Icon } from "../types/fflogs";
import { globalLocale } from "@/composables/useLang";
import classJobData from "@/resources/generated/classJob.json";

const iconToJobEnum: Record<Icon, number> = {
  NONE: 0,
  Gladiator: 1,
  Pugilist: 2,
  Marauder: 3,
  Lancer: 4,
  Archer: 5,
  Conjurer: 6,
  Thaumaturge: 7,
  Carpenter: 8,
  Blacksmith: 9,
  Armorer: 10,
  Goldsmith: 11,
  Leatherworker: 12,
  Weaver: 13,
  Alchemist: 14,
  Culinarian: 15,
  Miner: 16,
  Botanist: 17,
  Fisher: 18,
  Paladin: 19,
  Monk: 20,
  Warrior: 21,
  Dragoon: 22,
  Bard: 23,
  WhiteMage: 24,
  BlackMage: 25,
  Arcanist: 26,
  Summoner: 27,
  Scholar: 28,
  Rogue: 29,
  Ninja: 30,
  Machinist: 31,
  DarkKnight: 32,
  Astrologian: 33,
  Samurai: 34,
  RedMage: 35,
  BlueMage: 36,
  Gunbreaker: 37,
  Dancer: 38,
  Reaper: 39,
  Sage: 40,
  Viper: 41,
  Pictomancer: 42,
};

const nameToJobEnum: Record<Job, number> = {
  NONE: 0,
  GLA: 1,
  PGL: 2,
  MRD: 3,
  LNC: 4,
  ARC: 5,
  CNJ: 6,
  THM: 7,
  CRP: 8,
  BSM: 9,
  ARM: 10,
  GSM: 11,
  LTW: 12,
  WVR: 13,
  ALC: 14,
  CUL: 15,
  MIN: 16,
  BTN: 17,
  FSH: 18,
  PLD: 19,
  MNK: 20,
  WAR: 21,
  DRG: 22,
  BRD: 23,
  WHM: 24,
  BLM: 25,
  ACN: 26,
  SMN: 27,
  SCH: 28,
  ROG: 29,
  NIN: 30,
  MCH: 31,
  DRK: 32,
  AST: 33,
  SAM: 34,
  RDM: 35,
  BLU: 36,
  GNB: 37,
  DNC: 38,
  RPR: 39,
  SGE: 40,
  VPR: 41,
  PCT: 42,
  BST: 43,
};

const baseJob = [
  "GLA", // 剑术师
  "MRD", // 斧术师
  "CNJ", // 幻术师
  "ROG", // 双剑师
  "PGL", // 格斗家
  "LNC", // 枪术师
  "ARC", // 弓箭手
  "ACN", // 秘术师
  "THM", // 咒术师
];

const baseJobEnumConverted: Record<number, number> = {
  1: 19, // 剑术师 - 骑士
  3: 21, // 斧术师 - 战士
  6: 24, // 幻术师 - 白魔法师
  29: 30, // 双剑师 - 忍者
  2: 20, // 格斗家 - 武僧
  4: 22, // 枪术师 - 龙骑士
  5: 23, // 弓箭手 - 吟游诗人
  26: 27, // 秘术师 - 召唤师
  7: 25, // 咒术师 - 黑魔法师
} as const;

type ShortLangKey = "cn" | "tc" | "ja" | "en";

interface ClassJobLocaleEntry {
  en: string;
  ja: string;
  cn: string;
  tc: string;
  abbr: string;
  simple1: Record<ShortLangKey, string>;
  simple2: Record<ShortLangKey, string>;
}

const nameToFullName = classJobData as Record<Job, ClassJobLocaleEntry>;

function resolveShortLang(lang?: string): ShortLangKey {
  const raw = (lang ?? globalLocale.value ?? "zhCn").toLowerCase();
  if (raw.startsWith("ja")) return "ja";
  if (raw.startsWith("en")) return "en";
  if (raw === "zhtw" || raw.includes("tw") || raw.includes("hk") || raw.includes("hant")) {
    return "tc";
  }
  return "cn";
}
const allJobs = Object.keys(nameToJobEnum) as Job[];
const allIcons = Object.keys(iconToJobEnum) as Icon[];
const allRoles = ["tank", "healer", "dps", "crafter", "gatherer", "none"] as Role[];

const tankJobs: Job[] = ["GLA", "PLD", "MRD", "WAR", "DRK", "GNB"];
const healerJobs: Job[] = ["CNJ", "WHM", "SCH", "AST", "SGE"];
const meleeDpsJobs: Job[] = ["PGL", "MNK", "LNC", "DRG", "ROG", "NIN", "SAM", "RPR", "VPR"];
const rangedDpsJobs: Job[] = ["ARC", "BRD", "DNC", "MCH"];
const casterDpsJobs: Job[] = ["BLU", "RDM", "BLM", "SMN", "ACN", "THM", "PCT"];
const dpsJobs: Job[] = [...meleeDpsJobs, ...rangedDpsJobs, ...casterDpsJobs];
const battleJobs: Job[] = [
  ...tankJobs,
  ...healerJobs,
  ...meleeDpsJobs,
  ...rangedDpsJobs,
  ...casterDpsJobs,
];
const battleJobs2: Job[] = [
  ...tankJobs,
  ...healerJobs,
  ...meleeDpsJobs,
  ...rangedDpsJobs,
  ...casterDpsJobs,
  "NONE",
];

const craftingJobs: Job[] = ["CRP", "BSM", "ARM", "GSM", "LTW", "WVR", "ALC", "CUL"];
const gatheringJobs: Job[] = ["MIN", "BTN", "FSH"];

const stunJobs: Job[] = ["BLU", ...tankJobs, ...meleeDpsJobs];
const silenceJobs: Job[] = ["BLU", ...tankJobs, ...rangedDpsJobs];
const sleepJobs: Job[] = [...casterDpsJobs, ...healerJobs];
const feintJobs: Job[] = [...meleeDpsJobs];
const addleJobs: Job[] = [...casterDpsJobs];
const cleanseJobs: Job[] = ["BLU", "BRD", ...healerJobs];
const slowJobs: Job[] = [...tankJobs, ...meleeDpsJobs, ...rangedDpsJobs];
const heavyJobs: Job[] = [...rangedDpsJobs];
const bindJobs: Job[] = [...rangedDpsJobs];

const jobToRoleMap: Map<Job, Role> = (() => {
  const addToMap = (map: Map<Job, Role>, jobs: Job[], role: Role) => {
    for (const job of jobs) map.set(job, role);
  };

  const map: Map<Job, Role> = new Map([["NONE", "none"]]);
  addToMap(map, tankJobs, "tank");
  addToMap(map, healerJobs, "healer");
  addToMap(map, dpsJobs, "dps");
  addToMap(map, craftingJobs, "crafter");
  addToMap(map, gatheringJobs, "gatherer");

  return map;
})();

const jobEnumToJobMap = new Map<number, Job>();
for (const job of allJobs) {
  jobEnumToJobMap.set(nameToJobEnum[job], job);
}
const jobEnumToIconMap = new Map<number, Icon>();
for (const icon of allIcons) {
  jobEnumToIconMap.set(iconToJobEnum[icon], icon);
}

const Util = {
  jobEnumToJob: (id: number) => jobEnumToJobMap.get(id) ?? "NONE",
  jobEnumToIcon: (id: number) => jobEnumToIconMap.get(id) ?? "NONE",
  jobToJobEnum: (job: Job) => nameToJobEnum[job],
  jobToRole: (job: Job) => {
    const role = jobToRoleMap.get(job);
    return role ?? "none";
  },
  getAllRoles: (): readonly Role[] => allRoles,
  isTankJob: (job: Job) => tankJobs.includes(job),
  isHealerJob: (job: Job) => healerJobs.includes(job),
  isMeleeDpsJob: (job: Job) => meleeDpsJobs.includes(job),
  isRangedDpsJob: (job: Job) => rangedDpsJobs.includes(job),
  isCasterDpsJob: (job: Job) => casterDpsJobs.includes(job),
  isDpsJob: (job: Job) => dpsJobs.includes(job),
  isCraftingJob: (job: Job) => craftingJobs.includes(job),
  isGatheringJob: (job: Job) => gatheringJobs.includes(job),
  isCombatJob: (job: Job) => {
    return !craftingJobs.includes(job) && !gatheringJobs.includes(job);
  },
  canStun: (job: Job) => stunJobs.includes(job),
  canSilence: (job: Job) => silenceJobs.includes(job),
  canSleep: (job: Job) => sleepJobs.includes(job),
  canCleanse: (job: Job) => cleanseJobs.includes(job),
  canFeint: (job: Job) => feintJobs.includes(job),
  canAddle: (job: Job) => addleJobs.includes(job),
  canSlow: (job: Job) => slowJobs.includes(job),
  canHeavy: (job: Job) => heavyJobs.includes(job),
  canBind: (job: Job) => bindJobs.includes(job),
  getAllJobs: (): readonly Job[] => allJobs,
  getBattleJobs: (): readonly Job[] => battleJobs,
  getBattleJobs2: (): readonly Job[] => battleJobs2,
  getBattleJobs3: (): readonly Job[] => battleJobs.filter((v) => !baseJob.includes(v)),
  jobToFullName: (job: Job, lang?: string) => {
    const entry = nameToFullName[job] ?? nameToFullName.NONE;
    const key = resolveShortLang(lang);
    return {
      en: entry.en,
      ja: entry.ja,
      cn: entry.cn,
      tc: entry.tc,
      abbr: entry.abbr,
      simple1: entry.simple1[key],
      simple2: entry.simple2[key],
    };
  },
  iconToJobEnum: (icon: Icon) => {
    return iconToJobEnum[icon] ?? 0;
  },
  baseJobEnumConverted: (jobEnum: number): number => {
    return baseJobEnumConverted[jobEnum] ?? jobEnum;
  },
  isBaseJob: (job: Job) => baseJob.includes(job),
};

export default Util;
