# REDACT runner

Semi-automated data-broker opt-out assistant. Companion to `redact.html`.

It opens each broker's opt-out page in a real browser, auto-fills every field it can
from your profile, and pauses so you can solve a captcha / pick your record / hit
submit. Email-only brokers get a pre-filled email popped open in your mail app.
Nothing is submitted without you watching.

## What is / isn't automated

- **Auto-filled for you:** name, email, phone, city/state on the plain "Form" brokers.
- **Fully hands-off except one click:** the "Email" brokers (pre-filled mail → you hit send).
- **Still needs you:** captchas, searching + selecting your specific record, email/SMS
  confirmation links, ID uploads, and any paid removals. The runner pauses for these.

Realistically this removes most of the typing/clicking on ~40 of the 61 brokers; the
rest are gated by anti-bot steps no free tool can skip.

## Setup

```bash
cd ~/redact
npm install
npx playwright install chromium
cp profile.example.json profile.json   # then edit profile.json with your real info
```

`profile.json` and `status.json` are gitignored — your data stays on your machine.

## Use

```bash
node run.js --list                    # see every broker + tier, no browser
node run.js                           # work every not-yet-removed broker
node run.js --category=people-search  # just one category
node run.js --only=truepeoplesearch,thatsthem,zabasearch
node run.js --all                     # also revisit ones marked removed/na (for the annual re-check)
```

Per-broker keys: `Enter`=Requested · `r`=Removed · `s`=Skip · `n`=N/A · `o`=re-Open · `f`=re-Fill · `q`=Quit.
Progress saves to `status.json` after every broker, so `q` and resume any time.

## Notes

- Opt-out URLs drift often — if a page 404s, the runner tells you and you can update `brokers.js`.
- Brokers re-add you every few months. Re-run `--all` a couple times a year.
- The heuristic auto-filler matches fields by their name/label; odd forms may fill
  partially — press `f` to retry after the page settles, or just type the rest.
