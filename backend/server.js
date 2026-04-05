const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const { DatabaseSync } = require("node:sqlite");

const PORT = Number.parseInt(process.env.PORT || "3000", 10);
const HOST = process.env.HOST || "127.0.0.1";
const ORDER_HISTORY_PATH = "/api/imported-orders";
const ORDER_PROFILE_PATH = "/api/order-preference-profile";
const AI_PREFERENCE_PATH = "/api/ai-preference-profile";
const RETURN_RISK_PATH = "/api/return-risk-reasoning";
const ECO_RECOMMENDATION_PATH = "/api/eco-recommendation";
const PRODUCT_ANALYSIS_PATH = "/api/product-page-analysis";
const HEALTH_PATH = "/api/health";
const ORDER_HISTORY_FILE = process.env.ORDER_HISTORY_FILE || path.join(__dirname, "imported-orders.json");
const ORDER_HISTORY_EXAMPLE_FILE = path.join(__dirname, "imported-orders.example.json");
const SQLITE_DATABASE_FILE = process.env.SQLITE_DATABASE_FILE || path.join(__dirname, "amazon-cart-reader.sqlite");
const USE_SAMPLE_DATA = process.env.USE_SAMPLE_DATA === "true";
const SAMPLE_ORDERS = buildSampleOrders();
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const GEMINI_MODEL = "gemini-2.0-flash-lite";
const GEMINI_MAX_ORDERS = 500;
const LATEST_PROFILE_KEY = "latest";

const database = initializeDatabase(SQLITE_DATABASE_FILE);
const statements = prepareStatements(database);

