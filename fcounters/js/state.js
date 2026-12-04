import { deepClone, uniqueBy } from "./utils.js";

const STORAGE_KEY = "mrcp.state.v1";
const DATASET_KEY = "mrcp.dataset.v1";

export const FACTOR_KEYS = [
  "enemyMatchup",
  "antiDiveResistance",
  "preference",
  "alliedSynergy",
  "mapObjective",
  "engagementEscape"
];

export const defaultState = () => ({
  config: {
    mapId: null,
    modeId: "neutral",
    side: "neutral",
    rankId: null,
    currentHeroId: null,
    bannedHeroIds: []
  },
  enemyIds: [],
  allyIds: [],
  mode: "balanced",
  weights: null,
  advancedOpen: false,
  datasetOpen: false,
  selectorTarget: null,
  selectorFilter: { role: "all", playstyle: "all", search: "", favoritesOnly: false },
  preferenceOverrides: {},
  proficiency: {},
  ultimateCharge: {},
  favorites: null,
  currentHeroGuard: true,
  expandedHeroId: null,
  explorerOpen: false,
  explorerMode: "anti-to-dive",
  explorerAntiId: null,
  explorerDiverId: null,
  explorerFilter: { role: "all", quality: "all", search: "" },
  explorerPoolOnly: false,
  tierList: {
    heroes: [],
    matchups: {},
    selectedHeroId: null,
    axis: "play",
    sort: "manual"
  },
  tierOpen: false
});

// Full competitive ladder: 7 division-based ranks (III > II > I) then the two
// points-based ranks. 23 steps from Bronze III to One Above All.
const DIVISION_RANKS = ["bronze", "silver", "gold", "platinum", "diamond", "grandmaster", "celestial"];
const DIVISION_LABELS = { bronze: "Bronze", silver: "Silver", gold: "Gold", platinum: "Platinum", diamond: "Diamond", grandmaster: "Grandmaster", celestial: "Celestial" };

export const RANKS = [
  { id: "unranked", label: "Unranked / Casual", group: "unranked" },
  ...DIVISION_RANKS.flatMap((tier) => ["III", "II", "I"].map((division) => ({
    id: `${tier}-${division.toLowerCase()}`,
    label: `${DIVISION_LABELS[tier]} ${division}`,
    group: tier
  }))),
  { id: "eternity", label: "Eternity", group: "eternity" },
  { id: "one-above-all", label: "One Above All", group: "one-above-all" }
];

// Ordered list of rank group ids, used for skill-scaled adjustments.
export const RANK_ORDER = ["unranked", ...DIVISION_RANKS, "eternity", "one-above-all"];

export const SIDES = [
  { id: "attack", label: "Attack" },
  { id: "defense", label: "Defense" },
  { id: "neutral", label: "Neutral / Unknown" }
];

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const readStorage = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : fallback;
  } catch (error) {
    console.warn(`Ignoring unreadable localStorage entry "${key}"`, error);
    return fallback;
  }
};

const writeStorage = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    console.warn(`Could not persist "${key}"`, error);
    return false;
  }
};

const normalizeIds = (value, max) => {
  if (!Array.isArray(value)) return [];
  return uniqueBy(value.filter((id) => typeof id === "string"), (id) => id).slice(0, max);
};

const TIER_AXES = ["play", "countered"];
const TIER_SORTS = ["manual", "counters", "countered"];

