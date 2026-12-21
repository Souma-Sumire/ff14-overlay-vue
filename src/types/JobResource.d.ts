export type CooldownReduceCallback = (
  characterId: string,
  skillId: number,
  amountMs: number,
) => void;

export interface ResourceTracker {
  /** 重置所有角色的数据，通常在团灭或战斗切换时调用 */
  reset: () => void;
  /** 处理日志行，用于模拟量谱变化 */
  processLine: (
    type: string,
    splitLine: string[],
    cooldownTracker?: Record<string, Record<number, number[]>>,
    timestamp?: number,
    onCooldownReduce?: CooldownReduceCallback,
  ) => void;
  /** 更新角色 ID 列表，用于内存优化和更精确的追踪 */
  updateTrackedPlayers: (playerIds: string[]) => void;
  /** 获取指定角色的当前资源量（如层数、忠义值等） */
  getResource: (characterId: string) => number | undefined;
  /** 语义化事件入口：供无 splitLine 的解析引擎零切片直达调用 */
  onAbility?: (sourceId: string, abilityId: number, timestamp: number, currentMp?: number) => void;
  onGainEffect?: (
    targetId: string,
    effectId: number,
    timestamp: number,
    durationMs: number,
  ) => void;
  onLoseEffect?: (
    targetId: string,
    effectId: number,
    timestamp: number,
    cooldownTracker?: Record<string, Record<number, number[]>>,
    onCooldownReduce?: CooldownReduceCallback,
  ) => void;
  onMpUpdate?: (targetId: string, currentMp: number) => void;
  onDeath?: (targetId: string) => void;
  onCombat?: (inCombat: boolean, timestamp: number) => void;
  onTick?: (
    timestamp: number,
    cooldownTracker?: Record<string, Record<number, number[]>>,
    onCooldownReduce?: CooldownReduceCallback,
  ) => void;
  /** 获取状态版本号，用于在量谱变化时按需记录快照 */
  getStateVersion?: () => number;
  /** 导出当前追踪角色的状态用于惰性快照回放 */
  exportTrackedState?: () => {
    resources?: Record<string, number>;
    schRecitation?: Record<string, boolean>;
    schLastRecitationUsed?: Record<string, number>;
  };
  /** [可选] 将当前追踪角色的资源直接填满（用于 debug） */
  fill?: () => void;
  /**
   * [可选] 判定特定技能是否可用。
   * 默认逻辑为 (resource >= cost)，如果有特殊 Buff（如秘策）免消耗逻辑，需在此实现。
   */
  isReady?: (characterId: string, skillId: number, cost: number) => boolean;
  /**
   * [可选] 为技能图标提供额外的文字显示（如显示秘策的剩余 CD）。
   * @param allCooldowns 该角色当前所有追踪技能的 CD 历史记录
   */
  getExtraText?: (
    characterId: string,
    skillId: number,
    timestamp: number,
    allCooldowns: Record<number, number[]>,
  ) => string;
}
