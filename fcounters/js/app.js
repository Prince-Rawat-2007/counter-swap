import { createDataset } from "./dataset.js";
import { loadDataset } from "./data-loader.js";
import { recommend } from "./recommendation-engine.js";
import { buildExplanation, responsibilityLabel } from "./explanation-engine.js";
import { buildCounterSwap, swapDecisionFlow } from "./counter-swap.js";
import {
  FACTOR_LABELS, MODE_LABELS, buildWeightsState, updateWeight
} from "./settings.js";
import { buildSelectorMarkup, teamSlotMarkup } from "./hero-selector.js";
import { buildExplorerMarkup, explorerAxes } from "./matchup-explorer.js";
import { buildTierExport, buildTierListMarkup, parseTierImport } from "./tier-list.js";
import { badgeMarkup, portraitMarkup, roleBadgeMarkup } from "./portrait.js";
import {
  RANKS, SIDES, addAlly, addEnemy, addTierHero, addTierTarget, clearTierList, createStore, defaultState,
  importTierList, loadDatasetOverrides, loadState, moveTierHero, moveTierTarget, removeAlly, removeEnemy,
  removeTierHero, removeTierTarget, resetPreference, sanitizeState, selectTierHero, setPreference,
  setProficiency, setTierAxis, setTierHeroOrder, setTierSort, setTierTargetOrder, setUltimateCharge, toggleBan
} from "./state.js";
import {
  datasetCompletenessNotes, exportAll, exportSingle, applyDataset,
  parseAndValidateImport, resetEverything, restoreDefaults, downloadJson
} from "./dataset-manager.js";
import { escapeHtml, debounce, clamp, round } from "./utils.js";

const dom = {};
let dataset = null;
let store = null;
let latest = null;
let latestExplanation = null;
let latestSwap = null;
let toastTimer = null;

const $ = (id) => document.getElementById(id);

const cacheDom = () => {
  const ids = [
    "meta-season", "meta-patch", "app-banner", "field-map", "field-mode", "field-side", "field-rank",
    "field-current", "ban-count", "ban-chips", "enemy-counter", "ally-counter", "enemy-slots",
    "ally-slots", "coverage-note", "analysis-body", "results-meta", "top-picks", "ranking",
    "swap-body", "advanced-panel", "weight-controls", "preference-controls", "dataset-panel",
    "dataset-body", "selector-overlay", "selector-body", "toast-stack", "explorer-body", "tier-body"
  ];
  for (const id of ids) dom[id.replace(/-/g, "_")] = $(id);
};

const toast = (message, kind = "info") => {
  const stack = dom.toast_stack;
  if (!stack) return;
  const node = document.createElement("div");
  node.className = `toast toast-${kind}`;
  node.textContent = message;
  stack.appendChild(node);
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    node.classList.add("is-leaving");
    setTimeout(() => node.remove(), 220);
  }, 3600);
};

const showBanner = (message, kind = "error") => {
  const banner = dom.app_banner;
  banner.hidden = !message;
  banner.className = `app-banner app-banner-${kind}`;
  banner.innerHTML = message ? `<span>${escapeHtml(message)}</span><button type="button" class="banner-close" data-action="dismiss-banner" aria-label="Dismiss">&times;</button>` : "";
};

const gradeClass = (grade) => (grade ? `grade-${String(grade.grade).toLowerCase()}` : "grade-unknown");
const confidenceClass = (label) => `confidence-${String(label ?? "").toLowerCase()}`;
const pct = (value, digits = 0) => (value === null || value === undefined ? "—" : `${round(value, digits)}%`);
const scoreText = (value) => (value === null || value === undefined ? "—" : Math.round(value));

const MEASURE_LABELS = {
  enemyMatchup: "Enemy matchup",
  antiDiveResistance: "Anti-dive overlap",
  preference: "Preference",
  alliedSynergy: "Allied synergy",
  mapObjective: "Map & objective",
  engagementEscape: "Engage & escape"
};

// ---------------------------------------------------------------- rendering

const heroOptions = (selectedId, { includeEmpty = true, poolOnly = false } = {}) => {
  const heroes = poolOnly
    ? dataset.heroes.filter((hero) => (dataset.raw.preferences.defaults.primaryPool ?? []).includes(hero.id))
    : dataset.heroes;
  const sorted = heroes.slice().sort((a, b) => a.name.localeCompare(b.name));
  return (includeEmpty ? `<option value="">${poolOnly ? "Not selected" : "Not selected"}</option>` : "")
    + sorted.map((hero) => `<option value="${escapeHtml(hero.id)}" ${hero.id === selectedId ? "selected" : ""}>${escapeHtml(hero.name)}</option>`).join("");
};

const renderConfig = (state) => {
  // When a game mode is selected, only offer maps that actually support it.
  const selectedMode = state.config.modeId;
  const maps = dataset.maps
    .filter((map) => selectedMode === "neutral" || map.modes.includes(selectedMode))
    .sort((a, b) => a.world.localeCompare(b.world) || a.name.localeCompare(b.name));

  const mapGroups = new Map();
  for (const map of maps) {
    if (!mapGroups.has(map.world)) mapGroups.set(map.world, []);
    mapGroups.get(map.world).push(map);
  }

  const mapOptions = [...mapGroups.entries()].map(([world, worldMaps]) => `
    <optgroup label="${escapeHtml(world)}">
      ${worldMaps.map((map) => `<option value="${escapeHtml(map.id)}" ${state.config.mapId === map.id ? "selected" : ""}>${escapeHtml(map.name)}</option>`).join("")}
    </optgroup>`).join("");

  dom.field_map.innerHTML = `<option value="">Unknown / not selected</option>${mapOptions}`;
  if (state.config.mapId && !maps.some((map) => map.id === state.config.mapId)) {
    dom.field_map.value = "";
  }

  const modes = dataset.modes;
  dom.field_mode.innerHTML = modes.map((mode) => `<option value="${escapeHtml(mode.id)}" ${state.config.modeId === mode.id ? "selected" : ""}>${escapeHtml(mode.name)}</option>`).join("");

  dom.field_side.innerHTML = SIDES.map((side) => `<option value="${escapeHtml(side.id)}" ${state.config.side === side.id ? "selected" : ""}>${escapeHtml(side.label)}</option>`).join("");

  // Group ranks so the 23-step ladder stays scannable.
  const rankGroups = new Map();
  for (const rank of RANKS) {
    if (!rankGroups.has(rank.group)) rankGroups.set(rank.group, []);
    rankGroups.get(rank.group).push(rank);
  }
  const rankLabels = {
    unranked: "Unranked", bronze: "Bronze", silver: "Silver", gold: "Gold", platinum: "Platinum",
    diamond: "Diamond", grandmaster: "Grandmaster", celestial: "Celestial", eternity: "Eternity", "one-above-all": "One Above All"
  };
  dom.field_rank.innerHTML = `<option value="">Not selected</option>`
    + [...rankGroups.entries()].map(([group, groupRanks]) => `
      <optgroup label="${escapeHtml(rankLabels[group] ?? group)}">
        ${groupRanks.map((rank) => `<option value="${escapeHtml(rank.id)}" ${state.config.rankId === rank.id ? "selected" : ""}>${escapeHtml(rank.label)}</option>`).join("")}
      </optgroup>`).join("");

  const divePool = dataset.candidates.slice().sort((a, b) => a.name.localeCompare(b.name));
  dom.field_current.innerHTML = `<option value="">Not selected</option>` + divePool.map((hero) => {
    const tier = dataset.getPreference(hero.id);
    return `<option value="${escapeHtml(hero.id)}" ${state.config.currentHeroId === hero.id ? "selected" : ""}>${escapeHtml(hero.name)}${tier ? ` (T${tier.tier})` : ""}</option>`;
  }).join("");

  dom.ban_count.textContent = String(state.config.bannedHeroIds.length);
  dom.ban_chips.innerHTML = state.config.bannedHeroIds.length
    ? state.config.bannedHeroIds.map((id) => {
      const hero = dataset.getHero(id);
      return `<span class="chip chip-ban">${escapeHtml(hero?.name ?? id)}<button type="button" class="chip-remove" data-action="unban" data-hero="${escapeHtml(id)}" aria-label="Unban ${escapeHtml(hero?.name ?? id)}">&times;</button></span>`;
    }).join("")
    : `<span class="muted-sm">No bans.</span>`;
};

