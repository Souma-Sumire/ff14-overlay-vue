import type { Job } from "../../cactbot/types/job";
import type { FFIcon } from "@/types/fflogs";
import type {
  ITimeline,
  ITimelineCondition,
  ShowStyle,
  TimelineConfigValues,
  TimelineDisplayOptions,
  TimelineViewMode,
} from "@/types/timeline";
import { ElMessage } from "element-plus";
import { defineStore } from "pinia";
import { bossPhase } from "@/resources/bossPhase";
import {
  createAllDefaultViewSettings,
  createDefaultViewSettings,
  defaultViewSettings,
  mergeViewSettings,
  type PartialViewSettings,
} from "@/store/timelineConfig";
import Util from "../utils/util";

export { createDefaultViewSettings, defaultViewSettings };
export {
  parseAction,
  parseTimeline,
  parseTimelineWithErrors,
  resolveCactbotRegexKey,
  SUPPORTED_CACTBOT_EVENT_TYPES,
  type TimelineParseError,
} from "@/utils/timelineParser";

const TIMELINE_STORAGE_KEY = "timelines";
const PHASE_SORT_WEIGHT = {
  undefined: 0,
  door: 1,
  final: 2,
} as const;

class Timeline implements ITimeline {
  name: string;
  condition: ITimelineCondition;
  timeline: string;
  source: string;
  createdAt: string;

  constructor(name: string, condition: ITimelineCondition, timeline: string, source: string) {
    if (Util.iconToJobEnum(condition.jobs[0] as FFIcon)) {
      condition.jobs[0] = Util.jobEnumToJob(Util.iconToJobEnum(condition.jobs[0] as FFIcon));
    }
    this.name = name;
    this.condition = condition;
    this.timeline = timeline;
    this.source = source;
    this.createdAt = new Date().toLocaleString();
  }
}

export interface TimelinePersistedData {
  allTimelines?: ITimeline[];
  settings?: { api?: string };
  viewMode?: TimelineViewMode;
  viewSettings?: Partial<Record<TimelineViewMode, PartialViewSettings>>;
  filters?: Record<string, number[]>;
}

function normalizeLegacyTimeline(timeline: any, jobList: Job[]) {
  const { condition } = timeline;

  if (condition.job && !condition.jobs) {
    condition.jobs = [condition.job];
    Reflect.deleteProperty(condition, "job");
  }
  if (condition.zoneId && !condition.zoneID) {
    condition.zoneID = condition.zoneId;
    Reflect.deleteProperty(condition, "zoneId");
  }
  if (condition.phase === undefined) {
    const boss = condition.fflogsBoss;
    const phaseInfo = bossPhase[condition.zoneID];
    if (boss !== undefined && phaseInfo !== undefined) {
      condition.phase = phaseInfo.fflogsBoss === boss ? "final" : "door";
      Reflect.deleteProperty(condition, "fflogsBoss");
    }
  }
  if (timeline.codeFight && !timeline.source) {
    timeline.source = timeline.codeFight;
    Reflect.deleteProperty(timeline, "codeFight");
  }
  if (timeline.create && !timeline.createdAt) {
    timeline.createdAt = timeline.create;
    Reflect.deleteProperty(timeline, "create");
  }
  if (condition.jobs?.[0] && Util.iconToJobEnum(condition.jobs[0] as FFIcon)) {
    condition.jobs[0] = Util.jobEnumToJob(Util.iconToJobEnum(condition.jobs[0] as FFIcon));
  }
  if (condition.jobs) {
    condition.jobs.sort((a: Job, b: Job) => jobList.indexOf(a) - jobList.indexOf(b));
  }
}

