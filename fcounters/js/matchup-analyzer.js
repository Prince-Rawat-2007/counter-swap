import { averageScore, clamp, evidenceWeight, mean, scaleToScore, sum, uniq } from "./utils.js";

const SUB_SCORES = ["directDuelScore", "backlineAccessScore", "survivabilityScore", "bypassScore", "valueScore"];

export const MECHANISM_LABELS = {
  cc: "crowd control",
  "mobility-denial": "movement denial",
  deployable: "automated deployables",
  invulnerability: "invulnerability",
  "damage-reduction": "damage reduction",
  knockback: "knockback and displacement",
  root: "roots and snares",
  reveal: "reveal and tracking",
  barrier: "barriers",
  "burst-heal": "burst healing",
  phase: "phase and escape tools",
  freeze: "freeze",
  sleep: "sleep",
  blind: "blind",
  sustain: "sustain",
  revive: "revive",
  trap: "traps",
  detain: "detain and grabs",
  "auto-aim": "auto-aim",
  "one-shot": "one-shot threat",
  "area-denial": "area denial"
};

export const mechanismLabel = (mechanism) => MECHANISM_LABELS[mechanism] ?? mechanism;

/**
 * Per-enemy evaluation. Returns per-pair detail plus the aggregated matchup view.
 * Unknown entries stay `null` and are reported as unknown, never coerced to neutral.
 */
export const analyzeMatchups = (dataset, { candidateId, enemyIds }) => {
  const candidate = dataset.getHero(candidateId);
  const entries = enemyIds.map((enemyId) => {
    const enemy = dataset.getHero(enemyId);
    const matchup = dataset.getMatchup(candidateId, enemyId);
    const known = matchup !== null && typeof matchup.overallScore === "number" && Number.isFinite(matchup.overallScore);
    const evidence = known ? (matchup.confidence ?? "medium") : null;
    return {
      enemyId,
      enemy,
      matchup,
      known,
      evidence,
      weight: known ? evidenceWeight(evidence) : 0,
      overall: known ? matchup.overallScore : null,
      sub: Object.fromEntries(SUB_SCORES.map((key) => [key, known && typeof matchup[key] === "number" ? matchup[key] : null])),
      mechanisms: known ? uniq(matchup.mechanisms ?? []) : uniq((enemy?.threat ? [] : [])),
      reason: known ? matchup.reason ?? "" : "No authored matchup entry: treated as unknown, not neutral.",
      targetPriority: known ? matchup.targetPriority ?? null : null,
      confidence: known ? matchup.confidence ?? null : null
    };
  });

  const knownEntries = entries.filter((entry) => entry.known);
  const unknownIds = entries.filter((entry) => !entry.known).map((entry) => entry.enemyId);

  const weightOf = (entry) => entry.weight || 1;

  // Overall matchup: weighted average of known overall scores.
  const overallWeighted = knownEntries.length
    ? sum(knownEntries.map((entry) => entry.overall * weightOf(entry))) / sum(knownEntries.map(weightOf))
    : null;

  const subAggregate = Object.fromEntries(SUB_SCORES.map((key) => {
    const usable = knownEntries.filter((entry) => entry.sub[key] !== null);
    if (!usable.length) return [key, null];
    return [key, sum(usable.map((entry) => entry.sub[key] * weightOf(entry))) / sum(usable.map(weightOf))];
  }));

  const counts = { favorable: 0, neutral: 0, unfavorable: 0, unknown: unknownIds.length };
  for (const entry of knownEntries) {
    if (entry.overall >= 1) counts.favorable += 1;
    else if (entry.overall <= -1) counts.unfavorable += 1;
    else counts.neutral += 1;
  }

  /**
   * Anti-dive breadth, using the documented research methodology:
   *   3*hardFavourable + 2*favourable + 1*decent - 1*unfavourable - 3*hardCountered
   * normalised with (raw + 3N) / (6N) * 100 so 50 is neutral and the 0-100
   * range is respected for any N, including a single selected enemy.
   * This keeps the engine's absolute numbers comparable to the source tier list
   * (e.g. Human Torch 68.3, Black Cat 46.7) instead of inventing its own scale.
   */
  const breadthRaw = knownEntries.reduce((total, entry) => {
    if (entry.overall >= 2) return total + 3;
    if (entry.overall === 1) return total + 2;
    if (entry.overall === 0) return total + 1;
    if (entry.overall === -1) return total - 1;
    return total - 3;
  }, 0);
  const breadthKnown = knownEntries.length;
  const breadth = breadthKnown ? clamp(((breadthRaw + 3 * breadthKnown) / (6 * breadthKnown)) * 100) : null;

  return {
    candidateId,
    candidate,
    entries,
    knownEntries,
    unknownIds,
    enemyKnownCount: knownEntries.length,
    enemyCount: enemyIds.length,
    coverage: enemyIds.length ? knownEntries.length / enemyIds.length : null,
    overall: overallWeighted,
    overallScore: scaleToScore(overallWeighted),
    breadthRaw,
    breadth,
    subAggregate,
    subScores: Object.fromEntries(Object.entries(subAggregate).map(([key, value]) => [key, scaleToScore(value)])),
    counts
  };
};

