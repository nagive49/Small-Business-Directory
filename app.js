(function () {
  "use strict";

  const config = window.DIRECTORY_CONFIG || {};
  const $ = (id) => document.getElementById(id);

  const els = {
    search: $("search"),
    category: $("category-filter"),
    town: $("town-filter"),
    chips: $("category-chips"),
    results: $("results"),
    count: $("result-count"),
    empty: $("empty"),
    error: $("error"),
    template: $("card-template"),
  };

  let businesses = [];

  // ---------- Setup from config ----------
  function applyConfig() {
    const name = config.siteName || "Local Finds";
    const area = (config.areaName || "").replace(/^the\s+/i, "");
    const title = area && !name.includes(area) ? `${name} · ${area}` : name;
    $("site-name").textContent = name;
    document.title = title;
    $("tagline").textContent = config.tagline || "";
    if (config.areaName) {
      $("area-line").textContent = "📍 Now serving " + config.areaName;
      $("area-line").hidden = false;
    }

    let addHref = "";
    if (config.supabaseUrl && config.supabaseAnonKey) {
      addHref = "account.html";
      $("business-login").hidden = false;
    } else if (config.submitFormUrl) {
      addHref = config.submitFormUrl;
    } else if (config.contactEmail) {
      addHref = `mailto:${config.contactEmail}?subject=${encodeURIComponent("Add my business to the directory")}` +
        `&body=${encodeURIComponent("Business name:\nWhat you do:\nTown:\nFacebook page link:\nPhone (optional):\nAddress (optional):\nHours (optional):\n")}`;
    }
    if (!addHref) {
      // No way to collect requests yet: hide the buttons instead of linking nowhere
      $("add-business").hidden = true;
      $("add-business-2").hidden = true;
      $("add-note").textContent = "Listing requests are opening soon.";
    }
    const external = /^https?:/.test(addHref);
    if (addHref) {
      $("add-business").href = addHref;
      $("add-business-2").href = addHref;
    }
    if (external) {
      for (const id of ["add-business", "add-business-2"]) {
        $(id).target = "_blank";
        $(id).rel = "noopener";
      }
    }
    if (config.contactEmail) {
      $("corrections-link").href = `mailto:${config.contactEmail}?subject=${encodeURIComponent("Directory correction")}`;
    }
  }

  // ---------- CSV parsing (handles quotes, commas and line breaks in fields) ----------
  function parseCSV(text) {
    const rows = [];
    let row = [], field = "", inQuotes = false;
    text = text.replace(/^﻿/, ""); // strip BOM that Excel adds

    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else field += c;
      } else if (c === '"') inQuotes = true;
      else if (c === ",") { row.push(field); field = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field); rows.push(row); row = []; field = "";
      } else field += c;
    }
    if (field || row.length) { row.push(field); rows.push(row); }

    const header = (rows.shift() || []).map((h) => h.trim().toLowerCase());
    return rows
      .filter((r) => r.some((v) => v.trim()))
      .map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] || "").trim()])))
      .filter((b) => b.name);
  }

  // ---------- Helpers ----------
  const uniqueSorted = (key) =>
    [...new Set(businesses.map((b) => b[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b));

  function safeUrl(url) {
    if (!url) return "";
    if (!/^https?:\/\//i.test(url)) url = "https://" + url;
    try {
      const u = new URL(url);
      return u.protocol === "http:" || u.protocol === "https:" ? u.href : "";
    } catch { return ""; }
  }

  // Image columns can hold a file name from the images/ folder or a full web address
  function imageUrl(value) {
    if (!value) return "";
    if (/^https?:\/\//i.test(value)) return safeUrl(value);
    return "images/" + value.replace(/^\/+|^images\//g, "").split("/").map(encodeURIComponent).join("/");
  }

  function initials(name) {
    const words = name.replace(/^the\s+/i, "").split(/\s+/).filter((w) => /[a-z0-9]/i.test(w));
    return words.slice(0, 2).map((w) => w.match(/[a-z0-9]/i)[0].toUpperCase()).join("");
  }

  // Stable color per business, so placeholder banners differ from card to card
  // Earthy tones to match the cozy look: clay, ochre, mustard, sage, moss, dusty blue, rose
  const EARTHY_HUES = [16, 30, 42, 88, 120, 205, 345];
  function hueFor(name) {
    let h = 0;
    for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 997;
    return EARTHY_HUES[h % EARTHY_HUES.length];
  }

  function el(tag, props = {}, text) {
    const node = document.createElement(tag);
    Object.assign(node, props);
    if (text != null) node.textContent = text;
    return node;
  }

  function linkButton(href, label, cls, track) {
    const a = el("a", { href, className: `btn ${cls}`, target: "_blank", rel: "noopener" }, label);
    a.dataset.track = track;
    return a;
  }

  function tracked(a, kind) {
    a.dataset.track = kind;
    return a;
  }

  // A little personality for each category (unknown ones get a sparkle)
  const CATEGORY_EMOJI = {
    "Food & Drink": "🍋", "Beauty & Wellness": "💅", "Home & Garden": "🌿", "Repair & Auto": "🔧",
    "Farm & Produce": "🥕", "Pets": "🐾", "Events & Photography": "📸", "Crafts & Handmade": "🧶",
    "Services": "🛠️", "Other": "✨",
  };
  const withEmoji = (c) => (CATEGORY_EMOJI[c] || "✨") + " " + c;

  // ---------- Rendering ----------
  function populateFilters() {
    for (const c of uniqueSorted("category")) els.category.append(el("option", { value: c }, withEmoji(c)));
    for (const t of uniqueSorted("town")) els.town.append(el("option", { value: t }, t));

    for (const c of uniqueSorted("category")) {
      const chip = el("button", { type: "button", className: "chip" }, withEmoji(c));
      chip.dataset.category = c;
      chip.setAttribute("aria-pressed", "false");
      chip.addEventListener("click", () => {
        els.category.value = els.category.value === c ? "" : c;
        update();
      });
      els.chips.append(chip);
    }
  }

  function renderCard(b) {
    const card = els.template.content.firstElementChild.cloneNode(true);
    card.querySelector(".card-name").textContent = b.name;
    if (b.id) card.dataset.id = b.id;
    if (b.featured) {
      card.classList.add("card-featured");
      card.querySelector(".card-cover").append(el("span", { className: "featured-badge" }, "⭐ Featured"));
    }
    card.style.setProperty("--hue", hueFor(b.name));

    // Cover photo: falls back to a colored banner
    const cover = card.querySelector(".card-cover-img");
    const coverSrc = imageUrl(b.cover);
    if (coverSrc) {
      cover.src = coverSrc;
      cover.alt = `${b.name} cover photo`;
      cover.addEventListener("error", () => cover.remove());
    } else cover.remove();

    // Profile picture / logo: falls back to the business's initials
    const avatar = card.querySelector(".card-avatar-img");
    card.querySelector(".card-initials").textContent = initials(b.name);
    const logoSrc = imageUrl(b.logo);
    if (logoSrc) {
      avatar.src = logoSrc;
      avatar.alt = `${b.name} logo`;
      avatar.addEventListener("error", () => avatar.remove());
    } else avatar.remove();

    const badge = card.querySelector(".card-category");
    if (b.category) badge.textContent = withEmoji(b.category); else badge.remove();

    const town = card.querySelector(".card-town");
    if (b.town) town.textContent = b.town; else town.remove();

    const desc = card.querySelector(".card-desc");
    if (b.description) desc.textContent = b.description; else desc.remove();

    const details = card.querySelector(".card-details");
    if (b.phone) {
      const li = el("li", {}, "📞 ");
      li.append(tracked(el("a", { href: "tel:" + b.phone.replace(/[^\d+]/g, "") }, b.phone), "phone"));
      details.append(li);
    }
    if (b.email) {
      const li = el("li", {}, "✉️ ");
      li.append(tracked(el("a", { href: "mailto:" + b.email }, b.email), "email"));
      details.append(li);
    }
    if (b.address) {
      const li = el("li", {}, "📍 ");
      const q = [b.address, b.town].filter(Boolean).join(", ");
      li.append(tracked(el("a", {
        href: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(q),
        target: "_blank", rel: "noopener",
      }, b.address), "directions"));
      details.append(li);
    }
    if (b.hours) details.append(el("li", { className: "multiline" }, "🕒 " + b.hours));
    if (!details.children.length) details.remove();

    if (b.prices) {
      const more = el("details", { className: "card-prices" });
      more.append(el("summary", {}, "Prices & specials"), el("p", { className: "multiline" }, b.prices));
      card.querySelector(".card-links").before(more);
    }

    const links = card.querySelector(".card-links");
    const fb = safeUrl(b.facebook), ig = safeUrl(b.instagram), web = safeUrl(b.website);
    if (fb) links.append(linkButton(fb, "Facebook", "btn-fb", "facebook"));
    if (ig) links.append(linkButton(ig, "Instagram", "btn-outline", "instagram"));
    if (web) links.append(linkButton(web, "Website", "btn-outline", "website"));
    if (b.party_vendor && b.id) {
      links.append(el("a", { className: "btn btn-outline", href: "party.html?vendor=" + encodeURIComponent(b.id) }, "🎉 Request for a party"));
      const town = card.querySelector(".card-town");
      const tag = el("span", { className: "party-badge" }, "🎉 Books parties");
      if (town) town.append(" ", tag); else card.querySelector(".card-body").prepend(tag);
    }
    if (!links.children.length) links.remove();

    if (b.updated_at) {
      const d = new Date(b.updated_at);
      if (!isNaN(d)) card.querySelector(".card-body").append(
        el("p", { className: "card-updated" }, "Updated " + d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })));
    }

    return card;
  }

  function matches(b, words, category, town) {
    if (category && b.category !== category) return false;
    if (town && b.town !== town) return false;
    if (!words.length) return true;
    const hay = [b.name, b.category, b.description, b.town, b.address, b.prices].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  }

  function update() {
    const words = els.search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const category = els.category.value;
    const town = els.town.value;

    const list = businesses.filter((b) => matches(b, words, category, town));
    els.results.replaceChildren(...list.map(renderCard));
    stats.watch(els.results.children);
    els.count.textContent = `Showing ${list.length} of ${businesses.length} ${businesses.length === 1 ? "business" : "businesses"}`;
    els.empty.hidden = list.length > 0;

    for (const chip of els.chips.children) {
      chip.setAttribute("aria-pressed", String(chip.dataset.category === category));
    }
    saveToUrl(els.search.value, category, town);
  }

  // Keep filters in the URL so a filtered view can be shared
  function saveToUrl(q, category, town) {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (category) p.set("category", category);
    if (town) p.set("town", town);
    const qs = p.toString();
    history.replaceState(null, "", qs ? "?" + qs : location.pathname);
  }

  function loadFromUrl() {
    const p = new URLSearchParams(location.search);
    els.search.value = p.get("q") || "";
    els.category.value = p.get("category") || "";
    els.town.value = p.get("town") || "";
  }

  // ---------- Visitor stats ----------
  // Anonymous counts only: a random ID kept in this browser so repeat visits
  // aren't double-counted. No names, emails, IP addresses or cookies.
  const stats = {
    db: null,
    queue: [],
    timer: null,
    observer: null,

    visitor() {
      try {
        let id = localStorage.getItem("directory_visitor");
        if (!id) {
          id = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).slice(0, 40);
          localStorage.setItem("directory_visitor", id);
        }
        return id;
      } catch {
        return null;
      }
    },

    // Count a listing as "seen" once per visitor per day
    firstToday(key) {
      const day = new Date().toISOString().slice(0, 10);
      try {
        const seen = JSON.parse(localStorage.getItem("directory_seen") || "{}");
        if (seen.day !== day) { seen.day = day; seen.ids = []; }
        if (seen.ids.includes(key)) return false;
        seen.ids.push(key);
        localStorage.setItem("directory_seen", JSON.stringify(seen));
      } catch { /* storage blocked: count it anyway */ }
      return true;
    },

    // The admin's own browsers are skipped (set when the admin signs in)
    skip: (() => {
      try { return localStorage.getItem("directory_dont_count") === "1"; } catch { return false; }
    })(),

    record(kind, businessId, sponsorId) {
      if (!this.db || this.skip) return;
      const row = { kind, business_id: businessId || null, visitor: this.visitor() };
      if (sponsorId) row.sponsor_id = sponsorId;
      this.queue.push(row);
      // Taps send right away (the visitor may be leaving); views are batched
      if (kind === "view" || kind === "sponsor_view") {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.flush(), 800);
      } else this.flush();
    },

    flush() {
      if (!this.queue.length) return;
      const rows = this.queue.splice(0);
      this.db.from("events").insert(rows).then(({ error }) => {
        if (error) console.warn("Stats not recorded:", error.message);
      });
    },

    watch(cards) {
      if (!this.db || this.skip || !("IntersectionObserver" in window)) return;
      if (!this.observer) {
        this.observer = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const id = entry.target.dataset.id;
            this.observer.unobserve(entry.target);
            if (id && this.firstToday(id)) this.record("view", id);
          }
        }, { threshold: 0.5 });
      }
      for (const card of cards) if (card.dataset.id) this.observer.observe(card);
    },
  };

  // ---------- Sponsor banner ----------
  async function showSponsor(db) {
    if (!db) return;
    const { data, error } = await db.from("sponsor_banner").select("*");
    if (error || !data || !data.length) return;
    // Several current sponsors take turns: one at random per visit
    const sp = data[Math.floor(Math.random() * data.length)];

    $("sponsor-name").textContent = sp.name;
    $("sponsor-message").textContent = sp.message || "";
    $("sponsor-message").hidden = !sp.message;

    const logo = $("sponsor-logo");
    logo.replaceChildren();
    const logoSrc = safeUrl(sp.logo_url);
    if (logoSrc) {
      const img = el("img", { src: logoSrc, alt: "" });
      img.addEventListener("error", () => { img.remove(); logo.textContent = initials(sp.name); });
      logo.append(img);
    } else logo.textContent = initials(sp.name);

    const link = $("sponsor-link");
    const href = safeUrl(sp.link);
    if (href) {
      link.href = href;
      link.addEventListener("click", () => stats.record("sponsor_click", null, sp.id));
    } else {
      link.removeAttribute("href");
      $("sponsor-cta").hidden = true;
    }
    $("sponsor").hidden = false;
    if (stats.firstToday("sponsor:" + sp.id)) stats.record("sponsor_view", null, sp.id);
  }

  // ---------- "12 local businesses · 3 upcoming events · 5 towns" ----------
  async function showStatsStrip(db) {
    let eventCount = 0;
    if (db) {
      const { data } = await db.from("upcoming_events").select("id");
      eventCount = (data || []).length;
    }
    const towns = uniqueSorted("town").length;
    const items = [
      ["🏪", businesses.length, "local business", "local businesses", "#results"],
      ["📅", eventCount, "upcoming event", "upcoming events", "events.html"],
      ["📍", towns, "town", "towns", null],
    ].filter(([, n]) => n > 0);
    if (!items.length) return;
    $("stats-strip").replaceChildren(...items.map(([icon, n, one, many, href]) => {
      const item = el(href ? "a" : "span", { className: "stat-chip" });
      if (href) item.href = href;
      item.append(el("span", { className: "stat-icon" }, icon), el("strong", {}, String(n)), " " + (n === 1 ? one : many));
      return item;
    }));
    $("stats-strip").hidden = false;
  }

  // ---------- Featured (paid) events strip ----------
  async function showFeaturedEvents(db) {
    if (!db) return;
    const { data, error } = await db.from("upcoming_events").select("*").eq("featured", true).order("start_date");
    if (error || !data || !data.length) return;
    const parseDay = (s) => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, m - 1, d); };
    $("featured-events-list").replaceChildren(...data.map((e) => {
      const a = el("a", { className: "featured-event", href: "events.html#event-" + e.id });
      const d = parseDay(e.start_date);
      const badge = el("span", { className: "fe-date" });
      badge.append(el("span", { className: "date-month" }, d.toLocaleDateString(undefined, { month: "short" })), el("span", { className: "date-day" }, String(d.getDate())));
      const text = el("span", { className: "fe-text" });
      text.append(el("strong", {}, e.title));
      text.append(el("span", {}, [e.hours, e.town].filter(Boolean).join(" · ")));
      if (e.host_name) text.append(el("span", { className: "fe-host" }, "Hosted by " + e.host_name));
      a.append(badge, text);
      return a;
    }));
    $("featured-events").hidden = false;
  }

  // ---------- Loading listings ----------
  // Live listings from the accounts database, when it's set up
  async function loadFromDatabase() {
    let db;
    try {
      db = await window.getSupabase();
    } catch (err) {
      console.error(err);
      return null;
    }
    if (!db) return null;
    stats.db = db;
    const { data, error } = await db.from("directory").select("*");
    if (error) {
      console.error("Database error, using backup list:", error);
      return null;
    }
    const clean = (v) => (v == null ? "" : String(v).trim());
    return data.map((r) => ({
      name: clean(r.name), category: clean(r.category), description: clean(r.description),
      town: clean(r.town), address: clean(r.address), phone: clean(r.phone), email: clean(r.email),
      facebook: clean(r.facebook), instagram: clean(r.instagram), website: clean(r.website),
      hours: clean(r.hours), prices: clean(r.prices), logo: clean(r.logo_url), cover: clean(r.cover_url),
      updated_at: r.updated_at, id: r.id, featured: r.featured === true, party_vendor: r.party_vendor === true,
    })).filter((b) => b.name);
  }

  async function loadFromCSV() {
    const res = await fetch(config.dataFile || "data/businesses.csv", { cache: "no-cache" });
    if (!res.ok) throw new Error(res.status + " " + res.statusText);
    return parseCSV(await res.text());
  }

  // ---------- Start ----------
  async function init() {
    applyConfig();
    try {
      businesses = (await loadFromDatabase()) || (await loadFromCSV());
      // Featured listings first, then A–Z
      businesses.sort((a, b) => (b.featured === true) - (a.featured === true) || a.name.localeCompare(b.name));
    } catch (err) {
      els.error.hidden = false;
      els.error.textContent = location.protocol === "file:"
        ? "The business list can't load when the page is opened straight from your computer. See the README for how to preview it."
        : "Sorry, the business list couldn't be loaded right now.";
      console.error(err);
      return;
    }

    populateFilters();
    loadFromUrl();
    els.search.addEventListener("input", update);
    els.category.addEventListener("change", update);
    els.town.addEventListener("change", update);
    els.results.addEventListener("click", (e) => {
      const a = e.target.closest("a[data-track]");
      const card = a && a.closest(".card");
      if (card && card.dataset.id) stats.record(a.dataset.track, card.dataset.id);
    });
    update();
    stats.record("visit");
    showSponsor(stats.db).catch((err) => console.warn("Sponsor banner:", err));
    showFeaturedEvents(stats.db).catch((err) => console.warn("Featured events:", err));
    showStatsStrip(stats.db).catch((err) => console.warn("Stats strip:", err));
    // Send any waiting counts before the visitor leaves or switches apps
    document.addEventListener("visibilitychange", () => { if (document.hidden) stats.flush(); });
    window.addEventListener("pagehide", () => stats.flush());
  }

  init();
})();