export const sanitizeTierList = (incoming) => {
  const base = {
    heroes: [],
    matchups: {},
    selectedHeroId: null,
    axis: "play",
    sort: "manual"
  };
  if (!isPlainObject(incoming)) return base;

  const heroes = normalizeIds(incoming.heroes, 200);

  // `heroes` is the set of heroes you play (rows on the play axis). Matchup keys
  // must belong to it; targets are only nodes and stay selectable via nodeSet.
  const heroesSet = new Set(heroes);
  const nodeSet = new Set(heroes);
  const matchups = {};
  if (isPlainObject(incoming.matchups)) {
    for (const [heroId, targets] of Object.entries(incoming.matchups)) {
      if (typeof heroId !== "string" || !Array.isArray(targets)) continue;
      const clean = normalizeIds(targets, 200).filter((id) => id !== heroId);
      if (!clean.length) continue;
      matchups[heroId] = clean;
      if (!heroesSet.has(heroId)) {
        heroesSet.add(heroId);
        heroes.push(heroId);
      }
      for (const targetId of clean) nodeSet.add(targetId);
    }
  }

  const selected = typeof incoming.selectedHeroId === "string" && nodeSet.has(incoming.selectedHeroId)
    ? incoming.selectedHeroId
    : (heroes[0] ?? null);

  return {
    heroes,
    matchups,
    selectedHeroId: selected,
    axis: TIER_AXES.includes(incoming.axis) ? incoming.axis : "play",
    sort: TIER_SORTS.includes(incoming.sort) ? incoming.sort : "manual"
  };
};

const moveInArray = (list, item, direction) => {
  const index = list.indexOf(item);
  if (index < 0) return list;
  const next = index + direction;
  if (next < 0 || next >= list.length) return list;
  const copy = list.slice();
  [copy[index], copy[next]] = [copy[next], copy[index]];
  return copy;
};

export const addTierHero = (state, heroId) => {
  if (!heroId) return state;
  const list = state.tierList;
  if (list.heroes.includes(heroId)) return { ...state, tierList: { ...list, selectedHeroId: heroId } };
  return {
    ...state,
    tierList: {
      ...list,
      heroes: [...list.heroes, heroId],
      matchups: { ...list.matchups, [heroId]: list.matchups[heroId] ?? [] },
      selectedHeroId: heroId
    }
  };
};

export const removeTierHero = (state, heroId) => {
  const list = state.tierList;
  const heroes = list.heroes.filter((id) => id !== heroId);
  const matchups = { ...list.matchups };
  delete matchups[heroId];
  for (const [key, targets] of Object.entries(matchups)) {
    if (targets.includes(heroId)) matchups[key] = targets.filter((id) => id !== heroId);
  }
  const selectedHeroId = list.selectedHeroId === heroId ? (heroes[0] ?? null) : list.selectedHeroId;
  return { ...state, tierList: { ...list, heroes, matchups, selectedHeroId } };
};

export const addTierTarget = (state, heroId, targetId) => {
  if (!heroId || !targetId || heroId === targetId) return state;
  const list = state.tierList;
  const current = list.matchups[heroId] ?? [];
  if (current.includes(targetId)) return state;
  const heroes = list.heroes.includes(heroId) ? list.heroes : [...list.heroes, heroId];
  return {
    ...state,
    tierList: { ...list, heroes, matchups: { ...list.matchups, [heroId]: [...current, targetId] } }
  };
};

export const removeTierTarget = (state, heroId, targetId) => {
  const list = state.tierList;
  const current = list.matchups[heroId];
  if (!current || !current.includes(targetId)) return state;
  const next = current.filter((id) => id !== targetId);
  const matchups = { ...list.matchups };
  if (next.length) matchups[heroId] = next;
  else delete matchups[heroId];
  return { ...state, tierList: { ...list, matchups } };
};

export const moveTierHero = (state, heroId, direction) => {
  const list = state.tierList;
  return { ...state, tierList: { ...list, heroes: moveInArray(list.heroes, heroId, direction) } };
};

export const moveTierTarget = (state, heroId, targetId, direction) => {
  const list = state.tierList;
  const current = list.matchups[heroId];
  if (!current) return state;
  return { ...state, tierList: { ...list, matchups: { ...list.matchups, [heroId]: moveInArray(current, targetId, direction) } } };
};

// Reconcile a dragged DOM order with the canonical id list: keep the requested
// order for ids that still exist, then append anything the drag missed.
const applyOrder = (current, order) => {
  const valid = [];
  for (const id of Array.isArray(order) ? order : []) {
    if (current.includes(id) && !valid.includes(id)) valid.push(id);
  }
  for (const id of current) if (!valid.includes(id)) valid.push(id);
  return valid;
};

