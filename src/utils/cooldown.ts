/**
 * 计算充能技能的状态
 * @param history 技能使用的历史时间戳（毫秒）
 * @param timestamp 当前时间戳（毫秒）
 * @param maxCharges 最大充能数
 * @param recastMs 复唱时间（毫秒）
 * @returns { charges: number, recastLeft: number } charges 为当前可用充能数，recastLeft 为距离下次充能完成的剩余毫秒数。
 */
export function calculateCharges(
  history: number[],
  timestamp: number,
  maxCharges: number,
  recastMs: number,
) {
  if (maxCharges <= 1) {
    const lastUse = history.length > 0 ? history.at(-1)! : -Infinity;
    const recastLeft = Math.max(0, lastUse + recastMs - timestamp);
    return {
      charges: recastLeft > 0 ? 0 : 1,
      recastLeft,
    };
  }

  // 仅关注最近 maxCharges 次使用，且无需分配临时数组
  const len = history.length;
  const start = len > maxCharges ? len - maxCharges : 0;
  let chargesReady = maxCharges - (len - start);
  let recastLeft = 0;
  let prevFreeAt = 0;

  for (let i = start; i < len; i++) {
    const usedAt = history[i]!;
    // 充能恢复是排队的：要么在上一次恢复后开始，要么在按下技能时开始
    const freeAt = (usedAt > prevFreeAt ? usedAt : prevFreeAt) + recastMs;
    prevFreeAt = freeAt;
    if (timestamp >= freeAt) {
      chargesReady++;
    } else {
      recastLeft = freeAt - timestamp;
      break;
    }
  }

  return {
    charges: chargesReady,
    recastLeft,
  };
}
