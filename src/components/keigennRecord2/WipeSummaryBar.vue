<script setup lang="ts">
import type { WipeHistoryPull, WipeSummaryResult } from "@/modules/wipeSummary";
import type { Encounter } from "@/types/keigennRecord2";
import { computed, shallowRef, watch } from "vue";
import { useLang } from "@/composables/useLang";
import { analyzeWipeSummary, WIPE_SUMMARY_THRESHOLDS } from "@/modules/wipeSummary";
import { useKeigennRecord2Store } from "@/store/keigennRecord2";
import { compareSame } from "@/utils/compareSaveAction";
import { decodeColumnarRow, resolveRowKeySkills } from "@/utils/keigennRecord2";
import { tts } from "@/utils/tts";
import Util from "@/utils/util";

const props = defineProps<{
  encounters: Encounter[];
  selectedIndex: number;
  version: number;
}>();

const { t } = useLang();
const userOptions = useKeigennRecord2Store().userOptions;
const dismissedWipeKeys = shallowRef(new Set<string>());

function resetDismissed() {
  if (dismissedWipeKeys.value.size > 0) {
    dismissedWipeKeys.value = new Set();
  }
}

function dismissCurrent() {
  const key = props.encounters[props.selectedIndex]?.key;
  if (!key) return;
  const next = new Set(dismissedWipeKeys.value);
  next.add(key);
  dismissedWipeKeys.value = next;
}

watch(
  () => userOptions.wipeSummary,
  (enabled) => {
    if (!enabled) resetDismissed();
  },
);

function computeEncounterSummary(encounter: Encounter): WipeSummaryResult | null {
  if (!encounter.columnar || encounter.wipeTime === undefined) return null;
  const history: WipeHistoryPull[] = [];
  for (const item of props.encounters) {
    if (!item.columnar || item.key === encounter.key || item.columnar === encounter.columnar)
      continue;
    history.push({
      key: item.key,
      zoneId: item.zoneId,
      data: item.columnar,
      skillHistory: item.skillHistory,
    });
  }
  return analyzeWipeSummary(
    {
      data: encounter.columnar,
      skillHistory: encounter.skillHistory,
      wipeTime: encounter.wipeTime,
      zoneId: encounter.zoneId,
      encounterKey: encounter.key,
      tailDeaths: encounter.tailDeaths,
      partyMemberIds:
        encounter.partyMemberIds && encounter.partyMemberIds.length > 0
          ? new Set(encounter.partyMemberIds)
          : undefined,
      history,
    },
    {
      resolveKeySkills: (col, rowIdx, skillHist) => {
        const row = decodeColumnarRow(col, rowIdx, userOptions.lang);
        return resolveRowKeySkills(row, skillHist, userOptions.lang);
      },
      actionGroupOf: compareSame,
    },
  );
}

