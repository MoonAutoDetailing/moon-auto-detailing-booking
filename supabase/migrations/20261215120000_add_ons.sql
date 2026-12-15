-- Booking add-ons (paint decon, carpet sections, spot removal, quotes, ...) and the
-- Paint Correction Quote visit.
--
-- Safe to apply before the code ships: every add-on and the quote-visit service are
-- seeded INACTIVE, and a CHECK keeps an add-on inactive until its minutes are set, so
-- nothing new shows to customers until minutes are entered in admin.
--
-- Pricing types
--   by_size     price_compact / price_midsized / price_oversized       minutes_<size>
--   flat        unit_price (any size)                                   minutes_<size>
--   per_unit    unit_price × quantity (spots, lights)                   minutes_per_unit × quantity
--   per_section unit_price × sections picked (sections jsonb)           minutes_per_unit × sections
--   quote       no price at booking; admin sets it later               minutes_<size>
-- eligible_services holds 'Category:level' strings, e.g. 'Exterior Detail:1'.

begin;

create table if not exists public.add_ons (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z0-9_]+$'),
  name text not null check (length(trim(name)) > 0),
  description text,
  side text not null check (side in ('exterior', 'interior')),
  pricing_type text not null check (pricing_type in ('by_size', 'flat', 'per_unit', 'per_section', 'quote')),
  price_compact numeric(10,2) check (price_compact is null or price_compact >= 0),
  price_midsized numeric(10,2) check (price_midsized is null or price_midsized >= 0),
  price_oversized numeric(10,2) check (price_oversized is null or price_oversized >= 0),
  unit_price numeric(10,2) check (unit_price is null or unit_price >= 0),
  unit_label text,
  max_quantity integer not null default 12 check (max_quantity between 1 and 50),
  sections jsonb not null default '[]'::jsonb,
  minutes_compact integer check (minutes_compact is null or minutes_compact >= 0),
  minutes_midsized integer check (minutes_midsized is null or minutes_midsized >= 0),
  minutes_oversized integer check (minutes_oversized is null or minutes_oversized >= 0),
  minutes_per_unit integer check (minutes_per_unit is null or minutes_per_unit >= 0),
  eligible_services text[] not null default '{}',
  requires_key text references public.add_ons(key) on update cascade on delete set null,
  starting_price boolean not null default false,
  photos_required boolean not null default false,
  photos_min integer not null default 0 check (photos_min between 0 and 10),
  photo_prompt text,
  active boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint add_ons_price_set check (
    (pricing_type = 'by_size' and price_compact is not null and price_midsized is not null and price_oversized is not null)
    or (pricing_type in ('flat', 'per_unit', 'per_section') and unit_price is not null)
    or pricing_type = 'quote'
  ),
  constraint add_ons_minutes_before_active check (
    active = false
    or (pricing_type in ('per_unit', 'per_section') and minutes_per_unit is not null)
    or (pricing_type in ('by_size', 'flat', 'quote')
        and minutes_compact is not null and minutes_midsized is not null and minutes_oversized is not null)
  )
);

create table if not exists public.booking_add_ons (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  add_on_id uuid references public.add_ons(id) on delete set null,
  add_on_key text not null,
  name text not null,
  pricing_type text not null,
  quantity integer not null default 1 check (quantity > 0),
  sections text[] not null default '{}',
  unit_price numeric(10,2),
  price numeric(10,2) check (price is null or price >= 0),      -- null = waiting on a quote
  starting_price boolean not null default false,
  minutes integer not null default 0 check (minutes >= 0),
  quote_note text,
  quoted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (booking_id, add_on_key)
);
create index if not exists booking_add_ons_booking_idx on public.booking_add_ons (booking_id);

-- Photos the customer uploads with the request (spot removal, pet hair, mold, scratches,
-- paint correction quote). Files live in the private job-media bucket under requests/.
create table if not exists public.booking_photos (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  add_on_key text not null,
  storage_path text not null unique,
  created_at timestamptz not null default now()
);
create index if not exists booking_photos_booking_idx on public.booking_photos (booking_id);

-- Snapshot on the booking so every reader (calendar, emails, crew app, bookkeeping,
-- reschedule) gets the add-on money and time without re-deriving it.
alter table public.bookings
  add column if not exists add_ons_total numeric(10,2) not null default 0 check (add_ons_total >= 0),
  add column if not exists add_ons_minutes integer not null default 0 check (add_ons_minutes >= 0),
  add column if not exists add_ons_quote_pending boolean not null default false;

-- Server-only tables: the booking page and admin read them through /api.
alter table public.add_ons enable row level security;
alter table public.booking_add_ons enable row level security;
alter table public.booking_photos enable row level security;

-- Paint Correction Quote: free visit (travel fee only), bookable on its own.
alter table public.services drop constraint if exists services_category_check;
alter table public.services add constraint services_category_check
  check (category = any (array['Interior Detail', 'Exterior Detail', 'Combined Package', 'Monthly Detail', 'Paint Correction Quote']));

insert into public.services (category, level)
select 'Paint Correction Quote', 1
where not exists (select 1 from public.services where category = 'Paint Correction Quote');

-- duration_minutes must be > 0; 30 is a placeholder. Stays inactive until the real
-- visit length is set in admin.
insert into public.service_variants (service_id, vehicle_size, price, duration_minutes, active)
select s.id, v.size, 0, 30, false
from public.services s
cross join (values ('compact'), ('midsized'), ('oversized')) as v(size)
where s.category = 'Paint Correction Quote'
  and not exists (
    select 1 from public.service_variants sv where sv.service_id = s.id and sv.vehicle_size = v.size
  );

