import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getRawMenuData, MENU_ORDER } from "../src/resources/menuData";
import type { Menu } from "../src/resources/menuData";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const START_MARK = "<!-- menu:start -->";
const END_MARK = "<!-- menu:end -->";
const SCREENSHOT_DIR = path.join(rootDir, "src/assets/screenshots");
const MAX_DESC_LENGTH = 140;
const SITE_ORIGIN = "https://souma-sumire.github.io";
const SITE_BASE = `${SITE_ORIGIN}/ff14-overlay-vue/`;

const PARAM_HEADER_RE =
  /(?:^|\n)(URL(?:地址[栏欄列]参[数數]说[明]?|地址[栏欄列]參數說明| Parameter Descriptions| parameters|パラメータ説明|パラメータ)\s*[:：])\s*\n?/i;

const NO_SPACE_LEAD_RE = /^[.,;:!?%)\]}）】、。，；：？！）」』（]/;

const LANGUAGES = [
  {
    lang: "zhCn",
    name: "简体中文",
    file: "README.zh-CN.md",
    tagline:
      "面向 FFXIV 的 ACT / OverlayPlugin 网页悬浮窗集合，每个悬浮窗都是可独立加入 ACT 的页面。",
    available:
      "界面提供简体中文、繁體中文、日本語、English 四种语言。翻译有误或想补其他语言，欢迎提 Issue 告知。",
  },
  {
    lang: "en",
    name: "English",
    file: "README.md",
    tagline:
      "A collection of web overlays for FFXIV, running in ACT / OverlayPlugin. Each overlay is a standalone page that can be added to ACT as a custom overlay.",
    available:
      "The interface is available in English, Japanese, Simplified Chinese and Traditional Chinese. Translation fixes and new languages are welcome; please open an issue.",
  },
  {
    lang: "ja",
    name: "日本語",
    file: "README.ja.md",
    tagline:
      "FFXIV 向けの ACT / OverlayPlugin 用ウェブオーバーレイ集です。各オーバーレイは単独のページとして ACT に追加できます。",
    available:
      "インターフェースは日本語、English、简体中文、繁體中文の 4 言語に対応しています。翻訳の誤りや追加したい言語があれば、Issue でお知らせください。",
  },
  {
    lang: "zhTw",
    name: "繁體中文",
    file: "README.zh-TW.md",
    tagline:
      "面向 FFXIV 的 ACT / OverlayPlugin 網頁懸浮窗集合，每個懸浮窗都是可獨立加入 ACT 的頁面。",
    available:
      "介面提供繁體中文、简体中文、日本語、English 四種語言。翻譯有誤或想補其他語言，歡迎提 Issue 告知。",
  },
];

interface SectionConfig {
  heading: string;
  kind: "table" | "list";
  labels?: { preview: string; name: string; desc: string };
  descSep?: string;
}

const TARGETS: {
  lang: string;
  file: string;
  overlay: SectionConfig;
  tool: SectionConfig;
  external: SectionConfig | null;
}[] = [
  {
    lang: "en",
    file: "README.md",
    overlay: {
      heading: "Overlays",
      kind: "table",
      labels: { preview: "Preview", name: "Overlay", desc: "Description" },
    },
    tool: { heading: "Web Tools", kind: "list", descSep: ": " },
    external: null,
  },
  {
    lang: "zhCn",
    file: "README.zh-CN.md",
    overlay: {
      heading: "悬浮窗",
      kind: "table",
      labels: { preview: "预览", name: "悬浮窗", desc: "说明" },
    },
    tool: { heading: "网页工具", kind: "list", descSep: "：" },
    external: { heading: "补丁与脚本", kind: "list", descSep: "：" },
  },
  {
    lang: "ja",
    file: "README.ja.md",
    overlay: {
      heading: "オーバーレイ",
      kind: "table",
      labels: { preview: "プレビュー", name: "オーバーレイ", desc: "説明" },
    },
    tool: { heading: "ウェブツール", kind: "list", descSep: "：" },
    external: null,
  },
  {
    lang: "zhTw",
    file: "README.zh-TW.md",
    overlay: {
      heading: "懸浮窗",
      kind: "table",
      labels: { preview: "預覽", name: "懸浮窗", desc: "說明" },
    },
    tool: { heading: "網頁工具", kind: "list", descSep: "：" },
    external: { heading: "補丁與腳本", kind: "list", descSep: "：" },
  },
];

