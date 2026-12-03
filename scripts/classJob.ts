import fs from "fs-extra";
import { readCsvRowsCached } from "./csvCache";
import { csvPaths } from "./paths";

type CsvRow = string[];

function getHeaderRow(rows: CsvRow[]) {
  return rows.find((row) => (row[0] ?? "").toLowerCase() === "#") ?? [];
}

function getColumnIndex(header: CsvRow, name: string) {
  return header.findIndex((col) => (col ?? "").trim() === name);
}

interface LocalizedShort {
  cn: string;
  tc: string;
  ja: string;
  en: string;
}

export interface GeneratedClassJobEntry {
  en: string;
  ja: string;
  cn: string;
  tc: string;
  abbr: string;
  simple1: LocalizedShort;
  simple2: LocalizedShort;
}

function toChineseSimple2(name: string): string {
  if (!name) return "";
  if (name === "暗黑骑士") return "暗骑";
  if (name === "暗黑騎士") return "暗騎";
  if (name === "吟游诗人") return "诗人";
  if (name === "吟遊詩人") return "詩人";
  if (name === "捕鱼人") return "捕鱼";
  return name.slice(0, 2);
}

const [cnRows, tcRows, jaRows, enRows] = await Promise.all([
  readCsvRowsCached(`${csvPaths.cn}ClassJob.csv`),
  readCsvRowsCached(`${csvPaths.tc}ClassJob.csv`),
  readCsvRowsCached(`${csvPaths.ja}ClassJob.csv`),
  readCsvRowsCached(`${csvPaths.en}ClassJob.csv`),
]);

const cnHeader = getHeaderRow(cnRows);
const tcHeader = getHeaderRow(tcRows);
const jaHeader = getHeaderRow(jaRows);
const enHeader = getHeaderRow(enRows);

const cnColId = getColumnIndex(cnHeader, "#");
const cnColName = getColumnIndex(cnHeader, "Name");
const cnColAbbr = getColumnIndex(cnHeader, "Abbreviation");
const cnColFemale = getColumnIndex(cnHeader, "NameFemale");

const tcColId = getColumnIndex(tcHeader, "#");
const tcColName = getColumnIndex(tcHeader, "Name");
const tcColFemale = getColumnIndex(tcHeader, "NameFemale");

const jaColId = getColumnIndex(jaHeader, "#");
const jaColName = getColumnIndex(jaHeader, "Name");
const jaColFemale = getColumnIndex(jaHeader, "NameFemale");

const enColId = getColumnIndex(enHeader, "#");
const enColName = getColumnIndex(enHeader, "Name");
const enColNameEn = getColumnIndex(enHeader, "NameEnglish");

const tcById = new Map(tcRows.map((r) => [r[tcColId], r]));
const jaById = new Map(jaRows.map((r) => [r[jaColId], r]));
const enById = new Map(enRows.map((r) => [r[enColId], r]));

const result: Record<string, GeneratedClassJobEntry> = {};

for (const cnRow of cnRows) {
  const id = (cnRow[cnColId] ?? "").trim();
  if (!/^\d+$/.test(id)) continue;

  const rawAbbr = (cnRow[cnColAbbr] ?? "").trim();
  if (!rawAbbr) continue;

  const jobKey = id === "0" ? "NONE" : rawAbbr;
  const tcRow = tcById.get(id);
  const jaRow = jaById.get(id);
  const enRow = enById.get(id);

  const cnName = (cnRow[cnColName] ?? "").trim() || (id === "0" ? "冒险者" : rawAbbr);
  const tcName = (tcRow?.[tcColName] ?? "").trim() || (id === "0" ? "冒險者" : cnName);
  const jaName = (jaRow?.[jaColName] ?? "").trim() || (id === "0" ? "すっぴん士" : cnName);
  const enName =
    (enRow?.[enColNameEn] ?? "").trim() ||
    (enRow?.[enColName] ?? "").trim() ||
    (id === "0" ? "Adventurer" : rawAbbr);

  const cnSimple1 = (cnRow[cnColFemale] ?? "").trim() || (id === "0" ? "冒" : cnName.slice(0, 1));
  const tcSimple1 = (tcRow?.[tcColFemale] ?? "").trim() || (id === "0" ? "冒" : tcName.slice(0, 1));
  const jaSimple1 = (jaRow?.[jaColFemale] ?? "").trim() || (id === "0" ? "冒" : jaName.slice(0, 1));

  result[jobKey] = {
    en: enName,
    ja: jaName,
    cn: cnName,
    tc: tcName,
    abbr: rawAbbr,
    simple1: {
      cn: cnSimple1,
      tc: tcSimple1,
      ja: jaSimple1,
      en: rawAbbr,
    },
    simple2: {
      cn: toChineseSimple2(cnName),
      tc: toChineseSimple2(tcName),
      ja: jaSimple1,
      en: rawAbbr,
    },
  };
}

fs.outputJsonSync("src/resources/generated/classJob.json", result, { spaces: 2 });
console.log(`Generated classJob.json (${Object.keys(result).length} jobs)`);
