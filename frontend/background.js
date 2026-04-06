"use strict";

try {
  importScripts("eco-engine.js", "order-profile.js");
} catch (importError) {
  console.error("IntentCart: failed to load eco-engine/order-profile in service worker", importError);
}

const STORAGE_SCRAPED_BUFFER = "scrapedOrdersBuffer";
const STORAGE_ORDER_PROFILE = "orderPreferenceProfile";
const STORAGE_ECO_STATS = "ecoStats";

const DEFAULT_MAX_PAGES = 35;
const MAX_PAGES_CAP = 80;
const PAGE_SETTLE_DELAY_MS = 1200;
const PAGE_LOAD_TIMEOUT_MS = 30000;
const ORDERS_BASE = "https://www.amazon.com/your-orders/orders";

const crawlerState = {
  running: false,
  pagesVisited: 0,
  recordsCollected: 0,
  startedAt: null,
  detail: ""
};

function mergeOrderRecords(existing, incoming) {
  const merged = Array.isArray(existing) ? [...existing] : [];
  const seen = new Set(merged.map((r) => `${r.orderId}::${r.asin || ""}::${r.productTitle}`));

  for (const r of incoming || []) {
    const key = `${r.orderId}::${r.asin || ""}::${r.productTitle}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(r);
  }

  return merged;
}

/**
 * Persists scraped rows and builds eco profile in the service worker so work survives popup close.
 */
async function persistCrawlResultsAndBuildProfile(records) {
  if (!Array.isArray(records) || !records.length) {
    return { profileBuilt: false, mergedCount: 0 };
  }

  const enginesReady = globalThis.AmazonOrderProfile && globalThis.EcoEngine;

  if (!enginesReady) {
    return { profileBuilt: false, mergedCount: 0 };
  }

  try {
    const stored = await chrome.storage.local.get([
      STORAGE_SCRAPED_BUFFER,
      STORAGE_ORDER_PROFILE,
      STORAGE_ECO_STATS
    ]);
    const existing = Array.isArray(stored[STORAGE_SCRAPED_BUFFER]) ? stored[STORAGE_SCRAPED_BUFFER] : [];
    const merged = mergeOrderRecords(existing, records);

    await chrome.storage.local.set({ [STORAGE_SCRAPED_BUFFER]: merged });

    if (typeof globalThis.AmazonOrderProfile.persistImportedOrderHistory === "function") {
      try {
        await globalThis.AmazonOrderProfile.persistImportedOrderHistory(records, { source: "background-crawl" });
      } catch (_e) {
        // Backend optional
      }
    }

    const profile = globalThis.AmazonOrderProfile.buildPreferenceProfile(merged);
    const ecoStats = globalThis.EcoEngine.computeEcoStats(merged);

    await chrome.storage.local.set({
      [STORAGE_ORDER_PROFILE]: profile,
      [STORAGE_ECO_STATS]: ecoStats
    });

    if (typeof globalThis.AmazonOrderProfile.persistPreferenceProfile === "function") {
      try {
        await globalThis.AmazonOrderProfile.persistPreferenceProfile(profile, { source: "background-crawl" });
      } catch (_e) {
        // Backend optional
      }
    }

    return { profileBuilt: true, mergedCount: merged.length };
  } catch (error) {
    console.error("IntentCart: persistCrawlResultsAndBuildProfile failed", error);
    return { profileBuilt: false, mergedCount: 0 };
  }
}

chrome.runtime.onInstalled.addListener(() => {
  // Service worker is event-driven; crawl state is ephemeral by design.
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") {
    return false;
  }

  if (message.type === "setCartRiskBadge") {
    const text = typeof message.text === "string" ? message.text : "";
    chrome.action.setBadgeText({ text }).catch(() => {});
    if (message.color && chrome.action.setBadgeBackgroundColor) {
      chrome.action.setBadgeBackgroundColor({ color: message.color }).catch(() => {});
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "clearCartRiskBadge") {
    chrome.action.setBadgeText({ text: "" }).catch(() => {});
    sendResponse({ ok: true });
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

  return false;
});

/** Match popup: full-year filters from 2025 through current year (newest first). */
const PROFILE_SCRAPE_START_YEAR = 2025;

function defaultYearScanList() {
  const now = new Date().getFullYear();
  if (now < PROFILE_SCRAPE_START_YEAR) {
    return [now];
  }
  const years = [];
  for (let y = now; y >= PROFILE_SCRAPE_START_YEAR; y -= 1) {
    years.push(y);
  }
  return years;
}

function normalizeYearList(message) {
  if (message && Array.isArray(message.years)) {
    const y = message.years
      .map((v) => Number.parseInt(v, 10))
      .filter((n) => Number.isFinite(n) && n >= 1998 && n <= 2100);
    if (y.length) return y;
  }

  return defaultYearScanList();
}

function buildYearStartUrl(year) {
  const u = new URL(ORDERS_BASE);
  u.searchParams.set("orderFilter", `year-${year}`);
  return u.toString();
}

/**
 * Paginates one order-history URL chain (one "year" or any filtered view).
 */
async function crawlOrderPagesFromUrl(tabId, firstUrl, maxPagesPerChain, seenRecordKeys, seenPageUrls, records) {
  let currentUrl = firstUrl;
  let pagesVisited = 0;
  let stoppedReason = "end_of_history";

  while (pagesVisited < maxPagesPerChain) {
    if (!currentUrl || seenPageUrls.has(currentUrl)) {
      stoppedReason = "loop_detected";
      break;
    }

    seenPageUrls.add(currentUrl);
    await waitForTabComplete(tabId, PAGE_LOAD_TIMEOUT_MS);
    await sleep(PAGE_SETTLE_DELAY_MS);

    const pageResult = await scrapeCurrentOrdersPage(tabId);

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
    crawlerState.pagesVisited = crawlerState.pagesVisited + 1;
    crawlerState.recordsCollected = records.length;
    crawlerState.detail = `Scanned page ${crawlerState.pagesVisited}`;
    broadcastProgress("running", `Scanned page ${crawlerState.pagesVisited} (${records.length} items).`);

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
    await chrome.tabs.update(tabId, { url: currentUrl });
  }

  if (pagesVisited >= maxPagesPerChain && stoppedReason === "end_of_history") {
    stoppedReason = "max_pages_reached";
  }

  return { pagesVisited, stoppedReason };
}

async function runCrawler(message) {
  if (crawlerState.running) {
    throw new Error("A background crawl is already running.");
  }

  const maxPagesPerChain = normalizeMaxPages(message.maxPages || message.maxPagesPerYear);
  const useActiveTab = Boolean(message && message.useActiveTab && message.tabId);
  const useYearFilters = !useActiveTab && message && message.useYearFilters !== false;
  const years = normalizeYearList(message || {});

  const records = [];
  const seenRecordKeys = new Set();
  const seenPageUrls = new Set();

  let totalPagesVisited = 0;
  let lastStoppedReason = "end_of_history";
  let tab = null;
  let createdBackgroundTab = false;

  crawlerState.running = true;
  crawlerState.pagesVisited = 0;
  crawlerState.recordsCollected = 0;
  crawlerState.startedAt = new Date().toISOString();
  crawlerState.detail = "Starting crawl…";

  broadcastProgress("running", "Starting crawl…");

  try {
    if (useActiveTab) {
      tab = await chrome.tabs.get(message.tabId);

      if (!tab || !tab.id) {
        throw new Error("Could not read the orders tab.");
      }

      const startUrl = normalizeOrderUrl(tab.url || "");

      if (!startUrl) {
        throw new Error("Open Amazon order history in this tab, choose a time range (e.g. 2025), then try again.");
      }

      broadcastProgress(
        "running",
        "Scanning this tab from the current page (all pages in this view)…"
      );

      const chain = await crawlOrderPagesFromUrl(
        tab.id,
        startUrl,
        maxPagesPerChain,
        seenRecordKeys,
        seenPageUrls,
        records
      );

      totalPagesVisited = chain.pagesVisited;
      lastStoppedReason = chain.stoppedReason;
    } else {
      tab = await chrome.tabs.create({
        url: "about:blank",
        active: false
      });
      createdBackgroundTab = true;

      if (useYearFilters && years.length) {
        broadcastProgress("running", `Using full-year filters: ${years.join(", ")} (not Amazon's default 3-month view).`);

        for (let yi = 0; yi < years.length; yi += 1) {
          const year = years[yi];
          const yearUrl = buildYearStartUrl(year);

          crawlerState.detail = `Loading ${year} orders…`;
          broadcastProgress("running", `Scanning ${year}…`);

          await chrome.tabs.update(tab.id, { url: yearUrl });
          await waitForTabComplete(tab.id, PAGE_LOAD_TIMEOUT_MS);
          await sleep(PAGE_SETTLE_DELAY_MS);

          const chain = await crawlOrderPagesFromUrl(
            tab.id,
            yearUrl,
            maxPagesPerChain,
            seenRecordKeys,
            seenPageUrls,
            records
          );

          totalPagesVisited += chain.pagesVisited;
          lastStoppedReason = chain.stoppedReason;

          if (chain.stoppedReason === "captcha_detected") {
            break;
          }
        }
      } else {
        const startUrl = normalizeOrderUrl(message && message.startUrl ? message.startUrl : "");

        if (!startUrl) {
          throw new Error("Open an Amazon order-history page before starting a background crawl.");
        }

        await chrome.tabs.update(tab.id, { url: startUrl });
        await waitForTabComplete(tab.id, PAGE_LOAD_TIMEOUT_MS);
        await sleep(PAGE_SETTLE_DELAY_MS);

        const chain = await crawlOrderPagesFromUrl(
          tab.id,
          startUrl,
          maxPagesPerChain,
          seenRecordKeys,
          seenPageUrls,
          records
        );

        totalPagesVisited = chain.pagesVisited;
        lastStoppedReason = chain.stoppedReason;
      }
    }

    let persistResult = { profileBuilt: false, mergedCount: 0 };
    if (records.length) {
      persistResult = await persistCrawlResultsAndBuildProfile(records);
    }

    const detail = persistResult.profileBuilt
      ? `Scan finished: ${totalPagesVisited} page${totalPagesVisited === 1 ? "" : "s"}, ${records.length} items — profile saved.`
      : `Scan finished: ${totalPagesVisited} page${totalPagesVisited === 1 ? "" : "s"}, ${records.length} items.`;
    broadcastProgress("completed", detail, totalPagesVisited, records.length);

    return {
      success: true,
      records,
      pagesVisited: totalPagesVisited,
      stoppedReason: lastStoppedReason,
      yearsScanned: useYearFilters ? years : useActiveTab ? ["current_tab"] : null,
      profileBuilt: persistResult.profileBuilt,
      mergedOrderCount: persistResult.mergedCount
    };
  } finally {
    if (createdBackgroundTab && tab && tab.id) {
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

  if (status === "completed" && chrome.notifications && chrome.notifications.create) {
    chrome.notifications.create(`intentcart-crawl-${Date.now()}`, {
      type: "basic",
      iconUrl: "icon48.png",
      title: "IntentCart",
      message: detail || "Order history scan finished.",
      priority: 0
    }).catch(() => {});
  }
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

  return Math.min(asNumber, MAX_PAGES_CAP);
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