const renderTeams = (state) => {
  const enemySlots = Array.from({ length: 6 }, (_, index) => {
    const hero = dataset.getHero(state.enemyIds[index]);
    return teamSlotMarkup({ hero: hero ?? null, index, side: "enemy", emptyLabel: `Enemy ${index + 1}` });
  }).join("");
  dom.enemy_slots.innerHTML = enemySlots;

  const allySlots = Array.from({ length: 5 }, (_, index) => {
    const hero = dataset.getHero(state.allyIds[index]);
    return teamSlotMarkup({ hero: hero ?? null, index, side: "ally", emptyLabel: `Ally ${index + 1}` });
  }).join("");
  dom.ally_slots.innerHTML = allySlots;

  dom.enemy_counter.textContent = `${state.enemyIds.length}/6`;
  dom.ally_counter.textContent = `${state.allyIds.length}/5`;
};

const mechanismChips = (mechanisms = []) => mechanisms
  .map((mechanism) => `<span class="chip chip-mechanism">${escapeHtml(mechanism.label ?? mechanism)}</span>`)
  .join("");

const renderAnalysis = (state) => {
  const enemy = latest?.enemyComposition;
  const inputs = latest?.inputs;
  const parts = [];

  if (!inputs || inputs.enemyCount === 0) {
    parts.push(`<p class="empty-note">No enemy heroes selected. The ranking is a neutral baseline: preference, allied synergy and map still apply. Add one enemy hero to get a real counter-pick.</p>`);
  } else {
    const dedicated = enemy.dedicatedAntiDive.map((hero) => escapeHtml(hero.name));
    const situational = enemy.situationalAntiDive.map((hero) => escapeHtml(hero.name));
    parts.push(`
      <div class="analysis-cards">
        <div class="analysis-card">
          <span class="analysis-label">Anti-dive pressure</span>
          <strong class="analysis-value">${enemy.antiDivePressure}</strong>
          <span class="analysis-detail">${dedicated.length} dedicated, ${situational.length} situational</span>
        </div>
        <div class="analysis-card">
          <span class="analysis-label">Mechanism overlap</span>
          <strong class="analysis-value">${Math.round(enemy.overlapIndex * 100)}%</strong>
          <span class="analysis-detail">${enemy.multiSourceMechanisms} mechanism(s) covered by 2+ heroes</span>
        </div>
        <div class="analysis-card">
          <span class="analysis-label">Distinct mechanisms</span>
          <strong class="analysis-value">${enemy.distinctMechanisms}</strong>
          <span class="analysis-detail">Unique defensive tools detected</span>
        </div>
        <div class="analysis-card">
          <span class="analysis-label">Ally dive support</span>
          <strong class="analysis-value">${latest.allyAnalysis?.coordinatedDive ?? 0}</strong>
          <span class="analysis-detail">${latest.allyAnalysis?.healingCount ?? 0} healer(s), ${latest.allyAnalysis?.peelCount ?? 0} peel tool(s)</span>
        </div>
      </div>`);

    const mechanismList = enemy.mechanisms.length
      ? enemy.mechanisms.slice(0, 10).map((entry) => `<span class="chip chip-mechanism">${escapeHtml(entry.label ?? entry.mechanism)} ×${entry.count}</span>`).join("")
      : `<span class="muted-sm">No defensive mechanisms detected.</span>`;
    parts.push(`<div class="analysis-row"><span class="analysis-row-label">Enemy coverage</span><div class="chip-row">${mechanismList}</div></div>`);

    const overlapNotes = latest?.top?.enemyComposition ? [] : [];
    const topRules = (latest?.top?.compositionRules?.applied ?? []).filter((rule) => rule.points !== 0);
    if (topRules.length) {
      parts.push(`<div class="analysis-row"><span class="analysis-row-label">Composition rules for the top pick</span><ul class="rule-list">${
        topRules.map((rule) => `<li><span class="rule-points ${rule.points > 0 ? "is-positive" : "is-negative"}">${rule.points > 0 ? "+" : ""}${rule.points}</span> <strong>${escapeHtml(rule.ruleName)}</strong> — ${escapeHtml(rule.explanation)}</li>`).join("")
      }</ul></div>`);
    }
    void overlapNotes;
  }

  const coverage = latest?.inputs;
  dom.coverage_note.textContent = coverage
    ? `${coverage.enemyCount} enemy / ${coverage.allyCount} ally · ${coverage.mapAvailable ? "map set" : "no map"} · ${coverage.modeAvailable ? "mode set" : "no mode"}`
    : "";
  dom.analysis_body.innerHTML = parts.join("");
};

const scoreBar = (factor) => {
  const value = factor.value;
  const width = value === null ? 0 : clamp(value);
  return `
    <div class="score-bar-row" title="${escapeHtml(factor.tooltip ?? "")}">
      <span class="score-bar-label">${escapeHtml(MEASURE_LABELS[factor.key] ?? factor.key)}</span>
      <span class="score-bar-track"><span class="score-bar-fill" style="width:${width}%"></span></span>
      <span class="score-bar-value">${pct(value)}</span>
      <span class="score-bar-weight">w ${Math.round((factor.weight ?? 0) * 100)}%</span>
    </div>`;
};

const factorRows = (result) => Object.entries(result.factors)
  .map(([key, factor]) => ({ key, ...factor, tooltip: FACTOR_LABELS[key]?.hint ?? "" }))
  .sort((a, b) => (b.contribution ?? 0) - (a.contribution ?? 0));

const breakdownMarkup = (result) => `
  <div class="breakdown">
    ${factorRows(result).map(scoreBar).join("")}
    ${result.compositionModifier ? `<div class="breakdown-modifier ${result.compositionModifier > 0 ? "is-positive" : "is-negative"}">Composition rules: ${result.compositionModifier > 0 ? "+" : ""}${round(result.compositionModifier, 1)}</div>` : ""}
    ${result.preferenceSuppressed ? `<div class="breakdown-flag">Preference suppressed by the viability gate (${escapeHtml(dataset.config.viabilityGate.reason)}).</div>` : ""}
  </div>`;

