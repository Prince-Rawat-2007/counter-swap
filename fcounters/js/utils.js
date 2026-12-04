export const clamp = (value, min = 0, max = 100) => Math.min(max, Math.max(min, value));

export const mean = (values) => {
  const usable = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (!usable.length) return null;
  return usable.reduce((sum, v) => sum + v, 0) / usable.length;
};

export const sum = (values) => values.reduce((total, v) => total + v, 0);

export const uniq = (values) => [...new Set(values)];

export const round = (value, digits = 1) => {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export const safeDiv = (numerator, denominator, fallback = null) => {
  if (!denominator) return fallback;
  return numerator / denominator;
};

// -2..2 matchup scale -> 0..100. null stays null so it can be excluded, never neutralised.
export const scaleToScore = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return clamp(((clamp(value, -2, 2) + 2) / 4) * 100);
};

// 0..5 trait -> 0..100.
export const traitToScore = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return clamp((clamp(value, 0, 5) / 5) * 100);
};

export const averageScore = (values) => {
  const usable = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (!usable.length) return null;
  return mean(usable);
};

export const weightedAverage = (pairs) => {
  const usable = pairs.filter(({ value, weight }) => typeof value === "number" && Number.isFinite(value) && weight > 0);
  const totalWeight = sum(usable.map((p) => p.weight));
  if (!totalWeight) return null;
  return sum(usable.map((p) => p.value * p.weight)) / totalWeight;
};

export const normalizeWeights = (weights) => {
  const total = sum(Object.values(weights).filter((w) => Number.isFinite(w) && w > 0));
  if (!total) return weights;
  return Object.fromEntries(Object.entries(weights).map(([key, w]) => [key, (Number.isFinite(w) && w > 0 ? w : 0) / total]));
};

export const gradeFor = (score, thresholds) => {
  const sorted = thresholds.slice().sort((a, b) => b.min - a.min);
  return sorted.find((entry) => score >= entry.min) ?? sorted[sorted.length - 1];
};

export const confidenceLabel = (value, config) => {
  if (value >= config.highThreshold) return config.labels.high;
  if (value >= config.mediumThreshold) return config.labels.medium;
  return config.labels.low;
};

export const evidenceWeight = (confidence) => {
  switch (confidence) {
    case "verified": return 1;
    case "high": return 1;
    case "medium": return 0.8;
    case "community": return 0.7;
    case "low": return 0.5;
    case "theoretical": return 0.45;
    case "derived": return 0.45;
    default: return 0;
  }
};

export const deepClone = (value) => (typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value)));

export const debounce = (fn, delay = 120) => {
  let timer = null;
  return (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, delay);
  };
};

export const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));

export const titleCase = (value) => String(value ?? "")
  .split(/[-_\s]+/)
  .filter(Boolean)
  .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
  .join(" ");

export const uniqueBy = (items, keyFn) => {
  const seen = new Set();
  return items.filter((item) => {
    const key = keyFn(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export const slugify = (value) => String(value ?? "")
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, "-")
  .replace(/^-+|-+$/g, "");

export const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
