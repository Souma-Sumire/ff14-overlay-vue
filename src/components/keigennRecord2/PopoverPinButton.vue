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
    :aria-label="pinned ? 'Close' : 'Pin'"
    @click.stop="emit('toggle')"
  >
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      aria-hidden="true"
      class="pin-icon pin-icon-body"
    >
      <path
        class="pin-path"
        d="M16 4a1 1 0 0 1 0 2h-1v4.2l2.3 2.3a1 1 0 0 1 .2.7v1a1 1 0 0 1-1 1H13v3.8l-1 1-1-1v-3.8H7.5a1 1 0 0 1-1-1v-1a1 1 0 0 1 .2-.7L9 10.2V6H8a1 1 0 0 1 0-2h8z"
      />
    </svg>
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      aria-hidden="true"
      class="pin-icon pin-icon-close"
    >
      <path
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        d="M6.5 6.5l11 11M17.5 6.5l-11 11"
      />
    </svg>
  </button>
</template>

<style scoped lang="scss">
.popover-pin-btn {
  position: relative;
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
    color 0.14s,
    background-color 0.14s,
    border-color 0.14s,
    transform 0.12s;

  .pin-icon {
    position: absolute;
    inset: 0;
    margin: auto;
    display: block;
  }

  .pin-icon-body {
    // 居中微斜置，点击时平稳扶正下沉，保持克制且不越界
    transform: rotate(30deg);
    transform-origin: center;
    opacity: 1;
    transition:
      transform 0.16s cubic-bezier(0.2, 0.8, 0.2, 1),
      fill 0.14s,
      stroke-width 0.14s;
  }

  .pin-path {
    fill: transparent;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linejoin: round;
    transition:
      fill 0.14s,
      stroke-width 0.14s;
  }

  .pin-icon-close {
    display: none;
    pointer-events: none;
  }

  &:hover {
    color: #e6ebf2;
    background: rgba(255, 255, 255, 0.1);
  }

  &:active .pin-icon-close {
    transform: scale(0.9);
  }

  &.is-pinned:active .pin-icon-body {
    transform: translateY(1px) scale(0.92);
  }

  &:not(.is-pinned):active .pin-icon-body {
    transform: rotate(30deg) scale(0.92);
  }

  &.is-pinned {
    color: #88c6ff;
    background: rgba(96, 165, 250, 0.24);
    border-color: rgba(96, 165, 250, 0.55);

    .pin-icon-body {
      // 平稳扶正并下移 1px，与叉号视觉重心对齐
      transform: translateY(1px) rotate(0deg);
    }

    .pin-path {
      fill: currentColor;
      stroke-width: 0;
    }

    &:hover {
      color: #ff9b9b;
      background: rgba(255, 82, 82, 0.18);
      border-color: rgba(255, 82, 82, 0.45);

      .pin-icon-body {
        display: none;
      }

      .pin-icon-close {
        display: block;
      }
    }
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none;

    .pin-icon,
    .pin-path {
      transition: none;
    }
  }
}
</style>
