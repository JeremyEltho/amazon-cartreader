// eco-engine.js — EcoCart sustainability engine + Gemini AI recommendations
// Exported as window.EcoEngine
// Depends: shared-gemini-config.js (INTENTCART_GEMINI_MODEL_CANDIDATES)

(function () {
  "use strict";

  const root = typeof globalThis !== "undefined" ? globalThis : typeof window !== "undefined" ? window : self;

  const GEMINI_MODEL_CANDIDATES = Array.isArray(
    root && root.INTENTCART_GEMINI_MODEL_CANDIDATES
  )
    ? Array.from(root.INTENTCART_GEMINI_MODEL_CANDIDATES)
    : ["gemini-2.5-flash-lite", "gemini-2.5-flash"];

  // kg CO2e per item, by category (lifecycle assessment averages)
  const CO2_BY_CATEGORY = {
    electronics: 65,
    shoes: 10,
    apparel: 9,
    household: 8,
    skincare: 3,
    supplements: 3,
    "protein powder": 4,
    "protein bars": 2,
    haircare: 3,
    beverages: 2,
    books: 1.5,
    default: 5
  };

  // Estimated lbs of landfill waste per returned item (most returns are liquidated/destroyed)
  const RETURN_WASTE_LBS = {
    electronics: 2.5,
    shoes: 2,
    apparel: 1,
    household: 3,
    default: 1.5
  };

  const RETURN_SHIPPING_CO2_KG = 0.5;

  // ── Category inference ──────────────────────────────────────────────────────

  function inferCategory(title, explicit) {
    if (explicit && explicit !== "unknown" && explicit !== "other") {
      return explicit.toLowerCase().trim();
    }

    if (!title) {
      return null;
    }

    const t = title.toLowerCase();

    if (/\b(laptop|phone|tablet|monitor|headphone|earbud|speaker|charger|cable|keyboard|mouse|camera|tv|television|router|printer)\b/.test(t)) return "electronics";
    if (/\b(shoe|sneaker|boot|sandal|heel|loafer|slipper|cleat)\b/.test(t)) return "shoes";
    if (/\b(shirt|pant|dress|jacket|coat|jeans|shorts|sock|underwear|sweater|hoodie|legging|apparel|clothing)\b/.test(t)) return "apparel";
    if (/\b(protein powder|whey|casein|mass gainer)\b/.test(t)) return "protein powder";
    if (/\b(protein bar|energy bar|snack bar)\b/.test(t)) return "protein bars";
    if (/\b(supplement|vitamin|probiotic|omega|collagen|creatine)\b/.test(t)) return "supplements";
    if (/\b(shampoo|conditioner)\b/.test(t)) return "haircare";
    if (/\b(moisturizer|serum|cleanser|sunscreen|skincare)\b/.test(t)) return "skincare";
    if (/\b(water|juice|coffee|tea|beverage)\b/.test(t)) return "beverages";
    if (/\b(book|novel|textbook|paperback)\b/.test(t)) return "books";
    if (/\b(cleaner|detergent|soap|towel|sheet|pillow|organizer|storage)\b/.test(t)) return "household";

    return null;
  }

  function getCo2(category) {
    if (!category) return CO2_BY_CATEGORY.default;
    const k = category.toLowerCase();
    for (const [key, val] of Object.entries(CO2_BY_CATEGORY)) {
      if (k.includes(key)) return val;
    }
    return CO2_BY_CATEGORY.default;
  }

  function getWaste(category) {
    if (!category) return RETURN_WASTE_LBS.default;
    const k = category.toLowerCase();
    for (const [key, val] of Object.entries(RETURN_WASTE_LBS)) {
      if (k.includes(key)) return val;
    }
    return RETURN_WASTE_LBS.default;
  }

  // ── computeEcoStats ─────────────────────────────────────────────────────────

  function computeEcoStats(records) {
    if (!Array.isArray(records) || !records.length) {
      return null;
    }

    let lifetimeCo2Kg = 0;
    let returnCount = 0;
    let returnWasteLbs = 0;
    let returnCo2Kg = 0;
    let totalItems = 0;

    const categoryTotals = {};
    const returnsByCategory = {};
    const monthlyTotals = {};

    for (const record of records) {
      const qty = Math.max(1, Number(record.quantity) || 1);
      const category = inferCategory(record.productTitle, record.category);
      const co2 = getCo2(category) * qty;
      const catKey = category || "other";

      lifetimeCo2Kg += co2;
      totalItems += qty;

      if (!categoryTotals[catKey]) categoryTotals[catKey] = { co2Kg: 0, count: 0 };
      categoryTotals[catKey].co2Kg += co2;
      categoryTotals[catKey].count += qty;

      if (!returnsByCategory[catKey]) returnsByCategory[catKey] = { total: 0, returned: 0 };
      returnsByCategory[catKey].total += qty;

      if (record.returned) {
        returnCount += qty;
        returnWasteLbs += getWaste(category) * qty;
        returnCo2Kg += RETURN_SHIPPING_CO2_KG * qty;
        returnsByCategory[catKey].returned += qty;
      }

      const d = record.orderDate ? new Date(record.orderDate) : null;
      if (d && !isNaN(d)) {
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        monthlyTotals[key] = (monthlyTotals[key] || 0) + co2;
      }
    }

    const categoryBreakdown = Object.entries(categoryTotals)
      .map(([category, d]) => ({ category, co2Kg: round(d.co2Kg), count: d.count }))
      .sort((a, b) => b.co2Kg - a.co2Kg);

    const monthlyCo2ByMonth = Object.entries(monthlyTotals)
      .map(([month, co2Kg]) => ({ month, co2Kg: round(co2Kg) }))
      .sort((a, b) => (a.month < b.month ? 1 : a.month > b.month ? -1 : 0));

    const returnRateByCategory = {};
    for (const [cat, d] of Object.entries(returnsByCategory)) {
      returnRateByCategory[cat] = d.total > 0 ? d.returned / d.total : 0;
    }

    return {
      lifetimeCo2Kg: round(lifetimeCo2Kg),
      totalItems,
      returnCount,
      returnWasteLbs: round(returnWasteLbs),
      returnCo2Kg: round(returnCo2Kg),
      returnRate: totalItems > 0 ? Math.round((returnCount / totalItems) * 1000) / 1000 : 0,
      categoryBreakdown,
      monthlyCo2ByMonth,
      returnRateByCategory
    };
  }

  // ── scoreCart ───────────────────────────────────────────────────────────────

  function scoreCart(cartItems, ecoStats) {
    if (!Array.isArray(cartItems) || !cartItems.length) {
      return null;
    }

    let score = 100;
    let co2EstKg = 0;
    const warnings = [];

    const itemsWithCo2 = cartItems.map((item) => {
      const category = inferCategory(item.title, null);
      const qty = Math.max(1, Number(item.quantity) || 1);
      const co2 = getCo2(category) * qty;
      return { ...item, category, co2 };
    });

    co2EstKg = round(itemsWithCo2.reduce((s, i) => s + i.co2, 0));
    score -= Math.floor(co2EstKg / 5) * 10;

    if (co2EstKg > 0) {
      warnings.push(`Est. carbon: ~${co2EstKg} kg CO₂e (~${Math.round(co2EstKg * 2.5)} miles driven)`);
    }

    if (ecoStats) {
      for (const item of itemsWithCo2) {
        const rate = item.category && ecoStats.returnRateByCategory[item.category];
        if (rate > 0.3) {
          const pct = Math.round(rate * 100);
          warnings.push(`You've returned ${item.category} items ${pct}% of the time`);
          score -= 20;
          break;
        }
      }
    }

    const uniqueCats = new Set(itemsWithCo2.map((i) => i.category || "other")).size;
    if (uniqueCats > 2) {
      const extra = uniqueCats - 1;
      score -= extra * 15;
      warnings.push(`~${uniqueCats} shipments estimated — consolidate to save ~${round(extra * 0.7)} kg CO₂e`);
    }

    score = Math.max(0, score);
    const grade = score >= 85 ? "A" : score >= 70 ? "B" : score >= 55 ? "C" : score >= 40 ? "D" : "F";

    const tips = {
      A: "Great! Select No-Rush Shipping at checkout to earn rewards while cutting emissions.",
      B: "Good cart. Consolidate into fewer orders to reduce packaging and shipping impact.",
      C: "Select No-Rush Shipping and combine smaller orders — both meaningfully cut carbon.",
      D: "Check sizing before buying apparel and shoes to avoid high-emission return shipping.",
      F: "Multiple shipments and high return-risk items detected. Consolidate and verify sizes."
    };

    return { grade, co2EstKg, warnings, tip: tips[grade] };
  }

  // ── JSON from Gemini (same idea as backend extractFirstJson) ────────────────

  function extractFirstJson(text) {
    const stripped = String(text || "")
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```\s*$/i, "")
      .trim();

    try {
      return JSON.parse(stripped);
    } catch (_e) {
      // Fall through
    }

    const start = stripped.indexOf("{");
    const end = stripped.lastIndexOf("}");

    if (start !== -1 && end > start) {
      return JSON.parse(stripped.slice(start, end + 1));
    }

    throw new Error("No JSON object found in Gemini response.");
  }

  function normalizeAiRecJson(raw) {
    if (!raw || typeof raw !== "object") {
      return { summary: "", tips: [] };
    }

    const summary = typeof raw.summary === "string" ? raw.summary.trim() : "";
    const tips = Array.isArray(raw.tips)
      ? raw.tips.map((t) => String(t || "").trim()).filter(Boolean).slice(0, 5)
      : [];

    return { summary, tips };
  }

  async function requestGeminiGenerateJson(apiKey, prompt, maxOutputTokens) {
    const queue = GEMINI_MODEL_CANDIDATES.slice();
    const attempted = [];
    let lastError = new Error("No Gemini models configured.");

    while (queue.length) {
      const model = queue.shift();
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

      try {
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.3, maxOutputTokens: maxOutputTokens || 300 }
          })
        });

        if (!response.ok) {
          const errText = await response.text().catch(() => "");
          let message = `HTTP ${response.status}`;
          try {
            const j = JSON.parse(errText);
            if (j.error && j.error.message) message = j.error.message;
          } catch (_e) {
            if (errText) message = errText.slice(0, 200);
          }
          throw new Error(message);
        }

        const data = await response.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "";

        if (!text) {
          throw new Error("Gemini returned no content text.");
        }

        return extractFirstJson(text);
      } catch (error) {
        attempted.push(`${model}: ${error && error.message ? error.message : error}`);
        lastError = error instanceof Error ? error : new Error(String(error));
      }
    }

    throw new Error(`All Gemini models failed. ${attempted.join(" | ")}`);
  }

  // ── Gemini AI recommendation ────────────────────────────────────────────────

  async function getAiRecommendation(profile, ecoStats) {
    if (!profile || !ecoStats) {
      return null;
    }

    const topCats = (profile.topCategories || []).slice(0, 5).map((c) => c.value).join(", ") || "unknown";
    const topBrands = (profile.topBrands || []).slice(0, 3).map((b) => b.value).join(", ") || "unknown";
    const worstCat = ecoStats.categoryBreakdown[0];
    const returnPct = Math.round(ecoStats.returnRate * 100);

    const prompt = `You are an environmental sustainability advisor. A user's Amazon purchase profile shows:
- Orders: ${profile.orderCount}
- Top categories: ${topCats}
- Top brands: ${topBrands}
- Estimated lifetime CO₂e: ${ecoStats.lifetimeCo2Kg} kg
- Returns: ${ecoStats.returnCount} items (${returnPct}% rate), ~${ecoStats.returnWasteLbs} lbs landfill waste
- Biggest footprint category: ${worstCat ? worstCat.category : "unknown"} (${worstCat ? worstCat.co2Kg : 0} kg CO₂e)

Give 2-3 specific, actionable sustainability tips tailored to this shopping profile. Be concise and direct.

Respond with ONLY valid JSON, no markdown:
{"summary":"one sentence about their eco profile","tips":["tip1","tip2","tip3"]}`;

    const geminiApiKey = await getGeminiApiKey();

    if (!geminiApiKey) {
      throw new Error("Gemini API key is not configured.");
    }

    const json = await requestGeminiGenerateJson(geminiApiKey, prompt, 300);
    return normalizeAiRecJson(json);
  }

  async function getGeminiApiKey() {
    const runtimeKey = typeof root.ECOCART_GEMINI_API_KEY === "string"
      ? root.ECOCART_GEMINI_API_KEY.trim()
      : "";

    if (runtimeKey) {
      return runtimeKey;
    }

    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      try {
        const stored = await chrome.storage.local.get("geminiApiKey");
        const key = stored && typeof stored.geminiApiKey === "string"
          ? stored.geminiApiKey.trim()
          : "";

        if (key) {
          return key;
        }
      } catch (_error) {
        // Ignore storage errors; caller handles missing key.
      }
    }

    return "";
  }

  function round(n) {
    return Math.round(n * 10) / 10;
  }

  /** kg CO₂e for one unit from title/category hint (used by impact tracker). */
  function estimateItemCo2Kg(title, explicitCategory) {
    const category = inferCategory(title, explicitCategory);
    return round(getCo2(category));
  }

  root.EcoEngine = {
    computeEcoStats,
    scoreCart,
    getAiRecommendation,
    estimateItemCo2Kg
  };
})();
