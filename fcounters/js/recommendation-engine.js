import { analyzeAllyComposition, analyzeEnemyComposition, analyzeMatchups } from "./matchup-analyzer.js";
import { analyzeMapObjective, applyCompositionRulesWithDedup, evaluateCompositionRules } from "./composition-analyzer.js";
import { averageScore, clamp, gradeFor, mean, normalizeWeights, scaleToScore, sum, traitToScore, confidenceLabel } from "./utils.js";

const effectiveWeights = (baseWeights, modeMultipliers, overrideWeights = null) => {
  const base = overrideWeights ?? baseWeights;
  const merged = Object.fromEntries(
    Object.keys(base).map((key) => [key, (Number(base[key]) || 0) * (modeMultipliers[key] ?? 1)])
  );
  return normalizeWeights(merged);
};

const preferenceScoreFor = (dataset, heroId, state) => {
  const pref = dataset.getPreference(heroId);
  const override = state.preferenceOverrides?.[heroId];
  const baseScore = override?.preferenceScore ?? pref?.preferenceScore ?? 40;
  const tier = override?.tier ?? pref?.tier ?? 3;
  return { baseScore, tier, label: override?.tierLabel ?? pref?.tierLabel ?? "Unranked", notes: override?.notes ?? pref?.notes ?? "" };
};

const proficiencyScore = (state, heroId) => {
  const value = state.proficiency?.[heroId];
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return clamp(value);
};

const ultimateScore = (state, heroId) => {
  const value = state.ultimateCharge?.[heroId];
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return clamp(value);
};

/**
 * Split of the four value dimensions.
 *
 * A dive generates value in structurally different ways:
 *   directDuel    – can fight and eliminate the hero itself
 *   bypass        – can avoid the hero's defensive mechanics and reach others
 *   survivability – can survive the hero's peel long enough to disengage
 *   value         – can generate value without a hard commit
 *
 * They are combined into a single "value dimensions" signal but kept separately
 * reported, so a Wolverine who beats tanks is not scored as though he had
 * Psylocke's bypass access to the backline.
 */
const computeValueDimensions = (dataset, analysis, config) => {
  const signals = config.factorSignals.enemyMatchup;
  const weight = signals.valueDimensions ?? signals.overall ?? 0.5;

  const dimensions = {
    directDuel: analysis.subScores.directDuelScore,
    bypass: analysis.subScores.bypassScore,
    survivability: analysis.subScores.survivabilityScore,
    value: analysis.subScores.valueScore
  };

  // Breadth is the aggregate of these same dimensions across the whole enemy
  // lineup, so it is the correct foundation for the combined signal.
  const combined = analysis.breadth ?? analysis.overallScore;

  return {
    dimensions,
    signal: combined === null ? null : { name: "Value dimensions (breadth)", value: combined, weight }
  };
};

/**
 * Factor 1: enemy matchup compatibility.
 */
const computeEnemyMatchupFactor = (dataset, analysis, config) => {
  const signals = config.factorSignals.enemyMatchup;
  const pairs = [];

  const values = computeValueDimensions(dataset, analysis, config);
  if (values.signal) pairs.push(values.signal);

  if (analysis.subScores.backlineAccessScore !== null) pairs.push({ name: "Backline access", value: analysis.subScores.backlineAccessScore, weight: signals.backlineAccess });
  if (analysis.subScores.survivabilityScore !== null) pairs.push({ name: "Survivability", value: analysis.subScores.survivabilityScore, weight: signals.survivability });
  if (analysis.subScores.bypassScore !== null) pairs.push({ name: "Bypassability", value: analysis.subScores.bypassScore, weight: signals.bypass });

  const usable = pairs.filter((p) => typeof p.value === "number" && Number.isFinite(p.value));
  if (!usable.length) return { value: null, signals: [], coverage: 0, reasons: [] };

  const totalWeight = sum(usable.map((pair) => pair.weight));
  const value = sum(usable.map((pair) => pair.value * pair.weight)) / totalWeight;

  return {
    value: clamp(value),
    signals: usable,
    coverage: analysis.coverage,
    reasons: analysis.knownEntries
      .filter((entry) => entry.overall !== null)
      .sort((a, b) => a.overall - b.overall)
      .map((entry) => ({ enemyId: entry.enemyId, overall: entry.overall, reason: entry.reason, targetPriority: entry.targetPriority }))
  };
};

