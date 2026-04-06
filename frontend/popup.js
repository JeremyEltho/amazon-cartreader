"use strict";

// ── DOM refs ─────────────────────────────────────────────────────────────────

const stateBadgeEl       = document.getElementById("state-badge");
const stateDetailEl      = document.getElementById("state-detail");
const ordersLinkEl       = document.getElementById("orders-link");
const ordersQuickLinkEl  = document.getElementById("link-orders");
const onboardPanelEl     = document.getElementById("onboard-panel");
const scraperPanelEl     = document.getElementById("scraper-panel");
const scraperStatusEl    = document.getElementById("scraper-status");
const scraperCountEl     = document.getElementById("scraper-count");
const scrapeAllBtnEl     = document.getElementById("scrape-all-btn");
const scrapeViewAllBtnEl = document.getElementById("scrape-view-all-btn");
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
const aiRecErrorEl       = document.getElementById("ai-rec-error");
const profileSyncStatusEl = document.getElementById("profile-sync-status");
const ordersSyncStatusEl = document.getElementById("orders-sync-status");
const ecoInsightsEl      = document.getElementById("eco-insights");
const ecoCategoryListEl  = document.getElementById("eco-category-list");
const ecoMonthlyListEl   = document.getElementById("eco-monthly-list");
const exportDataBtnEl    = document.getElementById("export-data-btn");
const importDataTriggerEl = document.getElementById("import-data-trigger");
const importDataInputEl  = document.getElementById("import-data-input");
const dataPortabilityStatusEl = document.getElementById("data-portability-status");
const manualPreferencesWrapEl = document.getElementById("manual-preferences-wrap");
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
const backendStatusEl    = document.getElementById("backend-status");
const personalityLabelEl = document.getElementById("personality-label");
const profileGlanceEl    = document.getElementById("profile-glance");
const ecoReturnRateEl    = document.getElementById("eco-return-rate");
const ecoEquivalentsEl   = document.getElementById("eco-equivalents");
const bestReturnCategoryEl = document.getElementById("best-return-category");
const recentBuysEl       = document.getElementById("recent-buys");
const recentBuysListEl   = document.getElementById("recent-buys-list");
const ecoInsightsWrapEl  = document.getElementById("eco-insights-wrap");
const copySummaryBtnEl   = document.getElementById("copy-summary-btn");
const cartVsHistoryEl    = document.getElementById("cart-vs-history");
const profileRelativeEl  = document.getElementById("profile-relative");
const darkModeToggleEl   = document.getElementById("dark-mode-toggle");
const impactSavedBlockEl = document.getElementById("impact-saved-block");
const impactSavedLineEl  = document.getElementById("impact-saved-line");
const efficacyLineEl     = document.getElementById("efficacy-line");
const buyNextButtonsEl   = document.getElementById("buy-next-buttons");
const buyNextSearchInputEl = document.getElementById("buy-next-search-input");
const buyNextSearchBtnEl = document.getElementById("buy-next-search-btn");

// ── Constants ────────────────────────────────────────────────────────────────

const STORAGE_KEYS = {
  preferredShoeSize: "preferredShoeSize",
  orderPreferenceProfile: "orderPreferenceProfile",
  scrapedOrdersBuffer: "scrapedOrdersBuffer",
  ecoStats: "ecoStats",
  manualPreferences: "manualPreferences",
  darkModeUi: "darkModeUi",
  intentCartImpactStats: "intentCartImpactStats",
  intentCartEfficacy: "intentCartEfficacy"
};

const HEALTH_ENDPOINTS = [
  "http://localhost:3000/api/health",
  "http://127.0.0.1:3000/api/health",
  "http://localhost:3001/api/health",
  "http://127.0.0.1:3001/api/health"
];

/** ~kg CO₂ absorbed per tree per year (order-of-magnitude for copy only). */
const TREE_CO2_KG_PER_YEAR = 22;

const DEFAULT_SHOE_SIZE = "9";
/** Per calendar year when using full-year filters (background caps at 80). */
const BACKGROUND_CRAWL_MAX_PAGES = 80;
/** Earliest year included in "scan all" profile builds (Amazon year filters, not 3‑month view). */
const PROFILE_SCRAPE_START_YEAR = 2025;

/**
 * Calendar years to crawl (newest first): from current year down through PROFILE_SCRAPE_START_YEAR.
 * Before 2025, falls back to the current year only so the scraper still runs.
 */
