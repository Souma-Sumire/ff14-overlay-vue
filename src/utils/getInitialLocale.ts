import type { Lang } from "@/types/lang";

const SUPPORTED_LOCALES = ["zhCn", "en", "ja", "zhTw"] as Lang[];

function normalizeLocale(raw?: string | null): Lang | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase().replace(/_/g, "-");
  if (!lower) return null;
  if (["zhtw", "zh-tw", "tw", "zh-hk", "hk", "zh-mo", "mo", "zh-hant", "tc"].includes(lower)) {
    return "zhTw";
  }
  if (["zhcn", "zh-cn", "cn", "zh-hans", "zh", "sc"].includes(lower)) {
    return "zhCn";
  }
  if (lower === "jp" || lower.startsWith("ja")) {
    return "ja";
  }
  if (lower.startsWith("en")) {
    return "en";
  }
  return null;
}

function getBrowserLocale(): Lang {
  const browserLangs = navigator.languages || [navigator.language];

  for (const browserLang of browserLangs) {
    const matched = normalizeLocale(browserLang);
    if (matched) return matched;
  }

  return "en";
}

function getUrlLocale(): Lang | null {
  const hashQuery = window.location.hash.split("?")[1] ?? "";
  const hashParams = new URLSearchParams(hashQuery);
  const searchParams = new URLSearchParams(window.location.search);
  return normalizeLocale(hashParams.get("lang") ?? searchParams.get("lang"));
}

function getInitialLocale(): Lang {
  const urlLang = getUrlLocale();

  if (urlLang) {
    return urlLang;
  }

  return getBrowserLocale() ?? ("zhCn" as Lang);
}

async function loadLocaleMessages(lang: Lang) {
  switch (lang) {
    case "en":
      return (await import("../locales/en.json")).default;
    case "ja":
      return (await import("../locales/ja.json")).default;
    case "zhTw":
      return (await import("../locales/zhTw.json")).default;
    case "zhCn":
    default:
      return (await import("../locales/zhCn.json")).default;
  }
}

export { getInitialLocale, getUrlLocale, loadLocaleMessages, normalizeLocale, SUPPORTED_LOCALES };