function formatSummaryText(result: WipeSummaryResult): string {
  const sentences: string[] = [];

  if (result.collapse) {
    const c = result.collapse;
    const action = userOptions.actionCN ? c.actionCN || c.action : c.action || c.actionCN;
    sentences.push(
      t(
        c.doubleHitCount > 0
          ? "keigennRecord.wipeSummary.collapseDouble"
          : "keigennRecord.wipeSummary.collapse",
        {
          action,
          victims: c.firstWaveVictims,
          repeat: c.doubleHitCount,
          sec: c.spanSeconds,
          total: c.totalDowned,
        },
      ),
    );
  } else if (result.mainHit) {
    const hit = result.mainHit;
    const action = userOptions.actionCN ? hit.actionCN || hit.action : hit.action || hit.actionCN;
    if (hit.minPartyMitigations !== null && hit.baselineMedian !== null) {
      sentences.push(
        t("keigennRecord.wipeSummary.downedByHitMitBaseline", {
          sec: result.windowSeconds,
          downed: result.downedCount,
          victims: hit.victimCount,
          action,
          mit: hit.minPartyMitigations,
          baseline: hit.baselineMedian,
        }),
      );
    } else if (hit.minPartyMitigations !== null) {
      sentences.push(
        t("keigennRecord.wipeSummary.downedByHitMit", {
          sec: result.windowSeconds,
          downed: result.downedCount,
          victims: hit.victimCount,
          action,
          mit: hit.minPartyMitigations,
        }),
      );
    } else {
      sentences.push(
        t("keigennRecord.wipeSummary.downedByHit", {
          sec: result.windowSeconds,
          downed: result.downedCount,
          victims: hit.victimCount,
          action,
        }),
      );
    }
  } else {
    sentences.push(
      t("keigennRecord.wipeSummary.downed", {
        sec: result.windowSeconds,
        downed: result.downedCount,
      }),
    );
  }

  if (!result.collapse && result.terrainCount > 0) {
    sentences.push(t("keigennRecord.wipeSummary.terrain", { count: result.terrainCount }));
  }

  if (!result.collapse && result.readySkills.length > 0) {
    const sep = t("keigennRecord.wipeSummary.listSep");
    const seenAnon = new Set<string>();
    const items: string[] = [];
    for (const skill of result.readySkills) {
      if (userOptions.anonymous) {
        const key = `${skill.ownerJob}|${skill.name}`;
        if (seenAnon.has(key)) continue;
        seenAnon.add(key);
      }
      const localizedJob =
        Util.jobToFullName(Util.jobEnumToJob(skill.ownerJob), userOptions.lang).simple2 ||
        skill.ownerJobName;
      const job =
        !userOptions.anonymous && skill.duplicateJob && skill.ownerName
          ? `${localizedJob}(${skill.ownerName})`
          : localizedJob;
      items.push(t("keigennRecord.wipeSummary.readyItem", { job, skill: skill.name }));
      if (items.length >= WIPE_SUMMARY_THRESHOLDS.maxReadySkills) break;
    }
    if (items.length > 0) {
      sentences.push(t("keigennRecord.wipeSummary.ready", { list: items.join(sep) }));
    }
  }

  return sentences.join(userOptions.lang === "en" ? " " : "");
}

const selectedSummary = computed<WipeSummaryResult | null>(() => {
  if (!userOptions.wipeSummary) return null;
  // 依赖 version 以在实时尾部 25/37 行落表后自动重算
  void props.version;
  const encounter = props.encounters[props.selectedIndex];
  if (!encounter || dismissedWipeKeys.value.has(encounter.key)) return null;
  return computeEncounterSummary(encounter);
});

const summaryText = computed(() =>
  selectedSummary.value ? formatSummaryText(selectedSummary.value) : "",
);

const visible = computed(() => userOptions.wipeSummary && Boolean(summaryText.value));

function speakEncounter(encounter: Encounter) {
  if (!userOptions.wipeSummary || !userOptions.wipeSummaryTts) return;
  const isSelected = props.encounters[props.selectedIndex]?.key === encounter.key;
  const text =
    isSelected && !dismissedWipeKeys.value.has(encounter.key)
      ? summaryText.value
      : (() => {
          const result = computeEncounterSummary(encounter);
          return result ? formatSummaryText(result) : "";
        })();
  if (text) void tts(text).catch(() => {});
}

defineExpose({
  resetDismissed,
  speakEncounter,
});
</script>

<template>
  <div v-if="visible" class="wipe-summary-bar">
    <span class="wipe-summary-text">{{ summaryText }}</span>
    <button
      type="button"
      class="wipe-summary-close"
      :aria-label="$t('keigennRecord.wipeSummary.close')"
      @click="dismissCurrent"
    >
      ×
    </button>
  </div>
</template>

<style lang="scss" scoped>
.wipe-summary-bar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  background: rgba(34, 24, 28, 0.92);
  border-top: 1px solid rgba(255, 120, 120, 0.35);
  color: rgb(235, 224, 226);
  font-family:
    "Microsoft YaHei UI",
    "Microsoft YaHei",
    "PingFang SC",
    system-ui,
    -apple-system,
    sans-serif;
  font-size: 12px;
  line-height: 1.4;

  .wipe-summary-text {
    flex: 1;
    min-width: 0;
  }

  .wipe-summary-close {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border: none;
    border-radius: 2px;
    background: transparent;
    color: rgba(235, 224, 226, 0.72);
    font-size: 14px;
    line-height: 1;
    padding: 0;
    cursor: pointer;
    transition:
      background-color 0.12s ease,
      color 0.12s ease;

    &:hover {
      color: #fff;
      background: rgba(255, 255, 255, 0.1);
    }
  }
}
</style>
