<script setup lang="ts">
import type { MessageHandler } from "element-plus";
import type { KeigennFilterView } from "@/composables/useKeigennRecordFilters";
import type {
  ColumnarEncounterData,
  DeathRecapRow,
  DeathRecapSummary,
  EncounterSkillHistory,
  KeySkillSnapshot,
  RowPreCalculated,
  RowVO,
  Status,
} from "@/types/keigennRecord2";
import { onClickOutside, useElementSize } from "@vueuse/core";
import { ElEmpty, ElMessage } from "element-plus";
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from "vue";
import { useLang } from "@/composables/useLang";
import {
  collectDeathRecapRowIndices,
  findLastRowIndexBeforeDeath,
  findLethalRowIndexForDeath,
  ROW_FLAG_PVP,
  unpackRowFlags,
} from "@/modules/keigennColumnar";
import { useKeigennRecord2Store } from "@/store/keigennRecord2";
import { copyToClipboard } from "@/utils/clipboard";
import type { DeathTemplateParam, KeigennColumnKey } from "@/utils/keigennRecord2";
import {
  decodeColumnarRow,
  DEFAULT_JOB_SORT_INDEX,
  formatThousands,
  getCachedJobIconUrl,
  getEffectiveColumnOrder,
  getRowPreCalculated,
  parseDeathTemplate,
  resolveRowKeySkills,
} from "@/utils/keigennRecord2";
import Util from "@/utils/util";
import { EMPTY_IMAGE, handleImgError } from "@/utils/xivapi";
import AmountDetailView from "./AmountDetailView.vue";
import DeathRecapView from "./DeathRecapView.vue";
import FilterHeader from "./FilterHeader.vue";
import SkillCooldownView from "./SkillCooldownView.vue";

const props = defineProps<{
  columnar?: ColumnarEncounterData;
  skillHistory?: EncounterSkillHistory;
  view: KeigennFilterView;
  actionKey: "action" | "actionCN";
}>();
const actionFilter = defineModel<string>("actionFilter", { required: true });
const targetFilter = defineModel<string>("targetFilter", { required: true });

const ACTION_WIDTH_STORAGE_KEY = "keigenn-record-2-action-width";
const DEFAULT_NARROW_ACTION_WIDTH = 88;
const ROW_HEIGHT = 28;
const HEADER_HEIGHT = 24;
const OVERSCAN = 4;
const SCROLL_END_DELAY = 120;
const NARROW_MIN_KEIGENNS_WIDTH = 54;

interface VisibleSlot {
  slotKey: number;
  physIndex: number;
  top: number;
  deathAction?: string;
  row: RowVO;
  preCalculated: RowPreCalculated;
  jobIconSrc: string;
  flagText: string;
  hpPercent: number;
  shieldBar: number;
}

function getNarrowFixedColWidths(lang: string) {
  const target = lang === "ja" ? 52 : 42;
  const amount = lang === "en" || lang === "ja" ? 58 : 56;
  return {
    target,
    amount,
    total: 38 + target + amount + 34 + 22 + 6,
  };
}

function getMaxNarrowActionWidth(width: number, fixedColsWidth: number): number {
  return width > 0 ? Math.max(40, width - fixedColsWidth - NARROW_MIN_KEIGENNS_WIDTH) : 250;
}

function loadSavedActionWidth(): number {
  try {
    const raw = localStorage.getItem(ACTION_WIDTH_STORAGE_KEY);
    if (!raw) return DEFAULT_NARROW_ACTION_WIDTH;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 40 && parsed <= 250) {
      return parsed;
    }
  } catch {
    // 忽略存储读取异常
  }
  return DEFAULT_NARROW_ACTION_WIDTH;
}

const { t, locale } = useLang();

const store = useKeigennRecord2Store();
const userOptions = store.userOptions;
const contextMenu = useTemplateRef<HTMLElement>("contextMenu");
const singletonPopover = useTemplateRef<HTMLElement>("singletonPopover");
const tableContainer = useTemplateRef<HTMLElement>("tableContainer");
const scrollBodyRef = useTemplateRef<HTMLElement>("scrollBodyRef");
const { width: tableWidth, height: tableHeight } = useElementSize(tableContainer);

const isWide = computed(() => store.isBrowser && tableWidth.value >= 640);

const actionWidth = ref(loadSavedActionWidth());
const colWidths = computed(() => {
  if (isWide.value) {
    return {
      time: 48,
      action: Math.max(actionWidth.value, 112),
      target: 44,
      amount: 68,
      reduction: 44,
      skills: 28,
      keigennsMin: 140,
    };
  }
  const narrowCols = getNarrowFixedColWidths(locale.value);
  const maxNarrowAction = getMaxNarrowActionWidth(tableWidth.value, narrowCols.total);
  return {
    time: 38,
    action: Math.min(actionWidth.value, maxNarrowAction),
    target: narrowCols.target,
    amount: narrowCols.amount,
    reduction: 34,
    skills: 22,
    keigennsMin: NARROW_MIN_KEIGENNS_WIDTH,
  };
});

const contextMenuVisible = ref(false);
const contextMenuX = ref(0);
const contextMenuY = ref(0);
const contextMenuRow = shallowRef<RowVO | null>(null);
const contextMenuAction = ref("");

const hoveredRow = shallowRef<RowVO | null>(null);
const tooltipMode = ref<"amount" | "skills" | "death-recap" | "status" | null>(null);
const hoveredStatusIndex = ref<number>(-1);
const isPopoverPinned = ref(false);
const hoveredRecapStatus = ref<{
  src: string;
  name: string;
  source: string;
  duration: string;
  effect: ReturnType<typeof getStatusEffect>;
} | null>(null);
const hoveredSkillDetail = ref<KeySkillSnapshot | null>(null);
const recapStatusPopover = ref<HTMLElement | null>(null);
const recapStatusPopoverStyle = ref<Record<string, string>>({
  top: "0px",
  left: "0px",
  visibility: "hidden",
});
let recapRawRows = new Map<string, RowVO>();
const popoverVisible = ref(false);
const popoverStyle = ref<Record<string, string>>({ top: "0px", left: "0px", visibility: "hidden" });
let autoScrollTargetTop: number | null = null;

function clearRecapStatusHover() {
  hoveredRecapStatus.value = null;
  hoveredSkillDetail.value = null;
}

function closePopover() {
  popoverVisible.value = false;
  isPopoverPinned.value = false;
  hoveredRow.value = null;
  tooltipMode.value = null;
  clearRecapStatusHover();
  recapRawRows.clear();
}

function togglePopoverPin() {
  if (isPopoverPinned.value) {
    closePopover();
  } else {
    isPopoverPinned.value = true;
  }
}

const recapRows = shallowRef<DeathRecapRow[]>([]);
const recapSummary = ref<DeathRecapSummary>({
  time: "",
  target: "",
  maxHpText: "",
  overkillText: "",
});
const allFilterStr = computed(() => t("keigennRecord.cancelFilter"));
const deathByTerrainText = computed(() =>
  t("keigennRecord.deathByTerrain", {
    source: t("keigennRecord.deathTerrain"),
  }),
);
const deathRecapText = computed(() => t("keigennRecord.deathRecap"));

const columnOrderMap = computed<Record<KeigennColumnKey, number>>(
  () =>
    Object.fromEntries(
      getEffectiveColumnOrder(userOptions.columnOrder).map((key, idx) => [key, idx]),
    ) as Record<KeigennColumnKey, number>,
);

const deathTemplateParts = computed(() => parseDeathTemplate(userOptions.deathTemplate));

function getDeathTemplateParamValue(slot: VisibleSlot, key: DeathTemplateParam): string {
  return {
    target: userOptions.anonymous ? slot.row.job : slot.row.target,
    source: slot.row.source === "地形杀" ? t("keigennRecord.deathTerrain") : slot.row.source,
    action: slot.deathAction ?? "",
  }[key];
}

const totalRowCount = computed(() => props.view.count);

const isPvpTable = computed(() => {
  void props.view;
  const d = props.columnar;
  if (!d || d.count === 0) return false;
  return (unpackRowFlags(d.metaPacked[0]!) & ROW_FLAG_PVP) !== 0;
});
const bodyHeight = computed(() => Math.max(0, tableHeight.value - HEADER_HEIGHT));
const visibleCount = computed(() => Math.max(1, Math.ceil(bodyHeight.value / ROW_HEIGHT)));
const poolSize = computed(() => visibleCount.value + OVERSCAN * 2 + 1);
const totalHeight = computed(() => totalRowCount.value * ROW_HEIGHT);

const renderStart = ref(0);
const renderEnd = ref(-1);
const isScrolling = ref(false);

function syncScrollRange(scrollTop?: number) {
  const len = totalRowCount.value;
  if (len === 0) {
    if (renderStart.value !== 0) renderStart.value = 0;
    if (renderEnd.value !== -1) renderEnd.value = -1;
    return;
  }
  const top = scrollTop ?? scrollBodyRef.value?.scrollTop ?? 0;
  const firstVisible = Math.max(0, Math.floor(top / ROW_HEIGHT));
  const nextStart = Math.max(0, firstVisible - OVERSCAN);
  const nextEnd = Math.min(len - 1, firstVisible + visibleCount.value - 1 + OVERSCAN);
  if (nextStart !== renderStart.value) renderStart.value = nextStart;
  if (nextEnd !== renderEnd.value) renderEnd.value = nextEnd;
}

