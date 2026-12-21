import type { Lang } from "@/types/lang";
import type { KeigennColumnKey } from "@/utils/keigennRecord2";
import { normalizeLocale } from "@/utils/getInitialLocale";
import { KEIGENN_COLUMN_KEYS } from "@/utils/keigennRecord2";
import { defineStore } from "pinia";

const DEBUG_SHOW_HEALS = false; // 调试用：主表显示治疗记录
const OPTIONS_STORAGE_KEY = "keigenn-record-2-user-options";

export interface KeigennUserOptions {
  scale: number;
  opacity: number;
  targetType: "icon" | "job";
  iconType: number;
  showTargetHpBar: boolean;
  parseAA: boolean;
  parseDoT: boolean;
  minimize: boolean;
  minimizeStyle: "text" | "icon";
  skillLayout: "matrix" | "group" | "flat";
  singleInBoth: boolean;
  skillIconSizeGroup: number;
  skillIconSizeFlat: number;
  skillColsMatrixParty: number;
  skillColsMatrixOther: number;
  skillColsMatrixSelf: number;
  skillColsGroup: number;
  skillColsFlat: number;
  skillPopoverScale: number;
  amountPopoverScale: number;
  deathRecapPopoverScale: number;
  jobOrder: number[];
  jobSkillOrder: Record<number, number[]>;
  columnOrder: KeigennColumnKey[];
  deathTemplate: string;
  actionCN: boolean;
  statusCN: boolean;
  order: "unshift" | "push";
  anonymous: boolean;
  lang: Lang;
}

export const DEFAULT_USER_OPTIONS: KeigennUserOptions = {
  scale: 1, // 缩放倍率
  opacity: 0.9, // 透明度
  targetType: "icon", // 显示目标图标
  iconType: 2, // 目标图标类型
  showTargetHpBar: true, // 在目标下方显示迷你血量条
  parseAA: true, // 解析自动攻击
  parseDoT: false, // 解析DoT
  minimize: false, // 启动时迷你化
  minimizeStyle: "icon", // 缩小样式：图标+文字 | 单图标
  skillLayout: "matrix", // 冷却弹窗布局：成员矩阵 | 分类分组 | 平铺排序
  singleInBoth: false, // 是否将 single 技能同时显示在自和单
  skillIconSizeGroup: 26, // 分类分组冷却图标大小（px）
  skillIconSizeFlat: 26, // 平铺排序冷却图标大小（px）
  skillColsMatrixParty: 4, // 矩阵团列每行最大技能数
  skillColsMatrixOther: 3, // 矩阵单列每行最大技能数
  skillColsMatrixSelf: 3, // 矩阵自列每行最大技能数
  skillColsGroup: 6, // 分类布局每行最大技能数
  skillColsFlat: 7, // 平铺布局每行最大技能数
  skillPopoverScale: 1, // 冷却弹窗独立缩放倍率
  amountPopoverScale: 1, // 伤害详情弹窗独立缩放倍率
  deathRecapPopoverScale: 1, // 死亡回放弹窗独立缩放倍率
  jobOrder: [], // 自定义职业排序（空数组表示使用默认顺序）
  jobSkillOrder: {}, // 自定义各职业冷却技能排序
  columnOrder: [], // 自定义表头列顺序（空数组表示使用默认顺序）
  deathTemplate: "", // 自定义死亡信息行文本模板（空字符串表示使用默认格式）
  actionCN: true, // action显示中文化
  statusCN: true, // status显示中文化
  order: "unshift", // 数据排列顺序
  anonymous: false, // 匿名模式（玩家名替换为职业名）
  lang: "zhCn", // 界面语言
};

export function getSkillIconSize(options: KeigennUserOptions, layout = options.skillLayout) {
  if (layout === "matrix") return 24;
  const key = layout === "group" ? "skillIconSizeGroup" : "skillIconSizeFlat";
  const size = options[key];
  return Number.isFinite(size) && size > 0 ? size : DEFAULT_USER_OPTIONS[key];
}

function createDefaultUserOptions(): KeigennUserOptions {
  return {
    ...DEFAULT_USER_OPTIONS,
    jobOrder: [],
    jobSkillOrder: {},
    columnOrder: [],
  };
}

export function resetUserOptionsByKeys(
  target: KeigennUserOptions,
  keys: (keyof KeigennUserOptions)[],
): void {
  for (const key of keys) {
    if (key === "jobOrder") {
      target.jobOrder = [];
    } else if (key === "jobSkillOrder") {
      target.jobSkillOrder = {};
    } else if (key === "columnOrder") {
      target.columnOrder = [];
    } else {
      (target as unknown as Record<string, unknown>)[key] = DEFAULT_USER_OPTIONS[key];
    }
  }
}

