<script setup lang="ts">
import type {
  EngineEntityInfo,
  EnginePersistentState,
  EnginePlayerSP,
  TrackedSkillMeta,
  WipeSignalEvent,
} from "@/modules/keigennLogEngine";
import type { FileSystemDirectoryHandleCompat, LocalLogFileEntry } from "@/modules/keigennLogFiles";
import type { ColumnarEncounterData, CombatDataEvent, Encounter } from "@/types/keigennRecord2";
import type {
  KeigennWorkerImportRequest,
  KeigennWorkerImportResponse,
} from "@/workers/keigennLogImport.worker";
import { Setting, UploadFilled, ZoomIn, ZoomOut } from "@element-plus/icons-vue";
import { useDark, useToggle } from "@vueuse/core";
import { ElButton, ElIcon, ElLoading, ElMessage, ElOption, ElSelect } from "element-plus";
import {
  computed,
  markRaw,
  nextTick,
  onBeforeUnmount,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  toRaw,
  triggerRef,
  watch,
  watchEffect,
} from "vue";
import { useRoute } from "vue-router";
import SettingsModal from "@/components/keigennRecord2/SettingsModal.vue";
import KeigennRecord2Table from "@/components/keigennRecord2/Table.vue";
import WipeSummaryBar from "@/components/keigennRecord2/WipeSummaryBar.vue";
import { useDev } from "@/composables/useDev";
import { useIndexedDB } from "@/composables/useIndexedDB";
import { useKeigennRecordFilters } from "@/composables/useKeigennRecordFilters";
import { useLang } from "@/composables/useLang";
import { trimColumnarData } from "@/modules/keigennColumnar";
import { KeigennLogEngine, resolveLocalizedZoneName } from "@/modules/keigennLogEngine";
import {
  collectDirectoryHandleEntries,
  collectInputFolderEntries,
  formatLogFileSize,
  isSupportedLogFileName,
  loadLogProbeCache,
  saveLogProbeCache,
  scanLocalLogEntries,
} from "@/modules/keigennLogFiles";
import { keigennSkills } from "@/resources/keigennSkillResource";
import { useKeigennRecord2Store } from "@/store/keigennRecord2";
import { addOverlayListener } from "../../cactbot/resources/overlay_plugin_api";

const dev = useDev();
const { t, setLang } = useLang();
const route = useRoute();

const store = useKeigennRecord2Store();
const userOptions = store.userOptions;
store.syncUrlOptions();
// 某些情况下OverlayPluginApi并不会立即被挂在到window上。用户上报，未复现。
store.checkIsBrowser();

watch(
  () => userOptions.lang,
  (val) => {
    setLang(val);
  },
  { immediate: true },
);

watch(
  () => route.fullPath,
  () => {
    store.syncUrlOptions();
  },
);

watch(
  () => store.userOptions,
  () => {
    store.saveUserOptions();
  },
  { deep: true },
);
const isPush = computed(() => userOptions.order === "push");

const minimize = ref(userOptions.minimize);
const settingsOpen = ref(false);

const browserFileInputRef = ref<HTMLInputElement | null>(null);
const browserFolderInputRef = ref<HTMLInputElement | null>(null);
const browserCombatSelectRef = ref<InstanceType<typeof ElSelect> | null>(null);
const actCombatSelectRef = ref<InstanceType<typeof ElSelect> | null>(null);
const isDragOverPage = ref(false);
let pageDragCounter = 0;

const SIDEBAR_WIDTH_STORAGE_KEY = "keigenn-record-2-sidebar-width";
const BROWSER_SELECTION_STORAGE_KEY = "keigenn-record-2-browser-selection";
const DEFAULT_SIDEBAR_WIDTH = 272;
const MIN_SIDEBAR_WIDTH = 160;
const MAX_SIDEBAR_WIDTH = 560;

interface SavedBrowserSelection {
  dirName: string;
  fileKey: string;
  encounterKey: string;
}

function loadSavedBrowserSelection(): SavedBrowserSelection | null {
  try {
    const raw = localStorage.getItem(BROWSER_SELECTION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedBrowserSelection>;
    if (
      parsed &&
      typeof parsed.dirName === "string" &&
      typeof parsed.fileKey === "string" &&
      parsed.fileKey.length > 0 &&
      typeof parsed.encounterKey === "string"
    ) {
      return {
        dirName: parsed.dirName,
        fileKey: parsed.fileKey,
        encounterKey: parsed.encounterKey,
      };
    }
  } catch {
    // 忽略本地存储读取异常
  }
  return null;
}

function saveBrowserSelection(encounterKey = data.value[select.value]?.key ?? "") {
  if (!store.isBrowser || !folderName.value || !activeLogKey.value) return;
  if (!encounterKey || encounterKey === "init") return;
  try {
    const payload: SavedBrowserSelection = {
      dirName: folderName.value,
      fileKey: activeLogKey.value,
      encounterKey,
    };
    localStorage.setItem(BROWSER_SELECTION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // 忽略本地存储写入异常
  }
}

function loadSavedSidebarWidth(): number {
  try {
    const raw = localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    if (!raw) return DEFAULT_SIDEBAR_WIDTH;
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, Math.round(parsed)));
    }
  } catch {
    // 忽略本地存储读取异常
  }
  return DEFAULT_SIDEBAR_WIDTH;
}

const currentDirHandle = shallowRef<FileSystemDirectoryHandle | null>(null);
const pendingSavedDirHandle = shallowRef<FileSystemDirectoryHandle | null>(null);
const folderName = ref("");
const localLogFiles = shallowRef<LocalLogFileEntry[]>([]);
const activeLogKey = ref("");
const loadedLogSignature = ref("");
const isRestoringDirectory = ref(store.isBrowser);
const isScanningFolder = ref(false);
const isLoadingLogFile = ref(false);
const fileListOpen = ref(true);
const sidebarWidth = ref(loadSavedSidebarWidth());
const isResizingSidebar = ref(false);
const hasLocalFolder = computed(() => Boolean(currentDirHandle.value || folderName.value));

function clampSidebarWidth(width: number): number {
  const maxByViewport = Math.max(MIN_SIDEBAR_WIDTH, window.innerWidth - 260);
  const effectiveMax = Math.min(MAX_SIDEBAR_WIDTH, maxByViewport);
  return Math.min(effectiveMax, Math.max(MIN_SIDEBAR_WIDTH, Math.round(width)));
}

function handleSidebarResizeStart(e: PointerEvent) {
  if (e.button !== 0) return;
  const target = e.currentTarget as HTMLElement | null;
  if (!target) return;
  e.preventDefault();
  target.setPointerCapture(e.pointerId);
  isResizingSidebar.value = true;
}

function handleSidebarResizeMove(e: PointerEvent) {
  if (!isResizingSidebar.value) return;
  sidebarWidth.value = clampSidebarWidth(e.clientX);
}

function handleSidebarResizeEnd(e: PointerEvent) {
  if (!isResizingSidebar.value) return;
  isResizingSidebar.value = false;
  const target = e.currentTarget as HTMLElement | null;
  if (target?.hasPointerCapture(e.pointerId)) {
    target.releasePointerCapture(e.pointerId);
  }
  try {
    localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth.value));
  } catch {
    // 忽略本地存储写入异常
  }
}

let folderScanSeq = 0;
let activeLogLoadSeq = 0;
const PARSED_LOG_CACHE_LIMIT = 5;
const parsedLogCache = new Map<
  string,
  { encounters: Encounter[]; persistentState: EnginePersistentState }
>();
const logProbeCache = loadLogProbeCache();
let actStorageInitialized = false;

const actionKey = computed<"action" | "actionCN">(() =>
  userOptions.actionCN ? "actionCN" : "action",
);

const loading = ref(false);
let loadingCount = 0;
let fullscreenLoadingCount = 0;
let fullscreenLoadingInstance: ReturnType<typeof ElLoading.service> | null = null;

function beginLoading() {
  loadingCount++;
  loading.value = true;
}

function endLoading() {
  loadingCount = Math.max(0, loadingCount - 1);
  loading.value = loadingCount > 0;
}

function beginFullscreenLoading() {
  fullscreenLoadingCount++;
  if (!fullscreenLoadingInstance) {
    fullscreenLoadingInstance = ElLoading.service({
      fullscreen: true,
      text: t("testLog.loading"),
      lock: true,
      background: "rgba(0, 0, 0, 0.7)",
    });
  }
}

function endFullscreenLoading() {
  fullscreenLoadingCount = Math.max(0, fullscreenLoadingCount - 1);
  if (fullscreenLoadingCount === 0 && fullscreenLoadingInstance) {
    fullscreenLoadingInstance.close();
    fullscreenLoadingInstance = null;
  }
}

const SCALE_CSS_VAR = "--keigenn-record2-scale";

const safeScale = computed(() => {
  const scaleValue = Number(userOptions.scale ?? 1);
  if (!Number.isFinite(scaleValue) || scaleValue <= 0) return 1;
  return scaleValue;
});

watchEffect(() => {
  document.documentElement.style.setProperty(SCALE_CSS_VAR, safeScale.value.toString());
});

