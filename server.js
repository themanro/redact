#!/usr/bin/env node
// REDACT local control panel.
// Serves a web UI at http://localhost:8787 and drives a real Chrome window via Playwright.
// Click "Open & fill" on a broker -> the Chrome window opens that opt-out page and auto-fills
// your details; you solve any captcha / pick your record / submit there, then set status here.
// No new npm deps — plain Node http + the Playwright you already installed.

const http = require("http");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { B, behavior } = require("./brokers");
const { autofill } = require("./lib/autofill");

const PORT = 8787;
const DIR = __dirname;
const STATUS_PATH = path.join(DIR, "status.json");
const PROFILE_PATH = path.join(DIR, "profile.json");
const UI = path.join(DIR, "public", "index.html");

const loadJSON = (p, f) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return f; } };
const saveJSON = (p, o) => fs.writeFileSync(p, JSON.stringify(o, null, 2));

function profile() {
  const p = loadJSON(PROFILE_PATH, {});
  if (!p.firstName && p.fullName) p.firstName = p.fullName.trim().split(/\s+/)[0];
  if (!p.lastName && p.fullName) p.lastName = p.fullName.trim().split(/\s+/).slice(1).join(" ");
  if (!p.fullName && (p.firstName || p.lastName)) p.fullName = [p.firstName, p.lastName].filter(Boolean).join(" ");
  return p;
}

// ---- Playwright (persistent real-Chrome profile, single reused window) ----
// Uses your installed Chrome with a saved profile dir, so cookies/sessions persist between
// runs and it doesn't behave like a locked-down incognito window (which some brokers block /
// refuse to validate in). Falls back to the bundled Chromium if Chrome isn't installed.
const PROFILE_DIR = path.join(DIR, ".chrome-profile");
let ctx, page;
async function ensurePage() {
  if (page && !page.isClosed()) return page;
  const { chromium } = require("playwright");
  const opts = { headless: false, viewport: { width: 1280, height: 900 }, args: ["--disable-blink-features=AutomationControlled"] };
  try {
    ctx = await chromium.launchPersistentContext(PROFILE_DIR, { ...opts, channel: "chrome" });
    log("Chrome ready (persistent profile — cookies/logins are kept between runs).");
  } catch {
    ctx = await chromium.launchPersistentContext(PROFILE_DIR, opts);
    log("Chromium ready (Chrome not found; using bundled build).");
  }
  page = ctx.pages()[0] || (await ctx.newPage());
  return page;
}

// ---- SSE log stream ----
const clients = new Set();
function log(msg) {
  const line = `data: ${JSON.stringify({ t: Date.now(), msg })}\n\n`;
  for (const c of clients) { try { c.write(line); } catch {} }
  console.log("  " + msg);
}

function draftEmail(p, b) {
  const name = p.fullName || "[Your Name]";
  const subject = `Personal Data Removal Request — ${b.n}`;
  const body =
`To Whom It May Concern,

I am writing under applicable privacy law (CCPA/CPRA and similar) to request removal of my personal information from ${b.n}'s database.

My information:
  Full name: ${name}
  Email: ${p.email || "[Your Email]"}${p.phone ? `\n  Phone: ${p.phone}` : ""}${p.city || p.state ? `\n  Location: ${[p.city, p.state].filter(Boolean).join(", ")}` : ""}

Please remove all records associated with me and confirm deletion. I do not consent to the processing or sale of my personal data.

Thank you,
${name}`;
  return { subject, body };
}

function body(req) {
  return new Promise((res) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => { try { res(JSON.parse(d || "{}")); } catch { res({}); } }); });
}
function json(res, obj, code = 200) { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (req.method === "GET" && url.pathname === "/") {
      return fs.createReadStream(UI).pipe(res.writeHead(200, { "Content-Type": "text/html" }));
    }
    if (req.method === "GET" && url.pathname === "/api/state") {
      return json(res, { brokers: B.map((b) => ({ ...b, tier: behavior(b) })), profile: profile(), status: loadJSON(STATUS_PATH, {}) });
    }
    if (req.method === "GET" && url.pathname === "/api/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write("retry: 3000\n\n");
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/profile") {
      saveJSON(PROFILE_PATH, await body(req)); return json(res, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/status") {
      const { id, value } = await body(req);
      const s = loadJSON(STATUS_PATH, {}); s[id] = value; saveJSON(STATUS_PATH, s);
      return json(res, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/optout") {
      const { id } = await body(req);
      const b = B.find((x) => x.id === id);
      if (!b) return json(res, { error: "unknown broker" }, 404);
      const p = profile();
      if (behavior(b) === "email") {
        const { subject, body: bd } = draftEmail(p, b);
        execFile("open", [`mailto:${b.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bd)}`], () => {});
        log(`${b.n}: pre-filled email opened to ${b.email} — hit send.`);
        return json(res, { mailto: true });
      }
      log(`${b.n}: opening ${b.u}`);
      const pg = await ensurePage();
      await pg.goto(b.u, { waitUntil: "domcontentloaded", timeout: 45000 });
      const filled = await autofill(pg, p);
      log(filled.length ? `${b.n}: auto-filled ${filled.join(", ")} — solve captcha / pick record / submit in the Chrome window.`
                        : `${b.n}: opened, no auto-fillable fields — complete manually in the Chrome window.`);
      return json(res, { filled });
    }
    res.writeHead(404); res.end("not found");
  } catch (e) {
    log(`error: ${e.message.split("\n")[0]}`);
    json(res, { error: e.message }, 500);
  }
});

server.listen(PORT, () => {
  console.log(`\n  REDACT panel  →  http://localhost:${PORT}\n  (leave this running; close the terminal to stop)\n`);
  if (!fs.existsSync(PROFILE_PATH)) console.log("  ⚠ No profile.json yet — you can fill your details in the web panel.\n");
});
