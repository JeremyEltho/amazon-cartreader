const http = require("http");

const PORT = Number.parseInt(process.env.PORT || "3000", 10);
const HOST = process.env.HOST || "127.0.0.1";
const ORDER_HISTORY_PATH = "/api/imported-orders";
const HEALTH_PATH = "/api/health";
const SAMPLE_ORDERS = buildSampleOrders();

const server = http.createServer((request, response) => {
  setCorsHeaders(request, response);

  if (request.method === "OPTIONS") {
    response.writeHead(204);
    response.end();
    return;
  }

  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);

  if (request.method === "GET" && url.pathname === HEALTH_PATH) {
    sendJson(response, 200, {
      ok: true,
      service: "amazon-cart-reader-backend",
      orders: SAMPLE_ORDERS.length
    });
    return;
  }

  if (request.method === "GET" && url.pathname === ORDER_HISTORY_PATH) {
    sendJson(response, 200, {
      items: SAMPLE_ORDERS
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/") {
    sendJson(response, 200, {
      message: "Amazon Cart Reader local backend",
      endpoints: {
        health: HEALTH_PATH,
        importedOrders: ORDER_HISTORY_PATH
      },
      sampleOrders: SAMPLE_ORDERS.length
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
    `Orders: http://${HOST}:${PORT}${ORDER_HISTORY_PATH}\n`
  );
});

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
