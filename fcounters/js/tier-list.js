import { escapeHtml } from "./utils.js";
import { portraitMarkup } from "./portrait.js";

/**
 * Create-your-own hero matchup tier list.
 *
 * The user builds a directional counter list: a hero they play, and the heroes
 * that hero is good into. The pivot simply transposes the same relations, so
 * "countered heroes" become rows and the heroes that beat them become the
 * listed columns. Everything here is a pure view-model over `state.tierList`;
 * persistence and import/export live in state.js / app.js.
 */

const AXIS_PLAY = "play";
const AXIS_COUNTERED = "countered";

const normalizeAxis = (axis) => (axis === AXIS_COUNTERED ? AXIS_COUNTERED : AXIS_PLAY);
const normalizeSort = (sort) => (["manual", "counters", "countered"].includes(sort) ? sort : "manual");

export const tierRelationIndex = (tierList) => {
  const counters = new Map();
  const countered = new Map();
  const reverse = new Map();
  const matchups = tierList?.matchups ?? {};

  for (const [heroId, targets] of Object.entries(matchups)) {
    const list = Array.isArray(targets) ? targets : [];
    counters.set(heroId, (counters.get(heroId) ?? 0) + list.length);
    for (const targetId of list) {
      countered.set(targetId, (countered.get(targetId) ?? 0) + 1);
      if (!reverse.has(targetId)) reverse.set(targetId, []);
      reverse.get(targetId).push(heroId);
    }
  }

  return { counters, countered, reverse };
};

export const buildTierRows = (tierList) => {
  const axis = normalizeAxis(tierList?.axis);
  const sort = normalizeSort(tierList?.sort);
  const index = tierRelationIndex(tierList);
  const matchups = tierList?.matchups ?? {};

  const ids = axis === AXIS_PLAY
    ? (Array.isArray(tierList?.heroes) ? tierList.heroes.slice() : [])
    : [...index.reverse.keys()];

  const rows = ids.map((id) => ({
    id,
    targets: axis === AXIS_PLAY ? (matchups[id] ?? []) : (index.reverse.get(id) ?? []),
    counters: index.counters.get(id) ?? 0,
    countered: index.countered.get(id) ?? 0
  }));

  if (sort === "counters") rows.sort((a, b) => b.counters - a.counters || b.countered - a.countered);
  else if (sort === "countered") rows.sort((a, b) => b.countered - a.countered || b.counters - a.counters);

  return { axis, sort, rows, index };
};