const visibleSlots = computed<VisibleSlot[]>(() => {
  const d = props.columnar;
  const view = props.view;
  if (!d || view.count === 0 || renderEnd.value < renderStart.value) return [];
  const pSize = poolSize.value;
  const start = Math.max(0, Math.min(renderStart.value, view.count - 1));
  const end = Math.min(view.count - 1, renderEnd.value, start + pSize - 1);
  const isUnshift = store.userOptions.order === "unshift";
  const iconType = store.userOptions.iconType;
  const statusCN = userOptions.statusCN;
  const useJobText = store.userOptions.targetType === "job";
  const curLocale = locale.value;
  const slots: VisibleSlot[] = [];
  for (let i = start; i <= end; i++) {
    const viewPos = isUnshift ? view.count - 1 - i : i;
    const physIndex = view.indices ? view.indices[viewPos]! : viewPos;
    const row = decodeColumnarRow(d, physIndex, curLocale);
    const preCalculated = getRowPreCalculated(row, iconType, statusCN);
    const jobIconSrc = useJobText
      ? ""
      : row.jobIcon
        ? getCachedJobIconUrl(row.jobIcon, iconType)
        : preCalculated.jobIconSrc;
    const hpPercent = Math.max(0, Math.min(100, preCalculated.hpPercent));
    const shieldPercent =
      row.currentHp <= 0 ? 0 : Math.max(0, Math.min(100, Number(row.shield) || 0));
    const shieldBar = Math.min(100 - hpPercent, shieldPercent);
    const deathAction = getDeathAction(physIndex, row) || undefined;
    slots.push({
      slotKey: i % pSize,
      physIndex,
      top: i * ROW_HEIGHT,
      deathAction,
      row,
      preCalculated,
      jobIconSrc,
      flagText: getRowFlagText(row),
      hpPercent,
      shieldBar,
    });
  }
  // 按固定槽位键升序排列，确保 Vue 原地复用 DOM 节点而不重新排序或重建
  slots.sort((a, b) => a.slotKey - b.slotKey);
  return slots;
});

watch(
  [totalRowCount, visibleCount],
  () => {
    syncScrollRange();
  },
  { immediate: true },
);

watch(
  () => props.columnar,
  () => {
    closePopover();
    hoveredRow.value = null;
    tooltipMode.value = null;
    hoveredStatusIndex.value = -1;
    if (scrollBodyRef.value) {
      scrollBodyRef.value.scrollTop = 0;
    }
    syncScrollRange(0);
  },
  { immediate: true },
);

function updateRecapData(deathRow: RowVO, deathRowIdx: number) {
  const d = props.columnar;
  if (!d) return;
  const deathTime = deathRow.timestamp;
  const recapIndices = collectDeathRecapRowIndices(d, deathRowIdx, 20000);
  const curLocale = locale.value;
  const finalResult: RowVO[] = [];
  for (let i = 0; i < recapIndices.length; i++) {
    finalResult.push(decodeColumnarRow(d, recapIndices[i]!, curLocale));
  }
  finalResult.sort((a, b) => b.timestamp - a.timestamp);

  const maxHp = finalResult.find((r) => r.maxHp > 0)?.maxHp ?? deathRow.maxHp ?? 0;

  // 优先使用 37(settledHp) / 38-39(syncedHp) 真实同步血量，均未刷新时再结合前一条伤治与护盾推演
  const effectiveHps = Array.from<number>({ length: finalResult.length }).fill(0);
  let prevRawHp: number | null = null;
  let prevEffectiveHp = 0;
  let prevRow: RowVO | null = null;
  for (let i = finalResult.length - 1; i >= 0; i--) {
    const r = finalResult[i]!;
    const rowMaxHp = r.maxHp > 0 ? r.maxHp : maxHp;
    let effectiveHp = r.currentHp;
    if (prevRow && prevRawHp !== null && r.currentHp === prevRawHp) {
      if (prevRow.settledHp !== undefined) {
        effectiveHp = prevRow.settledHp;
      } else if (r.syncedHp !== undefined && r.syncedHp !== prevRawHp) {
        effectiveHp = r.syncedHp;
      } else if (prevRow.effect === "heal" && prevRow.amount > 0) {
        effectiveHp =
          rowMaxHp > 0
            ? Math.min(rowMaxHp, prevEffectiveHp + prevRow.amount)
            : prevEffectiveHp + prevRow.amount;
      } else if (prevRow.effect !== "heal" && prevRow.amount > 0) {
        const shieldAmt = Math.round((rowMaxHp * (Number(prevRow.shield) || 0)) / 100);
        effectiveHp = Math.max(0, prevEffectiveHp - Math.max(0, prevRow.amount - shieldAmt));
      } else {
        effectiveHp = prevEffectiveHp;
      }
    }
    effectiveHps[i] = effectiveHp;
    prevRawHp = r.currentHp;
    prevEffectiveHp = effectiveHp;
    prevRow = r;
  }

  let overkillText = "";
  const killerIndex = finalResult.findIndex(
    (r, idx) => r.effect !== "heal" && r.amount > (effectiveHps[idx] ?? 0),
  );
  const killerRow = killerIndex >= 0 ? finalResult[killerIndex] : undefined;
  if (killerRow) {
    const killerHp = effectiveHps[killerIndex] ?? killerRow.currentHp;
    const overkill = killerRow.amount - killerHp;
    overkillText = t("keigennRecord.overkillDiff", { amount: overkill.toLocaleString() });
  } else if (deathRow.source) {
    overkillText = deathRow.source === "地形杀" ? t("keigennRecord.deathTerrain") : deathRow.source;
  }

  recapSummary.value = {
    time: deathRow.time,
    target: store.userOptions.anonymous ? deathRow.job : deathRow.target,
    maxHpText: maxHp > 0 ? t("keigennRecord.recapMaxHp", { hp: maxHp.toLocaleString() }) : "",
    overkillText,
  };

  recapRawRows = new Map(finalResult.map((r) => [r.key, r]));
  recapRows.value = finalResult.map((r, idx) => {
    const pre = getRowPreCalculated(r, userOptions.iconType, userOptions.statusCN);
    const isHeal = r.effect === "heal";
    const isDamage = !isHeal && r.amount > 0;

    let amountPrefix = "";
    let amountClass = "";
    if (isHeal) {
      amountPrefix = "+";
      amountClass = "is-heal";
    } else if (isDamage) {
      amountPrefix = "-";
      amountClass = "is-damage";
    }
    const rawAmountDisplay = formatThousands(r.amount);
    const amountStr = r.amount > 0 || isHeal ? amountPrefix + rawAmountDisplay : rawAmountDisplay;

    const effectiveHp = effectiveHps[idx] ?? r.currentHp;
    const rowMaxHp = r.maxHp > 0 ? r.maxHp : maxHp;
    const hpPercent =
      rowMaxHp > 0
        ? Math.max(0, Math.min(100, Math.round((effectiveHp / rowMaxHp) * 100)))
        : Math.max(0, Math.min(100, pre.hpPercent));
    const shieldPercent = effectiveHp <= 0 ? 0 : Math.max(0, Math.min(100, Number(r.shield) || 0));
    const shieldBar = Math.min(100 - hpPercent, shieldPercent);
    const hpStr = formatThousands(effectiveHp);

    return {
      key: r.key,
      timeStr: `${((r.timestamp - deathTime) / 1000).toFixed(1).replace("-0.0", "0.0")}s`,
      hpStr,
      hpPercent,
      shieldBar,
      amountStr,
      amountClass,
      actionCN: props.actionKey === "action" ? r.action : r.actionCN,
      isKillBlow: killerRow?.key === r.key,
      iconSrc: "",
      keigenns: pre.keigenns,
      rawKeigenns: r.keigenns,
    };
  });
}

function getStatusEffect({ type, effect }: RowVO, status?: Status) {
  if (
    !status ||
    status.type === "absorbed" ||
    (type !== "physics" && type !== "magic" && type !== "darkness") ||
    effect === "heal" ||
    effect === "dodge" ||
    effect === "instant death" ||
    effect === "death"
  ) {
    return null;
  }

  const multiplier = status.performance[type];
  if (multiplier === 1) return null;

  const stacks = status.canStack && status.count >= 1 && status.count <= 16 ? status.count : 1;
  const percent = Number((Math.abs(multiplier - 1) * stacks * 100).toFixed(2));
  const increased = multiplier > 1;
  const appliesToBoth =
    status.performance.physics === multiplier && status.performance.magic === multiplier;
  return {
    type: t(appliesToBoth ? "keigennRecord.allDamage" : `keigennRecord.${type}`),
    typeClass: appliesToBoth ? "all-damage" : type,
    value: `${increased ? "+" : "−"}${percent}%`,
    increased,
  };
}

const hoveredStatusInfo = computed(() => {
  if (tooltipMode.value !== "status" || !hoveredRow.value) return null;
  const idx = hoveredStatusIndex.value;
  const preRow = getRowPreCalculated(hoveredRow.value, userOptions.iconType, userOptions.statusCN);
  const pre = preRow.keigenns[idx];
  const raw = hoveredRow.value.keigenns[idx];
  if (!pre && !raw) return null;
  const name = raw ? (userOptions.statusCN ? raw.name : raw.effect) : (pre?.title ?? "");
  return {
    src: pre?.src ?? "",
    name,
    source: raw?.source ?? "",
    duration: pre?.duration || raw?.remainingDuration || "",
    effect: getStatusEffect(hoveredRow.value, raw),
    isPov: pre?.isPov ?? raw?.isPov ?? false,
  };
});

function positionRecapStatusPopover(triggerEl: HTMLElement) {
  recapStatusPopoverStyle.value = {
    ...recapStatusPopoverStyle.value,
    visibility: "hidden",
  };

  nextTick(() => {
    const el = recapStatusPopover.value;
    if ((!hoveredRecapStatus.value && !hoveredSkillDetail.value) || !el) return;

    const rect = triggerEl.getBoundingClientRect();
    const popRect = el.getBoundingClientRect();
    const w = popRect.width;
    const h = popRect.height;
    const gap = 4;
    const margin = 4;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = rect.left - gap - w;
    if (left < margin) {
      const flippedRight = rect.right + gap;
      if (flippedRight + w <= vw - margin) {
        left = flippedRight;
      }
    }
    left = Math.max(margin, Math.min(left, Math.max(margin, vw - w - margin)));
    const top = Math.max(margin, Math.min(rect.top, vh - h - margin));

    recapStatusPopoverStyle.value = {
      top: `${top}px`,
      left: `${left}px`,
      visibility: "visible",
    };
  });
}

