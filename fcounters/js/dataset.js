import { evidenceWeight, uniqueBy } from "./utils.js";

export const createDataset = (dataset) => {
  const heroes = dataset.heroes.heroes;
  const heroById = new Map(heroes.map((hero) => [hero.id, hero]));
  const matchupIndex = new Map(dataset.matchups.entries.map((entry) => [`${entry.heroId}|${entry.enemyId}`, entry]));
  const synergyIndex = new Map(dataset.synergies.entries.map((entry) => [`${entry.heroId}|${entry.allyId}`, entry]));
  const mapById = new Map(dataset.maps.maps.map((map) => [map.id, map]));
  const modeById = new Map(dataset.maps.modes.map((mode) => [mode.id, mode]));
  const rules = dataset["composition-rules"].rules;
  const config = dataset["scoring-config"];
  const adaptationLibrary = dataset.matchups.adaptationLibrary ?? {};

  const preferences = new Map(dataset.preferences.heroPreferences.map((pref) => [pref.heroId, pref]));

  const getHero = (id) => heroById.get(id) ?? null;
  const getMatchup = (heroId, enemyId) => matchupIndex.get(`${heroId}|${enemyId}`) ?? null;
  const getSynergy = (heroId, allyId) => synergyIndex.get(`${heroId}|${allyId}`) ?? null;
  const getMap = (id) => (id ? mapById.get(id) ?? null : null);
  const getMode = (id) => (id ? modeById.get(id) ?? null : null);
  const getPreference = (id) => preferences.get(id) ?? null;

  const candidates = uniqueBy(
    heroes.filter((hero) => hero.roles.includes("Duelist") && hero.dive === true),
    (hero) => hero.id
  );

  const adaptationFor = (mechanisms = []) => uniqueBy(
    mechanisms
      .map((mechanism) => (adaptationLibrary[mechanism] ? { mechanism, text: adaptationLibrary[mechanism] } : null))
      .filter(Boolean),
    (item) => item.mechanism
  );

  return {
    raw: dataset,
    heroes,
    heroById,
    candidates,
    rules,
    config,
    adaptationLibrary,
    metadata: dataset.metadata,
    maps: dataset.maps.maps,
    modes: dataset.maps.modes,
    getHero,
    getMatchup,
    getSynergy,
    getMap,
    getMode,
    getPreference,
    adaptationFor,
    heroName: (id) => heroById.get(id)?.name ?? id,
    evidenceWeight
  };
};
