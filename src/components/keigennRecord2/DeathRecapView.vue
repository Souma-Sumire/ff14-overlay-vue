<script setup lang="ts">
import type {
  DeathRecapRow,
  DeathRecapStatusHint,
  DeathRecapSummary,
  Status,
} from "@/types/keigennRecord2";
import { useLang } from "@/composables/useLang";

defineProps<{
  summary: DeathRecapSummary;
  rows: DeathRecapRow[];
  pinned?: boolean;
  hoveredStatus?: DeathRecapStatusHint | null;
}>();

const emit = defineEmits<{
  close: [];
  hoverStatus: [keigenn: DeathRecapRow["keigenns"][number], raw?: Status];
  leaveStatus: [];
  imgError: [e: Event];
}>();

const { t } = useLang();
</script>

<template>
  <div class="death-recap-popover">
    <div class="recap-summary-bar">
      <span v-if="summary.time" class="recap-time">{{ summary.time }}</span>
      <span class="recap-target">{{ summary.target }}</span>
      <span v-if="summary.maxHpText" class="recap-max-hp">{{ summary.maxHpText }}</span>
      <span v-if="summary.overkillText" class="recap-overkill-tag">{{ summary.overkillText }}</span>
      <button v-if="pinned" type="button" class="recap-close-btn" @click="emit('close')">×</button>
    </div>

    <div v-if="hoveredStatus" class="recap-status-hint">
      <img
        v-if="hoveredStatus.src"
        :src="hoveredStatus.src"
        class="recap-status-hint-icon"
        @error="emit('imgError', $event)"
      />
      <span class="recap-status-hint-name">{{ hoveredStatus.name }}</span>
      <span v-if="hoveredStatus.source || hoveredStatus.duration" class="recap-status-hint-sub">
        {{ hoveredStatus.source }}{{ hoveredStatus.source && hoveredStatus.duration ? " · " : ""
        }}{{ hoveredStatus.duration ? `${hoveredStatus.duration}s` : "" }}
      </span>
    </div>

    <div v-if="rows.length > 0" class="recap-table">
      <div class="recap-header">
        <span>{{ t("keigennRecord.time") }}</span>
        <span class="align-right">HP</span>
        <span class="align-right">{{ t("keigennRecord.amount") }}</span>
        <span>{{ t("keigennRecord.action") }}</span>
        <span>{{ t("keigennRecord.keigenns") }}</span>
      </div>
      <div
        v-for="row in rows"
        :key="row.key"
        class="recap-row"
        :class="{ 'is-kill-blow': row.isKillBlow }"
      >
        <span class="time">{{ row.timeStr }}</span>
        <div class="hp-cell align-right">
          <div class="hp-cell-inner">
            <span class="hp-value">{{ row.hpStr }}</span>
            <div class="hp-shield-bar">
              <div
                class="hp-segment"
                :class="{ 'is-low': row.hpPercent <= 25 }"
                :style="{ width: `${row.hpPercent}%` }"
              />
              <div
                v-if="row.shieldBar > 0"
                class="shield-segment"
                :style="{ width: `${row.shieldBar}%` }"
              />
            </div>
          </div>
        </div>
        <span class="amount-cell align-right" :class="row.amountClass">
          {{ row.amountStr }}
        </span>
        <div class="ability-cell">
          <div class="ability-content">
            <img
              v-if="row.iconSrc"
              :src="row.iconSrc"
              class="ability-icon"
              @error="emit('imgError', $event)"
            />
            <span class="ability-name">{{ row.actionCN }}</span>
          </div>
        </div>
        <div class="status-cell">
          <div class="status-content">
            <div
              v-for="(k, idx) in row.keigenns"
              :key="idx"
              class="status-wrapper"
              @mouseenter="emit('hoverStatus', k, row.rawKeigenns?.[idx])"
              @mouseleave="emit('leaveStatus')"
            >
              <div class="status" :data-duration="k.duration" :class="{ 'is-pov': k.isPov }">
                <img
                  :src="k.src"
                  class="status-icon"
                  :class="k.usefulClass"
                  @error="emit('imgError', $event)"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div v-else class="recap-empty">
      {{ t("keigennRecord.recapNoRecords") }}
    </div>
  </div>
</template>

