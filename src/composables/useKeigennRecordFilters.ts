import type { ComputedRef } from "vue";
import type { ColumnarEncounterData } from "@/types/keigennRecord2";
import { computed, ref, watch } from "vue";
import {
  isAutoAttackName,
  ROW_FLAG_AA,
  ROW_FLAG_DOT,
  unpackRowFlags,
} from "@/modules/keigennColumnar";
import { useKeigennRecord2Store } from "@/store/keigennRecord2";

export interface KeigennFilterView {
  indices: Int32Array | null;
  count: number;
  actionIndices: number[];
  actorIndices: number[];
  hidden?: "dots" | "heals";
}

interface Filters {
  onlyDeath: boolean;
  allowHeals: boolean;
  showAA: boolean;
  showDoT: boolean;
  actionKey: "action" | "actionCN";
  action: string;
  target: string;
}

const emptyView: KeigennFilterView = {
  indices: null,
  count: 0,
  actionIndices: [],
  actorIndices: [],
};

function createSelector(d: ColumnarEncounterData, filters: Filters) {
  const { onlyDeath, allowHeals, showAA, showDoT, actionKey, action, target } = filters;
  const useCN = actionKey === "actionCN";
  const seenActions = new Set<number>();
  const seenActors = new Set<number>();
  const actionIndices: number[] = [];
  const actorIndices: number[] = [];
  let rows: Int32Array = new Int32Array(0);
  let scanned = 0;
  let count = 0;
  let hiddenDots = false;

  return (): KeigennFilterView => {
    // 实时追加可能扩容并替换列数组，每次从场次重新取引用。
    const source = onlyDeath ? d.deathIndices : allowHeals ? null : d.nonHealIndices;
    const length = onlyDeath ? d.deathCount : allowHeals ? d.count : d.nonHealCount;
    const hiddenHeals = !allowHeals && d.count > d.nonHealCount;
    const noColumns = !action && !target;

    // 默认视图直接复用入库时建好的索引。旧场次缺少 dotCount 时按行标记筛选。
    if (noColumns && !onlyDeath && showAA && (showDoT || d.dotCount === 0)) {
      const all = useCN ? d.allActionCNStrIdxs : d.allActionStrIdxs;
      const nonHeal = useCN ? d.nonHealActionCNStrIdxs : d.nonHealActionStrIdxs;
      return {
        indices: source,
        count: length,
        actionIndices: allowHeals ? all : nonHeal,
        actorIndices: allowHeals ? d.allActorIdxs : d.nonHealActorIdxs,
        hidden: hiddenHeals ? "heals" : undefined,
      };
    }

    const actions = useCN ? d.actionCNStrIdxs : d.actionStrIdxs;
    const useDeathIndex = onlyDeath && noColumns;
    for (let i = scanned; i < length; i++) {
      const row = source ? source[i]! : i;
      const flags = unpackRowFlags(d.metaPacked[row]!);
      if (!showDoT && (flags & ROW_FLAG_DOT) !== 0) {
        hiddenDots = true;
        continue;
      }
      // 旧场次可能把名称含“攻击”的普通技能标成平 A。
      if (
        !showAA &&
        (flags & ROW_FLAG_AA) !== 0 &&
        (isAutoAttackName(d.strings[d.actionStrIdxs[row]!]!) ||
          isAutoAttackName(d.strings[d.actionCNStrIdxs[row]!]!))
      ) {
        continue;
      }

      // 两列都从通过工具栏筛选的行取候选项，选中一项后仍可直接切换。
      const actionIdx = actions[row]!;
      const actorIdx = d.actorIdxs[row]!;
      if (!seenActions.has(actionIdx)) {
        seenActions.add(actionIdx);
        actionIndices.push(actionIdx);
      }
      if (!seenActors.has(actorIdx)) {
        seenActors.add(actorIdx);
        actorIndices.push(actorIdx);
      }
      if (useDeathIndex) continue;
      if (action && d.strings[actionIdx] !== action) continue;
      if (target && d.actors[actorIdx]?.id !== target) continue;
      if (count === rows.length) {
        const next = new Int32Array(Math.max(256, count * 2));
        next.set(rows);
        rows = next;
      }
      rows[count++] = row;
    }
    scanned = length;

    return {
      indices: useDeathIndex ? source : rows,
      count: useDeathIndex ? length : count,
      actionIndices,
      actorIndices,
      hidden: hiddenDots ? "dots" : hiddenHeals ? "heals" : undefined,
    };
  };
}

export function useKeigennRecordFilters(
  columnar: ComputedRef<ColumnarEncounterData | undefined>,
  version: ComputedRef<number>,
  actionKey: ComputedRef<"action" | "actionCN">,
) {
  const store = useKeigennRecord2Store();
  const options = store.userOptions;
  const onlyDeath = ref(false);
  const showHeals = ref(false);
  const actionFilter = ref("");
  const targetFilter = ref("");

  // 更换场次或筛选条件时重建，单纯的版本变化只扫描追加的行。
  const selector = computed(() => {
    const data = columnar.value;
    if (!data) return;
    return createSelector(data, {
      onlyDeath: onlyDeath.value,
      allowHeals: store.debugShowHeals || showHeals.value,
      showAA: options.parseAA,
      showDoT: options.parseDoT,
      actionKey: actionKey.value,
      action: actionFilter.value,
      target: targetFilter.value,
    });
  });
  const view = computed(() => {
    void version.value;
    return selector.value?.() ?? emptyView;
  });

  const hasAnyFilter = computed(() =>
    Boolean(
      onlyDeath.value ||
      !options.parseAA ||
      showHeals.value ||
      actionFilter.value ||
      targetFilter.value,
    ),
  );

  function clearColumns() {
    actionFilter.value = "";
    targetFilter.value = "";
  }

  watch(columnar, (data) => {
    if (!data?.count) clearColumns();
  });

  function clearTemporaryFilters() {
    onlyDeath.value = false;
    showHeals.value = false;
    clearColumns();
  }

  function clearAllFilters() {
    clearTemporaryFilters();
    options.parseAA = true;
  }

  const emptyAction = computed(() => {
    if (view.value.count) return;
    if (hasAnyFilter.value) {
      return { label: "keigennRecord.toolbar.clearFilters", run: clearAllFilters };
    }
    if (view.value.hidden === "dots") {
      return {
        label: "keigennRecord.settings.parseDoT",
        run: () => {
          options.parseDoT = true;
        },
      };
    }
    if (view.value.hidden === "heals") {
      return {
        label: "keigennRecord.toolbar.showHeals",
        run: () => {
          showHeals.value = true;
        },
      };
    }
  });

  return {
    view,
    onlyDeath,
    showHeals,
    actionFilter,
    targetFilter,
    hasAnyFilter,
    clearTemporaryFilters,
    clearAllFilters,
    emptyAction,
  };
}
