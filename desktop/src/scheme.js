"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const files = new Map([["/", ["shell.html", "text/html"]], ["/shell.css", ["shell.css", "text/css"]],
  ["/shell.js", ["shell.js", "text/javascript"]]]);
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
  "connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";

function register(protocol) {
  protocol.registerSchemesAsPrivileged([{scheme: "app", privileges: {standard: true, secure: true}}]);
}
function install(session, language) {
  session.protocol.handle("app", async request => {
    const url = new URL(request.url);
    const file = files.get(url.pathname);
    if (!file || url.host !== "shell" || url.search || request.method !== "GET") return new Response(null, {status: 404});
    let body = await fs.readFile(path.join(__dirname, "../ui", file[0]));
    // A shell reload keeps the launch arguments but should show the current language.
    if (url.pathname === "/") {
      const lang = language() === "ko" ? "ko" : "en";
      body = body.toString("utf8").replace('<html lang="en">', '<html lang="' + lang + '" data-shell-lang="' + lang + '">');
    }
    return new Response(body, {headers: {
      "Content-Type": file[1] + "; charset=utf-8", "Content-Security-Policy": csp,
      "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store"
    }});
  });
}
module.exports = {register, install};
