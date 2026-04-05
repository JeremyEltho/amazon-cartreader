"use strict";

// ── DOM refs ─────────────────────────────────────────────────────────────────

const stateBadgeEl       = document.getElementById("state-badge");
const stateDetailEl      = document.getElementById("state-detail");
const ordersLinkEl       = document.getElementById("orders-link");
const onboardPanelEl     = document.getElementById("onboard-panel");
const scraperPanelEl     = document.getElementById("scraper-panel");
const scraperStatusEl    = document.getElementById("scraper-status");
const scraperCountEl     = document.getElementById("scraper-count");
const scrapeAllBtnEl     = document.getElementById("scrape-all-btn");
const scrapePageBtnEl    = document.getElementById("scrape-page-btn");
const buildBtnEl         = document.getElementById("build-btn");
const clearBtnEl         = document.getElementById("clear-btn");
const profilePanelEl     = document.getElementById("profile-panel");
const profileOrdersEl    = document.getElementById("profile-orders");
const profileUpdatedEl   = document.getElementById("profile-updated");
const ecoCo2El           = document.getElementById("eco-co2");
const ecoWasteEl         = document.getElementById("eco-waste");
const aiRecPanelEl       = document.getElementById("ai-rec-panel");
const aiRecTextEl        = document.getElementById("ai-rec-text");
const aiTipsListEl       = document.getElementById("ai-tips-list");
const aiRecLoadingEl     = document.getElementById("ai-rec-loading");
const profileSyncStatusEl = document.getElementById("profile-sync-status");
const manualPreferencesPanelEl = document.getElementById("manual-preferences-panel");
const manualPreferencesMissingEl = document.getElementById("manual-preferences-missing");
const manualSizeShoesEl = document.getElementById("manual-size-shoes");
const manualSizeShirtsEl = document.getElementById("manual-size-shirts");
const manualSizePantsEl = document.getElementById("manual-size-pants");
const manualSizeOuterwearEl = document.getElementById("manual-size-outerwear");
const manualTopColorsEl = document.getElementById("manual-top-colors");
const manualTopBrandsEl = document.getElementById("manual-top-brands");
const saveManualPrefsBtnEl = document.getElementById("save-manual-prefs-btn");
const manualPreferencesStatusEl = document.getElementById("manual-preferences-status");
const rescanBtnEl        = document.getElementById("rescan-btn");
const cartSectionEl      = document.getElementById("cart-section");
const ecoGradeBadgeEl    = document.getElementById("eco-grade-badge");
const cartStatusEl       = document.getElementById("cart-status");
const ecoCartWarningsEl  = document.getElementById("eco-cart-warnings");
const ecoWarningsListEl  = document.getElementById("eco-warnings-list");
const ecoTipEl           = document.getElementById("eco-tip");
const cartItemsEl        = document.getElementById("cart-items");

// ── Constants ────────────────────────────────────────────────────────────────

const STORAGE_KEYS = {
  preferredShoeSize: "preferredShoeSize",
  orderPreferenceProfile: "orderPreferenceProfile",
  scrapedOrdersBuffer: "scrapedOrdersBuffer",
  ecoStats: "ecoStats",
  manualPreferences: "manualPreferences"
};

const DEFAULT_SHOE_SIZE = "9";
const BACKGROUND_CRAWL_MAX_PAGES = 35;
const AMAZON_ORDERS_URL = "https://www.amazon.com/your-orders/orders";

// ── State ────────────────────────────────────────────────────────────────────

let currentProfile = null;
let currentEcoStats = null;
let currentScrapedOrders = [];
let isBackgroundCrawlInProgress = false;
let currentPreferredSize = DEFAULT_SHOE_SIZE;
let profileSyncMessage = "";
let manualPreferences = createEmptyManualPreferences();

// ── Init ─────────────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", init);

