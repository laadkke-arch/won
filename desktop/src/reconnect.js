"use strict";

const delay = (attempt, reachable = false) => reachable ? 0 : Math.min(15000, 1000 * 2 ** Math.min(4, attempt));

async function probe(session, origin, timeout = 8000) {
  try {
    const response = await session.fetch(origin + "/", {method: "GET", redirect: "manual",
      credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(timeout)});
    await response.body?.cancel();
    return response.status === 200 && /^text\/html(?:;|$)/i.test(response.headers.get("content-type"))
      ? "reachable" : "unexpected";
  } catch (error) {
    return /CERT|SSL|TLS/i.test(error.message) ? "tls_error" : "unreachable";
  }
}

// A slow route gets a second attempt. A bad response or TLS error is definitive.
function settle(previous = {fails: 0}, result) {
  if (result !== "unreachable") return {fails: 0, badge: result};
  const fails = previous.fails + 1;
  return {fails, badge: fails >= 2 ? "unreachable" : "retrying"};
}
module.exports = {delay, probe, settle};
