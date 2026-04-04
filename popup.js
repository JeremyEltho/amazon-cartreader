const statusEl = document.getElementById("status");
const summaryEl = document.getElementById("summary");
const subtotalEl = document.getElementById("subtotal");
const itemCountEl = document.getElementById("item-count");
const warningCountEl = document.getElementById("warning-count");
const cartItemsEl = document.getElementById("cart-items");
const metaEl = document.getElementById("meta");
const sizeFormEl = document.getElementById("size-form");
const shoeSizeInputEl = document.getElementById("shoe-size-input");
const welcomePanelEl = document.getElementById("welcome-panel");
const connectionStateBadgeEl = document.getElementById("connection-state-badge");
const connectionStateDetailEl = document.getElementById("connection-state-detail");
const connectOrdersButtonEl = document.getElementById("connect-orders-button");
const profileSummaryPanelEl = document.getElementById("profile-summary-panel");
const profileOrderCountEl = document.getElementById("profile-order-count");
const profileLineItemCountEl = document.getElementById("profile-line-item-count");
const profileUpdatedAtEl = document.getElementById("profile-updated-at");
const profileTopColorsEl = document.getElementById("profile-top-colors");
const profileTopSizesEl = document.getElementById("profile-top-sizes");
const profileTopFlavorsEl = document.getElementById("profile-top-flavors");
const profileTopScentsEl = document.getElementById("profile-top-scents");
const profileTopCategoriesEl = document.getElementById("profile-top-categories");
const profileTopBrandsEl = document.getElementById("profile-top-brands");
const scraperPanelEl = document.getElementById("scraper-panel");
const scraperStatusEl = document.getElementById("scraper-status");
const scraperCountEl = document.getElementById("scraper-count");
const scrapePageButtonEl = document.getElementById("scrape-page-button");
const scrapeAllPagesButtonEl = document.getElementById("scrape-all-pages-button");
const buildScrapedButtonEl = document.getElementById("build-scraped-button");
const clearScrapedButtonEl = document.getElementById("clear-scraped-button");

const DEFAULT_PREFERRED_SHOE_SIZE = "9";
const DEFAULT_AMAZON_ORDER_HISTORY_URL = "https://www.amazon.com/your-orders/orders";
const BACKGROUND_CRAWL_MAX_PAGES = 35;
const STORAGE_KEYS = {
  preferredShoeSize: "preferredShoeSize",
  orderImportState: "orderImportState",
  orderPreferenceProfile: "orderPreferenceProfile",
  scrapedOrdersBuffer: "scrapedOrdersBuffer"
};
const CONNECTION_STATES = {
  NOT_CONNECTED: "not_connected",
  CONNECTING: "connecting",
  INDEXING_ORDERS: "indexing_orders",
  PROFILE_READY: "profile_ready",
  FAILED: "failed"
};
const CONNECTION_STATE_COPY = {
  [CONNECTION_STATES.NOT_CONNECTED]: {
    label: "not connected",
    tone: "not-connected",
    detail: "Collect real orders from Amazon history or connect a real backend dataset."
  },
  [CONNECTION_STATES.CONNECTING]: {
    label: "connecting",
    tone: "connecting",
    detail: "Connecting to the order history backend…"
  },
  [CONNECTION_STATES.INDEXING_ORDERS]: {
    label: "indexing orders",
    tone: "indexing-orders",
    detail: "Importing and indexing normalized order records…"
  },
  [CONNECTION_STATES.PROFILE_READY]: {
    label: "profile ready",
    tone: "profile-ready",
    detail: "Preference profile built and saved locally."
  },
  [CONNECTION_STATES.FAILED]: {
    label: "failed",
    tone: "failed",
    detail: "The order history import failed."
  }
};

let currentPreferredSize = DEFAULT_PREFERRED_SHOE_SIZE;
let lastCartData = null;
let currentProfile = null;
let currentImportState = createImportState(CONNECTION_STATES.NOT_CONNECTED);
let currentScrapedOrders = [];
let isBackgroundCrawlInProgress = false;

document.addEventListener("DOMContentLoaded", initializePopup);