onUnmounted(() => {
  document.documentElement.style.removeProperty(SCALE_CSS_VAR);
  combatSelectPopperObserver?.disconnect();
  clearScheduledStopCombatPersistence();
  if (liveFlushRafId !== null) {
    cancelAnimationFrame(liveFlushRafId);
    liveFlushRafId = null;
  }
  importWorker?.terminate();
  importWorker = null;
  fullscreenLoadingInstance?.close();
  fullscreenLoadingInstance = null;
  fullscreenLoadingCount = 0;
  browserLoadingActive = false;
});

let combatSelectPopperObserver: MutationObserver | null = null;
let applyingCombatSelectScale = false;

function applyCombatSelectScale(popper: HTMLElement) {
  if (applyingCombatSelectScale) return;
  applyingCombatSelectScale = true;
  const scaleValue = safeScale.value;
  popper.style.transformOrigin = "top left";
  const baseTransform = popper.style.transform || "";
  const withoutScale = baseTransform.replace(/scale\([^)]+\)/g, "").trim();
  const nextTransform = `${withoutScale} scale(${scaleValue})`.trim();
  popper.style.transform = nextTransform;
  requestAnimationFrame(() => {
    applyingCombatSelectScale = false;
  });
}

function handleCombatSelectVisible(visible: boolean) {
  if (!visible) {
    combatSelectPopperObserver?.disconnect();
    combatSelectPopperObserver = null;
    return;
  }
  nextTick(() => {
    const popper = document.querySelector(".combat-select-popup");
    if (!popper) return;
    const popperEl = popper as HTMLElement;
    applyCombatSelectScale(popperEl);
    combatSelectPopperObserver?.disconnect();
    combatSelectPopperObserver = new MutationObserver(() => applyCombatSelectScale(popperEl));
    combatSelectPopperObserver.observe(popperEl, {
      attributes: true,
      attributeFilter: ["style"],
    });
  });
}

// localStorage keys
const STORAGE_KEYS = {
  POV_ID: "keigenn-record-2-pov-id",
  PARTY_LIST: "keigenn-record-2-party-list",
  ENTITIES_MAP: "keigenn-record-2-job-map",
  PARTY_EVENT: "keigenn-record-2-party-event-party",
  RSV_DATA: "souma-keigenn-record-2-rsv-data",
  ZONE_ID: "souma-keigenn-record-2-zone-id",
  VERSION: "keigenn-record-2-data-version",
  METADATA_LIST: "keigenn-record-2-metadata-list",
} as const;

const DATA_VERSION = "v20260420";
const STORAGE_KEY = "keigenn-record-2";
const STOP_COMBAT_SAVE_DELAY = 500;

let isNewVersion = false;
const tableRef = ref<InstanceType<typeof KeigennRecord2Table> | null>(null);
const wipeSummaryBarRef = ref<InstanceType<typeof WipeSummaryBar> | null>(null);
const activeEncounterVersion = ref(0);
let liveFlushRafId: number | null = null;
let pendingLiveScroll = false;
let stopCombatPersistenceTimer: number | null = null;
const pendingStopCombatEncounters = new Map<string, Encounter>();
const loadingDetailPromises = new Map<string, Promise<void>>();
let importWorker: Worker | null = null;
let importRequestSeq = 0;

const trackedSkillsMeta: TrackedSkillMeta[] = keigennSkills.map((s) => ({
  id: s.id,
  minLevel: s.minLevel,
}));

function createEmptyEncounter(key = "init", timestamp = -1): Encounter {
  return markRaw({
    zoneId: undefined,
    duration: "00:00",
    key,
    timestamp,
    formatVersion: 2,
    rowCount: 0,
  });
}

const select = ref(0);
const data = shallowRef<Encounter[]>([createEmptyEncounter()]);
// data 元素使用 markRaw 且会原地回填 columnar/skillHistory，直接派生字段避免 computed 因引用未变而跳过更新
const selectedColumnar = computed(() => data.value[select.value]?.columnar);
const selectedSkillHistory = computed(() => data.value[select.value]?.skillHistory);
const activeEncounterIndex = computed(() =>
  isPush.value ? Math.max(0, data.value.length - 1) : 0,
);
const selectedEncounterVersion = computed(() =>
  select.value === activeEncounterIndex.value ? activeEncounterVersion.value : 0,
);
const {
  view,
  onlyDeath,
  showHeals,
  actionFilter,
  targetFilter,
  hasAnyFilter,
  clearTemporaryFilters,
  clearAllFilters,
  emptyAction,
} = useKeigennRecordFilters(selectedColumnar, selectedEncounterVersion, actionKey);

const db = useIndexedDB<Encounter>(STORAGE_KEY, { hasMetadataStore: true });
const dirHandleDb = useIndexedDB<{ key: string; handle: FileSystemDirectoryHandle }>(
  "keigenn-record-2-dir-handle",
);
const SAVED_DIR_HANDLE_KEY = "current-log-dir";

function scheduleLiveTableFlush(shouldScroll = true) {
  if (shouldScroll) pendingLiveScroll = true;
  if (liveFlushRafId !== null) return;
  liveFlushRafId = requestAnimationFrame(() => {
    liveFlushRafId = null;
    const doScroll = pendingLiveScroll;
    pendingLiveScroll = false;
    activeEncounterVersion.value++;
    if (doScroll && isPush.value && select.value === activeEncounterIndex.value) {
      nextTick(() => tableRef.value?.scrollToBottom());
    }
  });
}

function syncActiveEncounterHeader(
  src: ReturnType<KeigennLogEngine["getActiveEncounter"]>,
  target: Encounter,
  includeWipe = false,
) {
  target.key = src.key;
  target.zoneId = src.zoneId;
  target.duration = src.duration;
  target.timestamp = src.timestamp;
  target.formatVersion = 2;
  target.rowCount = src.builder.data.count;
  target.columnar = src.builder.data;
  target.skillHistory = src.skillHistory;
  if (includeWipe) {
    target.wipeTime = src.wipeTime;
    target.tailDeaths = src.tailDeaths.length > 0 ? src.tailDeaths : undefined;
    target.partyMemberIds = src.partyMemberIds;
  }
}

function findActiveEncounterEntry(enc: {
  key: string;
  builder: { data: ColumnarEncounterData };
}): Encounter | undefined {
  const list = data.value;
  const len = list.length;
  if (len === 0) return undefined;
  const first = list[0]!;
  if (first.key === enc.key || first.columnar === enc.builder.data) return first;
  const last = list[len - 1]!;
  if (last.key === enc.key || last.columnar === enc.builder.data) return last;
  for (let i = 1; i < len - 1; i++) {
    const item = list[i]!;
    if (item.key === enc.key || item.columnar === enc.builder.data) return item;
  }
  return first.key === "init" ? first : last.key === "init" ? last : undefined;
}

function ensureActiveEncounterEntry(enc: ReturnType<KeigennLogEngine["getActiveEncounter"]>): {
  entry: Encounter;
  created: boolean;
} {
  const existing = findActiveEncounterEntry(enc);
  if (existing) {
    return { entry: existing, created: false };
  }
  const entry: Encounter = markRaw({
    key: enc.key,
    zoneId: enc.zoneId,
    duration: enc.duration,
    timestamp: enc.timestamp,
    formatVersion: 2,
    rowCount: enc.builder.data.count,
    columnar: enc.builder.data,
    skillHistory: enc.skillHistory,
  });
  if (isPush.value) {
    data.value.push(entry);
  } else {
    data.value.unshift(entry);
  }
  for (let i = data.value.length - 1; i >= 0; i--) {
    if (data.value[i]!.key === "init") {
      data.value.splice(i, 1);
    }
  }
  select.value = data.value.indexOf(entry);
  return { entry, created: true };
}

let activeEncounterKey: string | null = null;
let pendingWipeSpeakKey: string | null = null;

function handleWipeSummary(ev: WipeSignalEvent) {
  if (activeEncounterKey === ev.encounter.key) {
    // 战斗尚未结束，等 260 脱战后与摘要栏一起一次性落盘展示
    pendingWipeSpeakKey = ev.encounter.key;
    return;
  }
  const target = findActiveEncounterEntry(ev.encounter);
  if (!target) return;
  syncActiveEncounterHeader(ev.encounter, target, true);
  activeEncounterVersion.value++;
  triggerRef(data);
  scheduleStopCombatPersistence(target);
  wipeSummaryBarRef.value?.speakEncounter(target);
}

