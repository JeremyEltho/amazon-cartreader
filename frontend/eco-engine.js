// eco-engine.js — EcoCart sustainability engine + Gemini AI recommendations
// Exported as window.EcoEngine

(function () {
  "use strict";

  const GEMINI_MODEL = "gemini-2.0-flash";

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

    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(geminiApiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 300 }
      })
    });

    if (!response.ok) {
      throw new Error(`Gemini API error: ${response.status}`);
    }

    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "";

    // Strip markdown code fences if present
    const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
    return JSON.parse(cleaned);
  }

  async function getGeminiApiKey() {
    const runtimeKey = typeof window.ECOCART_GEMINI_API_KEY === "string"
      ? window.ECOCART_GEMINI_API_KEY.trim()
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

  window.EcoEngine = { computeEcoStats, scoreCart, getAiRecommendation };
})();
