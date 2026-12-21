# Stride · One order per checkout

[Try the checkout](https://sifat371.github.io/stride-checkout/) · [Run the four demo tests](https://sifat371.github.io/stride-checkout/#tests) · [GitHub Actions](https://github.com/sifat371/stride-checkout/actions/workflows/check.yml)

The [GitHub Pages demo](https://github.com/sifat371/stride-checkout/tree/gh-pages) runs the same checkout SQL and transaction logic in browser-local SQLite via sql.js. Web Locks serialize access across tabs. Clearing site data resets the demo. To test HTTP validation and concurrent server processes, use the Node.js app on this branch.

**Md. Sifat** · React · Node.js 24 · SQLite

One checkout can create at most one order, even when concurrent requests use different keys. A deliberate new checkout can purchase the same item again.

[Watch the 35-second walkthrough](https://raw.githubusercontent.com/sifat371/stride-checkout/main/evidence/walkthrough.mp4) · [Test bench results](evidence/bench-results.json) · [9 API tests passed](evidence/api.txt) · [7 browser tests passed](evidence/browser.txt)

Run `node server.mjs` with Node.js 24 and open [localhost:3000](http://localhost:3000). The compiled UI is included. No dependency installation is required to run the demo.

Pickup and payment are simulated. The guarantee requires a shared SQLite database. On ephemeral hosting, a restart or redeployment can erase orders and retry history.

## Review in 60 seconds

1. Enable **Delay confirmation** and **Send 10 parallel requests**. Press **Place order** several times. The client starts one batch. The receipt shows the reply count, replays and number of orders queried from SQLite.
2. Refresh to recover the same receipt. **Start a new order** explicitly opens a different checkout, even for the same shoes.
3. Open [Test bench](http://localhost:3000/#tests) and choose **Run all tests**. Expand **New key on every click** to compare 20 responses. Download the JSON to check the individual order IDs, response codes and database counts.

![Test bench after a run](evidence/bench.png)

## What the tests prove

| Failure case | Assertion |
| --- | --- |
| 100 simultaneous identical requests | One 201, 99 replays, one database row |
| 100 different keys across four Node processes sharing one SQLite file | Same receipt and one row |
| Server exits after commit, before sending headers | A retry returns the committed order |
| Database error between the two writes | Both changes roll back. A retry succeeds |
| Simultaneous submissions with different sizes | One succeeds, the other returns 409 |
| Multiple tabs, refresh and lost network responses | The same checkout and pending payload survive |
| New purchase of an identical item | A different order ID after explicit checkout rotation |

The test bench sends real HTTP requests using separate guest credentials per scenario. Its lost-confirmation case deliberately discards a successful reply. The automated suite also drops a browser response and terminates a server process. The order count comes from a database query. Only successful creations and replays count as accepted submissions.

## Why two IDs?

A request key identifies a retry. A checkout identifies the purchase. A faulty frontend can generate a fresh key on the second click. A unique constraint on the **checkout** protects that case. Deduplicating by product, customer or a short time window would also block valid repeat purchases.

- **Browser** — A synchronous guard runs before the first await. Controls lock while pending. IndexedDB transactions share a private guest credential and freeze the first submitted payload and key per checkout. A failed connection leaves the draft available for a safe retry. BroadcastChannel helps other tabs refresh.
- **Server** — A partial unique index allows only one current checkout per guest. The server only rotates a completed checkout when the client names its previous ID. A repeated rotation cannot skip ahead. The server validates product, location, size and quantity and calculates the price.
- **Database** — A short BEGIN IMMEDIATE transaction checks ownership and key reuse, attempts INSERT ... ON CONFLICT(checkout) DO NOTHING, compares the normalized cart, and records the submission. The HTTP response follows COMMIT. SQLite WAL and FULL synchronous mode are enabled. No network call occurs inside the transaction.
- **Recovery** — A retry after a crash either creates the missing order or returns the committed one. Even after starting another purchase, a delayed request containing the old ID can only retrieve the old receipt or conflict.

See [storage.mjs](storage.mjs) for the invariant, [server.mjs](server.mjs) for request validation, [src/checkout.js](src/checkout.js) for draft persistence and [tests/worker.mjs](tests/worker.mjs) for the crash simulation.

## HTTP contract

All endpoints require Authorization: Bearer followed by a private UUID v4 guest token. Use a new random token per guest. The database stores its digest. The order ID is safe to display and gives no access by itself.

| Method and path | Additional headers | Result |
|---|---|---|
| POST /api/checkout | None to resume, Checkout-Id to rotate a completed checkout | Current server-issued ID and any saved receipt |
| POST /api/orders | Checkout-Id, Idempotency-Key, Content-Type: application/json | 201 created or 200 original receipt |
| GET /api/orders | Checkout-Id | Saved order and counts for that checkout only |

Example payload:

    {"sku":"FLOW-01-BL","size":42,"quantity":1,"store":"Dhanmondi, Dhaka"}

A changed cart on a completed checkout or an old key used for a new purchase returns 409. Invalid fields return 422. An unknown or foreign checkout returns 404. A timeout or 503 is ambiguous. Retry with the same checkout ID, payload and request key.

## Reproduce the tests

Node 24 alone runs the API tests in temporary databases:

    npm test

For a fresh UI build and browser tests:

    npm ci
    npm run build
    npx playwright install chromium
    npm run e2e

Set CHROMIUM_PATH to use an existing Chromium executable instead of downloading one. The browser suite starts a separate in-memory test server on port 3917. The GitHub Actions workflow also checks that the committed UI matches the build. Restart the app after rebuilding.

### Optional Docker launch

    docker build -t stride .
    docker run --rm -p 127.0.0.1:3000:3000 -v stride-data:/data stride

The Node launch uses stride.sqlite in the working directory. Override DB_FILE or PORT if needed. Use a persistent local disk for SQLite. The container runs as the node user.

## Boundaries

This is a small pickup-order demo. Payments and fulfillment are simulated. A guest is identified by its browser credential. Clearing site storage or using an unrelated profile creates a different guest. Losing the database loses the guarantee. No system can guarantee delivery of a request that never arrives. This implementation guarantees at most one stored order per checkout in one shared database.

A production store would need account-bound sessions, HTTPS, request limits, guest data retention rules and an idempotent payment or fulfillment workflow. Multiple independent database copies cannot enforce the same unique constraint.

The shoe image was generated for this project. Manrope, Lucide and React licenses are included in public/. AI assisted with design, code, tests and documentation.
