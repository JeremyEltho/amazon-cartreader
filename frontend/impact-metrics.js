/**
 * IntentCart — local impact + efficacy (chrome.storage.local).
 * Depends: ReturnRiskEngine.normalizeCartItem, EcoEngine.estimateItemCo2Kg
 */
(function attachIntentCartImpact(global) {
  "use strict";

  const STORAGE_IMPACT = "intentCartImpactStats";
  const STORAGE_EFFICACY = "intentCartEfficacy";
  const STORAGE_SNAPSHOT = "intentCartLineSnapshot";

  const DEFAULT_IMPACT = {
    returnsAvoided: 0,
    co2KgSaved: 0,
    shipmentsPrevented: 0,
    weekStartMs: 0
  };

  const DEFAULT_EFFICACY = {
    warningsShown: 0,
    removedAfterWarning: 0,
    variantChangedAfterWarning: 0,
    dismissed: 0
  };

  function mondayStartMs() {
    const d = new Date();
    const day = d.getDay();
    const diff = (day + 6) % 7;
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - diff);
    return d.getTime();
  }

  function ensureWeek(stats) {
    const start = mondayStartMs();
    if (!stats || stats.weekStartMs !== start) {
      return {
        returnsAvoided: 0,
        co2KgSaved: 0,
        shipmentsPrevented: 0,
        weekStartMs: start
      };
    }
    return stats;
  }

  function lineKeyFor(item, profile) {
    if (!global.ReturnRiskEngine || typeof global.ReturnRiskEngine.normalizeCartItem !== "function") {
      const asin = String(item && item.asin ? item.asin : "").trim();
      const v = String(item && item.variationText ? item.variationText : "").replace(/\s+/g, " ").trim();
      return `${asin}|${v}`;
    }
    const norm = global.ReturnRiskEngine.normalizeCartItem(item, profile || {});
    return `${norm.asin || "unknown"}|${norm.variantSignature || ""}`;
  }

  function moderatePlus(final) {
    if (!final) return false;
    const rl = String(final.risk_level || "").toLowerCase();
    if (rl === "high" || rl === "moderate") return true;
    return Number(final.return_probability || 0) >= 0.45;
  }

  function sizeWarning(final) {
    if (!final) return false;
    const tags = Array.isArray(final.tags) ? final.tags : [];
    return final.primary_reason === "size_mismatch"
      || final.recommended_action === "review_size"
      || tags.includes("size_mismatch");
  }

  function co2ForItem(item, profile) {
    if (global.EcoEngine && typeof global.EcoEngine.estimateItemCo2Kg === "function") {
      let cat = null;
      if (global.ReturnRiskEngine && typeof global.ReturnRiskEngine.normalizeCartItem === "function") {
        const n = global.ReturnRiskEngine.normalizeCartItem(item, profile || {});
        cat = n.category || null;
      }
      return global.EcoEngine.estimateItemCo2Kg(item && item.title, cat);
    }
    return 5;
  }

  /**
   * Compare previous line snapshot to current cart items and attribute removals / variant fixes.
   */
  async function beforeAnalyzed(items, profile) {
    if (!chrome.storage || !chrome.storage.local) return;

    const raw = await chrome.storage.local.get([STORAGE_IMPACT, STORAGE_EFFICACY, STORAGE_SNAPSHOT]);
    let impact = ensureWeek({ ...DEFAULT_IMPACT, ...(raw[STORAGE_IMPACT] || {}) });
    const efficacy = { ...DEFAULT_EFFICACY, ...(raw[STORAGE_EFFICACY] || {}) };
    const snapshot = raw[STORAGE_SNAPSHOT] && typeof raw[STORAGE_SNAPSHOT] === "object"
      ? raw[STORAGE_SNAPSHOT]
      : { lines: {} };

    const prevLines = snapshot.lines && typeof snapshot.lines === "object" ? snapshot.lines : {};
    const currentKeys = new Set((Array.isArray(items) ? items : []).map((it) => lineKeyFor(it, profile)));

    const newByAsin = new Map();
    for (const it of items || []) {
      const asin = String(it && it.asin ? it.asin : "").trim().toUpperCase();
      if (!asin) continue;
      if (!newByAsin.has(asin)) newByAsin.set(asin, []);
      newByAsin.get(asin).push(it);
    }

    for (const key of Object.keys(prevLines)) {
      if (currentKeys.has(key)) continue;

      const prev = prevLines[key];
      if (!prev || !prev.warned) continue;

      const asin = String(prev.asin || "").trim().toUpperCase();
      const stillHasAsin = Boolean(asin && newByAsin.has(asin));

      if (stillHasAsin) {
        const candidates = newByAsin.get(asin) || [];
        const differentLine = candidates.some((it) => lineKeyFor(it, profile) !== key);
        if (differentLine && prev.sizeWarn) {
          efficacy.variantChangedAfterWarning += 1;
          impact.returnsAvoided += 1;
          impact.co2KgSaved += Number(prev.co2Kg) || co2ForItem({ title: prev.title, asin: prev.asin }, profile);
          impact.shipmentsPrevented += 1;
        }
        continue;
      }

      efficacy.removedAfterWarning += 1;
      impact.returnsAvoided += 1;
      impact.co2KgSaved += Number(prev.co2Kg) || co2ForItem({ title: prev.title, asin: prev.asin }, profile);
      impact.shipmentsPrevented += 1;
    }

    await chrome.storage.local.set({
      [STORAGE_IMPACT]: impact,
      [STORAGE_EFFICACY]: efficacy
    });
  }

  /**
   * Refresh line snapshot and bump warningsShown once per distinct analysis run.
   */
  async function afterAnalyzed(items, analyses, profile, analysisKey, previousAnalysisKey) {
    if (!chrome.storage || !chrome.storage.local) return;

    const raw = await chrome.storage.local.get([STORAGE_IMPACT, STORAGE_EFFICACY, STORAGE_SNAPSHOT]);
    let impact = ensureWeek({ ...DEFAULT_IMPACT, ...(raw[STORAGE_IMPACT] || {}) });
    const efficacy = { ...DEFAULT_EFFICACY, ...(raw[STORAGE_EFFICACY] || {}) };

    const lines = {};
    const list = Array.isArray(items) ? items : [];
    const ans = Array.isArray(analyses) ? analyses : [];

    let warnedCount = 0;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const analysis = ans[i];
      const final = analysis && analysis.final ? analysis.final : null;
      const warned = moderatePlus(final);
      const sw = sizeWarning(final);
      const key = lineKeyFor(item, profile);
      lines[key] = {
        warned,
        sizeWarn: sw,
        asin: String(item.asin || "").trim(),
        title: String(item.title || ""),
        co2Kg: co2ForItem(item, profile)
      };
      if (warned) warnedCount += 1;
    }

    if (analysisKey && analysisKey !== previousAnalysisKey && warnedCount > 0) {
      efficacy.warningsShown += warnedCount;
    }

    await chrome.storage.local.set({
      [STORAGE_IMPACT]: impact,
      [STORAGE_EFFICACY]: efficacy,
      [STORAGE_SNAPSHOT]: { lines, updatedAt: Date.now() }
    });

    global.__intentCartLastAnalysisKey = analysisKey || "";
    return { warnedCount };
  }

  async function recordDismiss() {
    if (!chrome.storage || !chrome.storage.local) return;
    const raw = await chrome.storage.local.get(STORAGE_EFFICACY);
    const efficacy = { ...DEFAULT_EFFICACY, ...(raw[STORAGE_EFFICACY] || {}) };
    efficacy.dismissed += 1;
    await chrome.storage.local.set({ [STORAGE_EFFICACY]: efficacy });
  }

  function updateCheckoutRiskFlag(analyses) {
    const ans = Array.isArray(analyses) ? analyses : [];
    const any = ans.some((a) => moderatePlus(a && a.final));
    global.__intentCartHasModeratePlusRisk = Boolean(any);
  }

  global.IntentCartImpact = {
    lineKeyFor,
    beforeAnalyzed,
    afterAnalyzed,
    recordDismiss,
    updateCheckoutRiskFlag,
    moderatePlus,
    STORAGE_KEYS: {
      impact: STORAGE_IMPACT,
      efficacy: STORAGE_EFFICACY,
      snapshot: STORAGE_SNAPSHOT
    }
  };
})(typeof window !== "undefined" ? window : self);
