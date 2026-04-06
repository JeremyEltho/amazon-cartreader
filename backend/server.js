const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const { DatabaseSync } = require("node:sqlite");

loadDotEnv(path.join(__dirname, "..", ".env"));

const PORT = Number.parseInt(process.env.PORT || "3000", 10);
const HOST = process.env.HOST || "127.0.0.1";
const ORDER_HISTORY_PATH = "/api/imported-orders";
const ORDER_PROFILE_PATH = "/api/order-preference-profile";
const AI_PREFERENCE_PATH = "/api/ai-preference-profile";
const RETURN_RISK_PATH = "/api/return-risk-reasoning";
const AI_RECOMMENDATION_PATH = "/api/ai-recommendation";
const HEALTH_PATH = "/api/health";
const ORDER_HISTORY_FILE = process.env.ORDER_HISTORY_FILE || path.join(__dirname, "imported-orders.json");
const ORDER_HISTORY_EXAMPLE_FILE = path.join(__dirname, "imported-orders.example.json");
const SQLITE_DATABASE_FILE = process.env.SQLITE_DATABASE_FILE || path.join(__dirname, "amazon-cart-reader.sqlite");
const USE_SAMPLE_DATA = process.env.USE_SAMPLE_DATA === "true";
const SAMPLE_ORDERS = buildSampleOrders();
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const PRIMARY_GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash-lite";
const GEMINI_MODEL_CANDIDATES = Array.from(new Set([
  PRIMARY_GEMINI_MODEL,
  "gemini-2.5-flash"
]));
const CART_ITEM_SCHEMA = {
  type: "OBJECT",
  properties: {
    risk_level: { type: "STRING", enum: ["low", "moderate", "high"] },
    tags: {
      type: "ARRAY",
      items: { type: "STRING", enum: ["size_mismatch", "repeat_purchase", "unusual_variant", "duplicate_order"] }
    },
    summary: { type: "STRING" },
    action: { type: "STRING" },
    sustainability: { type: "STRING" }
  },
  required: ["risk_level", "tags", "summary", "action", "sustainability"]
};
const CART_REASONING_RESPONSE_SCHEMA = CART_ITEM_SCHEMA;
const BATCH_CART_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    items: { type: "ARRAY", items: CART_ITEM_SCHEMA }
  },
  required: ["items"]
};
const GEMINI_MAX_ORDERS = 500;
const LATEST_PROFILE_KEY = "latest";
const MAX_JSON_BODY_BYTES = 8 * 1024 * 1024;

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
      orderHistoryFile: ORDER_HISTORY_FILE,
      geminiConfigured: Boolean(GEMINI_API_KEY && String(GEMINI_API_KEY).trim()),
      aiRecommendationPath: AI_RECOMMENDATION_PATH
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
      let storedProfile;

      try {
        storedProfile = getStoredPreferenceProfile();
      } catch (error) {
        sendJson(response, 500, {
          error: `Stored profile is unreadable: ${error.message}`,
          sqliteDatabaseFile: SQLITE_DATABASE_FILE
        });
        return;
      }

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
            .then((result) => {
              sendJson(response, 200, {
                ...result.preferences,
                source: "ai",
                model: result.model,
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
        .then((result) => {
          sendJson(response, 200, {
            ...result.preferences,
            source: "ai",
            model: result.model,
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

        const runtimeApiKey = sanitizeText(payload && payload.runtimeApiKey ? payload.runtimeApiKey : "");
        const apiKey = GEMINI_API_KEY || runtimeApiKey;

        if (!apiKey) {
          sendJson(response, 503, {
            error: "GEMINI_API_KEY is not set. Configure backend env var or pass runtimeApiKey from extension."
          });
          return;
        }

        return callGeminiReturnRisk(reasoningInput, apiKey)
          .then((result) => {
            if (result.items) {
              sendJson(response, 200, {
                items: result.items,
                model: result.model,
                generatedAt: new Date().toISOString()
              });
            } else {
              sendJson(response, 200, {
                reasoning: result.reasoning,
                model: result.model,
                generatedAt: new Date().toISOString()
              });
            }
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

  if (request.method === "GET" && url.pathname === "/") {
    sendJson(response, 200, {
      message: "Amazon Cart Reader local backend",
      endpoints: {
        health: HEALTH_PATH,
        importedOrders: ORDER_HISTORY_PATH,
        orderPreferenceProfile: ORDER_PROFILE_PATH,
        aiPreferenceProfile: AI_PREFERENCE_PATH,
        returnRiskReasoning: RETURN_RISK_PATH,
        aiRecommendation: AI_RECOMMENDATION_PATH
      },
      dataSource: source.mode,
      orderHistoryFile: ORDER_HISTORY_FILE,
      sqliteDatabaseFile: SQLITE_DATABASE_FILE,
      exampleFile: ORDER_HISTORY_EXAMPLE_FILE,
      ordersAvailable: source.items.length,
      geminiModel: PRIMARY_GEMINI_MODEL
    });
    return;
  }

  if (url.pathname === AI_RECOMMENDATION_PATH) {
    if (request.method === "POST") {
      readJsonBody(request)
        .then((payload) => {
          const profile = payload && payload.profile;
          const ecoStats = payload && payload.ecoStats;

          if (!profile || !ecoStats) {
            sendJson(response, 400, { error: "Request must include profile and ecoStats." });
            return;
          }

          const runtimeApiKey = sanitizeText(payload && payload.runtimeApiKey ? payload.runtimeApiKey : "");
          const apiKey = GEMINI_API_KEY || runtimeApiKey;

          if (!apiKey) {
            sendJson(response, 503, {
              error:
                "No Gemini API key. Set GEMINI_API_KEY in amazon-cartreader/.env and restart npm start, or save a key in the extension (chrome.storage.local geminiApiKey)."
            });
            return;
          }

          return callGeminiAiRecommendation(profile, ecoStats, apiKey)
            .then((result) => sendJson(response, 200, result))
            .catch((error) => {
              sendJson(response, 502, { error: `Gemini recommendation failed: ${error.message}` });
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
    let totalBytes = 0;
    let rejected = false;

    request.on("data", (chunk) => {
      if (rejected) {
        return;
      }

      totalBytes += Buffer.byteLength(chunk);

      if (totalBytes > MAX_JSON_BODY_BYTES) {
        rejected = true;
        request.destroy();
        reject(new Error(`Request body exceeds ${MAX_JSON_BODY_BYTES} bytes.`));
        return;
      }

      rawBody += chunk;
    });

    request.on("end", () => {
      if (rejected) {
        return;
      }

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

function loadDotEnv(envFilePath) {
  if (!envFilePath || !fs.existsSync(envFilePath)) {
    return;
  }

  const raw = fs.readFileSync(envFilePath, "utf8");
  const lines = raw.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    if (!key || process.env[key]) {
      continue;
    }

    let value = trimmed.slice(separatorIndex + 1).trim();
    if (
      (value.startsWith("\"") && value.endsWith("\""))
      || (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    process.env[key] = value;
  }
}

function callGeminiAiRecommendation(profile, ecoStats, apiKey) {
  const key = typeof apiKey === "string" && apiKey.trim() ? apiKey.trim() : GEMINI_API_KEY;

  if (!key) {
    return Promise.reject(new Error("Gemini API key is missing."));
  }

  const topCats = (profile.topCategories || []).slice(0, 5).map((c) => c.value || c).join(", ") || "unknown";
  const topBrands = (profile.topBrands || []).slice(0, 3).map((b) => b.value || b).join(", ") || "unknown";
  const worstCat = Array.isArray(ecoStats.categoryBreakdown) ? ecoStats.categoryBreakdown[0] : null;
  const returnPct = typeof ecoStats.returnRate === "number" ? Math.round(ecoStats.returnRate * 100) : 0;

  const prompt = `You are an environmental sustainability advisor. A user's Amazon purchase profile shows:
- Orders: ${profile.orderCount || 0}
- Top categories: ${topCats}
- Top brands: ${topBrands}
- Estimated lifetime CO₂e: ${ecoStats.lifetimeCo2Kg || 0} kg
- Returns: ${ecoStats.returnCount || 0} items (${returnPct}% rate), ~${ecoStats.returnWasteLbs || 0} lbs landfill waste
- Biggest footprint category: ${worstCat ? (worstCat.category || "unknown") : "unknown"} (${worstCat ? (worstCat.co2Kg || 0) : 0} kg CO₂e)

Give 2-3 specific, actionable sustainability tips tailored to this shopping profile. Be concise and direct.

Respond with ONLY valid JSON, no markdown:
{"summary":"one sentence about their eco profile","tips":["tip1","tip2","tip3"]}`;

  return requestGeminiJson(prompt, key, null).then((result) => {
    const rec = result.json || result;
    return {
      summary: rec.summary || "",
      tips: Array.isArray(rec.tips) ? rec.tips : [],
      model: result.model || PRIMARY_GEMINI_MODEL
    };
  });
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

  return requestGeminiJson(prompt, GEMINI_API_KEY).then((result) => ({
    preferences: normalizeAiPreferences(result.json),
    model: result.model
  }));
}

function callGeminiReturnRisk(inputPayload, apiKey) {
  const isBatch = Array.isArray(inputPayload && inputPayload.cart_items) && inputPayload.cart_items.length > 0;
  const isProductPage = !isBatch && Boolean(inputPayload && inputPayload.product_page);

  if (isBatch) {
    const batchPrompt = [
      "You are an ecommerce purchase risk assistant for a sustainability-focused shopping tool.",
      "You will receive a user profile and an array of cart items.",
      "For EACH item in cart_items, return one risk analysis object.",
      "Use only evidence present in the JSON input. Do not use outside product knowledge.",
      "product fields are raw visible strings from Amazon cart rows. Infer item type, size, variant, price, quantity, and consumable vs non-consumable status from those strings.",
      "Rules:",
      "- If size differs from the user's usual size, flag size_mismatch.",
      "- For named alpha sizes, differences like medium vs xx-large are major mismatches.",
      "- Shoes: two or more full US sizes apart (e.g. 8 vs 11) → high. Tops: letter sizes two or more steps apart (e.g. S vs L) → high. Pants: waist or inseam four or more inches off (e.g. 32x30 vs 38x34) → high.",
      "- Half-step shoe sizes (e.g. 9 vs 9.5) or one letter (S vs M) should usually be moderate, not high, unless the visible text shows a huge gap.",
      "- Apparel and footwear size mismatches should be at least moderate risk when there is any mismatch.",
      "- Reserve high risk for clearly wrong sizes or strong duplicate/unusual-variant signals.",
      "- Do not claim brand familiarity unless it appears in user_profile.topBrands or recentPurchases.",
      "- Keep everything short and concise.",
      "- Limit each of summary, action, and sustainability to 130 characters or fewer (no paragraphs).",
      "Input JSON:",
      JSON.stringify({ user_profile: inputPayload.user_profile, cart_items: inputPayload.cart_items }),
      `Return only valid JSON: {"items": [<one object per cart item in the same order>]}`,
      "Each item object must match this schema:",
      JSON.stringify({
        risk_level: "low | moderate | high",
        tags: ["size_mismatch", "repeat_purchase", "unusual_variant", "duplicate_order"],
        summary: "one short sentence",
        action: "one short suggestion",
        sustainability: "one short sentence about impact"
      })
    ].join("\n");

    return requestGeminiJson(batchPrompt, apiKey, null).then((result) => {
      const rawItems = result.json && Array.isArray(result.json.items) ? result.json.items : [];
      return {
        items: rawItems.map(normalizeCompactCartReasoning),
        model: result.model
      };
    });
  }

  const prompt = isProductPage
    ? [
      "You are an ecommerce purchase risk assistant for a sustainability focused shopping tool.",
      "You are given structured data extracted from a product page and a user purchase preference profile.",
      "Your job is to decide whether the current item is likely to be returned or may have been added accidentally.",
      "Use only the provided structured inputs.",
      "Do not invent evidence.",
      "Be practical, concise, and conservative.",
      "Important:",
      "You are the only reasoning engine.",
      "There is no local scoring system.",
      "Base your judgment directly on the user profile, current product page data, visible fit guidance, visible review summary language, and any visible Rufus content.",
      "Reasoning priorities:",
      "1. Size and fit guidance matter most for apparel and footwear",
      "2. If the page says runs large or runs small, use that heavily",
      "3. If the selected size conflicts with the user's usual size and page guidance, increase return risk",
      "4. Duplicate recent purchase of a non consumable may indicate accidental order",
      "5. Repeat purchase of a consumable should usually not be treated as accidental",
      "6. Unfamiliar brand, unusual color, scent, or flavor can slightly increase risk",
      "7. Prefer concise recommendations that help the user decide before buying",
      "8. Focus on reducing avoidable returns and waste",
      "9. user_profile.possibleDuplicates contains the strongest duplicate candidates and should be treated as high-signal evidence when present",
      "10. Map apparel items to the closest size category in user_profile.topSizesByCategory, such as shirts, pants, or outerwear, when comparing sizes",
      "11. If the usual size and selected size are far apart and the page also says runs large or size down, that should usually produce at least moderate return risk",
      "12. If user_profile.possibleDuplicates shows an exact recent non-consumable duplicate, accidental_order_probability should usually be at least 0.65 unless the page data suggests an intentional variant change",
      "13. If fit snippets conflict (e.g. true to size vs reviewers saying size down), weigh review text and the selected size together; do not assign high risk for a single half-size step from usual unless reviews clearly signal runs large/small for this product.",
      "Size-based risk rules (apply strictly):",
      "- If user has a known usual size for this category and the selected size matches → low risk from size",
      "- If selected size differs slightly (e.g. 9 vs 9.5, S vs M) → moderate risk, tag size_mismatch",
      "- If selected shoe size differs from usual by two or more full sizes (e.g. 6 vs 10, 8 vs 11) → high risk, tag size_mismatch",
      "- For tops/dresses: letter sizes two or more steps apart (e.g. S vs L, M vs XXL) → high risk, tag size_mismatch",
      "- For pants: waist or inseam four or more inches off usual (e.g. 32x30 vs 38x34) → high risk, tag size_mismatch",
      "- If selected size differs significantly (e.g. 9 vs 12, S vs XL, 32x30 vs 36x32) → high risk, tag size_mismatch",
      "- If page says runs large or runs small and the user has not accounted for that → increase risk by one level",
      "- If no size information is available for this item type, do not penalize for size",
      "Input JSON:",
      JSON.stringify(inputPayload),
      "Return only valid JSON in this exact schema:",
      JSON.stringify({
        risk_level: "low | moderate | high",
        tags: ["size_mismatch", "repeat_purchase", "unusual_variant", "duplicate_order"],
        summary: "one short sentence explaining the main insight",
        action: "one short suggestion",
        sustainability: "one short sentence about environmental impact"
      })
    ].join("\n")
    : [
      "You are an ecommerce purchase risk assistant for a sustainability-focused shopping tool.",
      "Your job is to analyze a cart item using:",
      "1. The user's purchase history and preferences",
      "2. The current product details",
      "3. Any visible fit guidance or page signals",
      "Return concise, UI-ready output.",
      "Do not repeat information.",
      "Do not explain the same idea twice.",
      "Keep everything short and clear.",
      "Important:",
      "1. You are the only reasoning engine.",
      "2. Use only evidence present in the JSON input.",
      "3. Do not use outside product knowledge or generic assumptions.",
      "4. product fields are raw visible strings from a single Amazon cart row. Infer item type, size, variant, price, quantity, and consumable vs non-consumable status from those strings.",
      "5. Keep return risk separate from intentionality. An item can be intentional and still have a meaningful size risk.",
      "Rules:",
      "- If user has bought the same item before, treat that as intentional evidence.",
      "- If quantity > 1 and matches past behavior, treat that as intentional evidence.",
      "- If size differs from usual, flag size mismatch.",
      "- If size is close, like 10 vs 9.5, use only a mild warning.",
      "- Apparel and shoes should prioritize fit accuracy.",
      "- For named alpha sizes, differences like medium vs x-large or xx-large are major mismatches.",
      "- Major apparel or footwear size mismatches should usually be at least moderate risk even if the purchase looks intentional, unless past purchases clearly show the same size or same variant.",
      "- If the user bought the same item before but the past size or variant differs from the current visible size or variant, do not treat it as a safe repeat purchase. Treat it as a variant change and keep size mismatch as the stronger signal.",
      "- Only use repeat_purchase or duplicate_order when the same item is being purchased again in the same size or when no size/variant evidence is available.",
      "- Quantity alone does not cancel a major apparel or footwear size mismatch.",
      "- Do not claim a brand is familiar unless it appears in user_profile.topBrands, user_profile.recentPurchases, or user_profile.repeatPurchasePatterns.",
      "- Do not overstate risk if signals are weak.",
      "- Avoid repeating the same reasoning in multiple fields.",
      "Input JSON:",
      JSON.stringify(inputPayload),
      "Return only valid JSON in this exact schema:",
      JSON.stringify({
        risk_level: "low | moderate | high",
        tags: ["size_mismatch", "repeat_purchase", "unusual_variant", "duplicate_order"],
        summary: "one short sentence explaining the main insight",
        action: "one short suggestion",
        sustainability: "one short sentence about impact"
      })
    ].join("\n");
  const responseSchema = CART_ITEM_SCHEMA;

  return requestGeminiJson(prompt, apiKey, responseSchema).then((result) => ({
    reasoning: normalizeReturnRiskReasoning(result.json),
    model: result.model
  }));
}

function requestGeminiJson(prompt, apiKey, responseSchema) {
  if (!apiKey) {
    return Promise.reject(new Error("Gemini API key is missing."));
  }

  const generationConfig = {
    responseMimeType: "application/json",
    temperature: 0.2
  };

  if (responseSchema) {
    generationConfig.responseSchema = responseSchema;
  }

  const body = JSON.stringify({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig
  });

  return tryGeminiModels(GEMINI_MODEL_CANDIDATES, body, apiKey);
}

function tryGeminiModels(models, body, apiKey) {
  const queue = Array.isArray(models) ? models.slice() : [];
  const attempted = [];

  const attemptNext = () => {
    const model = queue.shift();

    if (!model) {
      return Promise.reject(new Error(`All Gemini models failed. Tried: ${attempted.join(", ")}`));
    }

    return requestGeminiJsonWithModel(body, apiKey, model)
      .then((json) => ({ json, model }))
      .catch((error) => {
        attempted.push(`${model} (${error.message})`);
        return attemptNext();
      });
  };

  return attemptNext();
}

function requestGeminiJsonWithModel(body, apiKey, model) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: "generativelanguage.googleapis.com",
      path: `/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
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

  const normalized = {
    user_profile: payload.user_profile && typeof payload.user_profile === "object" ? payload.user_profile : {},
    product: payload.product && typeof payload.product === "object"
      ? payload.product
      : payload.cart_item && typeof payload.cart_item === "object"
        ? payload.cart_item
        : {},
    product_page: payload.product_page && typeof payload.product_page === "object" ? payload.product_page : {},
    cart_items: Array.isArray(payload.cart_items) ? payload.cart_items : null,
    optional_review_summary: sanitizeText(payload.optional_review_summary || "")
  };

  const hasProduct = Object.keys(normalized.product).length > 0;
  const hasProductPage = Object.keys(normalized.product_page).length > 0;
  const hasBatch = normalized.cart_items && normalized.cart_items.length > 0;

  if (!hasProduct && !hasProductPage && !hasBatch) {
    throw new Error("Payload must include product, product_page, or cart_items.");
  }

  return normalized;
}

function normalizeStringArray(value, maxItems) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((entry) => sanitizeText(entry))
    .filter(Boolean)
    .slice(0, maxItems || 5);
}

function normalizeReturnRiskReasoning(raw) {
  if (raw && typeof raw === "object" && typeof raw.risk_level === "string") {
    return normalizeCompactCartReasoning(raw);
  }

  const reason = sanitizeText(raw && raw.primary_reason).toLowerCase();
  const action = sanitizeText(raw && raw.recommended_action).toLowerCase();
  const validReasons = new Set([
    "size_mismatch",
    "fit_guidance_conflict",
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
  const primaryReason = validReasons.has(reason) ? reason : "none";
  const recommendedAction = validActions.has(action) ? action : "keep";
  const explanation = sanitizeText(raw && raw.explanation);
  const returnProbability = normalizeLegacyReturnProbability(
    clamp01(raw && raw.return_probability),
    primaryReason,
    explanation
  );
  const warningMessages = normalizeStringArray(raw && raw.warning_messages, 3);

  return {
    return_probability: returnProbability,
    accidental_order_probability: clamp01(raw && raw.accidental_order_probability),
    primary_reason: primaryReason,
    explanation,
    recommended_action: recommendedAction,
    warning_messages: warningMessages,
    sustainability_message: sanitizeText(raw && raw.sustainability_message),
    risk_level: probabilityToRiskLevel(returnProbability),
    tags: inferLegacyCartTags(primaryReason, explanation),
    summary_text: buildLegacySummaryText(warningMessages, explanation),
    action_text: buildLegacyActionText(recommendedAction, primaryReason)
  };
}

function normalizeCompactCartReasoning(raw) {
  const tags = normalizeStringArray(raw && raw.tags, 4)
    .map((entry) => entry.toLowerCase())
    .filter((entry, index, array) => (
      ["size_mismatch", "repeat_purchase", "unusual_variant", "duplicate_order"].includes(entry)
      && array.indexOf(entry) === index
    ));
  const hasSizeMismatch = tags.includes("size_mismatch");
  const summaryText = sanitizeText(raw && raw.summary);
  const normalizedRiskLevel = adjustCompactCartRiskLevel(
    raw && raw.risk_level,
    hasSizeMismatch,
    summaryText
  );
  const primaryReason = tags.includes("size_mismatch")
    ? "size_mismatch"
    : tags.includes("duplicate_order")
      ? "duplicate_order"
      : tags.includes("unusual_variant")
        ? "unusual_variant"
        : "none";
  const recommendedAction = primaryReason === "size_mismatch"
    ? "review_size"
    : primaryReason === "duplicate_order"
      ? "remove_duplicate"
      : primaryReason === "unusual_variant"
        ? "compare_with_past_purchase"
        : tags.includes("repeat_purchase")
          ? "keep"
          : "confirm_order";

  const confRaw = sanitizeText(raw && raw.confidence).toLowerCase();
  const confFromModel = confRaw === "high" || confRaw === "medium" || confRaw === "low"
    ? {
      confidence: confRaw,
      confidence_reason: sanitizeText(raw && raw.confidence_reason) || "Model-reported confidence"
    }
    : inferBackendConfidence(normalizedRiskLevel, tags, summaryText);

  return {
    return_probability: normalizedRiskLevel === "high" ? 0.8 : normalizedRiskLevel === "moderate" ? 0.55 : 0.2,
    accidental_order_probability: tags.includes("duplicate_order") ? 0.7 : 0,
    primary_reason: primaryReason,
    explanation: sanitizeText(raw && raw.summary),
    recommended_action: recommendedAction,
    warning_messages: summaryText ? [summaryText] : [],
    sustainability_message: sanitizeText(raw && raw.sustainability),
    risk_level: normalizedRiskLevel,
    tags,
    summary_text: summaryText,
    action_text: sanitizeText(raw && raw.action),
    confidence: confFromModel.confidence,
    confidence_reason: confFromModel.confidence_reason
  };
}

function inferBackendConfidence(level, tags, summary) {
  const tagList = Array.isArray(tags) ? tags : [];
  const s = sanitizeText(summary).toLowerCase();
  if (tagList.includes("size_mismatch") && level === "high") {
    return { confidence: "high", confidence_reason: "Strong size mismatch signal" };
  }
  if (tagList.includes("size_mismatch") || tagList.includes("duplicate_order")) {
    return { confidence: "medium", confidence_reason: "Clear tag alignment with profile signals" };
  }
  if (tagList.length || s.length > 20) {
    return { confidence: "medium", confidence_reason: "Mixed signals from cart text" };
  }
  return { confidence: "low", confidence_reason: "Limited evidence in visible text" };
}

function adjustCompactCartRiskLevel(rawRiskLevel, hasSizeMismatch, summary) {
  let level = sanitizeText(rawRiskLevel).toLowerCase();
  if (level !== "high" && level !== "moderate" && level !== "low") {
    level = "low";
  }

  if (hasSizeMismatch && level === "low") {
    level = "moderate";
  }

  if (hasSizeMismatch && level === "high" && isSlightSizeMismatchSummary(summary)) {
    level = "moderate";
  }

  if (hasSizeMismatch && isLargeApparelSizeMismatchSummary(summary)) {
    if (level === "low" || level === "moderate") {
      level = "high";
    }
  }

  return level;
}

function isLargeApparelSizeMismatchSummary(text) {
  const s = sanitizeText(text).toLowerCase();
  if (!s) {
    return false;
  }

  if (/\b(significantly|much smaller|much larger|dramatically|far apart|several sizes|multiple sizes)\b/i.test(s)) {
    return true;
  }

  if (/\b(significant|substantial)\b.*\b(smaller|larger|difference|gap|mismatch)\b/i.test(s)) {
    return true;
  }

  if (largeShoeSizeGapInSummary(s)) {
    return true;
  }

  if (largeLetterSizeGapInSummary(s)) {
    return true;
  }

  if (largePantsMeasurementGapInSummary(s)) {
    return true;
  }

  return false;
}

function largeShoeSizeGapInSummary(s) {
  const nums = s.match(/\b(?:1[0-5]|[4-9])(?:\.5)?\b/g);
  if (!nums || nums.length < 2) {
    return false;
  }
  const vals = [];
  for (const n of nums) {
    const v = parseFloat(n);
    if (Number.isFinite(v) && v >= 4 && v <= 15) {
      vals.push(v);
    }
  }
  if (vals.length < 2) {
    return false;
  }
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  return max - min >= 2;
}

function letterSizeOrdinal(token) {
  const t = String(token || "").toLowerCase().trim();
  if (t === "xxs" || t === "xx-small") return 0;
  if (t === "xs" || t === "x-small") return 1;
  if (t === "s" || t === "small") return 2;
  if (t === "m" || t === "medium") return 3;
  if (t === "l" || t === "large") return 4;
  if (t === "xl" || t === "x-large" || t === "xlarge") return 5;
  if (t === "xxl" || t === "2xl" || t === "xx-large") return 6;
  if (t === "xxxl" || t === "3xl" || t === "xxx-large") return 7;
  return -1;
}

function largeLetterSizeGapInSummary(s) {
  const re = /\b(xx-small|xxs|x-small|xs|small|medium|large|x-large|xlarge|xl|xx-large|xxl|2xl|xxxl|3xl|xxx-large|s|m|l)\b/gi;
  const ordinals = [];
  let m;
  while ((m = re.exec(s)) !== null) {
    const ord = letterSizeOrdinal(m[1]);
    if (ord >= 0) {
      ordinals.push(ord);
    }
  }
  if (ordinals.length < 2) {
    return false;
  }
  const uniq = [...new Set(ordinals)];
  if (uniq.length < 2) {
    return false;
  }
  const min = Math.min(...uniq);
  const max = Math.max(...uniq);
  return max - min >= 2;
}

function largePantsMeasurementGapInSummary(s) {
  const pairRe = /\b(\d{2})\s*[x×]\s*(\d{2})\b/g;
  const pairs = [];
  let m;
  while ((m = pairRe.exec(s)) !== null) {
    pairs.push({
      w: parseInt(m[1], 10),
      inseam: parseInt(m[2], 10)
    });
  }
  if (pairs.length >= 2) {
    const wDiff = Math.abs(pairs[0].w - pairs[1].w);
    const iDiff = Math.abs(pairs[0].inseam - pairs[1].inseam);
    if (wDiff >= 4 || iDiff >= 4) {
      return true;
    }
  }

  const contextHint = /\b(pant|jean|denim|trouser|inseam|waist|length)\b/i.test(s);
  if (contextHint) {
    const inchNums = s.match(/\b(2[8-9]|[34][0-9]|5[0-4])\b/g);
    if (inchNums && inchNums.length >= 2) {
      const vals = inchNums
        .map((x) => parseInt(x, 10))
        .filter((n) => n >= 28 && n <= 54);
      if (vals.length >= 2) {
        const lo = Math.min(...vals);
        const hi = Math.max(...vals);
        if (hi - lo >= 4) {
          return true;
        }
      }
    }
  }

  return false;
}

function isSlightSizeMismatchSummary(text) {
  const s = sanitizeText(text).toLowerCase();
  if (!s) {
    return false;
  }

  if (/\b(significant|significantly|major|substantial|far apart|two full|three sizes|multiple sizes|several sizes)\b/i.test(s)) {
    return false;
  }

  if (/\b(9\.?\s*5|9\s*½|nine[\s.]*point[\s.]*five)\b.*\b(10|ten)\b|\b(10|ten)\b.*\b(9\.?\s*5|9\s*½)\b/i.test(s)) {
    return true;
  }

  if (/\b(half[- ]?size|half size|one half|0\.5\b|\.5\s*(size|step))\b/i.test(s)) {
    return true;
  }

  if (/\b(slight|minor|small|narrow)\b.*\b(difference|mismatch|gap)\b/i.test(s)) {
    return true;
  }

  if (/\bone (size|letter|step)\b.*\b(difference|off)\b/i.test(s)) {
    return true;
  }

  return false;
}

function probabilityToRiskLevel(probability) {
  if (probability >= 0.7) {
    return "high";
  }

  if (probability >= 0.45) {
    return "moderate";
  }

  return "low";
}

function normalizeLegacyReturnProbability(probability, primaryReason, explanation) {
  if (primaryReason !== "size_mismatch") {
    return probability;
  }

  const normalized = sanitizeText(explanation).toLowerCase();

  if (/\b(significant|major|material)\b/.test(normalized) && /\bsize difference\b/.test(normalized)) {
    return Math.max(probability, 0.55);
  }

  if (/\b(slight|small)\b/.test(normalized) && /\b(close match|risk|difference)\b/.test(normalized)) {
    return Math.min(Math.max(probability, 0.1), 0.2);
  }

  return probability;
}

function inferLegacyCartTags(primaryReason, explanation) {
  const tags = [];

  if (primaryReason === "size_mismatch") {
    tags.push("size_mismatch");
  } else if (primaryReason === "duplicate_order") {
    tags.push("duplicate_order");
  } else if (primaryReason === "unusual_variant") {
    tags.push("unusual_variant");
  }

  if (/\brepeat purchase\b/i.test(explanation) || /\blooks intentional\b/i.test(explanation)) {
    tags.push("repeat_purchase");
  }

  return tags.filter((entry, index, array) => array.indexOf(entry) === index).slice(0, 4);
}

function buildLegacySummaryText(warningMessages, explanation) {
  if (Array.isArray(warningMessages) && warningMessages.length) {
    return sanitizeText(warningMessages[0]);
  }

  return firstSentence(explanation, 160);
}

function buildLegacyActionText(recommendedAction, primaryReason) {
  switch (recommendedAction) {
    case "review_size":
      return "Double-check the size before ordering.";
    case "remove_duplicate":
      return "Remove the extra item if you do not need it.";
    case "compare_with_past_purchase":
      return "Compare this variant with your past purchase.";
    case "switch_variant":
      return "Consider switching to your usual variant.";
    case "confirm_order":
      return "Confirm this purchase is intentional.";
    case "keep":
      return primaryReason === "duplicate_order"
        ? "Confirm you still need this repeat order."
        : "No action needed if this looks right.";
    default:
      return "";
  }
}

function firstSentence(text, maxLength) {
  const normalized = sanitizeText(text);
  if (!normalized) {
    return "";
  }

  const match = normalized.match(/^[^.?!]+[.?!]?/);
  const sentence = match && match[0] ? match[0].trim() : normalized;
  return sentence.length <= maxLength ? sentence : `${sentence.slice(0, maxLength - 1).trim()}…`;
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
