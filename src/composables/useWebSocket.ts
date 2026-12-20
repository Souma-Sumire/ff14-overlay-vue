import { onMounted, onUnmounted, ref, watch } from "vue";
import { getInitialLocale, loadLocaleMessages } from "@/utils/getInitialLocale";
import {
  callOverlayHandler,
  getOverlayWsState,
  reconnectOverlayWs,
  type OverlayWsState,
} from "../../cactbot/resources/overlay_plugin_api";

export type WsFailureReason =
  | "url_invalid"
  | "mixed_content"
  | "lna_denied"
  | "wss_protocol_mismatch"
  | "connection_failed";

export interface WsUrlValidationResult {
  valid: boolean;
  protocol: "ws:" | "wss:" | null;
  hostname: string | null;
  reason?: string;
}

export interface WsFailureDiagnosis {
  code: WsFailureReason;
  wsUrl: string;
  isBrave: boolean;
  isSafari: boolean;
}

export interface WsFailureContext {
  wsUrl: string;
  pageProtocol: string;
  pageHostname?: string;
  wsState: Pick<OverlayWsState, "lastErrorName" | "lastErrorMessage" | "lastCloseCode">;
  lnaPermission: PermissionState | null;
  isBrave?: boolean;
  isSafari?: boolean;
}

export type WsChecklistStatus = "pass" | "warn" | "fail" | "todo";

export type WsChecklistItemId = "browser" | "url" | "permission" | "act" | "intercept" | "port";

export interface WsChecklistItem {
  id: WsChecklistItemId;
  status: WsChecklistStatus;
  titleKey: keyof WsLocaleMessages;
  descKey?: keyof WsLocaleMessages;
  descKeys?: (keyof WsLocaleMessages)[];
  noteKey?: keyof WsLocaleMessages;
  code?: string;
  params?: Record<string, string>;
  portValue?: string;
  showGuideImage?: boolean;
}

type LocalNetworkPermissionName = "loopback-network" | "local-network" | "local-network-access";

const DEFAULT_WS_URL = "ws://127.0.0.1:10501/ws";
const CHECK_TIMEOUT_MS = 1500;
const CHECK_INTERVAL_MS = 3000;
const HASH_RECHECK_DELAY_MS = 150;

let messageBoxModulePromise: Promise<(typeof import("element-plus"))["ElMessageBox"]> | null = null;

async function getMessageBox() {
  if (!messageBoxModulePromise) {
    messageBoxModulePromise = Promise.all([
      import("element-plus/es/components/message-box/index.mjs"),
      import("element-plus/theme-chalk/base.css"),
      import("element-plus/theme-chalk/el-message-box.css"),
      import("element-plus/theme-chalk/dark/css-vars.css"),
      import("@/styles/wsDisconnectBox.scss"),
    ]).then(([ep]) => ep.ElMessageBox);
  }
  return messageBoxModulePromise;
}

function isIE() {
  const userAgent = window.navigator.userAgent;
  return userAgent.includes("MSIE ") || userAgent.includes("Trident/");
}

function detectBrowserHints() {
  const nav = navigator as Navigator & { brave?: { isBrave?: () => Promise<boolean> } };
  const ua = nav.userAgent;
  const isBrave = Boolean(nav.brave);
  const isSafari =
    /Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Brave|Firefox|CriOS|FxiOS/i.test(ua);
  return { isBrave, isSafari };
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function parseOverlayWsUrl(hash: string, search: string): string | null {
  const hashQueryIdx = hash.indexOf("?");
  if (hashQueryIdx > -1) {
    const hashVal = new URLSearchParams(hash.slice(hashQueryIdx + 1)).get("OVERLAY_WS");
    if (hashVal !== null) return hashVal.trim();
  }
  const searchVal = new URLSearchParams(search).get("OVERLAY_WS");
  return searchVal !== null ? searchVal.trim() : null;
}

export function validateOverlayWsUrl(wsUrl: string): WsUrlValidationResult {
  const trimmed = wsUrl.trim();
  if (!trimmed) {
    return { valid: false, protocol: null, hostname: null, reason: "empty" };
  }
  if (trimmed.includes("#")) {
    return { valid: false, protocol: null, hostname: null, reason: "fragment" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, protocol: null, hostname: null, reason: "syntax" };
  }
  if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    return { valid: false, protocol: null, hostname: null, reason: "protocol" };
  }
  if (parsed.port) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return { valid: false, protocol: parsed.protocol, hostname: parsed.hostname, reason: "port" };
    }
  }
  if (parsed.pathname === "" || parsed.pathname === "/") {
    return { valid: false, protocol: parsed.protocol, hostname: parsed.hostname, reason: "path" };
  }
  return { valid: true, protocol: parsed.protocol, hostname: parsed.hostname };
}

