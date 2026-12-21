<script setup lang="ts">
import type { Lang } from "@/types/lang";
import { ZoomIn } from "@element-plus/icons-vue";
import { ElIcon, ElMessage, ElPopconfirm } from "element-plus";
import { computed, nextTick, onUnmounted, ref } from "vue";
import AmountDetailView from "@/components/keigennRecord2/AmountDetailView.vue";
import DeathRecapView from "@/components/keigennRecord2/DeathRecapView.vue";
import SettingLabel from "@/components/keigennRecord2/SettingLabel.vue";
import SkillCooldownView from "@/components/keigennRecord2/SkillCooldownView.vue";
import SkillSortPanel from "@/components/keigennRecord2/SkillSortPanel.vue";
import { useLang } from "@/composables/useLang";
import {
  buildActUrl,
  resetUserOptionsByKeys,
  useKeigennRecord2Store,
} from "@/store/keigennRecord2";
import { copyToClipboard } from "@/utils/clipboard";
import {
  getAmountDetailPreview,
  getDeathRecapPreview,
  getSkillLayoutPreviewSkills,
  getSkillLayoutPreviewTargetId,
} from "@/utils/keigennPreview";
import { getCachedJobIconUrl } from "@/utils/keigennRecord2";

const emit = defineEmits<{
  close: [];
}>();

const { t, locale } = useLang();
const store = useKeigennRecord2Store();
const userOptions = store.userOptions;
const settingsView = ref<"main" | "skill-sort">("main");

const LANG_OPTIONS: { value: Lang; label: string }[] = [
  { value: "zhCn", label: "简体中文" },
  { value: "zhTw", label: "繁體中文" },
  { value: "en", label: "English" },
  { value: "ja", label: "日本語" },
];

type SkillLayoutOption = "matrix" | "group" | "flat";
type SliderPreviewKind = "skill" | "amount" | "death-recap";
type SettingsPreviewState =
  | { kind: "layout"; layout: SkillLayoutOption }
  | { kind: "slider"; target: SliderPreviewKind }
  | null;

const TARGET_TYPE_OPTIONS: { value: "icon" | "job"; labelKey: string }[] = [
  { value: "icon", labelKey: "keigennRecord.settings.targetTypeIcon" },
  { value: "job", labelKey: "keigennRecord.settings.targetTypeJob" },
];

const SKILL_LAYOUT_OPTIONS: { value: SkillLayoutOption; labelKey: string }[] = [
  { value: "matrix", labelKey: "keigennRecord.settings.skillLayoutMatrix" },
  { value: "group", labelKey: "keigennRecord.settings.skillLayoutGroup" },
  { value: "flat", labelKey: "keigennRecord.settings.skillLayoutFlat" },
];

type SkillIconSizeKey = "skillIconSizeMatrix" | "skillIconSizeGroup" | "skillIconSizeFlat";

const SKILL_ICON_SIZE_META: Record<
  SkillLayoutOption,
  { key: SkillIconSizeKey; labelKey: string; min: number; max: number }
> = {
  matrix: {
    key: "skillIconSizeMatrix",
    labelKey: "keigennRecord.settings.skillIconSizeMatrix",
    min: 16,
    max: 32,
  },
  group: {
    key: "skillIconSizeGroup",
    labelKey: "keigennRecord.settings.skillIconSizeGroup",
    min: 18,
    max: 40,
  },
  flat: {
    key: "skillIconSizeFlat",
    labelKey: "keigennRecord.settings.skillIconSizeFlat",
    min: 18,
    max: 40,
  },
};

const activeIconSizeMeta = computed(
  () => SKILL_ICON_SIZE_META[userOptions.skillLayout] ?? SKILL_ICON_SIZE_META.matrix,
);

type MatrixColKey = "skillColsMatrixParty" | "skillColsMatrixOther" | "skillColsMatrixSelf";

const MATRIX_COL_LIMIT_META: { key: MatrixColKey; labelKey: string; min: number; max: number }[] = [
  { key: "skillColsMatrixParty", labelKey: "keigennRecord.scope.party", min: 1, max: 10 },
  { key: "skillColsMatrixOther", labelKey: "keigennRecord.scope.other", min: 1, max: 8 },
  { key: "skillColsMatrixSelf", labelKey: "keigennRecord.scope.self", min: 1, max: 8 },
];

const LINEAR_COL_LIMIT_META: Record<
  "group" | "flat",
  { key: "skillColsGroup" | "skillColsFlat"; labelKey: string; min: number; max: number }
> = {
  group: {
    key: "skillColsGroup",
    labelKey: "keigennRecord.settings.skillColsGroup",
    min: 2,
    max: 12,
  },
  flat: {
    key: "skillColsFlat",
    labelKey: "keigennRecord.settings.skillColsFlat",
    min: 3,
    max: 14,
  },
};