const explanationMarkup = (explanation, result) => {
  if (!explanation) return "";
  const section = (titleText, body) => `<section class="explain-section"><h4>${titleText}</h4>${body}</section>`;

  const list = (items, render) => items.length
    ? `<ul class="explain-list">${items.map((item) => `<li>${render(item)}</li>`).join("")}</ul>`
    : `<p class="muted-sm">None detected from the selected inputs.</p>`;

  const targetChips = (targets) => targets.length
    ? `<div class="target-group">${targets.map((target) => `<span class="chip chip-target">${escapeHtml(target.name)}${target.role ? ` · ${escapeHtml(target.role)}` : ""}</span>`).join("")}</div>`
    : `<span class="muted-sm">—</span>`;

  return `
    ${section("Why this character?", list(explanation.why, (text) => escapeHtml(text)))}
    ${section("Who you counter", list(explanation.counters, (entry) => `<strong>${escapeHtml(entry.name)}</strong> <span class="muted-sm">(${entry.overall > 0 ? "+" : ""}${entry.overall})</span> — ${escapeHtml(entry.reason)}`))}
    ${section("Who counters you", list(explanation.counteredBy, (entry) => `<strong>${escapeHtml(entry.name)}</strong> <span class="muted-sm">(${entry.overall})</span> — ${escapeHtml(entry.reason)}${entry.abilities?.length ? `<span class="muted-sm"> Abilities: ${entry.abilities.map((ability) => escapeHtml(ability.name)).join(", ")}.</span>` : ""}`))}
    ${section("How you bypass anti-dive", list(explanation.bypass, (item) => `<strong>${escapeHtml(item.label)}</strong> — ${escapeHtml(item.text)}`))}
    ${section("Target priority", `
      <div class="priority-grid">
        <div><span class="priority-label">Primary</span>${targetChips(explanation.priority.primary)}</div>
        <div><span class="priority-label">Conditional</span>${targetChips(explanation.priority.conditional)}</div>
        <div><span class="priority-label">Avoid</span>${targetChips(explanation.priority.avoid)}</div>
      </div>`)}
    ${section("Cooldowns to track", list(explanation.cooldowns, (cooldown) => `<strong>${escapeHtml(cooldown.heroName)} · ${escapeHtml(cooldown.name)}</strong> <span class="muted-sm">(${escapeHtml(cooldown.tag)}, ~${cooldown.cooldown}s)</span> — ${escapeHtml(cooldown.description)}`))}
    ${section("Recommended gameplay", `
      <p class="explain-lead">Style: <strong>${escapeHtml(explanation.gameplay.style)}</strong></p>
      <ul class="explain-list">
        ${explanation.gameplay.approach.map((text) => `<li>${escapeHtml(text)}</li>`).join("")}
        ${explanation.gameplay.angles.map((text) => `<li>${escapeHtml(text)}</li>`).join("")}
        ${explanation.gameplay.engage.map((text) => `<li>${escapeHtml(text)}</li>`).join("")}
        ${explanation.gameplay.disengage.map((text) => `<li>${escapeHtml(text)}</li>`).join("")}
        ${explanation.gameplay.targetFocus ? `<li>${escapeHtml(explanation.gameplay.targetFocus)}</li>` : ""}
        ${explanation.gameplay.coordination.map((text) => `<li>${escapeHtml(text)}</li>`).join("")}
      </ul>
      <p class="explain-lead">Mistakes to avoid</p>
      <ul class="explain-list">${explanation.gameplay.mistakes.map((text) => `<li>${escapeHtml(text)}</li>`).join("")}</ul>`)}
    ${section("Your responsibility", `<div class="chip-row">${explanation.responsibilities.map((value) => `<span class="chip chip-responsibility">${escapeHtml(responsibilityLabel(value))}</span>`).join("")}</div>`)}
    <p class="explain-confidence ${confidenceClass(result.confidence.label)}">${escapeHtml(explanation.confidenceNote)} Matchup coverage: ${pct(result.matchupAnalysis.coverage !== null ? result.matchupAnalysis.coverage * 100 : 0)}.</p>`;
};

const swapTriggerMarkup = (result) => {
  const triggers = [];
  result.matchupAnalysis.knownEntries.filter((entry) => entry.overall <= -1).forEach((entry) => {
    triggers.push(`If <strong>${escapeHtml(entry.enemy?.name)}</strong> continues to ${entry.overall <= -2 ? "shut down your engage" : "deny your window"}, swap.`);
  });
  if (result.preferenceSuppressed) triggers.push("If the enemy keeps this composition, the preference is not a reason to stay.");
  if (result.enemyComposition.overlapIndex >= 0.5) triggers.push("If two or more defensive cooldowns are always available together, the dive is structurally denied.");
  return triggers.length
    ? `<ul class="explain-list">${triggers.slice(0, 6).map((text) => `<li>${text}</li>`).join("")}</ul>`
    : `<p class="muted-sm">No hard swap triggers detected for this composition.</p>`;
};

const recommendationCard = (result, { rank, expanded = false } = {}) => {
  const explanation = expanded ? buildExplanation(dataset, result, { state: store.get() }) : null;
  return `
    <article class="rec-card ${gradeClass(result.grade)} ${result.candidateId === store.get().config.currentHeroId ? "is-current" : ""}">
      <header class="rec-head">
        <span class="rec-rank">${rank}</span>
        ${portraitMarkup(result.candidate, { size: "rec" })}
        <div class="rec-title">
          <h3>${escapeHtml(result.candidate.name)}</h3>
          <span class="rec-roles">${roleBadgeMarkup(result.candidate)}${badgeMarkup(result.candidate)}</span>
          <span class="rec-tier">Preference tier ${result.preference.tier} · ${escapeHtml(result.preference.tierLabel)}</span>
        </div>
        <div class="rec-score">
          <span class="rec-score-value">${scoreText(result.score)}</span>
          <span class="rec-score-scale">/ 100 suitability</span>
          <span class="grade-chip ${gradeClass(result.grade)}">${result.grade ? `${result.grade.grade} · ${result.grade.label}` : "—"}</span>
          <span class="confidence-chip ${confidenceClass(result.confidence.label)}">${escapeHtml(result.confidence.label)} confidence</span>
        </div>
      </header>
      <div class="rec-body">
        <div class="rec-breakdown">${breakdownMarkup(result)}</div>
        <div class="rec-explanation">
          ${expanded
            ? explanationMarkup(explanation, result)
            : `<p class="muted-sm">${escapeHtml(summarizeInline(result))}</p>`}
        </div>
      </div>
      <footer class="rec-foot">
        <button type="button" class="btn btn-outline" data-action="toggle-detail" data-hero="${escapeHtml(result.candidateId)}">${expanded ? "Hide detail" : "Full breakdown"}</button>
        <button type="button" class="btn btn-ghost" data-action="set-current" data-hero="${escapeHtml(result.candidateId)}">Set as current hero</button>
        ${expanded ? `<div class="swap-trigger"><h5>When to swap</h5>${swapTriggerMarkup(result)}</div>` : ""}
      </footer>
    </article>`;
};

const summarizeInline = (result) => {
  const parts = [];
  const favorables = result.matchupAnalysis.knownEntries.filter((entry) => entry.overall >= 1);
  const unfavorables = result.matchupAnalysis.knownEntries.filter((entry) => entry.overall <= -1);
  if (favorables.length) parts.push(`Pressures ${favorables.slice(0, 3).map((entry) => entry.enemy?.name).join(", ")}.`);
  if (unfavorables.length) parts.push(`Threatened by ${unfavorables.slice(0, 3).map((entry) => entry.enemy?.name).join(", ")}.`);
  if (result.enemyComposition.multiSourceMechanisms > 0) parts.push("Enemy defensive overlap is present.");
  if (result.preferenceSuppressed) parts.push("Preference suppressed by the viability gate.");
  if (!parts.length) {
    parts.push(latest?.inputs?.enemyCount
      ? "Neutral into the selected enemy: no authored advantage or hard counter."
      : "Add enemy heroes for a composition-specific explanation.");
  }
  return parts.join(" ");
};

const renderResults = (state) => {
  if (!latest) return;
  const expandedId = state.expandedHeroId ?? null;
  const top = latest.ranked.slice(0, 3);
  dom.top_picks.innerHTML = top.map((result, index) => recommendationCard(result, { rank: index + 1, expanded: expandedId === result.candidateId })).join("");
  const rest = latest.ranked.slice(3);
  dom.ranking.innerHTML = rest.length
    ? `
      <div class="ranking-head">
        <h3>Full ranking</h3>
        <span class="panel-hint">All ${latest.ranked.length} eligible dive DPS.</span>
      </div>
      <div class="rank-list">
        ${rest.map((result, index) => {
          const isExpanded = expandedId === result.candidateId;
          return `
          <div class="rank-row ${gradeClass(result.grade)} ${isExpanded ? "is-expanded" : ""}">
            <button type="button" class="rank-row-main" data-action="toggle-detail" data-hero="${escapeHtml(result.candidateId)}" aria-expanded="${isExpanded}">
              <span class="rank-index">${index + 4}</span>
              ${portraitMarkup(result.candidate, { size: "row" })}
              <span class="rank-name">${escapeHtml(result.candidate.name)}</span>
              <span class="rank-roles">${roleBadgeMarkup(result.candidate)}</span>
              <span class="grade-chip ${gradeClass(result.grade)}">${result.grade ? result.grade.grade : "—"}</span>
              <span class="rank-score">${scoreText(result.score)}</span>
              <span class="confidence-chip ${confidenceClass(result.confidence.label)}">${escapeHtml(result.confidence.label)}</span>
            </button>
            ${isExpanded ? `<div class="rank-row-detail">${recommendationCard(result, { rank: index + 4, expanded: true })}</div>` : ""}
          </div>`;
        }).join("")}
      </div>`
    : "";

  const topResult = latest.ranked[0];
  dom.results_meta.innerHTML = latest.ranked.length
    ? `<span>Mode: <strong>${escapeHtml(latest.mode?.label ?? state.mode)}</strong></span>
       <span>Top suitability: <strong>${scoreText(topResult?.score)}</strong> ${topResult?.grade ? `(${topResult.grade.grade})` : ""}</span>
       <span>Inputs: ${latest.inputs.enemyCount} enemy, ${latest.inputs.allyCount} ally</span>`
    : `<span class="empty-note">Every eligible dive DPS is banned or unavailable. Unban a hero to see recommendations.</span>`;
};

