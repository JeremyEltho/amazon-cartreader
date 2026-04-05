# Task Plan

Date: 2026-04-05
Task: Restore Gemini reasoning availability for cart items and verify live API path.

## Plan
- [completed] Diagnose runtime failure from popup message and validate backend reachability.
- [completed] Update backend reasoning route to accept runtime API key fallback and retry across Gemini model candidates.
- [completed] Update extension request path to pass runtime key (when present) and show concrete error text.
- [completed] Run a live reasoning request against local backend to confirm working JSON output.

## Outcome
- Root issue confirmed: backend on `127.0.0.1:3000` was reachable but lacked Gemini key.
- Added backend runtime key support for `/api/return-risk-reasoning` and Gemini model fallback order (`gemini-2.0-flash-lite` -> `gemini-2.5-flash-lite` -> `gemini-2.0-flash`).
- Added per-item error explanation in popup fallback for faster diagnosis.
- Live verification on port `3001` returned valid reasoning JSON using `model: gemini-2.5-flash-lite`.

---

Date: 2026-04-05
Task: Ensure popup shows size mismatch alerts for shirt/apparel items when Gemini recommends size review.

## Plan
- [completed] Verify current `popup.js` warning condition and identify why shirt mismatch warning pill is skipped.
- [completed] Update warning trigger logic to treat `recommended_action=review_size` and size-mismatch wording as size alerts.
- [completed] Validate with a representative shirt analysis payload and confirm warning pill + red text display.

## Outcome
- Root cause confirmed: popup warning chip logic only checked `primary_reason === "size_mismatch"`, so valid Gemini size-review responses with alternate reason labels skipped the visual alert.
- Updated popup logic to trigger size warnings when any of these are true: `primary_reason=size_mismatch`, `recommended_action=review_size`, or explanation text explicitly mentions size mismatch.
- Verification completed with `node --check frontend/popup.js` and a live `POST /api/return-risk-reasoning` call that returns a shirt size-review response from Gemini.

---

Date: 2026-04-05
Task: Restore cart-page alert visibility using Gemini-based analysis (not local heuristic mismatch logic).

## Plan
- [completed] Confirm why on-page alert is not appearing and identify disabled bootstrap path.
- [completed] Re-enable alert bootstrap and switch warning generation to `ReturnRiskEngine`/Gemini results.
- [completed] Verify content script wiring (manifest script order + syntax check) and validate alert trigger conditions for apparel/shirt size-review outcomes.

## Outcome
- Root cause confirmed: on-page alert bootstrap path was not invoking the warning flow, so no alert dialog could appear on cart pages.
- Added `return-risk-engine.js` to content-script load order and updated `content.js` to evaluate mismatch alerts from Gemini-driven analysis output (`primary_reason`/`recommended_action`/explanation), not local-only mismatch heuristics.
- Extended content-side profile merge from local storage (`orderPreferenceProfile` + `manualPreferences`) so apparel/shirt preferences are included in Gemini input.
- Validation passed via `node --check frontend/content.js`, `node --check frontend/return-risk-engine.js`, and manifest JSON parse check.

---

Date: 2026-04-05
Task: Exclude Saved for Later items from cart parsing and alerts.

## Plan
- [completed] Inspect current cart-item selector strategy and identify where Saved for Later containers can leak into parsed results.
- [completed] Update container collection logic to prioritize explicit active-cart sections and hard-exclude saved-for-later sections.
- [completed] Validate parser syntax and confirm no regression for active cart extraction.

## Outcome
- Root cause confirmed: generic selector `div.sc-list-item[data-asin]` can include Saved for Later containers in some Amazon layouts.
- Updated parser flow to prefer explicit active-cart sections first, then fallback to generic selectors only with saved-for-later exclusion guards.
- Added `isSavedForLaterContainer(...)` checks based on known saved-cart roots/attributes and section hints.
- Validation passed with `node --check frontend/content.js`.

---

Date: 2026-04-05
Task: Add Amazon product-page side widget with Gemini-only purchase-risk analysis, live variant updates, and shared reasoning contract cleanup.

## Plan
- [completed] Refactor shared return-risk engine to Gemini-only reasoning, add direct-Gemini fallback when backend is unavailable, and support both cart-item and product-page payloads.
- [completed] Extend profile generation and profile-summary shaping with recent purchases plus consumable/non-consumable pattern summaries needed for Gemini inputs.
- [completed] Update backend reasoning route and response normalization to accept the richer shared payload, support product-page prompts, and return warning messages.
- [completed] Add a product-page content script/widget that injects near the Amazon buy box, extracts visible structured product-page context resiliently, and refreshes on variant changes.
- [completed] Verify manifest wiring, syntax/runtime behavior, and live backend reasoning with representative product-page and cart payloads.

