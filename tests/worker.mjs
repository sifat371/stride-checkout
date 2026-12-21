// Run the real server in another process. For the crash test, exit after
// committing a new order but before HTTP headers can reach the client.
import { createApp } from "../server.mjs";
import { ServerResponse } from "node:http";
if (process.argv[3] === "crash") {
  const original = ServerResponse.prototype.writeHead;
  ServerResponse.prototype.writeHead = function (status, ...rest) {
    if (status === 201) process.exit(77);
    return original.call(this, status, ...rest);
  };
}
const server = createApp(process.argv[2]);
server.listen(0, "127.0.0.1", () => process.send(server.address().port));