async function init() {
  scrapeAllBtnEl.addEventListener("click", handleScrapeAll);
  scrapePageBtnEl.addEventListener("click", handleScrapePage);
  buildBtnEl.addEventListener("click", handleBuild);
  clearBtnEl.addEventListener("click", handleClear);
  rescanBtnEl.addEventListener("click", handleRescan);
  saveManualPrefsBtnEl.addEventListener("click", handleSaveManualPreferences);
  chrome.runtime.onMessage.addListener(handleRuntimeMessage);

  const stored = await chrome.storage.local.get(Object.values(STORAGE_KEYS));

  currentPreferredSize = normalizeSize(stored[STORAGE_KEYS.preferredShoeSize]) || DEFAULT_SHOE_SIZE;
  currentScrapedOrders = Array.isArray(stored[STORAGE_KEYS.scrapedOrdersBuffer])
    ? stored[STORAGE_KEYS.scrapedOrdersBuffer]
    : [];
  currentProfile = isValidProfile(stored[STORAGE_KEYS.orderPreferenceProfile])
    ? stored[STORAGE_KEYS.orderPreferenceProfile]
    : null;
  currentEcoStats = stored[STORAGE_KEYS.ecoStats] || null;
  manualPreferences = normalizeManualPreferences(stored[STORAGE_KEYS.manualPreferences]);
  await syncProfileWithBackend();

  const tab = await getActiveTab();
  render(tab);
  await loadCart(tab);
}

// ── Render ───────────────────────────────────────────────────────────────────

function render(tab) {
  const onOrdersPage = tab && tab.url && isAmazonOrderHistoryUrl(tab.url);
  const hasScraped = currentScrapedOrders.length > 0;
  const hasProfile = Boolean(currentProfile);

  // Show profile panel if profile exists, else onboard
  onboardPanelEl.hidden = hasProfile;
  profilePanelEl.hidden = !hasProfile;

  if (!hasProfile) {
    // Onboard state
    if (onOrdersPage) {
      setStateBadge("idle", "orders page detected");
      stateDetailEl.textContent = "Click below to automatically scan all your order history pages.";
      ordersLinkEl.hidden = true;
    } else {
      setStateBadge("idle", "no profile yet");
      stateDetailEl.textContent = "Go to Amazon Orders to scan your history.";
      ordersLinkEl.hidden = false;
    }
    profileSyncStatusEl.hidden = true;
    profileSyncStatusEl.textContent = "";
    manualPreferencesPanelEl.hidden = true;
    manualPreferencesStatusEl.hidden = true;
    manualPreferencesStatusEl.textContent = "";
  } else {
    // Profile exists
    profileOrdersEl.textContent = currentProfile.orderCount || 0;
    profileUpdatedEl.textContent = formatDate(currentProfile.generatedAt);

    if (currentEcoStats) {
      ecoCo2El.textContent = `~${currentEcoStats.lifetimeCo2Kg} kg`;
      ecoWasteEl.textContent = currentEcoStats.returnCount > 0
        ? `~${currentEcoStats.returnWasteLbs} lbs`
        : "none";
    }

    profileSyncStatusEl.hidden = !profileSyncMessage;
    profileSyncStatusEl.textContent = profileSyncMessage;
    renderManualPreferencePrompt();
  }

  // Scraper panel: show on orders page OR if we have collected orders
  scraperPanelEl.hidden = !onOrdersPage && !hasScraped;

  if (!scraperPanelEl.hidden) {
    scrapeAllBtnEl.hidden = !onOrdersPage;
    scrapePageBtnEl.hidden = !onOrdersPage;
    scraperCountEl.hidden = !hasScraped;
    buildBtnEl.hidden = !hasScraped;
    clearBtnEl.hidden = !hasScraped;

    if (hasScraped) {
      const uniqueOrders = new Set(currentScrapedOrders.map((r) => r.orderId)).size;
      scraperCountEl.textContent = `${currentScrapedOrders.length} items across ${uniqueOrders} orders collected`;
    }

    if (!scraperStatusEl.textContent) {
      scraperStatusEl.textContent = onOrdersPage
        ? "Scan this page or all pages to build your eco profile."
        : "";
    }
  }
}

