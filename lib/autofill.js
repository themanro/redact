// Heuristic form auto-filler.
// Instead of brittle per-site selectors, we scan every visible text input on the page,
// build a searchable string from its name/id/placeholder/aria-label/label text,
// and match it to a profile field by keyword. Uses the native value setter so React/Vue
// controlled inputs register the change. Returns a list of what it filled, for logging.

async function autofill(page, profile) {
  return page.evaluate((p) => {
    const filled = [];

    function setVal(el, val) {
      const proto = el.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
      setter.call(el, val);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }

    function haystack(el) {
      let s = [el.name, el.id, el.placeholder, el.getAttribute("aria-label")]
        .filter(Boolean).join(" ").toLowerCase();
      // associated <label> text
      if (el.id) {
        const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lbl) s += " " + lbl.innerText.toLowerCase();
      }
      const wrap = el.closest("label");
      if (wrap) s += " " + wrap.innerText.toLowerCase();
      return s;
    }

    // Order matters: fill specific fields before the generic "name" catch-all.
    const specs = [
      { label: "firstName", keys: ["firstname", "first_name", "first-name", "fname", "given"], val: p.firstName },
      { label: "lastName", keys: ["lastname", "last_name", "last-name", "lname", "surname", "family"], val: p.lastName },
      { label: "fullName", keys: ["fullname", "full_name", "full-name", "yourname", "your_name", "name"], val: p.fullName },
      { label: "email", keys: ["email", "e-mail"], val: p.email },
      { label: "phone", keys: ["phone", "tel", "mobile"], val: p.phone },
      { label: "city", keys: ["city", "town"], val: p.city },
      { label: "state", keys: ["state", "province", "region"], val: p.state },
      { label: "zip", keys: ["zip", "postal", "postcode"], val: p.zip },
      { label: "address", keys: ["address", "street", "addr"], val: p.address },
    ];

    const els = Array.from(document.querySelectorAll(
      'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]), textarea'
    )).filter((el) => {
      const r = el.getBoundingClientRect();
      return !el.disabled && !el.readOnly && r.width > 0 && r.height > 0;
    });

    const used = new Set();
    for (const spec of specs) {
      if (!spec.val) continue;
      const el = els.find((e) => !used.has(e) && spec.keys.some((k) => haystack(e).includes(k)));
      if (el) {
        setVal(el, spec.val);
        used.add(el);
        filled.push(spec.label);
      }
    }
    return filled;
  }, profile);
}

module.exports = { autofill };
