(function () {
  "use strict";
  const config = window.DIRECTORY_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, text) => {
    const n = document.createElement(tag);
    Object.assign(n, props);
    if (text != null) n.textContent = text;
    return n;
  };
  const safeUrl = (url) => {
    if (!url) return "";
    if (!/^https?:\/\//i.test(url)) url = "https://" + url;
    try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.href : ""; } catch { return ""; }
  };
  const parseDay = (s) => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, m - 1, d); };

  function fail(msg) {
    $("cp-name").textContent = "Coordinator not found";
    $("cp-sub").textContent = "";
    $("cp-error").textContent = msg;
    $("cp-error").hidden = false;
  }

  async function init() {
    const id = new URLSearchParams(location.search).get("id");
    if (!id) return fail("This link is missing the coordinator.");
    let db;
    try { db = await window.getSupabase(); } catch { db = null; }
    if (!db) return fail("Sorry, this page couldn't be loaded right now.");

    const [co, ev] = await Promise.all([
      db.from("public_coordinators").select("*").eq("id", id).maybeSingle(),
      db.from("upcoming_events").select("*").eq("host_id", id).order("start_date"),
    ]);
    const c = co.data;
    if (!c) return fail("This coordinator page may have been removed.");

    document.title = c.name + (config.siteName ? " · " + config.siteName : "");
    const cover = safeUrl(c.cover_url);
    if (cover) $("cp-cover").style.backgroundImage = `url("${cover.replace(/"/g, "%22")}")`;
    const logo = $("cp-logo");
    const logoSrc = safeUrl(c.logo_url);
    if (logoSrc) logo.append(el("img", { src: logoSrc, alt: c.name + " logo" }));
    else logo.textContent = c.name.slice(0, 1).toUpperCase();
    $("cp-name").textContent = c.name;
    $("cp-sub").textContent = ["Event coordinator", c.town].filter(Boolean).join(" · ");
    $("cp-bio").textContent = c.bio || "";

    const actions = $("cp-actions");
    actions.append(el("a", { className: "btn btn-primary", href: "account.html?message-host=" + encodeURIComponent(c.id) }, "Message"));
    for (const [key, label, cls] of [["facebook", "Facebook", "btn-fb"], ["instagram", "Instagram", "btn-outline"], ["website", "Website", "btn-outline"]]) {
      const u = safeUrl(c[key]);
      if (u) actions.append(el("a", { className: "btn " + cls, href: u, target: "_blank", rel: "noopener" }, label));
    }

    const list = ev.data || [];
    $("cp-events").replaceChildren(...list.map((e) => {
      const row = el("a", { className: "biz-row event-link", href: "events.html#event-" + e.id });
      const d = parseDay(e.start_date);
      const badge = el("div", { className: "biz-avatar date-avatar" });
      badge.append(el("span", { className: "date-month" }, d.toLocaleDateString(undefined, { month: "short" })), el("span", { className: "date-day" }, String(d.getDate())));
      const text = el("div", { className: "biz-text" });
      text.append(el("strong", {}, e.title), el("span", { className: "muted" }, [e.hours, [e.location_name, e.town].filter(Boolean).join(", ")].filter(Boolean).join(" · ")));
      row.append(badge, text);
      row.append(el("span", { className: "pill " + (e.open_for_applications ? "pill-approved" : "pill-hidden") }, e.open_for_applications ? "Accepting vendors" : "Vendors full"));
      return row;
    }));
    $("cp-empty").hidden = list.length > 0;
  }

  init();
})();
