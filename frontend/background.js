"use strict";

const DEFAULT_MAX_PAGES = 35;
const PAGE_SETTLE_DELAY_MS = 1200;
const PAGE_LOAD_TIMEOUT_MS = 30000;

const crawlerState = {
  running: false,
  pagesVisited: 0,
  recordsCollected: 0,
  startedAt: null,
  detail: ""
};

chrome.runtime.onInstalled.addListener(() => {
  // Service worker is event-driven; crawl state is ephemeral by design.
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") {
    return false;
  }

  if (message.type === "getCrawlerStatus") {
    sendResponse({ ...crawlerState });
    return false;
  }

  if (message.type === "crawlAmazonOrders") {
    runCrawler(message)
      .then((result) => sendResponse(result))
      .catch((error) => {
        sendResponse({
          success: false,
          error: error && error.message ? error.message : "Background crawl failed.",
          records: [],
          pagesVisited: crawlerState.pagesVisited,
          stoppedReason: "error"
        });
      });

    // Keep the message channel open for the async crawler result.
    return true;
  }

  // Gemini product-page analysis — routed through the service worker so the
  // fetch is not subject to the host page's Content-Security-Policy.
  if (message.type === "geminiProductAnalysis") {
    const prompt  = message.prompt  || "";
    const apiKey  = message.apiKey  || "";

    if (!prompt || !apiKey) {
      sendResponse({ success: false, error: "Missing prompt or apiKey." });
      return false;
    }

    const GEMINI_MODEL = "gemini-2.0-flash-lite";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;

    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 500 }
      })
    })
      .then((res) => {
        if (!res.ok) {
          return res.json().then((body) => {
            const msg = body && body.error && body.error.message ? body.error.message : `HTTP ${res.status}`;
            throw new Error(msg);
          }).catch(() => { throw new Error(`HTTP ${res.status}`); });
        }
        return res.json();
      })
      .then((data) => {
        const text = (
          data.candidates &&
          data.candidates[0] &&
          data.candidates[0].content &&
          data.candidates[0].content.parts &&
          data.candidates[0].content.parts[0] &&
          data.candidates[0].content.parts[0].text
        ) || "";
        const clean = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
        sendResponse({ success: true, text: clean });
      })
      .catch((err) => {
        sendResponse({ success: false, error: err.message || "Gemini fetch failed." });
      });

    return true; // keep message channel open for async response
  }

  return false;
});

async function runCrawler(message) {
  if (crawlerState.running) {
    throw new Error("A background crawl is already running.");
  }

  const startUrl = normalizeOrderUrl(message.startUrl || "");

  if (!startUrl) {
    throw new Error("Open an Amazon order-history page before starting a background crawl.");
  }

  const maxPages = normalizeMaxPages(message.maxPages);
  const records = [];
  const seenRecordKeys = new Set();
  const seenPageUrls = new Set();

  let pagesVisited = 0;
  let stoppedReason = "end_of_history";
  let tab = null;

  crawlerState.running = true;
  crawlerState.pagesVisited = 0;
  crawlerState.recordsCollected = 0;
  crawlerState.startedAt = new Date().toISOString();
  crawlerState.detail = "Starting crawl…";

  broadcastProgress("running", "Starting crawl…");

  try {
    tab = await chrome.tabs.create({
      url: startUrl,
      active: false
    });

    let currentUrl = startUrl;

    while (pagesVisited < maxPages) {
      if (!currentUrl || seenPageUrls.has(currentUrl)) {
        stoppedReason = "loop_detected";
        break;
      }

      seenPageUrls.add(currentUrl);
      await waitForTabComplete(tab.id, PAGE_LOAD_TIMEOUT_MS);
      await sleep(PAGE_SETTLE_DELAY_MS);

      const pageResult = await scrapeCurrentOrdersPage(tab.id);

      if (pageResult.captchaDetected) {
        stoppedReason = "captcha_detected";
        break;
      }

      if (!pageResult.success) {
        throw new Error(pageResult.error || "Could not scrape orders from the current page.");
      }

      const pageRecords = Array.isArray(pageResult.records) ? pageResult.records : [];

      for (const record of pageRecords) {
        const key = recordKey(record);

        if (!key || seenRecordKeys.has(key)) {
          continue;
        }

        seenRecordKeys.add(key);
        records.push(record);
      }

      pagesVisited += 1;
      crawlerState.pagesVisited = pagesVisited;
      crawlerState.recordsCollected = records.length;
      crawlerState.detail = `Scanned page ${pagesVisited}`;
      broadcastProgress("running", `Scanned page ${pagesVisited}.`);

      const nextUrl = normalizeOrderUrl(pageResult.nextPageUrl || "");

      if (!nextUrl) {
        stoppedReason = "end_of_history";
        break;
      }

      if (seenPageUrls.has(nextUrl)) {
        stoppedReason = "loop_detected";
        break;
      }

      currentUrl = nextUrl;
      await chrome.tabs.update(tab.id, { url: currentUrl });
    }

    if (pagesVisited >= maxPages && stoppedReason === "end_of_history") {
      stoppedReason = "max_pages_reached";
    }

    const detail = `Background crawl ended after ${pagesVisited} page${pagesVisited === 1 ? "" : "s"}.`;
    broadcastProgress("completed", detail, pagesVisited, records.length);

    return {
      success: true,
      records,
      pagesVisited,
      stoppedReason
    };
  } finally {
    if (tab && tab.id) {
      try {
        await chrome.tabs.remove(tab.id);
      } catch (_tabCloseError) {
        // Tab might already be closed by the user.
      }
    }

    crawlerState.running = false;
    crawlerState.detail = "";
  }
}