/**
 * Factor 2: engagement and escape reliability.
 */
const computeEngagementFactor = (dataset, candidate, analysis, config, state) => {
  const signals = config.factorSignals.engagementEscape;
  const pairs = [];
  const notes = [];

  if (analysis.subScores.valueScore !== null) pairs.push({ name: "Value without committing", value: analysis.subScores.valueScore, weight: signals.value });
  if (analysis.subScores.survivabilityScore !== null) pairs.push({ name: "Survivability", value: analysis.subScores.survivabilityScore, weight: signals.survivability });
  const ownEscape = traitToScore(candidate.traits?.escape);
  if (ownEscape !== null) pairs.push({ name: "Own escape tools", value: ownEscape, weight: signals.ownEscapeTrait });
  if (analysis.overallScore !== null) pairs.push({ name: "Overall matchup", value: analysis.overallScore, weight: signals.overall });

  const usable = pairs.filter((pair) => typeof pair.value === "number" && Number.isFinite(pair.value));
  if (!usable.length) return { value: null, signals: [], notes };

  const totalWeight = sum(usable.map((pair) => pair.weight));
  const value = sum(usable.map((pair) => pair.value * pair.weight)) / totalWeight;

  return { value: clamp(value), signals: usable, notes };
};

/**
 * Factor 3: composition-level anti-dive resistance (nonlinear).
 */
const computeAntiDiveFactor = (dataset, candidate, matchupAnalysis, enemyComposition, config) => {
  const signals = config.factorSignals.antiDiveResistance;
  const pairs = [];
  const reasons = [];

  // Pairwise threat: the aggregated matchup score already encodes how much the
  // enemy lineup individually threatens this dive.
  if (matchupAnalysis.overallScore !== null) {
    pairs.push({ name: "Pairwise anti-dive pressure", value: matchupAnalysis.overallScore, weight: signals.pairwiseThreat });
  }

  // Composition overlap: the nonlinear term.
  const overlap = enemyComposition.overlapIndex;
  const resistTags = new Set([...(candidate.tags ?? [])]);
  const resistantTags = ["clean-disengage", "stealth", "flexible", "ranged-pressure", "high-mobility"];
  const resistance = resistantTags.filter((tag) => resistTags.has(tag)).length;
  const overlapScore = clamp(100 - overlap * 100 * (1 - resistance * 0.12));
  pairs.push({ name: "Composition overlap", value: overlapScore, weight: signals.compositionOverlap });

  if (traitToScore(candidate.traits?.ccResistance) !== null) {
    pairs.push({ name: "Own CC resistance", value: traitToScore(candidate.traits?.ccResistance), weight: signals.traitResistance });
  }

  if (enemyComposition.multiSourceMechanisms > 0) {
    reasons.push(`${enemyComposition.multiSourceMechanisms} defensive mechanism(s) are covered by multiple enemies, which is worse than the individual matchup scores suggest.`);
  }
  if (resistance > 0) {
    reasons.push(`This character has ${resistance} tool(s) that reduce exposure to the overlap (${resistantTags.filter((t) => resistTags.has(t)).join(", ")}).`);
  }

  const usable = pairs.filter((pair) => typeof pair.value === "number" && Number.isFinite(pair.value));
  const totalWeight = sum(usable.map((pair) => pair.weight));
  const value = totalWeight ? sum(usable.map((pair) => pair.value * pair.weight)) / totalWeight : null;

  return { value: value === null ? null : clamp(value), signals: usable, reasons, overlap };
};

/**
 * Factor 4: allied synergy.
 */
