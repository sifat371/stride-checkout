import { product } from "./catalog.mjs";

function receipt(row) {
  if (!row) return null;
  const cart = JSON.parse(row.payload);
  return {
    id: row.id,
    ...cart,
    total: cart.quantity * row.unit_price,
    currency: "BDT",
    createdAt: row.created_at,
  };
}

export function openStore(file) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS checkouts(
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS one_current ON checkouts(owner) WHERE active=1;
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, checkout TEXT NOT NULL UNIQUE REFERENCES checkouts(id), payload TEXT NOT NULL,
      unit_price INTEGER NOT NULL, created_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS submissions(
      owner TEXT NOT NULL, request_key TEXT NOT NULL, checkout TEXT NOT NULL REFERENCES orders(checkout),
      hits INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(owner,request_key)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS by_checkout ON submissions(checkout);`);

  const current = db.prepare(
    "SELECT id FROM checkouts WHERE owner=? AND active=1",
  );
  const owns = db.prepare("SELECT 1 FROM checkouts WHERE owner=? AND id=?");
  const create = db.prepare("INSERT INTO checkouts(id,owner) VALUES(?,?)");
  const retire = db.prepare("UPDATE checkouts SET active=0 WHERE id=?");
  const lookup = db.prepare("SELECT * FROM orders WHERE checkout=?");
  const insert =
    db.prepare(`INSERT INTO orders(id,checkout,payload,unit_price,created_at) VALUES(?,?,?,?,?)
    ON CONFLICT(checkout) DO NOTHING RETURNING *`);
  const binding = db.prepare(
    "SELECT checkout FROM submissions WHERE owner=? AND request_key=?",
  );
  const record =
    db.prepare(`INSERT INTO submissions(owner,request_key,checkout) VALUES(?,?,?)
    ON CONFLICT(owner,request_key) DO UPDATE SET hits=hits+1`);
  const stats =
    db.prepare(`SELECT (SELECT count(*) FROM orders WHERE checkout=?) AS orders,
    count(*) AS distinctKeys, coalesce(sum(hits),0) AS submissions FROM submissions WHERE checkout=?`);

  // All callbacks are synchronous. Never wait for network I/O while holding a write lock.
  function write(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }
  return {
    close: () => db.close(),
    // Conditional rotation makes repeated "new order" requests safe too.
    resume(owner, previous) {
      return write(() => {
        let id = current.get(owner)?.id;
        if (previous && previous === id) {
          if (!lookup.get(id))
            return [409, { error: "Finish the current checkout first" }];
          retire.run(id);
          id = null;
        }
        if (!id) {
          id = randomUUID();
          create.run(id, owner);
        }
        return [200, { id, order: receipt(lookup.get(id)) }];
      });
    },
    inspect(owner, id) {
      if (!owns.get(owner, id)) return [404, { error: "Unknown checkout" }];
      const proof = stats.get(id, id);
      return [
        200,
        { ...proof, order: proof.orders ? receipt(lookup.get(id)) : null },
      ];
    },
    submit(owner, id, key, payload) {
      return write(() => {
        if (!owns.get(owner, id)) return [404, { error: "Unknown checkout" }];
        const prior = binding.get(owner, key);
        if (prior && prior.checkout !== id)
          return [409, { error: "Request key belongs to another checkout" }];
        // Even if the browser generates a new key on every click, checkout remains unique.
        const created = insert.get(
          randomUUID(),
          id,
          payload,
          product.price,
          new Date().toISOString(),
        );
        const row = created || lookup.get(id);
        if (row.payload !== payload)
          return [
            409,
            { error: "This checkout already has a different order" },
          ];
        record.run(owner, key, id);
        return [created ? 201 : 200, receipt(row)];
      });
    },
  };
}
const randomUUID = () => crypto.randomUUID();
class DatabaseSync {
  constructor(db) { this.db = db; }
  exec(sql) { this.db.run(sql); }
  get isTransaction() { return true; }
  prepare(sql) {
    const db = this.db;
    return {
      run: (...params) => db.run(sql,params),
      get(...params) {
        const stmt = db.prepare(sql);
        try { stmt.bind(params); return stmt.step() ? stmt.getAsObject() : undefined; }
        finally { stmt.free(); }
      }
    };
  }
}
