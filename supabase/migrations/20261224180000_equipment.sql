-- Equipment register (IMP-053) and maintenance log (IMP-137).
--
-- Apply BEFORE the code ships: the Equipment screens read these tables. Additive only, and
-- it seeds nothing: equipment is entered in the admin, because this repository is public.
--
-- The rules that matter are held here as well as in api/_equipment.js:
--   * equipment_log is append-only. A mistake is fixed by a new entry that points at the
--     original (corrects_id); the original stays.
--   * Whether something may be used is worked out from the log. New equipment is on hold, and
--     only a 'release' entry clears a hold. A repair entry has no field that could.
--   * A maintenance interval can't be switched on until someone records which manual it was
--     checked against.

begin;

create table if not exists public.equipment (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  category text not null default 'Other',
  make_model text,
  serial_number text,
  location text,
  has_meter boolean not null default false,
  manual_ref text,
  use_limits text,
  notes text,
  retired_at timestamptz,
  retired_reason text,
  created_by uuid references public.staff (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- What has to be done and how often. initial_* is the first (break-in) service, every_* the
-- repeat. season_day ('MM-DD') is a yearly deadline, e.g. freeze preparation.
create table if not exists public.equipment_schedules (
  id uuid primary key default gen_random_uuid(),
  equipment_id uuid not null references public.equipment (id),
  task text not null check (length(trim(task)) > 0),
  initial_hours numeric(8, 1) check (initial_hours > 0),
  initial_days integer check (initial_days > 0),
  every_hours numeric(8, 1) check (every_hours > 0),
  every_days integer check (every_days > 0),
  season_day text check (season_day ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  start_on date not null,
  start_hours numeric(8, 1) check (start_hours >= 0),
  active boolean not null default false,
  manual_ref text,
  verified_by uuid references public.staff (id),
  verified_at timestamptz,
  removed_at timestamptz,
  created_by uuid references public.staff (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint equipment_schedules_has_interval check (
    every_hours is not null or every_days is not null or season_day is not null
  ),
  constraint equipment_schedules_verified_before_active check (
    active = false
    or (verified_at is not null and verified_by is not null and length(trim(coalesce(manual_ref, ''))) > 0)
  )
);
create index if not exists idx_equipment_schedules_equipment on public.equipment_schedules (equipment_id);

create table if not exists public.equipment_log (
  id uuid primary key default gen_random_uuid(),
  equipment_id uuid not null references public.equipment (id),
  kind text not null check (kind in ('service', 'defect', 'repair', 'reading', 'hold', 'release', 'close_defect')),
  entry_date date not null,
  staff_id uuid not null references public.staff (id),
  performed_by text,
  meter_hours numeric(8, 1) check (meter_hours >= 0),
  meter_replaced boolean not null default false, -- this reading is the first on a new or reset meter
  description text,
  action_taken text,
  parts text,
  notes text,
  receipt_path text,
  stops_use boolean not null default false,
  schedule_ids uuid[] not null default '{}',
  defect_id uuid references public.equipment_log (id),
  clears uuid[] not null default '{}',
  corrects_id uuid references public.equipment_log (id),
  correction_reason text,
  created_at timestamptz not null default clock_timestamp(),
  constraint equipment_log_only_release_clears check (cardinality(clears) = 0 or kind = 'release'),
  constraint equipment_log_release_has_evidence check (
    kind not in ('release', 'close_defect') or length(trim(coalesce(description, ''))) > 0
  ),
  constraint equipment_log_correction_has_reason check (
    corrects_id is null
    or (kind in ('service', 'defect', 'repair', 'reading') and length(trim(coalesce(correction_reason, ''))) > 0)
  )
);
create index if not exists idx_equipment_log_equipment on public.equipment_log (equipment_id, created_at);

create or replace function public.equipment_log_append_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'equipment_log is append-only: add a correction instead';
end;
$$;
drop trigger if exists equipment_log_append_only on public.equipment_log;
create trigger equipment_log_append_only
  before update or delete on public.equipment_log
  for each row execute function public.equipment_log_append_only();

-- Only the API (service role) touches these; no public key access.
alter table public.equipment enable row level security;
alter table public.equipment_schedules enable row level security;
alter table public.equipment_log enable row level security;
revoke all on public.equipment, public.equipment_schedules, public.equipment_log from anon, authenticated;
revoke execute on function public.equipment_log_append_only() from public, anon, authenticated;

commit;