const computeAlliedSynergyFactor = (dataset, allyAnalysis, config) => {
  const signals = config.factorSignals.alliedSynergy;
  const pairs = [];

  if (allyAnalysis.synergyScore !== null) pairs.push({ name: "Pairwise synergy", value: allyAnalysis.synergyScore, weight: signals.pairwiseSynergy });
  if (allyAnalysis.healingProfile !== null) pairs.push({ name: "Healing and sustain", value: allyAnalysis.healingProfile, weight: signals.healingSustain });
  if (allyAnalysis.coordinatedDive !== null) {
    const dive = allyAnalysis.coordinatedDive;
    pairs.push({ name: "Dive coordination", value: clamp(dive === 0 ? 35 : dive === 1 ? 60 : 85), weight: signals.diveCoordination });
  }
  const peelValue = clamp(allyAnalysis.peelCount === 0 ? 25 : allyAnalysis.peelCount === 1 ? 60 : 85);
  pairs.push({ name: "Peel support", value: peelValue, weight: signals.peelSupport });

  const usable = pairs.filter((pair) => typeof pair.value === "number" && Number.isFinite(pair.value));
  if (!usable.length) return { value: null, signals: [] };
  const totalWeight = sum(usable.map((pair) => pair.weight));
  return { value: clamp(sum(usable.map((pair) => pair.value * pair.weight)) / totalWeight), signals: usable };
};

/**
 * Factor 5: map and objective suitability.
 */
const computeMapFactor = (dataset, candidate, mapAnalysis, config) => {
  if (!mapAnalysis.available) return { value: null, signals: [], notes: mapAnalysis.notes };
  return { value: mapAnalysis.score, signals: mapAnalysis.signals, notes: mapAnalysis.notes };
};

/**
 * Factor 6: personal preference.
 *
 * Ultimate charge is an optional ergonomics term: a nearly charged ultimate
 * makes switching away more costly, so it slightly favours the current hero
 * when values are provided. It is NOT a strategic strength signal.
 */
const computePreferenceFactor = (dataset, candidate, state, config) => {
  const pref = preferenceScoreFor(dataset, candidate.id, state);
  const signals = config.factorSignals.preference;
  const pairs = [{ name: "Base preference", value: pref.baseScore, weight: signals.basePreference }];

  const proficiency = proficiencyScore(state, candidate.id);
  if (proficiency !== null) pairs.push({ name: "Proficiency", value: proficiency, weight: signals.proficiency });

  const favorites = state.favorites ?? dataset.raw.preferences.defaults.favorites ?? [];
  if (favorites.length) {
    pairs.push({ name: "Favorite", value: favorites.includes(candidate.id) ? 100 : 35, weight: signals.favorites });
  }

  const value = sum(pairs.map((pair) => pair.value * pair.weight)) / sum(pairs.map((pair) => pair.weight));

  // Swap-cost adjustment: high ultimate charge on the current hero is a reason
  // to stay, applied as a bounded nudge so it cannot dominate the ranking.
  const ultimateCharge = ultimateScore(state, candidate.id);
  const isCurrent = state.config.currentHeroId === candidate.id;
  const swapCostBonus = ultimateCharge !== null && isCurrent ? (ultimateCharge / 100) * (config.swap.maxUltimateStayBonus ?? 5) : 0;

  return {
    value: clamp(value + swapCostBonus),
    signals: pairs,
    tier: pref.tier,
    tierLabel: pref.label,
    notes: pref.notes,
    ultimateCharge,
    swapCostBonus
  };
};

const buildScore = ({ factors, weights }) => {
  const pairs = Object.entries(factors)
    .map(([key, factor]) => ({ key, value: factor.value, weight: weights[key] ?? 0 }))
    .filter((pair) => typeof pair.value === "number" && Number.isFinite(pair.value) && pair.weight > 0);

  const appliedWeight = sum(pairs.map((pair) => pair.weight));
  const allWeight = sum(Object.values(weights));
  const coverage = allWeight > 0 ? appliedWeight / allWeight : 0;
  const raw = appliedWeight ? sum(pairs.map((pair) => pair.value * pair.weight)) / appliedWeight : null;

  return {
    score: raw === null ? null : clamp(raw),
    coverage,
    applied: pairs,
    normalisedWeights: weights
  };
};

