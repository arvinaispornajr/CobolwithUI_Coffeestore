# IVY Posters

IVY Posters is a classroom project for browsing and ordering movie poster prints. Its checkout demonstrates how a browser interface, a Node.js API, and a GnuCOBOL program can work together:

```text
Browser UI → Node.js API → GnuCOBOL checkout program
```

The browser displays the movie collection, poster choices, sizes, and a shopping cart. Node.js serves the website, validates API requests, and manages the in-memory catalog. For checkout, it sends the order and current stock to the compiled COBOL program. COBOL checks stock and calculates the confirmed total; Node.js updates the catalog and returns a receipt.

This is a demo only. It does not process real payments or provide customer accounts. Inventory is held in the running Node.js process and resets when the server restarts.

## Run in GitHub Codespaces

Codespaces provides the development environment in your browser. The project’s container installs GnuCOBOL, and its setup command builds the COBOL program when the Codespace is created.

1. Open this project in GitHub Codespaces and wait for setup to finish.
2. In the Codespaces terminal, build the checkout program:

   ```sh
   npm run build:cobol
   ```

3. Start the website and API:

   ```sh
   npm start
   ```

4. Open port **4173** from the Codespaces notification or the **Ports** tab. The app is served from that forwarded port.

The server listens on port `4173` by default. It uses the `PORT` environment variable instead if one is set. If the build reports that `cobc` is missing, rebuild the Codespace container so its GnuCOBOL installation is applied. After editing `backend/shop.cbl`, run `npm run build:cobol` again before restarting or testing the app.

## Shop features

- The collection contains **10 movies**, each with **Variant A**, **Variant B**, and **Variant C** poster artwork (30 poster variants total).
- Each poster variant starts with **20 in-stock copies**.
- Choose a print size: **Small**, **Medium**, or **Large**.
- Each movie belongs to one of three base-price tiers: **₱150**, **₱200**, or **₱250**. Size multipliers are **1×** for Small, **1.5×** for Medium, and **2×** for Large.
- Add poster and size selections to the cart, adjust quantities, and confirm an order.
- A successful checkout shows a receipt with the ordered posters, sizes, quantities, unit prices, and subtotals. Stock is updated only after COBOL confirms the order.
- The **Reset inventory** button restores the starting stock. It does not clear the cart.

The cart total shown before checkout is an estimate. The COBOL program confirms the final total and available stock. Checkout confirms an order for this demo only; **no payment is collected or processed**.

## API

The Node.js server serves the website and these JSON endpoints. Prices and totals ending in `Cents` are amounts in centavos: for example, `15000` represents **₱150.00**.

### `GET /api/status`

Runs a health check against the compiled COBOL program.

Success (`200`):

```json
{
  "api": "connected",
  "cobolConnected": true
}
```

If COBOL is unavailable or responds unexpectedly, the server returns `503` with `api`, `cobolConnected: false`, and an `error`; it may also include `detail` and `fix` to help diagnose the problem.

### `GET /api/products`

Returns the current catalog and stock levels:

```json
{
  "products": [
    {
      "id": "ODY-1",
      "name": "The Odyssey",
      "variant": "Variant A",
      "tier": "III",
      "basePriceCents": 25000,
      "priceCents": 25000,
      "stock": 20,
      "image": "/assets/posters/ODY-1.webp"
    }
  ]
}
```

The real response contains all 30 poster variants. `priceCents` is the same base price as `basePriceCents`; the selected print size determines the final unit price.

### `POST /api/checkout`

Submit a non-empty `items` array. Each item must have a product variant ID, a size ID (`small`, `medium`, or `large`), and a positive integer quantity. A poster-and-size combination may appear only once per order.

Request:

```json
{
  "items": [
    {
      "productId": "ODY-1",
      "sizeId": "small",
      "quantity": 1
    }
  ]
}
```

On success (`200`), the response has this shape:

```text
{
  items: [receipt item, ...],
  products: [updated product, ...],
  totalCents: integer
}
```

Each receipt item has the following fields:

```json
{
  "id": "ODY-1",
  "name": "The Odyssey",
  "variant": "Variant A",
  "size": "Small",
  "quantity": 1,
  "unitPriceCents": 25000,
  "subtotalCents": 25000
}
```

`products` is the full array of 30 updated product records, with the same fields as in `GET /api/products` and stock updated after the order. The response’s `items` and `totalCents` are used to display the receipt in the browser.

Common error statuses include `400` for invalid input or an unknown product, `409` when requested quantities exceed stock, `502` when the COBOL program returns an unexpected-format or inconsistent checkout result, and `503` when the COBOL checkout program cannot run. Error responses include an `error` field; some also include a `code`, `productId`, `detail`, or `fix`. Failed checkouts do not update stock.

### `POST /api/reset`

Takes no request body. Restores every poster variant to its starting stock of 20 and returns the catalog in the same `{ "products": [...] }` shape as `GET /api/products`.

Unknown API routes return `404` with an `error` field. Request bodies must be valid JSON and cannot exceed 16,384 characters.

## Project structure

- `index.html` — page structure and store content.
- `styles.css` — layout, visual styles, and responsive design.
- `app.js` — loads the catalog, builds the collection and product views, manages the cart, and submits checkout/reset requests.
- `server.js` — serves the website and API, validates checkout, invokes COBOL, and updates in-memory stock.
- `backend/shop.cbl` — validates stock and calculates checkout totals.
- `backend/shop` — compiled COBOL executable created by the build command; do not edit this generated file.
- `scripts/build-cobol.sh` — checks for the GnuCOBOL compiler and builds `backend/shop`.
- `assets/posters/` — poster artwork used by the catalog.
- `.devcontainer/` — Codespaces container and setup configuration.
- `package.json` — project scripts, including `npm run build:cobol` and `npm start`.

## Classroom layers

1. **Browser UI:** `index.html`, `styles.css`, and `app.js` present the catalog and manage the cart.
2. **API:** `server.js` serves the UI, validates requests, and coordinates the catalog and checkout.
3. **Checkout program:** `backend/shop.cbl` checks available stock and calculates the total; Node.js uses its response to confirm the order and update inventory.