const renderSwap = (state) => {
  if (!latestSwap) {
    dom.swap_body.innerHTML = `<p class="empty-note">Select a current hero to activate the counter-swap assistant.</p>`;
    return;
  }
  if (!latestSwap.hasCurrentHero || !latestSwap.currentHero) {
    dom.swap_body.innerHTML = `<p class="empty-note">${escapeHtml(latestSwap.message)}</p>`;
    return;
  }

  const flow = swapDecisionFlow(latestSwap);
  const verdict = latestSwap.swapRecommended ? "Swap" : "Stay";
  const verdictClass = latestSwap.swapRecommended ? "is-swap" : "is-stay";

  dom.swap_body.innerHTML = `
    <div class="swap-verdict ${verdictClass}">
      <div class="swap-verdict-main">
        <span class="swap-verdict-label">${verdict} on ${escapeHtml(latestSwap.currentHero.name)}</span>
        <span class="swap-verdict-score">${scoreText(latestSwap.currentScore)}/100 · ${latestSwap.currentGrade ? latestSwap.currentGrade.grade : "—"}</span>
      </div>
      <p class="swap-verdict-note">${latestSwap.swapRecommended
        ? "The current dive is structurally denied by this composition. Adapt first; swap if adaptation fails."
        : "The current pick remains viable. Do not give up familiarity for a marginal score difference."}</p>
      ${latestSwap.viabilityBand ? `<p class="swap-band"><strong>${escapeHtml(latestSwap.viabilityBand.label)}</strong> — ${escapeHtml(latestSwap.viabilityBand.description)}</p>` : ""}
    </div>

    <div class="swap-grid">
      <div class="swap-col">
        <h3>Enemies causing problems</h3>
        ${latestSwap.problems.length
          ? `<ul class="explain-list">${latestSwap.problems.map((problem) => `<li><strong>${escapeHtml(problem.name)}</strong> <span class="muted-sm">(${problem.overall})</span> — ${escapeHtml(problem.reason)}</li>`).join("")}</ul>`
          : `<p class="muted-sm">No individual hard counters detected in the selected enemy lineup.</p>`}
        ${latestSwap.overlapProblem ? `<p class="swap-overlap">Overlapping defensive mechanics are present, so adaptation matters more than the individual matchup list.</p>` : ""}
      </div>
      <div class="swap-col">
        <h3>Adapt without swapping</h3>
        ${latestSwap.adaptWithoutSwapping.length
          ? `<ul class="explain-list">${latestSwap.adaptWithoutSwapping.slice(0, 8).map((text) => `<li>${escapeHtml(text)}</li>`).join("")}</ul>`
          : `<p class="muted-sm">No specific adaptation notes.</p>`}
      </div>
      <div class="swap-col">
        <h3>Best alternative</h3>
        ${latestSwap.bestAlternative
          ? `<p class="swap-alt-name">${escapeHtml(latestSwap.bestAlternative.name)} <span class="grade-chip grade-${String(latestSwap.bestAlternative.grade?.grade ?? "x").toLowerCase()}">${latestSwap.bestAlternative.grade?.grade ?? "—"}</span> <span class="swap-alt-score">${scoreText(latestSwap.bestAlternative.score)}/100</span></p>
             <p class="muted-sm">Solves: ${latestSwap.bestAlternative.solves.length ? escapeHtml(latestSwap.bestAlternative.solves.join("; ")) : "no distinct weakness of the current pick"}.</p>
             <p class="muted-sm">Introduces: ${latestSwap.bestAlternative.introduces.length ? escapeHtml(latestSwap.bestAlternative.introduces.join("; ")) : "no new weaknesses detected"}.</p>
             <p class="muted-sm">Strengths: ${latestSwap.bestAlternative.strengths.length ? escapeHtml(latestSwap.bestAlternative.strengths.join("; ")) : "no standout composition bonus"}.</p>
             <button type="button" class="btn btn-outline" data-action="set-current" data-hero="${escapeHtml(latestSwap.bestAlternative.candidateId)}">Set as current hero</button>`
          : `<p class="muted-sm">No alternative available.</p>`}
      </div>
    </div>

    <div class="swap-flow">
      ${flow.map((step, index) => `<div class="swap-step ${step.verdict ? "is-active" : ""}"><span class="swap-step-index">${index + 1}</span><span class="swap-step-label">${escapeHtml(step.label)}</span>${step.reasons.length ? `<span class="swap-step-reason">${escapeHtml(step.reasons.slice(0, 2).join(" "))}</span>` : ""}</div>`).join("")}
    </div>`;
};

const renderAdvanced = (state) => {
  const weights = buildWeightsState(dataset, state);
  dom.weight_controls.innerHTML = weights.map((entry) => `
    <label class="weight-control">
      <span class="weight-label">${escapeHtml(entry.label)}<span class="weight-normalized">${Math.round(entry.normalized * 100)}%</span></span>
      <input type="range" min="0" max="50" step="1" value="${entry.base}" data-action="set-weight" data-key="${escapeHtml(entry.key)}" />
      <span class="weight-hint">${escapeHtml(entry.hint)} <em>×${entry.multiplier} in ${escapeHtml(state.mode)} mode</em></span>
    </label>`).join("");

  const prefs = dataset.raw.preferences.heroPreferences.slice().sort((a, b) => a.order - b.order);
  dom.preference_controls.innerHTML = prefs.map((pref) => {
    const hero = dataset.getHero(pref.heroId);
    const override = state.preferenceOverrides[pref.heroId] ?? {};
    const score = override.preferenceScore ?? pref.preferenceScore;
    const prof = state.proficiency[pref.heroId] ?? "";
    const ult = state.ultimateCharge[pref.heroId] ?? "";
    return `
      <div class="pref-row">
        ${portraitMarkup(hero, { size: "row" })}
        <span class="pref-name">${escapeHtml(hero.name)}<span class="muted-sm">Tier ${override.tier ?? pref.tier}</span></span>
        <label class="pref-slider"><span>Preference ${score}</span>
          <input type="range" min="0" max="100" step="1" value="${score}" data-action="set-preference" data-hero="${escapeHtml(pref.heroId)}" />
        </label>
        <label class="pref-slider"><span>Proficiency</span>
          <input type="range" min="0" max="100" step="5" value="${prof === "" ? 50 : prof}" data-action="set-proficiency" data-hero="${escapeHtml(pref.heroId)}" />
        </label>
        <label class="pref-slider"><span>Ultimate charge</span>
          <input type="range" min="0" max="100" step="5" value="${ult === "" ? 0 : ult}" data-action="set-ultimate" data-hero="${escapeHtml(pref.heroId)}" />
        </label>
        <button type="button" class="btn btn-ghost btn-sm" data-action="reset-preference" data-hero="${escapeHtml(pref.heroId)}">Reset</button>
      </div>`;
  }).join("");
};