function readLocale(lang: string): Record<string, unknown> {
  const file = path.join(rootDir, "src/locales", `${lang}.json`);
  return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
}

function createTranslate(dict: Record<string, unknown>) {
  return (key: string, args?: (string | number)[]) => {
    const value = key
      .split(".")
      .reduce<unknown>(
        (acc, part) =>
          acc && typeof acc === "object" ? (acc as Record<string, unknown>)[part] : undefined,
        dict,
      );
    if (typeof value !== "string") return key;
    if (!args?.length) return value;
    return value.replace(/\{(\d+)\}/g, (_, index: string) => String(args[Number(index)] ?? ""));
  };
}

function stripTag(title: string): string {
  return title.replace(/^\[[^\]]+\]\s*/, "").trim();
}

function buildLink(target: string): string {
  if (/^https?:\/\//.test(target)) return target;
  if (target.startsWith("/")) return `${SITE_ORIGIN}${target}`;
  return `${SITE_BASE}#/${target}`;
}

interface InlineToken {
  text: string;
  href?: string;
}

function tokenizeInline(html: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const anchorRe = /<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let cursor = 0;
  let match: RegExpExecArray | null = anchorRe.exec(html);

  while (match) {
    if (match.index > cursor) tokens.push({ text: html.slice(cursor, match.index) });
    tokens.push({
      text: match[2]!.replace(/<[^>]+>/g, ""),
      href: buildLink(match[1]!),
    });
    cursor = match.index + match[0].length;
    match = anchorRe.exec(html);
  }
  tokens.push({ text: html.slice(cursor) });

  return tokens
    .map((token) => ({
      ...token,
      text: token.text
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    }))
    .filter((token) => token.text);
}

function summarize(raw: string): string {
  const head = raw.split(PARAM_HEADER_RE)[0] ?? raw;
  const tokens = tokenizeInline(head);
  const parts: string[] = [];
  let budget = MAX_DESC_LENGTH;

  for (const token of tokens) {
    const separator = parts.length ? (NO_SPACE_LEAD_RE.test(token.text) ? 0 : 1) : 0;
    const room = budget - separator;
    if (room <= 0) break;

    if (token.text.length > room) {
      const cut = token.text.slice(0, room).replace(/\s+\S*$/, "");
      if (cut) parts.push(`${separator ? " " : ""}${cut}…`);
      else if (parts.length) parts[parts.length - 1] = `${parts[parts.length - 1]}…`;
      return parts.join("").trim() || "…";
    }

    budget -= token.text.length + separator;
    const text = token.href ? `[${token.text}](${token.href})` : token.text;
    parts.push(separator ? ` ${text}` : text);
  }

  return parts.join("").trim();
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

interface Row {
  name: string;
  href: string;
  desc: string;
  image?: string;
}

function renderSection(section: SectionConfig, rows: Row[]): string {
  if (!rows.length) return "";

  if (section.kind === "list") {
    const sep = section.descSep ?? ": ";
    const items = rows.map((row) => {
      const name = `[**${row.name}**](${row.href})`;
      return row.desc ? `- ${name}${sep}${row.desc}` : `- ${name}`;
    });
    return [`## ${section.heading}`, "", ...items].join("\n");
  }

  const labels = section.labels!;
  const withPreview = rows.some((row) => row.image);
  const header = withPreview
    ? `| ${labels.preview} | ${labels.name} | ${labels.desc} |\n| :--- | :--- | :--- |`
    : `| ${labels.name} | ${labels.desc} |\n| :--- | :--- |`;
  const body = rows.map((row) => {
    const cells = [`[**${escapeCell(row.name)}**](${row.href})`, escapeCell(row.desc) || "—"];
    if (withPreview) {
      cells.unshift(row.image ? `<img src="${row.image}" width="220" alt="">` : "");
    }
    return `| ${cells.join(" | ")} |`;
  });
  return [`## ${section.heading}`, "", header, ...body].join("\n");
}

function sortByMenuOrder(items: Menu[]): Menu[] {
  return [...items].sort((a, b) => {
    const indexA = MENU_ORDER.indexOf(a.title);
    const indexB = MENU_ORDER.indexOf(b.title);
    return (
      (indexA === -1 ? Number.MAX_SAFE_INTEGER : indexA) -
      (indexB === -1 ? Number.MAX_SAFE_INTEGER : indexB)
    );
  });
}

function isExternal(item: Menu): boolean {
  return /^https?:\/\//.test(item.path);
}

function buildRows(items: Menu[], t: (key: string, args?: (string | number)[]) => string): Row[] {
  return sortByMenuOrder(items).map((item) => {
    const raw = t(item.title);
    const name = isExternal(item) ? raw : stripTag(raw);
    const desc = item.comment ? summarize(t(item.comment, item.commentArgs)) : "";
    let image: string | undefined;
    if (item.src && fs.existsSync(path.join(SCREENSHOT_DIR, item.src))) {
      image = `src/assets/screenshots/${item.src}`;
    }
    return { name, href: buildLink(item.path), desc, image };
  });
}

function renderLanguageLine(currentFile: string): string {
  return LANGUAGES.map((item) =>
    item.file === currentFile ? `**${item.name}**` : `[${item.name}](${item.file})`,
  ).join(" | ");
}

function injectHeader(file: string) {
  const fullPath = path.join(rootDir, file);
  const meta = LANGUAGES.find((item) => item.file === file);
  if (!meta) throw new Error(`未在 LANGUAGES 中登记 ${file}`);

  const text = fs.readFileSync(fullPath, "utf8");
  const start = text.indexOf(START_MARK);
  if (start === -1) throw new Error(`${file} 中缺少 ${START_MARK}`);

  const title = text.slice(0, start).match(/^# .*$/m)?.[0] ?? "# ff14-overlay-vue";
  const header = [
    title,
    "",
    renderLanguageLine(file),
    "",
    meta.tagline,
    "",
    meta.available,
    "",
    "",
  ];
  const next = header.join("\n") + text.slice(start);
  if (next !== text) fs.writeFileSync(fullPath, next);
}

function inject(file: string, block: string) {
  const fullPath = path.join(rootDir, file);
  const text = fs.readFileSync(fullPath, "utf8");
  const start = text.indexOf(START_MARK);
  const end = text.indexOf(END_MARK);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`${file} 中缺少 ${START_MARK} / ${END_MARK} 标记`);
  }
  const next = `${text.slice(0, start + START_MARK.length)}\n\n${block}\n\n${text.slice(end)}`;
  if (next !== text) fs.writeFileSync(fullPath, next);
}

for (const target of TARGETS) {
  const t = createTranslate(readLocale(target.lang));
  const items = getRawMenuData(target.lang, t);
  const overlays = items.filter((item) => item.type === "悬浮窗");
  const tools = items.filter((item) => item.type !== "悬浮窗" && !isExternal(item));
  const external = items.filter((item) => item.type !== "悬浮窗" && isExternal(item));

  const block = [
    renderSection(target.overlay, buildRows(overlays, t)),
    renderSection(target.tool, buildRows(tools, t)),
    target.external ? renderSection(target.external, buildRows(external, t)) : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  inject(target.file, block);
  injectHeader(target.file);
  console.log(
    `--- ${target.file} (${target.lang}): 悬浮窗 ${overlays.length} 项，网页工具 ${tools.length} 项，补丁与脚本 ${target.external ? external.length : 0} 项`,
  );
}

const files = TARGETS.map((target) => target.file).join(" ");
execSync(`vp fmt ${files}`, {
  cwd: rootDir,
  stdio: "inherit",
});