const activeLinearColLimitMeta = computed(() =>
  userOptions.skillLayout === "flat" ? LINEAR_COL_LIMIT_META.flat : LINEAR_COL_LIMIT_META.group,
);

function clampMatrixColInput(key: MatrixColKey, min: number, max: number) {
  const val = Number(userOptions[key]);
  if (!Number.isFinite(val) || val < min) {
    userOptions[key] = min;
  } else if (val > max) {
    userOptions[key] = max;
  } else {
    userOptions[key] = Math.round(val);
  }
  handleSliderBlur();
}

const settingsPanelRef = ref<HTMLElement | null>(null);
const settingsPreview = ref<SettingsPreviewState>(null);
const settingsPreviewRef = ref<HTMLElement | null>(null);
const settingsPreviewStyle = ref<Record<string, string>>({
  top: "0px",
  left: "0px",
  visibility: "hidden",
});
let activePreviewTriggerEl: HTMLElement | null = null;
let isSliderDragging = false;
let isPointerOverSlider = false;

const previewSkills = computed(() =>
  settingsPreview.value &&
  (settingsPreview.value.kind === "layout" ||
    (settingsPreview.value.kind === "slider" && settingsPreview.value.target === "skill"))
    ? getSkillLayoutPreviewSkills(locale.value)
    : [],
);
const previewTargetId = getSkillLayoutPreviewTargetId();
const previewAmountDetail = computed(() =>
  getAmountDetailPreview(userOptions.anonymous, locale.value),
);
const previewDeathRecap = computed(() =>
  getDeathRecapPreview(
    userOptions.anonymous,
    t("keigennRecord.recapMaxHp", { hp: "200,949" }),
    t("keigennRecord.overkillDiff", { amount: "139,560" }),
    locale.value,
  ),
);

const settingsPreviewScaleStyle = computed(() => {
  const preview = settingsPreview.value;
  if (!preview) return {};
  const baseScale =
    Number.isFinite(userOptions.scale) && userOptions.scale > 0 ? userOptions.scale : 1;
  if (preview.kind === "layout" || (preview.kind === "slider" && preview.target === "skill")) {
    const layout = preview.kind === "layout" ? preview.layout : userOptions.skillLayout;
    const extraScale =
      Number.isFinite(userOptions.skillPopoverScale) && userOptions.skillPopoverScale > 0
        ? userOptions.skillPopoverScale
        : 1;
    const meta = SKILL_ICON_SIZE_META[layout] ?? SKILL_ICON_SIZE_META.matrix;
    const rawIconSize = userOptions[meta.key];
    const fallbackIconSize = layout === "matrix" ? 24 : 26;
    const iconSize =
      Number.isFinite(rawIconSize) && rawIconSize > 0 ? rawIconSize : fallbackIconSize;
    return {
      "--preview-scale": String(baseScale * extraScale),
      "--skill-icon-size": `${iconSize}px`,
      "--skill-icon-scale": String(iconSize / 28),
    };
  }
  const extraScale =
    preview.target === "amount" &&
    Number.isFinite(userOptions.amountPopoverScale) &&
    userOptions.amountPopoverScale > 0
      ? userOptions.amountPopoverScale
      : preview.target === "death-recap" &&
          Number.isFinite(userOptions.deathRecapPopoverScale) &&
          userOptions.deathRecapPopoverScale > 0
        ? userOptions.deathRecapPopoverScale
        : 1;
  return {
    "--preview-scale": String(baseScale * extraScale),
  };
});

function computeVerticalPreviewPos(triggerRect: DOMRect, previewRect: DOMRect) {
  const gap = 6;
  const margin = 6;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = previewRect.width;
  const h = previewRect.height;

  // 仅依据触发器在视口中的上下剩余空间决定方向，保证各选项预览方向一致
  const preferBelow = vh - triggerRect.bottom >= triggerRect.top;
  const top = preferBelow
    ? Math.min(triggerRect.bottom + gap, Math.max(margin, vh - h - margin))
    : Math.max(margin, triggerRect.top - gap - h);

  const centeredLeft = triggerRect.left + triggerRect.width / 2 - w / 2;
  const left = Math.max(margin, Math.min(centeredLeft, Math.max(margin, vw - w - margin)));
  return { top, left };
}

function computeSidePreviewPos(panelRect: DOMRect, rowRect: DOMRect, previewRect: DOMRect) {
  const gap = 8;
  const margin = 6;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = previewRect.width;
  const h = previewRect.height;

  const rightLeft = panelRect.right + gap;
  const leftLeft = panelRect.left - gap - w;
  if (rightLeft + w <= vw - margin) {
    return {
      left: rightLeft,
      top: Math.max(margin, Math.min(rowRect.top, vh - h - margin)),
    };
  }
  if (leftLeft >= margin) {
    return {
      left: leftLeft,
      top: Math.max(margin, Math.min(rowRect.top, vh - h - margin)),
    };
  }
  return computeVerticalPreviewPos(rowRect, previewRect);
}

