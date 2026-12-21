/**
 * 团灭摘要：死亡收集、复活判定、致死伤害关联与连续减员追溯。
 */
import type { ColumnarEncounterData, EncounterSkillHistory } from "@/types/keigennRecord2";
import { EFFECT_INSTANT_DEATH, TERRAIN_DEATH_ACTION_CN, unpackEffectCode } from "./keigennColumnar";
import {
  type Collapse,
  type DeathRec,
  groupHitRows,
  isDamageRow,
  isValidSequence,
  rowActorId,
  rowStr,
  settledOf,
  type WipeDeathFact,
  type WipeLethalFact,
  type WipeTailEvidence,
  WIPE_THRESHOLDS,
} from "./wipeEvidence";

export function collectDeaths(data: ColumnarEncounterData, tail?: WipeTailEvidence): DeathRec[] {
  const out: DeathRec[] = [];
  const n = Math.min(data.deathCount, data.deathIndices.length);
  for (let i = 0; i < n; i++) {
    const r = data.deathIndices[i]!;
    if (r < 0 || r >= data.count) continue;
    const actor = data.actors[data.actorIdxs[r]!];
    if (!actor) continue;
    const terrain = rowStr(data, data.actionCNStrIdxs[r]!) === TERRAIN_DEATH_ACTION_CN;
    out.push({
      actorId: actor.id,
      actorName: actor.name,
      timestamp: data.timestamps[r]!,
      rowIdx: r,
      terrain,
      source: terrain ? "" : rowStr(data, data.sourceStrIdxs[r]!),
      fromTail: false,
    });
  }
  if (tail) {
    for (const d of tail.deaths) {
      const dup = out.some(
        (o) =>
          o.actorId === d.actorId &&
          Math.abs(o.timestamp - d.timestamp) <= WIPE_THRESHOLDS.simultaneousMs,
      );
      if (dup) continue;
      out.push({
        actorId: d.actorId,
        actorName: d.actorName,
        timestamp: d.timestamp,
        rowIdx: -1,
        terrain: d.terrain,
        source: d.source,
        fromTail: true,
      });
    }
  }
  out.sort((a, b) => a.timestamp - b.timestamp || a.rowIdx - b.rowIdx);
  return out;
}

/**
 * 复活证据：之后的可信正结算血量（非治疗行）、尾部 37 正血量、本人新的主动施放。
 * 受到治疗、旧血量、带入的冷却、冷却缩减 / 重置都不算。
 */
export function hasRevivalEvidence(
  actorId: string,
  deathTs: number,
  until: number,
  data: ColumnarEncounterData,
  tail: WipeTailEvidence | undefined,
  skillHistory: EncounterSkillHistory | undefined,
): boolean {
  for (let r = data.count - 1; r >= 0; r--) {
    const ts = data.timestamps[r]!;
    if (ts <= deathTs) {
      // 行基本按时间追加；留出一点乱序余量后停止
      if (ts < deathTs - WIPE_THRESHOLDS.deathWindowMs) break;
      continue;
    }
    if (ts > until) continue;
    if (rowActorId(data, r) !== actorId || !isDamageRow(data, r)) continue;
    const s = settledOf(data, r, tail);
    if (s !== undefined && s > 0) return true;
  }
  if (tail) {
    for (const p of tail.positiveHp) {
      if (
        p.actorId === actorId &&
        p.timestamp > deathTs + WIPE_THRESHOLDS.revivalMarginMs &&
        p.timestamp <= until
      ) {
        return true;
      }
    }
  }
  if (skillHistory) {
    for (const ev of skillHistory.cooldownEvents) {
      if (ev[3] === 0 && ev[0] === actorId && ev[2] > deathTs && ev[2] <= until) return true;
    }
  }
  return false;
}

