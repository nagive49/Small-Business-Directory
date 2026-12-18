-- =====================================================================
-- Local Finds — database setup
--
-- Paste this whole file into Supabase: SQL Editor → New query → Run.
-- It is safe to run more than once.
--
-- After it runs, make yourself an admin by running ONE more line in a
-- new query (use the email you will log in with):
--
--   insert into public.admins (email) values ('you@example.com');
-- =====================================================================

-- ---------- Tables ----------

create table if not exists public.businesses (
  id          uuid primary key default gen_random_uuid(),
  status      text not null default 'pending'
              check (status in ('pending', 'approved', 'hidden')),
  -- The email address the owner logs in with. Never shown publicly.
  owner_email text,
  name        text not null check (length(trim(name)) > 0),
  category    text,
  description text,
  town        text,
  address     text,
  phone       text,
  email       text,   -- public contact email (optional, shown on listing)
  facebook    text,
  instagram   text,
  website     text,
  hours       text,
  prices      text,   -- prices, menu, specials (free text)
  logo_url    text,
  cover_url   text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Paid "Featured" placement: shows first with a badge until this date.
alter table public.businesses add column if not exists featured_until timestamptz;
-- Owner opts in to receiving private party / event requests
alter table public.businesses add column if not exists party_vendor boolean not null default false;

create index if not exists businesses_owner_email_idx on public.businesses (lower(owner_email));
create index if not exists businesses_status_idx on public.businesses (status);

-- People allowed to approve listings and edit any business.
create table if not exists public.admins (
  email text primary key
);

-- ---------- Helper functions ----------

create or replace function public.current_email()
returns text language sql stable as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''))
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins a where lower(a.email) = public.current_email())
$$;

-- Owners can edit their listing details, but only admins can approve,
-- hide, feature, or change who owns a listing.
create or replace function public.protect_business_fields()
returns trigger language plpgsql set search_path = public as $$
declare
  -- Website visitors run as "anon" or "authenticated". Anything else is you
  -- working directly in the Supabase dashboard, which is trusted.
  privileged boolean := current_user not in ('anon', 'authenticated') or public.is_admin();
begin
  if tg_op = 'INSERT' then
    if not privileged then
      new.status := 'pending';
      new.owner_email := public.current_email();
      new.featured_until := null;
    end if;
    new.created_at := now();
  else
    if not privileged then
      new.status := old.status;
      new.owner_email := old.owner_email;
      new.featured_until := old.featured_until;
    end if;
    new.id := old.id;
    new.created_at := old.created_at;
  end if;
  new.owner_email := nullif(lower(trim(new.owner_email)), '');
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists businesses_protect on public.businesses;
create trigger businesses_protect
  before insert or update on public.businesses
  for each row execute function public.protect_business_fields();

-- ---------- Row level security ----------

alter table public.businesses enable row level security;
alter table public.admins enable row level security;  -- no policies: only is_admin() reads it

drop policy if exists "owners and admins can read" on public.businesses;
create policy "owners and admins can read" on public.businesses
  for select to authenticated
  using (lower(owner_email) = public.current_email() or public.is_admin());

drop policy if exists "signed-in users can submit" on public.businesses;
create policy "signed-in users can submit" on public.businesses
  for insert to authenticated
  with check (public.current_email() <> '');

drop policy if exists "owners and admins can update" on public.businesses;
create policy "owners and admins can update" on public.businesses
  for update to authenticated
  using (lower(owner_email) = public.current_email() or public.is_admin())
  with check (lower(owner_email) = public.current_email() or public.is_admin());

drop policy if exists "admins can delete" on public.businesses;
create policy "admins can delete" on public.businesses
  for delete to authenticated
  using (public.is_admin());

revoke all on public.businesses from anon;
revoke all on public.admins from anon, authenticated;
-- Explicit grants, for projects created with "automatically expose new tables" turned off
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.businesses to authenticated;
grant execute on function public.current_email() to anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- ---------- Public view (what the website shows everyone) ----------
-- Only approved listings, and never the owner's login email.

drop view if exists public.directory;
create view public.directory as
  select id, name, category, description, town, address, phone, email,
         facebook, instagram, website, hours, prices, logo_url, cover_url, updated_at,
         coalesce(featured_until > now(), false) as featured,
         party_vendor
  from public.businesses
  where status = 'approved';

grant select on public.directory to anon, authenticated;

-- ---------- Sponsor banner ----------
-- Paid sponsors shown in a banner on the directory until "show_until".
-- If several are current, the website picks one at random per visit.

create table if not exists public.sponsors (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) > 0),
  message     text,
  link        text,
  logo_url    text,
  show_until  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.sponsors enable row level security;

drop policy if exists "admins manage sponsors" on public.sponsors;
create policy "admins manage sponsors" on public.sponsors
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

revoke all on public.sponsors from anon;
grant select, insert, update, delete on public.sponsors to authenticated;

drop view if exists public.sponsor_banner;
create view public.sponsor_banner as
  select id, name, message, link, logo_url
  from public.sponsors
  where show_until > now();

grant select on public.sponsor_banner to anon, authenticated;

-- ---------- Advertising inquiries ----------
-- Sent from the "Advertise with us" page. Anyone can send one; only
-- admins can read them.

create table if not exists public.inquiries (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  name        text not null check (length(trim(name)) between 1 and 120),
  business    text check (business is null or length(business) <= 160),
  contact     text not null check (length(trim(contact)) between 3 and 200),
  interest    text check (interest is null or interest in ('featured', 'sponsor', 'unsure')),
  message     text check (message is null or length(message) <= 2000),
  handled     boolean not null default false
);

-- Interest options (re-applied so older databases pick up new ones)
alter table public.inquiries drop constraint if exists inquiries_interest_check;
alter table public.inquiries add constraint inquiries_interest_check
  check (interest is null or interest in ('featured', 'sponsor', 'unsure', 'coordinator'));

alter table public.inquiries enable row level security;

drop policy if exists "anyone can send an inquiry" on public.inquiries;
create policy "anyone can send an inquiry" on public.inquiries
  for insert to anon, authenticated with check (true);

drop policy if exists "admins read inquiries" on public.inquiries;
create policy "admins read inquiries" on public.inquiries
  for select to authenticated using (public.is_admin());

drop policy if exists "admins update inquiries" on public.inquiries;
create policy "admins update inquiries" on public.inquiries
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "admins delete inquiries" on public.inquiries;
create policy "admins delete inquiries" on public.inquiries
  for delete to authenticated using (public.is_admin());

revoke all on public.inquiries from anon, authenticated;
grant insert (name, business, contact, interest, message) on public.inquiries to anon, authenticated;
grant select, update, delete on public.inquiries to authenticated;

-- ---------- Visitor stats ----------
-- One row per site visit, per listing seen, and per tap on a listing's
-- buttons. "visitor" is a random ID stored in the browser — no names,
-- emails, IP addresses or cookies are recorded.

create table if not exists public.events (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  kind        text not null check (kind in
              ('visit', 'view', 'facebook', 'phone', 'directions', 'instagram', 'website', 'email')),
  business_id uuid references public.businesses (id) on delete cascade,
  visitor     text check (visitor is null or length(visitor) <= 40)
);

create index if not exists events_created_idx on public.events (created_at);
create index if not exists events_business_idx on public.events (business_id, created_at);

-- Sponsor banner views and taps
alter table public.events add column if not exists
  sponsor_id uuid references public.sponsors (id) on delete cascade;
create index if not exists events_sponsor_idx on public.events (sponsor_id, created_at);
alter table public.events drop constraint if exists events_kind_check;
alter table public.events add constraint events_kind_check check (kind in
  ('visit', 'view', 'facebook', 'phone', 'directions', 'instagram', 'website', 'email',
   'sponsor_view', 'sponsor_click'));

alter table public.events enable row level security;

-- Anyone may record an event, but only these three columns (so nobody can
-- back-date entries), and nobody can read raw events: stats come from the
-- functions below.
drop policy if exists "anyone can record events" on public.events;
create policy "anyone can record events" on public.events
  for insert to anon, authenticated with check (true);
revoke all on public.events from anon, authenticated;
grant insert (kind, business_id, sponsor_id, visitor) on public.events to anon, authenticated;