const engine = new KeigennLogEngine(trackedSkillsMeta, {
  onEncounterCreated(enc) {
    activeEncounterKey = enc.key;
    pendingWipeSpeakKey = null;
    const { entry } = ensureActiveEncounterEntry(enc);
    syncActiveEncounterHeader(enc, entry);
    const idx = data.value.indexOf(entry);
    if (idx !== -1) select.value = idx;
    activeEncounterVersion.value++;
    triggerRef(data);
  },
  onRowAppended(enc) {
    activeEncounterKey = enc.key;
    const { entry: target, created } = ensureActiveEncounterEntry(enc);
    const metadataChanged =
      created || target.key !== enc.key || target.zoneId !== enc.zoneId || !target.columnar;
    syncActiveEncounterHeader(enc, target);
    if (metadataChanged) triggerRef(data);
    scheduleLiveTableFlush();
  },
  onRowUpdated() {
    scheduleLiveTableFlush(false);
  },
  onEncounterFinished(enc) {
    const shouldSpeakWipe = pendingWipeSpeakKey === enc.key;
    if (activeEncounterKey === enc.key) activeEncounterKey = null;
    if (shouldSpeakWipe) pendingWipeSpeakKey = null;
    if (enc.builder.data.count === 0) {
      const emptyTarget = findActiveEncounterEntry(enc);
      if (emptyTarget && emptyTarget.key !== "init") {
        const removedIdx = data.value.indexOf(emptyTarget);
        if (removedIdx !== -1) {
          data.value.splice(removedIdx, 1);
          if (data.value.length === 0) {
            data.value = [createEmptyEncounter()];
            select.value = 0;
          } else if (select.value === removedIdx) {
            select.value = isPush.value ? data.value.length - 1 : 0;
          } else if (select.value > removedIdx) {
            select.value--;
          }
        }
      }
      if (liveFlushRafId !== null) {
        cancelAnimationFrame(liveFlushRafId);
        liveFlushRafId = null;
        pendingLiveScroll = false;
      }
      activeEncounterVersion.value++;
      triggerRef(data);
      return;
    }

    const target = ensureActiveEncounterEntry(enc).entry;
    syncActiveEncounterHeader(enc, target, true);
    if (liveFlushRafId !== null) {
      cancelAnimationFrame(liveFlushRafId);
      liveFlushRafId = null;
      pendingLiveScroll = false;
    }
    activeEncounterVersion.value++;
    triggerRef(data);
    scheduleStopCombatPersistence(target);
    if (shouldSpeakWipe) wipeSummaryBarRef.value?.speakEncounter(target);
  },
  onWipe(ev) {
    handleWipeSummary(ev);
  },
});

function loadStoredJson<T>(key: string, fallback: T): T {
  const raw = localStorage.getItem(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    console.warn(`Failed to parse persisted data for ${key}:`, error);
    localStorage.removeItem(key);
    return fallback;
  }
}

function loadPersistentData() {
  try {
    localStorage.removeItem(STORAGE_KEYS.METADATA_LIST);

    const savedVersion = localStorage.getItem(STORAGE_KEYS.VERSION);
    if (savedVersion !== DATA_VERSION) {
      Object.values(STORAGE_KEYS).forEach((key) => {
        if (key !== STORAGE_KEYS.VERSION) localStorage.removeItem(key);
      });
      localStorage.setItem(STORAGE_KEYS.VERSION, DATA_VERSION);
      isNewVersion = true;
      return;
    }

    const povId = localStorage.getItem(STORAGE_KEYS.POV_ID) || "";
    const partyLogList = loadStoredJson(STORAGE_KEYS.PARTY_LIST, [] as string[]);
    const entitiesMap = loadStoredJson(
      STORAGE_KEYS.ENTITIES_MAP,
      {} as Record<string, EngineEntityInfo>,
    );
    const now = Date.now();
    for (const id in entitiesMap) {
      if (now - entitiesMap[id]!.timestamp > 1000 * 60 * 60 * 24) {
        Reflect.deleteProperty(entitiesMap, id);
      }
    }
    const partyEventParty = loadStoredJson(STORAGE_KEYS.PARTY_EVENT, [] as EnginePlayerSP[]);
    const rsvData = loadStoredJson(STORAGE_KEYS.RSV_DATA, {} as Record<number, string>);
    const rawZoneId = Number(localStorage.getItem(STORAGE_KEYS.ZONE_ID));
    const zoneId = Number.isFinite(rawZoneId) && rawZoneId > 0 ? rawZoneId : undefined;

    engine.importPersistentState({
      povId,
      partyLogList,
      entitiesMap,
      partyEventParty,
      rsvData,
      zoneId,
    });
  } catch (e) {
    console.error("Failed to load persistent data:", e);
  }
}

function savePersistentData(stateOverride?: EnginePersistentState) {
  if (loading.value) return;
  try {
    const state = stateOverride ?? engine.exportPersistentState();
    localStorage.setItem(STORAGE_KEYS.POV_ID, state.povId);
    localStorage.setItem(STORAGE_KEYS.PARTY_LIST, JSON.stringify(state.partyLogList));
    localStorage.setItem(STORAGE_KEYS.ENTITIES_MAP, JSON.stringify(state.entitiesMap));
    localStorage.setItem(STORAGE_KEYS.PARTY_EVENT, JSON.stringify(state.partyEventParty));
    localStorage.setItem(STORAGE_KEYS.RSV_DATA, JSON.stringify(state.rsvData));
    if (state.zoneId) {
      localStorage.setItem(STORAGE_KEYS.ZONE_ID, String(state.zoneId));
    } else {
      localStorage.removeItem(STORAGE_KEYS.ZONE_ID);
    }
  } catch (e) {
    console.error("Failed to save persistent data:", e);
  }
}

function isStorableEncounter(encounter: Encounter) {
  const rowCount = encounter.columnar?.count ?? encounter.rowCount ?? 0;
  return encounter.key !== "init" && encounter.timestamp > 0 && rowCount > 0;
}

function toStoredEncounter(encounter: Encounter): Encounter {
  const raw = toRaw(encounter);
  const columnar = raw.columnar ? trimColumnarData(raw.columnar) : undefined;
  return {
    key: raw.key,
    zoneId: raw.zoneId,
    duration: raw.duration,
    timestamp: raw.timestamp,
    formatVersion: 2,
    rowCount: columnar?.count ?? raw.rowCount ?? 0,
    columnar,
    skillHistory: raw.skillHistory,
    ...(raw.wipeTime !== undefined
      ? {
          wipeTime: raw.wipeTime,
          ...(raw.tailDeaths && raw.tailDeaths.length > 0
            ? { tailDeaths: raw.tailDeaths.slice() }
            : {}),
          ...(raw.partyMemberIds && raw.partyMemberIds.length > 0
            ? { partyMemberIds: raw.partyMemberIds.slice() }
            : {}),
        }
      : {}),
  };
}

function getStorableEncounters(encounters: Encounter[]): Encounter[] {
  return encounters.filter(isStorableEncounter).map(toStoredEncounter);
}

async function saveAllEncounters() {
  if (loading.value) return;
  const toSaveList: Encounter[] = [];
  for (const encounter of data.value) {
    if (!isStorableEncounter(encounter)) continue;
    if (!encounter.columnar) {
      const detail = await db.get(encounter.key);
      if (detail?.formatVersion === 2 && detail.columnar) {
        toSaveList.push(detail);
      }
    } else {
      toSaveList.push(toStoredEncounter(encounter));
    }
  }
  await db.replaceAll(toSaveList);
}

function scheduleStopCombatPersistence(encounter: Encounter) {
  if (loading.value) return;
  pendingStopCombatEncounters.set(encounter.key, encounter);
  if (stopCombatPersistenceTimer !== null) {
    window.clearTimeout(stopCombatPersistenceTimer);
  }
  stopCombatPersistenceTimer = window.setTimeout(() => {
    stopCombatPersistenceTimer = null;
    if (loading.value) {
      scheduleStopCombatPersistence(encounter);
      return;
    }
    const toSave = getStorableEncounters(Array.from(pendingStopCombatEncounters.values()));
    pendingStopCombatEncounters.clear();
    if (toSave.length === 0) return;
    savePersistentData();
    const savePromise = toSave.length === 1 ? db.set(toSave[0]!) : db.bulkSet(toSave);
    void savePromise.catch((error) => {
      console.error("Failed to save combat data:", error);
    });
  }, STOP_COMBAT_SAVE_DELAY);
}

function clearScheduledStopCombatPersistence() {
  if (stopCombatPersistenceTimer !== null) {
    window.clearTimeout(stopCombatPersistenceTimer);
    stopCombatPersistenceTimer = null;
  }
  pendingStopCombatEncounters.clear();
}

async function loadEncounterDetail(index: number) {
  if (store.isBrowser) return;
  const encounter = data.value[index];
  if (!encounter || encounter.key === "init") return;
  if (encounter.columnar && encounter.columnar.count > 0) return;

  const existingPromise = loadingDetailPromises.get(encounter.key);
  if (existingPromise) {
    await existingPromise;
    return;
  }

  const task = (async () => {
    beginLoading();
    try {
      const detail = await db.get(encounter.key);
      if (detail?.formatVersion === 2 && detail.columnar) {
        encounter.columnar = detail.columnar;
        encounter.skillHistory = detail.skillHistory;
        encounter.rowCount = detail.columnar.count;
        encounter.wipeTime = detail.wipeTime;
        encounter.tailDeaths = detail.tailDeaths;
        encounter.partyMemberIds = detail.partyMemberIds;
        triggerRef(data);
      }
    } catch (e) {
      console.error("Failed to load encounter details for key " + encounter.key, e);
    } finally {
      loadingDetailPromises.delete(encounter.key);
      endLoading();
    }
  })();

  loadingDetailPromises.set(encounter.key, task);
  await task;
}

watch(select, async (newVal) => {
  await loadEncounterDetail(newVal);
  if (store.isBrowser && activeLogKey.value) {
    saveBrowserSelection(data.value[newVal]?.key ?? "");
  }
});

watch(
  () => userOptions.order,
  () => {
    const currentKey = data.value[select.value]?.key;
    if (data.value.length > 1) {
      data.value.reverse();
      if (currentKey) {
        const nextIndex = data.value.findIndex((e) => e.key === currentKey);
        if (nextIndex !== -1) select.value = nextIndex;
      }
    }
    triggerRef(data);
  },
);