function setRecapStatusHover(
  pre: { src: string; title: string; duration: string },
  raw: Status | undefined,
  rowKey: string,
  event: MouseEvent,
) {
  const sourceRow = recapRawRows.get(rowKey);
  hoveredRecapStatus.value = {
    src: pre.src,
    name: raw ? (userOptions.statusCN ? raw.name : raw.effect) : pre.title,
    source: raw?.source ?? "",
    duration: pre.duration || raw?.remainingDuration || "",
    effect: sourceRow ? getStatusEffect(sourceRow, raw) : null,
  };
  const triggerEl = event.currentTarget as HTMLElement | null;
  if (triggerEl) {
    positionRecapStatusPopover(triggerEl);
  }
}

function setSkillHover(skill: KeySkillSnapshot, event: MouseEvent) {
  hoveredRecapStatus.value = null;
  hoveredSkillDetail.value = skill;
  const triggerEl = event.currentTarget as HTMLElement | null;
  if (triggerEl) {
    positionRecapStatusPopover(triggerEl);
  }
}

const hoveredSkillSubInfo = computed(() => {
  const s = hoveredSkillDetail.value;
  if (!s) return null;
  const owner = userOptions.anonymous ? s.ownerJobName : s.ownerName;
  const parts = [owner];
  if (s.jobResource !== undefined) {
    parts.push(s.resourceCost ? `${s.jobResource}/${s.resourceCost}` : String(s.jobResource));
  }
  const hasCharges = (s.maxCharges ?? 0) > 1;
  const chargeText = hasCharges ? `${s.chargesReady ?? 0}/${s.maxCharges}` : "";
  const statusLabel = s.ready ? t("keigennRecord.ready") : t("keigennRecord.coolingDown");
  const statusValue = s.ready
    ? s.recastLeft > 0
      ? chargeText
        ? `${chargeText} · ${s.recastLeft}s`
        : `${s.recastLeft}s`
      : chargeText
    : s.recastLeft > 0
      ? `${s.recastLeft}s`
      : "";
  return {
    icon: s.icon,
    name: s.name,
    duration: s.recast1000ms > 0 ? String(s.recast1000ms) : "",
    sub: parts.filter(Boolean).join(" · "),
    statusLabel,
    statusValue,
    isCooldown: !s.ready,
  };
});

function positionPopover(triggerEl: HTMLElement, mode: string) {
  popoverStyle.value = {
    ...popoverStyle.value,
    visibility: "hidden",
  };

  nextTick(() => {
    if (!popoverVisible.value || !singletonPopover.value) return;

    const rect = triggerEl.getBoundingClientRect();
    const gap = 4;
    const margin = 4;
    const popoverRect = singletonPopover.value.getBoundingClientRect();
    const w = popoverRect.width;
    const h = popoverRect.height;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const placeVertical = mode === "death-recap" && rect.left < vw * 0.45;

    let left = 0;
    let top = rect.top;

    if (placeVertical) {
      left = rect.left;
      left = Math.max(margin, Math.min(left, Math.max(margin, vw - w - margin)));
      const belowTop = rect.bottom + gap;
      const aboveTop = rect.top - gap - h;
      if (belowTop + h <= vh - margin) {
        top = belowTop;
      } else if (aboveTop >= margin) {
        top = aboveTop;
      } else {
        top = Math.max(margin, Math.min(belowTop, vh - h - margin));
      }
    } else {
      left = mode === "amount" ? rect.right + gap : rect.left - gap - w;
      if (mode === "amount" && left + w > vw - margin) {
        const flippedLeft = rect.left - gap - w;
        if (flippedLeft >= margin) {
          left = flippedLeft;
        }
      } else if (mode !== "amount" && left < margin) {
        const flippedRight = rect.right + gap;
        if (flippedRight + w <= vw - margin) {
          left = flippedRight;
        }
      }
      left = Math.max(margin, Math.min(left, Math.max(margin, vw - w - margin)));

      if (top + h > vh - margin) {
        top = vh - h - margin;
      }
      top = Math.max(margin, top);
    }

    popoverStyle.value = {
      top: `${top}px`,
      left: `${left}px`,
      visibility: "visible",
    };
  });
}

function handleHover(
  row: RowVO,
  rowIdx: number,
  mode: "amount" | "skills" | "death-recap" | "status",
  triggerEl: HTMLElement,
  statusIndex = -1,
) {
  if (isPopoverPinned.value) return;
  if (
    popoverVisible.value &&
    hoveredRow.value?.key === row.key &&
    tooltipMode.value === mode &&
    (mode !== "status" || hoveredStatusIndex.value === statusIndex)
  )
    return;

  tooltipMode.value = mode;
  hoveredStatusIndex.value = statusIndex;
  if (mode === "death-recap") {
    hoveredRecapStatus.value = null;
    updateRecapData(row, rowIdx);
  }
  hoveredRow.value = row;
  popoverVisible.value = true;
  positionPopover(triggerEl, mode);
}

function pinRowPopover(
  row: RowVO,
  rowIdx: number,
  mode: "death-recap" | "skills",
  triggerEl: HTMLElement,
) {
  if (
    isPopoverPinned.value &&
    popoverVisible.value &&
    tooltipMode.value === mode &&
    hoveredRow.value?.key === row.key
  ) {
    isPopoverPinned.value = false;
    return;
  }
  tooltipMode.value = mode;
  hoveredStatusIndex.value = -1;
  clearRecapStatusHover();
  if (mode === "death-recap") {
    updateRecapData(row, rowIdx);
  }
  hoveredRow.value = row;
  isPopoverPinned.value = true;
  popoverVisible.value = true;
  positionPopover(triggerEl, mode);
}

function applyHoverTarget(el: EventTarget | null) {
  if (isPopoverPinned.value) return;
  const element = el instanceof Element ? el : el instanceof Node ? el.parentElement : null;
  if (element?.closest(".keigenn-singleton-popover")) return;

  const trigger = element?.closest("[data-row-index][data-hover-mode]") as HTMLElement | null;
  const d = props.columnar;
  if (trigger && d) {
    const physIdx = Number(trigger.dataset.rowIndex);
    if (Number.isInteger(physIdx) && physIdx >= 0 && physIdx < d.count) {
      const row = decodeColumnarRow(d, physIdx, locale.value);
      const mode = trigger.dataset.hoverMode as "amount" | "skills" | "death-recap" | "status";
      const statusIdx =
        trigger.dataset.statusIndex !== undefined ? Number(trigger.dataset.statusIndex) : -1;
      const anchorEl =
        mode === "amount" && !trigger.classList.contains("col-amount")
          ? ((trigger
              .closest(".keigenn-table-row")
              ?.querySelector(".col-amount") as HTMLElement | null) ?? trigger)
          : trigger;
      handleHover(row, physIdx, mode, anchorEl, statusIdx);
      return;
    }
  }

  if (popoverVisible.value) {
    closePopover();
  }
}

const lastMousePos = { x: 0, y: 0 };
let isPointerInsideTable = false;
let pendingMoveTarget: EventTarget | null = null;
let moveRafId = 0;
let scrollRafId = 0;
let scrollEndTimer: number | null = null;

function handleTableMouseEnter() {
  isPointerInsideTable = true;
}

function handleTableMouseLeave() {
  isPointerInsideTable = false;
  pendingMoveTarget = null;
  if (moveRafId) {
    cancelAnimationFrame(moveRafId);
    moveRafId = 0;
  }
  if (!isPopoverPinned.value && popoverVisible.value) {
    closePopover();
  }
}

function handleMouseMove(e: MouseEvent) {
  if (!isPointerInsideTable && !popoverVisible.value) {
    if (!(e.target instanceof Node) || !tableContainer.value?.contains(e.target)) return;
    isPointerInsideTable = true;
  }

  lastMousePos.x = e.clientX;
  lastMousePos.y = e.clientY;

  // ACT OverlayPlugin 转发无按键移动时也可能带有 buttons=1，不可据此拦截
  if (isPopoverPinned.value || isScrolling.value || isResizing.value) {
    return;
  }

  pendingMoveTarget = e.target;
  if (moveRafId) return;
  moveRafId = requestAnimationFrame(() => {
    moveRafId = 0;
    if (isPopoverPinned.value || isScrolling.value || isResizing.value) {
      return;
    }
    const target =
      pendingMoveTarget instanceof Node && pendingMoveTarget.isConnected
        ? pendingMoveTarget
        : document.elementFromPoint(lastMousePos.x, lastMousePos.y);
    applyHoverTarget(target);
  });
}

function handleBodyScroll() {
  if (contextMenuVisible.value) {
    contextMenuVisible.value = false;
  }
  const bodyEl = scrollBodyRef.value;
  const isAutoScroll =
    autoScrollTargetTop !== null &&
    bodyEl !== null &&
    Math.abs(bodyEl.scrollTop - autoScrollTargetTop) <= 1;
  if (isAutoScroll) {
    autoScrollTargetTop = null;
  } else if (popoverVisible.value) {
    closePopover();
  }
  if (!isScrolling.value) {
    isScrolling.value = true;
  }
  if (!scrollRafId) {
    scrollRafId = requestAnimationFrame(() => {
      scrollRafId = 0;
      syncScrollRange();
    });
  }
  if (scrollEndTimer !== null) {
    window.clearTimeout(scrollEndTimer);
  }
  scrollEndTimer = window.setTimeout(() => {
    scrollEndTimer = null;
    isScrolling.value = false;
    if (!isPopoverPinned.value && isPointerInsideTable) {
      nextTick(() => {
        if (isScrolling.value || isPopoverPinned.value || !isPointerInsideTable) {
          return;
        }
        const el = document.elementFromPoint(lastMousePos.x, lastMousePos.y);
        applyHoverTarget(el);
      });
    }
  }, SCROLL_END_DELAY);
}

