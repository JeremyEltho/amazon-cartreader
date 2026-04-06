(function attachEcoCartProductWidget(global) {
  const STYLE_ID = "__ecocart-product-widget-style";
  const ROOT_ID = "__ecocart-product-widget-root";
  const REFRESH_DELAY_MS = 450;
  const FIT_GUIDANCE_PATTERNS = [
    /\bruns small\b/i,
    /\bruns large\b/i,
    /\btrue to size\b/i,
    /\btrue-to-size\b/i,
    /\bloose fit\b/i,
    /\bsnug fit\b/i,
    /\bsize down\b/i,
    /\bsizing down\b/i,
    /\bsize up\b/i,
    /\bsizing up\b/i,
    /\bmedium will fit you best\b/i,
    /\bcustomers say this runs small\b/i,
    /\bcustomers say this runs large\b/i,
    /\bmany reviewers recommend sizing down\b/i,
    /\bmany reviewers recommend sizing up\b/i
  ];
  const SIZING_LANGUAGE_PATTERNS = [
    ...FIT_GUIDANCE_PATTERNS,
    /\bfit\b/i,
    /\bsizing\b/i,
    /\bsize recommendation\b/i,
    /\brecommend sizing\b/i
  ];

  if (typeof window.__ecoCartParseProductPage !== "function") {
    window.__ecoCartParseProductPage = parseAmazonProductPage;
  }

  if (!isAmazonProductPage(window.location)) {
    return;
  }

  let refreshTimer = null;
  let analysisToken = 0;
  let lastAnalysisKey = "";

  const LOGO_URL = (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getURL)
    ? chrome.runtime.getURL("logo.svg")
    : "";
  const LOGO_HTML = LOGO_URL
    ? `<img src="${LOGO_URL}" alt="IntentCart" class="ecocart-product-widget__logo">`
    : `<span class="ecocart-product-widget__brand">IntentCart</span>`;

  bootstrap().catch(() => {
    removeWidget();
  });

  async function bootstrap() {
    if (!global.ReturnRiskEngine || typeof global.ReturnRiskEngine.analyzeProductPage !== "function") {
      return;
    }

    ensureStyles();
    mountWidgetRoot();
    renderLoading();
    scheduleRefresh(true);
    setupMutationObserver();
    setupInteractionListeners();
    setupStorageListener();
  }

  function isAmazonProductPage(locationLike) {
    const hostname = locationLike && locationLike.hostname ? locationLike.hostname : "";
    const pathname = locationLike && locationLike.pathname ? locationLike.pathname : "";
    const isAmazon = hostname === "www.amazon.com" || hostname === "amazon.com";
    return isAmazon && (/\/dp\/[A-Z0-9]{10}/i.test(pathname) || /\/gp\/product\/[A-Z0-9]{10}/i.test(pathname));
  }

  function setupMutationObserver() {
    if (window.__ecoCartProductWidgetObserver || !document.body) {
      return;
    }

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "childList" || mutation.type === "characterData") {
          scheduleRefresh(false);
          break;
        }
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });

    window.__ecoCartProductWidgetObserver = observer;
  }

  function setupInteractionListeners() {
    if (window.__ecoCartProductWidgetEventsBound) {
      return;
    }

    const handler = (event) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }

      if (
        target.closest("#twister_feature_div")
        || target.closest("#centerCol")
        || target.closest("#rightCol")
        || target.closest("#buyBox")
        || target.closest("#desktop_qualifiedBuyBox")
      ) {
        scheduleRefresh(false);
      }
    };

    document.addEventListener("change", handler, true);
    document.addEventListener("click", handler, true);
    document.addEventListener("input", handler, true);
    window.__ecoCartProductWidgetEventsBound = true;
  }

  function setupStorageListener() {
    if (!chrome.storage || !chrome.storage.onChanged || window.__ecoCartProductWidgetStorageListener) {
      return;
    }

    const listener = (changes, areaName) => {
      if (
        areaName === "local"
        && (changes.orderPreferenceProfile || changes.manualPreferences || changes.preferredShoeSize || changes.geminiApiKey)
      ) {
        scheduleRefresh(true);
      }
    };

    chrome.storage.onChanged.addListener(listener);
    window.__ecoCartProductWidgetStorageListener = listener;
  }

  function scheduleRefresh(force) {
    clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(() => {
      refreshWidget(Boolean(force)).catch((error) => {
        renderError(error && error.message ? error.message : "Could not analyze this product.");
      });
    }, REFRESH_DELAY_MS);
  }

  async function refreshWidget(force) {
    if (!isAmazonProductPage(window.location)) {
      removeWidget();
      return;
    }

    mountWidgetRoot();

    const parsed = parseAmazonProductPage();
    if (!parsed.success || !parsed.data || !parsed.data.title) {
      renderUnavailable(parsed.error || "Could not read this product page.");
      return;
    }

    const profile = await global.ReturnRiskEngine.loadStoredProfileForAnalysis();
    global.__lastIntentCartProfile = profile && typeof profile === "object" ? profile : {};
    if (!profile) {
      renderSetupState();
      return;
    }

    const analysisKey = JSON.stringify({
      url: window.location.pathname,
      title: parsed.data.title,
      price: parsed.data.price,
      size: parsed.data.selectedSize,
      color: parsed.data.selectedColor,
      flavor: parsed.data.selectedFlavor,
      scent: parsed.data.selectedScent,
      quantity: parsed.data.quantity,
      version: profile.version || profile.generatedAt || ""
    });

    if (!force && analysisKey === lastAnalysisKey) {
      mountWidgetRoot();
      return;
    }

    lastAnalysisKey = analysisKey;
    const token = ++analysisToken;
    renderLoading();

    const analysis = await global.ReturnRiskEngine.analyzeProductPage(parsed.data, profile, {});

    if (token !== analysisToken) {
      return;
    }

    renderAnalysis(parsed.data, analysis && analysis.final ? analysis.final : null);
  }

  function parseAmazonProductPage() {
    try {
      if (!isAmazonProductPage(window.location)) {
        return {
          success: false,
          error: "This page is not a supported Amazon product page."
        };
      }

      const title = firstText([
        "#productTitle",
        "#title span",
        "[data-feature-name='title'] h1",
        "#ebooksProductTitle"
      ]);
      const brand = extractBrand();
      const category = extractCategory();
      const price = extractPrice();
      const selectedSize = extractVariationSelection(["size_name", "size", "shoe_size", "apparel_size"]);
      const selectedColor = extractVariationSelection(["color_name", "color", "style_name"]);
      const selectedFlavor = extractVariationSelection(["flavor_name", "flavor"]);
      const selectedScent = extractVariationSelection(["scent_name", "scent", "fragrance_name"]);
      const quantity = extractQuantity();
      const productBullets = collectVisibleTexts([
        "#feature-bullets .a-list-item",
        "#feature-bullets li span",
        "#featurebullets_feature_div li span",
        "#productFactsDesktopExpander .a-spacing-small"
      ], 8, 180);
      const productDetailsSummary = collectVisibleTexts([
        "#detailBullets_feature_div li",
        "#detailBulletsWrapper_feature_div li",
        "#productOverview_feature_div tr",
        "#productDetails_detailBullets_sections1 tr",
        "#prodDetails tr",
        "#aplus_feature_div p"
      ], 16, 220).join(" | ");
      const reviewSummaryTexts = collectVisibleTexts([
        "#cr-product-insights_feature_div",
        "#averageCustomerReviews_feature_div",
        "#reviewsMedley_feature_div",
        "#cm-cr-dp-review-list .review-text-content span",
        "[data-hook='cr-insights-widget']",
        "[data-hook='cr-insights-widget-aspects']"
      ], 10, 220);
      const reviewSummary = reviewSummaryTexts.join(" | ");
      const visibleQnA = collectVisibleTexts([
        "#ask_feature_div .a-expander-content",
        "#askLazyLoadSection .a-expander-content",
        "#question-and-answer .a-expander-content",
        "#questionsAnswers_feature_div .a-expander-content"
      ], 6, 220);
      const visibleRufusText = extractVisibleRufusText();
      const sizingSources = reviewSummaryTexts
        .concat(collectVisibleTexts(["#detailBullets_feature_div", "#feature-bullets", "#aplus_feature_div"], 8, 220))
        .concat(visibleQnA)
        .concat(visibleRufusText);
      const fitGuidance = extractPatternSnippets(sizingSources, FIT_GUIDANCE_PATTERNS, 8);
      const visibleSizingLanguage = extractPatternSnippets(sizingSources, SIZING_LANGUAGE_PATTERNS, 8);
      const selectedVariantInfo = buildSelectedVariantInfo({
        size: selectedSize,
        color: selectedColor,
        flavor: selectedFlavor,
        scent: selectedScent,
        selections: extractSelectedVariantRows()
      });
      const asin = extractAsin();

      return {
        success: true,
        data: {
          asin,
          title,
          category,
          brand,
          price,
          selectedSize,
          selectedColor,
          selectedFlavor,
          selectedScent,
          quantity,
          isConsumable: inferConsumableFromPage(`${title} ${productDetailsSummary} ${reviewSummary}`),
          productBullets,
          productDetailsSummary,
          reviewSummary,
          fitGuidance,
          visibleQnA,
          visibleRufusText,
          visibleSizingLanguage,
          selectedVariantInfo
        }
      };
    } catch (error) {
      return {
        success: false,
        error: error && error.message ? error.message : "Unknown product page parsing error."
      };
    }
  }

  function extractBrand() {
    const byline = firstText([
      "#bylineInfo",
      "a#bylineInfo",
      "#brand",
      "#brand_feature_div a",
      "#brand_feature_div span"
    ]);

    if (byline) {
      return byline
        .replace(/^brand\s*:/i, "")
        .replace(/^visit the /i, "")
        .replace(/\s+store$/i, "")
        .trim();
    }

    const details = collectVisibleTexts([
      "#detailBullets_feature_div li",
      "#detailBulletsWrapper_feature_div li",
      "#productOverview_feature_div tr",
      "#productDetails_detailBullets_sections1 tr"
    ], 12, 180);

    for (const line of details) {
      const match = line.match(/\b(?:brand|manufacturer)\b\s*[:\u200e]?\s*(.+)$/i);
      if (match && match[1]) {
        return match[1].trim();
      }
    }

    return "";
  }

  function extractCategory() {
    const breadcrumbs = collectVisibleTexts([
      "#wayfinding-breadcrumbs_feature_div a",
      "#wayfinding-breadcrumbs_container a",
      "#nav-subnav a"
    ], 6, 80);

    if (breadcrumbs.length) {
      return breadcrumbs[breadcrumbs.length - 1];
    }

    const title = firstText(["#productTitle", "#title span"]);
    return inferCategoryFromText(title);
  }

  function extractPrice() {
    const priceText = firstText([
      ".apexPriceToPay .a-offscreen",
      ".priceToPay .a-offscreen",
      "#corePrice_feature_div .a-offscreen",
      "#corePriceDisplay_desktop_feature_div .a-offscreen",
      "#priceblock_ourprice",
      "#priceblock_dealprice",
      "#priceblock_saleprice",
      "#tp_price_block_total_price_ww .a-offscreen"
    ]);

    const match = String(priceText || "").replace(/,/g, "").match(/([0-9]+(?:\.[0-9]{1,2})?)/);
    const value = match ? Number.parseFloat(match[1]) : 0;
    return Number.isFinite(value) ? value : 0;
  }

  function extractVariationSelection(keys) {
    const selectors = [];

    for (const key of keys) {
      selectors.push(
        `#variation_${key} .selection`,
        `#variation_${key} .a-dropdown-prompt`,
        `#inline-twister-row-${key} .selection`,
        `#inline-twister-row-${key} .a-dropdown-prompt`,
        `#native_dropdown_selected_${key}_name`,
        `#native_dropdown_selected_${key}`,
        `#variation_${key} .a-button-selected .a-button-text`,
        `#inline-twister-row-${key} .a-button-selected .a-button-text`
      );
    }

    return normalizeSelectionText(firstText(selectors));
  }

  function extractQuantity() {
    const quantityText = firstText([
      "#quantity option:checked",
      "#quantity option[selected]",
      "#quantity",
      "#native_dropdown_selected_quantity_name",
      "#native_dropdown_selected_quantity"
    ]);
    const match = String(quantityText || "").match(/(\d+)/);
    const value = match ? Number.parseInt(match[1], 10) : 1;
    return Number.isFinite(value) && value > 0 ? value : 1;
  }

  function extractSelectedVariantRows() {
    const rows = Array.from(document.querySelectorAll([
      "#twister_feature_div [id^='variation_']",
      "#twister_feature_div [id*='inline-twister-row-']",
      "#centerCol [id^='variation_']",
      "#centerCol [id*='inline-twister-row-']"
    ].join(",")));
    const output = [];

    for (const row of rows) {
      if (!isVisibleNode(row)) {
        continue;
      }

      const label = sanitizeText(
        firstTextFromNode(row, [
          ".a-form-label",
          "label",
          ".twisterTextDiv",
          ".a-text-left"
        ])
      ).replace(/[:\s]+$/g, "");
      const value = normalizeSelectionText(
        firstTextFromNode(row, [
          ".selection",
          ".a-dropdown-prompt",
          ".a-button-selected .a-button-text",
          ".twisterTextValue"
        ])
      );

      if (label && value) {
        output.push(`${label}: ${value}`);
      }
    }

    return output.slice(0, 6);
  }

  function buildSelectedVariantInfo(selectionState) {
    const parts = [];

    if (selectionState.size) parts.push(`Size: ${selectionState.size}`);
    if (selectionState.color) parts.push(`Color: ${selectionState.color}`);
    if (selectionState.flavor) parts.push(`Flavor: ${selectionState.flavor}`);
    if (selectionState.scent) parts.push(`Scent: ${selectionState.scent}`);

    for (const row of selectionState.selections || []) {
      if (!parts.includes(row)) {
        parts.push(row);
      }
    }

    return parts.join(" | ");
  }

  function extractVisibleRufusText() {
    const selectors = [
      "[id*='rufus' i]",
      "[class*='rufus' i]",
      "[data-csa-c-content-id*='rufus' i]",
      "[data-testid*='rufus' i]",
      "[aria-label*='Rufus' i]"
    ];
    const output = [];

    for (const selector of selectors) {
      for (const node of document.querySelectorAll(selector)) {
        if (!isVisibleNode(node)) {
          continue;
        }

        const text = sanitizeText(node.innerText || node.textContent || "");
        if (!text) {
          continue;
        }

        const snippets = splitIntoSnippets(text);
        for (const snippet of snippets) {
          if (!output.includes(snippet)) {
            output.push(snippet);
          }
          if (output.length >= 6) {
            return output;
          }
        }
      }
    }

    return output;
  }

  function extractPatternSnippets(texts, patterns, maxItems) {
    const output = [];

    for (const text of texts || []) {
      for (const snippet of splitIntoSnippets(text)) {
        if (patterns.some((pattern) => pattern.test(snippet))) {
          const normalized = truncateText(snippet, 180);
          if (normalized && !output.includes(normalized)) {
            output.push(normalized);
          }
          if (output.length >= (maxItems || 6)) {
            return output;
          }
        }
      }
    }

    return output;
  }

  function splitIntoSnippets(text) {
    return sanitizeText(text)
      .split(/(?<=[.!?])\s+|\s+\|\s+|\n+/)
      .map((snippet) => sanitizeText(snippet))
      .filter((snippet) => snippet.length >= 12)
      .slice(0, 24);
  }

  function extractAsin() {
    const input = document.querySelector("#ASIN, input[name='ASIN']");
    const direct = sanitizeText(input && input.value);
    if (direct) {
      return direct;
    }

    const pathMatch = window.location.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
    return pathMatch && pathMatch[1] ? pathMatch[1].toUpperCase() : "";
  }

  function inferConsumableFromPage(text) {
    return /\b(shampoo|cleanser|soap|lotion|sunscreen|vitamin|supplement|coffee|tea|snack|food|body wash|deodorant|toothpaste)\b/i.test(text || "");
  }

  function inferCategoryFromText(text) {
    const value = String(text || "");
    if (/\b(shoe|shoes|sneaker|boot|loafer|sandal|slipper|heel|cleat|footwear)\b/i.test(value)) return "shoes";
    if (/\b(shirt|tee|hoodie|jacket|coat|jean|pant|dress|apparel|sweater|shorts)\b/i.test(value)) return "apparel";
    if (/\b(phone|camera|charger|cable|speaker|tablet|monitor|electronics)\b/i.test(value)) return "electronics";
    if (/\b(shampoo|sunscreen|cleanser|serum|lotion|moisturizer|skincare)\b/i.test(value)) return "skincare";
    if (/\b(vitamin|supplement|protein|creatine|omega|capsule)\b/i.test(value)) return "supplements";
    if (/\b(cracker|snack|grocery|food|beverage|coffee|tea)\b/i.test(value)) return "grocery";
    return "other";
  }

  function mountWidgetRoot() {
    ensureStyles();

    let root = document.getElementById(ROOT_ID);
    if (!root) {
      root = document.createElement("section");
      root.id = ROOT_ID;
      root.setAttribute("aria-live", "polite");
    }

    const placement = findPlacementTarget();
    if (!placement || !placement.container) {
      return null;
    }

    if (placement.anchor && placement.anchor.parentNode) {
      if (placement.anchor.nextSibling !== root) {
        placement.anchor.parentNode.insertBefore(root, placement.anchor.nextSibling);
      }
    } else if (placement.container !== root.parentNode) {
      placement.container.appendChild(root);
    }

    return root;
  }

  function findPlacementTarget() {
    const anchorSelectors = [
      "#addToCart_feature_div",
      "#buyNow_feature_div",
      "#add-to-cart-button",
      "#buy-now-button",
      "#buybox-see-all-buying-choices"
    ];
    const containerSelectors = [
      "#desktop_qualifiedBuyBox",
      "#buyBox",
      "#buybox",
      "#exports_desktop_qualifiedBuyBox_feature_div",
      "#desktop_buybox",
      "#rightCol"
    ];

    for (const containerSelector of containerSelectors) {
      const container = document.querySelector(containerSelector);
      if (!container || !isVisibleNode(container)) {
        continue;
      }

      for (const anchorSelector of anchorSelectors) {
        const candidate = container.querySelector(anchorSelector) || document.querySelector(anchorSelector);
        if (candidate && container.contains(candidate)) {
          return {
            container,
            anchor: candidate.closest(".a-section, #addToCart_feature_div, #buyNow_feature_div") || candidate
          };
        }
      }

      return { container, anchor: null };
    }

    return { container: document.querySelector("#centerCol"), anchor: null };
  }

  function renderLoading() {
    const root = mountWidgetRoot();
    if (!root) {
      return;
    }

    root.className = "ecocart-product-widget ecocart-product-widget--loading";
    root.innerHTML = `
      <div class="ecocart-product-widget__header">
        ${LOGO_HTML}
        <span class="ecocart-product-widget__status">Analyzing…</span>
      </div>
      <p class="ecocart-product-widget__copy">Checking fit, duplicates, and return risk for this product.</p>
    `;
  }

  function renderSetupState() {
    const root = mountWidgetRoot();
    if (!root) {
      return;
    }

    root.className = "ecocart-product-widget ecocart-product-widget--setup";
    root.innerHTML = `
      <div class="ecocart-product-widget__header">
        ${LOGO_HTML}
        <span class="ecocart-product-widget__status">Profile needed</span>
      </div>
      <p class="ecocart-product-widget__copy">Build your EcoCart profile in the extension popup to unlock size, duplicate, and fit warnings on product pages.</p>
    `;
  }

  function renderUnavailable(message) {
    const root = mountWidgetRoot();
    if (!root) {
      return;
    }

    root.className = "ecocart-product-widget ecocart-product-widget--muted";
    root.innerHTML = `
      <div class="ecocart-product-widget__header">
        ${LOGO_HTML}
        <span class="ecocart-product-widget__status">Unavailable</span>
      </div>
      <p class="ecocart-product-widget__copy">${escapeHtml(message)}</p>
    `;
  }

  function renderError(message) {
    const root = mountWidgetRoot();
    if (!root) {
      return;
    }

    root.className = "ecocart-product-widget ecocart-product-widget--error";
    root.innerHTML = `
      <div class="ecocart-product-widget__header">
        ${LOGO_HTML}
        <span class="ecocart-product-widget__pill ecocart-product-widget__pill--error">⚠ Analysis failed</span>
      </div>
      <p class="ecocart-product-widget__error-body">${escapeHtml(message)}</p>
    `;
  }

  /**
   * Scan all review snippets — do not stop at the first line (avoids "true to size" winning when another snippet says runs large).
   * When the model summary conflicts with review snippets (e.g. summary says "run large" but quotes only say TTS), show mixed.
   */
  function detectReviewFitLabel(fitGuidance, explanation) {
    const lines = Array.isArray(fitGuidance)
      ? fitGuidance.map((s) => sanitizeWidgetText(s)).filter(Boolean)
      : [];
    let hasSmall = false;
    let hasLarge = false;
    let hasTts = false;

    for (const line of lines) {
      const low = line.toLowerCase();
      if (lineSignalsRunsSmall(low)) hasSmall = true;
      if (lineSignalsRunsLargeOrWide(low)) hasLarge = true;
      if (/\btrue to size\b/i.test(low) || /\btrue-to-size\b/i.test(low)) hasTts = true;
    }

    const ex = sanitizeWidgetText(explanation).toLowerCase();
    const summarySaysLarge = summaryMentionsRunsLargeOrWide(ex);
    const summarySaysSmall = summaryMentionsRunsSmall(ex);

    if (hasSmall && hasLarge) return "Detected from reviews: mixed sizing feedback";
    if (hasLarge && hasTts) return "Detected from reviews: mixed sizing feedback";
    if (hasTts && !hasLarge && !hasSmall && summarySaysLarge) return "Detected from reviews: mixed sizing feedback";
    if (hasTts && !hasLarge && !hasSmall && summarySaysSmall) return "Detected from reviews: mixed sizing feedback";

    if (hasSmall) return "Detected from reviews: runs small";
    if (hasLarge) return "Detected from reviews: runs large";
    if (hasTts) return "Detected from reviews: true to size";
    return "";
  }

  function lineSignalsRunsSmall(low) {
    return /\bruns small\b/i.test(low) || /\b(?:run|runs)\s+small\b/i.test(low) || /\bmay run small\b/i.test(low);
  }

  function lineSignalsRunsLargeOrWide(low) {
    return (
      /\bruns large\b/i.test(low)
      || /\b(?:run|runs)\s+large\b/i.test(low)
      || /\bmay run large\b/i.test(low)
      || /\bruns wide\b/i.test(low)
      || /\b(?:run|runs)\s+wide\b/i.test(low)
      || /\bwide fit\b/i.test(low)
      || /\bwide\b.*\b(shoe|boot|sandal|sneaker|fit)\b/i.test(low)
    );
  }

  function buildProfileAnchorLines(profile, productPage) {
    if (!profile || typeof profile !== "object") return [];
    const out = [];
    const title = `${productPage.title || ""} ${productPage.selectedVariantInfo || ""}`.toLowerCase();
    const sizes = profile.topSizesByCategory || {};
    if (/\b(shoe|sneaker|boot|sandal)\b/i.test(title) && sizes.shoes && sizes.shoes[0] && sizes.shoes[0].value) {
      out.push(`You usually buy size ${sizes.shoes[0].value} (shoes).`);
    }
    if (/\b(shirt|tee|hoodie|top|polo)\b/i.test(title) && sizes.shirts && sizes.shirts[0] && sizes.shirts[0].value) {
      out.push(`You usually buy shirt size ${sizes.shirts[0].value}.`);
    }
    const colors = profile.topColors || [];
    if (colors[0] && colors[0].value && /\b(shirt|tee|hoodie|top|polo|dress|pant|jean|apparel|sweater|jacket|blouse|sock)\b/i.test(title)) {
      out.push(`You often buy ${colors[0].value} in apparel or tops.`);
    }
    return out.slice(0, 2);
  }

  function renderAnalysis(productPage, finalRisk) {
    const root = mountWidgetRoot();
    if (!root || !finalRisk) {
      return;
    }

    const riskTone = finalRisk.risk_level === "high" || finalRisk.return_probability >= 0.7
      ? "high"
      : finalRisk.risk_level === "moderate" || finalRisk.return_probability >= 0.45
        ? "moderate"
        : "low";

    // Prefer the short summary; fall back to full explanation only if no summary.
    const explanation = sanitizeWidgetText(finalRisk.summaryText || finalRisk.explanation);
    const reviewLabel = detectReviewFitLabel(productPage.fitGuidance, explanation);
    const fitSnippet = pickCompatibleFitSnippet(productPage.fitGuidance, explanation);
    // Only show fit snippet separately if it adds new info and does not contradict the summary or repeat the review label.
    const showFitLine = Boolean(
      fitSnippet
      && fitSnippetAddsClarity(fitSnippet, explanation)
      && !explanation.toLowerCase().includes(fitSnippet.toLowerCase().slice(0, 24))
      && !fitSnippetDuplicatesReviewLabel(fitSnippet, reviewLabel)
    );
    const bodyLine = explanation || fitSnippet;

    // Suggestion only for non-trivial actions.
    const action = finalRisk.recommended_action;
    const showSuggestion = action && action !== "keep" && action !== "confirm_order";
    const suggestionText = showSuggestion ? actionLabel(action) : "";
    const conf = finalRisk.confidence ? String(finalRisk.confidence).toLowerCase() : "medium";
    const confReason = sanitizeWidgetText(finalRisk.confidence_reason);
    const whyMatters = sanitizeWidgetText(finalRisk.why_matters);
    const anchorLines = buildProfileAnchorLines(global.__lastIntentCartProfile || {}, productPage);

    root.className = `ecocart-product-widget ecocart-product-widget--${riskTone}`;
    root.innerHTML = `
      <div class="ecocart-product-widget__header">
        ${LOGO_HTML}
        <span class="ecocart-product-widget__pill ecocart-product-widget__pill--${riskTone}">${riskIcon(riskTone)} ${riskTone.charAt(0).toUpperCase() + riskTone.slice(1)} return risk</span>
      </div>
      <p class="ecocart-product-widget__confidence">Confidence: <strong>${escapeHtml(conf)}</strong>${confReason ? ` — ${escapeHtml(confReason)}` : ""}</p>
      ${anchorLines.map((line) => `<p class="ecocart-product-widget__anchor">${escapeHtml(line)}</p>`).join("")}
      ${reviewLabel ? `<p class="ecocart-product-widget__review-label">${escapeHtml(reviewLabel)}</p>` : ""}
      ${bodyLine ? `<p class="ecocart-product-widget__body">${escapeHtml(bodyLine)}</p>` : ""}
      ${showFitLine ? `<p class="ecocart-product-widget__fit">📏 ${escapeHtml(fitSnippet)}</p>` : ""}
      ${suggestionText ? `<p class="ecocart-product-widget__suggestion">${escapeHtml(suggestionText)}</p>` : ""}
      ${whyMatters ? `<details class="ecocart-product-widget__why"><summary>Why this matters</summary><p>${escapeHtml(whyMatters)}</p></details>` : ""}
    `;
  }

  function sanitizeWidgetText(value) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  }

  function pickCompatibleFitSnippet(fitGuidance, explanation) {
    const lines = Array.isArray(fitGuidance)
      ? fitGuidance.map((s) => sanitizeWidgetText(s)).filter(Boolean)
      : [];
    if (!lines.length) {
      return "";
    }
    const ex = sanitizeWidgetText(explanation);
    const compatible = lines.filter((line) => fitSnippetAddsClarity(line, ex));
    if (!compatible.length) {
      return "";
    }

    const el = ex.toLowerCase();
    const summaryWantsLarge = summaryMentionsRunsLargeOrWide(el);
    const summaryWantsSmall = summaryMentionsRunsSmall(el);

    if (summaryWantsLarge) {
      const preferred = compatible.find((line) => lineSignalsRunsLargeOrWide(line.toLowerCase()));
      if (preferred) return preferred;
    }
    if (summaryWantsSmall) {
      const preferred = compatible.find((line) => lineSignalsRunsSmall(line.toLowerCase()));
      if (preferred) return preferred;
    }
    return compatible[0];
  }

  function summaryMentionsRunsLargeOrWide(e) {
    return (
      /\b(?:may\s+)?run(s)?\s+large\b/i.test(e)
      || /\bruns\s+large\b/i.test(e)
      || /\blarge\s+or\s+wide\b/i.test(e)
      || /\b(?:may\s+)?run(s)?\s+wide\b/i.test(e)
      || /\bruns\s+wide\b/i.test(e)
      || /\breview(s)?\s+indicate.*\blarge\b/i.test(e)
    );
  }

  function summaryMentionsRunsSmall(e) {
    return /\b(?:may\s+)?run(s)?\s+small\b/i.test(e) || /\bruns\s+small\b/i.test(e);
  }

  function fitSnippetDuplicatesReviewLabel(snippet, reviewLabel) {
    if (!snippet || !reviewLabel) return false;
    const s = snippet.toLowerCase();
    const r = reviewLabel.toLowerCase();
    if (r.includes("mixed")) return true;
    if (r.includes("true to size") && /\btrue to size\b/i.test(s)) return true;
    if (r.includes("runs large") && lineSignalsRunsLargeOrWide(s)) return true;
    if (r.includes("runs small") && lineSignalsRunsSmall(s)) return true;
    return false;
  }

  /**
   * Avoid showing a review quote that contradicts the model summary (e.g. "true to size" when the summary says shoes run large).
   */
  function fitSnippetAddsClarity(fitLine, explanation) {
    const f = fitLine.toLowerCase();
    const e = explanation.toLowerCase();
    const saysTrueToSize = /\btrue to size|true-to-size\b/i.test(f);
    const lineSaysDown = /\b(size\s*down|sizing down|runs large|half size down|had to size down)\b/i.test(f)
      || lineSignalsRunsLargeOrWide(f);
    const lineSaysUp = /\b(size\s*up|sizing up|runs small)\b/i.test(f) || lineSignalsRunsSmall(f);
    const summarySaysDown = /\b(size\s*down|sizing down|runs large|recommend.*down|reviewers.*down|needing to size down|users needing to size)\b/i.test(e)
      || summaryMentionsRunsLargeOrWide(e);
    const summarySaysUp = /\b(size\s*up|sizing up|runs small|recommend.*up)\b/i.test(e)
      || summaryMentionsRunsSmall(e);

    if (saysTrueToSize && (summarySaysDown || summarySaysUp)) {
      return false;
    }
    if (lineSaysDown && (/\btrue to size\b/i.test(e) || summarySaysUp)) {
      return false;
    }
    if (lineSaysUp && (/\btrue to size\b/i.test(e) || summarySaysDown)) {
      return false;
    }
    if (summarySaysDown && lineSaysDown) {
      return false;
    }
    return true;
  }

  function riskIcon(tone) {
    return tone === "high" ? "⚠" : tone === "moderate" ? "◑" : "✓";
  }

  function riskLabel(probability) {
    if (probability >= 0.7) return "High";
    if (probability >= 0.45) return "Moderate";
    return "Low";
  }

  function actionLabel(action) {
    switch (action) {
      case "review_size":
        return "Review size before adding to cart.";
      case "compare_with_past_purchase":
        return "Compare this with a similar past purchase.";
      case "remove_duplicate":
        return "Double-check whether this duplicates a recent order.";
      case "switch_variant":
        return "Consider switching to a variant closer to your past preferences.";
      case "confirm_order":
        return "Confirm this selection is intentional before purchasing.";
      default:
        return "No change needed based on current evidence.";
    }
  }

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) {
      return;
    }

    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      /* ── EcoCart product widget — sustainability palette ── */
      #${ROOT_ID} {
        box-sizing: border-box;
        width: 100%;
        margin: 10px 0 0;
        border-radius: 14px;
        border: 1px solid rgba(27, 67, 50, 0.14);
        background: linear-gradient(165deg, rgba(255,255,255,0.98) 0%, #f8fdf9 100%);
        padding: 13px 15px;
        font-family: -apple-system, BlinkMacSystemFont, "Amazon Ember", Arial, sans-serif !important;
        font-size: 13px !important;
        line-height: 1.45 !important;
        color: #132818;
        box-shadow: 0 2px 8px rgba(15, 40, 25, 0.06), 0 1px 2px rgba(15, 40, 25, 0.04);
      }

      /* risk-level tints — low stays white/green, moderate goes warm, high goes red */
      #${ROOT_ID}.ecocart-product-widget--low {
        border-color: rgba(52, 211, 153, 0.45);
        background: linear-gradient(165deg, #f0fdf4 0%, #ecfdf5 100%);
      }

      #${ROOT_ID}.ecocart-product-widget--moderate {
        border-color: rgba(251, 191, 36, 0.55);
        background: linear-gradient(165deg, #fffdf5 0%, #fffbeb 100%);
      }

      #${ROOT_ID}.ecocart-product-widget--high {
        border-color: rgba(248, 113, 113, 0.55);
        background: linear-gradient(165deg, #fff8f8 0%, #fef2f2 100%);
      }

      #${ROOT_ID}.ecocart-product-widget--error {
        border-color: #f87171;
        background: linear-gradient(165deg, #fff1f1 0%, #fef2f2 100%);
      }

      #${ROOT_ID}.ecocart-product-widget--muted,
      #${ROOT_ID}.ecocart-product-widget--setup,
      #${ROOT_ID}.ecocart-product-widget--loading {
        border-color: rgba(27, 67, 50, 0.12);
        background: linear-gradient(165deg, #f8faf8 0%, #f8faf8 100%);
      }

      /* header row */
      #${ROOT_ID} .ecocart-product-widget__header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }

      #${ROOT_ID} .ecocart-product-widget__logo {
        display: block !important;
        height: 32px !important;
        width: auto !important;
        max-width: none !important;
      }

      #${ROOT_ID} p, #${ROOT_ID} span {
        font-size: 12px !important;
        line-height: 1.5 !important;
        margin: 4px 0 0 !important;
        padding: 0 !important;
      }

      #${ROOT_ID} .ecocart-product-widget__pill,
      #${ROOT_ID} .ecocart-product-widget__pill * {
        font-size: 11px !important;
        line-height: 1.4 !important;
        margin: 0 !important;
      }

      #${ROOT_ID} .ecocart-product-widget__brand {
        font-size: 12px;
        font-weight: 700;
        color: #1b4332;
        letter-spacing: 0.02em;
      }

      #${ROOT_ID} .ecocart-product-widget__status {
        font-size: 11px;
        color: #6b7280;
      }

      /* risk badge pill */
      #${ROOT_ID} .ecocart-product-widget__pill {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        gap: 4px !important;
        border-radius: 99px !important;
        padding: 4px 11px !important;
        font-size: 10px !important;
        font-weight: 700 !important;
        line-height: 1.4 !important;
        white-space: nowrap !important;
        letter-spacing: 0.06em !important;
        text-transform: uppercase !important;
        background: #e8f5e9;
        color: #14532d;
        border: 1px solid rgba(27, 67, 50, 0.14);
        box-shadow: 0 1px 2px rgba(0,0,0,0.05);
      }

      #${ROOT_ID} .ecocart-product-widget__pill--low {
        background: #d1fae5;
        color: #065f46;
      }

      #${ROOT_ID} .ecocart-product-widget__pill--moderate {
        background: #fef3c7;
        color: #78350f;
      }

      #${ROOT_ID} .ecocart-product-widget__pill--high {
        background: #fee2e2;
        color: #991b1b;
      }

      #${ROOT_ID} .ecocart-product-widget__pill--error {
        background: #fee2e2;
        color: #991b1b;
      }

      /* body copy */
      #${ROOT_ID} .ecocart-product-widget__body {
        margin: 8px 0 0 !important;
        font-size: 12px !important;
        line-height: 1.55 !important;
        color: #1a2e1a;
      }

      #${ROOT_ID} .ecocart-product-widget__copy {
        margin: 8px 0 0 !important;
        font-size: 12px !important;
        line-height: 1.5 !important;
        color: #4b5563;
      }

      /* fit guidance — earthy amber */
      #${ROOT_ID} .ecocart-product-widget__fit {
        margin: 5px 0 0 !important;
        font-size: 12px !important;
        line-height: 1.4 !important;
        color: #78350f;
      }

      /* actionable suggestion — forest green, slightly bold */
      #${ROOT_ID} .ecocart-product-widget__suggestion {
        margin: 7px 0 0 !important;
        font-size: 12px !important;
        font-weight: 600 !important;
        color: #1b4332;
        line-height: 1.4;
        padding-left: 10px;
        border-left: 2px solid #6ee7b7;
      }

      /* error message */
      #${ROOT_ID} .ecocart-product-widget__error-body {
        margin: 7px 0 0;
        font-size: 12px;
        line-height: 1.5;
        color: #b91c1c;
      }

      /* sustainability note — muted green */
      #${ROOT_ID} .ecocart-product-widget__note {
        margin: 6px 0 0;
        padding-top: 6px;
        border-top: 1px solid #d1fae5;
        font-size: 11px;
        color: #065f46;
        line-height: 1.4;
      }

      #${ROOT_ID} .ecocart-product-widget__confidence {
        margin: 6px 0 0 !important;
        font-size: 11px !important;
        line-height: 1.45 !important;
        color: #4b5563;
      }

      #${ROOT_ID} .ecocart-product-widget__anchor {
        margin: 4px 0 0 !important;
        font-size: 11px !important;
        line-height: 1.45 !important;
        color: #4b5563;
      }

      #${ROOT_ID} .ecocart-product-widget__review-label {
        margin: 6px 0 0 !important;
        font-size: 11px !important;
        font-weight: 600 !important;
        line-height: 1.4 !important;
        color: #1e3a8a;
      }

      #${ROOT_ID} .ecocart-product-widget__why {
        margin: 8px 0 0 !important;
        font-size: 11px !important;
        line-height: 1.45 !important;
        color: #4b5563;
      }

      #${ROOT_ID} .ecocart-product-widget__why summary {
        cursor: pointer;
        font-weight: 600;
        color: #1b4332;
      }
    `;

    document.head.appendChild(style);
  }

  function removeWidget() {
    const root = document.getElementById(ROOT_ID);
    if (root) {
      root.remove();
    }
  }

  function collectVisibleTexts(selectors, maxItems, maxChars) {
    const output = [];

    for (const selector of selectors) {
      for (const node of document.querySelectorAll(selector)) {
        if (!isVisibleNode(node)) {
          continue;
        }

        const text = truncateText(sanitizeText(node.innerText || node.textContent || ""), maxChars || 180);
        if (!text || output.includes(text)) {
          continue;
        }

        output.push(text);
        if (output.length >= (maxItems || 6)) {
          return output;
        }
      }
    }

    return output;
  }

  function firstText(selectors) {
    for (const selector of selectors) {
      const node = document.querySelector(selector);
      if (node && isVisibleNode(node)) {
        const text = sanitizeText(node.innerText || node.textContent || "");
        if (text) {
          return text;
        }
      }
    }

    return "";
  }

  function firstTextFromNode(root, selectors) {
    for (const selector of selectors) {
      const node = root.querySelector(selector);
      if (node && isVisibleNode(node)) {
        const text = sanitizeText(node.innerText || node.textContent || "");
        if (text) {
          return text;
        }
      }
    }

    return "";
  }

  function normalizeSelectionText(value) {
    return sanitizeText(String(value || "").replace(/^select\s+/i, ""));
  }

  function sanitizeText(value) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  }

  function truncateText(value, maxLength) {
    const text = sanitizeText(value);
    if (!text || text.length <= maxLength) {
      return text;
    }

    return `${text.slice(0, maxLength - 1).trim()}…`;
  }

  function isVisibleNode(node) {
    if (!(node instanceof Element)) {
      return false;
    }

    const style = window.getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") {
      return false;
    }

    return node.getClientRects().length > 0;
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
})(window);
