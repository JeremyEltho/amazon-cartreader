(function attachReturnRiskEngine(global) {
  const DEFAULT_RETURN_RISK_ENDPOINT = "http://localhost:3000/api/return-risk-reasoning";
  const FALLBACK_RETURN_RISK_ENDPOINTS = [
    DEFAULT_RETURN_RISK_ENDPOINT,
    "http://127.0.0.1:3000/api/return-risk-reasoning",
    "http://localhost:3001/api/return-risk-reasoning",
    "http://127.0.0.1:3001/api/return-risk-reasoning"
  ];

  const COLOR_TOKENS = [
    "black", "blue", "white", "red", "green", "gray", "grey", "pink",
    "purple", "brown", "beige", "yellow", "orange", "silver"
  ];
  const FLAVOR_TOKENS = [
    "vanilla", "chocolate", "strawberry", "mango", "banana", "berry", "coconut",
    "lemon", "peach", "coffee", "mocha"
  ];
  const SCENT_TOKENS = [
    "fragrance free", "unscented", "lavender", "citrus", "rose", "sandalwood",
    "eucalyptus", "peppermint", "vanilla", "coconut"
  ];

  const PRIMARY_REASON_VALUES = new Set([
    "size_mismatch",
    "duplicate_order",
    "unfamiliar_brand",
    "unusual_variant",
    "price_outlier",
    "quality_risk",
    "none"
  ]);

  const RECOMMENDED_ACTION_VALUES = new Set([
    "keep",
    "review_size",
    "compare_with_past_purchase",
    "confirm_order",
    "remove_duplicate",
    "switch_variant"
  ]);

  global.ReturnRiskEngine = {
    DEFAULT_RETURN_RISK_ENDPOINT,
    FALLBACK_RETURN_RISK_ENDPOINTS,
    normalizeCartItem,
    scoreCartItem,
    analyzeCartItems,
    requestGeminiReasoning,
    buildReasoningInput
  };

  function normalizeCartItem(rawItem, profile) {
    const title = sanitizeText(rawItem && rawItem.title);
    const variationText = sanitizeText(rawItem && rawItem.variationText);
    const combined = `${title} ${variationText}`.toLowerCase();
    let category = inferCategory(combined);
    if (rawItem && rawItem.isShoe) {
      category = "shoes";
    }
    const brand = inferBrand(title, profile);
    const size = inferSize(rawItem, combined);
    const sizeCategory = inferSizeCategory(combined, category);
    const color = inferByLabelOrToken(rawItem, combined, "color", COLOR_TOKENS);
    const flavor = inferByLabelOrToken(rawItem, combined, "flavor", FLAVOR_TOKENS);
    const scent = inferScent(rawItem, combined);
    const quantity = parseQuantity(rawItem && rawItem.quantityText);
    const price = parsePrice(rawItem && rawItem.priceText);
    const isConsumable = inferConsumable(category, combined);
    const signature = buildProductSignature(category, title, variationText);
    const variantSignature = buildVariantSignature(size, color, flavor, scent, variationText);

    return {
      title,
      category,
      brand,
      size,
      sizeCategory,
      color,
      flavor,
      scent,
      quantity,
      price,
      isConsumable,
      signature,
      variantSignature
    };
  }

  function scoreCartItem(rawItem, profile) {
    const item = normalizeCartItem(rawItem, profile);
    const signals = [];
    const profileSignals = profile && profile.possibleReturnSignals ? profile.possibleReturnSignals : {};
    const profileTopColors = new Set((profile && profile.topColors ? profile.topColors : []).slice(0, 5).map((entry) => entry.value));
    const profileTopBrands = new Set((profile && profile.topBrands ? profile.topBrands : []).slice(0, 5).map((entry) => entry.value));
    const topSizesByCategory = profile && profile.topSizesByCategory ? profile.topSizesByCategory : {};
    const categoryPriceStats = profile && profile.categoryPriceStats ? profile.categoryPriceStats : {};
    const categoryQtyStats = profile && profile.categoryQuantityStats ? profile.categoryQuantityStats : {};
    const repeatPatterns = Array.isArray(profile && profile.repeatPurchasePatterns) ? profile.repeatPurchasePatterns : [];

    let returnRiskScore = 0.08
      + (Number(profileSignals.sizeMismatchRate) || 0) * 0.2
      + (Number(profileSignals.brandSwitchRate) || 0) * 0.1
      + (Number(profileSignals.colorOutlierRate) || 0) * 0.1;
    let accidentalOrderScore = 0.05 + (Number(profileSignals.duplicatePurchaseRate) || 0) * 0.2;

    const preferredSizeEntry = Array.isArray(topSizesByCategory[item.sizeCategory])
      ? topSizesByCategory[item.sizeCategory][0]
      : (Array.isArray(topSizesByCategory[item.category]) ? topSizesByCategory[item.category][0] : null);
    const preferredSize = preferredSizeEntry && preferredSizeEntry.value ? preferredSizeEntry.value : "";
    if (item.size && preferredSize && item.size !== preferredSize) {
      addSignal(signals, "size_mismatch", 0.35, `User usually buys ${item.sizeCategory || item.category} size ${preferredSize}. This item is size ${item.size}.`);
      returnRiskScore += 0.35;
      accidentalOrderScore += 0.12;
    }

    if (item.color && profileTopColors.size > 0 && !profileTopColors.has(item.color)) {
      addSignal(signals, "unusual_variant", 0.12, `Color ${item.color} is outside common historical color preferences.`);
      returnRiskScore += 0.12;
    }

    if (item.brand && profileTopBrands.size > 0 && !profileTopBrands.has(item.brand)) {
      addSignal(signals, "unfamiliar_brand", 0.16, `Brand ${item.brand} appears less common in prior purchases.`);
      returnRiskScore += 0.16;
      accidentalOrderScore += 0.08;
    }

    const matchedPattern = findPatternMatch(item, repeatPatterns);
    if (matchedPattern && !item.isConsumable) {
      const daysSinceLast = ageInDays(matchedPattern.lastPurchasedAt);
      if (daysSinceLast <= 120) {
        addSignal(signals, "duplicate_order", 0.42, `Similar non-consumable item was bought ${Math.max(1, Math.round(daysSinceLast))} day(s) ago.`);
        accidentalOrderScore += 0.42;
        returnRiskScore += 0.14;
      }
      if (matchedPattern.variantCount > 1 && item.variantSignature && daysSinceLast <= 45) {
        addSignal(signals, "unusual_variant", 0.18, "Item matches a recently reordered product family with multiple variants.");
        returnRiskScore += 0.18;
      }
    }

    if (matchedPattern && item.isConsumable) {
      // Repeats for consumables are often expected. Reduce accidental score.
      accidentalOrderScore -= 0.18;
    }

    const priceStat = categoryPriceStats[item.category] || categoryPriceStats.other;
    if (priceStat && item.price > 0) {
      const median = Number(priceStat.median) || 0;
      const p90 = Number(priceStat.p90) || median;
      if ((median > 0 && item.price > median * 1.8) || (p90 > 0 && item.price > p90 * 1.3)) {
        addSignal(signals, "price_outlier", 0.22, `Price $${item.price.toFixed(2)} is unusually high for ${item.category}.`);
        returnRiskScore += 0.22;
      }
    }

    const qtyStat = categoryQtyStats[item.category] || categoryQtyStats.other;
    if (qtyStat && item.quantity > 0) {
      const average = Number(qtyStat.average) || 1;
      if (item.quantity >= Math.max(2, Math.ceil(average * 2.2))) {
        addSignal(signals, "duplicate_order", 0.16, `Quantity ${item.quantity} is well above your typical quantity (${average.toFixed(1)}).`);
        accidentalOrderScore += 0.16;
        returnRiskScore += 0.08;
      }
    }

    if (!item.isConsumable && item.quantity > 1) {
      accidentalOrderScore += 0.06;
    }

    returnRiskScore = clamp01(returnRiskScore);
    accidentalOrderScore = clamp01(accidentalOrderScore);

    const sustainability = estimateSustainabilityImpact(item, returnRiskScore, accidentalOrderScore);

    return {
      cartItem: item,
      returnRiskScore,
      accidentalOrderScore,
      signals,
      sustainability
    };
  }

  async function analyzeCartItems(rawItems, profile, options) {
    const items = Array.isArray(rawItems) ? rawItems : [];
    const scored = items.map((item) => {
      const deterministic = scoreCartItem(item, profile);
      const merged = mergeWithReasoning(deterministic, null);
      return {
        rawItem: item,
        deterministic,
        aiDecision: null,
        final: merged
      };
    });

    if (options && options.skipGemini) {
      return scored;
    }

    const candidates = scored
      .map((entry, index) => ({
        index,
        score: Math.max(entry.deterministic.returnRiskScore, entry.deterministic.accidentalOrderScore)
      }))
      .filter((entry) => entry.score >= 0.45)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);

    for (const candidate of candidates) {
      const current = scored[candidate.index];
      const payload = buildReasoningInput(
        profile || {},
        current.deterministic.cartItem,
        {
          returnRiskScore: current.deterministic.returnRiskScore,
          accidentalOrderScore: current.deterministic.accidentalOrderScore,
          signals: current.deterministic.signals
        },
        ""
      );

      try {
        const aiDecision = await requestGeminiReasoning(payload, options);
        current.aiDecision = aiDecision;
        current.final = mergeWithReasoning(current.deterministic, aiDecision);
      } catch (_error) {
        current.final = mergeWithReasoning(current.deterministic, null);
      }
    }

    return scored;
  }

  function buildReasoningInput(profile, cartItem, deterministicScores, reviewSummary) {
    return {
      user_profile: {
        topSizesByCategory: profile && profile.topSizesByCategory ? profile.topSizesByCategory : {},
        topColors: compactTopList(profile && profile.topColors),
        topBrands: compactTopList(profile && profile.topBrands),
        topFlavors: compactTopList(profile && profile.topFlavors),
        topScents: compactTopList(profile && profile.topScents),
        repeatPurchasePatterns: compactRepeatPatterns(profile && profile.repeatPurchasePatterns),
        possibleReturnSignals: profile && profile.possibleReturnSignals
          ? profile.possibleReturnSignals
          : { sizeMismatchRate: 0, brandSwitchRate: 0, colorOutlierRate: 0, duplicatePurchaseRate: 0 }
      },
      cart_item: {
        title: cartItem.title || "",
        category: cartItem.category || "",
        brand: cartItem.brand || "",
        size: cartItem.size || "",
        color: cartItem.color || "",
        flavor: cartItem.flavor || "",
        scent: cartItem.scent || "",
        quantity: cartItem.quantity || 1,
        price: cartItem.price || 0,
        isConsumable: Boolean(cartItem.isConsumable)
      },
      deterministic_scores: {
        returnRiskScore: deterministicScores.returnRiskScore || 0,
        accidentalOrderScore: deterministicScores.accidentalOrderScore || 0,
        signals: Array.isArray(deterministicScores.signals) ? deterministicScores.signals : []
      },
      optional_review_summary: reviewSummary || ""
    };
  }

  async function requestGeminiReasoning(payload, options) {
    const preferredEndpoint = options && options.endpoint ? options.endpoint : DEFAULT_RETURN_RISK_ENDPOINT;
    const endpoints = dedupe([preferredEndpoint].concat(FALLBACK_RETURN_RISK_ENDPOINTS));
    const errors = [];

    for (const endpoint of endpoints) {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json"
          },
          body: JSON.stringify(payload)
        });

        if (!response.ok) {
          throw await buildHttpError(response);
        }

        const body = await response.json();
        return normalizeReasoningResponse(body && body.reasoning ? body.reasoning : body);
      } catch (error) {
        errors.push(`${endpoint} (${describeFailure(error)})`);
      }
    }

    throw new Error(`Could not reach return-risk reasoning backend. Tried: ${errors.join("; ")}`);
  }

  function mergeWithReasoning(deterministic, reasoning) {
    const deterministicReturn = clamp01(deterministic.returnRiskScore || 0);
    const deterministicAccidental = clamp01(deterministic.accidentalOrderScore || 0);

    const finalReturn = reasoning
      ? clamp01((deterministicReturn * 0.7) + (clamp01(reasoning.return_probability) * 0.3))
      : deterministicReturn;
    const finalAccidental = reasoning
      ? clamp01((deterministicAccidental * 0.7) + (clamp01(reasoning.accidental_order_probability) * 0.3))
      : deterministicAccidental;

    const fallback = fallbackRecommendation(deterministic);
    const recommendedAction = reasoning && RECOMMENDED_ACTION_VALUES.has(reasoning.recommended_action)
      ? reasoning.recommended_action
      : fallback.recommended_action;
    const primaryReason = reasoning && PRIMARY_REASON_VALUES.has(reasoning.primary_reason)
      ? reasoning.primary_reason
      : fallback.primary_reason;

    return {
      return_probability: finalReturn,
      accidental_order_probability: finalAccidental,
      primary_reason: primaryReason,
      explanation: reasoning && reasoning.explanation
        ? reasoning.explanation
        : fallback.explanation,
      recommended_action: recommendedAction,
      sustainability_message: reasoning && reasoning.sustainability_message
        ? reasoning.sustainability_message
        : deterministic.sustainability.message,
      label: finalReturn >= 0.7 ? "high return risk" : finalReturn >= 0.45 ? "moderate return risk" : "low return risk",
      accidentalLabel: finalAccidental >= 0.6 ? "possible accidental order" : "",
      sustainability: deterministic.sustainability
    };
  }

  function fallbackRecommendation(deterministic) {
    const signals = Array.isArray(deterministic.signals) ? deterministic.signals : [];
    const strongest = signals[0] || null;

    if (!strongest) {
      return {
        primary_reason: "none",
        recommended_action: "keep",
        explanation: "No strong risk signals detected from past purchase behavior."
      };
    }

    if (strongest.type === "size_mismatch") {
      return {
        primary_reason: "size_mismatch",
        recommended_action: "review_size",
        explanation: strongest.explanation
      };
    }

    if (strongest.type === "duplicate_order") {
      return {
        primary_reason: "duplicate_order",
        recommended_action: "remove_duplicate",
        explanation: strongest.explanation
      };
    }

    if (strongest.type === "unfamiliar_brand") {
      return {
        primary_reason: "unfamiliar_brand",
        recommended_action: "compare_with_past_purchase",
        explanation: strongest.explanation
      };
    }

    if (strongest.type === "price_outlier") {
      return {
        primary_reason: "price_outlier",
        recommended_action: "confirm_order",
        explanation: strongest.explanation
      };
    }

    return {
      primary_reason: "unusual_variant",
      recommended_action: "switch_variant",
      explanation: strongest.explanation
    };
  }

  function normalizeReasoningResponse(raw) {
    return {
      return_probability: clamp01(raw && raw.return_probability),
      accidental_order_probability: clamp01(raw && raw.accidental_order_probability),
      primary_reason: PRIMARY_REASON_VALUES.has(raw && raw.primary_reason) ? raw.primary_reason : "none",
      explanation: sanitizeText(raw && raw.explanation),
      recommended_action: RECOMMENDED_ACTION_VALUES.has(raw && raw.recommended_action) ? raw.recommended_action : "keep",
      sustainability_message: sanitizeText(raw && raw.sustainability_message)
    };
  }

  function estimateSustainabilityImpact(item, returnRiskScore, accidentalOrderScore) {
    const byCategoryKg = {
      shoes: 1.8,
      apparel: 1.5,
      electronics: 3.5,
      household: 2.2,
      skincare: 0.9,
      supplements: 0.8,
      grocery: 0.7,
      other: 1.2
    };
    const categoryKey = item.category || "other";
    const baseKg = byCategoryKg[categoryKey] || byCategoryKg.other;
    const priceMultiplier = item.price > 100 ? 1.35 : item.price > 50 ? 1.15 : 1;
    const qtyMultiplier = Math.max(1, item.quantity || 1);
    const combinedRisk = clamp01((returnRiskScore * 0.7) + (accidentalOrderScore * 0.3));
    const avoidableReturnEvent = combinedRisk >= 0.55;
    const estimatedAddedShippingKg = avoidableReturnEvent
      ? round(baseKg * priceMultiplier * qtyMultiplier)
      : 0;
    const scorePenalty = Math.round(combinedRisk * 24);
    const message = avoidableReturnEvent
      ? `If returned, this could add about ${estimatedAddedShippingKg} kg CO2e in extra shipping and processing.`
      : "Low avoidable-return impact based on current behavior patterns.";

    return {
      avoidableReturnEvent,
      estimatedAddedShippingKg,
      scorePenalty,
      message
    };
  }

  function addSignal(signals, type, weight, explanation) {
    signals.push({ type, weight: round(weight), explanation });
    signals.sort((a, b) => b.weight - a.weight);
  }

  function compactTopList(entries) {
    const list = Array.isArray(entries) ? entries : [];
    return list.slice(0, 5).map((entry) => ({
      value: entry && entry.value ? entry.value : "",
      count: Number(entry && entry.count) || 0
    })).filter((entry) => entry.value);
  }

  function compactRepeatPatterns(patterns) {
    const list = Array.isArray(patterns) ? patterns : [];
    return list.slice(0, 12).map((pattern) => ({
      signature: pattern.signature || "",
      category: pattern.category || "",
      isConsumable: Boolean(pattern.isConsumable),
      orderCount: Number(pattern.orderCount) || 0,
      variantCount: Number(pattern.variantCount) || 0,
      lastPurchasedAt: pattern.lastPurchasedAt || ""
    }));
  }

  function findPatternMatch(item, patterns) {
    return patterns.find((pattern) => pattern.signature && pattern.signature === item.signature) || null;
  }

  function inferCategory(text) {
    const t = String(text || "");
    if (/\b(shoe|shoes|sneaker|boot|loafer|sandal|slipper|heel|cleat|footwear)\b/i.test(t)) return "shoes";
    if (/\b(shirt|tee|hoodie|jacket|coat|jean|pant|dress|apparel|sweater|shorts)\b/i.test(t)) return "apparel";
    if (/\b(phone|camera|charger|cable|speaker|tablet|monitor|security cam|electronics)\b/i.test(t)) return "electronics";
    if (/\b(shampoo|sunscreen|cleanser|serum|lotion|moisturizer|skincare)\b/i.test(t)) return "skincare";
    if (/\b(vitamin|supplement|protein|creatine|omega|capsule)\b/i.test(t)) return "supplements";
    if (/\b(cracker|snack|grocery|food|beverage|coffee|tea)\b/i.test(t)) return "grocery";
    if (/\b(detergent|trash|organizer|bottle|glove|household)\b/i.test(t)) return "household";
    return "other";
  }

  function inferBrand(title, profile) {
    const t = sanitizeText(title);
    if (!t) return "";
    const topBrands = Array.isArray(profile && profile.topBrands) ? profile.topBrands : [];
    for (const entry of topBrands) {
      const brand = entry && entry.value ? entry.value : "";
      if (brand && t.toLowerCase().includes(brand.toLowerCase())) {
        return brand;
      }
    }

    const tokenMatch = t.match(/^([a-z0-9&'-]{2,})\b/i);
    if (!tokenMatch || !tokenMatch[1]) {
      return "";
    }

    const candidate = tokenMatch[1].toLowerCase().replace(/['’]/g, "");
    const stopWords = new Set(["mens", "womens", "women", "men", "the", "a", "an"]);
    return stopWords.has(candidate) ? "" : candidate;
  }

  function inferSize(rawItem, combinedText) {
    const direct = sanitizeText(rawItem && rawItem.sizeText);
    if (direct) {
      return canonical(direct);
    }

    const labelMatch = String(combinedText || "").match(/\bsize\s*[:\-]?\s*(xxs|xs|s|m|l|xl|xxl|xxxl|small|medium|large|[0-9]{1,2}(?:\.[0-9])?|[0-9]{2}\s*x\s*[0-9]{2})\b/i);
    return labelMatch && labelMatch[1] ? canonical(labelMatch[1]) : "";
  }

  function inferByLabelOrToken(rawItem, combinedText, label, tokens) {
    const variation = sanitizeText(rawItem && rawItem.variationText).toLowerCase();
    const labeled = variation.match(new RegExp(`\\b${label}\\s*[:\\-]?\\s*([a-z0-9\\s.-]{2,30})\\b`, "i"));
    if (labeled && labeled[1]) {
      const value = canonical(labeled[1]);
      const tokenHit = tokens.find((token) => value.includes(token));
      return tokenHit || value;
    }

    const found = tokens.find((token) => String(combinedText || "").includes(token));
    return found || "";
  }

  function inferScent(rawItem, combinedText) {
    const value = inferByLabelOrToken(rawItem, combinedText, "scent", SCENT_TOKENS);
    if (value) {
      return value;
    }

    const fragrance = String(combinedText || "").match(/\b(fragrance free|unscented)\b/i);
    return fragrance && fragrance[1] ? canonical(fragrance[1]) : "";
  }

  function inferConsumable(category, combinedText) {
    if (category === "shoes" || category === "apparel" || category === "electronics") {
      return false;
    }

    if (category === "skincare" || category === "supplements" || category === "grocery") {
      return true;
    }

    return /\b(shampoo|cleanser|soap|lotion|sunscreen|vitamin|supplement|coffee|tea|snack|food|body wash)\b/i.test(combinedText || "");
  }

  function inferSizeCategory(text, category) {
    const t = String(text || "");
    if (/\b(shoe|shoes|sneaker|boot|loafer|sandal|slipper|heel|cleat|footwear)\b/i.test(t) || category === "shoes") return "shoes";
    if (/\b(shirt|tee|t-shirt|top|crewneck|hoodie|sweater)\b/i.test(t)) return "shirts";
    if (/\b(pant|pants|jean|jeans|short|shorts|legging|jogger)\b/i.test(t)) return "pants";
    if (/\b(jacket|coat|parka|outerwear|blazer|windbreaker)\b/i.test(t)) return "outerwear";
    return "";
  }

  function parseQuantity(quantityText) {
    const match = sanitizeText(quantityText).match(/(\d+)/);
    const value = match ? Number.parseInt(match[1], 10) : 1;
    return Number.isFinite(value) && value > 0 ? value : 1;
  }

  function parsePrice(priceText) {
    const cleaned = sanitizeText(priceText).replace(/,/g, "");
    const match = cleaned.match(/([0-9]+(?:\.[0-9]{1,2})?)/);
    const value = match ? Number.parseFloat(match[1]) : 0;
    return Number.isFinite(value) ? value : 0;
  }

  function ageInDays(isoDate) {
    if (!isoDate) {
      return 9999;
    }
    const parsed = Date.parse(isoDate);
    if (Number.isNaN(parsed)) {
      return 9999;
    }
    return (Date.now() - parsed) / (1000 * 60 * 60 * 24);
  }

  function sanitizeText(value) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  }

  function canonical(value) {
    return sanitizeText(value).toLowerCase();
  }

  function toSignature(value) {
    return canonical(value).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }

  function buildProductSignature(category, title, variationText) {
    const reduced = canonical(`${category || ""} ${title || ""} ${variationText || ""}`)
      .replace(/\b(?:size|color|flavor|scent)\b.*$/i, "")
      .replace(/\b(?:\d+(\.\d+)?\s*(oz|ounce|ounces|ml|pack|count|ct|ft|inch|inches))\b/gi, "")
      .replace(/\b(?:black|blue|red|green|white|gray|grey|pink|purple|brown|beige|yellow|orange|silver)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim();

    return toSignature(reduced);
  }

  function buildVariantSignature(size, color, flavor, scent, variationText) {
    return toSignature(`${size || ""} ${color || ""} ${flavor || ""} ${scent || ""} ${variationText || ""}`);
  }

  function dedupe(values) {
    return Array.from(new Set((values || []).filter(Boolean)));
  }

  function round(value) {
    return Math.round((Number(value) || 0) * 1000) / 1000;
  }

  function clamp01(value) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) {
      return 0;
    }
    return Math.min(1, Math.max(0, numeric));
  }

  function describeFailure(error) {
    if (!error) return "unknown";
    return error.message || String(error);
  }

  async function buildHttpError(response) {
    try {
      const payload = await response.json();
      const message = payload && (payload.error || payload.note) ? payload.error || payload.note : "";
      if (message) {
        return new Error(`Backend request failed with status ${response.status}: ${message}`);
      }
    } catch (_error) {
      // No-op.
    }

    return new Error(`Backend request failed with status ${response.status}.`);
  }
})(window);