export const useTimelineStore = defineStore("timeline", {
  state: () => ({
    allTimelines: [] as ITimeline[],
    settings: { api: "" },
    filters: {} as Record<string, number[]>,
    viewMode: "list" as TimelineViewMode,
    viewSettings: createAllDefaultViewSettings(),
    jobList: [...Util.getBattleJobs3(), "NONE"] as Job[],
  }),

  getters: {
    configValues: (state): TimelineConfigValues => state.viewSettings[state.viewMode].configValues,
    showStyle: (state): ShowStyle => state.viewSettings[state.viewMode].showStyle,
    displayOptions: (state): TimelineDisplayOptions =>
      state.viewSettings[state.viewMode].displayOptions,
  },

  actions: {
    normalizeTimeline(timeline: any) {
      normalizeLegacyTimeline(timeline, this.jobList);
    },

    newTimeline(
      title = "Demo",
      condition: ITimelineCondition = { zoneID: "0", jobs: ["NONE"], phase: undefined },
      rawTimeline = "",
      source = "用户创建",
    ): number {
      this.allTimelines.push(new Timeline(title, condition, rawTimeline, source));
      this.sortTimelines();
      ElMessage.success("新建时间轴成功");
      return this.allTimelines.findIndex(
        (t) =>
          t.timeline === rawTimeline &&
          t.name === title &&
          JSON.stringify(t.condition) === JSON.stringify(condition) &&
          t.source === source,
      );
    },

    getTimeline(playerState: ITimelineCondition): ITimeline[] {
      return this.allTimelines.filter((t) => {
        const matchZone =
          Number(t.condition.zoneID) === 0 ||
          Number(t.condition.zoneID) === Number(playerState.zoneID);
        const matchJob =
          t.condition.jobs.includes("NONE") || t.condition.jobs.includes(playerState.jobs[0]!);
        const matchPhase =
          t.condition.phase === undefined ||
          (t.condition.phase === playerState.phase && bossPhase[playerState.zoneID]);
        return matchZone && matchJob && matchPhase;
      });
    },

    applySyncedData(data: TimelinePersistedData) {
      if (data.allTimelines) {
        data.allTimelines.forEach((timeline) => this.normalizeTimeline(timeline));
        this.allTimelines = data.allTimelines;
      }
      if (data.viewMode !== undefined) {
        this.viewMode = data.viewMode === "vertical" ? "vertical" : "list";
      }
      if (data.viewSettings) {
        this.viewSettings = {
          list: mergeViewSettings(data.viewSettings.list, "list"),
          vertical: mergeViewSettings(data.viewSettings.vertical, "vertical"),
        };
      }
      if (data.settings) {
        this.settings = { ...this.settings, ...data.settings };
      }
      if (data.filters) {
        this.filters = data.filters;
      }
    },

    resetAllViewSettings() {
      this.viewMode = "list";
      this.viewSettings = createAllDefaultViewSettings();
    },

    saveTimelineSettings() {
      try {
        localStorage.setItem(
          TIMELINE_STORAGE_KEY,
          JSON.stringify({
            allTimelines: this.allTimelines,
            settings: this.settings,
            viewMode: this.viewMode,
            viewSettings: this.viewSettings,
            filters: this.filters,
          }),
        );
      } catch (e) {
        console.error("Failed to save timeline settings:", e);
        ElMessage.error("保存时间轴设置失败");
      }
    },

    loadTimelineSettings() {
      const raw = localStorage.getItem(TIMELINE_STORAGE_KEY);
      if (!raw) return;

      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const data = parsed as TimelinePersistedData;
        const legacyViewSettings =
          parsed.configValues || parsed.showStyle
            ? {
                list: {
                  configValues: parsed.configValues as Partial<TimelineConfigValues> | undefined,
                  showStyle: parsed.showStyle as Partial<ShowStyle> | undefined,
                },
              }
            : undefined;

        this.applySyncedData({
          allTimelines: data.allTimelines ?? [],
          viewMode: data.viewMode,
          viewSettings: data.viewSettings ?? legacyViewSettings,
          settings: data.settings,
          filters: data.filters ?? {},
        });
      } catch (e) {
        console.warn("Failed to load timeline settings:", e);
        this.allTimelines = [];
        this.resetAllViewSettings();
        this.settings = { api: "" };
        this.filters = {};
        localStorage.removeItem(TIMELINE_STORAGE_KEY);
        ElMessage.warning("时间轴设置已损坏，已重置为默认值");
      }
    },

    sortTimelines() {
      for (const timeline of this.allTimelines) {
        this.normalizeTimeline(timeline);
      }
      this.allTimelines.sort((a, b) => {
        const mapDiff = Number(a.condition.zoneID) - Number(b.condition.zoneID);
        if (mapDiff !== 0) return mapDiff;

        const aPhase = PHASE_SORT_WEIGHT[a.condition.phase as keyof typeof PHASE_SORT_WEIGHT] ?? 0;
        const bPhase = PHASE_SORT_WEIGHT[b.condition.phase as keyof typeof PHASE_SORT_WEIGHT] ?? 0;
        if (aPhase !== bPhase) return aPhase - bPhase;

        const jobDiff =
          Util.jobToJobEnum(a.condition.jobs[0]!) - Util.jobToJobEnum(b.condition.jobs[0]!);
        if (jobDiff !== 0) return jobDiff;

        return a.name.localeCompare(b.name);
      });
    },

    updateFilters(target: string, value: number[]) {
      this.filters[target] = value;
    },
  },
});