-- Per-listing numbers. Owners get their own listings; admins get all.
drop function if exists public.business_stats(int);
create function public.business_stats(n_days int default 30)
returns table (business_id uuid, name text, status text, views bigint, facebook bigint,
               phone bigint, directions bigint, instagram bigint, website bigint, email bigint)
language sql stable security definer set search_path = public as $$
  select b.id, b.name, b.status,
         count(e.id) filter (where e.kind = 'view'),
         count(e.id) filter (where e.kind = 'facebook'),
         count(e.id) filter (where e.kind = 'phone'),
         count(e.id) filter (where e.kind = 'directions'),
         count(e.id) filter (where e.kind = 'instagram'),
         count(e.id) filter (where e.kind = 'website'),
         count(e.id) filter (where e.kind = 'email')
  from public.businesses b
  left join public.events e
    on e.business_id = b.id
   and e.created_at >= now() - make_interval(days => greatest(1, least(n_days, 366)))
  where lower(b.owner_email) = public.current_email() or public.is_admin()
  group by b.id, b.name, b.status
$$;

-- Whole-site numbers, admins only.
drop function if exists public.site_stats(int);
create function public.site_stats(n_days int default 30)
returns json language plpgsql stable security definer set search_path = public as $$
declare
  since timestamptz := now() - make_interval(days => greatest(1, least(n_days, 366)));
begin
  if not public.is_admin() then
    raise exception 'Only admins can see site stats';
  end if;
  return json_build_object(
    'visitors', (select count(distinct visitor) from public.events
                 where kind = 'visit' and created_at >= since),
    'visits',   (select count(*) from public.events
                 where kind = 'visit' and created_at >= since),
    'taps',     (select count(*) from public.events
                 where kind not in ('visit', 'view', 'sponsor_view', 'sponsor_click') and created_at >= since),
    'daily',    (select coalesce(json_agg(d order by d.day), '[]'::json) from (
                   select (created_at at time zone 'America/Indiana/Indianapolis')::date as day,
                          count(distinct visitor) as visitors
                   from public.events
                   where kind = 'visit' and created_at >= since
                   group by 1) d)
  );
end;
$$;

-- Sponsor banner numbers, admins only.
drop function if exists public.sponsor_stats(int);
create function public.sponsor_stats(n_days int default 30)
returns table (sponsor_id uuid, views bigint, clicks bigint)
language sql stable security definer set search_path = public as $$
  select s.id,
         count(e.id) filter (where e.kind = 'sponsor_view'),
         count(e.id) filter (where e.kind = 'sponsor_click')
  from public.sponsors s
  left join public.events e
    on e.sponsor_id = s.id
   and e.created_at >= now() - make_interval(days => greatest(1, least(n_days, 366)))
  where public.is_admin()
  group by s.id
$$;

revoke execute on function public.sponsor_stats(int) from public, anon;
grant execute on function public.sponsor_stats(int) to authenticated;
revoke execute on function public.business_stats(int) from public, anon;
revoke execute on function public.site_stats(int) from public, anon;
grant execute on function public.business_stats(int) to authenticated;
grant execute on function public.site_stats(int) to authenticated;

-- ---------- Coordinator profiles & plans ----------
-- A coordinator's public page (like a Facebook page for their markets),
-- plus their plan: paid event credits and/or a monthly subscription.

create table if not exists public.app_settings (
  key   text primary key,
  value jsonb not null
);
insert into public.app_settings (key, value) values ('charge_coordinators', 'true')
on conflict (key) do nothing;
-- Each coordinator's first events are free; after that they need a plan.
insert into public.app_settings (key, value) values ('free_events', '2')
on conflict (key) do nothing;

alter table public.app_settings enable row level security;
drop policy if exists "anyone reads settings" on public.app_settings;
create policy "anyone reads settings" on public.app_settings for select to anon, authenticated using (true);
drop policy if exists "admins change settings" on public.app_settings;
create policy "admins change settings" on public.app_settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.app_settings from anon, authenticated;
grant select on public.app_settings to anon, authenticated;
grant update on public.app_settings to authenticated;

