import type { Lang } from "@/types/lang";
import { useUrlSearchParams } from "@vueuse/core";

const SUPPORTED_LOCALES = ["zhCn", "en", "ja", "zhTw"] as Lang[];

function getBrowserLocale(): Lang {
  const browserLangs = navigator.languages || [navigator.language];

  for (const browserLang of browserLangs) {
    const lang = browserLang.toLowerCase();

    if (lang.startsWith("zh")) {
      const isTraditional = ["tw", "hk", "mo", "hant"].some((tag) => lang.includes(tag));
      return isTraditional ? "zhTw" : "zhCn";
    }
    if (lang.startsWith("ja")) return "ja";
    if (lang.startsWith("en")) return "en";
  }

  return "en";
}

function getInitialLocale(): Lang {
  const params = useUrlSearchParams("hash");
  const urlLang = params.lang?.toString();

  if (urlLang && SUPPORTED_LOCALES.includes(urlLang as Lang)) {
    return urlLang as Lang;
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

export { getInitialLocale, loadLocaleMessages, SUPPORTED_LOCALES };
