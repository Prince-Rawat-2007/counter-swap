import { createDataset } from "./dataset.js";
import { portraitMarkup } from "./portrait.js";
import { escapeHtml, round } from "./utils.js";

/**
 * Matchup explorer: a pivotable anti-dive <-> dive matrix.
 * Everything here is derived from data/matchups.json; nothing is hardcoded.
 */

export const SYMBOL_LABELS = {
  2: { symbol: "++", label: "Hard favourable", tone: "fav" },
  1: { symbol: "+", label: "Favourable", tone: "good" },
  0: { symbol: "=", label: "Decent / skill", tone: "even" },
  "-1": { symbol: "\u2212", label: "Unfavourable", tone: "bad" },
  "-2": { symbol: "\u2212\u2212", label: "Hard countered", tone: "worst" },
  null: { symbol: "?", label: "Insufficient evidence", tone: "unknown" }
};

export const INTERACTION_LABELS = {
  duel: "Direct duel",
  bypass: "Bypass",
  survive_peel: "Survive peel"
};

const gradeToneFor = (score) => {
  if (score === null) return "unknown";
  if (score >= 60) return "fav";
  if (score >= 15) return "good";
  if (score > -15) return "even";
  if (score > -60) return "bad";
  return "worst";
};

const cellFor = (dataset, diverId, antiDiveId) => dataset.getMatchup(diverId, antiDiveId);

/**
 * Build both axes from the authored data:
 * - `antiDiveHeroes`: heroes that appear as the enemy in a research-tagged entry.
 * - `divers`: dive DPS candidates that appear as the hero in such entries.
 */
export const explorerAxes = (dataset) => {
  const entries = dataset.raw.matchups.entries.filter((entry) => entry.evidenceType === "counterwatch_synthesis");
  const antiDiveIds = [...new Set(entries.map((entry) => entry.enemyId))];
  const diverIds = [...new Set(entries.map((entry) => entry.heroId))];

  const heroSort = (a, b) => a.name.localeCompare(b.name);
  return {
    antiDiveHeroes: antiDiveIds.map((id) => dataset.getHero(id)).filter(Boolean).sort(heroSort),
    divers: diverIds.map((id) => dataset.getHero(id)).filter(Boolean).sort(heroSort),
    entries
  };
};

const scoreLabel = (score) => {
  if (score === null || score === undefined) return "?";
  return SYMBOL_LABELS[score]?.symbol ?? "?";
};

const cellMarkup = ({ score, confidence, title, compact = false }) => {
  const meta = SYMBOL_LABELS[score ?? null] ?? SYMBOL_LABELS.null;
  const tone = meta.tone;
  return `<span class="mx-cell tone-${tone}${compact ? " is-compact" : ""}" title="${escapeHtml(title)}">
    <span class="mx-symbol">${meta.symbol}</span>
    <span class="mx-conf">${escapeHtml(String(confidence ?? "?").slice(0, 1).toUpperCase())}</span>
  </span>`;
};

/**
 * Dive -> anti-dive view: one row per anti-dive hero, listing how each diver fares.
 * This is the "what beats this anti-dive hero" direction.
 */
export const buildAntiDiveRows = (dataset, { antiDiveHeroes, divers, filter }) => {
  const rows = antiDiveHeroes.map((anti) => {
    const cells = divers.map((diver) => {
      const entry = cellFor(dataset, diver.id, anti.id);
      const score = entry && typeof entry.overallScore === "number" ? entry.overallScore : null;
      return {
        diver,
        score: entry ? score : null,
        known: Boolean(entry),
        confidence: entry?.confidence ?? null,
        interactionType: entry?.interactionType ?? null,
        reason: entry?.reason ?? "No authored entry."
      };
    });

    const known = cells.filter((cell) => cell.known && cell.score !== null);
    const average = known.length ? known.reduce((total, cell) => total + cell.score, 0) / known.length : null;
    const viable = cells
      .filter((cell) => cell.score !== null && cell.score >= 0)
      .sort((a, b) => b.score - a.score);

    return { anti, cells, average, knownCount: known.length, viable };
  });

  return applyExplorerFilter(rows, filter, "anti");
};

/**
 * Anti-dive -> dive view: one row per diver, listing how they fare into each anti-dive hero.
 */
