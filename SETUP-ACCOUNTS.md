# Setting up business accounts

Business owners sign in at `account.html` with a code sent to their email (no passwords). They can update their photos, hours, prices and details at any time. New listings wait for your approval.

Everything is stored in **Supabase**, a free hosted database. It takes about 20–30 minutes to set up, and all of it can be done on a phone.

Until these steps are done, the website keeps using the backup list in `data/businesses.csv`.

---

## 1. Create the Supabase project

1. Go to **supabase.com** and tap **Start your project**. Sign up (signing in with GitHub is easiest).
2. Tap **New project**.
   - **Name:** `elkhart-directory`
   - **Database password:** tap **Generate a password**, then save it somewhere safe. You won't need it often.
   - **Region:** *East US* or *Central US*
   - Plan: **Free**
3. Tap **Create new project** and wait a minute or two while it sets up.

## 2. Create the database

1. Open the setup file and copy **all** of it:
   https://raw.githubusercontent.com/nagive49/Small-Business-Directory/claude/local-business-directory-wgzmuw/supabase/setup.sql
2. In Supabase, open **SQL Editor** in the left menu (on a phone, it's under the ☰ menu), then **New query**.
3. Paste and tap **Run**. You should see "Success. No rows returned."
4. Make yourself the admin: start another **New query**, paste this line with **your** email, and tap **Run**:

   ```sql
   insert into public.admins (email) values ('your-email@gmail.com');
   ```

## 3. Tell Supabase where your website is

**Authentication → URL Configuration**:

- **Site URL:** `https://localfinds.shop/account.html`
- **Redirect URLs:** tap **Add URL** and add the same address.

## 4. Send sign-in emails from your Gmail

Supabase's built-in email only sends to members of your Supabase team, so business owners wouldn't get their codes. Sending through your Gmail fixes that (up to about 500 emails a day).

**a. Get a Gmail app password**

1. Go to **myaccount.google.com** → **Security**. Turn on **2-Step Verification** if it isn't on already.
2. Search the account page for **App passwords**. Create one named `Supabase`.
3. Copy the 16-letter password it shows.

**b. Enter it in Supabase:** **Authentication → Emails → SMTP Settings** → turn on **Enable custom SMTP**:

| Field | Value |
| --- | --- |
| Sender email | your Gmail address |
| Sender name | Local Finds |
| Host | `smtp.gmail.com` |
| Port | `587` |
| Username | your Gmail address |
| Password | the 16-letter app password |

Save.

**c. Put the sign-in code in the email:** **Authentication → Emails → Templates → Magic Link**. Replace the message with:

```html
<h2>Sign in to Local Finds</h2>
<p>Your sign-in code is: <strong>{{ .Token }}</strong></p>
<p>Or tap this link: <a href="{{ .ConfirmationURL }}">Sign in</a></p>
```

Save. The code is handy on phones, where tapping the link sometimes opens a different browser.

## 5. Connect the website

Open **Project Settings → API** (or **Data API**) and copy:

- **Project URL**, which looks like `https://abcdxyz.supabase.co`
- The **anon / public** key (a long string starting with `eyJ…`, or `sb_publishable_…`)

Both are meant to be public. **Never** share the `service_role` / secret key.

Paste them into `supabaseUrl` and `supabaseAnonKey` in `config.js`, or send them to Claude to do it.

---

## Day-to-day

- **New listing requests:** sign in at `account.html`. Your admin section shows **Waiting for review**. Tap **Approve** to publish a listing, or **Edit** to fix it first.
- **Adding a business yourself:** tap **+ Add a business**, fill it in, and put the owner's email in **Owner's login email**. When they sign in with that email, they can edit their own listing.
- **The Mad Batter** is already in the database. Edit it and add the owner's email so they can manage it.
- **Hiding a listing:** edit it and set **Status** to *Hidden*.
- **Featured listings:** edit a listing and, under **Admin only**, set **Featured until** (tap **+1 month** to add a month). Featured businesses show first with a ⭐ badge and go back to normal automatically after that date. Owners can't feature themselves.
- **Sponsor banner:** in the **Sponsor banner** panel, tap **+ Add a sponsor**. Enter their name, a one-line message, their link and logo, and a **Show until** date. The banner appears near the top of the directory until that date. If several sponsors are current, they take turns. Each sponsor shows how many people saw the banner and how many tapped it, which is handy for renewals.
- **Advertising inquiries:** the **Advertise with us** page (linked at the bottom of the directory) has a contact form. Messages show in the **Advertising inquiries** panel at the top of your account page, with a "new" count. Tap their email or phone to reply, then **Mark handled**. You won't get an email when one arrives, so check your account page now and then. Prices on that page are set in `advertising` in `config.js`. Ready-to-send sales messages are in `SALES-MESSAGES.md`.
- **Visitor stats:** the **Visitor stats** panel at the top of your account page shows visitors, plus how often each listing was seen and how many people tapped Facebook, called or asked for directions. Owners see their own numbers on their account page. No names, emails, IP addresses or cookies are collected, just a random ID kept in each visitor's browser so repeat visits aren't double-counted.

## Events & markets

- **Coordinators** list events at **Events & markets → + List your event**. They sign in the same way and don't need a business listing. New events wait in **Admin: events → Waiting for review**. Tap **Approve** to put one on the Events page.
- **Vendors** tap **Apply as a vendor** on an event. If they don't have a business listing yet, they create one first and then go straight back to the application. They see the coordinator's answer (and any note, like a booth number) under **Your vendor applications**.
- **Managing an event:** coordinators tap **Manage** to accept, waitlist or decline applications, email all accepted vendors at once, copy the application link to share, and **Find vendors**: invite directory businesses and copy a ready-made Facebook message.
- **Food permits:** each event shows the health department for its county. The **Food vendor permits** page (`permits.html`) lists Elkhart and nearby counties, with links and phone numbers. To update a county's info or add a county, edit `healthDepartments` in `config.js`. Rules change, so check those links once or twice a year.

## Coordinators: pages, plans, messages and permits

- **Coordinator pages:** the first time someone creates an event, they set up a public coordinator page (name, logo, cover photo, about, links). It's at `coordinator.html?id=…` and shows their upcoming events, and every event says "Hosted by …". Only they (and admins) can edit their page and events.
- **Plans:** each coordinator's **first 2 events are free**. After that they need the **$10/month plan**. The database enforces this, so it can't be skipped, and deleting an event doesn't give a free one back.
  - The price and payment link are in `coordinatorPricing` in `config.js`. With no payment link, coordinators tap **Request** and it arrives in your **Advertising inquiries** panel as "Coordinator plan". With a link, they tap **Pay**, then **I've paid**.
  - After they pay, open **Admin: coordinators** and tap **+1 month**. **+1 event** gives one extra event as a favor. **Pause** hides a coordinator's page and blocks new events.
  - Uncheck **Charge coordinators** to make all events free. To change the number of free events, run this in the SQL Editor: `update app_settings set value = '3' where key = 'free_events';`
- **Event advertising ($5 for a month):** coordinators tap **Request promotion** (or **Pay**, once there's a payment link) on their event's **Manage** page. After they pay, edit the event and set **Promoted until** under *Admin only* (**+1 month**). Promoted events show first on the Events page with a ⭐ badge and in **Featured events** at the top of the directory, and switch off automatically after the date. The price and payment link are `eventPromo` and `eventPromoPaymentUrl` in `config.js`.
- **Messages:** coordinators can message any directory business, and anyone can message a coordinator (from their page or an event's **Message host** button). Email addresses are never shown. Unread messages show under **Messages** in the account page.
- **Vendor group chat:** each event has one, opened from **Manage → Vendor group chat**. Accepted vendors are added automatically, and removed if they withdraw or are declined. **Send permit info to the vendor group** posts the county health department's permit link, forms, phone and deadline note.
- **Food permits:** food vendors upload a photo or PDF of their permit from **Your vendor applications**. Files are private: only that vendor, that event's coordinator and admins can open them. The **Food permits** box on the Manage screen shows how many accepted food vendors are covered.
- **Email alerts:** once set up (see **[SETUP-EMAIL.md](SETUP-EMAIL.md)**), people get emails about new messages, applications, decisions, invitations and approvals, and you get emails about anything waiting for review.

## Party requests

- **Hosts** (anyone planning a birthday, shower, graduation and so on) go to **Plan a party** (`party.html`), fill in one form, pick vendors and send. Sign-in is only needed at the moment they send, and their form is kept. It's free, limited to 15 vendors per request and 5 requests a day to prevent spam.
- **Vendors** only receive requests if they tick **"Available for private parties & events"** on their listing. They get an email and a message from the host, and can tap **Interested** or **Decline**, or reply with prices.
- **Hosts** see each vendor's answer under **Your party requests**, message them, tap **Mark booked**, or cancel the whole request (vendors are emailed).
- Requests are private: they never appear on the Events page, and nobody's email address is shown.

## Updating the database

When new features need database changes, `supabase/setup.sql` is updated. Run the **whole file** again in the SQL Editor. It's safe to re-run, and it keeps your listings, photos and admins.

## Good to know

- Free Supabase projects pause after a week with no activity. Regular visitors keep it awake. If it ever pauses, open the Supabase dashboard and tap **Restore**.
- The free plan includes 500 MB of data and 1 GB of photos. That's thousands of listings, since photos are shrunk before upload.