function renderEcoProfile() {
  if (!currentEcoStats) return;

  ecoCo2El.textContent = `~${currentEcoStats.lifetimeCo2Kg} kg`;
  ecoWasteEl.textContent = currentEcoStats.returnCount > 0
    ? `~${currentEcoStats.returnWasteLbs} lbs`
    : "none";
}

function setStateBadge(tone, label) {
  stateBadgeEl.className = `state-badge state-badge--${tone}`;
  stateBadgeEl.textContent = label;
}

// ── Cart ─────────────────────────────────────────────────────────────────────

async function loadCart(tab) {
  if (!tab || !tab.url || !isAmazonCartUrl(tab.url)) {
    cartSectionEl.hidden = true;
    return;
  }

  cartSectionEl.hidden = false;
  cartStatusEl.textContent = "Reading cart…";

  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => typeof window.__amazonCartReaderParse === "function"
        ? window.__amazonCartReaderParse()
        : { success: false, error: "Cart parser not loaded." }
    });

    const payload = results?.[0]?.result;

    if (!payload?.success || !payload.data) {
      cartStatusEl.textContent = payload?.error || "Could not read cart.";
      return;
    }

    await renderCart(payload.data);
  } catch (err) {
    cartStatusEl.textContent = err?.message || "Cart read failed.";
  }
}

async function renderCart(data) {
  const items = Array.isArray(data.items) ? data.items : [];

  if (!items.length) {
    cartStatusEl.textContent = "Cart is empty.";
    return;
  }

  cartStatusEl.textContent = "";

  // Eco cart score
  const ecoScore = window.EcoEngine?.scoreCart(items, currentEcoStats);

  if (ecoScore) {
    ecoGradeBadgeEl.textContent = `🌿 ${ecoScore.grade}`;
    ecoGradeBadgeEl.className = `eco-grade eco-grade--${ecoScore.grade}`;

    if (ecoScore.warnings.length) {
      ecoWarningsListEl.innerHTML = "";
      for (const w of ecoScore.warnings) {
        const li = document.createElement("li");
        li.textContent = w;
        ecoWarningsListEl.appendChild(li);
      }
      ecoTipEl.textContent = ecoScore.tip;
      ecoCartWarningsEl.hidden = false;
    }
  }

  // Cart items
  const profileForAnalysis = getProfileForAnalysis();
  const analyses = window.ReturnRiskEngine
    ? await window.ReturnRiskEngine.analyzeCartItems(items, profileForAnalysis, {})
    : [];
  const evaluatedItems = items.map((item, index) => evaluateCartItem(item, analyses[index]));
  cartItemsEl.innerHTML = "";
  for (const item of evaluatedItems) {
    cartItemsEl.appendChild(buildCartItemEl(item));
  }
  cartItemsEl.hidden = false;
}

function evaluateCartItem(item, analysis) {
  const finalRisk = analysis && analysis.final ? analysis.final : null;
  const summaryText = finalRisk && typeof finalRisk.summaryText === "string" && finalRisk.summaryText
    ? finalRisk.summaryText
    : finalRisk && typeof finalRisk.explanation === "string"
      ? finalRisk.explanation
    : "";
  const actionText = finalRisk && typeof finalRisk.actionText === "string"
    ? finalRisk.actionText
    : "";
  const isSizeMismatch = Boolean(
    finalRisk &&
    (
      finalRisk.primary_reason === "size_mismatch" ||
      finalRisk.recommended_action === "review_size" ||
      /\bsize mismatch\b/i.test(summaryText) ||
      (/\busual size\b/i.test(summaryText) && /\bselected size\b/i.test(summaryText))
    )
  );
  const warningText = isSizeMismatch
    ? (summaryText || "Possible size mismatch detected.")
    : "";
  const detailText = !isSizeMismatch ? summaryText : "";

  return {
    ...item,
    warningText,
    detailText,
    actionText,
    riskLabel: finalRisk ? finalRisk.label : "",
    accidentalLabel: finalRisk ? finalRisk.accidentalLabel : "",
    riskProbability: finalRisk ? finalRisk.return_probability : 0,
    accidentalProbability: finalRisk ? finalRisk.accidental_order_probability : 0,
    recommendation: finalRisk ? finalRisk.recommended_action : "keep",
    reason: finalRisk ? finalRisk.primary_reason : "none",
    explanation: summaryText,
    sustainabilityMessage: finalRisk ? finalRisk.sustainability_message : "",
    sustainability: finalRisk ? finalRisk.sustainability : null
  };
}

