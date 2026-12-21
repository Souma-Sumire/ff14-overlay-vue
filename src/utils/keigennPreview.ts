import type {
  AmountDetailData,
  DeathRecapRow,
  DeathRecapSummary,
  KeySkillSnapshot,
  Scope,
} from "@/types/keigennRecord2";
import { DEFAULT_JOB_SORT_ORDER } from "@/resources/jobSortOrder";
import { idToSrc } from "@/utils/dynamicValue";
import { getKeigenn } from "@/utils/keigenn";
import Util from "@/utils/util";
import { getIconSrcByFullIcon, rerouteImgSrc } from "@/utils/xivapi";

interface PreviewSkillSeed {
  id: number;
  ownerId: string;
  ownerJob: number;
  scope: Scope;
  isSingle?: boolean;
  recast1000ms: number;
  recastLeft: number;
  ready: boolean;
  chargesReady?: number;
  maxCharges?: number;
}

const PREVIEW_TARGET_ID = "preview-gnb";

const PREVIEW_SKILL_SEEDS: PreviewSkillSeed[] = [
  // GNB (目标)
  {
    id: 16160,
    ownerId: "preview-gnb",
    ownerJob: 37,
    scope: "party",
    recast1000ms: 90,
    recastLeft: 0,
    ready: true,
  },
  {
    id: 7535,
    ownerId: "preview-gnb",
    ownerJob: 37,
    scope: "party",
    recast1000ms: 60,
    recastLeft: 18,
    ready: false,
  },
  {
    id: 25758,
    ownerId: "preview-gnb",
    ownerJob: 37,
    scope: "self",
    isSingle: true,
    recast1000ms: 25,
    recastLeft: 12,
    ready: false,
  },
  {
    id: 7531,
    ownerId: "preview-gnb",
    ownerJob: 37,
    scope: "self",
    recast1000ms: 90,
    recastLeft: 35,
    ready: false,
  },
  {
    id: 36935,
    ownerId: "preview-gnb",
    ownerJob: 37,
    scope: "self",
    recast1000ms: 120,
    recastLeft: 0,
    ready: true,
  },
  // PLD
  {
    id: 3540,
    ownerId: "preview-pld",
    ownerJob: 19,
    scope: "party",
    recast1000ms: 90,
    recastLeft: 0,
    ready: true,
  },
  {
    id: 7385,
    ownerId: "preview-pld",
    ownerJob: 19,
    scope: "party",
    recast1000ms: 120,
    recastLeft: 42,
    ready: false,
  },
  {
    id: 7535,
    ownerId: "preview-pld",
    ownerJob: 19,
    scope: "party",
    recast1000ms: 60,
    recastLeft: 0,
    ready: true,
  },
  {
    id: 7382,
    ownerId: "preview-pld",
    ownerJob: 19,
    scope: "other",
    recast1000ms: 10,
    recastLeft: 5,
    ready: false,
  },
  // WHM
  {
    id: 16536,
    ownerId: "preview-whm",
    ownerJob: 24,
    scope: "party",
    recast1000ms: 120,
    recastLeft: 64,
    ready: false,
  },
  {
    id: 25862,
    ownerId: "preview-whm",
    ownerJob: 24,
    scope: "party",
    recast1000ms: 180,
    recastLeft: 0,
    ready: true,
  },
  {
    id: 7433,
    ownerId: "preview-whm",
    ownerJob: 24,
    scope: "party",
    recast1000ms: 60,
    recastLeft: 0,
    ready: true,
  },
  {
    id: 3570,
    ownerId: "preview-whm",
    ownerJob: 24,
    scope: "other",
    isSingle: true,
    recast1000ms: 60,
    recastLeft: 28,
    ready: false,
  },
  {
    id: 7432,
    ownerId: "preview-whm",
    ownerJob: 24,
    scope: "other",
    isSingle: true,
    recast1000ms: 30,
    recastLeft: 11,
    ready: true,
    chargesReady: 1,
    maxCharges: 2,
  },
  // SCH
  {
    id: 25868,
    ownerId: "preview-sch",
    ownerJob: 28,
    scope: "party",
    recast1000ms: 120,
    recastLeft: 0,
    ready: true,
  },
  {
    id: 188,
    ownerId: "preview-sch",
    ownerJob: 28,
    scope: "party",
    recast1000ms: 30,
    recastLeft: 14,
    ready: false,
  },
  {
    id: 16538,
    ownerId: "preview-sch",
    ownerJob: 28,
    scope: "party",
    recast1000ms: 120,
    recastLeft: 0,
    ready: true,
  },
  {
    id: 7434,
    ownerId: "preview-sch",
    ownerJob: 28,
    scope: "other",
    isSingle: true,
    recast1000ms: 45,
    recastLeft: 0,
    ready: true,
  },
  // SAM
  {
    id: 7549,
    ownerId: "preview-sam",
    ownerJob: 34,
    scope: "party",
    recast1000ms: 90,
    recastLeft: 0,
    ready: true,
  },
  // BRD
  {
    id: 7405,
    ownerId: "preview-brd",
    ownerJob: 23,
    scope: "party",
    recast1000ms: 90,
    recastLeft: 51,
    ready: false,
  },
  // RDM
  {
    id: 7560,
    ownerId: "preview-rdm",
    ownerJob: 35,
    scope: "party",
    recast1000ms: 90,
    recastLeft: 0,
    ready: true,
  },
  {
    id: 25857,
    ownerId: "preview-rdm",
    ownerJob: 35,
    scope: "party",
    recast1000ms: 120,
    recastLeft: 76,
    ready: false,
  },
  // PCT
  {
    id: 7560,
    ownerId: "preview-pct",
    ownerJob: 42,
    scope: "party",
    recast1000ms: 90,
    recastLeft: 44,
    ready: false,
  },
  {
    id: 34685,
    ownerId: "preview-pct",
    ownerJob: 42,
    scope: "party",
    recast1000ms: 120,
    recastLeft: 0,
    ready: true,
  },
];