async function loadStorage() {
  select.value = 0;
  try {
    if (isNewVersion) {
      await db.replaceAll([]);
      data.value = [createEmptyEncounter()];
    } else {
      const loadData = await db.getAllMetadata();

      if (loadData && loadData.length) {
        const now = Date.now();
        const expiryThreshold = now - 1000 * 60 * 60 * 24 * 3;
        const expiredKeys: string[] = [];

        const filtered = loadData.filter((v) => {
          if (v.formatVersion !== 2 || !isStorableEncounter(v)) {
            expiredKeys.push(v.key);
            return false;
          }
          if (canImportLog.value || v.timestamp > expiryThreshold) return true;
          expiredKeys.push(v.key);
          return false;
        });

        if (expiredKeys.length > 0) {
          void Promise.all(expiredKeys.map((key) => db.remove(key)));
        }

        let result = filtered.sort((a, b) => a.timestamp - b.timestamp);
        if (!isPush.value) {
          result = result.reverse();
        }

        data.value = result.map((v) => markRaw(v));

        if (data.value.length > 0) {
          const defaultIdx = isPush.value ? data.value.length - 1 : 0;
          select.value = defaultIdx;
          await loadEncounterDetail(defaultIdx);
        }
      }
    }

    if (data.value.length === 0) {
      data.value = [createEmptyEncounter()];
    }
    triggerRef(data);
  } catch (e) {
    console.error(e);
    data.value = [createEmptyEncounter()];
    throw e;
  }
}

function handleGlobalKeydown(e: KeyboardEvent) {
  if (e.key === "Escape" && settingsOpen.value) {
    settingsOpen.value = false;
  }
}

function handleWindowDismiss() {
  browserCombatSelectRef.value?.blur();
  actCombatSelectRef.value?.blur();
}

function initActStorage() {
  if (actStorageInitialized) return;
  actStorageInitialized = true;
  loadPersistentData();
  void loadStorage();
}

async function restoreSavedDirectory() {
  try {
    const saved = await dirHandleDb.get(SAVED_DIR_HANDLE_KEY);
    const handle = saved?.handle;
    if (!handle) return;
    const compat = handle as unknown as FileSystemDirectoryHandleCompat;
    if (typeof compat.queryPermission === "function") {
      const permission = await compat.queryPermission({ mode: "read" });
      if (permission === "granted") {
        await openDirectoryHandle(handle, false);
        return;
      }
    }
    pendingSavedDirHandle.value = handle;
  } catch (e) {
    console.warn("Failed to restore saved log directory:", e);
  } finally {
    isRestoringDirectory.value = false;
  }
}

watch(
  () => store.isBrowser,
  (isBrowser) => {
    if (!isBrowser && !actStorageInitialized) {
      initActStorage();
    }
  },
);

onMounted(async () => {
  window.addEventListener("keydown", handleGlobalKeydown);
  window.addEventListener("blur", handleWindowDismiss);
  document.documentElement.addEventListener("mouseleave", handleWindowDismiss);

  const isDark = useDark({ storageKey: "keigenn-record-2-theme" });
  const toggleDark = useToggle(isDark);
  if (isDark.value === false) {
    toggleDark();
  }

  if (store.isBrowser) {
    void restoreSavedDirectory();
  } else {
    initActStorage();
  }

  addOverlayListener("LogLine", (e) => {
    engine.processLine(e.rawLine);
  });
  addOverlayListener("PartyChanged", (e) => {
    engine.setPartyFromOverlay(e.party);
  });
  addOverlayListener("ChangePrimaryPlayer", (e) => {
    engine.setPrimaryPlayerFromOverlay(e.charID);
  });
  addOverlayListener("CombatData", ((e: CombatDataEvent) => {
    if (e.isActive !== "true") return;
    const active = engine.syncCombatDataFromOverlay(e.Encounter?.duration || "00:00");
    if (!active) return;
    const { entry: target } = ensureActiveEncounterEntry(active);
    syncActiveEncounterHeader(active, target);
    const idx = data.value.indexOf(target);
    if (idx !== -1) select.value = idx;
    triggerRef(data);
  }) as any);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleGlobalKeydown);
  window.removeEventListener("blur", handleWindowDismiss);
  document.documentElement.removeEventListener("mouseleave", handleWindowDismiss);
});

function clickMinimize() {
  minimize.value = !minimize.value;
}

function test() {
  const active = engine.appendTestRow();
  const { entry: target } = ensureActiveEncounterEntry(active);
  syncActiveEncounterHeader(active, target);
  const idx = data.value.indexOf(target);
  if (idx !== -1) select.value = idx;
  triggerRef(data);
  activeEncounterVersion.value++;
}

function formatTimestamp(ms: number): string {
  const date = new Date(ms);

  const h = date.getHours().toString().padStart(2, "0");
  const mm = date.getMinutes().toString().padStart(2, "0");
  const ss = date.getSeconds().toString().padStart(2, "0");

  return `${h}:${mm}:${ss}`;
}

function getEncounterLabel(encounter: Encounter): string {
  if (encounter.key === "init" || encounter.timestamp <= 0) return "";
  const timeText = `[${encounter.duration}] ${formatTimestamp(encounter.timestamp)}`;
  const zoneName = resolveLocalizedZoneName(encounter.zoneId, userOptions.lang);
  return zoneName ? `${zoneName} - ${timeText}` : timeText;
}

const hasAnyEncounterData = computed(() =>
  data.value.some((e) => e.key !== "init" || (e.columnar?.count ?? e.rowCount ?? 0) > 0),
);
const browserSelectModel = computed<number | undefined>({
  get: () => (hasAnyEncounterData.value ? select.value : undefined),
  set: (val) => {
    if (typeof val === "number") select.value = val;
  },
});
const canImportLog = computed(() => store.isBrowser || dev.value);

async function clearAllEncounters() {
  activeEncounterKey = null;
  pendingWipeSpeakKey = null;
  wipeSummaryBarRef.value?.resetDismissed();
  clearTemporaryFilters();
  clearScheduledStopCombatPersistence();
  engine.resetAll();
  select.value = 0;
  data.value = [createEmptyEncounter()];
  activeEncounterVersion.value++;
  try {
    await db.clear();
  } catch (e) {
    console.error("Failed to clear IndexedDB:", e);
  }
  Object.values(STORAGE_KEYS).forEach((key) => {
    if (key !== STORAGE_KEYS.VERSION) localStorage.removeItem(key);
  });
  triggerRef(data);
  ElMessage.success({ message: t("keigennRecord.settings.clearedRecords"), duration: 1200 });
}

function runImportInWorker(fileList: File[]): Promise<{
  encounters: Encounter[];
  persistentState: EnginePersistentState;
}> {
  if (typeof Worker === "undefined") {
    return (async () => {
      const localEngine = new KeigennLogEngine(trackedSkillsMeta);
      for (let i = 0; i < fileList.length; i++) {
        localEngine.processText(await fileList[i]!.text());
      }
      return {
        encounters: localEngine.getActiveEncountersAsEncounters(true),
        persistentState: localEngine.exportPersistentState(),
      };
    })();
  }

  if (!importWorker) {
    importWorker = new Worker(new URL("@/workers/keigennLogImport.worker.ts", import.meta.url), {
      type: "module",
    });
  }

  const reqId = ++importRequestSeq;
  return new Promise((resolve, reject) => {
    const worker = importWorker!;
    const handleMessage = (event: MessageEvent<KeigennWorkerImportResponse>) => {
      if (event.data.id !== reqId) return;
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleError);
      if (event.data.error) {
        reject(new Error(event.data.error));
      } else {
        resolve({
          encounters: event.data.encounters ?? [],
          persistentState: event.data.persistentState!,
        });
      }
    };
    const handleError = (err: ErrorEvent) => {
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleError);
      importWorker?.terminate();
      importWorker = null;
      reject(err.error ?? new Error(err.message));
    };
    worker.addEventListener("message", handleMessage);
    worker.addEventListener("error", handleError);

    const payload: KeigennWorkerImportRequest = {
      id: reqId,
      files: fileList,
      trackedSkills: trackedSkillsMeta,
    };
    worker.postMessage(payload);
  });
}

async function processLogFiles(files: FileList | null) {
  if (!files || files.length === 0) return;

  activeEncounterKey = null;
  pendingWipeSpeakKey = null;
  wipeSummaryBarRef.value?.resetDismissed();
  clearScheduledStopCombatPersistence();
  beginLoading();
  beginFullscreenLoading();

  try {
    const { encounters, persistentState } = await runImportInWorker(Array.from(files));
    const ordered = isPush.value ? encounters.slice().reverse() : encounters;
    const valid = ordered.filter((e) => (e.columnar?.count ?? 0) > 0).map((e) => markRaw(e));

    engine.resetAll();
    engine.importPersistentState(persistentState);
    data.value = valid.length > 0 ? valid : [createEmptyEncounter()];
    select.value = isPush.value ? data.value.length - 1 : 0;
    activeEncounterVersion.value++;
    triggerRef(data);

    endLoading();
    endFullscreenLoading();

    savePersistentData(persistentState);
    void saveAllEncounters().catch((e) => {
      console.error("Failed to save imported encounters:", e);
    });
  } catch (e) {
    console.error("Failed to import log files:", e);
    endLoading();
    endFullscreenLoading();
  } finally {
    if (browserFileInputRef.value) browserFileInputRef.value.value = "";
  }
}

