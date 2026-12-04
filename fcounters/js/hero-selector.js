import { badgeMarkup, portraitMarkup, roleBadgeMarkup } from "./portrait.js";
import { escapeHtml } from "./utils.js";

const ROLE_FILTERS = [
  { id: "all", label: "All roles" },
  { id: "Vanguard", label: "Vanguard" },
  { id: "Duelist", label: "Duelist" },
  { id: "Strategist", label: "Strategist" }
];

const PLAYSTYLE_FILTERS = [
  { id: "all", label: "All heroes" },
  { id: "dive", label: "Dive" },
  { id: "antiDive", label: "Anti-dive" },
  { id: "dedicated", label: "Dedicated anti-dive" },
  { id: "situational", label: "Situational anti-dive" },
  { id: "favorites", label: "Favorites" }
];

export const filterHeroes = (heroes, filter, favoriteIds = []) => {
  const search = (filter.search ?? "").trim().toLowerCase();
  return heroes.filter((hero) => {
    if (filter.role && filter.role !== "all" && !hero.roles.includes(filter.role)) return false;
    switch (filter.playstyle) {
      case "dive":
        if (!hero.dive) return false;
        break;
      case "antiDive":
        if (!hero.antiDive || hero.antiDive === "none") return false;
        break;
      case "dedicated":
        if (hero.antiDive !== "dedicated") return false;
        break;
      case "situational":
        if (hero.antiDive !== "situational") return false;
        break;
      case "favorites":
        if (!favoriteIds.includes(hero.id)) return false;
        break;
      default:
        break;
    }
    if (search) {
      const haystack = `${hero.name} ${hero.roles.join(" ")} ${(hero.tags ?? []).join(" ")}`.toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });
};

export const heroCardMarkup = (hero, { selected, context = "picker", disabled = false, favorite = false } = {}) => {
  const classes = ["hero-card"];
  if (selected) classes.push("is-selected");
  if (disabled) classes.push("is-disabled");
  if (hero.dive) classes.push("is-dive");
  if (hero.antiDive === "dedicated" || hero.antiDive === "situational") classes.push("is-anti");

  return `
    <button type="button" class="${classes.join(" ")}" data-action="pick-hero" data-hero="${escapeHtml(hero.id)}" data-context="${escapeHtml(context)}"
      aria-pressed="${selected ? "true" : "false"}" title="${escapeHtml(hero.name)} — ${escapeHtml(hero.roles.join(", "))}">
      <span class="hero-card-portrait">${portraitMarkup(hero, { size: "card", selected })}</span>
      <span class="hero-card-check" aria-hidden="true">${selected ? "&#10003;" : ""}</span>
      <span class="hero-card-body">
        <span class="hero-card-name">${escapeHtml(hero.name)}</span>
        <span class="hero-card-roles">${roleBadgeMarkup(hero)}</span>
        <span class="hero-card-badges">${badgeMarkup(hero)}</span>
      </span>
      ${favorite ? `<span class="hero-card-fav" title="Favorite">&#9733;</span>` : ""}
    </button>`;
};

export const teamSlotMarkup = ({ hero, index, side, emptyLabel }) => {
  if (!hero) {
    return `
      <button type="button" class="team-slot team-slot-empty" data-action="open-selector" data-target="${side}" data-index="${index}">
        <span class="team-slot-plus" aria-hidden="true">+</span>
        <span class="team-slot-empty-label">${escapeHtml(emptyLabel)}</span>
      </button>`;
  }
  return `
    <div class="team-slot team-slot-filled">
      ${portraitMarkup(hero, { size: "slot" })}
      <div class="team-slot-info">
        <span class="team-slot-name">${escapeHtml(hero.name)}</span>
        <span class="team-slot-role">${roleBadgeMarkup(hero)}</span>
        <span class="team-slot-badges">${badgeMarkup(hero)}</span>
      </div>
      <button type="button" class="team-slot-remove" data-action="remove-${side}" data-hero="${escapeHtml(hero.id)}"
        aria-label="Remove ${escapeHtml(hero.name)}">&times;</button>
    </div>`;
};

export const buildSelectorMarkup = ({ heroes, filter, selectedIds, favoriteIds, title, subtitle, max, context }) => {
  const filtered = filterHeroes(heroes, filter, favoriteIds);
  const roleTabs = ROLE_FILTERS.map((entry) => `
    <button type="button" class="filter-tab ${filter.role === entry.id ? "is-active" : ""}" data-action="filter-role" data-value="${entry.id}">${entry.label}</button>`).join("");
  const playstyleTabs = PLAYSTYLE_FILTERS.map((entry) => `
    <button type="button" class="filter-tab ${filter.playstyle === entry.id ? "is-active" : ""}" data-action="filter-playstyle" data-value="${entry.id}">${entry.label}</button>`).join("");

  const cards = filtered.map((hero) => heroCardMarkup(hero, {
    selected: selectedIds.includes(hero.id),
    context,
    favorite: favoriteIds.includes(hero.id)
  })).join("");

  return `
    <div class="selector-head">
      <div>
        <h3 class="selector-title">${escapeHtml(title)}</h3>
        <p class="selector-subtitle">${escapeHtml(subtitle)}</p>
      </div>
      <button type="button" class="btn btn-ghost" data-action="close-selector" aria-label="Close hero picker">Close</button>
    </div>
    <div class="selector-filter-row">
      <div class="filter-tabs">${roleTabs}</div>
      <input type="search" class="selector-search" placeholder="Search heroes" value="${escapeHtml(filter.search ?? "")}" data-action="selector-search" />
    </div>
    <div class="filter-tabs filter-tabs-wrap">${playstyleTabs}</div>
    <div class="selector-count">${filtered.length} hero${filtered.length === 1 ? "" : "es"} &middot; ${selectedIds.length}/${max} selected</div>
    <div class="hero-grid">${cards || `<p class="empty-note">No heroes match these filters.</p>`}</div>`;
};