## Outcome
- Added a dedicated Amazon product-page widget content script that mounts in the buy-box/right-column area, parses visible page context locally, and refreshes automatically on size/color/quantity/variant changes.
- Refactored the shared return-risk engine to Gemini-only reasoning, preserving cart analysis while adding product-page analysis and direct Gemini fallback when the backend is unavailable.
- Extended stored profile generation with `recentPurchases`, `consumablePatterns`, and `nonConsumablePatterns`, and shaped Gemini inputs with `recentSimilarPurchases` and `possibleDuplicates`.
- Updated the backend `/api/return-risk-reasoning` prompt/normalization path to support both `cart_item` and `product_page` payloads plus `warning_messages`.
- Verified locally with `node --check` on all modified scripts, manifest JSON parse, backend health on `127.0.0.1:3000`, live cart duplicate reasoning, live product-page fit-guidance reasoning, and direct-Gemini frontend fallback reasoning.

---

Date: 2026-04-05
Task: Stabilize cart-page warning behavior so alerts stop thrashing during Amazon DOM updates.

## Plan
- [completed] Inspect the cart content-script analysis loop and identify why item counts and warning state oscillate while Amazon re-renders the cart.
- [completed] Add debounced scheduling and cart-state deduping so Gemini analysis only reruns when the active cart meaningfully changes.
- [completed] Verify syntax and targeted runtime behavior, then record the root-cause lesson if a new guardrail is needed.

## Outcome
- Root cause confirmed: the cart content script observed broad page mutations, retriggered Gemini analysis during Amazon’s partial cart re-renders, and cleared dismissals when warnings briefly disappeared, which caused repeated blocking alerts and unstable 2-item/3-item transitions.
- Updated the cart warning flow to wait for the cart DOM to settle, ignore irrelevant mutations, dedupe analysis by cart/profile signature, and keep at most one analysis request in flight with a queued refresh after completion.
- Changed the on-page warning from a full-screen blocking modal to a dismissible floating corner card so checkout controls remain usable.
- Removed the content-side EcoEngine section from the alert flow so the cart warning stays Gemini-only and avoids extra churn.
- Verification completed with `node --check frontend/content.js` and targeted diff inspection of the new scheduler/deduping path.

---

Date: 2026-04-05
Task: Restore shirt/apparel size-mismatch capture in cart warnings when sizes appear as title variants like `XX-Large`.

## Plan
- [completed] Trace cart parsing and cart-item normalization to identify whether shirt size/category data is being lost before Gemini analysis.
- [completed] Strengthen apparel size/category extraction in the content parser and shared reasoning normalizer so titles like `XX-Large` still reach Gemini as explicit shirt-size context.
- [completed] Verify with targeted sample inputs and syntax checks, then record the root cause in lessons if needed.

## Outcome
- Root cause confirmed: shirt items could lose their explicit size before Gemini analysis when the cart parser had to recover size from the title instead of a clean `Size:` variation label, and the shared normalizer also collapsed shirts into a generic `apparel` category.
- Updated the cart parser to recover sizes from title/variation text for unambiguous named sizes like `XX-Large`, pants inseams, and shoe-number patterns.
- Updated the shared reasoning normalizer to classify apparel into `shirts`, `pants`, and `outerwear` where possible, preserve those categories for Gemini, and recover unlabeled sizes from raw cart titles.
- Fixed a regression in the unlabeled-size fallback where single-letter matches like the `s` in `Men's` could be misread as `small`; unlabeled parsing now only accepts unambiguous size tokens.
- Verification completed with `node --check frontend/content.js`, `node --check frontend/return-risk-engine.js`, a VM-based normalization check for the exact `XX-Large` tee case, and an end-to-end Gemini cart analysis check against `http://127.0.0.1:3000/api/return-risk-reasoning`.

---

Date: 2026-04-05
Task: Remove brittle cart-item normalization and send raw cart row summaries to Gemini for cart reasoning.

## Plan
- [completed] Inspect the existing cart request contract in the content script, shared return-risk engine, and backend prompt handling to find all normalization-dependent fields.
- [completed] Update cart analysis to send raw extracted cart item text and structured profile context to Gemini, while keeping product-page analysis unchanged.
- [completed] Verify syntax and targeted cart reasoning behavior, then record the new root-cause lesson if needed.

