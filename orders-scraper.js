(function registerOrdersScraper() {
  if (
    typeof window.__amazonOrdersScrapeCurrentPage === "function"
    && typeof window.__amazonOrdersGetNextPageUrl === "function"
  ) {
    return;
  }

  const ORDER_ID_PATTERN = /\b(\d{3}-\d{7}-\d{7})\b/;
  const ASIN_PATTERN = /\/dp\/([A-Z0-9]{10})/;

  window.__amazonOrdersScrapeCurrentPage = function amazonOrdersScrapeCurrentPage() {
    try {
      const containers = collectOrderContainers();

      if (!containers.length) {
        return {
          success: false,
          error: "No order cards found. Make sure you are on an Amazon order history page.",
          records: []
        };
      }

      const records = [];
      const seen = new Set();

      for (const container of containers) {
        const orderId = extractOrderId(container);
        const orderDate = extractOrderDate(container);

        if (!orderId) {
          continue;
        }

        const productLinks = Array.from(container.querySelectorAll('a[href*="/dp/"]'));

        if (!productLinks.length) {
          continue;
        }

        const itemGroups = groupIntoItems(productLinks, container);

        for (const { link, itemEl } of itemGroups) {
          const productTitle = extractProductTitle(link, itemEl);

          if (!productTitle) {
            continue;
          }

          const asin = extractAsin(link);
          const dedupeKey = `${orderId}::${asin || productTitle}`;

          if (seen.has(dedupeKey)) {
            continue;
          }

          seen.add(dedupeKey);

          records.push({
            orderId,
            orderDate,
            productTitle,
            asin: asin || null,
            variantText: extractVariantText(itemEl) || null,
            quantity: extractQuantity(itemEl),
            unitPrice: extractUnitPrice(itemEl),
            currency: "USD",
            returned: detectReturned(itemEl),
            returnReason: null
          });
        }
      }

      return {
        success: true,
        records,
        pageUrl: window.location.href
      };
    } catch (error) {
      return {
        success: false,
        error: error && error.message ? error.message : "Unknown scrape error.",
        records: []
      };
    }
  };

  window.__amazonOrdersGetNextPageUrl = function amazonOrdersGetNextPageUrl() {
    try {
      return extractNextPageUrl();
    } catch (_error) {
      return null;
    }
  };

  function collectOrderContainers() {
    const byAttr = Array.from(document.querySelectorAll("[data-order-id]"));

    if (byAttr.length) {
      return byAttr;
    }

    const byClass = Array.from(document.querySelectorAll(".order"));

    if (byClass.length) {
      return byClass;
    }

    return Array.from(document.querySelectorAll(".js-order-card, [class*='order-card']"));
  }

  function extractOrderId(container) {
    const fromAttr = container.getAttribute("data-order-id");

    if (fromAttr && ORDER_ID_PATTERN.test(fromAttr)) {
      return fromAttr.trim();
    }

    const detailLinks = Array.from(container.querySelectorAll(
      'a[href*="order-details"], a[href*="orderId="]'
    ));

    for (const link of detailLinks) {
      const href = link.getAttribute("href") || "";
      const paramMatch = href.match(/[?&]orderId=([^&]+)/);

      if (paramMatch) {
        return decodeURIComponent(paramMatch[1]);
      }

      const pathMatch = href.match(ORDER_ID_PATTERN);

      if (pathMatch) {
        return pathMatch[1];
      }

      const textMatch = getText(link).match(ORDER_ID_PATTERN);

      if (textMatch) {
        return textMatch[1];
      }
    }

    const header = container.querySelector(".order-header, [class*='order-header']") || container;
    const textMatch = getText(header).match(ORDER_ID_PATTERN);
    return textMatch ? textMatch[1] : null;
  }

  function extractOrderDate(container) {
    const dateEl = container.querySelector(
      ".order-date-invoice-item, [class*='order-date']"
    );

    if (dateEl) {
      const parsed = tryParseDate(getText(dateEl));

      if (parsed) {
        return parsed;
      }
    }

    const headerText = getText(
      container.querySelector(".order-header, [class*='order-header']") || container
    );
    const datePatterns = [
      /(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+\d{4}/i,
      /\d{1,2}\/\d{1,2}\/\d{2,4}/,
      /\d{4}-\d{2}-\d{2}/
    ];

    for (const pattern of datePatterns) {
      const match = headerText.match(pattern);

      if (match) {
        const parsed = tryParseDate(match[0]);

        if (parsed) {
          return parsed;
        }
      }
    }

    return new Date().toISOString();
  }

  function tryParseDate(text) {
    if (!text) {
      return null;
    }

    const cleaned = text.replace(/[^a-z0-9,\s/\-.]/gi, "").trim();
    const date = new Date(cleaned);
    return !Number.isNaN(date.getTime()) ? date.toISOString() : null;
  }

  function groupIntoItems(productLinks, orderContainer) {
    const results = [];
    const usedLinks = new Set();

    for (const link of productLinks) {
      if (usedLinks.has(link)) {
        continue;
      }

      usedLinks.add(link);
      results.push({ link, itemEl: findItemContainer(link, orderContainer) });
    }

    return results;
  }

  function findItemContainer(link, orderContainer) {
    let el = link.parentElement;
    let depth = 0;

    while (el && el !== orderContainer && depth < 8) {
      if (el.querySelectorAll('a[href*="/dp/"]').length === 1) {
        return el;
      }

      el = el.parentElement;
      depth += 1;
    }

    return link.parentElement || link;
  }

  function extractProductTitle(link, itemEl) {
    const titleEl = link.querySelector(".yohtmlc-product-title, [class*='product-title']");

    if (titleEl) {
      const text = getText(titleEl);

      if (isValidTitle(text)) {
        return text;
      }
    }

    const linkText = getText(link);

    if (isValidTitle(linkText) && !/^(view|see|details|buy again)/i.test(linkText)) {
      return linkText;
    }

    const bold = itemEl.querySelector("b, strong, .a-text-bold");

    if (bold) {
      const text = getText(bold);

      if (isValidTitle(text)) {
        return text;
      }
    }

    return null;
  }

  function isValidTitle(text) {
    return Boolean(text && text.length > 3 && text.length < 400);
  }

  function extractAsin(link) {
    const href = link.getAttribute("href") || "";
    const match = href.match(ASIN_PATTERN);
    return match ? match[1] : null;
  }

  function extractVariantText(itemEl) {
    const candidates = Array.from(itemEl.querySelectorAll(
      ".a-size-small.a-color-secondary, .a-color-secondary.a-size-small, [class*='variation'], [class*='variant']"
    ));
    const parts = [];

    for (const el of candidates) {
      const text = getText(el);

      if (
        text &&
        text.length > 2 &&
        text.length < 200 &&
        !/^(sold by|ships from|return|prime|buy it again|buy again|move to|delete|gift|share|write a review)/i.test(text) &&
        (/:|,/.test(text) || /\b(size|color|colour|flavor|flavour|scent|style|count|pack)\b/i.test(text))
      ) {
        parts.push(text);
      }
    }

    return parts.length ? parts.slice(0, 3).join(" | ") : null;
  }

  function extractUnitPrice(itemEl) {
    const priceEl = (
      itemEl.querySelector(".a-price .a-offscreen") ||
      itemEl.querySelector(".item-price .a-offscreen") ||
      itemEl.querySelector(".item-price") ||
      itemEl.querySelector(".a-color-price")
    );

    if (!priceEl) {
      return null;
    }

    const text = getText(priceEl);
    const match = text.match(/\$?([\d,]+\.?\d*)/);

    if (!match) {
      return null;
    }

    const price = Number.parseFloat(match[1].replace(/,/g, ""));
    return Number.isFinite(price) && price > 0 ? price : null;
  }

  function extractQuantity(itemEl) {
    const text = getText(itemEl);
    const match = text.match(/(?:qty|quantity)[:\s]+(\d+)/i);
    return match ? Math.max(1, Number.parseInt(match[1], 10)) : 1;
  }

  function detectReturned(itemEl) {
    const text = getText(itemEl).toLowerCase();
    return /\b(returned|refunded|return processed|return complete)\b/.test(text);
  }

  function extractNextPageUrl() {
    const selectors = [
      "ul.a-pagination li.a-last:not(.a-disabled) a",
      "li.a-last:not(.a-disabled) a",
      'a[aria-label*="Go to next page"]',
      'a[aria-label*="Next page"]',
      "a.s-pagination-next:not(.s-pagination-disabled)"
    ];

    for (const selector of selectors) {
      const link = document.querySelector(selector);
      const normalized = normalizeOrderUrl(link ? link.getAttribute("href") : "");

      if (normalized) {
        return normalized;
      }
    }

    const anchors = Array.from(document.querySelectorAll("a[href]"));

    for (const anchor of anchors) {
      const text = getText(anchor).toLowerCase();

      if (!text || (!text.includes("next") && text !== ">" && text !== "›")) {
        continue;
      }

      const normalized = normalizeOrderUrl(anchor.getAttribute("href") || "");

      if (normalized) {
        return normalized;
      }
    }

    return null;
  }

  function normalizeOrderUrl(href) {
    if (!href) {
      return null;
    }

    try {
      const url = new URL(href, window.location.origin);
      const host = url.hostname.toLowerCase();
      const isAmazon = host === "amazon.com" || host.endsWith(".amazon.com");
      const looksLikeOrdersPath = (
        url.pathname.startsWith("/your-orders")
        || url.pathname.startsWith("/gp/your-account")
        || url.pathname.startsWith("/gp/css/order-history")
      );

      if (!isAmazon || !looksLikeOrdersPath) {
        return null;
      }

      url.hash = "";
      return url.toString();
    } catch (_error) {
      return null;
    }
  }

  function getText(node) {
    if (!node) {
      return "";
    }

    return (node.textContent || "").replace(/\s+/g, " ").trim();
  }
})();
