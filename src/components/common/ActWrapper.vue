<script setup lang="ts">
import { useActReady } from "@/composables/useActReady";
import { useDemo } from "@/composables/useDemo";
import { getInitialLocale } from "@/utils/getInitialLocale";
import { useUrlSearchParams } from "@vueuse/core";

const NOT_READY_TEXT = {
  zhCn: "在 ACT 中添加本页面作为数据统计悬浮窗",
  zhTw: "請在 ACT 中新增此頁面作為資料統計懸浮窗",
  en: "Add this page as a Data Statistics Overlay in ACT",
  ja: "ACTに本ページをデータ統計オーバーレイとして追加してください",
} as const;

const params = useUrlSearchParams("hash");
const actReady = useActReady();
const demo = useDemo();
const notReadyText = NOT_READY_TEXT[getInitialLocale()] ?? NOT_READY_TEXT.zhCn;
</script>

<template>
  <div v-if="!actReady" class="act-not-ready">
    <h1>{{ notReadyText }}</h1>
  </div>
  <div
    v-show="actReady"
    :style="{
      zoom: params.scale?.toString(),
      opacity: params.opacity?.toString(),
      overflow: 'hidden',
    }"
  >
    <!-- 默认插槽内容 -->
    <slot />

    <!-- 悬浮窗未锁定时，显示的内容 -->
    <slot v-if="demo" name="readme" />
  </div>
</template>

<style scoped lang="scss">
.act-not-ready {
  position: fixed;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  background-color: rgba(0, 0, 0, 0.7);
  border: 1px solid #444;
  border-radius: 4px;
  padding: 20px;
  box-shadow: 0 0 12px rgba(0, 0, 0, 0.12);

  h1 {
    color: #eee;
    font-size: 1.2rem;
    margin: 0;
  }
}
</style>