function handleTableKeydown(e: KeyboardEvent) {
  if (e.key === "Escape" && popoverVisible.value) {
    closePopover();
  }
}

function handleWindowDismiss() {
  isPointerInsideTable = false;
  contextMenuVisible.value = false;
  closePopover();
}

onMounted(() => {
  window.addEventListener("mousemove", handleMouseMove, { passive: true });
  window.addEventListener("keydown", handleTableKeydown);
  window.addEventListener("blur", handleWindowDismiss);
  document.documentElement.addEventListener("mouseleave", handleWindowDismiss);
});

onBeforeUnmount(() => {
  window.removeEventListener("mousemove", handleMouseMove);
  window.removeEventListener("keydown", handleTableKeydown);
  window.removeEventListener("blur", handleWindowDismiss);
  document.documentElement.removeEventListener("mouseleave", handleWindowDismiss);
  window.removeEventListener("mousemove", handleResizeMove);
  window.removeEventListener("mouseup", handleResizeStop);
  if (moveRafId) cancelAnimationFrame(moveRafId);
  if (scrollRafId) cancelAnimationFrame(scrollRafId);
  if (scrollEndTimer !== null) window.clearTimeout(scrollEndTimer);
});

onClickOutside(contextMenu, () => {
  contextMenuVisible.value = false;
});

onClickOutside(
  singletonPopover,
  () => {
    if (isPopoverPinned.value) {
      closePopover();
    }
  },
  { ignore: ['[data-action="pin-death-recap"]', '[data-action="pin-skills"]'] },
);

const isResizing = ref(false);
let startX = 0;
let startWidth = 0;

function handleResizeStart(e: MouseEvent) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  isResizing.value = true;
  startX = e.clientX;
  startWidth = colWidths.value.action;

  window.addEventListener("mousemove", handleResizeMove);
  window.addEventListener("mouseup", handleResizeStop);
  document.body.style.cursor = "col-resize";
}

function handleResizeMove(e: MouseEvent) {
  if (!isResizing.value) return;
  const deltaX = e.clientX - startX;
  const maxWidth = isWide.value
    ? 250
    : getMaxNarrowActionWidth(tableWidth.value, getNarrowFixedColWidths(locale.value).total);
  const newWidth = Math.max(40, Math.min(maxWidth, startWidth + deltaX));
  actionWidth.value = newWidth;
}

function handleResizeStop() {
  if (!isResizing.value) return;
  isResizing.value = false;
  window.removeEventListener("mousemove", handleResizeMove);
  window.removeEventListener("mouseup", handleResizeStop);
  document.body.style.cursor = "";
  try {
    localStorage.setItem(ACTION_WIDTH_STORAGE_KEY, String(actionWidth.value));
  } catch {
    // 忽略存储写入异常
  }
}

let lastActCacheKey = "";
let cachedActionOptions: { label: string; value: string }[] = [];
let lastActIndices: number[] | undefined;

const actionOptions = computed(() => {
  const idxList = props.view.actionIndices;
  const d = props.columnar;
  const allLabel = allFilterStr.value;
  if (!d || d.count === 0) {
    lastActIndices = undefined;
    lastActCacheKey = "";
    return [{ label: allLabel, value: "" }];
  }
  const key = `${idxList.length}|${allLabel}`;
  if (idxList === lastActIndices && key === lastActCacheKey) {
    return cachedActionOptions;
  }
  lastActIndices = idxList;
  lastActCacheKey = key;
  const next: { label: string; value: string }[] = [{ label: allLabel, value: "" }];
  for (let i = 0; i < idxList.length; i++) {
    const act = d.strings[idxList[i]!] ?? "";
    next.push({ label: act, value: act });
  }
  cachedActionOptions = next;
  return next;
});

let lastTgtCacheKey = "";
let cachedTargetOptions: { label: string; fullLabel?: string; value: string; job: number }[] = [];
let lastTgtIndices: number[] | undefined;

const targetOptions = computed(() => {
  const actorIdxList = props.view.actorIndices;
  const d = props.columnar;
  const allLabel = allFilterStr.value;
  if (!d || d.count === 0) {
    lastTgtIndices = undefined;
    lastTgtCacheKey = "";
    return [{ label: allLabel, value: "", job: -1 }];
  }
  const anonymous = store.userOptions.anonymous;
  const curLocale = locale.value;
  const key = `${actorIdxList.length}|${anonymous ? 1 : 0}|${curLocale}`;
  if (actorIdxList === lastTgtIndices && key === lastTgtCacheKey) {
    return cachedTargetOptions;
  }
  lastTgtIndices = actorIdxList;
  lastTgtCacheKey = key;

  const byId = new Map<string, { id: string; name: string; jobEnum: number; job: string }>();
  for (let i = 0; i < actorIdxList.length; i++) {
    const actor = d.actors[actorIdxList[i]!];
    if (!actor || !actor.id || byId.has(actor.id)) continue;
    const job = Util.jobToFullName(Util.jobEnumToJob(actor.jobEnum), curLocale).simple2;
    byId.set(actor.id, { id: actor.id, name: actor.name, jobEnum: actor.jobEnum, job });
  }

  const players = Array.from(byId.values());
  const jobCount = new Map<string, number>();
  for (let i = 0; i < players.length; i++) {
    const job = players[i]!.job;
    jobCount.set(job, (jobCount.get(job) ?? 0) + 1);
  }
  players.sort(
    (a, b) =>
      (DEFAULT_JOB_SORT_INDEX.get(a.jobEnum) ?? -1) - (DEFAULT_JOB_SORT_INDEX.get(b.jobEnum) ?? -1),
  );
  const jobSeq = new Map<string, number>();
  const next: { label: string; fullLabel?: string; value: string; job: number }[] = [
    { label: allLabel, value: "", job: -1 },
  ];
  for (let i = 0; i < players.length; i++) {
    const p = players[i]!;
    let fullLabel = `${p.job}(${p.name})`;
    if (anonymous) {
      if ((jobCount.get(p.job) ?? 0) > 1) {
        const idx = (jobSeq.get(p.job) ?? 0) + 1;
        jobSeq.set(p.job, idx);
        fullLabel = `${p.job} #${idx}`;
      } else {
        fullLabel = p.job;
      }
    }
    next.push({
      label: p.job,
      fullLabel,
      value: p.id,
      job: p.jobEnum,
    });
  }
  cachedTargetOptions = next;
  return next;
});

function filterByAction() {
  if (contextMenuAction.value) {
    const val = contextMenuAction.value;
    actionFilter.value = actionFilter.value === val ? "" : val;
    contextMenuVisible.value = false;
  }
}

function filterByTarget() {
  if (contextMenuRow.value) {
    const val = contextMenuRow.value.targetId;
    targetFilter.value = targetFilter.value === val ? "" : val;
    contextMenuVisible.value = false;
  }
}

function handleJobImgError(e: Event) {
  const img = e.target as HTMLImageElement;
  if (img.src !== EMPTY_IMAGE) {
    img.src = EMPTY_IMAGE;
  }
}

function getDeathAction(physIdx: number, row: RowVO): string {
  if (row.type !== "death" || row.source === "地形杀") return "";
  const d = props.columnar;
  if (!d) return "";
  const lethalIdx = findLethalRowIndexForDeath(d, physIdx);
  if (lethalIdx < 0) return "";
  const cn = d.strings[d.actionCNStrIdxs[lethalIdx]!] ?? "";
  const raw = d.strings[d.actionStrIdxs[lethalIdx]!] ?? "";
  return props.actionKey === "actionCN" ? cn || raw : raw || cn;
}

function getRowFlagText(rowData: RowVO): string {
  if (
    rowData.effect === "damage done" ||
    rowData.type === "heal" ||
    rowData.type === "death" ||
    rowData.effect === "death"
  ) {
    return "";
  }
  return t(`keigennRecord.${rowData.effect}`);
}

let msgHdl: MessageHandler | null = null;

function buildRowCopyText(rowData: RowVO) {
  const {
    action,
    actionCN,
    amount,
    keigenns,
    time,
    type,
    effect,
    currentHp,
    maxHp,
    shield,
    reduction,
    jobEnum,
  } = rowData;
  const sp = effect === "damage done" ? "" : `,${t(`keigennRecord.${effect}`)}`;
  const job = Util.jobEnumToJob(jobEnum);
  const jobName = Util.jobToFullName(job, locale.value).simple2 || job;
  return `${time} ${jobName} ${props.actionKey === "action" ? action : actionCN} ${amount.toLocaleString()}(${t(`keigennRecord.${type}`)}) ${t(
    "keigennRecord.reduction",
  )}(${(reduction * 100).toFixed(0)}%):${
    keigenns.length === 0 && sp === ""
      ? t("keigennRecord.none")
      : keigenns.map((k) => (userOptions.statusCN ? k.name : k.effect)).join(",") + sp
  } ${t("keigennRecord.hp")}:${currentHp}(${Math.round(
    (currentHp / maxHp) * 100,
  )}%)+${t("keigennRecord.shield")}:${Math.round((maxHp * +shield) / 100)}(${shield}%)`;
}

function copyRowText(rowData: RowVO) {
  const result = buildRowCopyText(rowData);
  copyToClipboard(result)
    .then(() => {
      msgHdl?.close();
      msgHdl = ElMessage.success({
        message: t("keigennRecord.copySuccess"),
        duration: 800,
      });
    })
    .catch(() => ElMessage.error(t("keigennRecord.copyFailed")));
}

