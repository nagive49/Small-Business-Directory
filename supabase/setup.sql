-- =====================================================================
-- Elkhart County Small Business Directory — database setup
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
         coalesce(featured_until > now(), false) as featured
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
    end if;
    new.created_at := now();
  else
    if not privileged then
      new.status := old.status;
      new.coordinator_email := old.coordinator_email;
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
  select id, title, description, start_date, end_date, hours, location_name, address,
         town, county, vendor_fee, spots, deadline, looking_for, food_vendors,
         facebook, cover_url, updated_at,
         public.event_open(id) as open_for_applications
  from public.markets
  where status = 'approved'
    and coalesce(end_date, start_date) >= public.local_today();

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
               phone text, logo_url text)
language sql stable security definer set search_path = public as $$
  select a.id, a.status, a.products, a.message, a.sells_food, a.permit_status,
         a.needs_power, a.coordinator_note, a.applicant_email, a.created_at,
         b.id, b.name, b.category, b.town, b.facebook, b.phone, b.logo_url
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
               event_open boolean)
language sql stable security definer set search_path = public as $$
  select a.id, a.event_id, a.status, a.coordinator_note, a.products, a.message,
         a.sells_food, a.permit_status, a.needs_power, a.created_at,
         b.id, b.name, e.title, e.start_date, e.end_date, e.town, e.county,
         public.event_open(e.id)
  from public.applications a
  join public.businesses b on b.id = a.business_id
  join public.markets e on e.id = a.event_id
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