function buildCartItemEl(item) {
  const li = document.createElement("li");
  li.className = "cart-item";

  const title = document.createElement("p");
  title.className = "cart-item__title";
  title.textContent = item.title || "Unknown item";
  li.appendChild(title);

  const meta = document.createElement("div");
  meta.className = "cart-item__meta";
  if (item.priceText) meta.appendChild(makePill(item.priceText));
  if (item.quantityText) meta.appendChild(makePill(item.quantityText));
  if (item.sizeText) meta.appendChild(makePill(`Size: ${item.sizeText}`));
  if (item.warningText) meta.appendChild(makePill("⚠ Size mismatch", "warn"));
  if (item.riskLabel) meta.appendChild(makePill(item.riskLabel, item.riskProbability >= 0.7 ? "risk-high" : item.riskProbability >= 0.45 ? "risk-medium" : "risk-low"));
  if (item.accidentalLabel) meta.appendChild(makePill(item.accidentalLabel, "accidental"));
  if (item.sustainability && item.sustainability.scorePenalty > 0) {
    meta.appendChild(makePill(`Eco penalty: ${item.sustainability.scorePenalty}`));
  }
  li.appendChild(meta);

  if (item.warningText) {
    const warn = document.createElement("p");
    warn.className = "cart-item__warning";
    warn.textContent = item.warningText;
    li.appendChild(warn);
  }

  if (item.detailText) {
    const detail = document.createElement("p");
    detail.className = "cart-item__advice";
    detail.textContent = item.detailText;
    li.appendChild(detail);
  }

  if (item.actionText && item.actionText.trim().toLowerCase() !== (item.warningText || item.detailText || "").trim().toLowerCase()) {
    const advice = document.createElement("p");
    advice.className = "cart-item__advice";
    advice.textContent = `${toActionLabel(item.recommendation)}: ${item.actionText}`;
    li.appendChild(advice);
  }

  if (item.sustainabilityMessage) {
    const sustainability = document.createElement("p");
    sustainability.className = "cart-item__sustainability";
    sustainability.textContent = item.sustainabilityMessage;
    li.appendChild(sustainability);
  }

  return li;
}

function makePill(text, tone) {
  const span = document.createElement("span");
  span.className = tone ? `pill pill--${tone}` : "pill";
  span.textContent = text;
  return span;
}

// ── Scrape handlers ──────────────────────────────────────────────────────────

async function handleScrapeAll() {
  if (isBackgroundCrawlInProgress) return;

  const tab = await getActiveTab();
  const startUrl = tab?.url && isAmazonOrderHistoryUrl(tab.url) ? tab.url : AMAZON_ORDERS_URL;

  setScrapeBusy(true);
  setStateBadge("scanning", "scanning…");
  scraperStatusEl.textContent = "Starting background crawl across all order pages…";

  try {
    const response = await sendRuntimeMessage({ type: "crawlAmazonOrders", startUrl, maxPages: BACKGROUND_CRAWL_MAX_PAGES });

    if (!response?.success) {
      throw new Error(response?.error || "Crawl failed.");
    }

    const records = Array.isArray(response.records) ? response.records : [];
    currentScrapedOrders = mergeOrders(currentScrapedOrders, records);
    await chrome.storage.local.set({ [STORAGE_KEYS.scrapedOrdersBuffer]: currentScrapedOrders });
    await persistOrdersToBackend(records);

    const added = records.length;
    const pages = response.pagesVisited;
    scraperStatusEl.textContent = `Collected ${added} items from ${pages} page${pages === 1 ? "" : "s"}. Click Build to create your eco profile.`;

    render(tab);

    // Auto-build if we got records
    if (currentScrapedOrders.length) {
      await buildProfile(`Scanned ${pages} page${pages === 1 ? "" : "s"}, ${currentScrapedOrders.length} items indexed.`);
    }
  } catch (err) {
    scraperStatusEl.textContent = err?.message || "Crawl failed.";
    setStateBadge("error", "error");
  } finally {
    setScrapeBusy(false);
  }
}