function resetBrowserViewToEmpty() {
  activeEncounterKey = null;
  pendingWipeSpeakKey = null;
  wipeSummaryBarRef.value?.resetDismissed();
  clearTemporaryFilters();
  engine.resetAll();
  data.value = [createEmptyEncounter()];
  select.value = 0;
  activeLogKey.value = "";
  loadedLogSignature.value = "";
  activeEncounterVersion.value++;
  triggerRef(data);
}

function applyParsedLogResult(
  result: { encounters: Encounter[]; persistentState: EnginePersistentState },
  signature: string,
  preferredEncounterKey?: string,
) {
  activeEncounterKey = null;
  pendingWipeSpeakKey = null;
  wipeSummaryBarRef.value?.resetDismissed();
  clearTemporaryFilters();
  const ordered = isPush.value ? result.encounters.slice().reverse() : result.encounters;
  const valid = ordered.filter((e) => (e.columnar?.count ?? 0) > 0).map((e) => markRaw(e));

  engine.resetAll();
  engine.importPersistentState(result.persistentState);
  data.value = valid.length > 0 ? valid : [createEmptyEncounter()];
  const defaultIndex = isPush.value ? data.value.length - 1 : 0;
  const preferredIndex = preferredEncounterKey
    ? data.value.findIndex((e) => e.key === preferredEncounterKey)
    : -1;
  select.value = preferredIndex !== -1 ? preferredIndex : defaultIndex;
  loadedLogSignature.value = signature;
  activeEncounterVersion.value++;
  triggerRef(data);

  if (store.isBrowser && activeLogKey.value) {
    saveBrowserSelection(data.value[select.value]?.key ?? "");
  }
}

function getLogFileSignature(key: string, size: number, lastModified: number): string {
  return `${key}|${size}|${lastModified}`;
}

function setParsedLogCache(
  signature: string,
  result: { encounters: Encounter[]; persistentState: EnginePersistentState },
) {
  if (parsedLogCache.has(signature)) {
    parsedLogCache.delete(signature);
  }
  parsedLogCache.set(signature, result);
  while (parsedLogCache.size > PARSED_LOG_CACHE_LIMIT) {
    const oldestKey = parsedLogCache.keys().next().value;
    if (oldestKey === undefined) break;
    parsedLogCache.delete(oldestKey);
  }
}

function handleEmptyLogFile(entry: LocalLogFileEntry, signature: string, autoFallback: boolean) {
  logProbeCache.set(signature, false);
  saveLogProbeCache(logProbeCache);
  parsedLogCache.delete(signature);

  const nextFiles = localLogFiles.value.filter((item) => item.key !== entry.key);
  if (nextFiles.length !== localLogFiles.value.length) {
    localLogFiles.value = nextFiles;
  }

  if (autoFallback && nextFiles.length > 0) {
    void selectLocalLogFile(nextFiles[0]!, true);
    return;
  }

  resetBrowserViewToEmpty();
}

async function selectLocalLogFile(
  entry: LocalLogFileEntry,
  autoFallback = false,
  preferredEncounterKey?: string,
) {
  if (!autoFallback && window.innerWidth <= 720) {
    fileListOpen.value = false;
  }

  const seq = ++activeLogLoadSeq;
  let file: File;
  try {
    const resolved = entry.handle ? await entry.handle.getFile() : entry.file;
    if (!resolved) {
      ElMessage.error(t("keigennRecord.folder.readFileFailed"));
      return;
    }
    file = resolved;
  } catch (e) {
    console.error("Failed to read local log file:", e);
    if (seq === activeLogLoadSeq) {
      ElMessage.error(t("keigennRecord.folder.readFileFailed"));
    }
    return;
  }

  if (seq !== activeLogLoadSeq) return;

  const signature = getLogFileSignature(entry.key, file.size, file.lastModified);
  if (signature === loadedLogSignature.value && activeLogKey.value === entry.key) {
    isLoadingLogFile.value = false;
    return;
  }

  activeLogKey.value = entry.key;

  const cached = parsedLogCache.get(signature);
  if (cached) {
    setParsedLogCache(signature, cached);
    isLoadingLogFile.value = false;
    const hasValid = cached.encounters.some((e) => (e.columnar?.nonHealCount ?? 0) > 0);
    if (!hasValid) {
      handleEmptyLogFile(entry, signature, autoFallback);
      return;
    }
    applyParsedLogResult(cached, signature, preferredEncounterKey);
    return;
  }

  isLoadingLogFile.value = true;
  try {
    const result = await runImportInWorker([file]);
    if (seq !== activeLogLoadSeq) return;
    const hasValid = result.encounters.some((e) => (e.columnar?.nonHealCount ?? 0) > 0);
    if (!hasValid) {
      isLoadingLogFile.value = false;
      handleEmptyLogFile(entry, signature, autoFallback);
      return;
    }
    logProbeCache.set(signature, true);
    saveLogProbeCache(logProbeCache);
    setParsedLogCache(signature, result);
    applyParsedLogResult(result, signature, preferredEncounterKey);
  } catch (e) {
    console.error("Failed to parse local log file:", e);
    if (seq === activeLogLoadSeq) {
      ElMessage.error(t("keigennRecord.folder.readFileFailed"));
    }
  } finally {
    if (seq === activeLogLoadSeq) {
      isLoadingLogFile.value = false;
    }
  }
}

async function scanCurrentDirectory(
  preserveSelection: boolean,
  savedSelection?: SavedBrowserSelection | null,
) {
  const handle = currentDirHandle.value;
  if (!handle) return;

  const seq = ++folderScanSeq;
  isScanningFolder.value = true;
  try {
    const { entries } = await collectDirectoryHandleEntries(handle);
    if (seq !== folderScanSeq) return;
    const result = await scanLocalLogEntries(entries, logProbeCache);
    saveLogProbeCache(logProbeCache);
    if (seq !== folderScanSeq) return;

    localLogFiles.value = result.logs;

    if (result.logs.length === 0) {
      activeLogLoadSeq++;
      isLoadingLogFile.value = false;
      resetBrowserViewToEmpty();
      return;
    }

    if (preserveSelection && activeLogKey.value) {
      const found = result.logs.find((item) => item.key === activeLogKey.value);
      if (found) {
        const sig = getLogFileSignature(found.key, found.size, found.lastModified);
        if (sig !== loadedLogSignature.value) {
          await selectLocalLogFile(found, true, data.value[select.value]?.key);
        }
        return;
      }
    }

    if (savedSelection && savedSelection.dirName === handle.name) {
      const found = result.logs.find((item) => item.key === savedSelection.fileKey);
      if (found) {
        await selectLocalLogFile(found, true, savedSelection.encounterKey);
        return;
      }
    }

    await selectLocalLogFile(result.logs[0]!, true);
  } catch (e) {
    console.error("Failed to scan log directory:", e);
    if (seq === folderScanSeq) {
      ElMessage.warning(t("keigennRecord.folder.folderUnavailable"));
    }
  } finally {
    if (seq === folderScanSeq) {
      isScanningFolder.value = false;
    }
  }
}

async function openDirectoryHandle(handle: FileSystemDirectoryHandle, persist: boolean) {
  currentDirHandle.value = handle;
  pendingSavedDirHandle.value = null;
  folderName.value = handle.name;
  fileListOpen.value = true;
  parsedLogCache.clear();
  activeLogKey.value = "";
  loadedLogSignature.value = "";
  activeLogLoadSeq++;
  isLoadingLogFile.value = false;

  if (persist) {
    void dirHandleDb.set({ key: SAVED_DIR_HANDLE_KEY, handle }).catch((e) => {
      console.warn("Failed to persist log directory handle:", e);
    });
  }

  await scanCurrentDirectory(false, persist ? null : loadSavedBrowserSelection());
}

async function pickLogFolder() {
  const showPicker = (
    window as unknown as {
      showDirectoryPicker?: (options?: {
        mode?: "read" | "readwrite";
      }) => Promise<FileSystemDirectoryHandle>;
    }
  ).showDirectoryPicker;

  if (typeof showPicker === "function") {
    try {
      const handle = await showPicker({ mode: "read" });
      if (handle) {
        await openDirectoryHandle(handle, true);
      }
    } catch (e) {
      if ((e as { name?: string })?.name !== "AbortError") {
        console.error("Directory picker error:", e);
      }
    }
    return;
  }

  browserFolderInputRef.value?.click();
}

async function reopenSavedFolder() {
  const handle = pendingSavedDirHandle.value;
  if (!handle) return;
  try {
    const compat = handle as unknown as FileSystemDirectoryHandleCompat;
    const status = await compat.requestPermission?.({ mode: "read" });
    if (status === "granted") {
      await openDirectoryHandle(handle, false);
    } else {
      ElMessage.warning(t("keigennRecord.folder.folderAccessDenied"));
    }
  } catch (e) {
    console.warn("Saved log folder unavailable:", e);
    pendingSavedDirHandle.value = null;
    void dirHandleDb.remove(SAVED_DIR_HANDLE_KEY).catch(() => {});
    ElMessage.warning(t("keigennRecord.folder.folderUnavailable"));
  }
}

function refreshLogFolder() {
  if (!currentDirHandle.value || isScanningFolder.value) return;
  void scanCurrentDirectory(true);
}