-- Seed the catalog (all inactive; minutes come later).
insert into public.add_ons
  (key, name, description, side, pricing_type, price_compact, price_midsized, price_oversized,
   unit_price, unit_label, sections, eligible_services, requires_key, starting_price,
   photos_required, photos_min, photo_prompt, sort_order)
values
  ('paint_decon', 'Paint decontamination', 'Clay bar and iron removal. Pulls bonded grime out of the paint so the sealant bonds better and lasts longer.',
   'exterior', 'by_size', 50, 60, 70, null, null, '[]',
   '{"Exterior Detail:1","Combined Package:1"}', null, false, false, 0, null, 10),
  ('hand_wax', 'Hand wax', 'Applied by hand over freshly decontaminated paint. Requires paint decontamination.',
   'exterior', 'by_size', 35, 45, 55, null, null, '[]',
   '{"Exterior Detail:1","Combined Package:1"}', null, false, false, 0, null, 20),
  ('undercarriage', 'Undercarriage cleaning', 'Rinse and degrease underneath to clear salt and road grime.',
   'exterior', 'flat', null, null, null, 20, null, '[]',
   '{"Exterior Detail:1","Combined Package:1"}', null, false, false, 0, null, 30),
  ('engine_bay', 'Engine bay detail', 'Degrease, clean and dress the engine bay.',
   'exterior', 'flat', null, null, null, 40, null, '[]',
   '{"Exterior Detail:1","Combined Package:1"}', null, false, false, 0, null, 40),
  ('headlight_restoration', 'Headlight restoration', 'Sand, polish and protect cloudy lights. Headlights, fog lights or taillights, priced per light.',
   'exterior', 'per_unit', null, null, null, 30, 'light', '[]',
   '{"Exterior Detail:1","Exterior Detail:2","Combined Package:1","Combined Package:2"}', null, false, false, 0, null, 50),
  ('scratch_removal', 'Scratch removal', 'For a few small scratches. Priced by quote from your photos.',
   'exterior', 'quote', null, null, null, null, null, '[]',
   '{"Exterior Detail:1","Exterior Detail:2","Combined Package:1","Combined Package:2"}', null, true, true, 1,
   'Take a close-up of each scratch, plus one photo from a few feet back so we can see where it is on the car.', 60),
  ('carpet_shampoo', 'Carpet shampoo & extraction', 'Deep shampoo and hot-water extraction, priced per section of carpet.',
   'interior', 'per_section', null, null, null, 25, 'section',
   '[{"key":"front_driver","label":"Front driver"},{"key":"front_passenger","label":"Front passenger"},{"key":"rear_driver","label":"Rear driver"},{"key":"rear_passenger","label":"Rear passenger"},{"key":"third_left","label":"3rd row left","sizes":["oversized"]},{"key":"third_right","label":"3rd row right","sizes":["oversized"]},{"key":"trunk","label":"Trunk"}]',
   '{"Interior Detail:1","Combined Package:1"}', null, false, false, 0, null, 110),
  ('seat_shampoo', 'Seat shampoo & extraction', 'Deep shampoo and hot-water extraction, priced per seat section.',
   'interior', 'per_section', null, null, null, 40, 'section',
   '[{"key":"front_driver","label":"Front driver"},{"key":"front_passenger","label":"Front passenger"},{"key":"rear_driver","label":"Rear driver"},{"key":"rear_passenger","label":"Rear passenger"},{"key":"third_left","label":"3rd row left","sizes":["oversized"]},{"key":"third_right","label":"3rd row right","sizes":["oversized"]}]',
   '{"Interior Detail:1","Combined Package:1"}', null, false, false, 0, null, 120),
  ('spot_removal', 'Spot removal', 'For a couple of small stains on seats or carpet, priced per spot. Bigger stains need a full shampoo.',
   'interior', 'per_unit', null, null, null, 10, 'spot', '[]',
   '{"Interior Detail:1","Combined Package:1"}', null, true, true, 1,
   'Take a close-up of each stain with something for scale (a coin or your finger) in the shot.', 130),
  ('pet_hair', 'Pet hair removal', 'Removal of embedded pet hair from carpet, seats and cargo areas.',
   'interior', 'by_size', 50, 60, 70, null, null, '[]',
   '{"Interior Detail:1","Interior Detail:2","Combined Package:1","Combined Package:2"}', null, true, true, 1,
   'Take a photo of the worst area, plus one wide shot of the seats or cargo area.', 140),
  ('odor_treatment', 'Odor treatment', 'Odor removal treatment. Priced by quote.',
   'interior', 'quote', null, null, null, null, null, '[]',
   '{"Interior Detail:1","Interior Detail:2","Combined Package:1","Combined Package:2"}', null, true, false, 0, null, 150),
  ('mold_removal', 'Mold removal', 'Mold cleanup and treatment. Priced by quote from your photos.',
   'interior', 'quote', null, null, null, null, null, '[]',
   '{"Interior Detail:1","Interior Detail:2","Combined Package:1","Combined Package:2"}', null, true, true, 1,
   'Take a close-up of each spot of mold, plus one wide shot of the area.', 160)
on conflict (key) do nothing;

update public.add_ons set requires_key = 'paint_decon' where key = 'hand_wax' and requires_key is null;

commit;
