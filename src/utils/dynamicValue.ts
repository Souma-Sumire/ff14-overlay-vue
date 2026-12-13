import type { PerformanceType } from "@/types/keigennRecord2";
import { getActionNameLite } from "@/resources/logic/actionMetaResolver";
import { getIconSrcById } from "@/utils/xivapi";
import { chineseToIcon } from "./chineseToIcon";
import { compareSame } from "./compareSaveAction";

const DYNAMIC_EXPRESSION_PATTERN = /^[\s\w=>()*+\-/.,:;<?@[\]^{}!]+$/;
const compiledExpressionCache = new Map<string, (level: number) => unknown>();
const dynamicNumberCache = new Map<string, number>();
const actionIconIdCache = new Map<number, number>();

function evaluateDynamicExpression(value: string, level: number): unknown {
  let fn = compiledExpressionCache.get(value);
  if (!fn) {
    if (!DYNAMIC_EXPRESSION_PATTERN.test(value)) throw new Error("函数表达式中的字符无效");

    // eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func
    fn = new Function("level", `return (${value})(level)`) as (level: number) => unknown;
    compiledExpressionCache.set(value, fn);
  }
  return fn(level);
}

function parseDynamicValue(value: string | number, level: number): number {
  if (typeof value === "number") return value;

  const cacheKey = `${value}\0${level}`;
  const cached = dynamicNumberCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const numericAttempt = Number(value);
  if (!Number.isNaN(numericAttempt)) {
    dynamicNumberCache.set(cacheKey, numericAttempt);
    return numericAttempt;
  }

  try {
    const result = evaluateDynamicExpression(value, level);

    if (typeof result !== "number" || !Number.isFinite(result)) {
      throw new TypeError(`Function returned non-number: ${JSON.stringify(result)}`);
    }

    dynamicNumberCache.set(cacheKey, result);
    return result;
  } catch (e) {
    console.error(`解析动态值无法处理值 "${value}":`, e);
    throw e;
  }
}

function parseDynamicPerformance(value: PerformanceType | string, level: number): PerformanceType {
  if (typeof value !== "string") return value;

  try {
    const result = evaluateDynamicExpression(value, level);
    if (!result || typeof result !== "object")
      throw new TypeError(`Function returned non-performance value: ${JSON.stringify(result)}`);
    const perf = result as Record<string, unknown>;
    if (
      typeof perf.physics !== "number" ||
      !Number.isFinite(perf.physics) ||
      typeof perf.magic !== "number" ||
      !Number.isFinite(perf.magic) ||
      typeof perf.darkness !== "number" ||
      !Number.isFinite(perf.darkness)
    ) {
      throw new TypeError(`Function returned non-performance value: ${JSON.stringify(result)}`);
    }
    return {
      physics: perf.physics,
      magic: perf.magic,
      darkness: perf.darkness,
    };
  } catch (e) {
    console.error(`解析动态 performance 无法处理值 "${value}":`, e);
    throw e;
  }
}

function idToSrc(id: number | string) {
  const numId = typeof id === "string" ? parseDynamicValue(id, 999) : id;
  let icon = actionIconIdCache.get(numId);
  if (icon === undefined) {
    const chinese = getActionNameLite(numId) || getActionNameLite(compareSame(numId));
    icon = chinese ? (chineseToIcon(chinese) ?? 0) : 0;
    actionIconIdCache.set(numId, icon);
  }
  if (!icon) return "";
  return getIconSrcById(icon);
}
export { idToSrc, parseDynamicPerformance, parseDynamicValue };