async function initializePopup() {
  bindEvents();

  try {
    const bootstrap = await loadBootstrapState();

    currentPreferredSize = bootstrap.preferredSize;
    currentProfile = bootstrap.profile;
    currentImportState = bootstrap.importState;
    currentScrapedOrders = bootstrap.scrapedOrders;
    shoeSizeInputEl.value = currentPreferredSize;

    const tab = await getActiveTab();
    renderProfileSection();
    renderScraperPanel(tab);
    await syncBackgroundCrawlerState(tab);
    await loadCurrentCart();
  } catch (error) {
    setCartStatus("Unexpected extension error.", "error");
    currentImportState = createImportState(
      CONNECTION_STATES.FAILED,
      "The extension could not load the stored startup state.",
      error && error.message ? error.message : "Unknown startup failure."
    );
    renderProfileSection();
  }
}

function bindEvents() {
  sizeFormEl.addEventListener("submit", handleShoeSizeSubmit);
  connectOrdersButtonEl.addEventListener("click", handleConnectOrders);
  scrapePageButtonEl.addEventListener("click", handleScrapeCurrentPage);
  scrapeAllPagesButtonEl.addEventListener("click", handleScrapeAllPages);
  buildScrapedButtonEl.addEventListener("click", handleBuildFromScraped);
  clearScrapedButtonEl.addEventListener("click", handleClearScraped);
  chrome.runtime.onMessage.addListener(handleRuntimeMessage);
}

async function handleShoeSizeSubmit(event) {
  event.preventDefault();

  const normalizedSize = normalizePreferredSize(shoeSizeInputEl.value) || DEFAULT_PREFERRED_SHOE_SIZE;

  currentPreferredSize = normalizedSize;
  shoeSizeInputEl.value = normalizedSize;

  await chrome.storage.local.set({
    [STORAGE_KEYS.preferredShoeSize]: normalizedSize
  });

  if (lastCartData) {
    renderCart(lastCartData, currentPreferredSize);
    return;
  }

  setCartStatus(`Saved preferred shoe size ${normalizedSize}.`, "success");
}

async function handleConnectOrders() {
  if (isBusyConnectionState(currentImportState.status)) {
    return;
  }

  try {
    await persistImportState(createImportState(CONNECTION_STATES.CONNECTING));
    renderProfileSection();

    if (currentScrapedOrders.length) {
      await buildProfileFromRecords(
        currentScrapedOrders,
        `Profile ready. Indexed ${currentScrapedOrders.length} scraped order record${currentScrapedOrders.length === 1 ? "" : "s"} from Amazon order history and stored the preference profile locally.`
      );
      return;
    }

    const tab = await getActiveTab();

    if (tab && tab.url && isAmazonOrderHistoryUrl(tab.url)) {
      const crawlResult = await collectOrdersFromAllPages(tab.url);

      if (crawlResult.records.length) {
        await buildProfileFromRecords(
          currentScrapedOrders,
          `Profile ready. Indexed ${currentScrapedOrders.length} scraped order record${currentScrapedOrders.length === 1 ? "" : "s"} from Amazon order history and stored the preference profile locally.`
        );
        return;
      }
    }

    const importResult = await window.AmazonOrderProfile.fetchImportedOrderHistory();
    const importedItems = importResult.records;

    if (!importedItems.length) {
      await persistImportState(createImportState(
        CONNECTION_STATES.FAILED,
        "The order history connection failed.",
        `The backend at ${importResult.endpoint} returned 0 order records. Populate imported-orders.json with your normalized order data and retry.`
      ));
      renderProfileSection();
      return;
    }

    if (looksLikeExampleData(importedItems)) {
      await persistImportState(createImportState(
        CONNECTION_STATES.FAILED,
        "The connected dataset looks like placeholder example data.",
        "Use the Amazon orders page and click Collect all order pages (safe mode) to build a profile from real history."
      ));
      renderProfileSection();
      return;
    }

    await buildProfileFromRecords(
      importedItems,
      `Profile ready. Indexed ${importedItems.length} imported order record${importedItems.length === 1 ? "" : "s"} from ${importResult.endpoint} and stored the preference profile locally.`
    );
  } catch (error) {
    await persistImportState(createImportState(
      CONNECTION_STATES.FAILED,
      "The order history connection failed.",
      error && error.message ? error.message : "Unknown backend failure."
    ));
    renderProfileSection();
  }
}

