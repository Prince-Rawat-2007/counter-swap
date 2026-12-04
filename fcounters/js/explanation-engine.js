import { mechanismLabel } from "./matchup-analyzer.js";
import { titleCase, uniq } from "./utils.js";

export const buildExplanation = (dataset, result, { state }) => {
  const candidate = result.candidate;
  const entries = result.matchupAnalysis.entries;
  const known = entries.filter((entry) => entry.known);
  const unknown = entries.filter((entry) => !entry.known);

  // --- Why this character? ---------------------------------------------------
  const whyParts = [];
  if (result.factors.enemyMatchup.value !== null) {
    if (result.factors.enemyMatchup.value >= 60) {
      whyParts.push(`The enemy lineup is broadly favorable for ${candidate.name}: the aggregated matchup score is ${Math.round(result.factors.enemyMatchup.value)}/100.`);
    } else if (result.factors.enemyMatchup.value <= 40) {
      whyParts.push(`The enemy lineup is unfavorable for ${candidate.name}, and it is only ranked here because alternative options are worse or your preference compensates.`);
    } else {
      whyParts.push(`The enemy lineup is roughly even for ${candidate.name}.`);
    }
  }
  const favorable = known.filter((entry) => entry.overall >= 1).sort((a, b) => b.overall - a.overall);
  if (favorable.length) {
    whyParts.push(`You can pressure ${favorable.slice(0, 3).map((entry) => entry.enemy?.name).join(", ")} with a real advantage.`);
  }
  if (result.enemyComposition.multiSourceMechanisms > 0) {
    whyParts.push(`${result.enemyComposition.overlapIndex >= 0.5 ? "Multiple" : "Some"} enemy defensive mechanisms are covered by more than one hero, so individual matchups understate the difficulty and the overlap penalty is applied.`);
  } else if (result.enemyComposition.hasAntiDive) {
    whyParts.push("The enemy has anti-dive tools but they do not overlap, so you can wait out individual cooldowns.");
  } else if (result.enemyComposition.heroes.length) {
    whyParts.push("No meaningful anti-dive coverage was detected, which removes most of the risk a committed dive normally carries.");
  }
  if (result.factors.alliedSynergy.value !== null && result.allyAnalysis) {
    if (result.allyAnalysis.coordinatedDive >= 2) {
      whyParts.push("Your allied lineup has dive coordination, so defensive cooldowns get split instead of focused on you.");
    } else if (result.allyAnalysis.healingCount >= 2) {
      whyParts.push("Your allied lineup has enough sustain to cover the exit.");
    } else if (result.allyAnalysis.peelCount === 0 && result.allyAnalysis.allies.length >= 2) {
      whyParts.push("Your allied lineup has almost no peel, which raises the cost of a failed commit.");
    }
  }
  if (result.preferenceSuppressed) {
    whyParts.push(`${candidate.name} is one of your preferred heroes, but the viability gate detected a matchup profile that makes the dive consistently ineffective, so preference was down-weighted rather than overriding the matchup.`);
  } else if (result.preference.tier <= 1) {
    whyParts.push(`${candidate.name} is a top personal preference, and preference weighting is applied at ${Math.round((result.factors.preference.weight ?? 0) * 100)}% in this mode.`);
  }
  if (!entries.length) {
    whyParts.push("No enemy heroes are selected, so this ranking is a neutral baseline shaped only by preference, allied synergy and map.");
  }

  // --- Who you counter ------------------------------------------------------
  const counters = known
    .filter((entry) => entry.overall >= 1)
    .sort((a, b) => b.overall - a.overall)
    .map((entry) => ({
      enemyId: entry.enemyId,
      name: entry.enemy?.name,
      role: entry.enemy?.roles?.[0],
      overall: entry.overall,
      reason: entry.reason,
      mechanisms: entry.mechanisms.map(mechanismLabel)
    }));

  // --- Who counters you -----------------------------------------------------
  const counteredBy = known
    .filter((entry) => entry.overall <= -1)
    .sort((a, b) => a.overall - b.overall)
    .map((entry) => ({
      enemyId: entry.enemyId,
      name: entry.enemy?.name,
      role: entry.enemy?.roles?.[0],
      overall: entry.overall,
      reason: entry.reason,
      mechanisms: entry.mechanisms.map(mechanismLabel),
      abilities: (entry.enemy?.abilities ?? []).filter((ability) => (entry.mechanisms ?? []).includes(ability.tag))
    }));

  // --- How you bypass anti-dive ---------------------------------------------
  const allMechanisms = uniq(known.flatMap((entry) => entry.mechanisms ?? []));
  const bypass = dataset.adaptationFor(allMechanisms).map((item) => ({
    mechanism: item.mechanism,
    label: mechanismLabel(item.mechanism),
    text: item.text
  }));

  // --- Target priority ------------------------------------------------------
  const priorityConfig = dataset.config.targetPriority;
  const priority = {
    primary: known
      .filter((entry) => (entry.sub?.directDuelScore ?? -9) + (entry.sub?.backlineAccessScore ?? -9) >= 2)
      .sort((a, b) => (b.sub?.backlineAccessScore ?? 0) + (b.sub?.directDuelScore ?? 0) - ((a.sub?.backlineAccessScore ?? 0) + (a.sub?.directDuelScore ?? 0)))
      .map((entry) => ({ enemyId: entry.enemyId, name: entry.enemy?.name, role: entry.enemy?.roles?.[0], reason: entry.reason })),
    conditional: known
      .filter((entry) => entry.targetPriority === "conditional")
      .map((entry) => ({ enemyId: entry.enemyId, name: entry.enemy?.name, role: entry.enemy?.roles?.[0], reason: entry.reason })),
    avoid: known
      .filter((entry) => entry.targetPriority === "avoid" || entry.overall <= priorityConfig.avoidThreshold)
      .map((entry) => ({ enemyId: entry.enemyId, name: entry.enemy?.name, role: entry.enemy?.roles?.[0], reason: entry.reason }))
  };

  // --- Cooldowns to track ---------------------------------------------------
  const threatCooldowns = uniq(
    known
      .filter((entry) => entry.overall <= 1)
      .flatMap((entry) => (entry.enemy?.abilities ?? [])
        .filter((ability) => ["cc", "knockback", "root", "freeze", "sleep", "detain", "invulnerability", "barrier", "phase", "deployable", "trap", "reveal", "damage-reduction"].includes(ability.tag))
        .map((ability) => ({ ...ability, heroId: entry.enemy.id, heroName: entry.enemy.name, mechanism: entry.mechanisms })))
  )
    .sort((a, b) => (a.cooldown ?? 999) - (b.cooldown ?? 999))
    .slice(0, 10)
    .map((ability) => ({
      heroId: ability.heroId,
      heroName: ability.heroName,
      name: ability.name,
      tag: mechanismLabel(ability.tag),
      cooldown: ability.cooldown,
      description: ability.description
    }));

  // --- Recommended gameplay -------------------------------------------------
  const style = determineStyle(result);
  const gameplay = {
    style,
    approach: buildApproach(result, style),
    angles: buildAngles(result, style),
    engage: buildEngage(result, style),
    disengage: buildDisengage(result, style),
    targetFocus: targetFocusText(result, priority, style),
    coordination: buildCoordination(result),
    mistakes: buildMistakes(result, style)
  };

  // --- Responsibility -------------------------------------------------------
  const responsibilities = uniq([
    ...(candidate.responsibilities ?? []),
    ...mapResponsibilities(result, style)
  ]);

  // --- Confidence note ------------------------------------------------------
  const confidenceNote = result.confidence.label === "Low"
    ? "Low confidence: little of the selected matchup information is authored, so treat this ranking as a starting point rather than a verdict."
    : result.confidence.label === "Medium"
      ? "Medium confidence: most selected matchups are covered but some entries or inputs are unknown."
      : "High confidence: the selected inputs are well covered by the dataset.";

  return {
    why: whyParts,
    counters,
    counteredBy,
    bypass,
    priority,
    cooldowns: threatCooldowns,
    gameplay,
    responsibilities,
    confidenceNote,
    unknownEnemyIds: unknown.map((entry) => entry.enemyId),
    mechanisms: allMechanisms.map(mechanismLabel)
  };
};

