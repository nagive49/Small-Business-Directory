(function () {
  "use strict";

  const config = window.DIRECTORY_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const BUCKET = "business-photos";
  const FIELDS = ["name", "category", "description", "town", "facebook", "hours", "prices",
    "phone", "address", "email", "instagram", "website"];
  const STATUS_LABEL = { pending: "Waiting for review", approved: "Live", hidden: "Hidden" };

  let db = null;
  let user = null;
  let isAdmin = false;
  let all = [];            // every listing this user can see
  let adminFilter = "pending";
  let editing = null;      // listing being edited (null = new)
  let photos = {};         // { logo: {file, url} | {url}, cover: ... }
  let statsById = {};      // last-30-day numbers per listing
  let sponsors = [];       // admin only
  let sponsorStats = {};
  let editingSponsor = null;
  let sponsorLogo = { url: "" };
  let inquiries = [];
  const INTEREST = { featured: "Featured listing", sponsor: "Sponsorship", unsure: "Not sure yet", coordinator: "Coordinator (plan or promotion)" };

  // ---------- Small helpers ----------
  function show(id, on = true) { $(id).hidden = !on; }
  const Events = () => window.AccountEvents;
  const Messages = () => window.AccountMessages;
  function hideEditors() {
    show("editor", false);
    show("sponsor-editor", false);
    if (Events()) Events().hide();
    if (Messages()) Messages().hide();
  }

  function notify(msg, kind = "ok") {
    const s = $("status");
    s.textContent = msg;
    s.className = "notice notice-" + kind;
    s.hidden = !msg;
    if (msg) s.scrollIntoView({ block: "nearest" });
  }

  function el(tag, props = {}, text) {
    const n = document.createElement(tag);
    Object.assign(n, props);
    if (text != null) n.textContent = text;
    return n;
  }

  function initials(name) {
    const words = (name || "").replace(/^the\s+/i, "").split(/\s+/).filter((w) => /[a-z0-9]/i.test(w));
    return words.slice(0, 2).map((w) => w.match(/[a-z0-9]/i)[0].toUpperCase()).join("") || "?";
  }

  function friendlyError(err) {
    const m = (err && (err.message || err.error_description)) || String(err);
    if (/rate limit|too many/i.test(m)) return "Too many tries. Please wait a few minutes and try again.";
    if (/expired|invalid.*(token|otp)/i.test(m)) return "That code didn't work or has expired. Request a new one.";
    if (/network|fetch/i.test(m)) return "Couldn't reach the server. Check your connection and try again.";
    return m.replace(/^[A-Z_]{4,}:\s*/, "");
  }

  function cleanUrl(v) {
    v = (v || "").trim();
    if (v && !/^https?:\/\//i.test(v)) v = "https://" + v;
    return v;
  }

  // ---------- Start ----------
  async function init() {
    if (config.siteName) document.title = "Business Account · " + config.siteName;

    try {
      db = await window.getSupabase();
    } catch (err) {
      notify("Couldn't load business accounts right now. Please try again later.", "error");
      return;
    }
    if (!db) {
      if (config.submitFormUrl) $("fallback-form").href = config.submitFormUrl;
      show("not-configured");
      return;
    }

    bindEvents();
    // A sign-in link that didn't work comes back with an error in the address
    const params = new URLSearchParams(location.hash.slice(1) + "&" + location.search.slice(1));
    const linkError = params.get("error_description") || params.get("error");
    const { data } = await db.auth.getSession();
    user = data.session ? data.session.user : null;
    // Clean sign-in tokens out of the address bar
    if (location.hash.includes("access_token") || location.search.includes("code=")) {
      history.replaceState(null, "", location.pathname);
    }

    if (linkError && !user) {
      history.replaceState(null, "", location.pathname);
      const expired = /expired|invalid|otp/i.test(linkError + " " + (params.get("error_code") || ""));
      notify(expired
        ? "That sign-in link has expired or was already used. Enter your email below to get a new one, and tap the link in the newest email (or type its code)."
        : "That sign-in link didn't work (" + linkError + "). Enter your email below to get a new one.", "error");
    }

    // Re-draw when someone signs in (e.g. by code) or out
    db.auth.onAuthStateChange((_event, session) => {
      const next = session ? session.user : null;
      if ((next && next.id) !== (user && user.id)) {
        user = next;
        // Supabase recommends not awaiting other calls inside this callback
        setTimeout(render, 0);
      }
    });
    render();
  }

  async function render() {
    show("signin", false); show("check-email", false); show("dashboard", false); hideEditors();
    if (!user) {
      show("whoami", false);
      show("signin");
      if (Events()) Events().onSignedOut();
      return;
    }
    $("whoami-email").textContent = user.email;
    show("whoami");

    const { data: adminFlag } = await db.rpc("is_admin");
    isAdmin = adminFlag === true;
    // Stop counting the admin's own browsing in the visitor stats (this browser)
    if (isAdmin) {
      try { localStorage.setItem("directory_dont_count", "1"); } catch { /* storage blocked */ }
    }
    await loadListings();

    // Arrived from "Apply as a vendor" or "List your event"?
    if (Events() && (await Events().handleIntent())) return;

    const mine = myListings();
    // New people start by creating their listing, unless they're here to run events
    if (!mine.length && !isAdmin && !(Events() && (await Events().hasEvents()))) {
      openEditor(null);
    } else {
      showDashboard();
    }
  }

  // ---------- Sign in ----------
  async function sendLink(e) {
    e.preventDefault();
    const email = $("signin-email").value.trim().toLowerCase();
    if (!email) return;
    const btn = e.submitter || e.target.querySelector("button");
    btn.disabled = true;
    notify("");
    const { error } = await db.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: location.origin + location.pathname },
    });
    btn.disabled = false;
    if (error) return notify(friendlyError(error), "error");
    $("sent-to").textContent = email;
    show("signin", false);
    show("check-email");
  }

  async function verifyCode(e) {
    e.preventDefault();
    const token = $("code").value.trim();
    const email = $("sent-to").textContent;
    if (!token) return;
    const { error } = await db.auth.verifyOtp({ email, token, type: "email" });
    if (error) return notify(friendlyError(error), "error");
    notify("");
  }

  async function signOut() {
    await db.auth.signOut();
    user = null;
    isAdmin = false;
    notify("You're signed out.");
    render();
  }

  // ---------- Listings ----------
  async function loadListings() {
    const { data, error } = await db.from("businesses").select("*").order("name");
    if (error) {
      notify("Couldn't load your listings: " + friendlyError(error), "error");
      all = [];
      return;
    }
    all = data;

    // Last 30 days of numbers for each listing this person can see
    const res = await db.rpc("business_stats", { n_days: 30 });
    statsById = {};
    if (!res.error) for (const r of res.data || []) statsById[r.business_id] = r;
  }

  const isFeatured = (b) => !!b.featured_until && new Date(b.featured_until) > new Date();
  const fmtDate = (ts) => new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  function statsLine(b) {
    const r = statsById[b.id];
    if (!r || b.status !== "approved") return null;
    const parts = [plural(Number(r.views), "person saw it", "people saw it"),
      plural(Number(r.facebook), "Facebook tap", "Facebook taps"),
      plural(Number(r.phone), "call", "calls")];
    const other = Number(r.directions) + Number(r.instagram) + Number(r.website) + Number(r.email);
    if (other) parts.push(plural(other, "other tap", "other taps"));
    return el("p", { className: "biz-stats" }, "Last 30 days: " + parts.join(" · "));
  }

  async function loadSiteStats() {
    const days = Number($("stats-days").value);
    const [site, perBiz] = await Promise.all([
      db.rpc("site_stats", { n_days: days }),
      db.rpc("business_stats", { n_days: days }),
    ]);
    if (site.error || perBiz.error) {
      $("stats-rows").replaceChildren(el("tr", {}, ""));
      return notify("Couldn't load stats: " + friendlyError(site.error || perBiz.error), "error");
    }
    const n = (v) => Number(v || 0).toLocaleString();
    $("stat-visitors").textContent = n(site.data.visitors);
    $("stat-visits").textContent = n(site.data.visits);
    $("stat-taps").textContent = n(site.data.taps);

    const rows = (perBiz.data || [])
      .filter((r) => r.status === "approved")
      .sort((a, b) => b.views - a.views || a.name.localeCompare(b.name))
      .map((r) => {
        const tr = el("tr");
        const other = Number(r.instagram) + Number(r.website) + Number(r.email);
        for (const v of [r.name, n(r.views), n(r.facebook), n(r.phone), n(r.directions), n(other)]) tr.append(el("td", {}, v));
        return tr;
      });
    if (!rows.length) {
      const tr = el("tr");
      tr.append(el("td", { colSpan: 6, className: "muted" }, "No live listings yet."));
      rows.push(tr);
    }
    $("stats-rows").replaceChildren(...rows);
  }

  function myListings() {
    const me = (user.email || "").toLowerCase();
    return all.filter((b) => (b.owner_email || "").toLowerCase() === me);
  }

  function listingRow(b, withStats) {
    const row = el("div", { className: "biz-row" });
    const avatar = el("div", { className: "biz-avatar" });
    if (b.logo_url) avatar.append(el("img", { src: b.logo_url, alt: "" }));
    else avatar.textContent = initials(b.name);

    const text = el("div", { className: "biz-text" });
    text.append(el("strong", {}, b.name));
    const meta = el("span", { className: "muted" }, [b.category, b.town].filter(Boolean).join(" · "));
    text.append(meta);
    if (isAdmin && b.owner_email) text.append(el("span", { className: "muted small" }, "Owner: " + b.owner_email));

    const pill = el("span", { className: "pill pill-" + b.status }, STATUS_LABEL[b.status] || b.status);
    const edit = el("button", { type: "button", className: "btn btn-outline" }, "Edit");
    edit.addEventListener("click", () => openEditor(b));

    row.append(avatar, text, pill);
    if (isFeatured(b)) row.append(el("span", { className: "pill pill-featured" }, "⭐ Featured until " + fmtDate(b.featured_until)));
    row.append(edit);
    if (isAdmin && b.status === "pending") {
      const approve = el("button", { type: "button", className: "btn btn-primary" }, "Approve");
      approve.addEventListener("click", () => setStatus(b, "approved"));
      row.append(approve);
    }
    const line = withStats && statsLine(b);
    if (line) row.append(line);
    return row;
  }

  function showDashboard() {
    hideEditors();
    show("dashboard");
    if (Events()) Events().onDashboard();
    if (Messages()) Messages().onDashboard();
    if (window.AccountParty) window.AccountParty.onDashboard();
    const mine = myListings();
    $("mine-list").replaceChildren(...mine.map((b) => listingRow(b, true)));
    show("mine-empty", !mine.length && !isAdmin);
    show("mine-section", mine.length > 0 || !isAdmin);
    $("new-business").textContent = mine.length ? "+ Add another business" : "+ Add a business";
    $("mine-section").querySelector("h2").textContent = mine.length > 1 ? "Your businesses" : "Your business";

    show("admin-section", isAdmin);
    show("stats-section", isAdmin);
    show("sponsor-section", isAdmin);
    show("inquiry-section", isAdmin);
    if (isAdmin) {
      loadSiteStats();
      loadSponsors();
      loadInquiries();
      const pending = all.filter((b) => b.status === "pending").length;
      $("pending-count").textContent = pending ? `(${pending})` : "";
      for (const tab of document.querySelectorAll("[data-filter]")) {
        tab.setAttribute("aria-pressed", String(tab.dataset.filter === adminFilter));
      }
      const list = all.filter((b) => b.status === adminFilter);
      $("admin-list").replaceChildren(...list.map((b) => listingRow(b, false)));
      show("admin-empty", !list.length);
      // Admins add listings for businesses from here
      $("admin-section").append($("new-business"));
    }
  }

  async function setStatus(b, status) {
    const { error } = await db.from("businesses").update({ status }).eq("id", b.id);
    if (error) return notify("Couldn't update: " + friendlyError(error), "error");
    notify(status === "approved" ? `${b.name} is now live on the directory.` : `${b.name} updated.`);
    await loadListings();
    showDashboard();
  }

  // ---------- Editor ----------
  function fillCategories(current) {
    const sel = $("editor-form").elements.category;
    const cats = [...(config.categories || [])];
    if (current && !cats.includes(current)) cats.push(current);
    sel.replaceChildren(el("option", { value: "" }, "Choose one…"), ...cats.map((c) => el("option", { value: c }, c)));
  }

  function openEditor(b) {
    editing = b;
    photos = { logo: { url: b ? b.logo_url || "" : "" }, cover: { url: b ? b.cover_url || "" : "" } };
    const f = $("editor-form");
    f.reset();
    fillCategories(b && b.category);
    for (const k of FIELDS) f.elements[k].value = (b && b[k]) || "";
    f.elements.party_vendor.checked = !!(b && b.party_vendor);
    f.elements.status.value = (b && b.status) || "approved";
    f.elements.owner_email.value = (b && b.owner_email) || "";
    f.elements.featured_until.value = b && isFeatured(b) ? toDateInput(new Date(b.featured_until)) : "";

    const isNew = !b;
    $("editor-title").textContent = isNew ? "Add your business" : "Edit " + b.name;
    $("editor-intro").textContent = isNew
      ? (isAdmin
        ? "As an admin, you can publish this right away and set the owner's email so they can edit it later."
        : "Fill this in and we'll review it. Once it's approved it appears on the directory, and you can come back any time to update it.")
      : b.status === "pending"
        ? "This listing is waiting for review. You can still make changes."
        : "Changes show on the directory as soon as you save.";
    show("admin-fields", isAdmin);
    show("delete", isAdmin && !isNew);
    show("cancel", !isNew || myListings().length > 0 || isAdmin);
    show("editor-error", false);
    updatePreviews();

    show("dashboard", false);
    show("sponsor-editor", false);
    show("editor");
    $("editor").scrollIntoView({ block: "start" });
  }

  function updatePreviews() {
    const name = $("editor-form").elements.name.value;
    for (const kind of ["logo", "cover"]) {
      const img = $(kind + "-img");
      const url = photos[kind].url;
      img.hidden = !url;
      if (url) img.src = url; else img.removeAttribute("src");
      show("remove-" + kind, !!url);
    }
    $("logo-initials").textContent = photos.logo.url ? "" : initials(name);
  }

  function pickPhoto(kind, input) {
    const file = input.files && input.files[0];
    input.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/") && !/\.(heic|heif)$/i.test(file.name)) {
      return notify("Please choose a photo (JPG or PNG).", "error");
    }
    if (photos[kind].file) URL.revokeObjectURL(photos[kind].url);
    photos[kind] = { file, url: URL.createObjectURL(file) };
    updatePreviews();
  }

  // Shrink photos before upload so the directory stays fast on phones
  async function resizeImage(file, maxW, maxH) {
    let source;
    try {
      source = await createImageBitmap(file);
    } catch {
      source = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("That photo couldn't be read. Try a JPG or PNG."));
        img.src = URL.createObjectURL(file);
      });
    }
    const w = source.width, h = source.height;
    const scale = Math.min(1, maxW / w, maxH / h);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext("2d");
    const png = file.type === "image/png";
    if (!png) { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const type = png ? "image/png" : "image/jpeg";
    const blob = await new Promise((r) => canvas.toBlob(r, type, 0.85));
    if (!blob) throw new Error("That photo couldn't be processed. Try a different one.");
    return { blob, ext: png ? "png" : "jpg", type };
  }

  async function uploadImage(file, maxW, maxH, label) {
    const { blob, ext, type } = await resizeImage(file, maxW, maxH);
    const path = `${user.id}/${Date.now()}-${label}.${ext}`;
    const { error } = await db.storage.from(BUCKET).upload(path, blob, { contentType: type, upsert: false });
    if (error) throw new Error("Photo upload failed: " + friendlyError(error));
    return db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  }

  async function uploadPhoto(kind) {
    const p = photos[kind];
    if (!p.file) return p.url || null;
    const { blob, ext, type } = kind === "logo"
      ? await resizeImage(p.file, 600, 600)
      : await resizeImage(p.file, 1600, 1000);
    const path = `${user.id}/${Date.now()}-${kind}.${ext}`;
    const { error } = await db.storage.from(BUCKET).upload(path, blob, { contentType: type, upsert: false });
    if (error) throw new Error("Photo upload failed: " + friendlyError(error));
    return db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  }

  async function save(e) {
    e.preventDefault();
    const f = $("editor-form");
    const errBox = $("editor-error");
    show("editor-error", false);

    const row = {};
    for (const k of FIELDS) row[k] = f.elements[k].value.trim();
    row.party_vendor = f.elements.party_vendor.checked;
    for (const k of ["facebook", "instagram", "website"]) row[k] = cleanUrl(row[k]);

    const missing = [["name", "business name"], ["category", "category"], ["description", "description"], ["town", "town"]]
      .filter(([k]) => !row[k]).map(([, label]) => label);
    if (missing.length) {
      errBox.textContent = "Please fill in: " + missing.join(", ") + ".";
      return show("editor-error");
    }
    if (row.facebook && !/facebook\.com|fb\.(com|me)/i.test(row.facebook)) {
      errBox.textContent = "The Facebook link should be a facebook.com address.";
      return show("editor-error");
    }

    const btn = $("save");
    btn.disabled = true;
    btn.textContent = "Saving…";
    try {
      row.logo_url = await uploadPhoto("logo");
      row.cover_url = await uploadPhoto("cover");
      if (isAdmin) {
        row.status = f.elements.status.value;
        row.owner_email = f.elements.owner_email.value.trim().toLowerCase() || null;
        const until = f.elements.featured_until.value;
        // Featured through the end of the chosen day
        row.featured_until = until ? new Date(until + "T23:59:59").toISOString() : null;
      }

      const query = editing
        ? db.from("businesses").update(row).eq("id", editing.id).select()
        : db.from("businesses").insert(row).select();
      const { data, error } = await query;
      if (error) throw error;
      if (!data || !data.length) throw new Error("You don't have permission to edit this listing.");

      const saved = data[0];
      notify(!editing && saved.status === "pending"
        ? "Thanks! Your listing was submitted. We'll review it soon, and you can come back here any time to update it."
        : `Saved. ${saved.status === "approved" ? "Your changes are live on the directory." : ""}`);
      await loadListings();
      // Was this listing created so they could apply to an event? Go back to it.
      if (!editing && Events() && (await Events().resumeApply())) return;
      showDashboard();
    } catch (err) {
      errBox.textContent = friendlyError(err);
      show("editor-error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Save";
    }
  }

  async function remove() {
    if (!editing || !confirm(`Delete "${editing.name}" permanently? This can't be undone.`)) return;
    const { error } = await db.from("businesses").delete().eq("id", editing.id);
    if (error) return notify("Couldn't delete: " + friendlyError(error), "error");
    notify(`${editing.name} was deleted.`);
    await loadListings();
    showDashboard();
  }

  function toDateInput(d) {
    const pad = (x) => String(x).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function featureOneMonth() {
    const input = $("editor-form").elements.featured_until;
    const today = new Date();
    const current = input.value ? new Date(input.value + "T12:00:00") : null;
    const start = current && current > today ? current : today;
    const next = new Date(start);
    next.setMonth(next.getMonth() + 1);
    input.value = toDateInput(next);
  }

  // ---------- Advertising inquiries (admin) ----------
  async function loadInquiries() {
    const { data, error } = await db.from("inquiries").select("*").order("created_at", { ascending: false });
    if (error) return notify("Couldn't load inquiries: " + friendlyError(error), "error");
    inquiries = data || [];
    renderInquiries();
  }

  function contactLink(contact) {
    const c = contact.trim();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c)) return el("a", { href: "mailto:" + c }, c);
    const digits = c.replace(/[^\d+]/g, "");
    if (digits.length >= 7) return el("a", { href: "tel:" + digits }, c);
    return el("span", {}, c);
  }

  function renderInquiries() {
    const fresh = inquiries.filter((q) => !q.handled).length;
    $("inquiry-count").textContent = fresh + " new";
    show("inquiry-count", fresh > 0);
    const list = $("show-handled").checked ? inquiries : inquiries.filter((q) => !q.handled);

    $("inquiry-list").replaceChildren(...list.map((q) => {
      const row = el("div", { className: "biz-row inquiry" + (q.handled ? " is-handled" : "") });
      const text = el("div", { className: "biz-text" });
      text.append(el("strong", {}, q.name + (q.business ? " · " + q.business : "")));
      const meta = el("span", { className: "muted small" });
      meta.append(contactLink(q.contact), " · " + (INTEREST[q.interest] || "") + " · " + fmtDate(q.created_at));
      text.append(meta);
      if (q.message) text.append(el("p", { className: "inquiry-msg multiline" }, q.message));

      const toggle = el("button", { type: "button", className: "btn btn-outline" }, q.handled ? "Mark as new" : "Mark handled");
      toggle.addEventListener("click", () => setHandled(q, !q.handled));
      const del = el("button", { type: "button", className: "btn btn-danger" }, "Delete");
      del.addEventListener("click", () => deleteInquiry(q));
      row.append(text, toggle, del);
      return row;
    }));
    show("inquiry-empty", !list.length);
  }

  async function setHandled(q, handled) {
    const { error } = await db.from("inquiries").update({ handled }).eq("id", q.id);
    if (error) return notify("Couldn't update: " + friendlyError(error), "error");
    q.handled = handled;
    renderInquiries();
  }

  async function deleteInquiry(q) {
    if (!confirm(`Delete the inquiry from ${q.name}?`)) return;
    const { error } = await db.from("inquiries").delete().eq("id", q.id);
    if (error) return notify("Couldn't delete: " + friendlyError(error), "error");
    inquiries = inquiries.filter((x) => x.id !== q.id);
    renderInquiries();
  }

  // ---------- Sponsor banner (admin) ----------
  async function loadSponsors() {
    const [list, st] = await Promise.all([
      db.from("sponsors").select("*").order("show_until", { ascending: false }),
      db.rpc("sponsor_stats", { n_days: 30 }),
    ]);
    if (list.error) return notify("Couldn't load sponsors: " + friendlyError(list.error), "error");
    sponsors = list.data || [];
    sponsorStats = {};
    if (!st.error) for (const r of st.data || []) sponsorStats[r.sponsor_id] = r;
    renderSponsors();
  }

  function renderSponsors() {
    const now = new Date();
    const rows = sponsors.map((sp) => {
      const row = el("div", { className: "biz-row" });
      const logo = el("div", { className: "biz-avatar" });
      if (sp.logo_url) logo.append(el("img", { src: sp.logo_url, alt: "" }));
      else logo.textContent = initials(sp.name);

      const text = el("div", { className: "biz-text" });
      text.append(el("strong", {}, sp.name));
      if (sp.message) text.append(el("span", { className: "muted" }, sp.message));

      const current = sp.show_until && new Date(sp.show_until) > now;
      const pill = el("span", { className: "pill " + (current ? "pill-approved" : "pill-hidden") },
        current ? "Showing until " + fmtDate(sp.show_until) : (sp.show_until ? "Ended " + fmtDate(sp.show_until) : "Not scheduled"));
      const edit = el("button", { type: "button", className: "btn btn-outline" }, "Edit");
      edit.addEventListener("click", () => openSponsorEditor(sp));
      row.append(logo, text, pill, edit);

      const r = sponsorStats[sp.id];
      if (r) row.append(el("p", { className: "biz-stats" },
        `Last 30 days: ${plural(Number(r.views), "person saw it", "people saw it")} · ${plural(Number(r.clicks), "tap", "taps")}`));
      return row;
    });
    $("sponsor-list").replaceChildren(...rows);
    show("sponsor-empty", !rows.length);
  }

  function updateSponsorLogo() {
    const box = $("sponsor-logo-preview");
    box.replaceChildren();
    if (sponsorLogo.url) box.append(el("img", { src: sponsorLogo.url, alt: "" }));
    else box.textContent = initials($("sponsor-form").elements.name.value || "?");
    show("sponsor-logo-remove", !!sponsorLogo.url);
  }

  function openSponsorEditor(sp) {
    editingSponsor = sp;
    sponsorLogo = { url: (sp && sp.logo_url) || "" };
    const f = $("sponsor-form");
    f.reset();
    f.elements.name.value = (sp && sp.name) || "";
    f.elements.message.value = (sp && sp.message) || "";
    f.elements.link.value = (sp && sp.link) || "";
    f.elements.show_until.value = sp && sp.show_until ? toDateInput(new Date(sp.show_until)) : "";
    if (!sp) sponsorMonth();
    $("sponsor-editor-title").textContent = sp ? "Edit " + sp.name : "Add a sponsor";
    show("sponsor-delete", !!sp);
    show("sponsor-error", false);
    updateSponsorLogo();
    notify("");
    show("dashboard", false);
    show("editor", false);
    show("sponsor-editor");
    $("sponsor-editor").scrollIntoView({ block: "start" });
  }

  function sponsorMonth() {
    const input = $("sponsor-form").elements.show_until;
    const today = new Date();
    const current = input.value ? new Date(input.value + "T12:00:00") : null;
    const next = new Date(current && current > today ? current : today);
    next.setMonth(next.getMonth() + 1);
    input.value = toDateInput(next);
  }

  async function saveSponsor(e) {
    e.preventDefault();
    const f = $("sponsor-form");
    const errBox = $("sponsor-error");
    show("sponsor-error", false);
    const row = {
      name: f.elements.name.value.trim(),
      message: f.elements.message.value.trim() || null,
      link: cleanUrl(f.elements.link.value) || null,
      show_until: f.elements.show_until.value ? new Date(f.elements.show_until.value + "T23:59:59").toISOString() : null,
    };
    if (!row.name || !row.show_until) {
      errBox.textContent = "Please fill in the sponsor name and the date to show until.";
      return show("sponsor-error");
    }
    const btn = $("sponsor-save");
    btn.disabled = true;
    btn.textContent = "Saving…";
    try {
      row.logo_url = sponsorLogo.file ? await uploadImage(sponsorLogo.file, 400, 400, "sponsor") : (sponsorLogo.url || null);
      row.updated_at = new Date().toISOString();
      const { error } = editingSponsor
        ? await db.from("sponsors").update(row).eq("id", editingSponsor.id)
        : await db.from("sponsors").insert(row);
      if (error) throw error;
      showDashboard();
      notify(`Saved. The ${row.name} banner shows on the directory until ${fmtDate(row.show_until)}.`);
    } catch (err) {
      errBox.textContent = friendlyError(err);
      show("sponsor-error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Save";
    }
  }

  async function deleteSponsor() {
    if (!editingSponsor || !confirm(`Delete the sponsor "${editingSponsor.name}"? Its stats are deleted too.`)) return;
    const { error } = await db.from("sponsors").delete().eq("id", editingSponsor.id);
    if (error) return notify("Couldn't delete: " + friendlyError(error), "error");
    showDashboard();
    notify(`${editingSponsor.name} was removed.`);
  }

  // ---------- Shared with account-events.js ----------
  window.AccountCore = {
    get db() { return db; },
    get user() { return user; },
    get isAdmin() { return isAdmin; },
    $, el, show, notify, friendlyError, fmtDate, plural, initials, cleanUrl, toDateInput,
    uploadImage, showDashboard, hideEditors,
    myListings: () => myListings(),
    reloadListings: () => loadListings(),
    openListingEditor: (b) => openEditor(b || null),
  };

  // ---------- Events ----------
  function bindEvents() {
    $("signin-form").addEventListener("submit", sendLink);
    $("code-form").addEventListener("submit", verifyCode);
    $("use-different-email").addEventListener("click", () => { show("check-email", false); show("signin"); });
    $("sign-out").addEventListener("click", signOut);
    $("new-business").addEventListener("click", () => openEditor(null));
    $("cancel").addEventListener("click", () => { notify(""); showDashboard(); });
    $("delete").addEventListener("click", remove);
    $("editor-form").addEventListener("submit", save);
    $("editor-form").elements.name.addEventListener("input", updatePreviews);
    $("logo-file").addEventListener("change", (e) => pickPhoto("logo", e.target));
    $("cover-file").addEventListener("change", (e) => pickPhoto("cover", e.target));
    $("remove-logo").addEventListener("click", () => { photos.logo = { url: "" }; updatePreviews(); });
    $("remove-cover").addEventListener("click", () => { photos.cover = { url: "" }; updatePreviews(); });
    $("feature-month").addEventListener("click", featureOneMonth);
    $("feature-clear").addEventListener("click", () => { $("editor-form").elements.featured_until.value = ""; });
    $("stats-days").addEventListener("change", loadSiteStats);
    $("new-sponsor").addEventListener("click", () => openSponsorEditor(null));
    $("show-handled").addEventListener("change", renderInquiries);
    $("sponsor-form").addEventListener("submit", saveSponsor);
    $("sponsor-cancel").addEventListener("click", showDashboard);
    $("sponsor-delete").addEventListener("click", deleteSponsor);
    $("sponsor-month").addEventListener("click", sponsorMonth);
    $("sponsor-form").elements.name.addEventListener("input", updateSponsorLogo);
    $("sponsor-logo-remove").addEventListener("click", () => { sponsorLogo = { url: "" }; updateSponsorLogo(); });
    $("sponsor-logo-file").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!file) return;
      sponsorLogo = { file, url: URL.createObjectURL(file) };
      updateSponsorLogo();
    });
    for (const tab of document.querySelectorAll("[data-filter]")) {
      tab.addEventListener("click", () => { adminFilter = tab.dataset.filter; showDashboard(); });
    }
  }

  init();
})();