const SCOPE_ORDER: Record<Scope, number> = { party: 0, other: 1, self: 2 };

const cachedPreviewSkillsByLocale = new Map<string, KeySkillSnapshot[]>();

type PreviewLang = "zhCn" | "zhTw" | "en" | "ja";

interface PreviewCopy {
  source: string;
  player: string;
  autoAttack: string;
  actions: Record<string, string>;
  statuses: Record<string, string>;
}

const PREVIEW_COPY: Record<PreviewLang, PreviewCopy> = {
  zhCn: {
    source: "暗黑冲击",
    player: "光之战士",
    autoAttack: "攻击",
    actions: {
      negatron: "负电子流",
      embrace: "仙光的拥抱",
      concitation: "意气轩昂之策",
      indom: "不屈不挠之策",
    },
    statuses: {
      "72C": "超火流星",
      "76A": "残暴弹",
      A74: "骑士的加护",
      "129": "鼓舞",
      A7B: "刚玉之心",
      "496": "干预",
      "4A9": "雪仇",
      A7C: "刚玉之清",
      A73: "骑士的坚守",
      "72F": "光之心",
      "4A7": "铁壁",
    },
  },
  zhTw: {
    source: "暗黑衝擊",
    player: "光之戰士",
    autoAttack: "攻擊",
    actions: {
      negatron: "負電子流",
      embrace: "仙光的擁抱",
      concitation: "意氣軒昂之策",
      indom: "不屈不撓之策",
    },
    statuses: {
      "72C": "超火流星",
      "76A": "殘暴彈",
      A74: "騎士的加護",
      "129": "鼓舞",
      A7B: "剛玉之心",
      "496": "干預",
      "4A9": "雪仇",
      A7C: "剛玉之清",
      A73: "騎士的堅守",
      "72F": "光之心",
      "4A7": "鐵壁",
    },
  },
  en: {
    source: "Dark Shock",
    player: "Warrior of Light",
    autoAttack: "Attack",
    actions: {
      negatron: "Negatron Stream",
      embrace: "Embrace",
      concitation: "Concitation",
      indom: "Indomitability",
    },
    statuses: {
      "72C": "Superbolide",
      "76A": "Brutal Shell",
      A74: "Knight's Benediction",
      "129": "Galvanize",
      A7B: "Heart of Corundum",
      "496": "Intervention",
      "4A9": "Reprisal",
      A7C: "Clarity of Corundum",
      A73: "Knight's Resolve",
      "72F": "Heart of Light",
      "4A7": "Rampart",
    },
  },
  ja: {
    source: "ダークショック",
    player: "光の戦士",
    autoAttack: "攻撃",
    actions: {
      negatron: "ネガトロンストリーム",
      embrace: "光の癒し",
      concitation: "意気軒昂の策",
      indom: "不撓不屈の策",
    },
    statuses: {
      "72C": "ボーライド",
      "76A": "ブルータルシェル",
      A74: "ナイトの加護",
      "129": "鼓舞",
      A7B: "ハート・オブ・コランダム",
      "496": "インターベンション",
      "4A9": "リプライザル",
      A7C: "クラリティ・オブ・コランダム",
      A73: "ナイトの堅守",
      "72F": "ハート・オブ・ライト",
      "4A7": "ランパート",
    },
  },
};

