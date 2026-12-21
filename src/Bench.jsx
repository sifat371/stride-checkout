import React, { useState, useRef } from "react";
import {
  Play,
  CheckCircle2,
  LoaderCircle,
  Download,
  ChevronDown,
  Database,
} from "lucide-react";
import { uuid, resume, inspect, submit } from "./api";
import { product, stores } from "../catalog.mjs";

const scenarios = [
  ["Repeated request", "Send 10 requests with the same key.", 10, 1],
  [
    "New key on every click",
    "Race 20 different keys against one checkout.",
    20,
    20,
  ],
  [
    "Lost confirmation",
    "Discard the first receipt, then retry the order.",
    2,
    1,
  ],
  ["Changed order", "Try to change the quantity after confirmation.", 1, 1],
];
async function exercise(index) {
  const [, , accepted, keys] = scenarios[index];
  const guest = uuid(),
    { id } = await resume(guest);
  const cart = { sku: product.sku, size: 42, quantity: 1, store: stores[0] };
  const key = uuid();
  async function send(requestKey = key, body = cart) {
    try {
      const { status, data } = await submit(guest, id, requestKey, body);
      return { status, orderId: data.id };
    } catch (e) {
      return { status: e.status || "Network error" };
    }
  }
  let replies;
  if (index < 2) {
    replies = await Promise.all(
      Array.from({ length: accepted }, () => send(index ? uuid() : key)),
    );
  } else if (index === 2) {
    await submit(guest, id, key, cart); // simulate a response unavailable to the customer
    replies = [{ status: "Discarded" }, await send()];
  } else {
    replies = [await send(), await send(uuid(), { ...cart, quantity: 2 })];
  }
  const proof = await inspect(guest, id);
  const count = (status) => replies.filter((r) => r.status === status).length;
  const pass =
    proof.orders === 1 &&
    proof.submissions === accepted &&
    proof.distinctKeys === keys &&
    proof.order?.quantity === 1 &&
    count(201) === (index === 2 ? 0 : 1) &&
    count(200) === accepted - 1 &&
    count(409) === (index === 3 ? 1 : 0) &&
    replies.every(
      (r) => ![200, 201].includes(r.status) || r.orderId === proof.order.id,
    );
  return { checkout: id, pass, proof, replies };
}

export function Bench() {
  const [results, setResults] = useState([]);
  const [active, setActive] = useState(-1);
  const lock = useRef(false);
  const done = results.length === scenarios.length && active < 0;
  async function run() {
    if (lock.current) return;
    lock.current = true;
    setResults([]);
    for (let i = 0; i < scenarios.length; i++) {
      setActive(i);
      let result;
      try {
        result = await exercise(i);
      } catch (e) {
        result = { pass: false, error: e.message };
      }
      setResults((old) => [...old, { case: scenarios[i][0], ...result }]);
    }
    lock.current = false;
    setActive(-1);
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(results, null, 2)], {
        type: "application/json",
      }),
    );
    const a = document.createElement("a");
    a.download = "stride-results.json";
    a.href = url;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <main className="bench">
      <div className="heading">
        <h1>Test bench</h1>
        <button className="cta" onClick={run} disabled={active >= 0}>
          {active >= 0 ? <LoaderCircle className="spin" /> : <Play size={17} />}
          {active >= 0 ? "Testing…" : done ? "Run again" : "Run all tests"}
        </button>
      </div>
      <p>
        Each test uses a separate demo checkout and the same order API as the
        store. Your own checkout stays untouched.
      </p>
      <div className="suite">
        <div className="legend">
          <Database size={17} />
          Database checks{" "}
          <span role="status">
            {active >= 0
              ? "Running " + (active + 1) + " of 4"
              : done
                ? results.filter((r) => r.pass).length + " of 4 passed"
                : "Ready to run"}
          </span>
        </div>
        {scenarios.map(([title, hint], i) => {
          const result = results[i];
          return (
            <details
              key={i + "-" + (result?.checkout || "wait")}
              onToggle={(e) => {
                if (!result) e.target.open = false;
              }}
            >
              <summary>
                <span className="num">
                  {active === i ? (
                    <LoaderCircle className="spin" />
                  ) : result?.pass ? (
                    <CheckCircle2 color="#137252" />
                  ) : (
                    "0" + (i + 1)
                  )}
                </span>
                <div>
                  <h2>{title}</h2>
                  <p>{hint}</p>
                </div>
                <div className="outcome">
                  {result?.proof && (
                    <span>
                      {result.proof.submissions} accepted ·{" "}
                      {result.proof.orders} saved
                    </span>
                  )}
                  {result && (
                    <b className={result.pass ? "ok" : "fail"}>
                      {result.pass ? "Pass" : "Failed"}
                      <ChevronDown size={16} />
                    </b>
                  )}
                </div>
              </summary>
              {result && (
                <div className="trace">
                  {result.error || (
                    <>
                      <p>
                        Checkout <code>{result.checkout}</code>
                      </p>
                      <p>
                        SQLite recorded {result.proof.distinctKeys} distinct
                        accepted request key(s) and {result.proof.orders}{" "}
                        order(s).
                      </p>
                      <table>
                        <thead>
                          <tr>
                            <th>Request</th>
                            <th>Response</th>
                            <th>Order ID</th>
                          </tr>
                        </thead>
                        <tbody>
                          {result.replies.map((r, j) => (
                            <tr key={j}>
                              <td>{j + 1}</td>
                              <td>
                                {{
                                  201: "201 Created",
                                  200: "200 Replay",
                                  409: "409 Conflict",
                                }[r.status] || r.status}
                              </td>
                              <td>
                                <code>{r.orderId || "—"}</code>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </>
                  )}
                </div>
              )}
            </details>
          );
        })}
      </div>
      <div className="line benchEnd">
        <p>
          {done
            ? "Select any result to inspect the individual requests."
            : "Expected result: one saved order per checkout."}
        </p>
        {done && (
          <button onClick={download}>
            <Download size={16} />
            Download results
          </button>
        )}
      </div>
    </main>
  );
}
