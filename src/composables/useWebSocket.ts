import { onMounted, ref, watch } from "vue";
import { getInitialLocale, loadLocaleMessages } from "@/utils/getInitialLocale";
import { callOverlayHandler } from "../../cactbot/resources/overlay_plugin_api";

let messageBoxModulePromise: Promise<(typeof import("element-plus"))["ElMessageBox"]> | null = null;

async function getMessageBox() {
  if (!messageBoxModulePromise) {
    messageBoxModulePromise = Promise.all([
      import("element-plus/es/components/message-box/index.mjs"),
      import("element-plus/theme-chalk/base.css"),
      import("element-plus/theme-chalk/el-message-box.css"),
      import("element-plus/theme-chalk/dark/css-vars.css"),
    ]).then(([ep]) => ep.ElMessageBox);
  }
  return messageBoxModulePromise;
}

function isIE() {
  const userAgent = window.navigator.userAgent;
  const isMSIE = userAgent.includes("MSIE "); // IE 10 及以下
  const isTrident = userAgent.includes("Trident/"); // IE 11
  return isMSIE || isTrident;
}

function addOverlayWsParam() {
  const currentUrl = window.location.href;
  const [basePart, hashPart = ""] = currentUrl.split("#");
  const [hashPath, hashQuery = ""] = hashPart.split("?");
  const searchParams = new URLSearchParams(hashQuery);
  let newHashQuery = "";
  searchParams.forEach((value, key) => {
    if (key !== "OVERLAY_WS") {
      newHashQuery += `${key}=${encodeURIComponent(value)}&`;
    }
  });
  newHashQuery += `OVERLAY_WS=ws://127.0.0.1:10501/ws`;

  let newUrl = basePart!;
  if (hashPath) {
    newUrl += `#${hashPath}`;
    if (newHashQuery) {
      newUrl += `?${newHashQuery}`;
    }
  }

  window.location.href = newUrl;
  location.reload();
}

export function useWebSocket({
  allowClose = false,
  addWsParam = true,
  allowWarning = true,
}: {
  allowClose?: boolean;
  addWsParam?: boolean;
  allowWarning?: boolean;
} = {}) {
  const wsConnected = ref(undefined as boolean | undefined);
  const userIgnoredWarning = ref(false);
  const useType = ref("overlay" as "overlay" | "websocket");
  let timer: number | null = null;

  function check() {
    Promise.race([
      callOverlayHandler({ call: "getLanguage" }),
      new Promise((_resolve, reject) => {
        setTimeout(() => {
          reject(new Error("Timeout"));
        }, 1000);
      }),
    ])
      .then(() => {
        if (timer) {
          clearTimeout(timer);
        }
        if (window.location.href.includes("OVERLAY_WS")) {
          wsConnected.value = true;
          useType.value = "websocket";
        }
      })
      .catch(() => {
        wsConnected.value = false;
        useType.value = "overlay";
      });
  }

  if (window.location.href.includes("OVERLAY_WS")) {
    timer = window.setInterval(() => {
      check();
    }, 3000);
  }

  async function handleDisconnection() {
    if (!userIgnoredWarning.value && allowWarning) {
      const [ElMessageBox, actWSMod, messages] = await Promise.all([
        getMessageBox(),
        import("@/assets/actWS.webp"),
        loadLocaleMessages(getInitialLocale()),
      ]);
      // 异步加载期间若已恢复连接则不弹窗
      if (wsConnected.value || userIgnoredWarning.value) return;

      ElMessageBox.close();

      const wsLocale = messages.websocket;
      const message = wsLocale.disconnectMsg.replace("{actWS}", actWSMod.default);
      const title = allowClose
        ? wsLocale.disconnectTitleCloseable
        : wsLocale.disconnectTitleRequired;

      ElMessageBox.alert(message, title, {
        dangerouslyUseHTMLString: true,
        closeOnClickModal: false,
        showClose: false,
        closeOnPressEscape: false,
        closeOnHashChange: false,
        showCancelButton: allowClose,
        showConfirmButton: false,
        cancelButtonText: wsLocale.ignoreWarningBtn,
        buttonSize: "small",
      }).catch(() => {
        userIgnoredWarning.value = true;
        if (timer) clearInterval(timer);
      });
    }
  }

  onMounted(() => {
    if (isIE()) {
      void Promise.all([getMessageBox(), loadLocaleMessages(getInitialLocale())]).then(
        ([ElMessageBox, messages]) => {
          void ElMessageBox.alert(
            messages.websocket.ieBrowserWarning,
            messages.websocket.ieBrowserTitle,
            {
              type: "error",
              showConfirmButton: false,
              showClose: false,
            },
          );
        },
      );
      return;
    }
    watch(wsConnected, (value) => {
      if (value) {
        if (messageBoxModulePromise) {
          void messageBoxModulePromise.then((ElMessageBox) => ElMessageBox.close());
        }
      } else {
        void handleDisconnection();
      }
    });
    if (!window.location.href.includes("OVERLAY_WS") && addWsParam) {
      addOverlayWsParam();
    }
    check();
  });

  return { wsConnected, useType };
}
