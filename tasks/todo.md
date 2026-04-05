# Task Plan

Date: 2026-04-05
Task: Complete end-to-end return-risk workflow (profile normalization, deterministic scoring, Gemini reasoning, cart interventions, and backend/profile sync) without rebuilding the app.

## Plan
- [completed] Extend profile normalization in `frontend/order-profile.js` with `topSizesByCategory`, repeat patterns, consumable-aware duplicate logic, and aggregate return signals.
- [completed] Add deterministic return-risk engine for cart items with structured signal output and sustainability impact estimates.
- [completed] Wire popup flow to use deterministic scoring + optional Gemini reasoning and render intervention labels/actions in cart UI.
- [completed] Add backend reasoning endpoint that accepts only structured summaries and calls Gemini 2.0 Flash Lite.
- [completed] Finish persistence wiring so popup saves profile locally and optionally to backend SQLite while syncing latest profile version.
- [completed] Run verification checks and document test plan/results.

## Outcome
- Added richer normalized profile intelligence (`topSizesByCategory`, `repeatPurchasePatterns`, `possibleReturnSignals`, brand affinity with recency, consumable-aware behavior, category price/quantity stats).
- Implemented deterministic cart return-risk + accidental-order scoring and sustainability impact estimation before any LLM call.
- Added optional Gemini reasoning endpoint (`/api/return-risk-reasoning`) that only accepts structured summaries and returns strict JSON decisions.
- Wired popup flow to sync profile versions with backend, persist profile/orders optionally to SQLite, and render risk/intervention/sustainability guidance for cart items.
- Verified syntax for all modified JS files and ran targeted runtime checks for duplicate detection, size mismatch detection, and consumable-vs-non-consumable accidental-order logic.
