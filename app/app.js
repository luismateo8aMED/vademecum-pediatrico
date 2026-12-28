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
  const PATIENT_STORE_KEY = "pediatria_vademecum_patient_v4";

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
    theme: "light",
    patient: {
      weightKg: null,
      ageVal: null,
      ageUnit: "years",
      heightCm: null,
      bsaM2: null,
      bsaAuto: false,
      neoWeightVal: null,
      neoWeightUnit: "kg",
      pmaWks: null,
      pnaDays: null,
      onlyApplicable: true
    },
    // Per-drug active calculator state
    calcCtx: {
      drugId: null,
      mode: null,
      regKey: null,         // selected calculable item key
      explicitClick: false,
      targetVal: null,      // chosen numeric dose inside [min, max]
      dpdOverride: null,    // chosen doses per day when range
      presKey: null,        // index into calculable imssSpecs OR "custom"
      dilMl: 10,            // powder_vial dilution volume
      infAmt: null,         // continuous infusion bag drug amount
      infUnit: "mg",
      infVolMl: 50,         // continuous infusion bag volume (mL)
      customType: "conc_ml", // "conc_ml" | "solid_unit" | "infusion"
      customAmt: 250,
      customUnit: "mg",
      customVolMl: 5,
      customDropsPerMl: 20
    },
    // Lookup table populated on each detail render for interactive clicks
    _calcRegistry: {}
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
    detailContent: document.getElementById("detailContent"),

    // v4.0 Patient Bar
    patientBar: document.getElementById("patientBar"),
    patientPedFields: document.getElementById("patientPedFields"),
    patientNeoFields: document.getElementById("patientNeoFields"),
    ptWeightKg: document.getElementById("ptWeightKg"),
    ptAgeVal: document.getElementById("ptAgeVal"),
    ptAgeUnit: document.getElementById("ptAgeUnit"),
    ptHeightCm: document.getElementById("ptHeightCm"),
    ptBsaM2: document.getElementById("ptBsaM2"),
    ptBsaAutoTag: document.getElementById("ptBsaAutoTag"),
    ptNeoWeightVal: document.getElementById("ptNeoWeightVal"),
    ptNeoWeightUnit: document.getElementById("ptNeoWeightUnit"),
    ptPmaWks: document.getElementById("ptPmaWks"),
    ptPnaDays: document.getElementById("ptPnaDays"),
    ptSummaryPill: document.getElementById("ptSummaryPill"),
    ptOnlyApplicable: document.getElementById("ptOnlyApplicable"),
    ptClearBtn: document.getElementById("ptClearBtn")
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

  function parsePosNum(raw) {
    if (raw === "" || raw === null || raw === undefined) return null;
    const n = Number(String(raw).replace(",", "."));
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  function fmtNum(v, maxDec) {
    if (!Number.isFinite(v)) return "—";
    const dec = maxDec == null ? (v >= 100 ? 0 : (v >= 10 ? 1 : 2)) : maxDec;
    const r = Number(v.toFixed(dec));
    return r.toString();
  }

  function fmtRange(lo, hi, unit) {
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return "";
    const loS = fmtNum(lo);
    const hiS = fmtNum(hi);
    const u = unit ? " " + unit : "";
    if (loS === hiS || Math.abs(hi - lo) < 0.001) return loS + u;
    return loS + "–" + hiS + u;
  }

  function convertMass(val, fromU, toU) {
    const map = { mcg: 0.001, "µg": 0.001, "μg": 0.001, mg: 1, g: 1000 };
    const f = String(fromU || "").trim();
    const t = String(toU || "").trim();
    if (f === t) return val;
    const fl = f.toLowerCase();
    const tl = t.toLowerCase();
    if (fl in map && tl in map) {
      return (val * map[fl]) / map[tl];
    }
    return null;
  }

  function applyTheme(t) {
    state.theme = t === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    if (el.themeIcon) el.themeIcon.textContent = state.theme === "dark" ? "☀" : "☾";
    try { localStorage.setItem("pediatria_vademecum_theme", state.theme); } catch (_e) {}
  }

  function loadPatient() {
    try {
      const raw = localStorage.getItem(PATIENT_STORE_KEY);
      if (!raw) return;
      const obj = JSON.parse(raw);
      if (obj && typeof obj === "object") {
        Object.keys(state.patient).forEach(function (k) {
          if (k in obj) state.patient[k] = obj[k];
        });
      }
    } catch (_e) {}
  }

  function savePatient() {
    try { localStorage.setItem(PATIENT_STORE_KEY, JSON.stringify(state.patient)); } catch (_e) {}
  }

  function recomputeMosteller() {
    const p = state.patient;
    if (p.bsaAuto || p.bsaM2 === null) {
      if (p.weightKg && p.weightKg > 0 && p.heightCm && p.heightCm > 0) {
        const bsa = Math.sqrt((p.weightKg * p.heightCm) / 3600);
        p.bsaM2 = Math.round(bsa * 100) / 100;
        p.bsaAuto = true;
      } else if (p.bsaAuto) {
        p.bsaM2 = null;
        p.bsaAuto = false;
      }
    }
  }

  function getPatientMetrics(mode) {
    const p = state.patient;
    const isNeo = mode === "neonatologia";
    if (isNeo) {
      let wKg = null;
      if (p.neoWeightVal !== null && p.neoWeightVal > 0) {
        wKg = p.neoWeightUnit === "g" ? p.neoWeightVal / 1000 : p.neoWeightVal;
      }
      const pmaWks = p.pmaWks !== null && p.pmaWks > 0 ? p.pmaWks : null;
      const pnaDays = p.pnaDays !== null && p.pnaDays >= 0 ? p.pnaDays : null;
      return {
        isNeo: true,
        weightKg: wKg,
        ageDays: pnaDays,
        bsaM2: null,
        pmaWks: pmaWks,
        pnaDays: pnaDays,
        hasAny: wKg !== null || pmaWks !== null || pnaDays !== null
      };
    }
    const wKg = p.weightKg !== null && p.weightKg > 0 ? p.weightKg : null;
    let ageDays = null;
    if (p.ageVal !== null && p.ageVal >= 0) {
      if (p.ageUnit === "days") ageDays = p.ageVal;
      else if (p.ageUnit === "months") ageDays = p.ageVal * 30.44;
      else ageDays = p.ageVal * 365;
    }
    const bsaM2 = p.bsaM2 !== null && p.bsaM2 > 0 ? p.bsaM2 : null;
    return {
      isNeo: false,
      weightKg: wKg,
      ageDays: ageDays,
      bsaM2: bsaM2,
      pmaWks: null,
      pnaDays: null,
      hasAny: wKg !== null || ageDays !== null || bsaM2 !== null
    };
  }

  function formatPatientSummary(mode) {
    const p = state.patient;
    const parts = [];
    if (mode === "neonatologia") {
      if (p.neoWeightVal !== null && p.neoWeightVal > 0) {
        parts.push(fmtNum(p.neoWeightVal, p.neoWeightUnit === "g" ? 0 : 2) + " " + p.neoWeightUnit);
      }
      if (p.pmaWks !== null && p.pmaWks > 0) parts.push("EPM " + fmtNum(p.pmaWks, 1) + " sem");
      if (p.pnaDays !== null && p.pnaDays >= 0) parts.push("EPN " + fmtNum(p.pnaDays, 0) + " d");
    } else {
      if (p.weightKg !== null && p.weightKg > 0) parts.push(fmtNum(p.weightKg, 1) + " kg");
      if (p.ageVal !== null && p.ageVal >= 0) {
        const uLbl = p.ageUnit === "days" ? "d" : (p.ageUnit === "months" ? "m" : "a");
        parts.push(fmtNum(p.ageVal, 0) + " " + uLbl);
      }
      if (p.bsaM2 !== null && p.bsaM2 > 0) parts.push("SC " + p.bsaM2.toFixed(2) + " m²");
    }
    return parts.join(" · ");
  }

  function syncPatientInputs() {
    const p = state.patient;
    el.ptWeightKg.value = p.weightKg !== null ? String(p.weightKg) : "";
    el.ptAgeVal.value = p.ageVal !== null ? String(p.ageVal) : "";
    el.ptAgeUnit.value = p.ageUnit || "years";
    el.ptHeightCm.value = p.heightCm !== null ? String(p.heightCm) : "";
    el.ptBsaM2.value = p.bsaM2 !== null ? p.bsaM2.toFixed(2) : "";
    el.ptBsaAutoTag.classList.toggle("is-hidden", !(p.bsaAuto && p.bsaM2 !== null));

    el.ptNeoWeightVal.value = p.neoWeightVal !== null ? String(p.neoWeightVal) : "";
    el.ptNeoWeightUnit.value = p.neoWeightUnit || "kg";
    el.ptPmaWks.value = p.pmaWks !== null ? String(p.pmaWks) : "";
    el.ptPnaDays.value = p.pnaDays !== null ? String(p.pnaDays) : "";
    el.ptOnlyApplicable.checked = Boolean(p.onlyApplicable);

    const isNeo = state.mode === "neonatologia";
    const isPat = state.mode === "pathologies";
    el.patientBar.classList.toggle("is-hidden", isPat);
    el.patientBar.classList.toggle("is-neo", isNeo);
    el.patientPedFields.classList.toggle("is-hidden", isNeo);
    el.patientNeoFields.classList.toggle("is-hidden", !isNeo);

    const pt = getPatientMetrics(state.mode);
    const sum = formatPatientSummary(state.mode);
    el.ptSummaryPill.textContent = sum;
    el.ptSummaryPill.classList.toggle("is-hidden", !sum || isPat);
    el.ptClearBtn.classList.toggle("is-hidden", !pt.hasAny);
  }

  function matchesPatient(elig, pt) {
    if (!elig || !pt || !pt.hasAny) return true;
    if (pt.isNeo) {
      if (pt.pmaWks !== null) {
        if (elig.minPmaWks != null && pt.pmaWks < elig.minPmaWks - 0.001) return false;
        if (elig.maxPmaWks != null && pt.pmaWks > elig.maxPmaWks + 0.001) return false;
      }
      if (pt.pnaDays !== null) {
        if (elig.minPnaDays != null && pt.pnaDays < elig.minPnaDays) return false;
        if (elig.maxPnaDays != null && pt.pnaDays > elig.maxPnaDays) return false;
      }
      if (pt.weightKg !== null) {
        if (elig.minWeightKg != null && pt.weightKg < elig.minWeightKg - 0.001) return false;
        if (elig.maxWeightKg != null && pt.weightKg > elig.maxWeightKg + 0.001) return false;
      }
      return true;
    }
    // Pediatría
    if (elig.isAdultOnly && pt.ageDays !== null && pt.ageDays < 18 * 365) return false;
    if (elig.isNeonatal && pt.ageDays !== null && pt.ageDays > 35) return false;
    if (pt.ageDays !== null) {
      if (elig.minAgeDays != null && pt.ageDays < elig.minAgeDays) return false;
      if (elig.maxAgeDays != null && pt.ageDays > elig.maxAgeDays) return false;
    }
    if (pt.weightKg !== null) {
      if (elig.minWeightKg != null && pt.weightKg < elig.minWeightKg - 0.001) return false;
      if (elig.maxWeightKg != null && pt.weightKg > elig.maxWeightKg + 0.001) return false;
    }
    return true;
  }

  function basisLabel(calc) {
    const map = {
      kg_day: calc.unit + "/kg/día",
      kg_dose: calc.unit + "/kg/dosis",
      kg_min: calc.unit + "/kg/min",
      kg_hr: calc.unit + "/kg/h",
      m2_day: calc.unit + "/m²/día",
      m2_dose: calc.unit + "/m²/dosis",
      fixed_day: calc.unit + "/día",
      fixed_dose: calc.unit + "/dosis"
    };
    return map[calc.basis] || calc.unit;
  }

  function computeDoseRange(calc, pt, targetOverride, dpdOverride) {
    if (!calc) return null;
    const basis = calc.basis;
    const unit = calc.unit;
    const vMin = targetOverride != null ? targetOverride : calc.min;
    const vMax = targetOverride != null ? targetOverride : calc.max;
    const dpdMin = dpdOverride != null ? dpdOverride : (calc.dpdMin || 1);
    const dpdMax = dpdOverride != null ? dpdOverride : (calc.dpdMax || dpdMin || 1);

    let needs = null;
    if (basis.startsWith("kg_") && (!pt || pt.weightKg === null)) needs = "peso";
    if (basis.startsWith("m2_") && (!pt || pt.bsaM2 === null)) needs = "SC";
    if (needs) {
      return { needs: needs, targetUnit: unit, basis: basis };
    }

    const mult = basis.startsWith("kg_") ? pt.weightKg : (basis.startsWith("m2_") ? pt.bsaM2 : 1);
    let cappedSingle = false;
    let cappedDaily = false;

    if (basis === "kg_min" || basis === "kg_hr") {
      const rateMin = vMin * mult;
      const rateMax = vMax * mult;
      const perHrFactor = basis === "kg_min" ? 60 : 1;
      return {
        needs: null,
        isInfusion: true,
        basis: basis,
        targetUnit: unit,
        rateMin: rateMin,
        rateMax: rateMax,
        rateUnit: unit + (basis === "kg_min" ? "/min" : "/h"),
        rateHrMin: rateMin * perHrFactor,
        rateHrMax: rateMax * perHrFactor,
        cappedSingle: false,
        cappedDaily: false,
        ivLbl: basis === "kg_min" ? "infusión continua (/min)" : "infusión continua (/h)",
        dpdMin: 1,
        dpdMax: 1
      };
    }

    let dailyMin = 0, dailyMax = 0, singleMin = 0, singleMax = 0;

    if (basis === "kg_day" || basis === "m2_day" || basis === "fixed_day") {
      dailyMin = vMin * mult;
      dailyMax = vMax * mult;
      if (calc.maxDaily != null) {
        if (dailyMax > calc.maxDaily) { dailyMax = calc.maxDaily; cappedDaily = true; }
        if (dailyMin > calc.maxDaily) { dailyMin = calc.maxDaily; cappedDaily = true; }
      }
      singleMin = dailyMin / Math.max(dpdMax, 0.001);
      singleMax = dailyMax / Math.max(dpdMin, 0.001);
      if (calc.maxSingle != null) {
        if (singleMax > calc.maxSingle) { singleMax = calc.maxSingle; cappedSingle = true; }
        if (singleMin > calc.maxSingle) { singleMin = calc.maxSingle; cappedSingle = true; }
      }
    } else {
      // kg_dose | m2_dose | fixed_dose
      singleMin = vMin * mult;
      singleMax = vMax * mult;
      if (calc.maxSingle != null) {
        if (singleMax > calc.maxSingle) { singleMax = calc.maxSingle; cappedSingle = true; }
        if (singleMin > calc.maxSingle) { singleMin = calc.maxSingle; cappedSingle = true; }
      }
      dailyMin = singleMin * dpdMin;
      dailyMax = singleMax * dpdMax;
      if (calc.maxDaily != null) {
        if (dailyMax > calc.maxDaily) {
          dailyMax = calc.maxDaily;
          cappedDaily = true;
          const clampedS = dailyMax / Math.max(dpdMax, 0.001);
          if (singleMax > clampedS) singleMax = clampedS;
        }
        if (dailyMin > calc.maxDaily) {
          dailyMin = calc.maxDaily;
          cappedDaily = true;
          const clampedS = dailyMin / Math.max(dpdMin, 0.001);
          if (singleMin > clampedS) singleMin = clampedS;
        }
      }
    }

    let ivLbl = calc.ivLbl || "";
    if (dpdOverride != null) {
      const h = 24 / dpdOverride;
      ivLbl = Number.isInteger(h) && h >= 1 ? "c/" + h + " h" : fmtNum(dpdOverride, 1) + " veces/día";
    }

    return {
      needs: null,
      isInfusion: false,
      basis: basis,
      targetUnit: unit,
      singleMin: singleMin,
      singleMax: singleMax,
      dailyMin: dailyMin,
      dailyMax: dailyMax,
      cappedSingle: cappedSingle,
      cappedDaily: cappedDaily,
      isSingle: Boolean(calc.single),
      ivLbl: ivLbl,
      dpdMin: dpdMin,
      dpdMax: dpdMax
    };
  }

  function fmtSolidUnits(val, unitName) {
    const u = unitName || "tableta";
    const plural = u === "cápsula" ? "cápsulas" : (u === "supositorio" ? "supositorios" : (u === "gragea" ? "grageas" : (u === "parche" ? "parches" : (u === "óvulo" ? "óvulos" : "tabletas"))));
    const r = Math.round(val * 100) / 100;
    if (Math.abs(r - 0.25) < 0.04) return "¼ " + u;
    if (Math.abs(r - 0.5) < 0.04) return "½ " + u;
    if (Math.abs(r - 0.75) < 0.04) return "¾ " + u;
    if (Math.abs(r - 1.5) < 0.04) return "1½ " + plural;
    if (Math.abs(r - 1) < 0.04) return "1 " + u;
    return fmtNum(r, r >= 10 ? 1 : 2) + " " + (Math.abs(r - 1) < 0.05 ? u : plural);
  }

  function convertToPresentation(doseMin, doseMax, doseUnit, spec, opts) {
    if (!spec || !Number.isFinite(doseMin) || !Number.isFinite(doseMax)) return null;
    const o = opts || {};
    const cMin = convertMass(doseMin, doseUnit, spec.unit);
    const cMax = convertMass(doseMax, doseUnit, spec.unit);
    if (cMin === null || cMax === null || !spec.amount || spec.amount <= 0) {
      return { incompat: true, warns: ["Unidades incompatibles (" + doseUnit + " vs " + (spec.unit || "?") + ")"] };
    }

    const warns = [];
    if (o.isInfusion) {
      const infVol = Number(o.infVolMl) || 50;
      const concPerMl = spec.amount / infVol;
      if (concPerMl <= 0) return null;
      const mlHrMin = cMin / concPerMl;
      const mlHrMax = cMax / concPerMl;
      return {
        qtyStr: fmtRange(mlHrMin, mlHrMax, "mL/h"),
        subStr: "Concentración: " + fmtNum(concPerMl, 3) + " " + spec.unit + "/mL (" + fmtNum(spec.amount) + " " + spec.unit + " en " + fmtNum(infVol) + " mL)",
        warns: warns,
        qtyMin: mlHrMin,
        qtyMax: mlHrMax
      };
    }

    if (spec.calcType === "conc_ml") {
      if (!spec.volumeMl || spec.volumeMl <= 0) return null;
      const conc = spec.amount / spec.volumeMl;
      const mlMin = cMin / conc;
      const mlMax = cMax / conc;
      let sub = fmtNum(conc, conc >= 10 ? 1 : 2) + " " + spec.unit + "/mL";
      if (spec.dropsPerMl) {
        const gMin = Math.round(mlMin * spec.dropsPerMl);
        const gMax = Math.round(mlMax * spec.dropsPerMl);
        sub = "≈ " + (gMin === gMax ? gMin : gMin + "–" + gMax) + " gotas (" + spec.dropsPerMl + " gotas/mL) · " + sub;
      }
      return { qtyStr: fmtRange(mlMin, mlMax, "mL"), subStr: sub, warns: warns, qtyMin: mlMin, qtyMax: mlMax };
    }

    if (spec.calcType === "powder_vial") {
      const dilMl = Number(o.dilMl) || (convertMass(spec.amount, spec.unit, "mg") >= 500 ? 10 : 5);
      const conc = spec.amount / dilMl;
      const mlMin = cMin / conc;
      const mlMax = cMax / conc;
      if (mlMax > dilMl * 1.001) {
        warns.push("La dosis supera 1 frasco (" + fmtNum(spec.amount) + " " + spec.unit + "); requiere más de un vial.");
      }
      return {
        qtyStr: fmtRange(mlMin, mlMax, "mL"),
        subStr: "Diluido en " + fmtNum(dilMl) + " mL → " + fmtNum(conc, 2) + " " + spec.unit + "/mL",
        warns: warns,
        qtyMin: mlMin,
        qtyMax: mlMax
      };
    }

    if (spec.calcType === "solid_unit") {
      const uMin = cMin / spec.amount;
      const uMax = cMax / spec.amount;
      const same = Math.abs(uMax - uMin) < 0.03;
      const qStr = same
        ? fmtSolidUnits(uMin, spec.unitName)
        : fmtNum(uMin, 2) + "–" + fmtSolidUnits(uMax, spec.unitName);
      const unLow = String(spec.unitName || "").toLowerCase();
      const lblLow = String(spec.label || "").toLowerCase();
      const nonDiv = /capsula|cápsula|supositorio|gragea|ovulo|óvulo/.test(unLow) || /liberaci[oó]n prolongada/.test(lblLow);
      const isFrac = Math.abs(uMin - Math.round(uMin)) > 0.1 || Math.abs(uMax - Math.round(uMax)) > 0.1;
      const isOddFrac = (Math.abs((uMin * 2) - Math.round(uMin * 2)) > 0.12) || (Math.abs((uMax * 2) - Math.round(uMax * 2)) > 0.12);
      if (nonDiv && isFrac) {
        warns.push("Forma no fraccionable (" + (spec.unitName || "unidad") + "): ajustar dosis o preferir presentación líquida.");
      } else if (!nonDiv && isOddFrac) {
        warns.push("Fracción no estándar de tableta: verificar si es ranurada o usar presentación líquida.");
      }
      return {
        qtyStr: qStr,
        subStr: fmtNum(spec.amount) + " " + spec.unit + " por " + (spec.unitName || "unidad"),
        warns: warns,
        qtyMin: uMin,
        qtyMax: uMax
      };
    }

    if (spec.calcType === "inhaler_puff") {
      const pMin = cMin / spec.amount;
      const pMax = cMax / spec.amount;
      const same = Math.abs(pMax - pMin) < 0.1;
      const qStr = (same ? fmtNum(pMin, 1) : fmtNum(pMin, 1) + "–" + fmtNum(pMax, 1)) + " disparos";
      return { qtyStr: qStr, subStr: fmtNum(spec.amount) + " " + spec.unit + "/disparo", warns: warns, qtyMin: pMin, qtyMax: pMax };
    }

    return null;
  }

  function getCalculableSpecs(drug) {
    const out = [];
    ((drug && drug.imssSpecs) || []).forEach(function (sp) {
      if (sp && sp.calcType !== "other" && sp.amount > 0 && sp.unit) {
        out.push(Object.assign({ isImss: true }, sp));
      }
    });
    ((drug && drug.commercialSpecs) || []).forEach(function (sp) {
      if (sp && sp.calcType !== "other" && sp.amount > 0 && sp.unit) {
        out.push(Object.assign({ isImss: false }, sp));
      }
    });
    return out;
  }

  function pickDefaultSpecIdx(drug, routeTags) {
    const specs = getCalculableSpecs(drug);
    if (!specs.length) return "custom";
    const rt = new Set((routeTags || []).map(function (x) { return String(x).toLowerCase(); }));
    if (rt.size > 0) {
      const pt = getPatientMetrics(state.mode);
      const preferLiquid = (pt.weightKg !== null && pt.weightKg < 25) || (pt.ageDays !== null && pt.ageDays < 8 * 365);
      const preferLowConc = Boolean(pt.isNeo || (pt.weightKg !== null && pt.weightKg < 10));
      let bestIdx = -1;
      let bestScore = -1;
      let bestConcMgMl = Infinity;
      specs.forEach(function (sp, idx) {
        const sTags = sp.routeTags || [];
        const overlap = sTags.some(function (t) { return rt.has(t); });
        if (!overlap) return;
        let sc = sp.isImss ? 20 : 10;
        if (preferLiquid && sp.calcType === "conc_ml") sc += 5;
        if (!preferLiquid && sp.calcType === "solid_unit") sc += 3;
        if (sp.calcType === "conc_ml") sc += 2;
        if (sp.calcType === "powder_vial") sc += 1;
        const mgAmt = convertMass(sp.amount, sp.unit, "mg");
        const concMgMl = (mgAmt !== null && sp.volumeMl > 0) ? (mgAmt / sp.volumeMl) : Infinity;
        if (sc > bestScore || (sc === bestScore && preferLowConc && concMgMl < bestConcMgMl)) {
          bestScore = sc;
          bestConcMgMl = concMgMl;
          bestIdx = idx;
        }
      });
      if (bestIdx >= 0) return String(bestIdx);
    }
    return "0";
  }

  function buildFrequencyOptions(calc) {
    if (!calc || !calc.dpdMin || !calc.dpdMax || Math.abs(calc.dpdMax - calc.dpdMin) < 0.05) return [];
    const opts = [];
    const lo = Math.ceil(calc.dpdMin);
    const hi = Math.floor(calc.dpdMax);
    for (let d = lo; d <= hi; d++) {
      if (d <= 0 || d > 12) continue;
      const h = 24 / d;
      const lbl = (24 % d === 0 && h >= 2) ? ("c/" + h + " h") : (d + "×/día");
      opts.push({ dpd: d, label: lbl });
    }
    if (!opts.length) {
      opts.push({ dpd: calc.dpdMin, label: "c/" + fmtNum(24 / calc.dpdMin, 0) + " h" });
      opts.push({ dpd: calc.dpdMax, label: "c/" + fmtNum(24 / calc.dpdMax, 0) + " h" });
    }
    return opts;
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
    const baseN = norm(String(d.name || "").replace(/\s*\([^)]*\)/g, ""));
    let sc = 0;
    if (d._nameN === qN || d._nameEnN === qN || baseN === qN) sc += 260;
    else if (d._nameN.startsWith(qN) || d._nameEnN.startsWith(qN)) sc += 170;
    else if (d._nameN.includes(qN) || d._nameEnN.includes(qN)) sc += 120;
    if (d._synN.includes(qN)) sc += 95;
    if (d._imssN.includes(qN)) sc += 65;
    if (d._classN.includes(qN)) sc += 50;
    if (sc === 0 && tokens.length > 1) {
      const bag = d._nameN + " " + d._nameEnN + " " + d._synN + " " + d._classN + " " + d._imssN;
      if (tokens.every(function (t) { return bag.includes(t); })) sc += 55;
    }
    if (sc > 0 && d.pediatria && d.pediatria.hasTier1) sc += 4;
    if (sc > 0 && d.imssAvailable) sc += 3;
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
    let html = "";
    if (!d.imssAvailable || !(d.imssPresentations || []).length) {
      html += '<div class="imss-pres-bar"><span class="imss-none-pill">No disponible en IMSS</span></div>';
    } else {
      html += '<div class="imss-pres-bar"><span class="imss-pres-label">IMSS:</span>';
      d.imssPresentations.forEach(function (p) {
        html += '<span class="imss-pres-pill">' + esc(p) + "</span>";
      });
      html += "</div>";
    }
    const commList = d.commercialPresentations || [];
    if (commList.length > 0) {
      const expanded = state._expandedCommDrugId === d.id;
      const shown = expanded ? commList : commList.slice(0, 4);
      html += '<div class="comm-pres-bar"><span class="comm-pres-label">Comercial:</span>';
      shown.forEach(function (p) {
        html += '<span class="comm-pres-pill">' + esc(p) + "</span>";
      });
      if (commList.length > 4) {
        const extra = commList.length - 4;
        html += '<button class="comm-more-btn" data-toggle-comm="1" type="button">' + (expanded ? "Ver menos" : ("+" + extra + " más")) + "</button>";
      }
      html += "</div>";
    }
    return html;
  }

  function getActiveSpec(drug) {
    const specs = getCalculableSpecs(drug);
    if (state.calcCtx.presKey === "custom") {
      const ct = state.calcCtx.customType;
      const spec = {
        label: ct === "conc_ml"
          ? ("Personalizada " + fmtNum(state.calcCtx.customAmt) + " " + state.calcCtx.customUnit + "/" + fmtNum(state.calcCtx.customVolMl) + " mL")
          : (ct === "solid_unit"
            ? ("Personalizada " + fmtNum(state.calcCtx.customAmt) + " " + state.calcCtx.customUnit + "/tableta")
            : ("Infusión " + fmtNum(state.calcCtx.customAmt) + " " + state.calcCtx.customUnit + " en " + fmtNum(state.calcCtx.customVolMl) + " mL")),
        calcType: ct === "infusion" ? "conc_ml" : ct,
        amount: Number(state.calcCtx.customAmt) || 0,
        unit: state.calcCtx.customUnit || "mg",
        volumeMl: Number(state.calcCtx.customVolMl) || 1,
        unitName: ct === "solid_unit" ? "tableta" : "mL",
        dropsPerMl: ct === "conc_ml" && Number(state.calcCtx.customVolMl) === 1 ? (Number(state.calcCtx.customDropsPerMl) || 20) : null,
        isCustom: true
      };
      return spec;
    }
    const idx = Number(state.calcCtx.presKey);
    if (Number.isInteger(idx) && specs[idx]) return specs[idx];
    return specs[0] || null;
  }

  function ensureCalcCtx(drug, mode) {
    const ctx = state.calcCtx;
    if (!drug) return;
    if (ctx.drugId !== drug.id || ctx.mode !== mode) {
      ctx.drugId = drug.id;
      ctx.mode = mode;
      ctx.regKey = null;
      ctx.explicitClick = false;
      ctx.targetVal = null;
      ctx.dpdOverride = null;
      ctx.presKey = null;
      const specs = getCalculableSpecs(drug);
      const firstVial = specs.find(function (s) { return s.calcType === "powder_vial"; });
      ctx.dilMl = firstVial && convertMass(firstVial.amount, firstVial.unit, "mg") >= 500 ? 10 : 5;
      const firstAmp = specs.find(function (s) { return s.calcType === "conc_ml" && (s.routeTags || []).includes("iv"); });
      ctx.infAmt = firstAmp ? firstAmp.amount : 1;
      ctx.infUnit = firstAmp ? firstAmp.unit : "mg";
      ctx.infVolMl = 50;
    }
  }

  function selectDefaultCalcItem(preferredKeys) {
    const ctx = state.calcCtx;
    const reg = state._calcRegistry;
    if (ctx.regKey && reg[ctx.regKey]) return;
    const pool = (preferredKeys && preferredKeys.length) ? preferredKeys : Object.keys(reg);
    let chosen = pool.length ? pool[0] : null;
    if (pool.length > 1) {
      const pt = getPatientMetrics(state.mode);
      if (pt.weightKg !== null) {
        const kgHit = pool.find(function (k) { return reg[k] && reg[k].calc && reg[k].calc.basis.startsWith("kg_"); });
        if (kgHit) chosen = kgHit;
      } else if (pt.bsaM2 !== null) {
        const m2Hit = pool.find(function (k) { return reg[k] && reg[k].calc && reg[k].calc.basis.startsWith("m2_"); });
        if (m2Hit) chosen = m2Hit;
      }
    }
    ctx.regKey = chosen;
    ctx.targetVal = null;
    ctx.dpdOverride = null;
    if (ctx.regKey && reg[ctx.regKey]) {
      const item = reg[ctx.regKey];
      ctx.targetVal = item.calc.min;
      ctx.presKey = pickDefaultSpecIdx(DRUG_BY_ID[ctx.drugId], item.routeTags);
    }
  }

  function renderInlineCalcHtml(calc, routeTags, drug, pt, isNeo) {
    if (!calc || !pt || !pt.hasAny) return "";
    const res = computeDoseRange(calc, pt, null, null);
    if (!res) return "";
    if (res.needs) {
      return '<div class="calc-inline"><span class="calc-dose-pill' + (isNeo ? " is-neo" : "") + '">Ingresa ' + esc(res.needs) + " para calcular</span></div>";
    }
    let h = '<div class="calc-inline">';
    if (res.isInfusion) {
      h += '<span class="calc-dose-pill' + (isNeo ? " is-neo" : "") + '">→ ' + esc(fmtRange(res.rateMin, res.rateMax, res.rateUnit)) + "</span>";
    } else {
      let lbl = "→ " + fmtRange(res.singleMin, res.singleMax, res.targetUnit);
      if (res.ivLbl) lbl += " " + res.ivLbl;
      else if (!res.isSingle && (res.basis.endsWith("_day") || res.dpdMax > 1)) lbl += "/toma";
      if (res.dailyMax > 0 && res.dpdMax > 1 && !res.isSingle) {
        lbl += " (" + fmtRange(res.dailyMin, res.dailyMax, res.targetUnit) + "/día)";
      }
      h += '<span class="calc-dose-pill' + (isNeo ? " is-neo" : "") + '">' + esc(lbl) + "</span>";
    }
    if (res.cappedSingle || res.cappedDaily) {
      const capTxt = res.cappedDaily && res.cappedSingle ? "Tope dosis/día" : (res.cappedDaily ? "Tope máx./día" : "Tope máx./dosis");
      h += '<span class="calc-cap-pill">⚠ ' + esc(capTxt) + "</span>";
    }
    // Quick matched IMSS presentation equivalent on the row
    if (!res.isInfusion) {
      const specs = getCalculableSpecs(drug);
      const spIdx = pickDefaultSpecIdx(drug, routeTags);
      const sp = spIdx !== "custom" ? specs[Number(spIdx)] : null;
      if (sp && sp.calcType !== "other") {
        const conv = convertToPresentation(res.singleMin, res.singleMax, res.targetUnit, sp, { dilMl: convertMass(sp.amount, sp.unit, "mg") >= 500 ? 10 : 5 });
        if (conv && !conv.incompat && conv.qtyStr) {
          let vLbl = "≈ " + conv.qtyStr;
          if (sp.calcType === "conc_ml" && sp.dropsPerMl) {
            const gMin = Math.round(conv.qtyMin * sp.dropsPerMl);
            const gMax = Math.round(conv.qtyMax * sp.dropsPerMl);
            vLbl += " (" + (gMin === gMax ? gMin : gMin + "–" + gMax) + " gotas)";
          }
          h += '<span class="calc-vol-pill">' + esc(vLbl) + "</span>";
        }
      }
    }
    h += "</div>";
    return h;
  }

  function renderCalcCardHtml(drug, pt, isNeo) {
    const ctx = state.calcCtx;
    const item = ctx.regKey ? state._calcRegistry[ctx.regKey] : null;
    if (!item || !item.calc) return "";
    if (!pt.hasAny && !ctx.explicitClick) return "";

    const calc = item.calc;
    const isRange = Math.abs(calc.max - calc.min) > 0.0001;
    const targetVal = ctx.targetVal != null ? Math.min(Math.max(ctx.targetVal, calc.min), calc.max) : calc.min;
    const freqOpts = buildFrequencyOptions(calc);
    const activeDpd = ctx.dpdOverride != null ? ctx.dpdOverride : (freqOpts.length ? freqOpts[freqOpts.length - 1].dpd : null);

    const res = computeDoseRange(calc, pt, isRange ? targetVal : null, activeDpd);
    const specs = getCalculableSpecs(drug);
    if (ctx.presKey === null) {
      ctx.presKey = pickDefaultSpecIdx(drug, item.routeTags);
    }
    const activeSpec = getActiveSpec(drug);

    let h = '<div id="calcCard" class="calc-card' + (isNeo ? " is-neo" : "") + '">';
    h += '<div class="calc-card-head">';
    h += '<div class="calc-card-title"><span>¿Cuánto administrar?</span>';
    if (item.source) h += sourceBadgeHtml(item.source);
    h += "</div>";
    h += '<span class="calc-card-sub">' + esc(item.label) + " · Clic en otra fila para cambiar</span>";
    h += "</div>";

    h += '<div class="calc-grid">';
    // Left column: Dosis objetivo
    h += '<div class="calc-col">';
    h += '<span class="calc-sec-lbl">1. Dosis objetivo (' + esc(basisLabel(calc)) + ")</span>";
    if (isRange) {
      const span = calc.max - calc.min;
      const step = span <= 1 ? 0.01 : (span <= 10 ? 0.1 : (span <= 100 ? 0.5 : 1));
      h += '<div class="calc-slider-row">';
      h += '<input id="calcRangeInput" type="range" min="' + calc.min + '" max="' + calc.max + '" step="' + step + '" value="' + targetVal + '" aria-label="Dosis objetivo" />';
      h += '<label class="calc-num-wrap"><input id="calcNumInput" type="number" min="' + calc.min + '" max="' + calc.max + '" step="' + step + '" value="' + fmtNum(targetVal, 3) + '" /><span>' + esc(calc.unit) + "</span></label>";
      h += "</div>";
    } else {
      h += '<div class="calc-extra-row"><strong>' + esc(fmtNum(calc.min, 3) + " " + basisLabel(calc)) + "</strong>";
      if (calc.ivLbl) h += '<span>· ' + esc(calc.ivLbl) + "</span>";
      h += "</div>";
    }

    if (freqOpts.length > 1) {
      h += '<span class="calc-sec-lbl">Frecuencia</span><div class="calc-pills">';
      freqOpts.forEach(function (fo) {
        const act = Math.abs((activeDpd || 0) - fo.dpd) < 0.05;
        h += '<button class="calc-pill-btn' + (isNeo ? " is-neo" : "") + (act ? " is-active" : "") + '" data-calc-dpd="' + fo.dpd + '" type="button">' + esc(fo.label) + "</button>";
      });
      h += "</div>";
    }
    if (calc.maxSingle != null || calc.maxDaily != null) {
      const parts = [];
      if (calc.maxSingle != null) parts.push("Máx/dosis: " + fmtNum(calc.maxSingle) + " " + calc.unit);
      if (calc.maxDaily != null) parts.push("Máx/día: " + fmtNum(calc.maxDaily) + " " + calc.unit);
      h += '<div class="calc-card-sub">' + esc(parts.join(" · ")) + "</div>";
    }
    h += "</div>";

    // Right column: Presentación y resultado
    h += '<div class="calc-col">';
    h += '<span class="calc-sec-lbl">2. Presentación</span><div class="calc-pills">';
    let commShown = 0;
    const activeIdx = ctx.presKey !== "custom" ? Number(ctx.presKey) : -1;
    specs.forEach(function (sp, idx) {
      const act = ctx.presKey === String(idx);
      if (!sp.isImss) {
        if (!act && commShown >= 6) return;
        if (idx !== activeIdx || commShown < 6) commShown++;
      }
      const shortLbl = sp.label.length > 52 ? sp.label.slice(0, 50) + "…" : sp.label;
      if (sp.isImss) {
        h += '<button class="calc-pill-btn is-imss' + (act ? " is-active" : "") + '" data-calc-pres="' + idx + '" type="button" title="' + esc(sp.label) + '">' + esc(shortLbl) + "</button>";
      } else {
        h += '<button class="calc-pill-btn is-comm' + (act ? " is-active" : "") + '" data-calc-pres="' + idx + '" type="button" title="' + esc(sp.label + (sp.origin ? " (" + sp.origin + ")" : " (Comercial)")) + '">' + esc(shortLbl) + ' <span class="calc-pill-tag">Com.</span></button>';
      }
    });
    h += '<button class="calc-pill-btn calc-pill-custom' + (ctx.presKey === "custom" ? " is-active" : "") + '" data-calc-pres="custom" type="button">+ Otra presentación</button>';
    h += "</div>";

    // Contextual inputs (powder vial dilution / infusion bag / custom presentation)
    if (res && res.isInfusion && ctx.presKey !== "custom") {
      h += '<div class="calc-extra-row"><span>Bomba IV:</span>';
      h += '<input id="calcInfAmt" type="number" min="0.01" step="any" value="' + esc(ctx.infAmt) + '" aria-label="Cantidad en bolsa" />';
      h += '<select id="calcInfUnit"><option value="mg"' + (ctx.infUnit === "mg" ? " selected" : "") + '>mg</option><option value="mcg"' + (ctx.infUnit === "mcg" ? " selected" : "") + '>mcg</option><option value="g"' + (ctx.infUnit === "g" ? " selected" : "") + '>g</option></select>';
      h += '<span>en</span><input id="calcInfVol" type="number" min="1" step="1" value="' + esc(ctx.infVolMl) + '" aria-label="Volumen en mL" /><span>mL</span></div>';
    } else if (activeSpec && activeSpec.calcType === "powder_vial") {
      const dilVal = Number(ctx.dilMl) || 10;
      const conc = activeSpec.amount / dilVal;
      h += '<div class="calc-extra-row"><span>Dilución del vial:</span>';
      h += '<input id="calcDilMl" type="number" min="0.5" max="250" step="0.5" value="' + esc(dilVal) + '" aria-label="Volumen de dilución en mL" /><span>mL</span>';
      h += '<span>→ <strong>' + esc(fmtNum(conc, 2) + " " + activeSpec.unit + "/mL") + "</strong></span></div>";
    } else if (ctx.presKey === "custom") {
      h += '<div class="calc-extra-row">';
      h += '<select id="calcCustomType">';
      h += '<option value="conc_ml"' + (ctx.customType === "conc_ml" ? " selected" : "") + '>Líquido</option>';
      h += '<option value="solid_unit"' + (ctx.customType === "solid_unit" ? " selected" : "") + '>Tableta/Cáp.</option>';
      h += '<option value="infusion"' + (ctx.customType === "infusion" ? " selected" : "") + '>Infusión mL/h</option>';
      h += "</select>";
      h += '<input id="calcCustomAmt" type="number" min="0.01" step="any" value="' + esc(ctx.customAmt) + '" aria-label="Cantidad por presentación" />';
      h += '<select id="calcCustomUnit"><option value="mg"' + (ctx.customUnit === "mg" ? " selected" : "") + '>mg</option><option value="mcg"' + (ctx.customUnit === "mcg" ? " selected" : "") + '>mcg</option><option value="g"' + (ctx.customUnit === "g" ? " selected" : "") + '>g</option><option value="UI"' + (ctx.customUnit === "UI" ? " selected" : "") + '>UI</option></select>';
      if (ctx.customType !== "solid_unit") {
        h += '<span>en</span><input id="calcCustomVol" type="number" min="0.1" step="any" value="' + esc(ctx.customVolMl) + '" aria-label="Volumen en mL" /><span>mL</span>';
      }
      if (ctx.customType === "conc_ml" && Number(ctx.customVolMl) === 1) {
        h += '<input id="calcCustomDrops" type="number" min="1" max="100" step="1" value="' + esc(ctx.customDropsPerMl) + '" title="Gotas por mL" /><span>gts/mL</span>';
      }
      h += "</div>";
    }

    // Hero result readout
    if (!res || res.needs) {
      h += '<div class="calc-hero-result is-warn"><div class="calc-hero-block"><span class="calc-hero-k">Falta dato</span><span class="calc-hero-v is-dose">Ingresa ' + esc(res ? res.needs : "peso") + " arriba</span></div></div>";
    } else if (res.isInfusion) {
      const infSpec = ctx.presKey === "custom"
        ? { amount: Number(ctx.customAmt) || 0, unit: ctx.customUnit || "mg" }
        : { amount: Number(ctx.infAmt) || 0, unit: ctx.infUnit || "mg" };
      const infVol = ctx.presKey === "custom" ? (Number(ctx.customVolMl) || 50) : (Number(ctx.infVolMl) || 50);
      const convInf = convertToPresentation(res.rateHrMin, res.rateHrMax, res.targetUnit, infSpec, { isInfusion: true, infVolMl: infVol });
      h += '<div class="calc-hero-result">';
      h += '<div class="calc-hero-block"><span class="calc-hero-k">Velocidad</span><span class="calc-hero-v is-dose">' + esc(fmtRange(res.rateMin, res.rateMax, res.rateUnit)) + '</span><span class="calc-hero-sub">' + esc(fmtRange(res.rateHrMin, res.rateHrMax, res.targetUnit + "/h")) + "</span></div>";
      if (convInf && !convInf.incompat) {
        h += '<div class="calc-hero-block"><span class="calc-hero-k">Bomba de infusión</span><span class="calc-hero-v">' + esc(convInf.qtyStr) + '</span><span class="calc-hero-sub">' + esc(convInf.subStr) + "</span></div>";
      }
      h += "</div>";
      if (convInf && convInf.warns && convInf.warns.length) {
        h += convInf.warns.map(function (w) { return '<div class="calc-warn-line">⚠ ' + esc(w) + "</div>"; }).join("");
      }
    } else {
      const conv = convertToPresentation(res.singleMin, res.singleMax, res.targetUnit, activeSpec, { dilMl: ctx.dilMl });
      const hasWarn = Boolean(res.cappedSingle || res.cappedDaily || (conv && conv.warns && conv.warns.length));
      h += '<div class="calc-hero-result' + (hasWarn ? " is-warn" : "") + '">';
      h += '<div class="calc-hero-block"><span class="calc-hero-k">Dosis por toma</span><span class="calc-hero-v is-dose">' + esc(fmtRange(res.singleMin, res.singleMax, res.targetUnit) + (res.ivLbl ? " " + res.ivLbl : "")) + "</span>";
      if (res.dailyMax > 0 && !res.isSingle && res.dpdMax > 1) {
        h += '<span class="calc-hero-sub">Total diario: ' + esc(fmtRange(res.dailyMin, res.dailyMax, res.targetUnit) + "/día") + "</span>";
      }
      h += "</div>";
      if (conv && !conv.incompat) {
        h += '<div class="calc-hero-block"><span class="calc-hero-k">Administrar por toma</span><span class="calc-hero-v">' + esc(conv.qtyStr) + '</span><span class="calc-hero-sub">' + esc(conv.subStr) + "</span></div>";
      } else if (conv && conv.incompat) {
        h += '<div class="calc-hero-block"><span class="calc-hero-k">Conversión</span><span class="calc-hero-sub">' + esc(conv.warns[0]) + "</span></div>";
      } else {
        h += '<div class="calc-hero-block"><span class="calc-hero-k">Presentación</span><span class="calc-hero-sub">Pulsa "+ Otra presentación"</span></div>';
      }
      h += "</div>";

      const allWarns = [];
      if (res.cappedSingle) allWarns.push("Dosis limitada al tope máximo por toma (" + fmtNum(calc.maxSingle) + " " + calc.unit + ").");
      if (res.cappedDaily) allWarns.push("Dosis limitada al tope máximo diario (" + fmtNum(calc.maxDaily) + " " + calc.unit + "/día).");
      if (conv && !conv.incompat && conv.warns && conv.warns.length) {
        conv.warns.forEach(function (w) { allWarns.push(w); });
      }
      allWarns.forEach(function (w) {
        h += '<div class="calc-warn-line">⚠ ' + esc(w) + "</div>";
      });
    }

    h += "</div></div>";
    h += '<div class="calc-disclaimer">Cálculo orientativo. Verificar peso, edad, función renal/hepática y presentación disponible antes de administrar.</div>';
    h += "</div>";
    return h;
  }

  function renderDosingGroups(groups, isNeo, drug, pt, keyPrefix, preferredKeys) {
    let regCounter = 0;
    const html = (groups || []).map(function (g) {
      let h = '<div class="dose-group-card' + (isNeo ? " is-neo" : "") + '">';
      h += '<div class="dose-group-head"><span>' + esc(g.indication) + "</span></div>";
      h += '<table class="dose-table"><tbody>';
      (g.regimens || []).forEach(function (r) {
        const regKey = keyPrefix + "_" + (regCounter++);
        if (r.calc) {
          state._calcRegistry[regKey] = {
            key: regKey,
            label: g.indication + (r.ageGroup ? " · " + r.ageGroup : ""),
            calc: r.calc,
            routeTags: r.routeTags || [],
            source: (r.sources && r.sources[0]) || ""
          };
          preferredKeys.push(regKey);
        }
        const isSel = Boolean(r.calc && state.calcCtx.regKey === regKey);
        const cls = (r.calc ? "is-calc-row" : "") + (isSel ? " is-calc-selected" : "");
        h += '<tr class="' + cls.trim() + '"' + (r.calc ? ' data-calc-key="' + esc(regKey) + '"' : "") + ">";
        h += '<td class="col-pop"><span class="pop-label">' + esc(r.ageGroup || "Pediatría") + "</span>";
        if (r.route) h += '<span class="route-pill">' + esc(r.route) + "</span>";
        h += "</td>";
        h += '<td class="col-dose"><span class="dose-value">' + esc(r.dose) + "</span>";
        if (r.calc) h += renderInlineCalcHtml(r.calc, r.routeTags, drug, pt, isNeo);
        h += "</td>";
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
    return html;
  }

  function filterGroupsForPatient(groups, pt) {
    if (!pt.hasAny || !state.patient.onlyApplicable) {
      let total = 0;
      let nonMatch = 0;
      (groups || []).forEach(function (g) {
        (g.regimens || []).forEach(function (r) {
          total++;
          if (!matchesPatient(r.elig, pt)) nonMatch++;
        });
      });
      return { groups: groups || [], total: total, shown: total, hidden: 0, nonMatch: nonMatch, fallback: false };
    }
    const out = [];
    let total = 0;
    let shown = 0;
    (groups || []).forEach(function (g) {
      const kept = [];
      (g.regimens || []).forEach(function (r) {
        total++;
        if (matchesPatient(r.elig, pt)) {
          kept.push(r);
          shown++;
        }
      });
      if (kept.length) out.push({ indication: g.indication, regimens: kept });
    });
    if (total > 0 && shown === 0) {
      return { groups: groups || [], total: total, shown: total, hidden: 0, nonMatch: total, fallback: true };
    }
    return { groups: out, total: total, shown: shown, hidden: total - shown, nonMatch: total - shown, fallback: false };
  }

  function renderFilterBanner(stats, pt, isNeo) {
    if (!pt.hasAny) return "";
    if (stats.fallback) {
      return '<div class="filter-banner is-warn"><span>Ningún esquema coincide exactamente con los datos ingresados (' + esc(formatPatientSummary(state.mode)) + ") — mostrando referencia completa (" + stats.total + ").</span></div>";
    }
    if (state.patient.onlyApplicable && stats.hidden > 0) {
      return '<div class="filter-banner' + (isNeo ? " is-neo" : "") + '"><span>Mostrando ' + stats.shown + " de " + stats.total + " esquemas aplicables (" + esc(formatPatientSummary(state.mode)) + ") · " + stats.hidden + ' omitidos por edad/peso.</span><button id="toggleApplicableInlineBtn" class="filter-banner-btn" type="button">Ver todos</button></div>';
    }
    if (!state.patient.onlyApplicable && stats.nonMatch > 0) {
      return '<div class="filter-banner' + (isNeo ? " is-neo" : "") + '"><span>Mostrando todos los ' + stats.total + " esquemas (" + stats.nonMatch + ' fuera de rango).</span><button id="toggleApplicableInlineBtn" class="filter-banner-btn" type="button">Filtrar aplicables</button></div>';
    }
    return "";
  }

  function renderGenericTable(tb, opts) {
    const o = opts || {};
    const pt = o.pt || null;
    const drug = o.drug || null;
    const hasMeta = Boolean(tb.rowMeta && tb.rowMeta.length === (tb.rows || []).length);
    const showCalcCol = Boolean(o.isNeo && hasMeta && pt && pt.weightKg !== null && tb.rowMeta.some(function (m) { return m && m.calc; }));

    let rowsToRender = [];
    let matchCount = 0;
    (tb.rows || []).forEach(function (rw, i) {
      const m = hasMeta ? (tb.rowMeta[i] || {}) : {};
      const matched = pt && pt.hasAny && hasMeta ? matchesPatient(m.elig, pt) : true;
      if (matched) matchCount++;
      rowsToRender.push({ rw: rw, meta: m, idx: i, matched: matched });
    });

    const willFilter = Boolean(o.isNeo && pt && pt.hasAny && state.patient.onlyApplicable && hasMeta && matchCount > 0 && matchCount < rowsToRender.length);
    const activeRows = willFilter ? rowsToRender.filter(function (x) { return x.matched; }) : rowsToRender;

    let h = "";
    if (tb.title) h += '<p class="table-title">' + esc(tb.title) + "</p>";
    h += '<div class="table-wrap"><table class="neofax-table"><thead><tr>';
    (tb.headers || []).forEach(function (hd) { h += "<th>" + esc(hd || " ") + "</th>"; });
    if (showCalcCol) h += "<th>Cálculo (" + esc(fmtNum(pt.weightKg, 2)) + " kg)</th>";
    h += "</tr></thead><tbody>";

    activeRows.forEach(function (item) {
      const m = item.meta;
      let regKey = null;
      if (o.isNeo && m && m.calc && o.preferredKeys) {
        regKey = o.keyPrefix + "_r" + item.idx;
        const lblParts = (item.rw || []).slice(0, 2).filter(Boolean).join(" · ");
        state._calcRegistry[regKey] = {
          key: regKey,
          label: (o.indTitle || "NeoFax") + (lblParts ? " · " + lblParts : ""),
          calc: m.calc,
          routeTags: ["iv", "im"],
          source: "NeoFax 2026"
        };
        if (item.matched) o.preferredKeys.push(regKey);
      }
      const isSel = Boolean(regKey && state.calcCtx.regKey === regKey);
      const trCls = [
        regKey ? "is-neo-calc-row" : "",
        pt && pt.hasAny && hasMeta && m.elig && item.matched ? "neo-row-match" : "",
        isSel ? "is-calc-selected" : ""
      ].filter(Boolean).join(" ");

      h += '<tr' + (trCls ? ' class="' + trCls + '"' : "") + (regKey ? ' data-calc-key="' + esc(regKey) + '"' : "") + ">";
      item.rw.forEach(function (cell) { h += "<td>" + esc(cell || "—") + "</td>"; });
      if (showCalcCol) {
        if (m && m.calc) {
          const r = computeDoseRange(m.calc, pt, null, null);
          let cTxt = r && !r.needs ? fmtRange(r.singleMin, r.singleMax, r.targetUnit) + (r.ivLbl ? " " + r.ivLbl : "") : "—";
          if (r && !r.needs && !r.isInfusion) {
            const spIdx = pickDefaultSpecIdx(drug, ["iv", "im"]);
            const sp = spIdx !== "custom" ? getCalculableSpecs(drug)[Number(spIdx)] : null;
            if (sp) {
              const cv = convertToPresentation(r.singleMin, r.singleMax, r.targetUnit, sp, { dilMl: convertMass(sp.amount, sp.unit, "mg") >= 500 ? 10 : 5 });
              if (cv && !cv.incompat && cv.qtyStr) cTxt += " ≈ " + cv.qtyStr;
            }
          }
          h += '<td><span class="calc-dose-pill is-neo">' + esc(cTxt) + "</span></td>";
        } else {
          h += "<td>—</td>";
        }
      }
      h += "</tr>";
    });
    h += "</tbody></table></div>";
    if (tb.footnote) h += '<p class="table-footnote">' + esc(tb.footnote) + "</p>";
    return { html: h, total: rowsToRender.length, shown: activeRows.length, hidden: rowsToRender.length - activeRows.length, nonMatch: rowsToRender.length - matchCount, fallback: Boolean(pt && pt.hasAny && state.patient.onlyApplicable && hasMeta && matchCount === 0) };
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

  function renderPediatriaDetail(d, preserveScroll) {
    const ped = d.pediatria;
    if (!ped) { el.detailContent.innerHTML = ""; return; }
    const prevScroll = preserveScroll ? el.detailContent.scrollTop : 0;

    ensureCalcCtx(d, "pediatria");
    state._calcRegistry = {};
    const pt = getPatientMetrics("pediatria");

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
        const preferredKeys = [];
        const t1Stats = filterGroupsForPatient(ped.hasTier1 ? ped.tier1Indications : [], pt);
        const t2Stats = filterGroupsForPatient(ped.tier2Indications || [], pt);
        // Combined stats when Tier 1 exists vs Tier 2 only
        const primaryStats = ped.hasTier1 ? t1Stats : t2Stats;

        // First build dosing tables HTML to populate _calcRegistry before rendering #calcCard
        let bodyHtml = "";
        if (ped.dosingPearl) {
          bodyHtml += '<div class="dosing-pearl">' + esc(ped.dosingPearl) + "</div>";
        }
        bodyHtml += renderFilterBanner(primaryStats, pt, false);

        let t1Html = "";
        let t2Html = "";
        if (ped.hasTier1) {
          t1Html = renderDosingGroups(t1Stats.groups, false, d, pt, "t1", preferredKeys);
          (ped.aepTables || []).forEach(function (tb) {
            t1Html += '<div class="card">' + renderGenericTable(tb, { isNeo: false }).html + "</div>";
          });
          const t2Count = t2Stats.shown;
          if (t2Count > 0) {
            const t2Srcs = Array.from(new Set(t2Stats.groups.flatMap(function (g) { return g.regimens.flatMap(function (r) { return r.sources; }); }))).join(" / ");
            const t2PrefTmp = [];
            t2Html += '<details class="tier2-disclosure"><summary>';
            t2Html += '<span>+ Esquemas complementarios · Nivel 2 (' + esc(t2Srcs) + " · " + t2Count + " adicionales no repetidos)</span>";
            t2Html += '<span>Mostrar ▾</span></summary><div class="tier2-body">';
            t2Html += renderDosingGroups(t2Stats.groups, false, d, pt, "t2", t2PrefTmp);
            t2Html += "</div></details>";
            if (!preferredKeys.length) t2PrefTmp.forEach(function (k) { preferredKeys.push(k); });
          }
        } else if (t2Stats.groups.length) {
          t2Html = renderDosingGroups(t2Stats.groups, false, d, pt, "t2", preferredKeys);
        } else {
          bodyHtml += '<div class="card"><p class="card-text">Consultar las pestañas de preparación o seguridad para detalles de administración.</p></div>';
        }

        // Now pick default calculable item & re-render #calcCard ABOVE the dosing tables!
        selectDefaultCalcItem(preferredKeys);
        // If user clicked a row, make sure selected highlight class reflects it
        const calcCardHtml = renderCalcCardHtml(d, pt, false);
        // Rebuild selected row highlight if default changed during this pass
        if (calcCardHtml) {
          const selAttr = 'data-calc-key="' + esc(state.calcCtx.regKey) + '"';
          t1Html = t1Html.replace(/class="is-calc-row is-calc-selected"/g, 'class="is-calc-row"').replace('class="is-calc-row" ' + selAttr, 'class="is-calc-row is-calc-selected" ' + selAttr);
          t2Html = t2Html.replace(/class="is-calc-row is-calc-selected"/g, 'class="is-calc-row"').replace('class="is-calc-row" ' + selAttr, 'class="is-calc-row is-calc-selected" ' + selAttr);
        }

        html += calcCardHtml + bodyHtml + t1Html + t2Html;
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
    el.detailContent.scrollTop = prevScroll;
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

  function renderNeonatologiaDetail(d, preserveScroll) {
    const nf = d.neonatologia;
    if (!nf) { el.detailContent.innerHTML = ""; return; }
    const prevScroll = preserveScroll ? el.detailContent.scrollTop : 0;

    ensureCalcCtx(d, "neonatologia");
    state._calcRegistry = {};
    const pt = getPatientMetrics("neonatologia");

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
      const preferredKeys = [];
      let nfHtml = "";
      let tbTotal = 0, tbShown = 0, tbHidden = 0, tbNonMatch = 0, tbFallback = false;

      (nf.dosingIndications || []).forEach(function (g, gIdx) {
        nfHtml += '<div class="dose-group-card is-neo">';
        nfHtml += '<div class="dose-group-head"><span>' + esc(g.indication) + '</span><span class="badge badge-nf">NeoFax</span></div>';
        nfHtml += '<div class="neo-body">';
        (g.tables || []).forEach(function (tb, tIdx) {
          const resTb = renderGenericTable(tb, {
            isNeo: true,
            pt: pt,
            drug: d,
            keyPrefix: "nf_" + gIdx + "_" + tIdx,
            indTitle: g.indication,
            preferredKeys: preferredKeys
          });
          nfHtml += resTb.html;
          if (tb.rowMeta) {
            tbTotal += resTb.total;
            tbShown += resTb.shown;
            tbHidden += resTb.hidden;
            tbNonMatch += resTb.nonMatch;
            if (resTb.fallback) tbFallback = true;
          }
        });
        if ((g.lines || []).length) {
          nfHtml += '<ul class="neo-lines">' + g.lines.map(function (ln) { return "<li>" + esc(ln) + "</li>"; }).join("") + "</ul>";
        }
        nfHtml += "</div></div>";
      });

      const aepNeoStats = filterGroupsForPatient(nf.aepNeonatalIndications || [], pt);
      let aepNeoHtml = "";
      if (aepNeoStats.groups.length) {
        aepNeoHtml = renderDosingGroups(aepNeoStats.groups, false, d, pt, "naep", preferredKeys);
      }

      const t2NeoStats = filterGroupsForPatient(nf.tier2NeonatalIndications || [], pt);
      let t2NeoHtml = "";
      if (t2NeoStats.shown > 0) {
        const tmp = [];
        if ((nf.dosingIndications || []).length || aepNeoStats.groups.length) {
          t2NeoHtml += '<details class="tier2-disclosure"><summary><span>+ Esquemas neonatales complementarios · Nivel 2 (BNFc · ' + t2NeoStats.shown + ' adicionales)</span><span>Mostrar ▾</span></summary><div class="tier2-body">';
          t2NeoHtml += renderDosingGroups(t2NeoStats.groups, false, d, pt, "nt2", tmp);
          t2NeoHtml += "</div></details>";
        } else {
          t2NeoHtml += renderDosingGroups(t2NeoStats.groups, false, d, pt, "nt2", tmp);
        }
        if (!preferredKeys.length) tmp.forEach(function (k) { preferredKeys.push(k); });
      }

      const bannerStats = {
        total: tbTotal + aepNeoStats.total,
        shown: tbShown + aepNeoStats.shown,
        hidden: tbHidden + aepNeoStats.hidden,
        nonMatch: tbNonMatch + aepNeoStats.nonMatch,
        fallback: tbFallback && (aepNeoStats.total === 0 || aepNeoStats.fallback)
      };
      const bannerHtml = bannerStats.total > 0 ? renderFilterBanner(bannerStats, pt, true) : "";

      selectDefaultCalcItem(preferredKeys);
      const calcCardHtml = renderCalcCardHtml(d, pt, true);
      if (calcCardHtml) {
        const selAttr = 'data-calc-key="' + esc(state.calcCtx.regKey) + '"';
        nfHtml = nfHtml.replace(/ is-calc-selected/g, "").replace(selAttr, selAttr).replace(new RegExp('class="([^"]*)" ' + selAttr), function (_m, c) {
          return 'class="' + c + ' is-calc-selected" ' + selAttr;
        });
        aepNeoHtml = aepNeoHtml.replace(/ is-calc-selected/g, "").replace(new RegExp('class="([^"]*)" ' + selAttr), function (_m, c) {
          return 'class="' + c + ' is-calc-selected" ' + selAttr;
        });
      }

      if (!(nf.dosingIndications || []).length && !(nf.aepNeonatalIndications || []).length && !(nf.tier2NeonatalIndications || []).length) {
        html += '<div class="card"><p class="card-text">' + esc(nf.crossRefNote || "Consultar pestañas de preparación o seguridad neonatal.") + "</p></div>";
      } else {
        html += calcCardHtml + bannerHtml + nfHtml + aepNeoHtml + t2NeoHtml;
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
    el.detailContent.scrollTop = prevScroll;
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

  function renderDetail(preserveScroll) {
    el.backBtn.disabled = state.historyStack.length === 0;
    const id = getSelectedId();
    if (!id) {
      el.detailContent.innerHTML = '<div class="card"><p class="card-text">Selecciona un elemento del panel izquierdo.</p></div>';
      return;
    }
    if (state.mode === "pediatria") renderPediatriaDetail(DRUG_BY_ID[id], Boolean(preserveScroll));
    else if (state.mode === "neonatologia") renderNeonatologiaDetail(DRUG_BY_ID[id], Boolean(preserveScroll));
    else renderPathologyDetail(PAT_BY_ID[id]);
  }

  // Surgical refresh of #calcCard ONLY (preserves input focus & scroll position)
  function refreshCalcCardOnly() {
    const existing = document.getElementById("calcCard");
    if (!existing) { renderDetail(true); return; }
    const drug = DRUG_BY_ID[getSelectedId()];
    const pt = getPatientMetrics(state.mode);
    const activeEl = document.activeElement;
    const activeId = activeEl ? activeEl.id : null;
    const selStart = activeEl && typeof activeEl.selectionStart === "number" ? activeEl.selectionStart : null;
    const tmp = document.createElement("div");
    tmp.innerHTML = renderCalcCardHtml(drug, pt, state.mode === "neonatologia");
    if (tmp.firstChild) {
      existing.replaceWith(tmp.firstChild);
      if (activeId) {
        const next = document.getElementById(activeId);
        if (next) {
          next.focus();
          if (selStart !== null && next.type === "text") {
            try { next.setSelectionRange(selStart, selStart); } catch (_e) {}
          }
        }
      }
    }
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
    syncPatientInputs();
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

  function onPatientFieldChange(refreshMosteller) {
    if (refreshMosteller) recomputeMosteller();
    savePatient();
    syncPatientInputs();
    // Reset default regimen selection if current one no longer matches filter
    state.calcCtx.regKey = null;
    renderDetail(true);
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

    // Patient Bar bindings (v4.0)
    el.ptWeightKg.addEventListener("input", function () {
      state.patient.weightKg = parsePosNum(el.ptWeightKg.value);
      if (state.patient.heightCm) state.patient.bsaAuto = true;
      onPatientFieldChange(true);
    });
    el.ptAgeVal.addEventListener("input", function () {
      state.patient.ageVal = parsePosNum(el.ptAgeVal.value);
      onPatientFieldChange(false);
    });
    el.ptAgeUnit.addEventListener("change", function () {
      state.patient.ageUnit = el.ptAgeUnit.value;
      onPatientFieldChange(false);
    });
    el.ptHeightCm.addEventListener("input", function () {
      state.patient.heightCm = parsePosNum(el.ptHeightCm.value);
      state.patient.bsaAuto = true;
      onPatientFieldChange(true);
    });
    el.ptBsaM2.addEventListener("input", function () {
      const v = parsePosNum(el.ptBsaM2.value);
      state.patient.bsaM2 = v;
      state.patient.bsaAuto = false;
      onPatientFieldChange(false);
    });
    el.ptNeoWeightVal.addEventListener("input", function () {
      state.patient.neoWeightVal = parsePosNum(el.ptNeoWeightVal.value);
      onPatientFieldChange(false);
    });
    el.ptNeoWeightUnit.addEventListener("change", function () {
      state.patient.neoWeightUnit = el.ptNeoWeightUnit.value;
      onPatientFieldChange(false);
    });
    el.ptPmaWks.addEventListener("input", function () {
      state.patient.pmaWks = parsePosNum(el.ptPmaWks.value);
      onPatientFieldChange(false);
    });
    el.ptPnaDays.addEventListener("input", function () {
      state.patient.pnaDays = parsePosNum(el.ptPnaDays.value);
      onPatientFieldChange(false);
    });
    el.ptOnlyApplicable.addEventListener("change", function () {
      state.patient.onlyApplicable = el.ptOnlyApplicable.checked;
      onPatientFieldChange(false);
    });
    el.ptClearBtn.addEventListener("click", function () {
      const p = state.patient;
      if (state.mode === "neonatologia") {
        p.neoWeightVal = null; p.pmaWks = null; p.pnaDays = null;
      } else {
        p.weightKg = null; p.ageVal = null; p.heightCm = null; p.bsaM2 = null; p.bsaAuto = false;
      }
      state.calcCtx.regKey = null;
      state.calcCtx.explicitClick = false;
      savePatient();
      syncPatientInputs();
      renderDetail(true);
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

    // Delegated clicks inside detail pane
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
      if (navBtn) { navigateTo(navBtn.dataset.navMode, navBtn.dataset.navId); return; }

      if (ev.target.id === "toggleApplicableInlineBtn") {
        state.patient.onlyApplicable = !state.patient.onlyApplicable;
        savePatient();
        syncPatientInputs();
        renderDetail(true);
        return;
      }

      const commToggleBtn = ev.target.closest("[data-toggle-comm]");
      if (commToggleBtn) {
        const curId = getSelectedId();
        state._expandedCommDrugId = (state._expandedCommDrugId === curId) ? null : curId;
        renderDetail(true);
        return;
      }

      const dpdBtn = ev.target.closest("[data-calc-dpd]");
      if (dpdBtn) {
        state.calcCtx.dpdOverride = Number(dpdBtn.dataset.calcDpd);
        refreshCalcCardOnly();
        return;
      }

      const presBtn = ev.target.closest("[data-calc-pres]");
      if (presBtn) {
        state.calcCtx.presKey = presBtn.dataset.calcPres;
        refreshCalcCardOnly();
        return;
      }

      const calcRow = ev.target.closest("tr[data-calc-key]");
      if (calcRow && !ev.target.closest("button")) {
        const k = calcRow.dataset.calcKey;
        const item = state._calcRegistry[k];
        if (item) {
          state.calcCtx.regKey = k;
          state.calcCtx.explicitClick = true;
          state.calcCtx.targetVal = item.calc.min;
          state.calcCtx.dpdOverride = null;
          state.calcCtx.presKey = pickDefaultSpecIdx(DRUG_BY_ID[getSelectedId()], item.routeTags);
          renderDetail(true);
        }
      }
    });

    // Delegated inputs inside #calcCard
    el.detailContent.addEventListener("input", function (ev) {
      const id = ev.target.id;
      if (id === "calcRangeInput" || id === "calcNumInput") {
        const v = parsePosNum(ev.target.value);
        if (v !== null) {
          state.calcCtx.targetVal = v;
          const other = document.getElementById(id === "calcRangeInput" ? "calcNumInput" : "calcRangeInput");
          if (other) other.value = id === "calcRangeInput" ? fmtNum(v, 3) : String(v);
          refreshCalcCardOnly();
        }
      } else if (id === "calcDilMl") {
        const v = parsePosNum(ev.target.value);
        if (v && v > 0) { state.calcCtx.dilMl = v; refreshCalcCardOnly(); }
      } else if (id === "calcInfAmt") {
        const v = parsePosNum(ev.target.value);
        if (v && v > 0) { state.calcCtx.infAmt = v; refreshCalcCardOnly(); }
      } else if (id === "calcInfVol") {
        const v = parsePosNum(ev.target.value);
        if (v && v > 0) { state.calcCtx.infVolMl = v; refreshCalcCardOnly(); }
      } else if (id === "calcCustomAmt") {
        const v = parsePosNum(ev.target.value);
        if (v && v > 0) { state.calcCtx.customAmt = v; refreshCalcCardOnly(); }
      } else if (id === "calcCustomVol") {
        const v = parsePosNum(ev.target.value);
        if (v && v > 0) { state.calcCtx.customVolMl = v; refreshCalcCardOnly(); }
      } else if (id === "calcCustomDrops") {
        const v = parsePosNum(ev.target.value);
        if (v && v > 0) { state.calcCtx.customDropsPerMl = v; refreshCalcCardOnly(); }
      }
    });

    el.detailContent.addEventListener("change", function (ev) {
      const id = ev.target.id;
      if (id === "calcInfUnit") { state.calcCtx.infUnit = ev.target.value; refreshCalcCardOnly(); }
      else if (id === "calcCustomType") {
        state.calcCtx.customType = ev.target.value;
        if (ev.target.value === "infusion" && state.calcCtx.customVolMl < 10) state.calcCtx.customVolMl = 50;
        refreshCalcCardOnly();
      } else if (id === "calcCustomUnit") { state.calcCtx.customUnit = ev.target.value; refreshCalcCardOnly(); }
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

  function clearAllPatient() {
    state.patient.weightKg = null;
    state.patient.ageVal = null;
    state.patient.ageUnit = "years";
    state.patient.heightCm = null;
    state.patient.bsaM2 = null;
    state.patient.bsaAuto = false;
    state.patient.neoWeightVal = null;
    state.patient.neoWeightUnit = "kg";
    state.patient.pmaWks = null;
    state.patient.pnaDays = null;
    state.patient.onlyApplicable = true;
    state.calcCtx.regKey = null;
    state.calcCtx.explicitClick = false;
    syncPatientInputs();
  }

  function runSelfTest() {
    const checks = [];
    function check(name, pass, detail) { checks.push({ name: name, pass: Boolean(pass), detail: String(detail || "") }); }
    function setVal(inputEl, val) {
      inputEl.value = String(val);
      inputEl.dispatchEvent(new Event("input", { bubbles: true }));
    }

    const md = DATA.metadata.drugs || {};
    check("all5Sources", md.aepMapped >= 750 && md.hl24Mapped === 443 && md.neofax2026Monographs === 336 && md.bnfcMapped >= 1000 && md.taketomo14Mapped === 796,
      "aep=" + md.aepMapped + ",hl=" + md.hl24Mapped + ",nf=" + md.neofax2026Monographs + ",bnf=" + md.bnfcMapped + ",tk=" + md.taketomo14Mapped);

    check("authorshipMateoOchoa", (document.body.textContent || "").includes("Mateo Ochoa"), "found in DOM");

    // Baseline v3.0 checks (no patient data yet)
    clearAllPatient();
    switchMode("pediatria");
    el.searchInput.value = "Amoxicilina";
    el.searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    const amoxCard = el.detailContent.querySelector(".dose-group-card");
    const amoxTop = amoxCard ? Math.round(amoxCard.getBoundingClientRect().top) : 9999;
    check("amoxicilinaAboveFoldNoCodes",
      amoxCard && amoxTop < 520 && (el.detailContent.textContent || "").includes("AEP") && (el.detailContent.textContent || "").includes("IMSS:") && !/\b0[14]0\.000\./.test(el.detailContent.textContent || ""),
      "top=" + amoxTop + "px");

    // v4.0 Test 1: Amoxicilina 4 años, 16 kg -> filters out Adultos & >40 kg, calculates 400–800 mg/día and suspension mL
    setVal(el.ptWeightKg, 16);
    setVal(el.ptAgeVal, 4);
    el.ptAgeUnit.value = "years";
    el.ptAgeUnit.dispatchEvent(new Event("change", { bubbles: true }));
    const amoxTxt4 = el.detailContent.textContent || "";
    const calcCard1 = document.getElementById("calcCard");
    check("calcAmoxicilina16kg",
      Boolean(calcCard1) && amoxTxt4.includes("400") && amoxTxt4.includes("mL") && !amoxTxt4.includes("Adultos") && !/\b0[14]0\.000\./.test(amoxTxt4),
      calcCard1 ? calcCard1.querySelector(".calc-hero-result").textContent.slice(0, 90) : "no #calcCard");

    // v4.0 Test 2: Paracetamol 4 años, 16 kg gotas + 14 años, 60 kg cap
    el.searchInput.value = "Paracetamol";
    el.searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    const paraTxt4 = el.detailContent.textContent || "";
    const hasGotas = paraTxt4.includes("gotas") && paraTxt4.includes("mL");
    setVal(el.ptWeightKg, 60);
    setVal(el.ptAgeVal, 14);
    const paraTxt14 = el.detailContent.textContent || "";
    const hasCap = /Tope|Máx|1000 mg|4000 mg|650 mg/.test(paraTxt14);
    check("calcParacetamolGotasAndCap", hasGotas && hasCap, "gotas=" + hasGotas + ",cap=" + hasCap);

    // v4.0 Test 3: Ceftriaxona IV 5 años, 18 kg -> 1 g/10 mL
    setVal(el.ptWeightKg, 18);
    setVal(el.ptAgeVal, 5);
    el.searchInput.value = "Ceftriaxona";
    el.searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    const cefHero = document.getElementById("calcCard") ? document.getElementById("calcCard").querySelector(".calc-hero-result").textContent : "";
    check("calcCeftriaxonaIV", cefHero.includes("mL") && Boolean(el.detailContent.querySelector('[data-nav-mode="neonatologia"]')), cefHero.slice(0, 90));

    // v4.0 Test 4: Mosteller BSA 20 kg, 115 cm -> 0.80 m²
    setVal(el.ptWeightKg, 20);
    setVal(el.ptHeightCm, 115);
    check("calcMostellerBSA", state.patient.bsaM2 === 0.8 && el.ptBsaM2.value === "0.80", "bsa=" + state.patient.bsaM2);

    // v4.0 Test 5: Neonatología Gentamicina 32 sem EPM, 4 d EPN, 1.6 kg -> 7.2 mg c/36 h ≈ 0.72 mL
    switchMode("neonatologia");
    setVal(el.ptNeoWeightVal, 1.6);
    setVal(el.ptPmaWks, 32);
    setVal(el.ptPnaDays, 4);
    el.searchInput.value = "Gentamicina";
    el.searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    const neoRows = el.detailContent.querySelectorAll(".neofax-table tbody tr");
    const neoHero = document.getElementById("calcCard") ? document.getElementById("calcCard").querySelector(".calc-hero-result").textContent : "";
    check("calcGentamicinaNeo", neoRows.length === 1 && neoHero.includes("7.2") && neoHero.includes("0.72 mL"), "rows=" + neoRows.length + " | " + neoHero.slice(0, 90));

    // v4.0 Test 6: Custom presentation converter & zero-blank fallback
    const custBtn = el.detailContent.querySelector('[data-calc-pres="custom"]');
    if (custBtn) custBtn.click();
    const custOk = Boolean(document.getElementById("calcCustomType")) && Boolean(document.getElementById("calcCustomAmt"));
    setVal(el.ptPmaWks, 22);
    setVal(el.ptPnaDays, 150);
    const nonBlank = el.detailContent.querySelectorAll(".neofax-table tbody tr").length > 0;
    check("calcCustomPresentationAndZeroBlank", custOk && nonBlank, "custom=" + custOk + ",nonBlank=" + nonBlank);

    // Neo Compat Y-site tab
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

    // Pathologies SHU & no codes
    el.resetFiltersBtn.click();
    el.searchInput.value = "esquistocitos";
    el.searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    const shu = state.filteredItems[0];
    const txTab = el.detailContent.querySelector('[data-inner-tab="treatment"]');
    if (txTab) txTab.click();
    check("pathologySHUAndNoCodes", shu && shu.id === "pat-sindrome-hemolitico-uremico" && !/\b0[14]0\.000\./.test(el.detailContent.textContent || ""), shu && shu.name);

    // v5.0 Test 1: Recaptured AEP core antibiotics (Cefotaxima, Ceftazidima, Cefuroxima)
    clearAllPatient();
    switchMode("pediatria");
    const aepCheckResults = [];
    ["Cefotaxima", "Ceftazidima", "Cefuroxima"].forEach(function (nm) {
      el.searchInput.value = nm;
      el.searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      const txt = el.detailContent.textContent || "";
      aepCheckResults.push(nm + "=" + (txt.includes("AEP") && /\b\d+(?:[.,]\d+)?\s*mg\/kg\b/i.test(txt)));
    });
    check("recapturedAepCoreAntibiotics",
      aepCheckResults.every(function (x) { return x.endsWith("=true"); }),
      aepCheckResults.join(", "));

    // v5.0 Test 2: Recaptured HL 24 Vancomicina & Azitromicina
    el.searchInput.value = "Vancomicina";
    el.searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    const vancTxt = el.detailContent.textContent || "";
    const vancOk = vancTxt.includes("HL 24") && (vancTxt.includes("15 mg/kg") || vancTxt.includes("20 mg/kg"));
    el.searchInput.value = "Azitromicina";
    el.searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    const azTxt = (el.detailContent.textContent || "").toLowerCase();
    const azOk = azTxt.includes("hl 24") && (azTxt.includes("pertussis") || azTxt.includes("tos ferina")) && (azTxt.includes("fibrosis") || azTxt.includes("cf")) && (azTxt.includes("nac") || azTxt.includes("neumon"));
    check("recapturedHl24VancomicinaAzitromicina", vancOk && azOk, "vanc=" + vancOk + ",az=" + azOk);

    // v5.0 Test 3: Commercial presentations (Paracetamol 160 mg/5 mL & Aciclovir 200 mg/5 mL auto calc)
    el.searchInput.value = "Paracetamol";
    el.searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    const paraCommTxt = el.detailContent.textContent || "";
    const paraCommOk = paraCommTxt.includes("IMSS:") && paraCommTxt.includes("Comercial:") && paraCommTxt.includes("160 mg/5 mL");
    setVal(el.ptWeightKg, 20);
    setVal(el.ptAgeVal, 6);
    el.ptAgeUnit.value = "years";
    el.ptAgeUnit.dispatchEvent(new Event("change", { bubbles: true }));
    el.searchInput.value = "Aciclovir";
    el.searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    const acicCard = document.getElementById("calcCard");
    const acicHero = acicCard ? acicCard.querySelector(".calc-hero-result").textContent : "";
    const acicCommPill = acicCard ? acicCard.querySelector(".calc-pill-btn.is-comm") : null;
    const acicOk = Boolean(acicCommPill) && acicHero.includes("mL") && !document.getElementById("calcCustomAmt");
    check("commercialPresentationsAndCalc", paraCommOk && acicOk, "para=" + paraCommOk + ",acic=" + acicOk + " | " + acicHero.slice(0, 60));

    // Dark mode
    const t0 = document.documentElement.getAttribute("data-theme");
    el.themeBtn.click(); const t1 = document.documentElement.getAttribute("data-theme");
    el.themeBtn.click(); const t2 = document.documentElement.getAttribute("data-theme");
    check("darkModeToggle", t0 !== t1 && t2 === t0, t0 + "->" + t1 + "->" + t2);

    clearAllPatient();
    savePatient();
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

    if (params.get("selftest") !== "1") loadPatient();
    if (params.get("imss") === "1") state.imssOnly = true;

    bindEvents();
    syncInputs();
    syncPatientInputs();
    const m = params.get("mode") || "pediatria";
    switchMode(["pediatria", "neonatologia", "pathologies"].includes(m) ? m : "pediatria");

    if (params.get("selftest") === "1") runSelfTest();
  }

  init();
})();