async function handleScrapeCurrentPage() {
  if (isBackgroundCrawlInProgress) {
    return;
  }

  scrapePageButtonEl.disabled = true;
  scrapeAllPagesButtonEl.disabled = true;
  scraperStatusEl.textContent = "Scraping orders from this page…";

  try {
    const tab = await getActiveTab();

    if (!tab || !tab.id) {
      scraperStatusEl.textContent = "No active tab available.";
      return;
    }

    const payload = await scrapeOrdersFromTab(tab.id);

    if (!payload || !payload.success) {
      scraperStatusEl.textContent = payload && payload.error
        ? `Scrape failed: ${payload.error}`
        : "Scrape failed — no result from page.";
      return;
    }

    if (!payload.records.length) {
      scraperStatusEl.textContent = "No orders found on this page. Try scrolling down to load orders first.";
      return;
    }

    currentScrapedOrders = mergeScrapedOrders(currentScrapedOrders, payload.records);

    await chrome.storage.local.set({
      [STORAGE_KEYS.scrapedOrdersBuffer]: currentScrapedOrders
    });

    scraperStatusEl.textContent = `Collected ${payload.records.length} order line item${payload.records.length === 1 ? "" : "s"} from this page.`;
    renderScraperPanel(tab);
  } catch (error) {
    scraperStatusEl.textContent = error && error.message ? error.message : "Unexpected scrape error.";
  } finally {
    updateScrapeActionBusyState();
  }
}

async function handleScrapeAllPages() {
  if (isBackgroundCrawlInProgress) {
    return;
  }

  try {
    const tab = await getActiveTab();
    const startUrl = tab && tab.url && isAmazonOrderHistoryUrl(tab.url)
      ? tab.url
      : DEFAULT_AMAZON_ORDER_HISTORY_URL;

    scraperStatusEl.textContent = "Starting safe background crawl across order-history pages…";

    const result = await collectOrdersFromAllPages(startUrl);
    const added = result.addedRecords;
    const pages = result.pagesVisited;
    const reason = formatCrawlerStopReason(result.stoppedReason);

    if (!added) {
      scraperStatusEl.textContent = `Background crawl finished after ${pages} page${pages === 1 ? "" : "s"} but no new line items were found (${reason}).`;
      return;
    }

    scraperStatusEl.textContent = `Background crawl collected ${added} new line item${added === 1 ? "" : "s"} from ${pages} page${pages === 1 ? "" : "s"} (${reason}).`;
    renderScraperPanel(tab);
  } catch (error) {
    scraperStatusEl.textContent = error && error.message ? error.message : "Background crawl failed.";
  }
}

async function handleBuildFromScraped() {
  if (!currentScrapedOrders.length) {
    return;
  }

  buildScrapedButtonEl.disabled = true;

  try {
    await buildProfileFromRecords(
      currentScrapedOrders,
      `Profile ready. Indexed ${currentScrapedOrders.length} scraped order record${currentScrapedOrders.length === 1 ? "" : "s"} from Amazon order history and stored the preference profile locally.`
    );
  } catch (error) {
    await persistImportState(createImportState(
      CONNECTION_STATES.FAILED,
      "Failed to build profile from scraped orders.",
      error && error.message ? error.message : "Unknown error."
    ));
    renderProfileSection();
  } finally {
    buildScrapedButtonEl.disabled = false;
  }
}

async function handleClearScraped() {
  currentScrapedOrders = [];
  await chrome.storage.local.remove(STORAGE_KEYS.scrapedOrdersBuffer);
  const tab = await getActiveTab();
  renderScraperPanel(tab);
}

function renderScraperPanel(tab) {
  const onOrdersPage = tab && tab.url && isAmazonOrderHistoryUrl(tab.url);
  const hasOrders = currentScrapedOrders.length > 0;

  scraperPanelEl.hidden = !onOrdersPage && !hasOrders;

  if (scraperPanelEl.hidden) {
    return;
  }

  const uniqueOrderIds = new Set(currentScrapedOrders.map((r) => r.orderId)).size;

  scraperCountEl.hidden = !hasOrders;
  scraperCountEl.textContent = hasOrders
    ? `${currentScrapedOrders.length} line item${currentScrapedOrders.length === 1 ? "" : "s"} across ${uniqueOrderIds} order${uniqueOrderIds === 1 ? "" : "s"} collected`
    : "";

  scrapePageButtonEl.hidden = !onOrdersPage;
  scrapeAllPagesButtonEl.hidden = !onOrdersPage;
  buildScrapedButtonEl.hidden = !hasOrders;
  clearScrapedButtonEl.hidden = !hasOrders;
  updateScrapeActionBusyState();

  if (!hasOrders && !isBackgroundCrawlInProgress) {
    scraperStatusEl.textContent = "Collect this page or run safe background crawl to gather all pages automatically.";
  }
}