async function handleFolderInputChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = input.files;
  if (!files || files.length === 0) return;

  const { folderName: pickedName, entries } = collectInputFolderEntries(files);
  currentDirHandle.value = null;
  pendingSavedDirHandle.value = null;
  folderName.value = pickedName || "Logs";
  fileListOpen.value = true;
  parsedLogCache.clear();
  activeLogKey.value = "";
  loadedLogSignature.value = "";
  activeLogLoadSeq++;
  isLoadingLogFile.value = false;

  const seq = ++folderScanSeq;
  isScanningFolder.value = true;
  try {
    const result = await scanLocalLogEntries(entries, logProbeCache);
    saveLogProbeCache(logProbeCache);
    if (seq !== folderScanSeq) return;
    localLogFiles.value = result.logs;
    if (result.logs.length > 0) {
      await selectLocalLogFile(result.logs[0]!, true);
    } else {
      resetBrowserViewToEmpty();
    }
  } finally {
    if (seq === folderScanSeq) {
      isScanningFolder.value = false;
    }
    input.value = "";
  }
}

async function loadStandaloneFilesInBrowser(fileList: File[]) {
  const validFiles = fileList.filter((file) => isSupportedLogFileName(file.name));
  if (validFiles.length === 0) return;

  const seq = ++activeLogLoadSeq;
  activeLogKey.value = "";
  loadedLogSignature.value = "";
  isLoadingLogFile.value = true;
  try {
    const result = await runImportInWorker(validFiles);
    if (seq !== activeLogLoadSeq) return;
    applyParsedLogResult(result, "");
  } catch (e) {
    console.error("Failed to parse dropped log files:", e);
    if (seq === activeLogLoadSeq) {
      ElMessage.error(t("keigennRecord.folder.readFileFailed"));
    }
  } finally {
    if (seq === activeLogLoadSeq) {
      isLoadingLogFile.value = false;
    }
  }
}

const isStageLoading = computed(
  () =>
    store.isBrowser &&
    (isLoadingLogFile.value || (isScanningFolder.value && !hasAnyEncounterData.value)),
);

const isBrowserLoading = computed(
  () =>
    (store.isBrowser && isRestoringDirectory.value && !hasAnyEncounterData.value) ||
    isStageLoading.value,
);

let browserLoadingActive = false;
watch(
  isBrowserLoading,
  (active) => {
    if (active === browserLoadingActive) return;
    browserLoadingActive = active;
    if (active) beginFullscreenLoading();
    else endFullscreenLoading();
  },
  { immediate: true },
);

const browserEmptyMessage = computed(() => {
  if (hasLocalFolder.value) {
    if (localLogFiles.value.length === 0) {
      return t("keigennRecord.folder.emptyFolder");
    }
    if (!activeLogKey.value) {
      return t("keigennRecord.folder.selectFileHint");
    }
    if (!hasAnyEncounterData.value) {
      return t("keigennRecord.folder.noCombatInFile");
    }
  }
  return t("keigennRecord.landing.emptyFiltered");
});

function openLogPicker() {
  browserFileInputRef.value?.click();
}

function handleFileInputChange(e: Event) {
  const files = (e.target as HTMLInputElement).files;
  void processLogFiles(files);
}

function handlePageDragEnter(e: DragEvent) {
  if (!canImportLog.value) return;
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  pageDragCounter++;
  isDragOverPage.value = true;
}

function handlePageDragOver(e: DragEvent) {
  if (!canImportLog.value) return;
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
}

function handlePageDragLeave(e: DragEvent) {
  if (!canImportLog.value) return;
  e.preventDefault();
  pageDragCounter = Math.max(0, pageDragCounter - 1);
  if (pageDragCounter === 0) {
    isDragOverPage.value = false;
  }
}

async function handlePageDrop(e: DragEvent) {
  if (!canImportLog.value) return;
  e.preventDefault();
  pageDragCounter = 0;
  isDragOverPage.value = false;

  if (!store.isBrowser) {
    void processLogFiles(e.dataTransfer?.files || null);
    return;
  }

  const items = Array.from(e.dataTransfer?.items ?? []);
  for (const item of items) {
    const getHandle = (
      item as DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }
    ).getAsFileSystemHandle;
    if (typeof getHandle === "function") {
      try {
        const handle = await getHandle.call(item);
        if (handle && handle.kind === "directory") {
          await openDirectoryHandle(handle as FileSystemDirectoryHandle, true);
          return;
        }
      } catch {
        // 忽略句柄读取失败，回退至普通文件列表
      }
    }
  }

  const files = Array.from(e.dataTransfer?.files ?? []);
  await loadStandaloneFilesInBrowser(files);
}

function handleWrapperContextmenu(e: MouseEvent) {
  if (store.isBrowser) {
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(".browser-toolbar") &&
      !target.closest("button, input, select, .el-select, .toolbar-btn")
    ) {
      return;
    }
  }
  e.preventDefault();
}
</script>

