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
