(function initProductWidget() {
  "use strict";

  // ── Constants ─────────────────────────────────────────────────────────────

  const WIDGET_ID      = "ecocart-product-widget";
  const STYLE_ID       = "ecocart-product-widget-style";
  const DEBOUNCE_MS    = 800;
  const BACKEND_ENDPOINTS = [
    "http://localhost:3000/api/product-page-analysis",
    "http://127.0.0.1:3000/api/product-page-analysis",
    "http://localhost:3001/api/product-page-analysis",
    "http://127.0.0.1:3001/api/product-page-analysis"
  ];

  const VALID_PROBABILITIES  = new Set(["low", "moderate", "high"]);
  const VALID_ACTIONS        = new Set(["keep", "review_size", "compare_with_past_purchase", "confirm_order", "remove_duplicate", "switch_variant"]);
  const VALID_REASONS        = new Set(["size_mismatch", "duplicate_order", "unfamiliar_brand", "unusual_variant", "price_outlier", "none"]);

  // ── Page detection ────────────────────────────────────────────────────────

  function isProductPage() {
    return /\/dp\/[A-Z0-9]{10}/i.test(window.location.pathname) ||
           /\/gp\/product\/[A-Z0-9]{10}/i.test(window.location.pathname);
  }

  // ── DOM helpers ───────────────────────────────────────────────────────────

  function getFirstText(selectors) {
    for (const sel of selectors) {
      try {
        const el = document.querySelector(sel);
        if (!el) continue;
        const val = (el.tagName === "INPUT" || el.tagName === "SELECT")
          ? el.value
          : (el.tagName === "IMG" ? el.getAttribute("alt") || "" : el.textContent || "");
        const text = val.replace(/\s+/g, " ").trim();
        if (text) return text;
      } catch (_e) { /* continue */ }
    }
    return "";
  }

  // ── Product data extraction ───────────────────────────────────────────────

  function extractProductData() {
    const title = getFirstText([
      "#productTitle",
      "#title",
      "h1.product-title span",
      "[data-feature-name='title'] h1",
      "h1[data-automation-id='product-title']"
    ]).slice(0, 200);

    const brand = getFirstText([
      "#bylineInfo",
      "#brand",
      ".po-brand .po-break-word",
      "[data-feature-name='brandLogo'] a",
      "a#bylineInfo"
    ]).slice(0, 80);

    const price = getFirstText([
      ".a-price .a-offscreen",
      "#priceblock_ourprice",
      "#priceblock_dealprice",
      "#corePrice_desktop .a-price .a-offscreen",
      "#corePriceDisplay_desktop_feature_div .a-price .a-offscreen",
      "#apex_offerDisplay_desktop .a-price .a-offscreen",
      ".reinventPricePolicyMessage .a-price .a-offscreen"
    ]).slice(0, 20);

    const selectedSize = getFirstText([
      "#variation_size_name .selection",
      "#size_name .selection",
      ".po-size .po-break-word",
      "[data-feature-name='size'] .selection",
      "#native_dropdown_selected_size_name option:checked",
      ".size-swatch-selected .swatch-title",
      "#variation_size_name span.selection"
    ]);

    const selectedColor = getFirstText([
      "#variation_color_name .selection",
      "#color_name .selection",
      ".po-color .po-break-word",
      "[data-feature-name='color_name'] .selection",
      "#variation_color_name span.selection"
    ]);

    const selectedFlavor = getFirstText([
      "#variation_flavor_name .selection",
      "#flavor_name .selection",
      ".po-flavor .po-break-word"
    ]);

    const selectedScent = getFirstText([
      "#variation_scent .selection",
      "#scent .selection",
      ".po-scent .po-break-word",
      "#variation_scent_name .selection"
    ]);

    const quantity = getFirstText([
      "#quantity",
      "#quantityBox",
      "select#quantity option:checked",
      "[data-feature-name='quantity'] select option:checked"
    ]) || "1";

    const category = extractBreadcrumb();
    const asin     = extractAsin();

    const keyFeatures   = extractBullets();
    const fitGuidance   = extractFitGuidance();
    const rufusInsights = extractRufusContent();
    const reviewSummary = extractReviewSummary();

    return {
      asin,
      title,
      brand,
      category,
      price,
      selectedSize,
      selectedColor,
      selectedFlavor,
      selectedScent,
      quantity,
      keyFeatures,
      fitGuidance,
      rufusInsights,
      reviewSummary
    };
  }

  function extractBreadcrumb() {
    for (const sel of ["#wayfinding-breadcrumbs_feature_div", ".a-breadcrumb", "#nav-subnav"]) {
      const el = document.querySelector(sel);
      if (el) {
        const text = el.textContent.replace(/\s+/g, " ").trim();
        if (text) return text.slice(0, 100);
      }
    }
    return "";
  }

  function extractAsin() {
    const urlMatch = window.location.pathname.match(/\/dp\/([A-Z0-9]{10})/i);
    if (urlMatch) return urlMatch[1];
    const el = document.querySelector("[data-asin]");
    return el ? (el.getAttribute("data-asin") || "") : "";
  }

  function extractBullets() {
    const bullets = [];
    for (const sel of [
      "#feature-bullets .a-list-item",
      "#featurebullets_feature_div .a-list-item",
      ".a-unordered-list.a-vertical.a-spacing-mini li span.a-list-item"
    ]) {
      const items = document.querySelectorAll(sel);
      if (!items.length) continue;
      for (const item of Array.from(items).slice(0, 8)) {
        const text = item.textContent.replace(/\s+/g, " ").trim();
        if (text && text.length > 5 && text.length < 300) bullets.push(text);
      }
      if (bullets.length) break;
    }
    return bullets.slice(0, 5);
  }

  function extractFitGuidance() {
    const FIT_PATTERNS = [
      /runs?\s+small/i,
      /runs?\s+large/i,
      /runs?\s+big/i,
      /true\s+to\s+size/i,
      /size\s+(?:up|down)/i,
      /loose\s+fit/i,
      /snug\s+fit/i,
      /slim\s+fit/i,
      /relaxed\s+fit/i,
      /oversized/i,
      /medium\s+will\s+fit/i,
      /customers?\s+say\s+this\s+runs/i,
      /reviewers?\s+recommend\s+siz/i,
      /recommend\s+(?:going\s+)?(?:a\s+)?size\s+(?:up|down)/i,
      /fits?\s+(?:true\s+to\s+size|small|large|big)/i
    ];

    const searchSelectors = [
      "#feature-bullets",
      "#productDescription",
      "#cr-lighthouse-summary-renderer",
      ".cr-lighthouse-term",
      "#sizingContent",
      "[data-feature-name='sizeChartInfoAjax']",
      "#ask-btf_feature_div",
      "#rhf",
      ".rhf-body"
    ];

    const found = new Set();

    for (const sel of searchSelectors) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const text = el.textContent;
      for (const pattern of FIT_PATTERNS) {
        const match = text.match(pattern);
        if (!match) continue;
        const idx   = text.indexOf(match[0]);
        const start = Math.max(0, idx - 50);
        const end   = Math.min(text.length, idx + match[0].length + 100);
        const snippet = text.slice(start, end).replace(/\s+/g, " ").trim();
        found.add(snippet);
        if (found.size >= 4) break;
      }
      if (found.size >= 4) break;
    }

    // Fallback: scan all text nodes
    if (found.size < 4) {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode()) && found.size < 4) {
        const t = (node.textContent || "").trim();
        if (t.length < 10 || t.length > 500) continue;
        for (const pattern of FIT_PATTERNS) {
          if (pattern.test(t)) {
            found.add(t.slice(0, 200));
            break;
          }
        }
      }
    }

    return Array.from(found).slice(0, 4);
  }

  function extractRufusContent() {
    const rufusSelectors = [
      "[data-feature-name='rhf']",
      "#rhf",
      ".rhf-body",
      ".rhf-card",
      "[class*='rufus']",
      "[class*='ai-insights']",
      "#product-summary-feature-div",
      "[data-cel-widget='product-summary']",
      "[data-component-type='s-product-image'] + [class*='ai']"
    ];
    for (const sel of rufusSelectors) {
      try {
        const el = document.querySelector(sel);
        if (el) {
          const text = el.textContent.replace(/\s+/g, " ").trim();
          if (text && text.length > 20) return text.slice(0, 400);
        }
      } catch (_e) { /* continue */ }
    }
    return "";
  }

  function extractReviewSummary() {
    const parts = [];
    for (const sel of [
      "#cr-lighthouse-summary-renderer",
      ".cr-lighthouse-term",
      "#reviewsMedley .a-section:first-child"
    ]) {
      for (const el of Array.from(document.querySelectorAll(sel)).slice(0, 3)) {
        const text = el.textContent.replace(/\s+/g, " ").trim();
        if (text && text.length > 10 && !parts.includes(text)) {
          parts.push(text.slice(0, 150));
        }
      }
      if (parts.length >= 3) break;
    }
    return parts.join(" | ");
  }

  // ── Profile loading ───────────────────────────────────────────────────────

  async function loadProfile() {
    try {
      const stored = await chrome.storage.local.get("orderPreferenceProfile");
      return stored.orderPreferenceProfile || null;
    } catch (_e) {
      return null;
    }
  }

  // ── Gemini prompt builder ─────────────────────────────────────────────────

  function buildPrompt(product, profile) {
    const compact = (arr, key) =>
      (Array.isArray(arr) ? arr : []).slice(0, 5).map(e => e && e[key] ? e[key] : "").filter(Boolean).join(", ") || "none";

    const profileSection = profile ? [
      `Typical sizes by category: ${JSON.stringify(profile.topSizesByCategory || {})}`,
      `Top brands: ${compact(profile.topBrands, "value")}`,
      `Top colors: ${compact(profile.topColors, "value")}`,
      `Repeat purchase patterns: ${JSON.stringify((profile.repeatPurchasePatterns || []).slice(0, 8))}`,
      `Return signal rates: ${JSON.stringify(profile.possibleReturnSignals || {})}`
    ].join("\n") : "No purchase history available.";

    const productLines = [
      `Title: ${product.title}`,
      `Brand: ${product.brand || "unknown"}`,
      `Category: ${product.category || "unknown"}`,
      `Price: ${product.price || "unknown"}`,
      `Selected size: ${product.selectedSize || "not selected"}`,
      `Selected color: ${product.selectedColor || "not selected"}`,
      product.selectedFlavor ? `Selected flavor: ${product.selectedFlavor}` : null,
      product.selectedScent  ? `Selected scent: ${product.selectedScent}` : null,
      `Quantity: ${product.quantity}`,
      product.keyFeatures.length
        ? `Key features:\n${product.keyFeatures.map(f => `  • ${f}`).join("\n")}`
        : null,
      product.fitGuidance.length
        ? `Fit guidance from page: ${product.fitGuidance.join(" | ")}`
        : null,
      product.rufusInsights
        ? `AI/Rufus insights on page: ${product.rufusInsights}`
        : null,
      product.reviewSummary
        ? `Review highlights: ${product.reviewSummary}`
        : null
    ].filter(Boolean).join("\n");

    return [
      "You are a purchase assistant helping a shopper avoid bad purchases before they happen.",
      "Analyze whether this Amazon product is likely to be returned or accidentally ordered,",
      "based on the product details and the user's purchase history.",
      "",
      "PRODUCT BEING VIEWED:",
      productLines,
      "",
      "USER PURCHASE HISTORY:",
      profileSection,
      "",
      "Reasoning rules:",
      "1. If fit guidance says 'runs small' or 'runs large', weigh that heavily in your return risk.",
      "2. If the selected size differs from the user's typical size for this category, flag it.",
      "3. If a very similar product appears in repeat purchase patterns recently, flag possible duplicate.",
      "4. Repeat consumable purchases are not accidental — do not flag them as such.",
      "5. Unfamiliar brand or unusual variant can modestly increase return risk.",
      "6. Keep warnings specific and practical. Maximum 3 warnings. Each warning must be under 80 characters.",
      "7. If no significant risk is detected, return low probabilities and empty warnings.",
      "",
      "Return ONLY valid JSON matching this exact schema (no markdown, no explanation):",
      JSON.stringify({
        return_probability: "low|moderate|high",
        accidental_order_probability: "low|moderate|high",
        primary_reason: "size_mismatch|duplicate_order|unfamiliar_brand|unusual_variant|price_outlier|none",
        warnings: ["up to 3 short warning strings, each under 80 chars"],
        recommended_action: "keep|review_size|compare_with_past_purchase|confirm_order|remove_duplicate|switch_variant",
        sustainability_message: "one sentence under 100 chars"
      })
    ].join("\n");
  }

  // ── Gemini call — via background service worker ───────────────────────────
  // Content scripts on Amazon pages can be blocked by the page's CSP when
  // making direct external fetch calls. Routing through the background service
  // worker avoids this — the SW has no such restrictions.

  async function callGeminiDirect(product, profile) {
    const stored = await chrome.storage.local.get("geminiApiKey");
    const apiKey = ((stored && stored.geminiApiKey) || "").trim();
    if (!apiKey) throw new Error("no-key");

    const prompt = buildPrompt(product, profile);

    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        { type: "geminiProductAnalysis", prompt, apiKey },
        (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          if (!response || !response.success) {
            reject(new Error(response ? response.error : "No response from background."));
            return;
          }
          try {
            resolve(normalizeAnalysis(JSON.parse(response.text)));
          } catch (parseErr) {
            reject(new Error(`Response parse error: ${parseErr.message}`));
          }
        }
      );
    });
  }

  // ── Gemini call — via backend ─────────────────────────────────────────────

  async function callBackend(product, profile) {
    const errors = [];
    for (const endpoint of BACKEND_ENDPOINTS) {
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          credentials: "include",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({ product, profile })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!data || !data.analysis) throw new Error("Missing analysis in response.");
        return normalizeAnalysis(data.analysis);
      } catch (e) {
        errors.push(e.message);
      }
    }
    throw new Error(`backend-unavailable: ${errors.join("; ")}`);
  }

  // ── Main analysis orchestrator ────────────────────────────────────────────

  async function analyzeProduct(product, profile) {
    try {
      return await callBackend(product, profile);
    } catch (backendErr) {
      // Backend unavailable — fall through to direct Gemini
      try {
        return await callGeminiDirect(product, profile);
      } catch (directErr) {
        if (directErr.message === "no-key" || backendErr.message.includes("no-key")) {
          throw new Error("no-key");
        }
        throw directErr;
      }
    }
  }

  function normalizeAnalysis(raw) {
    return {
      return_probability:           VALID_PROBABILITIES.has(raw.return_probability)           ? raw.return_probability           : "low",
      accidental_order_probability: VALID_PROBABILITIES.has(raw.accidental_order_probability) ? raw.accidental_order_probability : "low",
      primary_reason:               VALID_REASONS.has(raw.primary_reason)                     ? raw.primary_reason               : "none",
      warnings:                     Array.isArray(raw.warnings) ? raw.warnings.filter(w => typeof w === "string" && w.trim()).slice(0, 3) : [],
      recommended_action:           VALID_ACTIONS.has(raw.recommended_action)                  ? raw.recommended_action           : "keep",
      sustainability_message:       typeof raw.sustainability_message === "string"             ? raw.sustainability_message.trim() : ""
    };
  }

  // ── Styles ────────────────────────────────────────────────────────────────

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      #${WIDGET_ID} {
        all: initial;
        display: block;
        font-family: -apple-system, Arial, sans-serif;
        margin: 10px 0;
        border-radius: 8px;
        border: 1px solid #c8e6c9;
        background: #f6fbf4;
        overflow: hidden;
        max-width: 280px;
        width: 100%;
        box-sizing: border-box;
      }
      #${WIDGET_ID} * { box-sizing: border-box; }

      #${WIDGET_ID} .ecw-header {
        display: flex;
        align-items: center;
        gap: 5px;
        padding: 7px 11px;
        background: #2d6a4f;
        color: #fff;
        font-size: 12px;
        font-weight: 700;
      }
      #${WIDGET_ID} .ecw-header-title { flex: 1; }
      #${WIDGET_ID} .ecw-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #74c69d;
      }
      #${WIDGET_ID} .ecw-dot--loading {
        background: #ffd166;
        animation: ecw-pulse 1s ease-in-out infinite;
      }
      #${WIDGET_ID} .ecw-dot--ok     { background: #74c69d; }
      #${WIDGET_ID} .ecw-dot--warn   { background: #f4a261; }
      #${WIDGET_ID} .ecw-dot--high   { background: #e63946; }
      @keyframes ecw-pulse {
        0%, 100% { opacity: 1; }
        50%       { opacity: 0.35; }
      }

      #${WIDGET_ID} .ecw-body {
        padding: 10px 11px;
        font-size: 12px;
        color: #1b1b1b;
        line-height: 1.5;
      }

      #${WIDGET_ID} .ecw-loading {
        color: #666;
        font-style: italic;
        margin: 0;
        font-size: 12px;
      }

      #${WIDGET_ID} .ecw-risk-row {
        display: flex;
        align-items: center;
        gap: 5px;
        flex-wrap: wrap;
        margin-bottom: 8px;
      }
      #${WIDGET_ID} .ecw-risk-label {
        font-size: 11px;
        color: #555;
        white-space: nowrap;
      }
      #${WIDGET_ID} .ecw-badge {
        border-radius: 4px;
        padding: 2px 6px;
        font-size: 10px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        white-space: nowrap;
      }
      #${WIDGET_ID} .ecw-badge--low      { background: #d8f3dc; color: #1b4332; }
      #${WIDGET_ID} .ecw-badge--moderate { background: #fff3e0; color: #9a4f00; }
      #${WIDGET_ID} .ecw-badge--high     { background: #fce8e8; color: #b71c1c; }

      #${WIDGET_ID} .ecw-warnings {
        margin: 0 0 8px;
        padding: 0;
        list-style: none;
      }
      #${WIDGET_ID} .ecw-warning-item {
        display: flex;
        gap: 5px;
        margin-bottom: 4px;
        font-size: 12px;
        color: #333;
        line-height: 1.4;
      }
      #${WIDGET_ID} .ecw-warning-icon { flex-shrink: 0; }

      #${WIDGET_ID} .ecw-action {
        margin: 4px 0 0;
        padding: 5px 8px;
        background: #e8f5e9;
        border-radius: 4px;
        font-size: 11px;
        color: #2d6a4f;
        font-weight: 600;
      }
      #${WIDGET_ID} .ecw-sustainability {
        margin: 6px 0 0;
        font-size: 11px;
        color: #777;
        font-style: italic;
      }
      #${WIDGET_ID} .ecw-error {
        color: #888;
        font-size: 11px;
        font-style: italic;
        margin: 0;
        line-height: 1.4;
      }
    `;
    document.head.appendChild(style);
  }

  // ── Widget DOM ────────────────────────────────────────────────────────────

  function findInsertionPoint() {
    const strategies = [
      () => {
        const btn = document.querySelector("#add-to-cart-button, #buy-now-button");
        if (!btn) return null;
        let el = btn.parentElement;
        for (let i = 0; i < 5 && el; i++) {
          if (el.matches(".a-section, .a-row, #desktop_buybox_feature_div > .a-section")) return el;
          el = el.parentElement;
        }
        return btn.parentElement;
      },
      () => document.querySelector("#desktop_buybox_feature_div"),
      () => document.querySelector("#buybox"),
      () => document.querySelector("#rightCol"),
      () => document.querySelector("#apex_offerDisplay_desktop"),
      () => document.querySelector("#addToCart")
    ];

    for (const fn of strategies) {
      try {
        const el = fn();
        if (el) return el;
      } catch (_e) { /* continue */ }
    }
    return null;
  }

  function getOrCreateWidget() {
    let widget = document.getElementById(WIDGET_ID);
    if (widget) return widget;

    widget = document.createElement("div");
    widget.id = WIDGET_ID;

    const anchor = findInsertionPoint();
    if (anchor) {
      anchor.insertAdjacentElement("afterend", widget);
    } else {
      document.body.appendChild(widget);
    }
    return widget;
  }

  // ── Render states ─────────────────────────────────────────────────────────

  function renderLoading(widget) {
    widget.innerHTML = `
      <div class="ecw-header">
        <span>🌿</span>
        <span class="ecw-header-title">EcoCart</span>
        <span class="ecw-dot ecw-dot--loading"></span>
      </div>
      <div class="ecw-body">
        <p class="ecw-loading">Analyzing purchase with Gemini…</p>
      </div>`;
  }

  function renderResult(widget, analysis) {
    const dotClass = analysis.return_probability === "high"     ? "ecw-dot--high"
                   : analysis.return_probability === "moderate" ? "ecw-dot--warn"
                   : "ecw-dot--ok";

    const reasonIcons = {
      size_mismatch:    "📏",
      duplicate_order:  "🔁",
      unfamiliar_brand: "❓",
      unusual_variant:  "↕",
      price_outlier:    "💰",
      none:             "ℹ"
    };
    const icon = reasonIcons[analysis.primary_reason] || "ℹ";

    const actionLabels = {
      keep:                       null,
      review_size:                "Review size before adding.",
      compare_with_past_purchase: "Compare with a past purchase.",
      confirm_order:              "Confirm this is intentional.",
      remove_duplicate:           "You may already have this.",
      switch_variant:             "Consider a different variant."
    };

    const showAccidental = analysis.accidental_order_probability !== "low";

    const warningsHtml = analysis.warnings.length
      ? `<ul class="ecw-warnings">${analysis.warnings.map(w =>
          `<li class="ecw-warning-item"><span class="ecw-warning-icon">${icon}</span><span>${escapeHtml(w)}</span></li>`
        ).join("")}</ul>`
      : "";

    const actionText = actionLabels[analysis.recommended_action];
    const actionHtml = actionText
      ? `<p class="ecw-action">${escapeHtml(actionText)}</p>`
      : "";

    const sustainHtml = analysis.sustainability_message
      ? `<p class="ecw-sustainability">🌱 ${escapeHtml(analysis.sustainability_message)}</p>`
      : "";

    widget.innerHTML = `
      <div class="ecw-header">
        <span>🌿</span>
        <span class="ecw-header-title">EcoCart</span>
        <span class="ecw-dot ${dotClass}"></span>
      </div>
      <div class="ecw-body">
        <div class="ecw-risk-row">
          <span class="ecw-risk-label">Return Risk</span>
          <span class="ecw-badge ecw-badge--${analysis.return_probability}">${analysis.return_probability}</span>
          ${showAccidental ? `
            <span class="ecw-risk-label" style="margin-left:4px">Accidental?</span>
            <span class="ecw-badge ecw-badge--${analysis.accidental_order_probability}">${analysis.accidental_order_probability}</span>
          ` : ""}
        </div>
        ${warningsHtml}
        ${actionHtml}
        ${sustainHtml}
      </div>`;
  }

  function renderError(widget, type) {
    const message = type === "no-key"
      ? "Set your Gemini API key via the extension popup to enable analysis."
      : "Analysis unavailable — backend and direct API both unreachable.";

    widget.innerHTML = `
      <div class="ecw-header">
        <span>🌿</span>
        <span class="ecw-header-title">EcoCart</span>
        <span class="ecw-dot" style="background:#bbb"></span>
      </div>
      <div class="ecw-body">
        <p class="ecw-error">${message}</p>
      </div>`;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ── Analysis loop ─────────────────────────────────────────────────────────

  let debounceTimer = null;

  async function runAnalysis() {
    injectStyles();
    const widget = getOrCreateWidget();
    renderLoading(widget);

    try {
      const product  = extractProductData();
      const profile  = await loadProfile();
      const analysis = await analyzeProduct(product, profile);
      renderResult(widget, analysis);
    } catch (err) {
      renderError(widget, err.message === "no-key" ? "no-key" : "unavailable");
    }
  }

  function scheduleAnalysis() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(runAnalysis, DEBOUNCE_MS);
  }

  // ── Live update observers ─────────────────────────────────────────────────

  function setupLiveUpdates() {
    const mutationTargetSelectors = [
      "#variation_size_name",
      "#variation_color_name",
      "#variation_flavor_name",
      "#variation_scent",
      "#quantity",
      "#twister-plus-inline-twister",
      "#twister",
      "#rightCol",
      "#desktop_buybox_feature_div"
    ];

    const observer = new MutationObserver(() => {
      scheduleAnalysis();
    });

    const observed = new Set();
    for (const sel of mutationTargetSelectors) {
      const el = document.querySelector(sel);
      if (el && !observed.has(el)) {
        observed.add(el);
        observer.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "data-value"] });
      }
    }

    // Input / select changes (quantity box)
    document.addEventListener("change", (e) => {
      const t = e.target;
      if (t && (t.id === "quantity" || t.name === "quantity" || t.closest("#quantity, #twister"))) {
        scheduleAnalysis();
      }
    });

    // Click-based swatch / variant selection
    document.addEventListener("click", (e) => {
      const t = e.target;
      if (t && t.closest("#twister, #variation_size_name, #variation_color_name, #apex_offerDisplay_desktop, .swatchSelect, .twisterSwatchButton")) {
        scheduleAnalysis();
      }
    });

    return observer;
  }

  // ── Bootstrap ─────────────────────────────────────────────────────────────

  async function init() {
    if (!isProductPage()) return;
    if (document.getElementById(WIDGET_ID)) return;

    // Wait up to 5s for buy box to be present
    await new Promise((resolve) => {
      if (document.querySelector("#add-to-cart-button, #buy-now-button, #desktop_buybox_feature_div, #buybox")) {
        resolve();
        return;
      }
      const poll = setInterval(() => {
        if (document.querySelector("#add-to-cart-button, #buy-now-button, #desktop_buybox_feature_div, #buybox")) {
          clearInterval(poll);
          clearTimeout(timeout);
          resolve();
        }
      }, 300);
      const timeout = setTimeout(() => { clearInterval(poll); resolve(); }, 5000);
    });

    setupLiveUpdates();
    await runAnalysis();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

})();
