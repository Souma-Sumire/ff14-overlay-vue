<script lang="ts" setup>
import { computed, onBeforeUnmount, shallowRef, watch, type CSSProperties } from "vue";
import type {
  ITimelineLine,
  ShowStyle,
  TimelineConfigValues,
  TimelineDisplayOptions,
  TimelineHorizontalSide,
  TimelineViewMode,
} from "@/types/timeline";
import { completeIcon } from "@/resources/logic/status";
import { parseAction } from "@/store/timeline";
import { chineseToIcon } from "@/utils/chineseToIcon";
import { getIconSrcByPath, handleImgError } from "@/utils/xivapi";
import { ensureSmartisanFont } from "@/utils/smartisanFont";

ensureSmartisanFont();

const props = withDefaults(
  defineProps<{
    config: TimelineConfigValues;
    lines: ITimelineLine[];
    runtime: number;
    showStyle: ShowStyle;
    viewMode?: TimelineViewMode;
    displayOptions?: TimelineDisplayOptions;
    interactive?: boolean;
  }>(),
  {
    viewMode: "list",
    displayOptions: () => ({
      playerTimeDisplayMode: "remaining",
      bossTimeDisplayMode: "remaining",
      playerTimeFormat: "seconds",
      bossTimeFormat: "seconds",
      showBossTimeline: false,
      verticalPlayerSide: "left",
      verticalBossSide: "right",
      fontFamily: "",
    }),
  },
);

const emit = defineEmits<{
  (e: "selectLine", line: ITimelineLine): void;
}>();

function handleLineClick(line: ITimelineLine) {
  if (!props.interactive) return;
  emit("selectLine", line);
}

interface ActionFragment {
  type: "text" | "action";
  content: string;
  repeat?: boolean;
}