const server = http.createServer((request, response) => {
  setCorsHeaders(request, response);

  if (request.method === "OPTIONS") {
    response.writeHead(204);
    response.end();
    return;
  }

  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  const source = getOrderHistorySource();

  if (request.method === "GET" && url.pathname === HEALTH_PATH) {
    sendJson(response, 200, {
      ok: true,
      service: "amazon-cart-reader-backend",
      dataSource: source.mode,
      ordersAvailable: source.items.length,
      sqliteDatabaseFile: SQLITE_DATABASE_FILE,
      sqliteOrdersAvailable: getStoredOrderCount(),
      sqliteProfileAvailable: hasStoredPreferenceProfile(),
      orderHistoryFile: ORDER_HISTORY_FILE
    });
    return;
  }

  if (url.pathname === ORDER_HISTORY_PATH) {
    if (request.method === "GET") {
      if (!source.ready) {
        sendJson(response, 503, {
          error: source.error,
          sqliteDatabaseFile: SQLITE_DATABASE_FILE,
          orderHistoryFile: ORDER_HISTORY_FILE,
          exampleFile: ORDER_HISTORY_EXAMPLE_FILE,
          note: "Create imported-orders.json with your normalized ImportedOrderItem records, or scrape orders from Amazon and POST them into the backend."
        });
        return;
      }

      sendJson(response, 200, {
        items: source.items,
        source: source.mode,
        sqliteDatabaseFile: SQLITE_DATABASE_FILE
      });
      return;
    }

    if (request.method === "POST") {
      readJsonBody(request)
        .then((payload) => {
          const items = extractItemsArray(payload);

          if (!items.length) {
            sendJson(response, 400, { error: "No order records provided in request body." });
            return;
          }

          const sourceLabel = payload && typeof payload === "object"
            ? sanitizeText(payload.source) || "api"
            : "api";
          const result = saveImportedOrders(items, sourceLabel);

          sendJson(response, 200, {
            ok: true,
            savedCount: result.savedCount,
            totalCount: result.totalCount,
            source: "sqlite",
            sqliteDatabaseFile: SQLITE_DATABASE_FILE
          });
        })
        .catch((error) => {
          sendJson(response, 400, { error: `Invalid request body: ${error.message}` });
        });
      return;
    }

    sendJson(response, 405, { error: "Method not allowed." });
    return;
  }

  if (url.pathname === ORDER_PROFILE_PATH) {
    if (request.method === "GET") {
      const storedProfile = getStoredPreferenceProfile();

      if (!storedProfile) {
        sendJson(response, 404, {
          error: "No persisted order preference profile is stored in SQLite yet.",
          sqliteDatabaseFile: SQLITE_DATABASE_FILE
        });
        return;
      }

      sendJson(response, 200, {
        profile: storedProfile.profile,
        source: storedProfile.source,
        savedAt: storedProfile.savedAt,
        sqliteDatabaseFile: SQLITE_DATABASE_FILE
      });
      return;
    }

    if (request.method === "POST") {
      readJsonBody(request)
        .then((payload) => {
          const profile = extractProfilePayload(payload);
          const sourceLabel = payload && typeof payload === "object"
            ? sanitizeText(payload.source) || "popup"
            : "popup";
          const result = savePreferenceProfile(profile, sourceLabel);

          sendJson(response, 200, {
            ok: true,
            profile: result.profile,
            source: result.source,
            savedAt: result.savedAt,
            sqliteDatabaseFile: SQLITE_DATABASE_FILE
          });
        })
        .catch((error) => {
          sendJson(response, 400, { error: `Invalid request body: ${error.message}` });
        });
      return;
    }

    sendJson(response, 405, { error: "Method not allowed." });
    return;
  }

  if (url.pathname === AI_PREFERENCE_PATH) {
    if (!GEMINI_API_KEY) {
      sendJson(response, 503, {
        error: "GEMINI_API_KEY is not set. Start the server with GEMINI_API_KEY=your-key npm start."
      });
      return;
    }

    if (request.method === "POST") {
      readJsonBody(request)
        .then((payload) => {
          let orders;

          try {
            orders = extractItemsArray(payload);
          } catch (parseError) {
            sendJson(response, 400, { error: `Invalid request body: ${parseError.message}` });
            return;
          }

          if (!orders.length) {
            sendJson(response, 400, { error: "No order records provided in request body." });
            return;
          }

          return callGeminiFlash(orders)
            .then((preferences) => {
              sendJson(response, 200, {
                ...preferences,
                source: "ai",
                model: GEMINI_MODEL,
                generatedAt: new Date().toISOString()
              });
            })
            .catch((error) => {
              sendJson(response, 502, {
                error: `Gemini preference extraction failed: ${error.message}`
              });
            });
        })
        .catch((error) => {
          sendJson(response, 400, { error: `Invalid request body: ${error.message}` });
        });
      return;
    }

    if (request.method === "GET") {
      if (!source.ready) {
        sendJson(response, 503, {
          error: source.error,
          sqliteDatabaseFile: SQLITE_DATABASE_FILE,
          orderHistoryFile: ORDER_HISTORY_FILE,
          note: "No order history data available to analyze."
        });
        return;
      }

      callGeminiFlash(source.items)
        .then((preferences) => {
          sendJson(response, 200, {
            ...preferences,
            source: "ai",
            model: GEMINI_MODEL,
            generatedAt: new Date().toISOString()
          });
        })
        .catch((error) => {
          sendJson(response, 502, {
            error: `Gemini preference extraction failed: ${error.message}`
          });
        });
      return;
    }

    sendJson(response, 405, { error: "Method not allowed." });
    return;
  }

  if (url.pathname === RETURN_RISK_PATH) {
    if (!GEMINI_API_KEY) {
      sendJson(response, 503, {
        error: "GEMINI_API_KEY is not set. Start the server with GEMINI_API_KEY=your-key npm start."
      });
      return;
    }

    if (request.method !== "POST") {
      sendJson(response, 405, { error: "Method not allowed." });
      return;
    }

    readJsonBody(request)
      .then((payload) => {
        let reasoningInput;

        try {
          reasoningInput = normalizeReturnRiskInput(payload);
        } catch (error) {
          sendJson(response, 400, { error: `Invalid request body: ${error.message}` });
          return;
        }

        return callGeminiReturnRisk(reasoningInput)
          .then((reasoning) => {
            sendJson(response, 200, {
              reasoning,
              model: GEMINI_MODEL,
              generatedAt: new Date().toISOString()
            });
          })
          .catch((error) => {
            sendJson(response, 502, {
              error: `Gemini return-risk reasoning failed: ${error.message}`
            });
          });
      })
      .catch((error) => {
        sendJson(response, 400, { error: `Invalid request body: ${error.message}` });
      });
    return;
  }

  if (url.pathname === ECO_RECOMMENDATION_PATH) {
    if (!GEMINI_API_KEY) {
      sendJson(response, 503, {
        error: "GEMINI_API_KEY is not set. Start the server with GEMINI_API_KEY=your-key npm start."
      });
      return;
    }

    if (request.method !== "POST") {
      sendJson(response, 405, { error: "Method not allowed." });
      return;
    }

    readJsonBody(request)
      .then((payload) => {
        const profile = payload && typeof payload.profile === "object" ? payload.profile : {};
        const ecoStats = payload && typeof payload.ecoStats === "object" ? payload.ecoStats : {};

        return callGeminiEcoRecommendation(profile, ecoStats)
          .then((rec) => {
            sendJson(response, 200, {
              ...rec,
              model: GEMINI_MODEL,
              generatedAt: new Date().toISOString()
            });
          })
          .catch((error) => {
            sendJson(response, 502, {
              error: `Gemini eco recommendation failed: ${error.message}`
            });
          });
      })
      .catch((error) => {
        sendJson(response, 400, { error: `Invalid request body: ${error.message}` });
      });
    return;
  }

  if (url.pathname === PRODUCT_ANALYSIS_PATH) {
    if (!GEMINI_API_KEY) {
      sendJson(response, 503, {
        error: "GEMINI_API_KEY is not set. Start the server with GEMINI_API_KEY=your-key npm start."
      });
      return;
    }

    if (request.method !== "POST") {
      sendJson(response, 405, { error: "Method not allowed." });
      return;
    }

    readJsonBody(request)
      .then((payload) => {
        const product = payload && typeof payload.product === "object" ? payload.product : {};
        const profile = payload && typeof payload.profile === "object" ? payload.profile : null;

        return callGeminiProductAnalysis(product, profile)
          .then((analysis) => {
            sendJson(response, 200, {
              analysis,
              model: GEMINI_MODEL,
              generatedAt: new Date().toISOString()
            });
          })
          .catch((error) => {
            sendJson(response, 502, {
              error: `Gemini product analysis failed: ${error.message}`
            });
          });
      })
      .catch((error) => {
        sendJson(response, 400, { error: `Invalid request body: ${error.message}` });
      });
    return;
  }

  if (request.method === "GET" && url.pathname === "/") {
    sendJson(response, 200, {
      message: "Amazon Cart Reader local backend",
      endpoints: {
        health: HEALTH_PATH,
        importedOrders: ORDER_HISTORY_PATH,
        orderPreferenceProfile: ORDER_PROFILE_PATH,
        aiPreferenceProfile: AI_PREFERENCE_PATH,
        returnRiskReasoning: RETURN_RISK_PATH,
        ecoRecommendation: ECO_RECOMMENDATION_PATH,
        productPageAnalysis: PRODUCT_ANALYSIS_PATH
      },
      dataSource: source.mode,
      orderHistoryFile: ORDER_HISTORY_FILE,
      sqliteDatabaseFile: SQLITE_DATABASE_FILE,
      exampleFile: ORDER_HISTORY_EXAMPLE_FILE,
      ordersAvailable: source.items.length,
      geminiModel: GEMINI_MODEL
    });
    return;
  }

  sendJson(response, 404, {
    error: "Not found"
  });
});

