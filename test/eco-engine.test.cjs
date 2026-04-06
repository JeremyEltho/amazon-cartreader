"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function loadEcoEngine() {
  const dir = path.join(__dirname, "../frontend");
  const sandbox = { window: {}, console };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(dir, "shared-gemini-config.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(dir, "eco-engine.js"), "utf8"), sandbox);
  return sandbox.window.EcoEngine;
}

test("computeEcoStats returns categoryBreakdown and monthlyCo2ByMonth", () => {
  const EcoEngine = loadEcoEngine();
  const records = [
    {
      orderId: "1",
      orderDate: "2024-06-15T12:00:00Z",
      productTitle: "USB-C Hub",
      quantity: 1,
      returned: false
    },
    {
      orderId: "2",
      orderDate: "2024-06-20T12:00:00Z",
      productTitle: "Running Shoes",
      quantity: 1,
      returned: true
    }
  ];
  const stats = EcoEngine.computeEcoStats(records);

  assert.ok(stats);
  assert.ok(Array.isArray(stats.categoryBreakdown));
  assert.ok(stats.categoryBreakdown.length >= 1);
  assert.ok(Array.isArray(stats.monthlyCo2ByMonth));
  assert.strictEqual(typeof stats.lifetimeCo2Kg, "number");
});

test("scoreCart returns grade and warnings array", () => {
  const EcoEngine = loadEcoEngine();
  const cartItems = [{ title: "Paperback Novel", quantity: 2 }];
  const out = EcoEngine.scoreCart(cartItems, null);

  assert.ok(out);
  assert.ok(/^[A-F]$/.test(out.grade));
  assert.ok(Array.isArray(out.warnings));
});
