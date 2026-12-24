-- Incident and safety reports (IMP-033): injury/exposure, near miss, property damage and
-- tool/equipment damage, filed from the crew app and followed up in the admin.
--
-- APPLY BEFORE the code goes live. Until it is applied, the report form says reporting isn't
-- switched on yet and the rest of the crew app and admin work as before.
--
-- Additive only. Private health, insurance and official-report details live in their own
-- table (incident_private), which the API only reads for the owner, and photos live in their
-- own private bucket. Only the server (service role) can touch any of it.

create table if not exists public.incident_reports (
  id uuid primary key default gen_random_uuid(),
  number integer generated always as identity unique,          -- the "incident ID" people quote
  client_key uuid not null unique,                             -- made on the phone: a re-sent report is saved once
  reported_by uuid not null references public.staff (id),
  booking_id uuid references public.bookings (id) on delete set null,
  types text[] not null
    check (cardinality(types) > 0
      and types <@ array['injury', 'near_miss', 'property_damage', 'tool_damage']::text[]),
  occurred_at timestamptz not null,
  location text not null,
  task text,
  equipment text,                                              -- tool / product involved, exact model if known
  description text not null,
  people text,                                                 -- people involved and witnesses
  immediate_actions text,
  told text,                                                   -- who has been told so far, and when
  emergency_called boolean not null default false,
  out_of_use text not null default 'na' check (out_of_use in ('yes', 'no', 'na')),

  -- follow-up (manager / owner)
  status text not null default 'new' check (status in ('new', 'reviewing', 'closed')),
  severity text check (severity in ('S1', 'S2', 'S3', 'S4')),
  instructions_used text,
  root_cause text,
  restriction text,
  corrective_actions text,
  responsible text,
  follow_up_on date,
  return_criteria text,
  closure_evidence text,
  closed_at timestamptz,
  closed_by uuid references public.staff (id),
  version integer not null default 1,                          -- stops two reviewers overwriting each other
  alerted_at timestamptz,                                      -- when the alert email to the owner went out
  owner_read_at timestamptz,                                   -- owner has read it; cleared when the reporter adds something
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_incident_reports_status on public.incident_reports (status, created_at desc);
create index if not exists idx_incident_reports_reported_by on public.incident_reports (reported_by, created_at desc);
create index if not exists idx_incident_reports_booking on public.incident_reports (booking_id);
create index if not exists idx_incident_reports_closed_by on public.incident_reports (closed_by);

-- Owner-only details. The reporter fills in the first three; the owner keeps the rest.
create table if not exists public.incident_private (
  incident_id uuid primary key references public.incident_reports (id) on delete restrict,
  injured_person text,
  injury_details text,
  medical_care text check (medical_care in ('none', 'first_aid', 'doctor', 'hospital', 'unknown')),
  carrier_notified_on date,
  osha_status text check (osha_status in ('not_required', 'reported')),
  osha_reported_on date,
  claim_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.incident_photos (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references public.incident_reports (id) on delete restrict,
  staff_id uuid references public.staff (id),
  storage_path text not null unique,
  created_at timestamptz not null default now()
);
create index if not exists idx_incident_photos_incident on public.incident_photos (incident_id);
create index if not exists idx_incident_photos_staff on public.incident_photos (staff_id);

-- Everything added or changed after the first report; rows are only ever added.
create table if not exists public.incident_updates (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references public.incident_reports (id) on delete restrict,
  staff_id uuid references public.staff (id),
  author_name text,
  note text,
  changes jsonb not null default '{}'::jsonb,
  owner_only boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists idx_incident_updates_incident on public.incident_updates (incident_id, created_at);
create index if not exists idx_incident_updates_staff on public.incident_updates (staff_id);

alter table public.incident_reports enable row level security;
alter table public.incident_private enable row level security;
alter table public.incident_photos enable row level security;
alter table public.incident_updates enable row level security;
revoke all on public.incident_reports, public.incident_private, public.incident_photos, public.incident_updates from anon, authenticated;
grant select, insert, update on public.incident_reports, public.incident_private to service_role;
grant select, insert on public.incident_photos, public.incident_updates to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('incident-media', 'incident-media', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/heic'])
on conflict (id) do nothing;

-- To undo (only while there are no reports to keep): drop table public.incident_updates,
-- public.incident_photos, public.incident_private, public.incident_reports; then delete the
-- empty incident-media bucket in Storage.
