<script setup lang="ts">
import type { KeigennUserOptions } from "@/store/keigennRecord2";
import { resetUserOptionsByKeys, useKeigennRecord2Store } from "@/store/keigennRecord2";

type NumericOptionKey = {
  [Key in keyof KeigennUserOptions]: KeigennUserOptions[Key] extends number ? Key : never;
}[keyof KeigennUserOptions];

defineProps<{
  optionKey: NumericOptionKey;
  label: string;
  min: number;
  max: number;
  step?: number;
  digits?: number;
  suffix?: string;
}>();

const emit = defineEmits<{
  pointerdown: [event: PointerEvent];
  input: [event: Event];
  blur: [event: FocusEvent];
}>();

const store = useKeigennRecord2Store();
</script>

<template>
  <span class="setting-ctrl">
    <input
      v-model.number="store.userOptions[optionKey]"
      type="range"
      :aria-label="label"
      :min="min"
      :max="max"
      :step="step"
      @pointerdown="emit('pointerdown', $event)"
      @input="emit('input', $event)"
      @blur="emit('blur', $event)"
      @dblclick="resetUserOptionsByKeys(store.userOptions, [optionKey])"
    />
    <span class="setting-val">{{
      (digits === undefined
        ? store.userOptions[optionKey]
        : Number(store.userOptions[optionKey]).toFixed(digits)) + (suffix ?? "")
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