<template>
  <div
    class="wrapper"
    :class="{ 'is-browser': store.isBrowser }"
    :style="{ '--scale': userOptions.scale, '--opacity': userOptions.opacity }"
    @contextmenu="handleWrapperContextmenu"
    @dragenter="handlePageDragEnter"
    @dragover="handlePageDragOver"
    @dragleave="handlePageDragLeave"
    @drop="handlePageDrop"
  >
    <input
      v-if="!store.isBrowser && dev"
      ref="browserFileInputRef"
      type="file"
      multiple
      accept=".log,.txt"
      class="hidden-file-input"
      @change="handleFileInputChange"
    />
    <input
      v-if="store.isBrowser"
      ref="browserFolderInputRef"
      type="file"
      multiple
      class="hidden-file-input"
      v-bind="{ webkitdirectory: '' }"
      @change="handleFolderInputChange"
    />

    <!-- 恢复目录期间占位，避免提前闪现引导页；loading 统一复用全屏 ElLoading -->
    <div v-if="store.isBrowser && isRestoringDirectory && !hasAnyEncounterData" />

    <div
      v-else-if="store.isBrowser && !hasLocalFolder && !hasAnyEncounterData"
      class="browser-landing"
    >
      <div class="landing-inner">
        <h1 class="landing-title">{{ $t("keigennRecord.landing.title") }}</h1>
        <p class="landing-desc">{{ $t("keigennRecord.landing.desc") }}</p>
        <div class="landing-actions">
          <button
            v-if="pendingSavedDirHandle"
            type="button"
            class="landing-btn landing-btn-primary"
            @click="reopenSavedFolder"
          >
            {{ $t("keigennRecord.landing.reopenFolder", { name: pendingSavedDirHandle.name }) }}
          </button>
          <button
            type="button"
            class="landing-btn"
            :class="{ 'landing-btn-primary': !pendingSavedDirHandle }"
            @click="pickLogFolder"
          >
            {{ $t("keigennRecord.landing.selectFolder") }}
          </button>
          <button type="button" class="landing-btn" @click="settingsOpen = !settingsOpen">
            {{ $t("keigennRecord.toolbar.settings") }}
          </button>
          <button v-if="dev" type="button" class="landing-btn" @click="test">
            {{ $t("keigennRecord.toolbar.test") }}
          </button>
        </div>
      </div>
    </div>

    <div v-else class="browser-shell" :class="{ 'is-resizing': isResizingSidebar }">
      <div
        v-if="store.isBrowser && hasLocalFolder && fileListOpen"
        class="sidebar-backdrop"
        @click="fileListOpen = false"
      />
      <aside
        v-if="store.isBrowser && hasLocalFolder && fileListOpen"
        class="browser-file-sidebar"
        :style="{ width: `${sidebarWidth}px` }"
      >
        <div class="sidebar-header">
          <div class="sidebar-folder-group">
            <span class="sidebar-folder-name">{{ folderName }}</span>
            <button
              type="button"
              class="toolbar-btn sidebar-change-folder-btn"
              @click="pickLogFolder"
            >
              {{ $t("keigennRecord.toolbar.changeFolder") }}
            </button>
          </div>
          <div class="sidebar-header-actions">
            <button
              v-if="currentDirHandle"
              type="button"
              class="toolbar-btn sidebar-refresh-btn"
              :disabled="isScanningFolder"
              @click="refreshLogFolder"
            >
              {{ $t("keigennRecord.toolbar.refreshFolder") }}
            </button>
            <button
              type="button"
              class="toolbar-btn sidebar-toggle-btn"
              :aria-expanded="true"
              @click="fileListOpen = false"
            >
              &lt;
            </button>
          </div>
        </div>

        <div class="file-list">
          <div v-if="isScanningFolder && localLogFiles.length === 0" class="file-empty-tip">
            {{ $t("keigennRecord.folder.scanning") }}
          </div>
          <div v-else-if="localLogFiles.length === 0" class="file-empty-tip">
            {{ $t("keigennRecord.folder.emptyFolder") }}
          </div>
          <template v-else>
            <button
              v-for="item in localLogFiles"
              :key="item.key"
              type="button"
              class="file-item"
              :class="{ 'is-active': item.key === activeLogKey }"
              @click="selectLocalLogFile(item)"
            >
              <span class="file-item-name">{{ item.name }}</span>
              <span class="file-item-size">{{ formatLogFileSize(item.size) }}</span>
            </button>
          </template>
        </div>

        <div
          class="sidebar-resizer"
          :class="{ 'is-dragging': isResizingSidebar }"
          @pointerdown="handleSidebarResizeStart"
          @pointermove="handleSidebarResizeMove"
          @pointerup="handleSidebarResizeEnd"
          @pointercancel="handleSidebarResizeEnd"
        />
      </aside>

      <div class="browser-main">
        <div v-if="store.isBrowser" class="browser-toolbar">
          <button
            v-if="hasLocalFolder && !fileListOpen"
            type="button"
            class="toolbar-btn sidebar-toggle-btn"
            :aria-expanded="false"
            @click="fileListOpen = true"
          >
            &gt;
          </button>
          <el-select
            ref="browserCombatSelectRef"
            v-model="browserSelectModel"
            size="small"
            class="combat-select browser"
            popper-class="combat-select-popup is-browser-popup"
            :disabled="!hasAnyEncounterData"
            :offset="4"
            :show-arrow="false"
            :placeholder="$t('keigennRecord.toolbar.noEncounters')"
            @visible-change="handleCombatSelectVisible"
          >
            <template v-if="hasAnyEncounterData">
              <el-option
                v-for="i in data.length"
                :key="`${data[i - 1]!.key}-${data[i - 1]!.duration}-${data[i - 1]!.zoneId ?? ''}-${userOptions.lang}`"
                :value="i - 1"
                :label="getEncounterLabel(data[i - 1]!)"
              />
            </template>
          </el-select>

          <div class="toolbar-divider" />

          <div class="toolbar-toggles">
            <button
              type="button"
              class="toolbar-btn"
              :class="{ 'is-active': onlyDeath }"
              @click="onlyDeath = !onlyDeath"
            >
              {{ $t("keigennRecord.toolbar.onlyDeath") }}
            </button>
            <button
              type="button"
              class="toolbar-btn"
              :class="{ 'is-active': !userOptions.parseAA }"
              @click="userOptions.parseAA = !userOptions.parseAA"
            >
              {{ $t("keigennRecord.toolbar.hideAA") }}
            </button>
            <button
              type="button"
              class="toolbar-btn"
              :class="{ 'is-active': showHeals }"
              @click="showHeals = !showHeals"
            >
              {{ $t("keigennRecord.toolbar.showHeals") }}
            </button>
            <button
              type="button"
              class="toolbar-btn"
              :class="{ 'is-active': userOptions.anonymous }"
              @click="userOptions.anonymous = !userOptions.anonymous"
            >
              {{ $t("keigennRecord.toolbar.anonymous") }}
            </button>
            <button
              v-if="hasAnyFilter"
              type="button"
              class="toolbar-btn toolbar-btn-reset"
              @click="clearAllFilters"
            >
              {{ $t("keigennRecord.toolbar.clearFilters") }}
            </button>
          </div>

          <div class="toolbar-actions">
            <button v-if="dev" type="button" class="toolbar-btn" @click="test">
              {{ $t("keigennRecord.toolbar.test") }}
            </button>
            <button
              v-if="!hasLocalFolder && hasAnyEncounterData"
              type="button"
              class="toolbar-btn toolbar-btn-reset"
              @click="clearAllEncounters"
            >
              {{ $t("keigennRecord.toolbar.clearRecords") }}
            </button>
            <button
              type="button"
              class="toolbar-btn"
              :class="{ 'is-active': settingsOpen }"
              @click="settingsOpen = !settingsOpen"
            >
              {{ $t("keigennRecord.toolbar.settings") }}
            </button>
            <button
              v-if="!hasLocalFolder"
              type="button"
              class="toolbar-btn toolbar-btn-primary"
              @click="pickLogFolder"
            >
              {{ $t("keigennRecord.toolbar.selectFolder") }}
            </button>
          </div>
        </div>

        <div class="table-stage">
          <div class="wrapper-scale" :class="{ 'is-scaled': safeScale !== 1 }">
            <header v-if="!store.isBrowser">
              <div class="header-select">
                <el-select
                  v-show="!minimize"
                  ref="actCombatSelectRef"
                  v-model="select"
                  size="small"
                  class="combat-select act"
                  popper-class="combat-select-popup is-act-popup"
                  :offset="2"
                  placement="bottom-end"
                  :show-arrow="false"
                  @visible-change="handleCombatSelectVisible"
                >
                  <el-option
                    v-for="i in data.length"
                    :key="`${data[i - 1]!.key}-${data[i - 1]!.duration}-${data[i - 1]!.zoneId ?? ''}-${userOptions.lang}`"
                    :value="i - 1"
                    :label="getEncounterLabel(data[i - 1]!)"
                  />
                </el-select>
              </div>
              <button
                v-show="!minimize"
                type="button"
                class="act-settings-btn"
                @click="settingsOpen = !settingsOpen"
              >
                <ElIcon :size="12">
                  <Setting />
                </ElIcon>
              </button>
              <el-button
                v-if="minimize && userOptions.minimizeStyle !== 'icon'"
                class="minimize in-minimize"
                :icon="ZoomIn"
                :style="{ opacity: 0.85 }"
                @click="clickMinimize"
              >
                {{ $t("keigennRecord.minimizeLabel") }}
              </el-button>
              <el-button
                v-else
                class="minimize"
                :class="minimize ? 'in-minimize is-icon-only' : 'not-minimize'"
                :icon="minimize ? ZoomIn : ZoomOut"
                circle
                :style="{ opacity: minimize ? 0.5 : 1 }"
                @click="clickMinimize"
              />
            </header>
            <main v-show="!minimize">
              <KeigennRecord2Table
                ref="tableRef"
                v-model:action-filter="actionFilter"
                v-model:target-filter="targetFilter"
                :columnar="selectedColumnar"
                :skill-history="selectedSkillHistory"
                :view="view"
                :action-key="actionKey"
              >
                <template v-if="store.isBrowser" #empty>
                  <div v-show="!isStageLoading" class="browser-empty-guide">
                    <p class="empty-tip">{{ browserEmptyMessage }}</p>
                    <button
                      v-if="hasAnyEncounterData && emptyAction"
                      type="button"
                      class="toolbar-btn toolbar-btn-reset"
                      @click="emptyAction.run"
                    >
                      {{ $t(emptyAction.label) }}
                    </button>
                  </div>
                </template>
              </KeigennRecord2Table>
              <WipeSummaryBar
                ref="wipeSummaryBarRef"
                :encounters="data"
                :selected-index="select"
                :version="activeEncounterVersion"
              />
            </main>
          </div>
        </div>
      </div>
    </div>

    <div v-if="!store.isBrowser && dev && !minimize" class="dev-act-test">
      <el-button v-if="hasAnyEncounterData" size="small" @click="clearAllEncounters">
        {{ $t("keigennRecord.toolbar.clearRecords") }}
      </el-button>
      <el-button size="small" @click="openLogPicker">
        {{ $t("keigennRecord.toolbar.importLog") }}
      </el-button>
      <el-button size="small" @click="test">{{ $t("keigennRecord.toolbar.test") }}</el-button>
    </div>

    <div v-if="canImportLog && isDragOverPage" class="drag-overlay">
      <div class="drag-overlay-box">
        <ElIcon :size="28">
          <UploadFilled />
        </ElIcon>
        <span>{{ $t("keigennRecord.landing.dragDrop") }}</span>
      </div>
    </div>

    <SettingsModal v-if="settingsOpen" @close="settingsOpen = false" />
  </div>
</template>

<style lang="scss" scoped>
:global(html[data-route="keigennRecord2"] body) {
  background: transparent;
  padding: 0;
  margin: 0;
  overflow: hidden;
}

* {
  user-select: none;
}

// 仅在 ACT 窄选择框内压缩下拉箭头间距
.combat-select.act :deep(.el-select__suffix) {
  position: relative;
  width: 14px;
  right: 7px;
}

:deep(.col-target-select .el-select__placeholder) {
  overflow: hidden;
  text-overflow: clip;
  width: 2em;
}

img[src=""],
img:not([src]) {
  &::after {
    content: attr(data-job);
  }
}

header {
  width: 100%;
  display: flex;
}

main {
  position: absolute;
  top: 0px;
  bottom: 0px;
  width: 100%;
  display: flex;
  flex-direction: column;

  > :deep(.table-container) {
    flex: 1;
    min-height: 0;
    height: auto;
  }
}

.wrapper {
  padding: 0;
  margin: 0;
  height: 100vh;
  width: 100%;
  position: relative;
  overflow: hidden;

  &.is-browser {
    display: flex;
    flex-direction: column;
    background-color: #141518;
  }
}

.browser-toolbar {
  height: 36px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px;
  background-color: #1b1d22;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.toolbar-divider {
  width: 1px;
  height: 16px;
  background-color: rgba(255, 255, 255, 0.12);
  flex-shrink: 0;
}

.toolbar-toggles,
.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.toolbar-actions {
  margin-left: auto;
}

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

  &.toolbar-btn-reset {
    color: #ffd3d3;
    background-color: rgba(255, 82, 82, 0.14);
    border-color: rgba(255, 82, 82, 0.4);

    &:hover {
      color: #ffffff;
      background-color: rgba(255, 82, 82, 0.28);
      border-color: rgba(255, 82, 82, 0.7);
    }
  }
}

.hidden-file-input {
  display: none;
}

.browser-shell {
  width: 100%;
  height: 100%;
  position: relative;

  .is-browser & {
    flex: 1;
    min-height: 0;
    height: auto;
    display: flex;
    flex-direction: row;
    overflow: hidden;
  }

  &.is-resizing {
    cursor: col-resize;
  }
}