server.listen(PORT, HOST, () => {
  process.stdout.write(
    `Amazon Cart Reader backend listening on http://${HOST}:${PORT}\n` +
    `Health: http://${HOST}:${PORT}${HEALTH_PATH}\n` +
    `Orders: http://${HOST}:${PORT}${ORDER_HISTORY_PATH}\n` +
    `Profiles: http://${HOST}:${PORT}${ORDER_PROFILE_PATH}\n` +
    `Return-risk reasoning: http://${HOST}:${PORT}${RETURN_RISK_PATH}\n` +
    `Order history file: ${ORDER_HISTORY_FILE}\n` +
    `SQLite database: ${SQLITE_DATABASE_FILE}\n`
  );
});

function initializeDatabase(databaseFile) {
  const db = new DatabaseSync(databaseFile);

  db.exec(`
    CREATE TABLE IF NOT EXISTS imported_orders (
      dedupe_key TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      order_date TEXT NOT NULL,
      product_title TEXT NOT NULL,
      asin TEXT,
      category TEXT,
      brand TEXT,
      variant_text TEXT,
      quantity INTEGER NOT NULL,
      unit_price REAL,
      currency TEXT,
      returned INTEGER NOT NULL DEFAULT 0,
      return_reason TEXT,
      source TEXT NOT NULL,
      saved_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS imported_orders_order_date_idx
      ON imported_orders (order_date DESC);

    CREATE TABLE IF NOT EXISTS stored_profiles (
      profile_key TEXT PRIMARY KEY,
      generated_at TEXT NOT NULL,
      source TEXT NOT NULL,
      profile_json TEXT NOT NULL,
      saved_at TEXT NOT NULL
    );
  `);

  return db;
}

function prepareStatements(db) {
  return {
    upsertImportedOrder: db.prepare(`
      INSERT INTO imported_orders (
        dedupe_key,
        order_id,
        order_date,
        product_title,
        asin,
        category,
        brand,
        variant_text,
        quantity,
        unit_price,
        currency,
        returned,
        return_reason,
        source,
        saved_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      )
      ON CONFLICT(dedupe_key) DO UPDATE SET
        order_date = excluded.order_date,
        product_title = excluded.product_title,
        asin = excluded.asin,
        category = excluded.category,
        brand = excluded.brand,
        variant_text = excluded.variant_text,
        quantity = excluded.quantity,
        unit_price = excluded.unit_price,
        currency = excluded.currency,
        returned = excluded.returned,
        return_reason = excluded.return_reason,
        source = excluded.source,
        saved_at = excluded.saved_at
    `),
    selectImportedOrders: db.prepare(`
      SELECT
        order_id,
        order_date,
        product_title,
        asin,
        category,
        brand,
        variant_text,
        quantity,
        unit_price,
        currency,
        returned,
        return_reason
      FROM imported_orders
      ORDER BY order_date DESC, order_id DESC, product_title ASC
    `),
    countImportedOrders: db.prepare(`
      SELECT COUNT(*) AS count
      FROM imported_orders
    `),
    upsertStoredProfile: db.prepare(`
      INSERT INTO stored_profiles (
        profile_key,
        generated_at,
        source,
        profile_json,
        saved_at
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(profile_key) DO UPDATE SET
        generated_at = excluded.generated_at,
        source = excluded.source,
        profile_json = excluded.profile_json,
        saved_at = excluded.saved_at
    `),
    selectStoredProfile: db.prepare(`
      SELECT profile_json, source, saved_at
      FROM stored_profiles
      WHERE profile_key = ?
    `),
    countStoredProfiles: db.prepare(`
      SELECT COUNT(*) AS count
      FROM stored_profiles
      WHERE profile_key = ?
    `)
  };
}