export const setTierHeroOrder = (state, order) => ({
  ...state,
  tierList: { ...state.tierList, heroes: applyOrder(state.tierList.heroes, order) }
});

export const setTierTargetOrder = (state, heroId, order) => {
  const current = state.tierList.matchups[heroId];
  if (!current) return state;
  return {
    ...state,
    tierList: {
      ...state.tierList,
      matchups: { ...state.tierList.matchups, [heroId]: applyOrder(current, order) }
    }
  };
};

export const setTierAxis = (state, axis) => {
  const nextAxis = TIER_AXES.includes(axis) ? axis : "play";
  const list = state.tierList;
  let selectedHeroId = list.selectedHeroId;

  if (nextAxis === "countered") {
    const countered = new Set();
    for (const targets of Object.values(list.matchups)) {
      for (const targetId of targets) countered.add(targetId);
    }
    if (!countered.has(selectedHeroId)) selectedHeroId = [...countered][0] ?? null;
  } else if (!list.heroes.includes(selectedHeroId)) {
    selectedHeroId = list.heroes[0] ?? null;
  }

  return { ...state, tierList: { ...list, axis: nextAxis, selectedHeroId } };
};

export const setTierSort = (state, sort) => ({
  ...state,
  tierList: { ...state.tierList, sort: TIER_SORTS.includes(sort) ? sort : "manual" }
});

export const selectTierHero = (state, heroId) => ({
  ...state,
  tierList: { ...state.tierList, selectedHeroId: heroId || null }
});

export const importTierList = (state, tierList) => ({
  ...state,
  tierList: sanitizeTierList({ ...tierList, selectedHeroId: tierList?.heroes?.[0] ?? null })
});

export const clearTierList = (state) => ({
  ...state,
  tierList: { heroes: [], matchups: {}, selectedHeroId: null, axis: state.tierList.axis, sort: state.tierList.sort }
});

export const sanitizeState = (incoming) => {
  const base = defaultState();
  if (!isPlainObject(incoming)) return base;
  const merged = { ...base, ...incoming };
  merged.config = { ...base.config, ...(isPlainObject(incoming.config) ? incoming.config : {}) };
  merged.config.bannedHeroIds = normalizeIds(merged.config.bannedHeroIds, 12);
  merged.enemyIds = normalizeIds(merged.enemyIds, 6);
  merged.allyIds = normalizeIds(merged.allyIds, 5);
  merged.preferenceOverrides = isPlainObject(merged.preferenceOverrides) ? merged.preferenceOverrides : {};
  merged.proficiency = isPlainObject(merged.proficiency) ? merged.proficiency : {};
  merged.ultimateCharge = isPlainObject(merged.ultimateCharge) ? merged.ultimateCharge : {};
  merged.favorites = Array.isArray(merged.favorites) ? normalizeIds(merged.favorites, 100) : null;
  merged.selectorFilter = { ...base.selectorFilter, ...(isPlainObject(incoming.selectorFilter) ? incoming.selectorFilter : {}) };
  merged.explorerFilter = { ...base.explorerFilter, ...(isPlainObject(incoming.explorerFilter) ? incoming.explorerFilter : {}) };
  merged.explorerOpen = Boolean(merged.explorerOpen);
  merged.explorerPoolOnly = Boolean(merged.explorerPoolOnly);
  if (!["anti-to-dive", "dive-to-anti"].includes(merged.explorerMode)) merged.explorerMode = "anti-to-dive";
  merged.explorerAntiId = typeof merged.explorerAntiId === "string" ? merged.explorerAntiId : null;
  merged.explorerDiverId = typeof merged.explorerDiverId === "string" ? merged.explorerDiverId : null;
  if (!["fun", "balanced", "competitive"].includes(merged.mode)) merged.mode = "balanced";
  if (!["attack", "defense", "neutral"].includes(merged.config.side)) merged.config.side = "neutral";
  // Drop a rank id that no longer exists on the ladder (e.g. an old saved value).
  if (merged.config.rankId && !RANKS.some((rank) => rank.id === merged.config.rankId)) merged.config.rankId = null;
  if (typeof merged.config.mapId !== "string") merged.config.mapId = null;
  if (typeof merged.config.currentHeroId !== "string") merged.config.currentHeroId = null;
  if (isPlainObject(merged.weights)) {
    merged.weights = Object.fromEntries(
      FACTOR_KEYS.map((key) => [key, Number.isFinite(Number(merged.weights[key])) ? Math.max(0, Number(merged.weights[key])) : base.weights?.[key] ?? null])
    );
    if (Object.values(merged.weights).some((w) => w === null)) merged.weights = null;
  } else {
    merged.weights = null;
  }
  if (!["enemy", "ally", null].includes(merged.selectorTarget)) merged.selectorTarget = null;
  merged.tierList = sanitizeTierList(merged.tierList);
  merged.tierOpen = Boolean(merged.tierOpen);
  return merged;
};

