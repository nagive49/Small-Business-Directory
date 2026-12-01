# Setting up email notifications

After this, people get emails from your Gmail when:

| Who | Gets an email when… |
| --- | --- |
| **You (admin)** | a new listing or event is waiting for review, or someone sends an inquiry (advertising, coordinator plans, promotions) |
| **Business owners** | their listing goes live, a coordinator invites them, their application is accepted / waitlisted / declined, or they get a message |
| **Coordinators** | their event is approved, a vendor applies, withdraws or re-applies, or they get a message |

Message emails wait 3 minutes and are skipped if the person has already read the message, so people chatting live don't get flooded. Everyone can turn emails off under **Email settings** on their account page.

It takes about 15 minutes, on a laptop. You'll need a **Gmail app password**: make a new one at https://myaccount.google.com/apppasswords (name it "Directory emails"). Don't reuse or send anyone your other one.

---

## 1. Update the database

As before: copy all of `supabase/setup.sql` and run it in the SQL Editor.
https://github.com/nagive49/Small-Business-Directory/blob/claude/local-business-directory-wgzmuw/supabase/setup.sql (use **Copy raw file**)
→ https://supabase.com/dashboard/project/surdgkfypoqsjpaenway/sql/new

## 2. Create the email sender (Edge Function)

1. Open https://supabase.com/dashboard/project/surdgkfypoqsjpaenway/functions
2. Click **Deploy a new function** → **Via Editor**.
3. Name it exactly: `send-emails`
4. Delete the sample code, then paste **all** of this file:
   https://github.com/nagive49/Small-Business-Directory/blob/claude/local-business-directory-wgzmuw/supabase/functions/send-emails/index.ts (use **Copy raw file**)
5. Click **Deploy function**.
6. Open the function's **Details** (or **Settings**) and turn **off** "Verify JWT" / "Enforce JWT verification". Save.
   *(This is safe: the function can only send emails the database has already queued.)*

## 3. Add the Gmail secrets

Open https://supabase.com/dashboard/project/surdgkfypoqsjpaenway/functions/secrets (Edge Functions → **Secrets**) and add:

| Name | Value |
| --- | --- |
| `GMAIL_USER` | your Gmail address |
| `GMAIL_APP_PASSWORD` | the 16-letter app password from above |

Save.

## 4. Turn on the every-minute schedule

Copy all of this file and run it in the SQL Editor:
https://github.com/nagive49/Small-Business-Directory/blob/claude/local-business-directory-wgzmuw/supabase/email-schedule.sql

It should say "Success". (If it mentions `pg_cron` or `pg_net` isn't available, turn both on under **Database → Extensions**, then run it again.)

## 5. Test it

On your account page, scroll to **Email settings** and click **Send me a test email**. It should arrive within a minute or two. Check spam the first time, and mark it "Not spam".

The line above the button shows how many emails were sent, how many are waiting, and the last error if something's wrong.

---

## If emails don't arrive

- **"Username and Password not accepted"**: the app password is wrong, or has spaces. Make a new one and update `GMAIL_APP_PASSWORD`.
- **"Emails have been waiting more than 5 minutes"**: the schedule isn't running (redo step 4), or "Verify JWT" is still on (step 2.6).
- **Nothing at all**: open the function's **Logs** tab in Supabase to see what happened on each run.

Gmail allows about 500 emails a day, which is plenty for now. If the directory grows past that, the sender can be switched to an email service without changing anything else.