export function buildActUrl(options: KeigennUserOptions, baseUrl?: string): string {
  const base = baseUrl ?? `${window.location.origin}${window.location.pathname}#/keigennRecord2`;
  const q = new URLSearchParams();
  for (const key of USER_OPTION_KEYS) {
    const val = options[key];
    const def = DEFAULT_USER_OPTIONS[key];
    if (typeof def === "boolean") {
      if (val !== def) q.set(key, val ? "1" : "0");
    } else if (Array.isArray(def)) {
      if (Array.isArray(val) && val.length > 0) q.set(key, JSON.stringify(val));
    } else if (typeof def === "object") {
      if (val && typeof val === "object" && Object.keys(val).length > 0) {
        q.set(key, JSON.stringify(val));
      }
    } else if (typeof val === "string" || typeof val === "number") {
      if (val !== def) q.set(key, String(val));
    }
  }
  const qs = q.toString();
  return qs ? `${base}?${qs}` : base;
}

const USER_OPTION_KEYS = Object.keys(DEFAULT_USER_OPTIONS) as (keyof KeigennUserOptions)[];

function parseJsonIfString(v: unknown): unknown {
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
}

function parseNumberArray(v: unknown): number[] {
  const raw = parseJsonIfString(v);
  if (!Array.isArray(raw)) return [];
  const result: number[] = [];
  const seen = new Set<number>();
  for (const item of raw) {
    const num = Number(item);
    if (Number.isInteger(num) && num >= 0 && !seen.has(num)) {
      seen.add(num);
      result.push(num);
    }
  }
  return result;
}

function parseJobSkillOrder(v: unknown): Record<number, number[]> {
  const raw = parseJsonIfString(v);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<number, number[]> = {};
  for (const [k, list] of Object.entries(raw as Record<string, unknown>)) {
    const jobEnum = Number(k);
    if (!Number.isInteger(jobEnum) || jobEnum <= 0) continue;
    const ids = parseNumberArray(list);
    if (ids.length > 0) result[jobEnum] = ids;
  }
  return result;
}

function parseColumnOrder(v: unknown): KeigennColumnKey[] {
  const raw = parseJsonIfString(v);
  if (!Array.isArray(raw)) return [];
  return [
    ...new Set(
      raw.filter((k): k is KeigennColumnKey =>
        (KEIGENN_COLUMN_KEYS as readonly string[]).includes(k),
      ),
    ),
  ];
}

function parseParams<T>(v: unknown, def: T): T {
  if (v === undefined || v === null || v === "") return def;
  if (typeof def === "boolean") {
    if (typeof v === "boolean") return v as T;
    if (typeof v !== "string") return def;
    const str = v.toLowerCase();
    if (str === "0" || str === "false") return false as T;
    if (str === "1" || str === "true") return true as T;
    return def;
  }
  if (typeof def === "number") {
    const num = Number(v);
    return Number.isFinite(num) ? (num as T) : def;
  }
  if (typeof def === "string") {
    return typeof v === "string" ? (v as T) : def;
  }
  if (Array.isArray(def)) {
    return parseNumberArray(v) as T;
  }
  if (typeof def === "object") {
    return parseJobSkillOrder(v) as T;
  }
  return def;
}

function clampIntOption(val: number, fallback: number, min: number, max: number): number {
  if (!Number.isFinite(val) || val <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.round(val)));
}

function normalizeUserOptions(options: KeigennUserOptions): KeigennUserOptions {
  if (options.targetType !== "icon" && options.targetType !== "job") {
    options.targetType = DEFAULT_USER_OPTIONS.targetType;
  }
  options.iconType = clampIntOption(options.iconType, DEFAULT_USER_OPTIONS.iconType, 1, 4);
  if (options.minimizeStyle !== "text" && options.minimizeStyle !== "icon") {
    options.minimizeStyle = DEFAULT_USER_OPTIONS.minimizeStyle;
  }
  if (
    options.skillLayout !== "matrix" &&
    options.skillLayout !== "group" &&
    options.skillLayout !== "flat"
  ) {
    options.skillLayout = DEFAULT_USER_OPTIONS.skillLayout;
  }
  options.skillIconSizeGroup = clampIntOption(
    options.skillIconSizeGroup,
    DEFAULT_USER_OPTIONS.skillIconSizeGroup,
    18,
    40,
  );
  options.skillIconSizeFlat = clampIntOption(
    options.skillIconSizeFlat,
    DEFAULT_USER_OPTIONS.skillIconSizeFlat,
    18,
    40,
  );
  options.skillColsMatrixParty = clampIntOption(
    options.skillColsMatrixParty,
    DEFAULT_USER_OPTIONS.skillColsMatrixParty,
    1,
    10,
  );
  options.skillColsMatrixOther = clampIntOption(
    options.skillColsMatrixOther,
    DEFAULT_USER_OPTIONS.skillColsMatrixOther,
    1,
    8,
  );
  options.skillColsMatrixSelf = clampIntOption(
    options.skillColsMatrixSelf,
    DEFAULT_USER_OPTIONS.skillColsMatrixSelf,
    1,
    8,
  );
  options.skillColsGroup = clampIntOption(
    options.skillColsGroup,
    DEFAULT_USER_OPTIONS.skillColsGroup,
    2,
    12,
  );
  options.skillColsFlat = clampIntOption(
    options.skillColsFlat,
    DEFAULT_USER_OPTIONS.skillColsFlat,
    3,
    14,
  );
  if (!Number.isFinite(options.skillPopoverScale) || options.skillPopoverScale <= 0) {
    options.skillPopoverScale = DEFAULT_USER_OPTIONS.skillPopoverScale;
  } else {
    options.skillPopoverScale = Math.min(3, Math.max(0.4, options.skillPopoverScale));
  }
  if (!Number.isFinite(options.amountPopoverScale) || options.amountPopoverScale <= 0) {
    options.amountPopoverScale = DEFAULT_USER_OPTIONS.amountPopoverScale;
  } else {
    options.amountPopoverScale = Math.min(3, Math.max(0.4, options.amountPopoverScale));
  }
  if (!Number.isFinite(options.deathRecapPopoverScale) || options.deathRecapPopoverScale <= 0) {
    options.deathRecapPopoverScale = DEFAULT_USER_OPTIONS.deathRecapPopoverScale;
  } else {
    options.deathRecapPopoverScale = Math.min(3, Math.max(0.4, options.deathRecapPopoverScale));
  }
  options.jobOrder = parseNumberArray(options.jobOrder);
  options.jobSkillOrder = parseJobSkillOrder(options.jobSkillOrder);
  options.columnOrder = parseColumnOrder(options.columnOrder);
  options.deathTemplate = typeof options.deathTemplate === "string" ? options.deathTemplate : "";
  options.lang = normalizeLocale(options.lang) ?? DEFAULT_USER_OPTIONS.lang;
  return options;
}