function copyLastRowBeforeDeath(deathRowIdx: number) {
  const d = props.columnar;
  if (!d) return;
  const lastIdx = findLastRowIndexBeforeDeath(d, deathRowIdx);
  if (lastIdx === -1) {
    ElMessage.warning(t("keigennRecord.noData"));
    return;
  }
  copyRowText(decodeColumnarRow(d, lastIdx, locale.value));
}

function findRowEntryByEventTarget(
  target: EventTarget | null,
): { row: RowVO; physIdx: number } | null {
  const rowEl = (target as HTMLElement | null)?.closest("[data-row-index]") as HTMLElement | null;
  const d = props.columnar;
  if (!rowEl || !d) return null;
  const physIdx = Number(rowEl.dataset.rowIndex);
  if (!Number.isInteger(physIdx) || physIdx < 0 || physIdx >= d.count) return null;
  return { row: decodeColumnarRow(d, physIdx, locale.value), physIdx };
}

function handleBodyClick(e: MouseEvent) {
  const target = e.target as HTMLElement | null;
  const actionEl = target?.closest("[data-action]") as HTMLElement | null;
  const entry = findRowEntryByEventTarget(target);
  if (!entry) return;
  const { row: rowData, physIdx } = entry;

  if (actionEl) {
    e.stopPropagation();
    const action = actionEl.dataset.action;
    if (action === "pin-death-recap") {
      pinRowPopover(rowData, physIdx, "death-recap", actionEl);
      return;
    }
    if (action === "pin-skills") {
      pinRowPopover(rowData, physIdx, "skills", actionEl);
      return;
    }
  }

  if (target?.closest(".col-skills")) {
    return;
  }

  if (rowData.type === "death") {
    copyLastRowBeforeDeath(physIdx);
    return;
  }
  copyRowText(rowData);
}

function handleBodyContextmenu(e: MouseEvent) {
  const entry = findRowEntryByEventTarget(e.target);
  if (!entry) return;
  const rowData = entry.row;
  contextMenuRow.value = rowData;
  contextMenuAction.value =
    rowData.type === "death"
      ? getDeathAction(entry.physIdx, rowData)
      : String(rowData[props.actionKey] ?? "");
  contextMenuX.value = Math.min(e.clientX, Math.max(8, window.innerWidth - 160));
  contextMenuY.value = Math.min(e.clientY, Math.max(8, window.innerHeight - 80));
  contextMenuVisible.value = true;
}

function scrollToBottom() {
  const bodyEl = scrollBodyRef.value;
  if (!bodyEl) return;
  const maxTop = Math.max(0, totalHeight.value - bodyEl.clientHeight);
  if (Math.abs(bodyEl.scrollTop - maxTop) > 1) {
    autoScrollTargetTop = maxTop;
  }
  bodyEl.scrollTop = maxTop;
  syncScrollRange(maxTop);
}

const popoverScaleStyle = computed(() => {
  if (!popoverVisible.value) return {};
  const baseScale =
    Number.isFinite(userOptions.scale) && userOptions.scale > 0 ? userOptions.scale : 1;
  let extraScale = 1;
  if (tooltipMode.value === "skills") {
    extraScale =
      Number.isFinite(userOptions.skillPopoverScale) && userOptions.skillPopoverScale > 0
        ? userOptions.skillPopoverScale
        : 1;
  } else if (tooltipMode.value === "amount") {
    extraScale =
      Number.isFinite(userOptions.amountPopoverScale) && userOptions.amountPopoverScale > 0
        ? userOptions.amountPopoverScale
        : 1;
  } else if (tooltipMode.value === "death-recap") {
    extraScale =
      Number.isFinite(userOptions.deathRecapPopoverScale) && userOptions.deathRecapPopoverScale > 0
        ? userOptions.deathRecapPopoverScale
        : 1;
  }
  const iconSizeMap = {
    matrix: userOptions.skillIconSizeMatrix,
    group: userOptions.skillIconSizeGroup,
    flat: userOptions.skillIconSizeFlat,
  };
  const rawIconSize = iconSizeMap[userOptions.skillLayout] ?? 24;
  const fallbackIconSize = userOptions.skillLayout === "matrix" ? 24 : 26;
  const iconSize = Number.isFinite(rawIconSize) && rawIconSize > 0 ? rawIconSize : fallbackIconSize;
  return {
    "--popover-scale": String(baseScale * extraScale),
    "--skill-icon-size": `${iconSize}px`,
    "--skill-icon-scale": String(iconSize / 28),
  };
});

const hoveredAmountDetail = computed(() => {
  const row = hoveredRow.value;
  if (!row || tooltipMode.value !== "amount") return null;
  const pre = getRowPreCalculated(row, userOptions.iconType, userOptions.statusCN);
  return {
    source: row.source,
    targetName: userOptions.anonymous ? row.job : row.target,
    targetIndex: row.targetIndex,
    targetCount: row.targetCount,
    currentHp: row.currentHp,
    hpPercent: pre.hpPercent,
    shield: row.shield,
    reduction: row.reduction,
    type: row.type,
    damageTypeClass: pre.damageTypeClass,
    originalDamageDisplay: pre.originalDamageDisplay,
  };
});

const hoveredSkills = computed(() => {
  const row = hoveredRow.value;
  if (!row || tooltipMode.value !== "skills") return [];
  return resolveRowKeySkills(row, props.skillHistory, locale.value);
});

defineExpose({ scrollToBottom });
</script>