/**
 * Composition-level anti-dive analysis.
 * Overlapping mechanics are counted once per mechanism but tracked per hero so the
 * overlap multiplier reflects breadth of sources rather than duplicated tags.
 */
export const analyzeEnemyComposition = (dataset, { enemyIds }) => {
  const heroes = enemyIds.map((id) => dataset.getHero(id)).filter(Boolean);
  const mechanismSources = new Map();
  const heroProfiles = [];

  for (const hero of heroes) {
    const tags = uniq([...(hero.tags ?? []), ...(hero.threat ? Object.keys(hero.threat).filter((key) => (hero.threat[key] ?? 0) >= 3) : [])]);
    const mechanisms = uniq([
      ...tags.filter((tag) => MECHANISM_LABELS[tag]),
      ...(hero.abilities ?? []).map((ability) => ability.tag).filter(Boolean)
    ]);
    for (const mechanism of mechanisms) {
      if (!MECHANISM_LABELS[mechanism]) continue;
      if (!mechanismSources.has(mechanism)) mechanismSources.set(mechanism, []);
      mechanismSources.get(mechanism).push(hero.id);
    }
    heroProfiles.push({
      hero,
      antiDiveSeverity: hero.antiDiveSeverity ?? 0,
      mechanisms,
      threat: hero.threat ?? {}
    });
  }

  const mechanisms = [...mechanismSources.entries()]
    .map(([mechanism, sources]) => ({ mechanism, sources, count: sources.length }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count || (MECHANISM_LABELS[a.mechanism] > MECHANISM_LABELS[b.mechanism] ? 1 : -1));

  const dedicatedAntiDive = heroes.filter((hero) => hero.antiDive === "dedicated");
  const situationalAntiDive = heroes.filter((hero) => hero.antiDive === "situational");
  const antiDivePressure = heroes.reduce((total, hero) => total + (hero.antiDiveSeverity ?? 0), 0);

  // Distinct-mechanism overlap: the strongest signal that individual matchups understate the problem.
  const distinctMechanisms = mechanisms.length;
  const multiSourceMechanisms = mechanisms.filter((entry) => entry.count >= 2).length;
  const overlapIndex = clamp((multiSourceMechanisms * 2 + distinctMechanisms) / 12, 0, 1);

  const threatSum = (key) => mean(heroes.map((hero) => hero.threat?.[key] ?? null)) ?? 0;
  const threatProfile = {
    cc: threatSum("cc"),
    burst: threatSum("burst"),
    mobilityDenial: threatSum("mobilityDenial"),
    defensiveCd: threatSum("defensiveCd"),
    deployables: threatSum("deployables"),
    peel: threatSum("peel"),
    reveal: threatSum("reveal")
  };

  return {
    heroes,
    heroProfiles,
    mechanisms,
    mechanismMap: mechanismSources,
    antiDivePressure,
    dedicatedAntiDive,
    situationalAntiDive,
    distinctMechanisms,
    multiSourceMechanisms,
    overlapIndex,
    threatProfile,
    hasAntiDive: dedicatedAntiDive.length + situationalAntiDive.length > 0,
    coverage: heroes.length ? heroes.filter((hero) => hero.antiDive !== undefined).length / heroes.length : null
  };
};

/**
 * Allied side analysis: coordinated dive potential, healing and peel support.
 */
export const analyzeAllyComposition = (dataset, { candidateId, allyIds }) => {
  const allies = allyIds.map((id) => dataset.getHero(id)).filter(Boolean);
  const pairs = allies.map((ally) => {
    const synergy = dataset.getSynergy(candidateId, ally.id);
    return { ally, synergy, known: synergy !== null };
  });

  const knownPairs = pairs.filter((pair) => pair.known);
  const synergyAverage = knownPairs.length
    ? mean(knownPairs.map((pair) => pair.synergy.synergyScore))
    : null;

  const has = (tag) => allies.some((ally) => (ally.tags ?? []).includes(tag));
  const roleCount = (role) => allies.filter((ally) => ally.roles.includes(role)).length;
  const healers = allies.filter((ally) => ally.roles.includes("Strategist") && (ally.traits?.sustain ?? 0) >= 3);
  const peelers = allies.filter((ally) => (ally.traits?.peel ?? 0) >= 4 || (ally.tags ?? []).includes("barrier"));

  return {
    allies,
    pairs,
    knownPairs,
    unknownAllyIds: pairs.filter((pair) => !pair.known).map((pair) => pair.ally.id),
    synergyAverage,
    synergyScore: scaleToScore(synergyAverage),
    coordinatedDive: allies.filter((ally) => ally.dive).length,
    dedicatedDive: allies.filter((ally) => ally.dive && (ally.tags ?? []).includes("coordinated-dive")).length,
    healingCount: healers.length,
    healingProfile: averageScore(healers.map((ally) => ((ally.traits?.sustain ?? 0) / 5) * 100)),
    healerIds: healers.map((ally) => ally.id),
    peelCount: peelers.length,
    peelerIds: peelers.map((ally) => ally.id),
    supportCount: roleCount("Strategist"),
    vanguardCount: roleCount("Vanguard"),
    duelistCount: roleCount("Duelist"),
    coverage: allyIds.length ? knownPairs.length / allyIds.length : null,
    hasVision: has("reveal")
  };
};
