import { deepClone } from "./utils.js";

export const DATASET_FILES = [
  "metadata",
  "heroes",
  "matchups",
  "synergies",
  "composition-rules",
  "maps",
  "preferences",
  "scoring-config"
];

export const DATASET_PATHS = Object.fromEntries(
  DATASET_FILES.map((name) => [name, `data/${name}.json`])
);

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const requireArray = (errors, object, key, label) => {
  if (!Array.isArray(object[key])) errors.push(`${label}.${key} must be an array`);
};

const requireObject = (errors, object, key, label) => {
  if (!isObject(object[key])) errors.push(`${label}.${key} must be an object`);
};

export const validateDataset = (dataset) => {
  const errors = [];
  const warnings = [];

  if (!isObject(dataset)) {
    return { valid: false, errors: ["Dataset must be an object of named files"], warnings };
  }

  for (const name of DATASET_FILES) {
    if (!isObject(dataset[name])) {
      errors.push(`Missing dataset file: ${name}`);
    }
  }
  if (errors.length) return { valid: false, errors, warnings };

  requireArray(errors, dataset.heroes, "heroes", "heroes");
  requireArray(errors, dataset.matchups, "entries", "matchups");
  requireArray(errors, dataset.synergies, "entries", "synergies");
  requireArray(errors, dataset["composition-rules"], "rules", "composition-rules");
  requireArray(errors, dataset.maps, "maps", "maps");
  requireArray(errors, dataset.preferences, "heroPreferences", "preferences");
  requireObject(errors, dataset["scoring-config"], "baseWeights", "scoring-config");
  requireObject(errors, dataset["scoring-config"], "modes", "scoring-config");

  if (errors.length) return { valid: false, errors, warnings };

  const heroIds = new Set();
  for (const [index, hero] of dataset.heroes.heroes.entries()) {
    const label = `heroes[${index}]`;
    if (!hero.id || typeof hero.id !== "string") errors.push(`${label}.id is required`);
    if (!hero.name || typeof hero.name !== "string") errors.push(`${label}.name is required`);
    if (!Array.isArray(hero.roles) || !hero.roles.length) errors.push(`${label}.roles must list at least one role`);
    if (hero.id && heroIds.has(hero.id)) errors.push(`Duplicate hero id: ${hero.id}`);
    if (hero.id) heroIds.add(hero.id);
  }

  const known = (id) => heroIds.has(id);

  for (const [index, entry] of dataset.matchups.entries.entries()) {
    const label = `matchups[${index}]`;
    if (!known(entry.heroId)) errors.push(`${label}.heroId references unknown hero "${entry.heroId}"`);
    if (!known(entry.enemyId)) errors.push(`${label}.enemyId references unknown hero "${entry.enemyId}"`);
    for (const key of ["overallScore"]) {
      const value = entry[key];
      if (value !== null && value !== undefined && ![2, 1, 0, -1, -2].includes(value)) {
        errors.push(`${label}.${key} must be +2/+1/0/-1/-2 or null`);
      }
    }
  }

  for (const [index, entry] of dataset.synergies.entries.entries()) {
    const label = `synergies[${index}]`;
    if (!known(entry.heroId)) errors.push(`${label}.heroId references unknown hero "${entry.heroId}"`);
    if (!known(entry.allyId)) errors.push(`${label}.allyId references unknown hero "${entry.allyId}"`);
  }

  const prefIds = new Set();
  for (const [index, pref] of dataset.preferences.heroPreferences.entries()) {
    const label = `preferences[${index}]`;
    if (!known(pref.heroId)) errors.push(`${label}.heroId references unknown hero "${pref.heroId}"`);
    if (typeof pref.preferenceScore !== "number") errors.push(`${label}.preferenceScore must be a number`);
    if (prefIds.has(pref.heroId)) warnings.push(`Duplicate preference for ${pref.heroId}; last one wins`);
    prefIds.add(pref.heroId);
  }

  const ruleIds = new Set();
  for (const [index, rule] of dataset["composition-rules"].rules.entries()) {
    const label = `composition-rules[${index}]`;
    if (!rule.id) errors.push(`${label}.id is required`);
    if (ruleIds.has(rule.id)) errors.push(`Duplicate rule id: ${rule.id}`);
    ruleIds.add(rule.id);
    if (!rule.require || typeof rule.require !== "object") errors.push(`${label}.require is required`);
    if (!Array.isArray(rule.effects) || !rule.effects.length) errors.push(`${label}.effects must be a non-empty array`);
    for (const [effectIndex, effect] of (rule.effects ?? []).entries()) {
      if (typeof effect.points !== "number") errors.push(`${label}.effects[${effectIndex}].points must be a number`);
    }
  }

  const mapIds = new Set();
  for (const [index, map] of dataset.maps.maps.entries()) {
    if (!map.id) errors.push(`maps[${index}].id is required`);
    if (mapIds.has(map.id)) errors.push(`Duplicate map id: ${map.id}`);
    mapIds.add(map.id);
  }

  const weightKeys = Object.keys(dataset["scoring-config"].baseWeights);
  for (const key of weightKeys) {
    const weight = dataset["scoring-config"].baseWeights[key];
    if (typeof weight !== "number" || weight < 0) errors.push(`scoring-config.baseWeights.${key} must be a non-negative number`);
  }

  return { valid: errors.length === 0, errors, warnings };
};

const fetchJson = async (path) => {
  const response = await fetch(path, { cache: "no-cache" });
  if (!response.ok) throw new Error(`Failed to load ${path} (${response.status})`);
  return response.json();
};

// Merge user-edited dataset files from localStorage over the shipped defaults.
const mergeUserOverrides = (baseDataset, overrides) => {
  const merged = deepClone(baseDataset);
  for (const name of DATASET_FILES) {
    const override = overrides?.[name];
    if (!override || typeof override !== "object") continue;
    merged[name] = deepClone(override);
  }
  return merged;
};

export const loadDataset = async ({ userOverrides = null } = {}) => {
  const loaded = {};
  await Promise.all(
    DATASET_FILES.map(async (name) => {
      loaded[name] = await fetchJson(DATASET_PATHS[name]);
    })
  );

  const base = loaded;
  const baseValidation = validateDataset(base);
  if (!baseValidation.valid) {
    throw new Error(`Shipped dataset is invalid: ${baseValidation.errors.join("; ")}`);
  }

  if (userOverrides) {
    const merged = mergeUserOverrides(base, userOverrides);
    const validation = validateDataset(merged);
    if (!validation.valid) {
      console.warn("User dataset overrides are invalid; falling back to defaults.", validation.errors);
      return { dataset: base, defaults: base, validation: baseValidation, usedOverrides: false };
    }
    return { dataset: merged, defaults: base, validation, usedOverrides: true };
  }

  return { dataset: base, defaults: base, validation: baseValidation, usedOverrides: false };
};

export const exportDataset = (dataset) => {
  const exported = {};
  for (const name of DATASET_FILES) {
    exported[name] = dataset[name];
  }
  return exported;
};