<style scoped lang="scss">
.death-recap-popover {
  display: flex;
  flex-direction: column;
  max-width: calc(100vw - 24px);

  .recap-summary-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 4px 4px;
    margin-bottom: 2px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.14);
    font-size: 11px;

    .recap-time {
      color: #8f98a6;
      font-size: 10.5px;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .recap-target {
      font-weight: 600;
      color: #88c6ff;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 140px;
    }

    .recap-max-hp {
      color: #8f98a6;
      font-size: 10.5px;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .recap-overkill-tag {
      margin-left: auto;
      font-size: 10.5px;
      font-weight: 600;
      color: #ff7878;
      white-space: nowrap;
    }

    .recap-close-btn {
      margin-left: 4px;
      padding: 0 4px;
      height: 16px;
      line-height: 14px;
      font-size: 12px;
      color: #9ba4b2;
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 2px;
      cursor: pointer;

      &:hover {
        color: #fff;
        background: rgba(255, 255, 255, 0.14);
      }
    }
  }

  .recap-status-hint {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 3px 5px;
    margin-bottom: 3px;
    background: rgba(255, 255, 255, 0.05);
    border-left: 2px solid #60a5fa;
    font-size: 11px;

    .recap-status-hint-icon {
      width: 12px;
      height: 16px;
      object-fit: cover;
      flex-shrink: 0;
    }

    .recap-status-hint-name {
      color: #e6ebf2;
      font-weight: 600;
      white-space: nowrap;
    }

    .recap-status-hint-sub {
      color: #9ba4b2;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  }

  .recap-empty {
    padding: 8px 6px;
    font-size: 11px;
    color: #8f98a6;
    text-align: center;
    white-space: nowrap;
  }

  .recap-table {
    display: table;
    width: auto;
    border-collapse: collapse;
  }

  .recap-header,
  .recap-row {
    display: table-row;
  }

  .recap-header > span {
    display: table-cell;
    padding: 2px 5px;
    font-weight: 600;
    font-size: 11px;
    color: #9ba4b2;
    text-align: left;
    border-bottom: 1px solid rgba(255, 255, 255, 0.12);
    white-space: nowrap;

    &.align-right,
    &:nth-child(1),
    &:nth-child(2),
    &:nth-child(3) {
      text-align: right;
    }
  }

  .recap-row {
    font-size: 11.5px;
    line-height: normal;
    background-color: transparent;

    & > * {
      display: table-cell;
      padding: 2px 5px;
      vertical-align: middle;
      border-bottom: 1px solid rgba(255, 255, 255, 0.06);
      white-space: nowrap;
    }

    &.is-kill-blow {
      background: rgba(255, 82, 82, 0.14);
    }

    &.is-kill-blow > *:first-child {
      position: relative;
    }

    &.is-kill-blow > *:first-child::before {
      content: "";
      position: absolute;
      left: 0;
      top: 0;
      bottom: 0;
      width: 2px;
      background-color: #ff5252;
    }

    .align-right {
      text-align: right;
    }

    .time {
      color: #8f98a6;
      font-variant-numeric: tabular-nums;
      font-size: 11px;
      text-align: right;
    }

    .hp-cell {
      color: #a6b0bf;
      font-variant-numeric: tabular-nums;
      font-size: 11px;

      .hp-cell-inner {
        display: inline-flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 2px;
        width: 100%;
        min-width: 48px;
      }

      .hp-value {
        line-height: 1.1;
      }

      .hp-shield-bar {
        width: 100%;
        height: 2px;
        border-radius: 1px;
        background: rgba(255, 255, 255, 0.12);
        overflow: hidden;
        display: flex;

        .hp-segment {
          height: 100%;
          background: #4caf50;

          &.is-low {
            background: #ff5252;
          }
        }

        .shield-segment {
          height: 100%;
          background: #f5b731;
        }
      }
    }

    .amount-cell {
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      font-size: 11px;
      text-align: right;

      &.is-heal {
        color: #4caf50;
      }

      &.is-damage {
        color: #ff6b6b;
      }
    }

    .ability-cell {
      .ability-content {
        display: flex;
        align-items: center;

        .ability-icon {
          width: 14px;
          height: 14px;
          object-fit: cover;
          margin-right: 4px;
          flex-shrink: 0;
        }

        .ability-name {
          white-space: nowrap;
          color: #7cc4ff;
          font-weight: 500;
          font-size: 11px;
          max-width: 9em;
          overflow: hidden;
          text-overflow: ellipsis;
        }
      }
    }

    .status-cell {
      padding: 0 3px;

      .status-content {
        display: flex;
        column-gap: 0px;
        row-gap: 0px;
        flex-wrap: nowrap;
        align-items: center;
      }

      .status-wrapper {
        display: flex;
        padding: 0;
      }

      .status {
        height: 17px;
        position: relative;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: visible;

        &::after {
          content: attr(data-duration);
          position: absolute;
          bottom: -4px;
          left: 50%;
          transform: translateX(-50%) scale(0.7);
          transform-origin: center bottom;
          font-family:
            system-ui,
            -apple-system,
            sans-serif;
          font-size: 10px;
          font-weight: 700;
          font-variant-numeric: tabular-nums;
          line-height: 1;
          color: #fff;
          white-space: nowrap;
          text-align: center;
          text-shadow:
            -1px -1px 0 #000,
            1px -1px 0 #000,
            -1px 1px 0 #000,
            1px 1px 0 #000;
          z-index: 10;
          pointer-events: none;
          padding: 0;
        }

        &.is-pov::after {
          color: #69f0ae;
        }
      }

      .status-icon {
        display: block;
        width: 13px;
        height: 17px;
        object-fit: cover;
      }
    }
  }
}
</style>
