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

let cachedPreviewSkills: KeySkillSnapshot[] | null = null;

export function getSkillLayoutPreviewTargetId(): string {
  return PREVIEW_TARGET_ID;
}

export function getSkillLayoutPreviewSkills(): KeySkillSnapshot[] {
  if (cachedPreviewSkills) return cachedPreviewSkills;

  const built = PREVIEW_SKILL_SEEDS.map((seed) => {
    const jobName = Util.jobToFullName(Util.jobEnumToJob(seed.ownerJob))?.simple2 ?? "";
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

  cachedPreviewSkills = built;
  return built;
}

export function getAmountDetailPreview(anonymous: boolean): AmountDetailData {
  const jobName = Util.jobToFullName(Util.jobEnumToJob(37))?.simple2 ?? "绝枪";
  return {
    source: "暗黑冲击",
    targetName: anonymous ? jobName : "光之战士",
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
): { summary: DeathRecapSummary; rows: DeathRecapRow[] } {
  const jobName = Util.jobToFullName(Util.jobEnumToJob(37))?.simple2 ?? "绝枪";
  const makeStatuses = (items: [string, string, string, boolean?][]) =>
    items
      .map(([id, title, dur, isPov]) => buildPreviewStatus(id, title, dur, isPov))
      .filter((v): v is DeathRecapRow["keigenns"][number] => v !== null);

  return {
    summary: {
      time: "01:38",
      target: anonymous ? jobName : "光之战士",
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
        actionCN: "负电子流",
        isKillBlow: true,
        iconSrc: "",
        keigenns: makeStatuses([
          ["72C", "超火流星", "9", true],
          ["76A", "残暴弹", "22", true],
          ["A74", "骑士的加护", "4"],
          ["129", "鼓舞", "20"],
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
        actionCN: "攻击",
        isKillBlow: false,
        iconSrc: "",
        keigenns: makeStatuses([
          ["A7B", "刚玉之心", "1", true],
          ["496", "干预", "1"],
          ["A74", "骑士的加护", "7"],
          ["76A", "残暴弹", "25", true],
          ["129", "鼓舞", "23"],
          ["4A9", "雪仇", "8"],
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
        actionCN: "仙光的拥抱",
        isKillBlow: false,
        iconSrc: "",
        keigenns: makeStatuses([
          ["A7B", "刚玉之心", "3", true],
          ["496", "干预", "3"],
          ["A74", "骑士的加护", "9"],
          ["129", "鼓舞", "24"],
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
        actionCN: "攻击",
        isKillBlow: false,
        iconSrc: "",
        keigenns: makeStatuses([
          ["A7B", "刚玉之心", "5", true],
          ["A7C", "刚玉之清", "1", true],
          ["496", "干预", "5"],
          ["A73", "骑士的坚守", "1"],
          ["A74", "骑士的加护", "10"],
          ["76A", "残暴弹", "27", true],
          ["129", "鼓舞", "26"],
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
          ["A7B", "刚玉之心", "7", true],
          ["496", "干预", "7"],
          ["A74", "骑士的加护", "12"],
          ["129", "鼓舞", "28"],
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
        actionCN: "攻击",
        isKillBlow: false,
        iconSrc: "",
        keigenns: makeStatuses([
          ["129", "鼓舞", "29"],
          ["72F", "光之心", "10"],
          ["4A9", "雪仇", "14"],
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
        actionCN: "意气轩昂之策",
        isKillBlow: false,
        iconSrc: "",
        keigenns: makeStatuses([
          ["129", "鼓舞", "30"],
          ["72F", "光之心", "11"],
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
        actionCN: "不屈不挠之策",
        isKillBlow: false,
        iconSrc: "",
        keigenns: makeStatuses([
          ["4A7", "铁壁", "8", true],
          ["72F", "光之心", "13"],
        ]),
      },
    ],
  };
}
