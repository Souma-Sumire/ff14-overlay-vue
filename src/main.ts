import type { Component } from "vue";
import type { Lang } from "./types/lang";
import { createApp, watch } from "vue";
import { routeTitles } from "./router/titles";
import { checkReferrer } from "./utils/checkReferrer";
import { getInitialLocale, loadLocaleMessages } from "./utils/getInitialLocale";
import "./styles/common.scss";
import "virtual:uno.css";

const UNLOCKED_TEXT: Record<Lang, { text: string; topLeft: string; center: string }> = {
  zhCn: {
    text: '🔓 请调整至合适大小，随后在ACT勾选"锁定悬浮窗"以开始使用。',
    topLeft: "左上角",
    center: "中心点",
  },
  zhTw: {
    text: '🔓 請調整至合適大小，隨後在ACT勾選"鎖定懸浮窗"以開始使用。',
    topLeft: "左上角",
    center: "中心點",
  },
  en: {
    text: '🔓 Adjust size, then check "Lock Overlay" in ACT to start.',
    topLeft: "Top Left",
    center: "Center",
  },
  ja: {
    text: "🔓 適切なサイズに調整し、ACTで「レイアウトのロック」にチェックを入れて使用を開始してください。",
    topLeft: "左上",
    center: "中心",
  },
};

const ROUTER_ROUTES = new Set([
  "",
  "index",
  "startPages",
  "404",
  "keigennRecord2",
  "timelineHelp",
  "timelineSettings",
]);

const PINIA_ROUTES = new Set([
  "cactbotRuntime",
  "castingMonitor",
  "keigennRecord2",
  "keySkillTimer",
  "keySkillTimerSettings",
  "showBarrier",
  "teamWatch",
  "teamWatchSettings",
  "timeline",
  "timelineSettings",
  "zoneMacro",
]);

const I18N_ROUTES = new Set([
  "404",
  "aether",
  "cactbotRuntime",
  "castingMonitor",
  "dd",
  "enmity",
  "food",
  "keigennRecord2",
  "keySkillTimer",
  "keySkillTimerSettings",
  "lbTick",
  "lootHistory",
  "mitigationGenerator",
  "obs2",
  "radar",
  "showBarrier",
  "startPages",
  "teamWatchSettings",
  "test",
  "timelineSettings",
  "uisaveEditor",
  "zoneMacro",
]);

const pageLoaders = import.meta.glob<{ default: Component }>("./pages/**/*.vue");

function parseHashPath(): string {
  const rawHash = window.location.hash.replace(/^#/, "");
  const pathOnly = (rawHash.split("?")[0] ?? "").replace(/^\/+|\/+$/g, "");
  return pathOnly === "pt" ? "dd" : pathOnly;
}

function updateUnlockedText(lang: Lang): void {
  const dict = UNLOCKED_TEXT[lang] ?? UNLOCKED_TEXT.zhCn;
  const unlockedText = document.getElementById("unlocked-text");
  if (unlockedText) unlockedText.textContent = dict.text;
  const topLeft = document.getElementById("unlocked-top-left");
  if (topLeft) topLeft.textContent = dict.topLeft;
  const center = document.getElementById("unlocked-center");
  if (center) center.textContent = dict.center;
}

function handleError(error: Error): void {
  console.error(error);
  void Promise.all([
    import("element-plus/es/components/message/index.mjs"),
    import("element-plus/theme-chalk/base.css"),
    import("element-plus/theme-chalk/el-message.css"),
  ]).then(([{ ElMessage }]) => {
    ElMessage.error({
      dangerouslyUseHTMLString: true,
      message: `<pre style="white-space: pre-wrap;">${error.stack || error.message}</pre>`,
      duration: 5000,
      showClose: true,
    });
  });
}

async function createI18nPlugin(initialLocale: Lang) {
  const [{ createI18n }, messages] = await Promise.all([
    import("vue-i18n"),
    loadLocaleMessages(initialLocale),
  ]);
  const i18n = createI18n({
    legacy: false,
    locale: initialLocale,
    fallbackLocale: initialLocale,
    messages: { [initialLocale]: messages },
    warnHtmlMessage: false,
  });
  watch(
    () => i18n.global.locale.value,
    (lang) => updateUnlockedText(lang as Lang),
    { immediate: true },
  );
  return i18n;
}

async function bootstrap() {
  const { protocol, hostname, href } = window.location;
  const isLocal = ["localhost", "127.0.0.1", "::1"].includes(hostname);
  if (protocol === "http:" && !isLocal) {
    window.location.href = href.replace("http:", "https:");
    return;
  }

  checkReferrer();

  const initialLocale: Lang = getInitialLocale();
  updateUnlockedText(initialLocale);

  const routePath = parseHashPath();
  const pageLoader = pageLoaders[`./pages/${routePath}.vue`];
  const useFullRouter = ROUTER_ROUTES.has(routePath) || !pageLoader;

  window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
    handleError(event.reason instanceof Error ? event.reason : new Error(String(event.reason)));
  });

  if (useFullRouter) {
    const [{ default: App }, { default: router }, { createPinia }, i18n] = await Promise.all([
      import("./App.vue"),
      import("./router"),
      import("pinia"),
      createI18nPlugin(initialLocale),
    ]);
    const app = createApp(App);
    app.config.errorHandler = (err: unknown) => {
      handleError(err instanceof Error ? err : new Error(String(err)));
    };
    app.use(router);
    app.use(createPinia());
    app.use(i18n);
    app.mount("#app");
    return;
  }

  // 轻量直挂模式：仅加载当前子路由及其实际用到的插件，避免拉取 vue-router/pinia/vue-i18n 等无关依赖
  const routeName = routePath.replace(/\//g, "-");
  document.title = routeTitles.get(routeName) ?? routeName;
  document.documentElement.dataset.route = routeName;

  const [pageMod, piniaMod, i18n] = await Promise.all([
    pageLoader(),
    PINIA_ROUTES.has(routePath) ? import("pinia") : Promise.resolve(null),
    I18N_ROUTES.has(routePath) ? createI18nPlugin(initialLocale) : Promise.resolve(null),
  ]);

  const app = createApp(pageMod.default);
  app.config.errorHandler = (err: unknown) => {
    handleError(err instanceof Error ? err : new Error(String(err)));
  };
  if (piniaMod) app.use(piniaMod.createPinia());
  if (i18n) app.use(i18n);
  app.mount("#app");

  // 兜底处理手动修改地址栏 hash 路径的情况
  window.addEventListener("hashchange", () => {
    if (parseHashPath() !== routePath) {
      window.location.reload();
    }
  });
}

void bootstrap();
