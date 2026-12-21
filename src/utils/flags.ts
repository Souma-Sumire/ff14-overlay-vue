type DamageEffect =
  | "dodge" // 闪避
  | "damage done" // 击中
  | "blocked damage" // 格挡
  | "parried damage" // 招架
  | "instant death" // 即死
  | "heal"; // 治疗

type DamageProperties =
  | "damage" // 普通
  | "crit damage" // 暴击
  | "direct hit damage" // 直击
  | "crit direct hit damage" // 直暴;
  | "crit heal"; // 暴击治疗

type DamageType =
  | "physics" // 物理
  | "magic" // 魔法
  | "darkness" // 暗黑;
  | "dot"
  | "heal";

export const FLAG_EFFECT_DAMAGE_DONE = 0;
export const FLAG_EFFECT_DODGE = 1;
export const FLAG_EFFECT_BLOCKED = 2;
export const FLAG_EFFECT_PARRIED = 3;
export const FLAG_EFFECT_INSTANT_DEATH = 4;
export const FLAG_EFFECT_HEAL = 5;

export const FLAG_TYPE_PHYSICS = 0;
export const FLAG_TYPE_MAGIC = 1;
export const FLAG_TYPE_DARKNESS = 2;
export const FLAG_TYPE_DOT = 3;
export const FLAG_TYPE_HEAL = 4;

const EFFECT_CODE_TO_NAME: readonly DamageEffect[] = [
  "damage done",
  "dodge",
  "blocked damage",
  "parried damage",
  "instant death",
  "heal",
];

const TYPE_CODE_TO_NAME: readonly DamageType[] = ["physics", "magic", "darkness", "dot", "heal"];

export function parseHexRange(text: string, s: number, e: number): number {
  if (s >= e) return -1;
  let val = 0;
  for (let i = s; i < e; i++) {
    const c = text.charCodeAt(i);
    let d: number;
    if (c >= 48 && c <= 57) d = c - 48;
    else if (c >= 65 && c <= 70) d = c - 55;
    else if (c >= 97 && c <= 102) d = c - 87;
    else return -1;
    val = val * 16 + d;
  }
  return val;
}

export function unscrambleDamageRange(text: string, s: number, e: number): number {
  const len = e - s;
  if (len <= 4) return 0;
  const highEnd = e - 4;
  let damage = parseHexRange(text, s, highEnd);
  if (damage < 0) return 0;
  if (text.charCodeAt(highEnd) === 52) {
    // third byte == 0x40
    const rightDamage = parseHexRange(text, e - 2, e);
    if (rightDamage >= 0) {
      damage = damage - rightDamage + (rightDamage << 16);
    }
  }
  return damage;
}

export function isShiftFlagInt(flagInt: number): boolean {
  return (
    flagInt >= 0 &&
    (flagInt === 0x3e ||
      flagInt === 0x113 ||
      flagInt === 0x213 ||
      flagInt === 0x313 ||
      flagInt === 0xa10 ||
      (flagInt & 0xff) === 0x0e)
  );
}

export function isHealFlagLowByte(lowByte: number): boolean {
  return lowByte === 0x04;
}

export function isAttackFlagLowByte(lowByte: number): boolean {
  return (
    lowByte === 0x03 || lowByte === 0x01 || lowByte === 0x05 || lowByte === 0x06 || lowByte === 0x36
  );
}

export function decodeFlagsPacked(flag: number): number {
  let effectCode: number;
  const lowByte = flag & 0xff;
  const lowNib = flag & 0xf;
  if (lowByte === 0x33) {
    effectCode = FLAG_EFFECT_INSTANT_DEATH;
  } else if (lowNib === 1) {
    effectCode = FLAG_EFFECT_DODGE;
  } else if (lowNib === 3) {
    effectCode = FLAG_EFFECT_DAMAGE_DONE;
  } else if (lowNib === 4) {
    effectCode = FLAG_EFFECT_HEAL;
  } else if (lowNib === 5) {
    effectCode = FLAG_EFFECT_BLOCKED;
  } else if (lowNib === 6) {
    effectCode = FLAG_EFFECT_PARRIED;
  } else {
    effectCode = FLAG_EFFECT_DAMAGE_DONE;
  }

  if (effectCode === FLAG_EFFECT_HEAL) {
    return (FLAG_TYPE_HEAL << 4) | FLAG_EFFECT_HEAL;
  }

  const nib4 = (flag >>> 16) & 0xf;
  let typeCode = FLAG_TYPE_PHYSICS;
  if (
    (flag >= 0x10000 && nib4 >= 1 && nib4 <= 4 && (lowNib === 3 || lowNib === 5)) ||
    lowNib === 1 ||
    lowNib === 6
  ) {
    typeCode = FLAG_TYPE_PHYSICS;
  } else if (flag === 0xe || (flag >= 0x50000 && nib4 === 5)) {
    typeCode = FLAG_TYPE_MAGIC;
  } else if (
    flag === 0x3 ||
    (flag >= 0x103 && flag <= 0x903 && lowByte === 0x03 && ((flag >>> 8) & 0xf) <= 9) ||
    (flag >= 0x60000 && nib4 === 6)
  ) {
    typeCode = FLAG_TYPE_DARKNESS;
  }
  return (typeCode << 4) | effectCode;
}