const determineStyle = (result) => {
  const candidate = result.candidate;
  const overlap = result.enemyComposition.overlapIndex;
  const tags = candidate.tags ?? [];
  const values = result.factors.engagementEscape.value;

  if (overlap >= 0.55) {
    return tags.includes("flexible") || tags.includes("ranged-pressure") ? "off-angle pressure" : "soft dive";
  }
  if ((candidate.roles ?? []).includes("Vanguard") && !tags.includes("flexible")) return "coordinated dive";
  if (tags.includes("tank-shred") && result.enemyComposition.heroProfiles.filter((p) => p.hero.roles.includes("Vanguard")).length >= 2) return "frontline tank disruption";
  if (tags.includes("stealth") || tags.includes("flanker")) return "flank and assassinate";
  if (values !== null && values >= 70) return "hard dive";
  return "soft dive";
};

const buildApproach = (result, style) => {
  const names = result.enemyComposition.heroes.map((hero) => hero.name);
  const base = {
    "off-angle pressure": `Hold a safe off-angle and pressure ${names.slice(0, 2).join(" and ") || "the backline"} without hard-committing. Convert only once a defensive cooldown is spent.`,
    "soft dive": `Test the enemy backline with a short engage, then retreat before peel lands. Repeat until a cooldown is spent.`,
    "hard dive": `Commit directly onto the least protected support after the first peel cooldown is spent.`,
    "flank and assassinate": `Rotate through the flank, break line of sight, and enter when the target is looking the other way.`,
    "frontline tank disruption": `Grind the enemy frontline instead of forcing the backline; your value is denying space rather than confirmation.`,
    "coordinated dive": `Engage with an ally diver on the same target so the peel cannot cover both.`
  };
  const notes = [base[style] ?? base["soft dive"]];
  if (result.enemyComposition.multiSourceMechanisms > 0) {
    notes.push("Because defensive mechanisms overlap, the approach must spend at least one cooldown before the real engage.");
  }
  return notes;
};