function positionSettingsPreview() {
  nextTick(() => {
    const el = settingsPreviewRef.value;
    const trigger = activePreviewTriggerEl;
    const state = settingsPreview.value;
    if (!el || !trigger || !state) return;

    const triggerRect = trigger.getBoundingClientRect();
    const previewRect = el.getBoundingClientRect();
    const pos =
      state.kind === "slider" && settingsPanelRef.value
        ? computeSidePreviewPos(
            settingsPanelRef.value.getBoundingClientRect(),
            triggerRect,
            previewRect,
          )
        : computeVerticalPreviewPos(triggerRect, previewRect);

    settingsPreviewStyle.value = {
      top: `${Math.round(pos.top)}px`,
      left: `${Math.round(pos.left)}px`,
      visibility: "visible",
    };
  });
}

function openButtonPreview(state: Exclude<SettingsPreviewState, null>, event: Event) {
  activePreviewTriggerEl = event.currentTarget as HTMLElement | null;
  settingsPreview.value = state;
  settingsPreviewStyle.value = { top: "0px", left: "0px", visibility: "hidden" };
  positionSettingsPreview();
}

function closeButtonPreview() {
  if (isSliderDragging) return;
  settingsPreview.value = null;
  activePreviewTriggerEl = null;
}

function openSliderPreview(target: SliderPreviewKind, event: Event) {
  isPointerOverSlider = true;
  activePreviewTriggerEl = event.currentTarget as HTMLElement | null;
  const alreadySame =
    settingsPreview.value?.kind === "slider" && settingsPreview.value.target === target;
  settingsPreview.value = { kind: "slider", target };
  if (!alreadySame) {
    settingsPreviewStyle.value = { top: "0px", left: "0px", visibility: "hidden" };
  }
  positionSettingsPreview();
}

function handleSliderInput(target: SliderPreviewKind, event: Event) {
  const row = (event.currentTarget as HTMLElement | null)?.closest(
    ".setting-row",
  ) as HTMLElement | null;
  if (row) activePreviewTriggerEl = row;
  settingsPreview.value = { kind: "slider", target };
  positionSettingsPreview();
}

function handleWindowSliderPointerUp() {
  isSliderDragging = false;
  if (!isPointerOverSlider) {
    settingsPreview.value = null;
    activePreviewTriggerEl = null;
  }
}

function handleSliderPointerDown(target: SliderPreviewKind, event: Event) {
  isSliderDragging = true;
  const row = (event.currentTarget as HTMLElement | null)?.closest(
    ".setting-row",
  ) as HTMLElement | null;
  if (row) activePreviewTriggerEl = row;
  settingsPreview.value = { kind: "slider", target };
  positionSettingsPreview();
  window.removeEventListener("pointerup", handleWindowSliderPointerUp);
  window.addEventListener("pointerup", handleWindowSliderPointerUp, { once: true });
}

function handleSliderMouseLeave() {
  isPointerOverSlider = false;
  if (!isSliderDragging) {
    settingsPreview.value = null;
    activePreviewTriggerEl = null;
  }
}

function handleSliderBlur() {
  if (!isSliderDragging && !isPointerOverSlider) {
    settingsPreview.value = null;
    activePreviewTriggerEl = null;
  }
}

function openSkillSortView() {
  isSliderDragging = false;
  isPointerOverSlider = false;
  settingsPreview.value = null;
  activePreviewTriggerEl = null;
  settingsView.value = "skill-sort";
}

function resetOptions() {
  store.resetUserOptions();
}

function copyActUrl() {
  copyToClipboard(buildActUrl(userOptions))
    .then(() =>
      ElMessage.success({ message: t("keigennRecord.settings.copyActSuccess"), duration: 1200 }),
    )
    .catch(() => ElMessage.error(t("keigennRecord.copyFailed")));
}

onUnmounted(() => {
  window.removeEventListener("pointerup", handleWindowSliderPointerUp);
});
</script>