const computeConfidence = (config, { matchupCoverage, mapAvailable, allyCoverage, evidenceCoverage, enemyCount }) => {
  const c = config.confidence;
  const signals = [
    { name: "Enemy matchup coverage", value: matchupCoverage, weight: c.enemyCoverageWeight },
    { name: "Map information", value: mapAvailable ? 1 : 0, weight: c.mapCoverageWeight },
    { name: "Ally synergy coverage", value: allyCoverage, weight: c.allyCoverageWeight },
    { name: "Matchup evidence quality", value: evidenceCoverage, weight: c.matchupEvidenceWeight }
  ];
  const usable = signals.filter((signal) => typeof signal.value === "number" && Number.isFinite(signal.value));
  const value = sum(usable.map((s) => s.value * s.weight)) / sum(usable.map((s) => s.weight));
  const adjusted = enemyCount === 0 ? clamp(value * 0.6, 0, 1) : clamp(value, 0, 1);
  return { value: adjusted, label: confidenceLabel(adjusted, c), signals };
};

const evaluateCandidate = (dataset, context, candidate) => {
  const { state, enemyIds, allyIds, config, weights, modeMultipliers } = context;

  const matchupAnalysis = analyzeMatchups(dataset, { candidateId: candidate.id, enemyIds });
  const enemyComposition = context.enemyComposition ?? analyzeEnemyComposition(dataset, { enemyIds });
  const allyAnalysis = context.allyAnalysisByCandidate.get(candidate.id) ?? analyzeAllyComposition(dataset, { candidateId: candidate.id, allyIds });
  const mapAnalysis = context.mapAnalysis ?? analyzeMapObjective(dataset, { candidate, mapId: config.mapId, modeId: config.modeId, side: config.side });
  const compositionRules = applyCompositionRulesWithDedup(
    evaluateCompositionRules(dataset, { candidate, enemyIds, allyIds, side: config.side, mapId: config.mapId, modeId: config.modeId })
  );

  const factors = {
    enemyMatchup: computeEnemyMatchupFactor(dataset, matchupAnalysis, dataset.config),
    antiDiveResistance: computeAntiDiveFactor(dataset, candidate, matchupAnalysis, enemyComposition, dataset.config),
    preference: computePreferenceFactor(dataset, candidate, state, dataset.config),
    alliedSynergy: computeAlliedSynergyFactor(dataset, allyAnalysis, dataset.config),
    mapObjective: computeMapFactor(dataset, candidate, mapAnalysis, dataset.config),
    engagementEscape: computeEngagementFactor(dataset, candidate, matchupAnalysis, dataset.config, state)
  };

  const weightsOut = effectiveWeights(dataset.config.baseWeights, modeMultipliers, weights);
  const scored = buildScore({ factors, weights: weightsOut });

  // Viability gate: preference must not override consistently ineffective gameplay.
  const gate = dataset.config.viabilityGate;
  let preferenceSuppressed = false;
  if (gate?.enabled && factors.enemyMatchup.value !== null && factors.enemyMatchup.value < gate.minMatchupFactor) {
    preferenceSuppressed = true;
  }

  const adjustedWeights = preferenceSuppressed
    ? normalizeWeights({ ...weightsOut, preference: weightsOut.preference * gate.suppressedPreferenceWeight })
    : weightsOut;
  const finalScore = preferenceSuppressed
    ? buildScore({ factors, weights: adjustedWeights })
    : scored;

  const compositionModifier = compositionRules.total;
  const rawScore = finalScore.score;
  const withModifier = rawScore === null ? null : clamp(rawScore + compositionModifier);

  const evidenceCoverage = matchupAnalysis.knownEntries.length
    ? mean(matchupAnalysis.knownEntries.map((entry) => entry.weight)) / 1
    : 0;

  const confidence = computeConfidence(dataset.config, {
    matchupCoverage: matchupAnalysis.coverage ?? 0,
    mapAvailable: mapAnalysis.available,
    allyCoverage: allyAnalysis.coverage ?? 0,
    evidenceCoverage,
    enemyCount: enemyIds.length
  });

  const grade = withModifier === null ? null : gradeFor(withModifier, dataset.config.gradeThresholds);

  return {
    candidateId: candidate.id,
    candidate,
    score: withModifier === null ? null : Math.round(withModifier * 10) / 10,
    unmodifiedScore: rawScore === null ? null : Math.round(rawScore * 10) / 10,
    compositionModifier,
    grade,
    confidence,
    factors: Object.fromEntries(
      Object.entries(factors).map(([key, factor]) => [key, {
        ...factor,
        value: factor.value === null ? null : Math.round(factor.value * 10) / 10,
        weight: adjustedWeights[key] ?? 0,
        contribution: factors[key].value === null ? null : Math.round(factors[key].value * (adjustedWeights[key] ?? 0) * 10) / 10
      }])
    ),
    coverage: finalScore.coverage,
    preferenceSuppressed,
    valueDimensions: computeValueDimensions(dataset, matchupAnalysis, dataset.config).dimensions,
    preference: factors.preference,
    matchupAnalysis,
    enemyComposition,
    allyAnalysis,
    mapAnalysis,
    compositionRules,
    bans: context.bannedIds
  };
};

