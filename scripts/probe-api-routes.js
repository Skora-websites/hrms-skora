/* Probe every GET-able API route with real sessions for each role.
 * Reports status codes; 500s and empty-response anomalies are the target. */
require("dotenv").config({ path: ".env.local" });
const fs = require("fs");

const BASE = "http://localhost:3010";
const ROUTES = fs.readFileSync(process.argv[2], "utf8").split("\n").filter(Boolean)
  .map(r => "/api" + r.replace(/\[\.\.\.nextauth\]/, "session").replace(/\[id\]/g, "probe-id"))
  .filter(r => !r.includes("[") ); // skip dynamic/untemplated leftovers

const ROLES = {
  employee: "e2e.employee@skorainfotech.com",
  manager: "e2e.manager@skorainfotech.com",
  hr_admin: "e2e.hr@skorainfotech.com",
};

(async () => {
  const sessions = {};
  for (const [role, email] of Object.entries(ROLES)) {
    const res = await fetch(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: process.env.E2E_TEST_PASSWORD }),
    });
    if (res.status !== 200) { console.log(`LOGIN FAIL ${role}: ${res.status}`); continue; }
    sessions[role] = (res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get("set-cookie")])
      .map(c => c.split(";")[0]).join("; ");
  }

  const findings = [];
  for (const route of ROUTES) {
    const row = { route };
    for (const [role, cookie] of Object.entries(sessions)) {
      try {
        const res = await fetch(BASE + route, { headers: { cookie }, redirect: "manual" });
        let body = "";
        if (res.status >= 400) { try { body = (await res.text()).slice(0, 80); } catch {} }
        row[role] = res.status + (body ? ` ${body}` : "");
      } catch (e) {
        row[role] = "ERR " + String(e.message).slice(0, 40);
      }
    }
    findings.push(row);
  }
  for (const r of findings) {
    const s = Object.entries(r).filter(([k]) => k !== "route").map(([k, v]) => `${k[0]}:${v}`).join("  ");
    console.log(r.route.padEnd(46), s);
  }
})();