async function scrapeCurrentOrdersPage(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["orders-scraper.js"]
  });

  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const bodyText = (document.body && document.body.innerText ? document.body.innerText : "").toLowerCase();
      const titleText = (document.title || "").toLowerCase();
      const captchaDetected = bodyText.includes("enter the characters you see below")
        || bodyText.includes("type the characters you see in this image")
        || titleText.includes("robot check")
        || titleText.includes("captcha");

      if (captchaDetected) {
        return {
          success: false,
          error: "CAPTCHA detected while crawling.",
          captchaDetected: true,
          records: [],
          nextPageUrl: null
        };
      }

      if (typeof window.__amazonOrdersScrapeCurrentPage !== "function") {
        return {
          success: false,
          error: "Order scraper is not available on this page.",
          captchaDetected: false,
          records: [],
          nextPageUrl: null
        };
      }

      const page = window.__amazonOrdersScrapeCurrentPage();
      const nextPageUrl = typeof window.__amazonOrdersGetNextPageUrl === "function"
        ? window.__amazonOrdersGetNextPageUrl()
        : null;

      return {
        success: Boolean(page && page.success),
        error: page && page.error ? page.error : "",
        captchaDetected: false,
        records: page && Array.isArray(page.records) ? page.records : [],
        nextPageUrl
      };
    }
  });

  return result ? result.result : null;
}

function broadcastProgress(status, detail, pagesVisited, recordsCollected) {
  const payload = {
    type: "crawlAmazonOrdersProgress",
    status,
    detail: detail || "",
    pagesVisited: typeof pagesVisited === "number" ? pagesVisited : crawlerState.pagesVisited,
    recordsCollected: typeof recordsCollected === "number" ? recordsCollected : crawlerState.recordsCollected
  };

  chrome.runtime.sendMessage(payload).catch(() => {
    // Popup may be closed; ignore delivery failures.
  });
}

function normalizeOrderUrl(url) {
  if (!url) {
    return "";
  }

  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const isAmazon = host === "amazon.com" || host.endsWith(".amazon.com");
    const isOrdersPath = parsed.pathname.startsWith("/your-orders")
      || parsed.pathname.startsWith("/gp/your-account")
      || parsed.pathname.startsWith("/gp/css/order-history");

    if (!isAmazon || !isOrdersPath) {
      return "";
    }

    parsed.hash = "";
    return parsed.toString();
  } catch (_error) {
    return "";
  }
}

function normalizeMaxPages(value) {
  const asNumber = Number.parseInt(value, 10);

  if (!Number.isFinite(asNumber) || asNumber < 1) {
    return DEFAULT_MAX_PAGES;
  }

  return Math.min(asNumber, 60);
}

function recordKey(record) {
  return [
    String(record && record.orderId ? record.orderId : ""),
    String(record && record.asin ? record.asin : ""),
    String(record && record.productTitle ? record.productTitle : "")
  ].join("::");
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function waitForTabComplete(tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    let done = false;

    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out while waiting for order page to load."));
    }, timeoutMs);

    const onUpdated = (updatedTabId, changeInfo) => {
      if (updatedTabId !== tabId) {
        return;
      }

      if (changeInfo.status === "complete") {
        cleanup();
        resolve();
      }
    };

    function cleanup() {
      if (done) {
        return;
      }

      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    }

    chrome.tabs.onUpdated.addListener(onUpdated);

    chrome.tabs.get(tabId)
      .then((tab) => {
        if (done) {
          return;
        }

        if (tab && tab.status === "complete") {
          cleanup();
          resolve();
        }
      })
      .catch((error) => {
        cleanup();
        reject(error);
      });
  });
}
