const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");

const PORT = Number.parseInt(process.env.PORT || "3000", 10);
const HOST = process.env.HOST || "127.0.0.1";
const ORDER_HISTORY_PATH = "/api/imported-orders";
const AI_PREFERENCE_PATH = "/api/ai-preference-profile";
const HEALTH_PATH = "/api/health";
const ORDER_HISTORY_FILE = process.env.ORDER_HISTORY_FILE || path.join(__dirname, "imported-orders.json");
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const GEMINI_MODEL = "gemini-2.5-flash-lite";
const GEMINI_MAX_ORDERS = 500;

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
      orderHistoryFile: ORDER_HISTORY_FILE
    });
    return;
  }

  if (request.method === "GET" && url.pathname === ORDER_HISTORY_PATH) {
    if (!source.ready) {
      sendJson(response, 503, {
        error: source.error,
        orderHistoryFile: ORDER_HISTORY_FILE,
        note: "Create imported-orders.json with your normalized ImportedOrderItem records, then retry."
      });
      return;
    }

    sendJson(response, 200, {
      items: source.items,
      source: source.mode
    });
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
      let rawBody = "";
      request.on("data", (chunk) => { rawBody += chunk; });
      request.on("end", () => {
        let orders;

        try {
          orders = extractItemsArray(JSON.parse(rawBody));
        } catch (error) {
          sendJson(response, 400, { error: `Invalid request body: ${error.message}` });
          return;
        }

        if (!orders.length) {
          sendJson(response, 400, { error: "No order records provided in request body." });
          return;
        }

        callGeminiFlash(orders)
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
      });
      return;
    }

    if (request.method === "GET") {
      if (!source.ready) {
        sendJson(response, 503, {
          error: source.error,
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

  if (request.method === "GET" && url.pathname === "/") {
    sendJson(response, 200, {
      message: "Amazon Cart Reader local backend",
      endpoints: {
        health: HEALTH_PATH,
        importedOrders: ORDER_HISTORY_PATH,
        aiPreferenceProfile: AI_PREFERENCE_PATH
      },
      dataSource: source.mode,
      orderHistoryFile: ORDER_HISTORY_FILE,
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
    `Order history file: ${ORDER_HISTORY_FILE}\n`
  );
});

function getOrderHistorySource() {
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

  return {
    ready: false,
    mode: "missing-file",
    items: [],
    error: `No order history file found at ${ORDER_HISTORY_FILE}.`
  };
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

function setCorsHeaders(request, response) {
  const origin = request.headers.origin;

  if (origin) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Vary", "Origin");
  } else {
    response.setHeader("Access-Control-Allow-Origin", "*");
  }

  response.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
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

  const body = JSON.stringify({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: "application/json" }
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

          const preferences = extractFirstJson(text);
          resolve(normalizeAiPreferences(preferences));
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
  // Strip markdown fences if present
  const stripped = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();

  // Try the whole string first
  try {
    return JSON.parse(stripped);
  } catch (_e) {
    // Fall through to extraction
  }

  // Find the outermost { ... } block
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

