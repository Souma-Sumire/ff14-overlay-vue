<script setup lang="ts">
import type { DeathTemplateParam } from "@/utils/keigennRecord2";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { VueDraggable } from "vue-draggable-plus";
import { useLang } from "@/composables/useLang";
import { DEATH_TEMPLATE_PARAMS, parseDeathTemplate } from "@/utils/keigennRecord2";

const modelValue = defineModel<string>({ required: true });
const { t, locale } = useLang();

type EditorToken =
  | { uid: number; kind: "char"; value: string }
  | { uid: number; kind: "param"; key: DeathTemplateParam };

type EditRun = { start: number; end: number };

let uidSeq = 1;
const boxRef = ref<HTMLElement | null>(null);
const inputRef = ref<HTMLInputElement | null>(null);
const tokens = ref<EditorToken[]>([]);
const editingRun = ref<EditRun | null>(null);
const draftText = ref("");
const isDragOut = ref(false);
let draggedUid: number | null = null;
let lastEmitted = "";

const defaultTemplate = computed(
  () =>
    `💀 {{target}} ${t("keigennRecord.deathBySourceAction", {
      source: "{{source}}",
      action: "{{action}}",
    })}`,
);

function parseToTokens(source: string): EditorToken[] {
  const out: EditorToken[] = [];
  for (const part of parseDeathTemplate(source)) {
    if (part.kind === "param") {
      out.push({ uid: uidSeq++, kind: "param", key: part.key });
    } else {
      for (const ch of Array.from(part.value)) {
        out.push({ uid: uidSeq++, kind: "char", value: ch });
      }
    }
  }
  return out;
}

function commit(next: EditorToken[]) {
  tokens.value = next;
  lastEmitted = next.map((x) => (x.kind === "param" ? `{{${x.key}}}` : x.value)).join("");
  if (modelValue.value !== lastEmitted) modelValue.value = lastEmitted;
}

let lastLocale = locale.value;
watch(
  [modelValue, locale],
  ([val, loc]) => {
    const localeChanged = loc !== lastLocale;
    lastLocale = loc;
    if (!localeChanged && val === lastEmitted && tokens.value.length > 0) return;
    if (localeChanged && val) return;
    lastEmitted = val;
    tokens.value = parseToTokens(val || defaultTemplate.value);
  },
  { immediate: true },
);

const usedParams = computed(
  () => new Set(tokens.value.filter((x) => x.kind === "param").map((x) => x.key)),
);

const unusedTokens = computed<EditorToken[]>(() =>
  DEATH_TEMPLATE_PARAMS.filter((p) => !usedParams.value.has(p)).map((key) => ({
    uid: -DEATH_TEMPLATE_PARAMS.indexOf(key) - 1,
    kind: "param",
    key,
  })),
);

const beforeEditTokens = computed(() =>
  editingRun.value ? tokens.value.slice(0, editingRun.value.start) : [],
);

const afterEditTokens = computed(() =>
  editingRun.value ? tokens.value.slice(editingRun.value.end) : [],
);

function clonePaletteToken(item: EditorToken): EditorToken {
  return { ...item, uid: uidSeq++ };
}

// 仅在点击文本时切换为单段 input，确保中文输入法正常且常态下可按字符级拖拽
function openEditAt(pos: number) {
  let start = pos;
  let end = pos;
  while (start > 0 && tokens.value[start - 1]?.kind === "char") start--;
  while (end < tokens.value.length && tokens.value[end]?.kind === "char") end++;
  const text = tokens.value
    .slice(start, end)
    .map((x) => (x.kind === "char" ? x.value : ""))
    .join("");
  const caret = pos - start;
  editingRun.value = { start, end };
  draftText.value = text;
  nextTick(() => {
    inputRef.value?.focus();
    inputRef.value?.setSelectionRange(caret, caret);
  });
}

function handleCharClick(idx: number, e: MouseEvent) {
  const target = e.currentTarget as HTMLElement | null;
  const afterHalf = target ? e.offsetX >= target.offsetWidth / 2 : true;
  openEditAt(afterHalf ? idx + 1 : idx);
}

function finishEdit() {
  const run = editingRun.value;
  if (!run) return;
  editingRun.value = null;
  const mid: EditorToken[] = Array.from(draftText.value).map((value) => ({
    uid: uidSeq++,
    kind: "char",
    value,
  }));
  commit([...tokens.value.slice(0, run.start), ...mid, ...tokens.value.slice(run.end)]);
}

function handleBoxClick(e: MouseEvent) {
  const el = e.target as HTMLElement | null;
  if (el !== boxRef.value && !el?.classList.contains("tpl-list")) return;
  if (editingRun.value) {
    inputRef.value?.focus();
    return;
  }
  openEditAt(tokens.value.length);
}

function handleInputKeydown(e: KeyboardEvent) {
  const run = editingRun.value;
  const el = e.target as HTMLInputElement;
  if (!run) return;
  if (e.key === "Enter" || e.key === "Escape") {
    e.preventDefault();
    finishEdit();
    return;
  }
  if (e.key === "Backspace" && el.selectionStart === 0 && el.selectionEnd === 0 && run.start > 0) {
    if (tokens.value[run.start - 1]?.kind === "param") {
      e.preventDefault();
      const cut = run.start - 1;
      finishEdit();
      commit(tokens.value.filter((_, i) => i !== cut));
      openEditAt(cut);
    }
  }
}

