(function () {
  "use strict";
  const config = window.DIRECTORY_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  let events = [];

  if (config.siteName) document.title = "Events & Markets · " + config.siteName;

  function el(tag, props = {}, text) {
    const n = document.createElement(tag);
    Object.assign(n, props);
    if (text != null) n.textContent = text;
    return n;
  }

  // "2026-12-12" → a local date (not shifted by time zone)
  function parseDay(s) {
    if (!s) return null;
    const [y, m, d] = s.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  const fmt = (d, opts) => d.toLocaleDateString(undefined, opts);

  function dateRange(e) {
    const a = parseDay(e.start_date), b = parseDay(e.end_date);
    const long = { weekday: "short", month: "short", day: "numeric" };
    if (!b || +a === +b) return fmt(a, { ...long, year: "numeric" });
    return fmt(a, long) + " – " + fmt(b, { ...long, year: "numeric" });
  }

  function safeUrl(url) {
    if (!url) return "";
    if (!/^https?:\/\//i.test(url)) url = "https://" + url;
    try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.href : ""; } catch { return ""; }
  }

  function healthDept(county) {
    const c = (county || "").replace(/\s*county\s*$/i, "").trim().toLowerCase();
    return (config.healthDepartments || []).find((d) => d.county.toLowerCase() === c);
  }

  function renderEvent(e) {
    const card = el("article", { className: "event-card" + (e.featured ? " event-featured" : ""), id: "event-" + e.id });

    const cover = el("div", { className: "event-cover" });
    const start = parseDay(e.start_date);
    const badge = el("div", { className: "date-badge" });
    badge.append(el("span", { className: "date-month" }, fmt(start, { month: "short" })), el("span", { className: "date-day" }, String(start.getDate())));
    cover.append(badge);
    if (e.featured) cover.append(el("span", { className: "featured-badge" }, "⭐ Featured"));
    const coverSrc = safeUrl(e.cover_url);
    if (coverSrc) {
      const img = el("img", { src: coverSrc, alt: "", loading: "lazy" });
      img.addEventListener("error", () => img.remove());
      cover.prepend(img);
    }
    card.append(cover);

    const body = el("div", { className: "event-body" });
    body.append(el("h2", { className: "event-title" }, e.title));
    const when = [dateRange(e), e.hours].filter(Boolean).join(" · ");
    body.append(el("p", { className: "event-when" }, "📅 " + when));
    const where = [e.location_name, e.town].filter(Boolean).join(", ");
    if (where || e.address) {
      const p = el("p", { className: "event-where" }, "📍 ");
      const q = [e.location_name, e.address, e.town, "IN"].filter(Boolean).join(", ");
      p.append(el("a", { href: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(q), target: "_blank", rel: "noopener" }, where || e.address));
      body.append(p);
    }
    if (e.host_id) {
      const host = el("a", { className: "event-host", href: "coordinator.html?id=" + encodeURIComponent(e.host_id) });
      const av = el("span", { className: "host-avatar" });
      const logo = safeUrl(e.host_logo);
      if (logo) av.append(el("img", { src: logo, alt: "" })); else av.textContent = (e.host_name || "?").slice(0, 1).toUpperCase();
      host.append(av, el("span", {}, "Hosted by "), el("strong", {}, e.host_name));
      body.append(host);
    }
    if (e.description) body.append(el("p", { className: "multiline" }, e.description));

    // Vendor info
    const vendor = el("div", { className: "vendor-box" });
    if (e.open_for_applications) {
      const deadline = e.deadline ? " · Apply by " + fmt(parseDay(e.deadline), { month: "short", day: "numeric" }) : "";
      vendor.append(el("p", { className: "pill pill-approved" }, "Accepting vendors" + deadline));
    } else {
      vendor.append(el("p", { className: "pill pill-hidden" }, "Vendor applications closed"));
    }
    const facts = el("ul", { className: "vendor-facts" });
    if (e.vendor_fee) facts.append(el("li", {}, "Vendor fee: " + e.vendor_fee));
    if (e.spots) facts.append(el("li", {}, e.spots + " vendor spots"));
    if (e.looking_for) facts.append(el("li", { className: "multiline" }, "Looking for: " + e.looking_for));
    if (facts.children.length) vendor.append(facts);

    if (e.food_vendors) {
      const d = healthDept(e.county);
      const food = el("p", { className: "food-permit" });
      food.append("🍽️ Selling food or drinks? You'll likely need a temporary food permit from ");
      if (d) {
        food.append(el("a", { href: d.url, target: "_blank", rel: "noopener" }, d.name), ". ");
        food.append(el("a", { href: "permits.html#county-" + d.county.toLowerCase().replace(/\W+/g, "-") }, "Deadlines & details"));
      } else {
        food.append((e.county ? e.county + " County's" : "the county's") + " health department. ");
        food.append(el("a", { href: "permits.html" }, "How to find it"));
      }
      vendor.append(food);
    }
    body.append(vendor);

    const actions = el("div", { className: "card-links" });
    if (e.open_for_applications) actions.append(el("a", { className: "btn btn-primary", href: "account.html?apply=" + encodeURIComponent(e.id) }, "Apply as a vendor"));
    const fb = safeUrl(e.facebook);
    if (fb) actions.append(el("a", { className: "btn btn-fb", href: fb, target: "_blank", rel: "noopener" }, "Facebook event"));
    if (e.host_id) actions.append(el("a", { className: "btn btn-outline", href: "account.html?message-host=" + encodeURIComponent(e.host_id) }, "Message host"));
    body.append(actions);

    card.append(body);
    return card;
  }

  function update() {
    const words = $("event-search").value.toLowerCase().split(/\s+/).filter(Boolean);
    const onlyOpen = $("only-open").checked;
    const list = events.filter((e) => {
      if (onlyOpen && !e.open_for_applications) return false;
      const hay = [e.title, e.description, e.town, e.location_name, e.looking_for].join(" ").toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    $("event-list").replaceChildren(...list.map(renderEvent));
    $("event-count").textContent = events.length ? `${list.length} upcoming ${list.length === 1 ? "event" : "events"}` : "";
    $("event-empty").hidden = list.length > 0 || events.length > 0;
  }

  async function init() {
    try {
      const db = await window.getSupabase();
      if (!db) throw new Error("not configured");
      const { data, error } = await db.from("upcoming_events").select("*").order("start_date");
      if (error) throw error;
      // Promoted events first, then by date
      events = (data || []).sort((a, b) => (b.featured === true) - (a.featured === true) || a.start_date.localeCompare(b.start_date));
    } catch (err) {
      console.error(err);
      $("event-error").textContent = "Sorry, events couldn't be loaded right now.";
      $("event-error").hidden = false;
      return;
    }
    $("event-search").addEventListener("input", update);
    $("only-open").addEventListener("change", update);
    update();
    // Jump to a shared event link (events.html#event-<id>)
    if (location.hash) {
      const target = document.querySelector(location.hash.replace(/[^#\w-]/g, ""));
      if (target) target.scrollIntoView();
    }
  }

  init();
})();
