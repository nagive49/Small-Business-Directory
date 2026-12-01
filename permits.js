(function () {
  "use strict";
  const config = window.DIRECTORY_CONFIG || {};
  if (config.siteName) document.title = "Food Vendor Permits · " + config.siteName;

  const el = (tag, props = {}, text) => {
    const n = document.createElement(tag);
    Object.assign(n, props);
    if (text != null) n.textContent = text;
    return n;
  };

  const list = document.getElementById("county-list");
  for (const d of config.healthDepartments || []) {
    const card = el("section", { className: "panel county", id: "county-" + d.county.toLowerCase().replace(/\W+/g, "-") });
    card.append(el("h3", {}, d.county + " County"), el("p", { className: "muted" }, d.name));
    if (d.note) card.append(el("p", {}, d.note));
    const actions = el("div", { className: "form-actions" });
    actions.append(el("a", { className: "btn btn-primary", href: d.url, target: "_blank", rel: "noopener" }, "Permit info →"));
    if (d.formsUrl) actions.append(el("a", { className: "btn btn-outline", href: d.formsUrl, target: "_blank", rel: "noopener" }, "Forms"));
    if (d.phone) actions.append(el("a", { className: "btn btn-outline", href: "tel:" + d.phone.replace(/[^\d]/g, "") }, "📞 " + d.phone));
    card.append(actions);
    list.append(card);
  }
})();