function getProfileScrapeYears() {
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

function getAmazonOrdersUrlForYear(year) {
  const u = new URL("https://www.amazon.com/your-orders/orders");
  u.searchParams.set("orderFilter", `year-${year}`);
  return u.toString();
}

function applyAmazonOrderLinkHrefs() {
  const href = getAmazonOrdersUrlForYear(new Date().getFullYear());
  ordersLinkEl.href = href;
  if (ordersQuickLinkEl) ordersQuickLinkEl.href = href;
}

// ── State ────────────────────────────────────────────────────────────────────

let currentProfile = null;
let currentEcoStats = null;
let currentScrapedOrders = [];
let isBackgroundCrawlInProgress = false;
let currentPreferredSize = DEFAULT_SHOE_SIZE;
let profileSyncMessage = "";
let ordersSyncMessage = "";
let manualPreferences = createEmptyManualPreferences();

// ── Init ─────────────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", init);

async function init() {
  applyAmazonOrderLinkHrefs();
  scrapeAllBtnEl.addEventListener("click", handleScrapeAll);
  if (scrapeViewAllBtnEl) scrapeViewAllBtnEl.addEventListener("click", handleScrapeThisViewAllPages);
  scrapePageBtnEl.addEventListener("click", handleScrapePage);
  buildBtnEl.addEventListener("click", handleBuild);
  clearBtnEl.addEventListener("click", handleClear);
  rescanBtnEl.addEventListener("click", handleRescan);
  saveManualPrefsBtnEl.addEventListener("click", handleSaveManualPreferences);
  exportDataBtnEl.addEventListener("click", handleExportData);
  importDataTriggerEl.addEventListener("click", () => importDataInputEl.click());
  importDataInputEl.addEventListener("change", handleImportData);
  copySummaryBtnEl.addEventListener("click", handleCopySummary);
  darkModeToggleEl.addEventListener("click", toggleDarkMode);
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
  applyDarkModeClass(Boolean(stored[STORAGE_KEYS.darkModeUi]));
  await syncProfileWithBackend();
  await refreshBackendStatus();

  if (buyNextSearchBtnEl && buyNextSearchInputEl) {
    buyNextSearchBtnEl.addEventListener("click", handleBuyNextSearch);
    buyNextSearchInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") handleBuyNextSearch();
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.intentCartImpactStats || changes.intentCartEfficacy) {
      renderImpactAndEfficacyFromStorage();
    }
  });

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
    ordersSyncStatusEl.hidden = true;
    ordersSyncStatusEl.textContent = "";
    aiRecErrorEl.hidden = true;
    aiRecErrorEl.textContent = "";
    manualPreferencesPanelEl.hidden = true;
    manualPreferencesStatusEl.hidden = true;
    manualPreferencesStatusEl.textContent = "";
    profileRelativeEl.textContent = "";
  } else {
    // Profile exists
    profileOrdersEl.textContent = currentProfile.orderCount || 0;
    profileUpdatedEl.textContent = formatDate(currentProfile.generatedAt);
    profileRelativeEl.textContent = formatRelativeTime(currentProfile.generatedAt);

    if (currentEcoStats) {
      ecoCo2El.textContent = `~${currentEcoStats.lifetimeCo2Kg} kg`;
      ecoWasteEl.textContent = currentEcoStats.returnCount > 0
        ? `~${currentEcoStats.returnWasteLbs} lbs`
        : "none";
      const rr = currentEcoStats.returnRate;
      ecoReturnRateEl.textContent = typeof rr === "number"
        ? `Return rate: ${Math.round(rr * 100)}% of item lines`
        : "";
    } else {
      ecoReturnRateEl.textContent = "";
    }

    profileSyncStatusEl.hidden = !profileSyncMessage;
    profileSyncStatusEl.textContent = profileSyncMessage;
    ordersSyncStatusEl.hidden = !ordersSyncMessage;
    ordersSyncStatusEl.textContent = ordersSyncMessage;
    renderProfileExtras();
    renderEcoInsights();
    renderManualPreferencePrompt();
  }

  renderImpactAndEfficacyFromStorage();
  if (hasProfile) {
    renderBuyNext();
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
  const rr = currentEcoStats.returnRate;
  ecoReturnRateEl.textContent = typeof rr === "number"
    ? `Return rate: ${Math.round(rr * 100)}% of item lines`
    : "";
  renderProfileExtras();
  renderEcoInsights();
}

function renderProfileExtras() {
  if (!currentProfile || !currentEcoStats) {
    personalityLabelEl.hidden = true;
    profileGlanceEl.hidden = true;
    ecoEquivalentsEl.textContent = "";
    bestReturnCategoryEl.textContent = "";
    recentBuysEl.hidden = true;
    return;
  }

  const personality = deriveShoppingPersonality(currentProfile);
  personalityLabelEl.textContent = personality;
  personalityLabelEl.hidden = !personality;

  profileGlanceEl.innerHTML = "";
  const anchors = buildPersonalAnchorLines(currentProfile);
  for (const line of anchors) {
    const p = document.createElement("p");
    p.className = "profile-glance__anchor";
    p.textContent = line;
    profileGlanceEl.appendChild(p);
  }
  const brands = (currentProfile.topBrands || []).slice(0, 3);
  const colors = (currentProfile.topColors || []).slice(0, 3);
  for (const b of brands) {
    const v = b && b.value ? b.value : "";
    if (!v) continue;
    profileGlanceEl.appendChild(makeGlancePill(v));
  }
  for (const c of colors) {
    const v = c && c.value ? c.value : "";
    if (!v) continue;
    profileGlanceEl.appendChild(makeGlancePill(v));
  }
  profileGlanceEl.hidden = profileGlanceEl.childElementCount === 0;

  const kg = currentEcoStats.lifetimeCo2Kg;
  const miles = Math.round(kg * 2.5);
  const treeYears = kg > 0 ? (kg / TREE_CO2_KG_PER_YEAR).toFixed(1) : "0";
  ecoEquivalentsEl.textContent = `Rough estimates: ~${miles} mi driving equivalent · ~${treeYears} tree-years CO₂ uptake (order-of-magnitude only).`;

  const best = deriveBestReturnCategory(currentEcoStats);
  bestReturnCategoryEl.textContent = best
    ? `Lowest return rate: ${best.category} (${Math.round(best.rate * 100)}%)`
    : "";

  renderRecentBuysSnippet();
  renderMonthOverMonthHint();
}

function makeGlancePill(text) {
  const span = document.createElement("span");
  span.className = "pill-glance";
  span.textContent = text;
  return span;
}