export const buildDiverRows = (dataset, { antiDiveHeroes, divers, filter }) => {
  const rows = divers.map((diver) => {
    const cells = antiDiveHeroes.map((anti) => {
      const entry = cellFor(dataset, diver.id, anti.id);
      const score = entry && typeof entry.overallScore === "number" ? entry.overallScore : null;
      return {
        enemy: anti,
        score: entry ? score : null,
        known: Boolean(entry),
        confidence: entry?.confidence ?? null,
        interactionType: entry?.interactionType ?? null,
        reason: entry?.reason ?? "No authored entry."
      };
    });

    const known = cells.filter((cell) => cell.known && cell.score !== null);
    const breadthRaw = known.reduce((total, cell) => {
      if (cell.score >= 2) return total + 3;
      if (cell.score === 1) return total + 2;
      if (cell.score === 0) return total + 1;
      if (cell.score === -1) return total - 1;
      return total - 3;
    }, 0);
    const breadth = known.length ? ((breadthRaw + 3 * known.length) / (6 * known.length)) * 100 : null;

    return { diver, cells, breadth, knownCount: known.length };
  });

  return applyExplorerFilter(rows, filter, "diver");
};

const applyExplorerFilter = (rows, filter, kind) => {
  let filtered = rows;
  if (filter.role && filter.role !== "all") {
    filtered = filtered.filter((row) => {
      const hero = kind === "anti" ? row.anti : row.diver;
      return hero.roles.includes(filter.role);
    });
  }
  if (filter.quality && filter.quality !== "all") {
    filtered = filtered.filter((row) => {
      if (kind === "anti") {
        const known = row.cells.filter((cell) => cell.score !== null);
        if (!known.length) return filter.quality === "unknown";
        if (filter.quality === "favourable") return known.some((cell) => cell.score >= 1);
        if (filter.quality === "unfavourable") return known.some((cell) => cell.score <= -1);
        if (filter.quality === "unknown") return known.length < row.cells.length;
      } else {
        if (row.breadth === null) return filter.quality === "unknown";
        if (filter.quality === "favourable") return row.breadth >= 55;
        if (filter.quality === "unfavourable") return row.breadth < 45;
        if (filter.quality === "unknown") return row.knownCount < row.cells.length;
      }
      return true;
    });
  }
  if (filter.search) {
    const needle = filter.search.toLowerCase();
    filtered = filtered.filter((row) => {
      const hero = kind === "anti" ? row.anti : row.diver;
      return `${hero.name} ${hero.roles.join(" ")} ${(hero.tags ?? []).join(" ")}`.toLowerCase().includes(needle);
    });
  }
  if (kind === "anti") {
    filtered = filtered.sort((a, b) => (b.average ?? -9) - (a.average ?? -9));
  } else {
    filtered = filtered.sort((a, b) => (b.breadth ?? -9) - (a.breadth ?? -9));
  }
  return filtered;
};

const legendMarkup = () => `
  <div class="mx-legend">
    ${[2, 1, 0, -1, -2, null].map((score) => {
      const meta = SYMBOL_LABELS[score === null ? null : score];
      return `<span class="mx-legend-item"><span class="mx-cell tone-${meta.tone} is-compact"><span class="mx-symbol">${meta.symbol}</span></span>${meta.label}</span>`;
    }).join("")}
    <span class="mx-legend-item mx-legend-conf">H / M / L = source confidence</span>
  </div>`;

const heroOptionList = (heroes, selectedId) => heroes
  .map((hero) => `<option value="${escapeHtml(hero.id)}" ${hero.id === selectedId ? "selected" : ""}>${escapeHtml(hero.name)}</option>`)
  .join("");

/**
 * Main explorer markup. `mode` is "anti-to-dive" or "dive-to-anti".
 */
