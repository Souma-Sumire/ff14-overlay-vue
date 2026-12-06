<script lang="ts" setup>
import type {
  ITimelineLine,
  ShowStyleKey,
  TimelineConfigKey,
  TimelineDisplayOptions,
  TimelineViewMode,
  TimelineViewSettingsMap,
} from "@/types/timeline";
import { Refresh, RefreshLeft } from "@element-plus/icons-vue";
import { ElButton, ElDialog, ElForm, ElIcon, ElOption, ElSelect, ElSlider } from "element-plus";
import { ElMessage, ElMessageBox } from "element-plus";
import { computed, onUnmounted, ref, watch } from "vue";
import { useTimelineStore } from "@/store/timeline";
import {
  cloneViewSettings,
  defaultViewSettings,
  SHOW_STYLE_META,
  TIMELINE_CONFIG_META,
} from "@/store/timelineConfig";
import TimelineTimelineShow from "@/components/timeline/TimelineShow.vue";

interface Props {
  modelValue: boolean;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: "update:modelValue", value: boolean): void;
  (e: "save", value: ReturnType<typeof useTimelineStore>): void;
}>();

const timelineStore = useTimelineStore();

const currentDefaults = computed(() => defaultViewSettings[timelineStore.viewMode]);

const visibleConfigKeys = computed(
  () => Object.keys(currentDefaults.value.configValues) as TimelineConfigKey[],
);

const visibleStyleKeys = computed(
  () => Object.keys(currentDefaults.value.showStyle) as ShowStyleKey[],
);

let snapshot: {
  viewMode: TimelineViewMode;
  viewSettings: TimelineViewSettingsMap;
} | null = null;
let committed = false;

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      committed = false;
      timelineStore.viewSettings = cloneViewSettings(timelineStore.viewSettings);
      snapshot = {
        viewMode: timelineStore.viewMode,
        viewSettings: cloneViewSettings(timelineStore.viewSettings),
      };
    } else if (!committed && snapshot) {
      timelineStore.viewMode = snapshot.viewMode;
      timelineStore.viewSettings = cloneViewSettings(snapshot.viewSettings);
      snapshot = null;
    }
  },
);

function isConfigModified(key: TimelineConfigKey) {
  return timelineStore.configValues[key] !== currentDefaults.value.configValues[key];
}

function isStyleModified(key: ShowStyleKey) {
  return timelineStore.showStyle[key] !== currentDefaults.value.showStyle[key];
}

function isDisplayOptionModified<K extends keyof TimelineDisplayOptions>(key: K) {
  return timelineStore.displayOptions[key] !== currentDefaults.value.displayOptions[key];
}

function resetConfigField(key: TimelineConfigKey) {
  const defaultValue = currentDefaults.value.configValues[key];
  if (defaultValue !== undefined) {
    timelineStore.configValues[key] = defaultValue;
  }
}

function resetStyleField(key: ShowStyleKey) {
  const defaultValue = currentDefaults.value.showStyle[key];
  if (defaultValue !== undefined) {
    timelineStore.showStyle[key] = defaultValue;
  }
}

const DEFAULT_FONT_CANDIDATES = ["Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC"];

function detectDefaultFontFamily(): string {
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const sample = "mmmmmmmmmmlli默认字体测试";
      ctx.font = "16px sans-serif";
      const baseWidth = ctx.measureText(sample).width;
      for (const candidate of DEFAULT_FONT_CANDIDATES) {
        ctx.font = `16px "${candidate}", sans-serif`;
        if (ctx.measureText(sample).width !== baseWidth) {
          return candidate;
        }
      }
    }
  }
  return "Microsoft YaHei UI";
}

const defaultEffectiveFont = detectDefaultFontFamily();
const defaultFontLabel = `默认 (${defaultEffectiveFont})`;

type LocalFontData = { family: string };
type WindowWithLocalFonts = Window & {
  queryLocalFonts?: () => Promise<LocalFontData[]>;
};

const supportsLocalFontQuery =
  typeof window !== "undefined" &&
  typeof (window as WindowWithLocalFonts).queryLocalFonts === "function";
