import { fork } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server.mjs";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { product, stores } from "../catalog.mjs";

const cart = { sku: product.sku, size: 42, quantity: 1, store: stores[0] };
async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "stride-"));
  const file = join(dir, "db");
  const guest = crypto.randomUUID();
  let server, url, id;
  async function restart() {
    if (server) await new Promise((resolve) => server.close(resolve));
    server = createApp(file).listen(0, "127.0.0.1");
    await once(server, "listening");
    url = "http://127.0.0.1:" + server.address().port + "/api/";
  }
  async function resume(previous, token = guest) {
    const response = await fetch(url + "checkout", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        ...(previous ? { "Checkout-Id": previous } : {}),
      },
    });
    return { status: response.status, ...(await response.json()) };
  }
  await restart();
  const reader = new DatabaseSync(file);
  const workers = [];
  const cleanup = async () => {
    for (const child of workers)
      if (child.exitCode === null && !child.signalCode) {
        const exit = once(child, "exit");
        child.kill();
        await exit;
      }
    reader.close();
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true });
  };
  t.after(cleanup);
  id = (await resume()).id;
  async function worker(mode = "normal") {
    const child = fork(new URL("./worker.mjs", import.meta.url), [file, mode]);
    workers.push(child);
    const [port] = await once(child, "message");
    return { child, base: "http://127.0.0.1:" + port + "/api/" };
  }
  return {
    id,
    guest,
    worker,
    restart,
    resume,
    reader,
    count: () => reader.prepare("select count(*) n from orders").get().n,
    request: async (
      key,
      body = cart,
      checkout = id,
      token = guest,
      base = url,
    ) => {
      const res = await fetch(base + "orders", {
        method: body ? "POST" : "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
          "Checkout-Id": checkout,
          ...(key ? { "Idempotency-Key": key } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, data: await res.json() };
    },
  };
}
test("100 simultaneous POSTs create one row and return one receipt", async (t) => {
  const { request, count } = await fixture(t);
  const key = crypto.randomUUID();
  const results = await Promise.all(
    Array.from({ length: 100 }, () => request(key)),
  );
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal(results.filter((r) => r.status === 200).length, 99);
  for (const result of results) assert.deepEqual(result.data, results[0].data);
  assert.equal(count(), 1);
});
test("lost response, restart, lookup and reordered JSON replay", async (t) => {
  const { request, count, restart } = await fixture(t);
  const key = crypto.randomUUID();
  assert.equal((await request(key, null)).data.orders, 0);
  const original = await request(key);
  await restart();
  assert.deepEqual((await request(key, null)).data.order, original.data);
  assert.deepEqual(await request(key, { store: cart.store, ...cart }), {
    status: 200,
    data: original.data,
  });
  assert.equal(count(), 1);
});
test("different carts racing for one key cannot overwrite each other", async (t) => {
  const { request, count } = await fixture(t);
  const key = crypto.randomUUID();
  const results = await Promise.all([
    request(key),
    request(key, { ...cart, size: 41 }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  assert.deepEqual(
    (await request(key, null)).data.order,
    results.find((r) => r.status === 201).data,
  );
  assert.equal(count(), 1);
});
test("invalid data and client prices are rejected before writing", async (t) => {
  const { request, count } = await fixture(t);
  for (const key of [null, "bad-key"])
    assert.equal((await request(key)).status, 400);
  const key = crypto.randomUUID();
  for (const patch of [
    { quantity: 0 },
    { quantity: 1.2 },
    { quantity: 6 },
    { price: 1 },
    { size: 22 },
    { sku: "other" },
    { store: "other" },
  ])
    assert.equal((await request(key, { ...cart, ...patch })).status, 422);
  assert.equal(count(), 0);
  assert.equal((await request(key, { ...cart, quantity: 2 })).data.total, 6980);
});
test("new order rotation is conditional, repeatable and keeps old retries safe", async (t) => {
  const { request, count, resume, id } = await fixture(t);
  assert.equal((await resume(id)).status, 409);
  const key = crypto.randomUUID();
  const first = await request(key);
  const next = await Promise.all(Array.from({ length: 12 }, () => resume(id)));
  assert.equal(new Set(next.map((r) => r.id)).size, 1);
  assert.notEqual(next[0].id, id);
  assert.equal((await request(key, cart, next[0].id)).status, 409);
  const second = await request(crypto.randomUUID(), cart, next[0].id);
  assert.equal(second.status, 201);
  assert.notEqual(first.data.id, second.data.id);
  assert.deepEqual((await request(crypto.randomUUID())).data, first.data);
  assert.equal(count(), 2);
});
test("guest isolation and unknown checkout rejection", async (t) => {
  const { request, id, count, resume } = await fixture(t);
  const other = crypto.randomUUID(),
    key = crypto.randomUUID();
  assert.equal((await request(key, cart, crypto.randomUUID())).status, 404);
  assert.equal((await request(key, cart, id, "invalid")).status, 401);
  assert.equal((await request(key)).status, 201);
  assert.equal((await request(key, cart, id, other)).status, 404);
  assert.equal((await request(null, null, id, other)).status, 404);
  const independent = await resume(null, other);
  assert.equal((await request(key, cart, independent.id, other)).status, 201);
  assert.equal(count(), 2);
});
test("100 unique keys across four independent server processes save exactly one row", async (t) => {
  const { request, id, guest, count, worker } = await fixture(t);
  const pool = await Promise.all(Array.from({ length: 4 }, () => worker()));
  const responses = await Promise.all(
    Array.from({ length: 100 }, (_, i) =>
      request(crypto.randomUUID(), cart, id, guest, pool[i % 4].base),
    ),
  );
  assert.equal(responses.filter((r) => r.status === 201).length, 1);
  assert.equal(responses.filter((r) => r.status === 200).length, 99);
  for (const r of responses) assert.deepEqual(r.data, responses[0].data);
  assert.equal(count(), 1);
  const proof = (await request(null, null)).data;
  assert.equal(proof.distinctKeys, 100);
  assert.equal(proof.submissions, 100);
  assert.equal(proof.orders, 1);
});
test("server exits after commit before HTTP response, retry recovers original receipt", async (t) => {
  const { request, id, guest, count, worker, reader } = await fixture(t);
  const { base, child } = await worker("crash");
  const exit = once(child, "exit");
  const key = crypto.randomUUID();
  await assert.rejects(request(key, cart, id, guest, base));
  assert.equal((await exit)[0], 77);
  const original = reader.prepare("select id from orders").get();
  const retry = await request(key);
  assert.equal(retry.status, 200);
  assert.equal(retry.data.id, original.id);
  assert.equal(count(), 1);
});
test("failure between order and request recording rolls back both writes", async (t) => {
  const { reader, request, count } = await fixture(t);
  reader.exec(
    "CREATE TRIGGER fail BEFORE INSERT ON submissions BEGIN SELECT RAISE(ABORT,'injected test failure'); END;",
  );
  const key = crypto.randomUUID();
  assert.equal((await request(key)).status, 503);
  assert.equal(count(), 0);
  reader.exec("DROP TRIGGER fail");
  assert.equal((await request(key)).status, 201);
  assert.equal(count(), 1);
});
