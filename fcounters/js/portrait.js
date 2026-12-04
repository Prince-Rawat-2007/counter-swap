import { escapeHtml } from "./utils.js";

const ROLE_GLYPH = {
  Vanguard: "shield",
  Duelist: "blade",
  Strategist: "cross"
};

const glyphPath = (role) => {
  switch (ROLE_GLYPH[role]) {
    case "shield": return `<path d="M12 5l6 2v6c0 4-3 6-6 8-3-2-6-4-6-8V7l6-2z" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="1.4"/>`;
    case "blade": return `<path d="M12 4l2 8 4 3-1 1-4-3-4 3-1-1 4-3 0-8z" fill="none" stroke="rgba(255,255,255,.5)" stroke-width="1.2"/>`;
    case "cross": return `<path d="M12 5v14M5 12h14" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="1.6"/>`;
    default: return "";
  }
};

/**
 * Portrait markup. A locally-cached asset from `hero.portrait` is used when it
 * loads; the generated SVG (initials + role glyph) is the fallback and is
 * removed from the DOM on load so it never shows through a transparent image.
 */
export const portraitMarkup = (hero, { size = "md", selected = false } = {}) => {
  const colors = hero.colors ?? ["#3a3f55", "#14151f"];
  const initials = hero.initials ?? hero.name.slice(0, 2).toUpperCase();
  const id = `grad-${hero.id.replace(/[^a-z0-9-]/gi, "")}-${size}`;
  const role = hero.roles?.[0] ?? "Duelist";
  const svg = `
    <svg viewBox="0 0 48 48" class="portrait-svg" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${escapeHtml(colors[0])}"/>
          <stop offset="100%" stop-color="${escapeHtml(colors[1])}"/>
        </linearGradient>
      </defs>
      <rect width="48" height="48" fill="url(#${id})"/>
      <circle cx="24" cy="30" r="13" fill="rgba(0,0,0,.22)"/>
      <path d="M0 38c8-4 16-6 24-6s16 2 24 6v10H0z" fill="rgba(0,0,0,.3)"/>
      <text x="24" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="rgba(255,255,255,.92)" font-family="Inter,system-ui,sans-serif" letter-spacing=".5">${escapeHtml(initials)}</text>
      <g transform="translate(30,30) scale(.62)">${glyphPath(role)}</g>
    </svg>`;

  const img = hero.portrait
    ? `<img class="portrait-img" src="${escapeHtml(hero.portrait)}" alt="${escapeHtml(hero.name)}" loading="lazy" decoding="async"
        onload="this.previousElementSibling?.remove()"
        onerror="this.remove()">`
    : "";

  return `<span class="portrait portrait-${size}${selected ? " is-selected" : ""}" data-hero="${escapeHtml(hero.id)}">${svg}${img}</span>`;
};

export const badgeMarkup = (hero) => {
  const badges = [];
  if (hero.dive) badges.push(`<span class="badge badge-dive" title="Dive hero">Dive</span>`);
  if (hero.antiDive === "dedicated") badges.push(`<span class="badge badge-anti" title="Dedicated anti-dive">Anti-dive</span>`);
  else if (hero.antiDive === "situational") badges.push(`<span class="badge badge-anti-alt" title="Situational anti-dive">Anti-dive (sit.)</span>`);
  if (hero.variantLabel) badges.push(`<span class="badge badge-variant" title="${escapeHtml(hero.variantLabel)}">${escapeHtml(hero.variantLabel)}</span>`);
  return badges.join("");
};

export const roleBadgeMarkup = (hero) => (hero.roles ?? [])
  .map((role) => `<span class="role-tag role-${role.toLowerCase()}">${escapeHtml(role)}</span>`)
  .join("");