function formatCartAnchorHint(item, profile) {
  if (!profile || typeof profile !== "object") return "";
  const blob = `${item && item.title ? item.title : ""} ${item && item.variationText ? item.variationText : ""}`;
  const t = blob.toLowerCase();
  const sizes = profile.topSizesByCategory || {};
  if (/\b(shoe|sneaker|boot|boots|sandal|sandals)\b/i.test(t) && sizes.shoes && sizes.shoes[0] && sizes.shoes[0].value) {
    return `You usually buy size ${sizes.shoes[0].value} (shoes).`;
  }
  if (/\b(shirt|tee|t-shirt|hoodie|polo|top|crewneck)\b/i.test(t) && sizes.shirts && sizes.shirts[0] && sizes.shirts[0].value) {
    return `You usually buy shirt size ${sizes.shirts[0].value}.`;
  }
  const lines = buildPersonalAnchorLines(profile);
  return lines[0] || "";
}

function buildPersonalAnchorLines(profile) {
  if (!profile || typeof profile !== "object") return [];
  const out = [];
  const sizes = profile.topSizesByCategory || {};
  if (Array.isArray(sizes.shoes) && sizes.shoes[0] && sizes.shoes[0].value) {
    out.push(`You usually buy shoe size ${sizes.shoes[0].value}.`);
  }
  if (Array.isArray(sizes.shirts) && sizes.shirts[0] && sizes.shirts[0].value) {
    out.push(`You often buy shirt size ${sizes.shirts[0].value}.`);
  }
  const colors = profile.topColors || [];
  if (colors[0] && colors[0].value) {
    out.push(`You often buy ${colors[0].value} in apparel or tops.`);
  }
  const repeats = profile.repeatPurchasePatterns || [];
  if (repeats[0] && (repeats[0].title || repeats[0].signature)) {
    const t = String(repeats[0].title || repeats[0].signature || "").trim();
    if (t) out.push(`You bought something like “${t.slice(0, 72)}${t.length > 72 ? "…" : ""}” before.`);
  }
  return out.slice(0, 4);
}

function mondayStartMs() {
  const d = new Date();
  const day = d.getDay();
  const diff = (day + 6) % 7;
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - diff);
  return d.getTime();
}

function ensureImpactWeek(stats) {
  const start = mondayStartMs();
  const s = stats && typeof stats === "object" ? stats : {};
  if (s.weekStartMs !== start) {
    return { returnsAvoided: 0, co2KgSaved: 0, shipmentsPrevented: 0, weekStartMs: start };
  }
  return {
    returnsAvoided: Number(s.returnsAvoided) || 0,
    co2KgSaved: Number(s.co2KgSaved) || 0,
    shipmentsPrevented: Number(s.shipmentsPrevented) || 0,
    weekStartMs: s.weekStartMs || start
  };
}

async function renderImpactAndEfficacyFromStorage() {
  if (!impactSavedBlockEl || !impactSavedLineEl || !efficacyLineEl) return;

  const raw = await chrome.storage.local.get(["intentCartImpactStats", "intentCartEfficacy"]);
  const impact = ensureImpactWeek(raw.intentCartImpactStats);
  const eff = raw.intentCartEfficacy && typeof raw.intentCartEfficacy === "object"
    ? raw.intentCartEfficacy
    : {};

  const hasImpact = impact.returnsAvoided > 0 || impact.co2KgSaved > 0 || impact.shipmentsPrevented > 0;
  impactSavedBlockEl.hidden = !hasImpact;
  if (hasImpact) {
    const r = Math.round(impact.returnsAvoided * 10) / 10;
    const c = Math.round(impact.co2KgSaved * 10) / 10;
    const z = Math.round(impact.shipmentsPrevented * 10) / 10;
    impactSavedLineEl.textContent =
      `You likely avoided ${r} return(s), saved ~${c} kg CO₂e, and prevented ~${z} extra shipment leg(s) — local estimate only.`;
  }

  const shown = Number(eff.warningsShown) || 0;
  const actions = (Number(eff.removedAfterWarning) || 0) + (Number(eff.variantChangedAfterWarning) || 0);
  efficacyLineEl.hidden = shown < 1 && actions < 1;
  if (!efficacyLineEl.hidden) {
    const pct = shown > 0 ? Math.min(100, Math.round((actions / shown) * 100)) : 0;
    efficacyLineEl.textContent =
      shown > 0
        ? `Actions taken on ${pct}% of warned lines (shown: ${shown}, attributed actions: ${actions}).`
        : `Attributed actions from warnings: ${actions}.`;
  }
}

function amazonSearchUrl(query) {
  const u = new URL("https://www.amazon.com/s");
  u.searchParams.set("k", query);
  return u.toString();
}

function renderBuyNext() {
  if (!buyNextButtonsEl || !currentProfile) return;

  buyNextButtonsEl.innerHTML = "";
  const topCat = currentProfile.topCategories && currentProfile.topCategories[0]
    ? String(currentProfile.topCategories[0].value || "").toLowerCase()
    : "";
  const color = currentProfile.topColors && currentProfile.topColors[0]
    ? String(currentProfile.topColors[0].value || "").trim()
    : "";

  const queries = [];
  if (topCat && color) queries.push({ label: "Similar to your style", q: `${color} ${topCat} sustainable` });
  if (topCat) queries.push({ label: "Restock category", q: `best rated ${topCat}` });
  if (color) queries.push({ label: "Favorite color picks", q: `${color} essentials` });
  queries.push({ label: "Low-waste household", q: "refillable household essentials" });

  const seen = new Set();
  for (const row of queries) {
    if (!row.q || seen.has(row.q)) continue;
    seen.add(row.q);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn--secondary buy-next__btn";
    btn.textContent = row.label;
    btn.addEventListener("click", () => {
      chrome.tabs.create({ url: amazonSearchUrl(row.q) });
    });
    buyNextButtonsEl.appendChild(btn);
    if (buyNextButtonsEl.childElementCount >= 5) break;
  }
}