// 将 Timeline 文本解析为片段，避免使用 v-html
function parseToFragments(text: string): ActionFragment[] {
  const res = text.replaceAll(/^["'“”]|["'“”]$/g, "");
  const matches = [...parseAction(res)];
  const fragments: ActionFragment[] = [];

  let lastIndex = 0;
  for (const match of matches) {
    if (match.index! > lastIndex) {
      fragments.push({
        type: "text",
        content: res.slice(lastIndex, match.index!),
      });
    }
    fragments.push({
      type: "action",
      content: match.groups?.name || "",
      repeat: !!match.groups?.repeat,
    });
    lastIndex = match.index! + match[0].length;
  }

  if (lastIndex < res.length) {
    fragments.push({ type: "text", content: res.slice(lastIndex) });
  }

  return fragments;
}

const renderedLines = computed(() =>
  props.lines.map((line) => ({
    line,
    fragments: parseToFragments(line.action ?? ""),
  })),
);

function getSkillImage(name: string): string {
  const icon = `/i/${completeIcon(chineseToIcon(name) ?? 405)}.png`;
  return getIconSrcByPath(icon);
}

function isBossLine(line: ITimelineLine): boolean {
  return Boolean(line.isBoss || line.sync);
}

function isLineVisible(line: ITimelineLine): boolean {
  return line.show || (props.displayOptions.showBossTimeline && isBossLine(line));
}

function formatMmSs(seconds: number): string {
  const sign = seconds < 0 ? "-" : "";
  const abs = Math.floor(Math.abs(seconds));
  const mm = String(Math.floor(abs / 60)).padStart(2, "0");
  const ss = String(abs % 60).padStart(2, "0");
  return `${sign}${mm}:${ss}`;
}

function formatTimelineTime(line: ITimelineLine): string {
  const { playerTimeDisplayMode, bossTimeDisplayMode, playerTimeFormat, bossTimeFormat } =
    props.displayOptions;
  const isBoss = isBossLine(line);
  const timeDisplayMode = isBoss ? bossTimeDisplayMode : playerTimeDisplayMode;
  const timeFormat = isBoss ? bossTimeFormat : playerTimeFormat;
  if (timeDisplayMode === "fixed") {
    if (timeFormat === "mmss") {
      return formatMmSs(line.time);
    }
    return Number.isInteger(line.time) ? String(line.time) : line.time.toFixed(1);
  }
  const remaining = line.time - props.runtime;
  if (timeFormat === "mmss") {
    return formatMmSs(remaining <= 0 ? 0 : remaining);
  }
  return remaining.toFixed(1);
}

const VERTICAL_TRACK_HEIGHT = 480;

const verticalMetrics = computed(() => {
  const rawFont = Number(props.showStyle["--font-size"] ?? 16);
  const fontSize = Math.max(12, Math.round(rawFont));
  const rowHeight = Math.max(26, Math.round(fontSize * 1.65));
  const iconSize = Math.max(18, rowHeight - 6);
  const hasMmSsBadge =
    props.displayOptions.playerTimeFormat === "mmss" ||
    (props.displayOptions.showBossTimeline && props.displayOptions.bossTimeFormat === "mmss");
  const badgeWidth = hasMmSsBadge ? 50 : 40;
  const minGap = rowHeight + 4;
  const topPad = Math.ceil(rowHeight / 2) + 10;
  const bottomPad = Math.ceil(rowHeight / 2) + 12;
  const zeroY = VERTICAL_TRACK_HEIGHT - bottomPad;
  return {
    fontSize,
    rowHeight,
    iconSize,
    badgeWidth,
    badgeHalf: Math.floor(badgeWidth / 2),
    minGap,
    topPad,
    zeroY,
    spanY: zeroY - topPad,
  };
});

const verticalSides = computed(() => {
  const playerSide = props.displayOptions.verticalPlayerSide ?? "left";
  const bossSide = props.displayOptions.verticalBossSide ?? "right";

  const hasLeft =
    playerSide === "left" || (props.displayOptions.showBossTimeline && bossSide === "left");
  const hasRight =
    playerSide === "right" || (props.displayOptions.showBossTimeline && bossSide === "right");

  const trackLayout: "right-track" | "left-track" | "center-track" =
    hasLeft && hasRight ? "center-track" : hasRight ? "left-track" : "right-track";

  return {
    playerSide,
    bossSide,
    trackLayout,
  };
});

interface VerticalTimelineItem {
  index: number;
  line: ITimelineLine;
  fragments: ActionFragment[];
  remaining: number;
  y: number;
  height: number;
  side: TimelineHorizontalSide;
  isBoss: boolean;
  upcoming: boolean;
  passed: boolean;
  fade: boolean;
  overflowTop: boolean;
  countdownText: string;
}

function estimateTextWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) {
    width += ch.charCodeAt(0) <= 0x7f ? fontSize * 0.58 : fontSize;
  }
  return width;
}

function estimateVerticalItemHeight(
  fragments: ActionFragment[],
  contentMaxWidth: number,
  metrics: { fontSize: number; iconSize: number; rowHeight: number },
): number {
  if (!fragments.length) return metrics.rowHeight;
  let totalWidth = 0;
  let visibleCount = 0;
  for (const fragment of fragments) {
    if (fragment.type === "action") {
      totalWidth += metrics.iconSize;
      visibleCount += 1;
      if (fragment.repeat && fragment.content) {
        totalWidth += 4 + estimateTextWidth(fragment.content, metrics.fontSize);
      }
    } else if (fragment.content) {
      totalWidth += estimateTextWidth(fragment.content, metrics.fontSize);
      visibleCount += 1;
    }
  }
  if (visibleCount > 1) {
    totalWidth += (visibleCount - 1) * 4;
  }
  if (totalWidth * 1.04 <= contentMaxWidth) {
    return metrics.rowHeight;
  }
  const lines = Math.min(4, Math.ceil((totalWidth * 1.04) / Math.max(40, contentMaxWidth)));
  const lineHeight = Math.max(metrics.iconSize, Math.round(metrics.fontSize * 1.2));
  return Math.max(metrics.rowHeight, lines * lineHeight + (lines - 1) * 2 + 8);
}

const verticalMeasuredHeights = shallowRef<Record<number, number>>({});
const verticalContentElements = new Map<number, HTMLElement>();