const renderDataset = (state) => {
  const notes = datasetCompletenessNotes(dataset);
  const reportRows = [
    { label: "Season", value: notes.season },
    { label: "Patch", value: notes.patchVersion },
    { label: "Dataset version", value: notes.datasetVersion },
    { label: "Last updated", value: notes.lastUpdated },
    { label: "Heroes", value: notes.heroCount },
    { label: "Dive DPS candidates", value: notes.candidateCount },
    { label: "Matchup entries", value: notes.matchupEntries },
    { label: "Synergy entries", value: notes.synergyEntries },
    { label: "Composition rules", value: notes.ruleCount },
    { label: "Maps", value: notes.mapCount },
    { label: "Matchup coverage", value: `${Math.round(notes.coverage * 100)}% (${notes.authored}/${notes.possible})` }
  ];

  dom.dataset_body.innerHTML = `
    <div class="dataset-grid">
      <div class="dataset-col">
        <h3>Dataset status</h3>
        <table class="dataset-table">${reportRows.map((row) => `<tr><th>${escapeHtml(row.label)}</th><td>${escapeHtml(row.value)}</td></tr>`).join("")}</table>
        <h3>Sources & evidence policy</h3>
        <ul class="explain-list">${notes.sources.map((source) => `<li>${escapeHtml(source)}</li>`).join("")}</ul>
        <h3>Unresearched areas</h3>
        <ul class="explain-list">${notes.unreachedAreas.map((area) => `<li>${escapeHtml(area)}</li>`).join("")}</ul>
      </div>
      <div class="dataset-col">
        <h3>Import / export</h3>
        <div class="dataset-actions">
          <button type="button" class="btn btn-outline" data-action="export-all">Export full dataset</button>
          <button type="button" class="btn btn-outline" data-action="restore-defaults">Restore default dataset</button>
          <button type="button" class="btn btn-danger" data-action="reset-everything">Reset everything</button>
        </div>
        <div class="dataset-actions dataset-export-row">
          ${["heroes", "matchups", "synergies", "composition-rules", "maps", "preferences", "scoring-config", "metadata"].map((name) => `<button type="button" class="btn btn-ghost btn-sm" data-action="export-one" data-file="${escapeHtml(name)}">${escapeHtml(name)}.json</button>`).join("")}
        </div>
        <label class="dataset-import">
          <span>Import JSON (bundle or single file)</span>
          <input type="file" accept="application/json,.json" data-action="import-dataset" />
        </label>
        <p class="dataset-import-status" id="dataset-import-status"></p>
        <h3>Missing matchup entries</h3>
        ${notes.missing.length
          ? `<p class="muted-sm">${notes.missing.length} dive DPS ↔ enemy pairs have no authored entry. These are treated as UNKNOWN, not neutral.</p>
             <div class="missing-grid">${notes.missing.slice(0, 60).map((entry) => `<span class="chip chip-missing">${escapeHtml(dataset.heroName(entry.heroId))} → ${escapeHtml(dataset.heroName(entry.enemyId))}</span>`).join("")}</div>`
          : `<p class="muted-sm">All dive DPS matchups are authored.</p>`}
        <h3>Inspect matchups & edit scores</h3>
        <div class="dataset-editor">
          <label class="field"><span class="field-label">Dive hero</span><select id="edit-hero">${heroOptions("", { includeEmpty: true, poolOnly: false })}</select></label>
          <label class="field"><span class="field-label">Enemy hero</span><select id="edit-enemy">${heroOptions("", { includeEmpty: true, poolOnly: false })}</select></label>
          <button type="button" class="btn btn-outline" data-action="load-matchup">Load matchup</button>
        </div>
        <div id="matchup-editor-output"></div>
      </div>
    </div>`;
};

/**
 * Refresh only the derived labels in the advanced panel. Rebuilding the whole
 * panel would destroy the slider the user is currently dragging.
 */
const syncWeightLabels = (state) => {
  if (dom.advanced_panel.hidden) return;
  const weights = buildWeightsState(dataset, state);
  dom.weight_controls.querySelectorAll(".weight-control").forEach((control) => {
    const key = control.querySelector("input[data-action=set-weight]")?.dataset.key;
    const entry = weights.find((item) => item.key === key);
    if (!entry) return;
    const normalized = control.querySelector(".weight-normalized");
    if (normalized) normalized.textContent = `${Math.round(entry.normalized * 100)}%`;
    const hint = control.querySelector(".weight-hint em");
    if (hint) hint.textContent = `×${entry.multiplier} in ${state.mode} mode`;
  });

  dom.preference_controls.querySelectorAll(".pref-row").forEach((row) => {
    const slider = row.querySelector('input[data-action=set-preference]');
    if (!slider) return;
    const label = row.querySelector(".pref-slider span");
    if (label) label.textContent = `Preference ${slider.value}`;
  });
};

const renderExplorer = (state) => {
  if (!state.explorerOpen) {
    dom.explorer_body.innerHTML = `<p class="empty-note">Open the explorer to browse the anti-dive \u2194 dive matrix, swap the axes, and click any hero for its full directional matchups.</p>`;
    return;
  }
  const axes = explorerAxes(dataset);
  const mode = state.explorerMode ?? "anti-to-dive";

  // Default the highlight to the strongest row so the panel is never empty.
  let selectedId = mode === "anti-to-dive" ? state.explorerAntiId : state.explorerDiverId;
  if (!selectedId) {
    const poolIds = new Set(dataset.raw.preferences.defaults.primaryPool ?? []);
    const preferred = mode === "anti-to-dive"
      ? axes.antiDiveHeroes.find((hero) => poolIds.has(hero.id)) ?? axes.antiDiveHeroes[0]
      : axes.divers[0];
    selectedId = preferred?.id ?? null;
  }

  const searchFocused = dom.explorer_body.contains(document.activeElement)
    && document.activeElement?.dataset?.action === "explorer-search";

  dom.explorer_body.innerHTML = buildExplorerMarkup(dataset, { ...state, explorerAntiId: mode === "anti-to-dive" ? selectedId : state.explorerAntiId, explorerDiverId: mode === "dive-to-anti" ? selectedId : state.explorerDiverId });

  if (searchFocused) {
    const search = dom.explorer_body.querySelector("[data-action=explorer-search]");
    if (search) {
      search.focus();
      search.setSelectionRange(search.value.length, search.value.length);
    }
  }
};

const renderTierList = (state) => {
  if (!state.tierOpen) {
    dom.tier_body.innerHTML = `<p class="empty-note">Open the tier list to build your own counter chart, pivot it into a "who beats whom" view, sort it, and export it as JSON.</p>`;
    return;
  }
  const active = document.activeElement;
  const keepSelect = active && dom.tier_body.contains(active) ? active.id : null;
  dom.tier_body.innerHTML = buildTierListMarkup(dataset, state);
  if (keepSelect) {
    const restored = keepSelect === "tier-hero-select"
      ? dom.tier_body.querySelector("#tier-hero-select")
      : dom.tier_body.querySelector("#tier-target-select");
    restored?.focus();
  }
};

const renderSelector = (state) => {
  const overlay = dom.selector_overlay;
  const target = state.selectorTarget;
  if (!target) {
    overlay.hidden = true;
    dom.selector_body.innerHTML = "";
    return;
  }
  const selectedIds = target === "enemy" ? state.enemyIds : target === "ally" ? state.allyIds : state.config.bannedHeroIds;
  const favorites = state.favorites ?? dataset.raw.preferences.defaults.favorites ?? [];
  const max = target === "enemy" ? 6 : target === "ally" ? 5 : 12;
  const title = target === "enemy" ? "Select enemy heroes" : target === "ally" ? "Select allied heroes" : "Select banned heroes";
  const subtitle = target === "banned" ? "Banned heroes are excluded from recommendations." : "Click a portrait to toggle. Role and playstyle filters combine with search.";

  const panel = dom.selector_body.parentElement;
  const previousScroll = panel?.scrollTop ?? 0;

  overlay.hidden = false;
  dom.selector_body.innerHTML = buildSelectorMarkup({
    heroes: dataset.heroes,
    filter: state.selectorFilter,
    selectedIds,
    favoriteIds: favorites,
    title,
    subtitle,
    max,
    context: target
  });

  if (panel) panel.scrollTop = previousScroll;

  // Keep focus in the search field while typing or filtering.
  if (state.selectorFilter.search) {
    const search = dom.selector_body.querySelector(".selector-search");
    if (search) {
      search.focus();
      search.setSelectionRange(search.value.length, search.value.length);
    }
  }
};

/**
 * In-place selection update after a pick. Rebuilding the whole grid on every
 * click is wasteful during hero select, so this only touches card state.
 */