function isOutsideBox(e: Event | undefined): boolean {
  const rect = boxRef.value?.getBoundingClientRect();
  if (!rect || !e) return false;
  const point = "changedTouches" in e ? (e as TouchEvent).changedTouches[0] : (e as MouseEvent);
  if (!point || typeof point.clientX !== "number") return false;
  const margin = 12;
  return (
    point.clientX < rect.left - margin ||
    point.clientX > rect.right + margin ||
    point.clientY < rect.top - margin ||
    point.clientY > rect.bottom + margin
  );
}

function handlePointerMove(e: MouseEvent) {
  if (draggedUid === null) return;
  const outside = isOutsideBox(e);
  isDragOut.value = outside;
  document.body.classList.toggle("is-keigenn-tpl-drag-out", outside);
}

function cleanupDragListener() {
  window.removeEventListener("mousemove", handlePointerMove);
  document.body.classList.remove("is-keigenn-tpl-dragging", "is-keigenn-tpl-drag-out");
}

function handleDragStart(evt: { oldIndex?: number }) {
  const token = evt.oldIndex != null ? tokens.value[evt.oldIndex] : undefined;
  draggedUid = token?.kind === "param" ? token.uid : null;
  if (draggedUid !== null) {
    document.body.classList.add("is-keigenn-tpl-dragging");
    window.addEventListener("mousemove", handlePointerMove);
  }
}

function handleDragEnd(evt: { originalEvent?: Event }) {
  cleanupDragListener();
  const uid = draggedUid;
  draggedUid = null;
  isDragOut.value = false;
  if (uid !== null && isOutsideBox(evt.originalEvent)) {
    nextTick(() => commit(tokens.value.filter((x) => x.uid !== uid)));
  }
}

function insertParam(key: DeathTemplateParam) {
  if (editingRun.value) finishEdit();
  commit([...tokens.value, { uid: uidSeq++, kind: "param", key }]);
}

onBeforeUnmount(cleanupDragListener);
</script>

<template>
  <div class="death-tpl-editor">
    <div
      ref="boxRef"
      class="tpl-death-row"
      :class="{ 'is-drag-out': isDragOut }"
      @click="handleBoxClick"
    >
      <VueDraggable
        v-if="!editingRun"
        :model-value="tokens"
        group="death-tpl"
        handle=".tpl-chip"
        :animation="140"
        :force-fallback="true"
        :fallback-on-body="true"
        :fallback-tolerance="3"
        fallback-class="keigenn-tpl-drag-fallback"
        ghost-class="keigenn-tpl-drag-ghost"
        class="tpl-list"
        @update:model-value="commit"
        @start="handleDragStart"
        @end="handleDragEnd"
      >
        <div
          v-for="(token, idx) in tokens"
          :key="token.uid"
          :class="
            token.kind === 'param'
              ? ['tpl-chip', { 'is-target': token.key === 'target' }]
              : 'tpl-char'
          "
          @click.stop="token.kind === 'char' && handleCharClick(idx, $event)"
        >
          <template v-if="token.kind === 'param'">
            <span class="tpl-drag">{{ `\{\{${token.key}\}\}` }}</span>
          </template>
          <template v-else>{{ token.value }}</template>
        </div>
      </VueDraggable>

      <div v-else class="tpl-list">
        <div
          v-for="token in beforeEditTokens"
          :key="token.uid"
          :class="
            token.kind === 'param'
              ? ['tpl-chip', { 'is-target': token.key === 'target' }]
              : 'tpl-char'
          "
        >
          <template v-if="token.kind === 'param'">
            <span class="tpl-drag">{{ `\{\{${token.key}\}\}` }}</span>
          </template>
          <template v-else>{{ token.value }}</template>
        </div>

        <div class="tpl-text-wrap">
          <span class="tpl-sizer" aria-hidden="true">{{ draftText }}</span>
          <input
            ref="inputRef"
            v-model="draftText"
            type="text"
            class="tpl-input"
            @blur="finishEdit"
            @keydown="handleInputKeydown"
          />
        </div>

        <div
          v-for="token in afterEditTokens"
          :key="token.uid"
          :class="
            token.kind === 'param'
              ? ['tpl-chip', { 'is-target': token.key === 'target' }]
              : 'tpl-char'
          "
        >
          <template v-if="token.kind === 'param'">
            <span class="tpl-drag">{{ `\{\{${token.key}\}\}` }}</span>
          </template>
          <template v-else>{{ token.value }}</template>
        </div>
      </div>
    </div>

    <VueDraggable
      v-show="unusedTokens.length > 0"
      :model-value="unusedTokens"
      :group="{ name: 'death-tpl', pull: 'clone', put: false }"
      :sort="false"
      :clone="clonePaletteToken"
      :animation="140"
      :force-fallback="true"
      :fallback-on-body="true"
      :fallback-tolerance="3"
      fallback-class="keigenn-tpl-drag-fallback"
      ghost-class="keigenn-tpl-drag-ghost"
      class="tpl-palette"
    >
      <button
        v-for="item in unusedTokens"
        :key="item.key"
        type="button"
        class="tpl-param-btn"
        @click="item.kind === 'param' && insertParam(item.key)"
      >
        {{ `\{\{${item.key}\}\}` }}
      </button>
    </VueDraggable>
  </div>