const verticalContentObserver =
  typeof ResizeObserver !== "undefined"
    ? new ResizeObserver((entries) => {
        let changed = false;
        const nextHeights = { ...verticalMeasuredHeights.value };
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          const idx = Number(el.dataset.vIndex);
          if (!Number.isFinite(idx)) continue;
          const boxHeight = entry.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight;
          const measured = Math.ceil(boxHeight);
          if (measured > 0 && nextHeights[idx] !== measured) {
            nextHeights[idx] = measured;
            changed = true;
          }
        }
        if (changed) {
          verticalMeasuredHeights.value = nextHeights;
        }
      })
    : null;

function setVerticalContentRef(index: number, el: unknown) {
  const prev = verticalContentElements.get(index);
  if (el instanceof HTMLElement) {
    if (prev === el) return;
    if (prev) {
      verticalContentObserver?.unobserve(prev);
    }
    el.dataset.vIndex = String(index);
    verticalContentElements.set(index, el);
    verticalContentObserver?.observe(el);
  } else if (prev) {
    verticalContentObserver?.unobserve(prev);
    verticalContentElements.delete(index);
  }
}

watch(
  () => [
    props.lines,
    props.viewMode,
    props.showStyle["--timeline-width"],
    props.showStyle["--font-size"],
    props.displayOptions.showBossTimeline,
    props.displayOptions.verticalPlayerSide,
    props.displayOptions.verticalBossSide,
    props.displayOptions.playerTimeFormat,
    props.displayOptions.bossTimeFormat,
  ],
  () => {
    verticalMeasuredHeights.value = {};
  },
);

onBeforeUnmount(() => {
  verticalContentObserver?.disconnect();
  verticalContentElements.clear();
});

