"use strict";

const delay = (attempt, reachable = false) => reachable ? 0 : Math.min(15000, 1000 * 2 ** Math.min(4, attempt));

async function probe(session, origin) {
  try {
    const response = await session.fetch(origin + "/", {method: "GET", redirect: "manual",
      credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(3000)});
    await response.body?.cancel();
    return response.status === 200 && /^text\/html(?:;|$)/i.test(response.headers.get("content-type"))
      ? "reachable" : "unexpected";
  } catch (error) {
    return /CERT|SSL|TLS/i.test(error.message) ? "tls_error" : "unreachable";
  }
}
module.exports = {delay, probe};