function resolvePreviewCopy(locale?: string): PreviewCopy {
  if (locale === "zhTw" || locale === "en" || locale === "ja") {
    return PREVIEW_COPY[locale];
  }
  return PREVIEW_COPY.zhCn;
}

export function getSkillLayoutPreviewTargetId(): string {
  return PREVIEW_TARGET_ID;
}

export function getSkillLayoutPreviewSkills(locale?: string): KeySkillSnapshot[] {
  const langKey = locale ?? "";
  const cached = cachedPreviewSkillsByLocale.get(langKey);
  if (cached) return cached;

  const built = PREVIEW_SKILL_SEEDS.map((seed) => {
    const jobName = Util.jobToFullName(Util.jobEnumToJob(seed.ownerJob), locale)?.simple2 ?? "";
    return {
      id: seed.id,
      name: "",
      icon: rerouteImgSrc(idToSrc(seed.id)),
      recast1000ms: seed.recast1000ms,
      recastLeft: seed.recastLeft,
      ready: seed.ready,
      ownerId: seed.ownerId,
      ownerName: jobName,
      ownerJob: seed.ownerJob,
      ownerJobName: jobName,
      chargesReady: seed.chargesReady,
      maxCharges: seed.maxCharges,
      scope: seed.scope,
      isSingle: seed.isSingle,
    };
  });

  built.sort((a, b) => {
    if (a.scope !== b.scope) return SCOPE_ORDER[a.scope] - SCOPE_ORDER[b.scope];
    if (a.ownerJob !== b.ownerJob) {
      return (
        DEFAULT_JOB_SORT_ORDER.indexOf(a.ownerJob) - DEFAULT_JOB_SORT_ORDER.indexOf(b.ownerJob)
      );
    }
    if (a.recast1000ms !== b.recast1000ms) return b.recast1000ms - a.recast1000ms;
    return a.id - b.id;
  });

  cachedPreviewSkillsByLocale.set(langKey, built);
  return built;
}

export function getAmountDetailPreview(anonymous: boolean, locale?: string): AmountDetailData {
  const copy = resolvePreviewCopy(locale);
  const jobName = Util.jobToFullName(Util.jobEnumToJob(37), locale)?.simple2 ?? "";
  return {
    source: copy.source,
    targetName: anonymous ? jobName : copy.player,
    targetIndex: 1,
    targetCount: 2,
    currentHp: 84250,
    hpPercent: 62,
    shield: "18",
    reduction: 0.42,
    type: "magic",
    damageTypeClass: "magic",
    originalDamageDisplay: "145,200",
  };
}

function buildPreviewStatus(
  hexId: string,
  title: string,
  duration: string,
  isPov = false,
): DeathRecapRow["keigenns"][number] | null {
  const k = getKeigenn(hexId.toUpperCase());
  if (!k) return null;
  const src = getIconSrcByFullIcon(k.fullIcon);
  if (!src) return null;
  return {
    src,
    usefulClass: "useful",
    title,
    duration,
    isPov,
    effect: "useful",
  };
}