function handleBuyNextSearch() {
  const q = buyNextSearchInputEl && buyNextSearchInputEl.value
    ? buyNextSearchInputEl.value.trim()
    : "";
  if (!q) return;
  chrome.tabs.create({ url: amazonSearchUrl(q) });
}

function deriveShoppingPersonality(profile) {
  const cats = Array.isArray(profile.topCategories) ? profile.topCategories : [];
  if (!cats.length) return "";

  const top = cats[0] && cats[0].value ? String(cats[0].value).toLowerCase() : "";
  const second = cats[1] && cats[1].value ? String(cats[1].value).toLowerCase() : "";
  const c0 = cats[0].count || 0;
  const c1 = cats[1] ? cats[1].count || 0 : 0;

  if (top && c0 > (c1 || 0) * 2) {
    if (top.includes("apparel") || top.includes("shoe")) return "Mostly fashion & footwear";
    if (top.includes("electronic")) return "Tech-heavy shopper";
    if (top.includes("book")) return "Lots of reading";
    if (top.includes("grocery") || top.includes("beverage")) return "Pantry & drinks focused";
    return `Mostly ${top}`;
  }

  if (top && second && top !== second) {
    return "Mixed cart — varied categories";
  }

  return "Balanced categories";
}

function deriveBestReturnCategory(ecoStats) {
  const rates = ecoStats && ecoStats.returnRateByCategory;
  if (!rates || typeof rates !== "object") return null;

  let bestCat = null;
  let bestRate = 2;

  for (const [cat, rate] of Object.entries(rates)) {
    if (typeof rate !== "number") continue;
    const total = ecoStats.categoryBreakdown && ecoStats.categoryBreakdown.find((r) => r.category === cat);
    const n = total && total.count ? total.count : 0;
    if (n < 2) continue;
    if (rate < bestRate) {
      bestRate = rate;
      bestCat = cat;
    }
  }

  if (bestCat == null) return null;
  return { category: bestCat, rate: bestRate };
}

function renderRecentBuysSnippet() {
  const recent = currentProfile && Array.isArray(currentProfile.recentPurchases)
    ? currentProfile.recentPurchases
    : [];

  if (!recent.length) {
    recentBuysEl.hidden = true;
    return;
  }

  recentBuysEl.hidden = false;
  recentBuysListEl.innerHTML = "";
  for (const row of recent.slice(0, 3)) {
    const li = document.createElement("li");
    li.textContent = row.title || row.signature || "Item";
    recentBuysListEl.appendChild(li);
  }
}

function renderMonthOverMonthHint() {
  const monthly = currentEcoStats && Array.isArray(currentEcoStats.monthlyCo2ByMonth)
    ? currentEcoStats.monthlyCo2ByMonth
    : [];

  if (monthly.length < 2) return;

  const a = monthly[0];
  const b = monthly[1];
  if (!a || !b || !a.co2Kg || !b.co2Kg) return;

  const delta = a.co2Kg - b.co2Kg;
  const pct = b.co2Kg > 0 ? Math.round((delta / b.co2Kg) * 100) : 0;
  const line = delta <= 0
    ? `Recent month CO₂ estimate is ${Math.abs(pct)}% lower than prior month.`
    : `Recent month CO₂ estimate is ${pct}% higher than prior month.`;

  if (ecoEquivalentsEl.textContent) {
    ecoEquivalentsEl.textContent += ` ${line}`;
  }
}

