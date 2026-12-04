import { clamp, mean, sum, uniq } from "./utils.js";

const heroMatchesAny = (hero, ids = []) => ids.includes(hero.id);
const heroHasTags = (hero, tags = []) => {
  const heroTags = hero.tags ?? [];
  return tags.some((tag) => heroTags.includes(tag));
};
const heroHasRole = (hero, roles = []) => roles.some((role) => hero.roles.includes(role));

const abilityTags = (hero) => uniq([
  ...(hero.tags ?? []),
  ...(hero.abilities ?? []).map((ability) => ability.tag).filter(Boolean)
]);

const heroHasAbilityTags = (hero, tags = []) => {
  const owned = abilityTags(hero);
  return tags.some((tag) => owned.includes(tag));
};

const describeRequirement = (require = {}) => {
  const parts = [];
  if (require.heroIds?.length) parts.push(`${require.minCount ?? require.heroIds.length}+ of ${require.heroIds.length} named heroes`);
  if (require.tags?.length) parts.push(`${require.minCount ?? 1}+ with ${require.tags.join("/")}`);
  if (require.roles?.length) parts.push(`${require.minCount ?? 2}+ ${require.roles.join("/")}`);
  return parts.join(" and ") || "any lineup";
};

const matchesRequirement = (heroes, require = {}) => {
  if (!heroes.length) return false;
  const requirementSets = [];

  if (require.heroIds) {
    requirementSets.push({
      count: heroes.filter((hero) => heroMatchesAny(hero, require.heroIds)).length,
      min: require.minCount ?? 1,
      max: require.maxCount
    });
  }
  if (require.tags) {
    requirementSets.push({
      count: heroes.filter((hero) => heroHasTags(hero, require.tags) || heroHasAbilityTags(hero, require.tags)).length,
      min: require.minCount ?? 1,
      max: require.maxCount
    });
  }
  if (require.roles) {
    requirementSets.push({
      count: heroes.filter((hero) => heroHasRole(hero, require.roles)).length,
      min: require.minCount ?? 2,
      max: require.maxCount
    });
  }

  if (!requirementSets.length) return false;
  return requirementSets.every(({ count, min = 0, max }) => count >= min && (max === undefined || count <= max));
};

const matchesConditions = (heroes, condition = {}) => {
  if (condition.allyCountMin !== undefined && heroes.length < condition.allyCountMin) return false;
  if (condition.enemyCountMin !== undefined && heroes.length < condition.enemyCountMin) return false;
  if (condition.allyCountMax !== undefined && heroes.length > condition.allyCountMax) return false;
  if (condition.excludeTags?.length) {
    const violating = heroes.filter((hero) => heroHasTags(hero, condition.excludeTags) || heroHasAbilityTags(hero, condition.excludeTags));
    if (violating.length) return false;
  }
  return true;
};

const heroStatFlags = (hero) => {
  const tags = abilityTags(hero);
  return {
    assassin: (hero.traits?.burst ?? 0) >= 4 && (hero.roles.includes("Duelist") || hero.dive),
    committed: tags.includes("committed") || (hero.dive === true && (hero.traits?.range ?? 5) <= 2),
    flexible: tags.includes("flexible") || tags.includes("ranged-pressure") || tags.includes("stealth"),
    "tank-shred": tags.includes("tank-shred") || ((hero.traits?.shieldBreak ?? 0) >= 4),
    "anti-air": (hero.traits?.antiAir ?? 0) >= 4 || tags.includes("aerial"),
    aerial: tags.includes("aerial"),
    stealth: tags.includes("stealth"),
    flanker: tags.includes("flanker"),
    "coordinated-dive": tags.includes("coordinated-dive")
  };
};

const effectMatchesCandidate = (effect, hero) => {
  const when = effect.when ?? {};
  if (when.candidateTags?.length) {
    const flags = heroStatFlags(hero);
    const tags = abilityTags(hero);
    const satisfied = when.candidateTags.some((tag) => tags.includes(tag) || flags[tag] === true);
    if (!satisfied) return false;
  }
  if (when.candidateIds?.length && !when.candidateIds.includes(hero.id)) return false;
  return true;
};

export const evaluateCompositionRules = (dataset, { candidate, enemyIds, allyIds, side, mapId, modeId }) => {
  const enemies = enemyIds.map((id) => dataset.getHero(id)).filter(Boolean);
  const allies = allyIds.map((id) => dataset.getHero(id)).filter(Boolean);
  const applied = [];
  const skipped = [];

  for (const rule of dataset.rules) {
    const scope = rule.appliesTo === "ally" ? allies : enemies;
    const scopeIds = rule.appliesTo === "ally" ? allyIds : enemyIds;

    if (!matchesRequirement(scope, rule.require)) {
      skipped.push({ rule, reason: "requirement not met" });
      continue;
    }
    if (!matchesConditions(scope, rule.condition ?? {})) {
      skipped.push({ rule, reason: "condition not met" });
      continue;
    }

    for (const effect of rule.effects) {
      if (!effectMatchesCandidate(effect, candidate)) continue;
      applied.push({
        ruleId: rule.id,
        ruleName: rule.name,
        category: rule.category,
        points: effect.points,
        explanation: effect.explanation,
        mechanisms: rule.mechanisms ?? [],
        gameplay: rule.gameplay ?? [],
        confidence: rule.confidence ?? "medium",
        matchedHeroIds: scopeIds,
        requirement: describeRequirement(rule.require)
      });
    }
  }

  const total = sum(applied.map((entry) => entry.points));
  return { applied, skipped, total };
};

