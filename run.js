#!/usr/bin/env node
// REDACT runner — semi-automated data-broker opt-out assistant.
//
//   node run.js --list                 show all brokers + tier, no browser
//   node run.js                        work every not-yet-removed broker
//   node run.js --category=people-search
//   node run.js --only=truepeoplesearch,thatsthem,zabasearch
//   node run.js --all                  include ones already marked removed/na
//
// Your data lives in profile.json (copy profile.example.json). Progress is saved to
// status.json after every broker, so you can quit (q) any time and resume.

const fs = require("fs");
const path = require("path");
const readline = require("readline");
const { execFile } = require("child_process");
const { B, behavior } = require("./brokers");
const { autofill } = require("./lib/autofill");

const DIR = __dirname;
const STATUS_PATH = path.join(DIR, "status.json");
const PROFILE_PATH = path.join(DIR, "profile.json");

// ---- args ----
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] === undefined ? true : m[2]] : [a, true];
  })
);

const STATUS_LABEL = { requested: "Requested", removed: "Removed", "n/a": "N/A", skipped: "Skipped", pending: "Not started" };

function loadJSON(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return fallback; }
}
function saveStatus(s) { fs.writeFileSync(STATUS_PATH, JSON.stringify(s, null, 2)); }

function loadProfile() {
  if (!fs.existsSync(PROFILE_PATH)) {
    console.error("\n  No profile.json found.");
    console.error("  Run:  cp profile.example.json profile.json   then fill in your details.\n");
    process.exit(1);
  }
  const p = loadJSON(PROFILE_PATH, {});
  if (!p.firstName && p.fullName) p.firstName = p.fullName.trim().split(/\s+/)[0];
  if (!p.lastName && p.fullName) p.lastName = p.fullName.trim().split(/\s+/).slice(1).join(" ");
  if (!p.fullName && (p.firstName || p.lastName)) p.fullName = [p.firstName, p.lastName].filter(Boolean).join(" ");
  return p;
}

function selectBrokers() {
  let list = B.slice();
  if (args.category) list = list.filter((b) => b.c === args.category);
  if (args.only) {
    const ids = String(args.only).split(",").map((s) => s.trim());
    list = list.filter((b) => ids.includes(b.id));
  }
  return list;
}

function draftEmail(profile, b) {
  const name = profile.fullName || "[Your Name]";
  const subject = `Personal Data Removal Request — ${b.n}`;
  const body =
`To Whom It May Concern,

I am writing under applicable privacy law (CCPA/CPRA and similar) to request removal of my personal information from ${b.n}'s database.

My information:
  Full name: ${name}
  Email: ${profile.email || "[Your Email]"}${profile.phone ? `\n  Phone: ${profile.phone}` : ""}${profile.city || profile.state ? `\n  Location: ${[profile.city, profile.state].filter(Boolean).join(", ")}` : ""}

Please remove all records associated with me and confirm deletion. I do not consent to the processing or sale of my personal data.

Thank you,
${name}`;
  return { subject, body };
}

function openMailto(to, subject, body) {
  const uri = `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return new Promise((res) => execFile("open", [uri], () => res()));
}

function ask(rl, q) { return new Promise((res) => rl.question(q, res)); }

// ---- list mode ----
if (args.list) {
  const list = selectBrokers();
  const status = loadJSON(STATUS_PATH, {});
  console.log(`\n  ${list.length} brokers\n`);
  for (const b of list) {
    const st = status[b.id] || "pending";
    const tier = behavior(b) === "email" ? "email→auto" : "assist";
    console.log(`  ${(STATUS_LABEL[st] || st).padEnd(11)}  ${b.n.padEnd(26)} ${tier.padEnd(11)} ${b.m}`);
  }
  console.log("");
  process.exit(0);
}

// ---- interactive run ----
(async () => {
  const profile = loadProfile();
  const status = loadJSON(STATUS_PATH, {});
  let list = selectBrokers();
  if (!args.all) list = list.filter((b) => !["removed", "n/a"].includes(status[b.id]));

  if (!list.length) { console.log("\n  Nothing to do — all selected brokers are done.\n"); return; }

  const { chromium } = require("playwright");
  const PROFILE_DIR = path.join(DIR, ".chrome-profile");
  const bopts = { headless: false, viewport: { width: 1280, height: 900 }, args: ["--disable-blink-features=AutomationControlled"] };
  let context;
  try { context = await chromium.launchPersistentContext(PROFILE_DIR, { ...bopts, channel: "chrome" }); }
  catch { context = await chromium.launchPersistentContext(PROFILE_DIR, bopts); }
  const page = context.pages()[0] || (await context.newPage());
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  console.log(`\n  REDACT — ${list.length} broker(s) to work. Profile: ${profile.fullName} <${profile.email}>`);
  console.log(`  After each site:  [Enter]=Requested  r=Removed  s=Skip  n=N/A  o=re-Open  f=re-Fill  q=Quit\n`);

  let i = 0;
  for (const b of list) {
    i++;
    const bev = behavior(b);
    console.log(`\n  ─── [${i}/${list.length}] ${b.n}  (${b.c} · ${b.m}) ───`);
    if (b.t) console.log(`  hint: ${b.t}`);

    if (bev === "email") {
      const { subject, body } = draftEmail(profile, b);
      await openMailto(b.email, subject, body);
      console.log(`  → Pre-filled email opened to ${b.email}. Review and hit send.`);
    } else {
      try {
        await page.goto(b.u, { waitUntil: "domcontentloaded", timeout: 45000 });
        const filled = await autofill(page, profile);
        console.log(filled.length
          ? `  → Opened & auto-filled: ${filled.join(", ")}. Solve any captcha, pick your record, submit.`
          : `  → Opened. No auto-fillable fields detected — complete manually (search/select your record).`);
      } catch (e) {
        console.log(`  ! Couldn't load the page (${e.message.split("\n")[0]}). Open manually: ${b.u}`);
      }
    }

    let done = false;
    while (!done) {
      const a = (await ask(rl, "  status> ")).trim().toLowerCase();
      switch (a) {
        case "": status[b.id] = "requested"; done = true; break;
        case "r": status[b.id] = "removed"; done = true; break;
        case "s": status[b.id] = "skipped"; done = true; break;
        case "n": status[b.id] = "n/a"; done = true; break;
        case "o": await page.goto(b.u, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {}); break;
        case "f": { const f = await autofill(page, profile); console.log(`  → re-filled: ${f.join(", ") || "nothing"}`); break; }
        case "q": done = true; break;
        default: console.log("  ? [Enter]=Requested r=Removed s=Skip n=N/A o=Open f=Fill q=Quit"); continue;
      }
      if (a === "q") { saveStatus(status); console.log("\n  Saved. Bye.\n"); rl.close(); await context.close(); return; }
      saveStatus(status);
      console.log(`  saved: ${b.n} → ${STATUS_LABEL[status[b.id]]}`);
    }
  }

  rl.close();
  await context.close();
  const done = B.filter((b) => status[b.id] === "removed").length;
  const req = B.filter((b) => status[b.id] === "requested").length;
  console.log(`\n  Done this run. Totals — Requested: ${req}  Removed: ${done}\n  status.json updated.\n`);
})();
