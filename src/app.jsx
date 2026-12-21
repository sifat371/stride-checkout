import React, { useState, useRef, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  Check,
  ShieldCheck,
  Minus,
  Plus,
  MapPin,
  ChevronDown,
  ShoppingBag,
  FlaskConical,
  RotateCw,
  Store,
} from "lucide-react";
import { stored } from "./checkout";
import { resume, submit, inspect } from "./api";
import { Bench } from "./Bench";
import { product, stores, sizes } from "../catalog.mjs";
import "./style.css";

const money = (n) => "৳" + n.toLocaleString("en-US");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function App() {
  const [bench, setBench] = useState(location.hash === "#tests");
  useEffect(() => {
    const navigate = () => setBench(location.hash === "#tests");
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);
  return (
    <>
      <header>
        <nav>
          <div className="brand">
            <span className="mark">
              <i />
              <i />
              <i />
            </span>
            STRIDE
          </div>
          <div className="tabs">
            <a aria-current={!bench ? "page" : undefined} href="#checkout">
              <ShoppingBag size={17} />
              Checkout
            </a>
            <a aria-current={bench ? "page" : undefined} href="#tests">
              <FlaskConical size={17} />
              Test bench
            </a>
          </div>
        </nav>
      </header>
      <div hidden={bench}>
        <Checkout />
      </div>
      <div hidden={!bench}>
        <Bench />
      </div>
    </>
  );
}
function Checkout() {
  const [cart, setCart] = useState(null);
  const [size, setSize] = useState(42);
  const [quantity, setQuantity] = useState(1);
  const [store, setStore] = useState(stores[0]);
  const [receipt, setReceipt] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [burst, setBurst] = useState(false);
  const [slow, setSlow] = useState(false);
  const [report, setReport] = useState("");
  const guard = useRef(false);
  const channel = useRef(null);

  async function restore(reset = false) {
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    try {
      const guest = await stored("guest", true);
      const { id, order } = await resume(guest, reset ? cart?.id : null);
      const draft = order ? null : await stored(id);
      setCart({ guest, id, draft });
      setReceipt(order);
      setError("");
      setReport("");
      if (draft) {
        setSize(draft.payload.size);
        setQuantity(draft.payload.quantity);
        setStore(draft.payload.store);
        setError("Confirmation pending. Retry the saved checkout safely.");
      } else if (reset) {
        setQuantity(1);
        setBurst(false);
        setSlow(false);
        channel.current?.postMessage("rotated");
      }
    } catch {
      setCart(null);
      setReceipt(null);
      setError(
        "Cannot check this order. Check your connection and browser storage, then retry.",
      );
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    restore();
    if ("BroadcastChannel" in window) {
      channel.current = new BroadcastChannel("stride-v2");
      channel.current.onmessage = () => restore();
      return () => channel.current.close();
    }
  }, []);

  async function place() {
    if (guard.current) return;
    if (!cart) return restore();
    guard.current = true;
    setBusy(true);
    setError("");
    const { guest, id } = cart;
    try {
      const payload = { sku: product.sku, size, quantity, store };
      const draft = await stored(id, payload);
      if (JSON.stringify(draft.payload) !== JSON.stringify(payload)) {
        setCart(null);
        setError(
          "Another tab submitted different details. Check the saved order before continuing.",
        );
        return;
      }
      setCart({ ...cart, draft });
      const results = await Promise.allSettled(
        Array.from({ length: burst ? 10 : 1 }, () =>
          submit(guest, id, draft.key, draft.payload),
        ),
      );
      if (slow) await wait(3000);
      const replies = results
        .filter((r) => r.status === "fulfilled")
        .map((r) => r.value);
      if (!replies.length) {
        if (results.every((r) => [404, 409, 422].includes(r.reason?.status))) {
          setCart(null);
          setError(
            "The checkout has changed. Check the saved order before continuing.",
          );
          return;
        }
        throw new Error();
      }
      const order = replies[0].data;
      if (replies.some((r) => r.data.id !== order.id)) throw new Error();
      setReceipt(order);
      if (burst) {
        const replays = replies.filter((r) => r.status === 200).length;
        const proof = await inspect(guest, id).catch(() => null);
        setReport(
          replies.length +
            " replies · " +
            replays +
            " replays" +
            (proof ? " · " + proof.orders + " saved in SQLite" : ""),
        );
      }
      channel.current?.postMessage("confirmed");
    } catch {
      setError(
        "No confirmation received. Retry with the same checkout ID to avoid a duplicate.",
      );
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }
  const locked = busy || !!cart?.draft || !cart;
  return (
    <main>
      <div className="heading">
        <h1>{receipt ? "Order confirmed" : "Checkout"}</h1>
        <span className="protection">
          <ShieldCheck size={18} />
          Demo · One order per checkout
        </span>
      </div>
      <div className="panel">
        <div className="visual">
          <div className="category">
            <span /> ROAD RUNNING
          </div>
          <img
            src="/runner.webp"
            alt="Cobalt blue mesh running shoe with silver overlays and lime accents"
          />
          <div className="identity">
            <h2>{product.name}</h2>
            <div className="color">
              <i />
              Cobalt Blue / Volt
            </div>
          </div>
        </div>
        <div className="details" aria-live="polite">
          {receipt ? (
            <div className="receipt">
              <div className="line receiptTop">
                <div className="success">
                  <Check size={26} />
                </div>
                <button
                  className="again"
                  disabled={busy}
                  onClick={() => restore(true)}
                >
                  Start a new order <Plus size={17} />
                </button>
              </div>
              <h2>Order received</h2>
              <p>Your demo order ID</p>
              <strong>{receipt.id}</strong>
              <div className="line">
                Placed{" "}
                <b>
                  {new Date(receipt.createdAt).toLocaleString("en-GB", {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </b>
              </div>
              <div className="line">
                Size <b>EU {receipt.size}</b>
              </div>
              <div className="line">
                Pairs <b>{receipt.quantity}</b>
              </div>
              <div className="line">
                Pickup <b>{receipt.store}</b>
              </div>
              <div className="line total">
                Pay at pickup <b>{money(receipt.total)}</b>
              </div>
              {report && <p className="report">{report}</p>}
            </div>
          ) : (
            <>
              <div className="line top">
                <h2>Order details</h2>
                <b>
                  {money(product.price)} <small>/ pair</small>
                </b>
              </div>
              <fieldset disabled={locked}>
                <legend>Select size (EU)</legend>
                <div className="sizes">
                  {sizes.map((n) => (
                    <button
                      key={n}
                      aria-pressed={size === n}
                      onClick={() => setSize(n)}
                    >
                      {n}
                    </button>
                  ))}
                </div>
                <div className="line qty">
                  Quantity{" "}
                  <div className="counter">
                    <button
                      aria-label="Remove pair"
                      disabled={quantity <= 1}
                      onClick={() => setQuantity(quantity - 1)}
                    >
                      <Minus />
                    </button>
                    <b>{quantity}</b>
                    <button
                      aria-label="Add pair"
                      disabled={quantity >= 5}
                      onClick={() => setQuantity(quantity + 1)}
                    >
                      <Plus />
                    </button>
                  </div>
                </div>
                <label htmlFor="store">Pickup location</label>
                <div className="select">
                  <MapPin />
                  <select
                    id="store"
                    disabled={locked}
                    value={store}
                    onChange={(e) => setStore(e.target.value)}
                  >
                    {stores.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                  <ChevronDown />
                </div>
              </fieldset>
              <div className="line total">
                Total <b>{money(quantity * product.price)}</b>
              </div>
              {error && <p role="alert">{error}</p>}
              <button className="cta" disabled={busy} onClick={place}>
                {busy
                  ? "Checking order…"
                  : error
                    ? cart
                      ? "Retry safely"
                      : "Check saved order"
                    : "Place order"}
                {busy ? <RotateCw className="spin" /> : <ArrowRight />}
              </button>
              <div className="note">
                <Store size={16} />
                Pay at pickup · No online payment
              </div>
            </>
          )}
        </div>
      </div>
      {!receipt && (
        <div className="tools">
          <div>
            <FlaskConical size={19} />
            Demo options
          </div>
          <label>
            <input
              type="checkbox"
              checked={slow}
              disabled={busy}
              onChange={(e) => setSlow(e.target.checked)}
            />
            Delay confirmation (3s)
          </label>
          <label>
            <input
              type="checkbox"
              checked={burst}
              disabled={busy}
              onChange={(e) => setBurst(e.target.checked)}
            />
            Send 10 parallel requests
          </label>
        </div>
      )}
    </main>
  );
}
createRoot(document.querySelector("#root")).render(<App />);
