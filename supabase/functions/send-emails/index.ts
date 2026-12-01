// @ts-nocheck  (plain JavaScript, so it deploys from the Supabase dashboard editor as-is)
// send-emails: sends the waiting emails in the email_outbox table through
// Gmail. A scheduled job (supabase/email-schedule.sql) calls it every minute.
//
// Secrets to set in Supabase (Edge Functions → Secrets):
//   GMAIL_USER           your Gmail address
//   GMAIL_APP_PASSWORD   a Gmail app password (16 letters, no spaces)
//   SITE_URL             optional; your website address, ending in /
//   FROM_NAME            optional; the name emails come from
//
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
// It's safe for anyone to call this: it only sends what the database queued.

import { createClient } from "npm:@supabase/supabase-js@2.117.2";
import nodemailer from "npm:nodemailer@6.9.16";

const env = (k, fallback = "") => (Deno.env.get(k) || fallback).trim();

const SITE_URL = env("SITE_URL", "https://nagive49.github.io/Small-Business-Directory/").replace(/\/?$/, "/");
const FROM_NAME = env("FROM_NAME", "Elkhart County Small Business Directory");

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Plain text → simple, readable HTML with clickable links
export function toHtml(text, subject) {
  const body = escapeHtml(text)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#1f4e8c">$1</a>')
    .replace(/\n/g, "<br>");
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f6f9;font-family:Arial,Helvetica,sans-serif;color:#1f2328">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
  <div style="background:#1f4e8c;color:#fff;padding:16px 20px;border-radius:12px 12px 0 0;font-weight:bold;font-size:16px">${escapeHtml(FROM_NAME)}</div>
  <div style="background:#fff;border:1px solid #dde3eb;border-top:0;border-radius:0 0 12px 12px;padding:20px">
    <h1 style="font-size:18px;margin:0 0 12px">${escapeHtml(subject)}</h1>
    <div style="font-size:15px;line-height:1.5">${body}</div>
    <p style="margin:24px 0 0"><a href="${SITE_URL}account.html" style="display:inline-block;background:#1f4e8c;color:#fff;text-decoration:none;padding:10px 18px;border-radius:999px;font-weight:bold">Open your account</a></p>
  </div>
  <p style="font-size:12px;color:#5d6470;text-align:center;margin:16px 0 0">
    You're getting this because you have an account on the ${escapeHtml(FROM_NAME)}.<br>
    <a href="${SITE_URL}account.html#email-settings" style="color:#5d6470">Change your email settings</a>
  </p>
</div></body></html>`;
}

export function fillSite(text) {
  return text.split("{{site}}").join(SITE_URL);
}

export async function sendBatch(supabase, transporter, fromAddress) {
  const { data, error } = await supabase.rpc("claim_due_emails", { p_limit: 20 });
  if (error) throw new Error("claim_due_emails: " + error.message);
  let sent = 0, failed = 0;
  for (const e of data || []) {
    const text = fillSite(e.body) +
      `\n\n—\nChange your email settings: ${SITE_URL}account.html#email-settings`;
    try {
      await transporter.sendMail({
        from: { name: FROM_NAME, address: fromAddress },
        to: e.to_email,
        subject: e.subject,
        text,
        html: toHtml(fillSite(e.body), e.subject),
      });
      await supabase.rpc("mark_email_result", { p_id: e.id, p_error: null });
      sent++;
    } catch (err) {
      await supabase.rpc("mark_email_result", { p_id: e.id, p_error: String(err && err.message || err).slice(0, 500) });
      failed++;
    }
  }
  return { sent, failed };
}

export async function handler(_req) {
  const user = env("GMAIL_USER");
  const pass = env("GMAIL_APP_PASSWORD").replace(/\s+/g, "");
  if (!user || !pass) {
    return Response.json({ error: "Set the GMAIL_USER and GMAIL_APP_PASSWORD secrets." }, { status: 500 });
  }
  const supabase = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false },
  });
  // Port 465 (SSL): Supabase Edge Functions can't use port 587
  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass },
  });
  try {
    const result = await sendBatch(supabase, transporter, user);
    return Response.json(result);
  } catch (err) {
    return Response.json({ error: String(err && err.message || err) }, { status: 500 });
  }
}

Deno.serve(handler);