const loadedLocalFonts = ref<string[]>([]);
const hasLoadedLocalFonts = ref(false);
const isLoadingLocalFonts = ref(false);
const hoveredFontFamily = ref<string | null>(null);

const selectedFontFamily = computed({
  get: () => timelineStore.displayOptions.fontFamily ?? "",
  set: (value: string | undefined) => {
    timelineStore.displayOptions.fontFamily = (value ?? "").trim();
  },
});

const previewDisplayOptions = computed(() => {
  if (hoveredFontFamily.value === null) {
    return timelineStore.displayOptions;
  }
  return {
    ...timelineStore.displayOptions,
    fontFamily: hoveredFontFamily.value,
  };
});

const fontFamilyOptions = computed(() => {
  const seen = new Set<string>();
  const current = selectedFontFamily.value;
  if (current) seen.add(current);
  for (const name of loadedLocalFonts.value) {
    if (name) seen.add(name);
  }
  return Array.from(seen).sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
});

async function loadLocalFonts() {
  const queryLocalFonts = (window as WindowWithLocalFonts).queryLocalFonts;
  if (!queryLocalFonts || isLoadingLocalFonts.value || hasLoadedLocalFonts.value) return;
  isLoadingLocalFonts.value = true;
  try {
    const fonts = await queryLocalFonts();
    const families = Array.from(
      new Set(fonts.map((item) => item.family?.trim()).filter((v): v is string => Boolean(v))),
    ).sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
    loadedLocalFonts.value = families;
    hasLoadedLocalFonts.value = true;
  } catch {
    ElMessage.warning("未能获取本机字体权限，可直接输入字体名称");
  } finally {
    isLoadingLocalFonts.value = false;
  }
}

function handleFontDropdownVisibleChange(visible: boolean) {
  if (!visible) {
    hoveredFontFamily.value = null;
    return;
  }
  if (supportsLocalFontQuery && !hasLoadedLocalFonts.value) {
    void loadLocalFonts();
  }
}

function clearHoveredFont(family: string) {
  if (hoveredFontFamily.value === family) {
    hoveredFontFamily.value = null;
  }
}

function resetFontFamily() {
  timelineStore.displayOptions.fontFamily = "";
}

function resetAll() {
  ElMessageBox.confirm("此操作将恢复所有参数至默认值，确定继续吗？", "恢复默认参数", {
    confirmButtonText: "确定重置",
    cancelButtonText: "取消",
    type: "warning",
  })
    .then(() => {
      timelineStore.resetAllViewSettings();
      ElMessage.success("已恢复默认参数");
    })
    .catch(() => {});
}

function handleCancel() {
  if (snapshot) {
    timelineStore.viewMode = snapshot.viewMode;
    timelineStore.viewSettings = cloneViewSettings(snapshot.viewSettings);
    snapshot = null;
  }
  committed = false;
  dialogVisible.value = false;
}

function handleSave() {
  committed = true;
  snapshot = null;
  timelineStore.saveTimelineSettings();
  emit("save", timelineStore);
  dialogVisible.value = false;
  ElMessage.success("参数设置已保存");
}

const dialogVisible = computed({
  get: () => props.modelValue,
  set: (value) => emit("update:modelValue", value),
});

const testCombatTime = ref(-2.0);
const isPreviewPlaying = ref(false);
let previewRafId: number | null = null;
let previewLastTs = 0;

function stopPreviewPlay() {
  isPreviewPlaying.value = false;
  if (previewRafId !== null) {
    cancelAnimationFrame(previewRafId);
    previewRafId = null;
  }
}

function togglePreviewPlay() {
  if (isPreviewPlaying.value) {
    stopPreviewPlay();
    return;
  }
  if (testCombatTime.value >= 10) {
    testCombatTime.value = -15;
  }
  isPreviewPlaying.value = true;
  previewLastTs = performance.now();
  const step = (now: number) => {
    if (!isPreviewPlaying.value) return;
    const dt = (now - previewLastTs) / 1000;
    previewLastTs = now;
    const next = Math.min(10, Number((testCombatTime.value + dt).toFixed(2)));
    testCombatTime.value = next;
    if (next >= 10) {
      stopPreviewPlay();
      return;
    }
    previewRafId = requestAnimationFrame(step);
  };
  previewRafId = requestAnimationFrame(step);
}