async function handleScrapePage() {
  const tab = await getActiveTab();
  if (!tab?.id) return;

  setScrapeBusy(true);
  scraperStatusEl.textContent = "Scraping this page…";

  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["orders-scraper.js"] });

    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.__amazonOrdersScrapeCurrentPage()
    });

    const payload = results?.[0]?.result;

    if (!payload?.success || !payload.records?.length) {
      scraperStatusEl.textContent = payload?.error || "No orders found on this page.";
      return;
    }

    currentScrapedOrders = mergeOrders(currentScrapedOrders, payload.records);
    await chrome.storage.local.set({ [STORAGE_KEYS.scrapedOrdersBuffer]: currentScrapedOrders });
    await persistOrdersToBackend(payload.records);
    scraperStatusEl.textContent = `Collected ${payload.records.length} items from this page.`;
    render(tab);
  } catch (err) {
    scraperStatusEl.textContent = err?.message || "Scrape failed.";
  } finally {
    setScrapeBusy(false);
  }
}

async function handleBuild() {
  if (!currentScrapedOrders.length) return;
  await buildProfile(`Profile built from ${currentScrapedOrders.length} items.`);
}

async function handleClear() {
  currentScrapedOrders = [];
  await chrome.storage.local.remove(STORAGE_KEYS.scrapedOrdersBuffer);
  scraperStatusEl.textContent = "Cleared.";
  const tab = await getActiveTab();
  render(tab);
}

async function handleRescan() {
  currentProfile = null;
  currentEcoStats = null;
  currentScrapedOrders = [];
  manualPreferences = createEmptyManualPreferences();
  await chrome.storage.local.remove([
    STORAGE_KEYS.orderPreferenceProfile,
    STORAGE_KEYS.scrapedOrdersBuffer,
    STORAGE_KEYS.ecoStats,
    STORAGE_KEYS.manualPreferences
  ]);
  const tab = await getActiveTab();
  render(tab);
}

// ── Build profile ────────────────────────────────────────────────────────────

async function buildProfile(successDetail) {
  setStateBadge("scanning", "building profile…");
  scraperStatusEl.textContent = `Indexing ${currentScrapedOrders.length} items…`;

  currentProfile = window.AmazonOrderProfile.buildPreferenceProfile(currentScrapedOrders);
  currentEcoStats = window.EcoEngine.computeEcoStats(currentScrapedOrders);

  await chrome.storage.local.set({
    [STORAGE_KEYS.orderPreferenceProfile]: currentProfile,
    [STORAGE_KEYS.ecoStats]: currentEcoStats
  });

  const persisted = await persistProfileToBackend(currentProfile);
  profileSyncMessage = persisted
    ? "Profile synced to backend SQLite."
    : "Profile saved locally (backend optional/unavailable).";

  setStateBadge("ready", "profile ready");
  scraperStatusEl.textContent = successDetail || "Profile ready.";

  const tab = await getActiveTab();
  render(tab);
  renderEcoProfile();

  // Fetch Gemini recommendation
  await loadAiRecommendation();
}