.browser-main {
  width: 100%;
  height: 100%;

  .is-browser & {
    flex: 1;
    min-width: 0;
    min-height: 0;
    height: auto;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
}

.sidebar-backdrop {
  display: none;
}

.browser-file-sidebar {
  position: relative;
  width: 272px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background-color: #181a1f;
  border-right: 1px solid rgba(255, 255, 255, 0.1);
}

.sidebar-header {
  height: 36px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 0 6px 0 10px;
  background-color: #1b1d22;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}

.sidebar-folder-group {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
}

.sidebar-folder-name {
  min-width: 0;
  font-size: 12px;
  font-weight: 500;
  color: #e6ebf2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sidebar-change-folder-btn {
  flex-shrink: 0;
  height: 22px;
  padding: 0 7px;
}

.sidebar-header-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.sidebar-refresh-btn {
  flex-shrink: 0;
  min-width: 44px;
  height: 22px;
  padding: 0 8px;

  &:disabled {
    opacity: 0.55;
    cursor: default;
  }
}

.sidebar-toggle-btn {
  flex-shrink: 0;
  width: 20px;
  height: 22px;
  padding: 0;
  font-weight: 600;
}

.sidebar-resizer {
  position: absolute;
  top: 0;
  right: -3px;
  bottom: 0;
  width: 6px;
  cursor: col-resize;
  z-index: 10;
  touch-action: none;

  &::after {
    content: "";
    position: absolute;
    top: 0;
    bottom: 0;
    left: 2px;
    width: 2px;
    background-color: transparent;
    transition: background-color 0.12s ease;
  }

  &:hover::after,
  &.is-dragging::after {
    background-color: #409eff;
  }
}

.file-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 4px 0;
}

.file-empty-tip {
  padding: 16px 12px;
  font-size: 12px;
  line-height: 1.5;
  color: #8b95a5;
  text-align: center;
}

.file-item {
  width: 100%;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border: none;
  border-left: 2px solid transparent;
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
  background: transparent;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
  transition:
    background-color 0.12s ease,
    border-color 0.12s ease;

  &:hover {
    background-color: rgba(255, 255, 255, 0.06);
  }

  &.is-active {
    background-color: rgba(64, 158, 255, 0.16);
    border-left-color: #409eff;

    &:hover {
      background-color: rgba(64, 158, 255, 0.22);
    }
  }
}

.file-item-name {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.35;
  color: #dce3ec;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.file-item.is-active .file-item-name {
  color: #ffffff;
}

.file-item-size {
  flex-shrink: 0;
  font-size: 12px;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
  color: #838d9c;
}

.table-stage {
  position: relative;
  width: 100%;
  height: 100%;

  .is-browser & {
    flex: 1;
    min-width: 0;
    min-height: 0;
    height: auto;
  }
}

@media (max-width: 720px) {
  .sidebar-backdrop {
    display: block;
    position: absolute;
    inset: 0;
    z-index: 40;
    background-color: rgba(0, 0, 0, 0.45);
  }

  .browser-file-sidebar {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    z-index: 41;
    max-width: 82vw;
  }
}

.wrapper-scale {
  width: 100%;
  height: 100%;
  position: relative;

  &.is-scaled {
    width: calc(100% / var(--scale, 1));
    height: calc(100% / var(--scale, 1));
    transform: scale(var(--scale, 1));
    transform-origin: top left;
  }
}

.minimize {
  padding: 0 !important;
  margin-top: 0 !important;
  margin-bottom: 0 !important;
  margin-left: auto !important;
  margin-right: 0 !important;
  z-index: 13;

  i {
    margin: auto !important;
  }
}

.not-minimize {
  border: none !important;
  width: 22px !important;
  height: 22px !important;
  background-color: rgba(20, 20, 20, 0.45);

  svg {
    transform: translate(0.8px, 0.3px);
  }
}

.in-minimize {
  height: 22px !important;
  padding: 0 7px !important;
  border-radius: 2px !important;
  font-size: 11px !important;
  color: #e6ebf2 !important;
  background-color: rgba(20, 20, 20, 0.92) !important;
  border: 1px solid rgba(255, 255, 255, 0.22) !important;
  gap: 3px;

  &.is-icon-only {
    width: 22px !important;
    padding: 0 !important;
    border: none !important;
    border-radius: 50% !important;
    font-size: var(--el-font-size-base) !important;
    background-color: rgba(20, 20, 20, 1) !important;
    gap: 0;

    svg {
      transform: translate(0.8px, 0.3px);
    }
  }
}

/* ===== 表格穿透样式 ===== */
:deep(.keigenn-table) {
  background-color: rgba(20, 20, 20, var(--opacity));
  border-radius: 6px;
}

.is-browser :deep(.keigenn-table) {
  border-radius: 0;
  background-color: #141518;
}

:deep(.keigenn-row-cell) {
  padding: 0 2px;
}

:deep(.keigenn-table-row) {
  cursor: pointer;
}

:deep(.el-select__wrapper) {
  box-shadow: none !important;
}

:deep(.el-select__placeholder) {
  color: var(--el-color-primary) !important;
}

:deep(.el-select__placeholder.is-transparent) {
  color: unset !important;
}

.combat-select.browser :deep(.el-select__wrapper) {
  background-color: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.14);
}

.combat-select.browser :deep(.el-select__placeholder) {
  color: #e6ebf2 !important;
}

/* ===== 战斗记录选择器 ===== */
.act-settings-btn {
  position: absolute;
  top: 1px;
  right: 52px;
  width: 22px;
  height: 21px;
  padding: 0;
  margin: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  z-index: 15;
  border-radius: 2px;
  color: #c5ccd6;
  background-color: rgba(20, 20, 20, 0.55);
  border: 1px solid rgba(255, 255, 255, 0.16);
  cursor: pointer;
  transition: background-color 0.12s ease;

  &:hover {
    color: #ffffff;
    background-color: rgba(45, 48, 56, 0.85);
    border-color: rgba(255, 255, 255, 0.3);
  }
}

.combat-select.act {
  height: 21px;
  position: absolute;
  top: 1px;
  width: 24px;
  right: 26px;
  z-index: 15;
  border-radius: 3px;
  background-color: rgba(20, 20, 20, 0.55);
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.16);
  transition: background-color 0.12s ease;

  &:hover {
    background-color: rgba(45, 48, 56, 0.85);
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.3);
  }
}

.combat-select.browser {
  width: clamp(200px, 36vw, 440px);
  flex-shrink: 1;
}

@media (max-width: 520px) {
  .browser-toolbar {
    gap: 3px;
    padding: 0 5px;
  }

  .toolbar-divider {
    display: none;
  }

  .toolbar-toggles,
  .toolbar-actions {
    gap: 3px;
  }

  .combat-select.browser {
    width: 68px;
  }

  .toolbar-btn {
    height: 22px;
    padding: 0 4px;
    font-size: 11px;
  }
}

.browser-landing {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;

  .landing-inner {
    width: 100%;
    max-width: 440px;
    padding-left: 16px;
    border-left: 2px solid #3b7be0;
  }

  .landing-title {
    margin: 0;
    font-size: clamp(18px, 3vw, 24px);
    font-weight: 600;
    letter-spacing: -0.01em;
    color: #eef2f7;
    line-height: 1.25;
    user-select: text;
  }

  .landing-desc {
    margin: 8px 0 0;
    font-size: 13px;
    color: #aab3c2;
    line-height: 1.5;
    user-select: text;
  }

  .landing-actions {
    margin-top: 16px;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .landing-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 32px;
    padding: 0 16px;
    font-size: 13px;
    font-weight: 500;
    color: #d6dbe3;
    background-color: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.18);
    border-radius: 2px;
    cursor: pointer;
    transition:
      background-color 0.12s ease,
      border-color 0.12s ease,
      color 0.12s ease;

    &:hover {
      color: #ffffff;
      background-color: rgba(255, 255, 255, 0.12);
      border-color: rgba(255, 255, 255, 0.34);
    }

    &.landing-btn-primary {
      color: #ffffff;
      background-color: #2f6fd6;
      border-color: #4683e6;

      &:hover {
        background-color: #3b7be0;
        border-color: #6298ee;
      }
    }
  }
}

.browser-empty-guide {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 16px;
  max-width: 100%;
  box-sizing: border-box;

  .empty-tip {
    margin: 0;
    font-size: 12px;
    color: #9ba4b2;
    text-align: center;
    max-width: 360px;
    line-height: 1.5;
  }
}

.dev-act-test {
  position: fixed;
  right: 6px;
  bottom: 6px;
  z-index: 100;
  display: flex;
  align-items: center;
  gap: 4px;
  opacity: 0.55;

  :deep(.el-button + .el-button) {
    margin-left: 0;
  }

  &:hover {
    opacity: 1;
  }
}

.drag-overlay {
  position: fixed;
  inset: 0;
  z-index: 4000;
  background: rgba(16, 18, 22, 0.84);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  pointer-events: none;

  .drag-overlay-box {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 20px 28px;
    border-radius: 2px;
    border: 1px dashed var(--el-color-primary);
    background: rgba(64, 158, 255, 0.1);
    color: #e6ebf2;
    font-size: 13px;
  }
}

:deep(.el-select--small .el-select__wrapper) {
  padding: 0 8px;
  min-height: 22px;
}
</style>

<style lang="scss">
@use "@/styles/compact-select.scss";
</style>