const heroOptions = (dataset, { exclude = [] } = {}) => {
  const excluded = new Set(exclude);
  const heroes = dataset.heroes
    .filter((hero) => !excluded.has(hero.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  return `<option value="">Select a hero\u2026</option>`
    + heroes.map((hero) => `<option value="${escapeHtml(hero.id)}">${escapeHtml(hero.name)}</option>`).join("");
};

const heroFallback = (id) => ({ id, name: id, roles: [] });

const rowMarkup = (dataset, row, { axis, index, active, manual }) => {
  const hero = dataset.getHero(row.id) ?? heroFallback(row.id);
  const canRemove = axis === AXIS_PLAY;
  const metrics = axis === AXIS_PLAY
    ? `<span class="tier-metric"><strong>${row.targets.length}</strong> good into</span>
       <span class="tier-metric is-dim">counters <strong>${row.counters}</strong> \u00b7 countered <strong>${row.countered}</strong></span>`
    : `<span class="tier-metric"><strong>${row.targets.length}</strong> hero${row.targets.length === 1 ? "" : "es"} beat${row.targets.length === 1 ? "s" : ""} it</span>
       <span class="tier-metric is-dim">counters <strong>${row.counters}</strong> \u00b7 countered <strong>${row.countered}</strong></span>`;

  return `
    <li class="tier-row${active ? " is-active" : ""}" data-tier-hero="${escapeHtml(row.id)}">
      <div class="tier-row-order">
        ${manual
          ? `<span class="tier-grab" aria-hidden="true" data-tier-handle="hero" data-tier-id="${escapeHtml(row.id)}" title="Drag to reorder">\u2261</span>
             <button type="button" class="tier-move" data-action="tier-move-hero" data-hero="${escapeHtml(row.id)}" data-dir="-1" aria-label="Move ${escapeHtml(hero.name)} up">\u25B2</button>
             <button type="button" class="tier-move" data-action="tier-move-hero" data-hero="${escapeHtml(row.id)}" data-dir="1" aria-label="Move ${escapeHtml(hero.name)} down">\u25BC</button>`
          : `<span class="tier-row-index">${index + 1}</span>`}
      </div>
      <button type="button" class="tier-row-main" data-action="tier-select" data-hero="${escapeHtml(row.id)}" aria-pressed="${active ? "true" : "false"}">
        ${portraitMarkup(hero, { size: "row" })}
        <span class="tier-row-name">${escapeHtml(hero.name)}</span>
        <span class="tier-row-metrics">${metrics}</span>
      </button>
      ${canRemove
        ? `<button type="button" class="tier-remove" data-action="tier-remove-hero" data-hero="${escapeHtml(row.id)}" aria-label="Remove ${escapeHtml(hero.name)} from the list">&times;</button>`
        : ""}
    </li>`;
};

const targetMarkup = (dataset, { displayId, sourceId, targetId, index, total, manual }) => {
  const hero = dataset.getHero(displayId) ?? heroFallback(displayId);
  return `
    <li class="tier-target" data-tier-target="${escapeHtml(targetId)}" data-tier-source="${escapeHtml(sourceId)}">
      ${manual ? `<span class="tier-grab" aria-hidden="true" data-tier-handle="target" data-tier-id="${escapeHtml(targetId)}" data-tier-source="${escapeHtml(sourceId)}" title="Drag to reorder">\u2261</span>` : ""}
      ${portraitMarkup(hero, { size: "row" })}
      <span class="tier-target-name">${escapeHtml(hero.name)}</span>
      ${manual
        ? `<span class="tier-target-moves">
             <button type="button" class="tier-move" data-action="tier-move-target" data-hero="${escapeHtml(sourceId)}" data-target="${escapeHtml(targetId)}" data-dir="-1" ${index === 0 ? "disabled" : ""} aria-label="Move ${escapeHtml(hero.name)} up">\u25B2</button>
             <button type="button" class="tier-move" data-action="tier-move-target" data-hero="${escapeHtml(sourceId)}" data-target="${escapeHtml(targetId)}" data-dir="1" ${index === total - 1 ? "disabled" : ""} aria-label="Move ${escapeHtml(hero.name)} down">\u25BC</button>
           </span>`
        : ""}
      <button type="button" class="tier-remove" data-action="tier-remove-target" data-hero="${escapeHtml(sourceId)}" data-target="${escapeHtml(targetId)}" aria-label="Remove ${escapeHtml(hero.name)}">&times;</button>
    </li>`;
};

export const buildTierListMarkup = (dataset, state) => {
  const tierList = state.tierList ?? { heroes: [], matchups: {}, selectedHeroId: null, axis: "play", sort: "manual" };
  const { axis, sort, rows, index } = buildTierRows(tierList);
  const manual = sort === "manual";
  const selectedId = tierList.selectedHeroId ?? tierList.heroes?.[0] ?? null;
  const selectedHero = selectedId ? dataset.getHero(selectedId) : null;
  const totalMatchups = [...index.counters.values()].reduce((total, count) => total + count, 0);
  const playCount = tierList.heroes?.length ?? 0;

  const listMarkup = rows.length
    ? `<ul class="tier-list">${rows.map((row, i) => rowMarkup(dataset, row, { axis, index: i, active: row.id === selectedId, manual: manual && axis === AXIS_PLAY })).join("")}</ul>`
    : `<p class="tier-empty">${axis === AXIS_PLAY
      ? "No heroes yet. Add the hero you want to play below."
      : "No countered heroes yet. Add matchups from the \u201cHeroes you play\u201d axis first."}</p>`;

  let editor;
  if (!selectedHero) {
    editor = `<h3>Matchups</h3><p class="tier-empty">Select a hero on the left, or add one, to edit which heroes it beats.</p>`;
  } else if (axis === AXIS_PLAY) {
    const targets = tierList.matchups?.[selectedHero.id] ?? [];
    editor = `
      <h3>Good into \u2014 ${escapeHtml(selectedHero.name)}</h3>
      <p class="tier-col-hint">${manual ? "Drag the \u2261 handle (or use \u25B2\u25BC) to reorder, \u00d7 to remove." : "Switch sorting to \u201cManual order\u201d to drag-reorder."}</p>
      ${targets.length
        ? `<ul class="tier-target-list">${targets.map((targetId, i) => targetMarkup(dataset, {
          displayId: targetId,
          sourceId: selectedHero.id,
          targetId,
          index: i,
          total: targets.length,
          manual
        })).join("")}</ul>`
        : `<p class="tier-empty">No heroes listed yet.</p>`}
      <div class="tier-add">
        <label class="field"><span class="field-label">Add a hero ${escapeHtml(selectedHero.name)} is good into</span>
          <select id="tier-target-select">${heroOptions(dataset, { exclude: [selectedHero.id, ...targets] })}</select>
        </label>
        <button type="button" class="btn btn-outline" data-action="tier-add-target">Add</button>
      </div>`;
  } else {
    const counters = index.reverse.get(selectedHero.id) ?? [];
    editor = `
      <h3>Countered by \u2014 ${escapeHtml(selectedHero.name)}</h3>
      <p class="tier-col-hint">Heroes that beat this pick. Removing one deletes that matchup.</p>
      ${counters.length
        ? `<ul class="tier-target-list">${counters.map((counterId) => targetMarkup(dataset, {
          displayId: counterId,
          sourceId: counterId,
          targetId: selectedHero.id,
          index: 0,
          total: 0,
          manual: false
        })).join("")}</ul>`
        : `<p class="tier-empty">No hero counters this pick yet.</p>`}
      <div class="tier-add">
        <label class="field"><span class="field-label">Add a hero that counters ${escapeHtml(selectedHero.name)}</span>
          <select id="tier-target-select">${heroOptions(dataset, { exclude: [selectedHero.id, ...counters] })}</select>
        </label>
        <button type="button" class="btn btn-outline" data-action="tier-add-target">Add</button>
      </div>`;
  }

  return `
    <div class="tier-controls">
      <button type="button" class="btn btn-outline tier-pivot" data-action="tier-pivot">
        ${axis === AXIS_PLAY
          ? "Pivot axes: countered heroes on the left"
          : "Pivot axes: heroes you play on the left"}
      </button>
      <label class="field tier-sort"><span class="field-label">Sort list</span>
        <select data-action="tier-sort">
          ${[
            ["manual", "Manual order"],
            ["counters", "Counters the most heroes"],
            ["countered", "Gets countered the most"]
          ].map(([value, label]) => `<option value="${value}" ${sort === value ? "selected" : ""}>${label}</option>`).join("")}
        </select>
      </label>
      <div class="tier-transfer">
        <button type="button" class="btn btn-outline" data-action="tier-export">Export JSON</button>
        <label class="btn btn-outline tier-import">Import JSON
          <input type="file" accept="application/json,.json" data-action="tier-import" />
        </label>
        <button type="button" class="btn btn-danger" data-action="tier-reset">Clear list</button>
      </div>
    </div>
    <p class="tier-summary">${playCount} hero${playCount === 1 ? "" : "es"} \u00b7 ${totalMatchups} matchup${totalMatchups === 1 ? "" : "s"}. Saved in this browser \u2014 export a JSON copy to keep or share it.</p>
    <div class="tier-builder">
      <div class="tier-col">
        <h3>${axis === AXIS_PLAY ? "Heroes you play" : "Countered heroes"}</h3>
        <p class="tier-col-hint">${axis === AXIS_PLAY
          ? (manual ? "Click a hero to edit it. Drag the \u2261 handle (or use \u25B2\u25BC) to reorder." : "Click a hero to edit it. Switch sorting to Manual order to drag-reorder.")
          : "Click a hero to see who counters it. These rows are derived from the matchups you entered."}</p>
        ${listMarkup}
        ${axis === AXIS_PLAY
          ? `<div class="tier-add">
               <label class="field"><span class="field-label">Add a hero you play</span>
                 <select id="tier-hero-select">${heroOptions(dataset, { exclude: tierList.heroes ?? [] })}</select>
               </label>
               <button type="button" class="btn btn-outline" data-action="tier-add-hero">Add hero</button>
             </div>`
          : `<p class="tier-col-hint">Add a hero on the \u201cHeroes you play\u201d axis (pivot back) to expand this list.</p>`}
      </div>
      <div class="tier-col">${editor}</div>
    </div>`;
};

export const buildTierExport = (state) => ({
  type: "mrcp-custom-tier-list",
  version: 1,
  exportedAt: new Date().toISOString(),
  heroes: state.tierList?.heroes ?? [],
  matchups: state.tierList?.matchups ?? {}
});

export const parseTierImport = (text, dataset) => {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { valid: false, errors: [`Invalid JSON: ${error.message}`], warnings: [] };
  }

  const source = parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed.matchups !== undefined ? parsed : parsed.tierList)
    : null;
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    return { valid: false, errors: ["Expected a tier-list object with `heroes` and `matchups`."], warnings: [] };
  }

  const known = new Set(dataset.heroes.map((hero) => hero.id));
  const warnings = [];
  const heroes = [];
  const seen = new Set();

  if (Array.isArray(source.heroes)) {
    for (const id of source.heroes) {
      if (typeof id !== "string" || !known.has(id) || seen.has(id)) {
        if (typeof id === "string" && !known.has(id)) warnings.push(`Unknown hero "${id}" skipped.`);
        continue;
      }
      seen.add(id);
      heroes.push(id);
    }
  }

  const matchups = {};
  if (source.matchups && typeof source.matchups === "object" && !Array.isArray(source.matchups)) {
    for (const [heroId, targets] of Object.entries(source.matchups)) {
      if (typeof heroId !== "string" || !known.has(heroId)) {
        if (typeof heroId === "string") warnings.push(`Matchup for unknown hero "${heroId}" skipped.`);
        continue;
      }
      if (!Array.isArray(targets)) continue;
      const clean = [];
      for (const targetId of targets) {
        if (typeof targetId !== "string" || targetId === heroId) continue;
        if (!known.has(targetId)) {
          warnings.push(`Unknown target "${targetId}" skipped.`);
          continue;
        }
        if (!clean.includes(targetId)) clean.push(targetId);
      }
      if (clean.length) matchups[heroId] = clean;
    }
  }

  if (!heroes.length && !Object.keys(matchups).length) {
    return { valid: false, errors: ["No known heroes or matchups found in the file."], warnings };
  }

  for (const heroId of Object.keys(matchups)) {
    if (!seen.has(heroId)) {
      seen.add(heroId);
      heroes.push(heroId);
    }
  }

  return { valid: true, errors: [], warnings, tierList: { heroes, matchups } };
};