/**
 * Main entry point.
 */
export const recommend = (dataset, state) => {
  const config = state.config;
  const enemyIds = state.enemyIds.filter((id) => dataset.heroById.has(id) && !config.bannedHeroIds.includes(id));
  const allyIds = state.allyIds.filter((id) => dataset.heroById.has(id));
  const bannedIds = config.bannedHeroIds;
  const bannedSet = new Set(bannedIds);

  const mode = dataset.config.modes[state.mode] ?? dataset.config.modes.balanced;
  const modeMultipliers = mode?.multipliers ?? {};

  const enemyComposition = analyzeEnemyComposition(dataset, { enemyIds });
  const mapAnalysis = analyzeMapObjective(dataset, {
    candidate: { tags: [] },
    mapId: config.mapId,
    modeId: config.modeId,
    side: config.side
  });

  const allyAnalysisByCandidate = new Map(
    dataset.candidates.map((candidate) => [candidate.id, analyzeAllyComposition(dataset, { candidateId: candidate.id, allyIds })])
  );

  const context = {
    state,
    enemyIds,
    allyIds,
    config,
    weights: state.weights,
    modeMultipliers,
    enemyComposition,
    allyAnalysisByCandidate,
    mapAnalysis,
    bannedIds
  };

  const eligible = dataset.candidates.filter((candidate) => !bannedSet.has(candidate.id));

  // Map suitability depends on candidate tags, so it is computed per candidate.
  const evaluated = eligible.map((candidate) => {
    const mapPerCandidate = analyzeMapObjective(dataset, {
      candidate,
      mapId: config.mapId,
      modeId: config.modeId,
      side: config.side
    });
    return evaluateCandidate(dataset, { ...context, mapAnalysis: mapPerCandidate }, candidate);
  });

  const ranked = evaluated
    .filter((result) => result.score !== null)
    .sort((a, b) => b.score - a.score || a.candidateId.localeCompare(b.candidateId));

  const incumbentId = config.currentHeroId;
  const incumbent = ranked.find((result) => result.candidateId === incumbentId) ?? null;
  const bias = dataset.config.incumbentBias;

  let adjusted = ranked;
  if (incumbent && bias?.enabled && incumbent.score !== null && incumbent.score >= (bias.viabilityFloor ?? 0)) {
    adjusted = ranked
      .map((result) => (result.candidateId === incumbentId
        ? { ...result, incumbentBonus: bias.bonus, score: clamp(result.score + bias.bonus) }
        : result))
      .sort((a, b) => b.score - a.score || a.candidateId.localeCompare(b.candidateId));
  }

  const top = adjusted[0] ?? null;

  return {
    mode,
    weights: effectiveWeights(dataset.config.baseWeights, modeMultipliers, state.weights),
    ranked: adjusted,
    top,
    incumbent: adjusted.find((result) => result.candidateId === incumbentId) ?? null,
    enemyComposition,
    allyAnalysis: allyAnalysisByCandidate.get(top?.candidateId) ?? null,
    allyAnalysisByCandidate,
    bannedIds,
    eligibleIds: eligible.map((candidate) => candidate.id),
    inputs: {
      enemyCount: enemyIds.length,
      allyCount: allyIds.length,
      mapAvailable: Boolean(config.mapId),
      modeAvailable: config.modeId !== "neutral",
      side: config.side,
      rank: config.rankId
    },
    config: dataset.config
  };
};

export const compareCandidates = (dataset, state, heroIdA, heroIdB) => {
  const result = recommend(dataset, state);
  const find = (id) => result.ranked.find((entry) => entry.candidateId === id);
  return { a: find(heroIdA), b: find(heroIdB) };
};