function isAmazonOrderHistoryUrl(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const isAmazon = host === "amazon.com" || host.endsWith(".amazon.com");

    if (!isAmazon) {
      return false;
    }

    return (
      parsed.pathname.startsWith("/your-orders") ||
      parsed.pathname.startsWith("/gp/your-account") ||
      parsed.pathname.startsWith("/gp/css/order-history")
    );
  } catch (_error) {
    return false;
  }
}

async function loadBootstrapState() {
  const stored = await chrome.storage.local.get(Object.values(STORAGE_KEYS));
  const preferredSize = normalizePreferredSize(stored[STORAGE_KEYS.preferredShoeSize]) || DEFAULT_PREFERRED_SHOE_SIZE;
  const profile = isValidProfile(stored[STORAGE_KEYS.orderPreferenceProfile])
    ? stored[STORAGE_KEYS.orderPreferenceProfile]
    : null;
  const importState = normalizeImportState(stored[STORAGE_KEYS.orderImportState], profile);

  await chrome.storage.local.set({
    [STORAGE_KEYS.preferredShoeSize]: preferredSize,
    [STORAGE_KEYS.orderImportState]: importState
  });

  const scrapedOrders = Array.isArray(stored[STORAGE_KEYS.scrapedOrdersBuffer])
    ? stored[STORAGE_KEYS.scrapedOrdersBuffer]
    : [];

  return {
    preferredSize,
    profile,
    importState,
    scrapedOrders
  };
}

async function loadCurrentCart() {
  try {
    setCartStatus("Reading the current tab…", "loading");

    const tab = await getActiveTab();

    if (!tab || !tab.id || !tab.url) {
      clearCartResults();
      setCartStatus("No active tab is available.", "error");
      return;
    }

    if (!isSupportedAmazonCartUrl(tab.url)) {
      clearCartResults();
      setCartStatus("Open your Amazon.com cart page to inspect the current cart.", "idle");
      return;
    }

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"]
    });

    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        if (typeof window.__amazonCartReaderParse !== "function") {
          return {
            success: false,
            error: "The cart parser is not available on this page."
          };
        }

        return window.__amazonCartReaderParse();
      }
    });

    const payload = results && results[0] ? results[0].result : null;

    if (!payload || !payload.success || !payload.data) {
      clearCartResults();
      setCartStatus(payload && payload.error ? payload.error : "Could not read the current cart.", "error");
      return;
    }

    lastCartData = payload.data;
    renderCart(lastCartData, currentPreferredSize);
  } catch (error) {
    clearCartResults();
    setCartStatus(error && error.message ? error.message : "Unexpected cart parsing error.", "error");
  }
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({
    active: true,
    currentWindow: true
  });

  return tab;
}

function isSupportedAmazonCartUrl(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const isAmazon = host === "amazon.com" || host.endsWith(".amazon.com");

    if (!isAmazon) {
      return false;
    }

    return parsed.pathname.startsWith("/gp/cart") || parsed.pathname.startsWith("/cart");
  } catch (error) {
    return false;
  }
}

function renderProfileSection() {
  const copy = CONNECTION_STATE_COPY[currentImportState.status] || CONNECTION_STATE_COPY[CONNECTION_STATES.NOT_CONNECTED];
  const detail = currentImportState.errorMessage || currentImportState.detail || copy.detail;

  connectionStateBadgeEl.textContent = copy.label;
  connectionStateBadgeEl.className = `state-badge state-badge--${copy.tone}`;
  connectionStateDetailEl.textContent = detail;
  connectOrdersButtonEl.disabled = isBusyConnectionState(currentImportState.status);
  welcomePanelEl.hidden = Boolean(currentProfile);
  profileSummaryPanelEl.hidden = !currentProfile;

  if (!currentProfile) {
    return;
  }

  profileOrderCountEl.textContent = String(currentProfile.orderCount || 0);
  profileLineItemCountEl.textContent = String(currentProfile.lineItemCount || 0);
  profileUpdatedAtEl.textContent = formatTimestamp(currentProfile.generatedAt);
  profileTopColorsEl.textContent = formatTopEntryList(currentProfile.topColors);
  profileTopSizesEl.textContent = formatTopEntryList(currentProfile.topSizes);
  profileTopFlavorsEl.textContent = formatTopEntryList(currentProfile.topFlavors);
  profileTopScentsEl.textContent = formatTopEntryList(currentProfile.topScents);
  profileTopCategoriesEl.textContent = formatTopEntryList(currentProfile.topCategories);
  profileTopBrandsEl.textContent = formatTopEntryList(currentProfile.topBrands);
}