<template>
  <div
    ref="tableContainer"
    class="table-container"
    :class="{ 'is-scrolling': isScrolling }"
    :style="{
      '--table-width': `${tableWidth}px`,
      '--action-width': `${colWidths.action}px`,
      '--col-time-w': `${colWidths.time}px`,
      '--col-target-w': `${colWidths.target}px`,
      '--col-amount-w': `${colWidths.amount}px`,
      '--col-reduction-w': `${colWidths.reduction}px`,
      '--col-skills-w': `${colWidths.skills}px`,
      '--col-keigenns-min-w': `${colWidths.keigennsMin}px`,
    }"
    @mouseenter="handleTableMouseEnter"
    @mouseleave="handleTableMouseLeave"
  >
    <div class="table-wrapper">
      <div
        v-if="tableWidth > 0 && tableHeight > 0"
        class="keigenn-table performance-table"
        role="table"
      >
        <div class="keigenn-table-header-row keigenn-table-header" role="row">
          <div
            class="keigenn-header-cell col-time is-align-center"
            role="columnheader"
            :style="{ order: columnOrderMap.time }"
          >
            <div class="header-static header-time">{{ t("keigennRecord.time") }}</div>
          </div>
          <div
            class="keigenn-header-cell col-action is-align-center"
            role="columnheader"
            :style="{ order: columnOrderMap.action }"
          >
            <div class="header-action-container">
              <FilterHeader
                :model-value="actionFilter"
                :options="actionOptions"
                :placeholder="t('keigennRecord.action')"
                :width="isWide ? '6em' : '4.5em'"
                @update="(v: string) => (actionFilter = v)"
              />
              <div
                class="resize-handle"
                :class="{ 'is-resizing': isResizing }"
                @mousedown="handleResizeStart"
              />
            </div>
          </div>
          <div
            class="keigenn-header-cell col-target is-align-center"
            role="columnheader"
            :style="{ order: columnOrderMap.target }"
          >
            <FilterHeader
              :model-value="targetFilter"
              :options="targetOptions"
              :placeholder="t('keigennRecord.target')"
              :width="isWide ? '4.4em' : '3.4em'"
              monospace
              @update="(v: string) => (targetFilter = v)"
            />
          </div>
          <div
            class="keigenn-header-cell col-amount is-align-right"
            role="columnheader"
            :style="{ order: columnOrderMap.amount }"
          >
            <div class="header-static">{{ t("keigennRecord.amount") }}</div>
          </div>
          <div
            class="keigenn-header-cell col-reduction is-align-right"
            role="columnheader"
            :style="{ order: columnOrderMap.reduction }"
          >
            <div class="header-static header-reduction">{{ t("keigennRecord.reduction") }}</div>
          </div>
          <div
            class="keigenn-header-cell col-keigenns is-align-left"
            role="columnheader"
            :style="{ order: columnOrderMap.keigenns }"
          >
            <div class="header-static">{{ t("keigennRecord.keigenns") }}</div>
          </div>
          <div
            class="keigenn-header-cell col-skills is-align-center"
            role="columnheader"
            :style="{ order: columnOrderMap.skills }"
          />
        </div>

        <div
          ref="scrollBodyRef"
          class="keigenn-table-body"
          role="rowgroup"
          @scroll.passive="handleBodyScroll"
          @click="handleBodyClick"
          @contextmenu="handleBodyContextmenu"
        >
          <div
            v-if="totalRowCount > 0"
            class="virtual-spacer"
            :style="{ height: `${totalHeight}px` }"
          >
            <div
              v-for="slot in visibleSlots"
              :key="slot.slotKey"
              class="keigenn-table-row"
              :class="{
                'row-death': slot.row.type === 'death',
                'is-popover-active': popoverVisible && hoveredRow?.key === slot.row.key,
              }"
              :data-row-index="slot.physIndex"
              :style="{ transform: `translate3d(0, ${slot.top}px, 0)` }"
              role="row"
            >
              <template v-if="slot.row.type === 'death'">
                <div class="keigenn-row-cell col-time is-align-center" role="cell">
                  {{ slot.row.time }}
                </div>
                <div class="keigenn-row-cell death-row-content" role="cell">
                  <div class="death-message-left">
                    <span v-if="deathTemplateParts.length === 0" class="death-skull">💀</span>
                    <img
                      v-if="slot.jobIconSrc"
                      :class="['death-job-icon', `cj${userOptions.iconType}`]"
                      :src="slot.jobIconSrc"
                      :alt="slot.row.job"
                      decoding="async"
                      @error="handleJobImgError"
                    />
                    <template v-if="deathTemplateParts.length > 0">
                      <span class="death-custom-text">
                        <template v-for="(part, pIdx) in deathTemplateParts" :key="pIdx">
                          <span
                            v-if="part.kind === 'param' && part.key === 'target'"
                            class="death-target-name"
                          >
                            {{ getDeathTemplateParamValue(slot, part.key) }}
                          </span>
                          <span v-else-if="part.kind === 'param'" class="death-cause">
                            {{ getDeathTemplateParamValue(slot, part.key) }}
                          </span>
                          <span v-else class="death-cause">{{ part.value }}</span>
                        </template>
                      </span>
                    </template>
                    <template v-else>
                      <span class="death-target-name">{{
                        userOptions.anonymous ? slot.row.job : slot.row.target
                      }}</span>
                      <span class="death-cause">{{
                        slot.row.source === "地形杀"
                          ? deathByTerrainText
                          : slot.deathAction
                            ? t("keigennRecord.deathBySourceAction", {
                                source: slot.row.source,
                                action: slot.deathAction,
                              })
                            : t("keigennRecord.deathBySource", { source: slot.row.source })
                      }}</span>
                    </template>
                  </div>
                  <div class="death-recap-right">
                    <span
                      class="death-recap-inline"
                      :data-row-index="slot.physIndex"
                      data-hover-mode="death-recap"
                      data-action="pin-death-recap"
                    >
                      <svg
                        class="death-recap-icon"
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                      <span>{{ deathRecapText }}</span>
                    </span>
                  </div>
                </div>
                <div class="keigenn-row-cell col-skills is-align-center" role="cell">
                  <div class="col-skills-inner">
                    <div
                      v-if="!isPvpTable"
                      class="view-icon"
                      :data-row-index="slot.physIndex"
                      data-hover-mode="skills"
                      data-action="pin-skills"
                    >
                      <svg viewBox="0 0 1024 1024" width="12" height="12" aria-hidden="true">
                        <path
                          fill="currentColor"
                          d="M512 896a384 384 0 1 0 0-768 384 384 0 0 0 0 768zm0 64a448 448 0 1 1 0-896 448 448 0 0 1 0 896z"
                        />
                        <path
                          fill="currentColor"
                          d="M480 256a32 32 0 0 1 32 32v256a32 32 0 0 1-64 0V288a32 32 0 0 1 32-32z"
                        />
                        <path
                          fill="currentColor"
                          d="M480 512h256q32 0 32 32t-32 32H480q-32 0-32-32t32-32z"
                        />
                      </svg>
                    </div>
                  </div>
                </div>
              </template>

              <template v-else>
                <div
                  class="keigenn-row-cell col-time is-align-center"
                  role="cell"
                  :style="{ order: columnOrderMap.time }"
                >
                  {{ slot.row.time }}
                </div>
                <div
                  class="keigenn-row-cell col-action is-align-center"
                  role="cell"
                  :style="{ order: columnOrderMap.action }"
                >
                  <span class="action-name-text">{{ String(slot.row[actionKey] ?? "") }}</span>
                </div>
                <div
                  class="keigenn-row-cell col-target is-align-center"
                  role="cell"
                  :style="{ order: columnOrderMap.target }"
                  :data-row-index="slot.physIndex"
                  data-hover-mode="amount"
                >
                  <div class="target" :class="{ 'has-hp-bar': userOptions.showTargetHpBar }">
                    <img
                      v-if="slot.jobIconSrc"
                      :class="[
                        store.isBrowser ? 'browser' : 'act',
                        'jobIcon',
                        `cj${userOptions.iconType}`,
                      ]"
                      :src="slot.jobIconSrc"
                      :alt="slot.row.jobIcon"
                      decoding="async"
                      @error="handleJobImgError"
                    />
                    <span v-else class="alt-text">{{ slot.row.job }}</span>
                    <div
                      v-if="userOptions.showTargetHpBar && slot.row.maxHp > 0"
                      class="target-hp-bar"
                      :class="{ 'is-text-target': !slot.jobIconSrc }"
                    >
                      <div
                        class="hp-segment"
                        :class="{ 'is-low': slot.hpPercent <= 25 }"
                        :style="{ width: `${slot.hpPercent}%` }"
                      />
                      <div
                        v-if="slot.shieldBar > 0"
                        class="shield-segment"
                        :style="{ width: `${slot.shieldBar}%` }"
                      />
                    </div>
                    <span
                      v-if="slot.row.hasDuplicate && !userOptions.anonymous"
                      class="has-duplicate"
                    >
                      {{ store.formatterName(slot.row.target) }}
                    </span>
                  </div>
                </div>
                <div
                  class="keigenn-row-cell col-amount is-align-right"
                  role="cell"
                  :style="{ order: columnOrderMap.amount }"
                  :data-row-index="slot.physIndex"
                  data-hover-mode="amount"
                >
                  <span class="amount">
                    <span :class="slot.preCalculated.damageTypeClass">{{
                      slot.preCalculated.amountDisplay
                    }}</span>
                  </span>
                </div>
                <div
                  class="keigenn-row-cell col-reduction is-align-right"
                  role="cell"
                  :style="{ order: columnOrderMap.reduction }"
                >
                  <span
                    class="col-reduction-number"
                    :style="{ color: slot.preCalculated.reductionColor }"
                    >{{ (slot.row.reduction * 100).toFixed(0) }}</span
                  >
                </div>
                <div
                  class="keigenn-row-cell col-keigenns is-align-left"
                  role="cell"
                  :style="{ order: columnOrderMap.keigenns }"
                >
                  <div class="status-container">
                    <span
                      v-for="(k, idx) in slot.preCalculated.keigenns"
                      :key="idx"
                      class="status"
                      :data-duration="k.duration"
                      :data-sourcePov="k.isPov"
                      :data-row-index="slot.physIndex"
                      data-hover-mode="status"
                      :data-status-index="idx"
                    >
                      <img
                        :class="['statusIcon', k.usefulClass]"
                        :src="k.src"
                        :alt="k.effect"
                        decoding="async"
                        :data-tried="undefined"
                        :data-hr-fallback="undefined"
                        @error="handleImgError"
                      />
                    </span>
                    <span v-if="slot.flagText" class="flags">{{ slot.flagText }}</span>
                  </div>
                </div>
                <div
                  class="keigenn-row-cell col-skills is-align-center"
                  role="cell"
                  :style="{ order: columnOrderMap.skills }"
                >
                  <div class="col-skills-inner">
                    <div
                      v-if="!isPvpTable"
                      class="view-icon"
                      :data-row-index="slot.physIndex"
                      data-hover-mode="skills"
                      data-action="pin-skills"
                    >
                      <svg viewBox="0 0 1024 1024" width="12" height="12" aria-hidden="true">
                        <path
                          fill="currentColor"
                          d="M512 896a384 384 0 1 0 0-768 384 384 0 0 0 0 768zm0 64a448 448 0 1 1 0-896 448 448 0 0 1 0 896z"
                        />
                        <path
                          fill="currentColor"
                          d="M480 256a32 32 0 0 1 32 32v256a32 32 0 0 1-64 0V288a32 32 0 0 1 32-32z"
                        />
                        <path
                          fill="currentColor"
                          d="M480 512h256q32 0 32 32t-32 32H480q-32 0-32-32t32-32z"
                        />
                      </svg>
                    </div>
                  </div>
                </div>
              </template>
            </div>
          </div>

          <div v-else class="keigenn-table-empty">
            <slot name="empty">
              <el-empty
                :description="store.isBrowser ? $t('keigennRecord.landing.desc') : undefined"
              />
            </slot>
          </div>
        </div>
      </div>
      <div
        v-if="contextMenuVisible"
        ref="contextMenu"
        class="context-menu"
        :style="{ top: `${contextMenuY}px`, left: `${contextMenuX}px` }"
      >
        <ul>
          <li v-if="contextMenuAction" @click="filterByAction">
            {{
              actionFilter === contextMenuAction
                ? t("keigennRecord.filter.action_cancel", {
                    actionName: contextMenuAction,
                  })
                : t("keigennRecord.filter.action_only", {
                    actionName: contextMenuAction,
                  })
            }}
          </li>

          <li @click="filterByTarget">
            {{
              targetFilter === contextMenuRow?.targetId
                ? t("keigennRecord.filter.target_cancel", {
                    jobName: contextMenuRow?.job ?? t("keigennRecord.this_job"),
                  })
                : t("keigennRecord.filter.target_only", {
                    jobName: contextMenuRow?.job ?? t("keigennRecord.this_job"),
                  })
            }}
          </li>
        </ul>
      </div>

      <Teleport to="body">
        <div
          v-if="popoverVisible && hoveredRow"
          ref="singletonPopover"
          class="keigenn-singleton-popover"
          :class="{ 'is-interactive': tooltipMode === 'death-recap' || tooltipMode === 'skills' }"
          :style="popoverStyle"
        >
          <div
            class="keigenn-popover-scale"
            :style="popoverScaleStyle"
            @scroll.passive="clearRecapStatusHover"
          >
            <template v-if="hoveredAmountDetail && tooltipMode === 'amount'">
              <AmountDetailView :detail="hoveredAmountDetail" />
            </template>

            <template v-else-if="hoveredRow && tooltipMode === 'skills'">
              <SkillCooldownView
                :skills="hoveredSkills"
                :target-id="hoveredRow.targetId"
                :layout="userOptions.skillLayout"
                :anonymous="userOptions.anonymous"
                :single-in-both="userOptions.singleInBoth"
                :pinned="isPopoverPinned"
                pinnable
                @toggle-pin="togglePopoverPin"
                @hover-skill="setSkillHover"
                @leave-skill="clearRecapStatusHover"
              />
            </template>

            <template v-else-if="hoveredRow && tooltipMode === 'status' && hoveredStatusInfo">
              <div
                class="status-popover-content"
                :class="{ 'has-effect': hoveredStatusInfo.effect }"
              >
                <div class="status-popover-identity">
                  <img
                    v-if="hoveredStatusInfo.src"
                    :src="hoveredStatusInfo.src"
                    class="status-popover-icon"
                    alt=""
                    @error="handleImgError"
                  />
                  <div class="status-popover-meta">
                    <div class="status-popover-heading">
                      <span class="status-popover-name">{{ hoveredStatusInfo.name }}</span>
                      <span v-if="hoveredStatusInfo.duration" class="status-popover-sub">
                        ({{ hoveredStatusInfo.duration }}s)
                      </span>
                    </div>
                    <span v-if="hoveredStatusInfo.source" class="status-popover-sub">
                      {{ hoveredStatusInfo.source }}
                    </span>
                  </div>
                </div>
                <div v-if="hoveredStatusInfo.effect" class="status-popover-effect">
                  <span :class="hoveredStatusInfo.effect.typeClass">
                    {{ hoveredStatusInfo.effect.type }}
                  </span>
                  <strong
                    class="status-popover-value"
                    :class="{ 'is-increased': hoveredStatusInfo.effect.increased }"
                  >
                    {{ hoveredStatusInfo.effect.value }}
                  </strong>
                </div>
              </div>
            </template>

            <template v-else-if="hoveredRow && tooltipMode === 'death-recap'">
              <DeathRecapView
                :summary="recapSummary"
                :rows="recapRows"
                :pinned="isPopoverPinned"
                pinnable
                @toggle-pin="togglePopoverPin"
                @hover-status="setRecapStatusHover"
                @leave-status="clearRecapStatusHover"
                @img-error="handleImgError"
              />
            </template>
          </div>
        </div>

        <div
          v-if="
            popoverVisible &&
            ((tooltipMode === 'death-recap' && hoveredRecapStatus) ||
              (tooltipMode === 'skills' && hoveredSkillSubInfo))
          "
          ref="recapStatusPopover"
          class="keigenn-singleton-popover keigenn-recap-status-popover"
          :style="recapStatusPopoverStyle"
        >
          <div class="keigenn-popover-scale" :style="popoverScaleStyle">
            <div
              v-if="tooltipMode === 'death-recap' && hoveredRecapStatus"
              class="status-popover-content"
              :class="{ 'has-effect': hoveredRecapStatus.effect }"
            >
              <div class="status-popover-identity">
                <img
                  v-if="hoveredRecapStatus.src"
                  :src="hoveredRecapStatus.src"
                  class="status-popover-icon"
                  alt=""
                  @error="handleImgError"
                />
                <div class="status-popover-meta">
                  <div class="status-popover-heading">
                    <span class="status-popover-name">{{ hoveredRecapStatus.name }}</span>
                    <span v-if="hoveredRecapStatus.duration" class="status-popover-sub">
                      ({{ hoveredRecapStatus.duration }}s)
                    </span>
                  </div>
                  <span v-if="hoveredRecapStatus.source" class="status-popover-sub">
                    {{ hoveredRecapStatus.source }}
                  </span>
                </div>
              </div>
              <div v-if="hoveredRecapStatus.effect" class="status-popover-effect">
                <span :class="hoveredRecapStatus.effect.typeClass">
                  {{ hoveredRecapStatus.effect.type }}
                </span>
                <strong
                  class="status-popover-value"
                  :class="{ 'is-increased': hoveredRecapStatus.effect.increased }"
                >
                  {{ hoveredRecapStatus.effect.value }}
                </strong>
              </div>
            </div>
            <div v-else-if="hoveredSkillSubInfo" class="status-popover-content has-effect">
              <div class="status-popover-identity">
                <img
                  v-if="hoveredSkillSubInfo.icon"
                  :src="hoveredSkillSubInfo.icon"
                  class="status-popover-icon is-square"
                  alt=""
                  @error="handleImgError"
                />
                <div class="status-popover-meta">
                  <div class="status-popover-heading">
                    <span class="status-popover-name">{{ hoveredSkillSubInfo.name }}</span>
                    <span v-if="hoveredSkillSubInfo.duration" class="status-popover-sub">
                      ({{ hoveredSkillSubInfo.duration }}s)
                    </span>
                  </div>
                  <span v-if="hoveredSkillSubInfo.sub" class="status-popover-sub">
                    {{ hoveredSkillSubInfo.sub }}
                  </span>
                </div>
              </div>
              <div class="status-popover-effect">
                <template v-if="hoveredSkillSubInfo.statusValue">
                  <span class="status-popover-sub">{{ hoveredSkillSubInfo.statusLabel }}</span>
                  <strong
                    class="status-popover-value"
                    :class="{ 'is-increased': hoveredSkillSubInfo.isCooldown }"
                  >
                    {{ hoveredSkillSubInfo.statusValue }}
                  </strong>
                </template>
                <strong
                  v-else
                  class="status-popover-value"
                  :class="{ 'is-increased': hoveredSkillSubInfo.isCooldown }"
                >
                  {{ hoveredSkillSubInfo.statusLabel }}
                </strong>
              </div>
            </div>
          </div>
        </div>
      </Teleport>
    </div>
  </div>