// 竖条模式：按线性时间比例排布，仅在集中事件间距不足时自底向上防重叠推挤
const verticalItems = computed<VerticalTimelineItem[]>(() => {
  if (props.viewMode !== "vertical") return [];
  const { config, runtime, showStyle } = props;
  const trasDuration = Number(showStyle["--tras-duration"] ?? 1);
  const duration = Math.max(1, config.verticalDisplayDuration ?? 25);
  const { fontSize, iconSize, badgeWidth, badgeHalf, topPad, zeroY, spanY, rowHeight } =
    verticalMetrics.value;
  const { playerSide, bossSide, trackLayout } = verticalSides.value;
  const timelineWidth = Math.max(160, Number(showStyle["--timeline-width"] ?? 360));
  const contentMaxWidth =
    trackLayout === "center-track"
      ? timelineWidth / 2 - badgeHalf - 10 - 16
      : timelineWidth - badgeWidth - 10 - 16;

  const visible = renderedLines.value
    .map((entry, index) => ({
      index,
      line: entry.line,
      fragments: entry.fragments,
      remaining: entry.line.time - runtime,
    }))
    .filter(
      (item) =>
        isLineVisible(item.line) &&
        item.remaining > 0 - config.hold - trasDuration &&
        item.remaining <= duration,
    );

  // 剩余时间越小越靠近底部 0s 基准线；同时间按原始行序排列
  visible.sort((a, b) => a.remaining - b.remaining || a.index - b.index);

  let prevTopWithGap: number | null = null;
  const result: VerticalTimelineItem[] = [];
  const measuredMap = verticalMeasuredHeights.value;

  for (const item of visible) {
    const estimatedHeight = estimateVerticalItemHeight(item.fragments, contentMaxWidth, {
      fontSize,
      iconSize,
      rowHeight,
    });
    const itemHeight = Math.max(rowHeight, measuredMap[item.index] ?? estimatedHeight);
    const clampedRemaining = Math.max(0, Math.min(item.remaining, duration));
    const ratio = clampedRemaining / duration;
    const idealY = zeroY - ratio * spanY;
    const y: number =
      prevTopWithGap === null ? idealY : Math.min(idealY, prevTopWithGap - itemHeight / 2);
    prevTopWithGap = y - itemHeight / 2 - 4;

    const boss = isBossLine(item.line);

    result.push({
      index: item.index,
      line: item.line,
      fragments: item.fragments,
      remaining: item.remaining,
      y,
      height: itemHeight,
      side: boss ? bossSide : playerSide,
      isBoss: boss,
      upcoming: item.remaining <= config.discoloration,
      passed: item.remaining <= 0,
      fade: item.remaining <= 0 - config.hold,
      overflowTop: y < topPad - itemHeight / 2,
      countdownText: formatTimelineTime(item.line),
    });
  }

  // 还原为按原始 index 排序，保证 DOM 节点顺序稳定
  result.sort((a, b) => a.index - b.index);
  return result;
});
const customFontFamily = computed(() => {
  const family = props.displayOptions?.fontFamily?.trim();
  if (!family) return undefined;
  const quoted = family.includes(",") || /^["']/.test(family) ? family : `"${family}"`;
  return `${quoted}, "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", system-ui, sans-serif`;
});

const rootShowStyle = computed<CSSProperties>(() => ({
  ...props.showStyle,
  ...(customFontFamily.value ? { "--timeline-font-family": customFontFamily.value } : {}),
}));
</script>

<template>
  <div
    v-if="viewMode === 'vertical' && renderedLines.length"
    class="vertical-timeline"
    :class="verticalSides.trackLayout"
    :style="[
      rootShowStyle,
      {
        height: `${VERTICAL_TRACK_HEIGHT}px`,
        '--v-font-size': `${verticalMetrics.fontSize}px`,
        '--v-row-height': `${verticalMetrics.rowHeight}px`,
        '--v-icon-size': `${verticalMetrics.iconSize}px`,
        '--v-badge-width': `${verticalMetrics.badgeWidth}px`,
        '--v-badge-half': `${verticalMetrics.badgeHalf}px`,
      },
    ]"
  >
    <div class="v-track" />
    <div class="v-zero-mark" :style="{ top: `${verticalMetrics.zeroY}px` }" />
    <div
      v-for="item in verticalItems"
      :key="item.index"
      class="v-item"
      :class="{
        'side-left': item.side === 'left',
        'side-right': item.side === 'right',
        'is-boss': item.isBoss,
        upcoming: item.upcoming,
        passed: item.passed,
        fade: item.fade,
        'overflow-top': item.overflowTop,
        'is-interactive': interactive && item.line.lineNumber,
      }"
      :style="{
        height: `${item.height}px`,
        transform: `translate3d(0, ${Math.round(item.y - item.height / 2)}px, 0)`,
      }"
      @click="handleLineClick(item.line)"
    >
      <div :ref="(el) => setVerticalContentRef(item.index, el)" class="v-content">
        <div class="v-fragments">
          <template v-for="(fragment, fIdx) in item.fragments" :key="fIdx">
            <span v-if="fragment.type === 'action'" class="v-action-chip">
              <div class="v-skill-icon">
                <img
                  :src="getSkillImage(fragment.content)"
                  loading="lazy"
                  @error="handleImgError"
                />
              </div>
              <span v-if="fragment.repeat" class="v-action-text">{{ fragment.content }}</span>
            </span>
            <span v-else class="v-action-text">{{ fragment.content }}</span>
          </template>
        </div>
      </div>
      <div class="v-badge">{{ item.countdownText }}</div>
    </div>
  </div>
  <ul v-else-if="renderedLines.length" class="loadedTimelines" :style="rootShowStyle">
    <li
      v-for="({ line: item, fragments }, index) in renderedLines"
      v-show="
        isLineVisible(item) &&
        item.time - runtime > 0 - config.hold - showStyle['--tras-duration'] &&
        item.time - runtime <= (config.displayDuration ?? 120)
      "
      :key="index"
      :class="{
        'is-boss': isBossLine(item),
        upcoming: item.time - runtime <= config.discoloration,
        fade: item.time - runtime <= 0 - config.hold,
        passed: item.time - runtime <= 0,
        'is-interactive': interactive && item.lineNumber,
      }"
      :title="interactive && item.lineNumber ? `点击跳转到第 ${item.lineNumber} 行` : undefined"
      @click="handleLineClick(item)"
    >
      <aside
        :style="{
          right: `${Math.max((item.time - runtime) / (config.displayDuration ?? 120), 0) * 100}%`,
        }"
      />
      <section>
        <span class="action-container">
          <template v-for="(fragment, fIdx) in fragments" :key="fIdx">
            <span v-if="fragment.type === 'action'" class="action-chip">
              <div class="skill_icon">
                <img
                  :src="getSkillImage(fragment.content)"
                  loading="lazy"
                  @error="handleImgError"
                />
              </div>
              <span v-if="fragment.repeat" class="action-text">{{ fragment.content }}</span>
            </span>
            <span v-else class="action-text">{{ fragment.content }}</span>
          </template>
        </span>
        <span class="countdown">{{ formatTimelineTime(item) }}</span>
      </section>
    </li>
  </ul>
