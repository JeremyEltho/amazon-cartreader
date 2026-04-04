# Amazon Cart Reader

Chrome Manifest V3 extension that imports normalized Amazon order history from a backend, builds a local preference profile, and reads the contents of the currently open Amazon.com cart page.

## Load in Chrome

1. Open `chrome://extensions`.
2. Enable Developer mode.
3. Click Load unpacked.
4. Select this folder: `/Users/Projects/amazon-cartreader`.

## Use

1. Create `imported-orders.json` in this folder only if you have real normalized order records to provide (do not use placeholder/example data for profile generation).
2. Run `npm start` in this folder to launch the local backend at `http://localhost:3000/api/imported-orders`.
3. Open the extension popup.
4. On an Amazon order-history page, click `Collect all order pages (safe mode)` to crawl pagination automatically with throttled delays, then build the profile from the collected orders. Use backend import only with real order data.
5. Review the completion summary, including indexed orders and top colors, sizes, flavors, scents, categories, and brands.
6. Save your preferred shoe size in the popup. The extension defaults to `9`.
7. Open your Amazon.com cart in a browser tab.
8. Review the parsed item titles, prices, quantities, and subtotal in the popup.
9. If a cart item looks like footwear and its parsed size is not your saved size, the cart page shows an automatic warning modal and the popup shows the same warning state.

## Backend Contract

The popup expects the backend to return either:

- A raw array of `ImportedOrderItem` objects
- An object with an `items`, `orders`, `records`, or `data` array

Each imported item should follow this shape:

```ts
type ImportedOrderItem = {
  orderId: string;
  orderDate: string;
  productTitle: string;
  asin?: string;
  category?: string;
  brand?: string;
  variantText?: string;
  quantity: number;
  unitPrice?: number;
  currency?: string;
  returned?: boolean;
  returnReason?: string | null;
};
```

The import pipeline infers colors, sizes, flavors, scents, pack counts, category, brand, price bucket, and repeat purchase count using extensible parsing rules plus token-based fallbacks.

## AI Preference Extraction (Gemini Flash)

The backend uses `gemini-2.5-flash-lite` (cheapest model) to extract preference signals from your order history. After the rule-based profile is built in the popup, the extension also calls `/api/ai-preference-profile` and merges the AI-detected top colors, sizes, flavors, scents, categories, and brands into the stored profile.

**Setup:**

Store your key locally in a `.env` file (git-ignored):

```bash
cp .env.example .env
```

Then set `GEMINI_API_KEY` in `.env` (or export it in your shell) before starting the backend:

```
GEMINI_API_KEY=your-key npm start
```

If the AI endpoint is unreachable or the key is missing, the extension silently falls back to the rule-based profile — no error is shown to the user.

**Endpoints:**

| Path                             | Description                                              |
| -------------------------------- | -------------------------------------------------------- |
| `GET /api/health`                | Server status                                            |
| `GET /api/imported-orders`       | Raw normalized order records from `imported-orders.json` |
| `GET /api/ai-preference-profile` | Gemini-extracted preferences (requires `GEMINI_API_KEY`) |

## Notes

- The extension only reads the active `amazon.com` cart tab for live cart parsing.
- Background order crawling checks Amazon session cookies first, then scans pages with randomized pacing to reduce CAPTCHA risk.
- `npm start` launches a zero-dependency backend that serves `imported-orders.json` if present.
- Order-history import tries `http://localhost:3000/api/imported-orders` first, then common localhost fallbacks such as `127.0.0.1:3000` and port `3001`.
- Preferred shoe size is stored locally using Chrome extension storage.
- The generated order preference profile is stored locally in `chrome.storage.local`.
- DOM selectors are defensive, but Amazon markup changes can require updates.
