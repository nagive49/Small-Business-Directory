(function () {
  "use strict";
  const config = window.DIRECTORY_CONFIG || {};
  const ad = config.advertising || {};
  const $ = (id) => document.getElementById(id);

  if (config.siteName) document.title = "Advertise With Us · " + config.siteName;
  for (const n of document.querySelectorAll(".area-name")) n.textContent = config.areaName || "our area";

  const plan = (key) => ad[key] || {};
  $("featured-price").textContent = plan("featured").price || "";
  $("featured-note").textContent = plan("featured").note || "";
  $("sponsor-price").textContent = plan("sponsor").price || "";
  $("sponsor-note").textContent = plan("sponsor").note || "";
  const cp = config.coordinatorPricing || {};
  $("promo-price").textContent = cp.eventPromo || "$5";
  $("promo-note").textContent = "for " + (cp.eventPromoLength || "1 month");
  if (ad.foundingOffer) {
    $("founding-offer").textContent = ad.foundingOffer;
    $("founding-offer").hidden = false;
  }

  const form = $("inquiry-form");
  const err = $("inquiry-error");

  function fail(msg) {
    err.textContent = msg;
    err.hidden = false;
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    err.hidden = true;
    const v = (k) => form.elements[k].value.trim();

    // Bots fill in the hidden field; pretend it worked
    if (v("website")) {
      form.hidden = true;
      $("inquiry-done").hidden = false;
      return;
    }
    if (!v("name") || v("contact").length < 3) return fail("Please add your name and an email or phone number.");

    const btn = $("inquiry-send");
    btn.disabled = true;
    btn.textContent = "Sending…";
    try {
      const db = await window.getSupabase();
      if (!db) throw new Error("Messages can't be sent right now.");
      const { error } = await db.from("inquiries").insert({
        name: v("name"),
        business: v("business") || null,
        contact: v("contact"),
        interest: form.elements.interest.value,
        message: v("message") || null,
      });
      if (error) throw error;
      form.hidden = true;
      $("inquiry-done").hidden = false;
    } catch (ex) {
      fail("Sorry, your message didn't send. Please try again in a moment.");
      console.error(ex);
    } finally {
      btn.disabled = false;
      btn.textContent = "Send";
    }
  });
})();