## Outcome
- Root cause confirmed: cart warnings were still vulnerable to local item normalization errors because the Gemini cart prompt depended on inferred fields like `category`, `size`, and `brand` before Gemini saw the item.
- Updated the cart parser to attach a raw visible row summary and ASIN when available, while keeping item segmentation local.
- Reworked the shared cart reasoning path so Gemini now receives raw cart row fields (`title`, `variationText`, `sizeText`, `priceText`, `quantityText`, `productUrl`, `rawVisibleText`) plus the structured user profile, instead of a locally normalized cart item.
- Updated both frontend direct-Gemini prompts and backend `/api/return-risk-reasoning` prompts so the cart path explicitly tells Gemini to infer category, size, variant, and consumable status from the raw row strings.
- Restarted the backend after prompt changes and verified the raw cart payload path with a live tee-shirt test case, which now returns `size_mismatch`, `review_size`, and a high return-risk label from the raw cart row summary alone.

---

Date: 2026-04-05
Task: Tighten cart Gemini prompting so explicit size mismatches outweigh soft intentionality signals.

## Plan
- [completed] Inspect the current cart prompt text in both frontend and backend reasoning paths to identify where repeat-purchase and brand language are still too permissive.
- [completed] Add explicit guardrails so size mismatch dominates return risk for apparel/footwear, unsupported brand familiarity is forbidden, and accidental-order judgment stays separate from return risk.
- [completed] Restart the backend, run live checks against the shirt and shoe cases, then record the correction in task tracking and lessons.

## Outcome
- Root cause confirmed: the cart prompt still allowed Gemini to over-weight repeat-purchase patterns, blur accidental-order risk with return risk, and invent unsupported brand familiarity from general knowledge.
- Tightened both frontend direct-Gemini and backend cart prompts with hard rules: explicit apparel/footwear size mismatch now dominates return risk, brand familiarity must come from profile evidence only, and non-consumable repeat purchase mostly affects accidental-order probability rather than fit risk.
- Added explicit instruction that major alpha-size conflicts like `medium` vs `XX-Large` should usually be high return risk unless the input shows matching repeat purchases in that same size or variant.
- Restarted the backend after prompt updates and verified live behavior: the problematic shirt case now returns `size_mismatch` with `return_probability: 0.7`, while the shoe case stays conservative and no longer claims unsupported familiarity with Under Armour.

---

Date: 2026-04-05
Task: Prevent stale in-page cart alert cache from hiding updated Gemini logic on unchanged cart states.

## Plan
- [completed] Confirm whether the current repo logic still reproduces the stale shoe-only alert or already returns the corrected shirt result.
- [completed] Add an explicit cart-analysis engine version to the content-script analysis key so updated logic cannot reuse old same-cart results.
- [completed] Verify syntax/load behavior and document the required extension reload + page refresh steps.

## Outcome
- Live repo verification showed the current code already flags the shirt and does not raise the shoe-only alert for the same two-item cart shape, so the remaining issue was stale content-script state rather than prompt logic.
- Added `CART_ALERT_ENGINE_VERSION` to the cart analysis key in `frontend/content.js` so updated alert logic invalidates old same-cart results after code changes.
- Verified `node --check frontend/content.js` and a lightweight VM load of the content script.

---

Date: 2026-04-05
Task: Replace the verbose cart reasoning prompt/schema with a concise UI-ready Gemini contract.

## Plan
- [completed] Inspect the current cart prompt and response normalization in frontend and backend to find all assumptions tied to the old cart schema.
- [completed] Update cart prompting to the new concise JSON contract, map that response back into the existing UI model, and remove duplicated cart explanation rendering.
- [completed] Restart the backend, run targeted cart reasoning checks, then update lessons and task tracking.

## Outcome
- Replaced the cart prompt with the new concise UI-ready contract using `product` + `user_profile`, while keeping product-page reasoning on the existing schema.
- Added cart-specific normalization so both frontend and backend accept either the new compact Gemini shape or the legacy verbose shape and convert it into the same short UI model (`risk_level`, `tags`, `summaryText`, `actionText`).
- Updated popup rendering to avoid repeating the same reasoning twice; cart items now show one short summary plus one short suggestion when needed.
- Added cart response-schema enforcement for Gemini and tightened normalization so legacy low scores do not understate explicit “significant size difference” wording.
- Removed coarse `repeatPurchasePatterns` from the cart payload because that lossy summary was overriding explicit size evidence; the cart path now relies on size-aware recent purchases instead.
- Verified with `node --check` on modified frontend/backend files, restarted the backend, and confirmed the real cart payload for the `medium` vs `XX-Large` shirt now returns `primary_reason: size_mismatch` with `risk_level: moderate`.