export function findLethal(
  d: DeathRec,
  lifeStart: number,
  data: ColumnarEncounterData,
  tail: WipeTailEvidence | undefined,
): { lethal: WipeLethalFact | null; reason?: WipeDeathFact["unlinkedReason"] } {
  if (d.terrain) return { lethal: null, reason: "terrain" };
  const from = Math.max(d.timestamp - WIPE_THRESHOLDS.confirmedLethalWindowMs, lifeStart);
  const cands: number[] = [];
  const startR = d.rowIdx >= 0 ? d.rowIdx - 1 : data.count - 1;
  for (let r = startR; r >= 0; r--) {
    const ts = data.timestamps[r]!;
    if (ts < from - WIPE_THRESHOLDS.lethalWindowMs) break;
    if (ts < from || ts > d.timestamp) continue;
    if (rowActorId(data, r) !== d.actorId || !isDamageRow(data, r)) continue;
    if (d.timestamp - ts > WIPE_THRESHOLDS.lethalWindowMs) {
      const seq = tail?.sequenceByRow.get(r);
      if (
        !isValidSequence(seq) ||
        settledOf(data, r, tail) !== 0 ||
        !d.source ||
        rowStr(data, data.sourceStrIdxs[r]!) !== d.source
      )
        continue;
    }
    cands.push(r);
  }
  if (cands.length === 0) return { lethal: null, reason: "no-damage" };
  let lastTs = -Infinity;
  for (const r of cands) lastTs = Math.max(lastTs, data.timestamps[r]!);
  const tied = cands.filter((r) => lastTs - data.timestamps[r]! <= WIPE_THRESHOLDS.simultaneousMs);
  const confirmed = tied.filter((r) => {
    const hp = settledOf(data, r, tail);
    if (hp !== undefined) return hp === 0;
    return unpackEffectCode(data.metaPacked[r]!) === EFFECT_INSTANT_DEATH;
  });
  if (confirmed.length === 0) {
    const contradicted = tied.every((r) => {
      const s = settledOf(data, r, tail);
      return s !== undefined && s > 0;
    });
    return { lethal: null, reason: contradicted ? "contradicted" : "no-settled-evidence" };
  }
  const keys = new Set(
    confirmed.map(
      (r) => `${data.sourceStrIdxs[r]}|${rowStr(data, data.idStrIdxs[r]!)}|${data.timestamps[r]}`,
    ),
  );
  if (keys.size > 1) return { lethal: null, reason: "ambiguous" };
  const r = Math.max(...confirmed);
  const hitSource = rowStr(data, data.sourceStrIdxs[r]!);
  const sourceMatches = d.source ? d.source === hitSource : null;
  if (sourceMatches === false) return { lethal: null, reason: "source-mismatch" };
  return {
    lethal: {
      rowIdx: r,
      confirmedBy:
        unpackEffectCode(data.metaPacked[r]!) === EFFECT_INSTANT_DEATH
          ? "instant-death"
          : "settled-zero",
      sourceMatches,
    },
  };
}

// 从最后一人倒下向前追溯。只有连续减员且起始波有多人同击证据，才替换短窗文案。
export function traceCollapse(
  data: ColumnarEncounterData,
  all: DeathRec[],
  trusted: DeathRec[],
  tail?: WipeTailEvidence,
): Collapse | undefined {
  const T = WIPE_THRESHOLDS;
  const byActor = new Map<string, DeathRec>();
  for (const d of trusted) byActor.set(d.actorId, d);
  const ordered = [...byActor.values()].sort((a, b) => a.timestamp - b.timestamp);
  let start = ordered.length - 1;
  while (start > 0 && ordered[start]!.timestamp - ordered[start - 1]!.timestamp <= T.chainGapMs)
    start--;
  const deaths = ordered.slice(start);
  if (deaths.length < 4) return;
  const first = deaths[0]!,
    last = deaths[deaths.length - 1]!;
  const span = last.timestamp - first.timestamp;
  if (span <= T.deathWindowMs) return;
  const hits: number[] = [];
  for (const d of deaths) {
    if (d.timestamp - first.timestamp > T.waveMs) break;
    let life = -Infinity;
    for (const older of all)
      if (older.actorId === d.actorId && older.timestamp < d.timestamp) life = older.timestamp;
    const hit = findLethal(d, life, data, tail).lethal;
    if (hit?.sourceMatches && settledOf(data, hit.rowIdx, tail) === 0) hits.push(hit.rowIdx);
  }
  const rows = groupHitRows(data, hits, tail?.sequenceByRow).find(
    (g) => g.length >= 2 && g.some((r) => rowActorId(data, r) === first.actorId),
  );
  if (!rows) return;
  const repeatRows: number[] = [];
  for (const r of rows) {
    const seq = tail?.sequenceByRow.get(r);
    if (!isValidSequence(seq)) continue;
    for (let i = r - 1; i >= 0; i--) {
      const dt = data.timestamps[r]! - data.timestamps[i]!;
      if (dt > T.deathWindowMs) break;
      const prev = tail?.sequenceByRow.get(i);
      if (
        dt < 0 ||
        dt > T.doubleHitMs ||
        !isValidSequence(prev) ||
        seq === prev ||
        data.idStrIdxs[i] !== data.idStrIdxs[r] ||
        data.sourceStrIdxs[i] !== data.sourceStrIdxs[r] ||
        rowActorId(data, i) !== rowActorId(data, r) ||
        !isDamageRow(data, i) ||
        (settledOf(data, i, tail) ?? 0) <= 0
      )
        continue;
      repeatRows.push(i);
      break;
    }
  }
  const r = rows[0]!;
  return {
    total: deaths.length,
    seconds: Math.ceil(span / 1000),
    linked: rows.length,
    repeat: repeatRows.length,
    action: rowStr(data, data.actionStrIdxs[r]!),
    actionCN: rowStr(data, data.actionCNStrIdxs[r]!),
    deaths,
    hitRows: rows,
    repeatRows,
  };
}
