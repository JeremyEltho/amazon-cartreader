(function registerParser() {
  const ALERT_STYLE_ID = "__amazon-cart-reader-style";
  const ALERT_ROOT_ID = "__amazon-cart-reader-alert";
  const CART_ALERT_ENGINE_VERSION = "2026-04-05-cart-alert-v4";
  const AUTO_WARNING_SETTLE_MS = 900;
  const CART_MUTATION_SELECTOR = [
    "#sc-active-cart",
    "#sc-active-cart-form",
    "#sc-cart-form",
    '[data-name="Active Items"]',
    '[data-name="Active items"]',
    "#sc-buy-box",
    "#subtotals-marketplace-table",
    "#sc-subtotal-amount-activecart",
    "#sc-subtotal-amount-buybox"
  ].join(", ");

  if (typeof window.__amazonCartReaderParse !== "function") {
    window.__amazonCartReaderParse = function amazonCartReaderParse() {
      try {
        if (!isAmazonCartPage(window.location)) {
          return {
            success: false,
            error: "This page is not a supported Amazon cart page."
          };
        }

        const containers = collectItemContainers();
        const items = containers
          .map(extractCartItem)
          .filter((item) => item && item.title);
        const subtotalText = extractSubtotalText();

        return {
          success: true,
          data: {
            items,
            subtotalText: subtotalText || "",
            cartUrl: window.location.href,
            capturedAt: new Date().toISOString()
          }
        };
      } catch (error) {
        return {
          success: false,
          error: error && error.message ? error.message : "Unknown cart parsing error."
        };
      }
    };
  }

  if (!window.__amazonCartReaderAutoWarningBootstrapped) {
    window.__amazonCartReaderAutoWarningBootstrapped = true;
    bootstrapAutoWarning().catch(() => {
      removeAlert();
    });
  }

  function isAmazonCartPage(locationLike) {
    const hostname = locationLike.hostname || "";
    const pathname = locationLike.pathname || "";
    const isAmazon = hostname === "www.amazon.com" || hostname === "amazon.com";
    return isAmazon && (pathname.startsWith("/gp/cart") || pathname.startsWith("/cart"));
  }

  function collectItemContainers() {
    const activeSelectorGroups = [
      'div[data-name="Active Items"] div.sc-list-item',
      'div[data-name="Active items"] div.sc-list-item',
      '#sc-active-cart .sc-list-item',
      '#sc-active-cart div.sc-list-item[data-asin]'
    ];
    const fallbackSelectorGroups = [
      'div.sc-list-item[data-asin]'
    ];
    const activeContainers = collectContainersBySelectors(activeSelectorGroups);

    if (activeContainers.length) {
      return activeContainers;
    }

    return collectContainersBySelectors(fallbackSelectorGroups);
  }

  function collectContainersBySelectors(selectorGroups) {
    const uniqueContainers = new Map();

    for (const selector of selectorGroups) {
      const matches = document.querySelectorAll(selector);

      for (const node of matches) {
        const container = node.closest("div.sc-list-item") || node;

        if (!container || isSavedForLaterContainer(container)) {
          continue;
        }

        const key = container.getAttribute("data-asin")
          || container.id
          || getText(container.querySelector(".sc-product-title"))
          || String(uniqueContainers.size);

        if (!uniqueContainers.has(key)) {
          uniqueContainers.set(key, container);
        }
      }
    }

    return Array.from(uniqueContainers.values());
  }

  function isSavedForLaterContainer(container) {
    if (!container) {
      return false;
    }

    const activeRoot = container.closest('#sc-active-cart, [data-name="Active Items"], [data-name="Active items"]');
    if (activeRoot) {
      return false;
    }

    const savedRoot = container.closest(
      '#sc-saved-cart, [id*="sc-saved"], [id*="saved-for-later"], [data-name="Saved For Later"], [data-name="Saved for later"], [aria-label*="Saved for later" i]'
    );
    if (savedRoot) {
      return true;
    }

    const sectionNode = container.closest("[data-name], section, div[id]");
    const sectionHint = normalizeSearchText([
      container.getAttribute("data-name") || "",
      container.id || "",
      container.className || "",
      sectionNode && sectionNode.getAttribute ? sectionNode.getAttribute("data-name") || "" : "",
      sectionNode && sectionNode.id ? sectionNode.id : "",
      sectionNode && sectionNode.className ? sectionNode.className : ""
    ].join(" "));

    return /\bsaved for later\b/.test(sectionHint);
  }

  function extractCartItem(container) {
    const productLink = firstMatch(container, [
      'a.sc-product-link',
      'span.sc-product-title a',
      'a.a-link-normal[href*="/dp/"]',
      'a[href*="/gp/product/"]'
    ]);
    const titleNode = firstMatch(container, [
      '.sc-product-title',
      '.a-truncate-cut',
      '.a-truncate-full',
      'img[alt]'
    ]);
    const priceNode = firstMatch(container, [
      '.sc-product-price',
      '.a-price .a-offscreen',
      '.sc-price',
      '.a-color-price'
    ]);
    const quantityNode = firstMatch(container, [
      '.sc-item-quantity .a-dropdown-prompt',
      'span[id^="a-autoid-"][class*="a-dropdown-prompt"]',
      '.sc-quantity-text',
      'input[name*="quantityBox"]'
    ]);
    const variationText = extractVariationText(container);
    const titleText = productLink
      ? getText(productLink)
      : getText(titleNode);
    const sizeText = extractSizeText(variationText, titleText);
    const isShoe = detectShoeItem(container, titleText, variationText);

    const priceText = getText(priceNode);
    const quantityText = normalizeQuantityText(quantityNode);
    const rawProductUrl = productLink ? productLink.getAttribute("href") : "";
    const productUrl = normalizeUrl(rawProductUrl);

    if (!titleText && !priceText && !quantityText) {
      return null;
    }

    return {
      asin: container.getAttribute("data-asin") || "",
      title: titleText || "Untitled cart item",
      priceText: priceText || "",
      quantityText: quantityText || "",
      productUrl: productUrl || "",
      variationText: variationText || "",
      sizeText: sizeText || "",
      rawVisibleText: getText(container),
      isShoe
    };
  }

  function extractSubtotalText() {
    const node = firstMatch(document, [
      '#sc-subtotal-amount-buybox',
      '#sc-subtotal-amount-activecart',
      '#sc-subtotal-amount',
      '.sc-subtotal .a-size-medium',
      '.sc-subtotal .a-color-price'
    ]);

    return getText(node);
  }

  function firstMatch(root, selectors) {
    for (const selector of selectors) {
      const node = root.querySelector(selector);
      if (node) {
        return node;
      }
    }

    return null;
  }

  function normalizeQuantityText(node) {
    if (!node) {
      return "";
    }

    if (node.tagName === "INPUT") {
      const value = node.value ? node.value.trim() : "";
      return value ? `Qty: ${value}` : "";
    }

    const text = getText(node);
    if (!text) {
      return "";
    }

    return /^qty/i.test(text) ? text : `Qty: ${text}`;
  }

  function extractVariationText(container) {
    const candidates = Array.from(container.querySelectorAll([
      ".sc-product-variation",
      ".a-size-small.a-color-secondary",
      ".a-size-small .a-color-secondary",
      ".sc-item-variation-block span",
      ".a-size-base.a-color-secondary"
    ].join(",")));
    const uniqueTexts = [];

    for (const node of candidates) {
      const text = getText(node);

      if (!text || text.length > 80 || /^qty\b/i.test(text)) {
        continue;
      }

      if (!uniqueTexts.includes(text)) {
        uniqueTexts.push(text);
      }
    }

    return uniqueTexts.join(" | ");
  }

  function extractSizeText(variationText, titleText) {
    const combined = `${variationText || ""} ${titleText || ""}`.trim();
    if (!combined) {
      return "";
    }

    const sizeMatch = combined.match(/\b(?:shoe\s*)?size\s*:\s*([^|,]+)/i);
    if (sizeMatch && sizeMatch[1]) {
      return normalizeDetectedSizeText(sizeMatch[1]);
    }

    const namedMatch = combined.match(/\b(xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|xxs|xs|xl|xxl|xxxl)\b/i);
    if (namedMatch && namedMatch[1]) {
      return normalizeDetectedSizeText(namedMatch[1]);
    }

    const inseamMatch = combined.match(/\b(\d{2}\s*x\s*\d{2})\b/i);
    if (inseamMatch && inseamMatch[1]) {
      return normalizeDetectedSizeText(inseamMatch[1]);
    }

    if (/\b(us|shoe|shoes|sneaker|sneakers|boots?)\b/i.test(combined)) {
      const numericMatch = combined.match(/(?:^|[\s,(])(\d{1,2}(?:\.\d)?)(?=(?:[\s,)]|$))/);
      if (numericMatch && numericMatch[1]) {
        return normalizeDetectedSizeText(numericMatch[1]);
      }
    }

    return "";
  }

  function normalizeDetectedSizeText(value) {
    const normalized = String(value || "").trim().toLowerCase();

    switch (normalized) {
      case "xxs":
        return "XX-Small";
      case "xs":
        return "X-Small";
      case "s":
        return "Small";
      case "m":
        return "Medium";
      case "l":
        return "Large";
      case "xl":
        return "X-Large";
      case "xxl":
        return "XX-Large";
      case "xxxl":
        return "XXX-Large";
      default:
        return String(value || "").replace(/\s+/g, " ").trim();
    }
  }

  function detectShoeItem(container, titleText, variationText) {
    const primaryText = normalizeSearchText(`${titleText || ""} ${variationText || ""}`);
    const containerText = normalizeSearchText(getText(container));
    const shoePatterns = [
      /\b(?:running|walking|training|workout|tennis|basketball|trail|hiking|athletic|road|casual|dress|work)\s+shoe\b/,
      /\bshoes\b/,
      /\bsneaker\b/,
      /\bsneakers\b/,
      /\bboot\b/,
      /\bboots\b/,
      /\bsandal\b/,
      /\bsandals\b/,
      /\bslipper\b/,
      /\bslippers\b/,
      /\bloafer\b/,
      /\bloafers\b/,
      /\bclog\b/,
      /\bclogs\b/,
      /\bmoccasin\b/,
      /\bmoccasins\b/,
      /\bheel\b/,
      /\bheels\b/,
      /\bcleat\b/,
      /\bcleats\b/,
      /\bflip flop\b/,
      /\bflip flops\b/,
      /\bslide\b/,
      /\bslides\b/
    ];
    const cartCategoryPatterns = [
      /\brunning shoes\b/,
      /\broad running shoes\b/,
      /\bwalking shoes\b/,
      /\btraining shoes\b/,
      /\bworkout shoes\b/,
      /\btennis shoes\b/,
      /\bbasketball shoes\b/,
      /\btrail shoes\b/,
      /\bfootwear\b/
    ];

    return shoePatterns.some((pattern) => pattern.test(primaryText))
      || cartCategoryPatterns.some((pattern) => pattern.test(containerText));
  }

  function normalizeUrl(rawUrl) {
    if (!rawUrl) {
      return "";
    }

    try {
      return new URL(rawUrl, window.location.origin).toString();
    } catch (error) {
      return "";
    }
  }

  function getText(node) {
    if (!node) {
      return "";
    }

    if (node.tagName === "IMG") {
      return node.getAttribute("alt") ? node.getAttribute("alt").trim() : "";
    }

    return node.textContent ? node.textContent.replace(/\s+/g, " ").trim() : "";
  }

  function normalizeSearchText(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  async function bootstrapAutoWarning() {
    if (!isAmazonCartPage(window.location) || !chrome.storage || !chrome.storage.local) {
      return;
    }

    if (!window.ReturnRiskEngine || typeof window.ReturnRiskEngine.analyzeCartItems !== "function") {
      return;
    }

    ensureAlertStyles();
    scheduleAutoWarningRefresh();
    setupMutationObserver();
    setupStorageListener();
  }

  function setupMutationObserver() {
    if (window.__amazonCartReaderMutationObserver || !document.body) {
      return;
    }

    const observer = new MutationObserver((mutations) => {
      if (!containsRelevantCartMutation(mutations)) {
        return;
      }

      scheduleAutoWarningRefresh();
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true
    });

    window.__amazonCartReaderMutationObserver = observer;
  }

  function setupStorageListener() {
    if (window.__amazonCartReaderStorageListener) {
      return;
    }

    const listener = (changes, areaName) => {
      if (
        areaName === "local"
        && (changes.preferredShoeSize || changes.manualPreferences || changes.orderPreferenceProfile || changes.geminiApiKey)
      ) {
        scheduleAutoWarningRefresh();
      }
    };

    chrome.storage.onChanged.addListener(listener);
    window.__amazonCartReaderStorageListener = listener;
  }

  function scheduleAutoWarningRefresh() {
    const runtime = getAutoWarningRuntime();
    runtime.lastMutationAt = Date.now();
    clearTimeout(runtime.refreshTimer);
    runtime.refreshTimer = window.setTimeout(() => {
      const elapsed = Date.now() - runtime.lastMutationAt;

      if (elapsed < AUTO_WARNING_SETTLE_MS) {
        scheduleAutoWarningRefresh();
        return;
      }

      runAutoWarningCheck().catch(() => {
        removeAlert();
      });
    }, AUTO_WARNING_SETTLE_MS);
  }

  async function runAutoWarningCheck() {
    const runtime = getAutoWarningRuntime();
    const parseResult = window.__amazonCartReaderParse();

    if (!parseResult.success || !parseResult.data) {
      runtime.lastAnalysisKey = "";
      removeAlert();
      return;
    }

    if (!window.ReturnRiskEngine || typeof window.ReturnRiskEngine.analyzeCartItems !== "function") {
      runtime.lastAnalysisKey = "";
      removeAlert();
      return;
    }

    const profileForAnalysis = await getProfileForAnalysis();
    const analysisKey = createAnalysisKey(parseResult.data.items, profileForAnalysis);

    if (!analysisKey) {
      runtime.lastAnalysisKey = "";
      removeAlert();
      return;
    }

    if (runtime.inFlightAnalysisKey === analysisKey) {
      return;
    }

    if (runtime.lastAnalysisKey === analysisKey) {
      return;
    }

    if (runtime.inFlightAnalysisKey) {
      runtime.pendingRefresh = true;
      return;
    }

    const runId = ++runtime.runId;
    runtime.pendingRefresh = false;
    runtime.inFlightAnalysisKey = analysisKey;
    try {
      const analyses = await window.ReturnRiskEngine.analyzeCartItems(parseResult.data.items, profileForAnalysis, {});

      if (runId !== runtime.runId) {
        return;
      }

      runtime.lastAnalysisKey = analysisKey;
      const warningItems = parseResult.data.items
        .map((item, index) => evaluateGeminiSizeAlert(item, analyses[index]))
        .filter((item) => item.warningText);
      const signature = createWarningSignature(profileForAnalysis, warningItems);
      const alertState = getAlertState();

      if (!warningItems.length) {
        alertState.currentSignature = "";
        removeAlert();
        return;
      }

      if (alertState.dismissedSignature === signature) {
        alertState.currentSignature = signature;
        removeAlert();
        return;
      }

      if (alertState.currentSignature === signature && document.getElementById(ALERT_ROOT_ID)) {
        return;
      }

      alertState.currentSignature = signature;
      renderAlert(warningItems, signature);
    } finally {
      runtime.inFlightAnalysisKey = "";

      if (runtime.pendingRefresh) {
        runtime.pendingRefresh = false;
        scheduleAutoWarningRefresh();
      }
    }
  }

  async function getProfileForAnalysis() {
    const stored = await chrome.storage.local.get(["orderPreferenceProfile", "manualPreferences", "preferredShoeSize"]);
    const base = stored && stored.orderPreferenceProfile && typeof stored.orderPreferenceProfile === "object"
      ? stored.orderPreferenceProfile
      : {};
    const manual = stored && stored.manualPreferences && typeof stored.manualPreferences === "object"
      ? stored.manualPreferences
      : {};
    const manualSizes = manual && manual.preferredSizesByCategory && typeof manual.preferredSizesByCategory === "object"
      ? manual.preferredSizesByCategory
      : {};
    const merged = {
      ...base,
      topSizesByCategory: { ...(base.topSizesByCategory || {}) },
      topColors: Array.isArray(base.topColors) ? [...base.topColors] : [],
      topBrands: Array.isArray(base.topBrands) ? [...base.topBrands] : []
    };
    const normalizedShoeSize = normalizePreferredSize(manualSizes.shoes || stored.preferredShoeSize);

    if (normalizedShoeSize) {
      merged.topSizesByCategory.shoes = [{ value: normalizedShoeSize, count: 999 }];
    }

    for (const category of ["shirts", "pants", "outerwear"]) {
      const normalized = normalizePreferredSize(manualSizes[category]);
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

  function evaluateGeminiSizeAlert(item, analysis) {
    const finalRisk = analysis && analysis.final ? analysis.final : null;
    const summaryText = finalRisk && typeof finalRisk.summaryText === "string"
      ? finalRisk.summaryText.trim()
      : "";
    const explanation = finalRisk && typeof finalRisk.explanation === "string"
      ? finalRisk.explanation.trim()
      : "";
    const detailText = summaryText || explanation;
    const isSizeMismatch = Boolean(
      finalRisk
      && (
        finalRisk.primary_reason === "size_mismatch"
        || finalRisk.recommended_action === "review_size"
        || /\bsize mismatch\b/i.test(detailText)
        || (/\busual size\b/i.test(detailText) && /\bselected size\b/i.test(detailText))
      )
    );
    const mismatchCategory = inferItemSizeCategory(item);
    const warningText = isSizeMismatch
      ? (detailText || buildDefaultWarningText(item, mismatchCategory))
      : "";

    return {
      ...item,
      mismatchCategory,
      warningText
    };
  }

  function buildDefaultWarningText(item, sizeCategory) {
    const categoryLabel = sizeCategory === "shoes"
      ? "shoe"
      : sizeCategory === "shirts"
        ? "shirt"
        : sizeCategory || "item";

    return `Review size for this ${categoryLabel} before checkout to reduce return risk.`;
  }

  function inferItemSizeCategory(item) {
    const combined = normalizeSearchText(`${item.title || ""} ${item.variationText || ""}`);

    if (item.isShoe || /\b(shoe|shoes|sneaker|sneakers|boot|boots|sandal|sandals|footwear)\b/.test(combined)) {
      return "shoes";
    }

    if (/\b(shirt|tee|t shirt|crewneck|hoodie|jersey|tank top|top)\b/.test(combined)) {
      return "shirts";
    }

    if (/\b(pant|pants|jean|jeans|jogger|joggers|legging|leggings|short|shorts)\b/.test(combined)) {
      return "pants";
    }

    if (/\b(jacket|coat|parka|outerwear|blazer|windbreaker)\b/.test(combined)) {
      return "outerwear";
    }

    return "";
  }

  function normalizePreferredSize(value) {
    if (!value) {
      return "";
    }

    return String(value)
      .trim()
      .replace(/^size\s*/i, "")
      .replace(/\s+/g, " ")
      .toLowerCase();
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

  function createWarningSignature(profileForAnalysis, warningItems) {
    const sizeHints = {};
    const topSizesByCategory = profileForAnalysis && profileForAnalysis.topSizesByCategory
      ? profileForAnalysis.topSizesByCategory
      : {};

    for (const category of ["shoes", "shirts", "pants", "outerwear"]) {
      if (Array.isArray(topSizesByCategory[category]) && topSizesByCategory[category].length) {
        sizeHints[category] = String(topSizesByCategory[category][0].value || "");
      }
    }

    return JSON.stringify({
      sizeHints,
      warnings: warningItems.map((item) => `${item.title}|${item.sizeText}|${item.productUrl}|${item.mismatchCategory || ""}`)
    });
  }

  function createAnalysisKey(items, profileForAnalysis) {
    const cartSignature = createCartSignature(items);
    const profileSignature = createProfileAnalysisSignature(profileForAnalysis);

    if (!cartSignature) {
      return "";
    }

    return JSON.stringify({
      engineVersion: CART_ALERT_ENGINE_VERSION,
      cartSignature,
      profileSignature
    });
  }

  function createCartSignature(items) {
    const list = Array.isArray(items) ? items : [];
    const normalized = list
      .map((item) => ({
        title: normalizeSearchText(item && item.title),
        variationText: normalizeSearchText(item && item.variationText),
        sizeText: normalizeSearchText(item && item.sizeText),
        quantityText: normalizeSearchText(item && item.quantityText),
        productUrl: item && item.productUrl ? item.productUrl : ""
      }))
      .filter((item) => item.title || item.productUrl);

    return normalized.length ? JSON.stringify(normalized) : "";
  }

  function createProfileAnalysisSignature(profileForAnalysis) {
    const profile = profileForAnalysis && typeof profileForAnalysis === "object"
      ? profileForAnalysis
      : {};
    const topSizesByCategory = profile.topSizesByCategory && typeof profile.topSizesByCategory === "object"
      ? profile.topSizesByCategory
      : {};
    const sizeHints = {};

    for (const category of ["shoes", "shirts", "pants", "outerwear"]) {
      if (Array.isArray(topSizesByCategory[category]) && topSizesByCategory[category].length) {
        sizeHints[category] = String(topSizesByCategory[category][0].value || "");
      }
    }

    return JSON.stringify({
      sizeHints,
      topColors: summarizeProfileValues(profile.topColors),
      topBrands: summarizeProfileValues(profile.topBrands)
    });
  }

  function summarizeProfileValues(entries) {
    return (Array.isArray(entries) ? entries : [])
      .slice(0, 4)
      .map((entry) => String(entry && entry.value ? entry.value : "").trim().toLowerCase())
      .filter(Boolean);
  }

  function getAutoWarningRuntime() {
    if (!window.__amazonCartReaderAutoWarningRuntime) {
      window.__amazonCartReaderAutoWarningRuntime = {
        refreshTimer: 0,
        lastMutationAt: 0,
        lastAnalysisKey: "",
        inFlightAnalysisKey: "",
        pendingRefresh: false,
        runId: 0
      };
    }

    return window.__amazonCartReaderAutoWarningRuntime;
  }

  function containsRelevantCartMutation(mutations) {
    return Array.from(mutations || []).some((mutation) => (
      elementTouchesCartMutationRoot(mutation.target)
      || Array.from(mutation.addedNodes || []).some((node) => elementTouchesCartMutationRoot(node))
      || Array.from(mutation.removedNodes || []).some((node) => elementTouchesCartMutationRoot(node))
    ));
  }

  function elementTouchesCartMutationRoot(node) {
    const element = node && node.nodeType === Node.ELEMENT_NODE
      ? node
      : node && node.parentElement
        ? node.parentElement
        : null;

    if (!element) {
      return false;
    }

    return element.matches(CART_MUTATION_SELECTOR)
      || Boolean(element.closest(CART_MUTATION_SELECTOR))
      || Boolean(typeof element.querySelector === "function" && element.querySelector(CART_MUTATION_SELECTOR));
  }

  function getAlertState() {
    if (!window.__amazonCartReaderAlertState) {
      window.__amazonCartReaderAlertState = {
        dismissedSignature: "",
        currentSignature: ""
      };
    }

    return window.__amazonCartReaderAlertState;
  }

  function renderAlert(warningItems, signature) {
    ensureAlertStyles();

    let root = document.getElementById(ALERT_ROOT_ID);

    if (!root) {
      root = document.createElement("div");
      root.id = ALERT_ROOT_ID;
      document.body.appendChild(root);
    }

    root.innerHTML = "";

    const backdrop = document.createElement("div");
    backdrop.className = "amazon-cart-reader-backdrop";

    const panel = document.createElement("section");
    panel.className = "amazon-cart-reader-panel";
    panel.setAttribute("role", "status");
    panel.setAttribute("aria-live", "polite");
    panel.setAttribute("aria-label", "Size mismatch warning");

    const heading = document.createElement("div");
    heading.className = "amazon-cart-reader-title";
    const logoUrl = (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getURL)
      ? chrome.runtime.getURL("logo.svg") : "";
    heading.innerHTML = logoUrl
      ? `<img src="${logoUrl}" alt="IntentCart" style="height:20px;width:auto;display:block;">`
      : "IntentCart";
    panel.appendChild(heading);

    const summary = document.createElement("p");
    summary.className = "amazon-cart-reader-summary";
    const mismatchCategories = Array.from(new Set(warningItems.map((item) => item.mismatchCategory).filter(Boolean)));
    const categoriesText = mismatchCategories.length ? ` Categories: ${mismatchCategories.join(", ")}.` : "";
    summary.textContent = `${warningItems.length} cart item${warningItems.length === 1 ? "" : "s"} do not match your saved size preferences.${categoriesText}`;
    panel.appendChild(summary);

    const list = document.createElement("ul");
    list.className = "amazon-cart-reader-list";

    for (const item of warningItems) {
      const listItem = document.createElement("li");
      listItem.className = "amazon-cart-reader-list-item";
      listItem.textContent = item.warningText;
      list.appendChild(listItem);
    }

    panel.appendChild(list);

    const actions = document.createElement("div");
    actions.className = "amazon-cart-reader-actions";

    const dismissButton = document.createElement("button");
    dismissButton.type = "button";
    dismissButton.className = "amazon-cart-reader-button amazon-cart-reader-button--secondary";
    dismissButton.textContent = "Dismiss";
    dismissButton.addEventListener("click", () => {
      const alertState = getAlertState();
      alertState.dismissedSignature = signature;
      removeAlert();
    });
    actions.appendChild(dismissButton);

    panel.appendChild(actions);
    backdrop.appendChild(panel);
    root.appendChild(backdrop);
  }

  function removeAlert() {
    const root = document.getElementById(ALERT_ROOT_ID);

    if (root) {
      root.remove();
    }
  }

  function ensureAlertStyles() {
    if (document.getElementById(ALERT_STYLE_ID)) {
      return;
    }

    const style = document.createElement("style");
    style.id = ALERT_STYLE_ID;
    style.textContent = `
      #${ALERT_ROOT_ID} {
        all: initial;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-backdrop {
        position: fixed;
        top: 16px;
        right: 16px;
        z-index: 2147483647;
        display: flex;
        align-items: flex-start;
        justify-content: flex-end;
        pointer-events: none;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-panel {
        width: min(340px, calc(100vw - 32px));
        border-radius: 12px;
        border: 1.5px solid #a7f3d0;
        background: #f0fdf4;
        box-shadow: 0 8px 32px rgba(27, 67, 50, 0.18);
        padding: 14px 16px;
        color: #1a2e1a;
        font-family: -apple-system, BlinkMacSystemFont, Arial, sans-serif;
        pointer-events: auto;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-title {
        margin: 0;
        font-size: 14px;
        font-weight: 700;
        color: #1b4332;
        letter-spacing: 0.01em;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-summary {
        margin: 6px 0 0;
        font-size: 12px;
        line-height: 1.5;
        color: #374151;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-list {
        margin: 10px 0 0;
        padding-left: 16px;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-list-item {
        margin-top: 5px;
        font-size: 12px;
        line-height: 1.5;
        color: #1a2e1a;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-actions {
        display: flex;
        gap: 8px;
        justify-content: flex-end;
        margin-top: 12px;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-button {
        border-radius: 8px;
        border: 0;
        padding: 7px 14px;
        background: #1b4332;
        color: #ffffff;
        font: 600 12px/1 inherit;
        cursor: pointer;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-button:hover {
        background: #155128;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-button--secondary {
        background: #e8f5e9;
        color: #1b4332;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-button--secondary:hover {
        background: #d0ead1;
      }
    `;

    document.documentElement.appendChild(style);
  }
})();
