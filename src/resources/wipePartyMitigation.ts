/**
 * 团灭摘要用的 PvE 团队减伤状态分类（可人工审阅）。
 *
 * 只收录“对全队或敌方生效、会让该次伤害变小”的状态：
 * - party：施加在队员身上的团队减伤
 * - enemy：施加在敌人身上的减伤 debuff（雪仇、牵制、昏乱、武装解除）
 * - shield：团队盾，只单独列出，不计入团减数量，也不反推盾值
 *
 * keigennSkillResource 里的 scope: "party" 还包含无敌、即刻咏唱等，不能当白名单用。
 * 个人减伤、格挡/招架、易伤、无敌、深层迷宫专用状态都不在此表。
 *
 * physics / magic：该状态是否对物理 / 魔法伤害生效（数值与 resources/keigenn.ts 的 performance < 1 一致）。
 * actions：施放后会给出该状态的技能 ID（用于“预计已转好”的匹配）；为空表示没有可追踪的直接来源。
 */
export type PartyMitigationKind = "party" | "enemy" | "shield";

export interface PartyMitigationEntry {
  statusId: number;
  name: string;
  kind: PartyMitigationKind;
  physics: boolean;
  magic: boolean;
  actions: number[];
}

export const PARTY_MITIGATIONS: readonly PartyMitigationEntry[] = [
  // 坦克
  { statusId: 1176, name: "武装戍卫", kind: "party", physics: true, magic: true, actions: [7385] },
  { statusId: 1894, name: "暗黑布道", kind: "party", physics: true, magic: true, actions: [16471] },
  { statusId: 1839, name: "光之心", kind: "party", physics: true, magic: true, actions: [16160] },
  // 治疗
  { statusId: 1873, name: "节制", kind: "party", physics: true, magic: true, actions: [16536] },
  { statusId: 299, name: "野战治疗阵", kind: "party", physics: true, magic: true, actions: [188] },
  {
    statusId: 317,
    name: "异想的幻光",
    kind: "party",
    physics: false,
    magic: true,
    actions: [16538],
  },
  { statusId: 1875, name: "炽天的幻光", kind: "party", physics: false, magic: true, actions: [] },
  {
    statusId: 2711,
    name: "疾风怒涛之计",
    kind: "party",
    physics: true,
    magic: true,
    actions: [25868],
  },
  { statusId: 849, name: "命运之轮", kind: "party", physics: true, magic: true, actions: [3613] },
  { statusId: 3896, name: "太阳星座", kind: "party", physics: true, magic: true, actions: [37031] },
  { statusId: 2618, name: "坚角清汁", kind: "party", physics: true, magic: true, actions: [24298] },
  { statusId: 3003, name: "整体论", kind: "party", physics: true, magic: true, actions: [24310] },
  // 远敏 / 法系
  { statusId: 1934, name: "行吟", kind: "party", physics: true, magic: true, actions: [7405] },
  { statusId: 1951, name: "策动", kind: "party", physics: true, magic: true, actions: [16889] },
  {
    statusId: 1826,
    name: "防守之桑巴",
    kind: "party",
    physics: true,
    magic: true,
    actions: [16012],
  },
  { statusId: 2707, name: "抗死", kind: "party", physics: false, magic: true, actions: [25857] },
  // 敌方 debuff
  { statusId: 1193, name: "雪仇", kind: "enemy", physics: true, magic: true, actions: [7535] },
  { statusId: 1195, name: "牵制", kind: "enemy", physics: true, magic: true, actions: [7549] },
  { statusId: 1203, name: "昏乱", kind: "enemy", physics: true, magic: true, actions: [7560] },
  { statusId: 860, name: "武装解除", kind: "enemy", physics: true, magic: true, actions: [2887] },
  // 团队盾（单列）
  { statusId: 1362, name: "圣光幕帘", kind: "shield", physics: true, magic: true, actions: [3540] },
  { statusId: 1457, name: "摆脱", kind: "shield", physics: true, magic: true, actions: [7388] },
  { statusId: 297, name: "鼓舞", kind: "shield", physics: true, magic: true, actions: [] },
  { statusId: 1921, name: "中间学派", kind: "shield", physics: true, magic: true, actions: [] },
  { statusId: 3365, name: "整体盾", kind: "shield", physics: true, magic: true, actions: [] },
  { statusId: 2609, name: "均衡预后", kind: "shield", physics: true, magic: true, actions: [] },
  { statusId: 2613, name: "泛输血", kind: "shield", physics: true, magic: true, actions: [24311] },
  { statusId: 3903, name: "神爱抚", kind: "shield", physics: true, magic: true, actions: [37011] },
  {
    statusId: 2697,
    name: "即兴表演结束",
    kind: "shield",
    physics: true,
    magic: true,
    actions: [25789],
  },
  {
    statusId: 3687,
    name: "油性坦培拉涂层",
    kind: "shield",
    physics: true,
    magic: true,
    actions: [34686],
  },
];

export const PARTY_MITIGATION_BY_STATUS: ReadonlyMap<number, PartyMitigationEntry> = new Map(
  PARTY_MITIGATIONS.map((e) => [e.statusId, e]),
);