const processFlagsCache = new Map<
  string,
  { effect: DamageEffect; properties: DamageProperties; type: DamageType }
>();

function processFlags(flag: string) {
  const cached = processFlagsCache.get(flag);
  if (cached) return cached;
  const flagInt = parseHexRange(flag, 0, flag.length);
  const packed = flagInt >= 0 ? decodeFlagsPacked(flagInt) : 0;
  const effect = EFFECT_CODE_TO_NAME[packed & 0xf] ?? "damage done";
  const type = effect === "heal" ? "heal" : (TYPE_CODE_TO_NAME[(packed >>> 4) & 0xf] ?? "physics");
  const properties = processProperties(flag);
  const result = { effect, properties, type };
  if (processFlagsCache.size < 2048) {
    processFlagsCache.set(flag, result);
  }
  return result;
}

// 0x01 = dodge (闪避/未击中)
// 0x02 = fully resisted (完全抵抗，如控制技能被免疫)
// 0x03 = damage done (正常造成伤害)
// 0x05 = blocked damage (格挡伤害)
// 0x06 = parried damage (招架伤害)
// 0x07 = invulnerable (无效伤害/无敌免疫)
// 0x08 = no effect (无效果)
// 0x0a = mp loss (消耗/扣除 MP)
// 0x0b = mp gain (恢复 MP)
// 0x0e = status applied to target (目标被施加状态)
// 0x0f = status applied to caster (自身被施加状态)
// 0x10 = status removed (状态解除/消失)
// 0x14 = status no effect (状态未生效)
// 0x18 = aggro increase (仇恨增加)
// 0x33 = instant death (即死)
// 0x000004 = heal (治疗)
// 0x200004 = crit heal (暴击治疗)

// 0x2000 = crit damage
// 0x4000 = direct hit damage
// 0x6000 = crit direct hit damage

function processProperties(flag: string): DamageProperties {
  switch (true) {
    case /2\w{4}4$/.test(flag):
      return "crit heal";
    case /2\w{3}$/.test(flag):
      return "crit damage";
    case /4\w{3}$/.test(flag):
      return "direct hit damage";
    case /6\w{3}$/.test(flag):
      return "crit direct hit damage";
    default:
      return "damage";
  }
}

// 占星的小宇宙（ID: 0x1647）治疗时，21/22 (ActionEffect) 行的伤害字段通常为 0，且 Flag 为 3D。
// 真正的治疗数值会记录在紧随其后的 24 (DoTHoT) 行中，对应 StatusID 为 A9E。

function processAbilityLine(splitLine: string[]) {
  let flagIdx = 8;
  let flags = splitLine[flagIdx] ?? "";
  let damage = splitLine[flagIdx + 1] ?? "";
  let flagInt = parseHexRange(flags, 0, flags.length);
  for (let i = 0; i < 2; i++) {
    if (isShiftFlagInt(flagInt)) {
      flagIdx += 2;
      flags = splitLine[flagIdx] ?? flags;
      damage = splitLine[flagIdx + 1] ?? damage;
      const shifted = parseHexRange(flags, 0, flags.length);
      if (shifted >= 0) flagInt = shifted;
    } else {
      break;
    }
  }
  const lowByteNum = flagInt >= 0 ? flagInt & 0xff : 0;
  const lowByte = lowByteNum.toString(16).toUpperCase().padStart(2, "0");
  const isHeal = isHealFlagLowByte(lowByteNum);
  const isAttack = !isHeal && isAttackFlagLowByte(lowByteNum);
  const amount = UnscrambleDamage(damage);
  return {
    amount,
    lowByte,
    flags,
    isHeal,
    isAttack,
  };
}

function UnscrambleDamage(field?: string): number {
  return field === undefined ? 0 : unscrambleDamageRange(field, 0, field.length);
}

export {
  type DamageEffect,
  type DamageProperties,
  type DamageType,
  processAbilityLine,
  processFlags,
  UnscrambleDamage,
};
