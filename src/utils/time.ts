let lastFmtTotalSec = -1;
let lastFmtNeg = false;
let lastFmtStr = "00:00";

export function formatTime(seconds: number) {
  const isNegative = seconds < 0;
  const totalSeconds = Math.floor(Math.abs(seconds));
  if (totalSeconds === lastFmtTotalSec && isNegative === lastFmtNeg) {
    return lastFmtStr;
  }
  const mm = Math.floor(totalSeconds / 60);
  const ss = totalSeconds % 60;
  const str = `${isNegative ? "-" : ""}${mm < 10 ? "0" : ""}${mm}:${ss < 10 ? "0" : ""}${ss}`;
  lastFmtTotalSec = totalSeconds;
  lastFmtNeg = isNegative;
  lastFmtStr = str;
  return str;
}

// 缓存 ACT 固定 ISO-8601 时间戳（如 2026-01-15T20:14:32.1234567+08:00）的分钟基准毫秒值
let cachedMinPrefix = "";
let cachedTzSuffix = "";
let cachedTsLen = 0;
let cachedDotPos = -1;
let cachedMinBaseMs = 0;

export function parseActTimestampMs(raw: string | undefined): number {
  if (!raw) return Number.NaN;
  const len = raw.length;
  if (
    len === cachedTsLen &&
    len >= 20 &&
    raw.charCodeAt(15) === cachedMinPrefix.charCodeAt(15) &&
    raw.charCodeAt(14) === cachedMinPrefix.charCodeAt(14) &&
    raw.startsWith(cachedMinPrefix) &&
    raw.endsWith(cachedTzSuffix)
  ) {
    const s1 = raw.charCodeAt(17) - 48;
    const s2 = raw.charCodeAt(18) - 48;
    if (s1 >= 0 && s1 <= 5 && s2 >= 0 && s2 <= 9) {
      let ms = 0;
      if (cachedDotPos === 19) {
        const tzStart = len - cachedTzSuffix.length;
        const fracLen = tzStart - 20;
        const d1 = fracLen >= 1 ? raw.charCodeAt(20) - 48 : 0;
        const d2 = fracLen >= 2 ? raw.charCodeAt(21) - 48 : 0;
        const d3 = fracLen >= 3 ? raw.charCodeAt(22) - 48 : 0;
        if (d1 >= 0 && d1 <= 9 && d2 >= 0 && d2 <= 9 && d3 >= 0 && d3 <= 9) {
          ms = d1 * 100 + d2 * 10 + d3;
          return cachedMinBaseMs + (s1 * 10 + s2) * 1000 + ms;
        }
      } else {
        return cachedMinBaseMs + (s1 * 10 + s2) * 1000;
      }
    }
  }

  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return Number.NaN;

  // 若符合标准 YYYY-MM-DDTHH:mm:ss(.fff...)(Z|+HH:MM|-HH:MM)，更新分钟缓存
  if (len >= 20 && raw.charCodeAt(10) === 84 && raw.charCodeAt(16) === 58) {
    const s1 = raw.charCodeAt(17) - 48;
    const s2 = raw.charCodeAt(18) - 48;
    if (s1 >= 0 && s1 <= 5 && s2 >= 0 && s2 <= 9) {
      const dotPos = raw.charCodeAt(19) === 46 ? 19 : -1;
      let tzIdx = dotPos === 19 ? 20 : 19;
      while (tzIdx < len) {
        const c = raw.charCodeAt(tzIdx);
        if (c < 48 || c > 57) break;
        tzIdx++;
      }
      if (tzIdx < len) {
        let ms = 0;
        if (dotPos === 19) {
          const fracLen = tzIdx - 20;
          const d1 = fracLen >= 1 ? raw.charCodeAt(20) - 48 : 0;
          const d2 = fracLen >= 2 ? raw.charCodeAt(21) - 48 : 0;
          const d3 = fracLen >= 3 ? raw.charCodeAt(22) - 48 : 0;
          ms = d1 * 100 + d2 * 10 + d3;
        }
        cachedMinPrefix = raw.slice(0, 17);
        cachedTzSuffix = raw.slice(tzIdx);
        cachedTsLen = len;
        cachedDotPos = dotPos;
        cachedMinBaseMs = parsed - ((s1 * 10 + s2) * 1000 + ms);
      }
    }
  }

  return parsed;
}

export function parseTimeText(value: string): number | null {
  const match = value.trim().match(/^(\d+):([0-5]\d)$/);
  if (!match) return null;
  const mm = Number.parseInt(match[1]!, 10);
  const ss = Number.parseInt(match[2]!, 10);
  return mm * 60 + ss;
}

export function formatTimeMs(ms: number) {
  if (!Number.isFinite(ms)) return "--:--";
  const safeMs = Math.max(ms, 0);
  return formatTime(safeMs / 1000);
}

export function formatDateTime(date: Date) {
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${date.getFullYear()}/${m}/${d} ${hh}:${mm}`;
}