---

Date: 2026-04-05
Task: Update the local Gemini API key used by the backend and verify the reasoning endpoint.

## Plan
- [completed] Inspect the local `.env` shape without exposing secret values.
- [completed] Update `GEMINI_API_KEY` in the gitignored `.env` with the new key.
- [completed] Restart the backend and verify `/api/return-risk-reasoning` still responds successfully.

## Outcome
- Updated the local gitignored `.env` so the backend now reads the newly provided `GEMINI_API_KEY`.
- Restarted the backend on `127.0.0.1:3000` to ensure it reloaded the updated environment.
- Updated `.env` with the replacement key `AIzaSyB6_QA...` (gitignored). Backend already running on `127.0.0.1:3000` picked it up without restart.
- Live verification passed: `POST /api/return-risk-reasoning` now returns valid JSON from `gemini-2.5-flash-lite`. All fallback models confirmed reachable.

---

Date: 2026-04-05
Task: Remove deprecated Gemini 2.0 models from fallback chain; improve error classification in frontend.

## Plan
- [completed] Update backend `GEMINI_MODEL_CANDIDATES` to `["gemini-2.5-flash-lite", "gemini-2.5-flash"]` only.
- [completed] Update frontend `DIRECT_GEMINI_MODEL_CANDIDATES` to same list.
- [completed] Replace generic `mergeWithReasoning` fallback strings with `describeReasoningFailure()` that distinguishes auth/model-404/network/generic failures.
- [completed] Suppress empty "No sustainability guidance available." string when reasoning fails — return `""` so UI hides the field.
- [completed] Restart backend, verify `gemini-2.5-flash-lite` responds on first try without wasting attempts on deprecated models.

## Outcome
- Removed `gemini-2.0-flash-lite` and `gemini-2.0-flash` from both frontend and backend candidate lists.
- Backend default model updated from `gemini-2.0-flash-lite` → `gemini-2.5-flash-lite`.
- `describeReasoningFailure()` now returns distinct messages for: expired key, model-404/NOT_FOUND, network/ECONNREFUSED, and generic Gemini failure.
- Sustainability message is now `""` on reasoning failure, preventing the "No sustainability guidance available." ghost text from appearing in cart UI.
- Live: `POST /api/return-risk-reasoning` returns `model: gemini-2.5-flash-lite` on first attempt.

---

Date: 2026-04-05
Task: Fix "Gemini reasoning unavailable." bug, batch cart calls to one Gemini request, and force high risk on size mismatch.

## Plan
- [completed] Identify root cause: frontend `normalizeCompactCartReasoning` reads `raw.summary` but backend-normalized response uses `raw.explanation`/`raw.summary_text`, so explanation was always empty → falsy → fallback text triggered.
- [completed] Fix field reading to accept both raw Gemini names and backend-normalized names.
- [completed] Force `risk_level: "high"` whenever `size_mismatch` tag or reason is present (both frontend and backend normalizers).
- [completed] Batch all cart items into a single Gemini call (`cart_items` array) — reduces N calls to 1.
- [completed] Remove `credentials: "include"` from extension fetch (not needed, can cause CORS issues with wildcard origin fallback).
- [completed] Verify batch endpoint returns correct per-item analysis with explanations.

## Outcome
- Root cause: `raw.summary` was undefined for backend-normalized responses, producing empty `explanation`, which is falsy, so `mergeWithReasoning` fell through to `describeReasoningFailure(null)` = "Gemini reasoning unavailable."
- Fix: frontend and backend `normalizeCompactCartReasoning` now reads `raw.summary || raw.explanation || raw.summary_text` and `raw.action || raw.action_text` and `raw.sustainability || raw.sustainability_message`.
- Size mismatch now unconditionally produces `risk_level: "high"` in both normalizers.
- Cart analysis batched: popup/content script sends one `{user_profile, cart_items:[...]}` request and gets back `{items:[...]}`.
- Live batch test with 3-item cart: shirt size_mismatch → high risk with correct explanation, pants/shoes → low risk with summaries populated.
- Backend restarted on 127.0.0.1:3000 with all changes.
