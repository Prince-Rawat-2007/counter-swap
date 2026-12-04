import { FACTOR_KEYS } from "./state.js";

export const FACTOR_LABELS = {
  enemyMatchup: { label: "Enemy matchup compatibility", hint: "How favorable the whole enemy lineup is for this hero." },
  antiDiveResistance: { label: "Composition anti-dive resistance", hint: "How well the hero copes with overlapping enemy defensive mechanics." },
  preference: { label: "Personal preference", hint: "How much you enjoy the hero, plus proficiency and favourites." },
  alliedSynergy: { label: "Allied synergy", hint: "Coordinated dive, healing and peel from your team." },
  mapObjective: { label: "Map and objective suitability", hint: "How well the hero's kit fits the selected map and mode." },
  engagementEscape: { label: "Engagement and escape reliability", hint: "Ability to commit, confirm, and get out." }
};

export const MODE_LABELS = {
  fun: { label: "Maximum Fun", hint: "Preference is heavily boosted." },
  balanced: { label: "Balanced", hint: "Default weighting." },
  competitive: { label: "Maximum Competitive Value", hint: "Preference is minimised." }
};

export const buildWeightsState = (dataset, state) => {
  const base = state.weights ?? dataset.config.baseWeights;
  const mode = dataset.config.modes[state.mode] ?? dataset.config.modes.balanced;
  const effective = FACTOR_KEYS.map((key) => ({
    key,
    base: Number(base[key]) || 0,
    multiplier: mode.multipliers?.[key] ?? 1,
    effective: (Number(base[key]) || 0) * (mode.multipliers?.[key] ?? 1)
  }));
  const total = effective.reduce((sumValue, item) => sumValue + item.effective, 0);
  return effective.map((item) => ({
    ...item,
    normalized: total ? item.effective / total : 0,
    ...FACTOR_LABELS[item.key]
  }));
};

export const updateWeight = (state, dataset, key, value) => {
  const base = state.weights ?? dataset.config.baseWeights;
  return { ...state, weights: { ...base, [key]: value } };
};