<template>
  <div class="settings-backdrop" @click.self="emit('close')">
    <div
      ref="settingsPanelRef"
      class="settings-panel"
      :class="{ 'is-sort-view': settingsView === 'skill-sort' }"
    >
      <template v-if="settingsView === 'main'">
        <div class="settings-body">
          <div class="setting-row setting-wrap-row">
            <SettingLabel :label="$t('keigennRecord.settings.lang')" :reset-keys="['lang']" />
            <div class="icon-type-group">
              <button
                v-for="opt in LANG_OPTIONS"
                :key="opt.value"
                type="button"
                class="toolbar-btn icon-type-btn"
                :class="{ 'is-active': userOptions.lang === opt.value }"
                @click="userOptions.lang = opt.value"
              >
                {{ opt.label }}
              </button>
            </div>
          </div>

          <div class="settings-divider" />

          <div class="setting-row">
            <SettingLabel :label="$t('keigennRecord.settings.scale')" :reset-keys="['scale']" />
            <span class="setting-ctrl">
              <input
                v-model.number="userOptions.scale"
                type="range"
                min="0.6"
                max="2"
                step="0.05"
                @dblclick="resetUserOptionsByKeys(userOptions, ['scale'])"
              />
              <span class="setting-val">{{ Number(userOptions.scale).toFixed(2) }}</span>
            </span>
          </div>
          <div
            class="setting-row"
            @mouseenter="openSliderPreview('amount', $event)"
            @mouseleave="handleSliderMouseLeave"
          >
            <SettingLabel
              :label="$t('keigennRecord.settings.amountPopoverScale')"
              :reset-keys="['amountPopoverScale']"
            />
            <span class="setting-ctrl">
              <input
                v-model.number="userOptions.amountPopoverScale"
                type="range"
                min="0.6"
                max="2"
                step="0.05"
                @pointerdown="handleSliderPointerDown('amount', $event)"
                @input="handleSliderInput('amount', $event)"
                @blur="handleSliderBlur"
                @dblclick="resetUserOptionsByKeys(userOptions, ['amountPopoverScale'])"
              />
              <span class="setting-val">{{
                Number(userOptions.amountPopoverScale).toFixed(2)
              }}</span>
            </span>
          </div>
          <div
            class="setting-row"
            @mouseenter="openSliderPreview('death-recap', $event)"
            @mouseleave="handleSliderMouseLeave"
          >
            <SettingLabel
              :label="$t('keigennRecord.settings.deathRecapPopoverScale')"
              :reset-keys="['deathRecapPopoverScale']"
            />
            <span class="setting-ctrl">
              <input
                v-model.number="userOptions.deathRecapPopoverScale"
                type="range"
                min="0.6"
                max="2"
                step="0.05"
                @pointerdown="handleSliderPointerDown('death-recap', $event)"
                @input="handleSliderInput('death-recap', $event)"
                @blur="handleSliderBlur"
                @dblclick="resetUserOptionsByKeys(userOptions, ['deathRecapPopoverScale'])"
              />
              <span class="setting-val">{{
                Number(userOptions.deathRecapPopoverScale).toFixed(2)
              }}</span>
            </span>
          </div>
          <div class="setting-row">
            <SettingLabel :label="$t('keigennRecord.settings.opacity')" :reset-keys="['opacity']" />
            <span class="setting-ctrl">
              <input
                v-model.number="userOptions.opacity"
                type="range"
                min="0.1"
                max="1"
                step="0.05"
                @dblclick="resetUserOptionsByKeys(userOptions, ['opacity'])"
              />
              <span class="setting-val">{{ Number(userOptions.opacity).toFixed(2) }}</span>
            </span>
          </div>
          <div class="setting-row setting-wrap-row">
            <SettingLabel
              :label="$t('keigennRecord.settings.targetType')"
              :reset-keys="['targetType']"
            />
            <div class="icon-type-group">
              <button
                v-for="opt in TARGET_TYPE_OPTIONS"
                :key="opt.value"
                type="button"
                class="toolbar-btn icon-type-btn"
                :class="{ 'is-active': userOptions.targetType === opt.value }"
                @click="userOptions.targetType = opt.value"
              >
                {{ $t(opt.labelKey) }}
              </button>
            </div>
          </div>
          <div
            v-if="userOptions.targetType === 'icon'"
            class="setting-row setting-wrap-row setting-sub-row"
          >
            <SettingLabel
              :label="$t('keigennRecord.settings.iconType')"
              :reset-keys="['iconType']"
            />
            <div class="choice-grid is-cols-4">
              <button
                v-for="val in [1, 2, 3, 4]"
                :key="val"
                type="button"
                class="choice-option-btn"
                :class="{ 'is-active': userOptions.iconType === val }"
                @click="userOptions.iconType = val"
              >
                <span class="choice-option-key">{{ val }}.</span>
                <span class="job-icon-style-slot">
                  <img
                    :src="getCachedJobIconUrl('Paladin', val)"
                    class="job-icon-style-img"
                    :class="`is-style-${val}`"
                    alt=""
                  />
                </span>
              </button>
            </div>
          </div>
          <div class="setting-row">
            <SettingLabel
              :label="$t('keigennRecord.settings.showTargetHpBar')"
              :reset-keys="['showTargetHpBar']"
            />
            <input v-model="userOptions.showTargetHpBar" type="checkbox" />
          </div>
          <div class="setting-row setting-wrap-row">
            <SettingLabel
              :label="$t('keigennRecord.settings.minimizeStyle')"
              :reset-keys="['minimizeStyle']"
            />
            <div class="choice-grid is-cols-2">
              <button
                type="button"
                class="choice-option-btn"
                :class="{ 'is-active': userOptions.minimizeStyle === 'text' }"
                @click="userOptions.minimizeStyle = 'text'"
              >
                <span class="choice-option-key">1.</span>
                <span class="minimize-sample is-text">
                  <ElIcon :size="10">
                    <ZoomIn />
                  </ElIcon>
                  <span>{{ $t("keigennRecord.minimizeLabel") }}</span>
                </span>
              </button>
              <button
                type="button"
                class="choice-option-btn"
                :class="{ 'is-active': userOptions.minimizeStyle === 'icon' }"
                @click="userOptions.minimizeStyle = 'icon'"
              >
                <span class="choice-option-key">2.</span>
                <span class="minimize-sample is-icon">
                  <ElIcon :size="12">
                    <ZoomIn />
                  </ElIcon>
                </span>
              </button>
            </div>
          </div>

          <div class="settings-divider" />

          <div class="setting-row">
            <SettingLabel
              :label="$t('keigennRecord.settings.anonymous')"
              :reset-keys="['anonymous']"
            />
            <input v-model="userOptions.anonymous" type="checkbox" />
          </div>
          <div class="setting-row">
            <SettingLabel
              :label="$t('keigennRecord.settings.actionCN')"
              :reset-keys="['actionCN']"
            />
            <input v-model="userOptions.actionCN" type="checkbox" />
          </div>
          <div class="setting-row">
            <SettingLabel
              :label="$t('keigennRecord.settings.statusCN')"
              :reset-keys="['statusCN']"
            />
            <input v-model="userOptions.statusCN" type="checkbox" />
          </div>
          <div class="setting-row">
            <SettingLabel :label="$t('keigennRecord.settings.parseAA')" :reset-keys="['parseAA']" />
            <input v-model="userOptions.parseAA" type="checkbox" />
          </div>
          <div class="setting-row">
            <SettingLabel
              :label="$t('keigennRecord.settings.parseDoT')"
              :reset-keys="['parseDoT']"
            />
            <input v-model="userOptions.parseDoT" type="checkbox" />
          </div>
          <div class="setting-row">
            <SettingLabel :label="$t('keigennRecord.settings.orderTop')" :reset-keys="['order']" />
            <input
              type="checkbox"
              :checked="userOptions.order === 'unshift'"
              @change="
                userOptions.order = ($event.target as HTMLInputElement).checked ? 'unshift' : 'push'
              "
            />
          </div>
          <div class="setting-row">
            <SettingLabel
              :label="$t('keigennRecord.settings.minimize')"
              :reset-keys="['minimize']"
            />
            <input v-model="userOptions.minimize" type="checkbox" />
          </div>
          <div class="setting-row">
            <SettingLabel
              :label="$t('keigennRecord.settings.wipeSummary')"
              :reset-keys="['wipeSummary']"
            />
            <input v-model="userOptions.wipeSummary" type="checkbox" />
          </div>
          <div v-if="userOptions.wipeSummary" class="setting-row">
            <SettingLabel
              :label="$t('keigennRecord.settings.wipeSummaryTts')"
              :reset-keys="['wipeSummaryTts']"
            />
            <input v-model="userOptions.wipeSummaryTts" type="checkbox" />
          </div>

          <div class="settings-divider" />

          <div class="setting-row setting-wrap-row">
            <SettingLabel
              :label="$t('keigennRecord.settings.skillLayout')"
              :reset-keys="['skillLayout']"
            />
            <div class="icon-type-group">
              <button
                v-for="opt in SKILL_LAYOUT_OPTIONS"
                :key="opt.value"
                type="button"
                class="toolbar-btn icon-type-btn"
                :class="{ 'is-active': userOptions.skillLayout === opt.value }"
                @click="userOptions.skillLayout = opt.value"
                @mouseenter="openButtonPreview({ kind: 'layout', layout: opt.value }, $event)"
                @mouseleave="closeButtonPreview"
                @focus="openButtonPreview({ kind: 'layout', layout: opt.value }, $event)"
                @blur="closeButtonPreview"
              >
                {{ $t(opt.labelKey) }}
              </button>
            </div>
          </div>
          <div v-if="userOptions.skillLayout === 'matrix'" class="setting-row setting-sub-row">
            <SettingLabel
              :label="$t('keigennRecord.settings.singleInBoth')"
              :reset-keys="['singleInBoth']"
            />
            <input v-model="userOptions.singleInBoth" type="checkbox" />
          </div>
          <div
            class="setting-row"
            @mouseenter="openSliderPreview('skill', $event)"
            @mouseleave="handleSliderMouseLeave"
          >
            <SettingLabel
              :label="$t(activeIconSizeMeta.labelKey)"
              :reset-keys="[activeIconSizeMeta.key]"
            />
            <span class="setting-ctrl">
              <input
                v-model.number="userOptions[activeIconSizeMeta.key]"
                type="range"
                :min="activeIconSizeMeta.min"
                :max="activeIconSizeMeta.max"
                step="1"
                @pointerdown="handleSliderPointerDown('skill', $event)"
                @input="handleSliderInput('skill', $event)"
                @blur="handleSliderBlur"
                @dblclick="resetUserOptionsByKeys(userOptions, [activeIconSizeMeta.key])"
              />
              <span class="setting-val">{{ userOptions[activeIconSizeMeta.key] }}px</span>
            </span>
          </div>
          <div
            v-if="userOptions.skillLayout === 'matrix'"
            class="setting-row setting-wrap-row"
            @mouseenter="openSliderPreview('skill', $event)"
            @mouseleave="handleSliderMouseLeave"
          >
            <SettingLabel
              :label="$t('keigennRecord.settings.skillColsMatrix')"
              :reset-keys="['skillColsMatrixParty', 'skillColsMatrixOther', 'skillColsMatrixSelf']"
            />
            <div class="col-limit-group">
              <div v-for="col in MATRIX_COL_LIMIT_META" :key="col.key" class="col-limit-item">
                <span class="col-limit-label">{{ $t(col.labelKey) }}</span>
                <input
                  v-model.number="userOptions[col.key]"
                  type="number"
                  :min="col.min"
                  :max="col.max"
                  class="col-limit-input"
                  @focus="openSliderPreview('skill', $event)"
                  @input="handleSliderInput('skill', $event)"
                  @blur="clampMatrixColInput(col.key, col.min, col.max)"
                />
              </div>
            </div>
          </div>
          <div
            v-else
            class="setting-row"
            @mouseenter="openSliderPreview('skill', $event)"
            @mouseleave="handleSliderMouseLeave"
          >
            <SettingLabel
              :label="$t(activeLinearColLimitMeta.labelKey)"
              :reset-keys="[activeLinearColLimitMeta.key]"
            />
            <span class="setting-ctrl">
              <input
                v-model.number="userOptions[activeLinearColLimitMeta.key]"
                type="range"
                :min="activeLinearColLimitMeta.min"
                :max="activeLinearColLimitMeta.max"
                step="1"
                @pointerdown="handleSliderPointerDown('skill', $event)"
                @input="handleSliderInput('skill', $event)"
                @blur="handleSliderBlur"
                @dblclick="resetUserOptionsByKeys(userOptions, [activeLinearColLimitMeta.key])"
              />
              <span class="setting-val">{{ userOptions[activeLinearColLimitMeta.key] }}</span>
            </span>
          </div>
          <div
            class="setting-row"
            @mouseenter="openSliderPreview('skill', $event)"
            @mouseleave="handleSliderMouseLeave"
          >
            <SettingLabel
              :label="$t('keigennRecord.settings.skillPopoverScale')"
              :reset-keys="['skillPopoverScale']"
            />
            <span class="setting-ctrl">
              <input
                v-model.number="userOptions.skillPopoverScale"
                type="range"
                min="0.6"
                max="2"
                step="0.05"
                @pointerdown="handleSliderPointerDown('skill', $event)"
                @input="handleSliderInput('skill', $event)"
                @blur="handleSliderBlur"
                @dblclick="resetUserOptionsByKeys(userOptions, ['skillPopoverScale'])"
              />
              <span class="setting-val">{{
                Number(userOptions.skillPopoverScale).toFixed(2)
              }}</span>
            </span>
          </div>
          <div class="setting-row setting-wrap-row">
            <SettingLabel
              :label="$t('keigennRecord.settings.skillSort')"
              :reset-keys="['jobOrder', 'jobSkillOrder']"
            />
            <button type="button" class="toolbar-btn icon-type-btn" @click="openSkillSortView">
              {{ $t("keigennRecord.settings.configure") }} ›
            </button>
          </div>
        </div>
        <div class="settings-footer">
          <ElPopconfirm
            :title="$t('keigennRecord.settings.resetConfirm')"
            :confirm-button-text="$t('keigennRecord.settings.confirm')"
            :cancel-button-text="$t('keigennRecord.settings.cancel')"
            :width="184"
            :hide-after="0"
            placement="top-start"
            popper-class="keigenn-settings-popconfirm"
            @confirm="resetOptions"
          >
            <template #reference>
              <button type="button" class="toolbar-btn">
                {{ $t("keigennRecord.settings.resetDefaults") }}
              </button>
            </template>
          </ElPopconfirm>
          <button
            v-if="store.isBrowser"
            type="button"
            class="toolbar-btn toolbar-btn-primary"
            @click="copyActUrl"
          >
            {{ $t("keigennRecord.settings.copyActUrl") }}
          </button>
          <button v-else type="button" class="toolbar-btn" @click="emit('close')">
            {{ $t("keigennRecord.settings.close") }}
          </button>
        </div>
      </template>
      <SkillSortPanel v-else @back="settingsView = 'main'" @close="emit('close')" />
    </div>

    <Teleport to="body">
      <div
        v-if="settingsPreview"
        ref="settingsPreviewRef"
        class="skill-layout-preview-popover"
        :style="settingsPreviewStyle"
      >
        <div class="settings-preview-scale" :style="settingsPreviewScaleStyle">
          <SkillCooldownView
            v-if="settingsPreview.kind === 'layout'"
            :skills="previewSkills"
            :target-id="previewTargetId"
            :layout="settingsPreview.layout"
            :anonymous="userOptions.anonymous"
            :single-in-both="userOptions.singleInBoth"
          />
          <SkillCooldownView
            v-else-if="settingsPreview.target === 'skill'"
            :skills="previewSkills"
            :target-id="previewTargetId"
            :layout="userOptions.skillLayout"
            :anonymous="userOptions.anonymous"
            :single-in-both="userOptions.singleInBoth"
          />
          <DeathRecapView
            v-else-if="settingsPreview.target === 'death-recap'"
            :summary="previewDeathRecap.summary"
            :rows="previewDeathRecap.rows"
          />
          <AmountDetailView v-else :detail="previewAmountDetail" />
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style lang="scss" scoped>
.toolbar-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 9px;
  font-family: inherit;
  font-size: 12px;
  line-height: 1;
  color: #c5ccd6;
  background-color: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 2px;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color 0.12s ease,
    border-color 0.12s ease,
    color 0.12s ease;

  &:hover {
    color: #ffffff;
    background-color: rgba(255, 255, 255, 0.11);
    border-color: rgba(255, 255, 255, 0.3);
  }

  &.is-active {
    color: #ffffff;
    background-color: rgba(64, 158, 255, 0.24);
    border-color: rgba(64, 158, 255, 0.72);
  }

  &.toolbar-btn-primary {
    color: #ffffff;
    background-color: #2f6fd6;
    border-color: #4683e6;

    &:hover {
      background-color: #3b7be0;
      border-color: #6298ee;
    }
  }
}

