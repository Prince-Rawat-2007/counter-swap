import { DATASET_FILES, exportDataset, validateDataset } from "./data-loader.js";
import { clearAllStorage, clearDatasetOverrides, saveDatasetOverrides } from "./state.js";
import { deepClone } from "./utils.js";

// These helpers accept the `createDataset()` wrapper (not the raw bundle) so the
// UI and the tests share the same object shape.
export const findMissingMatchups = (dataset) => {
  const heroIds = dataset.heroes.map((hero) => hero.id);
  const candidates = dataset.candidates;
  const known = new Set(dataset.raw.matchups.entries.map((entry) => `${entry.heroId}|${entry.enemyId}`));
  const missing = [];
  for (const candidate of candidates) {
    for (const enemy of heroIds) {
      if (enemy === candidate.id) continue;
      if (!known.has(`${candidate.id}|${enemy}`)) missing.push({ heroId: candidate.id, enemyId: enemy });
    }
  }
  return missing;
};

export const datasetStats = (dataset) => {
  const missing = findMissingMatchups(dataset);
  const candidates = dataset.candidates;
  const enemyIds = dataset.heroes.map((hero) => hero.id);
  const possible = candidates.length * (enemyIds.length - 1);
  const authored = possible - missing.length;
  return {
    heroCount: dataset.heroes.length,
    candidateCount: candidates.length,
    matchupEntries: dataset.raw.matchups.entries.length,
    synergyEntries: dataset.raw.synergies.entries.length,
    ruleCount: dataset.rules.length,
    mapCount: dataset.maps.length,
    missing,
    coverage: possible ? authored / possible : 0,
    possible,
    authored
  };
};

export const downloadJson = (filename, data) => {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

export const exportAll = (dataset) => {
  downloadJson(`marvel-rivals-counterpick-dataset.json`, exportDataset(dataset.raw));
};

export const exportSingle = (dataset, name) => {
  if (!DATASET_FILES.includes(name)) throw new Error(`Unknown dataset file: ${name}`);
  downloadJson(`marvel-rivals-${name}.json`, dataset.raw[name]);
};

export const parseAndValidateImport = (text, currentDataset) => {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { valid: false, errors: [`Invalid JSON: ${error.message}`], warnings: [] };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { valid: false, errors: ["The imported file must be a JSON object"], warnings: [] };
  }

  // Accept either a full dataset bundle or a single-file export.
  const bundleKeys = Object.keys(parsed);
  const isBundle = DATASET_FILES.some((name) => bundleKeys.includes(name));
  const singleFile = !isBundle && bundleKeys.length === 1 ? bundleKeys[0] : null;

  if (isBundle) {
    const merged = deepClone(currentDataset.raw);
    for (const name of DATASET_FILES) {
      if (parsed[name] !== undefined) merged[name] = parsed[name];
    }
    const validation = validateDataset(merged);
    return { valid: validation.valid, errors: validation.errors, warnings: validation.warnings, dataset: merged, mode: "bundle" };
  }

  if (singleFile && DATASET_FILES.includes(singleFile)) {
    const merged = deepClone(currentDataset.raw);
    merged[singleFile] = parsed[singleFile];
    const validation = validateDataset(merged);
    return { valid: validation.valid, errors: validation.errors, warnings: validation.warnings, dataset: merged, mode: "single" };
  }

  return {
    valid: false,
    errors: [`The file must contain one or more of: ${DATASET_FILES.join(", ")}`],
    warnings: []
  };
};

export const applyDataset = (dataset) => saveDatasetOverrides(exportDataset(dataset));

export const restoreDefaults = () => {
  clearDatasetOverrides();
  return true;
};

export const resetEverything = () => clearAllStorage();

export const datasetCompletenessNotes = (dataset) => {
  const stats = datasetStats(dataset);
  const metadata = dataset.metadata;
  return {
    ...stats,
    season: metadata.season,
    patchVersion: metadata.patchVersion,
    datasetVersion: metadata.datasetVersion,
    lastUpdated: metadata.lastUpdated,
    sources: metadata.sources ?? [],
    unreachedAreas: metadata.datasetCompleteness?.unresearchedAreas ?? [],
    dataPolicy: metadata.dataPolicy ?? {}
  };
};