async function persistImportState(importState) {
  currentImportState = importState;

  await chrome.storage.local.set({
    [STORAGE_KEYS.orderImportState]: importState
  });
}

function normalizeImportState(storedState, profile) {
  if (storedState && CONNECTION_STATE_COPY[storedState.status]) {
    if (storedState.status === CONNECTION_STATES.PROFILE_READY && !profile) {
      return createImportState(CONNECTION_STATES.NOT_CONNECTED);
    }

    return {
      status: storedState.status,
      detail: storedState.detail || CONNECTION_STATE_COPY[storedState.status].detail,
      errorMessage: storedState.errorMessage || "",
      updatedAt: storedState.updatedAt || new Date().toISOString()
    };
  }

  if (profile) {
    return createImportState(
      CONNECTION_STATES.PROFILE_READY,
      `Profile ready. Indexed ${profile.orderCount || 0} order${profile.orderCount === 1 ? "" : "s"} and stored the preference profile locally.`
    );
  }

  return createImportState(CONNECTION_STATES.NOT_CONNECTED);
}

function createImportState(status, detail, errorMessage) {
  const copy = CONNECTION_STATE_COPY[status] || CONNECTION_STATE_COPY[CONNECTION_STATES.NOT_CONNECTED];

  return {
    status,
    detail: detail || copy.detail,
    errorMessage: errorMessage || "",
    updatedAt: new Date().toISOString()
  };
}

function isBusyConnectionState(status) {
  return status === CONNECTION_STATES.CONNECTING || status === CONNECTION_STATES.INDEXING_ORDERS;
}

function isValidProfile(profile) {
  return Boolean(profile && typeof profile === "object" && typeof profile.orderCount === "number");
}

function renderCart(data, preferredSize) {
  const items = Array.isArray(data.items) ? data.items : [];
  const evaluatedItems = items.map((item) => evaluateItem(item, preferredSize));
  const warningItems = evaluatedItems.filter((item) => item.warningText);
  const capturedAt = data.capturedAt ? new Date(data.capturedAt) : null;
  const capturedAtText = capturedAt && !Number.isNaN(capturedAt.getTime())
    ? capturedAt.toLocaleString()
    : "Unknown time";

  cartItemsEl.innerHTML = "";
  subtotalEl.textContent = data.subtotalText || "Unavailable";
  itemCountEl.textContent = String(evaluatedItems.length);
  warningCountEl.textContent = String(warningItems.length);
  summaryEl.hidden = false;

  if (!evaluatedItems.length) {
    setCartStatus("Your cart looks empty.", "success");
  } else if (warningItems.length) {
    setCartStatus(
      `${warningItems.length} shoe item${warningItems.length === 1 ? "" : "s"} do not match your saved size ${normalizePreferredSize(preferredSize)}.`,
      "warning"
    );
  } else {
    setCartStatus(
      `Read ${evaluatedItems.length} item${evaluatedItems.length === 1 ? "" : "s"} from the current cart. No shoe size mismatches found for size ${normalizePreferredSize(preferredSize)}.`,
      "success"
    );
  }

  for (const item of evaluatedItems) {
    cartItemsEl.appendChild(buildItemElement(item));
  }

  cartItemsEl.hidden = false;
  metaEl.hidden = false;
  metaEl.textContent = `Captured ${capturedAtText}${data.cartUrl ? ` from ${data.cartUrl}` : ""}`;
}