function getOrderHistorySource() {
  const storedOrderCount = getStoredOrderCount();

  if (storedOrderCount > 0) {
    return {
      ready: true,
      mode: "sqlite",
      items: getStoredOrders()
    };
  }

  if (fs.existsSync(ORDER_HISTORY_FILE)) {
    try {
      const payload = JSON.parse(fs.readFileSync(ORDER_HISTORY_FILE, "utf8"));
      const items = extractItemsArray(payload);

      return {
        ready: true,
        mode: "file",
        items
      };
    } catch (error) {
      return {
        ready: false,
        mode: "file-error",
        items: [],
        error: `Could not parse ${ORDER_HISTORY_FILE}: ${error.message}`
      };
    }
  }

  if (USE_SAMPLE_DATA) {
    return {
      ready: true,
      mode: "sample",
      items: SAMPLE_ORDERS
    };
  }

  return {
    ready: false,
    mode: "missing-file",
    items: [],
    error: `No order history file found at ${ORDER_HISTORY_FILE}, and the SQLite store at ${SQLITE_DATABASE_FILE} has 0 records.`
  };
}

function saveImportedOrders(records, sourceLabel) {
  const normalizedRecords = records.map((record, index) => normalizeImportedOrderRecord(record, index, sourceLabel));

  runInTransaction(() => {
    for (const record of normalizedRecords) {
      statements.upsertImportedOrder.run(
        buildImportedOrderDedupeKey(record),
        record.orderId,
        record.orderDate,
        record.productTitle,
        record.asin,
        record.category,
        record.brand,
        record.variantText,
        record.quantity,
        record.unitPrice,
        record.currency,
        record.returned ? 1 : 0,
        record.returnReason,
        record.source,
        record.savedAt
      );
    }
  });

  return {
    savedCount: normalizedRecords.length,
    totalCount: getStoredOrderCount()
  };
}

function getStoredOrders() {
  return statements.selectImportedOrders.all().map((row) => ({
    orderId: row.order_id,
    orderDate: row.order_date,
    productTitle: row.product_title,
    asin: row.asin || "",
    category: row.category || "",
    brand: row.brand || "",
    variantText: row.variant_text || "",
    quantity: Number(row.quantity) || 1,
    unitPrice: row.unit_price == null ? null : Number(row.unit_price),
    currency: row.currency || "",
    returned: Boolean(row.returned),
    returnReason: row.return_reason == null ? null : row.return_reason
  }));
}

function getStoredOrderCount() {
  const row = statements.countImportedOrders.get();
  return row && row.count ? Number(row.count) : 0;
}

function savePreferenceProfile(profile, sourceLabel) {
  const normalizedProfile = normalizePreferenceProfile(profile);
  const savedAt = new Date().toISOString();

  statements.upsertStoredProfile.run(
    LATEST_PROFILE_KEY,
    normalizedProfile.generatedAt,
    sourceLabel,
    JSON.stringify(normalizedProfile),
    savedAt
  );

  return {
    profile: normalizedProfile,
    source: sourceLabel,
    savedAt
  };
}

function getStoredPreferenceProfile() {
  const row = statements.selectStoredProfile.get(LATEST_PROFILE_KEY);

  if (!row || !row.profile_json) {
    return null;
  }

  try {
    return {
      profile: normalizePreferenceProfile(JSON.parse(row.profile_json)),
      source: row.source || "sqlite",
      savedAt: row.saved_at || ""
    };
  } catch (error) {
    throw new Error(`Stored profile JSON is invalid: ${error.message}`);
  }
}

function hasStoredPreferenceProfile() {
  const row = statements.countStoredProfiles.get(LATEST_PROFILE_KEY);
  return Boolean(row && Number(row.count) > 0);
}

function extractItemsArray(payload) {
  if (Array.isArray(payload)) {
    return payload;
  }

  if (payload && typeof payload === "object") {
    for (const key of ["items", "orders", "records", "data"]) {
      if (Array.isArray(payload[key])) {
        return payload[key];
      }
    }
  }

  throw new Error("Expected an array or an object with an items/orders/records/data array.");
}

