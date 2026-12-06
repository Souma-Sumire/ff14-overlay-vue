import type { ITimelineLine } from "@/types/timeline";
import { ElMessage } from "element-plus";
import JSON5 from "json5";
import logDefinitions from "../../cactbot/resources/netlog_defs";
import Regexes from "../../cactbot/resources/regexes";

export interface TimelineParseError {
  lineNumber: number;
  text: string;
  message: string;
}

const REGEX_METHOD_ALIAS: Record<string, keyof typeof Regexes> = {
  ActorControl: "network6d",
  PlayerStats: "statChange",
  CEDirector: "ceDirector",
  RemovedCombatant: "removingCombatant",
};

const LINE_PATTERN = /^\s*(?<time>[-:：\d.]+)\s+(?<action>["'“”][^"'“”]*["'“”])(?<tail>.*)$/;

function hasBossKeyword(tail: string): boolean {
  let i = 0;
  const len = tail.length;
  while (i < len) {
    const ch = tail[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "#") break;
    if (ch === '"' || ch === "'" || ch === "“") {
      const close = ch === "“" ? "”" : ch;
      i++;
      while (i < len) {
        if (tail[i] === "\\") {
          i += 2;
          continue;
        }
        if (tail[i] === close) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === "/") {
      i++;
      while (i < len) {
        if (tail[i] === "\\") {
          i += 2;
          continue;
        }
        if (tail[i] === "/") {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === "{") {
      let depth = 1;
      i++;
      while (i < len && depth > 0) {
        if (tail[i] === "\\") {
          i += 2;
          continue;
        }
        if (tail[i] === "{") depth++;
        else if (tail[i] === "}") depth--;
        i++;
      }
      continue;
    }
    const start = i;
    while (i < len && !/[\s{}#]/.test(tail[i]!)) i++;
    if (tail.slice(start, i) === "boss") {
      return true;
    }
  }
  return false;
}

export function parseTime(time: string): number {
  const timeFormatType = time.match(/^(?<negative>-)?(?<mm>\d+):(?<ss>\d+(?:\.\d*)?)$/);
  if (timeFormatType) {
    const minutes = Number(timeFormatType.groups?.mm || "0");
    const seconds = Number(timeFormatType.groups?.ss || "0");
    const sign = timeFormatType.groups?.negative ? -1 : 1;
    return sign * (minutes * 60 + seconds);
  }
  return Number.parseFloat(time);
}

export function parseAction(text: string) {
  return text.matchAll(/<(?<name>[^<>]*?)!?>(?<repeat>~)?/g);
}

export function resolveCactbotRegexKey(eventType: string): keyof typeof Regexes | undefined {
  const key = (REGEX_METHOD_ALIAS[eventType] ??
    `${eventType.charAt(0).toLowerCase()}${eventType.slice(1)}`) as keyof typeof Regexes;
  return typeof Regexes[key] === "function" ? key : undefined;
}

export const SUPPORTED_CACTBOT_EVENT_TYPES = Object.keys(logDefinitions).filter(
  (type) => resolveCactbotRegexKey(type) !== undefined,
);

const SYNC_REGEX = new RegExp(
  `(?:[^#]*?\\s)?(?<netRegexType>${SUPPORTED_CACTBOT_EVENT_TYPES.join(
    "|",
  )})\\s*(?<netRegex>\\{.*\\})(?<args>\\s.*)?$`,
);

export async function parseTimelineWithErrors(
  rawTimeline: string,
): Promise<{ lines: ITimelineLine[]; errors: TimelineParseError[] }> {
  const total: ITimelineLine[] = [];
  const errors: TimelineParseError[] = [];
  const rawLines = rawTimeline.split(/\r?\n/);

  for (let i = 0; i < rawLines.length; i++) {
    const rawLine = rawLines[i]!;
    const match = LINE_PATTERN.exec(rawLine);
    if (!match) continue;

    let sync: RegExp | undefined;
    let onceSync = false;
    const jump = match[0].match(/(?<=jump ?)[-:：\d.]+/)?.[0];
    const normalSync = match[0].match(/(?<=sync(?:\.once)? ?\/).+(?=\/)/)?.[0];
    const normalOnce = /sync\.once/.test(match[0]);
    const windowBefore = match[0].match(/(?<=window ?)[-:：\d.]+/)?.[0];
    const windowAfter = match[0].match(/(?<=window ?[-:：\d.]+,)[-:：\d.]+/)?.[0];
    const tts = match[0].match(/ tts ?["'“”](?<tts>[^"'“”]+)["'“”]/)?.groups?.tts;
    const ttsSim = / tts(?: |$)/.test(match[0])
      ? Array.from(parseAction(match.groups?.action ?? ""), (item) => item?.groups?.name)
          .filter(Boolean)
          .join(", ")
      : undefined;
    const cactbotSync = SYNC_REGEX.exec(match[0])?.groups;
    const cactbotRegexType = cactbotSync?.netRegexType;
    let params: Record<string, any> = {};

    try {
      params = JSON5.parse(cactbotSync?.netRegex ?? "{}");
    } catch (e) {
      errors.push({
        lineNumber: i + 1,
        text: rawLine.trim(),
        message: e instanceof Error ? e.message : String(e),
      });
      continue;
    }

    Reflect.deleteProperty(params, "source");
    if (cactbotRegexType) {
      try {
        const key = resolveCactbotRegexKey(cactbotRegexType);
        if (!key) {
          throw new Error(`不支持的事件类型「${cactbotRegexType}」`);
        }
        onceSync = / once/.test(match[0]) || params.once;
        Reflect.deleteProperty(params, "once");
        const regex = Regexes[key] as (params: unknown) => RegExp;
        sync = regex({ ...params, capture: false });
      } catch (e) {
        errors.push({
          lineNumber: i + 1,
          text: rawLine.trim(),
          message: e instanceof Error ? e.message : String(e),
        });
        continue;
      }
    } else if (normalSync) {
      try {
        sync = new RegExp(normalSync);
        onceSync = normalOnce;
      } catch (e) {
        errors.push({
          lineNumber: i + 1,
          text: rawLine.trim(),
          message: e instanceof Error ? e.message : String(e),
        });
        continue;
      }
    }

    const isBoss = hasBossKeyword(match.groups?.tail ?? "") || Boolean(sync);

    total.push({
      time: parseTime(match.groups?.time ?? "0"),
      action: match.groups?.action || "",
      alertAlready: false,
      sync,
      syncOnce: onceSync,
      syncAlready: false,
      isBoss,
      show: !isBoss,
      windowBefore: Number.parseFloat(windowBefore || windowAfter || "2.5"),
      windowAfter: Number.parseFloat(windowAfter || windowBefore || "2.5"),
      jump: jump ? Number.parseFloat(jump) : undefined,
      tts: sync ? undefined : tts || ttsSim,
      lineNumber: i + 1,
    });
  }

  total.sort((a, b) => a.time - b.time);
  return { lines: total, errors };
}

export async function parseTimeline(rawTimeline: string): Promise<ITimelineLine[]> {
  const { lines, errors } = await parseTimelineWithErrors(rawTimeline);
  if (errors.length > 0) {
    const first = errors[0]!;
    ElMessage.error({
      type: "error",
      message: `第 ${first.lineNumber} 行解析失败：${first.message}`,
    });
  }
  return lines;
}
