import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { openStore } from "./storage.mjs";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { product, sizes, stores } from "./catalog.mjs";

const files = new Map(
  Object.entries({
    "/": "text/html; charset=utf-8",
    "/app.js": "text/javascript",
    "/app.css": "text/css",
    "/runner.webp": "image/webp",
    "/font.woff2": "font/woff2",
  }).map(([path, type]) => [
    path,
    [
      type,
      readFileSync(
        new URL(
          "./public" + (path === "/" ? "/index.html" : path),
          import.meta.url,
        ),
      ),
    ],
  ]),
);

export function createApp(file = process.env.DB_FILE || "stride.sqlite") {
  const storeDB = openStore(file);
  const uuid =
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  const server = createServer(async (req, res) => {
    function send(status, data, type = "application/json") {
      res.writeHead(status, {
        "Content-Type": type,
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'self'; frame-ancestors 'none'; base-uri 'none'",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(Buffer.isBuffer(data) ? data : JSON.stringify(data));
    }
    try {
      const path = req.url.split("?")[0];
      if (req.method === "GET" && files.has(path)) {
        const [type, body] = files.get(path);
        return send(200, body, type);
      }
      if (!["/api/checkout", "/api/orders"].includes(path))
        return send(404, { error: "Not found" });
      const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
      if (!uuid.test(token))
        return send(401, { error: "Guest credential required" });
      const owner = createHash("sha256").update(token).digest("hex");
      const id = req.headers["checkout-id"];
      if (path === "/api/checkout") {
        if (req.method !== "POST") return send(405, { error: "Use POST" });
        if (id !== undefined && !uuid.test(id))
          return send(400, { error: "Invalid previous checkout" });
        return send(...storeDB.resume(owner, id));
      }
      if (!uuid.test(id)) return send(400, { error: "Checkout-Id required" });
      if (req.method === "GET") return send(...storeDB.inspect(owner, id));
      if (req.method !== "POST") return send(405, { error: "Use GET or POST" });
      const key = req.headers["idempotency-key"];
      if (!uuid.test(key))
        return send(400, { error: "Expected a UUID v4 Idempotency-Key" });
      if (req.headers["content-type"]?.split(";")[0] !== "application/json")
        return send(415, { error: "Expected application/json" });
      let length = 0,
        chunks = [];
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 2048) return send(413, { error: "Request too large" });
        chunks.push(chunk);
      }
      let data;
      try {
        data = JSON.parse(Buffer.concat(chunks).toString());
      } catch {
        return send(400, { error: "Invalid JSON" });
      }
      const { sku, size, quantity, store } = data ?? {};
      if (
        sku !== product.sku ||
        !sizes.includes(size) ||
        !stores.includes(store) ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 5 ||
        Object.keys(data).length !== 4
      )
        return send(422, {
          error:
            "Invalid product, size, quantity, pickup location or extra fields",
        });
      const payload = JSON.stringify({ sku, size, quantity, store });
      send(...storeDB.submit(owner, id, key, payload));
    } catch (err) {
      console.error(err.message);
      if (!res.headersSent)
        send(503, { error: "Retry with the same checkout key" });
    }
  });
  server.on("close", () => storeDB.close());
  return server;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const port = Number(process.env.PORT || 3000);
  createApp().listen(port, () =>
    console.log("Stride running on http://localhost:" + port),
  );
}
