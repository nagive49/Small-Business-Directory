-- =====================================================================
-- Email notifications: run this ONCE, after deploying the send-emails
-- Edge Function (see SETUP-EMAIL.md). It checks the outbox every minute.
-- Safe to run again.
-- =====================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- Remove an older copy of the schedule, if any
select cron.unschedule(jobid) from cron.job where jobname = 'send-emails';

select cron.schedule(
  'send-emails',
  '* * * * *',
  $$ select net.http_post(
       url := 'https://surdgkfypoqsjpaenway.supabase.co/functions/v1/send-emails',
       headers := '{"Content-Type": "application/json"}'::jsonb,
       body := '{}'::jsonb
     ) $$
);
