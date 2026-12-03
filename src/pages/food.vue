<script setup lang="ts">
import type { EventMap } from "cactbot/types/event";
import type { Food, Medicine, Players } from "@/types/food";
import { useDemo } from "@/composables/useDemo";
import { useDev } from "@/composables/useDev";
import { useLang } from "@/composables/useLang";
import { useZone } from "@/composables/useZone";
import { demoFoodData } from "@/mock/demoFoodData";
import meals from "@/resources/generated/meals.json";
import medicines from "@/resources/generated/medicine.json";
import Util from "@/utils/util";
import NetRegexes from "../../cactbot/resources/netregexes";
import {
  addOverlayListener,
  removeOverlayListener,
} from "../../cactbot/resources/overlay_plugin_api";
import type { Job } from "../../cactbot/types/job";
import type { Ref } from "vue";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useStorage } from "@vueuse/core";
import CommonActWrapper from "@/components/common/ActWrapper.vue";

const { t, locale } = useLang();
const { zoneType } = useZone();
const party: Ref<{ id: string; name: string; job: Job; jobName: string }[]> = ref([]);
const effectData = new Map<string, Food>();
const medicineData = new Map<string, Medicine[]>();
const uiData: Ref<Players[]> = useStorage("souma-food-ui-data", []);
const demo = useDemo();
const dev = useDev();
const medicineTypeColorMap: Record<string, string> = {
  刚: "#FF9999", // 亮粉红
  巧: "#E6A8FF", // 亮紫色
  耐: "#FFF3AD", // 奶油黄
  智: "#7DABFF", // 亮蓝色
  意: "#85E3D1", // 柔和的亮青色
};
const medicineTypeLocaleKeyMap: Record<string, string> = {
  刚: "food.medType.str",
  巧: "food.medType.dex",
  耐: "food.medType.vit",
  智: "food.medType.int",
  意: "food.medType.mnd",
};
const orderedUiData = computed(() =>
  demo.value || dev.value
    ? demoFoodData
    : uiData.value.slice().sort((a, b) => getOrder(a) - getOrder(b)),
);
const display = computed(
  () =>
    (zoneType.value !== "Pvp" &&
      party.value.length >= 6 &&
      uiData.value.filter((v) => v.food).length >= uiData.value.length * 0.5) ||
    demo.value ||
    dev.value,
);

watch(demo, () => {
  fullUpdateFriendlyCombatants();
});

const netRegexs = {
  gainsEffect: NetRegexes.gainsEffect({ effectId: ["30", "31"] }),
  losesEffect: NetRegexes.losesEffect({ effectId: ["30", "31"] }),
  wipe: NetRegexes.network6d({ command: ["40000003", "40000010", "4000000F"] }),
};

let durationTimer: number | null = null;

function fullUpdateFriendlyCombatants() {
  uiData.value = party.value.map((v) => ({
    ...v,
    food: effectData.get(v.id),
    medicine: medicineData.get(v.id) || [],
    jobName: v.jobName,
  }));
}

function tickUpdateDuration() {
  const now = Date.now();
  let needUpdate = false;

  for (const [key, food] of effectData) {
    const remaining = Math.floor((food.expiredMillisecond - now) / 1000);
    if (remaining < 0) {
      // 食物过期了，但由于某种情况没有收到losesEffect，手动删除
      effectData.delete(key);
      needUpdate = true;
    } else if (food.durationSeconds !== remaining) {
      food.durationSeconds = remaining;
      needUpdate = true;
    }
  }

  if (needUpdate) {
    fullUpdateFriendlyCombatants();
  }
}