function loadStoredUserOptions(): KeigennUserOptions {
  const result = createDefaultUserOptions();
  try {
    const raw = localStorage.getItem(OPTIONS_STORAGE_KEY);
    if (!raw) return result;
    const parsed = JSON.parse(raw) as Partial<Record<keyof KeigennUserOptions, unknown>>;
    if (!parsed || typeof parsed !== "object") return result;
    for (const key of USER_OPTION_KEYS) {
      if (parsed[key] !== undefined) {
        (result[key] as unknown) =
          key === "columnOrder"
            ? parseColumnOrder(parsed[key])
            : parseParams(parsed[key], DEFAULT_USER_OPTIONS[key]);
      }
    }
  } catch {
    // 忽略本地存储读取异常
  }
  return normalizeUserOptions(result);
}

function persistUserOptions(options: KeigennUserOptions) {
  try {
    localStorage.setItem(OPTIONS_STORAGE_KEY, JSON.stringify(options));
  } catch {
    // 忽略本地存储写入异常
  }
}

function getHashParts() {
  const hash = window.location.hash || "";
  const qIndex = hash.indexOf("?");
  if (qIndex === -1) {
    return { path: hash, params: new URLSearchParams() };
  }
  return {
    path: hash.slice(0, qIndex),
    params: new URLSearchParams(hash.slice(qIndex + 1)),
  };
}

function applyUrlOptionsTo(target: KeigennUserOptions): boolean {
  const { path, params } = getHashParts();
  let updated = params.has("skillIconSizeMatrix");
  params.delete("skillIconSizeMatrix");

  for (const key of USER_OPTION_KEYS) {
    if (!params.has(key)) continue;
    const raw = params.get(key);
    (target[key] as unknown) =
      key === "columnOrder" ? parseColumnOrder(raw) : parseParams(raw, DEFAULT_USER_OPTIONS[key]);
    params.delete(key);
    updated = true;
  }

  if (updated) {
    normalizeUserOptions(target);
    persistUserOptions(target);
    const remaining = params.toString();
    const nextHash = remaining ? `${path}?${remaining}` : path;
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${window.location.search}${nextHash}`,
    );
  }

  return updated;
}

export const useKeigennRecord2Store = defineStore("keigennRecord2", {
  state: () => {
    const userOptions = loadStoredUserOptions();
    applyUrlOptionsTo(userOptions);
    return {
      userOptions,
      debugShowHeals: DEBUG_SHOW_HEALS,
      isBrowser: false,
    };
  },
  getters: {},
  actions: {
    saveUserOptions() {
      persistUserOptions(this.userOptions);
    },
    resetUserOptions() {
      Object.assign(this.userOptions, createDefaultUserOptions());
      persistUserOptions(this.userOptions);
    },
    syncUrlOptions() {
      applyUrlOptionsTo(this.userOptions);
    },
    checkIsBrowser() {
      const { params } = getHashParts();
      this.isBrowser =
        !window.OverlayPluginApi && !params.get("OVERLAY_WS") && !params.get("HOST_PORT");
      if (this.isBrowser) setTimeout(() => this.checkIsBrowser(), 1000);
    },
    formatterName(v: string) {
      const global = /^([A-Z])\S+ ([A-Z])\S+/;
      if (global.test(v)) {
        return v.replace(global, "$1.$2");
      }
      return `${v.at(0)}.${v.at(-1)}`;
    },
  },
});
