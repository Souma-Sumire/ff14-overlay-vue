import { describe, expect, it } from "vite-plus/test";
import zhCn from "@/locales/zhCn.json";
import {
  buildChecklistHtml,
  buildPageUrlWithOverlayWs,
  buildWsChecklist,
  buildWsUrlWithPort,
  classifyWsFailure,
  escapeHtml,
  parseOverlayWsUrl,
  validateOverlayWsUrl,
} from "./useWebSocket";

describe("parseOverlayWsUrl", () => {
  it("从 hash 参数中解析 OVERLAY_WS", () => {
    expect(parseOverlayWsUrl("#/timelineSettings?OVERLAY_WS=ws://127.0.0.1:10501/ws", "")).toBe(
      "ws://127.0.0.1:10501/ws",
    );
  });

  it("hash 之前存在其他查询参数时仍能正确读取 hash 中的 OVERLAY_WS", () => {
    expect(
      parseOverlayWsUrl(
        "#/timelineSettings?OVERLAY_WS=ws://127.0.0.1:10502/ws",
        "?from=bookmark&lang=zhCn",
      ),
    ).toBe("ws://127.0.0.1:10502/ws");
  });

  it("hash 中无参数时回退读取 search 中的 OVERLAY_WS", () => {
    expect(parseOverlayWsUrl("#/timelineSettings", "?OVERLAY_WS=ws://127.0.0.1:10503/ws")).toBe(
      "ws://127.0.0.1:10503/ws",
    );
  });

  it("支持 URL 编码的地址并去除首尾空白", () => {
    expect(
      parseOverlayWsUrl(
        "#/hunt?OVERLAY_WS=" + encodeURIComponent("  ws://127.0.0.1:10504/ws  "),
        "",
      ),
    ).toBe("ws://127.0.0.1:10504/ws");
  });

  it("未包含 OVERLAY_WS 时返回 null", () => {
    expect(parseOverlayWsUrl("#/timelineSettings?lang=zhCn", "?foo=bar")).toBeNull();
  });
});

describe("validateOverlayWsUrl", () => {
  it("接受标准 ws:// 地址", () => {
    expect(validateOverlayWsUrl("ws://127.0.0.1:10501/ws")).toEqual({
      valid: true,
      protocol: "ws:",
      hostname: "127.0.0.1",
    });
  });

  it("接受标准 wss:// 地址", () => {
    expect(validateOverlayWsUrl("wss://127.0.0.1:10501/ws")).toEqual({
      valid: true,
      protocol: "wss:",
      hostname: "127.0.0.1",
    });
  });

  it("拒绝缺少协议的地址", () => {
    expect(validateOverlayWsUrl("127.0.0.1:10501/ws").valid).toBe(false);
  });

  it("拒绝缺少 /ws 路径的地址", () => {
    expect(validateOverlayWsUrl("ws://127.0.0.1:10501")).toMatchObject({
      valid: false,
      reason: "path",
    });
    expect(validateOverlayWsUrl("ws://127.0.0.1:10501/")).toMatchObject({
      valid: false,
      reason: "path",
    });
  });

  it("拒绝包含 # fragment 的地址", () => {
    expect(validateOverlayWsUrl("ws://127.0.0.1:10501/ws#/timeline").valid).toBe(false);
  });

  it("拒绝非法端口", () => {
    expect(validateOverlayWsUrl("ws://127.0.0.1:99999/ws").valid).toBe(false);
  });
});