const updateSelectorSelection = (state) => {
  const target = state.selectorTarget;
  if (!target) return;
  const selectedIds = target === "enemy" ? state.enemyIds : target === "ally" ? state.allyIds : state.config.bannedHeroIds;
  const max = target === "enemy" ? 6 : target === "ally" ? 5 : 12;
  const selected = new Set(selectedIds);

  dom.selector_body.querySelectorAll(".hero-card").forEach((card) => {
    const heroId = card.dataset.hero;
    const isSelected = selected.has(heroId);
    card.classList.toggle("is-selected", isSelected);
    card.setAttribute("aria-pressed", String(isSelected));
    const check = card.querySelector(".hero-card-check");
    if (check) check.textContent = isSelected ? "\u2713" : "";
    const portrait = card.querySelector(".portrait");
    if (portrait) portrait.classList.toggle("is-selected", isSelected);
  });

  const count = dom.selector_body.querySelector(".selector-count");
  if (count) count.textContent = `${dom.selector_body.querySelectorAll(".hero-card").length} hero${dom.selector_body.querySelectorAll(".hero-card").length === 1 ? "" : "es"} \u00b7 ${selectedIds.length}/${max} selected`;
};

const renderAll = (state) => {
  renderConfig(state);
  renderTeams(state);
  renderAnalysis(state);
  renderResults(state);
  renderSwap(state);
  if (!dom.advanced_panel.hidden) renderAdvanced(state);
  if (!dom.dataset_panel.hidden) renderDataset(state);
  renderSelector(state);
  renderExplorer(state);
  renderTierList(state);
  document.querySelectorAll(".mode-btn").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.mode === state.mode);
    button.setAttribute("aria-pressed", button.dataset.mode === state.mode ? "true" : "false");
  });
};

// ---------------------------------------------------------------- compute

const recompute = (state) => {
  latest = recommend(dataset, state);
  const currentId = state.config.currentHeroId;
  const current = currentId ? latest.ranked.find((result) => result.candidateId === currentId) : null;
  latestExplanation = current ? buildExplanation(dataset, current, { state }) : null;
  latestSwap = buildCounterSwap(dataset, latest, state);
};

// ---------------------------------------------------------------- events

const openSelector = (target) => store.set((state) => ({
  ...state,
  selectorTarget: target,
  selectorFilter: { ...state.selectorFilter, search: "" }
}));

const closeSelector = () => store.set((state) => ({ ...state, selectorTarget: null, selectorFilter: { ...state.selectorFilter, search: "" } }));

const pickHero = (heroId, context) => {
  if (context === "enemy") store.set((current) => addEnemy(current, heroId), { reason: "enemy-change" });
  else if (context === "ally") store.set((current) => addAlly(current, heroId), { reason: "ally-change" });
  else if (context === "ban") store.set((current) => toggleBan(current, heroId), { reason: "ban-change" });
  updateSelectorSelection(store.get());
};

const handler = async (event) => {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const action = target.dataset.action;

  // Ignore non-click events for inputs unless relevant.
  if (event.type === "input" && !["selector-search", "set-weight", "set-preference", "set-proficiency", "set-ultimate", "import-dataset", "tier-import", "explorer-search"].includes(action)) return;
  switch (action) {
    case "dismiss-banner":
      showBanner("");
      break;
    case "set-mode":
      store.set((state) => ({ ...state, mode: target.dataset.mode }), { reason: "mode" });
      break;
    case "toggle-advanced":
      dom.advanced_panel.hidden = !dom.advanced_panel.hidden;
      target.setAttribute("aria-expanded", String(!dom.advanced_panel.hidden));
      if (!dom.advanced_panel.hidden) renderAdvanced(store.get());
      break;
    case "toggle-dataset":
      dom.dataset_panel.hidden = !dom.dataset_panel.hidden;
      target.setAttribute("aria-expanded", String(!dom.dataset_panel.hidden));
      if (!dom.dataset_panel.hidden) renderDataset(store.get());
      break;
    case "set-map":
      store.set((state) => ({ ...state, config: { ...state.config, mapId: target.value || null } }), { reason: "config" });
      break;
    case "set-mode-id": {
      const nextMode = target.value || "neutral";
      store.set((state) => {
        const currentMap = dataset.getMap(state.config.mapId);
        // Drop a map that the newly selected mode does not support.
        const mapStillValid = !currentMap || nextMode === "neutral" || currentMap.modes.includes(nextMode);
        return {
          ...state,
          config: { ...state.config, modeId: nextMode, mapId: mapStillValid ? state.config.mapId : null }
        };
      }, { reason: "config" });
      break;
    }
    case "set-side":
      store.set((state) => ({ ...state, config: { ...state.config, side: target.value } }), { reason: "config" });
      break;
    case "set-rank":
      store.set((state) => ({ ...state, config: { ...state.config, rankId: target.value || null } }), { reason: "config" });
      break;
    case "set-current-hero":
      store.set((state) => ({ ...state, config: { ...state.config, currentHeroId: target.value || null } }), { reason: "config" });
      break;
    case "set-current":
      store.set((state) => ({ ...state, config: { ...state.config, currentHeroId: target.dataset.hero } }), { reason: "config" });
      toast(`Current hero set to ${dataset.heroName(target.dataset.hero)}.`, "success");
      break;
    case "unban":
      store.set((state) => toggleBan(state, target.dataset.hero), { reason: "ban-change" });
      break;
    case "open-selector":
      openSelector(target.dataset.target ?? "enemy");
      break;
    case "close-selector":
      closeSelector();
      break;
    case "remove-enemy":
      store.set((state) => removeEnemy(state, target.dataset.hero), { reason: "enemy-change" });
      break;
    case "remove-ally":
      store.set((state) => removeAlly(state, target.dataset.hero), { reason: "ally-change" });
      break;
    case "pick-hero":
      pickHero(target.dataset.hero, target.dataset.context);
      break;
    case "filter-role":
      store.set((state) => ({ ...state, selectorFilter: { ...state.selectorFilter, role: target.dataset.value } }), { reason: "filter" });
      break;
    case "filter-playstyle":
      store.set((state) => ({ ...state, selectorFilter: { ...state.selectorFilter, playstyle: target.dataset.value } }), { reason: "filter" });
      break;
    case "selector-search": {
      const value = target.value;
      store.set((state) => ({ ...state, selectorFilter: { ...state.selectorFilter, search: value } }), { reason: "filter", skipRecompute: true });
      break;
    }
    case "toggle-detail": {
      const heroId = target.dataset.hero;
      store.set((state) => ({ ...state, expandedHeroId: state.expandedHeroId === heroId ? null : heroId }), { reason: "expand" });
      break;
    }
    case "reset-weights":
      store.set((state) => ({ ...state, weights: null }), { reason: "settings" });
      toast("Weights reset to dataset defaults.", "success");
      break;
    case "set-weight": {
      const key = target.dataset.key;
      const value = Number(target.value);
      store.set((state) => updateWeight(state, dataset, key, value), { reason: "settings", skipRecompute: false });
      break;
    }
    case "set-preference":
      store.set((state) => setPreference(state, target.dataset.hero, { preferenceScore: Number(target.value) }), { reason: "settings" });
      break;
    case "set-proficiency":
      store.set((state) => setProficiency(state, target.dataset.hero, Number(target.value)), { reason: "settings" });
      break;
    case "set-ultimate":
      store.set((state) => setUltimateCharge(state, target.dataset.hero, Number(target.value)), { reason: "settings" });
      break;
    case "reset-preference":
      store.set((state) => resetPreference(state, target.dataset.hero), { reason: "settings" });
      toast(`${dataset.heroName(target.dataset.hero)} preference reset to dataset default.`, "success");
      break;
    case "export-all":
      exportAll(dataset);
      toast("Dataset exported.", "success");
      break;
    case "export-one":
      exportSingle(dataset, target.dataset.file);
      toast(`${target.dataset.file}.json exported.`, "success");
      break;
    case "restore-defaults":
      restoreDefaults();
      toast("Default dataset restored. Reload to apply.", "success");
      showBanner("Default dataset restored. Reload the page to apply it.", "info");
      break;
    case "reset-everything":
      resetEverything();
      showBanner("All local data cleared. Reload the page to start fresh.", "info");
      break;
    case "import-dataset":
      await handleImport(event);
      break;
    case "load-matchup":
      renderMatchupEditor();
      break;
    case "save-matchup":
      saveMatchupEditor();
      break;
    case "toggle-explorer": {
      const open = !store.get().explorerOpen;
      store.set((state) => ({ ...state, explorerOpen: open }), { reason: "explorer" });
      target.setAttribute("aria-expanded", String(open));
      break;
    }
    case "explorer-mode":
      if (event.type !== "click") return;
      store.set((state) => ({ ...state, explorerMode: target.dataset.mode }), { reason: "explorer" });
      break;
    case "explorer-select":
      store.set((state) => ({
        ...state,
        explorerAntiId: state.explorerMode === "anti-to-dive" ? target.dataset.hero : state.explorerAntiId,
        explorerDiverId: state.explorerMode === "dive-to-anti" ? target.dataset.hero : state.explorerDiverId
      }), { reason: "explorer" });
      break;
    case "explorer-select-hero":
      store.set((state) => ({
        ...state,
        explorerAntiId: state.explorerMode === "anti-to-dive" ? (target.value || null) : state.explorerAntiId,
        explorerDiverId: state.explorerMode === "dive-to-anti" ? (target.value || null) : state.explorerDiverId
      }), { reason: "explorer" });
      break;
    case "explorer-filter-role":
      store.set((state) => ({ ...state, explorerFilter: { ...state.explorerFilter, role: target.value } }), { reason: "explorer" });
      break;
    case "explorer-filter-quality":
      store.set((state) => ({ ...state, explorerFilter: { ...state.explorerFilter, quality: target.value } }), { reason: "explorer" });
      break;
    case "explorer-search":
      store.set((state) => ({ ...state, explorerFilter: { ...state.explorerFilter, search: target.value } }), { reason: "explorer" });
      break;
    case "explorer-pool":
      store.set((state) => ({ ...state, explorerPoolOnly: Boolean(target.checked) }), { reason: "explorer" });
      break;
    case "toggle-tier": {
      const open = !store.get().tierOpen;
      store.set((state) => ({ ...state, tierOpen: open }), { reason: "tier" });
      target.setAttribute("aria-expanded", String(open));
      break;
    }
    case "tier-add-hero": {
      const heroId = document.getElementById("tier-hero-select")?.value;
      if (!heroId) {
        toast("Choose a hero to add.", "info");
        break;
      }
      store.set((state) => addTierHero(state, heroId), { reason: "tier", skipRecompute: true });
      toast(`${dataset.heroName(heroId)} added to your tier list.`, "success");
      break;
    }
    case "tier-remove-hero":
      store.set((state) => removeTierHero(state, target.dataset.hero), { reason: "tier", skipRecompute: true });
      break;
    case "tier-select":
      store.set((state) => selectTierHero(state, target.dataset.hero), { reason: "tier", skipRecompute: true });
      break;
    case "tier-add-target": {
      const list = store.get().tierList;
      const selected = list.selectedHeroId;
      const picked = document.getElementById("tier-target-select")?.value;
      if (!selected || !picked) {
        toast("Choose a hero to add.", "info");
        break;
      }
      // On the pivoted axis the picked hero is the counter, so the relation is
      // picked -> selected rather than selected -> picked.
      store.set((state) => (state.tierList.axis === "countered"
        ? addTierTarget(state, picked, selected)
        : addTierTarget(state, selected, picked)), { reason: "tier", skipRecompute: true });
      toast(`${dataset.heroName(picked)} added as a matchup.`, "success");
      break;
    }
    case "tier-remove-target":
      store.set((state) => removeTierTarget(state, target.dataset.hero, target.dataset.target), { reason: "tier", skipRecompute: true });
      break;
    case "tier-move-hero":
      store.set((state) => moveTierHero(state, target.dataset.hero, Number(target.dataset.dir)), { reason: "tier", skipRecompute: true });
      break;
    case "tier-move-target":
      store.set((state) => moveTierTarget(state, target.dataset.hero, target.dataset.target, Number(target.dataset.dir)), { reason: "tier", skipRecompute: true });
      break;
    case "tier-pivot":
      store.set((state) => setTierAxis(state, state.tierList.axis === "play" ? "countered" : "play"), { reason: "tier", skipRecompute: true });
      break;
    case "tier-sort":
      if (event.type !== "change") return;
      store.set((state) => setTierSort(state, target.value), { reason: "tier", skipRecompute: true });
      break;
    case "tier-export": {
      const data = buildTierExport(store.get());
      downloadJson("marvel-rivals-my-tier-list.json", data);
      toast("Tier list exported.", "success");
      break;
    }
    case "tier-import":
      await handleTierImport(event);
      break;
    case "tier-reset":
      if (window.confirm("Clear your custom tier list? This cannot be undone.")) {
        store.set((state) => clearTierList(state), { reason: "tier", skipRecompute: true });
        toast("Tier list cleared.", "success");
      }
      break;
    default:
      break;
  }
};

