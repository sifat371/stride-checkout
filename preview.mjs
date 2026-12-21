import {openStore} from "./storage.mjs";
import {sizes,stores,product} from "./catalog.mjs";
const SQL = await initSqlJs();
const keyName = "stride.sqlite.v1";
const nativeFetch = window.fetch.bind(window);
window.fetch = async (url, options) => {
  if (url !== "/api/orders" && url !== "/api/checkout") return nativeFetch(url,options);
  if (!navigator.onLine) throw new TypeError("Offline");
  const {Authorization, "Checkout-Id": id, "Idempotency-Key": key} = options.headers;
  return navigator.locks.request(keyName, () => {
    const bytes = localStorage.getItem(keyName);
    const db = new SQL.Database(bytes ? Uint8Array.from(atob(bytes), c=>c.charCodeAt(0)) : undefined);
    try {
      const storeDB = openStore(db);
      let result;
      if (url === "/api/checkout") result = storeDB.resume(Authorization,id);
      else if (!key) result = storeDB.inspect(Authorization,id);
      else {
        const {sku,size,quantity,store} = JSON.parse(options.body);
        result = sku===product.sku && sizes.includes(size) && stores.includes(store) &&
          Number.isInteger(quantity) && quantity>=1 && quantity<=5 ?
          storeDB.submit(Authorization,id,key,JSON.stringify({sku,size,quantity,store})) :
          [422,{error:"Invalid order"}];
      }
      let binary = "";
      const out = db.export();
      for (let i=0;i<out.length;i+=8192) binary+=String.fromCharCode(...out.subarray(i,i+8192));
      localStorage.setItem(keyName,btoa(binary));
      return Response.json(result[1],{status:result[0]});
    } finally { db.close(); }
  });
};
await import("./app.js");
