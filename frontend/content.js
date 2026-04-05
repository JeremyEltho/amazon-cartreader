(function registerParser() {
  const DEFAULT_PREFERRED_SHOE_SIZE = "9";
  const ALERT_STYLE_ID = "__amazon-cart-reader-style";
  const ALERT_ROOT_ID = "__amazon-cart-reader-alert";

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
    bootstrapAutoWarning();
  }

  function isAmazonCartPage(locationLike) {
    const hostname = locationLike.hostname || "";
    const pathname = locationLike.pathname || "";
    const isAmazon = hostname === "www.amazon.com" || hostname === "amazon.com";
    return isAmazon && (pathname.startsWith("/gp/cart") || pathname.startsWith("/cart"));
  }

  function collectItemContainers() {
    const selectorGroups = [
      'div.sc-list-item[data-asin]',
      'div[data-name="Active Items"] div.sc-list-item',
      '#sc-active-cart .sc-list-item'
    ];
    const uniqueContainers = new Map();

    for (const selector of selectorGroups) {
      const matches = document.querySelectorAll(selector);
      for (const node of matches) {
        const container = node.closest("div.sc-list-item") || node;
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
    const sizeText = extractSizeText(variationText);
    const titleText = productLink
      ? getText(productLink)
      : getText(titleNode);
    const isShoe = detectShoeItem(container, titleText, variationText);

    const priceText = getText(priceNode);
    const quantityText = normalizeQuantityText(quantityNode);
    const rawProductUrl = productLink ? productLink.getAttribute("href") : "";
    const productUrl = normalizeUrl(rawProductUrl);

    if (!titleText && !priceText && !quantityText) {
      return null;
    }

    return {
      title: titleText || "Untitled cart item",
      priceText: priceText || "",
      quantityText: quantityText || "",
      productUrl: productUrl || "",
      variationText: variationText || "",
      sizeText: sizeText || "",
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

  function extractSizeText(variationText) {
    if (!variationText) {
      return "";
    }

    const sizeMatch = variationText.match(/\b(?:shoe\s*)?size\s*:\s*([^|]+)/i);
    if (!sizeMatch || !sizeMatch[1]) {
      return "";
    }

    return sizeMatch[1].replace(/\s+/g, " ").trim();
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

    ensureAlertStyles();
    await ensurePreferredSizeExists();
    scheduleAutoWarningRefresh();
    setupMutationObserver();
    setupStorageListener();
  }

  function setupMutationObserver() {
    if (window.__amazonCartReaderMutationObserver || !document.body) {
      return;
    }

    const observer = new MutationObserver(() => {
      scheduleAutoWarningRefresh();
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });

    window.__amazonCartReaderMutationObserver = observer;
  }

  function setupStorageListener() {
    if (window.__amazonCartReaderStorageListener) {
      return;
    }

    const listener = (changes, areaName) => {
      if (areaName === "local" && changes.preferredShoeSize) {
        scheduleAutoWarningRefresh();
      }
    };

    chrome.storage.onChanged.addListener(listener);
    window.__amazonCartReaderStorageListener = listener;
  }

  function scheduleAutoWarningRefresh() {
    clearTimeout(window.__amazonCartReaderRefreshTimer);
    window.__amazonCartReaderRefreshTimer = window.setTimeout(() => {
      runAutoWarningCheck().catch(() => {
        removeAlert();
      });
    }, 250);
  }

  async function runAutoWarningCheck() {
    const parseResult = window.__amazonCartReaderParse();

    if (!parseResult.success || !parseResult.data) {
      removeAlert();
      return;
    }

    const preferredSize = await getPreferredShoeSize();
    const shoeWarningItems = parseResult.data.items
      .map((item) => evaluateItem(item, preferredSize))
      .filter((item) => item.warningText);

    let riskItems = [];

    if (window.ReturnRiskEngine) {
      try {
        const stored = await chrome.storage.local.get("orderPreferenceProfile");
        const profile = stored.orderPreferenceProfile || {};
        riskItems = parseResult.data.items
          .map((item) => {
            const scored = window.ReturnRiskEngine.scoreCartItem(item, profile);
            return { item, scored };
          })
          .filter(({ scored }) => scored.returnRiskScore >= 0.45 || scored.accidentalOrderScore >= 0.6)
          .map(({ item, scored }) => ({
            title: item.title || "Unknown item",
            riskLevel: scored.returnRiskScore >= 0.7 ? "high" : "medium",
            isAccidental: scored.accidentalOrderScore >= 0.6,
            explanation: scored.signals[0] ? scored.signals[0].explanation : "Review this item before purchasing."
          }));
      } catch (_e) {
        // risk scoring unavailable — continue with shoe warnings only
      }
    }

    const signature = createWarningSignature(preferredSize, shoeWarningItems, riskItems);
    const alertState = getAlertState();

    if (!shoeWarningItems.length && !riskItems.length) {
      alertState.dismissedSignature = "";
      alertState.currentSignature = "";
      removeAlert();
      return;
    }

    alertState.currentSignature = signature;

    if (alertState.dismissedSignature === signature) {
      removeAlert();
      return;
    }

    let ecoScore = null;

    if (window.EcoEngine) {
      try {
        const stored = await chrome.storage.local.get("ecoStats");
        ecoScore = window.EcoEngine.scoreCart(parseResult.data.items, stored.ecoStats || null);
      } catch (_e) {
        // eco score unavailable — continue without it
      }
    }

    renderAlert(preferredSize, shoeWarningItems, riskItems, signature, ecoScore);
  }

  async function ensurePreferredSizeExists() {
    const preferredSize = await getPreferredShoeSize();
    return preferredSize || DEFAULT_PREFERRED_SHOE_SIZE;
  }

  async function getPreferredShoeSize() {
    const stored = await chrome.storage.local.get("preferredShoeSize");
    const normalizedSize = normalizePreferredSize(stored.preferredShoeSize);

    if (normalizedSize) {
      return normalizedSize;
    }

    await chrome.storage.local.set({ preferredShoeSize: DEFAULT_PREFERRED_SHOE_SIZE });
    return DEFAULT_PREFERRED_SHOE_SIZE;
  }

  function evaluateItem(item, preferredSize) {
    const normalizedPreferredSize = normalizePreferredSize(preferredSize);
    const normalizedItemSize = normalizePreferredSize(item.sizeText);
    const isMismatch = Boolean(
      item.isShoe
        && normalizedPreferredSize
        && normalizedItemSize
        && normalizedPreferredSize !== normalizedItemSize
    );

    return {
      ...item,
      warningText: isMismatch
        ? `Warning: this shoe is size ${item.sizeText}, not your saved size ${normalizedPreferredSize}.`
        : ""
    };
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

  function createWarningSignature(preferredSize, warningItems, riskItems) {
    return JSON.stringify({
      preferredSize: normalizePreferredSize(preferredSize),
      warnings: warningItems.map((item) => `${item.title}|${item.sizeText}|${item.productUrl}`),
      risks: (riskItems || []).map((r) => `${r.title}|${r.riskLevel}`)
    });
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

  function renderAlert(preferredSize, warningItems, riskItems, signature, ecoScore) {
    ensureAlertStyles();

    let root = document.getElementById(ALERT_ROOT_ID);

    if (!root) {
      root = document.createElement("div");
      root.id = ALERT_ROOT_ID;
      document.body.appendChild(root);
    }

    root.innerHTML = "";

    const hasShoeWarnings = warningItems.length > 0;
    const hasRiskItems = riskItems && riskItems.length > 0;
    const hasHighRisk = hasRiskItems && riskItems.some((r) => r.riskLevel === "high");
    const alertTitle = hasRiskItems ? "Cart review" : "Shoe size warning";

    const backdrop = document.createElement("div");
    backdrop.className = "amazon-cart-reader-backdrop";

    const panel = document.createElement("section");
    panel.className = "amazon-cart-reader-panel";
    panel.setAttribute("role", "alertdialog");
    panel.setAttribute("aria-live", "assertive");
    panel.setAttribute("aria-label", alertTitle);

    const heading = document.createElement("h2");
    heading.className = "amazon-cart-reader-title";
    heading.textContent = alertTitle;
    panel.appendChild(heading);

    // Summary line
    const summaryParts = [];
    if (hasShoeWarnings) {
      summaryParts.push(`${warningItems.length} shoe item${warningItems.length === 1 ? "" : "s"} don't match your saved size ${normalizePreferredSize(preferredSize)}`);
    }
    if (hasRiskItems) {
      const highCount = riskItems.filter((r) => r.riskLevel === "high").length;
      const medCount = riskItems.filter((r) => r.riskLevel === "medium").length;
      const parts = [];
      if (highCount) parts.push(`${highCount} high-risk`);
      if (medCount) parts.push(`${medCount} medium-risk`);
      summaryParts.push(`${parts.join(" and ")} item${riskItems.length === 1 ? "" : "s"} flagged`);
    }

    const summary = document.createElement("p");
    summary.className = "amazon-cart-reader-summary";
    summary.textContent = summaryParts.join(" · ");
    panel.appendChild(summary);

    // Shoe size warnings
    if (hasShoeWarnings) {
      const list = document.createElement("ul");
      list.className = "amazon-cart-reader-list";

      for (const item of warningItems) {
        const listItem = document.createElement("li");
        listItem.className = "amazon-cart-reader-list-item";
        listItem.textContent = item.warningText;
        list.appendChild(listItem);
      }

      panel.appendChild(list);
    }

    // Return risk / accidental order items
    if (hasRiskItems) {
      const riskSection = document.createElement("div");
      riskSection.className = "amazon-cart-reader-risk";

      const riskHeader = document.createElement("p");
      riskHeader.className = "amazon-cart-reader-risk-header";
      riskHeader.textContent = hasHighRisk ? "⚠ Purchase risk detected" : "ℹ Review before buying";
      riskSection.appendChild(riskHeader);

      const riskList = document.createElement("ul");
      riskList.className = "amazon-cart-reader-risk-list";

      for (const r of riskItems) {
        const li = document.createElement("li");
        li.className = "amazon-cart-reader-risk-item";

        const badge = document.createElement("span");
        badge.className = `amazon-cart-reader-risk-badge amazon-cart-reader-risk-badge--${r.riskLevel}`;
        badge.textContent = r.isAccidental ? "accidental?" : r.riskLevel;
        li.appendChild(badge);

        const text = document.createElement("span");
        text.className = "amazon-cart-reader-risk-text";
        text.textContent = `${r.title} — ${r.explanation}`;
        li.appendChild(text);

        riskList.appendChild(li);
      }

      riskSection.appendChild(riskList);
      panel.appendChild(riskSection);
    }

    if (ecoScore) {
      const ecoSection = document.createElement("div");
      ecoSection.className = "amazon-cart-reader-eco";

      const ecoHeader = document.createElement("p");
      ecoHeader.className = "amazon-cart-reader-eco-header";
      ecoHeader.textContent = `🌿 Eco Cart Score: ${ecoScore.grade}`;
      ecoSection.appendChild(ecoHeader);

      if (ecoScore.warnings.length > 0) {
        const ecoList = document.createElement("ul");
        ecoList.className = "amazon-cart-reader-eco-list";

        for (const warning of ecoScore.warnings.slice(0, 2)) {
          const li = document.createElement("li");
          li.textContent = warning;
          ecoList.appendChild(li);
        }

        ecoSection.appendChild(ecoList);
      }

      if (ecoScore.tip) {
        const tip = document.createElement("p");
        tip.className = "amazon-cart-reader-eco-tip";
        tip.textContent = ecoScore.tip;
        ecoSection.appendChild(tip);
      }

      panel.appendChild(ecoSection);
    }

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
        inset: 0;
        z-index: 2147483647;
        display: flex;
        align-items: center;
        justify-content: center;
        background: rgba(15, 23, 42, 0.28);
        padding: 24px;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-panel {
        width: min(520px, 100%);
        border-radius: 18px;
        border: 1px solid rgba(138, 90, 0, 0.28);
        background: #fffaf0;
        box-shadow: 0 24px 60px rgba(15, 23, 42, 0.32);
        padding: 20px;
        color: #2d1b00;
        font-family: Arial, sans-serif;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-title {
        margin: 0;
        font-size: 24px;
        line-height: 1.2;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-summary {
        margin: 10px 0 0;
        font-size: 14px;
        line-height: 1.5;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-list {
        margin: 16px 0 0;
        padding-left: 20px;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-list-item {
        margin-top: 8px;
        font-size: 14px;
        line-height: 1.5;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-actions {
        display: flex;
        gap: 10px;
        justify-content: flex-end;
        margin-top: 18px;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-button {
        border-radius: 999px;
        border: 0;
        padding: 10px 14px;
        background: #8a5a00;
        color: #ffffff;
        font: 700 13px/1 Arial, sans-serif;
        cursor: pointer;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-button--secondary {
        background: #efe2bf;
        color: #5c3b00;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-risk {
        margin-top: 16px;
        padding: 10px 12px;
        background: linear-gradient(135deg, #fff8e1 0%, #fff3e0 100%);
        border: 1px solid #ffcc80;
        border-radius: 8px;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-risk-header {
        margin: 0;
        font-size: 13px;
        font-weight: 700;
        color: #7b3f00;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-risk-list {
        margin: 8px 0 0;
        padding: 0;
        list-style: none;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-risk-item {
        display: flex;
        align-items: flex-start;
        gap: 6px;
        margin-top: 6px;
        font-size: 12px;
        color: #374151;
        line-height: 1.4;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-risk-badge {
        flex-shrink: 0;
        border-radius: 4px;
        padding: 1px 5px;
        font-size: 10px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.03em;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-risk-badge--high {
        background: #fce8e8;
        color: #b71c1c;
        border: 1px solid #ef9a9a;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-risk-badge--medium {
        background: #fff3e0;
        color: #bf6000;
        border: 1px solid #ffcc80;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-risk-text {
        flex: 1;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-eco {
        margin-top: 16px;
        padding: 10px 12px;
        background: linear-gradient(135deg, #e8f5e9 0%, #f1f8e9 100%);
        border: 1px solid #a5d6a7;
        border-radius: 8px;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-eco-header {
        margin: 0;
        font-size: 13px;
        font-weight: 700;
        color: #1b4332;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-eco-list {
        margin: 6px 0 0;
        padding-left: 18px;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-eco-list li {
        font-size: 12px;
        color: #374151;
        margin-top: 4px;
      }

      #${ALERT_ROOT_ID} .amazon-cart-reader-eco-tip {
        margin: 6px 0 0;
        font-size: 12px;
        color: #2d6a4f;
        font-style: italic;
      }
    `;

    document.documentElement.appendChild(style);
  }
})();