function formatRelativeTime(iso) {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!t) return "";
  const diff = Date.now() - t;
  const days = Math.floor(diff / (86400000));
  if (days <= 0) return "· updated today";
  if (days === 1) return "· updated 1d ago";
  if (days < 14) return `· updated ${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 8) return `· updated ${weeks}w ago`;
  return "";
}

async function refreshBackendStatus() {
  if (!backendStatusEl) return;
  backendStatusEl.textContent = "…";
  backendStatusEl.className = "backend-status";

  for (const url of HEALTH_ENDPOINTS) {
    try {
      const controller = new AbortController();
      const id = setTimeout(() => controller.abort(), 1800);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(id);
      if (res.ok) {
        backendStatusEl.textContent = "Backend";
        backendStatusEl.title = "Local backend reachable";
        return;
      }
    } catch (_e) {
      // try next
    }
  }

  backendStatusEl.textContent = "Offline";
  backendStatusEl.className = "backend-status backend-status--offline";
  backendStatusEl.title = "Start npm start in amazon-cartreader";
}

function applyDarkModeClass(enabled) {
  document.documentElement.classList.toggle("dark", enabled);
  darkModeToggleEl.setAttribute("aria-pressed", enabled ? "true" : "false");
  darkModeToggleEl.textContent = enabled ? "Light" : "Dark";
}

async function toggleDarkMode() {
  const next = !document.documentElement.classList.contains("dark");
  applyDarkModeClass(next);
  await chrome.storage.local.set({ [STORAGE_KEYS.darkModeUi]: next });
}

async function handleCopySummary() {
  const lines = ["IntentCart — eco summary"];
  if (currentEcoStats) {
    lines.push(`Lifetime CO₂e (est.): ~${currentEcoStats.lifetimeCo2Kg} kg`);
    lines.push(`Returns: ${currentEcoStats.returnCount} item lines (${Math.round((currentEcoStats.returnRate || 0) * 100)}%)`);
  }
  if (currentProfile) {
    lines.push(`Orders indexed: ${currentProfile.orderCount || 0}`);
  }

  try {
    await navigator.clipboard.writeText(lines.join("\n"));
    dataPortabilityStatusEl.hidden = false;
    dataPortabilityStatusEl.textContent = "Summary copied to clipboard.";
  } catch (_e) {
    dataPortabilityStatusEl.hidden = false;
    dataPortabilityStatusEl.textContent = "Could not copy — select and copy manually.";
  }
}

function setCartRiskBadgeFromItems(evaluatedItems) {
  const hasHigh = Array.isArray(evaluatedItems) && evaluatedItems.some(
    (it) => Number(it.riskProbability) >= 0.7
  );
  chrome.runtime.sendMessage({
    type: "setCartRiskBadge",
    text: hasHigh ? "!" : "",
    color: "#b91c1c"
  }).catch(() => {});
}

function renderEcoInsights() {
  if (!ecoCategoryListEl || !ecoMonthlyListEl) {
    return;
  }

  if (!currentEcoStats || !Array.isArray(currentEcoStats.categoryBreakdown)) {
    if (ecoInsightsWrapEl) ecoInsightsWrapEl.hidden = true;
    ecoCategoryListEl.innerHTML = "";
    ecoMonthlyListEl.innerHTML = "";
    return;
  }

  if (ecoInsightsWrapEl) ecoInsightsWrapEl.hidden = false;

  const topCats = currentEcoStats.categoryBreakdown.slice(0, 5);
  const maxCo2 = topCats.length ? Math.max(...topCats.map((c) => c.co2Kg || 0), 1) : 1;

  ecoCategoryListEl.innerHTML = "";
  for (const row of topCats) {
    const li = document.createElement("li");
    const label = document.createElement("span");
    label.className = "eco-insights__cat";
    label.textContent = row.category || "other";
    const barWrap = document.createElement("div");
    barWrap.className = "eco-insights__bar";
    const fill = document.createElement("div");
    fill.className = "eco-insights__bar-fill";
    fill.style.width = `${Math.round((row.co2Kg / maxCo2) * 100)}%`;
    barWrap.appendChild(fill);
    const val = document.createElement("span");
    val.className = "eco-insights__val";
    val.textContent = `~${row.co2Kg} kg`;
    li.appendChild(label);
    li.appendChild(barWrap);
    li.appendChild(val);
    ecoCategoryListEl.appendChild(li);
  }

  ecoMonthlyListEl.innerHTML = "";
  const monthly = Array.isArray(currentEcoStats.monthlyCo2ByMonth)
    ? currentEcoStats.monthlyCo2ByMonth.slice(0, 6)
    : [];

  if (!monthly.length) {
    const li = document.createElement("li");
    li.textContent = "No dated orders in scan (add order dates for a monthly trend).";
    ecoMonthlyListEl.appendChild(li);
  } else {
    const maxM = Math.max(...monthly.map((m) => m.co2Kg || 0), 1);
    for (const row of monthly) {
      const li = document.createElement("li");
      const label = document.createElement("span");
      label.className = "eco-insights__cat";
      label.textContent = row.month;
      const barWrap = document.createElement("div");
      barWrap.className = "eco-insights__bar";
      const fill = document.createElement("div");
      fill.className = "eco-insights__bar-fill";
      fill.style.width = `${Math.round((row.co2Kg / maxM) * 100)}%`;
      barWrap.appendChild(fill);
      const val = document.createElement("span");
      val.className = "eco-insights__val";
      val.textContent = `~${row.co2Kg} kg`;
      li.appendChild(label);
      li.appendChild(barWrap);
      li.appendChild(val);
      ecoMonthlyListEl.appendChild(li);
    }
  }
}

function setStateBadge(tone, label) {
  stateBadgeEl.className = `state-badge state-badge--${tone}`;
  stateBadgeEl.textContent = label;
}

// ── Cart ─────────────────────────────────────────────────────────────────────

async function loadCart(tab) {
  if (!tab || !tab.url || !isAmazonCartUrl(tab.url)) {
    cartSectionEl.hidden = true;
    chrome.runtime.sendMessage({ type: "clearCartRiskBadge" }).catch(() => {});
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
    setCartRiskBadgeFromItems([]);
    return;
  }

  cartStatusEl.textContent = "";

  // Eco cart score
  const ecoScore = window.EcoEngine?.scoreCart(items, currentEcoStats);

  if (ecoScore) {
    ecoGradeBadgeEl.textContent = ecoScore.grade;
    ecoGradeBadgeEl.className = `eco-grade eco-grade--${ecoScore.grade}`;

    if (currentEcoStats && currentEcoStats.totalItems > 0) {
      const meanPerItem = currentEcoStats.lifetimeCo2Kg / currentEcoStats.totalItems;
      const expected = meanPerItem * items.length;
      const cartCo2 = ecoScore.co2EstKg;
      const ratio = expected > 0 ? cartCo2 / expected : 1;
      if (ratio > 1.2) {
        cartVsHistoryEl.textContent = `Heavier than your usual same-size basket (~${Math.round((ratio - 1) * 100)}% more est. CO₂e vs history).`;
      } else if (ratio < 0.8) {
        cartVsHistoryEl.textContent = "Lighter than your typical same-size order.";
      } else {
        cartVsHistoryEl.textContent = "Similar footprint to your typical order mix.";
      }
    } else {
      cartVsHistoryEl.textContent = "";
    }

    if (ecoScore.warnings.length) {
      ecoWarningsListEl.innerHTML = "";
      for (const w of ecoScore.warnings) {
        const li = document.createElement("li");
        li.textContent = w;
        ecoWarningsListEl.appendChild(li);
      }
      ecoTipEl.textContent = ecoScore.tip;
      ecoCartWarningsEl.hidden = false;
    } else {
      ecoCartWarningsEl.hidden = true;
    }
  } else {
    ecoGradeBadgeEl.className = "eco-grade hidden";
    cartVsHistoryEl.textContent = "";
  }

  // Cart items
  const profileForAnalysis = getProfileForAnalysis();
  const analyses = window.ReturnRiskEngine
    ? await window.ReturnRiskEngine.analyzeCartItems(items, profileForAnalysis, {})
    : [];
  const evaluatedItems = items.map((item, index) => {
    const row = evaluateCartItem(item, analyses[index]);
    row.anchorHint = formatCartAnchorHint(item, profileForAnalysis);
    return row;
  });
  setCartRiskBadgeFromItems(evaluatedItems);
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
    sustainability: finalRisk ? finalRisk.sustainability : null,
    confidence: finalRisk && finalRisk.confidence ? finalRisk.confidence : "medium",
    confidenceReason: finalRisk && finalRisk.confidence_reason ? finalRisk.confidence_reason : "",
    whyMatters: finalRisk && finalRisk.why_matters ? finalRisk.why_matters : ""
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
  if (item.anchorHint) meta.appendChild(makePill(item.anchorHint, "anchor"));
  if (item.warningText) meta.appendChild(makePill("⚠ Size mismatch", "warn"));
  if (item.confidence) meta.appendChild(makePill(`Confidence: ${item.confidence}`, "confidence"));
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

  const whyText = [item.whyMatters, item.confidenceReason].filter(Boolean).join(" ");
  if (whyText) {
    const details = document.createElement("details");
    details.className = "cart-item__why";
    const sum = document.createElement("summary");
    sum.textContent = "Why this matters";
    details.appendChild(sum);
    const body = document.createElement("p");
    body.className = "cart-item__why-body";
    body.textContent = whyText;
    details.appendChild(body);
    li.appendChild(details);
  }

  return li;
}

function makePill(text, tone) {
  const span = document.createElement("span");
  span.className = tone ? `pill pill--${tone}` : "pill";
  span.textContent = text;
  return span;
}

/** Reload orders + profile after background crawl persisted and built profile (avoids stale merge vs chrome.storage). */
async function refreshScrapeAndProfileFromStorage() {
  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.scrapedOrdersBuffer,
    STORAGE_KEYS.orderPreferenceProfile,
    STORAGE_KEYS.ecoStats
  ]);
  currentScrapedOrders = Array.isArray(stored[STORAGE_KEYS.scrapedOrdersBuffer])
    ? stored[STORAGE_KEYS.scrapedOrdersBuffer]
    : [];
  currentProfile = isValidProfile(stored[STORAGE_KEYS.orderPreferenceProfile])
    ? stored[STORAGE_KEYS.orderPreferenceProfile]
    : null;
  currentEcoStats = stored[STORAGE_KEYS.ecoStats] || null;
}

// ── Scrape handlers ──────────────────────────────────────────────────────────

async function handleScrapeThisViewAllPages() {
  if (isBackgroundCrawlInProgress) return;

  const tab = await getActiveTab();
  if (!tab?.id) return;

  if (!isAmazonOrderHistoryUrl(tab.url)) {
    scraperStatusEl.textContent = "Open your Amazon order history in this tab first, pick a year or range, then click again.";
    return;
  }

  setScrapeBusy(true);
  setStateBadge("scanning", "scanning…");
  scraperStatusEl.textContent = "Scanning all pages in this view…";

  try {
    const response = await sendRuntimeMessage({
      type: "crawlAmazonOrders",
      useYearFilters: false,
      useActiveTab: true,
      tabId: tab.id,
      maxPages: BACKGROUND_CRAWL_MAX_PAGES
    });

    if (!response?.success) {
      throw new Error(response?.error || "Crawl failed.");
    }

    const records = Array.isArray(response.records) ? response.records : [];
    const pages = response.pagesVisited;

    if (response.profileBuilt) {
      await refreshScrapeAndProfileFromStorage();
      profileSyncMessage = "Profile saved locally (backend sync attempted from background).";
      ordersSyncMessage = "";
      scraperStatusEl.textContent = `Indexed ${records.length} item${records.length === 1 ? "" : "s"} from ${pages} page${pages === 1 ? "" : "s"}. Profile updated automatically.`;
      setStateBadge("ready", "profile ready");
      render(tab);
      renderEcoProfile();
      await loadAiRecommendation();
    } else {
      currentScrapedOrders = mergeOrders(currentScrapedOrders, records);
      await chrome.storage.local.set({ [STORAGE_KEYS.scrapedOrdersBuffer]: currentScrapedOrders });
      const ordersSynced = await persistOrdersToBackend(records);
      ordersSyncMessage = ordersSynced
        ? ""
        : "Orders saved locally; backend could not sync (start the server on localhost:3000).";

      scraperStatusEl.textContent = `Collected ${records.length} items from ${pages} page${pages === 1 ? "" : "s"}. Click Build to create your eco profile.`;

      render(tab);

      if (currentScrapedOrders.length) {
        await buildProfile(`Scanned ${pages} page${pages === 1 ? "" : "s"}, ${currentScrapedOrders.length} items indexed.`);
      }
    }
  } catch (err) {
    scraperStatusEl.textContent = err?.message || "Crawl failed.";
    setStateBadge("error", "error");
  } finally {
    setScrapeBusy(false);
  }
}

async function handleScrapeAll() {
  if (isBackgroundCrawlInProgress) return;

  const tab = await getActiveTab();
  const years = getProfileScrapeYears();
  const yearLabel = years.length > 2
    ? `${years[years.length - 1]}–${years[0]}`
    : years.join(" and ");

  setScrapeBusy(true);
  setStateBadge("scanning", "scanning…");
  scraperStatusEl.textContent = `Starting year-filtered crawl (${yearLabel}, not last 3 months)…`;

  try {
    const response = await sendRuntimeMessage({
      type: "crawlAmazonOrders",
      useYearFilters: true,
      years,
      maxPages: BACKGROUND_CRAWL_MAX_PAGES
    });

    if (!response?.success) {
      throw new Error(response?.error || "Crawl failed.");
    }

    const records = Array.isArray(response.records) ? response.records : [];
    const pages = response.pagesVisited;

    if (response.profileBuilt) {
      await refreshScrapeAndProfileFromStorage();
      profileSyncMessage = "Profile saved locally (backend sync attempted from background).";
      ordersSyncMessage = "";
      scraperStatusEl.textContent = `Indexed ${records.length} item${records.length === 1 ? "" : "s"} from ${pages} page${pages === 1 ? "" : "s"}. Profile updated automatically.`;
      setStateBadge("ready", "profile ready");
      render(tab);
      renderEcoProfile();
      await loadAiRecommendation();
    } else {
      currentScrapedOrders = mergeOrders(currentScrapedOrders, records);
      await chrome.storage.local.set({ [STORAGE_KEYS.scrapedOrdersBuffer]: currentScrapedOrders });
      const ordersSynced = await persistOrdersToBackend(records);
      ordersSyncMessage = ordersSynced
        ? ""
        : "Orders saved locally; backend could not sync (start the server on localhost:3000).";

      scraperStatusEl.textContent = `Collected ${records.length} items from ${pages} page${pages === 1 ? "" : "s"}. Click Build to create your eco profile.`;

      render(tab);

      if (currentScrapedOrders.length) {
        await buildProfile(`Scanned ${pages} page${pages === 1 ? "" : "s"}, ${currentScrapedOrders.length} items indexed.`);
      }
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
    const ordersSynced = await persistOrdersToBackend(payload.records);
    ordersSyncMessage = ordersSynced
      ? ""
      : "Orders saved locally; backend could not sync (start the server on localhost:3000).";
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
  ordersSyncMessage = "";
  await chrome.storage.local.remove(STORAGE_KEYS.scrapedOrdersBuffer);
  scraperStatusEl.textContent = "Cleared.";
  const tab = await getActiveTab();
  render(tab);
}

async function handleRescan() {
  currentProfile = null;
  currentEcoStats = null;
  currentScrapedOrders = [];
  ordersSyncMessage = "";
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

async function handleExportData() {
  try {
    const stored = await chrome.storage.local.get([
      STORAGE_KEYS.orderPreferenceProfile,
      STORAGE_KEYS.ecoStats,
      STORAGE_KEYS.manualPreferences,
      STORAGE_KEYS.scrapedOrdersBuffer,
      STORAGE_KEYS.preferredShoeSize,
      STORAGE_KEYS.darkModeUi,
      STORAGE_KEYS.intentCartImpactStats,
      STORAGE_KEYS.intentCartEfficacy
    ]);

    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      app: "IntentCart",
      orderPreferenceProfile: stored[STORAGE_KEYS.orderPreferenceProfile] || null,
      ecoStats: stored[STORAGE_KEYS.ecoStats] || null,
      manualPreferences: stored[STORAGE_KEYS.manualPreferences] || null,
      scrapedOrdersBuffer: stored[STORAGE_KEYS.scrapedOrdersBuffer] || [],
      preferredShoeSize: stored[STORAGE_KEYS.preferredShoeSize] || "",
      darkModeUi: Boolean(stored[STORAGE_KEYS.darkModeUi]),
      intentCartImpactStats: stored[STORAGE_KEYS.intentCartImpactStats] || null,
      intentCartEfficacy: stored[STORAGE_KEYS.intentCartEfficacy] || null
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `intentcart-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);

    dataPortabilityStatusEl.hidden = false;
    dataPortabilityStatusEl.textContent = "Export downloaded.";
  } catch (err) {
    dataPortabilityStatusEl.hidden = false;
    dataPortabilityStatusEl.textContent = err && err.message ? err.message : "Export failed.";
  }
}