function isLoopbackHost(hostname: string | null): boolean {
  if (!hostname) return true;
  const normalized = hostname.toLowerCase();
  return (
    normalized === "127.0.0.1" ||
    normalized === "localhost" ||
    normalized === "::1" ||
    normalized === "[::1]"
  );
}

export function classifyWsFailure(ctx: WsFailureContext): WsFailureDiagnosis {
  const validation = validateOverlayWsUrl(ctx.wsUrl);
  const base = {
    wsUrl: ctx.wsUrl,
    isBrave: Boolean(ctx.isBrave),
    isSafari: Boolean(ctx.isSafari),
  };

  if (!validation.valid || ctx.wsState.lastErrorName === "SyntaxError") {
    return { code: "url_invalid", ...base };
  }
  if (
    ctx.wsState.lastErrorName === "SecurityError" &&
    ctx.pageProtocol === "https:" &&
    validation.protocol === "ws:"
  ) {
    return { code: "mixed_content", ...base };
  }
  const skipLnaCheck = Boolean(ctx.pageHostname && isLoopbackHost(ctx.pageHostname));
  if (!skipLnaCheck && ctx.lnaPermission === "denied") {
    return { code: "lna_denied", ...base };
  }
  // prompt 是 Chromium 默认未决策态，不代表弹窗等待授权或已被拦截，不可据此误判
  if (validation.protocol === "wss:") {
    return { code: "wss_protocol_mismatch", ...base };
  }
  return { code: "connection_failed", ...base };
}

async function queryLocalNetworkPermission(hostname: string | null): Promise<{
  status: PermissionStatus | null;
  state: PermissionState | null;
}> {
  if (typeof navigator === "undefined" || !navigator.permissions?.query) {
    return { status: null, state: null };
  }

  const primaryOrder: LocalNetworkPermissionName[] = isLoopbackHost(hostname)
    ? ["loopback-network", "local-network-access"]
    : ["local-network", "local-network-access"];

  for (const name of primaryOrder) {
    try {
      // Chromium 实验/新标准权限名尚未进入所有 TypeScript DOM 定义
      const status = await navigator.permissions.query({
        name: name as PermissionName,
      });
      return { status, state: status.state };
    } catch {
      // 忽略当前浏览器不支持的权限名
    }
  }
  return { status: null, state: null };
}

export function buildWsUrlWithPort(currentWsUrl: string, port: number): string {
  try {
    const parsed = new URL(currentWsUrl.trim());
    if (parsed.protocol === "ws:" || parsed.protocol === "wss:") {
      parsed.port = String(port);
      if (!parsed.pathname || parsed.pathname === "/") {
        parsed.pathname = "/ws";
      }
      return parsed.toString();
    }
  } catch {
    // 原地址无法解析时回退到默认本机地址
  }
  return `ws://127.0.0.1:${port}/ws`;
}

export function buildPageUrlWithOverlayWs(currentUrl: string, wsUrl: string): string {
  const [basePart = "", hashPart = ""] = currentUrl.split("#");
  const [rawHashPath = "/", hashQuery = ""] = hashPart.split("?");
  const hashPath = rawHashPath || "/";
  const searchParams = new URLSearchParams(hashQuery);
  const nextParams: string[] = [];
  searchParams.forEach((value, key) => {
    if (key !== "OVERLAY_WS") {
      nextParams.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
    }
  });
  nextParams.push(`OVERLAY_WS=${wsUrl}`);
  return `${basePart}#${hashPath}?${nextParams.join("&")}`;
}