</template>

<style lang="scss" scoped>
* {
  box-sizing: border-box;
}
.loadedTimelines::-webkit-scrollbar {
  display: none;
}
$timelineWitdh: 180;
$fontSize: 18;
$opacity: 0.33;
$normalScale: 0.5;
$upComingScale: 1;
$trasDuration: 1;
.countdown {
  text-align: right;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
  white-space: nowrap;
  padding: 0 2px;
  line-height: 1.2;
}
.loadedTimelines {
  zoom: var(--timeline-zoom, 1);
  width: calc(1px * var(--timeline-width, $timelineWitdh));
  list-style-type: none;
  color: white;
  text-shadow:
    -1px 0 1px #000,
    0 1px 1px #000,
    1px 0 1px #000,
    0 -1px 1px #000;
  font-family: var(--timeline-font-family, "Microsoft Yahei UI");
  margin: 0em;
  padding: 0em 0.5em;
  li {
    overflow: hidden;
    background-color: rgb(20, 22, 25);
    margin-bottom: 1px;
    border: 1px solid #000;
    box-sizing: border-box;
    position: relative;
    opacity: var(--opacity, $opacity);
    transition-duration: calc(var(--tras-duration, $trasDuration) * 1s);
    height: calc(48px * var(--normal-scale, $normalScale));
    &.is-interactive {
      cursor: pointer;
      &:hover {
        border-color: #409eff;
      }
    }
    &.fade {
      animation: myfade calc(var(--tras-duration, $trasDuration) * 1s) 1 forwards !important;
      height: calc(48px * var(--up-coming-scale, $upComingScale));
    }
    @keyframes myfade {
      0% {
        opacity: 1;
        height: calc(48px * var(--up-coming-scale, $upComingScale));
      }
      50% {
        opacity: 0;
        height: calc(48px * var(--up-coming-scale, $upComingScale));
      }
      100% {
        height: 0px;
        opacity: 0;
      }
    }
    &.passed {
      > * {
        animation: passed 0.34s 2 alternate;
      }
      @keyframes passed {
        0% {
          filter: drop-shadow(0px 0px 0px black);
        }
        100% {
          filter: drop-shadow(1px 2px 3px black);
        }
      }
    }
    &.upcoming {
      font-family: var(--timeline-font-family, "SmartisanHei", "微软雅黑");
      opacity: 1;
      font-weight: bold;
      transition-property: all;
      transition-duration: calc(var(--tras-duration, $trasDuration) * 1s);
      transition-timing-function: ease;
      height: calc(48px * var(--up-coming-scale, $upComingScale));
      aside {
        background-color: rgb(255, 136, 136);
      }
      section {
        font-size: calc(var(--font-size, $fontSize) * var(--up-coming-scale, $upComingScale) * 1px);
      }
      .action-container .skill_icon {
        transition-property: all;
        transition-duration: calc(var(--tras-duration, $trasDuration) * 1s);
        transition-timing-function: ease;
        width: calc(48px * var(--up-coming-scale, $upComingScale));
        height: calc(48px * var(--up-coming-scale, $upComingScale));
        img {
          transition-property: all;
          transition-duration: calc(var(--tras-duration, $trasDuration) * 1s);
          transition-timing-function: ease;
          width: calc(40px * var(--up-coming-scale, $upComingScale));
          height: calc(40px * var(--up-coming-scale, $upComingScale));
          top: calc(4px * var(--up-coming-scale, $upComingScale));
          left: calc(4px * var(--up-coming-scale, $upComingScale));
        }
        &::after {
          transition-property: all;
          transition-duration: calc(var(--tras-duration, $trasDuration) * 1s);
          transition-timing-function: ease;
          width: calc(48px * var(--up-coming-scale, $upComingScale));
          height: calc(48px * var(--up-coming-scale, $upComingScale));
        }
      }
    }
    > aside {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background-color: #88f;
    }
    section {
      height: 100%;
      position: relative;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
      padding: 0 8px 0 0;
      font-size: calc(var(--font-size, $fontSize) * var(--normal-scale, $normalScale) * 1px);
      .action-container {
        flex: 1;
        min-width: 0;
        height: 100%;
        display: flex;
        align-items: center;
        gap: 2px;
        overflow: hidden;
        .action-text {
          flex: 0 1 auto;
          min-width: 0;
          padding: 0 2px;
          line-height: 1.15;
          word-break: break-word;
          overflow-wrap: anywhere;
          overflow: hidden;
          display: -webkit-box;
          -webkit-box-orient: vertical;
          -webkit-line-clamp: 2;
          line-clamp: 2;
          &:first-child {
            padding-left: 6px;
          }
        }
        .action-chip {
          display: inline-flex;
          align-items: center;
          gap: 2px;
          flex-shrink: 0;
          white-space: nowrap;

          .action-text {
            white-space: nowrap;
          }
        }
        .skill_icon {
          position: relative;
          flex-shrink: 0;
          width: calc(48px * var(--normal-scale, $normalScale));
          height: calc(48px * var(--normal-scale, $normalScale));
          img {
            display: block;
            position: absolute;
            width: calc(40px * var(--normal-scale, $normalScale));
            height: calc(40px * var(--normal-scale, $normalScale));
            top: calc(4px * var(--normal-scale, $normalScale));
            left: calc(4px * var(--normal-scale, $normalScale));
            z-index: 1;
            object-fit: contain;
          }
          &::after {
            content: "";
            background: url(@/assets/frame.png) no-repeat;
            background-size: cover;
            width: calc(48px * var(--normal-scale, $normalScale));
            height: calc(48px * var(--normal-scale, $normalScale));
            display: block;
            position: absolute;
            top: 0;
            left: 0;
            z-index: 2;
          }
        }
      }
    }
  }
}