create table if not exists public.coordinators (
  id                 uuid primary key default gen_random_uuid(),
  owner_email        text unique,
  status             text not null default 'active' check (status in ('active', 'hidden')),
  name               text not null check (length(trim(name)) > 0),
  bio                text check (bio is null or length(bio) <= 2000),
  town               text,
  facebook           text,
  instagram          text,
  website            text,
  logo_url           text,
  cover_url          text,
  event_credits      int not null default 0 check (event_credits >= 0),
  subscription_until timestamptz,
  events_created     int not null default 0,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- Coordinators edit their profile; only admins change status, credits,
-- subscription or ownership.
create or replace function public.protect_coordinator_fields()
returns trigger language plpgsql set search_path = public as $$
declare
  privileged boolean := current_user not in ('anon', 'authenticated') or public.is_admin();
begin
  if tg_op = 'INSERT' then
    if not privileged then
      new.owner_email := public.current_email();
      new.status := 'active';
      new.event_credits := 0;
      new.subscription_until := null;
      new.events_created := 0;
    end if;
    new.created_at := now();
  else
    new.id := old.id;
    new.created_at := old.created_at;
    if not privileged then
      new.owner_email := old.owner_email;
      new.status := old.status;
      new.event_credits := old.event_credits;
      new.subscription_until := old.subscription_until;
      new.events_created := old.events_created;
    end if;
  end if;
  new.owner_email := nullif(lower(trim(new.owner_email)), '');
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists coordinators_protect on public.coordinators;
create trigger coordinators_protect
  before insert or update on public.coordinators
  for each row execute function public.protect_coordinator_fields();

alter table public.coordinators enable row level security;

drop policy if exists "owners and admins read coordinator profiles" on public.coordinators;
create policy "owners and admins read coordinator profiles" on public.coordinators
  for select to authenticated using (lower(owner_email) = public.current_email() or public.is_admin());
drop policy if exists "signed-in users create a coordinator profile" on public.coordinators;
create policy "signed-in users create a coordinator profile" on public.coordinators
  for insert to authenticated with check (public.current_email() <> '');
drop policy if exists "owners and admins update coordinator profiles" on public.coordinators;
create policy "owners and admins update coordinator profiles" on public.coordinators
  for update to authenticated
  using (lower(owner_email) = public.current_email() or public.is_admin())
  with check (lower(owner_email) = public.current_email() or public.is_admin());
drop policy if exists "admins delete coordinator profiles" on public.coordinators;
create policy "admins delete coordinator profiles" on public.coordinators
  for delete to authenticated using (public.is_admin());

revoke all on public.coordinators from anon;
grant select, insert, update, delete on public.coordinators to authenticated;

drop view if exists public.public_coordinators;
create view public.public_coordinators as
  select id, name, bio, town, facebook, instagram, website, logo_url, cover_url
  from public.coordinators
  where status = 'active';
grant select on public.public_coordinators to anon, authenticated;

-- Called when a coordinator submits a new event: free for their first
-- events, then needs the monthly plan (or a credit an admin added), unless
-- charging is turned off. Runs as the database owner
-- so it can update the protected plan fields.
create or replace function public.claim_event_slot()
returns text language plpgsql security definer set search_path = public as $$
declare
  c        public.coordinators;
  charging boolean;
  free_n   int;
begin
  select * into c from public.coordinators where lower(owner_email) = public.current_email();
  if not found then
    raise exception 'COORDINATOR_PROFILE_REQUIRED: Set up your coordinator profile before creating an event.';
  end if;
  if c.status = 'hidden' then
    raise exception 'COORDINATOR_PAUSED: Your coordinator account is paused. Please contact us.';
  end if;
  charging := coalesce((select (value #>> '{}')::boolean from public.app_settings
                        where key = 'charge_coordinators'), true);
  free_n := coalesce((select (value #>> '{}')::int from public.app_settings
                      where key = 'free_events'), 0);
  update public.coordinators set events_created = events_created + 1 where id = c.id;
  if not charging then
    return 'free';
  end if;
  if c.events_created < free_n then
    return 'free_trial';
  end if;
  if c.subscription_until is not null and c.subscription_until > now() then
    return 'subscription';
  end if;
  if c.event_credits > 0 then
    update public.coordinators set event_credits = event_credits - 1 where id = c.id;
    return 'credit';
  end if;
  raise exception 'PAYMENT_REQUIRED: Your free events are used up. Start the monthly plan to create more events.';
end;
$$;

revoke execute on function public.claim_event_slot() from public, anon;
grant execute on function public.claim_event_slot() to authenticated;

-- ---------- Events & markets ----------
-- Coordinators list events (table "markets"; "events" holds visitor stats) (approved by an admin before they're public).
-- Vendors apply with one of their business listings; coordinators accept,
-- waitlist or decline, and can invite directory businesses to apply.

create table if not exists public.markets (
  id                uuid primary key default gen_random_uuid(),
  status            text not null default 'pending'
                    check (status in ('pending', 'approved', 'hidden')),
  coordinator_email text,            -- who manages it; never shown publicly
  title             text not null check (length(trim(title)) > 0),
  description       text,
  start_date        date not null,
  end_date          date,
  hours             text,
  location_name     text,
  address           text,
  town              text,
  county            text,
  vendor_fee        text,
  spots             int check (spots is null or spots >= 0),
  deadline          date,            -- last day to apply
  looking_for       text,            -- kinds of vendors wanted
  food_vendors      boolean not null default true,
  accepting         boolean not null default true,
  facebook          text,            -- event page link
  cover_url         text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

alter table public.markets add column if not exists billing text;  -- free / free_trial / credit / subscription
-- Paid event advertising: shown first and on the directory home page until this date
alter table public.markets add column if not exists featured_until timestamptz;

create index if not exists markets_coordinator_idx on public.markets (lower(coordinator_email));
create index if not exists markets_start_idx on public.markets (start_date);

create or replace function public.local_today()
returns date language sql stable as $$
  select (now() at time zone 'America/Indiana/Indianapolis')::date
$$;

create or replace function public.is_event_coordinator(p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.markets e
                 where e.id = p_event and lower(e.coordinator_email) = public.current_email())
$$;

create or replace function public.owns_business(p_business uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.businesses b
                 where b.id = p_business and lower(b.owner_email) = public.current_email())
$$;

create or replace function public.business_is_live(p_business uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.businesses b where b.id = p_business and b.status = 'approved')
$$;

-- Open for applications: approved, accepting, not past the deadline or the event
create or replace function public.event_open(p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.markets e
                 where e.id = p_event and e.status = 'approved' and e.accepting
                   and (e.deadline is null or e.deadline >= public.local_today())
                   and coalesce(e.end_date, e.start_date) >= public.local_today())
$$;

create or replace function public.protect_event_fields()
returns trigger language plpgsql set search_path = public as $$
declare
  privileged boolean := current_user not in ('anon', 'authenticated') or public.is_admin();
begin
  if tg_op = 'INSERT' then
    if not privileged then
      new.status := 'pending';
      new.coordinator_email := public.current_email();
      new.billing := public.claim_event_slot();
      new.featured_until := null;
    end if;
    new.created_at := now();
  else
    if not privileged then
      new.status := old.status;
      new.coordinator_email := old.coordinator_email;
      new.billing := old.billing;
      new.featured_until := old.featured_until;
    end if;
    new.id := old.id;
    new.created_at := old.created_at;
  end if;
  new.coordinator_email := nullif(lower(trim(new.coordinator_email)), '');
  if new.end_date is not null and new.end_date < new.start_date then
    new.end_date := new.start_date;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists markets_protect on public.markets;
create trigger markets_protect
  before insert or update on public.markets
  for each row execute function public.protect_event_fields();

alter table public.markets enable row level security;

drop policy if exists "coordinators and admins read events" on public.markets;
create policy "coordinators and admins read events" on public.markets
  for select to authenticated
  using (lower(coordinator_email) = public.current_email() or public.is_admin());

drop policy if exists "signed-in users create events" on public.markets;
create policy "signed-in users create events" on public.markets
  for insert to authenticated with check (public.current_email() <> '');

drop policy if exists "coordinators and admins update events" on public.markets;
create policy "coordinators and admins update events" on public.markets
  for update to authenticated
  using (lower(coordinator_email) = public.current_email() or public.is_admin())
  with check (lower(coordinator_email) = public.current_email() or public.is_admin());

drop policy if exists "coordinators and admins delete events" on public.markets;
create policy "coordinators and admins delete events" on public.markets
  for delete to authenticated
  using (lower(coordinator_email) = public.current_email() or public.is_admin());

revoke all on public.markets from anon;
grant select, insert, update, delete on public.markets to authenticated;

-- Public list: approved events that haven't ended. No coordinator email.
drop view if exists public.upcoming_events;
create view public.upcoming_events as
  select m.id, m.title, m.description, m.start_date, m.end_date, m.hours, m.location_name,
         m.address, m.town, m.county, m.vendor_fee, m.spots, m.deadline, m.looking_for,
         m.food_vendors, m.facebook, m.cover_url, m.updated_at,
         public.event_open(m.id) as open_for_applications,
         c.id as host_id, c.name as host_name, c.logo_url as host_logo,
         coalesce(m.featured_until > now(), false) as featured
  from public.markets m
  left join public.coordinators c
    on lower(c.owner_email) = lower(m.coordinator_email) and c.status = 'active'
  where m.status = 'approved'
    and coalesce(m.end_date, m.start_date) >= public.local_today();

grant select on public.upcoming_events to anon, authenticated;

-- Vendor applications
create table if not exists public.applications (
  id               uuid primary key default gen_random_uuid(),
  event_id         uuid not null references public.markets (id) on delete cascade,
  business_id      uuid not null references public.businesses (id) on delete cascade,
  applicant_email  text,
  products         text check (products is null or length(products) <= 1000),
  message          text check (message is null or length(message) <= 2000),
  sells_food       boolean not null default false,
  permit_status    text check (permit_status is null or permit_status in ('have', 'applying', 'unsure', 'not_needed')),
  needs_power      boolean not null default false,
  status           text not null default 'pending'
                   check (status in ('pending', 'accepted', 'waitlist', 'declined', 'withdrawn')),
  coordinator_note text check (coordinator_note is null or length(coordinator_note) <= 1000),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (event_id, business_id)
);

alter table public.applications add column if not exists permit_doc text;  -- path in the private permit-docs bucket

create index if not exists applications_event_idx on public.applications (event_id);
create index if not exists applications_applicant_idx on public.applications (lower(applicant_email));

-- Applicants edit their answers and can withdraw (or re-apply after
-- withdrawing). Coordinators set the status and a note. Nobody can move
-- an application to a different event or business.
create or replace function public.protect_application_fields()
returns trigger language plpgsql set search_path = public as $$
declare
  privileged   boolean := current_user not in ('anon', 'authenticated') or public.is_admin();
  coord        boolean;
  is_applicant boolean;
begin
  if tg_op = 'INSERT' then
    if not privileged then
      new.applicant_email := public.current_email();
      new.status := 'pending';
      new.coordinator_note := null;
    end if;
    new.created_at := now();
    new.updated_at := now();
    return new;
  end if;

  new.id := old.id;
  new.event_id := old.event_id;
  new.business_id := old.business_id;
  new.created_at := old.created_at;
  if not privileged then
    new.applicant_email := old.applicant_email;
    coord := public.is_event_coordinator(old.event_id);
    is_applicant := lower(old.applicant_email) = public.current_email();
    if not coord then
      new.coordinator_note := old.coordinator_note;
    end if;
    if not is_applicant then
      new.products := old.products;
      new.message := old.message;
      new.sells_food := old.sells_food;
      new.permit_status := old.permit_status;
      new.needs_power := old.needs_power;
      new.permit_doc := old.permit_doc;
    end if;
    if new.status is distinct from old.status then
      if coord and old.status <> 'withdrawn'
         and new.status in ('pending', 'accepted', 'waitlist', 'declined') then
        null;  -- coordinator decision
      elsif is_applicant and (new.status = 'withdrawn'
            or (old.status = 'withdrawn' and new.status = 'pending')) then
        null;  -- applicant withdraws or re-applies
      else
        new.status := old.status;
      end if;
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists applications_protect on public.applications;
create trigger applications_protect
  before insert or update on public.applications
  for each row execute function public.protect_application_fields();

alter table public.applications enable row level security;

drop policy if exists "applicants coordinators admins read applications" on public.applications;
create policy "applicants coordinators admins read applications" on public.applications
  for select to authenticated
  using (lower(applicant_email) = public.current_email()
         or public.is_event_coordinator(event_id) or public.is_admin());

drop policy if exists "owners apply to open events" on public.applications;
create policy "owners apply to open events" on public.applications
  for insert to authenticated
  with check (public.owns_business(business_id) and public.event_open(event_id));

drop policy if exists "applicants coordinators admins update applications" on public.applications;
create policy "applicants coordinators admins update applications" on public.applications
  for update to authenticated
  using (lower(applicant_email) = public.current_email()
         or public.is_event_coordinator(event_id) or public.is_admin());

drop policy if exists "admins delete applications" on public.applications;
create policy "admins delete applications" on public.applications
  for delete to authenticated using (public.is_admin());

revoke all on public.applications from anon;
grant select, insert, update, delete on public.applications to authenticated;

-- Invitations from coordinators to directory businesses
create table if not exists public.invitations (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.markets (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  created_at  timestamptz not null default now(),
  unique (event_id, business_id)
);

alter table public.invitations enable row level security;

drop policy if exists "coordinators invite live businesses" on public.invitations;
create policy "coordinators invite live businesses" on public.invitations
  for insert to authenticated
  with check (public.is_event_coordinator(event_id) and public.event_open(event_id)
              and public.business_is_live(business_id));

drop policy if exists "coordinators owners admins read invitations" on public.invitations;
create policy "coordinators owners admins read invitations" on public.invitations
  for select to authenticated
  using (public.is_event_coordinator(event_id) or public.owns_business(business_id) or public.is_admin());

drop policy if exists "coordinators admins delete invitations" on public.invitations;
create policy "coordinators admins delete invitations" on public.invitations
  for delete to authenticated
  using (public.is_event_coordinator(event_id) or public.is_admin());

revoke all on public.invitations from anon;
grant select, insert, delete on public.invitations to authenticated;

-- Coordinator's view of applications, with the vendor's listing details
drop function if exists public.event_applications(uuid);
create function public.event_applications(p_event uuid)
returns table (id uuid, status text, products text, message text, sells_food boolean,
               permit_status text, needs_power boolean, coordinator_note text,
               applicant_email text, created_at timestamptz, business_id uuid,
               business_name text, category text, town text, facebook text,
               phone text, logo_url text, permit_doc text)
language sql stable security definer set search_path = public as $$
  select a.id, a.status, a.products, a.message, a.sells_food, a.permit_status,
         a.needs_power, a.coordinator_note, a.applicant_email, a.created_at,
         b.id, b.name, b.category, b.town, b.facebook, b.phone, b.logo_url, a.permit_doc
  from public.applications a
  join public.businesses b on b.id = a.business_id
  where a.event_id = p_event
    and (public.is_event_coordinator(p_event) or public.is_admin())
  order by a.created_at
$$;

-- A vendor's own applications, with event details
drop function if exists public.my_applications();
create function public.my_applications()
returns table (id uuid, event_id uuid, status text, coordinator_note text, products text,
               message text, sells_food boolean, permit_status text, needs_power boolean,
               created_at timestamptz, business_id uuid, business_name text,
               event_title text, start_date date, end_date date, town text, county text,
               event_open boolean, permit_doc text, host_id uuid, host_name text)
language sql stable security definer set search_path = public as $$
  select a.id, a.event_id, a.status, a.coordinator_note, a.products, a.message,
         a.sells_food, a.permit_status, a.needs_power, a.created_at,
         b.id, b.name, e.title, e.start_date, e.end_date, e.town, e.county,
         public.event_open(e.id), a.permit_doc, c.id, c.name
  from public.applications a
  join public.businesses b on b.id = a.business_id
  join public.markets e on e.id = a.event_id
  left join public.coordinators c
    on lower(c.owner_email) = lower(e.coordinator_email) and c.status = 'active'
  where lower(a.applicant_email) = public.current_email()
  order by e.start_date
$$;

-- Invitations to a vendor's businesses for events still open, not yet applied to
drop function if exists public.my_invitations();
create function public.my_invitations()
returns table (id uuid, event_id uuid, business_id uuid, business_name text,
               event_title text, start_date date, end_date date, town text, deadline date)
language sql stable security definer set search_path = public as $$
  select i.id, i.event_id, b.id, b.name, e.title, e.start_date, e.end_date, e.town, e.deadline
  from public.invitations i
  join public.businesses b on b.id = i.business_id
  join public.markets e on e.id = i.event_id
  where lower(b.owner_email) = public.current_email()
    and public.event_open(e.id)
    and not exists (select 1 from public.applications a
                    where a.event_id = i.event_id and a.business_id = i.business_id)
  order by e.start_date
$$;

-- Application counts per event, for coordinators' and admins' lists
drop function if exists public.event_application_counts();
create function public.event_application_counts()
returns table (event_id uuid, pending bigint, accepted bigint, total bigint)
language sql stable security definer set search_path = public as $$
  select a.event_id,
         count(*) filter (where a.status = 'pending'),
         count(*) filter (where a.status = 'accepted'),
         count(*) filter (where a.status <> 'withdrawn')
  from public.applications a
  where public.is_event_coordinator(a.event_id) or public.is_admin()
  group by a.event_id
$$;

grant execute on function public.local_today() to anon, authenticated;
grant execute on function public.event_open(uuid) to anon, authenticated;
revoke execute on function public.is_event_coordinator(uuid) from public, anon;
revoke execute on function public.owns_business(uuid) from public, anon;
revoke execute on function public.business_is_live(uuid) from public, anon;
grant execute on function public.business_is_live(uuid) to authenticated;
grant execute on function public.is_event_coordinator(uuid) to authenticated;
grant execute on function public.owns_business(uuid) to authenticated;
revoke execute on function public.event_applications(uuid) from public, anon;
revoke execute on function public.my_applications() from public, anon;
revoke execute on function public.my_invitations() from public, anon;
revoke execute on function public.event_application_counts() from public, anon;
grant execute on function public.event_applications(uuid) to authenticated;
grant execute on function public.my_applications() to authenticated;
grant execute on function public.my_invitations() to authenticated;
grant execute on function public.event_application_counts() to authenticated;

-- ---------- Messages ----------
-- Direct messages (coordinator <-> vendor) and one group chat per event for
-- its accepted vendors. The tables are locked: everything goes through the
-- functions below, so people only see conversations they're in, and never
-- each other's email addresses.

create table if not exists public.conversations (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('direct', 'event')),
  event_id   uuid references public.markets (id) on delete cascade,
  label      text,
  created_by text,
  created_at timestamptz not null default now(),
  last_at    timestamptz not null default now()
);
create unique index if not exists conversations_one_group_per_event
  on public.conversations (event_id) where kind = 'event';

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  email           text not null,
  last_read_at    timestamptz not null default now(),
  joined_at       timestamptz not null default now(),
  primary key (conversation_id, email)
);
create index if not exists conversation_members_email_idx on public.conversation_members (email);

create table if not exists public.messages (
  id              bigint generated always as identity primary key,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_email    text not null,
  sender_name     text not null,
  body            text not null check (length(trim(body)) between 1 and 4000),
  created_at      timestamptz not null default now()
);
create index if not exists messages_conversation_idx on public.messages (conversation_id, id);

alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
revoke all on public.conversations, public.conversation_members, public.messages from anon, authenticated;

-- The name people see: coordinator profile, else business name, never an email.
create or replace function public.display_name_for(p_email text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select c.name from public.coordinators c
      where lower(c.owner_email) = lower(p_email) and c.status = 'active'),
    (select b.name from public.businesses b
      where lower(b.owner_email) = lower(p_email)
      order by (b.status = 'approved') desc, b.created_at limit 1),
    case when exists (select 1 from public.admins a where lower(a.email) = lower(p_email))
         then 'Directory team' else 'Member' end)
$$;

create or replace function public.is_member(p_conv uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.conversation_members m
                 where m.conversation_id = p_conv and m.email = public.current_email())
$$;

create or replace function public.direct_chat_with(p_other text, p_label text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me    text := public.current_email();
  other text := lower(trim(p_other));
  v     uuid;
begin
  if me = '' then raise exception 'Please sign in.'; end if;
  if other is null or other = '' then raise exception 'This person can''t receive messages yet.'; end if;
  if other = me then raise exception 'That''s you!'; end if;
  select c.id into v from public.conversations c
   where c.kind = 'direct'
     and exists (select 1 from public.conversation_members m where m.conversation_id = c.id and m.email = me)
     and exists (select 1 from public.conversation_members m where m.conversation_id = c.id and m.email = other)
   limit 1;
  if v is null then
    insert into public.conversations (kind, label, created_by) values ('direct', p_label, me) returning id into v;
    insert into public.conversation_members (conversation_id, email) values (v, me), (v, other);
  end if;
  return v;
end;
$$;

-- Coordinators (and admins) message a vendor: any live business, or any
-- business that applied to one of their events.
create or replace function public.start_chat_with_business(p_business uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  b public.businesses;
begin
  if not (public.is_admin() or exists (select 1 from public.coordinators c
          where lower(c.owner_email) = public.current_email() and c.status = 'active')) then
    raise exception 'Set up your coordinator profile to message vendors.';
  end if;
  select * into b from public.businesses where id = p_business;
  if not found then raise exception 'Business not found.'; end if;
  if b.status <> 'approved' and not public.is_admin() and not exists (
       select 1 from public.applications a join public.markets m on m.id = a.event_id
        where a.business_id = b.id and lower(m.coordinator_email) = public.current_email()) then
    raise exception 'This business isn''t in the directory yet.';
  end if;
  return public.direct_chat_with(b.owner_email, b.name);
end;
$$;

-- Anyone signed in can message a coordinator.
create or replace function public.start_chat_with_coordinator(p_coordinator uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  c public.coordinators;
begin
  select * into c from public.coordinators where id = p_coordinator and status = 'active';
  if not found then raise exception 'Coordinator not found.'; end if;
  return public.direct_chat_with(c.owner_email, c.name);
end;
$$;

-- Keep an event's group chat to the coordinator plus accepted vendors.
create or replace function public.sync_event_group(p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  conv  uuid;
  coord text;
begin
  select id into conv from public.conversations where kind = 'event' and event_id = p_event;
  if conv is null then return; end if;
  select lower(coordinator_email) into coord from public.markets where id = p_event;
  insert into public.conversation_members (conversation_id, email)
    select conv, e from (
      select coord as e where coord is not null
      union
      select lower(a.applicant_email) from public.applications a
       where a.event_id = p_event and a.status = 'accepted' and a.applicant_email is not null) x
  on conflict do nothing;
  delete from public.conversation_members m
   where m.conversation_id = conv
     and m.email is distinct from coord
     and not exists (select 1 from public.applications a
                      where a.event_id = p_event and a.status = 'accepted'
                        and lower(a.applicant_email) = m.email);
end;
$$;

create or replace function public.event_group_chat(p_event uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  conv uuid;
  t    text;
begin
  if not (public.is_event_coordinator(p_event) or public.is_admin()) then
    raise exception 'Only the event coordinator can open the vendor group.';
  end if;
  select id into conv from public.conversations where kind = 'event' and event_id = p_event;
  if conv is null then
    select title into t from public.markets where id = p_event;
    insert into public.conversations (kind, event_id, label, created_by)
      values ('event', p_event, t, public.current_email()) returning id into conv;
  end if;
  perform public.sync_event_group(p_event);
  return conv;
end;
$$;

create or replace function public.applications_sync_group()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.sync_event_group(new.event_id);
  return null;
end;
$$;
drop trigger if exists applications_group_sync on public.applications;
create trigger applications_group_sync
  after insert or update of status on public.applications
  for each row execute function public.applications_sync_group();

drop function if exists public.my_conversations();
create function public.my_conversations()
returns table (id uuid, kind text, event_id uuid, title text, last_body text,
               last_sender text, last_at timestamptz, unread bigint, members int)
language sql stable security definer set search_path = public as $$
  select c.id, c.kind, c.event_id,
         case when c.kind = 'event' then coalesce(c.label, 'Event') || ' · vendor group'
              else coalesce((select public.display_name_for(o.email) from public.conversation_members o
                              where o.conversation_id = c.id and o.email <> me.email limit 1), 'Conversation')
         end,
         (select left(m.body, 140) from public.messages m where m.conversation_id = c.id order by m.id desc limit 1),
         (select m.sender_name from public.messages m where m.conversation_id = c.id order by m.id desc limit 1),
         c.last_at,
         (select count(*) from public.messages m
           where m.conversation_id = c.id and m.created_at > me.last_read_at and m.sender_email <> me.email),
         (select count(*)::int from public.conversation_members x where x.conversation_id = c.id)
  from public.conversations c
  join public.conversation_members me on me.conversation_id = c.id and me.email = public.current_email()
  order by c.last_at desc
$$;

drop function if exists public.conversation_messages(uuid, bigint);
create function public.conversation_messages(p_conv uuid, p_after bigint default 0)
returns table (id bigint, sender_name text, mine boolean, body text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select * from (
    select m.id, m.sender_name, m.sender_email = public.current_email(), m.body, m.created_at
    from public.messages m
    where m.conversation_id = p_conv and m.id > coalesce(p_after, 0) and public.is_member(p_conv)
    order by m.id desc
    limit 300) x
  order by x.id
$$;

create or replace function public.send_message(p_conv uuid, p_body text)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  me text := public.current_email();
  v  bigint;
begin
  if not public.is_member(p_conv) then raise exception 'You''re not part of this conversation.'; end if;
  if p_body is null or length(trim(p_body)) = 0 then raise exception 'Message is empty.'; end if;
  insert into public.messages (conversation_id, sender_email, sender_name, body)
    values (p_conv, me, public.display_name_for(me), left(trim(p_body), 4000)) returning id into v;
  update public.conversations set last_at = now() where id = p_conv;
  update public.conversation_members set last_read_at = now() where conversation_id = p_conv and email = me;
  return v;
end;
$$;

create or replace function public.mark_conversation_read(p_conv uuid)
returns void language sql security definer set search_path = public as $$
  update public.conversation_members set last_read_at = now()
   where conversation_id = p_conv and email = public.current_email()
$$;

create or replace function public.unread_total()
returns bigint language sql stable security definer set search_path = public as $$
  select count(*) from public.messages m
  join public.conversation_members me on me.conversation_id = m.conversation_id and me.email = public.current_email()
  where m.created_at > me.last_read_at and m.sender_email <> me.email
$$;

revoke execute on function public.display_name_for(text) from public, anon, authenticated;
revoke execute on function public.direct_chat_with(text, text) from public, anon, authenticated;
revoke execute on function public.sync_event_group(uuid) from public, anon, authenticated;
revoke execute on function public.applications_sync_group() from public, anon, authenticated;
revoke execute on function public.is_member(uuid) from public, anon;
revoke execute on function public.start_chat_with_business(uuid) from public, anon;
revoke execute on function public.start_chat_with_coordinator(uuid) from public, anon;
revoke execute on function public.event_group_chat(uuid) from public, anon;
revoke execute on function public.my_conversations() from public, anon;
revoke execute on function public.conversation_messages(uuid, bigint) from public, anon;
revoke execute on function public.send_message(uuid, text) from public, anon;
revoke execute on function public.mark_conversation_read(uuid) from public, anon;
revoke execute on function public.unread_total() from public, anon;
grant execute on function public.is_member(uuid) to authenticated;
grant execute on function public.start_chat_with_business(uuid) to authenticated;
grant execute on function public.start_chat_with_coordinator(uuid) to authenticated;
grant execute on function public.event_group_chat(uuid) to authenticated;
grant execute on function public.my_conversations() to authenticated;
grant execute on function public.conversation_messages(uuid, bigint) to authenticated;
grant execute on function public.send_message(uuid, text) to authenticated;
grant execute on function public.mark_conversation_read(uuid) to authenticated;
grant execute on function public.unread_total() to authenticated;

-- ---------- Food permit documents (private) ----------
-- Vendors upload their permit for an application; only they and that
-- event's coordinator (and admins) can open it.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('permit-docs', 'permit-docs', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.can_view_permit_doc(p_path text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.applications a
     where a.permit_doc = p_path
       and (public.is_event_coordinator(a.event_id) or lower(a.applicant_email) = public.current_email()))
$$;
revoke execute on function public.can_view_permit_doc(text) from public, anon;
grant execute on function public.can_view_permit_doc(text) to authenticated;

drop policy if exists "vendors upload own permit docs" on storage.objects;
create policy "vendors upload own permit docs" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'permit-docs' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "permit docs for vendor and coordinator" on storage.objects;
create policy "permit docs for vendor and coordinator" on storage.objects
  for select to authenticated
  using (bucket_id = 'permit-docs'
         and ((storage.foldername(name))[1] = auth.uid()::text or public.can_view_permit_doc(name)));

-- ---------- Email notifications ----------
-- Things that happen on the site add an email to this outbox. The
-- "send-emails" Edge Function (supabase/functions/send-emails) sends them
-- through Gmail every minute; see SETUP-EMAIL.md. "{{site}}" in a message
-- is replaced with the website address when it's sent.

create table if not exists public.email_outbox (
  id              bigint generated always as identity primary key,
  to_email        text not null,
  kind            text not null,             -- message / update / admin / test
  subject         text not null,
  body            text not null,
  conversation_id uuid references public.conversations (id) on delete cascade,
  status          text not null default 'pending'
                  check (status in ('pending', 'sending', 'sent', 'skipped', 'failed')),
  attempts        int not null default 0,
  last_error      text,
  created_at      timestamptz not null default now(),
  send_after      timestamptz not null default now(),
  claimed_at      timestamptz,
  sent_at         timestamptz
);
create index if not exists email_outbox_due_idx on public.email_outbox (status, send_after);
alter table public.email_outbox enable row level security;
revoke all on public.email_outbox from anon, authenticated;

-- Each person's choices (no row = everything on)
create table if not exists public.email_prefs (
  email    text primary key,
  messages boolean not null default true,
  updates  boolean not null default true
);
alter table public.email_prefs enable row level security;
drop policy if exists "people manage their own email settings" on public.email_prefs;
create policy "people manage their own email settings" on public.email_prefs
  for all to authenticated
  using (email = public.current_email()) with check (email = public.current_email());
revoke all on public.email_prefs from anon;
grant select, insert, update on public.email_prefs to authenticated;

create or replace function public.queue_email(p_to text, p_kind text, p_subject text, p_body text,
                                              p_delay interval default interval '0 minutes',
                                              p_conv uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  to_addr text := lower(trim(coalesce(p_to, '')));
begin
  if to_addr = '' or position('@' in to_addr) = 0 then return; end if;
  if p_kind = 'message' and exists (select 1 from public.email_prefs where email = to_addr and not messages) then return; end if;
  if p_kind in ('update', 'admin') and exists (select 1 from public.email_prefs where email = to_addr and not updates) then return; end if;
  -- At most one waiting email per conversation per person
  if p_conv is not null and exists (select 1 from public.email_outbox
       where to_email = to_addr and conversation_id = p_conv and status = 'pending') then return; end if;
  insert into public.email_outbox (to_email, kind, subject, body, conversation_id, send_after)
    values (to_addr, p_kind, left(p_subject, 200), p_body, p_conv, now() + p_delay);
end;
$$;

create or replace function public.queue_admin_email(p_subject text, p_body text)
returns void language sql security definer set search_path = public as $$
  select public.queue_email(a.email, 'admin', p_subject, p_body) from public.admins a
$$;

-- New message: tell the other people in the conversation (after 3 minutes,
-- and only if they haven't read it by then)
create or replace function public.notify_new_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  c public.conversations;
  m record;
begin
  select * into c from public.conversations where id = new.conversation_id;
  for m in select email from public.conversation_members
            where conversation_id = new.conversation_id and email <> new.sender_email loop
    perform public.queue_email(m.email, 'message',
      case when c.kind = 'event' then 'New message in the ' || coalesce(c.label, 'event') || ' vendor group'
           else 'New message from ' || new.sender_name end,
      new.sender_name || ' wrote:' || E'\n\n' || left(new.body, 500) ||
        case when length(new.body) > 500 then '…' else '' end ||
      E'\n\nReply here: {{site}}account.html',
      interval '3 minutes', new.conversation_id);
  end loop;
  return null;
end;
$$;
drop trigger if exists messages_notify on public.messages;
create trigger messages_notify after insert on public.messages
  for each row execute function public.notify_new_message();

-- Vendor applications
create or replace function public.notify_application()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  ev  public.markets;
  biz text;
begin
  select * into ev from public.markets where id = new.event_id;
  select name into biz from public.businesses where id = new.business_id;
  if tg_op = 'INSERT' then
    perform public.queue_email(ev.coordinator_email, 'update',
      'New vendor application: ' || biz,
      biz || ' applied to be a vendor at ' || ev.title || '.' || E'\n\n' ||
      'Selling: ' || coalesce(new.products, '') || E'\n\n' ||
      'Review applications: {{site}}account.html');
  elsif new.status is distinct from old.status then
    if new.status in ('accepted', 'waitlist', 'declined') then
      perform public.queue_email(new.applicant_email, 'update',
        case new.status when 'accepted' then 'You''re in! ' || biz || ' was accepted to ' || ev.title
                        when 'waitlist' then biz || ' is on the waitlist for ' || ev.title
                        else 'Update on your application to ' || ev.title end,
        case new.status when 'accepted' then 'Great news! ' || biz || ' was accepted as a vendor at ' || ev.title || '.'
                        when 'waitlist' then biz || ' is on the waitlist for ' || ev.title || '. The coordinator will let you know if a spot opens up.'
                        else 'Your application for ' || biz || ' to ' || ev.title || ' wasn''t accepted this time.' end ||
        case when coalesce(new.coordinator_note, '') <> '' then E'\n\nNote from the coordinator: ' || new.coordinator_note else '' end ||
        E'\n\nSee details: {{site}}account.html');
    elsif new.status = 'withdrawn' then
      perform public.queue_email(ev.coordinator_email, 'update',
        biz || ' withdrew from ' || ev.title,
        biz || ' withdrew their vendor application to ' || ev.title || '.' || E'\n\n{{site}}account.html');
    elsif new.status = 'pending' and old.status = 'withdrawn' then
      perform public.queue_email(ev.coordinator_email, 'update',
        biz || ' re-applied to ' || ev.title,
        biz || ' re-applied to be a vendor at ' || ev.title || '.' || E'\n\nReview applications: {{site}}account.html');
    end if;
  end if;
  return null;
end;
$$;
drop trigger if exists applications_notify on public.applications;
create trigger applications_notify after insert or update of status on public.applications
  for each row execute function public.notify_application();

-- Invitations
create or replace function public.notify_invitation()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  ev   public.markets;
  b    public.businesses;
  host text;
begin
  select * into ev from public.markets where id = new.event_id;
  select * into b from public.businesses where id = new.business_id;
  host := coalesce((select name from public.coordinators where lower(owner_email) = lower(ev.coordinator_email)), 'An event coordinator');
  perform public.queue_email(b.owner_email, 'update',
    'You''re invited to be a vendor at ' || ev.title,
    host || ' invited ' || b.name || ' to be a vendor at ' || ev.title ||
    ' (' || to_char(ev.start_date, 'Mon FMDD, YYYY') || coalesce(', ' || ev.town, '') || ').' ||
    E'\n\nSee the details and apply: {{site}}account.html?apply=' || ev.id);
  return null;
end;
$$;
drop trigger if exists invitations_notify on public.invitations;
create trigger invitations_notify after insert on public.invitations
  for each row execute function public.notify_invitation();

-- Listings: tell admins about new ones; tell owners when they go live
create or replace function public.notify_business()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.status = 'pending' then
    perform public.queue_admin_email('New listing waiting for review: ' || new.name,
      new.name || coalesce(' (' || new.category || ', ' || new.town || ')', '') || ' asked to be listed.' ||
      E'\n\nReview it: {{site}}account.html');
  elsif tg_op = 'UPDATE' and new.status = 'approved' and old.status is distinct from 'approved' then
    perform public.queue_email(new.owner_email, 'update', new.name || ' is live on the directory!',
      'Your listing for ' || new.name || ' is now live.' || E'\n\nSee it: {{site}}' ||
      E'\n\nYou can update your photos, hours and prices anytime: {{site}}account.html');
  end if;
  return null;
end;
$$;
drop trigger if exists businesses_notify on public.businesses;
create trigger businesses_notify after insert or update of status on public.businesses
  for each row execute function public.notify_business();

-- Events: tell admins about new ones; tell coordinators when they're approved
create or replace function public.notify_event()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.status = 'pending' then
    perform public.queue_admin_email('New event waiting for review: ' || new.title,
      new.title || ' (' || to_char(new.start_date, 'Mon FMDD, YYYY') || coalesce(', ' || new.town, '') || ') was submitted.' ||
      E'\n\nReview it: {{site}}account.html');
  elsif tg_op = 'UPDATE' and new.status = 'approved' and old.status is distinct from 'approved' then
    perform public.queue_email(new.coordinator_email, 'update', new.title || ' is live!',
      'Your event ' || new.title || ' is approved and on the Events page. Vendors can apply now.' ||
      E'\n\nSee it: {{site}}events.html#event-' || new.id ||
      E'\n\nInvite vendors and manage applications: {{site}}account.html');
  end if;
  return null;
end;
$$;
drop trigger if exists markets_notify on public.markets;
create trigger markets_notify after insert or update of status on public.markets
  for each row execute function public.notify_event();

-- Advertising and coordinator inquiries
create or replace function public.notify_inquiry()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.queue_admin_email('New inquiry from ' || new.name || coalesce(' (' || new.business || ')', ''),
    new.name || coalesce(' from ' || new.business, '') || ' sent an inquiry.' || E'\n\n' ||
    'Contact: ' || new.contact || E'\n' ||
    coalesce('Message: ' || new.message || E'\n', '') ||
    E'\nSee it: {{site}}account.html');
  return null;
end;
$$;
drop trigger if exists inquiries_notify on public.inquiries;
create trigger inquiries_notify after insert on public.inquiries
  for each row execute function public.notify_inquiry();

-- Used by the send-emails Edge Function (service role only)
create or replace function public.claim_due_emails(p_limit int default 20)
returns table (id bigint, to_email text, subject text, body text)
language plpgsql security definer set search_path = public as $$
begin
  -- Message emails the person has already read in the meantime
  update public.email_outbox o set status = 'skipped', sent_at = now()
   where o.status = 'pending' and o.conversation_id is not null and o.send_after <= now()
     and exists (select 1 from public.conversation_members m
                  where m.conversation_id = o.conversation_id and m.email = o.to_email
                    and m.last_read_at >= o.created_at);
  -- Tidy up old history
  delete from public.email_outbox where status in ('sent', 'skipped') and created_at < now() - interval '60 days';

  return query
  update public.email_outbox o
     set status = 'sending', attempts = o.attempts + 1, claimed_at = now()
   where o.id in (select x.id from public.email_outbox x
                   where x.send_after <= now() and x.attempts < 5
                     and (x.status = 'pending' or (x.status = 'sending' and x.claimed_at < now() - interval '10 minutes'))
                   order by x.id limit greatest(1, least(p_limit, 50))
                   for update skip locked)
  returning o.id, o.to_email, o.subject, o.body;
end;
$$;

create or replace function public.mark_email_result(p_id bigint, p_error text default null)
returns void language sql security definer set search_path = public as $$
  update public.email_outbox
     set status = case when p_error is null then 'sent' when attempts >= 5 then 'failed' else 'pending' end,
         sent_at = case when p_error is null then now() else null end,
         last_error = p_error,
         send_after = case when p_error is null then send_after else now() + (attempts * interval '5 minutes') end
   where id = p_id
$$;

-- Admin: is email working?
create or replace function public.email_status()
returns json language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  return json_build_object(
    'sent_7d',   (select count(*) from public.email_outbox where status = 'sent' and sent_at > now() - interval '7 days'),
    'waiting',   (select count(*) from public.email_outbox where status in ('pending', 'sending')),
    'failed',    (select count(*) from public.email_outbox where status = 'failed' and created_at > now() - interval '7 days'),
    'last_sent', (select max(sent_at) from public.email_outbox where status = 'sent'),
    'last_error', (select last_error from public.email_outbox where last_error is not null order by id desc limit 1),
    'oldest_waiting', (select min(created_at) from public.email_outbox where status = 'pending' and send_after <= now())
  );
end;
$$;

create or replace function public.queue_test_email()
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  insert into public.email_outbox (to_email, kind, subject, body)
    values (public.current_email(), 'test', 'Test email from your directory ✅',
            'Email notifications are working! People will now get emails about new messages, vendor applications and other updates.' ||
            E'\n\n{{site}}account.html');
end;
$$;

revoke execute on function public.queue_email(text, text, text, text, interval, uuid) from public, anon, authenticated;
revoke execute on function public.queue_admin_email(text, text) from public, anon, authenticated;
revoke execute on function public.claim_due_emails(int) from public, anon, authenticated;
revoke execute on function public.mark_email_result(bigint, text) from public, anon, authenticated;
revoke execute on function public.email_status() from public, anon;
revoke execute on function public.queue_test_email() from public, anon;
grant execute on function public.email_status() to authenticated;
grant execute on function public.queue_test_email() to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.claim_due_emails(int) to service_role;
    grant execute on function public.mark_email_result(bigint, text) to service_role;
  end if;
end $$;

-- ---------- Party requests ----------
-- Anyone signed in can plan a private party (birthday, shower, ...), pick
-- vendors who accept party bookings, and send one request to all of them.
-- Each vendor gets the request in a private conversation with the host,
-- plus an email. Requests are never public. Everything goes through the
-- functions below.

create table if not exists public.party_requests (
  id          uuid primary key default gen_random_uuid(),
  host_email  text not null,
  host_name   text not null check (length(trim(host_name)) between 1 and 80),
  occasion    text not null check (length(trim(occasion)) between 1 and 60),
  event_date  date not null,
  event_time  text check (event_time is null or length(event_time) <= 60),
  town        text not null check (length(trim(town)) between 1 and 80),
  guests      int check (guests is null or guests between 1 and 5000),
  budget      text check (budget is null or length(budget) <= 80),
  details     text check (details is null or length(details) <= 2000),
  status      text not null default 'open' check (status in ('open', 'closed', 'cancelled')),
  created_at  timestamptz not null default now()
);
create index if not exists party_requests_host_idx on public.party_requests (host_email);

create table if not exists public.party_request_vendors (
  id              uuid primary key default gen_random_uuid(),
  request_id      uuid not null references public.party_requests (id) on delete cascade,
  business_id     uuid not null references public.businesses (id) on delete cascade,
  status          text not null default 'sent' check (status in ('sent', 'interested', 'declined', 'booked')),
  conversation_id uuid references public.conversations (id) on delete set null,
  updated_at      timestamptz not null default now(),
  unique (request_id, business_id)
);

alter table public.party_requests enable row level security;
alter table public.party_request_vendors enable row level security;
revoke all on public.party_requests, public.party_request_vendors from anon, authenticated;

-- Party hosts without a business or coordinator page show by the name
-- they gave on their request.
create or replace function public.display_name_for(p_email text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select c.name from public.coordinators c
      where lower(c.owner_email) = lower(p_email) and c.status = 'active'),
    (select b.name from public.businesses b
      where lower(b.owner_email) = lower(p_email)
      order by (b.status = 'approved') desc, b.created_at limit 1),
    (select r.host_name from public.party_requests r
      where r.host_email = lower(p_email) order by r.created_at desc limit 1),
    case when exists (select 1 from public.admins a where lower(a.email) = lower(p_email))
         then 'Directory team' else 'Member' end)
$$;

create or replace function public.send_party_request(p_request jsonb, p_businesses uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me      text := public.current_email();
  req     public.party_requests;
  b       public.businesses;
  conv    uuid;
  summary text;
  n       int := 0;
begin
  if me = '' then raise exception 'Please sign in.'; end if;
  if p_businesses is null or array_length(p_businesses, 1) is null then
    raise exception 'Pick at least one vendor.';
  end if;
  if array_length(p_businesses, 1) > 15 then
    raise exception 'You can send a request to up to 15 vendors at a time.';
  end if;
  if (select count(*) from public.party_requests
       where host_email = me and created_at > now() - interval '1 day') >= 5 then
    raise exception 'You''ve sent a lot of requests today. Please try again tomorrow.';
  end if;
  if (p_request ->> 'event_date')::date < public.local_today() then
    raise exception 'The party date is in the past.';
  end if;

  insert into public.party_requests (host_email, host_name, occasion, event_date, event_time, town, guests, budget, details)
  values (me,
          trim(p_request ->> 'host_name'),
          trim(p_request ->> 'occasion'),
          (p_request ->> 'event_date')::date,
          nullif(trim(p_request ->> 'event_time'), ''),
          trim(p_request ->> 'town'),
          nullif(p_request ->> 'guests', '')::int,
          nullif(trim(p_request ->> 'budget'), ''),
          nullif(trim(p_request ->> 'details'), ''))
  returning * into req;

  summary := '🎉 Party request: ' || req.occasion || E'\n' ||
             '📅 ' || to_char(req.event_date, 'Dy, Mon FMDD, YYYY') || coalesce(' · ' || req.event_time, '') || E'\n' ||
             '📍 ' || req.town ||
             coalesce(E'\n👥 About ' || req.guests || ' guests', '') ||
             coalesce(E'\n💵 Budget: ' || req.budget, '') ||
             coalesce(E'\n\n' || req.details, '') ||
             E'\n\nAre you available? Reply here, or tap Interested / Decline in your account.';

  for b in select * from public.businesses
            where id = any(p_businesses) and status = 'approved' and party_vendor
              and owner_email is not null and lower(owner_email) <> me loop
    conv := public.direct_chat_with(b.owner_email, b.name);
    insert into public.party_request_vendors (request_id, business_id, conversation_id)
      values (req.id, b.id, conv) on conflict do nothing;
    insert into public.messages (conversation_id, sender_email, sender_name, body)
      values (conv, me, req.host_name, summary);
    update public.conversations set last_at = now() where id = conv;
    update public.conversation_members set last_read_at = now() where conversation_id = conv and email = me;
    -- One clear email instead of the generic "new message" one
    delete from public.email_outbox
     where conversation_id = conv and to_email = lower(b.owner_email) and status = 'pending';
    perform public.queue_email(b.owner_email, 'update',
      'New party request for ' || b.name || ': ' || req.occasion,
      req.host_name || ' would like to book ' || b.name || '.' || E'\n\n' || summary ||
      E'\n\nRespond here: {{site}}account.html');
    n := n + 1;
  end loop;

  if n = 0 then
    raise exception 'None of those vendors are taking party requests right now.';
  end if;
  return req.id;
end;
$$;

-- The host's requests, one row per vendor
drop function if exists public.my_party_requests();
create function public.my_party_requests()
returns table (request_id uuid, occasion text, event_date date, event_time text, town text,
               guests int, budget text, details text, request_status text, created_at timestamptz,
               row_id uuid, business_id uuid, business_name text, category text, logo_url text,
               vendor_status text, conversation_id uuid)
language sql stable security definer set search_path = public as $$
  select r.id, r.occasion, r.event_date, r.event_time, r.town, r.guests, r.budget, r.details,
         r.status, r.created_at, v.id, b.id, b.name, b.category, b.logo_url, v.status, v.conversation_id
  from public.party_requests r
  join public.party_request_vendors v on v.request_id = r.id
  join public.businesses b on b.id = v.business_id
  where r.host_email = public.current_email()
  order by r.event_date, r.created_at, b.name
$$;

-- Requests sent to the vendor's businesses
drop function if exists public.party_requests_for_me();
create function public.party_requests_for_me()
returns table (row_id uuid, business_name text, vendor_status text, conversation_id uuid,
               host_name text, occasion text, event_date date, event_time text, town text,
               guests int, budget text, details text, request_status text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select v.id, b.name, v.status, v.conversation_id, r.host_name, r.occasion, r.event_date,
         r.event_time, r.town, r.guests, r.budget, r.details, r.status, r.created_at
  from public.party_request_vendors v
  join public.party_requests r on r.id = v.request_id
  join public.businesses b on b.id = v.business_id
  where lower(b.owner_email) = public.current_email()
  order by r.event_date, r.created_at
$$;

-- Vendor: interested / declined.  Host: booked.  Each side gets an email.
create or replace function public.set_party_vendor_status(p_row uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v public.party_request_vendors;
  r public.party_requests;
  b public.businesses;
  me text := public.current_email();
begin
  select * into v from public.party_request_vendors where id = p_row;
  if not found then raise exception 'Request not found.'; end if;
  select * into r from public.party_requests where id = v.request_id;
  select * into b from public.businesses where id = v.business_id;

  if lower(b.owner_email) = me and p_status in ('interested', 'declined') then
    update public.party_request_vendors set status = p_status, updated_at = now() where id = p_row;
    perform public.queue_email(r.host_email, 'update',
      b.name || case p_status when 'interested' then ' is interested in your ' else ' can''t make your ' end || r.occasion,
      case p_status
        when 'interested' then b.name || ' is interested in your ' || r.occasion || ' on ' || to_char(r.event_date, 'Mon FMDD') || '. Message them to work out the details.'
        else b.name || ' isn''t available for your ' || r.occasion || ' on ' || to_char(r.event_date, 'Mon FMDD') || '.' end ||
      E'\n\n{{site}}account.html');
  elsif r.host_email = me and p_status in ('booked', 'interested') and v.status <> 'declined' then
    update public.party_request_vendors set status = p_status, updated_at = now() where id = p_row;
    if p_status = 'booked' then
      perform public.queue_email(b.owner_email, 'update',
        '🎉 You''re booked: ' || r.occasion || ' on ' || to_char(r.event_date, 'Mon FMDD'),
        r.host_name || ' booked ' || b.name || ' for their ' || r.occasion || ' on ' ||
        to_char(r.event_date, 'Dy, Mon FMDD, YYYY') || ' in ' || r.town || '.' || E'\n\n{{site}}account.html');
    end if;
  else
    raise exception 'You can''t change this request.';
  end if;
end;
$$;

create or replace function public.cancel_party_request(p_request uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  r public.party_requests;
  b record;
begin
  select * into r from public.party_requests where id = p_request and host_email = public.current_email();
  if not found then raise exception 'Request not found.'; end if;
  update public.party_requests set status = 'cancelled' where id = r.id;
  for b in select bz.owner_email, bz.name from public.party_request_vendors v
             join public.businesses bz on bz.id = v.business_id
            where v.request_id = r.id and v.status <> 'declined' loop
    perform public.queue_email(b.owner_email, 'update',
      'Party request cancelled: ' || r.occasion || ' on ' || to_char(r.event_date, 'Mon FMDD'),
      r.host_name || ' cancelled their ' || r.occasion || ' request for ' || to_char(r.event_date, 'Mon FMDD') || '. No action needed.');
  end loop;
end;
$$;

revoke execute on function public.send_party_request(jsonb, uuid[]) from public, anon;
revoke execute on function public.my_party_requests() from public, anon;
revoke execute on function public.party_requests_for_me() from public, anon;
revoke execute on function public.set_party_vendor_status(uuid, text) from public, anon;
revoke execute on function public.cancel_party_request(uuid) from public, anon;
grant execute on function public.send_party_request(jsonb, uuid[]) to authenticated;
grant execute on function public.my_party_requests() to authenticated;
grant execute on function public.party_requests_for_me() to authenticated;
grant execute on function public.set_party_vendor_status(uuid, text) to authenticated;
grant execute on function public.cancel_party_request(uuid) to authenticated;
revoke execute on function public.display_name_for(text) from public, anon, authenticated;

-- ---------- Photo storage ----------
-- Public bucket; each signed-in user may only upload into their own folder.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('business-photos', 'business-photos', true, 5242880,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = true,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "users upload to own folder" on storage.objects;
create policy "users upload to own folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'business-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "users manage own photos" on storage.objects;
create policy "users manage own photos" on storage.objects
  for delete to authenticated
  using (bucket_id = 'business-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------- First listing ----------

insert into public.businesses (status, name, category, description, town, facebook)
select 'approved', 'The Mad Batter', 'Food & Drink',
       'Fresh, whimsical lemonades with edible glitter, boba, and candy.',
       'New Paris', 'https://www.facebook.com/profile.php?id=61561729977770'
where not exists (select 1 from public.businesses where name = 'The Mad Batter');

-- ---------- Finish ----------
-- Tell the website API to pick up new tables and columns right away.
notify pgrst, 'reload schema';