/**
 * Group rules so overlapping-mechanism rules are not double-counted.
 * Only the single strongest applicable overlap rule contributes; the rest are
 * recorded as suppressed so the UI can explain what was absorbed.
 */
export const applyCompositionRulesWithDedup = (evaluated) => {
  const applied = [];
  const suppressed = [];

  const groups = new Map();
  for (const entry of evaluated.applied) {
    const category = entry.category ?? "other";
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(entry);
  }

  for (const [category, entries] of groups.entries()) {
    if (category !== "enemy_anti_dive_overlap") {
      applied.push(...entries);
      continue;
    }
    const sorted = entries.slice().sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
    const [strongest, ...rest] = sorted;
    if (strongest) applied.push({ ...strongest, dedupedCategory: category });
    for (const entry of rest) {
      suppressed.push({
        ...entry,
        points: 0,
        suppressedReason: `Absorbed into "${strongest.ruleName}" so the same defensive overlap is not counted twice.`
      });
    }
  }

  return { ...evaluated, applied, suppressed, total: sum(applied.map((entry) => entry.points)) };
};

/**
 * Map and side suitability. Unknown map or neutral side must not penalise.
 */
export const analyzeMapObjective = (dataset, { candidate, mapId, modeId, side }) => {
  const map = dataset.getMap(mapId);
  const mode = dataset.getMode(modeId);
  const tags = abilityTags(candidate);

  const signals = [];
  const notes = [];

  if (!map) {
    return {
      available: false,
      score: null,
      notes: ["No map selected: map suitability is treated as unknown."],
      signals: []
    };
  }

  const vertical = tags.includes("aerial") || tags.includes("mobility");
  const flexible = tags.includes("flexible") || tags.includes("ranged-pressure");
  const committed = tags.includes("committed");

  if (map.verticality >= 3) {
    const value = vertical ? 78 : committed ? 52 : 62;
    signals.push({ name: "Verticality", value, weight: 1, note: vertical ? "You can use the vertical entries." : "The map is vertical but you cannot use it well." });
  }
  if (map.flankRoutes >= 4) {
    const value = tags.includes("flanker") || tags.includes("stealth") ? 82 : committed ? 64 : 70;
    signals.push({ name: "Flank routes", value, weight: 1, note: "Multiple flanks reward an angled entry." });
  }
  if (map.chokepoints >= 4) {
    const value = committed ? 38 : 58;
    signals.push({ name: "Chokepoints", value, weight: 1, note: committed ? "Heavy chokepoints catch committed dives." : "Chokepoints exist but you are not forced into them." });
  }
  if (map.openSpaces >= 3) {
    const value = committed ? 55 : 66;
    signals.push({ name: "Open spaces", value, weight: 1, note: "Open space means you are visible but can rotate." });
  }
  if (map.enclosedSpaces >= 3) {
    const value = committed ? 42 : 64;
    signals.push({ name: "Enclosed spaces", value, weight: 1, note: "Enclosed spaces punish the commit and reward pressure." });
  }
  if ((map.tags ?? []).includes("dive-friendly")) {
    signals.push({ name: "Dive-friendly layout", value: 80, weight: 1.2, note: "The layout supports dive entries." });
  }
  if ((map.tags ?? []).includes("anti-dive")) {
    signals.push({ name: "Anti-dive layout", value: committed ? 30 : 48, weight: 1.2, note: "The layout works against committed dives." });
  }

  if (side === "attack") notes.push(map.attackNotes ?? "");
  if (side === "defense") notes.push(map.defenseNotes ?? "");

  const value = signals.length ? sum(signals.map((s) => s.value * s.weight)) / sum(signals.map((s) => s.weight)) : 60;
  return {
    available: true,
    map,
    mode,
    score: clamp(value),
    signals,
    notes: notes.filter(Boolean),
    tags
  };
};

export const summarizeComposition = (enemies, allies) => ({
  enemies: enemies.map((hero) => ({ id: hero.id, name: hero.name, roles: hero.roles, antiDive: hero.antiDive, dive: hero.dive })),
  allies: allies.map((hero) => ({ id: hero.id, name: hero.name, roles: hero.roles, dive: hero.dive })),
  enemyRoles: {
    vanguard: enemies.filter((h) => h.roles.includes("Vanguard")).length,
    duelist: enemies.filter((h) => h.roles.includes("Duelist")).length,
    strategist: enemies.filter((h) => h.roles.includes("Strategist")).length
  },
  allyRoles: {
    vanguard: allies.filter((h) => h.roles.includes("Vanguard")).length,
    duelist: allies.filter((h) => h.roles.includes("Duelist")).length,
    strategist: allies.filter((h) => h.roles.includes("Strategist")).length
  },
  average: (values) => mean(values)
});