export const buildExplorerMarkup = (dataset, state) => {
  const axes = explorerAxes(dataset);
  const mode = state.explorerMode ?? "anti-to-dive";
  const selectedId = mode === "anti-to-dive" ? state.explorerAntiId : state.explorerDiverId;
  const filter = state.explorerFilter ?? { role: "all", quality: "all", search: "" };
  const poolOnly = state.explorerPoolOnly ?? false;

  const poolIds = new Set(dataset.raw.preferences.defaults.primaryPool ?? []);
  const scopeHeroes = filter.poolOnly
    ? axes.antiDiveHeroes.filter((hero) => poolIds.has(hero.id))
    : axes.antiDiveHeroes;

  const roleOptions = [
    { id: "all", label: "All roles" },
    { id: "Vanguard", label: "Vanguard" },
    { id: "Duelist", label: "Duelist" },
    { id: "Strategist", label: "Strategist" }
  ];
  const qualityOptions = mode === "anti-to-dive"
    ? [
      { id: "all", label: "All matchups" },
      { id: "favourable", label: "At least one favourable diver" },
      { id: "unfavourable", label: "At least one unfavourable diver" },
      { id: "unknown", label: "Has unknown entries" }
    ]
    : [
      { id: "all", label: "All divers" },
      { id: "favourable", label: "Broadly resilient (breadth 55+)" },
      { id: "unfavourable", label: "Broadly countered (breadth < 45)" },
      { id: "unknown", label: "Has unknown entries" }
    ];

  const rows = mode === "anti-to-dive"
    ? buildAntiDiveRows(dataset, { antiDiveHeroes: scopeHeroes, divers: axes.divers, filter })
    : buildDiverRows(dataset, { antiDiveHeroes: scopeHeroes, divers: axes.divers, filter });

  const selectedHero = selectedId ? dataset.getHero(selectedId) : null;
  const selectedEntries = selectedId
    ? dataset.raw.matchups.entries
      .filter((entry) => (mode === "anti-to-dive" ? entry.enemyId === selectedId : entry.heroId === selectedId))
      .filter((entry) => entry.evidenceType === "counterwatch_synthesis")
    : [];

  const detailMarkup = selectedHero ? `
    <div class="mx-detail">
      <div class="mx-detail-head">
        ${portraitMarkup(selectedHero, { size: "rec" })}
        <div>
          <h3>${escapeHtml(selectedHero.name)}</h3>
          <span class="muted-sm">${mode === "anti-to-dive"
            ? `Which divers are viable against ${escapeHtml(selectedHero.name)}`
            : `Which anti-dive heroes ${escapeHtml(selectedHero.name)} can operate into`}</span>
        </div>
        <span class="mx-detail-count">${selectedEntries.length} authored matchup${selectedEntries.length === 1 ? "" : "s"}</span>
      </div>
      ${(mode === "dive-to-anti" ? selectedHero.diveNotes : selectedHero.antiDiveNotes)
        ? `<p class="mx-detail-summary">${escapeHtml((mode === "dive-to-anti" ? selectedHero.diveNotes : selectedHero.antiDiveNotes))}</p>`
        : ""}
      ${selectedEntries.length ? `<ul class="mx-detail-list">
        ${selectedEntries.slice(0, 24).map((entry) => {
          const otherId = mode === "anti-to-dive" ? entry.heroId : entry.enemyId;
          const other = dataset.getHero(otherId);
          const meta = SYMBOL_LABELS[entry.overallScore ?? null] ?? SYMBOL_LABELS.null;
          return `<li class="mx-detail-row tone-${meta.tone}">
            ${portraitMarkup(other, { size: "row" })}
            <span class="mx-detail-name">${escapeHtml(other?.name ?? otherId)}</span>
            <span class="mx-cell tone-${meta.tone} is-compact"><span class="mx-symbol">${meta.symbol}</span><span class="mx-conf">${escapeHtml(String(entry.confidence ?? "?").slice(0, 1).toUpperCase())}</span></span>
            <span class="mx-detail-type">${escapeHtml(INTERACTION_LABELS[entry.interactionType] ?? "—")}</span>
            <span class="mx-detail-reason">${escapeHtml(entry.reason ?? "")}</span>
          </li>`;
        }).join("")}
      </ul>` : `<p class="muted-sm">No authored entries for this hero.</p>`}
    </div>` : "";

  const tableRows = mode === "anti-to-dive"
    ? rows.map((row) => `
        <div class="mx-row" data-hero="${escapeHtml(row.anti.id)}">
          <button type="button" class="mx-row-head" data-action="explorer-select" data-hero="${escapeHtml(row.anti.id)}">
            ${portraitMarkup(row.anti, { size: "row" })}
            <span class="mx-row-name">${escapeHtml(row.anti.name)}</span>
            <span class="mx-row-role">${escapeHtml(row.anti.roles.join(", "))}</span>
            <span class="mx-row-summary">${row.viable.length ? `${row.viable.length} viable diver${row.viable.length === 1 ? "" : "s"}` : "no favourable divers"}</span>
            <span class="mx-row-score ${gradeToneFor(row.average === null ? null : row.average * 33)}">${row.average === null ? "—" : round(row.average, 1)}</span>
          </button>
          <div class="mx-cells">
            ${row.cells.map((cell) => cellMarkup({
              score: cell.score,
              confidence: cell.confidence,
              title: `${cell.diver.name} into ${row.anti.name}: ${SYMBOL_LABELS[cell.score ?? null]?.label ?? "unknown"} — ${cell.reason}`
            })).join("")}
          </div>
        </div>`).join("")
    : rows.map((row) => `
        <div class="mx-row" data-hero="${escapeHtml(row.diver.id)}">
          <button type="button" class="mx-row-head" data-action="explorer-select" data-hero="${escapeHtml(row.diver.id)}">
            ${portraitMarkup(row.diver, { size: "row" })}
            <span class="mx-row-name">${escapeHtml(row.diver.name)}</span>
            <span class="mx-row-role">${escapeHtml(row.diver.roles.join(", "))}</span>
            <span class="mx-row-summary">${row.breadth === null ? "no data" : `breadth ${round(row.breadth, 1)}`}</span>
            <span class="mx-row-score ${gradeToneFor(row.breadth === null ? null : (row.breadth - 50) * 3)}">${row.breadth === null ? "—" : round(row.breadth, 0)}</span>
          </button>
          <div class="mx-cells">
            ${row.cells.map((cell) => cellMarkup({
              score: cell.score,
              confidence: cell.confidence,
              title: `${row.diver.name} into ${cell.enemy.name}: ${SYMBOL_LABELS[cell.score ?? null]?.label ?? "unknown"} — ${cell.reason}`
            })).join("")}
          </div>
        </div>`).join("");

  const columnHeader = mode === "anti-to-dive"
    ? axes.divers
    : scopeHeroes;

  return `
    <div class="explorer">
      <div class="explorer-controls">
        <div class="mx-mode-switch" role="group" aria-label="Explorer direction">
          <button type="button" class="filter-tab ${mode === "anti-to-dive" ? "is-active" : ""}" data-action="explorer-mode" data-mode="anti-to-dive">Anti-dive \u2192 Dive</button>
          <button type="button" class="filter-tab ${mode === "dive-to-anti" ? "is-active" : ""}" data-action="explorer-mode" data-mode="dive-to-anti">Dive \u2192 Anti-dive</button>
        </div>
        <div class="explorer-filter-row">
          <label class="field"><span class="field-label">${mode === "anti-to-dive" ? "Anti-dive role" : "Diver role"}</span>
            <select data-action="explorer-filter-role">
              ${roleOptions.map((option) => `<option value="${option.id}" ${filter.role === option.id ? "selected" : ""}>${option.label}</option>`).join("")}
            </select>
          </label>
          <label class="field"><span class="field-label">Matchup quality</span>
            <select data-action="explorer-filter-quality">
              ${qualityOptions.map((option) => `<option value="${option.id}" ${filter.quality === option.id ? "selected" : ""}>${option.label}</option>`).join("")}
            </select>
          </label>
          <label class="field explorer-search"><span class="field-label">Search</span>
            <input type="search" value="${escapeHtml(filter.search ?? "")}" placeholder="Search ${mode === "anti-to-dive" ? "anti-dive" : "diver"} hero" data-action="explorer-search" />
          </label>
        </div>
        <label class="mx-pool-toggle">
          <input type="checkbox" data-action="explorer-pool" ${poolOnly ? "checked" : ""} />
          Only my main picks (${[...poolIds].map((id) => dataset.heroName(id)).join(", ")})
        </label>
        ${legendMarkup()}
      </div>

      <div class="explorer-toolbar">
        <label class="field"><span class="field-label">Highlight hero</span>
          <select data-action="explorer-select-hero">
            <option value="">None</option>
            ${heroOptionList(mode === "anti-to-dive" ? scopeHeroes : axes.divers, selectedId)}
          </select>
        </label>
        <span class="muted-sm">${mode === "anti-to-dive"
          ? `${rows.length} anti-dive hero${rows.length === 1 ? "" : "es"} \u00d7 ${axes.divers.length} dive DPS`
          : `${rows.length} dive DPS \u00d7 ${scopeHeroes.length} anti-dive hero${scopeHeroes.length === 1 ? "" : "es"}`}</span>
      </div>

      ${detailMarkup}

      <div class="mx-table" style="--mx-cols:${columnHeader.length}">
        <div class="mx-row mx-row-header">
          <span class="mx-row-head-static">${mode === "anti-to-dive" ? "Anti-dive hero" : "Dive DPS"}</span>
          <div class="mx-cells">
            ${columnHeader.map((hero) => `<span class="mx-col-head" title="${escapeHtml(hero.name)}">
              ${portraitMarkup(hero, { size: "row" })}
              <span>${escapeHtml(hero.initials ?? hero.name.slice(0, 2))}</span>
            </span>`).join("")}
          </div>
        </div>
        ${tableRows || `<p class="empty-note">No heroes match these filters.</p>`}
      </div>
    </div>`;
};
