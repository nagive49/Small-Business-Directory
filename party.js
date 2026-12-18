// Plan a party: describe the party, pick party vendors, send one request.
// The draft is kept in this browser, so it survives signing in.
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const DRAFT = "local_finds_party_draft";
  const MAX = 15;
  const EMOJI = {
    "Food & Drink": "🍋", "Beauty & Wellness": "💅", "Home & Garden": "🌿", "Repair & Auto": "🔧",
    "Farm & Produce": "🥕", "Pets": "🐾", "Events & Photography": "📸", "Crafts & Handmade": "🧶",
    "Services": "🛠️", "Other": "✨",
  };

  let db = null;
  let signedIn = false;
  let vendors = [];
  let picked = new Set();
  let category = "";

  function el(tag, props = {}, text) {
    const n = document.createElement(tag);
    Object.assign(n, props);
    if (text != null) n.textContent = text;
    return n;
  }
  const form = () => $("party-form");

  function saveDraft() {
    const f = form();
    const d = { picked: [...picked] };
    for (const k of ["host_name", "occasion", "event_date", "event_time", "town", "guests", "budget", "details"]) d[k] = f.elements[k].value;
    try { localStorage.setItem(DRAFT, JSON.stringify(d)); } catch { /* storage blocked */ }
  }
  function loadDraft() {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT) || "null");
      if (!d) return;
      const f = form();
      for (const k of Object.keys(d)) if (f.elements[k] && typeof d[k] === "string") f.elements[k].value = d[k];
      picked = new Set(d.picked || []);
    } catch { /* ignore */ }
  }

  function initials(name) {
    return name.replace(/^the\s+/i, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  }

  function renderCats() {
    const cats = [...new Set(vendors.map((v) => v.category).filter(Boolean))].sort();
    $("party-cats").replaceChildren(...["", ...cats].map((c) => {
      const b = el("button", { type: "button", className: "chip" }, c ? (EMOJI[c] || "✨") + " " + c : "All");
      b.setAttribute("aria-pressed", String(c === category));
      b.addEventListener("click", () => { category = c; renderCats(); renderVendors(); });
      return b;
    }));
  }

  function renderVendors() {
    const words = $("vendor-q").value.toLowerCase().split(/\s+/).filter(Boolean);
    const list = vendors.filter((v) => (!category || v.category === category) &&
      words.every((w) => [v.name, v.category, v.description, v.town].join(" ").toLowerCase().includes(w)));
    $("party-vendors").replaceChildren(...list.map((v) => {
      const on = picked.has(v.id);
      const card = el("label", { className: "party-vendor" + (on ? " is-picked" : "") });
      const box = el("input", { type: "checkbox", checked: on });
      box.addEventListener("change", () => {
        if (box.checked && picked.size >= MAX) { box.checked = false; return showError(`You can pick up to ${MAX} vendors per request.`); }
        box.checked ? picked.add(v.id) : picked.delete(v.id);
        showError("");
        card.classList.toggle("is-picked", box.checked);
        updateBar(); saveDraft();
      });
      const av = el("span", { className: "biz-avatar" });
      if (v.logo_url) av.append(el("img", { src: v.logo_url, alt: "" })); else av.textContent = initials(v.name);
      const text = el("span", { className: "party-vendor-text" });
      text.append(el("strong", {}, v.name), el("span", { className: "muted small" }, [(EMOJI[v.category] || "✨") + " " + (v.category || ""), v.town].filter(Boolean).join(" · ")));
      if (v.description) text.append(el("span", { className: "small" }, v.description));
      card.append(box, av, text, el("span", { className: "party-pick" }, on ? "✓ Added" : "+ Add"));
      box.addEventListener("change", () => { card.querySelector(".party-pick").textContent = box.checked ? "✓ Added" : "+ Add"; });
      return card;
    }));
    $("party-empty").hidden = vendors.length > 0;
  }

  function updateBar() {
    const n = picked.size;
    $("party-count").textContent = n ? `${n} ${n === 1 ? "vendor" : "vendors"} picked` : "No vendors picked yet";
    $("party-send").textContent = signedIn ? (n ? `Send to ${n} ${n === 1 ? "vendor" : "vendors"}` : "Send request") : "Sign in to send";
  }

  function showError(msg) {
    $("party-error").textContent = msg;
    $("party-error").hidden = !msg;
  }

  async function send(e) {
    e.preventDefault();
    showError("");
    const f = form();
    const v = (k) => f.elements[k].value.trim();
    const missing = [["host_name", "your first name"], ["occasion", "the occasion"], ["event_date", "the date"], ["town", "the town"]].filter(([k]) => !v(k)).map(([, l]) => l);
    if (missing.length) return showError("Please add " + missing.join(", ") + ".");
    if (!picked.size) return showError("Pick at least one vendor.");
    saveDraft();
    if (!signedIn) {
      // Sign in (no password), then come right back here with everything filled in
      location.href = "account.html?plan-party=1";
      return;
    }
    const btn = $("party-send");
    btn.disabled = true; btn.textContent = "Sending…";
    const req = {};
    for (const k of ["host_name", "occasion", "event_date", "event_time", "town", "guests", "budget", "details"]) req[k] = v(k);
    const { error } = await db.rpc("send_party_request", { p_request: req, p_businesses: [...picked] });
    btn.disabled = false; updateBar();
    if (error) return showError((error.message || "Something went wrong.").replace(/^[A-Z_]{4,}:\s*/, ""));
    const names = vendors.filter((x) => picked.has(x.id)).map((x) => x.name);
    try { localStorage.removeItem(DRAFT); } catch { /* ignore */ }
    $("party-done-text").textContent = `We sent your ${req.occasion} request to ${names.join(", ")}.`;
    form().hidden = true;
    $("party-done").hidden = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function init() {
    loadDraft();
    try { db = await window.getSupabase(); } catch { db = null; }
    if (!db) { $("party-empty").hidden = false; return; }
    const { data: s } = await db.auth.getSession();
    signedIn = !!(s && s.session);
    const { data } = await db.from("directory").select("id,name,category,description,town,logo_url,party_vendor").eq("party_vendor", true).order("name");
    vendors = (data || []).filter((v) => v.party_vendor === true);
    // Pre-pick a vendor from a "Request for a party" link (party.html?vendor=<id>)
    const pre = new URLSearchParams(location.search).get("vendor");
    if (pre && vendors.some((v) => v.id === pre)) picked.add(pre);
    picked = new Set([...picked].filter((id) => vendors.some((v) => v.id === id)));
    const f = form();
    f.elements.event_date.min = new Date().toISOString().slice(0, 10);
    renderCats(); renderVendors(); updateBar();
    f.addEventListener("submit", send);
    f.addEventListener("input", () => { saveDraft(); showError(""); });
    $("vendor-q").addEventListener("input", renderVendors);
    $("party-again").addEventListener("click", () => { picked.clear(); f.reset(); form().hidden = false; $("party-done").hidden = true; renderVendors(); updateBar(); });
  }

  init();
})();