function buildItemElement(item) {
  const listItem = document.createElement("li");
  listItem.className = "item";

  const title = document.createElement("p");
  title.className = "item__title";
  title.textContent = item.title || "Untitled cart item";
  listItem.appendChild(title);

  const meta = document.createElement("div");
  meta.className = "item__meta";
  meta.appendChild(buildPill(item.priceText || "Price unavailable"));
  meta.appendChild(buildPill(item.quantityText || "Quantity unavailable"));

  if (item.sizeText) {
    meta.appendChild(buildPill(`Size: ${item.sizeText}`));
  }

  if (item.warningText) {
    meta.appendChild(buildPill("Mismatch", "warning"));
  }

  listItem.appendChild(meta);

  if (item.productUrl) {
    const link = document.createElement("a");
    link.className = "item__link";
    link.href = item.productUrl;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = "Open product";
    listItem.appendChild(link);
  }

  if (item.warningText) {
    const warning = document.createElement("p");
    warning.className = "item__warning";
    warning.textContent = item.warningText;
    listItem.appendChild(warning);
  }

  return listItem;
}

function buildPill(text, tone) {
  const pill = document.createElement("span");
  pill.className = tone ? `pill pill--${tone}` : "pill";
  pill.textContent = text;
  return pill;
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

function setCartStatus(message, tone) {
  statusEl.hidden = false;
  statusEl.className = `status status--${tone}`;
  statusEl.textContent = message;
}

function clearCartResults() {
  summaryEl.hidden = true;
  cartItemsEl.hidden = true;
  metaEl.hidden = true;
  cartItemsEl.innerHTML = "";
}

function mergeWithAiProfile(ruleProfile, aiProfile) {
  const pick = (aiList, ruleList) => (aiList && aiList.length ? aiList : ruleList);

  return {
    ...ruleProfile,
    topColors: pick(aiProfile.topColors, ruleProfile.topColors),
    topSizes: pick(aiProfile.topSizes, ruleProfile.topSizes),
    topFlavors: pick(aiProfile.topFlavors, ruleProfile.topFlavors),
    topScents: pick(aiProfile.topScents, ruleProfile.topScents),
    topCategories: pick(aiProfile.topCategories, ruleProfile.topCategories),
    topBrands: pick(aiProfile.topBrands, ruleProfile.topBrands),
    aiEnhanced: true,
    aiModel: aiProfile.model || ""
  };
}

function formatTopEntryList(entries) {
  if (!Array.isArray(entries) || !entries.length) {
    return "No signal yet";
  }

  return entries.map((entry) => entry.value).join(", ");
}

function formatTimestamp(value) {
  const date = value ? new Date(value) : null;

  if (!date || Number.isNaN(date.getTime())) {
    return "-";
  }

  return date.toLocaleString();
}

function waitForUiTick() {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 50);
  });
}

function handleRuntimeMessage(message) {
  if (!message || message.type !== "crawlAmazonOrdersProgress") {
    return;
  }

  const pages = Number(message.pagesVisited) || 0;
  const records = Number(message.recordsCollected) || 0;
  const detail = message.detail || "";

  if (message.status === "running") {
    isBackgroundCrawlInProgress = true;
    updateScrapeActionBusyState();
    scraperStatusEl.textContent = `${detail} ${records} line item${records === 1 ? "" : "s"} collected.`;
    return;
  }

  if (message.status === "stopped" || message.status === "completed") {
    isBackgroundCrawlInProgress = false;
    updateScrapeActionBusyState();
    scraperStatusEl.textContent = detail || `Background crawl ended after ${pages} page${pages === 1 ? "" : "s"}.`;
  }
}

async function syncBackgroundCrawlerState(tab) {
  try {
    const status = await sendRuntimeMessage({
      type: "getCrawlerStatus"
    });
    const running = Boolean(status && status.running);
    isBackgroundCrawlInProgress = running;
    updateScrapeActionBusyState();

    if (running) {
      const pages = status.pagesVisited || 0;
      const records = status.recordsCollected || 0;
      scraperStatusEl.textContent = `Background crawl is running: ${pages} page${pages === 1 ? "" : "s"} scanned, ${records} line item${records === 1 ? "" : "s"} collected.`;
    } else {
      renderScraperPanel(tab);
    }
  } catch (_error) {
    isBackgroundCrawlInProgress = false;
    updateScrapeActionBusyState();
  }
}