async function handleSaveManualPreferences() {
  manualPreferences = normalizeManualPreferences({
    preferredSizesByCategory: {
      shoes: manualSizeShoesEl.value,
      shirts: manualSizeShirtsEl.value,
      pants: manualSizePantsEl.value,
      outerwear: manualSizeOuterwearEl.value
    },
    topColors: splitCsvList(manualTopColorsEl.value),
    topBrands: splitCsvList(manualTopBrandsEl.value)
  });

  const updates = {
    [STORAGE_KEYS.manualPreferences]: manualPreferences
  };

  if (manualPreferences.preferredSizesByCategory.shoes) {
    currentPreferredSize = manualPreferences.preferredSizesByCategory.shoes;
    updates[STORAGE_KEYS.preferredShoeSize] = currentPreferredSize;
  }

  await chrome.storage.local.set(updates);

  manualPreferencesStatusEl.hidden = false;
  manualPreferencesStatusEl.textContent = "Saved. These preferences now help cart risk analysis.";

  const tab = await getActiveTab();
  render(tab);

  if (tab && tab.url && isAmazonCartUrl(tab.url)) {
    await loadCart(tab);
  }
}

async function loadAiRecommendation() {
  if (!currentProfile || !currentEcoStats) return;

  aiRecLoadingEl.hidden = false;
  aiRecPanelEl.hidden = true;

  try {
    const rec = await window.EcoEngine.getAiRecommendation(currentProfile, currentEcoStats);

    if (!rec) return;

    aiRecTextEl.textContent = rec.summary || "";
    aiTipsListEl.innerHTML = "";

    for (const tip of (rec.tips || []).slice(0, 3)) {
      const li = document.createElement("li");
      li.textContent = tip;
      aiTipsListEl.appendChild(li);
    }

    aiRecPanelEl.hidden = false;
  } catch (_err) {
    // AI unavailable — show nothing, don't fake it
  } finally {
    aiRecLoadingEl.hidden = true;
  }
}

// ── Background crawl message handler ─────────────────────────────────────────

function handleRuntimeMessage(message) {
  if (!message || message.type !== "crawlAmazonOrdersProgress") return;

  const { status, detail, pagesVisited, recordsCollected } = message;

  if (status === "running") {
    scraperStatusEl.textContent = `Scanning page ${pagesVisited}… (${recordsCollected} items so far)`;
  } else if (status === "completed") {
    scraperStatusEl.textContent = detail || `Completed ${pagesVisited} pages.`;
  }
}

// ── Utility ──────────────────────────────────────────────────────────────────

function setScrapeBusy(busy) {
  isBackgroundCrawlInProgress = busy;
  scrapeAllBtnEl.disabled = busy;
  scrapePageBtnEl.disabled = busy;
  buildBtnEl.disabled = busy;
}