async function handleImportData(event) {
  const file = event.target.files && event.target.files[0];
  importDataInputEl.value = "";
  if (!file) {
    return;
  }

  dataPortabilityStatusEl.hidden = false;

  try {
    const text = await file.text();
    const data = JSON.parse(text);

    if (!data || typeof data !== "object") {
      throw new Error("Invalid file.");
    }

    const updates = {};

    if (isValidProfile(data.orderPreferenceProfile)) {
      updates[STORAGE_KEYS.orderPreferenceProfile] = data.orderPreferenceProfile;
    }

    if (data.ecoStats && typeof data.ecoStats === "object") {
      updates[STORAGE_KEYS.ecoStats] = data.ecoStats;
    }

    if (data.manualPreferences && typeof data.manualPreferences === "object") {
      updates[STORAGE_KEYS.manualPreferences] = normalizeManualPreferences(data.manualPreferences);
    }

    if (Array.isArray(data.scrapedOrdersBuffer)) {
      updates[STORAGE_KEYS.scrapedOrdersBuffer] = data.scrapedOrdersBuffer;
    }

    if (data.preferredShoeSize != null && String(data.preferredShoeSize).trim()) {
      updates[STORAGE_KEYS.preferredShoeSize] = normalizeSize(data.preferredShoeSize);
    }

    if (typeof data.darkModeUi === "boolean") {
      updates[STORAGE_KEYS.darkModeUi] = data.darkModeUi;
    }

    if (data.intentCartImpactStats && typeof data.intentCartImpactStats === "object") {
      updates[STORAGE_KEYS.intentCartImpactStats] = data.intentCartImpactStats;
    }

    if (data.intentCartEfficacy && typeof data.intentCartEfficacy === "object") {
      updates[STORAGE_KEYS.intentCartEfficacy] = data.intentCartEfficacy;
    }

    if (Object.keys(updates).length === 0) {
      throw new Error("No recognizable IntentCart data in file.");
    }

    await chrome.storage.local.set(updates);

    if (updates[STORAGE_KEYS.orderPreferenceProfile]) {
      currentProfile = updates[STORAGE_KEYS.orderPreferenceProfile];
    }

    if (Object.prototype.hasOwnProperty.call(updates, STORAGE_KEYS.ecoStats)) {
      currentEcoStats = updates[STORAGE_KEYS.ecoStats];
    }

    if (Object.prototype.hasOwnProperty.call(updates, STORAGE_KEYS.scrapedOrdersBuffer)) {
      currentScrapedOrders = updates[STORAGE_KEYS.scrapedOrdersBuffer];
    }

    if (updates[STORAGE_KEYS.manualPreferences]) {
      manualPreferences = normalizeManualPreferences(updates[STORAGE_KEYS.manualPreferences]);
    }

    if (updates[STORAGE_KEYS.preferredShoeSize]) {
      currentPreferredSize = normalizeSize(updates[STORAGE_KEYS.preferredShoeSize]) || DEFAULT_SHOE_SIZE;
    }

    if (Object.prototype.hasOwnProperty.call(updates, STORAGE_KEYS.darkModeUi)) {
      applyDarkModeClass(Boolean(updates[STORAGE_KEYS.darkModeUi]));
    }

    dataPortabilityStatusEl.textContent = "Import complete.";
    ordersSyncMessage = "";

    const tab = await getActiveTab();
    render(tab);
    await loadCart(tab);
  } catch (err) {
    dataPortabilityStatusEl.textContent = err && err.message ? err.message : "Import failed.";
  }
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
  aiRecErrorEl.hidden = true;
  aiRecErrorEl.textContent = "";

  try {
    let rec = await fetchBackendAiRecommendation(currentProfile, currentEcoStats);

    // Direct Gemini in the popup when no backend (or backend unreachable) and key is in storage
    if (!rec) {
      rec = await window.EcoEngine.getAiRecommendation(currentProfile, currentEcoStats);
    }

    if (!rec) {
      aiRecErrorEl.textContent = "AI tips unavailable — no recommendation returned.";
      aiRecErrorEl.hidden = false;
      return;
    }

    aiRecTextEl.textContent = rec.summary || "";
    aiTipsListEl.innerHTML = "";

    for (const tip of (rec.tips || []).slice(0, 3)) {
      const li = document.createElement("li");
      li.textContent = tip;
      aiTipsListEl.appendChild(li);
    }

    aiRecPanelEl.hidden = false;
  } catch (err) {
    const detail = err && err.message ? String(err.message) : "";
    aiRecErrorEl.textContent = detail
      ? `AI tips unavailable: ${detail}`
      : "AI tips unavailable. Set GEMINI_API_KEY in amazon-cartreader/.env, restart the backend (npm start), reload the extension, or save geminiApiKey in extension storage.";
    aiRecErrorEl.hidden = false;
  } finally {
    aiRecLoadingEl.hidden = true;
  }
}