function resetPreviewTime() {
  stopPreviewPlay();
  testCombatTime.value = -15;
}

watch(
  () => props.modelValue,
  (open) => {
    if (!open) stopPreviewPlay();
  },
);

onUnmounted(() => {
  stopPreviewPlay();
});
const testTimeline = ref<ITimelineLine[]>([
  {
    time: -15,
    action: "<圣光幕帘>~",
    show: true,
    windowBefore: 0,
    windowAfter: 0,
    alertAlready: false,
  },
  { time: -2, action: "<圣灵>~", show: true, windowBefore: 0, windowAfter: 0, alertAlready: false },
  {
    time: 0,
    action: "战斗开始！",
    show: true,
    windowBefore: 0,
    windowAfter: 0,
    alertAlready: false,
  },
  { time: 3, action: "<挑衅>~", show: true, windowBefore: 0, windowAfter: 0, alertAlready: false },
  {
    time: 4,
    action: "boss死刑",
    sync: /demo-boss-tankbuster/,
    show: false,
    windowBefore: 2.5,
    windowAfter: 2.5,
    alertAlready: false,
  },
  {
    time: 5,
    action: "<神圣领域>~",
    show: true,
    windowBefore: 0,
    windowAfter: 0,
    alertAlready: false,
  },
  {
    time: 10,
    action: "<圣盾阵>~",
    show: true,
    windowBefore: 0,
    windowAfter: 0,
    alertAlready: false,
  },
  {
    time: 15,
    action: "boss全屏AOE",
    isBoss: true,
    show: false,
    windowBefore: 0,
    windowAfter: 0,
    alertAlready: false,
  },
  {
    time: 20,
    action: "<圣盾阵>~",
    show: true,
    windowBefore: 0,
    windowAfter: 0,
    alertAlready: false,
  },
  { time: 25, action: "<雪仇>~", show: true, windowBefore: 0, windowAfter: 0, alertAlready: false },
  { time: 30, action: "<铁壁>~", show: true, windowBefore: 0, windowAfter: 0, alertAlready: false },
  {
    time: 40,
    action: "<极致防御>~",
    show: true,
    windowBefore: 0,
    windowAfter: 0,
    alertAlready: false,
  },
  { time: 50, action: "<雪仇>~", show: true, windowBefore: 0, windowAfter: 0, alertAlready: false },
  { time: 60, action: "<圣灵>~", show: true, windowBefore: 0, windowAfter: 0, alertAlready: false },
  {
    time: 120,
    action: "<圣盾阵>~",
    show: true,
    windowBefore: 0,
    windowAfter: 0,
    alertAlready: false,
  },
  {
    time: 180,
    action: "<圣光幕帘>~",
    show: true,
    windowBefore: 0,
    windowAfter: 0,
    alertAlready: false,
  },
  {
    time: 200,
    action: "战斗结束！",
    show: true,
    windowBefore: 0,
    windowAfter: 0,
    alertAlready: false,
  },
]);
</script>