describe("classifyWsFailure", () => {
  const emptyState = {
    lastErrorName: null,
    lastErrorMessage: null,
    lastCloseCode: null,
  };

  it("优先识别 URL 格式错误", () => {
    const res = classifyWsFailure({
      wsUrl: "ws://127.0.0.1:10501",
      pageProtocol: "https:",
      wsState: emptyState,
      lnaPermission: "denied",
    });
    expect(res.code).toBe("url_invalid");
  });

  it("识别 HTTPS 下 ws:// 被 SecurityError 拦截的混合内容错误", () => {
    const res = classifyWsFailure({
      wsUrl: "ws://127.0.0.1:10501/ws",
      pageProtocol: "https:",
      wsState: { ...emptyState, lastErrorName: "SecurityError" },
      lnaPermission: null,
    });
    expect(res.code).toBe("mixed_content");
  });

  it("识别浏览器本地网络访问权限被拒绝", () => {
    const res = classifyWsFailure({
      wsUrl: "ws://127.0.0.1:10501/ws",
      pageProtocol: "https:",
      wsState: emptyState,
      lnaPermission: "denied",
    });
    expect(res.code).toBe("lna_denied");
  });

  it("公网 HTTPS 页面下 prompt 不误判为权限错误，仍保留协议诊断", () => {
    const wsRes = classifyWsFailure({
      wsUrl: "ws://127.0.0.1:10501/ws",
      pageProtocol: "https:",
      pageHostname: "souma.diemoe.net",
      wsState: emptyState,
      lnaPermission: "prompt",
    });
    expect(wsRes.code).toBe("connection_failed");

    const wssRes = classifyWsFailure({
      wsUrl: "wss://127.0.0.1:10501/ws",
      pageProtocol: "https:",
      pageHostname: "souma.diemoe.net",
      wsState: emptyState,
      lnaPermission: "prompt",
    });
    expect(wssRes.code).toBe("wss_protocol_mismatch");
  });

  it("本地回环页面即使权限为 denied 也不误判为 lna_denied", () => {
    const res = classifyWsFailure({
      wsUrl: "ws://127.0.0.1:10501/ws",
      pageProtocol: "http:",
      pageHostname: "localhost",
      wsState: emptyState,
      lnaPermission: "denied",
    });
    expect(res.code).toBe("connection_failed");
  });

  it("识别 wss:// 协议不匹配风险", () => {
    const res = classifyWsFailure({
      wsUrl: "wss://127.0.0.1:10501/ws",
      pageProtocol: "https:",
      wsState: emptyState,
      lnaPermission: "granted",
    });
    expect(res.code).toBe("wss_protocol_mismatch");
  });

  it("兜底返回 connection_failed 并透传浏览器提示标记", () => {
    const res = classifyWsFailure({
      wsUrl: "ws://127.0.0.1:10501/ws",
      pageProtocol: "https:",
      wsState: emptyState,
      lnaPermission: null,
      isBrave: true,
      isSafari: false,
    });
    expect(res).toEqual({
      code: "connection_failed",
      wsUrl: "ws://127.0.0.1:10501/ws",
      isBrave: true,
      isSafari: false,
    });
  });
});

