export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(
    bytes,
    (n, i) =>
      ([4, 6, 8, 10].includes(i) ? "-" : "") + n.toString(16).padStart(2, "0"),
  ).join("");
}

async function request(path, guest, id, key, body) {
  const response = await fetch("/api/" + path, {
    method: path === "orders" && !key ? "GET" : "POST",
    headers: {
      Authorization: "Bearer " + guest,
      ...(id && { "Checkout-Id": id }),
      ...(key && {
        "Idempotency-Key": key,
        "Content-Type": "application/json",
      }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json();
  if (!response.ok)
    throw Object.assign(new Error(data.error), { status: response.status });
  return { status: response.status, data };
}
export const resume = async (guest, previous) =>
  (await request("checkout", guest, previous)).data;
export const inspect = async (guest, id) =>
  (await request("orders", guest, id)).data;
export const submit = (guest, id, key, body) =>
  request("orders", guest, id, key, body);