<template>
  <el-dialog
    v-model="dialogVisible"
    :modal="true"
    :close-on-click-modal="false"
    :close-on-press-escape="true"
    class="timeline-settings-dialog"
    width="fit-content"
    :append-to-body="true"
    :draggable="true"
    destroy-on-close
    align-center
  >
    <template #header>
      <div class="dialog-header">
        <span class="title">时间轴参数设置</span>
        <el-button :icon="Refresh" size="small" @click="resetAll">恢复全部默认</el-button>
      </div>
    </template>

    <div class="layout-container">
      <div class="form-side">
        <el-form label-position="top" size="small">
          <section class="section-container">
            <h3 class="section-header">视图模式</h3>
            <div class="slider-item view-mode-item">
              <div class="slider-label">
                <span class="label-name">
                  显示方式<span v-if="timelineStore.viewMode !== 'list'" class="modified-mark"
                    >*</span
                  >
                </span>
                <div class="view-mode-group" role="group" aria-label="视图模式">
                  <button
                    type="button"
                    class="view-mode-btn"
                    :class="{ active: timelineStore.viewMode === 'list' }"
                    @click="timelineStore.viewMode = 'list'"
                  >
                    列表视图
                  </button>
                  <button
                    type="button"
                    class="view-mode-btn"
                    :class="{ active: timelineStore.viewMode === 'vertical' }"
                    @click="timelineStore.viewMode = 'vertical'"
                  >
                    竖条视图
                  </button>
                </div>
              </div>
            </div>

            <div class="option-group-label">玩家时间轴</div>
            <div class="sub-options">
              <div class="slider-item view-mode-item">
                <div class="slider-label">
                  <span class="label-name">
                    时间显示<span
                      v-if="isDisplayOptionModified('playerTimeDisplayMode')"
                      class="modified-mark"
                      >*</span
                    >
                  </span>
                  <div class="view-mode-group" role="group" aria-label="玩家时间显示">
                    <button
                      type="button"
                      class="view-mode-btn"
                      :class="{
                        active: timelineStore.displayOptions.playerTimeDisplayMode === 'remaining',
                      }"
                      @click="timelineStore.displayOptions.playerTimeDisplayMode = 'remaining'"
                    >
                      剩余时间
                    </button>
                    <button
                      type="button"
                      class="view-mode-btn"
                      :class="{
                        active: timelineStore.displayOptions.playerTimeDisplayMode === 'fixed',
                      }"
                      @click="timelineStore.displayOptions.playerTimeDisplayMode = 'fixed'"
                    >
                      固定时间
                    </button>
                  </div>
                </div>
              </div>
              <div class="slider-item view-mode-item">
                <div class="slider-label">
                  <span class="label-name">
                    时间格式<span
                      v-if="isDisplayOptionModified('playerTimeFormat')"
                      class="modified-mark"
                      >*</span
                    >
                  </span>
                  <div class="view-mode-group" role="group" aria-label="玩家技能时间格式">
                    <button
                      type="button"
                      class="view-mode-btn"
                      :class="{
                        active: timelineStore.displayOptions.playerTimeFormat === 'seconds',
                      }"
                      @click="timelineStore.displayOptions.playerTimeFormat = 'seconds'"
                    >
                      秒
                    </button>
                    <button
                      type="button"
                      class="view-mode-btn"
                      :class="{ active: timelineStore.displayOptions.playerTimeFormat === 'mmss' }"
                      @click="timelineStore.displayOptions.playerTimeFormat = 'mmss'"
                    >
                      MM:SS
                    </button>
                  </div>
                </div>
              </div>
              <div v-if="timelineStore.viewMode === 'vertical'" class="slider-item view-mode-item">
                <div class="slider-label">
                  <span class="label-name">
                    显示侧<span
                      v-if="isDisplayOptionModified('verticalPlayerSide')"
                      class="modified-mark"
                      >*</span
                    >
                  </span>
                  <div class="view-mode-group" role="group" aria-label="玩家技能侧">
                    <button
                      type="button"
                      class="view-mode-btn"
                      :class="{
                        active: timelineStore.displayOptions.verticalPlayerSide === 'left',
                      }"
                      @click="timelineStore.displayOptions.verticalPlayerSide = 'left'"
                    >
                      左侧
                    </button>
                    <button
                      type="button"
                      class="view-mode-btn"
                      :class="{
                        active: timelineStore.displayOptions.verticalPlayerSide === 'right',
                      }"
                      @click="timelineStore.displayOptions.verticalPlayerSide = 'right'"
                    >
                      右侧
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div class="slider-item view-mode-item">
              <div class="slider-label">
                <span class="label-name">
                  BOSS时间轴<span
                    v-if="isDisplayOptionModified('showBossTimeline')"
                    class="modified-mark"
                    >*</span
                  >
                </span>
                <div class="view-mode-group" role="group" aria-label="BOSS时间轴">
                  <button
                    type="button"
                    class="view-mode-btn"
                    :class="{ active: !timelineStore.displayOptions.showBossTimeline }"
                    @click="timelineStore.displayOptions.showBossTimeline = false"
                  >
                    隐藏
                  </button>
                  <button
                    type="button"
                    class="view-mode-btn"
                    :class="{ active: timelineStore.displayOptions.showBossTimeline }"
                    @click="timelineStore.displayOptions.showBossTimeline = true"
                  >
                    显示
                  </button>
                </div>
              </div>
            </div>
            <div v-if="timelineStore.displayOptions.showBossTimeline" class="sub-options">
              <div class="slider-item view-mode-item">
                <div class="slider-label">
                  <span class="label-name">
                    时间显示<span
                      v-if="isDisplayOptionModified('bossTimeDisplayMode')"
                      class="modified-mark"
                      >*</span
                    >
                  </span>
                  <div class="view-mode-group" role="group" aria-label="BOSS时间显示">
                    <button
                      type="button"
                      class="view-mode-btn"
                      :class="{
                        active: timelineStore.displayOptions.bossTimeDisplayMode === 'remaining',
                      }"
                      @click="timelineStore.displayOptions.bossTimeDisplayMode = 'remaining'"
                    >
                      剩余时间
                    </button>
                    <button
                      type="button"
                      class="view-mode-btn"
                      :class="{
                        active: timelineStore.displayOptions.bossTimeDisplayMode === 'fixed',
                      }"
                      @click="timelineStore.displayOptions.bossTimeDisplayMode = 'fixed'"
                    >
                      固定时间
                    </button>
                  </div>
                </div>
              </div>
              <div class="slider-item view-mode-item">
                <div class="slider-label">
                  <span class="label-name">
                    时间格式<span
                      v-if="isDisplayOptionModified('bossTimeFormat')"
                      class="modified-mark"
                      >*</span
                    >
                  </span>
                  <div class="view-mode-group" role="group" aria-label="BOSS时间轴时间格式">
                    <button
                      type="button"
                      class="view-mode-btn"
                      :class="{ active: timelineStore.displayOptions.bossTimeFormat === 'seconds' }"
                      @click="timelineStore.displayOptions.bossTimeFormat = 'seconds'"
                    >
                      秒
                    </button>
                    <button
                      type="button"
                      class="view-mode-btn"
                      :class="{ active: timelineStore.displayOptions.bossTimeFormat === 'mmss' }"
                      @click="timelineStore.displayOptions.bossTimeFormat = 'mmss'"
                    >
                      MM:SS
                    </button>
                  </div>
                </div>
              </div>
              <div v-if="timelineStore.viewMode === 'vertical'" class="slider-item view-mode-item">
                <div class="slider-label">
                  <span class="label-name">
                    显示侧<span
                      v-if="isDisplayOptionModified('verticalBossSide')"
                      class="modified-mark"
                      >*</span
                    >
                  </span>
                  <div class="view-mode-group" role="group" aria-label="BOSS时间轴侧">
                    <button
                      type="button"
                      class="view-mode-btn"
                      :class="{ active: timelineStore.displayOptions.verticalBossSide === 'left' }"
                      @click="timelineStore.displayOptions.verticalBossSide = 'left'"
                    >
                      左侧
                    </button>
                    <button
                      type="button"
                      class="view-mode-btn"
                      :class="{ active: timelineStore.displayOptions.verticalBossSide === 'right' }"
                      @click="timelineStore.displayOptions.verticalBossSide = 'right'"
                    >
                      右侧
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section class="section-container">
            <h3 class="section-header">核心参数</h3>
            <div v-for="key in visibleConfigKeys" :key="key" class="slider-item">
              <div class="slider-label">
                <span class="label-name">
                  {{ TIMELINE_CONFIG_META[key].label
                  }}<span v-if="isConfigModified(key)" class="modified-mark">*</span>
                </span>
                <div class="label-actions">
                  <span class="default-hint">默认 {{ currentDefaults.configValues[key] }}</span>
                  <el-button
                    size="small"
                    :icon="RefreshLeft"
                    :disabled="!isConfigModified(key)"
                    :title="`恢复默认值 ${currentDefaults.configValues[key]}`"
                    :aria-label="`重置${TIMELINE_CONFIG_META[key].label}`"
                    class="reset-field-btn"
                    @click="resetConfigField(key)"
                  />
                </div>
              </div>
              <el-slider
                v-model="timelineStore.configValues[key]"
                :min="TIMELINE_CONFIG_META[key].min"
                :max="TIMELINE_CONFIG_META[key].max"
                :step="TIMELINE_CONFIG_META[key].step"
                show-input
                :show-input-controls="false"
                input-size="small"
              />
            </div>
          </section>

          <section class="section-container">
            <h3 class="section-header">视觉样式</h3>
            <div class="slider-item font-family-item">
              <div class="slider-label">
                <span class="label-name">
                  字体<span v-if="Boolean(selectedFontFamily)" class="modified-mark">*</span>
                </span>
                <div class="label-actions">
                  <span class="default-hint">默认</span>
                  <el-button
                    size="small"
                    :icon="RefreshLeft"
                    :disabled="!selectedFontFamily"
                    aria-label="重置字体"
                    class="reset-field-btn"
                    @click="resetFontFamily"
                  />
                </div>
              </div>
              <el-select
                v-model="selectedFontFamily"
                size="small"
                filterable
                allow-create
                default-first-option
                :loading="isLoadingLocalFonts"
                loading-text="请在浏览器弹窗中允许读取本机字体"
                :placeholder="defaultFontLabel"
                class="font-select"
                @visible-change="handleFontDropdownVisibleChange"
              >
                <el-option
                  :label="defaultFontLabel"
                  value=""
                  @mouseenter="hoveredFontFamily = ''"
                  @mouseleave="clearHoveredFont('')"
                />
                <el-option
                  v-for="family in fontFamilyOptions"
                  :key="family"
                  :label="family"
                  :value="family"
                  @mouseenter="hoveredFontFamily = family"
                  @mouseleave="clearHoveredFont(family)"
                >
                  <span :style="{ fontFamily: family }">{{ family }}</span>
                </el-option>
              </el-select>
            </div>
            <div v-for="key in visibleStyleKeys" :key="key" class="slider-item">
              <div class="slider-label">
                <span class="label-name">
                  {{ SHOW_STYLE_META[key].label
                  }}<span v-if="isStyleModified(key)" class="modified-mark">*</span>
                </span>
                <div class="label-actions">
                  <span class="default-hint">默认 {{ currentDefaults.showStyle[key] }}</span>
                  <el-button
                    size="small"
                    :icon="RefreshLeft"
                    :disabled="!isStyleModified(key)"
                    :title="`恢复默认值 ${currentDefaults.showStyle[key]}`"
                    :aria-label="`重置${SHOW_STYLE_META[key].label}`"
                    class="reset-field-btn"
                    @click="resetStyleField(key)"
                  />
                </div>
              </div>
              <el-slider
                v-model="timelineStore.showStyle[key]"
                :min="SHOW_STYLE_META[key].min"
                :max="SHOW_STYLE_META[key].max"
                :step="SHOW_STYLE_META[key].step"
                show-input
                :show-input-controls="false"
                input-size="small"
              />
            </div>
          </section>
        </el-form>
      </div>

      <div class="preview-side">
        <div class="preview-top">
          <h3 class="section-header">实时预览</h3>
          <div class="preview-controls">
            <span class="preview-time">{{ testCombatTime.toFixed(1) }}s</span>
            <button
              type="button"
              class="transport-btn"
              :class="isPreviewPlaying ? 'transport-pause' : 'transport-play'"
              :title="isPreviewPlaying ? '暂停预览' : '播放预览'"
              :aria-label="isPreviewPlaying ? '暂停预览' : '播放预览'"
              @click="togglePreviewPlay"
            >
              <svg v-if="!isPreviewPlaying" viewBox="0 0 24 24" class="transport-svg">
                <polygon points="6,4 20,12 6,20" fill="currentColor" />
              </svg>
              <svg v-else viewBox="0 0 24 24" class="transport-svg">
                <rect x="5" y="4" width="5" height="16" rx="1" fill="currentColor" />
                <rect x="14" y="4" width="5" height="16" rx="1" fill="currentColor" />
              </svg>
            </button>
            <button
              type="button"
              class="transport-btn transport-reset"
              title="复位到起点"
              aria-label="复位到起点"
              @click="resetPreviewTime"
            >
              <el-icon :size="19"><RefreshLeft /></el-icon>
            </button>
          </div>
        </div>
        <div class="slider-container">
          <el-slider
            v-model="testCombatTime"
            :min="-15"
            :max="10"
            :step="0.1"
            size="small"
            @input="stopPreviewPlay"
          />
        </div>
        <div class="preview-box">
          <div
            class="inner-preview"
            :class="{ 'is-vertical': timelineStore.viewMode === 'vertical' }"
          >
            <timeline-timeline-show
              :config="timelineStore.configValues"
              :lines="testTimeline"
              :runtime="testCombatTime"
              :show-style="timelineStore.showStyle"
              :view-mode="timelineStore.viewMode"
              :display-options="previewDisplayOptions"
            />
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="dialog-footer">
        <el-button size="default" @click="handleCancel">取消</el-button>
        <el-button size="default" type="primary" @click="handleSave">保存设置</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style lang="scss" scoped>