.settings-backdrop {
  position: fixed;
  inset: 0;
  z-index: 3500;
  background: rgba(0, 0, 0, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 8px;
}

.settings-panel {
  width: 100%;
  max-width: 376px;
  max-height: calc(100vh - 16px);
  display: flex;
  flex-direction: column;
  font-family:
    "Microsoft YaHei UI",
    "Microsoft YaHei",
    "PingFang SC",
    system-ui,
    -apple-system,
    sans-serif;
  background: #191b20;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 4px;
  color: #e6ebf2;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.72);
  overflow: hidden;

  &.is-sort-view {
    max-width: 392px;
  }
}

.settings-body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 10px 10px 10px 14px;
  overflow-x: hidden;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 5px;
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.22) transparent;

  &::-webkit-scrollbar {
    width: 5px;
  }

  &::-webkit-scrollbar-track {
    background: transparent;
    margin: 4px 0;
  }

  &::-webkit-scrollbar-thumb {
    background: rgba(255, 255, 255, 0.2);
    border-radius: 999px;

    &:hover {
      background: rgba(255, 255, 255, 0.36);
    }
  }
}

.settings-divider {
  height: 1px;
  background: rgba(255, 255, 255, 0.08);
  margin: 5px 0 3px;
  flex-shrink: 0;
}

