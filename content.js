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

  if (typeof window.__amazonCartReaderParseOrderHistory !== "function") {
    window.__amazonCartReaderParseOrderHistory = function amazonCartReaderParseOrderHistory() {
      try {
        if (!isAmazonOrderHistoryPage(window.location)) {
          return {
            success: false,
            error: "Open your Amazon order history page to import real order data."
          };
        }

        const records = extractOrderHistoryItems();

        return {
          success: true,
          data: {
            items: records,
            sourceUrl: window.location.href,
            capturedAt: new Date().toISOString()
          }
        };
      } catch (error) {
        return {
          success: false,
          error: error && error.message ? error.message : "Unknown order history parsing error."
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

  function isAmazonOrderHistoryPage(locationLike) {
    const hostname = locationLike.hostname || "";
    const pathname = locationLike.pathname || "";
    const isAmazon = hostname === "www.amazon.com" || hostname === "amazon.com";

    if (!isAmazon) {
      return false;
    }

    const orderHistoryPaths = [
      "/gp/your-account/order-history",
      "/gp/css/order-history",
      "/your-orders/orders",
      "/your-account/order-history"
    ];

    return orderHistoryPaths.some((pathPrefix) => pathname.startsWith(pathPrefix));
  }

  function extractOrderHistoryItems() {
    const orderContainers = collectOrderContainers();
    const records = [];
    let generatedOrderIndex = 1;

    for (const container of orderContainers) {
      const orderText = getText(container);
      const orderIdFromText = extractOrderId(orderText);
      const orderDate = extractOrderDate(orderText);
      const productLinks = collectProductLinks(container);
      const seenProductKeys = new Set();

      for (const link of productLinks) {
        const row = link.closest("li, .a-fixed-left-grid, .a-section, .a-row") || container;
        const title = getText(link) || getText(link.querySelector("img"));

        if (!title) {
          continue;
        }

        const productUrl = normalizeUrl(link.getAttribute("href"));
        const asin = extractAsin(productUrl);
        const dedupeKey = `${orderIdFromText || ""}|${asin || ""}|${title.toLowerCase()}`;

        if (seenProductKeys.has(dedupeKey)) {
          continue;
        }

        seenProductKeys.add(dedupeKey);

        const contextText = getText(row);
        const quantity = extractQuantity(contextText);
        const unitPrice = extractPrice(contextText);
        const variantText = extractVariantText(contextText, title);
        const normalizedOrderId = orderIdFromText || `ORDER-SCRAPED-${generatedOrderIndex}`;

        generatedOrderIndex += 1;

        records.push({
          orderId: normalizedOrderId,
          orderDate: orderDate || new Date().toISOString(),
          productTitle: title,
          asin,
          category: "",
          brand: "",
          variantText,
          quantity,
          unitPrice,
          currency: "USD",
          returned: false,
          returnReason: null
        });
      }
    }

    return records;
  }

  function collectOrderContainers() {
    const selectors = [
      "div.order",
      "div.js-order-card",
      "div.order-card",
      "div.yohtmlc-order-level",
      "[id^='orderDetails']"
    ];
    const unique = new Map();

    for (const selector of selectors) {
      const nodes = document.querySelectorAll(selector);

      for (const node of nodes) {
        const key = node.id || node.getAttribute("data-order-id") || String(unique.size);

        if (!unique.has(key)) {
          unique.set(key, node);
        }
      }
    }

    if (!unique.size) {
      return [document.body];
    }

    return Array.from(unique.values());
  }

  function collectProductLinks(container) {
    const selectors = [
      "a.a-link-normal[href*='/dp/']",
      "a.a-link-normal[href*='/gp/product/']",
      "a[href*='/dp/']",
      "a[href*='/gp/product/']"
    ];
    const links = [];
    const seen = new Set();

    for (const selector of selectors) {
      const nodes = container.querySelectorAll(selector);

      for (const node of nodes) {
        const href = node.getAttribute("href") || "";
        const title = getText(node);
        const key = `${href}|${title}`;

        if (!seen.has(key)) {
          seen.add(key);
          links.push(node);
        }
      }
    }

    return links;
  }

  function extractOrderId(text) {
    const match = text.match(/order\s*#?\s*([0-9-]{6,})/i);
    return match && match[1] ? match[1].trim() : "";
  }

  function extractOrderDate(text) {
    const match = text.match(/ordered\s+on\s+([a-z]+\s+\d{1,2},\s+\d{4})/i);

    if (!match || !match[1]) {
      return "";
    }

    const parsed = new Date(match[1]);
    return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
  }

  function extractQuantity(text) {
    const match = text.match(/(?:qty|quantity)\s*[:x]?\s*(\d+)/i);

    if (!match || !match[1]) {
      return 1;
    }

    const parsed = Number.parseInt(match[1], 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  }

  function extractPrice(text) {
    const match = text.match(/\$\s*(\d+(?:,\d{3})*(?:\.\d{2})?)/);

    if (!match || !match[1]) {
      return null;
    }

    const parsed = Number.parseFloat(match[1].replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : null;
  }

  function extractVariantText(text, title) {
    if (!text) {
      return "";
    }

    const compact = text.replace(/\s+/g, " ").trim();
    const withoutTitle = title ? compact.replace(title, "").trim() : compact;
    return withoutTitle.length <= 160 ? withoutTitle : withoutTitle.slice(0, 160);
  }

  function extractAsin(url) {
    if (!url) {
      return "";
    }

    const dpMatch = url.match(/\/dp\/([A-Z0-9]{10})/i);
    if (dpMatch && dpMatch[1]) {
      return dpMatch[1].toUpperCase();
    }

    const gpMatch = url.match(/\/gp\/product\/([A-Z0-9]{10})/i);
    if (gpMatch && gpMatch[1]) {
      return gpMatch[1].toUpperCase();
    }

    return "";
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
    const isShoe = detectShoeItem(titleText, variationText);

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

  function detectShoeItem(titleText, variationText) {
    const combinedText = `${titleText || ""} ${variationText || ""}`.toLowerCase();
    const shoeKeywords = [
      "shoe",
      "shoes",
      "sneaker",
      "sneakers",
      "boot",
      "boots",
      "sandal",
      "sandals",
      "slipper",
      "slippers",
      "loafer",
      "loafers",
      "clog",
      "clogs",
      "moccasin",
      "moccasins",
      "heel",
      "heels",
      "cleat",
      "cleats",
      "flip flop",
      "flip flops",
      "slide",
      "slides"
    ];

    return shoeKeywords.some((keyword) => combinedText.includes(keyword));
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
    const warningItems = parseResult.data.items
      .map((item) => evaluateItem(item, preferredSize))
      .filter((item) => item.warningText);
    const signature = createWarningSignature(preferredSize, warningItems);
    const alertState = getAlertState();

    if (!warningItems.length) {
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

    renderAlert(preferredSize, warningItems, signature);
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

  function createWarningSignature(preferredSize, warningItems) {
    return JSON.stringify({
      preferredSize: normalizePreferredSize(preferredSize),
      warnings: warningItems.map((item) => `${item.title}|${item.sizeText}|${item.productUrl}`)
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

  function renderAlert(preferredSize, warningItems, signature) {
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
    panel.setAttribute("role", "alertdialog");
    panel.setAttribute("aria-live", "assertive");
    panel.setAttribute("aria-label", "Shoe size warning");

    const heading = document.createElement("h2");
    heading.className = "amazon-cart-reader-title";
    heading.textContent = "Shoe size warning";
    panel.appendChild(heading);

    const summary = document.createElement("p");
    summary.className = "amazon-cart-reader-summary";
    summary.textContent = `${warningItems.length} shoe item${warningItems.length === 1 ? "" : "s"} in your cart do not match your saved size ${normalizePreferredSize(preferredSize)}.`;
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
    `;

    document.documentElement.appendChild(style);
  }
})();
