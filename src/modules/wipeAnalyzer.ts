/**
 * 团灭前关键事件摘要：纯函数分析器入口。
 *
 * 只读列式数据与传入的证据，不依赖 Vue / Pinia / 定时器 / 网络。
 * 解码、技能快照（resolveRowKeySkills）与技能分组（compareSame）由调用方通过 adapter 注入。
 * 输出结构化事实、置信度、证据引用与模板参数；文本由 buildWipeSummaryParts + i18n 生成，可替换。
 *
 * - wipeEvidence：阈值、类型与列式读取工具
 * - wipeDeathChain：死亡、复活、致死关联、连续减员
 * - wipeMitigation：团减计数、历史基线、预计已转好
 */
import { collectDeaths, findLethal, hasRevivalEvidence, traceCollapse } from "./wipeDeathChain";
import {
  dataHasStatuses,
  clusterInstances,
  type DeathRec,
  groupHitRows,
  isValidSequence,
  rowActorId,
  rowStr,
  type WipeAnalysis,
  type WipeAnalyzerAdapter,
  type WipeAnalyzerInput,
  type WipeBaselineFact,
  type WipeConfidence,
  type WipeDeathFact,
  type WipeEvidenceRef,
  type WipeHitFact,
  type WipeMitigationFact,
  type WipeReadySkillFact,
  WIPE_THRESHOLDS,
} from "./wipeEvidence";
import { computeBaseline, computeReadySkills, countRowPartyMitigations } from "./wipeMitigation";

export { countRowPartyMitigations } from "./wipeMitigation";
export { WIPE_THRESHOLDS } from "./wipeEvidence";
export type * from "./wipeEvidence";

/**
 * 分析一次团灭。没有足够近的可信死亡时返回 null（不把旧死亡说成“最后一波”）。
 */
export function analyzeWipe(
  input: WipeAnalyzerInput,
  adapter: WipeAnalyzerAdapter = {},
): WipeAnalysis | null {
  if (
    input.tail &&
    input.encounterKey !== undefined &&
    input.tail.encounterKey !== input.encounterKey
  )
    input = { ...input, tail: undefined };
  const { data, tail, skillHistory, wipeTime } = input;
  const T = WIPE_THRESHOLDS;
  const partySet = tail?.partyMemberIds;
  const rawDeaths = collectDeaths(data, tail);
  const allDeaths =
    partySet && partySet.size > 0 ? rawDeaths.filter((d) => partySet.has(d.actorId)) : rawDeaths;
  const until = wipeTime + T.tailEvidenceMs;
  const revivalCutoff = Math.min(wipeTime, tail?.revivalCutoff ?? wipeTime);

  const trusted = allDeaths.filter(
    (d) =>
      d.timestamp >= Math.max(data.combatStartMs, wipeTime - T.chainMs) &&
      d.timestamp <= until &&
      !hasRevivalEvidence(d.actorId, d.timestamp, revivalCutoff, data, tail, skillHistory),
  );
  if (trusted.length === 0) return null;
  const windowEnd = trusted[trusted.length - 1]!.timestamp;
  if (wipeTime - windowEnd > T.maxLastDeathToWipeMs) return null;

  // 窗口内按人去重，保留每人最后一次死亡
  const lastByActor = new Map<string, DeathRec>();
  for (const d of trusted) {
    if (d.timestamp < windowEnd - T.deathWindowMs || d.timestamp > windowEnd) continue;
    lastByActor.set(d.actorId, d);
  }
  const evidence: WipeEvidenceRef[] = [];
  const downed: WipeDeathFact[] = [];
  for (const d of [...lastByActor.values()].sort((a, b) => a.timestamp - b.timestamp)) {
    let lifeStart = -Infinity;
    for (const o of allDeaths) {
      if (o.actorId === d.actorId && o.timestamp < d.timestamp) lifeStart = o.timestamp;
    }
    const { lethal, reason } = findLethal(d, lifeStart, data, tail);
    downed.push({
      actorId: d.actorId,
      actorName: d.actorName,
      timestamp: d.timestamp,
      rowIdx: d.rowIdx,
      terrain: d.terrain,
      source: d.source,
      fromTail: d.fromTail,
      lethal,
      unlinkedReason: lethal ? undefined : reason,
    });
    evidence.push({
      kind: d.fromTail ? "tail-death" : "death-row",
      rowIdx: d.rowIdx,
      actorId: d.actorId,
      timestamp: d.timestamp,
    });
    if (lethal) {
      evidence.push({
        kind: tail?.settledHpByRow.has(lethal.rowIdx) ? "tail-settled" : "lethal-row",
        rowIdx: lethal.rowIdx,
        actorId: d.actorId,
        timestamp: data.timestamps[lethal.rowIdx]!,
      });
    }
  }

  // 同一击合并：来源 + 技能 ID + 施放实例（优先序号）
  const linked = downed.filter((d) => d.lethal);
  const groups = groupHitRows(
    data,
    linked.map((d) => d.lethal!.rowIdx),
    tail?.sequenceByRow,
  );
  const best = groups.sort(
    (a, b) =>
      b.length - a.length ||
      data.timestamps[b[b.length - 1]!]! - data.timestamps[a[a.length - 1]!]!,
  )[0];

  let hit: WipeHitFact | null = null;
  let mitigation: WipeMitigationFact | null = null;
  let baseline: WipeBaselineFact | null = null;
  let readySkills: WipeReadySkillFact[] = [];
  if (best) {
    const members = best.map((r) => {
      const rawSeq = tail?.sequenceByRow.get(r);
      return {
        r,
        source: rowStr(data, data.sourceStrIdxs[r]!),
        actionId: rowStr(data, data.idStrIdxs[r]!),
        seq: isValidSequence(rawSeq) ? rawSeq : undefined,
        ts: data.timestamps[r]!,
        actor: rowActorId(data, r),
      };
    });
    const first = members[0]!;
    const allSeq = members.every((m) => m.seq !== undefined);
    hit = {
      source: first.source,
      actionId: first.actionId,
      action: rowStr(data, data.actionStrIdxs[first.r]!),
      actionCN: rowStr(data, data.actionCNStrIdxs[first.r]!),
      timestamp: first.ts,
      sequence: allSeq ? first.seq : undefined,
      merge: allSeq ? "sequence" : "window",
      victims: members.map((m) => {
        const d = linked.find((x) => x.actorId === m.actor)!;
        return { actorId: m.actor, actorName: d.actorName, rowIdx: m.r };
      }),
    };
    if (allSeq && first.seq !== undefined) {
      evidence.push({
        kind: "sequence",
        rowIdx: first.r,
        actorId: first.actor,
        timestamp: first.ts,
      });
    }

    const per = members.map((m) => ({ m, mit: countRowPartyMitigations(data, m.r) }));
    // 必须有该次施放的状态快照，不能用本场另一波的某个状态来推断本次零覆盖。
    const hasSnapshot =
      data.keigennLen > 0 &&
      (members.some((m) => dataHasStatuses(data, m.r)) ||
        clusterInstances(data, hit.source, hit.actionId, tail?.sequenceByRow).some(
          (inst) => inst.includes(first.r) && inst.some((r) => dataHasStatuses(data, r)),
        ));
    if (hasSnapshot && per.every((p) => p.mit.typeKnown)) {
      const shields = new Set<string>();
      for (const p of per) for (const s of p.mit.shields) shields.add(s);
      mitigation = {
        min: Math.min(...per.map((p) => p.mit.count)),
        perVictim: per.map((p) => ({
          actorId: p.m.actor,
          count: p.mit.count,
          statuses: p.mit.statuses,
          uncertain: p.mit.uncertain,
        })),
        uncertain: per.some((p) => p.mit.uncertain),
        shields: [...shields],
      };
      if (!mitigation.uncertain) baseline = computeBaseline(input, hit, first.r, evidence);
      readySkills = computeReadySkills(
        input,
        adapter,
        hit,
        allDeaths,
        per.map((p) => p.mit.activeStatusIds),
      );
    }
  }

  const linkedCount = hit?.victims.length ?? 0;
  let confidence: WipeConfidence = "low";
  if (hit) {
    // 死亡行带有来源且与伤害来源一致时证据更完整
    const sourceConfirmed = hit.victims.every((v) => {
      const d = downed.find((x) => x.actorId === v.actorId);
      return d?.lethal?.sourceMatches === true;
    });
    confidence =
      hit.merge === "sequence" && mitigation && !mitigation.uncertain && sourceConfirmed
        ? "high"
        : "medium";
  }

  return {
    collapse: traceCollapse(data, allDeaths, trusted, tail),
    encounterKey: input.encounterKey,
    wipeTime,
    windowEnd,
    downed,
    terrainCount: downed.filter((d) => d.terrain).length,
    hit,
    linkedCount,
    mitigation,
    baseline,
    readySkills,
    confidence,
    evidence,
  };
}