function addOverlayWsParam() {
  const currentUrl = window.location.href;
  const newUrl = buildPageUrlWithOverlayWs(currentUrl, DEFAULT_WS_URL);

  if (newUrl !== currentUrl) {
    window.location.href = newUrl;
    window.location.reload();
  }
}

type WsLocaleMessages = Awaited<ReturnType<typeof loadLocaleMessages>>["websocket"];

function formatLocaleTemplate(template: string, params?: Record<string, string>): string {
  if (!params) return template;
  let result = template;
  for (const [key, value] of Object.entries(params)) {
    result = result.replaceAll(`{${key}}`, value);
  }
  return result;
}

function parseTargetHostPort(wsUrl: string): { host: string; port: string } {
  try {
    const parsed = new URL(wsUrl.trim());
    const host = parsed.hostname || "127.0.0.1";
    const defaultPort = parsed.protocol === "wss:" ? "443" : "80";
    return { host, port: parsed.port || defaultPort };
  } catch {
    return { host: "127.0.0.1", port: "10501" };
  }
}

export function buildWsChecklist(ctx: WsFailureContext): WsChecklistItem[] {
  const validation = validateOverlayWsUrl(ctx.wsUrl);
  const skipLnaCheck = Boolean(ctx.pageHostname && isLoopbackHost(ctx.pageHostname));
  const isMixedContent =
    ctx.wsState.lastErrorName === "SecurityError" &&
    ctx.pageProtocol === "https:" &&
    validation.protocol === "ws:";
  const isUrlInvalid = !validation.valid || ctx.wsState.lastErrorName === "SyntaxError";
  const isWss = !isUrlInvalid && validation.protocol === "wss:";
  const isLnaDenied = !skipLnaCheck && ctx.lnaPermission === "denied";
  const isLnaPrompt = !skipLnaCheck && ctx.lnaPermission === "prompt";

  let browserItem: WsChecklistItem;
  if (isMixedContent) {
    browserItem = {
      id: "browser",
      status: "fail",
      titleKey: "checkBrowserMixedFail",
      descKey: "checkBrowserMixedDesc",
    };
  } else if (ctx.isSafari) {
    browserItem = {
      id: "browser",
      status: "fail",
      titleKey: "checkBrowserSafariFail",
      descKey: "checkBrowserSafariDesc",
    };
  } else if (ctx.isBrave) {
    browserItem = {
      id: "browser",
      status: "warn",
      titleKey: "checkBrowserBraveWarn",
      descKey: "checkBrowserBraveDesc",
    };
  } else {
    browserItem = {
      id: "browser",
      status: "pass",
      titleKey: "checkBrowserPass",
    };
  }

  let urlItem: WsChecklistItem;
  if (isUrlInvalid) {
    urlItem = {
      id: "url",
      status: "fail",
      titleKey: "checkUrlInvalidFail",
      descKey: "checkUrlInvalidDesc",
      code: ctx.wsUrl || "(empty)",
    };
  } else if (isWss) {
    urlItem = {
      id: "url",
      status: "warn",
      titleKey: "checkUrlWssWarn",
      descKey: "checkUrlWssDesc",
      code: ctx.wsUrl,
    };
  } else {
    urlItem = {
      id: "url",
      status: "pass",
      titleKey: "checkUrlPass",
      code: ctx.wsUrl,
    };
  }

  let permItem: WsChecklistItem;
  if (isLnaDenied) {
    permItem = {
      id: "permission",
      status: "fail",
      titleKey: "checkPermDeniedFail",
      descKey: "checkPermDeniedDesc",
    };
  } else {
    // prompt 是 Chromium 默认未决策态，保持通过并附弱提示，避免误导用户
    permItem = {
      id: "permission",
      status: "pass",
      titleKey: "checkPermPass",
      ...(isLnaPrompt ? { descKey: "checkPermPromptHint" as const } : {}),
    };
  }

  const hasHardBlocker =
    browserItem.status === "fail" || urlItem.status === "fail" || permItem.status === "fail";
  const { host, port } = parseTargetHostPort(ctx.wsUrl);
  const suggestedPort = port === "10502" ? "10503" : "10502";

  const actItem: WsChecklistItem = {
    id: "act",
    status: "todo",
    titleKey: "checkActTodo",
    descKey: "checkActDesc",
    params: { host, port },
    showGuideImage: !hasHardBlocker,
    ...(hasHardBlocker ? {} : { noteKey: "checkActRunningNote" as const }),
  };

  const interceptItem: WsChecklistItem = {
    id: "intercept",
    status: "todo",
    titleKey: "checkInterceptTodo",
    descKeys: ["checkInterceptProxy", "checkInterceptBrowser", "checkInterceptFirewall"],
    params: { host },
  };

  const portItem: WsChecklistItem = {
    id: "port",
    status: "todo",
    titleKey: "checkPortTodo",
    descKey: "checkPortDesc",
    params: { port, suggestedPort },
    portValue: port,
  };

  return [browserItem, urlItem, permItem, actItem, interceptItem, portItem];
}

