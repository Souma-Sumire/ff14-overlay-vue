import type { Job } from "cactbot/types/job";

export interface ITimeline {
  name: string;
  condition: ITimelineCondition;
  timeline: string;
  source: string;
  createdAt: string;
}

export type BossPhase = "door" | "final" | undefined;

export interface ITimelineCondition {
  zoneID: string; // 0=true
  jobs: Job[]; // JobEnum.NONE=true
  phase: BossPhase;
}

export interface ITimelineLine {
  time: number;
  action?: string;
  sync?: RegExp;
  /**
   * syncOnce (运行期控制)
   * 控制当前运行中的时间轴在匹配到该同步行后，后续是否还会重复触发该行的同步。
   * 当某行被匹配同步过一次后，若带有 syncOnce: true，在本次战斗中不会再次触发该行同步。
   */
  syncOnce?: boolean;
  /**
   * battleOnce (生成/导入期控制)
   * 控制从 FFlogs 战斗日志生成时间轴文本时，相同的技能 ID 在整场战斗中是否只生成一次有效的同步行。
   * 一旦该技能被生成为同步行后，后续再在日志中出现该技能时，将只生成为注释行（例如 `# 100 "技能名称"`），防止干扰后续同步。
   */
  battleOnce?: boolean;
  syncAlready?: boolean;
  isBoss?: boolean;
  show: boolean;
  windowBefore: number;
  windowAfter: number;
  jump?: number;
  alertAlready: boolean;
  tts?: string;
  label?: string;
  lineNumber?: number;
}

export type TimelineConfigKey =
  | "displayDuration"
  | "verticalDisplayDuration"
  | "discoloration"
  | "hold"
  | "preBattle"
  | "ttsAdvance";

export type ShowStyleKey =
  | "--timeline-zoom"
  | "--timeline-width"
  | "--normal-scale"
  | "--up-coming-scale"
  | "--font-size"
  | "--tras-duration"
  | "--opacity";

export type TimelineViewMode = "list" | "vertical";
export type TimelineTimeDisplayMode = "remaining" | "fixed";
export type TimelineTimeFormat = "seconds" | "mmss";
export type TimelineHorizontalSide = "left" | "right";

export interface TimelineDisplayOptions {
  playerTimeDisplayMode: TimelineTimeDisplayMode;
  bossTimeDisplayMode: TimelineTimeDisplayMode;
  playerTimeFormat: TimelineTimeFormat;
  bossTimeFormat: TimelineTimeFormat;
  showBossTimeline: boolean;
  verticalPlayerSide?: TimelineHorizontalSide;
  verticalBossSide?: TimelineHorizontalSide;
  fontFamily?: string;
}

export type ListDisplayOptions = Omit<
  TimelineDisplayOptions,
  "verticalPlayerSide" | "verticalBossSide"
>;

export interface VerticalDisplayOptions extends TimelineDisplayOptions {
  verticalPlayerSide: TimelineHorizontalSide;
  verticalBossSide: TimelineHorizontalSide;
}

export interface TimelineConfigMetaItem {
  label: string;
  min: number;
  max: number;
  step: number;
}

export interface TimelineConfigValues {
  displayDuration?: number;
  verticalDisplayDuration?: number;
  discoloration: number;
  hold: number;
  preBattle: number;
  ttsAdvance: number;
}

export interface ListTimelineConfigValues extends TimelineConfigValues {
  displayDuration: number;
}

export interface VerticalTimelineConfigValues extends TimelineConfigValues {
  verticalDisplayDuration: number;
}

export interface ShowStyle {
  "--timeline-zoom": number;
  "--timeline-width": number;
  "--font-size": number;
  "--opacity": number;
  "--tras-duration": number;
  "--normal-scale"?: number;
  "--up-coming-scale"?: number;
}

export interface ListShowStyle extends ShowStyle {
  "--normal-scale": number;
  "--up-coming-scale": number;
}

export type VerticalShowStyle = ShowStyle;

export interface TimelineViewSettingsMap {
  list: {
    configValues: ListTimelineConfigValues;
    showStyle: ListShowStyle;
    displayOptions: ListDisplayOptions;
  };
  vertical: {
    configValues: VerticalTimelineConfigValues;
    showStyle: VerticalShowStyle;
    displayOptions: VerticalDisplayOptions;
  };
}

export type TimelineViewSettings = TimelineViewSettingsMap[TimelineViewMode];
