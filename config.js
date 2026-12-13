// ---------------------------------------------------------------
// Site settings — edit these to make the directory your own.
// ---------------------------------------------------------------
window.DIRECTORY_CONFIG = {
  // Shown in the header and browser tab
  siteName: "Local Finds",

  // The area you serve right now (shown as "Now serving …"); add more later
  areaName: "Elkhart County",

  // Short line under the title
  tagline: "Find the small businesses and markets your neighbors already love — even the ones that aren't on Google.",

  // Where business owners go to ask to be listed.
  // Paste a Google Form (or similar) link here. If left blank, the
  // "Add your business" button uses the email address below instead.
  submitFormUrl: "https://docs.google.com/forms/d/e/1FAIpQLSfCKcDG-KE5ebsmk4vQy31H0coYaQWHozvYn8VzgK0FCkK9tQ/viewform",

  // Contact email for listing requests and corrections (optional)
  contactEmail: "",

  // Backup business list, used only if the accounts database below isn't set up.
  dataFile: "data/businesses.csv",

  // ---- Business accounts (Supabase) ----
  // From Supabase: Project Settings → API. Both values are meant to be
  // public; your data is protected by the rules in supabase/setup.sql.
  // While these are blank, the site uses the backup list above.
  supabaseUrl: "https://surdgkfypoqsjpaenway.supabase.co",
  supabaseAnonKey: "sb_publishable_huZeSi60vpYYEniuCw6Ozw_pFkrmsYW",

  // Prices shown on the "Advertise with us" page (advertise.html)
  advertising: {
    featured: { price: "$15/month", note: "or $40 for 3 months" },
    sponsor: { price: "$75/month", note: "or $200 for 3 months" },
    // Leave as "" to hide
    foundingOffer: "Founding sponsors: the first two sponsors get $50/month, locked in for a full year.",
  },

  // Coordinator plan, shown in the business account. Each coordinator's
  // first events are free (the number is set in the database: app setting
  // "free_events"). After that: the monthly plan. Paste a payment link from
  // Square, PayPal or Stripe; after someone pays, add a month in the admin
  // "Coordinators" panel.
  coordinatorPricing: {
    freeEvents: 2,
    monthly: "$10/month",
    monthlyPaymentUrl: "https://buy.stripe.com/test_5kQ3cu2Vw9C58WEfAr0kE00",
    // Event advertising: promoted events show first and on the home page
    eventPromo: "$5",
    eventPromoLength: "1 month",
    eventPromoPaymentUrl: "https://buy.stripe.com/test_3cI7sKeEe5lPfl21JB0kE01",
  },

  // Food permit info for events, shown on permits.html and on each event.
  // Rules change, so pages always tell vendors to confirm with the county.
  healthDepartments: [
    {
      county: "Elkhart",
      name: "Elkhart County Health Department",
      url: "https://health.elkhartcounty.com/en/environmental-health/about-environmental-health/food-service-inspection/",
      formsUrl: "https://health.elkhartcounty.com/en/environmental-health/about-environmental-health/enivronmental-health-forms/",
      phone: "574-971-4600",
      note: "Food vendors apply for a temporary food license at least 30 days before the event (at least 11 days ahead to avoid late fees). Event coordinators file a separate Temporary Event Coordinator application at least 30 days ahead. Food questions: call weekdays 8–10 a.m.",
    },
    {
      county: "St. Joseph",
      name: "St. Joseph County Department of Health",
      url: "https://www.in.gov/localhealth/stjosephcounty/food-services-and-pool-program/food-services",
      phone: "574-235-9750",
      note: "Temporary food permit applications are due at least 7 days before the event. Coordinators submit a Temporary Event Plan.",
    },
    {
      county: "Kosciusko",
      name: "Kosciusko County Health Department",
      url: "https://www.in.gov/localhealth/kosciuskocounty/environmental-health-services/food-establishments/",
      phone: "574-372-2349",
      note: "Temporary (daily) food licenses are required for events. Call to confirm deadlines and fees.",
    },
    {
      county: "LaGrange",
      name: "LaGrange County Health Department",
      url: "https://www.in.gov/localhealth/lagrangecounty/links",
      phone: "260-499-4192",
      note: "Call the Food program to ask about temporary event permits.",
    },
    {
      county: "Noble",
      name: "Noble County Health Department",
      url: "https://www.in.gov/localhealth/noblecounty/food-and-consumer-safety",
      phone: "260-636-2191",
      note: "Temporary event permit applications are due 14 days before the event; late fees apply after that.",
    },
  ],

  // Categories owners can pick from
  categories: [
    "Food & Drink",
    "Beauty & Wellness",
    "Home & Garden",
    "Repair & Auto",
    "Farm & Produce",
    "Pets",
    "Events & Photography",
    "Crafts & Handmade",
    "Services",
    "Other",
  ],
};
