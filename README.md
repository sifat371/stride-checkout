# Stride Checkout

[Live checkout](https://stride-checkout.onrender.com/) · [Test bench](https://stride-checkout.onrender.com/#tests) · [35-second walkthrough](https://raw.githubusercontent.com/sifat371/stride-checkout/main/evidence/walkthrough.mp4) · [CI](https://github.com/sifat371/stride-checkout/actions/workflows/check.yml)

What happens if you tap **Place order**, the server saves your order, and the connection drops before you see a receipt?

I built Stride to explore that failure with a small shoe store. You can retry the checkout and get the original receipt, even if the browser sends a different request key. If you actually want a second pair, **Start a new order** gives you a fresh checkout.

The demo runs React, Node.js 24 and SQLite on Render. Payment and pickup are simulated. The free instance may take about a minute to wake up. Its disk is temporary, so orders can disappear when the service spins down, restarts or redeploys.

## Try to create a duplicate

1. Open the [checkout](https://stride-checkout.onrender.com/), select a size and enable **Delay confirmation (3s)** and **Send 10 parallel requests** under **Demo options**.
2. Tap **Place order** a few times. On a fresh checkout, expect one new order and nine replays. Refresh the page and compare the order ID with the original receipt.
3. Open the [test bench](https://stride-checkout.onrender.com/#tests) and select **Run all tests**. Expand **New key on every click**. It sends 20 different request keys for the same purchase. All 20 responses should point to one order.

Each scenario uses a separate guest and sends real HTTP requests. The saved order count comes from SQLite. Download the responses as JSON or inspect a [sample run](evidence/bench-results.json).

![Results of the four checkout scenarios](evidence/bench.png)

## Why the checkout ID matters

My first approach relied on an idempotency key. That works when a client retries the same request with the same key. A second click can generate a new key, though, and both requests then look like new purchases. Matching the contents of the cart would create the opposite problem. A customer might legitimately order the same shoes twice.

Stride gives each purchase a server-issued checkout ID. This column in the [orders table](storage.mjs) limits each checkout to **at most one stored order**.

```sql
checkout TEXT NOT NULL UNIQUE REFERENCES checkouts(id)
```

Here's what happens when you place an order.

1. [React](src/app.jsx) blocks repeated clicks before the first asynchronous call. [The checkout client](src/checkout.js) saves the cart and request key in IndexedDB so a reload or another tab can recover the pending purchase.
2. [The HTTP handler](server.mjs) validates the cart against the [catalog](catalog.mjs). The server sets the price.
3. Inside a SQLite transaction, the store checks ownership and key reuse, then tries to insert the order. If the checkout already has an order, the store compares the normalized carts. A match returns the original receipt. A mismatch returns `409 Conflict`.
4. The server sends the receipt after commit. If it crashes between those steps, the next retry finds the saved order. If the transaction fails before commit, both the order and the request record roll back together.

Starting another order requires the ID of the completed checkout. A delayed retry still refers to the old checkout, so it cannot place an order against the new one.

## Run locally

With Node.js 24 installed, run this from the repository root. The compiled frontend is checked in, so you can skip dependency installation for this step.

```sh
node server.mjs
```

Open [localhost:3000](http://localhost:3000). By default, the app stores orders in `stride.sqlite` in the working directory. Set `PORT` or `DB_FILE` to change either default.

To run the [Docker image](Dockerfile) with a local volume that survives container removal:

```sh
docker build -t stride .
docker run --rm -p 127.0.0.1:3000:3000 -v stride-data:/data stride
```

## Verify the behavior

Run the [API tests](tests/api.test.mjs) with `npm test`. They use temporary databases and require only Node.js 24.

The concurrency test starts four Node processes against one SQLite file and sends 100 requests with different keys. It checks for one creation, 99 replays, identical receipts and one database row. Another test [terminates the server](tests/worker.mjs) after commit, before it can send a response. The live test bench simulates that failure by discarding the first receipt.

To rebuild the UI and run the [Playwright tests](tests/checkout.spec.mjs):

```sh
npm ci
npm run build
npx playwright install chromium
npm run e2e
```

The browser tests use a separate server on port 3917 with an in-memory database. They cover repeated taps, two tabs, lost responses, reloads and intentional repeat purchases. Set `CHROMIUM_PATH` to use an existing Chromium executable. Restart the local server after rebuilding the UI.

[GitHub Actions](.github/workflows/check.yml) also checks that the committed frontend matches a fresh build. Saved test output is available for the [API](evidence/api.txt) and [browser](evidence/browser.txt) suites.

## HTTP API

Use `Authorization: Bearer <guest-token>` on every request. Generate a random UUID v4 for each guest and keep it private. The server stores a digest of the token.

| Request | Additional headers | Response |
| --- | --- | --- |
| `POST /api/checkout` | Omit `Checkout-Id` to resume. Send the completed checkout ID to start another purchase. | Current checkout ID and any saved receipt |
| `POST /api/orders` | `Checkout-Id`, `Idempotency-Key` (UUID v4), `Content-Type: application/json` | `201` for a new order or `200` for a replay |
| `GET /api/orders` | `Checkout-Id` | Receipt and database counts for that checkout |

Example body for `POST /api/orders`:

```json
{
  "sku": "FLOW-01-BL",
  "size": 42,
  "quantity": 1,
  "store": "Dhanmondi, Dhaka"
}
```

After a timeout or `503`, retry with the same checkout ID, request key and body. A `409` on submission means the cart conflicts with an existing order or the key belongs to another checkout. Invalid cart fields return `422`. Unknown checkouts and checkouts owned by another guest both return `404`.

## Where the guarantee ends

All writers need to share one SQLite database. Independent copies cannot enforce a unique checkout ID across databases. Clearing browser storage creates a new guest, which loses access to the previous guest's receipts.

For a real store, I would use durable storage, tie purchases to authenticated sessions, limit request rates and define how long to retain guest data. Charging a card or dispatching a shipment would need its own retry protection. A unique order row alone cannot prevent a second charge.

---

Built by Md. Sifat. I used AI to help with design, implementation, tests and documentation. The shoe image was generated for this project. Licenses for Manrope, Lucide and React are in [public/](public/).