async function collectOrdersFromAllPages(startUrl) {
  const normalizedStartUrl = startUrl && isAmazonOrderHistoryUrl(startUrl)
    ? startUrl
    : DEFAULT_AMAZON_ORDER_HISTORY_URL;
  const beforeCount = currentScrapedOrders.length;

  isBackgroundCrawlInProgress = true;
  updateScrapeActionBusyState();

  try {
    const response = await sendRuntimeMessage({
      type: "crawlAmazonOrders",
      startUrl: normalizedStartUrl,
      maxPages: BACKGROUND_CRAWL_MAX_PAGES
    });

    if (!response || !response.success) {
      throw new Error(response && response.error ? response.error : "Background crawl returned no result.");
    }

    const records = Array.isArray(response.records) ? response.records : [];
    currentScrapedOrders = mergeScrapedOrders(currentScrapedOrders, records);

    await chrome.storage.local.set({
      [STORAGE_KEYS.scrapedOrdersBuffer]: currentScrapedOrders
    });

    const activeTab = await getActiveTab();
    renderScraperPanel(activeTab);

    return {
      ...response,
      records,
      addedRecords: Math.max(0, currentScrapedOrders.length - beforeCount)
    };
  } finally {
    isBackgroundCrawlInProgress = false;
    updateScrapeActionBusyState();
  }
}

function updateScrapeActionBusyState(forceBusy) {
  const busy = typeof forceBusy === "boolean" ? forceBusy : isBackgroundCrawlInProgress;

  scrapePageButtonEl.disabled = busy;
  scrapeAllPagesButtonEl.disabled = busy;
  buildScrapedButtonEl.disabled = busy || !currentScrapedOrders.length;
  clearScrapedButtonEl.disabled = busy;
}

function formatCrawlerStopReason(reason) {
  switch (reason) {
    case "end_of_history":
      return "reached the last page";
    case "max_pages_reached":
      return `stopped at the ${BACKGROUND_CRAWL_MAX_PAGES}-page safety limit`;
    case "captcha_detected":
      return "stopped after CAPTCHA detection";
    case "loop_detected":
      return "stopped after repeat-page detection";
    default:
      return "crawl completed";
  }
}

function sendRuntimeMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      const runtimeError = chrome.runtime.lastError;

      if (runtimeError) {
        reject(new Error(runtimeError.message));
        return;
      }

      resolve(response);
    });
  });
}

async function scrapeOrdersFromTab(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["orders-scraper.js"]
  });

  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => window.__amazonOrdersScrapeCurrentPage()
  });

  return results && results[0] ? results[0].result : null;
}

async function buildProfileFromRecords(records, successDetail) {
  await persistImportState(createImportState(
    CONNECTION_STATES.INDEXING_ORDERS,
    `Indexing ${records.length} order record${records.length === 1 ? "" : "s"}…`
  ));
  renderProfileSection();
  await waitForUiTick();

  currentProfile = window.AmazonOrderProfile.buildPreferenceProfile(records);

  try {
    const aiProfile = await window.AmazonOrderProfile.fetchAiPreferenceProfile({
      records
    });
    currentProfile = mergeWithAiProfile(currentProfile, aiProfile);
  } catch (_aiError) {
    // AI unavailable — keep rule-based profile.
  }

  await chrome.storage.local.set({
    [STORAGE_KEYS.orderPreferenceProfile]: currentProfile
  });
  await persistImportState(createImportState(CONNECTION_STATES.PROFILE_READY, successDetail));
  renderProfileSection();
}

function mergeScrapedOrders(existing, incoming) {
  const merged = [];
  const seen = new Set();

  for (const record of [...existing, ...incoming]) {
    const key = [
      String(record && record.orderId ? record.orderId : ""),
      String(record && record.asin ? record.asin : ""),
      String(record && record.productTitle ? record.productTitle : "")
    ].join("::");

    if (!key || seen.has(key)) {
      continue;
    }

    seen.add(key);
    merged.push(record);
  }

  return merged;
}

function looksLikeExampleData(records) {
  if (!Array.isArray(records) || !records.length) {
    return false;
  }

  const amazonOrderIdPattern = /^\d{3}-\d{7}-\d{7}$/;
  const exampleOrderIdPattern = /^ORDER-\d+$/i;
  const exampleCount = records.filter((record) => {
    const orderId = String(record && record.orderId ? record.orderId : "").trim();

    if (!orderId) {
      return false;
    }

    return exampleOrderIdPattern.test(orderId) && !amazonOrderIdPattern.test(orderId);
  }).length;

  return exampleCount >= Math.ceil(records.length * 0.8);
}
