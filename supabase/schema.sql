-- Schema del database. Incollalo nello SQL Editor di Supabase ed esegui.

create table if not exists watch_listings (
  id          text primary key,
  source      text,
  ref         text,
  brand       text,
  price_eur   numeric,
  ends_at     timestamptz,
  updated_at  timestamptz not null default now(),
  payload     jsonb not null        -- oggetto annuncio normalizzato (vedi lib/normalize.js)
);

create index if not exists idx_wl_updated on watch_listings (updated_at desc);
create index if not exists idx_wl_ref     on watch_listings (ref);
create index if not exists idx_wl_brand   on watch_listings (brand);

-- Row Level Security: lettura pubblica, scrittura solo con la service key (server).
alter table watch_listings enable row level security;

drop policy if exists "public read" on watch_listings;
create policy "public read" on watch_listings
  for select using (true);