const handleLogLine: EventMap["LogLine"] = (e) => {
  if (e.line[0] === "26") {
    const matches = netRegexs.gainsEffect.exec(e.rawLine);
    if (matches && matches.groups) {
      const effectId = matches.groups.effectId;
      const count = matches.groups.count;
      const id = Number.parseInt(count, 16);
      const key = (id >= 10000 ? id - 10000 : id).toString();

      if (effectId === "30") {
        // 食物
        const data0 = meals[key as keyof typeof meals];
        if (data0) {
          effectData.set(matches.groups.targetId, {
            durationSeconds: Number.parseFloat(matches.groups.duration),
            expiredMillisecond: Date.now() + Number.parseFloat(matches.groups.duration) * 1000,
            name: data0.Name,
            params: data0.ParamsValues,
            hq: id >= 10000,
            level: Number(data0.Level),
          });
          fullUpdateFriendlyCombatants();
        }
      } else if (effectId === "31") {
        // 药
        const medInfo = medicines[key as keyof typeof medicines];
        if (medInfo) {
          const match = medInfo.Name.match(/(?:(?<grade>\d+)级)?(?<type>.)力之(?<name>.)药/)!;
          if (!match) {
            // 我们只关心爆发药
            return;
          }
          const grade = match.groups!.grade ?? undefined;
          const type = match.groups!.type!;
          const shortName = match.groups!.name!;
          const isHq = id >= 10000;
          const targetId = matches.groups.targetId;
          const currentMeds = medicineData.get(targetId) || [];
          currentMeds.push({
            name: medInfo.Name,
            hq: isHq,
            grade,
            shortName,
            type,
          });

          medicineData.set(targetId, currentMeds);
          fullUpdateFriendlyCombatants();
        }
      }
    }
  } else if (e.line[0] === "30") {
    const matches = netRegexs.losesEffect.exec(e.rawLine);
    if (matches && matches.groups) {
      const effectId = matches.groups.effectId;
      if (effectId === "30") {
        effectData.delete(matches.groups.targetId);
      }
      fullUpdateFriendlyCombatants();
    }
  } else if (e.line[0] === "33") {
    const matches = netRegexs.wipe.exec(e.rawLine);
    if (matches) {
      medicineData.clear();
      fullUpdateFriendlyCombatants();
    }
  } else if (e.line[0] === "01") {
    // 换线清空爆发药记录
    medicineData.clear();
  }
};

const handlePartyChanged: EventMap["PartyChanged"] = (e) => {
  party.value = e.party
    .filter((v) => v.inParty)
    .map((v) => {
      const job = Util.jobEnumToJob(v.job);
      return {
        id: v.id,
        name: v.name,
        job,
        jobName: Util.jobToFullName(job).simple2,
      };
    });
  fullUpdateFriendlyCombatants();
};

const JA_JOB_SHORT: Partial<Record<Job, string>> = {
  NONE: "冒",
  GLA: "剣",
  PGL: "格",
  MRD: "斧",
  LNC: "槍",
  ARC: "弓",
  CNJ: "幻",
  THM: "呪",
  CRP: "木",
  BSM: "鍛",
  ARM: "甲",
  GSM: "彫",
  LTW: "革",
  WVR: "裁",
  ALC: "錬",
  CUL: "調",
  MIN: "採",
  BTN: "園",
  FSH: "漁",
  PLD: "ナ",
  MNK: "モ",
  WAR: "戦",
  DRG: "竜",
  BRD: "吟",
  WHM: "白",
  BLM: "黒",
  ACN: "巴",
  SMN: "召",
  SCH: "学",
  ROG: "双",
  NIN: "忍",
  MCH: "機",
  DRK: "暗",
  AST: "占",
  SAM: "侍",
  RDM: "赤",
  BLU: "青",
  GNB: "ガ",
  DNC: "踊",
  RPR: "リ",
  SGE: "賢",
  VPR: "ヴ",
  PCT: "ピ",
};

function getJobDisplayName(item: Players): string {
  const lang = locale.value.toLowerCase();
  if (lang.startsWith("ja")) {
    return (item.job && JA_JOB_SHORT[item.job]) ?? item.job ?? item.jobName;
  }
  if (lang.startsWith("en")) {
    return item.job ?? item.jobName;
  }
  return item.jobName;
}