function extractProfilePayload(payload) {
  if (payload && typeof payload === "object" && payload.profile && typeof payload.profile === "object") {
    return payload.profile;
  }

  if (payload && typeof payload === "object") {
    return payload;
  }

  throw new Error("Expected a profile object or an object with a profile field.");
}

function normalizeImportedOrderRecord(record, index, sourceLabel) {
  if (!record || typeof record !== "object") {
    throw new Error(`Imported order item at index ${index} is invalid.`);
  }

  const orderId = sanitizeText(record.orderId);
  const orderDate = sanitizeText(record.orderDate);
  const productTitle = sanitizeText(record.productTitle);

  if (!orderId || !orderDate || !productTitle) {
    throw new Error(`Imported order item at index ${index} is missing required fields.`);
  }

  return {
    orderId,
    orderDate,
    productTitle,
    asin: sanitizeText(record.asin) || null,
    category: sanitizeFacetValue(record.category) || null,
    brand: sanitizeFacetValue(record.brand) || null,
    variantText: sanitizeText(record.variantText) || null,
    quantity: normalizeQuantity(record.quantity),
    unitPrice: normalizeNumber(record.unitPrice),
    currency: sanitizeText(record.currency) || "USD",
    returned: Boolean(record.returned),
    returnReason: record.returnReason == null ? null : sanitizeText(record.returnReason) || null,
    source: sourceLabel || "api",
    savedAt: new Date().toISOString()
  };
}

function buildImportedOrderDedupeKey(record) {
  return [
    record.orderId,
    record.asin || normalizeSlug(record.productTitle),
    normalizeSlug(record.variantText || "")
  ].join("::");
}

function normalizePreferenceProfile(profile) {
  if (!profile || typeof profile !== "object") {
    throw new Error("Preference profile must be an object.");
  }

  if (typeof profile.orderCount !== "number") {
    throw new Error("Preference profile is missing numeric orderCount.");
  }

  return {
    ...profile,
    generatedAt: sanitizeText(profile.generatedAt) || new Date().toISOString()
  };
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let rawBody = "";

    request.on("data", (chunk) => {
      rawBody += chunk;
    });

    request.on("end", () => {
      try {
        resolve(rawBody ? JSON.parse(rawBody) : {});
      } catch (error) {
        reject(error);
      }
    });

    request.on("error", reject);
  });
}

function runInTransaction(work) {
  database.exec("BEGIN");

  try {
    work();
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

function setCorsHeaders(request, response) {
  const origin = request.headers.origin;

  if (origin) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Vary", "Origin");
  } else {
    response.setHeader("Access-Control-Allow-Origin", "*");
  }

  response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "Accept, Content-Type");
  response.setHeader("Content-Type", "application/json; charset=utf-8");
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode);
  response.end(JSON.stringify(payload, null, 2));
}

function callGeminiFlash(orders) {
  const sample = orders.slice(0, GEMINI_MAX_ORDERS);
  const condensed = sample.map((o) => ({
    t: o.productTitle || "",
    v: o.variantText || "",
    c: o.category || "",
    b: o.brand || "",
    q: o.quantity || 1,
    r: o.returned || false
  }));
  const prompt = [
    "You are a shopping preference extraction engine.",
    "Analyze the following Amazon order records and extract the user's top preferences.",
    "Count occurrences weighted by quantity. Exclude returned items from positive signals.",
    "Return ONLY a JSON object — no markdown, no explanation — with this exact shape:",
    JSON.stringify({
      topColors: [{ value: "string", count: 0 }],
      topSizes: [{ value: "string", count: 0 }],
      topFlavors: [{ value: "string", count: 0 }],
      topScents: [{ value: "string", count: 0 }],
      topCategories: [{ value: "string", count: 0 }],
      topBrands: [{ value: "string", count: 0 }]
    }),
    "Limit each array to the top 5 entries. Use lowercase values.",
    "Order records:",
    JSON.stringify(condensed)
  ].join("\n");

  return requestGeminiJson(prompt).then((preferences) => normalizeAiPreferences(preferences));
}