export const loadState = () => sanitizeState(readStorage(STORAGE_KEY, {}));

export const saveState = (state) => writeStorage(STORAGE_KEY, state);

export const loadDatasetOverrides = () => readStorage(DATASET_KEY, null);

export const saveDatasetOverrides = (dataset) => writeStorage(DATASET_KEY, dataset);

export const clearDatasetOverrides = () => {
  try {
    localStorage.removeItem(DATASET_KEY);
  } catch (error) {
    console.warn("Could not clear dataset overrides", error);
  }
};

export const clearAllStorage = () => {
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(DATASET_KEY);
  } catch (error) {
    console.warn("Could not clear storage", error);
  }
};

export const createStore = (initialState = loadState()) => {
  let state = initialState;
  const listeners = new Set();

  const emit = (meta) => {
    for (const listener of listeners) listener(state, meta);
  };

  const set = (updater, meta = {}) => {
    const next = typeof updater === "function" ? updater(deepClone(state)) : { ...state, ...updater };
    state = sanitizeState(next);
    saveState(state);
    emit(meta);
    return state;
  };

  return {
    get: () => state,
    set,
    subscribe(listener) {
      listeners.add(listener);
      listener(state, { reason: "subscribe" });
      return () => listeners.delete(listener);
    },
    reset(to = defaultState()) {
      state = sanitizeState(to);
      saveState(state);
      emit({ reason: "reset" });
      return state;
    }
  };
};

// ---- Selectors -------------------------------------------------------------

export const toggleInList = (list, id, max) => {
  if (list.includes(id)) return list.filter((entry) => entry !== id);
  if (list.length >= max) return list;
  return [...list, id];
};

export const addEnemy = (state, heroId) => ({
  ...state,
  enemyIds: toggleInList(state.enemyIds, heroId, 6)
});

export const addAlly = (state, heroId) => ({
  ...state,
  allyIds: toggleInList(state.allyIds, heroId, 5)
});

export const removeEnemy = (state, heroId) => ({ ...state, enemyIds: state.enemyIds.filter((id) => id !== heroId) });
export const removeAlly = (state, heroId) => ({ ...state, allyIds: state.allyIds.filter((id) => id !== heroId) });

export const toggleBan = (state, heroId) => ({
  ...state,
  config: { ...state.config, bannedHeroIds: toggleInList(state.config.bannedHeroIds, heroId, 12) }
});

export const setPreference = (state, heroId, patch) => ({
  ...state,
  preferenceOverrides: {
    ...state.preferenceOverrides,
    [heroId]: { ...(state.preferenceOverrides[heroId] ?? {}), ...patch }
  }
});

export const resetPreference = (state, heroId) => {
  const next = { ...state.preferenceOverrides };
  delete next[heroId];
  return { ...state, preferenceOverrides: next };
};

export const setProficiency = (state, heroId, value) => ({
  ...state,
  proficiency: { ...state.proficiency, [heroId]: value }
});

export const setUltimateCharge = (state, heroId, value) => ({
  ...state,
  ultimateCharge: { ...state.ultimateCharge, [heroId]: value }
});