const handleImport = async (event) => {
  const input = event.target;
  const file = input.files?.[0];
  if (!file) return;
  const status = document.getElementById("dataset-import-status");
  const text = await file.text();
  const result = parseAndValidateImport(text, dataset);

  if (!result.valid) {
    if (status) {
      status.className = "dataset-import-status is-error";
      status.innerHTML = `<strong>Import rejected.</strong><ul>${result.errors.slice(0, 12).map((error) => `<li>${escapeHtml(error)}</li>`).join("")}</ul>`;
    }
    toast("Import rejected: invalid dataset.", "error");
    return;
  }

  applyDataset(result.dataset);
  if (status) {
    status.className = "dataset-import-status is-ok";
    status.innerHTML = `<strong>Import validated (${result.mode}).</strong> Reloading with the new dataset.${result.warnings.length ? `<ul>${result.warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join("")}</ul>` : ""}`;
  }
  toast("Dataset imported and validated.", "success");
  setTimeout(() => window.location.reload(), 900);
};

const handleTierImport = async (event) => {
  const input = event.target;
  const file = input.files?.[0];
  if (!file) return;
  const text = await file.text();
  input.value = "";
  const result = parseTierImport(text, dataset);

  if (!result.valid) {
    toast(`Import rejected: ${result.errors[0]}`, "error");
    return;
  }

  store.set((state) => importTierList(state, result.tierList), { reason: "tier", skipRecompute: true });
  toast(`Tier list imported${result.warnings.length ? ` (${result.warnings.length} skipped)` : ""}.`, "success");
  if (result.warnings.length) {
    showBanner(`Imported with warnings: ${result.warnings.slice(0, 5).join(" ")}`, "info");
  }
};

const renderMatchupEditor = () => {
  const heroId = document.getElementById("edit-hero")?.value;
  const enemyId = document.getElementById("edit-enemy")?.value;
  const output = document.getElementById("matchup-editor-output");
  if (!output) return;
  if (!heroId || !enemyId) {
    output.innerHTML = `<p class="muted-sm">Pick both heroes to inspect their matchup entry.</p>`;
    return;
  }
  const entry = dataset.getMatchup(heroId, enemyId);
  if (!entry) {
    output.innerHTML = `<p class="muted-sm">No authored entry for ${escapeHtml(dataset.heroName(heroId))} → ${escapeHtml(dataset.heroName(enemyId))}. It is treated as UNKNOWN.</p>`;
    return;
  }
  const scoreOptions = [2, 1, 0, -1, -2, null].map((value) => `<option value="${value === null ? "null" : value}" ${entry.overallScore === value ? "selected" : ""}>${value === null ? "null (unknown)" : value}</option>`).join("");
  output.innerHTML = `
    <div class="matchup-editor">
      <div class="matchup-editor-head"><strong>${escapeHtml(dataset.heroName(heroId))}</strong> → <strong>${escapeHtml(dataset.heroName(enemyId))}</strong></div>
      <label class="field"><span class="field-label">Overall score</span><select id="m-overall">${scoreOptions}</select></label>
      <label class="field"><span class="field-label">Explanation</span><textarea id="m-reason" rows="3">${escapeHtml(entry.reason ?? "")}</textarea></label>
      <label class="field"><span class="field-label">Target priority</span>
        <select id="m-priority">${["primary", "conditional", "avoid"].map((value) => `<option value="${value}" ${entry.targetPriority === value ? "selected" : ""}>${value}</option>`).join("")}</select>
      </label>
      <button type="button" class="btn btn-outline" data-action="save-matchup" data-hero="${escapeHtml(heroId)}" data-enemy="${escapeHtml(enemyId)}">Save to LocalStorage</button>
    </div>`;
};