function callGeminiReturnRisk(inputPayload) {
  const prompt = [
    "You are an assistant that evaluates whether an ecommerce cart item is likely to be returned and whether it may have been added accidentally.",
    "You are not extracting raw data from webpages. All inputs are already structured.",
    "Your job is to reason from the user's historical purchase preferences, the current item, and the deterministic risk signals.",
    "Reasoning rules:",
    "1. Strong size mismatch for apparel or shoes increases return likelihood a lot",
    "2. Duplicate purchase of a recent non consumable may indicate accidental order",
    "3. Repeat purchases of consumables should usually not be treated as accidental",
    "4. Unfamiliar brand or unusual color can modestly increase return likelihood",
    "5. Use deterministic scores as anchors, not as absolute truth",
    "6. Prefer conservative, practical judgments over dramatic claims",
    "7. The recommendation should reduce waste and help the user make a better purchasing decision before shipment",
    "Input JSON:",
    JSON.stringify(inputPayload),
    "Return only valid JSON in this exact schema:",
    JSON.stringify({
      return_probability: 0,
      accidental_order_probability: 0,
      primary_reason: "size_mismatch|duplicate_order|unfamiliar_brand|unusual_variant|price_outlier|quality_risk|none",
      explanation: "",
      recommended_action: "keep|review_size|compare_with_past_purchase|confirm_order|remove_duplicate|switch_variant",
      sustainability_message: ""
    })
  ].join("\n");

  return requestGeminiJson(prompt).then((decision) => normalizeReturnRiskReasoning(decision));
}

function callGeminiProductAnalysis(product, profile) {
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
    `Title: ${sanitizeText(product.title || "")}`,
    `Brand: ${sanitizeText(product.brand || "unknown")}`,
    `Category: ${sanitizeText(product.category || "unknown")}`,
    `Price: ${sanitizeText(product.price || "unknown")}`,
    `Selected size: ${sanitizeText(product.selectedSize || "not selected")}`,
    `Selected color: ${sanitizeText(product.selectedColor || "not selected")}`,
    product.selectedFlavor ? `Selected flavor: ${sanitizeText(product.selectedFlavor)}` : null,
    product.selectedScent  ? `Selected scent: ${sanitizeText(product.selectedScent)}`  : null,
    `Quantity: ${sanitizeText(String(product.quantity || 1))}`,
    Array.isArray(product.keyFeatures) && product.keyFeatures.length
      ? `Key features:\n${product.keyFeatures.slice(0, 5).map(f => `  • ${sanitizeText(f)}`).join("\n")}`
      : null,
    Array.isArray(product.fitGuidance) && product.fitGuidance.length
      ? `Fit guidance from page: ${product.fitGuidance.join(" | ")}`
      : null,
    product.rufusInsights
      ? `AI/Rufus insights on page: ${sanitizeText(product.rufusInsights).slice(0, 400)}`
      : null,
    product.reviewSummary
      ? `Review highlights: ${sanitizeText(product.reviewSummary).slice(0, 400)}`
      : null
  ].filter(Boolean).join("\n");

  const schemaExample = JSON.stringify({
    return_probability: "low|moderate|high",
    accidental_order_probability: "low|moderate|high",
    primary_reason: "size_mismatch|duplicate_order|unfamiliar_brand|unusual_variant|price_outlier|none",
    warnings: ["up to 3 short strings, each under 80 chars"],
    recommended_action: "keep|review_size|compare_with_past_purchase|confirm_order|remove_duplicate|switch_variant",
    sustainability_message: "one sentence under 100 chars"
  });

  const prompt = [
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
    "1. If fit guidance says 'runs small' or 'runs large', weigh that heavily in return risk.",
    "2. If selected size differs from the user's typical size for this category, flag it.",
    "3. If a very similar product appears in repeat purchase patterns recently, flag possible duplicate.",
    "4. Repeat consumable purchases are not accidental — do not flag them as such.",
    "5. Unfamiliar brand or unusual variant can modestly increase return risk.",
    "6. Keep warnings specific and practical. Maximum 3 warnings. Each warning must be under 80 characters.",
    "7. If no significant risk is detected, return low probabilities and empty warnings.",
    "",
    "Return ONLY valid JSON matching this exact schema (no markdown, no explanation):",
    schemaExample
  ].join("\n");

  return requestGeminiJson(prompt).then((raw) => {
    const validProbabilities = new Set(["low", "moderate", "high"]);
    const validActions       = new Set(["keep", "review_size", "compare_with_past_purchase", "confirm_order", "remove_duplicate", "switch_variant"]);
    const validReasons       = new Set(["size_mismatch", "duplicate_order", "unfamiliar_brand", "unusual_variant", "price_outlier", "none"]);

    return {
      return_probability:           validProbabilities.has(raw.return_probability)           ? raw.return_probability           : "low",
      accidental_order_probability: validProbabilities.has(raw.accidental_order_probability) ? raw.accidental_order_probability : "low",
      primary_reason:               validReasons.has(raw.primary_reason)                     ? raw.primary_reason               : "none",
      warnings:                     Array.isArray(raw.warnings) ? raw.warnings.filter(w => typeof w === "string" && w.trim()).slice(0, 3) : [],
      recommended_action:           validActions.has(raw.recommended_action)                  ? raw.recommended_action           : "keep",
      sustainability_message:       typeof raw.sustainability_message === "string"             ? raw.sustainability_message.trim() : ""
    };
  });
}