// #region 文本模板参数（与事实分离，文本可替换）

export interface WipeSummaryPart {
  /** i18n key（相对 keigennRecord.wipeSummary） */
  key: string;
  params: Record<string, string | number>;
}

export interface WipeSummaryTextOptions {
  /** 使用中文技能名（actionCN）还是原名 */
  actionCN?: boolean;
}

/**
 * 生成模板片段：只描述倒地、致死关联与团减数量，不含责任、可避免性或“本可存活”的判断。
 * readySkills 片段的 list 由调用方用本地化的 readyItem / listSep 拼接。
 */
export function buildWipeSummaryParts(
  a: WipeAnalysis,
  opts: WipeSummaryTextOptions = {},
): WipeSummaryPart[] {
  const seconds = Math.round(WIPE_THRESHOLDS.deathWindowMs / 1000);
  const downed = a.downed.length;
  const parts: WipeSummaryPart[] = [];
  if (a.collapse) {
    const { linked, seconds: span, total, repeat, action, actionCN } = a.collapse;
    return [
      {
        key: repeat >= 2 ? "collapseDouble" : "collapse",
        params: {
          linked,
          repeat,
          seconds: span,
          total,
          action: opts.actionCN === false ? action : actionCN || action,
        },
      },
    ];
  }
  if (downed > 0 && a.terrainCount === downed)
    return [{ key: "noSource", params: { seconds, downed } }];
  if (a.hit && a.linkedCount > 0) {
    const action = (opts.actionCN === false ? a.hit.action : a.hit.actionCN) || a.hit.action;
    const params: Record<string, string | number> = {
      seconds,
      downed,
      linked: a.linkedCount,
      action,
    };
    if (a.mitigation) {
      params.min = a.mitigation.min;
      if (a.baseline && a.baseline.median > 0 && a.mitigation.min < a.baseline.median) {
        params.median = a.baseline.median;
        parts.push({ key: "mainMitBaseline", params });
      } else {
        parts.push({ key: "mainMit", params });
      }
    } else {
      parts.push({ key: "main", params });
    }
  } else {
    parts.push({ key: "unlinked", params: { seconds, downed } });
  }
  if (a.terrainCount > 0) parts.push({ key: "terrain", params: { count: a.terrainCount } });
  if (a.readySkills.length > 0) {
    parts.push({ key: "ready", params: { count: a.readySkills.length } });
  }
  if (a.mitigation?.uncertain) parts.push({ key: "uncertain", params: {} });
  return parts;
}

// #endregion
