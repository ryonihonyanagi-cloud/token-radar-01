(function () {
  "use strict";

  var D = window.RADAR;

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      var keys = Object.keys(attrs);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var v = attrs[k];
        if (v === undefined || v === null) continue;
        if (k === "className") {
          node.className = v;
        } else if (k === "textContent") {
          node.textContent = v;
        } else {
          node.setAttribute(k, String(v));
        }
      }
    }
    if (children !== undefined && children !== null) {
      var list = Array.isArray(children) ? children : [children];
      for (var j = 0; j < list.length; j++) {
        var c = list[j];
        if (c === undefined || c === null || c === false) continue;
        node.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
      }
    }
    return node;
  }

  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function displayCategory(cat) {
    if (cat === null || cat === undefined || cat === "" || cat === "__NONE__") {
      return "Uncategorised";
    }
    return String(cat);
  }

  function formatUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return "n/a";
    var abs = Math.abs(n);
    var sign = n < 0 ? "-" : "";
    if (abs >= 1e9) return sign + "$" + (abs / 1e9).toFixed(2) + "B";
    if (abs >= 1e6) return sign + "$" + (abs / 1e6).toFixed(2) + "M";
    if (abs >= 1e3) return sign + "$" + (abs / 1e3).toFixed(1) + "K";
    return sign + "$" + Math.round(abs).toLocaleString("en-US");
  }

  function formatExactUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return "n/a";
    return "$" + Math.round(n).toLocaleString("en-US");
  }

  function formatCostUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return "n/a";
    return "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function formatPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return "n/a";
    var sign = n > 0 ? "+" : "";
    return sign + Number(n).toFixed(1) + "%";
  }

  function formatRatioPct(r) {
    if (r === null || r === undefined || !isFinite(r)) return "n/a";
    return (r * 100).toFixed(1) + "%";
  }

  function formatMult(x) {
    if (x === null || x === undefined || !isFinite(x)) return "n/a";
    return Number(x).toFixed(3) + "x";
  }

  function formatNum(x, digits) {
    if (x === null || x === undefined || !isFinite(x)) return "n/a";
    return Number(x).toFixed(digits);
  }

  function formatAge(days) {
    if (days === null || days === undefined || !isFinite(days)) return "unknown";
    return String(Math.round(days)) + "d";
  }

  function verdictClass(verdict) {
    if (verdict === "WORTH IT") return "verdict-worth";
    if (verdict === "MARGINAL") return "verdict-marginal";
    return "verdict-skip";
  }

  function changeCellClass(val) {
    if (val === null || val === undefined || !isFinite(val)) return "td-num muted";
    if (val > 0) return "td-num pos";
    if (val < 0) return "td-num neg";
    return "td-num muted";
  }

  function buildKvList(items) {
    var dl = el("dl", { className: "kv-list" });
    for (var i = 0; i < items.length; i++) {
      dl.appendChild(el("dt", { textContent: items[i][0] }));
      dl.appendChild(el("dd", { textContent: items[i][1] }));
    }
    return dl;
  }

  function safeDecode(str) {
    try {
      return decodeURIComponent(str);
    } catch (_e) {
      return str;
    }
  }

  var errorBanner = document.getElementById("error-banner");
  if (!D || !Array.isArray(D.rows) || !Array.isArray(D.live)) {
    errorBanner.hidden = false;
    errorBanner.textContent = "Failed to load radar data (window.RADAR is missing or malformed). Ensure ../data.js is generated and readable.";
    return;
  }

  var state = {
    view: "board",
    q: "",
    category: "",
    chain: "",
    verdict: "",
    watchlist: false,
    sortKey: "rank",
    sortDir: "asc",
    selectedSlug: null,
    liveQ: "",
    liveCategory: ""
  };

  var lastOpener = null;
  var rowBySlug = Object.create(null);
  for (var i = 0; i < D.rows.length; i++) {
    rowBySlug[D.rows[i].slug] = D.rows[i];
  }

  var dom = {
    asOf: document.getElementById("as-of"),
    sourceText: document.getElementById("source-text"),
    modelBadge: document.getElementById("model-badge"),
    kpiStrip: document.getElementById("kpi-strip"),
    summaryNotice: document.getElementById("summary-notice"),
    tabs: document.querySelectorAll(".tab-btn"),
    views: {
      board: document.getElementById("view-board"),
      live: document.getElementById("view-live"),
      model: document.getElementById("view-model")
    },
    filterQ: document.getElementById("filter-q"),
    filterCategory: document.getElementById("filter-category"),
    filterChain: document.getElementById("filter-chain"),
    filterVerdict: document.getElementById("filter-verdict"),
    filterWatchlist: document.getElementById("filter-watchlist"),
    btnClearFilters: document.getElementById("btn-clear-filters"),
    btnEmptyReset: document.getElementById("btn-empty-reset"),
    boardCount: document.getElementById("board-count"),
    boardTbody: document.getElementById("board-tbody"),
    boardEmpty: document.getElementById("board-empty"),
    sortBtns: document.querySelectorAll(".sort-btn"),
    liveQ: document.getElementById("live-q"),
    liveCategory: document.getElementById("live-category"),
    btnLiveClear: document.getElementById("btn-live-clear"),
    liveCount: document.getElementById("live-count"),
    liveTbody: document.getElementById("live-tbody"),
    liveEmpty: document.getElementById("live-empty"),
    modelContent: document.getElementById("model-content"),
    detailBackdrop: document.getElementById("detail-backdrop"),
    detailDialog: document.getElementById("detail-dialog"),
    detailTitle: document.getElementById("detail-title"),
    detailSubtitle: document.getElementById("detail-subtitle"),
    detailBody: document.getElementById("detail-body"),
    detailClose: document.getElementById("detail-close")
  };

  function renderHeaderAndSummary() {
    dom.asOf.textContent = D.as_of || "-";
    dom.sourceText.textContent = D.source || "-";
    dom.modelBadge.textContent = D.model_version || "-";

    var actualWatchlist = 0;
    for (var i = 0; i < D.rows.length; i++) {
      if (D.rows[i].watchlist) actualWatchlist += 1;
    }

    var kpis = [
      {
        label: "Watchlist coverage",
        value: actualWatchlist + " / " + D.watchlist_size,
        sub: "Target watchlist protocols on board"
      },
      {
        label: "Pre-token board",
        value: String(D.rows.length),
        sub: "Early (non-watchlist): " + D.early_size + " (field: " + D.board_size + ")"
      },
      {
        label: "Recorded tokens",
        value: String(D.live.length),
        sub: "Calibration/reference rows (field: " + D.recorded_token_size + ")"
      },
      {
        label: "Model & TVL floor",
        value: D.model_version,
        sub: "Floor: " + formatUsd(D.floor_usd) + " | Fit n=" + (D.fitted ? D.fitted.fit_n : "-")
      }
    ];

    clearNode(dom.kpiStrip);
    for (var k = 0; k < kpis.length; k++) {
      dom.kpiStrip.appendChild(
        el("div", { className: "kpi-card" }, [
          el("div", { className: "kpi-label", textContent: kpis[k].label }),
          el("div", { className: "kpi-value num", textContent: kpis[k].value }),
          el("div", { className: "kpi-sub", textContent: kpis[k].sub })
        ])
      );
    }

    dom.summaryNotice.textContent =
      "Implied values are cross-sectional model estimates calibrated on recorded-token protocols. Launch odds show same-cohort recorded-token share (not a launch forecast). Protocols on this board carry pre-token-record status (DefiLlama records no token in this snapshot).";
  }

  function populateSelectOptions(selectEl, values, defaultLabel) {
    clearNode(selectEl);
    selectEl.appendChild(el("option", { value: "", textContent: defaultLabel }));
    for (var i = 0; i < values.length; i++) {
      selectEl.appendChild(el("option", { value: values[i], textContent: values[i] }));
    }
  }

  function ensureSelectOption(selectEl, val) {
    if (!val) return;
    var opts = selectEl.options;
    for (var i = 0; i < opts.length; i++) {
      if (opts[i].value === val) return;
    }
    selectEl.appendChild(el("option", { value: val, textContent: val }));
  }

  function buildFilterOptions() {
    var catSet = Object.create(null);
    var chainSet = Object.create(null);
    for (var i = 0; i < D.rows.length; i++) {
      var r = D.rows[i];
      catSet[displayCategory(r.category)] = true;
      for (var c = 0; c < r.chains.length; c++) {
        if (r.chains[c]) chainSet[r.chains[c]] = true;
      }
    }
    var cats = Object.keys(catSet).sort();
    var chains = Object.keys(chainSet).sort();
    populateSelectOptions(dom.filterCategory, cats, "All categories");
    populateSelectOptions(dom.filterChain, chains, "All chains");

    var liveCatSet = Object.create(null);
    for (var j = 0; j < D.live.length; j++) {
      liveCatSet[displayCategory(D.live[j].category)] = true;
    }
    populateSelectOptions(dom.liveCategory, Object.keys(liveCatSet).sort(), "All categories");
  }

  function parseHash() {
    var raw = window.location.hash || "";
    if (raw.charAt(0) === "#") raw = raw.slice(1);
    var parsed = {
      p: null,
      category: "",
      chain: "",
      q: "",
      verdict: "",
      watchlist: false
    };
    if (!raw) return parsed;
    var parts = raw.split("&");
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (!part) continue;
      var eq = part.indexOf("=");
      var key = safeDecode(eq === -1 ? part : part.slice(0, eq));
      var val = eq === -1 ? "" : safeDecode(part.slice(eq + 1));
      if (key === "p" && val) parsed.p = val;
      else if (key === "category") parsed.category = val;
      else if (key === "chain") parsed.chain = val;
      else if (key === "q") parsed.q = val;
      else if (key === "verdict" && (val === "WORTH IT" || val === "MARGINAL" || val === "SKIP")) parsed.verdict = val;
      else if (key === "watchlist" && val === "1") parsed.watchlist = true;
    }
    return parsed;
  }

  function syncHash() {
    var parts = [];
    if (state.selectedSlug) parts.push("p=" + encodeURIComponent(state.selectedSlug));
    if (state.q) parts.push("q=" + encodeURIComponent(state.q));
    if (state.category) parts.push("category=" + encodeURIComponent(state.category));
    if (state.chain) parts.push("chain=" + encodeURIComponent(state.chain));
    if (state.verdict) parts.push("verdict=" + encodeURIComponent(state.verdict));
    if (state.watchlist) parts.push("watchlist=1");

    var nextHash = parts.length ? "#" + parts.join("&") : "";
    var targetUrl = window.location.pathname + window.location.search + nextHash;
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, "", targetUrl);
    }
  }

  function applyHashState() {
    var h = parseHash();
    state.q = h.q;
    state.category = h.category;
    state.chain = h.chain;
    state.verdict = h.verdict;
    state.watchlist = h.watchlist;

    ensureSelectOption(dom.filterCategory, state.category);
    ensureSelectOption(dom.filterChain, state.chain);

    dom.filterQ.value = state.q;
    dom.filterCategory.value = state.category;
    dom.filterChain.value = state.chain;
    dom.filterVerdict.value = state.verdict;
    dom.filterWatchlist.checked = state.watchlist;

    renderBoard();

    if (h.p) {
      if (dom.detailBackdrop.hidden || state.selectedSlug !== h.p) {
        openDetail(h.p, true);
      }
    } else if (!dom.detailBackdrop.hidden) {
      closeDetail(true);
    } else {
      state.selectedSlug = null;
    }
  }

  function setView(viewName) {
    state.view = viewName;
    for (var i = 0; i < dom.tabs.length; i++) {
      var btn = dom.tabs[i];
      var active = btn.getAttribute("data-view") === viewName;
      btn.setAttribute("aria-selected", active ? "true" : "false");
      btn.setAttribute("tabindex", active ? "0" : "-1");
    }
    var keys = Object.keys(dom.views);
    for (var j = 0; j < keys.length; j++) {
      dom.views[keys[j]].hidden = keys[j] !== viewName;
    }
  }

  function matchesQuery(item, qLower) {
    if (!qLower) return true;
    if (item.name.toLowerCase().indexOf(qLower) !== -1) return true;
    if (item.slug.toLowerCase().indexOf(qLower) !== -1) return true;
    if (displayCategory(item.category).toLowerCase().indexOf(qLower) !== -1) return true;
    for (var i = 0; i < item.chains.length; i++) {
      if (item.chains[i].toLowerCase().indexOf(qLower) !== -1) return true;
    }
    return false;
  }

  function compareNullableNumber(aVal, bVal, dir) {
    var aNull = aVal === null || aVal === undefined || !isFinite(aVal);
    var bNull = bVal === null || bVal === undefined || !isFinite(bVal);
    if (aNull && bNull) return 0;
    if (aNull) return 1;
    if (bNull) return -1;
    if (aVal === bVal) return 0;
    return dir === "asc" ? aVal - bVal : bVal - aVal;
  }

  function sortBoardRows(rows) {
    var key = state.sortKey;
    var dir = state.sortDir;
    return rows.slice().sort(function (a, b) {
      var cmp = 0;
      if (key === "name") {
        var an = a.name.toLowerCase();
        var bn = b.name.toLowerCase();
        cmp = an < bn ? -1 : an > bn ? 1 : 0;
        if (dir === "desc") cmp = -cmp;
      } else {
        cmp = compareNullableNumber(a[key], b[key], dir);
      }
      if (cmp !== 0) return cmp;
      return a.rank - b.rank;
    });
  }

  function updateSortIndicators() {
    for (var i = 0; i < dom.sortBtns.length; i++) {
      var btn = dom.sortBtns[i];
      var th = btn.parentElement;
      var col = btn.getAttribute("data-sort");
      var ind = btn.querySelector(".sort-ind");
      if (col === state.sortKey) {
        if (th) th.setAttribute("aria-sort", state.sortDir === "asc" ? "ascending" : "descending");
        if (ind) ind.textContent = state.sortDir === "asc" ? "▲" : "▼";
      } else {
        if (th) th.removeAttribute("aria-sort");
        if (ind) ind.textContent = "";
      }
    }
  }

  function buildChainChips(chains, maxShow) {
    var nodes = [];
    var limit = Math.min(chains.length, maxShow);
    for (var i = 0; i < limit; i++) {
      nodes.push(el("span", { className: "chain-chip", textContent: chains[i] }));
    }
    if (chains.length > maxShow) {
      nodes.push(el("span", { className: "chain-chip", textContent: "+" + (chains.length - maxShow) }));
    }
    return nodes;
  }

  function renderBoard() {
    var qLower = state.q.trim().toLowerCase();
    var filtered = [];
    for (var i = 0; i < D.rows.length; i++) {
      var r = D.rows[i];
      if (!matchesQuery(r, qLower)) continue;
      if (state.category && displayCategory(r.category) !== state.category) continue;
      if (state.chain && r.chains.indexOf(state.chain) === -1) continue;
      if (state.verdict && r.farm_verdict !== state.verdict) continue;
      if (state.watchlist && !r.watchlist) continue;
      filtered.push(r);
    }

    var sorted = sortBoardRows(filtered);
    updateSortIndicators();
    dom.boardCount.textContent = "Showing " + sorted.length + " of " + D.rows.length + " protocols";

    clearNode(dom.boardTbody);
    dom.boardEmpty.hidden = sorted.length > 0;

    var frag = document.createDocumentFragment();
    for (var j = 0; j < sorted.length; j++) {
      var row = sorted[j];
      var catText = displayCategory(row.category);
      var metaChildren = [el("span", { textContent: catText })].concat(buildChainChips(row.chains, 2));
      var topChildren = [el("span", { className: "proto-name", textContent: row.name })];
      if (row.watchlist) {
        topChildren.push(el("span", { className: "badge badge-watch", textContent: "Watchlist" }));
      }

      var tr = el("tr", { tabindex: "0", "data-slug": row.slug, "aria-label": "Inspect " + row.name }, [
        el("td", { className: "td-num", textContent: "#" + row.rank }),
        el("td", null, [
          el("div", { className: "proto-cell" }, [
            el("div", { className: "proto-top" }, topChildren),
            el("div", { className: "proto-meta" }, metaChildren)
          ])
        ]),
        el("td", { className: "td-num", title: formatExactUsd(row.tvl_usd), textContent: formatUsd(row.tvl_usd) }),
        el("td", { className: changeCellClass(row.change_7d), textContent: formatPct(row.change_7d) }),
        el("td", { className: "td-num", textContent: formatAge(row.age_days) }),
        el("td", { className: "td-num", title: formatExactUsd(row.implied_value_usd) + " (model estimate)", textContent: formatUsd(row.implied_value_usd) }),
        el("td", { className: "td-num", textContent: formatRatioPct(row.launch_odds) }),
        el("td", null, [
          el("span", { className: "verdict-badge " + verdictClass(row.farm_verdict), textContent: row.farm_verdict })
        ])
      ]);
      frag.appendChild(tr);
    }
    dom.boardTbody.appendChild(frag);
  }

  function resetBoardFilters() {
    state.q = "";
    state.category = "";
    state.chain = "";
    state.verdict = "";
    state.watchlist = false;
    dom.filterQ.value = "";
    dom.filterCategory.value = "";
    dom.filterChain.value = "";
    dom.filterVerdict.value = "";
    dom.filterWatchlist.checked = false;
    renderBoard();
    syncHash();
  }

  function openDetail(slug, fromHash) {
    lastOpener = document.activeElement;
    state.selectedSlug = slug;
    var row = rowBySlug[slug];
    clearNode(dom.detailBody);

    if (!row) {
      dom.detailTitle.textContent = "Protocol not found";
      dom.detailSubtitle.textContent = "Slug: " + slug;
      dom.detailBody.appendChild(
        el("p", { textContent: "No pre-token board entry matches slug \"" + slug + "\" in this snapshot." })
      );
    } else {
      dom.detailTitle.textContent = "#" + row.rank + " " + row.name;
      dom.detailSubtitle.textContent =
        "Slug: " + row.slug + " | Category: " + displayCategory(row.category) +
        " | Status: " + row.token_status + " (DefiLlama records no token)";

      var overviewDl = buildKvList([
        ["Rank", "#" + row.rank],
        ["TVL", formatUsd(row.tvl_usd) + " (" + formatExactUsd(row.tvl_usd) + ")"],
        ["7d TVL change", formatPct(row.change_7d)],
        ["Listed at (UTC)", row.listed_at || "unknown"],
        ["Age", formatAge(row.age_days)],
        ["Watchlist", row.watchlist ? "Yes (Watchlist)" : "No (Early / Unwatched)"],
        ["Implied value (model estimate)", formatUsd(row.implied_value_usd) + " (" + formatExactUsd(row.implied_value_usd) + ")"],
        ["Launch odds (same-cohort recorded-token share)", formatRatioPct(row.launch_odds)]
      ]);

      var chainContainer = el("div", { className: "chain-list" });
      if (row.chains.length === 0) {
        chainContainer.appendChild(el("span", { className: "muted", textContent: "No chains listed" }));
      } else {
        for (var c = 0; c < row.chains.length; c++) {
          chainContainer.appendChild(el("span", { className: "chain-chip", textContent: row.chains[c] }));
        }
      }

      var m = row.model;
      var modelDl = buildKvList([
        ["Log-log fit value", formatExactUsd(m.fit_value_usd)],
        ["Category multiple", formatMult(m.category_multiple)],
        ["Category value", formatExactUsd(m.category_value_usd)],
        ["Blended base value", formatExactUsd(m.base_value_usd)],
        ["7d growth used (clamped)", formatPct(m.growth_pct_used)],
        ["Growth multiplier", formatMult(m.growth_multiplier)],
        ["Maturity multiplier", formatMult(m.maturity_multiplier)],
        ["Breadth multiplier", formatMult(m.breadth_multiplier)],
        ["Raw adjusted value", formatExactUsd(m.raw_value_usd)],
        ["Final clamped multiple", formatMult(m.final_multiple)]
      ]);

      var lc = row.launch_cohort;
      var cohortDl = buildKvList([
        ["Age band", lc.age_band],
        ["Same-cohort recorded-token share", formatRatioPct(row.launch_odds)],
        ["Category recorded / total", lc.category_launched + " / " + lc.category_n + " (" + formatRatioPct(lc.category_rate) + ")"],
        ["Age band recorded / total", lc.age_launched + " / " + lc.age_n + " (" + formatRatioPct(lc.age_rate) + ")"],
        ["Category x age cell recorded / total", lc.cell_launched + " / " + lc.cell_n]
      ]);

      var farmDl = buildKvList([
        ["Farm verdict", row.farm_verdict],
        ["Required capital", formatCostUsd(row.farm_capital_usd)],
        ["Cash / gas allowance", formatCostUsd(row.farm_cash_cost_usd)],
        ["Time cost", formatCostUsd(row.farm_time_cost_usd)],
        ["Capital charge (2%)", formatCostUsd(row.farm_capital_charge_usd)],
        ["Total cost", formatCostUsd(row.farm_total_cost_usd)],
        ["Active time / Hold period", row.farm_active_minutes + " min / " + row.farm_hold_days + " days"],
        ["Scenario value (0.10% share assumption)", formatCostUsd(row.farm_scenario_value_usd)],
        ["Scenario efficiency (value / cost)", formatNum(row.farm_efficiency, 2) + "x"]
      ]);

      var stepsList = el("ol", { className: "steps-list" });
      for (var si = 0; si < row.farm_steps.length; si++) {
        stepsList.appendChild(el("li", { textContent: row.farm_steps[si] }));
      }

      dom.detailBody.appendChild(
        el("section", { className: "detail-section" }, [
          el("h3", { textContent: "Protocol Summary & Chains" }),
          el("div", { className: "detail-box" }, [overviewDl, chainContainer])
        ])
      );

      dom.detailBody.appendChild(
        el("section", { className: "detail-section detail-grid" }, [
          el("div", { className: "detail-box" }, [
            el("h3", { textContent: "Valuation Model Breakdown (Estimate)" }),
            modelDl
          ]),
          el("div", { className: "detail-box" }, [
            el("h3", { textContent: "Cohort Launch Odds Breakdown" }),
            cohortDl
          ])
        ])
      );

      dom.detailBody.appendChild(
        el("section", { className: "detail-section" }, [
          el("h3", { textContent: "Farm Economics & 7-Step Plan" }),
          el("div", { className: "detail-box" }, [
            el("p", { className: "verdict-row" }, [
              el("span", { className: "verdict-badge " + verdictClass(row.farm_verdict), textContent: row.farm_verdict })
            ]),
            farmDl,
            stepsList
          ])
        ])
      );

      dom.detailBody.appendChild(
        el("div", {
          className: "disclaimer-box",
          textContent:
            "Notice: Based on DefiLlama snapshot records (pre-token-record means DefiLlama records no token in this snapshot). This does not prove the absence of a token, nor does it predict or guarantee any future launch or reward. Implied value is a statistical model estimate, and Scenario value (0.10% share assumption) is an illustrative sizing assumption rather than expected or guaranteed return."
        })
      );
    }

    dom.detailBackdrop.hidden = false;
    dom.detailDialog.focus();
    if (!fromHash) syncHash();
  }

  function closeDetail(fromHash) {
    if (dom.detailBackdrop.hidden) return;
    dom.detailBackdrop.hidden = true;
    state.selectedSlug = null;
    if (!fromHash) syncHash();
    if (lastOpener && typeof lastOpener.focus === "function") {
      lastOpener.focus();
    }
    lastOpener = null;
  }

  function renderLive() {
    var qLower = state.liveQ.trim().toLowerCase();
    var filtered = [];
    for (var i = 0; i < D.live.length; i++) {
      var r = D.live[i];
      if (!matchesQuery(r, qLower)) continue;
      if (state.liveCategory && displayCategory(r.category) !== state.liveCategory) continue;
      filtered.push(r);
    }

    dom.liveCount.textContent = "Showing " + filtered.length + " of " + D.live.length + " recorded tokens";
    clearNode(dom.liveTbody);
    dom.liveEmpty.hidden = filtered.length > 0;

    var frag = document.createDocumentFragment();
    for (var j = 0; j < filtered.length; j++) {
      var row = filtered[j];
      var mcapText = row.mcap_usd === null ? "n/a" : formatUsd(row.mcap_usd);
      var mcapTitle = row.mcap_usd === null ? "Market cap not reported" : formatExactUsd(row.mcap_usd);

      frag.appendChild(
        el("tr", null, [
          el("td", null, [
            el("div", { className: "proto-name", textContent: row.name }),
            el("div", { className: "proto-meta mono", textContent: row.slug })
          ]),
          el("td", { textContent: displayCategory(row.category) }),
          el("td", null, buildChainChips(row.chains, 3)),
          el("td", { className: "td-num", title: formatExactUsd(row.tvl_usd), textContent: formatUsd(row.tvl_usd) }),
          el("td", { className: "td-num", title: mcapTitle, textContent: mcapText }),
          el("td", { className: changeCellClass(row.change_7d), textContent: formatPct(row.change_7d) }),
          el("td", { className: "td-num", textContent: formatAge(row.age_days) }),
          el("td", { className: "td-num", textContent: row.listed_at || "unknown" })
        ])
      );
    }
    dom.liveTbody.appendChild(frag);
  }

  function renderModelView() {
    var m = D.model;
    var f = D.fitted;
    var d = D.diagnostics;
    var vcv = d.valuation_cv;
    var lcv = d.launch_odds_cv;

    clearNode(dom.modelContent);

    var eqCard = el("div", { className: "card" }, [
      el("h2", { textContent: "Valuation Model (" + D.model_version + ")" }),
      el("p", { textContent: "Log-log OLS fitted on recorded-token calibration protocols with MAD outlier filtering, blended geometrically with empirical-Bayes shrunk category multiples, adjusted for 7d growth, protocol maturity, and multi-chain breadth." }),
      el("div", {
        className: "eq-box",
        textContent:
          "1) Log-log OLS fit (after robust MAD filter |e - median| <= " + m.robust_keep_z + " * " + m.robust_sigma_factor + " * MAD, min_n=" + m.robust_min_fit_n + "):\n" +
          "   ln(mcap_fit) = " + formatNum(f.intercept_a, 6) + " + " + formatNum(f.slope_b, 6) + " * ln(tvl)\n" +
          "   fit_multiple = clamp(mcap_fit / tvl, " + formatNum(f.ratio_q05, 4) + ", " + formatNum(f.ratio_q95, 4) + "); fit_value = tvl * fit_multiple\n\n" +
          "2) Category multiple shrinkage (prior=" + m.category_shrink_prior + ", global_median=" + formatNum(f.global_ratio_median, 4) + "):\n" +
          "   cat_multiple = exp((n_c * ln(cat_median) + " + m.category_shrink_prior + " * ln(" + formatNum(f.global_ratio_median, 4) + ")) / (n_c + " + m.category_shrink_prior + "))\n" +
          "   category_value = tvl * cat_multiple\n\n" +
          "3) Geometric blend (" + m.fit_weight + " / " + m.category_weight + "):\n" +
          "   base_value = exp(" + m.fit_weight + " * ln(fit_value) + " + m.category_weight + " * ln(category_value))\n\n" +
          "4) Multipliers & final clamp:\n" +
          "   growth_mult = 1 + " + m.growth_rate + " * (clamp(change_7d, " + m.growth_clamp_min + ", " + m.growth_clamp_max + ") / 100)\n" +
          "   maturity_mult = " + m.maturity_base + " + " + m.maturity_span + " * (min(age_days ?? " + m.maturity_default_age_days + ", " + m.maturity_cap_days + ") / " + m.maturity_cap_days + ")\n" +
          "   breadth_mult = 1 + " + m.breadth_rate + " * ln(1 + min(chains.length, " + m.breadth_chain_cap + "))\n" +
          "   final_multiple = clamp((base_value * growth_mult * maturity_mult * breadth_mult) / tvl, " + formatNum(f.ratio_q05, 4) + ", " + formatNum(f.ratio_q95, 4) + ")\n" +
          "   implied_value_usd = clamp(round(tvl * final_multiple), " + m.value_min + ", " + m.value_max + ")"
      })
    ]);

    var calibDl = buildKvList([
      ["Calibration set (positive mcap & TVL)", String(d.calibration_n)],
      ["Retained after robust outlier filter (fit_n)", String(d.fit_n)],
      ["Excluded (non-positive mcap)", String(d.excluded_nonpositive_mcap_n)],
      ["OLS intercept (a)", formatNum(f.intercept_a, 6)],
      ["OLS slope (b)", formatNum(f.slope_b, 6)],
      ["Residual median / MAD sigma", formatNum(f.residual_median, 4) + " / " + formatNum(f.residual_sigma, 4)],
      ["Global mcap/TVL median", formatNum(f.global_ratio_median, 4) + "x"],
      ["Ratio guardrails [q05, q95]", formatNum(f.ratio_q05, 4) + "x - " + formatNum(f.ratio_q95, 4) + "x"]
    ]);

    var valCvDl = buildKvList([
      ["Out-of-sample folds (5-fold CV n)", String(vcv.n)],
      ["Median |log error|", formatNum(vcv.median_abs_log_error, 4)],
      ["Median |% error|", formatRatioPct(vcv.median_abs_pct_error)],
      ["Spearman rank correlation", formatNum(vcv.spearman, 4)],
      ["Within factor of 3 rate", formatRatioPct(vcv.within_factor_3_rate)]
    ]);

    var launchCvDl = buildKvList([
      ["Backtest observations (n)", String(lcv.n)],
      ["Cohort model Brier score", formatNum(lcv.brier, 6)],
      ["Global-rate baseline Brier score", formatNum(lcv.baseline_brier, 6)]
    ]);

    var diagGrid = el("div", { className: "model-grid" }, [
      el("div", { className: "card" }, [
        el("h3", { textContent: "Calibration Sample & Fitted Parameters" }),
        calibDl
      ]),
      el("div", { className: "card" }, [
        el("h3", { textContent: "Valuation 5-Fold Cross-Validation" }),
        valCvDl
      ]),
      el("div", { className: "card" }, [
        el("h3", { textContent: "Launch Odds: Recorded-Token Prevalence Backtest" }),
        el("p", { textContent: "Launch odds measure the empirical-Bayes smoothed same-cohort recorded-token share across category and age band. Evaluated via a 5-fold recorded-token prevalence backtest (cross-sectional prevalence, not future launch timing prediction)." }),
        launchCvDl
      ])
    ]);

    var farmLimitCard = el("div", { className: "card" }, [
      el("h3", { textContent: "Farm Scenario Assumptions & Input Limitations" }),
      el("p", { textContent: "Scenario value (0.10% share assumption) is computed as implied_value_usd * launch_odds * 0.001. It is an illustrative sizing benchmark, not an expected payout or return guarantee." }),
      el("p", { textContent: "Farm cost figures (setup, primary/secondary, weekly, and unwind gas allowances plus $10/hr active time cost and 2% capital charge) are standardized design allowances rather than live chain gas quotes." }),
      el("p", { textContent: "Input limitation: the snapshot schema does not include parentProtocol, so wrapped, staked, or multi-version variants cannot be proved distinct from a parent token from input fields alone. Pre-token-record status indicates DefiLlama records no token in this snapshot and does not prove the absence of a token." })
    ]);

    var catKeys = Object.keys(f.category_multiples).sort(function (a, b) {
      return displayCategory(a).localeCompare(displayCategory(b));
    });
    var catGrid = el("div", { className: "cat-mult-grid" });
    for (var ki = 0; ki < catKeys.length; ki++) {
      var rawKey = catKeys[ki];
      catGrid.appendChild(
        el("div", { className: "cat-mult-item" }, [
          el("span", { textContent: displayCategory(rawKey) }),
          el("span", { className: "num mono", textContent: formatMult(f.category_multiples[rawKey]) })
        ])
      );
    }

    var catCard = el("div", { className: "card" }, [
      el("h3", { textContent: "Shrunk Category Multiples (mcap / TVL)" }),
      catGrid
    ]);

    dom.modelContent.appendChild(eqCard);
    dom.modelContent.appendChild(diagGrid);
    dom.modelContent.appendChild(farmLimitCard);
    dom.modelContent.appendChild(catCard);
  }

  function bindEvents() {
    for (var i = 0; i < dom.tabs.length; i++) {
      dom.tabs[i].addEventListener("click", function () {
        setView(this.getAttribute("data-view"));
      });
      dom.tabs[i].addEventListener("keydown", function (ev) {
        if (ev.key !== "ArrowRight" && ev.key !== "ArrowLeft") return;
        ev.preventDefault();
        var idx = Array.prototype.indexOf.call(dom.tabs, this);
        var next = (idx + (ev.key === "ArrowRight" ? 1 : -1) + dom.tabs.length) % dom.tabs.length;
        setView(dom.tabs[next].getAttribute("data-view"));
        dom.tabs[next].focus();
      });
    }

    dom.filterQ.addEventListener("input", function () {
      state.q = dom.filterQ.value;
      renderBoard();
      syncHash();
    });
    dom.filterCategory.addEventListener("change", function () {
      state.category = dom.filterCategory.value;
      renderBoard();
      syncHash();
    });
    dom.filterChain.addEventListener("change", function () {
      state.chain = dom.filterChain.value;
      renderBoard();
      syncHash();
    });
    dom.filterVerdict.addEventListener("change", function () {
      state.verdict = dom.filterVerdict.value;
      renderBoard();
      syncHash();
    });
    dom.filterWatchlist.addEventListener("change", function () {
      state.watchlist = dom.filterWatchlist.checked;
      renderBoard();
      syncHash();
    });

    dom.btnClearFilters.addEventListener("click", resetBoardFilters);
    dom.btnEmptyReset.addEventListener("click", resetBoardFilters);

    for (var s = 0; s < dom.sortBtns.length; s++) {
      dom.sortBtns[s].addEventListener("click", function () {
        var col = this.getAttribute("data-sort");
        if (state.sortKey === col) {
          state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        } else {
          state.sortKey = col;
          state.sortDir = col === "rank" || col === "name" ? "asc" : "desc";
        }
        renderBoard();
      });
    }

    dom.boardTbody.addEventListener("click", function (ev) {
      var tr = ev.target.closest("tr[data-slug]");
      if (tr) openDetail(tr.getAttribute("data-slug"), false);
    });
    dom.boardTbody.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" || ev.key === " ") {
        var tr = ev.target.closest("tr[data-slug]");
        if (tr) {
          ev.preventDefault();
          openDetail(tr.getAttribute("data-slug"), false);
        }
      }
    });

    dom.liveQ.addEventListener("input", function () {
      state.liveQ = dom.liveQ.value;
      renderLive();
    });
    dom.liveCategory.addEventListener("change", function () {
      state.liveCategory = dom.liveCategory.value;
      renderLive();
    });
    dom.btnLiveClear.addEventListener("click", function () {
      state.liveQ = "";
      state.liveCategory = "";
      dom.liveQ.value = "";
      dom.liveCategory.value = "";
      renderLive();
    });

    dom.detailClose.addEventListener("click", function () { closeDetail(false); });
    dom.detailBackdrop.addEventListener("click", function (ev) {
      if (ev.target === dom.detailBackdrop) closeDetail(false);
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && !dom.detailBackdrop.hidden) {
        closeDetail(false);
      }
    });

    window.addEventListener("hashchange", applyHashState);
  }

  renderHeaderAndSummary();
  buildFilterOptions();
  bindEvents();
  renderLive();
  renderModelView();
  applyHashState();
})();