function callGeminiEcoRecommendation(profile, ecoStats) {
  const topCats = (profile.topCategories || []).slice(0, 5).map((c) => c.value).join(", ") || "unknown";
  const topBrands = (profile.topBrands || []).slice(0, 3).map((b) => b.value).join(", ") || "unknown";
  const worstCat = ecoStats.categoryBreakdown && ecoStats.categoryBreakdown[0];
  const returnPct = Math.round((ecoStats.returnRate || 0) * 100);

  const prompt = [
    "You are an environmental sustainability advisor.",
    "A user's Amazon purchase profile shows:",
    `- Orders: ${profile.orderCount || 0}`,
    `- Top categories: ${topCats}`,
    `- Top brands: ${topBrands}`,
    `- Estimated lifetime CO\u2082e: ${ecoStats.lifetimeCo2Kg || 0} kg`,
    `- Returns: ${ecoStats.returnCount || 0} items (${returnPct}% rate), ~${ecoStats.returnWasteLbs || 0} lbs landfill waste`,
    `- Biggest footprint category: ${worstCat ? worstCat.category : "unknown"} (${worstCat ? worstCat.co2Kg : 0} kg CO\u2082e)`,
    "",
    "Give 2-3 specific, actionable sustainability tips tailored to this shopping profile. Be concise and direct.",
    'Return ONLY valid JSON: {"summary":"one sentence about their eco profile","tips":["tip1","tip2","tip3"]}'
  ].join("\n");

  return requestGeminiJson(prompt).then((rec) => ({
    summary: typeof rec.summary === "string" ? rec.summary.trim() : "",
    tips: Array.isArray(rec.tips) ? rec.tips.filter((t) => typeof t === "string").slice(0, 3) : []
  }));
}

