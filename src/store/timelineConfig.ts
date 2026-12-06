import type {
  ShowStyle,
  ShowStyleKey,
  TimelineConfigKey,
  TimelineConfigMetaItem,
  TimelineConfigValues,
  TimelineDisplayOptions,
  TimelineViewMode,
  TimelineViewSettingsMap,
} from "@/types/timeline";

export const TIMELINE_CONFIG_META: Record<TimelineConfigKey, TimelineConfigMetaItem> = {
  displayDuration: { label: "列表显示范围（秒）", min: 10, max: 200, step: 1 },
  verticalDisplayDuration: { label: "竖条显示范围（秒）", min: 10, max: 120, step: 1 },
  discoloration: { label: "提前变色（秒）", min: 0, max: 5, step: 0.25 },
  hold: { label: "后续保持（秒）", min: 0, max: 5, step: 0.1 },
  preBattle: { label: "倒计时量（秒）", min: 0, max: 40, step: 1 },
  ttsAdvance: { label: "TTS预备（秒）", min: 0, max: 5, step: 0.5 },
};

export const SHOW_STYLE_META: Record<ShowStyleKey, TimelineConfigMetaItem> = {
  "--timeline-zoom": { label: "总缩放", min: 0.1, max: 4, step: 0.01 },
  "--timeline-width": { label: "时间轴宽度", min: 100, max: 1200, step: 5 },
  "--font-size": { label: "字体大小", min: 8, max: 96, step: 1 },
  "--normal-scale": { label: "等待缩放", min: 0.1, max: 2, step: 0.01 },
  "--up-coming-scale": { label: "来临缩放", min: 0.1, max: 2, step: 0.01 },
  "--opacity": { label: "等待不透明度", min: 0, max: 1, step: 0.05 },
  "--tras-duration": { label: "动画时间", min: 0, max: 3, step: 0.1 },
};

export const defaultViewSettings: TimelineViewSettingsMap = {
  list: {
    configValues: {
      displayDuration: 120,
      discoloration: 2.75,
      hold: 0.5,
      preBattle: 30,
      ttsAdvance: 1,
    },
    showStyle: {
      "--timeline-zoom": 1,
      "--timeline-width": 200,
      "--font-size": 16,
      "--opacity": 0.5,
      "--normal-scale": 0.66,
      "--up-coming-scale": 1,
      "--tras-duration": 1,
    },
    displayOptions: {
      playerTimeDisplayMode: "remaining",
      bossTimeDisplayMode: "remaining",
      playerTimeFormat: "seconds",
      bossTimeFormat: "seconds",
      showBossTimeline: false,
      fontFamily: "",
    },
  },
  vertical: {
    configValues: {
      verticalDisplayDuration: 25,
      discoloration: 2.75,
      hold: 0.5,
      preBattle: 30,
      ttsAdvance: 1,
    },
    showStyle: {
      "--timeline-zoom": 1,
      "--timeline-width": 360,
      "--font-size": 16,
      "--opacity": 0.5,
      "--tras-duration": 1,
    },
    displayOptions: {
      playerTimeDisplayMode: "remaining",
      bossTimeDisplayMode: "remaining",
      playerTimeFormat: "seconds",
      bossTimeFormat: "seconds",
      showBossTimeline: false,
      verticalPlayerSide: "left",
      verticalBossSide: "right",
      fontFamily: "",
    },
  },
};

export type PartialViewSettings = Partial<{
  configValues: Partial<TimelineConfigValues>;
  showStyle: Partial<ShowStyle>;
  displayOptions: Partial<TimelineDisplayOptions>;
}>;

export function createDefaultViewSettings<M extends TimelineViewMode>(
  viewMode: M,
): TimelineViewSettingsMap[M] {
  const defaults = defaultViewSettings[viewMode];
  return {
    configValues: { ...defaults.configValues },
    showStyle: { ...defaults.showStyle },
    displayOptions: { ...defaults.displayOptions },
  } as TimelineViewSettingsMap[M];
}

export function mergeViewSettings<M extends TimelineViewMode>(
  source: PartialViewSettings | undefined,
  viewMode: M,
): TimelineViewSettingsMap[M] {
  const defaults = defaultViewSettings[viewMode];
  return {
    configValues: { ...defaults.configValues, ...source?.configValues },
    showStyle: { ...defaults.showStyle, ...source?.showStyle },
    displayOptions: { ...defaults.displayOptions, ...source?.displayOptions },
  } as TimelineViewSettingsMap[M];
}

export function createAllDefaultViewSettings(): TimelineViewSettingsMap {
  return {
    list: createDefaultViewSettings("list"),
    vertical: createDefaultViewSettings("vertical"),
  };
}

export function cloneViewSettings(source: TimelineViewSettingsMap): TimelineViewSettingsMap {
  return {
    list: mergeViewSettings(source.list, "list"),
    vertical: mergeViewSettings(source.vertical, "vertical"),
  };
}
