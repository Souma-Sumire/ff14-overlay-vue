<script setup lang="ts">
import type { KeigennUserOptions } from "@/store/keigennRecord2";
import { computed, onBeforeUnmount, ref } from "vue";
import { resetUserOptionsByKeys, useKeigennRecord2Store } from "@/store/keigennRecord2";

type NumericOptionKey = {
  [Key in keyof KeigennUserOptions]: KeigennUserOptions[Key] extends number ? Key : never;
}[keyof KeigennUserOptions];

const props = defineProps<{
  optionKey: NumericOptionKey;
  label: string;
  min: number;
  max: number;
  step?: number;
  digits?: number;
  suffix?: string;
  commitOnChange?: boolean;
}>();

const emit = defineEmits<{
  pointerdown: [event: PointerEvent];
  input: [event: Event];
  blur: [event: FocusEvent];
}>();

const store = useKeigennRecord2Store();
const isActOverlay = Boolean(window.OverlayPluginApi);
const draft = ref<number>();
const value = computed({
  get: () => draft.value ?? store.userOptions[props.optionKey],
  set: (next: number) => {
    if (props.commitOnChange) {
      draft.value = next;
    } else {
      store.userOptions[props.optionKey] = next;
    }
  },
});

function commitDraft() {
  if (draft.value === undefined) return;
  store.userOptions[props.optionKey] = draft.value;
  draft.value = undefined;
}

function resetValue() {
  draft.value = undefined;
  resetUserOptionsByKeys(store.userOptions, [props.optionKey]);
}

let finishOverlayDrag: (() => void) | undefined;

function handlePointerDown(event: PointerEvent) {
  if (isActOverlay && event.pointerType === "mouse" && event.button === 0) {
    event.preventDefault();
    finishOverlayDrag?.();

    const input = event.currentTarget as HTMLInputElement;
    const { left, width } = input.getBoundingClientRect();
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    const pointerId = event.pointerId;
    const update = (move: PointerEvent) => {
      if (move.pointerId !== pointerId) return;
      const previous = input.value;
      const ratio = Math.max(0, Math.min(1, (move.clientX - left - 6) / Math.max(1, width - 12)));
      input.value = String(props.min + (props.max - props.min) * ratio);
      if (input.value !== previous) input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const finish = () => {
      controller.abort();
      finishOverlayDrag = undefined;
      commitDraft();
    };
    finishOverlayDrag = finish;

    // ACT 可能把松手后的移动也标成按住左键，以真实的按下和结束事件划定拖动范围。
    window.addEventListener("pointermove", update, options);
    window.addEventListener("pointerup", finish, options);
    window.addEventListener("mouseup", finish, options);
    window.addEventListener("pointercancel", finish, options);
    window.addEventListener("blur", finish, { signal: controller.signal });
    document.documentElement.addEventListener("mouseleave", finish, { signal: controller.signal });
    input.focus({ preventScroll: true });
    emit("pointerdown", event);
    update(event);
    return;
  }
  emit("pointerdown", event);
}

function suppressOverlayMouseDown(event: MouseEvent) {
  if (isActOverlay && event.button === 0) event.preventDefault();
}

onBeforeUnmount(() => finishOverlayDrag?.());
</script>

<template>
  <span class="setting-ctrl">
    <input
      v-model.number="value"
      type="range"
      :aria-label="label"
      :min="min"
      :max="max"
      :step="step"
      @pointerdown="handlePointerDown"
      @mousedown="suppressOverlayMouseDown"
      @input="emit('input', $event)"
      @change="commitDraft"
      @blur="emit('blur', $event)"
      @dblclick="resetValue"
    />
    <span class="setting-val">{{
      (digits === undefined ? value : Number(value).toFixed(digits)) + (suffix ?? "")
    }}</span>
  </span>
</template>

<style lang="scss" scoped>
.setting-ctrl {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  flex-shrink: 0;

  input[type="range"] {
    -webkit-appearance: none;
    appearance: none;
    width: 96px;
    height: 4px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.16);
    outline: none;
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid #eef2f7;
      outline-offset: 4px;
    }

    &::-webkit-slider-thumb {
      -webkit-appearance: none;
      appearance: none;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: #4c8df6;
      border: 1.5px solid #eef2f7;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.5);
      transition: transform 0.1s ease;

      &:hover {
        transform: scale(1.12);
      }
    }

    &::-moz-range-thumb {
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: #4c8df6;
      border: 1.5px solid #eef2f7;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.5);
    }
  }

  .setting-val {
    min-width: 36px;
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: #e6ebf2;
  }
}
</style>