function renderStatusIcon(status: WsChecklistStatus): string {
  if (status === "pass") {
    return `<svg class="ws-check-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="7" stroke="currentColor" stroke-width="1.5"/><path d="M4.8 8.2 7 10.4 11.2 5.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  if (status === "fail") {
    return `<svg class="ws-check-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="7" stroke="currentColor" stroke-width="1.5"/><path d="M5.6 5.6 10.4 10.4M10.4 5.6 5.6 10.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;
  }
  if (status === "warn") {
    return `<svg class="ws-check-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="7" stroke="currentColor" stroke-width="1.5"/><path d="M8 4.8v3.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="8" cy="11.2" r="0.9" fill="currentColor"/></svg>`;
  }
  return `<svg class="ws-check-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.5"/></svg>`;
}

function renderChecklistItemInnerHtml(
  item: WsChecklistItem,
  wsLocale: WsLocaleMessages,
  actWsImg: string,
): string {
  const titleText = escapeHtml(formatLocaleTemplate(wsLocale[item.titleKey], item.params));
  const codeHtml = item.code ? ` <code class="ws-diag-code">${escapeHtml(item.code)}</code>` : "";
  const descHtml = item.descKey
    ? `<div class="ws-check-desc">${escapeHtml(formatLocaleTemplate(wsLocale[item.descKey], item.params))}</div>`
    : "";
  const sublistHtml = item.descKeys?.length
    ? `<ul class="ws-check-sublist">${item.descKeys
        .map((key) => `<li>${escapeHtml(formatLocaleTemplate(wsLocale[key], item.params))}</li>`)
        .join("")}</ul>`
    : "";
  const imgHtml = item.showGuideImage
    ? `<img class="ws-diag-img" src="${actWsImg}" alt="ACT WSServer" draggable="false" />`
    : "";
  const noteHtml = item.noteKey
    ? `<div class="ws-check-note">${escapeHtml(formatLocaleTemplate(wsLocale[item.noteKey], item.params))}</div>`
    : "";
  const portHtml =
    item.portValue !== undefined
      ? `<div class="ws-port-row"><input type="number" min="1" max="65535" inputmode="numeric" class="ws-port-input" data-ws-port-input value="${escapeHtml(item.portValue)}" aria-label="${escapeHtml(wsLocale.checkPortApplyBtn)}" /><button type="button" class="ws-port-apply-btn" data-ws-action="apply-port">${escapeHtml(wsLocale.checkPortApplyBtn)}</button><span class="ws-port-status" data-ws-port-status aria-live="polite" hidden></span></div><div class="ws-port-error" data-ws-port-error hidden></div>`
      : "";
  return `${renderStatusIcon(item.status)}<div class="ws-check-body"><div class="ws-check-title">${titleText}${codeHtml}</div>${descHtml}${sublistHtml}${imgHtml}${noteHtml}${portHtml}</div>`;
}

