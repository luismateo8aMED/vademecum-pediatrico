(function () {
  "use strict";

  const runtimeErrors = { consoleErrors: [], pageErrors: [] };
  const origConsoleError = console.error;
  console.error = function () {
    try { runtimeErrors.consoleErrors.push(Array.from(arguments).join(" ")); } catch (_e) {}
    return origConsoleError.apply(console, arguments);
  };
  window.addEventListener("error", function (ev) {
    runtimeErrors.pageErrors.push(ev.message || String(ev.error || "Unknown error"));
  });

  const DATA = window.PEDIATRIA_DATA || { metadata: {}, drugs: [], pathologies: [] };
  const ALL_DRUGS = DATA.drugs || [];
  const PEDIATRIA_DRUGS = ALL_DRUGS.filter(function (d) { return Boolean(d.inPediatria && d.pediatria); });
  const NEONATOLOGIA_DRUGS = ALL_DRUGS.filter(function (d) { return Boolean(d.inNeonatologia && d.neonatologia); });
  const PATHOLOGIES = DATA.pathologies || [];

  const DRUG_BY_ID = {};
  ALL_DRUGS.forEach(function (d) { DRUG_BY_ID[d.id] = d; });
  const PAT_BY_ID = {};
  PATHOLOGIES.forEach(function (p) { PAT_BY_ID[p.id] = p; });

  const ITEM_HEIGHT = 72;
  const OVERSCAN = 10;

  const state = {
    mode: "pediatria",        // "pediatria" | "neonatologia" | "pathologies"
    pedTab: "dosis",          // "dosis" | "admin" | "safety" | "paths"
    neoTab: "dosis",          // "dosis" | "compat" | "safety" | "paths"
    patTab: "approach",       // "approach" | "treatment"
    selectedPedId: PEDIATRIA_DRUGS[0] ? PEDIATRIA_DRUGS[0].id : null,
    selectedNeoId: NEONATOLOGIA_DRUGS[0] ? NEONATOLOGIA_DRUGS[0].id : null,
    selectedPatId: PATHOLOGIES[0] ? PATHOLOGIES[0].id : null,
    query: "",
    imssOnly: false,
    pedSource: "all",
    quickGuard: null,
    neoFilter: "all",
    patScope: "all",
    filteredItems: [],
    historyStack: [],
    theme: "light"
  };

  const el = {
    tabPediatria: document.getElementById("tabPediatria"),
    tabNeonatologia: document.getElementById("tabNeonatologia"),
    tabPathologies: document.getElementById("tabPathologies"),
    tabPediatriaCount: document.getElementById("tabPediatriaCount"),
    tabNeonatologiaCount: document.getElementById("tabNeonatologiaCount"),
    tabPathologiesCount: document.getElementById("tabPathologiesCount"),
    themeBtn: document.getElementById("themeBtn"),
    themeIcon: document.getElementById("themeIcon"),
    printBtn: document.getElementById("printBtn"),

    searchInput: document.getElementById("searchInput"),
    clearSearchBtn: document.getElementById("clearSearchBtn"),
    toggleImssOnly: document.getElementById("toggleImssOnly"),

    pedFiltersWrap: document.getElementById("pedFiltersWrap"),
    pedSourceChips: document.getElementById("pedSourceChips"),
    quickGuardFilters: document.getElementById("quickGuardFilters"),
    neoFiltersWrap: document.getElementById("neoFiltersWrap"),
    neoFilterChips: document.getElementById("neoFilterChips"),
    patFiltersWrap: document.getElementById("patFiltersWrap"),
    patScopeChips: document.getElementById("patScopeChips"),

    resultCount: document.getElementById("resultCount"),
    resetFiltersBtn: document.getElementById("resetFiltersBtn"),

    listViewport: document.getElementById("listViewport"),
    listSpacer: document.getElementById("listSpacer"),
    listItems: document.getElementById("listItems"),
    emptyListState: document.getElementById("emptyListState"),

    backBtn: document.getElementById("backBtn"),
    detailBreadcrumb: document.getElementById("detailBreadcrumb"),
    detailContent: document.getElementById("detailContent")
  };

  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function norm(s) {
    return String(s || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9./+\-\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function applyTheme(t) {
    state.theme = t === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    if (el.themeIcon) el.themeIcon.textContent = state.theme === "dark" ? "☀" : "☾";
    try { localStorage.setItem("pediatria_vademecum_theme", state.theme); } catch (_e) {}
  }

  function getSelectedId() {
    if (state.mode === "pediatria") return state.selectedPedId;
    if (state.mode === "neonatologia") return state.selectedNeoId;
    return state.selectedPatId;
  }

  function setSelectedId(id) {
    if (state.mode === "pediatria") state.selectedPedId = id;
    else if (state.mode === "neonatologia") state.selectedNeoId = id;
    else state.selectedPatId = id;
  }

  function sourceBadgeHtml(src) {
    const map = {
      "AEP": "badge-aep",
      "HL 24": "badge-hl",
      "NeoFax 2026": "badge-nf",
      "BNFc": "badge-bnf",
      "Taketomo": "badge-tk"
    };
    const label = src === "NeoFax 2026" ? "NeoFax" : src;
    return '<span class="badge ' + (map[src] || "badge-neutral") + '">' + esc(label) + "</span>";
  }

  // Precomputar índices de búsqueda
  ALL_DRUGS.forEach(function (d) {
    d._nameN = norm(d.name);
    d._nameEnN = norm(d.nameEn);
    d._synN = norm((d.synonyms || []).join(" "));
    d._classN = norm((d.drugClass || "") + " " + (d.categories || []).join(" "));
    d._imssN = norm((d.imssPresentations || []).join(" "));
  });

  PATHOLOGIES.forEach(function (p) {
    const drugsTxt = [];
    ["firstLine", "secondLine", "refractoryAndAdjuncts"].forEach(function (s) {
      (p[s] || []).forEach(function (st) {
        drugsTxt.push(st.drugName || "", st.role || "", st.note || "");
      });
    });
    p._nameN = norm(p.name);
    p._aliasN = norm([p.nameEn || ""].concat(p.aliases || []).join(" "));
    p._workupN = norm((p.classicSigns || []).concat(p.diagnosticWorkup || []).concat(p.initialApproach || []).join(" "));
    p._bodyN = norm([p.specialty || "", p.summary || "", (p.redFlags || []).join(" "), (p.supportiveMeasures || []).join(" "), drugsTxt.join(" ")].join(" ") + " " + p._workupN);
    p._hasImss = Boolean((p.linkedDrugIds || []).some(function (id) { return DRUG_BY_ID[id] && DRUG_BY_ID[id].imssAvailable; }));
  });

  function scoreDrug(d, qN, tokens) {
    if (!qN) return 1;
    let sc = 0;
    if (d._nameN === qN || d._nameEnN === qN) sc += 250;
    else if (d._nameN.startsWith(qN) || d._nameEnN.startsWith(qN)) sc += 170;
    else if (d._nameN.includes(qN) || d._nameEnN.includes(qN)) sc += 120;
    if (d._synN.includes(qN)) sc += 95;
    if (d._imssN.includes(qN)) sc += 65;
    if (d._classN.includes(qN)) sc += 50;
    if (sc === 0 && tokens.length > 1) {
      const bag = d._nameN + " " + d._nameEnN + " " + d._synN + " " + d._classN + " " + d._imssN;
      if (tokens.every(function (t) { return bag.includes(t); })) sc += 55;
    }
    // Slight preference to Tier 1 drugs with richer data when tied
    if (sc > 0 && d.pediatria && d.pediatria.hasTier1) sc += 3;
    return sc;
  }

  function scorePat(p, qN, tokens) {
    if (!qN) return 1;
    let sc = 0;
    if (p._nameN === qN) sc += 240;
    else if (p._nameN.startsWith(qN)) sc += 170;
    else if (p._nameN.includes(qN)) sc += 120;
    if (p._aliasN.includes(qN)) sc += 95;
    if (p._bodyN.includes(qN)) {
      const iw = p._workupN.indexOf(qN);
      if (iw >= 0) {
        const pref = p._workupN.slice(Math.max(0, iw - 35), iw);
        sc += /\b(?:descartar|excluir|sin|ausencia de|negativo)\b/.test(pref) ? 35 : 80;
      } else {
        sc += 50;
      }
    }
    if (sc === 0 && tokens.length > 1) {
      const bag = p._nameN + " " + p._aliasN + " " + p._bodyN;
      if (tokens.every(function (t) { return bag.includes(t); })) sc += 45;
    }
    return sc;
  }

  function applyFilters(resetScroll) {
    const qN = norm(state.query);
    const tokens = qN ? qN.split(" ").filter(Boolean) : [];
    el.clearSearchBtn.classList.toggle("is-hidden", !state.query);

    let items = [];
    if (state.mode === "pediatria") {
      items = PEDIATRIA_DRUGS.filter(function (d) {
        if (state.imssOnly && !d.imssAvailable) return false;
        if (state.pedSource === "imss_only" && !d.pediatria.isImssOnly) return false;
        if (state.pedSource !== "all" && state.pedSource !== "imss_only" && !d.pediatria.sources.includes(state.pedSource)) return false;
        if (state.quickGuard && !(d.quickTags || []).includes(state.quickGuard)) return false;
        return true;
      });
    } else if (state.mode === "neonatologia") {
      items = NEONATOLOGIA_DRUGS.filter(function (d) {
        const nf = d.neonatologia;
        if (state.imssOnly && !d.imssAvailable) return false;
        if (state.neoFilter === "neofax" && !nf.sources.includes("NeoFax 2026")) return false;
        if (state.neoFilter === "aep" && !nf.sources.includes("AEP")) return false;
        if (state.neoFilter === "tables" && !nf.hasTables) return false;
        if (state.neoFilter === "blackbox" && !nf.hasBlackBoxWarning) return false;
        if (state.neoFilter === "ysite" && !(nf.ySiteIncompatible || []).length) return false;
        return true;
      });
    } else {
      items = PATHOLOGIES.filter(function (p) {
        if (state.imssOnly && !p._hasImss) return false;
        if (state.patScope !== "all" && p.clinicalScope !== state.patScope) return false;
        return true;
      });
    }

    if (qN) {
      const scored = [];
      items.forEach(function (it) {
        const sc = state.mode === "pathologies" ? scorePat(it, qN, tokens) : scoreDrug(it, qN, tokens);
        if (sc > 0) scored.push({ item: it, score: sc });
      });
      scored.sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        return a.item.name.localeCompare(b.item.name, "es");
      });
      items = scored.map(function (x) { return x.item; });
    } else {
      items.sort(function (a, b) { return a.name.localeCompare(b.name, "es"); });
    }

    state.filteredItems = items;
    el.resultCount.textContent = items.length + (state.mode === "pathologies" ? " patologías" : " fármacos");
    const dirty = Boolean(
      qN || state.imssOnly ||
      (state.mode === "pediatria" && (state.pedSource !== "all" || state.quickGuard)) ||
      (state.mode === "neonatologia" && state.neoFilter !== "all") ||
      (state.mode === "pathologies" && state.patScope !== "all")
    );
    el.resetFiltersBtn.classList.toggle("is-hidden", !dirty);

    if (!items.some(function (x) { return x.id === getSelectedId(); })) {
      setSelectedId(items[0] ? items[0].id : null);
    }
    if (resetScroll) el.listViewport.scrollTop = 0;
    el.emptyListState.classList.toggle("is-hidden", items.length > 0);
    renderVirtualList();
    renderDetail();
  }

  function renderVirtualList() {
    const items = state.filteredItems;
    el.listSpacer.style.height = items.length * ITEM_HEIGHT + "px";
    if (!items.length) { el.listItems.innerHTML = ""; return; }
    const scrollTop = el.listViewport.scrollTop || 0;
    const viewH = el.listViewport.clientHeight || 620;
    const startIdx = Math.max(0, Math.floor(scrollTop / ITEM_HEIGHT) - OVERSCAN);
    const endIdx = Math.min(items.length, Math.ceil((scrollTop + viewH) / ITEM_HEIGHT) + OVERSCAN);
    el.listItems.style.transform = "translateY(" + startIdx * ITEM_HEIGHT + "px)";

    const selId = getSelectedId();
    const isNeo = state.mode === "neonatologia";
    let html = "";
    for (let i = startIdx; i < endIdx; i++) {
      const it = items[i];
      const sel = it.id === selId;
      html += '<div class="list-row' + (sel ? " is-selected" : "") + (isNeo ? " is-neo-row" : "") + '" data-id="' + esc(it.id) + '" role="option" aria-selected="' + sel + '">';
      html += '<div class="list-row-title">' + esc(it.name) + "</div>";
      if (state.mode === "pediatria") {
        html += '<div class="list-row-sub">' + esc(it.drugClass || "") + "</div>";
        html += '<div class="list-row-badges">';
        it.pediatria.sources.slice(0, 3).forEach(function (s) { html += sourceBadgeHtml(s); });
        if (it.imssAvailable) html += '<span class="badge badge-imss">IMSS</span>';
        html += "</div>";
      } else if (state.mode === "neonatologia") {
        html += '<div class="list-row-sub">' + esc(it.drugClass || "") + "</div>";
        html += '<div class="list-row-badges">';
        it.neonatologia.sources.slice(0, 2).forEach(function (s) { html += sourceBadgeHtml(s); });
        if (it.neonatologia.hasTables) html += '<span class="badge badge-neutral">Tabla</span>';
        if (it.neonatologia.hasBlackBoxWarning) html += '<span class="badge badge-danger">BB</span>';
        if (it.imssAvailable) html += '<span class="badge badge-imss">IMSS</span>';
        html += "</div>";
      } else {
        const scLbl = it.clinicalScope === "neonatologia" ? "Neonatología" : "Pediatría";
        html += '<div class="list-row-sub">' + esc(it.specialty || "") + "</div>";
        html += '<div class="list-row-badges">';
        html += '<span class="badge ' + (it.clinicalScope === "neonatologia" ? "badge-nf" : "badge-hl") + '">' + scLbl + "</span>";
        if (it._hasImss) html += '<span class="badge badge-imss">IMSS</span>';
        html += '<span class="badge badge-neutral">' + (it.linkedDrugIds || []).length + " fárm.</span>";
        html += "</div>";
      }
      html += "</div>";
    }
    el.listItems.innerHTML = html;
  }

  function renderImssInlineBar(d) {
    if (!d.imssAvailable || !(d.imssPresentations || []).length) {
      return '<div class="imss-pres-bar"><span class="imss-none-pill">No disponible en IMSS</span></div>';
    }
    let html = '<div class="imss-pres-bar"><span class="imss-pres-label">IMSS:</span>';
    d.imssPresentations.forEach(function (p) {
      html += '<span class="imss-pres-pill">' + esc(p) + "</span>";
    });
    html += "</div>";
    return html;
  }

  function renderDosingGroups(groups, isNeo) {
    return (groups || []).map(function (g) {
      let h = '<div class="dose-group-card' + (isNeo ? " is-neo" : "") + '">';
      h += '<div class="dose-group-head"><span>' + esc(g.indication) + "</span></div>";
      h += '<table class="dose-table"><tbody>';
      (g.regimens || []).forEach(function (r) {
        h += "<tr>";
        h += '<td class="col-pop"><span class="pop-label">' + esc(r.ageGroup || "Pediatría") + "</span>";
        if (r.route) h += '<span class="route-pill">' + esc(r.route) + "</span>";
        h += "</td>";
        h += '<td class="col-dose"><span class="dose-value">' + esc(r.dose) + "</span></td>";
        h += '<td class="col-meta"><div class="meta-stack">';
        if (r.interval) h += '<span class="interval-txt">' + esc(r.interval) + "</span>";
        if (r.maxDose) h += '<span class="max-chip">Máx: ' + esc(r.maxDose) + "</span>";
        h += '<div class="src-badges">' + (r.sources || []).map(sourceBadgeHtml).join("") + "</div>";
        h += "</div></td>";
        h += "</tr>";
      });
      h += "</tbody></table></div>";
      return h;
    }).join("");
  }

  function renderGenericTable(tb) {
    let h = "";
    if (tb.title) h += '<p class="table-title">' + esc(tb.title) + "</p>";
    h += '<div class="table-wrap"><table class="neofax-table"><thead><tr>';
    (tb.headers || []).forEach(function (hd) { h += "<th>" + esc(hd || " ") + "</th>"; });
    h += "</tr></thead><tbody>";
    (tb.rows || []).forEach(function (rw) {
      h += "<tr>";
      rw.forEach(function (cell) { h += "<td>" + esc(cell || "—") + "</td>"; });
      h += "</tr>";
    });
    h += "</tbody></table></div>";
    if (tb.footnote) h += '<p class="table-footnote">' + esc(tb.footnote) + "</p>";
    return h;
  }

  function renderRelatedPatCards(d) {
    const pids = d.pathologyIds || [];
    if (!pids.length) return '<div class="card"><p class="card-text">Sin patologías vinculadas.</p></div>';
    let h = '<div class="card"><div class="card-title"><span>Abordajes clínicos relacionados</span><span class="badge badge-neutral">' + pids.length + "</span></div>";
    h += '<div class="links-grid">';
    pids.forEach(function (pid) {
      const p = PAT_BY_ID[pid];
      if (!p) return;
      h += '<button class="link-card" type="button" data-nav-mode="pathologies" data-nav-id="' + esc(p.id) + '">';
      h += '<span class="link-card-title">' + esc(p.name) + "</span>";
      h += '<span class="link-card-role">' + esc(p.specialty) + "</span>";
      h += '<span class="link-card-badges"><span class="badge ' + (p.clinicalScope === "neonatologia" ? "badge-nf" : "badge-hl") + '">' + (p.clinicalScope === "neonatologia" ? "Neonatología" : "Pediatría") + "</span></span>";
      h += "</button>";
    });
    h += "</div></div>";
    return h;
  }

  function renderPediatriaDetail(d) {
    const ped = d.pediatria;
    if (!ped) { el.detailContent.innerHTML = ""; return; }

    let html = '<div class="clinical-header">';
    html += '<div class="ch-top"><div>';
    html += '<h2 class="ch-title">' + esc(d.name) + "</h2>";
    html += '<p class="ch-class">' + esc([d.nameEn && d.nameEn.toLowerCase() !== d.name.toLowerCase() ? d.nameEn : "", d.drugClass].filter(Boolean).join(" · ")) + "</p>";
    html += '</div><div class="ch-actions">';
    if (d.inNeonatologia) {
      html += '<button class="cross-mode-btn" type="button" data-nav-mode="neonatologia" data-nav-id="' + esc(d.id) + '">Ver en Neonatología →</button>';
    }
    html += "</div></div>";
    html += renderImssInlineBar(d);
    html += "</div>";

    const pathCnt = (d.pathologyIds || []).length;
    html += '<div class="inner-tabs" role="tablist">';
    [
      ["dosis", "Dosis"],
      ["admin", "Preparación y vías"],
      ["safety", "Ajuste renal y seguridad"],
      ["paths", "Patologías (" + pathCnt + ")"]
    ].forEach(function (pair) {
      if (pair[0] === "paths" && !pathCnt) return;
      html += '<button class="inner-tab' + (state.pedTab === pair[0] ? " is-active" : "") + '" data-inner-tab="' + pair[0] + '" type="button">' + esc(pair[1]) + "</button>";
    });
    html += "</div>";

    if (state.pedTab === "dosis") {
      if (ped.isImssOnly) {
        html += '<div class="card"><div class="card-title">Presentación exclusiva en IMSS</div>';
        html += '<p class="card-text">Este fármaco cuenta con presentación registrada en IMSS, pero no tiene monografía posológica en AEP, Harriet Lane, BNFc ni Taketomo. No se muestran dosis estimadas.</p>';
        if (ped.renalAndSafety.cbmNotes) {
          html += '<p class="card-text" style="margin-top:8px">' + esc(ped.renalAndSafety.cbmNotes) + "</p>";
        }
        html += "</div>";
      } else {
        if (ped.dosingPearl) {
          html += '<div class="dosing-pearl">' + esc(ped.dosingPearl) + "</div>";
        }
        if (ped.hasTier1) {
          html += renderDosingGroups(ped.tier1Indications, false);
          (ped.aepTables || []).forEach(function (tb) {
            html += '<div class="card">' + renderGenericTable(tb) + "</div>";
          });
          const t2Count = (ped.tier2Indications || []).reduce(function (acc, g) { return acc + g.regimens.length; }, 0);
          if (t2Count > 0) {
            const t2Srcs = Array.from(new Set(ped.tier2Indications.flatMap(function (g) { return g.regimens.flatMap(function (r) { return r.sources; }); }))).join(" / ");
            html += '<details class="tier2-disclosure"><summary>';
            html += '<span>+ Esquemas complementarios · Nivel 2 (' + esc(t2Srcs) + " · " + t2Count + " adicionales no repetidos)</span>";
            html += '<span>Mostrar ▾</span></summary><div class="tier2-body">';
            html += renderDosingGroups(ped.tier2Indications, false);
            html += "</div></details>";
          }
        } else if ((ped.tier2Indications || []).length) {
          html += renderDosingGroups(ped.tier2Indications, false);
        } else {
          html += '<div class="card"><p class="card-text">Consultar las pestañas de preparación o seguridad para detalles de administración.</p></div>';
        }
      }
    } else if (state.pedTab === "admin") {
      const pa = ped.prepAndAdmin || {};
      if (!(pa.notes || []).length && !pa.hlNotes) {
        html += '<div class="card"><p class="card-text">Sin indicaciones especiales de preparación registradas.</p></div>';
      } else {
        if ((pa.notes || []).length) {
          html += '<div class="card"><div class="card-title">Preparación, dilución y administración</div>';
          pa.notes.forEach(function (n) {
            html += '<p class="card-text" style="margin-bottom:9px">' + esc(n) + "</p>";
          });
          html += "</div>";
        }
        if (pa.hlNotes) {
          html += '<div class="card"><div class="card-title">Observaciones prácticas</div><p class="card-text">' + esc(pa.hlNotes) + "</p></div>";
        }
      }
    } else if (state.pedTab === "safety") {
      const rs = ped.renalAndSafety || {};
      if (rs.hlIcons) {
        html += '<div class="card"><div class="card-title">Indicadores de seguridad</div><div class="hl-icons-grid">';
        [
          ["Embarazo", rs.hlIcons.pregnancy],
          ["Lactancia", rs.hlIcons.lactation],
          ["Ajuste renal", rs.hlIcons.renal_adjustment],
          ["Ajuste hepático", rs.hlIcons.hepatic_adjustment],
          ["Farmacogenómica", rs.hlIcons.pharmacogenomics]
        ].forEach(function (p) {
          html += '<div class="hl-icon-cell"><span class="hl-icon-lbl">' + esc(p[0]) + '</span><span class="hl-icon-val">' + esc(p[1] || "—") + "</span></div>";
        });
        html += "</div></div>";
      }
      if (rs.renalAdjustment) {
        html += '<div class="card card-renal"><div class="card-title">Ajuste renal / hepático</div><p class="card-text">' + esc(rs.renalAdjustment) + "</p></div>";
      }
      if (rs.contraindications) {
        html += '<div class="card card-danger"><div class="card-title">Contraindicaciones</div><p class="card-text">' + esc(rs.contraindications) + "</p></div>";
      }
      if ((rs.alerts || []).length) {
        html += '<div class="card"><div class="card-title">Alertas clínicas</div>';
        rs.alerts.forEach(function (al) {
          const cls = al.severity === "critical" ? "alert-critical" : (al.severity === "warning" ? "alert-warning" : "");
          html += '<div class="alert-item ' + cls + '"><div class="alert-head">' + esc(al.category) + "</div>" + esc(al.text) + "</div>";
        });
        html += "</div>";
      }
      if (rs.precautions) html += '<div class="card"><div class="card-title">Precauciones</div><p class="card-text">' + esc(rs.precautions) + "</p></div>";
      if (rs.sideEffects) html += '<div class="card"><div class="card-title">Efectos adversos</div><p class="card-text">' + esc(rs.sideEffects) + "</p></div>";
      if (rs.interactions) html += '<div class="card"><div class="card-title">Interacciones relevantes</div><p class="card-text">' + esc(rs.interactions) + "</p></div>";
      if (!rs.hlIcons && !rs.renalAdjustment && !rs.contraindications && !(rs.alerts || []).length && !rs.precautions && !rs.sideEffects && !rs.interactions) {
        html += '<div class="card"><p class="card-text">Sin alertas adicionales registradas.</p></div>';
      }
    } else if (state.pedTab === "paths") {
      html += renderRelatedPatCards(d);
    }

    el.detailContent.innerHTML = html;
    el.detailContent.scrollTop = 0;
  }

  function renderNeoBlocks(title, blocks) {
    if (!(blocks || []).length) return "";
    let h = '<div class="card" style="border-left:3px solid var(--nf-accent)"><div class="card-title">' + esc(title) + "</div>";
    blocks.forEach(function (bl) {
      h += '<div class="neo-block-group">';
      if (bl.heading) h += '<h4 class="neo-subheading">' + esc(bl.heading) + "</h4>";
      h += '<ul class="clean-list">' + (bl.items || []).map(function (it) { return "<li>" + esc(it) + "</li>"; }).join("") + "</ul></div>";
    });
    return h + "</div>";
  }

  function renderNeonatologiaDetail(d) {
    const nf = d.neonatologia;
    if (!nf) { el.detailContent.innerHTML = ""; return; }

    let html = '<div class="clinical-header is-neo">';
    html += '<div class="ch-top"><div>';
    html += '<h2 class="ch-title">' + esc(d.name) + "</h2>";
    html += '<p class="ch-class">' + esc(d.drugClass || "") + "</p>";
    html += '</div><div class="ch-actions">';
    if (nf.hasBlackBoxWarning) {
      html += '<button class="blackbox-pill" type="button" data-inner-tab="safety">⚠ Black Box</button>';
    }
    if (d.inPediatria) {
      html += '<button class="cross-mode-btn to-ped" type="button" data-nav-mode="pediatria" data-nav-id="' + esc(d.id) + '">Ver en Pediatría →</button>';
    }
    html += "</div></div>";
    html += renderImssInlineBar(d);
    html += "</div>";

    const pathCnt = (d.pathologyIds || []).length;
    html += '<div class="inner-tabs" role="tablist">';
    [
      ["dosis", "Dosis neonatal"],
      ["compat", "Preparación y sitio en Y"],
      ["safety", "Seguridad y monitorización"],
      ["paths", "Patologías (" + pathCnt + ")"]
    ].forEach(function (pair) {
      if (pair[0] === "paths" && !pathCnt) return;
      html += '<button class="inner-tab is-neo' + (state.neoTab === pair[0] ? " is-active" : "") + '" data-inner-tab="' + pair[0] + '" type="button">' + esc(pair[1]) + "</button>";
    });
    html += "</div>";

    if (state.neoTab === "dosis") {
      // Tablas NeoFax EG / EPM / EPN inmediatamente arriba sin scroll
      (nf.dosingIndications || []).forEach(function (g) {
        html += '<div class="dose-group-card is-neo">';
        html += '<div class="dose-group-head"><span>' + esc(g.indication) + '</span><span class="badge badge-nf">NeoFax</span></div>';
        html += '<div class="neo-body">';
        (g.tables || []).forEach(function (tb) { html += renderGenericTable(tb); });
        if ((g.lines || []).length) {
          html += '<ul class="neo-lines">' + g.lines.map(function (ln) { return "<li>" + esc(ln) + "</li>"; }).join("") + "</ul>";
        }
        html += "</div></div>";
      });

      if ((nf.aepNeonatalIndications || []).length) {
        html += renderDosingGroups(nf.aepNeonatalIndications, false);
      }

      const t2Cnt = (nf.tier2NeonatalIndications || []).reduce(function (a, g) { return a + g.regimens.length; }, 0);
      if (t2Cnt > 0) {
        if ((nf.dosingIndications || []).length || (nf.aepNeonatalIndications || []).length) {
          html += '<details class="tier2-disclosure"><summary><span>+ Esquemas neonatales complementarios · Nivel 2 (BNFc · ' + t2Cnt + ' adicionales)</span><span>Mostrar ▾</span></summary><div class="tier2-body">';
          html += renderDosingGroups(nf.tier2NeonatalIndications, false);
          html += "</div></details>";
        } else {
          html += renderDosingGroups(nf.tier2NeonatalIndications, false);
        }
      }

      if (!(nf.dosingIndications || []).length && !(nf.aepNeonatalIndications || []).length && !t2Cnt) {
        html += '<div class="card"><p class="card-text">' + esc(nf.crossRefNote || "Consultar pestañas de preparación o seguridad neonatal.") + "</p></div>";
      }
    } else if (state.neoTab === "compat") {
      const hasSol = Boolean(nf.solutionCompatibility || nf.solutionIncompatibility);
      const hasY = Boolean((nf.ySiteCompatible || []).length || (nf.ySiteIncompatible || []).length);
      if (hasSol || hasY) {
        html += '<div class="card" style="border-left:3px solid var(--nf-accent)"><div class="card-title">Compatibilidad de soluciones y sitio en Y</div>';
        if (nf.solutionCompatibility) html += '<div class="sol-box ok"><strong>Soluciones compatibles:</strong> ' + esc(nf.solutionCompatibility) + "</div>";
        if (nf.solutionIncompatibility) html += '<div class="sol-box bad"><strong>Soluciones incompatibles:</strong> ' + esc(nf.solutionIncompatibility) + "</div>";
        if (hasY) {
          html += '<div class="ysite-grid">';
          html += '<div class="ysite-box ysite-compat"><h4 class="ysite-head">Compatibles en Y (' + nf.ySiteCompatible.length + ")</h4>";
          html += nf.ySiteCompatible.length ? '<div class="ysite-chips">' + nf.ySiteCompatible.map(function (x) { return '<span class="ysite-chip">' + esc(x) + "</span>"; }).join("") + "</div>" : "<p>Sin datos.</p>";
          html += '</div><div class="ysite-box ysite-incompat"><h4 class="ysite-head">Incompatibles en Y (' + nf.ySiteIncompatible.length + ")</h4>";
          html += nf.ySiteIncompatible.length ? '<div class="ysite-chips">' + nf.ySiteIncompatible.map(function (x) { return '<span class="ysite-chip">' + esc(x) + "</span>"; }).join("") + "</div>" : "<p>Sin datos.</p>";
          html += "</div></div>";
        }
        html += "</div>";
      }
      html += renderNeoBlocks("Administración neonatal", nf.administrationBlocks);
      html += renderNeoBlocks("Preparación y estabilidad", nf.preparationBlocks);
      if (!hasSol && !hasY && !(nf.administrationBlocks || []).length && !(nf.preparationBlocks || []).length) {
        html += '<div class="card"><p class="card-text">Sin datos adicionales de compatibilidad registrados.</p></div>';
      }
    } else if (state.neoTab === "safety") {
      if (nf.blackBoxWarning) {
        html += '<div class="card card-danger"><div class="card-title">Advertencia de seguridad máxima (Black Box)</div><p class="card-text">' + esc(nf.blackBoxWarning) + "</p></div>";
      }
      html += renderNeoBlocks("Monitorización neonatal", nf.monitoringBlocks);
      html += renderNeoBlocks("Reacciones adversas", nf.adverseEffectsBlocks);
      html += renderNeoBlocks("Contraindicaciones y precauciones", nf.contraindicationsBlocks);
      html += renderNeoBlocks("Usos clínicos", nf.usesBlocks);
    } else if (state.neoTab === "paths") {
      html += renderRelatedPatCards(d);
    }

    el.detailContent.innerHTML = html;
    el.detailContent.scrollTop = 0;
  }

  function renderPathologyDetail(p) {
    const isNeo = p.clinicalScope === "neonatologia";
    let html = '<div class="clinical-header' + (isNeo ? " is-neo" : "") + '">';
    html += '<div class="ch-top"><div>';
    html += '<h2 class="ch-title">' + esc(p.name) + "</h2>";
    html += '<p class="ch-class">' + esc(p.specialty || "") + (p.summary ? " · " + esc(p.summary) : "") + "</p>";
    html += "</div></div></div>";

    html += '<div class="inner-tabs" role="tablist">';
    html += '<button class="inner-tab' + (state.patTab === "approach" ? " is-active" : "") + '" data-inner-tab="approach" type="button">Abordaje clínico</button>';
    html += '<button class="inner-tab' + (state.patTab === "treatment" ? " is-active" : "") + '" data-inner-tab="treatment" type="button">Tratamiento (' + (p.linkedDrugIds || []).length + " fármacos)</button>";
    html += "</div>";

    if (state.patTab === "approach") {
      html += '<div class="approach-grid">';
      html += '<div class="card" style="margin-bottom:0;border-left:3px solid var(--hl-accent)"><div class="card-title">Signos clásicos</div>';
      html += '<ul class="clean-list">' + (p.classicSigns || []).map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ul></div>";
      html += '<div class="card" style="margin-bottom:0;border-left:3px solid var(--tk-accent)"><div class="card-title">Estudios de laboratorio y gabinete</div>';
      html += '<ul class="clean-list">' + (p.diagnosticWorkup || []).map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ul></div>";
      html += "</div>";

      if ((p.redFlags || []).length) {
        html += '<div class="card card-danger"><div class="card-title">Banderas rojas</div>';
        html += '<ul class="clean-list">' + p.redFlags.map(function (r) { return "<li>" + esc(r) + "</li>"; }).join("") + "</ul></div>";
      }
      if ((p.initialApproach || []).length) {
        html += '<div class="card" style="border-left:3px solid var(--primary)"><div class="card-title">Abordaje inicial recomendado</div>';
        html += (p.initialApproach || []).map(function (st) { return '<div class="step-item">' + esc(st) + "</div>"; }).join("") + "</div>";
      }
    } else {
      function renderSteps(title, arr) {
        if (!(arr || []).length) return "";
        let s = '<h3 class="step-tier-title">' + esc(title) + '</h3><div class="links-grid">';
        arr.forEach(function (st) {
          const dObj = DRUG_BY_ID[st.drugId];
          const canNeo = dObj ? dObj.inNeonatologia : st.inNeonatologia;
          const canPed = dObj ? dObj.inPediatria : st.inPediatria;
          const targetMode = (isNeo && canNeo) || (!canPed && canNeo) ? "neonatologia" : "pediatria";
          s += '<button class="link-card' + (st.imssAvailable ? " is-imss" : "") + '" type="button" data-nav-mode="' + targetMode + '" data-nav-id="' + esc(st.drugId) + '">';
          s += '<span class="link-card-title">' + esc(st.drugName) + "</span>";
          if (st.role) s += '<span class="link-card-role">' + esc(st.role) + "</span>";
          if (st.note) s += '<span class="link-card-note">' + esc(st.note) + "</span>";
          if ((st.imssPresentations || []).length) {
            s += '<span class="link-card-pres">IMSS: ' + esc(st.imssPresentations.join(" · ")) + "</span>";
          }
          s += '<span class="link-card-badges">';
          s += st.imssAvailable ? '<span class="badge badge-imss">IMSS</span>' : '<span class="badge badge-no-imss">Sin IMSS</span>';
          s += '<span class="badge ' + (targetMode === "neonatologia" ? "badge-nf" : "badge-aep") + '">' + (targetMode === "neonatologia" ? "Abrir en Neonatología" : "Abrir en Pediatría") + "</span>";
          s += "</span></button>";
        });
        return s + "</div>";
      }
      html += '<div class="card"><div class="card-title">Tratamiento farmacológico escalonado</div>';
      html += renderSteps("Primera línea", p.firstLine);
      html += renderSteps("Segunda línea", p.secondLine);
      html += renderSteps("Refractarios / coadyuvantes", p.refractoryAndAdjuncts);
      html += "</div>";

      if ((p.supportiveMeasures || []).length) {
        html += '<div class="card card-support"><div class="card-title">Medidas de soporte</div>';
        html += '<ul class="clean-list">' + p.supportiveMeasures.map(function (m) { return "<li>" + esc(m) + "</li>"; }).join("") + "</ul></div>";
      }
    }

    el.detailContent.innerHTML = html;
    el.detailContent.scrollTop = 0;
  }

  function renderDetail() {
    el.backBtn.disabled = state.historyStack.length === 0;
    const id = getSelectedId();
    if (!id) {
      el.detailContent.innerHTML = '<div class="card"><p class="card-text">Selecciona un elemento del panel izquierdo.</p></div>';
      return;
    }
    if (state.mode === "pediatria") renderPediatriaDetail(DRUG_BY_ID[id]);
    else if (state.mode === "neonatologia") renderNeonatologiaDetail(DRUG_BY_ID[id]);
    else renderPathologyDetail(PAT_BY_ID[id]);
  }

  function switchMode(newMode) {
    state.mode = newMode;
    el.tabPediatria.classList.toggle("is-active", newMode === "pediatria");
    el.tabNeonatologia.classList.toggle("is-active", newMode === "neonatologia");
    el.tabPathologies.classList.toggle("is-active", newMode === "pathologies");
    el.pedFiltersWrap.classList.toggle("is-hidden", newMode !== "pediatria");
    el.neoFiltersWrap.classList.toggle("is-hidden", newMode !== "neonatologia");
    el.patFiltersWrap.classList.toggle("is-hidden", newMode !== "pathologies");
    el.detailBreadcrumb.classList.toggle("is-neo", newMode === "neonatologia");
    el.detailBreadcrumb.textContent = newMode === "pediatria"
      ? "Pediatría General"
      : (newMode === "neonatologia" ? "Neonatología" : "Abordaje por Patología");
    el.searchInput.placeholder = newMode === "pathologies"
      ? "Patología, signo clásico, laboratorio o fármaco..."
      : "Fármaco, sinónimo o presentación...";
    applyFilters(true);
  }

  function scrollSelectedIntoView() {
    const idx = state.filteredItems.findIndex(function (x) { return x.id === getSelectedId(); });
    if (idx < 0) return;
    const viewH = el.listViewport.clientHeight || 600;
    el.listViewport.scrollTop = Math.max(0, idx * ITEM_HEIGHT - Math.floor(viewH / 3));
    renderVirtualList();
  }

  function syncInputs() {
    el.toggleImssOnly.checked = state.imssOnly;
    el.pedSourceChips.querySelectorAll(".chip").forEach(function (c) { c.classList.toggle("is-active", c.dataset.pedSource === state.pedSource); });
    el.quickGuardFilters.querySelectorAll(".guard-chip").forEach(function (c) { c.classList.toggle("is-active", c.dataset.guard === state.quickGuard); });
    el.neoFilterChips.querySelectorAll(".chip").forEach(function (c) { c.classList.toggle("is-active", c.dataset.neoFilter === state.neoFilter); });
    el.patScopeChips.querySelectorAll(".chip").forEach(function (c) { c.classList.toggle("is-active", c.dataset.patScope === state.patScope); });
  }

  function navigateTo(mode, id) {
    state.historyStack.push({
      mode: state.mode, pedTab: state.pedTab, neoTab: state.neoTab, patTab: state.patTab,
      selectedPedId: state.selectedPedId, selectedNeoId: state.selectedNeoId, selectedPatId: state.selectedPatId,
      query: state.query, imssOnly: state.imssOnly
    });
    state.query = "";
    el.searchInput.value = "";
    state.imssOnly = false;
    state.pedSource = "all";
    state.quickGuard = null;
    state.neoFilter = "all";
    state.patScope = "all";
    if (mode === "pediatria") state.pedTab = "dosis";
    if (mode === "neonatologia") state.neoTab = "dosis";
    if (mode === "pathologies") state.patTab = "approach";
    syncInputs();
    state.mode = mode;
    setSelectedId(id);
    switchMode(mode);
    scrollSelectedIntoView();
  }

  function navigateBack() {
    if (!state.historyStack.length) return;
    const s = state.historyStack.pop();
    state.query = s.query;
    el.searchInput.value = s.query;
    state.imssOnly = s.imssOnly;
    state.pedTab = s.pedTab;
    state.neoTab = s.neoTab;
    state.patTab = s.patTab;
    state.selectedPedId = s.selectedPedId;
    state.selectedNeoId = s.selectedNeoId;
    state.selectedPatId = s.selectedPatId;
    syncInputs();
    switchMode(s.mode);
    scrollSelectedIntoView();
  }

  function bindEvents() {
    el.tabPediatria.addEventListener("click", function () { switchMode("pediatria"); });
    el.tabNeonatologia.addEventListener("click", function () { switchMode("neonatologia"); });
    el.tabPathologies.addEventListener("click", function () { switchMode("pathologies"); });

    el.searchInput.addEventListener("input", function () { state.query = el.searchInput.value; applyFilters(true); });
    el.clearSearchBtn.addEventListener("click", function () { state.query = ""; el.searchInput.value = ""; applyFilters(true); el.searchInput.focus(); });
    el.toggleImssOnly.addEventListener("change", function () { state.imssOnly = el.toggleImssOnly.checked; applyFilters(true); });

    el.pedSourceChips.addEventListener("click", function (ev) {
      const b = ev.target.closest(".chip"); if (!b) return;
      state.pedSource = b.dataset.pedSource; syncInputs(); applyFilters(true);
    });
    el.quickGuardFilters.addEventListener("click", function (ev) {
      const b = ev.target.closest(".guard-chip"); if (!b) return;
      state.quickGuard = state.quickGuard === b.dataset.guard ? null : b.dataset.guard;
      syncInputs(); applyFilters(true);
    });
    el.neoFilterChips.addEventListener("click", function (ev) {
      const b = ev.target.closest(".chip"); if (!b) return;
      state.neoFilter = b.dataset.neoFilter; syncInputs(); applyFilters(true);
    });
    el.patScopeChips.addEventListener("click", function (ev) {
      const b = ev.target.closest(".chip"); if (!b) return;
      state.patScope = b.dataset.patScope; syncInputs(); applyFilters(true);
    });
    el.resetFiltersBtn.addEventListener("click", function () {
      state.query = ""; el.searchInput.value = ""; state.imssOnly = false;
      state.pedSource = "all"; state.quickGuard = null; state.neoFilter = "all"; state.patScope = "all";
      syncInputs(); applyFilters(true);
    });

    el.listViewport.addEventListener("scroll", renderVirtualList);
    el.listItems.addEventListener("click", function (ev) {
      const row = ev.target.closest(".list-row"); if (!row) return;
      setSelectedId(row.dataset.id);
      if (state.mode === "pediatria") state.pedTab = "dosis";
      if (state.mode === "neonatologia") state.neoTab = "dosis";
      if (state.mode === "pathologies") state.patTab = "approach";
      renderVirtualList(); renderDetail();
    });

    el.detailContent.addEventListener("click", function (ev) {
      const tabBtn = ev.target.closest("[data-inner-tab]");
      if (tabBtn) {
        const t = tabBtn.dataset.innerTab;
        if (state.mode === "pediatria") state.pedTab = t;
        else if (state.mode === "neonatologia") state.neoTab = t;
        else state.patTab = t;
        renderDetail();
        return;
      }
      const navBtn = ev.target.closest("[data-nav-mode][data-nav-id]");
      if (navBtn) navigateTo(navBtn.dataset.navMode, navBtn.dataset.navId);
    });

    el.backBtn.addEventListener("click", navigateBack);
    el.themeBtn.addEventListener("click", function () { applyTheme(state.theme === "dark" ? "light" : "dark"); });
    el.printBtn.addEventListener("click", function () { window.print(); });

    document.addEventListener("keydown", function (ev) {
      const isInp = ["INPUT", "TEXTAREA", "SELECT"].includes((ev.target && ev.target.tagName) || "");
      if (ev.key === "/" && !isInp) { ev.preventDefault(); el.searchInput.focus(); el.searchInput.select(); }
      else if (ev.key === "Escape" && document.activeElement === el.searchInput) {
        state.query = ""; el.searchInput.value = ""; applyFilters(true); el.searchInput.blur();
      }
    });
  }

  function runSelfTest() {
    const checks = [];
    function check(name, pass, detail) { checks.push({ name: name, pass: Boolean(pass), detail: String(detail || "") }); }

    const md = DATA.metadata.drugs || {};
    check("all5Sources", md.aepMapped >= 750 && md.hl24Mapped === 443 && md.neofax2026Monographs === 336 && md.bnfcMapped >= 1000 && md.taketomo14Mapped === 796,
      "aep=" + md.aepMapped + ",hl=" + md.hl24Mapped + ",nf=" + md.neofax2026Monographs + ",bnf=" + md.bnfcMapped + ",tk=" + md.taketomo14Mapped);

    // Zero IMSS codes in DOM across key drugs
    switchMode("pediatria");
    el.searchInput.value = "Amoxicilina";
    el.searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    const amoxTxt = el.detailContent.textContent || "";
    const amoxCard = el.detailContent.querySelector(".dose-group-card");
    const amoxTop = amoxCard ? Math.round(amoxCard.getBoundingClientRect().top) : 9999;
    check("amoxicilinaAboveFoldNoCodes",
      amoxCard && amoxTop < 480 && amoxTxt.includes("AEP") && amoxTxt.includes("IMSS:") && !/\b0[14]0\.000\./.test(amoxTxt),
      "top=" + amoxTop + "px"
    );

    el.searchInput.value = "Ceftriaxona";
    el.searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    const cefCard = el.detailContent.querySelector(".dose-group-card");
    const cefTop = cefCard ? Math.round(cefCard.getBoundingClientRect().top) : 9999;
    check("ceftriaxonaAboveFoldAndCrossLink",
      cefCard && cefTop < 480 && Boolean(el.detailContent.querySelector('[data-nav-mode="neonatologia"]')),
      "top=" + cefTop + "px"
    );

    // Neonatología: Gentamicina table visible immediately above fold!
    switchMode("neonatologia");
    el.searchInput.value = "Gentamicina";
    el.searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    const genTb = el.detailContent.querySelector(".neofax-table");
    const genTop = genTb ? Math.round(genTb.getBoundingClientRect().top) : 9999;
    check("neonatalGentamicinaTableAboveFold",
      genTb && genTop < 480 && !/\b0[14]0\.000\./.test(el.detailContent.textContent || ""),
      "top=" + genTop + "px"
    );

    // Inner tabs work (Vancomicina Y-site compat tab)
    el.searchInput.value = "Vancomicina";
    el.searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    const compatTab = el.detailContent.querySelector('[data-inner-tab="compat"]');
    if (compatTab) compatTab.click();
    const yOk = el.detailContent.querySelectorAll(".ysite-compat .ysite-chip").length >= 20;
    check("neoCompatTabYSite", yOk, "yCompat=" + el.detailContent.querySelectorAll(".ysite-compat .ysite-chip").length);

    // Permanent IMSS filter in all 3 modes
    el.resetFiltersBtn.click();
    el.toggleImssOnly.checked = true;
    el.toggleImssOnly.dispatchEvent(new Event("change", { bubbles: true }));
    const nOk = state.filteredItems.length > 50 && state.filteredItems.every(function (x) { return x.imssAvailable; });
    switchMode("pediatria");
    const pOk = state.filteredItems.length > 350 && state.filteredItems.every(function (x) { return x.imssAvailable; });
    switchMode("pathologies");
    const ptOk = state.filteredItems.length > 50 && state.filteredItems.every(function (x) { return x._hasImss; });
    check("permanentImssAll3Modes", nOk && pOk && ptOk, nOk + "/" + pOk + "/" + ptOk);

    // Pathologies workup & treatment tab
    el.resetFiltersBtn.click();
    el.searchInput.value = "esquistocitos";
    el.searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    const shu = state.filteredItems[0];
    const txTab = el.detailContent.querySelector('[data-inner-tab="treatment"]');
    if (txTab) txTab.click();
    check("pathologySHUAndNoCodes", shu && shu.id === "pat-sindrome-hemolitico-uremico" && !/\b0[14]0\.000\./.test(el.detailContent.textContent || ""), shu && shu.name);

    // Dark mode
    const t0 = document.documentElement.getAttribute("data-theme");
    el.themeBtn.click(); const t1 = document.documentElement.getAttribute("data-theme");
    el.themeBtn.click(); const t2 = document.documentElement.getAttribute("data-theme");
    check("darkModeToggle", t0 !== t1 && t2 === t0, t0 + "->" + t1 + "->" + t2);

    el.resetFiltersBtn.click();
    switchMode("pediatria");

    const passed = checks.filter(function (c) { return c.pass; }).length;
    const allOk = passed === checks.length && runtimeErrors.consoleErrors.length === 0 && runtimeErrors.pageErrors.length === 0;
    const pre = document.createElement("pre");
    pre.id = "selftest-report";
    pre.setAttribute("data-status", allOk ? "pass" : "fail");
    pre.style.display = "none";
    pre.textContent = JSON.stringify({ status: allOk ? "pass" : "fail", passed: passed, total: checks.length, consoleErrors: runtimeErrors.consoleErrors, pageErrors: runtimeErrors.pageErrors, checks: checks });
    document.body.appendChild(pre);
  }

  function init() {
    el.tabPediatriaCount.textContent = String(PEDIATRIA_DRUGS.length);
    el.tabNeonatologiaCount.textContent = String(NEONATOLOGIA_DRUGS.length);
    el.tabPathologiesCount.textContent = String(PATHOLOGIES.length);

    let th = "light";
    try { th = localStorage.getItem("pediatria_vademecum_theme") || "light"; } catch (_e) {}
    const params = new URLSearchParams(window.location.search || "");
    if (params.get("theme") === "dark") th = "dark";
    else if (params.get("theme") === "light") th = "light";
    applyTheme(th);
    if (params.get("imss") === "1") state.imssOnly = true;

    bindEvents();
    syncInputs();
    const m = params.get("mode") || "pediatria";
    switchMode(["pediatria", "neonatologia", "pathologies"].includes(m) ? m : "pediatria");

    if (params.get("selftest") === "1") runSelfTest();
  }

  init();
})();
