// Messages in the business account: direct messages between coordinators
// and vendors, and each event's vendor group chat. Everything goes through
// database functions, so people only see their own conversations.
(function () {
  "use strict";

  const C = () => window.AccountCore;
  const $ = (id) => document.getElementById(id);

  let convos = [];
  let current = null;        // { id, title }
  let lastId = 0;
  let poll = null;
  let returnTo = null;       // where "Back" goes

  function fmtTime(ts) {
    const d = new Date(ts);
    const today = new Date();
    const sameDay = d.toDateString() === today.toDateString();
    return sameDay
      ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
      : d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + ", " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }

  // Turn web addresses in a message into links
  function linkify(text) {
    const frag = document.createDocumentFragment();
    const parts = text.split(/(https?:\/\/[^\s<>"]+)/g);
    parts.forEach((part, i) => {
      if (i % 2 === 1) {
        const a = document.createElement("a");
        a.href = part;
        a.textContent = part;
        a.target = "_blank";
        a.rel = "noopener nofollow";
        frag.append(a);
      } else if (part) frag.append(document.createTextNode(part));
    });
    return frag;
  }

  function stopPolling() {
    clearInterval(poll);
    poll = null;
  }

  // ---------- Inbox ----------
  async function loadInbox() {
    const { data, error } = await C().db.rpc("my_conversations");
    if (error) { console.warn("Messages:", error.message); return; }
    convos = data || [];
    renderInbox();
  }

  function renderInbox() {
    const C_ = C();
    const unread = convos.reduce((n, c) => n + Number(c.unread || 0), 0);
    $("unread-pill").textContent = unread + " new";
    C_.show("unread-pill", unread > 0);
    $("convo-list").replaceChildren(...convos.map((c) => {
      const row = C_.el("div", { className: "biz-row convo-row", tabIndex: 0 });
      row.setAttribute("role", "button");
      const avatar = C_.el("div", { className: "biz-avatar" }, c.kind === "event" ? "👥" : C_.initials(c.title));
      const text = C_.el("div", { className: "biz-text" });
      text.append(C_.el("strong", {}, c.title));
      const preview = c.last_body ? (c.last_sender ? c.last_sender + ": " : "") + c.last_body : (c.kind === "event" ? c.members + " members" : "No messages yet");
      text.append(C_.el("span", { className: "muted" }, preview));
      row.append(avatar, text);
      if (Number(c.unread)) row.append(C_.el("span", { className: "unread-dot" }, String(c.unread)));
      if (c.last_body) row.append(C_.el("span", { className: "muted small" }, fmtTime(c.last_at)));
      const go = () => open(c.id, c.title, c.kind === "event" ? c.members + " members" : "");
      row.addEventListener("click", go);
      row.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
      return row;
    }));
    C_.show("messages-section", convos.length > 0);
  }

  // ---------- Chat ----------
  async function open(id, title, sub, back) {
    const C_ = C();
    current = { id, title };
    lastId = 0;
    returnTo = back || null;
    C_.hideEditors();
    C_.show("dashboard", false);
    $("chat-title").textContent = title || "Conversation";
    $("chat-sub").textContent = sub || "";
    $("chat-messages").replaceChildren(C_.el("p", { className: "chat-empty" }, "Loading…"));
    C_.show("chat-view");
    $("chat-view").scrollIntoView({ block: "start" });
    await fetchNew(true);
    stopPolling();
    poll = setInterval(() => { if (!document.hidden) fetchNew(false); }, 5000);
    $("chat-input").focus();
  }

  async function fetchNew(first) {
    if (!current) return;
    const id = current.id;
    const { data, error } = await C().db.rpc("conversation_messages", { p_conv: id, p_after: lastId });
    if (!current || current.id !== id) return;
    if (error) return C().notify("Couldn't load messages: " + C().friendlyError(error), "error");
    const box = $("chat-messages");
    if (first) {
      box.replaceChildren();
      if (!data.length) box.append(C().el("p", { className: "chat-empty" }, "No messages yet. Say hello!"));
    }
    if (data.length) {
      const empty = box.querySelector(".chat-empty");
      if (empty) empty.remove();
      const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
      for (const m of data) {
        const meta = C().el("span", { className: "bubble-meta" + (m.mine ? " mine" : "") }, (m.mine ? "You" : m.sender_name) + " · " + fmtTime(m.created_at));
        const bubble = C().el("div", { className: "bubble" + (m.mine ? " mine" : "") });
        bubble.append(linkify(m.body));
        box.append(meta, bubble);
        lastId = Math.max(lastId, Number(m.id));
      }
      if (first || nearBottom) box.scrollTop = box.scrollHeight;
      C().db.rpc("mark_conversation_read", { p_conv: id });
    }
  }

  async function send(e) {
    e.preventDefault();
    const input = $("chat-input");
    const body = input.value.trim();
    if (!body || !current) return;
    input.value = "";
    const { error } = await C().db.rpc("send_message", { p_conv: current.id, p_body: body });
    if (error) {
      input.value = body;
      return C().notify("Message not sent: " + C().friendlyError(error), "error");
    }
    await fetchNew(false);
  }

  function back() {
    stopPolling();
    current = null;
    const go = returnTo;
    returnTo = null;
    if (go) go(); else C().showDashboard();
  }

  async function start(rpc, args, title, sub, backTo) {
    const { data, error } = await C().db.rpc(rpc, args);
    if (error) { C().notify(C().friendlyError(error), "error"); return null; }
    await open(data, title, sub, backTo);
    return data;
  }

  // ---------- Email settings ----------
  async function loadEmailSettings() {
    const C_ = C();
    const email = (C_.user && C_.user.email) || "";
    $("email-settings-address").textContent = email;
    const { data } = await C_.db.from("email_prefs").select("*").eq("email", email.toLowerCase()).maybeSingle();
    $("pref-messages").checked = !data || data.messages;
    $("pref-updates").checked = !data || data.updates;

    C_.show("email-admin", C_.isAdmin);
    if (C_.isAdmin) {
      const st = await C_.db.rpc("email_status");
      const box = $("email-status");
      if (st.error) {
        box.textContent = "Email status unavailable: " + C_.friendlyError(st.error);
      } else {
        const d = st.data || {};
        const parts = [`Emails sent in the last 7 days: ${d.sent_7d || 0}`, `waiting: ${d.waiting || 0}`];
        if (d.failed) parts.push(`failed: ${d.failed}`);
        let text = parts.join(" · ") + ".";
        if (d.last_sent) text += " Last sent " + new Date(d.last_sent).toLocaleString() + ".";
        if (d.oldest_waiting && Date.now() - new Date(d.oldest_waiting) > 5 * 60 * 1000) {
          text += " ⚠️ Emails have been waiting more than 5 minutes. Check the send-emails setup (SETUP-EMAIL.md).";
        }
        if (d.last_error) text += " Last error: " + d.last_error;
        box.textContent = text;
      }
    }
    if (location.hash === "#email-settings") setTimeout(() => $("email-settings").scrollIntoView({ block: "start" }), 300);
  }

  async function savePrefs() {
    const C_ = C();
    const row = { email: (C_.user.email || "").toLowerCase(), messages: $("pref-messages").checked, updates: $("pref-updates").checked };
    const { error } = await C_.db.from("email_prefs").upsert(row);
    if (error) return C_.notify("Couldn't save your email settings: " + C_.friendlyError(error), "error");
    C_.notify("Email settings saved.");
  }

  // ---------- Used by account.js and account-events.js ----------
  window.AccountMessages = {
    hide() {
      stopPolling();
      $("chat-view").hidden = true;
    },
    onDashboard() {
      current = null;
      loadInbox().catch((e) => console.warn(e));
      loadEmailSettings().catch((e) => console.warn(e));
    },
    open,
    startWithBusiness: (businessId, name, backTo) => start("start_chat_with_business", { p_business: businessId }, name, "", backTo),
    startWithCoordinator: (coordId, name, backTo) => start("start_chat_with_coordinator", { p_coordinator: coordId }, name, "Event coordinator", backTo),
    openEventGroup: (eventId, title, backTo) => start("event_group_chat", { p_event: eventId }, title + " · vendor group", "You and your accepted vendors", backTo),
    async postToEventGroup(eventId, body) {
      const g = await C().db.rpc("event_group_chat", { p_event: eventId });
      if (g.error) throw g.error;
      const r = await C().db.rpc("send_message", { p_conv: g.data, p_body: body });
      if (r.error) throw r.error;
      return g.data;
    },
  };

  document.addEventListener("DOMContentLoaded", () => {
    $("chat-form").addEventListener("submit", send);
    $("pref-messages").addEventListener("change", savePrefs);
    $("pref-updates").addEventListener("change", savePrefs);
    $("email-test").addEventListener("click", async () => {
      const { error } = await C().db.rpc("queue_test_email");
      if (error) return C().notify("Couldn't queue the test: " + C().friendlyError(error), "error");
      C().notify("Test email queued. It should arrive within about a minute (check spam too).");
      setTimeout(() => loadEmailSettings(), 1500);
    });
    $("chat-back").addEventListener("click", back);
    // Enter sends, Shift+Enter adds a new line
    $("chat-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        $("chat-form").requestSubmit();
      }
    });
  });
})();