function requestGeminiJson(prompt) {
  const body = JSON.stringify({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0.2
    }
  });

  return new Promise((resolve, reject) => {
    const options = {
      hostname: "generativelanguage.googleapis.com",
      path: `/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body)
      }
    };

    const req = https.request(options, (res) => {
      let raw = "";
      res.on("data", (chunk) => { raw += chunk; });
      res.on("end", () => {
        try {
          const envelope = JSON.parse(raw);

          if (res.statusCode !== 200) {
            const apiError = envelope.error && envelope.error.message
              ? envelope.error.message
              : `HTTP ${res.statusCode}`;
            reject(new Error(apiError));
            return;
          }

          const text = envelope.candidates &&
            envelope.candidates[0] &&
            envelope.candidates[0].content &&
            envelope.candidates[0].content.parts &&
            envelope.candidates[0].content.parts[0] &&
            envelope.candidates[0].content.parts[0].text;

          if (!text) {
            reject(new Error("Gemini returned no content text."));
            return;
          }

          resolve(extractFirstJson(text));
        } catch (error) {
          reject(new Error(`Gemini response parse error: ${error.message}`));
        }
      });
    });

    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

function extractFirstJson(text) {
  const stripped = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();

  try {
    return JSON.parse(stripped);
  } catch (_error) {
    // Fall through to outer-object extraction.
  }

  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");

  if (start !== -1 && end > start) {
    return JSON.parse(stripped.slice(start, end + 1));
  }

  throw new Error("No JSON object found in Gemini response.");
}

function normalizeAiPreferences(raw) {
  const normalizeList = (arr) => {
    if (!Array.isArray(arr)) {
      return [];
    }

    return arr
      .filter((entry) => entry && typeof entry.value === "string" && entry.value)
      .map((entry) => ({
        value: String(entry.value).trim().toLowerCase(),
        count: typeof entry.count === "number" ? entry.count : 1
      }))
      .slice(0, 5);
  };

  return {
    topColors: normalizeList(raw.topColors),
    topSizes: normalizeList(raw.topSizes),
    topFlavors: normalizeList(raw.topFlavors),
    topScents: normalizeList(raw.topScents),
    topCategories: normalizeList(raw.topCategories),
    topBrands: normalizeList(raw.topBrands)
  };
}

function normalizeReturnRiskInput(payload) {
  if (!payload || typeof payload !== "object") {
    throw new Error("Expected a JSON object payload.");
  }

  return {
    user_profile: payload.user_profile && typeof payload.user_profile === "object" ? payload.user_profile : {},
    cart_item: payload.cart_item && typeof payload.cart_item === "object" ? payload.cart_item : {},
    deterministic_scores: payload.deterministic_scores && typeof payload.deterministic_scores === "object"
      ? payload.deterministic_scores
      : { returnRiskScore: 0, accidentalOrderScore: 0, signals: [] },
    optional_review_summary: sanitizeText(payload.optional_review_summary || "")
  };
}

function normalizeReturnRiskReasoning(raw) {
  const reason = sanitizeText(raw && raw.primary_reason).toLowerCase();
  const action = sanitizeText(raw && raw.recommended_action).toLowerCase();
  const validReasons = new Set([
    "size_mismatch",
    "duplicate_order",
    "unfamiliar_brand",
    "unusual_variant",
    "price_outlier",
    "quality_risk",
    "none"
  ]);
  const validActions = new Set([
    "keep",
    "review_size",
    "compare_with_past_purchase",
    "confirm_order",
    "remove_duplicate",
    "switch_variant"
  ]);

  return {
    return_probability: clamp01(raw && raw.return_probability),
    accidental_order_probability: clamp01(raw && raw.accidental_order_probability),
    primary_reason: validReasons.has(reason) ? reason : "none",
    explanation: sanitizeText(raw && raw.explanation),
    recommended_action: validActions.has(action) ? action : "keep",
    sustainability_message: sanitizeText(raw && raw.sustainability_message)
  };
}

function clamp01(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return 0;
  }

  return Math.min(1, Math.max(0, numeric));
}

function sanitizeText(value) {
  return typeof value === "string"
    ? value.replace(/\s+/g, " ").trim()
    : "";
}

function sanitizeFacetValue(value) {
  return sanitizeText(value).toLowerCase();
}

function normalizeQuantity(value) {
  const quantity = Number.parseInt(value, 10);
  return Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
}

function normalizeNumber(value) {
  if (value == null || value === "") {
    return null;
  }

  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeSlug(value) {
  return sanitizeText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function buildSampleOrders() {
  const templates = [
    {
      count: 42,
      productTitle: "Men's Running Shoe Black 10.5",
      category: "shoes",
      brand: "stridehouse",
      variantText: "Color: Black | Size: 10.5",
      unitPrice: 89.99
    },
    {
      count: 26,
      productTitle: "Crewneck Tee Blue Medium",
      category: "apparel",
      brand: "everyday supply",
      variantText: "Color: Blue | Size: Medium",
      unitPrice: 18.5
    },
    {
      count: 22,
      productTitle: "Straight Fit Jeans Blue 32x30",
      category: "apparel",
      brand: "denim works",
      variantText: "Color: Blue | Size: 32x30",
      unitPrice: 44
    },
    {
      count: 24,
      productTitle: "Face Wash Fragrance Free",
      category: "skincare",
      brand: "clearform",
      variantText: "Scent: Fragrance Free",
      unitPrice: 12.99
    },
    {
      count: 18,
      productTitle: "Protein Powder Vanilla 2 lb",
      category: "supplements",
      brand: "peak fuel",
      variantText: "Flavor: Vanilla | Pack of 1",
      unitPrice: 39.99
    },
    {
      count: 14,
      productTitle: "Protein Bars Vanilla 12 Count",
      category: "protein bars",
      brand: "peak fuel",
      variantText: "Flavor: Vanilla | 12 Count",
      unitPrice: 19.99
    },
    {
      count: 12,
      productTitle: "Electrolyte Drink Mango 8 Count",
      category: "beverages",
      brand: "sunburst",
      variantText: "Flavor: Mango | 8 Count",
      unitPrice: 15.99
    },
    {
      count: 10,
      productTitle: "Women's Running Shoe White 10.5",
      category: "shoes",
      brand: "stridehouse",
      variantText: "Color: White | Size: 10.5",
      unitPrice: 94.99
    },
    {
      count: 8,
      productTitle: "Body Wash Lavender 3 Pack",
      category: "skincare",
      brand: "clearform",
      variantText: "Scent: Lavender | 3 Pack",
      unitPrice: 22
    },
    {
      count: 8,
      productTitle: "Pullover Hoodie Black Large",
      category: "apparel",
      brand: "everyday supply",
      variantText: "Color: Black | Size: Large",
      unitPrice: 34
    }
  ];
  const orders = [];
  const baseDate = new Date("2025-12-31T12:00:00Z");
  let orderNumber = 1;

  for (const template of templates) {
    for (let index = 0; index < template.count; index += 1) {
      const orderDate = new Date(baseDate.getTime() - orderNumber * 86400000);

      orders.push({
        orderId: `ORDER-${String(orderNumber).padStart(4, "0")}`,
        orderDate: orderDate.toISOString(),
        productTitle: template.productTitle,
        asin: buildAsin(template.brand, template.productTitle, index),
        category: template.category,
        brand: template.brand,
        variantText: template.variantText,
        quantity: 1,
        unitPrice: template.unitPrice,
        currency: "USD",
        returned: orderNumber % 9 === 0,
        returnReason: orderNumber % 9 === 0 ? "Sample return reason" : null
      });

      orderNumber += 1;
    }
  }

  return orders;
}

function buildAsin(brand, productTitle, index) {
  const base = `${brand}-${productTitle}-${index}`
    .replace(/[^a-z0-9]/gi, "")
    .toUpperCase();

  return base.slice(0, 10).padEnd(10, "X");
}
