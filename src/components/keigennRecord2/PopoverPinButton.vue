<script setup lang="ts">
defineProps<{
  pinned?: boolean;
}>();

const emit = defineEmits<{
  toggle: [];
}>();
</script>

<template>
  <button
    type="button"
    class="popover-pin-btn"
    :class="{ 'is-pinned': pinned }"
    :aria-pressed="Boolean(pinned)"
    :aria-label="pinned ? 'Unpin' : 'Pin'"
    @click.stop="emit('toggle')"
  >
    <svg
      v-if="pinned"
      viewBox="0 0 24 24"
      width="15"
      height="15"
      aria-hidden="true"
      class="pin-icon"
    >
      <path
        fill="currentColor"
        d="M16 3a1 1 0 0 1 0 2h-1v5l2.3 2.3a1 1 0 0 1 .2.7v1a1 1 0 0 1-1 1H13v5l-1 1.5-1-1.5v-5H7.5a1 1 0 0 1-1-1v-1a1 1 0 0 1 .2-.7L9 10V5H8a1 1 0 0 1 0-2h8z"
      />
    </svg>
    <svg
      v-else
      viewBox="0 0 24 24"
      width="15"
      height="15"
      aria-hidden="true"
      class="pin-icon is-unpinned"
    >
      <path
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        d="M8.5 4h7M10 4v6l-2.5 2.5V14h9v-1.5L14 10V4M12 14v7"
      />
    </svg>
  </button>
</template>

<style scoped lang="scss">
.popover-pin-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  flex-shrink: 0;
  color: #9ba4b2;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 3px;
  cursor: pointer;
  transition:
    color 0.12s,
    background-color 0.12s,
    border-color 0.12s,
    transform 0.12s;

  .pin-icon {
    display: block;
    transition: transform 0.12s;

    &.is-unpinned {
      transform: rotate(45deg);
    }
  }

  &:hover {
    color: #e6ebf2;
    background: rgba(255, 255, 255, 0.1);
  }

  &:active {
    transform: scale(0.92);
  }

  &.is-pinned {
    color: #88c6ff;
    background: rgba(96, 165, 250, 0.24);
    border-color: rgba(96, 165, 250, 0.55);

    &:hover {
      color: #cfe7ff;
      background: rgba(96, 165, 250, 0.32);
    }
  }
}
</style>
