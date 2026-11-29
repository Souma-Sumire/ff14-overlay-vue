<script setup lang="ts">
import type { KeigennUserOptions } from "@/store/keigennRecord2";
import { RefreshLeft } from "@element-plus/icons-vue";
import { ElIcon } from "element-plus";
import { computed } from "vue";
import { DEFAULT_USER_OPTIONS, useKeigennRecord2Store } from "@/store/keigennRecord2";

const props = defineProps<{
  label: string;
  resetKeys: (keyof KeigennUserOptions)[];
  hint?: string;
}>();

const store = useKeigennRecord2Store();
const { userOptions } = store;

const isModified = computed(() =>
  props.resetKeys.some((key) => {
    if (key === "jobOrder") return userOptions.jobOrder.length > 0;
    if (key === "jobSkillOrder") return Object.keys(userOptions.jobSkillOrder).length > 0;
    return userOptions[key] !== DEFAULT_USER_OPTIONS[key];
  }),
);

function handleReset() {
  for (const key of props.resetKeys) {
    if (key === "jobOrder") {
      userOptions.jobOrder = [];
    } else if (key === "jobSkillOrder") {
      userOptions.jobSkillOrder = {};
    } else {
      (userOptions as unknown as Record<string, unknown>)[key] = DEFAULT_USER_OPTIONS[key];
    }
  }
}
</script>

<template>
  <span class="setting-label-root" :class="{ 'has-hint': Boolean(hint) }">
    <span class="setting-label-text">{{ label }}</span>
    <span v-if="hint" class="setting-hint">{{ hint }}</span>
    <button
      type="button"
      class="setting-reset-btn"
      :class="{ 'is-visible': isModified }"
      :disabled="!isModified"
      :tabindex="isModified ? 0 : -1"
      @click.stop="handleReset"
    >
      <ElIcon :size="10">
        <RefreshLeft />
      </ElIcon>
    </button>
  </span>
</template>

<style scoped lang="scss">
.setting-label-root {
  display: inline-flex;
  align-items: center;
  gap: 0 3px;
  white-space: nowrap;
  flex-shrink: 0;

  &.has-hint {
    flex: 1;
    min-width: 0;
    flex-wrap: wrap;
    white-space: normal;
    gap: 2px 5px;
  }
}

.setting-hint {
  font-size: 10.5px;
  color: #7d8594;
}

.setting-reset-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 13px;
  height: 13px;
  margin: -1px 0;
  padding: 0;
  border: none;
  background: transparent;
  color: #8f98a6;
  border-radius: 3px;
  flex-shrink: 0;
  opacity: 0;
  pointer-events: none;
  cursor: default;
  transition:
    opacity 0.12s ease,
    background-color 0.12s ease,
    color 0.12s ease;

  :deep(.el-icon),
  :deep(svg) {
    width: 10px;
    height: 10px;
    display: block;
  }

  &.is-visible {
    opacity: 1;
    pointer-events: auto;
    cursor: pointer;

    &:hover {
      background: rgba(255, 255, 255, 0.14);
      color: #eef2f7;
    }
  }
}
</style>