async function fetchBackendAiRecommendation(profile, ecoStats) {
  let stored = {};
  try {
    stored = await chrome.storage.local.get("geminiApiKey");
  } catch (_e) {
    stored = {};
  }
  const runtimeApiKey = typeof stored.geminiApiKey === "string" ? stored.geminiApiKey.trim() : "";
  const payload = JSON.stringify({ profile, ecoStats, runtimeApiKey });

  const bases = HEALTH_ENDPOINTS.map((u) => u.replace("/api/health", ""));
  const httpStatuses = [];

  for (const base of bases) {
    let res;
    try {
      res = await fetch(`${base}/api/ai-recommendation`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload
      });
    } catch (_e) {
      continue;
    }

    httpStatuses.push(res.status);
    const data = await res.json().catch(() => ({}));

    if (res.ok) {
      if (data && (data.summary || (Array.isArray(data.tips) && data.tips.length))) {
        return data;
      }
      throw new Error(data.error || "Backend returned an empty AI recommendation.");
    }

    if (res.status === 404) {
      continue;
    }

    const msg = data && data.error ? data.error : `HTTP ${res.status}`;
    throw new Error(msg);
  }

  if (httpStatuses.length > 0 && httpStatuses.every((s) => s === 404)) {
    throw new Error(
      "Backend is running an old build without /api/ai-recommendation. Stop it and run npm start again from amazon-cartreader."
    );
  }

  return null;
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
  if (scrapeViewAllBtnEl) scrapeViewAllBtnEl.disabled = busy;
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
    if (manualPreferencesWrapEl) manualPreferencesWrapEl.hidden = true;
    return;
  }

  if (manualPreferencesWrapEl) manualPreferencesWrapEl.hidden = false;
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
