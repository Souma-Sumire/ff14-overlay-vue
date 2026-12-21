<script setup lang="ts">
import type { KeigennUserOptions } from "@/store/keigennRecord2";
import { computed, ref } from "vue";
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
      @pointerdown="emit('pointerdown', $event)"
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