function getFoodParams(params: Food["params"], hq: boolean): string {
  const p = params
    .filter((v) => v.Params !== "Vitality" && v.Params)
    .sort((a, b) => {
      const aV = hq ? a["Max{HQ}"] : a.Max;
      const bV = hq ? b["Max{HQ}"] : b.Max;
      return Number.parseInt(aV, 10) - Number.parseInt(bV, 10);
    })
    .map((v) => t(`food.${v.Params}`))
    .join(">");

  return p;
}

function getText(seconds: number): string {
  if (seconds < 60) return t("food.seconds", [seconds]);
  const m = Math.floor(seconds / 60);
  return m >= 60 ? t("food.>1hour") : t("food.minutes", [m]);
}

function getOrder(item: Players) {
  if (!item.food) return -9999;
  return item.food.durationSeconds;
}

onMounted(() => {
  addOverlayListener("LogLine", handleLogLine);
  addOverlayListener("PartyChanged", handlePartyChanged);

  fullUpdateFriendlyCombatants();

  durationTimer = window.setInterval(() => {
    if (!demo.value) tickUpdateDuration();
  }, 1_000);
});

onUnmounted(() => {
  removeOverlayListener("LogLine", handleLogLine);
  removeOverlayListener("PartyChanged", handlePartyChanged);
  if (durationTimer !== null) {
    window.clearInterval(durationTimer);
    durationTimer = null;
  }
});
</script>

<template>
  <CommonActWrapper>
    <template #readme>
      <span class="demo-text">
        {{ $t("food.demo-text") }}
      </span>
    </template>
    <div class="container">
      <div v-if="display" class="party-list">
        <p
          v-for="item in orderedUiData"
          :key="item.id"
          class="party-member"
          :style="{ order: getOrder(item) }"
        >
          <span class="job-name">{{ getJobDisplayName(item) }}</span>

          <span class="food-status">
            <template v-if="item.food">
              <span class="food-name-wrapper">
                <span class="food-params">{{
                  `(${item.food.level})${getFoodParams(item.food.params, item.food.hq)}`
                }}</span>
                <span class="food-name">{{ item.food.name }}</span>
                <i class="xiv hq" :class="{ invisible: !item.food.hq }" />
              </span>
              <span
                class="food-timer"
                :class="[
                  item.food.durationSeconds <= 60
                    ? 'danger'
                    : item.food.durationSeconds <= 600
                      ? 'warning'
                      : 'normal',
                ]"
              >
                {{ getText(item.food.durationSeconds) }}
              </span>
            </template>
            <template v-else>
              <span class="food-name-wrapper" />
              <span class="food-timer no-food">{{ $t("food.no-food") }}</span>
            </template>
            <div class="medicine-list">
              <span v-for="(med, index) in item.medicine" :key="index" class="medicine-record">
                <span class="medicine-short" :style="{ color: medicineTypeColorMap[med.type] }">{{
                  medicineTypeLocaleKeyMap[med.type]
                    ? t(medicineTypeLocaleKeyMap[med.type]!)
                    : med.shortName
                }}</span>
                <span class="medicine-grade">{{ med.grade ?? "" }}</span>
                <span class="medicine-hq-wrapper" :class="{ invisible: !med.hq }">
                  <i class="xiv hq" />
                </span>
              </span>
            </div>
          </span>
        </p>
      </div>
    </div>
  </CommonActWrapper>
</template>

<style scoped lang="scss">
@import url(../css/ffxiv-axis-font-icons.css);

.xiv,
.ffxiv {
  font-family: "FFXIV";
}

:global(html[data-route="food"] body) {
  background-color: transparent;
  margin: 0;
  padding: 2px;
  font-size: 12px;
  line-height: 1.2;
}

:global(::-webkit-scrollbar) {
  display: none;
}

.container {
  font-family: "Consolas", "Cascadia Mono", "Microsoft YaHei", "Segoe UI", monospace;
  font-variant-numeric: tabular-nums;
  color: #e0e0e0;
  width: fit-content;
  background-color: rgba(0, 0, 0, 0.01);
  position: fixed;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 30;
  pointer-events: none;
}

.party-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  pointer-events: auto;
}