.timeline-settings-dialog {
  min-width: min(920px, 96vw);
  max-width: 96vw;

  :deep(.el-dialog__header) {
    margin-right: 0;
    padding: 14px 20px;
    border-bottom: 1px solid var(--el-border-color-lighter);
    cursor: move;
  }
  :deep(.el-dialog__body) {
    padding: 16px 20px;
  }
  :deep(.el-dialog__footer) {
    border-top: 1px solid var(--el-border-color-lighter);
    padding: 12px 20px;
  }
}

.dialog-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-right: 28px;

  .title {
    font-size: 16px;
    font-weight: 600;
    color: var(--el-text-color-primary);
  }
}

.layout-container {
  display: flex;
  gap: 24px;
  align-items: stretch;
  min-height: min(640px, 72vh);
}

.section-container {
  margin-bottom: 12px;

  &:last-child {
    margin-bottom: 0;
  }
}

.section-header {
  font-size: 13px;
  font-weight: 600;
  color: var(--el-text-color-primary);
  margin: 0 0 6px;
  padding-bottom: 4px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.form-side {
  width: 380px;
  flex-shrink: 0;
  max-height: min(660px, 74vh);
  overflow-y: auto;
  padding-right: 12px;
  border-right: 1px solid var(--el-border-color-lighter);

  .slider-item {
    margin-bottom: 5px;

    &:last-child {
      margin-bottom: 0;
    }

    .slider-label {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 12px;
      line-height: 1.3;
      color: var(--el-text-color-regular);
      margin-bottom: 1px;

      .label-name {
        font-weight: 500;

        .modified-mark {
          color: var(--el-color-warning);
          margin-left: 2px;
          font-weight: 700;
        }
      }

      .label-actions {
        display: flex;
        align-items: center;
        gap: 6px;

        .default-hint {
          font-size: 11px;
          font-variant-numeric: tabular-nums;
          color: var(--el-text-color-secondary);
        }

        .reset-field-btn {
          padding: 1px 4px;
          height: 18px;
          min-height: 18px;
        }
      }
    }
  }

  .view-mode-item {
    margin-bottom: 6px;

    .slider-label {
      margin-bottom: 0;
    }
  }

  .font-family-item {
    margin-bottom: 10px;

    .font-select {
      width: 100%;
    }
  }

  .option-group-label {
    font-size: 12px;
    font-weight: 500;
    line-height: 1.3;
    color: var(--el-text-color-regular);
    margin: 6px 0 4px;
  }

  .sub-options {
    margin-left: 4px;
    padding-left: 10px;
    border-left: 2px solid var(--el-border-color-lighter);
    margin-bottom: 8px;

    &:last-child {
      margin-bottom: 0;
    }

    .view-mode-item {
      margin-bottom: 5px;

      &:last-child {
        margin-bottom: 0;
      }

      .label-name {
        font-weight: 400;
        color: var(--el-text-color-secondary);
      }
    }
  }

  .view-mode-group {
    display: inline-flex;
    border: 1px solid var(--el-border-color);
    border-radius: 4px;
    overflow: hidden;

    .view-mode-btn {
      padding: 2px 8px;
      font-size: 12px;
      line-height: 1.35;
      border: none;
      border-right: 1px solid var(--el-border-color);
      background: transparent;
      color: var(--el-text-color-regular);
      cursor: pointer;
      transition:
        background-color 0.15s ease,
        color 0.15s ease;

      &:last-child {
        border-right: none;
      }

      &:hover {
        background-color: var(--el-fill-color-light);
      }

      &.active {
        background-color: var(--el-color-primary-light-9);
        color: var(--el-color-primary);
        font-weight: 600;
      }
    }
  }

  :deep(.el-slider) {
    height: 22px;
  }

  :deep(.el-slider__runway) {
    height: 4px;
    margin: 0 10px 0 8px;
  }

  :deep(.el-slider__bar) {
    height: 4px;
  }

  :deep(.el-slider__button-wrapper) {
    width: 24px;
    height: 24px;
    top: -10px;
  }

  :deep(.el-slider__button) {
    width: 14px;
    height: 14px;
  }

  :deep(.el-slider__input) {
    width: 64px;
    height: 22px;
  }

  :deep(.el-slider__input .el-input__wrapper) {
    padding: 0 6px;
    height: 22px;
  }

  :deep(.el-slider__input .el-input__inner) {
    height: 20px;
    line-height: 20px;
  }
}

.preview-side {
  flex: 1 1 auto;
  min-width: 260px;
  display: flex;
  flex-direction: column;

  .preview-top {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 1px solid var(--el-border-color-lighter);
    padding-bottom: 6px;
    margin-bottom: 8px;

    .section-header {
      margin: 0;
      padding: 0;
      border-bottom: none;
    }

    .preview-controls {
      display: flex;
      align-items: center;
      gap: 4px;
    }

    .transport-btn {
      width: 30px;
      height: 30px;
      padding: 0;
      border: none;
      border-radius: 6px;
      background: transparent;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition:
        background-color 0.16s ease,
        transform 0.12s ease;

      &:hover {
        background-color: var(--el-fill-color-light);
      }

      &:active {
        transform: scale(0.94);
      }

      &:focus-visible {
        outline: 2px solid var(--el-color-primary);
        outline-offset: 1px;
      }
    }

    .transport-svg {
      width: 19px;
      height: 19px;
    }

    .transport-play {
      color: #409eff;
    }

    .transport-pause {
      color: #e6a23c;
    }

    .transport-reset {
      color: #0ea5e9;
    }

    .preview-time {
      min-width: 46px;
      text-align: right;
      font-size: 13px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      color: var(--el-color-primary);
    }
  }

  .slider-container {
    margin-bottom: 10px;
    padding: 0 10px;
  }

  .preview-box {
    flex: 1;
    width: fit-content;
    min-width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    background-color: var(--el-fill-color-light);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 6px;
    padding: 16px;
    overflow-x: auto;
    overflow-y: visible;

    .inner-preview {
      width: fit-content;
      height: fit-content;

      &.is-vertical {
        margin: 0 auto;
      }
    }
  }
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

@media (max-width: 780px) {
  .layout-container {
    flex-direction: column;
    height: 78vh;
    max-height: 78vh;
    overflow-y: auto;
  }

  .form-side {
    width: 100%;
    max-height: none;
    border-right: none;
    padding-right: 0;
    overflow-y: visible;
  }

  .preview-side {
    min-width: 0;
    overflow: visible;
  }
}
</style>