.setting-row {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 8px 10px;
  min-height: 21px;
  font-size: 12px;
  color: #cfd6e0;
  transition: color 0.12s ease;

  &:hover {
    color: #eef2f7;
  }

  > span:first-child:not(.setting-label-root) {
    white-space: nowrap;
    flex-shrink: 0;
  }

  &.setting-wrap-row {
    flex-wrap: wrap;
    row-gap: 4px;

    > :last-child {
      margin-left: auto;
      max-width: 100%;
    }
  }

  &.setting-sub-row {
    padding-left: 10px;
    border-left: 2px solid rgba(255, 255, 255, 0.14);
  }

  input[type="checkbox"] {
    width: 14px;
    height: 14px;
    margin: 0;
    accent-color: #3b7be0;
    cursor: pointer;
    flex-shrink: 0;
  }
}

.setting-ctrl {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  flex-shrink: 0;

  input[type="range"] {
    -webkit-appearance: none;
    appearance: none;
    width: 96px;
    height: 4px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.16);
    outline: none;
    cursor: pointer;

    &::-webkit-slider-thumb {
      -webkit-appearance: none;
      appearance: none;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: #4c8df6;
      border: 1.5px solid #eef2f7;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.5);
      transition: transform 0.1s ease;

      &:hover {
        transform: scale(1.12);
      }
    }

    &::-moz-range-thumb {
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: #4c8df6;
      border: 1.5px solid #eef2f7;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.5);
    }
  }

  .setting-val {
    min-width: 36px;
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: #e6ebf2;
  }
}