function mergeOrders(existing, incoming) {
  const merged = [...existing];
  const seen = new Set(existing.map((r) => `${r.orderId}::${r.asin || ""}::${r.productTitle}`));

  for (const r of incoming) {
    const key = `${r.orderId}::${r.asin || ""}::${r.productTitle}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(r);
  }

  return merged;
}

function isValidProfile(p) {
  return Boolean(p && typeof p === "object" && typeof p.orderCount === "number");
}

function normalizeSize(value) {
  if (!value) return "";
  return String(value).trim().replace(/^size\s*/i, "").replace(/\s+/g, " ").toLowerCase();
}

function isAmazonOrderHistoryUrl(url) {
  try {
    const p = new URL(url);
    const host = p.hostname;
    if (host !== "www.amazon.com" && host !== "amazon.com") return false;
    return p.pathname.startsWith("/your-orders") || p.pathname.startsWith("/gp/your-account") || p.pathname.startsWith("/gp/css/order-history");
  } catch { return false; }
}

function isAmazonCartUrl(url) {
  try {
    const p = new URL(url);
    const host = p.hostname;
    if (host !== "www.amazon.com" && host !== "amazon.com") return false;
    return p.pathname.startsWith("/gp/cart") || p.pathname.startsWith("/cart");
  } catch { return false; }
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function sendRuntimeMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      const err = chrome.runtime.lastError;
      if (err) { reject(new Error(err.message)); return; }
      resolve(response);
    });
  });
}

function formatDate(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  } catch { return ""; }
}

function toActionLabel(action) {
  const labels = {
    keep: "Looks intentional",
    review_size: "Review size",
    compare_with_past_purchase: "Compare with past purchases",
    confirm_order: "Confirm this is intentional",
    remove_duplicate: "Remove duplicate",
    switch_variant: "Switch to preferred variant"
  };

  return labels[action] || "Review item";
}

function renderManualPreferencePrompt() {
  const profileForPrompt = getProfileForAnalysis();
  const missing = getMissingPreferenceFields(profileForPrompt);

  const profileSizes = currentProfile && currentProfile.topSizesByCategory ? currentProfile.topSizesByCategory : {};
  const profileTopValue = (category) => {
    const entries = profileSizes[category];
    return Array.isArray(entries) && entries.length && entries[0].value ? entries[0].value : "";
  };
  const profileColors = currentProfile && Array.isArray(currentProfile.topColors)
    ? currentProfile.topColors.map((e) => (e && e.value ? e.value : e)).filter(Boolean).slice(0, 5)
    : [];
  const profileBrands = currentProfile && Array.isArray(currentProfile.topBrands)
    ? currentProfile.topBrands.map((e) => (e && e.value ? e.value : e)).filter(Boolean).slice(0, 5)
    : [];

  manualSizeShoesEl.value = manualPreferences.preferredSizesByCategory.shoes || profileTopValue("shoes");
  manualSizeShirtsEl.value = manualPreferences.preferredSizesByCategory.shirts || profileTopValue("shirts");
  manualSizePantsEl.value = manualPreferences.preferredSizesByCategory.pants || profileTopValue("pants");
  manualSizeOuterwearEl.value = manualPreferences.preferredSizesByCategory.outerwear || profileTopValue("outerwear");
  manualTopColorsEl.value = manualPreferences.topColors.length
    ? manualPreferences.topColors.join(", ")
    : profileColors.join(", ");
  manualTopBrandsEl.value = manualPreferences.topBrands.length
    ? manualPreferences.topBrands.join(", ")
    : profileBrands.join(", ");

  if (!missing.length) {
    manualPreferencesPanelEl.hidden = true;
    return;
  }

  manualPreferencesPanelEl.hidden = false;
  manualPreferencesMissingEl.textContent = `Missing from order history: ${missing.join(", ")}. Add a quick hint to improve cart warnings.`;
}

function getMissingPreferenceFields(profile) {
  const missing = [];
  const sizes = profile && profile.topSizesByCategory ? profile.topSizesByCategory : {};

  for (const category of ["shoes", "shirts", "pants", "outerwear"]) {
    if (!Array.isArray(sizes[category]) || !sizes[category].length || !sizes[category][0].value) {
      missing.push(`${category} size`);
    }
  }

  if (!Array.isArray(profile && profile.topColors) || !profile.topColors.length) {
    missing.push("color preference");
  }

  if (!Array.isArray(profile && profile.topBrands) || !profile.topBrands.length) {
    missing.push("brand preference");
  }

  return missing;
}

function getProfileForAnalysis() {
  const base = currentProfile && typeof currentProfile === "object" ? currentProfile : {};
  const merged = {
    ...base,
    topSizesByCategory: { ...(base.topSizesByCategory || {}) },
    topColors: Array.isArray(base.topColors) ? [...base.topColors] : [],
    topBrands: Array.isArray(base.topBrands) ? [...base.topBrands] : []
  };

  const manualSizes = manualPreferences.preferredSizesByCategory || {};
  for (const [category, sizeValue] of Object.entries(manualSizes)) {
    if (!sizeValue) {
      continue;
    }

    merged.topSizesByCategory[category] = [{ value: normalizeSize(sizeValue), count: 999 }];
  }

  if (manualPreferences.topColors.length) {
    merged.topColors = mergeManualTopEntries(manualPreferences.topColors, merged.topColors);
  }

  if (manualPreferences.topBrands.length) {
    merged.topBrands = mergeManualTopEntries(manualPreferences.topBrands, merged.topBrands);
  }

  return merged;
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

function splitCsvList(value) {
  return String(value || "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 6);
}

function createEmptyManualPreferences() {
  return {
    preferredSizesByCategory: {
      shoes: "",
      shirts: "",
      pants: "",
      outerwear: ""
    },
    topColors: [],
    topBrands: []
  };
}

function normalizeManualPreferences(value) {
  const empty = createEmptyManualPreferences();
  const input = value && typeof value === "object" ? value : {};
  const sizes = input.preferredSizesByCategory && typeof input.preferredSizesByCategory === "object"
    ? input.preferredSizesByCategory
    : {};

  return {
    preferredSizesByCategory: {
      shoes: normalizeSize(sizes.shoes || empty.preferredSizesByCategory.shoes),
      shirts: normalizeSize(sizes.shirts || empty.preferredSizesByCategory.shirts),
      pants: normalizeSize(sizes.pants || empty.preferredSizesByCategory.pants),
      outerwear: normalizeSize(sizes.outerwear || empty.preferredSizesByCategory.outerwear)
    },
    topColors: splitCsvList(Array.isArray(input.topColors) ? input.topColors.join(",") : input.topColors || ""),
    topBrands: splitCsvList(Array.isArray(input.topBrands) ? input.topBrands.join(",") : input.topBrands || "")
  };
}

async function syncProfileWithBackend() {
  if (!window.AmazonOrderProfile || typeof window.AmazonOrderProfile.fetchStoredPreferenceProfile !== "function") {
    return;
  }

  try {
    const response = await window.AmazonOrderProfile.fetchStoredPreferenceProfile();
    const backendProfile = response && response.profile ? response.profile : null;

    if (!isValidProfile(backendProfile)) {
      return;
    }

    if (!currentProfile || isProfileNewer(backendProfile, currentProfile)) {
      currentProfile = backendProfile;
      await chrome.storage.local.set({ [STORAGE_KEYS.orderPreferenceProfile]: currentProfile });
      profileSyncMessage = "Loaded latest profile from backend.";
      return;
    }

    if (isProfileNewer(currentProfile, backendProfile)) {
      const persisted = await persistProfileToBackend(currentProfile);
      if (persisted) {
        profileSyncMessage = "Updated backend profile to latest local version.";
      }
      return;
    }

    profileSyncMessage = "Local and backend profiles are in sync.";
  } catch (_error) {
    if (currentProfile) {
      profileSyncMessage = "Using local profile (backend unavailable).";
    }
  }
}

function isProfileNewer(left, right) {
  const leftTs = Date.parse(left && left.generatedAt ? left.generatedAt : "") || 0;
  const rightTs = Date.parse(right && right.generatedAt ? right.generatedAt : "") || 0;
  return leftTs > rightTs;
}

async function persistProfileToBackend(profile) {
  if (!window.AmazonOrderProfile || typeof window.AmazonOrderProfile.persistPreferenceProfile !== "function") {
    return false;
  }

  try {
    await window.AmazonOrderProfile.persistPreferenceProfile(profile, { source: "popup" });
    return true;
  } catch (_error) {
    return false;
  }
}

async function persistOrdersToBackend(records) {
  if (!Array.isArray(records) || !records.length) {
    return false;
  }

  if (!window.AmazonOrderProfile || typeof window.AmazonOrderProfile.persistImportedOrderHistory !== "function") {
    return false;
  }

  try {
    await window.AmazonOrderProfile.persistImportedOrderHistory(records, { source: "popup-scrape" });
    return true;
  } catch (_error) {
    return false;
  }
}
