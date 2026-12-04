import { buildExplanation } from "./explanation-engine.js";

const contribution = (result, key) => result.factors[key]?.value ?? null;

const describeWeakness = (result) => {
  const weaknesses = [];
  const enemy = result.factors.enemyMatchup.value;
  const antiDive = result.factors.antiDiveResistance.value;
  if (enemy !== null && enemy < 50) weaknesses.push("the enemy lineup is broadly unfavorable");
  if (antiDive !== null && antiDive < 45) weaknesses.push("the composition-level overlap specifically beats this dive");
  if ((result.candidate.traits?.sustain ?? 0) <= 2) weaknesses.push("it has low personal sustain");
  if ((result.candidate.traits?.escape ?? 0) <= 2) weaknesses.push("it has weak disengage tools");
  if (result.enemyComposition.heroProfiles.some((profile) => profile.hero.tags?.includes("auto-aim"))) weaknesses.push("the enemy has auto-aim against a mobility dive");
  return weaknesses;
};

const describeStrength = (result) => {
  const strengths = [];
  const enemy = result.factors.enemyMatchup.value;
  if (enemy !== null && enemy >= 60) strengths.push("the enemy matchup profile is genuinely favorable");
  if (result.compositionRules.applied.some((rule) => rule.points > 0)) strengths.push("composition bonuses apply");
  if ((result.allyAnalysis?.coordinatedDive ?? 0) >= 2) strengths.push("allied dive coordination splits the peel");
  if ((result.preference?.value ?? 0) >= 70) strengths.push("it is one of your high-preference heroes");
  if ((result.candidate.traits?.escape ?? 0) >= 4) strengths.push("it has dependable disengage");
  return strengths;
};

const viabilityBandFor = (dataset, score) => {
  const bands = dataset.config.viabilityGate?.bands ?? [];
  if (score === null) return null;
  const sorted = bands.slice().sort((a, b) => b.min - a.min);
  return sorted.find((band) => score >= band.min) ?? sorted[sorted.length - 1] ?? null;
};

export const buildCounterSwap = (dataset, recommendation, state) => {
  const config = dataset.config.swap;
  const currentId = state.config.currentHeroId;
  const incumbent = currentId ? recommendation.ranked.find((result) => result.candidateId === currentId) ?? null : null;
  const ranked = recommendation.ranked;
  const top = ranked[0] ?? null;

  const excludingCurrent = ranked.filter((result) => result.candidateId !== currentId);
  const bestAlternative = excludingCurrent[0] ?? null;

  if (!currentId) {
    return {
      hasCurrentHero: false,
      message: "Pick your current hero to see a stay-or-swap decision flow.",
      incumbent: null,
      bestAlternative: bestAlternative
        ? {
            candidateId: bestAlternative.candidateId,
            name: bestAlternative.candidate.name,
            score: bestAlternative.score,
            grade: bestAlternative.grade
          }
        : null
    };
  }

  if (!incumbent) {
    return {
      hasCurrentHero: true,
      message: "The current hero is banned or is not an eligible dive DPS, so no comparison can be made.",
      incumbent: null,
      bestAlternative: bestAlternative
        ? { candidateId: bestAlternative.candidateId, name: bestAlternative.candidate.name, score: bestAlternative.score, grade: bestAlternative.grade }
        : null
    };
  }

  const problems = incumbent.matchupAnalysis.knownEntries
    .filter((entry) => entry.overall <= -1)
    .sort((a, b) => a.overall - b.overall)
    .map((entry) => ({
      enemyId: entry.enemyId,
      name: entry.enemy?.name,
      overall: entry.overall,
      reason: entry.reason,
      mechanisms: entry.mechanisms
    }));

  const overlapProblem = incumbent.enemyComposition.overlapIndex >= 0.5;
  const gap = bestAlternative && bestAlternative.score !== null && incumbent.score !== null
    ? bestAlternative.score - incumbent.score
    : null;

  const criticalCount = problems.filter((problem) => problem.overall <= -2).length;
  const preferredHero = (incumbent.preference?.tier ?? 3) <= 2;

  const stayReasons = [];
  const swapReasons = [];

  if (incumbent.score !== null && incumbent.score >= config.recommendSwapBelowScore) stayReasons.push(`${incumbent.candidate.name} still scores ${incumbent.score}/100 in this exact composition.`);
  if (incumbent.preferenceSuppressed) swapReasons.push("The viability gate fired: the matchup profile makes this preference consistently ineffective.");
  if (criticalCount >= config.criticalEnemyCountForSwapTalk) swapReasons.push(`${criticalCount} hard counters are present in the enemy lineup.`);
  if (overlapProblem) swapReasons.push("The enemy composition overlaps its defensive mechanisms, so this dive's window is structurally denied, not just individually bad.");
  if (gap !== null && gap <= config.meaningfulGap && incumbent.score >= config.recommendSwapBelowScore) stayReasons.push("The best alternative is not meaningfully better, so switching costs familiarity for no gain.");
  if (gap !== null && gap > config.meaningfulGap) swapReasons.push(`The best alternative is ${gap.toFixed(1)} points better in this composition.`);
  if (preferredHero && !incumbent.preferenceSuppressed) stayReasons.push("Switching away from a preferred hero requires a real, specific reason; a small score difference is not one.");

  const swapRecommended = swapReasons.length > 0 && gap !== null && gap > config.meaningfulGap
    ? true
    : incumbent.preferenceSuppressed || (incumbent.score !== null && incumbent.score < config.recommendSwapBelowScore && (gap ?? 0) > 0);

  const incumbentExplanation = buildExplanation(dataset, incumbent, { state });

  return {
    hasCurrentHero: true,
    currentHero: { candidateId: incumbent.candidateId, name: incumbent.candidate.name },
    currentScore: incumbent.score,
    currentGrade: incumbent.grade,
    viabilityBand: viabilityBandFor(dataset, incumbent.score),
    incumbent,
    nonexistentHero: null,
    shouldStay: !swapRecommended,
    swapRecommended,
    gap,
    problems,
    overlapProblem,
    stayReasons,
    swapReasons,
    adaptWithoutSwapping: incumbentExplanation.gameplay.mistakes.concat(
      incumbentExplanation.bypass.slice(0, 3).map((item) => item.text)
    ),
    bestAlternative: bestAlternative
      ? {
          candidateId: bestAlternative.candidateId,
          name: bestAlternative.candidate.name,
          score: bestAlternative.score,
          grade: bestAlternative.grade,
          solves: describeWeakness(incumbent),
          introduces: describeWeakness(bestAlternative),
          strengths: describeStrength(bestAlternative),
          preferenceTier: bestAlternative.preference.tier,
          confidence: bestAlternative.confidence.label
        }
      : null,
    alternatives: ranked.slice(0, 5).map((result) => ({
      candidateId: result.candidateId,
      name: result.candidate.name,
      score: result.score,
      grade: result.grade,
      tier: result.preference.tier
    })),
    topAlternative: top?.candidateId !== incumbent.candidateId ? top : null
  };
};

export const swapDecisionFlow = (counterSwap) => {
  if (!counterSwap?.hasCurrentHero || !counterSwap.currentHero) return [];
  const flow = [
    { label: "Stay on current hero", verdict: !counterSwap.swapRecommended, reasons: counterSwap.stayReasons },
    { label: "Adapt without swapping", verdict: !counterSwap.swapRecommended, reasons: counterSwap.adaptWithoutSwapping.slice(0, 4) },
    { label: "Swap to best alternative", verdict: counterSwap.swapRecommended, reasons: counterSwap.swapReasons }
  ];
  return flow;
};

export const factorContribution = contribution;