</template>

<style scoped lang="scss">
.death-tpl-editor {
  display: flex;
  flex-direction: column;
  gap: 5px;
  width: 100%;
}

.tpl-death-row {
  display: flex;
  align-items: center;
  height: 30px;
  padding: 0 5px;
  box-sizing: border-box;
  background: linear-gradient(90deg, rgba(165, 28, 28, 0.3) 0%, rgba(120, 20, 20, 0.18) 100%);
  border: 1px solid rgba(255, 110, 110, 0.24);
  border-radius: 3px;
  cursor: text;

  &:focus-within {
    border-color: rgba(76, 141, 246, 0.72);
  }

  &.is-drag-out {
    border-style: dashed;
    border-color: rgba(255, 107, 107, 0.7);
    background: rgba(165, 28, 28, 0.16);
  }
}

.tpl-list {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 0;
  height: 22px;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.tpl-palette {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px;
  width: 100%;
}

.tpl-char {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  height: 22px;
  padding: 0;
  margin: 0;
  border: 0;
  white-space: pre;
  color: #eef2f7;
  font-family: inherit;
  font-size: 12px;
  line-height: 22px;
  letter-spacing: 0;
  font-variant-ligatures: none;
  cursor: text;
}

.tpl-chip {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  height: 20px;
  margin: 0 2px;
  background: rgba(64, 158, 255, 0.18);
  border: 1px solid rgba(64, 158, 255, 0.45);
  border-radius: 3px;
  color: #dbeafe;
  font-size: 12px;
  line-height: 1;
  user-select: none;
  overflow: hidden;
  cursor: grab;

  &:active {
    cursor: grabbing;
  }

  &.is-target {
    color: #88c6ff;
    font-weight: 600;
  }
}

.tpl-drag {
  display: inline-flex;
  align-items: center;
  height: 100%;
  padding: 0 5px;
  font-family: inherit;
}

.tpl-text-wrap {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
  min-width: 1px;
  height: 22px;
}

.tpl-sizer {
  visibility: hidden;
  white-space: pre;
  padding: 0;
  margin: 0;
  border: 0;
  font-family: inherit;
  font-size: 12px;
  line-height: 22px;
  letter-spacing: 0;
  font-variant-ligatures: none;
}

.tpl-input {
  position: absolute;
  inset: 0;
  width: 100%;
  padding: 0;
  margin: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: #eef2f7;
  font-family: inherit;
  font-size: 12px;
  line-height: 22px;
  letter-spacing: 0;
  font-variant-ligatures: none;
}

.tpl-param-btn {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 6px;
  font-family: inherit;
  font-size: 12px;
  color: #f5f7fa;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.26);
  border-radius: 3px;
  cursor: grab;
  white-space: nowrap;

  &:hover {
    background: rgba(255, 255, 255, 0.16);
    border-color: rgba(255, 255, 255, 0.42);
  }

  &:active {
    cursor: grabbing;
  }
}

.keigenn-tpl-drag-ghost {
  opacity: 0.25 !important;
}
</style>

<style lang="scss">
.keigenn-tpl-drag-fallback {
  z-index: 5200 !important;
  opacity: 0.96 !important;
  pointer-events: none !important;
  outline: 1.5px solid #4c8df6;
  border-radius: 3px;
  background: #1f2b3d !important;
  color: #dbeafe !important;
  font-family:
    "Microsoft YaHei UI",
    "Microsoft YaHei",
    "PingFang SC",
    system-ui,
    -apple-system,
    sans-serif !important;
  font-size: 12px !important;
}

// 拖拽期间屏蔽外部 hover 与悬浮预览触发，仅保留编辑行内的落点检测
body.is-keigenn-tpl-dragging {
  cursor: grabbing !important;
  user-select: none !important;

  * {
    pointer-events: none !important;
    cursor: grabbing !important;
  }

  .tpl-list,
  .tpl-list * {
    pointer-events: auto !important;
  }

  .keigenn-tpl-drag-fallback {
    pointer-events: none !important;
  }
}

// 拖出编辑框时在跟随光标的克隆块上直接给出红色移除标识
body.is-keigenn-tpl-drag-out .keigenn-tpl-drag-fallback {
  width: auto !important;
  overflow: visible !important;
  outline-color: #f56c6c !important;
  background: #3d1f22 !important;
  color: #fecaca !important;

  &::after {
    content: "×";
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 14px;
    height: 14px;
    margin-right: 3px;
    border-radius: 2px;
    background: #ef4444;
    color: #fff;
    font-size: 12px;
    font-weight: 700;
    line-height: 1;
  }
}
</style>
