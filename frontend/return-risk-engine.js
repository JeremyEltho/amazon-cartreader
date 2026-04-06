(function attachReturnRiskEngine(global) {
  const DEFAULT_RETURN_RISK_ENDPOINT = "http://localhost:3000/api/return-risk-reasoning";
  const FALLBACK_RETURN_RISK_ENDPOINTS = [
    DEFAULT_RETURN_RISK_ENDPOINT,
    "http://127.0.0.1:3000/api/return-risk-reasoning",
    "http://localhost:3001/api/return-risk-reasoning",
    "http://127.0.0.1:3001/api/return-risk-reasoning"
  ];
  const DIRECT_GEMINI_MODEL_CANDIDATES = Array.isArray(
    global.INTENTCART_GEMINI_MODEL_CANDIDATES
  )
    ? Array.from(global.INTENTCART_GEMINI_MODEL_CANDIDATES)
    : ["gemini-2.5-flash-lite", "gemini-2.5-flash"];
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
    "fit_guidance_conflict",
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
  const CART_TAG_VALUES = new Set([
    "size_mismatch",
    "repeat_purchase",
    "unusual_variant",
    "duplicate_order"
  ]);
  const CART_RESPONSE_SCHEMA = {
    type: "OBJECT",
    properties: {
      risk_level: {
        type: "STRING",
        enum: ["low", "moderate", "high"]
      },
      tags: {
        type: "ARRAY",
        items: {
          type: "STRING",
          enum: ["size_mismatch", "repeat_purchase", "unusual_variant", "duplicate_order"]
        }
      },
      summary: { type: "STRING" },
      action: { type: "STRING" },
      sustainability: { type: "STRING" }
    },
    required: ["risk_level", "tags", "summary", "action", "sustainability"]
  };

  global.ReturnRiskEngine = {
    DEFAULT_RETURN_RISK_ENDPOINT,
    FALLBACK_RETURN_RISK_ENDPOINTS,
    DIRECT_GEMINI_MODEL_CANDIDATES,
    normalizeCartItem,
    normalizeProductPage,
    buildProfileForAnalysis,
    loadStoredProfileForAnalysis,
    buildCartReasoningInput,
    buildProductPageReasoningInput,
    buildReasoningInput,
    analyzeCartItems,
    analyzeProductPage,
    requestGeminiReasoning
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
    const color = inferByLabelOrToken(rawItem, combined, "color", COLOR_TOKENS);
    const flavor = inferByLabelOrToken(rawItem, combined, "flavor", FLAVOR_TOKENS);
    const scent = inferScent(rawItem, combined);
    const quantity = parseQuantity(rawItem && rawItem.quantityText);
    const price = parsePrice(rawItem && rawItem.priceText);
    const isConsumable = inferConsumable(category, combined);
    const signature = buildProductSignature(category, title, variationText);
    const variantSignature = buildVariantSignature(size, color, flavor, scent, variationText);

    return {
      asin: sanitizeText(rawItem && rawItem.asin),
      title,
      category,
      brand,
      size,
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

  function normalizeProductPage(rawPage) {
    const title = sanitizeText(rawPage && rawPage.title);
    const productDetailsSummary = sanitizeText(rawPage && rawPage.productDetailsSummary);
    const reviewSummary = sanitizeText(rawPage && rawPage.reviewSummary);
    const selectedVariantInfo = sanitizeText(rawPage && rawPage.selectedVariantInfo);
    const category = sanitizeText(rawPage && rawPage.category) || inferCategory(`${title} ${productDetailsSummary}`);
    const brand = sanitizeText(rawPage && rawPage.brand) || inferBrand(title, null);
    const selectedSize = canonical(rawPage && rawPage.selectedSize);
    const selectedColor = canonical(rawPage && rawPage.selectedColor);
    const selectedFlavor = canonical(rawPage && rawPage.selectedFlavor);
    const selectedScent = canonical(rawPage && rawPage.selectedScent);
    const quantity = normalizePositiveInteger(rawPage && rawPage.quantity, 1);
    const price = normalizeNumber(rawPage && rawPage.price) || 0;
    const isConsumable = typeof rawPage?.isConsumable === "boolean"
      ? rawPage.isConsumable
      : inferConsumable(category, `${title} ${productDetailsSummary} ${reviewSummary}`);
    const combinedVariantText = [
      selectedSize,
      selectedColor,
      selectedFlavor,
      selectedScent,
      selectedVariantInfo
    ].filter(Boolean).join(" ");

    return {
      asin: sanitizeText(rawPage && rawPage.asin),
      title,
      category,
      brand,
      price,
      selectedSize,
      selectedColor,
      selectedFlavor,
      selectedScent,
      quantity,
      isConsumable,
      productBullets: compactStringList(rawPage && rawPage.productBullets, 8, 180),
      productDetailsSummary: truncateText(productDetailsSummary, 1200),
      reviewSummary: truncateText(reviewSummary, 900),
      fitGuidance: compactStringList(rawPage && rawPage.fitGuidance, 8, 180),
      visibleQnA: compactStringList(rawPage && rawPage.visibleQnA, 6, 220),
      visibleRufusText: compactStringList(rawPage && rawPage.visibleRufusText, 6, 220),
      visibleSizingLanguage: compactStringList(rawPage && rawPage.visibleSizingLanguage, 8, 180),
      selectedVariantInfo: truncateText(selectedVariantInfo, 320),
      signature: buildProductSignature(category, title, combinedVariantText),
      variantSignature: buildVariantSignature(
        selectedSize,
        selectedColor,
        selectedFlavor,
        selectedScent,
        selectedVariantInfo
      )
    };
  }

  function buildProfileForAnalysis(baseProfile, manualPreferences, preferredShoeSize) {
    const base = baseProfile && typeof baseProfile === "object" ? baseProfile : {};
    const manual = manualPreferences && typeof manualPreferences === "object"
      ? manualPreferences
      : createEmptyManualPreferences();
    const merged = {
      ...base,
      topSizesByCategory: { ...(base.topSizesByCategory || {}) },
      topColors: Array.isArray(base.topColors) ? [...base.topColors] : [],
      topBrands: Array.isArray(base.topBrands) ? [...base.topBrands] : [],
      topFlavors: Array.isArray(base.topFlavors) ? [...base.topFlavors] : [],
      topScents: Array.isArray(base.topScents) ? [...base.topScents] : [],
      repeatPurchasePatterns: Array.isArray(base.repeatPurchasePatterns) ? [...base.repeatPurchasePatterns] : [],
      recentPurchases: Array.isArray(base.recentPurchases) ? [...base.recentPurchases] : [],
      consumablePatterns: base.consumablePatterns && typeof base.consumablePatterns === "object"
        ? { ...base.consumablePatterns }
        : {},
      nonConsumablePatterns: base.nonConsumablePatterns && typeof base.nonConsumablePatterns === "object"
        ? { ...base.nonConsumablePatterns }
        : {}
    };
    const manualSizes = manual.preferredSizesByCategory && typeof manual.preferredSizesByCategory === "object"
      ? manual.preferredSizesByCategory
      : {};
    const normalizedShoeSize = normalizeSize(manualSizes.shoes || preferredShoeSize);

    if (normalizedShoeSize) {
      merged.topSizesByCategory.shoes = [{ value: normalizedShoeSize, count: 999 }];
    }

    for (const category of ["shirts", "pants", "outerwear"]) {
      const normalized = normalizeSize(manualSizes[category]);
      if (normalized) {
        merged.topSizesByCategory[category] = [{ value: normalized, count: 999 }];
      }
    }

    if (Array.isArray(manual.topColors) && manual.topColors.length) {
      merged.topColors = mergeManualTopEntries(manual.topColors, merged.topColors);
    }

    if (Array.isArray(manual.topBrands) && manual.topBrands.length) {
      merged.topBrands = mergeManualTopEntries(manual.topBrands, merged.topBrands);
    }

    return merged;
  }

  async function loadStoredProfileForAnalysis() {
    if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
      return null;
    }

    try {
      const stored = await chrome.storage.local.get([
        "preferredShoeSize",
        "orderPreferenceProfile",
        "manualPreferences"
      ]);

      const merged = buildProfileForAnalysis(
        stored.orderPreferenceProfile,
        normalizeManualPreferences(stored.manualPreferences),
        stored.preferredShoeSize
      );

      return hasMeaningfulProfile(merged) ? merged : null;
    } catch (_error) {
      return null;
    }
  }

  async function analyzeCartItems(rawItems, profile, options) {
    const items = Array.isArray(rawItems) ? rawItems : [];
    if (items.length === 0) return [];

    const cartItems = items.map(buildCartReasoningCartItem);
    const batchPayload = {
      user_profile: buildCompactCartUserProfile(profile || {}),
      cart_items: cartItems
    };

    try {
      const batchDecisions = await requestBatchCartReasoning(batchPayload, options);
      return items.map((rawItem, i) => {
        const aiDecision = batchDecisions[i] || null;
        const ci = cartItems[i];
        const merged = mergeWithReasoning(aiDecision, null);
        return {
          rawItem,
          cartItem: ci,
          aiDecision,
          final: applyDeterministicFootwearSizeSummary(merged, profile || {}, {
            title: ci && ci.title,
            selectedSize: ci && ci.sizeText,
            sizeText: ci && ci.sizeText,
            variationText: ci && ci.variationText
          })
        };
      });
    } catch (error) {
      return items.map((rawItem, i) => ({
        rawItem,
        cartItem: cartItems[i],
        aiDecision: null,
        final: mergeWithReasoning(null, error)
      }));
    }
  }

  async function analyzeProductPage(rawPage, profile, options) {
    const productPage = normalizeProductPage(rawPage);
    const payload = buildProductPageReasoningInput(profile || {}, productPage);

    try {
      const aiDecision = await requestGeminiReasoning(payload, options);
      const merged = mergeWithReasoning(aiDecision, null);
      return {
        productPage,
        aiDecision,
        final: applyDeterministicFootwearSizeSummary(merged, profile || {}, {
          title: productPage.title,
          selectedSize: productPage.selectedSize,
          selectedVariantInfo: productPage.selectedVariantInfo
        })
      };
    } catch (error) {
      return {
        productPage,
        aiDecision: null,
        final: mergeWithReasoning(null, error)
      };
    }
  }

  function buildCartReasoningInput(profile, rawItem, reviewSummary) {
    const cartItem = buildCartReasoningCartItem(rawItem);
    return {
      user_profile: buildCompactCartUserProfile(profile),
      product: cartItem,
      optional_review_summary: reviewSummary || ""
    };
  }

  function buildProductPageReasoningInput(profile, productPage) {
    return {
      user_profile: buildCompactUserProfile(profile, productPage),
      product_page: {
        title: productPage.title || "",
        category: productPage.category || "",
        brand: productPage.brand || "",
        price: productPage.price || 0,
        selectedSize: productPage.selectedSize || "",
        selectedColor: productPage.selectedColor || "",
        selectedFlavor: productPage.selectedFlavor || "",
        selectedScent: productPage.selectedScent || "",
        quantity: productPage.quantity || 1,
        isConsumable: Boolean(productPage.isConsumable),
        productBullets: compactStringList(productPage.productBullets, 8, 180),
        productDetailsSummary: productPage.productDetailsSummary || "",
        reviewSummary: productPage.reviewSummary || "",
        fitGuidance: compactStringList(productPage.fitGuidance, 8, 180),
        visibleQnA: compactStringList(productPage.visibleQnA, 6, 220),
        visibleRufusText: compactStringList(productPage.visibleRufusText, 6, 220),
        visibleSizingLanguage: compactStringList(productPage.visibleSizingLanguage, 8, 180),
        selectedVariantInfo: productPage.selectedVariantInfo || ""
      }
    };
  }

  function buildReasoningInput(profile, entity, options) {
    if (options && options.contextType === "product_page") {
      return buildProductPageReasoningInput(profile, entity);
    }

    return buildCartReasoningInput(profile, entity, options && options.reviewSummary ? options.reviewSummary : "");
  }

  function buildCompactUserProfile(profile, currentItem) {
    const normalizedProfile = profile && typeof profile === "object" ? profile : {};
    const recentSimilarPurchases = compactRecentPurchases(findRecentSimilarPurchases(currentItem, normalizedProfile.recentPurchases));
    return {
      topSizesByCategory: compactTopSizesByCategory(normalizedProfile.topSizesByCategory),
      topColors: compactTopList(normalizedProfile.topColors),
      topBrands: compactTopList(normalizedProfile.topBrands),
      topFlavors: compactTopList(normalizedProfile.topFlavors),
      topScents: compactTopList(normalizedProfile.topScents),
      repeatPurchasePatterns: compactRepeatPatterns(normalizedProfile.repeatPurchasePatterns),
      recentSimilarPurchases,
      possibleDuplicates: recentSimilarPurchases.filter((entry) => entry.duplicateCandidate).slice(0, 4),
      consumablePatterns: compactPatternObject(normalizedProfile.consumablePatterns),
      nonConsumablePatterns: compactPatternObject(normalizedProfile.nonConsumablePatterns)
    };
  }

  function buildCompactCartUserProfile(profile) {
    const normalizedProfile = profile && typeof profile === "object" ? profile : {};
    return {
      topSizesByCategory: compactTopSizesByCategory(normalizedProfile.topSizesByCategory),
      topColors: compactTopList(normalizedProfile.topColors),
      topBrands: compactTopList(normalizedProfile.topBrands),
      topFlavors: compactTopList(normalizedProfile.topFlavors),
      topScents: compactTopList(normalizedProfile.topScents),
      recentPurchases: compactRecentPurchases(normalizedProfile.recentPurchases),
      consumablePatterns: compactPatternObject(normalizedProfile.consumablePatterns),
      nonConsumablePatterns: compactPatternObject(normalizedProfile.nonConsumablePatterns)
    };
  }

  function buildCartReasoningCartItem(rawItem) {
    const title = sanitizeText(rawItem && rawItem.title);
    const variationText = sanitizeText(rawItem && rawItem.variationText);
    const sizeText = sanitizeText(rawItem && rawItem.sizeText);
    const priceText = sanitizeText(rawItem && rawItem.priceText);
    const quantityText = sanitizeText(rawItem && rawItem.quantityText);
    const productUrl = sanitizeText(rawItem && rawItem.productUrl);
    const asin = sanitizeText(rawItem && rawItem.asin) || extractAsinFromUrl(productUrl);
    const rawVisibleText = truncateText(
      sanitizeText(rawItem && rawItem.rawVisibleText)
        || [title, variationText, sizeText, quantityText, priceText].filter(Boolean).join(" | "),
      1200
    );

    return {
      asin,
      title,
      variationText,
      sizeText,
      priceText,
      quantityText,
      productUrl,
      rawVisibleText,
      lineItemSummary: [title, variationText, sizeText, quantityText, priceText].filter(Boolean).join(" | ")
    };
  }

  async function requestBatchCartReasoning(batchPayload, options) {
    const requestOptions = options && typeof options === "object" ? options : {};
    const preferredEndpoint = requestOptions.endpoint || DEFAULT_RETURN_RISK_ENDPOINT;
    const runtimeApiKey = await getGeminiApiKey();
    const backendErrors = [];
    const endpoints = dedupe([preferredEndpoint].concat(FALLBACK_RETURN_RISK_ENDPOINTS));
    const requestBody = runtimeApiKey ? { ...batchPayload, runtimeApiKey } : batchPayload;

    for (const endpoint of endpoints) {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify(requestBody)
        });

        if (!response.ok) {
          throw await buildHttpError(response);
        }

        const body = await response.json();
        const rawItems = body && Array.isArray(body.items) ? body.items : null;

        if (rawItems) {
          return rawItems.map(normalizeCompactCartReasoning);
        }
      } catch (error) {
        backendErrors.push(`${endpoint} (${describeFailure(error)})`);
      }
    }

    // Direct Gemini fallback for batch
    if (runtimeApiKey) {
      const batchPrompt = [
        "You are an ecommerce purchase risk assistant.",
        "For EACH item in cart_items, return one risk analysis object.",
        "Use only evidence in the JSON input. No outside product knowledge.",
        "product fields are raw visible strings from Amazon cart rows.",
        "Rules: flag size_mismatch when size differs from user's usual. Shoes: 2+ full sizes apart = high — count US sizes numerically (4 vs 10 = six sizes, not two). Tops: letter sizes 2+ steps (e.g. S vs L) = high. Pants: waist or inseam 4+ inches off = high. Half-steps (9 vs 9.5) or one letter (S vs M) = moderate unless text shows a huge gap.",
        "Keep summary, action, and sustainability each under 130 characters — one short sentence each, no bullets.",
        "Input JSON:",
        JSON.stringify(batchPayload),
        'Return only valid JSON: {"items": [<one object per cart item in order>]}',
        "Each item:",
        JSON.stringify({
          risk_level: "low | moderate | high",
          tags: ["size_mismatch", "repeat_purchase", "unusual_variant", "duplicate_order"],
          summary: "one short sentence",
          action: "one short suggestion",
          sustainability: "one short sentence"
        })
      ].join("\n");

      const responseSchema = {
        type: "OBJECT",
        properties: {
          items: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                risk_level: { type: "STRING", enum: ["low", "moderate", "high"] },
                tags: { type: "ARRAY", items: { type: "STRING", enum: ["size_mismatch", "repeat_purchase", "unusual_variant", "duplicate_order"] } },
                summary: { type: "STRING" },
                action: { type: "STRING" },
                sustainability: { type: "STRING" }
              },
              required: ["risk_level", "tags", "summary", "action", "sustainability"]
            }
          }
        },
        required: ["items"]
      };

      const direct = await requestDirectGeminiReasoning(batchPrompt, runtimeApiKey, responseSchema);
      const rawItems = direct && Array.isArray(direct.items) ? direct.items : [];
      return rawItems.map(normalizeCompactCartReasoning);
    }

    if (backendErrors.length) {
      throw new Error(`Could not reach reasoning backend. Tried: ${backendErrors.join("; ")}`);
    }

    throw new Error("Gemini API key is not configured and no backend reasoning service is available.");
  }

  async function requestGeminiReasoning(payload, options) {
    const requestOptions = options && typeof options === "object" ? options : {};
    const preferredEndpoint = requestOptions.endpoint || DEFAULT_RETURN_RISK_ENDPOINT;
    const runtimeApiKey = await getGeminiApiKey();
    const backendErrors = [];

    if (!requestOptions.directGeminiOnly) {
      const endpoints = dedupe([preferredEndpoint].concat(FALLBACK_RETURN_RISK_ENDPOINTS));
      const requestBody = runtimeApiKey
        ? { ...payload, runtimeApiKey }
        : payload;

      for (const endpoint of endpoints) {
        try {
          const response = await fetch(endpoint, {
            method: "POST",
            headers: {
              Accept: "application/json",
              "Content-Type": "application/json"
            },
            body: JSON.stringify(requestBody)
          });

          if (!response.ok) {
            throw await buildHttpError(response);
          }

          const body = await response.json();
          return normalizeReasoningResponse(body && body.reasoning ? body.reasoning : body);
        } catch (error) {
          backendErrors.push(`${endpoint} (${describeFailure(error)})`);
        }
      }
    }

    if (runtimeApiKey) {
      const prompt = buildGeminiReasoningPrompt(payload);
      const direct = await requestDirectGeminiReasoning(prompt, runtimeApiKey, buildGeminiResponseSchema(payload));
      return normalizeReasoningResponse(direct);
    }

    if (backendErrors.length) {
      throw new Error(`Could not reach return-risk reasoning backend. Tried: ${backendErrors.join("; ")}`);
    }

    throw new Error("Gemini API key is not configured and no backend reasoning service is available.");
  }

  function buildGeminiReasoningPrompt(payload) {
    if (payload && payload.product_page) {
      return [
        "You are an ecommerce purchase risk assistant for a sustainability focused shopping tool.",
        "You are given structured data extracted from a product page and a user purchase preference profile.",
        "Your job is to decide whether the current item is likely to be returned or may have been added accidentally.",
        "Use only the provided structured inputs.",
        "Do not invent evidence.",
        "Be practical, concise, and conservative.",
        "Important:",
        "You are the only reasoning engine.",
        "There is no local scoring system.",
        "Base your judgment directly on the user profile, current product page data, visible fit guidance, visible review summary language, and any visible Rufus content.",
        "Reasoning priorities:",
        "1. Size and fit guidance matter most for apparel and footwear",
        "2. If the page says runs large or runs small, use that heavily",
        "3. If the selected size conflicts with the user's usual size and page guidance, increase return risk",
        "4. Duplicate recent purchase of a non consumable may indicate accidental order",
        "5. Repeat purchase of a consumable should usually not be treated as accidental",
        "6. Unfamiliar brand, unusual color, scent, or flavor can slightly increase risk",
        "7. Prefer concise recommendations that help the user decide before buying",
        "8. Focus on reducing avoidable returns and waste",
        "9. user_profile.possibleDuplicates contains the strongest duplicate candidates and should be treated as high-signal evidence when present",
        "10. Map apparel items to the closest size category in user_profile.topSizesByCategory, such as shirts, pants, or outerwear, when comparing sizes",
        "11. If the usual size and selected size are far apart and the page also says runs large or size down, that should usually produce at least moderate return risk",
        "12. If user_profile.possibleDuplicates shows an exact recent non-consumable duplicate, accidental_order_probability should usually be at least 0.65 unless the page data suggests an intentional variant change",
        "13. If fit snippets conflict (e.g. true to size in one place vs reviewers saying size down elsewhere), weigh review text and the selected size together; do not assign high risk for a single half-size step from usual unless reviews clearly signal runs large/small for this product.",
        "14. Footwear: compare numeric US sizes from user_profile and product_page. State the exact gap (e.g. usual US 4 vs selected US 10 = six full sizes larger). Never say 'two sizes' unless the numeric difference is 2.0 full sizes.",
        "Size-based risk rules (apply strictly):",
        "- If user has a known usual size for this category and the selected size matches → low risk from size",
        "- If selected size differs slightly (e.g. 9 vs 9.5, S vs M, 32x30 vs 32x32) → moderate risk, tag size_mismatch",
        "- If selected shoe size differs from usual by two or more full sizes (e.g. 6 vs 10, 8 vs 11) → high risk, tag size_mismatch",
        "- For tops/dresses: letter sizes two or more steps apart (e.g. S vs L, M vs XXL) → high risk, tag size_mismatch",
        "- For pants: waist or inseam four or more inches off usual (e.g. 32x30 vs 38x34) → high risk, tag size_mismatch",
        "- If selected size differs significantly (e.g. 9 vs 12, S vs XL, 32x30 vs 36x32) → high risk, tag size_mismatch",
        "- If page says runs large or runs small and the user has not accounted for that → increase risk by one level",
        "- If no size information is available for this item type, do not penalize for size",
        "Input JSON:",
        JSON.stringify(payload),
        "Return only valid JSON in this exact schema:",
        JSON.stringify({
          risk_level: "low | moderate | high",
          tags: ["size_mismatch", "repeat_purchase", "unusual_variant", "duplicate_order"],
          summary: "one short sentence explaining the main insight",
          action: "one short suggestion",
          sustainability: "one short sentence about environmental impact"
        })
      ].join("\n");
    }

    return [
      "You are an ecommerce purchase risk assistant for a sustainability-focused shopping tool.",
      "Your job is to analyze a cart item using:",
      "1. The user's purchase history and preferences",
      "2. The current product details",
      "3. Any visible fit guidance or page signals",
      "Return concise, UI-ready output.",
      "Do not repeat information.",
      "Do not explain the same idea twice.",
      "Keep everything short and clear.",
      "Important:",
      "1. You are the only reasoning engine.",
      "2. Use only evidence present in the JSON input.",
      "3. Do not use outside product knowledge or generic assumptions.",
      "4. product fields are raw visible strings from a single Amazon cart row. Infer item type, size, variant, price, quantity, and consumable vs non-consumable status from those strings.",
      "5. Keep return risk separate from intentionality. An item can be intentional and still have a meaningful size risk.",
      "Rules:",
      "- If user has bought the same item before, treat that as intentional evidence.",
      "- If quantity > 1 and matches past behavior, treat that as intentional evidence.",
      "- If size differs from the user's usual size, flag size mismatch.",
      "- If size is close, like 10 vs 9.5, use only a mild warning.",
      "- For apparel and shoes, prioritize fit accuracy.",
      "- For named alpha sizes, differences like medium vs x-large or xx-large are major mismatches.",
      "- Major apparel or footwear size mismatches should usually be at least moderate risk even if the purchase looks intentional, unless past purchases clearly show the same size or same variant.",
      "- If the user bought the same item before but the past size or variant differs from the current visible size or variant, do not treat it as a safe repeat purchase. Treat it as a variant change and keep size mismatch as the stronger signal.",
      "- Only use repeat_purchase or duplicate_order when the same item is being purchased again in the same size or when no size/variant evidence is available.",
      "- Quantity alone does not cancel a major apparel or footwear size mismatch.",
      "- Do not claim a brand is familiar unless it appears in user_profile.topBrands, user_profile.recentPurchases, or user_profile.repeatPurchasePatterns.",
      "- Do not overstate risk if signals are weak.",
      "- Avoid repeating the same reasoning in multiple fields.",
      "Input JSON:",
      JSON.stringify(payload),
      "Return only valid JSON in this exact schema:",
      JSON.stringify({
        risk_level: "low | moderate | high",
        tags: ["size_mismatch", "repeat_purchase", "unusual_variant", "duplicate_order"],
        summary: "one short sentence explaining the main insight",
        action: "one short suggestion",
        sustainability: "one short sentence about impact"
      })
    ].join("\n");
  }

  async function requestDirectGeminiReasoning(prompt, apiKey, responseSchema) {
    const attempted = [];

    for (const model of DIRECT_GEMINI_MODEL_CANDIDATES) {
      try {
        const generationConfig = {
          responseMimeType: "application/json",
          temperature: 0.2
        };

        if (responseSchema) {
          generationConfig.responseSchema = responseSchema;
        }

        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig
            })
          }
        );

        const envelope = await response.json();

        if (!response.ok) {
          const message = envelope && envelope.error && envelope.error.message
            ? envelope.error.message
            : `HTTP ${response.status}`;
          throw new Error(message);
        }

        const text = envelope &&
          envelope.candidates &&
          envelope.candidates[0] &&
          envelope.candidates[0].content &&
          envelope.candidates[0].content.parts &&
          envelope.candidates[0].content.parts[0] &&
          envelope.candidates[0].content.parts[0].text;

        if (!text) {
          throw new Error("Gemini returned no content text.");
        }

        return extractFirstJson(text);
      } catch (error) {
        attempted.push(`${model} (${describeFailure(error)})`);
      }
    }

    throw new Error(`All Gemini models failed. Tried: ${attempted.join(", ")}`);
  }

  function normalizeReasoningResponse(raw) {
    if (raw && typeof raw === "object" && typeof raw.risk_level === "string") {
      return normalizeCompactCartReasoning(raw);
    }

    const primaryReason = PRIMARY_REASON_VALUES.has(sanitizeText(raw && raw.primary_reason).toLowerCase())
      ? sanitizeText(raw && raw.primary_reason).toLowerCase()
      : "none";
    const explanation = sanitizeText(raw && raw.explanation);
    const returnProbability = normalizeLegacyReturnProbability(
      clamp01(raw && raw.return_probability),
      primaryReason,
      explanation
    );
    const recommendedAction = RECOMMENDED_ACTION_VALUES.has(sanitizeText(raw && raw.recommended_action).toLowerCase())
      ? sanitizeText(raw && raw.recommended_action).toLowerCase()
      : "keep";
    const warningMessages = compactStringList(raw && raw.warning_messages, 3, 160);

    return {
      return_probability: returnProbability,
      accidental_order_probability: clamp01(raw && raw.accidental_order_probability),
      primary_reason: primaryReason,
      explanation,
      recommended_action: recommendedAction,
      warning_messages: warningMessages,
      sustainability_message: sanitizeText(raw && raw.sustainability_message),
      risk_level: probabilityToRiskLevel(returnProbability),
      tags: inferLegacyCartTags(primaryReason, sanitizeText(raw && raw.explanation)),
      summary_text: buildLegacySummaryText(warningMessages, sanitizeText(raw && raw.explanation)),
      action_text: buildLegacyActionText(recommendedAction, primaryReason)
    };
  }

  function normalizeCompactCartReasoning(raw) {
    const tags = compactCartTags(raw && raw.tags);
    const hasSizeMismatch = tags.includes("size_mismatch")
      || sanitizeText(raw && (raw.primary_reason || raw.reason)).toLowerCase() === "size_mismatch";
    // Accept both raw Gemini field names (summary/action/sustainability) and
    // already-normalized backend field names (explanation/summary_text, action_text, sustainability_message).
    const summary = sanitizeText(raw && (raw.summary || raw.explanation || raw.summary_text));
    const actionText = sanitizeText(raw && (raw.action || raw.action_text));
    const sustainability = sanitizeText(raw && (raw.sustainability || raw.sustainability_message));

    const riskLevel = adjustCompactRiskLevel(
      sanitizeText(raw && raw.risk_level),
      hasSizeMismatch,
      summary
    );

    const primaryReason = hasSizeMismatch
      ? "size_mismatch"
      : tags.includes("duplicate_order")
        ? "duplicate_order"
        : tags.includes("unusual_variant")
          ? "unusual_variant"
          : "none";
    const recommendedAction = primaryReason === "size_mismatch"
      ? "review_size"
      : primaryReason === "duplicate_order"
        ? "remove_duplicate"
        : primaryReason === "unusual_variant"
          ? "compare_with_past_purchase"
          : tags.includes("repeat_purchase")
            ? "keep"
            : "confirm_order";

    const summaryShort = truncateUiText(summary, 160);
    const actionShort = truncateUiText(actionText, 120);
    const sustainShort = truncateUiText(sustainability, 140);
    const conf = inferConfidenceLevel({
      risk_level: riskLevel,
      tags,
      summary_text: summaryShort,
      explanation: summaryShort
    });

    return {
      return_probability: riskLevelToProbability(riskLevel),
      accidental_order_probability: tags.includes("duplicate_order") ? 0.7 : 0,
      primary_reason: primaryReason,
      explanation: summaryShort,
      recommended_action: recommendedAction,
      warning_messages: summaryShort ? [summaryShort] : [],
      sustainability_message: sustainShort,
      risk_level: riskLevel,
      tags,
      summary_text: summaryShort,
      action_text: actionShort,
      confidence: conf.confidence,
      confidence_reason: conf.confidence_reason
    };
  }

  /**
   * Aligns UI risk with model output: slight half-step mismatches (e.g. 9.5 vs 10) stay moderate unless
   * the summary clearly describes a major size gap. Never force "high" solely because of size_mismatch tag.
   */
  function adjustCompactRiskLevel(rawRiskLevel, hasSizeMismatch, summary) {
    let level = sanitizeText(rawRiskLevel).toLowerCase();
    if (level !== "high" && level !== "moderate" && level !== "low") {
      level = "low";
    }

    if (hasSizeMismatch && level === "low") {
      level = "moderate";
    }

    if (hasSizeMismatch && level === "high" && isSlightSizeMismatchSummary(summary)) {
      level = "moderate";
    }

    if (hasSizeMismatch && isLargeApparelSizeMismatchSummary(summary)) {
      if (level === "low" || level === "moderate") {
        level = "high";
      }
    }

    return level;
  }

  /**
   * Footwear US sizes, letter sizes (tops), waist×inseam (pants), and strong wording.
   */
  function isLargeApparelSizeMismatchSummary(text) {
    const s = sanitizeText(text).toLowerCase();
    if (!s) {
      return false;
    }

    if (/\b(significantly|much smaller|much larger|dramatically|far apart|several sizes|multiple sizes)\b/i.test(s)) {
      return true;
    }

    if (/\b(significant|substantial)\b.*\b(smaller|larger|difference|gap|mismatch)\b/i.test(s)) {
      return true;
    }

    if (largeShoeSizeGapInSummary(s)) {
      return true;
    }

    if (largeLetterSizeGapInSummary(s)) {
      return true;
    }

    if (largePantsMeasurementGapInSummary(s)) {
      return true;
    }

    return false;
  }

  function largeShoeSizeGapInSummary(s) {
    const nums = s.match(/\b(?:1[0-5]|[4-9])(?:\.5)?\b/g);
    if (!nums || nums.length < 2) {
      return false;
    }
    const vals = [];
    for (const n of nums) {
      const v = parseFloat(n);
      if (Number.isFinite(v) && v >= 4 && v <= 15) {
        vals.push(v);
      }
    }
    if (vals.length < 2) {
      return false;
    }
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    return max - min >= 2;
  }

  function letterSizeOrdinal(token) {
    const t = String(token || "").toLowerCase().trim();
    if (t === "xxs" || t === "xx-small") return 0;
    if (t === "xs" || t === "x-small") return 1;
    if (t === "s" || t === "small") return 2;
    if (t === "m" || t === "medium") return 3;
    if (t === "l" || t === "large") return 4;
    if (t === "xl" || t === "x-large" || t === "xlarge") return 5;
    if (t === "xxl" || t === "2xl" || t === "xx-large") return 6;
    if (t === "xxxl" || t === "3xl" || t === "xxx-large") return 7;
    return -1;
  }

  function largeLetterSizeGapInSummary(s) {
    const re = /\b(xx-small|xxs|x-small|xs|small|medium|large|x-large|xlarge|xl|xx-large|xxl|2xl|xxxl|3xl|xxx-large|s|m|l)\b/gi;
    const ordinals = [];
    let m;
    while ((m = re.exec(s)) !== null) {
      const ord = letterSizeOrdinal(m[1]);
      if (ord >= 0) {
        ordinals.push(ord);
      }
    }
    if (ordinals.length < 2) {
      return false;
    }
    const uniq = [...new Set(ordinals)];
    if (uniq.length < 2) {
      return false;
    }
    const min = Math.min(...uniq);
    const max = Math.max(...uniq);
    return max - min >= 2;
  }

  function largePantsMeasurementGapInSummary(s) {
    const pairRe = /\b(\d{2})\s*[x×]\s*(\d{2})\b/g;
    const pairs = [];
    let m;
    while ((m = pairRe.exec(s)) !== null) {
      pairs.push({
        w: parseInt(m[1], 10),
        inseam: parseInt(m[2], 10)
      });
    }
    if (pairs.length >= 2) {
      const wDiff = Math.abs(pairs[0].w - pairs[1].w);
      const iDiff = Math.abs(pairs[0].inseam - pairs[1].inseam);
      if (wDiff >= 4 || iDiff >= 4) {
        return true;
      }
    }

    const contextHint = /\b(pant|jean|denim|trouser|inseam|waist|length)\b/i.test(s);
    if (contextHint) {
      const inchNums = s.match(/\b(2[8-9]|[34][0-9]|5[0-4])\b/g);
      if (inchNums && inchNums.length >= 2) {
        const vals = inchNums
          .map((x) => parseInt(x, 10))
          .filter((n) => n >= 28 && n <= 54);
        if (vals.length >= 2) {
          const lo = Math.min(...vals);
          const hi = Math.max(...vals);
          if (hi - lo >= 4) {
            return true;
          }
        }
      }
    }

    return false;
  }

  function isSlightSizeMismatchSummary(text) {
    const s = sanitizeText(text).toLowerCase();
    if (!s) {
      return false;
    }

    if (/\b(significant|significantly|major|substantial|far apart|two full|three sizes|multiple sizes|several sizes)\b/i.test(s)) {
      return false;
    }

    if (/\b(9\.?\s*5|9\s*½|nine[\s.]*point[\s.]*five)\b.*\b(10|ten)\b|\b(10|ten)\b.*\b(9\.?\s*5|9\s*½)\b/i.test(s)) {
      return true;
    }

    if (/\b(half[- ]?size|half size|one half|0\.5\b|\.5\s*(size|step))\b/i.test(s)) {
      return true;
    }

    if (/\b(slight|minor|small|narrow)\b.*\b(difference|mismatch|gap)\b/i.test(s)) {
      return true;
    }

    if (/\bone (size|letter|step)\b.*\b(difference|off)\b/i.test(s)) {
      return true;
    }

    return false;
  }

  function describeReasoningFailure(error) {
    const msg = sanitizeText(error && error.message) || "";
    if (/expired|api key/i.test(msg)) {
      return "Gemini API key is invalid or expired. Check the backend .env and restart the server.";
    }
    if (/404|NOT_FOUND|not found|deprecated/i.test(msg)) {
      return "Gemini model not available for this API key. The backend will retry with the next model.";
    }
    if (/network|fetch|ECONNREFUSED|Failed to fetch/i.test(msg)) {
      return "Local backend is unreachable. Make sure the server is running on port 3000.";
    }
    if (msg) {
      return `Gemini reasoning failed: ${msg}`;
    }
    return "Gemini reasoning unavailable.";
  }

  function truncateUiText(value, maxChars) {
    const t = sanitizeText(value);
    if (!t) return "";
    if (t.length <= maxChars) return t;
    return `${t.slice(0, Math.max(0, maxChars - 1)).trim()}…`;
  }

  function inferConfidenceLevel(reasoning) {
    const r = reasoning && typeof reasoning === "object" ? reasoning : {};
    const tags = Array.isArray(r.tags) ? r.tags : [];
    const rl = r.risk_level ? String(r.risk_level).toLowerCase() : "";
    const summary = sanitizeText(r.summary_text || r.summaryText || r.explanation);
    if (r.confidence) {
      const c = String(r.confidence).toLowerCase();
      if (c === "high" || c === "medium" || c === "low") {
        return {
          confidence: c,
          confidence_reason: sanitizeText(r.confidence_reason) || "Model-reported confidence"
        };
      }
    }
    if (tags.includes("size_mismatch") && (rl === "high" || /\b(two|2|three|3|\d+\s*(vs|versus))\b/i.test(summary))) {
      return { confidence: "high", confidence_reason: "Strong size mismatch signal" };
    }
    if (tags.includes("size_mismatch") || tags.includes("duplicate_order")) {
      return { confidence: "medium", confidence_reason: "Clear tag + profile overlap" };
    }
    if (tags.length || summary.length > 20) {
      return { confidence: "medium", confidence_reason: "Mixed signals from cart text" };
    }
    return { confidence: "low", confidence_reason: "Limited evidence in visible text" };
  }

  function buildWhyMatters(reasoning, error) {
    if (error || !reasoning) return "";
    const sus = truncateUiText(reasoning.sustainability_message, 180);
    const pr = reasoning.primary_reason || "none";
    const hint = pr === "size_mismatch"
      ? "Returns often ship back separately, adding packaging and transport emissions."
      : pr === "duplicate_order"
        ? "Duplicate buys increase unnecessary shipments and waste when one order would do."
        : "Reviewing fit and intent before checkout cuts avoidable returns.";
    // sustainability_message is not shown in UI; keep "Why this matters" to the concrete impact line only.
    if (sus) return truncateUiText(hint, 280);
    return truncateUiText(sus || hint, 280);
  }

  function mergeWithReasoning(reasoning, error) {
    const finalReturn = reasoning ? clamp01(reasoning.return_probability) : 0;
    const finalAccidental = reasoning ? clamp01(reasoning.accidental_order_probability) : 0;
    const warningMessages = reasoning && reasoning.warning_messages && reasoning.warning_messages.length
      ? reasoning.warning_messages
      : [];
    const conf = inferConfidenceLevel(reasoning || {});

    return {
      return_probability: finalReturn,
      accidental_order_probability: finalAccidental,
      primary_reason: reasoning ? reasoning.primary_reason : "none",
      explanation: reasoning && reasoning.explanation
        ? reasoning.explanation
        : describeReasoningFailure(error),
      recommended_action: reasoning ? reasoning.recommended_action : "confirm_order",
      warning_messages: warningMessages,
      // Do not surface model "sustainability" one-liners (generic boilerplate); impact stays in why_matters.
      sustainability_message: "",
      risk_level: reasoning && reasoning.risk_level
        ? reasoning.risk_level
        : finalReturn >= 0.7 ? "high" : finalReturn >= 0.45 ? "moderate" : "low",
      label: reasoning && reasoning.risk_level
        ? `${reasoning.risk_level} return risk`
        : finalReturn >= 0.7 ? "high return risk" : finalReturn >= 0.45 ? "moderate return risk" : "low return risk",
      accidentalLabel: finalAccidental >= 0.6 ? "possible accidental order" : "",
      tags: reasoning && Array.isArray(reasoning.tags) ? reasoning.tags : [],
      summaryText: truncateUiText(
        reasoning && (reasoning.summary_text || reasoning.summaryText) ? (reasoning.summary_text || reasoning.summaryText) : "",
        160
      ),
      actionText: truncateUiText(reasoning && reasoning.action_text ? reasoning.action_text : "", 120),
      confidence: conf.confidence,
      confidence_reason: conf.confidence_reason,
      why_matters: buildWhyMatters(reasoning, error),
      impact_line: truncateUiText(
        reasoning && reasoning.impact_line ? reasoning.impact_line : "",
        120
      ),
      sustainability: {
        avoidableReturnEvent: false,
        estimatedAddedShippingKg: 0,
        scorePenalty: 0,
        message: ""
      }
    };
  }

  function parseUsShoeSizeNumeric(text) {
    if (text == null || typeof text !== "string") return null;
    const s = String(text).replace(/,/g, ".").trim();
    if (!s) return null;
    const re = /\b(\d{1,2}(?:\.\d)?)\b/g;
    let m;
    while ((m = re.exec(s)) !== null) {
      const v = parseFloat(m[1]);
      if (Number.isFinite(v) && v >= 3 && v <= 16) {
        return v;
      }
    }
    return null;
  }

  function isLikelyFootwearContext(title) {
    return /\b(shoe|sneaker|boot|sandal|cleat|footwear)\b/i.test(sanitizeText(title || ""));
  }

  /**
   * Overrides model copy when US shoe sizes are known — e.g. 4 vs 10 is six full sizes, not "two sizes".
   */
  function applyDeterministicFootwearSizeSummary(merged, profile, ctx) {
    if (!merged || typeof merged !== "object") return merged;
    const tags = Array.isArray(merged.tags) ? merged.tags : [];
    const mismatch = merged.primary_reason === "size_mismatch" || tags.includes("size_mismatch");
    if (!mismatch) return merged;

    if (!ctx || !isLikelyFootwearContext(ctx.title)) return merged;

    const shoes = profile && profile.topSizesByCategory && profile.topSizesByCategory.shoes;
    const usualFromProfile = Array.isArray(shoes) && shoes[0] && shoes[0].value ? String(shoes[0].value) : "";
    const usualFromPreferred = profile && (profile.preferredShoeSize || profile.preferred_shoe_size);
    const usual = parseUsShoeSizeNumeric(usualFromProfile || String(usualFromPreferred || ""));

    const selectedStr = [
      ctx.selectedSize,
      ctx.sizeText,
      ctx.variationText,
      ctx.selectedVariantInfo
    ].filter(Boolean).join(" ");
    const selected = parseUsShoeSizeNumeric(selectedStr);

    if (usual == null || selected == null) return merged;

    const gap = Math.abs(selected - usual);
    if (gap < 0.5) return merged;

    const nFull = Math.round(gap * 2) / 2;
    let line;
    if (nFull % 1 === 0) {
      const n = Math.round(nFull);
      if (selected > usual) {
        line = `US ${selected} is ${n} full size${n === 1 ? "" : "s"} larger than your usual US ${usual}.`;
      } else {
        line = `US ${selected} is ${n} full size${n === 1 ? "" : "s"} smaller than your usual US ${usual}.`;
      }
    } else {
      line = `US ${selected} vs your usual US ${usual} — about ${nFull} US sizes apart.`;
    }

    merged.summaryText = truncateUiText(line, 160);
    merged.explanation = merged.summaryText;
    if (Array.isArray(merged.warning_messages) && merged.warning_messages.length) {
      merged.warning_messages = [merged.summaryText];
    }
    return merged;
  }

  function compactTopSizesByCategory(source) {
    const input = source && typeof source === "object" ? source : {};
    const output = {};

    for (const category of ["shoes", "shirts", "pants", "outerwear"]) {
      if (!Array.isArray(input[category])) {
        continue;
      }

      output[category] = input[category]
        .slice(0, 3)
        .map((entry) => ({
          value: sanitizeText(entry && entry.value).toLowerCase(),
          count: normalizePositiveInteger(entry && entry.count, 0)
        }))
        .filter((entry) => entry.value);
    }

    return output;
  }

  function compactTopList(entries) {
    const list = Array.isArray(entries) ? entries : [];
    return list
      .slice(0, 5)
      .map((entry) => ({
        value: sanitizeText(entry && entry.value).toLowerCase(),
        count: normalizePositiveInteger(entry && entry.count, 0)
      }))
      .filter((entry) => entry.value);
  }

  function compactRepeatPatterns(patterns) {
    const list = Array.isArray(patterns) ? patterns : [];
    return list.slice(0, 12).map((pattern) => ({
      signature: sanitizeText(pattern && pattern.signature),
      title: sanitizeText(pattern && pattern.title),
      category: sanitizeText(pattern && pattern.category),
      isConsumable: Boolean(pattern && pattern.isConsumable),
      orderCount: normalizePositiveInteger(pattern && pattern.orderCount, 0),
      variantCount: normalizePositiveInteger(pattern && pattern.variantCount, 0),
      lastPurchasedAt: sanitizeText(pattern && pattern.lastPurchasedAt)
    })).filter((pattern) => pattern.signature || pattern.title);
  }

  function compactRecentPurchases(entries) {
    const list = Array.isArray(entries) ? entries : [];
    return list.slice(0, 6).map((entry) => ({
      title: sanitizeText(entry && entry.title),
      brand: sanitizeText(entry && entry.brand),
      category: sanitizeText(entry && entry.category),
      size: sanitizeText(entry && entry.size),
      color: sanitizeText(entry && entry.color),
      flavor: sanitizeText(entry && entry.flavor),
      scent: sanitizeText(entry && entry.scent),
      quantity: normalizePositiveInteger(entry && entry.quantity, 1),
      isConsumable: Boolean(entry && entry.isConsumable),
      purchasedAt: sanitizeText(entry && entry.purchasedAt),
      duplicateCandidate: Boolean(entry && entry.duplicateCandidate),
      matchReason: sanitizeText(entry && entry.matchReason)
    })).filter((entry) => entry.title);
  }

  function compactPatternObject(patternObject) {
    const source = patternObject && typeof patternObject === "object" ? patternObject : {};
    const output = {};

    for (const [key, value] of Object.entries(source)) {
      if (Array.isArray(value)) {
        output[key] = compactUnknownArray(value);
      } else if (value && typeof value === "object") {
        output[key] = compactPatternObject(value);
      } else if (typeof value === "string") {
        output[key] = truncateText(value, 180);
      } else if (typeof value === "number" || typeof value === "boolean") {
        output[key] = value;
      }
    }

    return output;
  }

  function compactUnknownArray(values) {
    return values.slice(0, 6).map((value) => {
      if (typeof value === "string") {
        return truncateText(value, 180);
      }

      if (!value || typeof value !== "object") {
        return value;
      }

      const output = {};
      for (const [key, entryValue] of Object.entries(value)) {
        if (typeof entryValue === "string") {
          output[key] = truncateText(entryValue, 180);
        } else if (typeof entryValue === "number" || typeof entryValue === "boolean") {
          output[key] = entryValue;
        }
      }
      return output;
    });
  }

  function findRecentSimilarPurchases(currentItem, recentPurchases) {
    const items = Array.isArray(recentPurchases) ? recentPurchases : [];
    if (!currentItem || !items.length) {
      return [];
    }

    const currentTokens = significantTitleTokens(currentItem.title);
    const currentSignature = sanitizeText(currentItem.signature);
    const currentAsin = sanitizeText(currentItem.asin);
    const currentBrand = canonical(currentItem.brand);
    const currentCategory = canonical(currentItem.category);
    const now = Date.now();

    return items
      .map((purchase) => {
        const matchReason = classifyPurchaseSimilarity(
          {
            asin: currentAsin,
            signature: currentSignature,
            brand: currentBrand,
            category: currentCategory,
            tokens: currentTokens,
            variantSignature: sanitizeText(currentItem.variantSignature),
            isConsumable: Boolean(currentItem.isConsumable)
          },
          purchase
        );

        if (!matchReason) {
          return null;
        }

        const purchasedAt = sanitizeText(purchase && purchase.purchasedAt);
        const ageDays = purchasedAt ? Math.max(0, (now - Date.parse(purchasedAt)) / (1000 * 60 * 60 * 24)) : 9999;
        const duplicateCandidate = !currentItem.isConsumable
          && (matchReason === "asin_match" || matchReason === "exact_signature")
          && ageDays <= 180;

        return {
          title: sanitizeText(purchase && purchase.title),
          brand: sanitizeText(purchase && purchase.brand),
          category: sanitizeText(purchase && purchase.category),
          size: sanitizeText(purchase && purchase.size),
          color: sanitizeText(purchase && purchase.color),
          flavor: sanitizeText(purchase && purchase.flavor),
          scent: sanitizeText(purchase && purchase.scent),
          quantity: normalizePositiveInteger(purchase && purchase.quantity, 1),
          isConsumable: Boolean(purchase && purchase.isConsumable),
          purchasedAt,
          duplicateCandidate,
          matchReason
        };
      })
      .filter(Boolean)
      .sort((left, right) => Date.parse(right.purchasedAt || "") - Date.parse(left.purchasedAt || ""))
      .slice(0, 6);
  }

  function classifyPurchaseSimilarity(current, purchase) {
    if (!purchase || typeof purchase !== "object") {
      return "";
    }

    const purchaseAsin = sanitizeText(purchase.asin);
    const purchaseSignature = sanitizeText(purchase.signature);
    const purchaseBrand = canonical(purchase.brand);
    const purchaseCategory = canonical(purchase.category);
    const purchaseTokens = significantTitleTokens(purchase.title);

    if (current.asin && purchaseAsin && current.asin === purchaseAsin) {
      return "asin_match";
    }

    if (current.signature && purchaseSignature && current.signature === purchaseSignature) {
      return "exact_signature";
    }

    if (
      current.brand &&
      current.category &&
      purchaseBrand &&
      purchaseCategory &&
      current.brand === purchaseBrand &&
      current.category === purchaseCategory &&
      countTokenOverlap(current.tokens, purchaseTokens) >= 2
    ) {
      return "brand_category_overlap";
    }

    return "";
  }

  function inferCategory(text) {
    const t = String(text || "");
    if (/\b(shoe|shoes|sneaker|boot|loafer|sandal|slipper|heel|cleat|footwear)\b/i.test(t)) return "shoes";
    if (/\b(jacket|coat|parka|blazer|windbreaker|outerwear)\b/i.test(t)) return "outerwear";
    if (/\b(pant|pants|jean|jeans|jogger|joggers|legging|leggings|shorts?)\b/i.test(t)) return "pants";
    if (/\b(shirt|tee|t-shirt|t shirt|hoodie|crewneck|jersey|tank top|top|pullover)\b/i.test(t)) return "shirts";
    if (/\b(dress|apparel|sweater|clothing)\b/i.test(t)) return "apparel";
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
      return canonical(normalizeDetectedSizeValue(direct));
    }

    const title = sanitizeText(rawItem && rawItem.title);
    const variation = sanitizeText(rawItem && rawItem.variationText);
    const labeledMatch = `${variation} ${title} ${String(combinedText || "")}`.match(/\bsize\s*[:\-]?\s*((?:xx|x)?-?(?:small|large)|xxs|xs|s|m|l|xl|xxl|xxxl|small|medium|large|[0-9]{1,2}(?:\.[0-9])?|[0-9]{2}\s*x\s*[0-9]{2})\b/i);
    if (labeledMatch && labeledMatch[1]) {
      return canonical(normalizeDetectedSizeValue(labeledMatch[1]));
    }

    const inferred = inferUnlabeledSize(`${variation} ${title}`, inferCategory(`${title} ${variation}`));
    return inferred ? canonical(normalizeDetectedSizeValue(inferred)) : "";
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
    if (
      category === "shoes"
      || category === "shirts"
      || category === "pants"
      || category === "outerwear"
      || category === "apparel"
      || category === "electronics"
    ) {
      return false;
    }

    if (category === "skincare" || category === "supplements" || category === "grocery") {
      return true;
    }

    return /\b(shampoo|cleanser|soap|lotion|sunscreen|vitamin|supplement|coffee|tea|snack|food|body wash)\b/i.test(combinedText || "");
  }

  function inferUnlabeledSize(text, category) {
    const source = sanitizeText(text);
    if (!source) {
      return "";
    }

    const namedMatch = source.match(/\b(xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|xxs|xs|xl|xxl|xxxl)\b/i);
    if (namedMatch && namedMatch[1]) {
      return namedMatch[1];
    }

    const inseamMatch = source.match(/\b(\d{2}\s*x\s*\d{2})\b/i);
    if (inseamMatch && inseamMatch[1]) {
      return inseamMatch[1];
    }

    if (category === "shoes" || /\b(us|shoe|shoes|sneaker|sneakers|boots?)\b/i.test(source)) {
      const numericMatch = source.match(/(?:^|[\s,(])(\d{1,2}(?:\.\d)?)(?=(?:[\s,)]|$))/);
      if (numericMatch && numericMatch[1]) {
        return numericMatch[1];
      }
    }

    return "";
  }

  function normalizeDetectedSizeValue(value) {
    const normalized = sanitizeText(value).toLowerCase();

    switch (normalized) {
      case "xxs":
        return "xx-small";
      case "xs":
        return "x-small";
      case "s":
        return "small";
      case "m":
        return "medium";
      case "l":
        return "large";
      case "xl":
        return "x-large";
      case "xxl":
        return "xx-large";
      case "xxxl":
        return "xxx-large";
      default:
        return normalized;
    }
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

  function mergeManualTopEntries(manualValues, existingEntries) {
    const output = [];
    const seen = new Set();

    for (const value of manualValues) {
      const normalized = String(value || "").trim().toLowerCase();
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      output.push({ value: normalized, count: 999 });
    }

    for (const entry of existingEntries || []) {
      const normalized = String(entry && entry.value ? entry.value : "").trim().toLowerCase();
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      output.push({ value: normalized, count: Number(entry.count) || 1 });
    }

    return output.slice(0, 6);
  }

  function normalizeManualPreferences(input) {
    const empty = createEmptyManualPreferences();
    if (!input || typeof input !== "object") {
      return empty;
    }

    const sizes = input.preferredSizesByCategory && typeof input.preferredSizesByCategory === "object"
      ? input.preferredSizesByCategory
      : {};

    return {
      preferredSizesByCategory: {
        shoes: normalizeSize(sizes.shoes || empty.preferredSizesByCategory.shoes),
        shirts: normalizeSize(sizes.shirts || empty.preferredSizesByCategory.shirts),
        pants: normalizeSize(sizes.pants || empty.preferredSizesByCategory.pants),
        outerwear: normalizeSize(sizes.outerwear || empty.preferredSizesByCategory.outerwear)
      },
      topColors: splitCsvList(Array.isArray(input.topColors) ? input.topColors.join(",") : input.topColors),
      topBrands: splitCsvList(Array.isArray(input.topBrands) ? input.topBrands.join(",") : input.topBrands)
    };
  }

  function createEmptyManualPreferences() {
    return {
      preferredSizesByCategory: {
        shoes: "",
        shirts: "",
        pants: "",
        outerwear: ""
      },
      topColors: [],
      topBrands: []
    };
  }

  function splitCsvList(value) {
    return String(value || "")
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 6);
  }

  function hasMeaningfulProfile(profile) {
    if (!profile || typeof profile !== "object") {
      return false;
    }

    return Boolean(
      (profile.topSizesByCategory && Object.keys(profile.topSizesByCategory).length)
      || (Array.isArray(profile.topColors) && profile.topColors.length)
      || (Array.isArray(profile.topBrands) && profile.topBrands.length)
      || (Array.isArray(profile.repeatPurchasePatterns) && profile.repeatPurchasePatterns.length)
    );
  }

  function normalizeSize(value) {
    return sanitizeText(value).toLowerCase();
  }

  function significantTitleTokens(value) {
    const stopWords = new Set([
      "the", "and", "for", "with", "from", "pack", "count", "size", "color",
      "mens", "women", "womens", "men", "item", "inch", "inches", "ounce", "ounces"
    ]);

    return String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(/\s+/)
      .filter((token) => token.length >= 3 && !stopWords.has(token));
  }

  function countTokenOverlap(left, right) {
    const rightSet = new Set(right || []);
    return (left || []).filter((token) => rightSet.has(token)).length;
  }

  function normalizePositiveInteger(value, fallback) {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }

  function normalizeNumber(value) {
    if (value == null || value === "") {
      return null;
    }

    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function compactStringList(values, maxItems, maxChars) {
    const list = Array.isArray(values) ? values : [];
    const seen = new Set();
    const output = [];

    for (const value of list) {
      const normalized = truncateText(sanitizeText(value), maxChars || 180);
      if (!normalized) {
        continue;
      }

      const key = normalized.toLowerCase();
      if (seen.has(key)) {
        continue;
      }

      seen.add(key);
      output.push(normalized);

      if (output.length >= (maxItems || 5)) {
        break;
      }
    }

    return output;
  }

  function buildProductSignature(category, title, variationText) {
    const reduced = canonical(`${category || ""} ${title || ""} ${variationText || ""}`)
      .replace(/\b(?:size|color|flavor|flavour|scent)\b.*$/i, "")
      .replace(/\b(?:\d+(\.\d+)?\s*(oz|ounce|ounces|ml|pack|count|ct|ft|inch|inches))\b/gi, "")
      .replace(/\b(?:black|blue|red|green|white|gray|grey|pink|purple|brown|beige|yellow|orange|silver)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim();

    return toSignature(reduced);
  }

  function buildVariantSignature(size, color, flavor, scent, variationText) {
    return toSignature(`${size || ""} ${color || ""} ${flavor || ""} ${scent || ""} ${variationText || ""}`);
  }

  function canonical(value) {
    return sanitizeText(value).toLowerCase();
  }

  function sanitizeText(value) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  }

  function truncateText(value, maxLength) {
    const text = sanitizeText(value);
    if (!text || !maxLength || text.length <= maxLength) {
      return text;
    }

    return `${text.slice(0, maxLength - 1).trim()}…`;
  }

  function toSignature(value) {
    return canonical(value).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }

  function extractAsinFromUrl(url) {
    const source = sanitizeText(url);
    if (!source) {
      return "";
    }

    const match = source.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
    return match && match[1] ? match[1].toUpperCase() : "";
  }

  function compactCartTags(values) {
    const list = Array.isArray(values) ? values : [];
    const seen = new Set();
    const output = [];

    for (const value of list) {
      const normalized = sanitizeText(value).toLowerCase();
      if (!CART_TAG_VALUES.has(normalized) || seen.has(normalized)) {
        continue;
      }
      seen.add(normalized);
      output.push(normalized);
      if (output.length >= 4) {
        break;
      }
    }

    return output;
  }

  function riskLevelToProbability(riskLevel) {
    switch (riskLevel) {
      case "high":
        return 0.8;
      case "moderate":
        return 0.55;
      default:
        return 0.2;
    }
  }

  function probabilityToRiskLevel(probability) {
    if (probability >= 0.7) {
      return "high";
    }

    if (probability >= 0.45) {
      return "moderate";
    }

    return "low";
  }

  function normalizeLegacyReturnProbability(probability, primaryReason, explanation) {
    if (primaryReason !== "size_mismatch") {
      return probability;
    }

    const normalized = sanitizeText(explanation).toLowerCase();

    if (/\b(significant|major|material)\b/.test(normalized) && /\bsize difference\b/.test(normalized)) {
      return Math.max(probability, 0.55);
    }

    if (/\b(slight|small)\b/.test(normalized) && /\b(close match|risk|difference)\b/.test(normalized)) {
      return Math.min(Math.max(probability, 0.1), 0.2);
    }

    return probability;
  }

  function buildGeminiResponseSchema(payload) {
    return CART_RESPONSE_SCHEMA;
  }

  function inferLegacyCartTags(primaryReason, explanation) {
    const tags = [];
    if (primaryReason === "size_mismatch") {
      tags.push("size_mismatch");
    } else if (primaryReason === "duplicate_order") {
      tags.push("duplicate_order");
    } else if (primaryReason === "unusual_variant") {
      tags.push("unusual_variant");
    }

    if (/\brepeat purchase\b/i.test(explanation) || /\blooks intentional\b/i.test(explanation)) {
      tags.push("repeat_purchase");
    }

    return compactCartTags(tags);
  }

  function buildLegacySummaryText(warningMessages, explanation) {
    if (warningMessages && warningMessages.length) {
      return sanitizeText(warningMessages[0]);
    }

    return firstSentence(explanation, 160);
  }

  function buildLegacyActionText(recommendedAction, primaryReason) {
    switch (recommendedAction) {
      case "review_size":
        return "Double-check the size before ordering.";
      case "remove_duplicate":
        return "Remove the extra item if you do not need it.";
      case "compare_with_past_purchase":
        return "Compare this variant with your past purchase.";
      case "switch_variant":
        return "Consider switching to your usual variant.";
      case "confirm_order":
        return "Confirm this purchase is intentional.";
      case "keep":
        return primaryReason === "duplicate_order"
          ? "Confirm you still need this repeat order."
          : "No action needed if this looks right.";
      default:
        return "";
    }
  }

  function firstSentence(text, maxLength) {
    const normalized = sanitizeText(text);
    if (!normalized) {
      return "";
    }

    const match = normalized.match(/^[^.?!]+[.?!]?/);
    const sentence = match && match[0] ? match[0].trim() : normalized;
    return truncateText(sentence, maxLength || 160);
  }

  function extractFirstJson(text) {
    const stripped = String(text || "")
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```\s*$/i, "")
      .trim();

    try {
      return JSON.parse(stripped);
    } catch (_error) {
      // Fall through to object extraction.
    }

    const start = stripped.indexOf("{");
    const end = stripped.lastIndexOf("}");

    if (start !== -1 && end > start) {
      return JSON.parse(stripped.slice(start, end + 1));
    }

    throw new Error("No JSON object found in Gemini response.");
  }

  function dedupe(values) {
    return Array.from(new Set((values || []).filter(Boolean)));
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
      const message = payload && (payload.error || payload.note)
        ? payload.error || payload.note
        : "";
      if (message) {
        return new Error(`Backend request failed with status ${response.status}: ${message}`);
      }
    } catch (_error) {
      // Ignore body parse errors.
    }

    return new Error(`Backend request failed with status ${response.status}.`);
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
        // ignore
      }
    }

    return "";
  }
})(window);
