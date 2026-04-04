# Amazon Cart Reader

Chrome Manifest V3 extension that scrapes Amazon order history, builds a local preference profile using Gemini Flash, and inspects the currently open Amazon cart page.

## Structure

```
amazon-cartreader/
├── frontend/   ← Chrome extension (load this folder in Chrome)
│   ├── manifest.json
│   ├── popup.html / popup.css / popup.js
│   ├── content.js          (cart parser + shoe-size warning modal)
│   ├── order-profile.js    (fetch, parse, and profile pipeline)
│   └── orders-scraper.js   (Amazon order history page scraper)
├── backend/    ← Local Node.js server
│   ├── server.js           (SQLite persistence + Gemini API)
│   └── imported-orders.example.json
├── package.json
└── .gitignore
```

## Load in Chrome

1. Open `chrome://extensions`.
2. Enable Developer mode.
3. Click **Load unpacked**.
4. Select the `frontend/` folder.

## Use

### Scraper flow (recommended — no files needed)

1. Run `GEMINI_API_KEY=your-key npm start` to start the backend.
2. Navigate to `amazon.com/your-orders/orders` in Chrome.
3. Open the extension popup — a scraper panel appears.
4. Click **Collect orders from this page**, then paginate and repeat.
5. Click **Build profile from collected orders** when done.
6. Gemini extracts your top colors, sizes, flavors, scents, brands, and categories. The profile is stored in `chrome.storage.local` and backed up to the local SQLite database.

### Backend file flow (optional — for pre-exported data)

1. Copy `backend/imported-orders.example.json` to `backend/imported-orders.json` and replace with real records.
2. Run `GEMINI_API_KEY=your-key npm start`.
3. Open the extension popup and click **Use real order history**.

## Backend

`npm start` launches a zero-dependency Node.js server at `http://localhost:3000`.

| Endpoint | Method | Description |
|---|---|---|
| `/api/health` | GET | Server status + SQLite stats |
| `/api/imported-orders` | GET | Serve orders (SQLite → file fallback) |
| `/api/imported-orders` | POST | Save scraped orders to SQLite |
| `/api/order-preference-profile` | GET | Retrieve latest profile snapshot from SQLite |
| `/api/order-preference-profile` | POST | Save profile snapshot to SQLite |
| `/api/ai-preference-profile` | GET | Run Gemini on file/SQLite orders |
| `/api/ai-preference-profile` | POST | Run Gemini on provided order records |

**Gemini API key** — set via environment variable (never committed):

```
GEMINI_API_KEY=your-key npm start
```

If the key is missing the AI endpoint returns 503; the extension silently falls back to rule-based parsing.

## ImportedOrderItem shape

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

## Notes

- SQLite database is stored at `backend/amazon-cart-reader.sqlite` (git-ignored).
- `backend/imported-orders.json` is git-ignored; use `imported-orders.example.json` as a reference.
- No sample data is returned unless the server is started with `USE_SAMPLE_DATA=true`.
- The extension tries `localhost:3000` then `127.0.0.1:3000` then port `3001` fallbacks.
- Preferred shoe size is stored in `chrome.storage.local`; shoe items with a mismatched size trigger a warning modal on the cart page.
