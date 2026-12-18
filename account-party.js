// Party requests in the business account: hosts see each vendor's answer
// and can mark who they booked; vendors answer Interested / Decline.
(function () {
  "use strict";
  const C = () => window.AccountCore;
  const $ = (id) => document.getElementById(id);
  const VENDOR_LABEL = { sent: "Waiting to hear back", interested: "Interested 👋", declined: "Not available", booked: "Booked 🎉" };
  const MY_LABEL = { sent: "New request", interested: "You said interested", declined: "You declined", booked: "Booked 🎉" };

  function parseDay(s) { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, m - 1, d); }
  const fmtDay = (s) => parseDay(s).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const isPast = (s) => parseDay(s) < new Date(new Date().toDateString());

  function btn(label, cls, onClick) {
    const b = C().el("button", { type: "button", className: "btn btn-sm " + cls }, label);
    b.addEventListener("click", onClick);
    return b;
  }

  function openChat(conv, title, back) {
    if (conv && window.AccountMessages) window.AccountMessages.open(conv, title, "Party request", back);
  }

  async function setStatus(rowId, status, msg) {
    const { error } = await C().db.rpc("set_party_vendor_status", { p_row: rowId, p_status: status });
    if (error) return C().notify(C().friendlyError(error), "error");
    C().notify(msg);
    await load();
  }

  async function load() {
    const C_ = C();
    const [mine, forMe] = await Promise.all([C_.db.rpc("my_party_requests"), C_.db.rpc("party_requests_for_me")]);

    // ---- Vendor side
    const vrows = (forMe.data || []).filter((r) => r.request_status !== "cancelled" || r.vendor_status === "booked");
    $("party-vendor-list").replaceChildren(...vrows.map((r) => {
      const row = C_.el("div", { className: "biz-row" + (isPast(r.event_date) ? " is-handled" : "") });
      const text = C_.el("div", { className: "biz-text" });
      text.append(C_.el("strong", {}, r.occasion + " · " + r.host_name));
      text.append(C_.el("span", { className: "muted" }, [fmtDay(r.event_date), r.event_time, r.town].filter(Boolean).join(" · ")));
      const facts = [r.guests ? `👥 ${r.guests} guests` : "", r.budget ? `💵 ${r.budget}` : "", "For " + r.business_name].filter(Boolean).join(" · ");
      text.append(C_.el("span", { className: "muted small" }, facts));
      if (r.details) text.append(C_.el("p", { className: "inquiry-msg multiline" }, r.details));
      row.append(text, C_.el("span", { className: "pill pill-" + (r.vendor_status === "sent" ? "pending" : r.vendor_status === "declined" ? "hidden" : "approved") }, MY_LABEL[r.vendor_status]));
      if (r.vendor_status !== "booked" && !isPast(r.event_date)) {
        if (r.vendor_status !== "interested") row.append(btn("Interested", "btn-primary", () => setStatus(r.row_id, "interested", `We let ${r.host_name} know you're interested. Send them a message with your prices!`)));
        if (r.vendor_status !== "declined") row.append(btn("Decline", "btn-outline", () => setStatus(r.row_id, "declined", `We let ${r.host_name} know you're not available.`)));
      }
      row.append(btn("Message " + r.host_name, "btn-outline", () => openChat(r.conversation_id, r.host_name)));
      return row;
    }));
    C_.show("party-vendor-section", vrows.length > 0);

    // ---- Host side: group rows by request
    const groups = new Map();
    for (const r of mine.data || []) {
      if (!groups.has(r.request_id)) groups.set(r.request_id, { ...r, vendors: [] });
      groups.get(r.request_id).vendors.push(r);
    }
    const reqs = [...groups.values()].filter((g) => g.request_status !== "cancelled");
    $("party-host-list").replaceChildren(...reqs.map((g) => {
      const box = C_.el("div", { className: "party-host-req" + (isPast(g.event_date) ? " is-handled" : "") });
      const head = C_.el("div", { className: "party-host-head" });
      const t = C_.el("div", { className: "biz-text" });
      t.append(C_.el("strong", {}, g.occasion), C_.el("span", { className: "muted" }, [fmtDay(g.event_date), g.event_time, g.town].filter(Boolean).join(" · ")));
      head.append(t);
      if (!isPast(g.event_date)) head.append(btn("Cancel request", "btn-outline", async () => {
        if (!confirm(`Cancel your ${g.occasion} request? We'll let the vendors know.`)) return;
        const { error } = await C_.db.rpc("cancel_party_request", { p_request: g.request_id });
        if (error) return C_.notify(C_.friendlyError(error), "error");
        C_.notify("Your request was cancelled, and the vendors were notified.");
        load();
      }));
      box.append(head);
      for (const v of g.vendors) {
        const row = C_.el("div", { className: "biz-row" });
        const av = C_.el("div", { className: "biz-avatar" });
        if (v.logo_url) av.append(C_.el("img", { src: v.logo_url, alt: "" })); else av.textContent = C_.initials(v.business_name);
        const vt = C_.el("div", { className: "biz-text" });
        vt.append(C_.el("strong", {}, v.business_name), C_.el("span", { className: "muted small" }, v.category || ""));
        row.append(av, vt, C_.el("span", { className: "pill pill-" + (v.vendor_status === "sent" ? "pending" : v.vendor_status === "declined" ? "hidden" : "approved") }, VENDOR_LABEL[v.vendor_status]));
        row.append(btn("Message", "btn-outline", () => openChat(v.conversation_id, v.business_name)));
        if (v.vendor_status !== "booked" && v.vendor_status !== "declined" && !isPast(g.event_date)) {
          row.append(btn("Mark booked", "btn-primary", () => setStatus(v.row_id, "booked", `${v.business_name} is booked! We let them know.`)));
        }
        box.append(row);
      }
      return box;
    }));
    C_.show("party-host-section", reqs.length > 0);
  }

  window.AccountParty = {
    onDashboard() { load().catch((e) => console.warn("Party requests:", e)); },
  };
})();