describe("escapeHtml", () => {
  it("转义 HTML 特殊字符与引号", () => {
    expect(escapeHtml(`<script>alert("x"&'y')</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;&amp;&#39;y&#39;)&lt;/script&gt;",
    );
  });
});

describe("buildWsChecklist", () => {
  const emptyState = {
    lastErrorName: null,
    lastErrorMessage: null,
    lastCloseCode: null,
  };

  it("常规 Chrome HTTPS 且权限为 prompt 时前 3 项通过并显示 ACT 指引图", () => {
    const items = buildWsChecklist({
      wsUrl: "ws://127.0.0.1:10501/ws",
      pageProtocol: "https:",
      pageHostname: "souma.diemoe.net",
      wsState: emptyState,
      lnaPermission: "prompt",
    });

    expect(items.map((i) => [i.id, i.status])).toEqual([
      ["browser", "pass"],
      ["url", "pass"],
      ["permission", "pass"],
      ["act", "todo"],
      ["intercept", "todo"],
      ["port", "todo"],
    ]);
    expect(items[2]?.descKey).toBe("checkPermPromptHint");
    expect(items[3]?.params).toEqual({ host: "127.0.0.1", port: "10501" });
    expect(items[3]?.showGuideImage).toBe(true);
    expect(items[3]?.noteKey).toBe("checkActRunningNote");
    expect(items[4]?.descKeys).toEqual([
      "checkInterceptProxy",
      "checkInterceptBrowser",
      "checkInterceptFirewall",
    ]);
    expect(items[5]?.portValue).toBe("10501");
    expect(items[5]?.params).toEqual({ port: "10501", suggestedPort: "10502" });
  });

  it("自定义端口时动态带入目标 host、port 与建议端口", () => {
    const items = buildWsChecklist({
      wsUrl: "ws://127.0.0.1:10502/ws",
      pageProtocol: "https:",
      pageHostname: "souma.diemoe.net",
      wsState: emptyState,
      lnaPermission: "granted",
    });

    expect(items[2]?.descKey).toBeUndefined();
    expect(items[3]?.params).toEqual({ host: "127.0.0.1", port: "10502" });
    expect(items[4]?.params).toEqual({ host: "127.0.0.1" });
    expect(items[5]?.portValue).toBe("10502");
    expect(items[5]?.params).toEqual({ port: "10502", suggestedPort: "10503" });
  });

  it("权限被明确拒绝时标红并隐藏指引图", () => {
    const items = buildWsChecklist({
      wsUrl: "ws://127.0.0.1:10501/ws",
      pageProtocol: "https:",
      pageHostname: "souma.diemoe.net",
      wsState: emptyState,
      lnaPermission: "denied",
    });

    expect(items[2]).toMatchObject({
      id: "permission",
      status: "fail",
      titleKey: "checkPermDeniedFail",
    });
    expect(items[3]?.showGuideImage).toBe(false);
  });

  it("URL 格式错误时标红附带原地址并隐藏指引图", () => {
    const items = buildWsChecklist({
      wsUrl: "ws://127.0.0.1:10501",
      pageProtocol: "https:",
      pageHostname: "souma.diemoe.net",
      wsState: emptyState,
      lnaPermission: "granted",
    });

    expect(items[1]).toMatchObject({
      id: "url",
      status: "fail",
      code: "ws://127.0.0.1:10501",
    });
    expect(items[3]?.showGuideImage).toBe(false);
  });

  it("wss:// 地址标记为警告但仍保留指引图", () => {
    const items = buildWsChecklist({
      wsUrl: "wss://127.0.0.1:10501/ws",
      pageProtocol: "https:",
      pageHostname: "souma.diemoe.net",
      wsState: emptyState,
      lnaPermission: "granted",
    });

    expect(items[1]).toMatchObject({
      id: "url",
      status: "warn",
      titleKey: "checkUrlWssWarn",
      code: "wss://127.0.0.1:10501/ws",
    });
    expect(items[3]?.showGuideImage).toBe(true);
  });

  it("Safari 与混合内容阻断标红且隐藏指引图，Brave 仅警告并保留指引图", () => {
    const safariItems = buildWsChecklist({
      wsUrl: "ws://127.0.0.1:10501/ws",
      pageProtocol: "https:",
      pageHostname: "souma.diemoe.net",
      wsState: emptyState,
      lnaPermission: null,
      isSafari: true,
    });
    expect(safariItems[0]).toMatchObject({
      status: "fail",
      titleKey: "checkBrowserSafariFail",
    });
    expect(safariItems[3]?.showGuideImage).toBe(false);

    const mixedItems = buildWsChecklist({
      wsUrl: "ws://127.0.0.1:10501/ws",
      pageProtocol: "https:",
      pageHostname: "souma.diemoe.net",
      wsState: { ...emptyState, lastErrorName: "SecurityError" },
      lnaPermission: null,
    });
    expect(mixedItems[0]).toMatchObject({
      status: "fail",
      titleKey: "checkBrowserMixedFail",
    });
    expect(mixedItems[3]?.showGuideImage).toBe(false);

    const braveItems = buildWsChecklist({
      wsUrl: "ws://127.0.0.1:10501/ws",
      pageProtocol: "https:",
      pageHostname: "souma.diemoe.net",
      wsState: emptyState,
      lnaPermission: null,
      isBrave: true,
    });
    expect(braveItems[0]).toMatchObject({
      status: "warn",
      titleKey: "checkBrowserBraveWarn",
    });
    expect(braveItems[3]?.showGuideImage).toBe(true);
  });
});

describe("buildWsUrlWithPort", () => {
  it("保留原合法协议与主机并替换端口", () => {
    expect(buildWsUrlWithPort("ws://127.0.0.1:10501/ws", 10502)).toBe("ws://127.0.0.1:10502/ws");
    expect(buildWsUrlWithPort("wss://192.168.1.2:10501/ws", 10503)).toBe(
      "wss://192.168.1.2:10503/ws",
    );
  });

  it("补全缺失路径并在原地址非法时回退默认本机地址", () => {
    expect(buildWsUrlWithPort("ws://127.0.0.1:10501", 10502)).toBe("ws://127.0.0.1:10502/ws");
    expect(buildWsUrlWithPort("not-a-url", 10502)).toBe("ws://127.0.0.1:10502/ws");
  });
});

describe("buildPageUrlWithOverlayWs", () => {
  it("替换 hash 中的 OVERLAY_WS 并保留其他查询参数", () => {
    expect(
      buildPageUrlWithOverlayWs(
        "https://souma.diemoe.net/ff14-overlay-vue/#/timelineSettings?lang=zhCn&OVERLAY_WS=ws://127.0.0.1:10501/ws",
        "ws://127.0.0.1:10502/ws",
      ),
    ).toBe(
      "https://souma.diemoe.net/ff14-overlay-vue/#/timelineSettings?lang=zhCn&OVERLAY_WS=ws://127.0.0.1:10502/ws",
    );
  });

  it("原 hash 无参数时直接追加 OVERLAY_WS", () => {
    expect(
      buildPageUrlWithOverlayWs(
        "https://souma.diemoe.net/ff14-overlay-vue/#/timelineSettings",
        "ws://127.0.0.1:10502/ws",
      ),
    ).toBe(
      "https://souma.diemoe.net/ff14-overlay-vue/#/timelineSettings?OVERLAY_WS=ws://127.0.0.1:10502/ws",
    );
  });
});

describe("buildChecklistHtml", () => {
  const emptyState = {
    lastErrorName: null,
    lastErrorMessage: null,
    lastCloseCode: null,
  };

  it("生成带 item-id 和内联端口状态节点，并随端口更新文案", () => {
    const items = buildWsChecklist({
      wsUrl: "ws://127.0.0.1:10502/ws",
      pageProtocol: "https:",
      pageHostname: "souma.diemoe.net",
      wsState: emptyState,
      lnaPermission: "granted",
    });

    const html = buildChecklistHtml(items, zhCn.websocket, "/actWS.webp");
    expect(html).toContain('data-ws-item-id="browser"');
    expect(html).toContain('data-ws-item-id="act"');
    expect(html).toContain('data-ws-item-id="port"');
    expect(html).toContain("data-ws-port-status");
    expect(html).toContain('value="10502"');
    expect(html).toContain("10503");
  });
});