.party-member {
  margin: 0;
  padding: 1px 3px;
  display: flex;
  align-items: center;
  background-color: rgba(20, 20, 20, 0.8);
  border-radius: 2px;
  font-size: 11px;
  user-select: none;
  text-shadow: 1px 1px 1px #000;
  white-space: nowrap;
}

.job-name {
  font-weight: bold;
  width: 2.3em;
  flex-shrink: 0;
}

.food-status {
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 0;
}

.food-name-wrapper {
  transform-origin: right center;
  opacity: 0;
  visibility: hidden;
  transition:
    transform 0.2s ease,
    opacity 0.2s ease,
    width 0.2s ease;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
  position: relative;
  flex-shrink: 0;
  width: 0;
  min-height: 1.25em;
}

.container:hover .food-name-wrapper {
  width: 9em;
  opacity: 1;
  visibility: visible;
}

.food-params,
.food-name {
  position: absolute;
  right: 1em;
  max-width: calc(100% - 1em);
  text-align: right;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}

.food-params {
  opacity: 1;
  transform: translateY(0);
}

.food-name {
  opacity: 0;
  transform: translateY(100%);
}

.food-name-wrapper:hover .food-params {
  opacity: 0;
  transform: translateY(-100%);
}

.food-name-wrapper:hover .food-name {
  opacity: 1;
  transform: translateY(0);
}

.xiv.hq {
  width: 0.9em;
  height: 1em;
  line-height: 1em;
  font-size: 12px;
  transform: scale(0.76);
  transform-origin: center;
  text-align: center;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  text-shadow: 0 0 0.2em orange;
  flex-shrink: 0;
}

.invisible {
  opacity: 0;
}

.food-timer {
  flex-shrink: 0;
  min-width: 3.6em;
  text-align: right;

  &.danger {
    color: #ff6b6b;
  }
  &.normal {
    color: #6bff6b;
  }
  &.warning {
    color: #ffcc00;
  }
}

.medicine-list {
  display: flex;
  align-items: center;
  margin-left: 0.4em;
  flex-wrap: nowrap;
  gap: 3px;
}

.medicine-record {
  display: flex;
  align-items: center;
  gap: 1px;
  flex-shrink: 0;
}

.medicine-hq-wrapper {
  width: 0;
  opacity: 0;
  overflow: hidden;
  transition:
    width 0.2s ease,
    opacity 0.2s ease;
  display: flex;
  align-items: center;
  justify-content: center;

  .xiv.hq {
    font-size: 12px;
    transform: scale(0.76);
    transform-origin: center;
    text-shadow: 0 0 2px orange;
    width: 0.9em;
    flex-shrink: 0;
  }
}

.container:hover .medicine-hq-wrapper {
  width: 0.85em;
  opacity: 1;
}

.medicine-short {
  font-size: 11px;
  color: #fff;
  text-shadow: 1px 1px 0 #000;
}

.medicine-grade {
  font-size: 8px;
  color: #eee;
  text-shadow: 1px 1px 0px rgba(0, 0, 0, 0.7);
  margin-left: 0;
}

.no-food {
  color: #ff6b6b;
  font-style: italic;
  text-align: right;
  font-weight: bold;
}

.demo-text {
  position: fixed;
  top: 0;
  right: 0;
  z-index: 200;
  font-size: 14px;
  width: 8.5em;
  max-width: calc(100vw - 16px);
  overflow-wrap: break-word;
  text-shadow:
    1px 1px 1px #000,
    -1px -1px 1px #000,
    1px -1px 1px #000,
    -1px 1px 1px #000;
  opacity: 1;
  color: lightblue;
  background-color: rgba(20, 20, 20, 0.8);
}

@media (max-width: 8em), (max-height: 8em) {
  .demo-text {
    display: none;
  }
}
.act-not-ready {
  position: fixed;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  background-color: rgba(0, 0, 0, 0.7);
  border: 1px solid #444;
  h1 {
    color: #eee;
    font-size: 1.2rem;
    margin: 0;
  }
}
</style>