const saveMatchupEditor = () => {
  const heroId = document.getElementById("edit-hero")?.value;
  const enemyId = document.getElementById("edit-enemy")?.value;
  const overall = document.getElementById("m-overall")?.value;
  const reason = document.getElementById("m-reason")?.value ?? "";
  const priority = document.getElementById("m-priority")?.value ?? "conditional";
  if (!heroId || !enemyId) return;

  const raw = structuredClone(dataset.raw.matchups);
  const index = raw.entries.findIndex((entry) => entry.heroId === heroId && entry.enemyId === enemyId);
  const score = overall === "null" ? null : Number(overall);
  const patch = { overallScore: score, reason, targetPriority: priority };
  if (index >= 0) raw.entries[index] = { ...raw.entries[index], ...patch };
  else raw.entries.push({ heroId, enemyId, ...patch, confidence: "derived", mechanisms: [] });

  const bundle = { ...structuredClone(dataset.raw), matchups: raw };
  const validation = parseAndValidateImport(JSON.stringify(bundle), dataset);
  if (!validation.valid) {
    toast("Validation failed; edit not saved.", "error");
    return;
  }
  applyDataset(validation.dataset);
  toast("Matchup saved. Reload to apply the change.", "success");
};

// Keyboard + lifecycle
const onKeydown = (event) => {
  if (event.key === "Escape" && store.get().selectorTarget) closeSelector();
};

// ---------------------------------------------------------------- tier drag & drop

/**
 * Pointer-based reordering (works with mouse, trackpad and touch, unlike native
 * HTML5 DnD inside buttons). Dragging a `.tier-grab` handle lifts its row and
 * moves it in the DOM while the pointer travels; on release the final DOM order
 * is written back to the store.
 */
let tierDrag = null;

const clearDragState = () => {
  if (!tierDrag) return;
  tierDrag.ghost?.remove();
  tierDrag.item?.classList.remove("is-dragging");
  dom.tier_body?.querySelectorAll(".tier-drop-line").forEach((line) => line.remove());
  document.body.classList.remove("is-tier-dragging");
  tierDrag = null;
};

const startTierDrag = (handle, event) => {
  const kind = handle.dataset.tierHandle;
  const list = handle.closest(kind === "hero" ? ".tier-list" : ".tier-target-list");
  const item = handle.closest(kind === "hero" ? ".tier-row" : ".tier-target");
  if (!list || !item) return;

  const rect = item.getBoundingClientRect();
  const ghost = item.cloneNode(true);
  ghost.classList.add("tier-drag-ghost");
  Object.assign(ghost.style, {
    position: "fixed",
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    pointerEvents: "none",
    zIndex: "60"
  });
  document.body.appendChild(ghost);

  const dropLine = document.createElement("div");
  dropLine.className = "tier-drop-line";

  tierDrag = {
    kind,
    list,
    item,
    ghost,
    dropLine,
    sourceId: handle.dataset.tierSource ?? null,
    offsetY: event.clientY - rect.top,
    startY: event.clientY,
    active: false
  };

  item.classList.add("is-dragging");
  event.preventDefault();
  try {
    handle.setPointerCapture?.(event.pointerId);
  } catch {
    // Synthetic pointers (and some touch stacks) have no live capture target.
  }
};

const moveTierDrag = (event) => {
  if (!tierDrag) return;
  const { kind, list, ghost, dropLine, item } = tierDrag;
  if (!tierDrag.active) {
    tierDrag.active = true;
    document.body.classList.add("is-tier-dragging");
    if (dropLine.parentNode !== list) list.appendChild(dropLine);
  }

  ghost.style.top = `${event.clientY - tierDrag.offsetY}px`;

  const siblings = [...list.querySelectorAll(kind === "hero" ? ".tier-row" : ".tier-target")]
    .filter((node) => node !== item && node !== dropLine);
  if (!siblings.length) return;

  // Insert the drop line before the first sibling whose midpoint is below the pointer.
  let placed = false;
  for (const sibling of siblings) {
    const rect = sibling.getBoundingClientRect();
    if (event.clientY < rect.top + rect.height / 2) {
      list.insertBefore(dropLine, sibling);
      placed = true;
      break;
    }
  }
  if (!placed) list.appendChild(dropLine);
};

const finishTierDrag = () => {
  if (!tierDrag) return;
  const { kind, list, item, sourceId, dropLine, active } = tierDrag;

  // Commit the visual position: put the dragged item where the drop line is.
  if (active && dropLine?.parentNode === list) {
    list.insertBefore(item, dropLine);
  }

  clearDragState();
  if (!active) return;

  const order = [...list.children]
    .filter((node) => node.matches(kind === "hero" ? ".tier-row" : ".tier-target"))
    .map((node) => (kind === "hero" ? node.dataset.tierHero : node.dataset.tierTarget));

  if (kind === "hero") {
    store.set((state) => setTierHeroOrder(state, order), { reason: "tier", skipRecompute: true });
  } else if (sourceId) {
    store.set((state) => setTierTargetOrder(state, sourceId, order), { reason: "tier", skipRecompute: true });
  }
};

const onPointerDown = (event) => {
  const handle = event.target.closest?.("[data-tier-handle]");
  if (!handle || !dom.tier_body?.contains(handle)) return;
  if (event.button !== undefined && event.button !== 0) return;
  startTierDrag(handle, event);
};

const onPointerMove = (event) => {
  if (!tierDrag) return;
  if (!tierDrag.active) {
    // Ignore tiny movements so a click on the handle does not start a drag.
    if (Math.abs(event.clientY - tierDrag.startY) < 3) return;
  }
  moveTierDrag(event);
};

const onPointerUp = () => finishTierDrag();

const init = async () => {
  cacheDom();
  try {
    const loaded = await loadDataset({ userOverrides: loadDatasetOverrides() });
    dataset = createDataset(loaded.dataset);
    store = createStore(sanitizeState(loadState()));

    dom.meta_season.textContent = dataset.metadata.season ?? "season unknown";
    dom.meta_patch.textContent = `patch ${dataset.metadata.patchVersion ?? "unknown"}`;
    if (loaded.usedOverrides) toast("Loaded your local dataset edits.", "info");

    store.subscribe((state, meta) => {
      if (meta?.reason === "explorer") {
        renderExplorer(state);
        return;
      }
      if (meta?.reason === "tier") {
        renderTierList(state);
        return;
      }
      // Selector-local interactions re-render only the picker so the search
      // field keeps focus and the caret while typing.
      if (meta?.reason === "filter") {
        renderSelector(state);
        return;
      }

      recompute(state);

      switch (meta?.reason) {
        case "subscribe":
        case "mode":
        case "expand":
          renderAll(state);
          break;
        case "settings":
          // Keep the settings inputs alive while dragging: re-render results and
          // refresh the derived weight labels in place instead of rebuilding DOM.
          renderResults(state);
          renderSwap(state);
          renderAnalysis(state);
          renderConfig(state);
          renderTeams(state);
          syncWeightLabels(state);
          break;
        default:
          renderAllBasic(state);
          break;
      }
    });

    // First paint.
    recompute(store.get());
    renderAll(store.get());
  } catch (error) {
    console.error(error);
    showBanner(`Could not start the assistant: ${error.message}. Serve the folder over a static web server (module imports and JSON fetches need HTTP).`);
  }
};

/**
 * Targeted re-render for composition inputs. This avoids rebuilding the
 * advanced settings panel (and stealing slider focus) while dragging.
 */
const renderAllBasic = (state) => {
  renderTeams(state);
  renderAnalysis(state);
  renderResults(state);
  renderSwap(state);
  renderConfig(state);
  renderSelector(state);
  renderExplorer(state);
  renderTierList(state);
};

document.addEventListener("DOMContentLoaded", init);
document.addEventListener("keydown", onKeydown);
document.addEventListener("click", handler);
document.addEventListener("input", handler);
document.addEventListener("change", handler);
document.addEventListener("pointerdown", onPointerDown);
document.addEventListener("pointermove", onPointerMove);
document.addEventListener("pointerup", onPointerUp);
document.addEventListener("pointercancel", onPointerUp);