.icon-type-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.icon-type-btn {
  height: 22px;
  padding: 0 7px;
}

.col-limit-group {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px 6px;
}

.col-limit-item {
  display: inline-flex;
  align-items: center;
  gap: 3px;

  .col-limit-label {
    font-size: 11px;
    color: #9ba4b2;
    white-space: nowrap;
  }

  .col-limit-input {
    width: 34px;
    height: 21px;
    padding: 0 3px;
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    text-align: center;
    color: #eef2f7;
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 2px;
    outline: none;

    &:focus {
      border-color: #4c8df6;
    }
  }
}

.choice-grid {
  display: inline-grid;
  align-items: center;

  &.is-cols-4 {
    grid-template-columns: repeat(4, minmax(45px, 1fr));
    gap: 5px;
  }

  &.is-cols-2 {
    grid-template-columns: repeat(2, minmax(72px, 1fr));
    gap: 6px;
  }
}

.choice-option-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  height: 24px;
  padding: 0 5px;
  font-size: 11px;
  line-height: 1;
  color: #c5ccd6;
  background-color: transparent;
  border: none;
  border-radius: 3px;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color 0.12s ease,
    color 0.12s ease;

  &:hover {
    color: #ffffff;
    background-color: rgba(255, 255, 255, 0.08);
  }

  &.is-active {
    color: #ffffff;
    background-color: rgba(64, 158, 255, 0.24);
  }

  .choice-option-key {
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    color: #9ba4b2;
  }

  &.is-active .choice-option-key {
    color: #dbeafe;
  }

  .job-icon-style-slot {
    width: 18px;
    height: 18px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .job-icon-style-img {
    width: 18px;
    height: 18px;
    object-fit: contain;
    display: block;

    &.is-style-1 {
      transform: translateY(0.5px);
    }

    &.is-style-2 {
      transform: scale(0.88);
    }

    &.is-style-3 {
      transform: scale(1.26);
    }

    &.is-style-4 {
      transform: scale(0.94);
    }
  }

  .minimize-sample {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 18px;
    color: #e6ebf2;
    background-color: transparent;
    border: 1px solid rgba(255, 255, 255, 0.28);
    flex-shrink: 0;

    &.is-text {
      padding: 0 5px;
      border-radius: 2px;
      font-size: 9.5px;
      gap: 2px;
    }

    &.is-icon {
      width: 18px;
      padding: 0;
      border-radius: 50%;

      svg {
        transform: translate(0.75px, 0.25px);
      }
    }
  }
}