export function getDeathRecapPreview(
  anonymous: boolean,
  maxHpLabel: string,
  overkillLabel: string,
  locale?: string,
): { summary: DeathRecapSummary; rows: DeathRecapRow[] } {
  const copy = resolvePreviewCopy(locale);
  const jobName = Util.jobToFullName(Util.jobEnumToJob(37), locale)?.simple2 ?? "";
  const makeStatuses = (items: [string, string, boolean?][]) =>
    items
      .map(([id, dur, isPov]) => buildPreviewStatus(id, copy.statuses[id] ?? id, dur, isPov))
      .filter((v): v is DeathRecapRow["keigenns"][number] => v !== null);

  return {
    summary: {
      time: "01:38",
      target: anonymous ? jobName : copy.player,
      maxHpText: maxHpLabel,
      overkillText: overkillLabel,
    },
    rows: [
      {
        key: "preview-recap-1",
        timeStr: "-2.5s",
        hpStr: "12,480",
        hpPercent: 6,
        shieldBar: 0,
        amountStr: "-152,040",
        amountClass: "is-damage",
        actionCN: copy.actions.negatron!,
        isKillBlow: true,
        iconSrc: "",
        keigenns: makeStatuses([
          ["72C", "9", true],
          ["76A", "22", true],
          ["A74", "4"],
          ["129", "20"],
        ]),
      },
      {
        key: "preview-recap-2",
        timeStr: "-5.5s",
        hpStr: "153,593",
        hpPercent: 76,
        shieldBar: 10,
        amountStr: "-47,356",
        amountClass: "is-damage",
        actionCN: copy.autoAttack,
        isKillBlow: false,
        iconSrc: "",
        keigenns: makeStatuses([
          ["A7B", "1", true],
          ["496", "1"],
          ["A74", "7"],
          ["76A", "25", true],
          ["129", "23"],
          ["4A9", "8"],
        ]),
      },
      {
        key: "preview-recap-3",
        timeStr: "-7.0s",
        hpStr: "176,315",
        hpPercent: 88,
        shieldBar: 12,
        amountStr: "+22,722",
        amountClass: "is-heal",
        actionCN: copy.actions.embrace!,
        isKillBlow: false,
        iconSrc: "",
        keigenns: makeStatuses([
          ["A7B", "3", true],
          ["496", "3"],
          ["A74", "9"],
          ["129", "24"],
        ]),
      },
      {
        key: "preview-recap-4",
        timeStr: "-8.6s",
        hpStr: "68,763",
        hpPercent: 34,
        shieldBar: 12,
        amountStr: "-24,634",
        amountClass: "is-damage",
        actionCN: copy.autoAttack,
        isKillBlow: false,
        iconSrc: "",
        keigenns: makeStatuses([
          ["A7B", "5", true],
          ["A7C", "1", true],
          ["496", "5"],
          ["A73", "1"],
          ["A74", "10"],
          ["76A", "27", true],
          ["129", "26"],
        ]),
      },
      {
        key: "preview-recap-5",
        timeStr: "-10.3s",
        hpStr: "51,364",
        hpPercent: 26,
        shieldBar: 12,
        amountStr: "+17,399",
        amountClass: "is-heal",
        actionCN: "HoT",
        isKillBlow: false,
        iconSrc: "",
        keigenns: makeStatuses([
          ["A7B", "7", true],
          ["496", "7"],
          ["A74", "12"],
          ["129", "28"],
        ]),
      },
      {
        key: "preview-recap-6",
        timeStr: "-11.6s",
        hpStr: "82,292",
        hpPercent: 41,
        shieldBar: 0,
        amountStr: "-30,928",
        amountClass: "is-damage",
        actionCN: copy.autoAttack,
        isKillBlow: false,
        iconSrc: "",
        keigenns: makeStatuses([
          ["129", "29"],
          ["72F", "10"],
          ["4A9", "14"],
        ]),
      },
      {
        key: "preview-recap-7",
        timeStr: "-12.6s",
        hpStr: "37,291",
        hpPercent: 19,
        shieldBar: 10,
        amountStr: "+45,001",
        amountClass: "is-heal",
        actionCN: copy.actions.concitation!,
        isKillBlow: false,
        iconSrc: "",
        keigenns: makeStatuses([
          ["129", "30"],
          ["72F", "11"],
        ]),
      },
      {
        key: "preview-recap-8",
        timeStr: "-14.9s",
        hpStr: "58,537",
        hpPercent: 29,
        shieldBar: 0,
        amountStr: "+19,286",
        amountClass: "is-heal",
        actionCN: copy.actions.indom!,
        isKillBlow: false,
        iconSrc: "",
        keigenns: makeStatuses([
          ["4A7", "8", true],
          ["72F", "13"],
        ]),
      },
    ],
  };
}
