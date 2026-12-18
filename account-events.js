// Events & markets in the business account: coordinators create and manage
// events, vendors apply and see their invitations and applications.
// Uses helpers that account.js shares as window.AccountCore.
(function () {
  "use strict";

  const config = window.DIRECTORY_CONFIG || {};
  const C = () => window.AccountCore;
  const $ = (id) => document.getElementById(id);

  const EVENT_STATUS = { pending: "Waiting for review", approved: "Live", hidden: "Hidden" };
  const APP_STATUS = { pending: "Applied, waiting", accepted: "Accepted 🎉", waitlist: "Waitlist", declined: "Declined", withdrawn: "Withdrawn" };
  const COORD_APP_STATUS = { pending: "New", accepted: "Accepted", waitlist: "Waitlist", declined: "Declined", withdrawn: "Withdrawn" };
  const PERMIT = { have: "Has the food permit", applying: "Applying for the food permit", not_needed: "Told by the health department no permit is needed", unsure: "Not sure about the food permit yet" };

  let markets = [];          // events this person can manage (all, for admins)
  let counts = {};           // event_id -> { pending, accepted, total }
  let myApps = [];
  let myInvites = [];
  let adminFilter = "pending";

  let editingEvent = null;
  let cover = { url: "" };

  let managing = null;
  let manageApps = [];
  let manageInvites = new Set();
  let appFilter = "pending";
  let directory = null;      // live businesses, loaded when needed

  let myCoord = null;        // this person's coordinator profile
  let charging = true;       // are coordinators charged? (admin setting)
  let freeEvents = (config.coordinatorPricing || {}).freeEvents || 0;  // free events per coordinator
  let allCoords = [];        // admins: every coordinator
  let coordAfterSave = null; // what to open after the profile is saved
  let coordPhotos = {};

  let applyEvent = null;
  let applyExisting = {};    // business_id -> existing application
  let applyAfterListing = null;

  // ---------- Helpers ----------
  const me = () => ((C().user && C().user.email) || "").toLowerCase();

  function parseDay(s) {
    if (!s) return null;
    const [y, m, d] = String(s).slice(0, 10).split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  function dateRange(start, end) {
    const a = parseDay(start), b = parseDay(end);
    if (!a) return "";
    const o = { month: "short", day: "numeric" };
    if (!b || +a === +b) return a.toLocaleDateString(undefined, { ...o, year: "numeric" });
    return a.toLocaleDateString(undefined, o) + " – " + b.toLocaleDateString(undefined, { ...o, year: "numeric" });
  }
  const shortDay = (s) => parseDay(s).toLocaleDateString(undefined, { month: "short", day: "numeric" });

  function healthDept(county) {
    const c = (county || "").toLowerCase();
    return (config.healthDepartments || []).find((d) => d.county.toLowerCase() === c);
  }

  function siteBase() {
    return location.href.split("#")[0].split("?")[0].replace(/[^/]*$/, "");
  }
  const applyLink = (id) => siteBase() + "account.html?apply=" + encodeURIComponent(id);

  async function copyText(text, okMsg) {
    try {
      await navigator.clipboard.writeText(text);
      C().notify(okMsg);
    } catch {
      window.prompt("Copy this:", text);
    }
  }

  function dateBadge(day) {
    const d = parseDay(day);
    const b = C().el("div", { className: "biz-avatar date-avatar" });
    if (!d) return b;
    b.append(C().el("span", { className: "date-month" }, d.toLocaleDateString(undefined, { month: "short" })),
      C().el("span", { className: "date-day" }, String(d.getDate())));
    return b;
  }

  function logoAvatar(name, url) {
    const a = C().el("div", { className: "biz-avatar" });
    if (url) a.append(C().el("img", { src: url, alt: "" }));
    else a.textContent = C().initials(name);
    return a;
  }

  function button(label, cls, onClick) {
    const b = C().el("button", { type: "button", className: "btn btn-sm " + cls }, label);
    b.addEventListener("click", onClick);
    return b;
  }

  // ---------- Intents from links ("Apply as a vendor", "List your event") ----------
  function saveIntentFromUrl() {
    const p = new URLSearchParams(location.search);
    let intent = null;
    if (p.get("apply")) intent = { type: "apply", id: p.get("apply") };
    else if (p.get("message-host")) intent = { type: "message-host", id: p.get("message-host") };
    else if (p.has("plan-party")) intent = { type: "plan-party" };
    else if (p.has("new-event")) intent = { type: "new-event" };
    if (!intent) return;
    try { localStorage.setItem("directory_intent", JSON.stringify({ ...intent, at: Date.now() })); } catch { /* ignore */ }
    history.replaceState(null, "", location.pathname);
  }

  function readIntent(clear) {
    try {
      const i = JSON.parse(localStorage.getItem("directory_intent") || "null");
      if (clear) localStorage.removeItem("directory_intent");
      if (i && Date.now() - i.at < 24 * 3600 * 1000) return i;
    } catch { /* ignore */ }
    return null;
  }

  // ---------- Loading ----------
  async function loadAll() {
    const db = C().db;
    const [m, c, a, i, co, st] = await Promise.all([
      db.from("markets").select("*").order("start_date"),
      db.rpc("event_application_counts"),
      db.rpc("my_applications"),
      db.rpc("my_invitations"),
      db.from("coordinators").select("*").order("name"),
      db.from("app_settings").select("*"),
    ]);
    allCoords = co.data || [];
    myCoord = allCoords.find((x) => (x.owner_email || "") === me()) || null;
    const setting = (k) => ((st.data || []).find((r) => r.key === k) || {}).value;
    charging = setting("charge_coordinators") !== false;
    if (setting("free_events") != null) freeEvents = Number(setting("free_events")) || 0;
    if (m.error) C().notify("Couldn't load events: " + C().friendlyError(m.error), "error");
    markets = m.data || [];
    counts = {};
    for (const r of c.data || []) counts[r.event_id] = r;
    myApps = a.data || [];
    myInvites = i.data || [];
  }

  // ---------- Food permit documents (private) ----------
  function permitUploader(ap) {
    const C_ = C();
    const wrap = C_.el("div", { className: "app-note" });
    if (ap.permit_doc) {
      wrap.append(C_.el("span", { className: "pill pill-accepted" }, "Food permit uploaded ✓"));
      wrap.append(button("View", "btn-outline", () => viewPermit(ap.permit_doc)));
    } else {
      wrap.append(C_.el("span", { className: "muted small" }, "🍽️ Got your food permit? Upload a photo or PDF so the coordinator knows you're covered."));
    }
    const label = C_.el("label", { className: "btn btn-sm btn-outline" }, ap.permit_doc ? "Replace" : "Upload permit");
    const input = C_.el("input", { type: "file", accept: "image/*,application/pdf", hidden: true });
    input.addEventListener("change", async () => {
      const file = input.files && input.files[0];
      input.value = "";
      if (!file) return;
      if (file.size > 10 * 1024 * 1024) return C_.notify("That file is over 10 MB. Try a smaller photo.", "error");
      const ext = (file.type === "application/pdf" ? "pdf" : (file.type.split("/")[1] || "jpg")).replace("jpeg", "jpg");
      const path = `${C_.user.id}/${ap.id}-${Date.now()}.${ext}`;
      const up = await C_.db.storage.from("permit-docs").upload(path, file, { contentType: file.type || "application/octet-stream" });
      if (up.error) return C_.notify("Upload failed: " + C_.friendlyError(up.error), "error");
      const { error } = await C_.db.from("applications").update({ permit_doc: path, permit_status: "have" }).eq("id", ap.id);
      if (error) return C_.notify("Couldn't save: " + C_.friendlyError(error), "error");
      C_.notify("Your food permit was uploaded. The coordinator can see it now.");
      await refreshDashboard();
    });
    label.append(input);
    wrap.append(label);
    return wrap;
  }

  async function viewPermit(path) {
    const win = window.open("", "_blank");
    const { data, error } = await C().db.storage.from("permit-docs").createSignedUrl(path, 300);
    if (error || !data) {
      if (win) win.close();
      return C().notify("Couldn't open the permit: " + C().friendlyError(error || "not found"), "error");
    }
    if (win) win.location = data.signedUrl; else location.href = data.signedUrl;
  }

  // ---------- Dashboard panels ----------
  function eventRow(ev, adminView) {
    const C_ = C();
    const row = C_.el("div", { className: "biz-row" });
    const text = C_.el("div", { className: "biz-text" });
    text.append(C_.el("strong", {}, ev.title));
    text.append(C_.el("span", { className: "muted" }, [dateRange(ev.start_date, ev.end_date), ev.town].filter(Boolean).join(" · ")));
    if (adminView && ev.coordinator_email) text.append(C_.el("span", { className: "muted small" }, "Coordinator: " + ev.coordinator_email));
    const n = counts[ev.id];
    if (n && n.total) {
      text.append(C_.el("span", { className: "muted small" },
        [n.pending ? C_.plural(Number(n.pending), "new application", "new applications") : "", n.accepted ? n.accepted + " accepted" : ""]
          .filter(Boolean).join(" · ") || C_.plural(Number(n.total), "application", "applications")));
    }
    row.append(dateBadge(ev.start_date), text, C_.el("span", { className: "pill pill-" + ev.status }, EVENT_STATUS[ev.status]));
    if (isPromoted(ev)) row.append(C_.el("span", { className: "pill pill-featured" }, "⭐ Promoted until " + C_.fmtDate(ev.featured_until)));
    row.append(button("Manage", "btn-outline", () => openManage(ev)));
    row.append(button("Edit", "btn-outline", () => openEventEditor(ev)));
    if (adminView && ev.status === "pending") {
      row.append(button("Approve", "btn-primary", async () => {
        const { error } = await C().db.from("markets").update({ status: "approved" }).eq("id", ev.id);
        if (error) return C().notify("Couldn't approve: " + C().friendlyError(error), "error");
        C().notify(`${ev.title} is now live on the Events page.`);
        await refreshDashboard();
      }));
    }
    return row;
  }

  function renderDashboard() {
    const C_ = C();
    // Invitations
    C_.$("invites-list").replaceChildren(...myInvites.map((iv) => {
      const row = C_.el("div", { className: "biz-row" });
      const text = C_.el("div", { className: "biz-text" });
      text.append(C_.el("strong", {}, iv.event_title));
      text.append(C_.el("span", { className: "muted" }, [dateRange(iv.start_date, iv.end_date), iv.town].filter(Boolean).join(" · ")));
      text.append(C_.el("span", { className: "muted small" }, "For " + iv.business_name + (iv.deadline ? " · Apply by " + shortDay(iv.deadline) : "")));
      row.append(dateBadge(iv.start_date), text);
      row.append(C_.el("a", { className: "btn btn-sm btn-outline", href: "events.html#event-" + iv.event_id }, "Details"));
      row.append(button("Apply", "btn-primary", () => openApply(iv.event_id, iv.business_id)));
      return row;
    }));
    C_.show("invites-section", myInvites.length > 0);

    // My applications
    C_.$("apps-list").replaceChildren(...myApps.map((ap) => {
      const row = C_.el("div", { className: "biz-row" });
      const text = C_.el("div", { className: "biz-text" });
      text.append(C_.el("strong", {}, ap.event_title));
      text.append(C_.el("span", { className: "muted" }, [dateRange(ap.start_date, ap.end_date), ap.town].filter(Boolean).join(" · ")));
      text.append(C_.el("span", { className: "muted small" }, "As " + ap.business_name));
      row.append(dateBadge(ap.start_date), text, C_.el("span", { className: "pill pill-" + ap.status }, APP_STATUS[ap.status]));
      if (ap.event_open && ap.status !== "declined" && ap.status !== "withdrawn") {
        row.append(button("Edit answers", "btn-outline", () => openApply(ap.event_id, ap.business_id)));
      }
      if (["pending", "accepted", "waitlist"].includes(ap.status)) {
        row.append(button("Withdraw", "btn-danger", () => setMyStatus(ap, "withdrawn")));
      }
      if (ap.status === "withdrawn" && ap.event_open) {
        row.append(button("Re-apply", "btn-primary", () => setMyStatus(ap, "pending")));
      }
      if (ap.host_id && window.AccountMessages) {
        row.append(button("Message " + (ap.host_name || "coordinator"), "btn-outline", () =>
          window.AccountMessages.startWithCoordinator(ap.host_id, ap.host_name || "Coordinator")));
      }
      if (ap.coordinator_note) row.append(C_.el("p", { className: "coord-note multiline" }, "From the coordinator: " + ap.coordinator_note));
      if (ap.sells_food && ["pending", "accepted", "waitlist"].includes(ap.status)) row.append(permitUploader(ap));
      return row;
    }));
    C_.show("apps-section", myApps.length > 0);

    renderCoordPanel();
    renderAdminCoords();
    // Coordinators without a business don't need the empty "Your business" box
    if (myCoord && !C_.myListings().length) C_.show("mine-section", false);

    // Events I coordinate
    const mine = markets.filter((ev) => (ev.coordinator_email || "") === me());
    C_.$("events-list").replaceChildren(...mine.map((ev) => eventRow(ev, false)));
    C_.$("events-heading").textContent = mine.length ? (mine.length > 1 ? "Your events" : "Your event") : "Organizing a market or event?";
    C_.show("events-intro", !mine.length);
    $("events-intro").textContent = "Set up your coordinator page and list your events here. Vendors from the directory can apply in a tap, and you can accept, waitlist or decline them here." +
      (charging && freeEvents ? ` Your first ${C_.plural(freeEvents, "event is", "events are")} free.` : "");
    C_.$("new-event").textContent = mine.length ? "+ Create another event" : "+ Create an event";

    // Admin: all events
    C_.show("admin-events-section", C_.isAdmin);
    if (C_.isAdmin) {
      const pending = markets.filter((ev) => ev.status === "pending").length;
      C_.$("events-pending-count").textContent = pending ? `(${pending})` : "";
      for (const t of document.querySelectorAll("[data-event-filter]")) t.setAttribute("aria-pressed", String(t.dataset.eventFilter === adminFilter));
      const list = markets.filter((ev) => ev.status === adminFilter);
      C_.$("admin-events-list").replaceChildren(...list.map((ev) => eventRow(ev, true)));
      C_.show("admin-events-empty", !list.length);
    }
  }

  async function refreshDashboard() {
    await loadAll();
    renderDashboard();
  }

  async function setMyStatus(ap, status) {
    if (status === "withdrawn" && !confirm(`Withdraw your application to ${ap.event_title}?`)) return;
    const { error } = await C().db.from("applications").update({ status }).eq("id", ap.id);
    if (error) return C().notify("Couldn't update: " + C().friendlyError(error), "error");
    C().notify(status === "withdrawn" ? "Your application was withdrawn." : "You've re-applied. The coordinator will see it as new.");
    await refreshDashboard();
  }

  // ---------- Coordinator page & plan ----------
  const pricing = () => config.coordinatorPricing || {};
  // Stripe test-mode links can't take real money; label them so nobody is misled
  const isTestLink = (url) => /buy\.stripe\.com\/test_/i.test(url || "");
  const subActive = (c) => !!(c && c.subscription_until && new Date(c.subscription_until) > new Date());
  const freeLeft = () => Math.max(0, freeEvents - ((myCoord && myCoord.events_created) || 0));
  const canCreateEvent = () => C().isAdmin || !charging || (myCoord && (freeLeft() > 0 || subActive(myCoord) || myCoord.event_credits > 0));

  function renderCoordPanel() {
    const C_ = C();
    C_.show("coord-section", !!myCoord);
    if (!myCoord) return;
    const av = $("coord-avatar");
    av.replaceChildren();
    if (myCoord.logo_url) av.append(C_.el("img", { src: myCoord.logo_url, alt: "" })); else av.textContent = C_.initials(myCoord.name);
    $("coord-name").textContent = myCoord.name;
    $("coord-town").textContent = myCoord.town || "";
    $("coord-view").href = "coordinator.html?id=" + myCoord.id;

    const box = $("plan-box");
    box.replaceChildren();
    if (C_.isAdmin || !charging) {
      box.append(C_.el("p", { className: "muted" }, C_.isAdmin ? "Admins can create events without a plan." : "Creating events is free right now."));
      return;
    }
    const pr = pricing();
    const left = freeLeft();
    if (subActive(myCoord)) {
      box.append(C_.el("p", {}, "✅ Monthly plan active until " + C_.fmtDate(myCoord.subscription_until) + ". Create as many events as you like."));
      return;
    }
    if (left > 0) {
      box.append(C_.el("p", {}, `🎉 Your first ${C_.plural(freeEvents, "event is", "events are")} free. You have ${C_.plural(left, "free event", "free events")} left.`));
      box.append(C_.el("p", { className: "muted small" }, `After that, it's ${pr.monthly || "a monthly plan"} for unlimited events.`));
      return;
    }
    if (myCoord.event_credits > 0) {
      box.append(C_.el("p", {}, `✅ You have ${C_.plural(myCoord.event_credits, "event credit", "event credits")}. Each new event uses one.`));
      return;
    }
    const p = C_.el("p");
    p.append(C_.el("strong", {}, "Your free events are used up. Start the monthly plan to create more events:"));
    box.append(p);
    const opts = C_.el("div", { className: "plan-prices" });
    opts.append(planOption(pr.monthly || "", "unlimited events, cancel anytime", pr.monthlyPaymentUrl, "monthly plan"));
    box.append(opts);
    box.append(C_.el("p", { className: "muted small" }, pr.monthlyPaymentUrl
      ? "After you pay, tap “I've paid” and we'll turn on your plan, usually within a day."
      : "Tap “Request” and we'll get in touch about payment. Once your plan is on, you can create events."));
  }

  function planOption(price, desc, url, what) {
    const C_ = C();
    const o = C_.el("div", { className: "plan-option" });
    o.append(C_.el("strong", {}, price), C_.el("span", { className: "muted" }, desc));
    const row = C_.el("div", { className: "form-actions" });
    if (url) row.append(C_.el("a", { className: "btn btn-sm btn-primary", href: url, target: "_blank", rel: "noopener" }, "Pay"));
    if (isTestLink(url)) o.append(C_.el("span", { className: "test-note" }, "Test mode: no real charge. Use card 4242 4242 4242 4242."));
    row.append(button(url ? "I've paid" : "Request", "btn-outline", async () => {
      const { error } = await C_.db.from("inquiries").insert({
        name: myCoord.name, business: myCoord.name, contact: me(), interest: "coordinator",
        message: (url ? "I paid for: " : "I'd like: ") + what,
      });
      if (error) return C_.notify("Couldn't send: " + C_.friendlyError(error), "error");
      C_.notify(url ? "Thanks! We'll add it to your account shortly." : "Thanks! We'll be in touch about payment.");
    }));
    o.append(row);
    return o;
  }

  function updateCoordPhotos() {
    for (const k of ["logo", "cover"]) {
      const img = $("coord-" + k + "-img");
      img.hidden = !coordPhotos[k].url;
      if (coordPhotos[k].url) img.src = coordPhotos[k].url; else img.removeAttribute("src");
    }
    $("coord-logo-initials").textContent = coordPhotos.logo.url ? "" : C().initials($("coord-form").elements.name.value || "?");
  }

  function openCoordEditor(after) {
    const C_ = C();
    coordAfterSave = after || null;
    const f = $("coord-form");
    f.reset();
    for (const k of ["name", "town", "bio", "facebook", "instagram", "website"]) f.elements[k].value = (myCoord && myCoord[k]) || "";
    coordPhotos = { logo: { url: (myCoord && myCoord.logo_url) || "" }, cover: { url: (myCoord && myCoord.cover_url) || "" } };
    $("coord-editor-title").textContent = myCoord ? "Edit your coordinator page" : "Set up your coordinator page";
    C_.show("coord-error", false);
    updateCoordPhotos();
    C_.hideEditors();
    C_.show("dashboard", false);
    C_.show("coord-editor");
    $("coord-editor").scrollIntoView({ block: "start" });
  }

  async function saveCoord(e) {
    e.preventDefault();
    const C_ = C();
    const f = $("coord-form");
    const err = $("coord-error");
    C_.show("coord-error", false);
    const row = {
      name: f.elements.name.value.trim(), town: f.elements.town.value.trim() || null, bio: f.elements.bio.value.trim() || null,
      facebook: C_.cleanUrl(f.elements.facebook.value) || null, instagram: C_.cleanUrl(f.elements.instagram.value) || null,
      website: C_.cleanUrl(f.elements.website.value) || null,
    };
    if (!row.name) { err.textContent = "Please add a name."; return C_.show("coord-error"); }
    const btn = $("coord-save");
    btn.disabled = true; btn.textContent = "Saving…";
    try {
      row.logo_url = coordPhotos.logo.file ? await C_.uploadImage(coordPhotos.logo.file, 600, 600, "coordinator-logo") : (coordPhotos.logo.url || null);
      row.cover_url = coordPhotos.cover.file ? await C_.uploadImage(coordPhotos.cover.file, 1600, 1000, "coordinator-cover") : (coordPhotos.cover.url || null);
      const q = myCoord ? C_.db.from("coordinators").update(row).eq("id", myCoord.id).select() : C_.db.from("coordinators").insert(row).select();
      const { data, error } = await q;
      if (error) throw error;
      myCoord = data[0];
      const next = coordAfterSave;
      coordAfterSave = null;
      if (next) return next();
      C_.showDashboard();
      C_.notify("Your coordinator page was saved.");
    } catch (ex) {
      err.textContent = C_.friendlyError(ex);
      C_.show("coord-error");
    } finally {
      btn.disabled = false; btn.textContent = "Save";
    }
  }

  // "Create an event": profile first, then a plan, then the editor
  async function startNewEvent() {
    if (!C().isAdmin && !myCoord) {
      await loadAll();
      if (!myCoord) return openCoordEditor(() => startNewEvent());
    }
    if (!canCreateEvent()) {
      C().showDashboard();
      setTimeout(() => {
        C().notify("Your free events are used up. Start the monthly plan to create more events.", "error");
        $("coord-section").scrollIntoView({ block: "start" });
      }, 300);
      return;
    }
    openEventEditor(null);
  }

  function renderAdminCoords() {
    const C_ = C();
    C_.show("admin-coords-section", C_.isAdmin);
    if (!C_.isAdmin) return;
    $("charge-toggle").checked = charging;
    $("admin-coords-list").replaceChildren(...allCoords.map((co) => {
      const row = C_.el("div", { className: "biz-row" });
      const text = C_.el("div", { className: "biz-text" });
      text.append(C_.el("strong", {}, co.name));
      text.append(C_.el("span", { className: "muted small" }, (co.owner_email || "") + " · " + C_.plural(co.events_created || 0, "event", "events") + " created"));
      const free = Math.max(0, freeEvents - (co.events_created || 0));
      const plan = subActive(co) ? "Monthly until " + C_.fmtDate(co.subscription_until)
        : free ? C_.plural(free, "free event", "free events") + " left"
        : co.event_credits ? C_.plural(co.event_credits, "credit", "credits") : "Needs monthly plan";
      row.append(logoAvatar(co.name, co.logo_url), text, C_.el("span", { className: "pill " + (subActive(co) || free || co.event_credits ? "pill-approved" : "pill-pending") }, plan));
      if (co.status === "hidden") row.append(C_.el("span", { className: "pill pill-hidden" }, "Paused"));
      const upd = (patch, msg) => async () => {
        const { error } = await C_.db.from("coordinators").update(patch).eq("id", co.id);
        if (error) return C_.notify("Couldn't update: " + C_.friendlyError(error), "error");
        C_.notify(msg);
        await refreshDashboard();
      };
      row.append(button("+1 event", "btn-outline", upd({ event_credits: (co.event_credits || 0) + 1 }, `Added an event credit for ${co.name}.`)));
      const from = subActive(co) ? new Date(co.subscription_until) : new Date();
      const next = new Date(from); next.setMonth(next.getMonth() + 1);
      row.append(button("+1 month", "btn-outline", upd({ subscription_until: next.toISOString() }, `${co.name}'s monthly plan now runs until ${C_.fmtDate(next)}.`)));
      row.append(button(co.status === "hidden" ? "Unpause" : "Pause", "btn-outline", upd({ status: co.status === "hidden" ? "active" : "hidden" }, co.status === "hidden" ? `${co.name} is active again.` : `${co.name} is paused and hidden.`)));
      return row;
    }));
    C_.show("admin-coords-empty", !allCoords.length);
  }

  // ---------- Event editor ----------
  function fillCounties(current) {
    const sel = $("event-form").elements.county;
    const names = (config.healthDepartments || []).map((d) => d.county);
    if (current && !names.includes(current) && current !== "Other") names.push(current);
    sel.replaceChildren(C().el("option", { value: "" }, "Choose…"),
      ...names.map((n) => C().el("option", { value: n }, n + " County")),
      C().el("option", { value: "Other" }, "Another county"));
  }

  function updateCover() {
    const img = $("event-cover-img");
    img.hidden = !cover.url;
    if (cover.url) img.src = cover.url; else img.removeAttribute("src");
    C().show("event-cover-remove", !!cover.url);
  }

  function openEventEditor(ev) {
    const C_ = C();
    editingEvent = ev;
    cover = { url: (ev && ev.cover_url) || "" };
    const f = $("event-form");
    f.reset();
    fillCounties(ev && ev.county);
    for (const k of ["title", "start_date", "end_date", "hours", "location_name", "address", "town", "county",
      "description", "looking_for", "vendor_fee", "deadline", "facebook"]) {
      f.elements[k].value = (ev && ev[k]) || "";
    }
    f.elements.spots.value = ev && ev.spots != null ? ev.spots : "";
    f.elements.accepting.checked = ev ? ev.accepting : true;
    f.elements.food_vendors.checked = ev ? ev.food_vendors : true;
    if (!ev && !f.elements.county.value) f.elements.county.value = (config.healthDepartments || [])[0] ? config.healthDepartments[0].county : "";
    f.elements.status.value = (ev && ev.status) || "approved";
    f.elements.coordinator_email.value = (ev && ev.coordinator_email) || "";
    f.elements.featured_until.value = ev && isPromoted(ev) ? C_.toDateInput(new Date(ev.featured_until)) : "";

    $("event-editor-title").textContent = ev ? "Edit " + ev.title : "Create an event";
    $("event-editor-intro").textContent = ev
      ? (ev.status === "pending" ? "This event is waiting for review. You can still make changes." : "Changes show on the Events page as soon as you save.")
      : (C_.isAdmin ? "As an admin, your event can go live right away." : "Fill this in and we'll review it. Once approved, it appears on the Events page and vendors can apply.");
    C_.show("event-admin-fields", C_.isAdmin);
    C_.show("event-delete", !!ev);
    C_.show("event-error", false);
    updateCover();

    C_.hideEditors();
    C_.show("dashboard", false);
    C_.show("event-editor");
    $("event-editor").scrollIntoView({ block: "start" });
  }

  async function saveEvent(e) {
    e.preventDefault();
    const C_ = C();
    const f = $("event-form");
    const err = $("event-error");
    C_.show("event-error", false);
    const v = (k) => f.elements[k].value.trim();
    const row = {
      title: v("title"), start_date: v("start_date") || null, end_date: v("end_date") || null, hours: v("hours") || null,
      location_name: v("location_name") || null, address: v("address") || null, town: v("town") || null,
      county: v("county") || null, description: v("description") || null, looking_for: v("looking_for") || null,
      vendor_fee: v("vendor_fee") || null, deadline: v("deadline") || null,
      spots: v("spots") === "" ? null : Math.max(0, parseInt(v("spots"), 10) || 0),
      facebook: C_.cleanUrl(v("facebook")) || null,
      accepting: f.elements.accepting.checked, food_vendors: f.elements.food_vendors.checked,
    };
    const missing = [["title", "event name"], ["start_date", "start date"], ["town", "town"], ["county", "county"], ["description", "about the event"]]
      .filter(([k]) => !row[k]).map(([, l]) => l);
    if (missing.length) {
      err.textContent = "Please fill in: " + missing.join(", ") + ".";
      return C_.show("event-error");
    }
    if (row.end_date && row.end_date < row.start_date) {
      err.textContent = "The end date is before the start date.";
      return C_.show("event-error");
    }
    if (C_.isAdmin) {
      row.status = f.elements.status.value;
      row.coordinator_email = v("coordinator_email").toLowerCase() || null;
      row.featured_until = v("featured_until") ? new Date(v("featured_until") + "T23:59:59").toISOString() : null;
    }

    const btn = $("event-save");
    btn.disabled = true;
    btn.textContent = "Saving…";
    try {
      row.cover_url = cover.file ? await C_.uploadImage(cover.file, 1600, 1000, "event") : (cover.url || null);
      const q = editingEvent
        ? C_.db.from("markets").update(row).eq("id", editingEvent.id).select()
        : C_.db.from("markets").insert(row).select();
      const { data, error } = await q;
      if (error) throw error;
      if (!data || !data.length) throw new Error("You don't have permission to edit this event.");
      const saved = data[0];
      C_.showDashboard();
      C_.notify(!editingEvent && saved.status === "pending"
        ? "Thanks! Your event was submitted. We'll review it soon. Once it's approved, it shows on the Events page and vendors can apply."
        : "Saved." + (saved.status === "approved" ? " Your event is live on the Events page." : ""));
    } catch (ex) {
      const raw = (ex && ex.message) || "";
      if (/PAYMENT_REQUIRED|COORDINATOR_PROFILE_REQUIRED/.test(raw)) {
        await loadAll();
        if (/COORDINATOR_PROFILE_REQUIRED/.test(raw)) return openCoordEditor(() => openEventEditor(null));
        err.textContent = "Your free events are used up. Start the monthly plan from your account page to create more events.";
      } else err.textContent = C_.friendlyError(ex);
      C_.show("event-error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Save";
    }
  }

  async function deleteEvent() {
    if (!editingEvent || !confirm(`Delete "${editingEvent.title}"? Its vendor applications are deleted too. This can't be undone.`)) return;
    const { error } = await C().db.from("markets").delete().eq("id", editingEvent.id);
    if (error) return C().notify("Couldn't delete: " + C().friendlyError(error), "error");
    C().showDashboard();
    C().notify(`${editingEvent.title} was deleted.`);
  }

  const isPromoted = (ev) => !!(ev && ev.featured_until && new Date(ev.featured_until) > new Date());

  function renderPromoBox(open) {
    const C_ = C();
    const pr = pricing();
    const box = $("promo-box");
    box.replaceChildren();
    if (isPromoted(managing)) {
      box.append(C_.el("p", {}, "✅ Promoted until " + C_.fmtDate(managing.featured_until) + ". Your event shows first on the Events page and in “Featured events” on the directory home page."));
      return;
    }
    if (!open || managing.status !== "approved") {
      box.append(C_.el("p", { className: "muted" }, managing.status === "approved"
        ? "Promotion is for upcoming events that are open to vendors or shoppers."
        : "Once your event is approved, you can promote it here."));
      if (managing.status !== "approved") return;
    }
    box.append(C_.el("p", {}, `Get more vendors and shoppers: for ${pr.eventPromo || "$5"}, your event shows first on the Events page with a ⭐ badge and in “Featured events” at the top of the directory for ${pr.eventPromoLength || "1 month"}.`));
    const row = C_.el("div", { className: "form-actions" });
    if (pr.eventPromoPaymentUrl) row.append(C_.el("a", { className: "btn btn-sm btn-primary", href: pr.eventPromoPaymentUrl, target: "_blank", rel: "noopener" }, "Pay " + (pr.eventPromo || "")));
    if (isTestLink(pr.eventPromoPaymentUrl)) box.append(C_.el("span", { className: "test-note" }, "Test mode: no real charge. Use card 4242 4242 4242 4242."));
    row.append(button(pr.eventPromoPaymentUrl ? "I've paid" : "Request promotion", pr.eventPromoPaymentUrl ? "btn-outline" : "btn-primary", async () => {
      const name = (myCoord && myCoord.name) || managing.title;
      const { error } = await C_.db.from("inquiries").insert({
        name, business: name, contact: me(), interest: "coordinator",
        message: (pr.eventPromoPaymentUrl ? "I paid to promote: " : "I'd like to promote: ") + managing.title + " (" + dateRange(managing.start_date, managing.end_date) + ")",
      });
      if (error) return C_.notify("Couldn't send: " + C_.friendlyError(error), "error");
      C_.notify(pr.eventPromoPaymentUrl ? "Thanks! We'll turn on your promotion shortly." : "Thanks! We'll be in touch about payment, then turn on your promotion.");
    }));
    box.append(row);
  }

  // ---------- Manage an event ----------
  async function openManage(ev) {
    const C_ = C();
    managing = ev;
    appFilter = "pending";
    C_.hideEditors();
    C_.show("dashboard", false);
    C_.show("event-manage");
    $("manage-title").textContent = ev.title;
    $("manage-meta").textContent = [dateRange(ev.start_date, ev.end_date), ev.hours, [ev.location_name, ev.town].filter(Boolean).join(", ")].filter(Boolean).join(" · ");

    const today = new Date(); today.setHours(0, 0, 0, 0);
    const ended = parseDay(ev.end_date || ev.start_date) < today;
    const pastDeadline = ev.deadline && parseDay(ev.deadline) < today;
    const open = ev.status === "approved" && ev.accepting && !pastDeadline && !ended;
    let note = "";
    if (ev.status === "pending") note = "Waiting for review. Once approved, it shows on the Events page and vendors can apply.";
    else if (ev.status === "hidden") note = "This event is hidden from the Events page.";
    else if (ended) note = "This event has ended.";
    else if (!open) note = "Vendor applications are closed (turned off, or the apply-by date has passed). You can change that in Edit event.";
    $("manage-status-note").textContent = note;
    C_.show("manage-status-note", !!note);
    C_.show("find-closed", !open);
    renderPromoBox(open || (ev.status === "approved" && !ended));
    $("manage-copy-link").disabled = !open;
    $("event-manage").scrollIntoView({ block: "start" });

    const [apps, inv] = await Promise.all([
      C_.db.rpc("event_applications", { p_event: ev.id }),
      C_.db.from("invitations").select("business_id").eq("event_id", ev.id),
    ]);
    if (apps.error) C_.notify("Couldn't load applications: " + C_.friendlyError(apps.error), "error");
    manageApps = apps.data || [];
    manageInvites = new Set((inv.data || []).map((r) => r.business_id));
    renderManageApps();

    if (!directory) {
      const { data } = await C_.db.from("directory").select("id,name,category,town,description,facebook,logo_url").order("name");
      directory = data || [];
      const cats = [...new Set(directory.map((b) => b.category).filter(Boolean))].sort();
      $("vendor-category").replaceChildren(C_.el("option", { value: "" }, "All categories"), ...cats.map((c) => C_.el("option", { value: c }, c)));
    }
    renderVendors();
  }

  function renderManageApps() {
    const C_ = C();
    for (const s of Object.keys(COORD_APP_STATUS)) {
      const n = manageApps.filter((a) => a.status === s).length;
      $("app-count-" + s).textContent = n ? `(${n})` : "";
    }
    for (const t of document.querySelectorAll("[data-app-filter]")) t.setAttribute("aria-pressed", String(t.dataset.appFilter === appFilter));

    const accepted = manageApps.filter((a) => a.status === "accepted" && a.applicant_email);
    const mail = $("manage-email-accepted");
    if (accepted.length) {
      mail.href = "mailto:?bcc=" + encodeURIComponent(accepted.map((a) => a.applicant_email).join(",")) +
        "&subject=" + encodeURIComponent(managing.title + ": vendor information");
      mail.textContent = `Email accepted vendors (${accepted.length})`;
    }
    C_.show("manage-email-accepted", accepted.length > 0);

    const list = manageApps.filter((a) => a.status === appFilter);
    $("manage-apps").replaceChildren(...list.map((a) => {
      const row = C_.el("div", { className: "biz-row" });
      const text = C_.el("div", { className: "biz-text" });
      text.append(C_.el("strong", {}, a.business_name));
      text.append(C_.el("span", { className: "muted" }, [a.category, a.town].filter(Boolean).join(" · ")));
      row.append(logoAvatar(a.business_name, a.logo_url), text, C_.el("span", { className: "pill pill-" + a.status }, COORD_APP_STATUS[a.status]));

      const d = C_.el("div", { className: "app-details" });
      if (a.products) d.append(C_.el("span", { className: "multiline" }, "Selling: " + a.products));
      if (a.sells_food) d.append(C_.el("span", {}, "🍽️ Food vendor · " + (PERMIT[a.permit_status] || PERMIT.unsure)));
      if (a.needs_power) d.append(C_.el("span", {}, "🔌 Needs electricity"));
      if (a.message) d.append(C_.el("span", { className: "multiline" }, "“" + a.message + "”"));
      if (a.permit_doc) {
        const pv = C_.el("span", {});
        pv.append("📄 Food permit uploaded · ");
        const link = C_.el("a", { href: "#" }, "View permit");
        link.addEventListener("click", (ev) => { ev.preventDefault(); viewPermit(a.permit_doc); });
        pv.append(link);
        d.append(pv);
      }
      const contact = C_.el("span", {});
      if (a.applicant_email) contact.append(C_.el("a", { href: "mailto:" + a.applicant_email }, a.applicant_email));
      if (a.phone) contact.append(" · ", C_.el("a", { href: "tel:" + a.phone.replace(/[^\d+]/g, "") }, a.phone));
      if (a.facebook) contact.append(" · ", C_.el("a", { href: a.facebook, target: "_blank", rel: "noopener" }, "Facebook"));
      d.append(contact);
      row.append(d);
      if (window.AccountMessages) {
        const back = () => openManage(managing);
        row.append(button("Message", "btn-outline", () => window.AccountMessages.startWithBusiness(a.business_id, a.business_name, back)));
      }

      if (a.status !== "withdrawn") {
        const noteRow = C_.el("div", { className: "app-note" });
        const note = C_.el("input", { placeholder: "Note to the vendor (e.g. booth number, arrival time)", maxLength: 1000, value: a.coordinator_note || "" });
        noteRow.append(note);
        const decide = (status) => async () => {
          const { error } = await C_.db.from("applications").update({ status, coordinator_note: note.value.trim() || null }).eq("id", a.id);
          if (error) return C_.notify("Couldn't update: " + C_.friendlyError(error), "error");
          a.status = status;
          a.coordinator_note = note.value.trim() || null;
          C_.notify(`${a.business_name}: ${COORD_APP_STATUS[status].toLowerCase()}. They'll see this in their account.`);
          renderManageApps();
        };
        if (a.status !== "accepted") noteRow.append(button("Accept", "btn-primary", decide("accepted")));
        if (a.status !== "waitlist") noteRow.append(button("Waitlist", "btn-outline", decide("waitlist")));
        if (a.status !== "declined") noteRow.append(button("Decline", "btn-outline", decide("declined")));
        if (a.status !== "pending") noteRow.append(button("Save note", "btn-outline", decide(a.status)));
        row.append(noteRow);
      }
      return row;
    }));
    C_.show("manage-apps-empty", !list.length);
    renderPermitPanel();
  }

  function permitMessage() {
    const ev = managing;
    const d = healthDept(ev.county);
    const lines = [`🍽️ Food permit info for ${ev.title} (${dateRange(ev.start_date, ev.end_date)})`, ""];
    if (d) {
      lines.push(`Food and drink vendors need a temporary food permit from the ${d.name}.`);
      if (d.note) lines.push(d.note);
      lines.push("", "Permit info: " + d.url);
      if (d.formsUrl) lines.push("Application forms: " + d.formsUrl);
      if (d.phone) lines.push("Phone: " + d.phone);
    } else {
      lines.push(`Food and drink vendors need a temporary food permit from ${ev.county ? ev.county + " County's" : "the county's"} health department.`);
      lines.push("Find it here: " + siteBase() + "permits.html");
    }
    lines.push("", "Once you have it, upload a photo of it in your account under “Your vendor applications.” Thank you!");
    return lines.join("\n");
  }

  function renderPermitPanel() {
    const C_ = C();
    const food = manageApps.filter((a) => a.sells_food && a.status === "accepted");
    const have = food.filter((a) => a.permit_doc).length;
    $("permit-summary").textContent = food.length
      ? `${have} of ${C_.plural(food.length, "accepted food vendor", "accepted food vendors")} uploaded a permit.`
      : "No accepted food vendors yet.";
    const d = healthDept(managing.county);
    const box = $("permit-dept");
    box.replaceChildren();
    box.append("This event is in " + (managing.county ? managing.county + " County" : "an unlisted county") + ". ");
    if (d) {
      box.append(C_.el("a", { href: d.url, target: "_blank", rel: "noopener" }, d.name));
      if (d.note) box.append(". " + d.note);
    } else box.append(C_.el("a", { href: "permits.html", target: "_blank" }, "Find the health department"));
    C_.show("manage-permits", !!managing.food_vendors);
  }

  function inviteMessage(b) {
    const ev = managing;
    return `Hi ${b.name}! I'm organizing ${ev.title} on ${dateRange(ev.start_date, ev.end_date)}` +
      (ev.town ? ` in ${ev.town}` : "") + `, and we'd love to have you as a vendor!` +
      (ev.vendor_fee ? ` Vendor fee: ${ev.vendor_fee}.` : "") +
      ` You can see the details and apply here: ${applyLink(ev.id)}`;
  }

  function renderVendors() {
    const C_ = C();
    if (!directory || !managing) return;
    const words = $("vendor-search").value.toLowerCase().split(/\s+/).filter(Boolean);
    const cat = $("vendor-category").value;
    const applied = new Set(manageApps.map((a) => a.business_id));
    const open = !$("manage-copy-link").disabled;
    const list = directory.filter((b) => {
      if (cat && b.category !== cat) return false;
      const hay = [b.name, b.category, b.town, b.description].join(" ").toLowerCase();
      return words.every((w) => hay.includes(w));
    }).slice(0, 60);

    $("vendor-list").replaceChildren(...list.map((b) => {
      const row = C_.el("div", { className: "biz-row" });
      const text = C_.el("div", { className: "biz-text" });
      text.append(C_.el("strong", {}, b.name), C_.el("span", { className: "muted" }, [b.category, b.town].filter(Boolean).join(" · ")));
      row.append(logoAvatar(b.name, b.logo_url), text);
      if (applied.has(b.id)) {
        row.append(C_.el("span", { className: "pill pill-accepted" }, "Applied"));
      } else if (manageInvites.has(b.id)) {
        row.append(C_.el("span", { className: "pill pill-waitlist" }, "Invited ✓"));
      } else if (open) {
        row.append(button("Invite", "btn-primary", async () => {
          const { error } = await C_.db.from("invitations").insert({ event_id: managing.id, business_id: b.id });
          if (error && !/duplicate|unique/i.test(error.message)) return C_.notify("Couldn't invite: " + C_.friendlyError(error), "error");
          manageInvites.add(b.id);
          C_.notify(`${b.name} was invited. They'll see it when they sign in. Tip: copy the message and send it on Facebook too.`);
          renderVendors();
        }));
      }
      if (window.AccountMessages) {
        row.append(button("Message", "btn-outline", () => window.AccountMessages.startWithBusiness(b.id, b.name, () => openManage(managing))));
      }
      if (open) row.append(button("Copy message", "btn-outline", () => copyText(inviteMessage(b), "Invite message copied. Paste it into a Facebook message.")));
      if (b.facebook) row.append(C_.el("a", { className: "btn btn-sm btn-fb", href: b.facebook, target: "_blank", rel: "noopener" }, "Facebook"));
      return row;
    }));
  }

  // ---------- Apply ----------
  async function openApply(eventId, businessId) {
    const C_ = C();
    C_.hideEditors();
    C_.show("dashboard", false);
    C_.show("apply-panel");
    C_.show("apply-closed", false);
    C_.show("apply-no-business", false);
    C_.show("apply-form", false);
    C_.show("apply-error", false);
    $("apply-title").textContent = "Apply as a vendor";
    $("apply-meta").textContent = "Loading…";
    $("apply-panel").scrollIntoView({ block: "start" });

    const [evRes, existing] = await Promise.all([
      C_.db.from("upcoming_events").select("*").eq("id", eventId).maybeSingle(),
      C_.db.from("applications").select("*").eq("event_id", eventId),
    ]);
    applyEvent = evRes.data;
    applyExisting = {};
    for (const a of existing.data || []) applyExisting[a.business_id] = a;

    if (!applyEvent) {
      $("apply-meta").textContent = "";
      $("apply-closed").textContent = "This event isn't taking applications. It may have ended, or it may not be approved yet.";
      return C_.show("apply-closed");
    }
    $("apply-title").textContent = "Apply to " + applyEvent.title;
    $("apply-meta").textContent = [dateRange(applyEvent.start_date, applyEvent.end_date), applyEvent.hours,
      [applyEvent.location_name, applyEvent.town].filter(Boolean).join(", "),
      applyEvent.vendor_fee ? "Vendor fee: " + applyEvent.vendor_fee : "",
      applyEvent.deadline ? "Apply by " + shortDay(applyEvent.deadline) : ""].filter(Boolean).join(" · ");

    const mine = C_.myListings();
    if (!mine.length) {
      applyAfterListing = eventId;
      return C_.show("apply-no-business");
    }
    if (!applyEvent.open_for_applications && !Object.keys(applyExisting).length) {
      $("apply-closed").textContent = "Vendor applications for this event are closed.";
      return C_.show("apply-closed");
    }

    const f = $("apply-form");
    f.reset();
    const sel = f.elements.business_id;
    sel.replaceChildren(...mine.map((b) => C_.el("option", { value: b.id }, b.name + (b.status === "pending" ? " (listing waiting for review)" : ""))));
    if (businessId && mine.some((b) => b.id === businessId)) sel.value = businessId;
    fillApplyFromExisting();

    const d = healthDept(applyEvent.county);
    const info = $("apply-permit-info");
    info.replaceChildren();
    info.append(`This event is in ${applyEvent.county ? applyEvent.county + " County" : "a county"}. Food vendors usually need a temporary food permit from `);
    if (d) {
      info.append(C_.el("a", { href: d.url, target: "_blank", rel: "noopener" }, d.name), ". ");
      if (d.note) info.append(d.note + " ");
    } else info.append("that county's health department. ");
    info.append(C_.el("a", { href: "permits.html", target: "_blank" }, "More about food permits"));
    C_.show("apply-form");
    if (!applyEvent.food_vendors) C_.show("apply-food", false);
  }

  function fillApplyFromExisting() {
    const f = $("apply-form");
    const a = applyExisting[f.elements.business_id.value];
    f.elements.products.value = (a && a.products) || "";
    f.elements.message.value = (a && a.message) || "";
    f.elements.sells_food.checked = !!(a && a.sells_food);
    f.elements.permit_status.value = (a && a.permit_status) || "unsure";
    f.elements.needs_power.checked = !!(a && a.needs_power);
    C().show("apply-food", f.elements.sells_food.checked);
    $("apply-send").textContent = a ? (a.status === "withdrawn" ? "Re-apply" : "Update application") : "Send application";
  }

  async function sendApplication(e) {
    e.preventDefault();
    const C_ = C();
    const f = $("apply-form");
    const err = $("apply-error");
    C_.show("apply-error", false);
    const businessId = f.elements.business_id.value;
    const row = {
      products: f.elements.products.value.trim(),
      message: f.elements.message.value.trim() || null,
      sells_food: f.elements.sells_food.checked,
      permit_status: f.elements.sells_food.checked ? f.elements.permit_status.value : null,
      needs_power: f.elements.needs_power.checked,
    };
    if (!row.products) {
      err.textContent = "Please tell the coordinator what you'll sell.";
      return C_.show("apply-error");
    }
    const btn = $("apply-send");
    btn.disabled = true;
    const label = btn.textContent;
    btn.textContent = "Sending…";
    try {
      const existing = applyExisting[businessId];
      let error;
      if (existing) {
        if (existing.status === "withdrawn") row.status = "pending";
        ({ error } = await C_.db.from("applications").update(row).eq("id", existing.id));
      } else {
        ({ error } = await C_.db.from("applications").insert({ ...row, event_id: applyEvent.id, business_id: businessId }));
      }
      if (error) {
        if (/duplicate|unique/i.test(error.message)) throw new Error("This business has already applied to this event.");
        if (/row-level security/i.test(error.message)) throw new Error("This event isn't taking applications right now.");
        throw error;
      }
      C_.showDashboard();
      C_.notify(existing
        ? "Your application was updated."
        : `Application sent to ${applyEvent.title}! You'll see the coordinator's answer here in your account.`);
    } catch (ex) {
      err.textContent = C_.friendlyError(ex);
      C_.show("apply-error");
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  // ---------- Hooks called by account.js ----------
  window.AccountEvents = {
    hide() {
      for (const id of ["event-editor", "event-manage", "apply-panel", "coord-editor"]) $(id).hidden = true;
    },

    onSignedOut() {
      const i = readIntent(false);
      const box = $("signin-intent");
      box.textContent = i ? (i.type === "apply"
        ? "Sign in to apply as a vendor. New here? Use the same steps, and you'll create your free business listing first."
        : i.type === "message-host" ? "Sign in to message this coordinator. No password needed."
        : i.type === "plan-party" ? "Sign in to send your party request. No password needed, and your party details are saved."
        : "Sign in to list your event. No password needed.") : "";
      box.hidden = !i;
    },

    async handleIntent() {
      const i = readIntent(true);
      if (!i) return false;
      if (i.type === "apply" && i.id) { await openApply(i.id); return true; }
      if (i.type === "new-event") { await loadAll(); await startNewEvent(); return true; }
      // Signed in to send a party request: back to the filled-in party form
      if (i.type === "plan-party") { location.href = "party.html"; return true; }
      if (i.type === "message-host" && i.id && window.AccountMessages) {
        const { data: host } = await C().db.from("public_coordinators").select("name").eq("id", i.id).maybeSingle();
        const r = await window.AccountMessages.startWithCoordinator(i.id, (host && host.name) || "Coordinator");
        return !!r;
      }
      return false;
    },

    async hasEvents() {
      const [m, c, p] = await Promise.all([
        C().db.from("markets").select("id").limit(1),
        C().db.from("coordinators").select("id").limit(1),
        C().db.rpc("my_party_requests"),
      ]);
      // Event coordinators and party hosts don't need a business listing
      return !!((m.data && m.data.length) || (c.data && c.data.length) || (p.data && p.data.length));
    },

    async resumeApply() {
      if (!applyAfterListing) return false;
      const id = applyAfterListing;
      applyAfterListing = null;
      await openApply(id);
      return true;
    },

    onDashboard() {
      refreshDashboard().catch((e) => console.error(e));
    },
  };

  // ---------- Wiring ----------
  saveIntentFromUrl();
  document.addEventListener("DOMContentLoaded", () => {
    $("new-event").addEventListener("click", () => startNewEvent());
    $("coord-edit").addEventListener("click", () => openCoordEditor(null));
    $("coord-form").addEventListener("submit", saveCoord);
    $("coord-cancel").addEventListener("click", () => C().showDashboard());
    $("coord-form").elements.name.addEventListener("input", updateCoordPhotos);
    for (const k of ["logo", "cover"]) {
      $("coord-" + k + "-file").addEventListener("change", (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = "";
        if (!file) return;
        coordPhotos[k] = { file, url: URL.createObjectURL(file) };
        updateCoordPhotos();
      });
    }
    $("charge-toggle").addEventListener("change", async (e) => {
      const { error } = await C().db.from("app_settings").update({ value: e.target.checked }).eq("key", "charge_coordinators");
      if (error) { e.target.checked = !e.target.checked; return C().notify("Couldn't change: " + C().friendlyError(error), "error"); }
      charging = e.target.checked;
      C().notify(charging ? "Coordinators now need a plan to create events." : "Creating events is now free for coordinators.");
    });
    $("manage-group").addEventListener("click", () => window.AccountMessages.openEventGroup(managing.id, managing.title, () => openManage(managing)));
    $("send-permit-info").addEventListener("click", async () => {
      const text = permitMessage();
      if (!confirm("Send this to the vendor group chat?\n\n" + text)) return;
      try {
        await window.AccountMessages.postToEventGroup(managing.id, text);
        C().notify("Food permit info was sent to the vendor group. Vendors accepted later can scroll up to see it.");
      } catch (ex) {
        C().notify("Couldn't send: " + C().friendlyError(ex), "error");
      }
    });
    $("event-form").addEventListener("submit", saveEvent);
    $("event-cancel").addEventListener("click", () => C().showDashboard());
    $("event-delete").addEventListener("click", deleteEvent);
    $("event-cover-file").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!file) return;
      cover = { file, url: URL.createObjectURL(file) };
      updateCover();
    });
    $("event-cover-remove").addEventListener("click", () => { cover = { url: "" }; updateCover(); });
    for (const t of document.querySelectorAll("[data-event-filter]")) {
      t.addEventListener("click", () => { adminFilter = t.dataset.eventFilter; renderDashboard(); });
    }

    $("manage-back").addEventListener("click", () => C().showDashboard());
    $("event-feature-month").addEventListener("click", () => {
      const input = $("event-form").elements.featured_until;
      const today = new Date();
      const cur = input.value ? new Date(input.value + "T12:00:00") : null;
      const next = new Date(cur && cur > today ? cur : today);
      next.setMonth(next.getMonth() + 1);
      input.value = C().toDateInput(next);
    });
    $("event-feature-clear").addEventListener("click", () => { $("event-form").elements.featured_until.value = ""; });
    $("manage-edit").addEventListener("click", () => openEventEditor(managing));
    $("manage-copy-link").addEventListener("click", () => copyText(applyLink(managing.id), "Application link copied. Share it with vendors or in Facebook groups."));
    for (const t of document.querySelectorAll("[data-app-filter]")) {
      t.addEventListener("click", () => { appFilter = t.dataset.appFilter; renderManageApps(); });
    }
    $("vendor-search").addEventListener("input", renderVendors);
    $("vendor-category").addEventListener("change", renderVendors);

    $("apply-back").addEventListener("click", () => C().showDashboard());
    $("apply-form").addEventListener("submit", sendApplication);
    $("apply-form").elements.business_id.addEventListener("change", fillApplyFromExisting);
    $("apply-sells-food").addEventListener("change", (e) => C().show("apply-food", e.target.checked));
    $("apply-create-listing").addEventListener("click", () => C().openListingEditor(null));
  });
})();