.vertical-timeline {
  position: relative;
  zoom: var(--timeline-zoom, 1);
  width: calc(1px * var(--timeline-width, $timelineWitdh));
  min-width: 160px;
  font-family: var(
    --timeline-font-family,
    "Microsoft YaHei UI",
    "Microsoft YaHei",
    "PingFang SC",
    system-ui,
    -apple-system,
    sans-serif
  );
  color: #ffffff;
  overflow: hidden;
  user-select: none;

  .v-track {
    position: absolute;
    top: 8px;
    bottom: 8px;
    right: calc(4px + var(--v-badge-half, 20px) - 1px);
    width: 2px;
    z-index: 0;
    background: linear-gradient(
      to bottom,
      transparent,
      rgba(100, 116, 139, 0.55) 10%,
      rgba(100, 116, 139, 0.65) 90%,
      transparent
    );
    pointer-events: none;
  }

  .v-zero-mark {
    position: absolute;
    right: 2px;
    width: calc(var(--v-badge-width, 40px) + 4px);
    height: 1px;
    z-index: 0;
    background: rgba(245, 158, 11, 0.5);
    pointer-events: none;
  }

  &.left-track {
    .v-track {
      right: auto;
      left: calc(4px + var(--v-badge-half, 20px) - 1px);
    }

    .v-zero-mark {
      right: auto;
      left: 2px;
    }

    .v-item {
      flex-direction: row-reverse;
      justify-content: flex-end;
      padding-right: 0;
      padding-left: 4px;
    }

    .v-content {
      justify-content: flex-start;
    }

    .v-fragments {
      justify-content: flex-start;
    }
  }

  &.center-track {
    .v-track {
      right: auto;
      left: calc(50% - 1px);
    }

    .v-zero-mark {
      right: auto;
      left: calc(50% - var(--v-badge-half, 20px) - 2px);
    }

    .v-item {
      padding: 0;

      .v-badge {
        position: absolute;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
      }

      .v-content {
        position: absolute;
        top: 50%;
        transform: translateY(-50%);
        max-width: calc(50% - var(--v-badge-half, 20px) - 10px);
      }

      &.side-left .v-content {
        right: calc(50% + var(--v-badge-half, 20px) + 6px);
        justify-content: flex-end;

        .v-fragments {
          justify-content: flex-end;
        }
      }

      &.side-right .v-content {
        left: calc(50% + var(--v-badge-half, 20px) + 6px);
        justify-content: flex-start;

        .v-fragments {
          justify-content: flex-start;
        }
      }
    }
  }

  .v-item {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    z-index: 1;
    min-height: var(--v-row-height, 28px);
    height: auto;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    padding-right: 4px;
    transition: opacity calc(var(--tras-duration, 1) * 0.35s) ease;

    &.is-interactive {
      cursor: pointer;

      &:hover .v-badge {
        border-color: #60a5fa;
      }
    }

    &.is-boss {
      .v-content {
        border-color: rgba(56, 189, 248, 0.35);
        background: rgba(16, 28, 42, 0.85);
      }

      .v-badge {
        border-color: #0284c7;
        color: #bae6fd;
      }
    }

    &.upcoming {
      font-weight: 600;

      .v-content {
        opacity: 1;
        background: rgba(20, 24, 34, 0.92);
        border-color: rgba(245, 158, 11, 0.45);
        color: #ffffff;
      }

      .v-badge {
        background: #2d2010;
        border-color: #f59e0b;
        color: #fde68a;
        box-shadow: 0 0 6px rgba(245, 158, 11, 0.38);
      }
    }

    &.passed {
      .v-content {
        border-color: rgba(239, 68, 68, 0.55);
      }

      .v-badge {
        background: #2e1418;
        border-color: #ef4444;
        color: #fecaca;
        box-shadow: 0 0 6px rgba(239, 68, 68, 0.4);
      }
    }

    &.fade {
      opacity: 0;
      pointer-events: none;
    }

    &.overflow-top {
      opacity: 0;
      pointer-events: none;
    }
  }

  .v-content {
    flex: 0 1 auto;
    max-width: calc(100% - var(--v-badge-width, 40px) - 10px);
    min-width: 0;
    min-height: calc(var(--v-row-height, 28px) - 2px);
    height: auto;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    padding: 3px 7px;
    border-radius: 4px;
    background: rgba(18, 22, 30, 0.82);
    border: 1px solid rgba(255, 255, 255, 0.12);
    opacity: clamp(0.45, var(--opacity, 0.65), 1);
    font-size: var(--v-font-size, 16px);
    line-height: 1.2;
    color: #f1f5f9;
    transition:
      opacity calc(var(--tras-duration, 1) * 0.35s) ease,
      border-color calc(var(--tras-duration, 1) * 0.35s) ease;
  }

  .v-fragments {
    flex: 0 1 auto;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 2px 4px;
  }

  .v-action-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
    white-space: nowrap;
    max-width: 100%;

    .v-action-text {
      white-space: nowrap;
    }
  }

  .v-action-text {
    flex: 0 1 auto;
    min-width: 0;
    white-space: normal;
    word-break: break-word;
    overflow-wrap: anywhere;
  }

  .v-skill-icon {
    position: relative;
    flex-shrink: 0;
    width: var(--v-icon-size, 20px);
    height: var(--v-icon-size, 20px);

    img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: contain;
      border-radius: 3px;
    }
  }

  .v-badge {
    flex-shrink: 0;
    width: var(--v-badge-width, 40px);
    height: calc(var(--v-row-height, 28px) - 2px);
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 4px;
    background: #1c2331;
    border: 1px solid #475569;
    color: #cbd5e1;
    font-size: max(12px, calc(var(--v-font-size, 16px) - 2px));
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.45);
  }
}
</style>
