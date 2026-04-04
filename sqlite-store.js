const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const ORDER_HISTORY_DB_FILE = process.env.ORDER_HISTORY_DB_FILE || path.join(__dirname, "order-history.sqlite");

const db = new Database(ORDER_HISTORY_DB_FILE);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    orderId TEXT NOT NULL,
    orderDate TEXT NOT NULL,
    productTitle TEXT NOT NULL,
    asin TEXT NOT NULL DEFAULT '',
    category TEXT,
    brand TEXT,
    variantText TEXT,
    quantity INTEGER NOT NULL DEFAULT 1,
    unitPrice REAL,
    currency TEXT,
    returned INTEGER NOT NULL DEFAULT 0,
    returnReason TEXT,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL,
    UNIQUE(orderId, orderDate, productTitle, asin)
  );
`);

const upsertOrderItemStatement = db.prepare(`
  INSERT INTO order_items (
    orderId, orderDate, productTitle, asin, category, brand, variantText,
    quantity, unitPrice, currency, returned, returnReason, createdAt, updatedAt
  ) VALUES (
    @orderId, @orderDate, @productTitle, @asin, @category, @brand, @variantText,
    @quantity, @unitPrice, @currency, @returned, @returnReason, @createdAt, @updatedAt
  )
  ON CONFLICT(orderId, orderDate, productTitle, asin) DO UPDATE SET
    category=excluded.category,
    brand=excluded.brand,
    variantText=excluded.variantText,
    quantity=excluded.quantity,
    unitPrice=excluded.unitPrice,
    currency=excluded.currency,
    returned=excluded.returned,
    returnReason=excluded.returnReason,
    updatedAt=excluded.updatedAt
`);

const upsertManyStatement = db.transaction((records) => {
  for (const record of records) {
    upsertOrderItemStatement.run(record);
  }
});

function getOrderItems() {
  const rows = db.prepare(`
    SELECT
      orderId,
      orderDate,
      productTitle,
      asin,
      category,
      brand,
      variantText,
      quantity,
      unitPrice,
      currency,
      returned,
      returnReason
    FROM order_items
    ORDER BY orderDate DESC, id DESC
  `).all();

  return rows.map((row) => ({
    orderId: row.orderId,
    orderDate: row.orderDate,
    productTitle: row.productTitle,
    asin: row.asin || "",
    category: row.category || "",
    brand: row.brand || "",
    variantText: row.variantText || "",
    quantity: Number(row.quantity) || 1,
    unitPrice: row.unitPrice === null || row.unitPrice === undefined ? null : Number(row.unitPrice),
    currency: row.currency || "USD",
    returned: Boolean(row.returned),
    returnReason: row.returnReason || null
  }));
}

function getOrderCount() {
  const row = db.prepare("SELECT COUNT(*) AS count FROM order_items").get();
  return row ? Number(row.count) : 0;
}

function upsertOrderItems(rawItems) {
  if (!Array.isArray(rawItems)) {
    throw new Error("Expected an array of order items.");
  }

  const now = new Date().toISOString();
  const normalized = rawItems.map((item, index) => normalizeOrderItem(item, index, now));

  if (!normalized.length) {
    return 0;
  }

  upsertManyStatement(normalized);
  return normalized.length;
}

function hydrateFromJsonFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return 0;
  }

  const payload = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const items = extractItemsArray(payload);
  return upsertOrderItems(items);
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

function normalizeOrderItem(item, index, nowIso) {
  if (!item || typeof item !== "object") {
    throw new Error(`Order item at index ${index} must be an object.`);
  }

  const orderId = String(item.orderId || "").trim();
  const orderDate = String(item.orderDate || "").trim();
  const productTitle = String(item.productTitle || "").trim();

  if (!orderId) {
    throw new Error(`Order item at index ${index} is missing orderId.`);
  }

  if (!orderDate) {
    throw new Error(`Order item at index ${index} is missing orderDate.`);
  }

  if (!productTitle) {
    throw new Error(`Order item at index ${index} is missing productTitle.`);
  }

  const numericQuantity = Number.parseInt(String(item.quantity || "1"), 10);
  const quantity = Number.isFinite(numericQuantity) && numericQuantity > 0 ? numericQuantity : 1;

  const hasUnitPrice = item.unitPrice !== null && item.unitPrice !== undefined && String(item.unitPrice).trim() !== "";
  const unitPrice = hasUnitPrice ? Number(item.unitPrice) : null;

  return {
    orderId,
    orderDate,
    productTitle,
    asin: item.asin ? String(item.asin).trim() : "",
    category: item.category ? String(item.category).trim() : "",
    brand: item.brand ? String(item.brand).trim() : "",
    variantText: item.variantText ? String(item.variantText).trim() : "",
    quantity,
    unitPrice: Number.isFinite(unitPrice) ? unitPrice : null,
    currency: item.currency ? String(item.currency).trim() : "USD",
    returned: item.returned ? 1 : 0,
    returnReason: item.returnReason ? String(item.returnReason).trim() : null,
    createdAt: nowIso,
    updatedAt: nowIso
  };
}

module.exports = {
  ORDER_HISTORY_DB_FILE,
  extractItemsArray,
  getOrderCount,
  getOrderItems,
  hydrateFromJsonFile,
  upsertOrderItems
};
