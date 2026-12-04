(function () {
  "use strict";

  var STORE_KEY = "mrlist.v2";
  var DEFAULT_SLOTS = 5;
  var HEROES = window.HEROES || [];
  var HERO_BY_ID = new Map(HEROES.map(function (h) { return [h.id, h]; }));

  var els = {
    rows: document.getElementById("rows"),
    pool: document.getElementById("pool"),
    poolCount: document.getElementById("pool-count"),
    poolEmpty: document.getElementById("pool-empty"),
    heroTotal: document.getElementById("hero-total"),
    search: document.getElementById("search"),
    roleFilter: document.getElementById("role-filter"),
    styleFilter: document.getElementById("style-filter"),
    customDiveCount: document.getElementById("custom-dive-count"),
    customAntiCount: document.getElementById("custom-anti-count"),
    ghostLayer: document.getElementById("ghost-layer"),
    toast: document.getElementById("toast"),
    importFile: document.getElementById("import-file"),
    overlay: document.getElementById("picker-overlay"),
    pickerGrid: document.getElementById("picker-grid"),
    pickerSearch: document.getElementById("picker-search"),
    pickerRoles: document.getElementById("picker-roles"),
    pickerStyles: document.getElementById("picker-styles"),
    pickerClose: document.getElementById("picker-close")
  };

  // The tierlist's own default Dive list. It is curated here rather than read from
  // hero.dive so the fcounters app keeps its wider dive dataset untouched.
  var DEFAULT_DIVE_IDS = [
    "angela",
    "black-cat",
    "black-panther",
    "captain-america",
    "daredevil",
    "gorr",
    "hulk",
    "human-torch",
    "iron-man",
    "magik",
    "psylocke",
    "rogue",
    "scarlet-witch",
    "spider-man",
    "star-lord",
    "venom"
  ];

  // The tierlist's own default "Counters dive" list. Like DEFAULT_DIVE_IDS it is
  // curated here so the fcounters dataset keeps its own anti-dive flags.
  var DEFAULT_ANTI_DIVE_IDS = [
    "angela",
    "black-cat",
    "cloak-dagger",
    "deadpool",
    "devil-dinosaur",
    "elsa-bloodstone",
    "gambit",
    "gorr",
    "hulk",
    "human-torch",
    "invisible-woman",
    "iron-man",
    "jeff",
    "mister-fantastic",
    "namor",
    "nightcrawler",
    "peni-parker",
    "rocket",
    "rogue",
    "scarlet-witch",
    "storm",
    "the-thing",
    "thor",
    "ultron",
    "white-fox",
    "winter-soldier"
  ];

  // Icon sets live in assets/heroes (default), assets/heroes-lord and
  // assets/heroes-champ. An unknown value falls back to the default set.
  // Declared before load() runs, because load() validates state.iconSet against it.
  var ICON_SETS = {
    default: { dir: "./assets/heroes/", ext: ".png" },
    lord: { dir: "./assets/heroes-lord/", ext: ".png" },
    // Dynamic Deluxe / Champion avatars from the wiki, re-encoded as animated WebP.
    champ: { dir: "./assets/heroes-champ/", ext: ".webp" }
  };

  var state = load();
  var filter = { query: "", role: "all", style: "all" };
  var pickerFilter = { query: "", role: "all", style: "all" };
  var editCustom = null;
  var pickerTarget = null;
  var suppressClick = false;

  /* ---------------- state ---------------- */

  function uid() {
    return "row-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
  }

  function newRow(hero) {
    return { id: uid(), hero: hero || null, counters: [] };
  }

  function defaultState() {
    var rows = [];
    for (var i = 0; i < DEFAULT_SLOTS; i++) rows.push(newRow(null));
    return {
      rows: rows,
      custom: { dive: datasetStyleIds("dive"), antiDive: datasetStyleIds("antiDive") },
      iconSet: "default"
    };
  }

  function load() {
    var fresh = defaultState();
    var raw;
    try {
      raw = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    } catch (err) {
      raw = null;
    }
    if (!raw || !Array.isArray(raw.rows) || !raw.rows.length) return fresh;
    return {
      rows: sanitizeRows(raw.rows),
      custom: sanitizeCustom(raw.custom),
      iconSet: ICON_SETS[raw.iconSet] ? raw.iconSet : "default"
    };
  }

  // Older saves stored a partial or empty custom list; a missing list is seeded from
  // the dataset, while a deliberately edited one (even emptied) is kept as-is.
  function sanitizeCustom(input) {
    var out = { dive: [], antiDive: [] };
    if (!input || typeof input !== "object") {
      return { dive: datasetStyleIds("dive"), antiDive: datasetStyleIds("antiDive") };
    }
    ["dive", "antiDive"].forEach(function (key) {
      if (!Array.isArray(input[key])) {
        out[key] = datasetStyleIds(key);
        return;
      }
      var seen = new Set();
      out[key] = input[key].filter(function (id) {
        if (!HERO_BY_ID.has(id) || seen.has(id)) return false;
        seen.add(id);
        return true;
      });
    });
    return out;
  }

  // Validates rows from storage or an imported file. Unknown, repeated or
  // self-referencing heroes are dropped rather than trusted.
  function sanitizeRows(input) {
    return input.slice(0, 60).map(function (row) {
      var hero = row && HERO_BY_ID.has(row.hero) ? row.hero : null;
      var seen = new Set();
      var counters = (row && Array.isArray(row.counters) ? row.counters : []).filter(function (id) {
        if (!HERO_BY_ID.has(id) || id === hero || seen.has(id)) return false;
        seen.add(id);
        return true;
      });
      return { id: uid(), hero: hero, counters: counters };
    });
  }

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch (err) {
      toast("Could not save locally — storage is unavailable.");
    }
  }

  function rowById(id) {
    return state.rows.find(function (r) { return r.id === id; });
  }

  function heroName(id) {
    var h = HERO_BY_ID.get(id);
    return h ? h.name : String(id);
  }

  /* ---------------- custom lists & style filters ---------------- */

  // The default dive / anti-dive lists are only the starting point. Every list is
  // stored explicitly and seeded from these defaults, so a hero you unselect stops
  // counting and stops being badged as dive.
  function datasetStyleIds(kind) {
    return (kind === "dive" ? DEFAULT_DIVE_IDS : DEFAULT_ANTI_DIVE_IDS).slice();
  }

  function styleIds(kind) {
    return state.custom[kind];
  }

  function inStyle(hero, style) {
    if (style === "all") return true;
    return styleIds(style).indexOf(hero.id) !== -1;
  }

  // While editing a custom list the grid shows every hero, so a non-dive hero can
  // be added and a dive hero can be found again to remove it.
  function passesStyle(hero, style, editing) {
    if (style === "all") return true;
    if (editing) return true;
    return inStyle(hero, style);
  }

  function inCustomList(kind, heroId) {
    return state.custom[kind].indexOf(heroId) !== -1;
  }

  // True when the user's list differs from the dataset for this hero.
  function isOverridden(kind, heroId) {
    var inList = inCustomList(kind, heroId);
    var inDataset = datasetStyleIds(kind).indexOf(heroId) !== -1;
    return inList !== inDataset;
  }

  function listIsEdited(kind) {
    var list = state.custom[kind];
    var base = datasetStyleIds(kind);
    if (list.length !== base.length) return true;
    return base.some(function (id) { return list.indexOf(id) === -1; });
  }

  function toggleCustom(kind, heroId) {
    var list = state.custom[kind];
    if (!list) return;
    var i = list.indexOf(heroId);
    var label = kind === "dive" ? "My Dive" : "My Counters";
    if (i === -1) {
      list.push(heroId);
      toast(heroName(heroId) + " added to " + label + ".");
    } else {
      list.splice(i, 1);
      toast(heroName(heroId) + " removed from " + label + ".");
    }
    render();
  }

  function clearCustomLists() {
    state.custom = { dive: datasetStyleIds("dive"), antiDive: datasetStyleIds("antiDive") };
    editCustom = null;
    render();
    toast("Custom lists reset to the dataset.");
  }

  /* ---------------- placement rules ---------------- */

  // A hero appears at most once per row: either as the row's hero or as a counter.
  function rowContains(row, heroId) {
    return row.hero === heroId || row.counters.indexOf(heroId) !== -1;
  }

  function setRowHero(row, heroId) {
    if (row.hero === heroId) return;
    var dup = row.counters.indexOf(heroId);
    if (dup !== -1) {
      row.counters.splice(dup, 1);
      toast(heroName(heroId) + " moved into the hero slot for that row.");
    }
    row.hero = heroId;
  }

  function removeCounter(row, heroId) {
    var i = row.counters.indexOf(heroId);
    if (i !== -1) row.counters.splice(i, 1);
  }

  /* ---------------- dom helpers ---------------- */

  function el(tag, props, children) {
    var node = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (key) {
        var v = props[key];
        if (key === "class") node.className = v;
        else if (key === "text") node.textContent = v;
        else if (key.slice(0, 2) === "on") node.addEventListener(key.slice(2), v);
        else if (v != null) node.setAttribute(key, v);
      });
    }
    (children || []).forEach(function (c) { if (c) node.appendChild(c); });
    return node;
  }

  // Falls back to the default portrait when a hero has no icon in the chosen set.
  function portraitSrc(id) {
    var set = ICON_SETS[state.iconSet] || ICON_SETS.default;
    return set.dir + id + set.ext;
  }

  // Builds a portrait <img>. Lord/Champ only cover part of the roster, so a failed
  // load retries the default portrait once instead of showing a broken image.
  function portraitImg(id, extra) {
    var img = el("img", Object.assign({
      src: portraitSrc(id),
      alt: "",
      draggable: "false"
    }, extra || {}));
    img.addEventListener("error", function onError() {
      img.removeEventListener("error", onError);
      var fallback = ICON_SETS.default.dir + id + ICON_SETS.default.ext;
      if (img.getAttribute("src") !== fallback) img.src = fallback;
    });
    return img;
  }

  // Swapping the icon set is instant, so re-render and let a missing image fall back.
  function setIconSet(name) {
    if (!ICON_SETS[name] || state.iconSet === name) return;
    state.iconSet = name;
    render();
    toast("Icons: " + (name === "default" ? "Default portraits" : name === "lord" ? "Lord avatars" : "Dynamic Deluxe avatars") + ".");
  }

  function counterNode(row, id) {
    return el("button", {
      type: "button",
      class: "hero",
      "data-hero-id": id,
      "data-row-id": row.id,
      "data-role-type": "counter",
      title: heroName(id) + " — good into this pick. Press × to remove.",
      "aria-label": heroName(id) + ", counter"
    }, [
      portraitImg(id, { loading: "lazy" }),
      el("span", { class: "hero-name", text: heroName(id) }),
      el("span", { class: "hero-remove", "aria-hidden": "true", text: "×" })
    ]);
  }

  /* ---------------- render ---------------- */

  function render() {
    renderPool();
    renderRows();
    renderIconSwitch();
    save();
  }

  function renderIconSwitch() {
    document.querySelectorAll("#icon-switch [data-icon]").forEach(function (btn) {
      btn.classList.toggle("is-active", btn.getAttribute("data-icon") === state.iconSet);
    });
    // Champ art is full-body, so cards use a taller frame for it.
    document.body.setAttribute("data-icons", state.iconSet);
  }

  function renderRows() {
    els.rows.textContent = "";
    state.rows.forEach(function (row, i) {
      var slot;

      if (row.hero) {
        slot = el("div", {
          class: "slot",
          "data-row-id": row.id,
          "data-role-type": "slot",
          "data-hero-id": row.hero,
          role: "button",
          tabindex: "0",
          title: heroName(row.hero) + " — click to change, drag onto another row to move",
          "aria-label": "Row " + (i + 1) + ", your hero: " + heroName(row.hero) + ". Activate to change it."
        }, [
          portraitImg(row.hero),
          el("button", {
            type: "button",
            class: "slot-clear",
            "aria-hidden": "true",
            tabindex: "-1",
            text: "×"
          })
        ]);
      } else {
        slot = el("button", {
          type: "button",
          class: "slot slot-empty",
          "data-row-id": row.id,
          "data-role-type": "slot",
          text: "Pick hero",
          "aria-label": "Row " + (i + 1) + ": pick your hero"
        });
      }

      var counters = el("div", {
        class: "counters",
        "data-row-id": row.id,
        "data-role-type": "counters",
        "aria-label": "Row " + (i + 1) + " counters"
      });
      row.counters.forEach(function (id) {
        counters.appendChild(counterNode(row, id));
      });
      if (!row.counters.length) {
        counters.appendChild(el("span", {
          class: "counters-hint",
          text: "Drag heroes here that this pick is good into"
        }));
      }

      var tools = el("div", { class: "row-tools" }, [
        toolBtn("▲", "Move row up", i === 0, function () { moveRow(i, -1); }),
        toolBtn("▼", "Move row down", i === state.rows.length - 1, function () { moveRow(i, 1); }),
        toolBtn("×", "Remove row", false, function () { removeRow(row.id); })
      ]);

      els.rows.appendChild(el("div", {
        class: "row" + (row.hero ? "" : " is-empty"),
        "data-row-id": row.id
      }, [slot, counters, tools]));
    });
  }

  function toolBtn(text, title, disabled, handler) {
    var b = el("button", { type: "button", title: title, "aria-label": title, text: text });
    if (disabled) b.disabled = true;
    b.addEventListener("click", handler);
    return b;
  }

  function heroBadges(hero) {
    var badges = [];
    // Badges reflect the current lists, so unselecting a hero removes its DIVE tag.
    if (inCustomList("dive", hero.id)) {
      badges.push({
        cls: "is-dive" + (isOverridden("dive", hero.id) ? " is-custom" : ""),
        text: "DIVE",
        title: isOverridden("dive", hero.id) ? "Dive in your custom list" : "Dive hero"
      });
    }
    if (isOverridden("dive", hero.id) || isOverridden("antiDive", hero.id)) {
      badges.push({ cls: "is-custom", text: "★", title: "Changed from the dataset list" });
    }
    if (!badges.length) return null;
    return el("span", { class: "hero-badges", "aria-hidden": "true" }, badges.map(function (b) {
      return el("span", { class: "hero-badge " + b.cls, title: b.title, text: b.text });
    }));
  }

  function renderPool() {
    els.pool.textContent = "";
    var visible = HEROES.filter(function (hero) {
      if (filter.role !== "all" && hero.roles.indexOf(filter.role) === -1) return false;
      if (filter.query && hero.name.toLowerCase().indexOf(filter.query) === -1) return false;
      if (!passesStyle(hero, filter.style, editCustom === filter.style)) return false;
      return true;
    });

    visible.forEach(function (hero) {
      var inDive = inCustomList("dive", hero.id);
      var inAnti = inCustomList("antiDive", hero.id);
      var card = el("button", {
        type: "button",
        class: "hero" + (isOverridden("dive", hero.id) || isOverridden("antiDive", hero.id) ? " is-custom" : ""),
        "data-hero-id": hero.id,
        "data-role-type": "pool",
        title: hero.name + " — drag onto a row, or click to add",
        "aria-label": hero.name
      }, [
        portraitImg(hero.id, { loading: "lazy" }),
        heroBadges(hero),
        el("span", { class: "hero-name", text: hero.name })
      ]);

      // The ＋/✓ toggle is only shown in edit mode, so the plain filtered view stays clean.
      if (editCustom === filter.style) {
        var on = filter.style === "dive" ? inDive : inAnti;
        var listName = filter.style === "dive" ? "My Dive" : "My Counters";
        card.appendChild(el("span", {
          class: "hero-toggle" + (on ? " is-on" : ""),
          "data-custom-toggle": filter.style,
          "aria-hidden": "true",
          title: on ? "Remove from " + listName : "Add to " + listName,
          text: on ? "✓" : "＋"
        }));
      }

      els.pool.appendChild(card);
    });

    els.poolCount.textContent = String(visible.length);
    els.poolEmpty.hidden = visible.length > 0;
    els.heroTotal.textContent = String(HEROES.length);
    els.customDiveCount.textContent = String(styleIds("dive").length) + (listIsEdited("dive") ? "*" : "");
    els.customAntiCount.textContent = String(styleIds("antiDive").length) + (listIsEdited("antiDive") ? "*" : "");
    document.querySelectorAll("[data-custom]").forEach(function (chip) {
      var kind = chip.getAttribute("data-custom");
      chip.classList.toggle("is-active", kind === filter.style);
      chip.classList.toggle("is-editing", kind === editCustom);
    });

    var poolLabel = document.getElementById("pool-label");
    if (poolLabel) {
      poolLabel.textContent = editCustom
        ? (editCustom === "dive" ? "Editing My Dive" : "Editing My Counters")
        : "All heroes";
    }
  }

  /* ---------------- row operations ---------------- */

  function addRow() {
    state.rows.push(newRow(null));
    render();
    var all = els.rows.querySelectorAll(".row");
    var last = all[all.length - 1];
    if (!last) return;
    last.scrollIntoView({ block: "nearest" });
    var slot = last.querySelector(".slot");
    if (slot) slot.focus();
  }

  function removeRow(id) {
    if (!rowById(id)) return;
    state.rows = state.rows.filter(function (r) { return r.id !== id; });
    render();
    toast("Removed that matchup slot.");
  }

  function moveRow(index, delta) {
    var target = index + delta;
    if (target < 0 || target >= state.rows.length) return;
    var moved = state.rows.splice(index, 1)[0];
    state.rows.splice(target, 0, moved);
    render();
  }

  /* ---------------- picker ---------------- */

  function openPicker(rowId) {
    var row = rowById(rowId);
    if (!row) return;
    pickerTarget = row;
    pickerFilter = { query: "", role: "all", style: "all" };
    els.pickerSearch.value = "";
    els.pickerRoles.querySelectorAll(".chip").forEach(function (c) {
      c.classList.toggle("is-active", c.getAttribute("data-role") === "all");
    });
    els.pickerStyles.querySelectorAll(".chip").forEach(function (c) {
      c.classList.toggle("is-active", c.getAttribute("data-style") === "all");
    });
    renderPicker();
    els.overlay.hidden = false;
    els.pickerSearch.focus();
  }

  function closePicker() {
    els.overlay.hidden = true;
    pickerTarget = null;
  }

  function renderPicker() {
    els.pickerGrid.textContent = "";
    var row = pickerTarget;
    if (!row) return;

    var visible = HEROES.filter(function (hero) {
      if (pickerFilter.role !== "all" && hero.roles.indexOf(pickerFilter.role) === -1) return false;
      if (pickerFilter.query && hero.name.toLowerCase().indexOf(pickerFilter.query) === -1) return false;
      if (!inStyle(hero, pickerFilter.style)) return false;
      return true;
    });

    visible.forEach(function (hero) {
      var isCurrent = row.hero === hero.id;
      var isCounter = row.counters.indexOf(hero.id) !== -1;
      var node = el("button", {
        type: "button",
        class: "hero",
        "data-hero-id": hero.id,
        "data-role-type": "picker",
        title: isCurrent ? hero.name + " (current hero)" : isCounter ? hero.name + " (already a counter here)" : hero.name,
        "aria-label": hero.name,
        "aria-pressed": isCurrent ? "true" : "false"
      }, [
        portraitImg(hero.id, { loading: "lazy" }),
        heroBadges(hero),
        el("span", { class: "hero-name", text: hero.name })
      ]);
      if (isCurrent) node.style.borderColor = "var(--accent-2)";
      else if (isCounter) node.style.opacity = "0.35";
      els.pickerGrid.appendChild(node);
    });

    if (!visible.length) {
      els.pickerGrid.appendChild(el("span", { class: "counters-hint", text: "No heroes match that filter." }));
    }
  }

  els.pickerGrid.addEventListener("click", function (e) {
    if (!(e.target instanceof Element)) return;
    var heroEl = e.target.closest(".hero");
    if (!heroEl || !pickerTarget) return;
    var id = heroEl.getAttribute("data-hero-id");
    if (pickerTarget.hero === id) { closePicker(); return; }
    if (pickerTarget.counters.indexOf(id) !== -1) {
      toast(heroName(id) + " is already a counter in this row.");
      return;
    }
    setRowHero(pickerTarget, id);
    closePicker();
    render();
  });

  els.pickerClose.addEventListener("click", closePicker);

  els.overlay.addEventListener("click", function (e) {
    if (e.target === els.overlay) closePicker();
  });

  els.pickerSearch.addEventListener("input", function () {
    pickerFilter.query = els.pickerSearch.value.trim().toLowerCase();
    renderPicker();
  });

  els.pickerRoles.addEventListener("click", function (e) {
    var chip = e.target.closest(".chip");
    if (!chip) return;
    pickerFilter.role = chip.getAttribute("data-role");
    els.pickerRoles.querySelectorAll(".chip").forEach(function (c) {
      c.classList.toggle("is-active", c === chip);
    });
    renderPicker();
  });

  els.pickerStyles.addEventListener("click", function (e) {
    var chip = e.target.closest(".chip");
    if (!chip) return;
    pickerFilter.style = chip.getAttribute("data-style");
    els.pickerStyles.querySelectorAll(".chip").forEach(function (c) {
      c.classList.toggle("is-active", c === chip);
    });
    renderPicker();
  });

  /* ---------------- drag ---------------- */

  var drag = null;

  document.addEventListener("pointerdown", function (e) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (!(e.target instanceof Element)) return;
    if (e.target.closest(".overlay")) return;

    var removeBtn = e.target.closest(".hero-remove, .slot-clear");
    if (removeBtn) {
      var host = removeBtn.closest("[data-row-id]");
      if (!host) return;
      var row = rowById(host.getAttribute("data-row-id"));
      if (!row) return;
      e.preventDefault();
      if (removeBtn.classList.contains("slot-clear")) {
        row.hero = null;
        toast("Cleared that row's hero.");
      } else {
        removeCounter(row, host.getAttribute("data-hero-id"));
      }
      render();
      return;
    }

    var source = e.target.closest(".hero, .slot");
    if (!source) return;
    var roleType = source.getAttribute("data-role-type");
    if (roleType !== "pool" && roleType !== "counter" && roleType !== "slot") return;

    drag = {
      heroId: source.getAttribute("data-hero-id"),
      origin: roleType,
      rowId: source.getAttribute("data-row-id"),
      el: source,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      ghost: null,
      pointerId: e.pointerId
    };
  });

  document.addEventListener("pointermove", function (e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (!drag.active) {
      var dx = e.clientX - drag.startX;
      var dy = e.clientY - drag.startY;
      if (dx * dx + dy * dy < 36) return;
      beginDrag(e);
    }
    e.preventDefault();
    moveGhost(e.clientX, e.clientY);
    highlightDrop(e.clientX, e.clientY);
  }, { passive: false });

  document.addEventListener("pointerup", function (e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (!drag.active) { drag = null; return; }
    var target = dropTargetAt(e.clientX, e.clientY);
    var info = { heroId: drag.heroId, origin: drag.origin, rowId: drag.rowId };
    endDrag();
    suppressClick = true;
    setTimeout(function () { suppressClick = false; }, 0);
    if (target) applyDrop(info, target);
  });

  document.addEventListener("pointercancel", function () {
    if (drag && drag.active) endDrag();
    drag = null;
  });

  function beginDrag(e) {
    drag.active = true;
    drag.el.classList.add("is-dragging");
    var ghost = el("div", { class: "ghost" }, [
      portraitImg(drag.heroId)
    ]);
    els.ghostLayer.appendChild(ghost);
    els.ghostLayer.classList.add("is-active");
    drag.ghost = ghost;
    moveGhost(e.clientX, e.clientY);
  }

  function moveGhost(x, y) {
    if (!drag || !drag.ghost) return;
    drag.ghost.style.left = x + "px";
    drag.ghost.style.top = y + "px";
  }

  function endDrag() {
    if (drag.el) drag.el.classList.remove("is-dragging");
    els.ghostLayer.textContent = "";
    els.ghostLayer.classList.remove("is-active");
    document.querySelectorAll(".is-over").forEach(function (n) { n.classList.remove("is-over"); });
    drag = null;
  }

  function dropTargetAt(x, y) {
    var node = document.elementFromPoint(x, y);
    if (!node) return null;

    // A counter's own node resolves to the counters zone it lives in, so dropping
    // directly on top of another counter still means "place it here".
    var countersZone = node.closest('.counters');
    if (countersZone) {
      return {
        kind: "counter",
        rowId: countersZone.getAttribute("data-row-id"),
        beforeId: hitTestCounter(countersZone, x, y)
      };
    }

    var slotNode = node.closest(".slot");
    if (slotNode) return { kind: "slot", rowId: slotNode.getAttribute("data-row-id") };

    // Dropped on the row body: the left edge sets the hero, the rest adds a counter.
    var rowEl = node.closest(".row");
    if (!rowEl) return null;
    var rect = rowEl.getBoundingClientRect();
    var id = rowEl.getAttribute("data-row-id");
    return x < rect.left + 100
      ? { kind: "slot", rowId: id }
      : { kind: "counter", rowId: id, beforeId: null };
  }

  function hitTestCounter(zone, x, y) {
    var nodes = Array.prototype.slice.call(zone.querySelectorAll(":scope > .hero"));
    for (var i = 0; i < nodes.length; i++) {
      if (drag && nodes[i] === drag.el) continue;
      var r = nodes[i].getBoundingClientRect();
      if (y < r.top) return nodes[i].getAttribute("data-hero-id");
      if (y <= r.bottom && x < r.left + r.width / 2) return nodes[i].getAttribute("data-hero-id");
    }
    return null;
  }

  function highlightDrop(x, y) {
    var node = document.elementFromPoint(x, y);
    var zone = node ? node.closest(".slot, .counters") : null;
    var current = document.querySelector(".is-over");
    if (current && current !== zone) current.classList.remove("is-over");
    if (zone && zone !== current) zone.classList.add("is-over");
  }

  function applyDrop(info, target) {
    var row = rowById(target.rowId);
    if (!row) return;

    if (target.kind === "slot") {
      setRowHero(row, info.heroId);
      render();
      return;
    }

    var sourceRow = info.origin === "counter" && info.rowId ? rowById(info.rowId) : null;
    var sameRow = sourceRow === row;

    if (!sameRow && rowContains(row, info.heroId)) {
      toast(heroName(info.heroId) + " is already in that row.");
      render();
      return;
    }

    var fromIndex = sourceRow ? sourceRow.counters.indexOf(info.heroId) : -1;
    if (sourceRow) removeCounter(sourceRow, info.heroId);

    var index = row.counters.length;
    if (target.beforeId) {
      var at = row.counters.indexOf(target.beforeId);
      if (at !== -1) index = at;
    }
    // Removing the dragged counter first shifts later positions left by one.
    if (sameRow && fromIndex !== -1 && fromIndex < index) index -= 1;

    row.counters.splice(Math.min(index, row.counters.length), 0, info.heroId);
    render();
  }

  /* ---------------- clicks & keyboard ---------------- */

  document.addEventListener("click", function (e) {
    if (suppressClick) return;
    if (!(e.target instanceof Element)) return;
    if (e.target.closest(".overlay")) return;

    var slot = e.target.closest(".slot");
    if (slot) {
      e.preventDefault();
      openPicker(slot.getAttribute("data-row-id"));
      return;
    }

    // The ＋/✓ badge curates a custom list instead of placing the hero.
    var toggle = e.target.closest("[data-custom-toggle]");
    if (toggle) {
      e.preventDefault();
      e.stopPropagation();
      var card = toggle.closest(".hero");
      if (card) toggleCustom(toggle.getAttribute("data-custom-toggle"), card.getAttribute("data-hero-id"));
      return;
    }

    var poolHero = e.target.closest("#pool .hero");
    if (poolHero) placeFromPool(poolHero.getAttribute("data-hero-id"));
  });

  // Clicking a hero in the list fills the first empty row hero, otherwise starts a new row
  // with it. Counters are added by dragging onto the right side, so a click is never a guess.
  function placeFromPool(heroId) {
    var emptyRow = state.rows.find(function (r) { return !r.hero; });
    if (emptyRow) {
      setRowHero(emptyRow, heroId);
      render();
      toast(heroName(heroId) + " set as a row hero — drag heroes onto it to add counters.");
      return;
    }
    var row = newRow(heroId);
    state.rows.push(row);
    render();
    toast("Started a new row with " + heroName(heroId) + ". Drag heroes onto it to add counters.");
  }

  document.addEventListener("keydown", function (e) {
    if (!(e.target instanceof Element)) return;
    if (e.target.matches("input, textarea")) return;

    if (!els.overlay.hidden) {
      if (e.key === "Escape") closePicker();
      return;
    }

    var slot = e.target.closest(".slot");
    if (slot && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      openPicker(slot.getAttribute("data-row-id"));
      return;
    }

    if (e.key !== "Delete" && e.key !== "Backspace") return;

    if (slot) {
      var slotRow = rowById(slot.getAttribute("data-row-id"));
      if (slotRow && slotRow.hero) {
        e.preventDefault();
        slotRow.hero = null;
        render();
      }
      return;
    }

    var heroEl = e.target.closest(".hero");
    if (!heroEl || heroEl.getAttribute("data-role-type") !== "counter") return;
    var row = rowById(heroEl.getAttribute("data-row-id"));
    if (!row) return;
    e.preventDefault();
    removeCounter(row, heroEl.getAttribute("data-hero-id"));
    render();
  });

  /* ---------------- import / export ---------------- */

  function exportJSON() {
    var payload = {
      app: "marvel-rivals-matchup-list",
      version: 3,
      exportedAt: new Date().toISOString(),
      rows: state.rows.map(function (r) {
        return { hero: r.hero, counters: r.counters.slice() };
      }),
      custom: {
        dive: state.custom.dive.slice(),
        antiDive: state.custom.antiDive.slice()
      },
      iconSet: state.iconSet
    };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "marvel-rivals-matchup-list.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast("Exported matchup list JSON.");
  }

  function importJSON(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var parsed;
      try {
        parsed = JSON.parse(String(reader.result));
      } catch (err) {
        toast("That file is not valid JSON.");
        return;
      }
      if (!parsed || !Array.isArray(parsed.rows)) {
        toast("Expected a file with a \"rows\" array.");
        return;
      }

      var before = 0;
      parsed.rows.forEach(function (r) {
        if (r && HERO_BY_ID.has(r.hero)) before += 1;
        if (r && Array.isArray(r.counters)) before += r.counters.length;
      });

      var rows = sanitizeRows(parsed.rows);
      if (!rows.length) {
        toast("That file had no usable rows.");
        return;
      }

      var after = 0;
      rows.forEach(function (r) {
        if (r.hero) after += 1;
        after += r.counters.length;
      });

      state = {
        rows: rows,
        custom: sanitizeCustom(parsed.custom),
        iconSet: ICON_SETS[parsed.iconSet] ? parsed.iconSet : "default"
      };
      render();
      var dropped = before - after;
      toast("Imported " + after + " heroes" + (dropped > 0 ? " — skipped " + dropped + " invalid or duplicate entries." : "."));
    };
    reader.readAsText(file);
  }

  /* ---------------- misc ---------------- */

  var toastTimer = null;
  function toast(message) {
    els.toast.textContent = message;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.hidden = true; }, 2800);
  }

  /* ---------------- wiring ---------------- */

  document.getElementById("btn-add-row").addEventListener("click", addRow);
  document.getElementById("btn-add-row-bottom").addEventListener("click", addRow);
  document.getElementById("btn-export").addEventListener("click", exportJSON);

  document.getElementById("btn-import").addEventListener("click", function () {
    els.importFile.value = "";
    els.importFile.click();
  });

  els.importFile.addEventListener("change", function () {
    if (els.importFile.files && els.importFile.files[0]) importJSON(els.importFile.files[0]);
  });

  document.getElementById("btn-reset").addEventListener("click", function () {
    if (!window.confirm("Reset every matchup row? This clears the saved list in this browser.")) return;
    state = defaultState();
    render();
    toast("Matchup list reset.");
  });

  els.search.addEventListener("input", function () {
    filter.query = els.search.value.trim().toLowerCase();
    renderPool();
  });

  els.roleFilter.addEventListener("click", function (e) {
    var chip = e.target.closest(".chip");
    if (!chip) return;
    filter.role = chip.getAttribute("data-role");
    els.roleFilter.querySelectorAll(".chip").forEach(function (c) {
      c.classList.toggle("is-active", c === chip);
    });
    renderPool();
  });

  function setStyle(style) {
    filter.style = style;
    if (editCustom && editCustom !== style) editCustom = null;
    els.styleFilter.querySelectorAll(".chip").forEach(function (c) {
      c.classList.toggle("is-active", c.getAttribute("data-style") === style);
    });
    renderPool();
  }

  // Clicking an active custom chip again leaves edit mode and shows the filtered list.
  function toggleCustomEdit(kind) {
    if (filter.style !== kind) {
      filter.style = kind;
      editCustom = kind;
    } else if (editCustom === kind) {
      editCustom = null;
    } else {
      editCustom = kind;
    }
    els.styleFilter.querySelectorAll(".chip").forEach(function (c) {
      c.classList.toggle("is-active", c.getAttribute("data-style") === filter.style);
    });
    renderPool();
  }

  els.styleFilter.addEventListener("click", function (e) {
    var chip = e.target.closest(".chip");
    if (chip) setStyle(chip.getAttribute("data-style"));
  });

  document.querySelectorAll("[data-custom]").forEach(function (chip) {
    chip.addEventListener("click", function () {
      toggleCustomEdit(chip.getAttribute("data-custom"));
    });
  });

  document.getElementById("btn-custom-clear").addEventListener("click", clearCustomLists);

  document.querySelectorAll("#icon-switch [data-icon]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      setIconSet(btn.getAttribute("data-icon"));
    });
  });

  render();
})();
