(function attachOrderProfileEngine(global) {
  const DEFAULT_ORDER_HISTORY_ENDPOINT = "http://localhost:3000/api/imported-orders";
  const FALLBACK_ORDER_HISTORY_ENDPOINTS = [
    DEFAULT_ORDER_HISTORY_ENDPOINT,
    "http://127.0.0.1:3000/api/imported-orders",
    "http://localhost:3001/api/imported-orders",
    "http://127.0.0.1:3001/api/imported-orders"
  ];
  const DEFAULT_AI_PREFERENCE_ENDPOINT = "http://localhost:3000/api/ai-preference-profile";
  const FALLBACK_AI_PREFERENCE_ENDPOINTS = [
    DEFAULT_AI_PREFERENCE_ENDPOINT,
    "http://127.0.0.1:3000/api/ai-preference-profile",
    "http://localhost:3001/api/ai-preference-profile",
    "http://127.0.0.1:3001/api/ai-preference-profile"
  ];
  const DEFAULT_SAVED_PROFILE_ENDPOINT = "http://localhost:3000/api/order-preference-profile";
  const FALLBACK_SAVED_PROFILE_ENDPOINTS = [
    DEFAULT_SAVED_PROFILE_ENDPOINT,
    "http://127.0.0.1:3000/api/order-preference-profile",
    "http://localhost:3001/api/order-preference-profile",
    "http://127.0.0.1:3001/api/order-preference-profile"
  ];
  const RESPONSE_COLLECTION_KEYS = ["items", "orders", "records", "data"];
  const TOP_ENTRY_LIMIT = 5;

  const COLOR_RULES = [
    createRule("black", [/\bblack\b/i, /\bjet black\b/i]),
    createRule("blue", [/\bblue\b/i, /\bnavy\b/i, /\bcobalt\b/i]),
    createRule("white", [/\bwhite\b/i, /\bivory\b/i]),
    createRule("red", [/\bred\b/i, /\bcrimson\b/i]),
    createRule("green", [/\bgreen\b/i, /\bolive\b/i, /\bemerald\b/i]),
    createRule("gray", [/\bgray\b/i, /\bgrey\b/i, /\bcharcoal\b/i]),
    createRule("pink", [/\bpink\b/i, /\brose gold\b/i]),
    createRule("purple", [/\bpurple\b/i, /\bviolet\b/i]),
    createRule("brown", [/\bbrown\b/i, /\btan\b/i, /\bcognac\b/i]),
    createRule("beige", [/\bbeige\b/i, /\bkhaki\b/i, /\bcream\b/i]),
    createRule("yellow", [/\byellow\b/i, /\bgold\b/i]),
    createRule("orange", [/\borange\b/i, /\bcoral\b/i]),
    createRule("silver", [/\bsilver\b/i]),
    createRule("multicolor", [/\bmulticolor\b/i, /\bmulti-color\b/i, /\bmulti color\b/i])
  ];

  const FLAVOR_RULES = [
    createRule("vanilla", [/\bvanilla\b/i]),
    createRule("mango", [/\bmango\b/i]),
    createRule("chocolate", [/\bchocolate\b/i, /\bcocoa\b/i]),
    createRule("strawberry", [/\bstrawberry\b/i]),
    createRule("berry", [/\bberry\b/i, /\bblueberry\b/i, /\braspberry\b/i]),
    createRule("banana", [/\bbanana\b/i]),
    createRule("lemon", [/\blemon\b/i]),
    createRule("coconut", [/\bcoconut\b/i]),
    createRule("peach", [/\bpeach\b/i]),
    createRule("coffee", [/\bcoffee\b/i, /\bmocha\b/i])
  ];

  const SCENT_RULES = [
    createRule("fragrance free", [/\bfragrance[-\s]?free\b/i, /\bunscented\b/i]),
    createRule("lavender", [/\blavender\b/i]),
    createRule("citrus", [/\bcitrus\b/i, /\borange\b/i, /\blemon\b/i]),
    createRule("rose", [/\brose\b/i]),
    createRule("sandalwood", [/\bsandalwood\b/i]),
    createRule("eucalyptus", [/\beucalyptus\b/i]),
    createRule("peppermint", [/\bpeppermint\b/i, /\bmint\b/i]),
    createRule("coconut", [/\bcoconut\b/i]),
    createRule("vanilla", [/\bvanilla\b/i])
  ];

  const CATEGORY_RULES = [
    createRule("shoes", [/\bshoe\b/i, /\bshoes\b/i, /\bsneaker\b/i, /\bboot\b/i, /\bsandal\b/i, /\bloafer\b/i]),
    createRule("skincare", [/\bface wash\b/i, /\bcleanser\b/i, /\bserum\b/i, /\bmoisturizer\b/i, /\bskincare\b/i, /\bface cream\b/i]),
    createRule("protein bars", [/\bprotein bar\b/i, /\bprotein bars\b/i]),
    createRule("protein powder", [/\bprotein powder\b/i, /\bwhey\b/i]),
    createRule("apparel", [/\btee\b/i, /\bt-shirt\b/i, /\bcrewneck\b/i, /\bhoodie\b/i, /\bjean\b/i, /\bpant\b/i, /\bdress\b/i]),
    createRule("haircare", [/\bshampoo\b/i, /\bconditioner\b/i, /\bhair mask\b/i]),
    createRule("supplements", [/\bcapsule\b/i, /\btablet\b/i, /\bgummy\b/i, /\bvitamin\b/i]),
    createRule("beverages", [/\bcoffee\b/i, /\btea\b/i, /\bdrink\b/i]),
    createRule("household", [/\bdetergent\b/i, /\bpaper towel\b/i, /\btrash bag\b/i])
  ];

  const ALPHA_SIZE_MAP = {
    xxs: "xxs",
    xs: "xs",
    s: "small",
    small: "small",
    m: "medium",
    medium: "medium",
    l: "large",
    large: "large",
    xl: "xl",
    xxl: "xxl",
    xxxl: "xxxl",
    "one size": "one size"
  };

  const FOOTWEAR_KEYWORDS = [
    "shoe",
    "shoes",
    "sneaker",
    "sneakers",
    "boot",
    "boots",
    "sandal",
    "sandals",
    "loafer",
    "loafers",
    "heel",
    "heels",
    "slide",
    "slides"
  ];

  const APPAREL_KEYWORDS = [
    "tee",
    "shirt",
    "crewneck",
    "hoodie",
    "jean",
    "jeans",
    "pant",
    "pants",
    "short",
    "shorts",
    "dress",
    "jacket",
    "sweater"
  ];

  const SCENT_CONTEXT_KEYWORDS = [
    "wash",
    "cleanser",
    "soap",
    "lotion",
    "moisturizer",
    "serum",
    "body",
    "face",
    "shampoo",
    "conditioner",
    "deodorant",
    "candle"
  ];

  global.AmazonOrderProfile = {
    DEFAULT_ORDER_HISTORY_ENDPOINT,
    FALLBACK_ORDER_HISTORY_ENDPOINTS,
    DEFAULT_AI_PREFERENCE_ENDPOINT,
    DEFAULT_SAVED_PROFILE_ENDPOINT,
    fetchImportedOrderHistory,
    fetchAiPreferenceProfile,
    fetchStoredPreferenceProfile,
    persistImportedOrderHistory,
    persistPreferenceProfile,
    buildPreferenceProfile
  };

  async function fetchImportedOrderHistory(options) {
    const preferredEndpoint = options && options.endpoint
      ? options.endpoint
      : DEFAULT_ORDER_HISTORY_ENDPOINT;
    const endpointsToTry = buildEndpointCandidates(preferredEndpoint);
    const errors = [];

    for (const endpoint of endpointsToTry) {
      try {
        const response = await fetch(endpoint, {
          method: "GET",
          credentials: "include",
          headers: {
            Accept: "application/json"
          }
        });

        if (!response.ok) {
          throw await buildHttpError(response);
        }

        const payload = await response.json();
        const records = extractImportedOrderItems(payload);

        return {
          endpoint,
          records: records.map((record, index) => sanitizeImportedOrderItem(record, index))
        };
      } catch (error) {
        errors.push({
          endpoint,
          message: describeFetchFailure(error)
        });
      }
    }

    throw new Error(formatFetchFailureMessage(errors, "order history backend"));
  }

  async function fetchAiPreferenceProfile(options) {
    const preferredEndpoint = options && options.endpoint
      ? options.endpoint
      : DEFAULT_AI_PREFERENCE_ENDPOINT;
    const records = options && Array.isArray(options.records) ? options.records : null;
    const endpointsToTry = buildEndpointCandidates(preferredEndpoint, FALLBACK_AI_PREFERENCE_ENDPOINTS);
    const errors = [];

    for (const endpoint of endpointsToTry) {
      try {
        const fetchOptions = {
          method: records ? "POST" : "GET",
          credentials: "include",
          headers: { Accept: "application/json" }
        };

        if (records) {
          fetchOptions.headers["Content-Type"] = "application/json";
          fetchOptions.body = JSON.stringify({ records });
        }

        const response = await fetch(endpoint, fetchOptions);

        if (!response.ok) {
          throw await buildHttpError(response);
        }

        const payload = await response.json();

        return {
          endpoint,
          topColors: normalizeTopEntries(payload.topColors),
          topSizes: normalizeTopEntries(payload.topSizes),
          topFlavors: normalizeTopEntries(payload.topFlavors),
          topScents: normalizeTopEntries(payload.topScents),
          topCategories: normalizeTopEntries(payload.topCategories),
          topBrands: normalizeTopEntries(payload.topBrands),
          source: payload.source || "ai",
          model: payload.model || "",
          generatedAt: payload.generatedAt || new Date().toISOString()
        };
      } catch (error) {
        errors.push({
          endpoint,
          message: describeFetchFailure(error)
        });
      }
    }

    throw new Error(formatFetchFailureMessage(errors, "AI preference backend"));
  }

  async function fetchStoredPreferenceProfile(options) {
    const preferredEndpoint = options && options.endpoint
      ? options.endpoint
      : DEFAULT_SAVED_PROFILE_ENDPOINT;
    const endpointsToTry = buildEndpointCandidates(preferredEndpoint, FALLBACK_SAVED_PROFILE_ENDPOINTS);
    const errors = [];

    for (const endpoint of endpointsToTry) {
      try {
        const response = await fetch(endpoint, {
          method: "GET",
          credentials: "include",
          headers: {
            Accept: "application/json"
          }
        });

        if (!response.ok) {
          throw await buildHttpError(response);
        }

        const payload = await response.json();
        const profile = payload && payload.profile ? payload.profile : payload;

        return {
          endpoint,
          profile
        };
      } catch (error) {
        errors.push({
          endpoint,
          message: describeFetchFailure(error)
        });
      }
    }

    throw new Error(formatFetchFailureMessage(errors, "stored order preference profile"));
  }

  async function persistImportedOrderHistory(records, options) {
    if (!Array.isArray(records) || !records.length) {
      throw new Error("persistImportedOrderHistory requires a non-empty records array.");
    }

    const preferredEndpoint = options && options.endpoint
      ? options.endpoint
      : DEFAULT_ORDER_HISTORY_ENDPOINT;
    const endpointsToTry = buildEndpointCandidates(preferredEndpoint);
    const errors = [];
    const payload = {
      records,
      source: options && options.source ? options.source : "popup"
    };

    for (const endpoint of endpointsToTry) {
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

        return {
          endpoint,
          ...(await response.json())
        };
      } catch (error) {
        errors.push({
          endpoint,
          message: describeFetchFailure(error)
        });
      }
    }

    throw new Error(formatFetchFailureMessage(errors, "order history backend"));
  }

  async function persistPreferenceProfile(profile, options) {
    if (!profile || typeof profile !== "object") {
      throw new Error("persistPreferenceProfile requires a profile object.");
    }

    const preferredEndpoint = options && options.endpoint
      ? options.endpoint
      : DEFAULT_SAVED_PROFILE_ENDPOINT;
    const endpointsToTry = buildEndpointCandidates(preferredEndpoint, FALLBACK_SAVED_PROFILE_ENDPOINTS);
    const errors = [];
    const payload = {
      profile,
      source: options && options.source ? options.source : "popup"
    };

    for (const endpoint of endpointsToTry) {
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

        return {
          endpoint,
          ...(await response.json())
        };
      } catch (error) {
        errors.push({
          endpoint,
          message: describeFetchFailure(error)
        });
      }
    }

    throw new Error(formatFetchFailureMessage(errors, "saved preference profile backend"));
  }

  function normalizeTopEntries(arr) {
    if (!Array.isArray(arr)) {
      return [];
    }

    return arr
      .filter((entry) => entry && typeof entry.value === "string" && entry.value)
      .map((entry) => ({ value: entry.value, count: Number(entry.count) || 1 }));
  }

  function buildPreferenceProfile(importedItems) {
    if (!Array.isArray(importedItems)) {
      throw new Error("Imported order history must be an array.");
    }

    const sanitizedItems = importedItems.map((record, index) => sanitizeImportedOrderItem(record, index));
    const repeatPurchaseCounts = buildRepeatPurchaseCountMap(sanitizedItems);
    const normalizedItems = sanitizedItems.map((item) => normalizeImportedOrderItem(item, repeatPurchaseCounts));
    const aggregates = buildAggregateMaps(normalizedItems);
    const orderCount = countUniqueValues(sanitizedItems.map((item) => item.orderId));
    const lineItemCount = sanitizedItems.length;
    const totalQuantity = normalizedItems.reduce((sum, item) => sum + item.quantity, 0);
    const topColors = mapToTopEntries(aggregates.colors);
    const topSizes = mapToTopEntries(aggregates.sizes);
    const topFlavors = mapToTopEntries(aggregates.flavors);
    const topScents = mapToTopEntries(aggregates.scents);
    const topPackCounts = mapToTopEntries(aggregates.packCounts);
    const topCategories = mapToTopEntries(aggregates.categories);
    const topBrands = mapToTopEntries(aggregates.brands);
    const topPriceBuckets = mapToTopEntries(aggregates.priceBuckets);
    const repeatedProducts = mapToTopEntries(aggregates.repeatPurchases);

    return {
      generatedAt: new Date().toISOString(),
      orderCount,
      lineItemCount,
      totalQuantity,
      topColors,
      topSizes,
      topFlavors,
      topScents,
      topPackCounts,
      topCategories,
      topBrands,
      topPriceBuckets,
      repeatedProducts,
      summary: {
        ordersIndexed: orderCount,
        topColors: topColors.slice(0, 3).map((entry) => entry.value),
        topSizes: topSizes.slice(0, 3).map((entry) => entry.value),
        topFlavors: topFlavors.slice(0, 3).map((entry) => entry.value),
        topCategories: topCategories.slice(0, 3).map((entry) => entry.value)
      }
    };
  }

  function extractImportedOrderItems(payload) {
    if (Array.isArray(payload)) {
      return payload;
    }

    if (payload && typeof payload === "object") {
      for (const key of RESPONSE_COLLECTION_KEYS) {
        if (Array.isArray(payload[key])) {
          return payload[key];
        }
      }
    }

    throw new Error("Backend response did not include an order history array.");
  }

  function sanitizeImportedOrderItem(record, index) {
    if (!record || typeof record !== "object") {
      throw new Error(`Imported order item at index ${index} is invalid.`);
    }

    const productTitle = sanitizeText(record.productTitle);
    const orderId = sanitizeText(record.orderId);
    const orderDate = sanitizeText(record.orderDate);

    if (!productTitle || !orderId || !orderDate) {
      throw new Error(`Imported order item at index ${index} is missing required fields.`);
    }

    return {
      orderId,
      orderDate,
      productTitle,
      asin: sanitizeText(record.asin),
      category: sanitizeFacetValue(record.category),
      brand: sanitizeFacetValue(record.brand),
      variantText: sanitizeText(record.variantText),
      quantity: normalizeQuantity(record.quantity),
      unitPrice: normalizeNumber(record.unitPrice),
      currency: sanitizeText(record.currency),
      returned: Boolean(record.returned),
      returnReason: record.returnReason == null ? null : sanitizeText(record.returnReason)
    };
  }

  function normalizeImportedOrderItem(item, repeatPurchaseCounts) {
    const context = createParseContext(item);
    const colors = inferColors(context);
    const sizes = inferSizes(context);
    const flavors = inferFlavors(context);
    const scents = inferScents(context);
    const packCounts = inferPackCounts(context);
    const category = item.category || inferCategory(context);
    const repeatPurchaseKey = buildRepeatPurchaseKey(item);

    return {
      orderId: item.orderId,
      orderDate: item.orderDate,
      productTitle: item.productTitle,
      asin: item.asin,
      category,
      brand: item.brand || "",
      variantText: item.variantText,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      currency: item.currency,
      returned: item.returned,
      returnReason: item.returnReason,
      colors,
      sizes,
      flavors,
      scents,
      packCounts,
      priceBucket: derivePriceBucket(item.unitPrice),
      repeatPurchaseCount: repeatPurchaseCounts.get(repeatPurchaseKey) || 1
    };
  }

  function createParseContext(item) {
    const title = item.productTitle || "";
    const variantText = item.variantText || "";
    const combined = `${title} ${variantText}`.trim().toLowerCase();
    const variantLower = variantText.toLowerCase();
    const tokens = tokenize(combined);
    const categoryText = item.category || "";
    const footwearContext = hasAnyKeyword(combined, FOOTWEAR_KEYWORDS) || /\bshoe\b/i.test(categoryText);
    const apparelContext = footwearContext || hasAnyKeyword(combined, APPAREL_KEYWORDS) || /\bapparel\b/i.test(categoryText);
    const scentContext = hasAnyKeyword(combined, SCENT_CONTEXT_KEYWORDS) || /\bskincare\b/i.test(categoryText) || /\bhaircare\b/i.test(categoryText);

    return {
      title,
      variantText,
      combined,
      variantLower,
      tokens,
      footwearContext,
      apparelContext,
      scentContext
    };
  }

  function inferColors(context) {
    const variantMatches = matchRules(context.variantLower, COLOR_RULES);

    if (variantMatches.length) {
      return variantMatches;
    }

    if (!context.apparelContext && !context.footwearContext && !/\bcolor\b/i.test(context.combined)) {
      return [];
    }

    const matches = matchRules(context.combined, COLOR_RULES);

    if (matches.length) {
      return matches;
    }

    return dedupeValues(context.tokens.filter((token) => COLOR_RULES.some((rule) => rule.value === token)));
  }

  function inferSizes(context) {
    const matches = [];
    const alphaTokenFallbacks = ["xxs", "xs", "small", "medium", "large", "xl", "xxl", "xxxl", "one size"];
    const explicitPattern = /\bsize\s*[:\-]?\s*(xxs|xs|s|m|l|xl|xxl|xxxl|small|medium|large|one size|[0-9]{1,2}(?:\.[0-9])?|[0-9]{2}\s*x\s*[0-9]{2})\b/gi;
    const waistPattern = /\b([0-9]{2}\s*x\s*[0-9]{2})\b/gi;
    const numericFootwearPattern = /\b([4-9](?:\.[0-9])?|1[0-6](?:\.[0-9])?)\b/g;

    collectPatternMatches(context.combined, explicitPattern, (value) => {
      matches.push(canonicalizeSize(value));
    });

    if (context.apparelContext) {
      collectPatternMatches(context.combined, waistPattern, (value) => {
        matches.push(canonicalizeSize(value));
      });
    }

    if (context.footwearContext) {
      collectPatternMatches(context.combined, numericFootwearPattern, (value) => {
        matches.push(canonicalizeSize(value));
      });
    }

    for (const token of context.tokens) {
      if (alphaTokenFallbacks.includes(token) && ALPHA_SIZE_MAP[token]) {
        matches.push(ALPHA_SIZE_MAP[token]);
      }
    }

    return dedupeValues(matches.filter(Boolean));
  }

  function inferFlavors(context) {
    const matches = matchRules(context.combined, FLAVOR_RULES);
    const explicitFlavor = context.combined.match(/\b(?:flavor|flavour)\s*[:\-]?\s*([a-z][a-z\s-]{2,24})\b/i);

    if (explicitFlavor && explicitFlavor[1]) {
      matches.unshift(canonicalizePhrase(explicitFlavor[1]));
    }

    if (matches.length) {
      return dedupeValues(matches);
    }

    return dedupeValues(context.tokens.filter((token) => FLAVOR_RULES.some((rule) => rule.value === token)));
  }

  function inferScents(context) {
    // Prefer variantText for explicit label extraction — avoids cross-contamination
    // when title and variantText are concatenated (e.g. "…Fragrance Free Scent: Fragrance Free").
    const explicitSearchText = context.variantLower || context.combined;
    const explicitScent = explicitSearchText.match(/\b(?:scent|fragrance)\s*[:\-]?\s*([a-z][a-z\s-]{2,24})\b/i);
    const matches = context.scentContext ? matchRules(context.combined, SCENT_RULES) : [];

    if (explicitScent && explicitScent[1]) {
      const explicitValue = canonicalizePhrase(explicitScent[1]) === "free" && /\bfragrance[-\s]?free\b/i.test(context.combined)
        ? "fragrance free"
        : canonicalizePhrase(explicitScent[1]);

      matches.unshift(explicitValue);
    }

    if (matches.length) {
      return dedupeValues(matches);
    }

    if (!context.scentContext) {
      return [];
    }

    return dedupeValues(context.tokens.filter((token) => SCENT_RULES.some((rule) => rule.value === token)));
  }

  function inferPackCounts(context) {
    const matches = [];
    const patterns = [
      /\bpack of (\d+)\b/gi,
      /\b(\d+)\s*(?:count|ct)\b/gi,
      /\b(\d+)\s*(?:pack|pk)\b/gi
    ];

    for (const pattern of patterns) {
      collectPatternMatches(context.combined, pattern, (value) => {
        matches.push(`${Number.parseInt(value, 10)} count`);
      });
    }

    return dedupeValues(matches);
  }

  function inferCategory(context) {
    const matches = matchRules(context.combined, CATEGORY_RULES);
    return matches[0] || "";
  }

  function derivePriceBucket(unitPrice) {
    if (typeof unitPrice !== "number" || Number.isNaN(unitPrice)) {
      return "unknown";
    }

    if (unitPrice < 10) {
      return "under $10";
    }

    if (unitPrice < 25) {
      return "$10-$24.99";
    }

    if (unitPrice < 50) {
      return "$25-$49.99";
    }

    if (unitPrice < 100) {
      return "$50-$99.99";
    }

    return "$100+";
  }

  function buildRepeatPurchaseCountMap(items) {
    const orderSets = new Map();

    for (const item of items) {
      const key = buildRepeatPurchaseKey(item);

      if (!orderSets.has(key)) {
        orderSets.set(key, new Set());
      }

      orderSets.get(key).add(item.orderId);
    }

    const counts = new Map();

    for (const [key, orderIds] of orderSets.entries()) {
      counts.set(key, orderIds.size);
    }

    return counts;
  }

  function buildRepeatPurchaseKey(item) {
    return item.asin || normalizeSlug(item.productTitle);
  }

  function buildAggregateMaps(normalizedItems) {
    const aggregates = {
      colors: new Map(),
      sizes: new Map(),
      flavors: new Map(),
      scents: new Map(),
      packCounts: new Map(),
      categories: new Map(),
      brands: new Map(),
      priceBuckets: new Map(),
      repeatPurchases: new Map()
    };

    for (const item of normalizedItems) {
      const weight = item.quantity;

      incrementEntries(aggregates.colors, item.colors, weight);
      incrementEntries(aggregates.sizes, item.sizes, weight);
      incrementEntries(aggregates.flavors, item.flavors, weight);
      incrementEntries(aggregates.scents, item.scents, weight);
      incrementEntries(aggregates.packCounts, item.packCounts, weight);

      if (item.category) {
        incrementValue(aggregates.categories, item.category, weight);
      }

      if (item.brand) {
        incrementValue(aggregates.brands, item.brand, weight);
      }

      if (item.priceBucket) {
        incrementValue(aggregates.priceBuckets, item.priceBucket, weight);
      }

      if (item.repeatPurchaseCount > 1) {
        incrementValue(aggregates.repeatPurchases, item.productTitle, item.repeatPurchaseCount);
      }
    }

    return aggregates;
  }

  function incrementEntries(map, values, amount) {
    for (const value of values) {
      incrementValue(map, value, amount);
    }
  }

  function incrementValue(map, value, amount) {
    if (!value) {
      return;
    }

    map.set(value, (map.get(value) || 0) + amount);
  }

  function mapToTopEntries(map) {
    return Array.from(map.entries())
      .sort((left, right) => {
        if (right[1] !== left[1]) {
          return right[1] - left[1];
        }

        return left[0].localeCompare(right[0]);
      })
      .slice(0, TOP_ENTRY_LIMIT)
      .map(([value, count]) => ({ value, count }));
  }

  function matchRules(text, rules) {
    const matches = [];

    for (const rule of rules) {
      if (rule.patterns.some((pattern) => pattern.test(text))) {
        matches.push(rule.value);
      }
    }

    return dedupeValues(matches);
  }

  function createRule(value, patterns) {
    return { value, patterns };
  }

  function collectPatternMatches(text, pattern, onMatch) {
    pattern.lastIndex = 0;
    let match = pattern.exec(text);

    while (match) {
      if (match[1]) {
        onMatch(match[1]);
      }

      match = pattern.exec(text);
    }
  }

  function tokenize(text) {
    return text
      .toLowerCase()
      .replace(/[^a-z0-9.+x]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  }

  function hasAnyKeyword(text, keywords) {
    return keywords.some((keyword) => text.includes(keyword));
  }

  function canonicalizeSize(value) {
    if (!value) {
      return "";
    }

    const normalizedValue = canonicalizePhrase(value);

    if (ALPHA_SIZE_MAP[normalizedValue]) {
      return ALPHA_SIZE_MAP[normalizedValue];
    }

    if (/^\d{2}\s*x\s*\d{2}$/i.test(normalizedValue)) {
      return normalizedValue.replace(/\s*x\s*/i, "x");
    }

    return normalizedValue;
  }

  function canonicalizePhrase(value) {
    return String(value)
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();
  }

  function sanitizeText(value) {
    if (typeof value !== "string") {
      return "";
    }

    return value.replace(/\s+/g, " ").trim();
  }

  function sanitizeFacetValue(value) {
    return canonicalizePhrase(sanitizeText(value));
  }

  function normalizeQuantity(value) {
    const quantity = Number.parseInt(value, 10);
    return Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
  }

  function normalizeNumber(value) {
    if (value === "" || value == null) {
      return null;
    }

    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function dedupeValues(values) {
    return Array.from(new Set(values.filter(Boolean)));
  }

  function normalizeSlug(value) {
    return canonicalizePhrase(value).replace(/[^a-z0-9]+/g, "-");
  }

  function countUniqueValues(values) {
    return new Set(values.filter(Boolean)).size;
  }

  function buildEndpointCandidates(preferredEndpoint, fallbacks) {
    const candidates = [preferredEndpoint, ...(fallbacks || FALLBACK_ORDER_HISTORY_ENDPOINTS)];
    return Array.from(new Set(candidates.filter(Boolean)));
  }

  function describeFetchFailure(error) {
    if (!error) {
      return "Unknown fetch failure.";
    }

    const message = error && error.message ? error.message : String(error);

    if (/failed to fetch/i.test(message)) {
      return "The browser could not reach the backend.";
    }

    return message;
  }

  function formatFetchFailureMessage(errors, subject) {
    if (!errors.length) {
      return `${subject || "Order history import"} failed.`;
    }

    const attemptedEndpoints = errors.map((entry) => `${entry.endpoint} (${entry.message})`).join("; ");
    return `Could not reach a ${subject || "order history backend"}. Tried: ${attemptedEndpoints}`;
  }

  async function buildHttpError(response) {
    let bodyMessage = "";

    try {
      const payload = await response.json();
      bodyMessage = payload && (payload.error || payload.note) ? `${payload.error || payload.note}` : "";
    } catch (error) {
      bodyMessage = "";
    }

    return new Error(
      bodyMessage
        ? `Backend request failed with status ${response.status}: ${bodyMessage}`
        : `Backend request failed with status ${response.status}.`
    );
  }
})(window);