.settings-footer {
  flex-shrink: 0;
  padding: 9px 14px;
  background: rgba(0, 0, 0, 0.18);
  border-top: 1px solid rgba(255, 255, 255, 0.1);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
</style>

<style lang="scss">
.keigenn-settings-popconfirm.el-popper {
  z-index: 4200 !important;
  background: #23262d !important;
  border: 1px solid rgba(255, 255, 255, 0.18) !important;
  color: #e6ebf2 !important;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.68) !important;

  .el-popper__arrow::before {
    background: #23262d !important;
    border-color: rgba(255, 255, 255, 0.18) !important;
  }

  // 默认 0.2s 淡入淡出配合 hide-after 让弹层开合明显迟滞，压到接近瞬时
  &.el-fade-in-linear-enter-active,
  &.el-fade-in-linear-leave-active {
    transition: opacity 0.06s linear;
  }

  // 上面的 border-color 会盖掉 Element Plus 按方向把箭头内侧两条边框置空的规则，需按方向补回
  &[data-popper-placement^="top"] .el-popper__arrow::before {
    border-top-color: transparent !important;
    border-left-color: transparent !important;
  }

  &[data-popper-placement^="bottom"] .el-popper__arrow::before {
    border-bottom-color: transparent !important;
    border-right-color: transparent !important;
  }

  &[data-popper-placement^="left"] .el-popper__arrow::before {
    border-bottom-color: transparent !important;
    border-left-color: transparent !important;
  }

  &[data-popper-placement^="right"] .el-popper__arrow::before {
    border-top-color: transparent !important;
    border-right-color: transparent !important;
  }

  .el-popconfirm__main {
    color: #e6ebf2;
    font-size: 12px;
    margin: 4px 0 8px;
  }
}

.skill-layout-preview-popover {
  position: fixed;
  z-index: 4100;
  pointer-events: none;
  max-width: calc(100vw - 12px);
  max-height: calc(100vh - 12px);
  overflow: hidden;
  background: rgb(24, 25, 29);
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 4px;
  color: rgb(214, 219, 227);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.72);
  box-sizing: border-box;

  .settings-preview-scale {
    display: inline-block;
    zoom: var(--preview-scale, 1);
    transform-origin: top left;
    padding: 6px 8px;
    font-size: 12px;
    line-height: 1.25;
    font-variant-numeric: tabular-nums;
    max-width: 100%;
    max-height: calc((100vh - 12px) / var(--preview-scale, 1));
    overflow-y: auto;
    box-sizing: border-box;
  }
}
</style>