</template>

<style scoped lang="scss">
.col-time {
  width: var(--col-time-w, 40px);
  min-width: var(--col-time-w, 40px);
  max-width: var(--col-time-w, 40px);
  flex: 0 0 var(--col-time-w, 40px);
  font-variant-numeric: tabular-nums;
}

.col-action {
  width: var(--action-width, 64px);
  min-width: var(--action-width, 64px);
  max-width: var(--action-width, 64px);
  flex: 0 0 var(--action-width, 64px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.keigenn-header-cell.col-action,
.keigenn-header-cell.col-target {
  padding: 0;
  overflow: visible;
}

.header-action-container {
  position: relative;
  width: 100%;
  height: 100%;
  padding-right: 8px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
}

.resize-handle {
  position: absolute;
  top: 0;
  right: 3px;
  width: 6px;
  height: 100%;
  cursor: col-resize;
  z-index: 20;
  background-color: transparent;

  &::after {
    content: "";
    position: absolute;
    top: 20%;
    bottom: 20%;
    left: 2px;
    width: 2px;
    background-color: var(--el-color-primary, #409eff);
    border-radius: 1px;
    opacity: 0.65;
    transition:
      opacity 0.15s,
      background-color 0.15s;
  }

  &.is-resizing::after,
  &:hover::after {
    opacity: 1;
    background-color: var(--el-color-primary-light-3, #79bbff);
  }
}

.keigenn-header-cell.col-action:hover .resize-handle::after {
  opacity: 0.9;
}

.col-target {
  width: var(--col-target-w, 42px);
  min-width: var(--col-target-w, 42px);
  max-width: var(--col-target-w, 42px);
  flex: 0 0 var(--col-target-w, 42px);
}

.col-amount {
  width: var(--col-amount-w, 56px);
  min-width: var(--col-amount-w, 56px);
  max-width: var(--col-amount-w, 56px);
  flex: 0 0 var(--col-amount-w, 56px);
  font-variant-numeric: tabular-nums;
}

.keigenn-row-cell.col-amount {
  padding-left: 0;
}

.col-reduction {
  width: var(--col-reduction-w, 35px);
  min-width: var(--col-reduction-w, 35px);
  max-width: var(--col-reduction-w, 35px);
  flex: 0 0 var(--col-reduction-w, 35px);
  font-variant-numeric: tabular-nums;
}

.col-skills {
  width: var(--col-skills-w, 24px);
  min-width: var(--col-skills-w, 24px);
  max-width: var(--col-skills-w, 24px);
  flex: 0 0 var(--col-skills-w, 24px);
}

.col-keigenns {
  min-width: 0;
  flex: 1 1 0;
}

.table-container {
  height: 100%;
  width: 100%;
  display: flex;
  flex-direction: column;
}

.table-wrapper {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  position: relative;
}

.keigenn-table {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--el-text-color-regular);

  * {
    box-sizing: border-box;
  }
}

.keigenn-table-header-row {
  height: 24px;
  flex-shrink: 0;
  width: 100%;
  padding-right: 6px;
  display: flex;
  align-items: center;
  border-bottom: 1px solid var(--el-border-color-lighter);
  background-color: var(--el-fill-color-blank);
  color: var(--el-text-color-secondary);
  font-weight: 700;
  position: relative;
  z-index: 2;
}

.keigenn-header-cell {
  display: flex;
  align-items: center;
  height: 100%;
  padding: 0 2px;
  overflow: hidden;
  user-select: none;

  &.is-align-center {
    text-align: center;
    justify-content: center;
  }

  &.is-align-right {
    text-align: right;
    justify-content: flex-end;
  }

  &.is-align-left {
    text-align: left;
    justify-content: flex-start;
  }

  &.col-amount {
    padding-right: 6px;
  }

  &.col-keigenns {
    padding-left: 8px;
  }
}

.keigenn-table-body {
  flex: 1;
  min-height: 0;
  width: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-gutter: stable;
  contain: layout paint style;
  position: relative;

  &::-webkit-scrollbar {
    width: 6px;
  }

  &::-webkit-scrollbar-track {
    background: transparent;
  }

  &::-webkit-scrollbar-thumb {
    background-color: rgba(144, 147, 153, 0.35);
    border-radius: 3px;
  }

  &::-webkit-scrollbar-thumb:hover {
    background-color: rgba(144, 147, 153, 0.6);
  }
}

.virtual-spacer {
  position: relative;
  width: 100%;
  contain: layout style;
}

.table-container.is-scrolling .virtual-spacer {
  pointer-events: none;
}

.keigenn-table-empty {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.keigenn-table-row {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 28px;
  width: 100%;
  display: flex;
  align-items: center;
  border-bottom: 1px solid var(--el-border-color-lighter);
  contain: layout style;
  will-change: transform;

  .table-container:not(.is-scrolling) &:not(.row-death):hover,
  &:not(.row-death).is-popover-active {
    background-color: rgba(255, 255, 255, 0.06);
  }

  .table-container:not(.is-scrolling) &:hover .view-icon,
  &.is-popover-active .view-icon {
    opacity: 0.95;
    background-color: rgba(255, 255, 255, 0.08);
  }
}

.keigenn-row-cell {
  display: flex;
  align-items: center;
  height: 100%;
  padding: 0 2px;
  overflow: hidden;

  &.is-align-center {
    text-align: center;
    justify-content: center;
  }

  &.is-align-right {
    text-align: right;
    justify-content: flex-end;
  }

  &.is-align-left {
    text-align: left;
    justify-content: flex-start;
  }

  &.col-keigenns,
  &.col-time,
  &.col-skills {
    overflow: visible;
    background-color: transparent;
  }
}

.col-skills-inner {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  z-index: 10;
}

.view-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
  opacity: 0.38;
}

.amount {
  display: inline-block;
}

.context-menu {
  position: fixed;
  background-color: rgb(24, 25, 28);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.55);
  border-radius: 4px;
  min-width: 140px;
  padding: 4px 0;
  font-size: 12px;
  color: var(--el-text-color-primary);
  z-index: 3000;
  user-select: none;
}

.context-menu ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.context-menu ul li {
  padding: 5px 14px;
  line-height: 1.4;
  cursor: pointer;
  white-space: nowrap;
  color: var(--el-text-color-primary);
}

.context-menu ul li:hover {
  background-color: rgba(255, 255, 255, 0.08);
  color: var(--el-color-primary);
}

.context-menu ul li:active {
  background-color: var(--el-color-primary-dark-2);
}

.col-reduction-number {
  &::after {
    content: "%";
    font-size: 0.72em;
    margin-left: 1px;
  }
}

.header-reduction,
.header-time {
  white-space: nowrap;
}

.row-death {
  background: linear-gradient(90deg, rgba(165, 28, 28, 0.28) 0%, rgba(120, 20, 20, 0.18) 100%);
  cursor: pointer;
  transition: background 0.15s;

  .table-container:not(.is-scrolling) &:hover,
  &.is-popover-active {
    background: linear-gradient(90deg, rgba(185, 34, 34, 0.36) 0%, rgba(135, 24, 24, 0.26) 100%);

    .death-recap-inline {
      color: #ffd6d6;
      background: rgba(255, 82, 82, 0.18);
    }
  }

  .keigenn-row-cell {
    background-color: transparent;
  }
}

.death-row-content {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 0 2px;
  overflow: hidden;
}

.action-name-text {
  display: block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.death-message-left {
  flex: 1 1 auto;
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: #d6dbe3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 12px;
  line-height: 28px;
  text-align: left;
  cursor: pointer;

  .death-job-icon {
    width: 18px;
    height: 18px;
    object-fit: contain;
    flex-shrink: 0;

    // cj3 图片自带较大透明留白，按与普通行 .jobIcon 相同的比例补偿尺寸
    &.cj3 {
      width: 27px;
      height: 24px;
      margin: 0 -4px;
    }
  }

  .death-skull {
    flex-shrink: 0;
    line-height: 1;
  }

  .death-target-name {
    color: #88c6ff;
    font-weight: 600;
    flex-shrink: 0;
  }

  .death-cause {
    color: #aeb6c2;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .death-custom-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .death-terrain {
    color: #ffe58f;
    font-weight: 600;
  }
}

.death-recap-right {
  flex-shrink: 0;
  display: inline-flex;
  justify-content: flex-end;
  align-items: center;
  z-index: 12;
}

.death-recap-inline {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 18px;
  line-height: 18px;
  padding: 0 4px;
  border-radius: 3px;
  border: 1px solid transparent;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  color: #ffb4b4;
  background: rgba(255, 82, 82, 0.12);
  transition:
    color 0.15s,
    background-color 0.15s,
    border-color 0.15s;

  .death-recap-icon {
    flex-shrink: 0;
  }

  &:hover {
    color: #ffffff !important;
    background: rgba(255, 82, 82, 0.28) !important;
  }
}

.target {
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  position: relative;

  .has-duplicate {
    font-size: 12px;
    position: absolute;
    width: auto;
    text-align: center;
    font-weight: normal;
    left: 50%;
    bottom: 0;
    transform: translateX(-50%) scale(0.8);
    transform-origin: center bottom;
    text-shadow:
      -0.8px 0 0 black,
      0 0.8px 0 black,
      0.8px 0 0 black,
      0 -0.8px 0 black;
    white-space: nowrap;
  }

  .alt-text {
    // 西文等宽字体在前保证英文职业缩写等宽，中文回退微软雅黑避免 ACT CEF 点阵退化
    font-family:
      Consolas, SFMono-Regular, Menlo, Monaco, "Liberation Mono", "Courier New",
      "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", monospace;
    font-size: 12px;
    line-height: 1.2;
    white-space: nowrap;
  }

  .jobIcon {
    width: 24px;
    height: 24px;
    object-fit: contain;
    vertical-align: middle;
    position: relative;

    &.cj1 {
      top: 1px;
    }

    &.cj3 {
      width: 36px;
      height: 32px;
      flex-shrink: 0;
      margin: -2px 0;
    }
  }

  &.has-hp-bar {
    flex-direction: column;
    padding-bottom: 3px;

    .has-duplicate {
      bottom: 3px;
    }

    .jobIcon {
      width: 22px;
      height: 22px;

      &.cj1 {
        top: 1px;
      }

      &.cj3 {
        width: 33px;
        height: 29px;
        margin: -2px 0;
      }
    }
  }

  .target-hp-bar {
    position: absolute;
    left: 50%;
    bottom: 1px;
    z-index: 1;
    width: 18px;
    height: 2px;
    transform: translateX(-50%);
    border-radius: 1px;
    background: rgba(255, 255, 255, 0.12);
    overflow: hidden;
    display: flex;
    flex-shrink: 0;

    &.is-text-target {
      width: 24px;
    }

    .hp-segment {
      height: 100%;
      background: #4caf50;

      &.is-low {
        background: #ff5252;
      }
    }

    .shield-segment {
      height: 100%;
      background: #f5b731;
    }
  }
}

.status-container {
  display: flex;
  flex-wrap: nowrap;
  flex-direction: row;
  align-items: center;
  justify-content: flex-start;

  .status {
    position: relative;
    top: -2px;
    display: flex;
    align-items: center;
    flex-direction: column;
    justify-content: flex-end;

    &::before {
      content: attr(data-duration);
      z-index: 1;
      position: absolute;
      bottom: -4px;
      font-family:
        system-ui,
        -apple-system,
        sans-serif;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      width: 100%;
      text-align: center;
      transform: scale(0.6);
      transform-origin: center bottom;
      white-space: nowrap;
      text-shadow:
        -1px -1px 0 #000,
        1px -1px 0 #000,
        -1px 1px 0 #000,
        1px 1px 0 #000;
    }

    &[data-sourcePov="true"]::before {
      color: aquamarine;
    }
  }

  .statusIcon {
    display: block;
    width: 18px;
    height: 24px;
    object-fit: contain;
    vertical-align: middle;
  }

  .flags {
    margin-left: 5px;
    font-size: 11px;
    color: #cfd6e0;
    white-space: nowrap;
    flex-shrink: 0;
  }
}

.all-damage {
  color: #eaca84;
}
.physics {
  color: rgb(255, 100, 100);
}
.magic {
  color: rgb(100, 200, 255);
}
.darkness {
  color: rgb(255, 100, 255);
}
.is-heal {
  color: #4caf50;
}
.unuseful {
  opacity: 0.3;
}
.half-useful {
  opacity: 0.6;
}
.useful {
  opacity: 1;
}
</style>

<style lang="scss">
.keigenn-singleton-popover {
  position: fixed;
  z-index: 2000;
  pointer-events: none;
  width: max-content;
  max-width: calc(100vw - 8px);
  max-height: calc(100vh - 8px);
  overflow: hidden;

  &.is-interactive {
    pointer-events: auto;
  }

  &.keigenn-recap-status-popover {
    z-index: 2010;
  }

  .keigenn-popover-scale {
    display: inline-block;
    zoom: var(--popover-scale, 1);
    transform-origin: top left;
    padding: 6px 8px;
    background: rgb(24, 25, 29);
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 4px;
    color: rgb(214, 219, 227);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.65);
    font-size: 12px;
    line-height: 1.25;
    font-variant-numeric: tabular-nums;
    max-width: 100%;
    max-height: calc((100vh - 12px) / var(--popover-scale, 1));
    overflow-y: auto;
    box-sizing: border-box;
  }

  .status-popover-content {
    max-width: 240px;

    &.has-effect {
      min-width: 112px;
    }

    .status-popover-identity {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .status-popover-icon {
      width: 16px;
      height: 21px;
      object-fit: cover;
      flex-shrink: 0;

      &.is-square {
        width: 20px;
        height: 20px;
        border-radius: 2px;
      }
    }

    .status-popover-meta {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }

    .status-popover-heading {
      display: flex;
      gap: 3px;

      .status-popover-sub {
        flex: none;
      }
    }

    .status-popover-name {
      font-size: 12px;
      font-weight: 600;
      color: #e6ebf2;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .status-popover-sub {
      color: #9ba4b2;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .status-popover-effect {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      margin-top: 4px;
      padding-top: 3px;
      border-top: 1px solid rgba(255, 255, 255, 0.16);
    }

    .status-popover-value {
      color: #82d8c4;
      font-weight: 600;
      white-space: nowrap;

      &.is-increased {
        color: #ffab9b;
      }
    }
  }
}

.el-message {
  user-select: none;
}
</style>