export function buildChecklistHtml(
  items: WsChecklistItem[],
  wsLocale: WsLocaleMessages,
  actWsImg: string,
): string {
  const rows = items
    .map(
      (item) =>
        `<li class="ws-check-item is-${item.status}" data-ws-item-id="${item.id}">${renderChecklistItemInnerHtml(item, wsLocale, actWsImg)}</li>`,
    )
    .join("");

  return `<div class="ws-diag"><div class="ws-checklist-intro">${escapeHtml(wsLocale.checklistIntro)}</div><ul class="ws-checklist">${rows}</ul></div>`;
}

function computeShownKey(items: WsChecklistItem[]): string {
  return items
    .map(
      (item) =>
        `${item.id}:${item.status}:${item.titleKey}:${item.descKey ?? ""}:${item.descKeys?.join(",") ?? ""}:${item.noteKey ?? ""}:${item.code ?? ""}:${item.portValue ?? ""}:${item.showGuideImage ? 1 : 0}`,
    )
    .join("|");
}

function patchChecklistDom(
  box: HTMLElement,
  items: WsChecklistItem[],
  wsLocale: WsLocaleMessages,
  actWsImg: string,
  syncPortInput: boolean,
): void {
  for (const item of items) {
    const li = box.querySelector<HTMLElement>(`[data-ws-item-id="${item.id}"]`);
    if (!li) continue;
    li.className = `ws-check-item is-${item.status}`;

    if (item.id === "port") {
      const descEl = li.querySelector<HTMLElement>(".ws-check-desc");
      if (descEl && item.descKey) {
        descEl.textContent = formatLocaleTemplate(wsLocale[item.descKey], item.params);
      }
      const inputEl = li.querySelector<HTMLInputElement>("[data-ws-port-input]");
      if (
        inputEl &&
        item.portValue !== undefined &&
        (syncPortInput || document.activeElement !== inputEl)
      ) {
        inputEl.value = item.portValue;
      }
      continue;
    }

    if (item.id === "act") {
      const hasImg = Boolean(li.querySelector(".ws-diag-img"));
      if (hasImg === Boolean(item.showGuideImage)) {
        const descEl = li.querySelector<HTMLElement>(".ws-check-desc");
        if (descEl && item.descKey) {
          descEl.textContent = formatLocaleTemplate(wsLocale[item.descKey], item.params);
        }
        const noteEl = li.querySelector<HTMLElement>(".ws-check-note");
        if (noteEl && item.noteKey) {
          noteEl.textContent = formatLocaleTemplate(wsLocale[item.noteKey], item.params);
        }
        continue;
      }
    }

    li.innerHTML = renderChecklistItemInnerHtml(item, wsLocale, actWsImg);
  }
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
  let recheckTimer: number | null = null;
  let checkTimeoutTimer: number | null = null;
  let checkSeq = 0;
  let handleDisconnectSeq = 0;
  let lastShownKey = "";
  let lastObservedWsUrl = parseOverlayWsUrl(window.location.hash, window.location.search);
  let trackedPermissionStatus: PermissionStatus | null = null;
  let lastPermState: PermissionState | null = null;
  let lastLocale: WsLocaleMessages | null = null;
  let lastActWsImg = "";
  let activeDialogEl: HTMLElement | null = null;
  let portApplyTarget: string | null = null;
  let portApplyStatus: "idle" | "connecting" | "failed" = "idle";

  function clearCheckTimeout() {
    if (checkTimeoutTimer !== null) {
      window.clearTimeout(checkTimeoutTimer);
      checkTimeoutTimer = null;
    }
  }

  function getActiveDialog(): HTMLElement | null {
    if (!activeDialogEl?.isConnected) {
      activeDialogEl = null;
      return null;
    }
    const overlay = activeDialogEl.closest<HTMLElement>(".el-overlay");
    if (
      overlay &&
      (overlay.style.display === "none" ||
        overlay.classList.contains("fade-in-linear-leave-active"))
    ) {
      activeDialogEl = null;
      return null;
    }
    return activeDialogEl;
  }

  function renderPortStatus(
    box: HTMLElement | null,
    wsLocale: WsLocaleMessages | null,
    pulse = false,
  ) {
    if (!box) return;
    const statusEl = box.querySelector<HTMLElement>("[data-ws-port-status]");
    if (!statusEl) return;
    if (!wsLocale || portApplyStatus === "idle" || !portApplyTarget) {
      statusEl.hidden = true;
      statusEl.textContent = "";
      statusEl.className = "ws-port-status";
      return;
    }
    const template =
      portApplyStatus === "connecting" ? wsLocale.checkPortConnecting : wsLocale.checkPortFailed;
    statusEl.textContent = formatLocaleTemplate(template, { port: portApplyTarget });
    statusEl.className = `ws-port-status is-${portApplyStatus}`;
    statusEl.hidden = false;
    if (pulse) {
      // 强制 reflow 以重触发脉冲动画，让重复点击同一端口也有即时反馈
      void statusEl.offsetWidth;
      statusEl.classList.add("is-pulse");
    }
  }

  function stopPolling() {
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
  }

  function startPolling() {
    if (timer !== null) return;
    if (parseOverlayWsUrl(window.location.hash, window.location.search) !== null) {
      timer = window.setInterval(() => {
        check();
      }, CHECK_INTERVAL_MS);
    }
  }

  function check() {
    const seq = ++checkSeq;
    clearCheckTimeout();
    Promise.race([
      callOverlayHandler({ call: "getLanguage" }),
      new Promise((_resolve, reject) => {
        checkTimeoutTimer = window.setTimeout(() => {
          checkTimeoutTimer = null;
          reject(new Error("Timeout"));
        }, CHECK_TIMEOUT_MS);
      }),
    ])
      .then(() => {
        if (seq !== checkSeq) return;
        clearCheckTimeout();
        stopPolling();
        lastShownKey = "";
        portApplyStatus = "idle";
        portApplyTarget = null;
        const currentWsUrl = parseOverlayWsUrl(window.location.hash, window.location.search);
        wsConnected.value = true;
        useType.value = currentWsUrl !== null ? "websocket" : "overlay";
      })
      .catch(() => {
        if (seq !== checkSeq) return;
        clearCheckTimeout();
        wsConnected.value = false;
        useType.value = "overlay";
        if (portApplyStatus === "connecting") {
          portApplyStatus = "failed";
          renderPortStatus(getActiveDialog(), lastLocale);
        }
        if (!userIgnoredWarning.value && allowWarning) {
          void handleDisconnection();
        }
      });
  }

  function bindPermissionWatcher(status: PermissionStatus | null) {
    if (trackedPermissionStatus === status) return;
    if (trackedPermissionStatus) {
      trackedPermissionStatus.onchange = null;
    }
    trackedPermissionStatus = status;
    if (!status) return;
    status.onchange = () => {
      lastPermState = status.state;
      if (status.state === "granted") {
        lastShownKey = "";
        reconnectOverlayWs();
        startPolling();
        check();
      } else if (wsConnected.value === false) {
        void handleDisconnection();
      }
    };
  }

  function applyPortChange(rawPort: string, box: HTMLElement) {
    const wsLocale = lastLocale;
    const trimmed = rawPort.trim();
    const portNum = Number(trimmed);
    const errorEl = box.querySelector<HTMLElement>("[data-ws-port-error]");
    const inputEl = box.querySelector<HTMLInputElement>("[data-ws-port-input]");
    if (!/^\d+$/.test(trimmed) || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      portApplyStatus = "idle";
      portApplyTarget = null;
      renderPortStatus(box, wsLocale);
      if (errorEl) {
        errorEl.textContent = wsLocale?.checkPortInvalid ?? "";
        errorEl.hidden = !errorEl.textContent;
      }
      inputEl?.focus();
      return;
    }
    if (errorEl) {
      errorEl.textContent = "";
      errorEl.hidden = true;
    }

    const currentWsUrl =
      parseOverlayWsUrl(window.location.hash, window.location.search) ??
      getOverlayWsState().wsUrl ??
      DEFAULT_WS_URL;
    const nextWsUrl = buildWsUrlWithPort(currentWsUrl, portNum);
    const nextPageUrl = buildPageUrlWithOverlayWs(window.location.href, nextWsUrl);
    window.history.replaceState(window.history.state, "", nextPageUrl);

    lastObservedWsUrl = nextWsUrl;
    checkSeq++;
    clearCheckTimeout();
    if (recheckTimer !== null) {
      window.clearTimeout(recheckTimer);
      recheckTimer = null;
    }
    reconnectOverlayWs(nextWsUrl);

    portApplyTarget = String(portNum);
    portApplyStatus = "connecting";
    if (wsLocale) {
      const browserHints = detectBrowserHints();
      const checklist = buildWsChecklist({
        wsUrl: nextWsUrl,
        pageProtocol: window.location.protocol,
        pageHostname: window.location.hostname,
        wsState: getOverlayWsState(),
        lnaPermission: lastPermState,
        isBrave: browserHints.isBrave,
        isSafari: browserHints.isSafari,
      });
      patchChecklistDom(box, checklist, wsLocale, lastActWsImg, true);
      lastShownKey = computeShownKey(checklist);
      renderPortStatus(box, wsLocale, true);
    }

    stopPolling();
    startPolling();
    check();
  }

  function bindDialogActions(box: HTMLElement | null) {
    if (!box) return;
    activeDialogEl = box;
    if (box.dataset.wsBound === "1") return;
    box.dataset.wsBound = "1";
    box.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.closest("[data-ws-action='apply-port']")) {
        const inputEl = box.querySelector<HTMLInputElement>("[data-ws-port-input]");
        applyPortChange(inputEl?.value ?? "", box);
      }
    });
    box.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      const target = event.target;
      if (target instanceof HTMLInputElement && target.matches("[data-ws-port-input]")) {
        event.preventDefault();
        applyPortChange(target.value, box);
      }
    });
  }

  function findLatestActiveDialog(): HTMLElement | null {
    const boxes = document.querySelectorAll<HTMLElement>(".ws-disconnect-box");
    for (let i = boxes.length - 1; i >= 0; i--) {
      const box = boxes[i]!;
      const overlay = box.closest<HTMLElement>(".el-overlay");
      if (
        !overlay ||
        (overlay.style.display !== "none" &&
          !overlay.classList.contains("fade-in-linear-leave-active"))
      ) {
        return box;
      }
    }
    return null;
  }

  async function handleDisconnection() {
    if (userIgnoredWarning.value || !allowWarning) return;
    const seq = ++handleDisconnectSeq;

    const paramUrl = parseOverlayWsUrl(window.location.hash, window.location.search);
    const wsStateSnapshot = getOverlayWsState();
    const currentWsUrl = paramUrl ?? wsStateSnapshot.wsUrl ?? "";
    const validation = validateOverlayWsUrl(currentWsUrl);

    const [permResult, ElMessageBox, actWSMod, messages] = await Promise.all([
      queryLocalNetworkPermission(validation.hostname),
      getMessageBox(),
      import("@/assets/actWS.webp"),
      loadLocaleMessages(getInitialLocale()),
    ]);

    bindPermissionWatcher(permResult.status);
    lastPermState = permResult.state;
    lastLocale = messages.websocket;
    lastActWsImg = actWSMod.default;

    // 异步加载期间若已触发更新的诊断、已恢复连接或用户已忽略，则放弃本次更新
    if (seq !== handleDisconnectSeq || wsConnected.value || userIgnoredWarning.value) return;

    const browserHints = detectBrowserHints();
    const checklist = buildWsChecklist({
      wsUrl: currentWsUrl,
      pageProtocol: window.location.protocol,
      pageHostname: window.location.hostname,
      wsState: wsStateSnapshot,
      lnaPermission: permResult.state,
      isBrave: browserHints.isBrave,
      isSafari: browserHints.isSafari,
    });

    const wsLocale = messages.websocket;
    const shownKey = computeShownKey(checklist);
    const existingBox = getActiveDialog();
    if (existingBox) {
      if (shownKey !== lastShownKey) {
        patchChecklistDom(existingBox, checklist, wsLocale, actWSMod.default, false);
        lastShownKey = shownKey;
      }
      renderPortStatus(existingBox, wsLocale);
      bindDialogActions(existingBox);
      return;
    }

    lastShownKey = shownKey;
    const message = buildChecklistHtml(checklist, wsLocale, actWSMod.default);
    const title = allowClose ? wsLocale.disconnectTitleCloseable : wsLocale.disconnectTitleRequired;

    ElMessageBox.alert(message, title, {
      customClass: "ws-disconnect-box",
      autofocus: false,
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
      lastShownKey = "";
      activeDialogEl = null;
      portApplyStatus = "idle";
      portApplyTarget = null;
      stopPolling();
    });

    const mountedBox = findLatestActiveDialog();
    if (mountedBox) {
      bindDialogActions(mountedBox);
      renderPortStatus(mountedBox, wsLocale);
    } else {
      window.requestAnimationFrame(() => {
        const box = findLatestActiveDialog();
        bindDialogActions(box);
        renderPortStatus(box, wsLocale);
      });
    }
  }

  function handleHashChange() {
    const nextWsUrl = parseOverlayWsUrl(window.location.hash, window.location.search);
    if (nextWsUrl === lastObservedWsUrl) return;
    lastObservedWsUrl = nextWsUrl;
    lastShownKey = "";
    portApplyStatus = "idle";
    portApplyTarget = null;
    userIgnoredWarning.value = false;
    if (nextWsUrl !== null) {
      reconnectOverlayWs(nextWsUrl);
      const existingBox = getActiveDialog();
      if (existingBox && lastLocale) {
        const browserHints = detectBrowserHints();
        const checklist = buildWsChecklist({
          wsUrl: nextWsUrl,
          pageProtocol: window.location.protocol,
          pageHostname: window.location.hostname,
          wsState: getOverlayWsState(),
          lnaPermission: lastPermState,
          isBrave: browserHints.isBrave,
          isSafari: browserHints.isSafari,
        });
        patchChecklistDom(existingBox, checklist, lastLocale, lastActWsImg, true);
        lastShownKey = computeShownKey(checklist);
        renderPortStatus(existingBox, lastLocale);
      }
      startPolling();
      if (recheckTimer !== null) {
        window.clearTimeout(recheckTimer);
      }
      recheckTimer = window.setTimeout(() => {
        recheckTimer = null;
        check();
      }, HASH_RECHECK_DELAY_MS);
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
        lastShownKey = "";
        activeDialogEl = null;
        if (messageBoxModulePromise) {
          void messageBoxModulePromise.then((ElMessageBox) => ElMessageBox.close());
        }
      } else {
        void handleDisconnection();
      }
    });

    window.addEventListener("hashchange", handleHashChange);

    const currentWsUrl = parseOverlayWsUrl(window.location.hash, window.location.search);
    if (currentWsUrl === null && !window.OverlayPluginApi && addWsParam) {
      addOverlayWsParam();
      return;
    }

    startPolling();
    check();
  });

  onUnmounted(() => {
    stopPolling();
    checkSeq++;
    handleDisconnectSeq++;
    clearCheckTimeout();
    if (recheckTimer !== null) {
      window.clearTimeout(recheckTimer);
      recheckTimer = null;
    }
    window.removeEventListener("hashchange", handleHashChange);
    if (trackedPermissionStatus) {
      trackedPermissionStatus.onchange = null;
      trackedPermissionStatus = null;
    }
    activeDialogEl = null;
  });

  return { wsConnected, useType };
}