const buildAngles = (result, style) => {
  const map = result.mapAnalysis;
  const notes = [];
  if (map?.available) {
    if (map.map.verticality >= 3) notes.push("Use the vertical entry rather than the ground-level corridor.");
    if (map.map.flankRoutes >= 4) notes.push("Take the side flank; the map has more routes than the enemy can cover.");
    if (map.map.chokepoints >= 4) notes.push("Avoid the main chokepoint; it is pre-aimed.");
    notes.push(...(map.notes ?? []));
  } else {
    notes.push("No map selected: choose the entry angle after seeing which side the enemy peel stands on.");
  }
  if (style === "off-angle pressure") notes.push("Prefer the angle the enemy frontline is not facing.");
  return notes.filter(Boolean);
};

const buildEngage = (result, style) => {
  const notes = [];
  const overlap = result.enemyComposition.overlapIndex;
  if (overlap >= 0.55) {
    notes.push("Engage only after the first defensive cooldown is used, and do not re-enter while the second is available.");
  } else {
    notes.push("Engage on your own timing; the enemy does not have a layered answer to wait out.");
  }
  if (result.allyAnalysis && result.allyAnalysis.coordinatedDive >= 2) {
    notes.push("Engage at the same time as your allied divers.");
  }
  if (result.factors.enemyMatchup.value !== null && result.factors.enemyMatchup.value < 45) {
    notes.push("The matchup is unfavorable: engage on the cooldown, not on the sightline.");
  }
  return notes;
};

const buildDisengage = (result, style) => {
  const notes = [];
  const escape = result.candidate.traits?.escape ?? 0;
  if (style === "off-angle pressure") {
    notes.push("Disengage is cheap: step back to pressure range instead of leaving the fight entirely.");
  } else if (escape <= 2) {
    notes.push("Your escape tools are weak: pre-plan the exit before entering and leave earlier than feels necessary.");
  } else {
    notes.push("Leave immediately when the kill is confirmed; greed on the second target is the usual death.");
  }
  if (result.enemyComposition.heroProfiles.some((profile) => profile.hero.tags?.includes("deployable"))) {
    notes.push("Expect automated damage on the exit line; do not exit through a covered corridor.");
  }
  return notes;
};

const targetFocusText = (result, priority, style) => {
  if (!result.matchupAnalysis.enemyIds?.length && !priority.primary.length && !priority.conditional.length) {
    return "No enemy heroes selected.";
  }
  const supports = priority.primary.filter((t) => t.role === "Strategist");
  const dps = priority.primary.filter((t) => t.role === "Duelist");
  const notes = [];
  if (style === "frontline tank disruption") {
    notes.push("Prioritise the enemy frontline even though it is not an assassination target.");
  } else if (supports.length) {
    notes.push(`Attack supports first: ${supports.map((t) => t.name).join(", ")}.`);
  } else if (dps.length) {
    notes.push(`Attack damage dealers first: ${dps.map((t) => t.name).join(", ")}.`);
  }
  if (priority.avoid.length) {
    notes.push(`Do not commit on ${priority.avoid.map((t) => t.name).join(", ")}.`);
  }
  return notes.join(" ");
};

const buildCoordination = (result) => {
  const notes = [];
  for (const pair of result.allyAnalysis?.knownPairs ?? []) {
    if (pair.synergy.coordination?.length) {
      notes.push(`${pair.ally.name}: ${pair.synergy.coordination.join("; ")}.`);
    }
  }
  if (result.allyAnalysis?.healingCount) {
    notes.push(`Your supports (${result.allyAnalysis.healerIds.map((id) => id).join(", ")}) can cover the exit; do not dive outside their line.`);
  }
  if (result.allyAnalysis?.peelCount) {
    notes.push(`Allied peel (${result.allyAnalysis.peelerIds.join(", ")}) can reset a failed engage; ask for it before the commit.`);
  }
  if (!notes.length) notes.push("Coordinate on the cooldown count rather than on a specific combo.");
  return notes;
};

const buildMistakes = (result, style) => {
  const notes = [];
  notes.push("Do not re-enter while the enemy's defensive cooldown is still available.");
  if (style === "hard dive") notes.push("Do not dive first into an enemy that has not committed anything.");
  if ((result.candidate.traits?.sustain ?? 0) <= 2) notes.push("Do not trade into sustained damage; you lose the long fight.");
  if (result.preferenceSuppressed) notes.push("Do not hold this pick just because you like it when the matchup profile is this bad.");
  if (!result.mapAnalysis?.available) notes.push("Do not assume map knowledge you do not have; pick the angle after seeing the setup.");
  return notes;
};

const mapResponsibilities = (result, style) => {
  const map = {
    "off-angle pressure": ["off-angle-pressure"],
    "soft dive": ["forcing-defensive-cooldowns"],
    "hard dive": ["backline-assassination"],
    "flank and assassinate": ["backline-assassination"],
    "frontline tank disruption": ["tank-disruption"],
    "coordinated dive": ["coordinated-dive"]
  };
  return map[style] ?? [];
};

export const responsibilityLabel = (value) => titleCase(value);
