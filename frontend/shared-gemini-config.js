/**
 * Single source of truth for Gemini model IDs (matches backend GEMINI_MODEL_CANDIDATES).
 * Load before eco-engine.js and return-risk-engine.js.
 */
(function attachIntentCartGeminiModels(global) {
  "use strict";

  global.INTENTCART_GEMINI_MODEL_CANDIDATES = Object.freeze([
    "gemini-2.5-flash-lite",
    "gemini-2.5-flash"
  ]);
})(typeof globalThis !== "undefined" ? globalThis : this);
