// Preloaded into the e2e server. The game must run on the in-memory store, so any attempt to
// reach the internet (Upstash is HTTPS) fails loudly instead of touching real data.
const tls = require("node:tls");

const local = (host) => ["127.0.0.1", "localhost", "::1", "[::1]"].includes(String(host).toLowerCase());

const realFetch = globalThis.fetch;
globalThis.fetch = function guardedFetch(input, init) {
  const url = new URL(typeof input === "string" || input instanceof URL ? String(input) : input.url);
  if (!local(url.hostname)) return Promise.reject(new Error(`e2e: outbound request to ${url.host} blocked`));
  return realFetch.call(this, input, init);
};

tls.connect = function blockedTls() {
  throw new Error("e2e: TLS connections are blocked; the e2e server must not reach the internet");
};
