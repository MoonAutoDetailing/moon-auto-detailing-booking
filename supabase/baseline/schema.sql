-- Baseline schema for Moon Auto Detailing (public schema), generated from the live database's
-- catalog on 2026-12-17. Structure only: no data. Recreates every table, constraint, index, view,
-- RLS setting, policy, function, trigger and view grant that exists in production.
-- Earlier files in supabase/migrations describe how parts of this schema evolved; this file is the
-- complete starting point for a fresh database (e.g. the Preview/test project).

create extension if not exists btree_gist with schema public;


-- Tables
create table public.add_ons (
  id uuid default gen_random_uuid() not null,
  key text not null,
  name text not null,
  description text,
  side text not null,
  pricing_type text not null,
  price_compact numeric(10,2),
  price_midsized numeric(10,2),
  price_oversized numeric(10,2),
  unit_price numeric(10,2),
  unit_label text,
  max_quantity integer default 12 not null,
  sections jsonb default '[]'::jsonb not null,
  minutes_compact integer,
  minutes_midsized integer,
  minutes_oversized integer,
  minutes_per_unit integer,
  eligible_services text[] default '{}'::text[] not null,
  requires_key text,
  starting_price boolean default false not null,
  photos_required boolean default false not null,
  photos_min integer default 0 not null,
  photo_prompt text,
  active boolean default false not null,
  sort_order integer default 0 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table public.availability_overrides (
  id uuid default gen_random_uuid() not null,
  override_date date not null,
  mode text not null,
  scope text default 'full_day'::text not null,
  start_time time without time zone,
  end_time time without time zone,
  reason text,
  google_event_id text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  source text default 'manual'::text not null
);

create table public.booking_add_ons (
  id uuid default gen_random_uuid() not null,
  booking_id uuid not null,
  add_on_id uuid,
  add_on_key text not null,
  name text not null,
  pricing_type text not null,
  quantity integer default 1 not null,
  sections text[] default '{}'::text[] not null,
  unit_price numeric(10,2),
  price numeric(10,2),
  starting_price boolean default false not null,
  minutes integer default 0 not null,
  quote_note text,
  quoted_at timestamp with time zone,
  created_at timestamp with time zone default now() not null
);

create table public.booking_communications (
  id uuid default gen_random_uuid() not null,
  booking_id uuid,
  type text not null,
  status text default 'pending'::text not null,
  scheduled_for timestamp with time zone,
  sent_at timestamp with time zone,
  provider_message_id text,
  error_message text,
  created_at timestamp with time zone default now()
);

create table public.booking_photos (
  id uuid default gen_random_uuid() not null,
  booking_id uuid not null,
  add_on_key text not null,
  storage_path text not null,
  created_at timestamp with time zone default now() not null
);

create table public.booking_staff (
  booking_id uuid not null,
  staff_id uuid not null,
  created_at timestamp with time zone default now() not null
);

create table public.bookings (
  id uuid default gen_random_uuid() not null,
  customer_id uuid not null,
  vehicle_id uuid not null,
  service_variant_id uuid not null,
  service_address text not null,
  scheduled_start timestamp with time zone not null,
  scheduled_end timestamp with time zone not null,
  status text default 'pending'::text not null,
  created_at timestamp with time zone default now() not null,
  google_event_id text,
  rescheduled_from_booking_id uuid,
  reschedule_count integer default 0 not null,
  google_event_html_link text,
  manage_token uuid default gen_random_uuid(),
  travel_minutes integer,
  travel_fee numeric default 0,
  base_price numeric,
  total_price numeric,
  discount_code text,
  discount_percent numeric(5,2),
  discount_amount numeric(10,2),
  customer_notes text,
  reminder_48_sent_at timestamp with time zone,
  reminder_8_sent_at timestamp with time zone,
  job_flag text,
  crew_notes text,
  booked_by uuid,
  add_ons_total numeric(10,2) default 0 not null,
  add_ons_minutes integer default 0 not null,
  add_ons_quote_pending boolean default false not null
);

create table public.crm_automation_runs (
  id uuid default gen_random_uuid() not null,
  rule_key text not null,
  source_type text not null,
  source_id uuid not null,
  customer_id uuid,
  task_id uuid,
  created_at timestamp with time zone default now()
);

create table public.crm_customer_tags (
  id uuid default gen_random_uuid() not null,
  customer_id uuid,
  tag_id uuid,
  created_at timestamp with time zone default now()
);

create table public.crm_follow_up_tasks (
  id uuid default gen_random_uuid() not null,
  customer_id uuid,
  booking_id uuid,
  task_type text not null,
  due_at timestamp with time zone not null,
  priority text default 'medium'::text,
  status text default 'open'::text,
  notes text,
  completed_at timestamp with time zone,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

create table public.crm_notes (
  id uuid default gen_random_uuid() not null,
  customer_id uuid,
  note text not null,
  pinned boolean default false,
  created_by text default 'admin'::text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

create table public.crm_outbound_messages (
  id uuid default gen_random_uuid() not null,
  customer_id uuid,
  booking_id uuid,
  channel text default 'email'::text not null,
  provider text default 'resend'::text,
  provider_message_id text,
  direction text default 'outbound'::text,
  template_key text,
  subject text,
  body text not null,
  recipient_email text,
  recipient_phone text,
  status text default 'sent'::text,
  error_message text,
  sent_by text default 'admin'::text,
  sent_at timestamp with time zone default now(),
  created_at timestamp with time zone default now()
);

create table public.crm_outreach_logs (
  id uuid default gen_random_uuid() not null,
  customer_id uuid,
  booking_id uuid,
  contacted_at timestamp with time zone default now(),
  method text not null,
  outreach_type text,
  message_summary text,
  response_status text default 'no_response'::text,
  response_notes text,
  next_follow_up_at timestamp with time zone,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

create table public.crm_profiles (
  id uuid default gen_random_uuid() not null,
  customer_id uuid,
  company_name text,
  customer_type text default 'residential'::text,
  lifecycle_stage text default 'lead'::text,
  lead_source text,
  preferred_contact_method text default 'sms'::text,
  status text default 'active'::text,
  priority text default 'medium'::text,
  do_not_contact boolean default false,
  crm_notes text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

create table public.crm_tags (
  id uuid default gen_random_uuid() not null,
  name text not null,
  description text,
  created_at timestamp with time zone default now()
);

create table public.customers (
  id uuid not null,
  full_name text not null,
  email text,
  phone text,
  address text,
  created_at timestamp with time zone default now() not null,
  sms_opt_out boolean default false
);

create table public.discount_codes (
  id uuid default gen_random_uuid() not null,
  code text not null,
  code_normalized text not null,
  percent_off numeric(5,2) not null,
  starts_at timestamp with time zone not null,
  ends_at timestamp with time zone not null,
  is_disabled boolean default false not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table public.expense_reports (
  week_start date not null,
  week_end date not null,
  status text default 'approved'::text not null,
  expense_count integer default 0 not null,
  total numeric(10,2) default 0 not null,
  approved_by text,
  approved_at timestamp with time zone default now() not null
);

create table public.expenses (
  id uuid default gen_random_uuid() not null,
  expense_date date not null,
  vendor text not null,
  category text not null,
  expense_type text not null,
  description text,
  amount numeric(10,2) not null,
  payment_method text not null,
  receipt_saved boolean default false not null,
  notes text,
  created_at timestamp with time zone default now() not null,
  created_by text,
  receipt_path text,
  submitted_by_staff_id uuid,
  status text default 'approved'::text not null,
  reviewed_by text,
  reviewed_at timestamp with time zone,
  review_note text,
  reimburse boolean default false not null,
  reimbursed_at timestamp with time zone,
  payroll_run_id uuid,
  owner_reviewed_at timestamp with time zone,
  owner_reviewed_by text
);

create table public.geocode_cache (
  address_text text not null,
  lat double precision not null,
  lng double precision not null,
  created_at timestamp with time zone default now()
);

create table public.job_completions (
  booking_id uuid not null,
  started_at timestamp with time zone,
  started_by uuid,
  completed_at timestamp with time zone,
  completed_by uuid,
  checklist jsonb default '{}'::jsonb not null,
  notes text,
  updated_at timestamp with time zone default now() not null
);

create table public.job_payments (
  id uuid default gen_random_uuid() not null,
  booking_id uuid,
  amount_collected numeric(10,2) not null,
  tip_amount numeric(10,2) default 0 not null,
  payment_method text not null,
  notes text,
  recorded_at timestamp with time zone default now() not null,
  recorded_by text,
  total_collected numeric generated always as ((amount_collected + COALESCE(tip_amount, (0)::numeric))) stored
);

create table public.job_photos (
  id uuid default gen_random_uuid() not null,
  booking_id uuid not null,
  staff_id uuid,
  kind text not null,
  storage_path text not null,
  caption text,
  taken_at timestamp with time zone default now() not null,
  shot text
);

create table public.payroll_lines (
  id uuid default gen_random_uuid() not null,
  run_id uuid not null,
  staff_id uuid not null,
  hourly_rate numeric(10,2),
  regular_hours numeric(8,2) default 0 not null,
  overtime_hours numeric(8,2) default 0 not null,
  regular_pay numeric(10,2) default 0 not null,
  overtime_pay numeric(10,2) default 0 not null,
  tips numeric(10,2) default 0 not null,
  reimbursements numeric(10,2) default 0 not null,
  total numeric(10,2) default 0 not null,
  payment_method text,
  details jsonb default '{}'::jsonb not null,
  created_at timestamp with time zone default now() not null
);

create table public.payroll_runs (
  id uuid default gen_random_uuid() not null,
  week_start date not null,
  week_end date not null,
  status text default 'draft'::text not null,
  approved_by text,
  approved_at timestamp with time zone,
  paid_by text,
  paid_at timestamp with time zone,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  crew_approved_by text,
  crew_approved_at timestamp with time zone
);

create table public.service_checklists (
  id uuid default gen_random_uuid() not null,
  scope text not null,
  min_level smallint default 1 not null,
  step_order integer default 0 not null,
  text text not null,
  required boolean default true not null,
  active boolean default true not null,
  created_at timestamp with time zone default now() not null
);

create table public.service_variants (
  id uuid default gen_random_uuid() not null,
  service_id uuid not null,
  vehicle_size text not null,
  price numeric not null,
  duration_minutes integer not null,
  active boolean default true not null,
  created_at timestamp with time zone default now() not null
);

create table public.services (
  id uuid default gen_random_uuid() not null,
  category text not null,
  level smallint not null,
  created_at timestamp with time zone default now() not null
);

create table public.shifts (
  id uuid default gen_random_uuid() not null,
  staff_id uuid not null,
  shift_date date not null,
  start_time time without time zone not null,
  end_time time without time zone not null,
  notes text,
  published boolean default false not null,
  published_at timestamp with time zone,
  morning_email_sent_at timestamp with time zone,
  created_by text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table public.staff (
  id uuid default gen_random_uuid() not null,
  full_name text not null,
  email text not null,
  phone text,
  role text default 'employee'::text not null,
  hourly_rate numeric(10,2),
  password_hash text,
  pin_hash text,
  active boolean default true not null,
  must_change_password boolean default true not null,
  last_login_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  created_by uuid,
  reset_token_hash text,
  reset_expires_at timestamp with time zone
);

create table public.staff_availability (
  id uuid default gen_random_uuid() not null,
  staff_id uuid not null,
  weekday smallint,
  on_date date,
  available boolean not null,
  start_time time without time zone,
  end_time time without time zone,
  note text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table public.staffing_overrides (
  id uuid default gen_random_uuid() not null,
  override_date date not null,
  staffing_mode text default 'solo'::text not null,
  duration_multiplier numeric(6,3) default 1.0 not null,
  reason text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  solo_mode boolean default false not null,
  source text default 'manual'::text not null
);

create table public.subscription_cycle_audit (
  id uuid default gen_random_uuid() not null,
  subscription_id uuid,
  cycle_id uuid,
  booking_id uuid,
  action text not null,
  actor text default 'system'::text not null,
  before jsonb,
  after jsonb,
  notes text,
  created_at timestamp with time zone default now() not null
);

create table public.subscription_cycle_bookings (
  id uuid default gen_random_uuid() not null,
  cycle_id uuid not null,
  booking_id uuid not null,
  price_mode text not null,
  pushback_fee_applied boolean default false,
  pushback_fee_amount numeric,
  created_at timestamp with time zone default now(),
  released_at timestamp with time zone,
  admin_override boolean default false not null
);

create table public.subscription_cycles (
  id uuid default gen_random_uuid() not null,
  subscription_id uuid not null,
  cycle_index integer not null,
  status text default 'open'::text not null,
  window_start_date date not null,
  window_end_date date not null,
  pushback_used boolean default false,
  pushback_end_date date,
  free_pushback boolean default false,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  reminder_1_sent_at timestamp with time zone,
  reminder_2_sent_at timestamp with time zone,
  opens_on date,
  open_email_sent_at timestamp with time zone,
  missed_email_sent_at timestamp with time zone,
  missed_at timestamp with time zone,
  completed_at timestamp with time zone,
  resolved_by text
);

create table public.subscription_prices (
  id uuid default gen_random_uuid() not null,
  service_category text not null,
  frequency text not null,
  vehicle_size text not null,
  price integer not null,
  created_at timestamp with time zone default now()
);

create table public.subscriptions (
  id uuid default gen_random_uuid() not null,
  customer_id uuid not null,
  vehicle_id uuid not null,
  service_variant_id uuid not null,
  default_address text not null,
  frequency text not null,
  status text default 'pending_activation'::text not null,
  anchor_date date,
  activation_booking_id uuid,
  activation_completed_at timestamp with time zone,
  discount_reset_required boolean default false not null,
  completed_cycles_count integer default 0 not null,
  missed_cycles_count integer default 0 not null,
  vehicle_changed_since_anchor boolean default false not null,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  subscription_category text,
  anchor_index_base integer default 0 not null,
  pending_service_variant_id uuid,
  pending_frequency text
);

create table public.system_logs (
  id uuid default gen_random_uuid() not null,
  created_at timestamp with time zone default now(),
  type text not null,
  booking_id uuid,
  message text
);

create table public.time_entries (
  id uuid default gen_random_uuid() not null,
  staff_id uuid not null,
  clock_in_at timestamp with time zone not null,
  clock_out_at timestamp with time zone,
  in_lat double precision,
  in_lng double precision,
  in_accuracy_m double precision,
  in_distance_m double precision,
  in_site text,
  out_lat double precision,
  out_lng double precision,
  out_accuracy_m double precision,
  out_distance_m double precision,
  verify_method text not null,
  verified_by uuid,
  notes text,
  voided_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table public.time_entry_edits (
  id uuid default gen_random_uuid() not null,
  entry_id uuid not null,
  edited_by text not null,
  action text not null,
  before jsonb,
  after jsonb,
  reason text not null,
  created_at timestamp with time zone default now() not null
);

create table public.time_off_requests (
  id uuid default gen_random_uuid() not null,
  staff_id uuid not null,
  start_date date not null,
  end_date date not null,
  reason text,
  status text default 'pending'::text not null,
  reviewed_by text,
  reviewed_at timestamp with time zone,
  review_note text,
  created_at timestamp with time zone default now() not null
);

create table public.travel_cache (
  origin_lat double precision not null,
  origin_lng double precision not null,
  dest_lat double precision not null,
  dest_lng double precision not null,
  minutes_rounded integer not null,
  created_at timestamp with time zone default now()
);

create table public.vehicles (
  id uuid not null,
  customer_id uuid not null,
  vehicle_size text not null,
  vehicle_year integer,
  vehicle_make text,
  vehicle_model text,
  license_plate text,
  created_at timestamp with time zone default now() not null
);

create table public.waitlist (
  id uuid default gen_random_uuid() not null,
  full_name text not null,
  email text,
  phone text,
  interest text default 'maintenance_plan'::text not null,
  preferred_plan text,
  vehicle text,
  notes text,
  source text default 'booking_page'::text,
  contacted boolean default false not null,
  contacted_at timestamp with time zone,
  created_at timestamp with time zone default now()
);

-- Primary keys
alter table public.add_ons add constraint add_ons_pkey PRIMARY KEY (id);
alter table public.availability_overrides add constraint availability_overrides_pkey PRIMARY KEY (id);
alter table public.booking_add_ons add constraint booking_add_ons_pkey PRIMARY KEY (id);
alter table public.booking_communications add constraint booking_communications_pkey PRIMARY KEY (id);
alter table public.booking_photos add constraint booking_photos_pkey PRIMARY KEY (id);
alter table public.booking_staff add constraint booking_staff_pkey PRIMARY KEY (booking_id, staff_id);
alter table public.bookings add constraint bookings_pkey PRIMARY KEY (id);
alter table public.crm_automation_runs add constraint crm_automation_runs_pkey PRIMARY KEY (id);
alter table public.crm_customer_tags add constraint crm_customer_tags_pkey PRIMARY KEY (id);
alter table public.crm_follow_up_tasks add constraint crm_follow_up_tasks_pkey PRIMARY KEY (id);
alter table public.crm_notes add constraint crm_notes_pkey PRIMARY KEY (id);
alter table public.crm_outbound_messages add constraint crm_outbound_messages_pkey PRIMARY KEY (id);
alter table public.crm_outreach_logs add constraint crm_outreach_logs_pkey PRIMARY KEY (id);
alter table public.crm_profiles add constraint crm_profiles_pkey PRIMARY KEY (id);
alter table public.crm_tags add constraint crm_tags_pkey PRIMARY KEY (id);
alter table public.customers add constraint customers_pkey PRIMARY KEY (id);
alter table public.discount_codes add constraint discount_codes_pkey PRIMARY KEY (id);
alter table public.expense_reports add constraint expense_reports_pkey PRIMARY KEY (week_start);
alter table public.expenses add constraint expenses_pkey PRIMARY KEY (id);
alter table public.geocode_cache add constraint geocode_cache_pkey PRIMARY KEY (address_text);
alter table public.job_completions add constraint job_completions_pkey PRIMARY KEY (booking_id);
alter table public.job_payments add constraint job_payments_pkey PRIMARY KEY (id);
alter table public.job_photos add constraint job_photos_pkey PRIMARY KEY (id);
alter table public.payroll_lines add constraint payroll_lines_pkey PRIMARY KEY (id);
alter table public.payroll_runs add constraint payroll_runs_pkey PRIMARY KEY (id);
alter table public.service_checklists add constraint service_checklists_pkey PRIMARY KEY (id);
alter table public.service_variants add constraint service_variants_pkey PRIMARY KEY (id);
alter table public.services add constraint services_pkey PRIMARY KEY (id);
alter table public.shifts add constraint shifts_pkey PRIMARY KEY (id);
alter table public.staff add constraint staff_pkey PRIMARY KEY (id);
alter table public.staff_availability add constraint staff_availability_pkey PRIMARY KEY (id);
alter table public.staffing_overrides add constraint staffing_overrides_pkey PRIMARY KEY (id);
alter table public.subscription_cycle_audit add constraint subscription_cycle_audit_pkey PRIMARY KEY (id);
alter table public.subscription_cycle_bookings add constraint subscription_cycle_bookings_pkey PRIMARY KEY (id);
alter table public.subscription_cycles add constraint subscription_cycles_pkey PRIMARY KEY (id);
alter table public.subscription_prices add constraint subscription_prices_pkey PRIMARY KEY (id);
alter table public.subscriptions add constraint subscriptions_pkey PRIMARY KEY (id);
alter table public.system_logs add constraint system_logs_pkey PRIMARY KEY (id);
alter table public.time_entries add constraint time_entries_pkey PRIMARY KEY (id);
alter table public.time_entry_edits add constraint time_entry_edits_pkey PRIMARY KEY (id);
alter table public.time_off_requests add constraint time_off_requests_pkey PRIMARY KEY (id);
alter table public.vehicles add constraint vehicles_pkey PRIMARY KEY (id);
alter table public.waitlist add constraint waitlist_pkey PRIMARY KEY (id);

-- Unique constraints
alter table public.add_ons add constraint add_ons_key_key UNIQUE (key);
alter table public.booking_add_ons add constraint booking_add_ons_booking_id_add_on_key_key UNIQUE (booking_id, add_on_key);
alter table public.booking_photos add constraint booking_photos_storage_path_key UNIQUE (storage_path);
alter table public.crm_customer_tags add constraint crm_customer_tags_customer_id_tag_id_key UNIQUE (customer_id, tag_id);
alter table public.crm_profiles add constraint crm_profiles_customer_id_key UNIQUE (customer_id);
alter table public.crm_tags add constraint crm_tags_name_key UNIQUE (name);
alter table public.customers add constraint customers_email_unique UNIQUE (email);
alter table public.discount_codes add constraint discount_codes_code_normalized_unique UNIQUE (code_normalized);
alter table public.job_photos add constraint job_photos_storage_path_key UNIQUE (storage_path);
alter table public.payroll_lines add constraint payroll_lines_run_id_staff_id_key UNIQUE (run_id, staff_id);
alter table public.payroll_runs add constraint payroll_runs_week_start_key UNIQUE (week_start);
alter table public.service_variants add constraint service_variants_unique UNIQUE (service_id, vehicle_size);
alter table public.staffing_overrides add constraint staffing_overrides_override_date_key UNIQUE (override_date);
alter table public.subscription_cycles add constraint unique_cycle_per_subscription UNIQUE (subscription_id, cycle_index);
alter table public.subscription_prices add constraint unique_plan UNIQUE (service_category, frequency, vehicle_size);
alter table public.travel_cache add constraint travel_cache_unique UNIQUE (origin_lat, origin_lng, dest_lat, dest_lng);

-- Check constraints
alter table public.add_ons add constraint add_ons_key_check CHECK ((key ~ '^[a-z0-9_]+$'::text));
alter table public.add_ons add constraint add_ons_max_quantity_check CHECK (((max_quantity >= 1) AND (max_quantity <= 50)));
alter table public.add_ons add constraint add_ons_minutes_before_active CHECK (((active = false) OR ((pricing_type = ANY (ARRAY['per_unit'::text, 'per_section'::text])) AND (minutes_per_unit IS NOT NULL)) OR ((pricing_type = ANY (ARRAY['by_size'::text, 'flat'::text, 'quote'::text])) AND (minutes_compact IS NOT NULL) AND (minutes_midsized IS NOT NULL) AND (minutes_oversized IS NOT NULL))));
alter table public.add_ons add constraint add_ons_minutes_compact_check CHECK (((minutes_compact IS NULL) OR (minutes_compact >= 0)));
alter table public.add_ons add constraint add_ons_minutes_midsized_check CHECK (((minutes_midsized IS NULL) OR (minutes_midsized >= 0)));
alter table public.add_ons add constraint add_ons_minutes_oversized_check CHECK (((minutes_oversized IS NULL) OR (minutes_oversized >= 0)));
alter table public.add_ons add constraint add_ons_minutes_per_unit_check CHECK (((minutes_per_unit IS NULL) OR (minutes_per_unit >= 0)));
alter table public.add_ons add constraint add_ons_name_check CHECK ((length(TRIM(BOTH FROM name)) > 0));
alter table public.add_ons add constraint add_ons_photos_min_check CHECK (((photos_min >= 0) AND (photos_min <= 10)));
alter table public.add_ons add constraint add_ons_price_compact_check CHECK (((price_compact IS NULL) OR (price_compact >= (0)::numeric)));
alter table public.add_ons add constraint add_ons_price_midsized_check CHECK (((price_midsized IS NULL) OR (price_midsized >= (0)::numeric)));
alter table public.add_ons add constraint add_ons_price_oversized_check CHECK (((price_oversized IS NULL) OR (price_oversized >= (0)::numeric)));
alter table public.add_ons add constraint add_ons_price_set CHECK ((((pricing_type = 'by_size'::text) AND (price_compact IS NOT NULL) AND (price_midsized IS NOT NULL) AND (price_oversized IS NOT NULL)) OR ((pricing_type = ANY (ARRAY['flat'::text, 'per_unit'::text, 'per_section'::text])) AND (unit_price IS NOT NULL)) OR (pricing_type = 'quote'::text)));
alter table public.add_ons add constraint add_ons_pricing_type_check CHECK ((pricing_type = ANY (ARRAY['by_size'::text, 'flat'::text, 'per_unit'::text, 'per_section'::text, 'quote'::text])));
alter table public.add_ons add constraint add_ons_side_check CHECK ((side = ANY (ARRAY['exterior'::text, 'interior'::text])));
alter table public.add_ons add constraint add_ons_unit_price_check CHECK (((unit_price IS NULL) OR (unit_price >= (0)::numeric)));
alter table public.availability_overrides add constraint availability_overrides_mode_check CHECK ((mode = ANY (ARRAY['open'::text, 'blocked'::text])));
alter table public.availability_overrides add constraint availability_overrides_scope_check CHECK ((scope = ANY (ARRAY['full_day'::text, 'time_range'::text])));
alter table public.availability_overrides add constraint availability_overrides_source_check CHECK ((source = ANY (ARRAY['manual'::text, 'auto'::text])));
alter table public.availability_overrides add constraint availability_overrides_times_check CHECK ((((scope = 'full_day'::text) AND (start_time IS NULL) AND (end_time IS NULL)) OR ((scope = 'time_range'::text) AND (start_time IS NOT NULL) AND (end_time IS NOT NULL) AND (start_time < end_time))));
alter table public.booking_add_ons add constraint booking_add_ons_minutes_check CHECK ((minutes >= 0));
alter table public.booking_add_ons add constraint booking_add_ons_price_check CHECK (((price IS NULL) OR (price >= (0)::numeric)));
alter table public.booking_add_ons add constraint booking_add_ons_quantity_check CHECK ((quantity > 0));
alter table public.bookings add constraint bookings_add_ons_minutes_check CHECK ((add_ons_minutes >= 0));
alter table public.bookings add constraint bookings_add_ons_total_check CHECK ((add_ons_total >= (0)::numeric));
alter table public.bookings add constraint bookings_discount_amount_check CHECK (((discount_amount IS NULL) OR (discount_amount >= (0)::numeric)));
alter table public.bookings add constraint bookings_discount_percent_check CHECK (((discount_percent IS NULL) OR ((discount_percent > (0)::numeric) AND (discount_percent <= (100)::numeric))));
alter table public.bookings add constraint bookings_job_flag_check CHECK (((job_flag IS NULL) OR (job_flag = 'ceramic'::text)));
alter table public.bookings add constraint bookings_service_address_nonempty CHECK ((length(TRIM(BOTH FROM service_address)) > 0));
alter table public.bookings add constraint bookings_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'confirming'::text, 'confirmed'::text, 'completed'::text, 'cancelled'::text, 'reschedule_requested'::text, 'denied'::text, 'no_show'::text])));
alter table public.bookings add constraint bookings_time_order_check CHECK ((scheduled_end > scheduled_start));
alter table public.customers add constraint customers_address_nonempty CHECK ((length(TRIM(BOTH FROM address)) > 0));
alter table public.customers add constraint customers_email_nonempty CHECK ((length(TRIM(BOTH FROM email)) > 0));
alter table public.discount_codes add constraint discount_codes_date_range_check CHECK ((starts_at < ends_at));
alter table public.discount_codes add constraint discount_codes_percent_off_check CHECK (((percent_off > (0)::numeric) AND (percent_off <= (100)::numeric)));
alter table public.expense_reports add constraint expense_reports_status_check CHECK ((status = 'approved'::text));
alter table public.expenses add constraint expenses_amount_check CHECK ((amount >= (0)::numeric));
alter table public.expenses add constraint expenses_expense_type_check CHECK ((expense_type = ANY (ARRAY['Direct Cost'::text, 'Operating Expense'::text, 'Asset Purchase'::text, 'Owner Draw'::text, 'Owner Contribution'::text, 'Liability Payment'::text])));
alter table public.expenses add constraint expenses_payment_method_check CHECK ((payment_method = ANY (ARRAY['Cash'::text, 'PayPal'::text, 'Venmo'::text, 'Check'::text, 'Credit/Debit'::text, 'Credit Card'::text, 'Debit Card'::text, 'Bank Transfer'::text, 'Other'::text])));
alter table public.expenses add constraint expenses_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])));
alter table public.job_payments add constraint job_payments_amount_collected_check CHECK ((amount_collected >= (0)::numeric));
alter table public.job_payments add constraint job_payments_payment_method_check CHECK ((payment_method = ANY (ARRAY['Cash'::text, 'PayPal'::text, 'Venmo'::text, 'Check'::text])));
alter table public.job_payments add constraint job_payments_tip_amount_check CHECK ((tip_amount >= (0)::numeric));
alter table public.job_photos add constraint job_photos_kind_check CHECK ((kind = ANY (ARRAY['before'::text, 'after'::text, 'issue'::text])));
alter table public.job_photos add constraint job_photos_shot_check CHECK (((shot IS NULL) OR (shot ~ '^[a-z_]{2,40}$'::text)));
alter table public.payroll_runs add constraint payroll_runs_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'approved'::text, 'paid'::text])));
alter table public.service_checklists add constraint service_checklists_scope_check CHECK ((scope = ANY (ARRAY['general'::text, 'interior'::text, 'exterior'::text, 'ceramic'::text])));
alter table public.service_variants add constraint service_variants_duration_check CHECK ((duration_minutes > 0));
alter table public.service_variants add constraint service_variants_duration_int_check CHECK (((duration_minutes)::double precision = floor((duration_minutes)::double precision)));
alter table public.service_variants add constraint service_variants_vehicle_size_check CHECK ((vehicle_size = ANY (ARRAY['compact'::text, 'midsized'::text, 'oversized'::text])));
alter table public.services add constraint services_category_check CHECK ((category = ANY (ARRAY['Interior Detail'::text, 'Exterior Detail'::text, 'Combined Package'::text, 'Monthly Detail'::text, 'Paint Correction Quote'::text])));
alter table public.services add constraint services_level_check CHECK ((level = ANY (ARRAY[1, 2])));
alter table public.shifts add constraint shifts_end_after_start CHECK ((end_time > start_time));
alter table public.staff add constraint staff_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'manager'::text, 'employee'::text])));
alter table public.staff_availability add constraint staff_availability_one_kind CHECK (((weekday IS NULL) <> (on_date IS NULL)));
alter table public.staff_availability add constraint staff_availability_times CHECK (((start_time IS NULL) OR (end_time IS NULL) OR (end_time > start_time)));
alter table public.staff_availability add constraint staff_availability_weekday_check CHECK (((weekday >= 0) AND (weekday <= 6)));
alter table public.staffing_overrides add constraint staffing_overrides_duration_multiplier_check CHECK ((duration_multiplier > (0)::numeric));
alter table public.staffing_overrides add constraint staffing_overrides_source_check CHECK ((source = ANY (ARRAY['manual'::text, 'auto'::text])));
alter table public.staffing_overrides add constraint staffing_overrides_staffing_mode_check CHECK ((staffing_mode = 'solo'::text));
alter table public.subscription_cycle_bookings add constraint subscription_cycle_bookings_price_mode_check CHECK ((price_mode = ANY (ARRAY['full'::text, 'discounted'::text])));
alter table public.subscription_cycles add constraint subscription_cycles_status_check CHECK ((status = ANY (ARRAY['open'::text, 'booked'::text, 'completed'::text, 'missed'::text, 'void'::text])));
alter table public.subscription_prices add constraint valid_category CHECK ((service_category = ANY (ARRAY['combined'::text, 'interior'::text, 'exterior'::text])));
alter table public.subscription_prices add constraint valid_frequency CHECK ((frequency = ANY (ARRAY['biweekly'::text, 'monthly'::text, 'quarterly'::text])));
alter table public.subscription_prices add constraint valid_vehicle_size CHECK ((vehicle_size = ANY (ARRAY['compact'::text, 'midsized'::text, 'oversized'::text])));
alter table public.subscriptions add constraint subscriptions_frequency_check CHECK ((frequency = ANY (ARRAY['biweekly'::text, 'monthly'::text, 'quarterly'::text])));
alter table public.subscriptions add constraint subscriptions_pending_frequency_check CHECK (((pending_frequency IS NULL) OR (pending_frequency = ANY (ARRAY['biweekly'::text, 'monthly'::text, 'quarterly'::text]))));
alter table public.subscriptions add constraint subscriptions_status_check CHECK ((status = ANY (ARRAY['pending_activation'::text, 'active'::text, 'paused'::text, 'cancelled'::text])));
alter table public.subscriptions add constraint valid_subscription_category CHECK ((subscription_category = ANY (ARRAY['combined'::text, 'interior'::text, 'exterior'::text])));
alter table public.time_entries add constraint time_entries_out_after_in CHECK (((clock_out_at IS NULL) OR (clock_out_at > clock_in_at)));
alter table public.time_entries add constraint time_entries_verify_method_check CHECK ((verify_method = ANY (ARRAY['gps'::text, 'pin'::text, 'manager'::text, 'anywhere'::text])));
alter table public.time_entry_edits add constraint time_entry_edits_action_check CHECK ((action = ANY (ARRAY['create'::text, 'update'::text, 'void'::text])));
alter table public.time_off_requests add constraint time_off_dates CHECK ((end_date >= start_date));
alter table public.time_off_requests add constraint time_off_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'denied'::text, 'cancelled'::text])));
alter table public.vehicles add constraint vehicles_vehicle_size_check CHECK ((vehicle_size = ANY (ARRAY['compact'::text, 'midsized'::text, 'oversized'::text])));
alter table public.vehicles add constraint vehicles_year_check CHECK (((vehicle_year IS NULL) OR ((vehicle_year >= 1900) AND (vehicle_year <= 2100))));
alter table public.waitlist add constraint waitlist_contact_present CHECK ((COALESCE(NULLIF(TRIM(BOTH FROM email), ''::text), NULLIF(TRIM(BOTH FROM phone), ''::text)) IS NOT NULL));
alter table public.waitlist add constraint waitlist_interest_check CHECK ((interest = ANY (ARRAY['maintenance_plan'::text, 'one_time_detail'::text])));

-- Foreign keys
alter table public.add_ons add constraint add_ons_requires_key_fkey FOREIGN KEY (requires_key) REFERENCES add_ons(key) ON UPDATE CASCADE ON DELETE SET NULL;
alter table public.booking_add_ons add constraint booking_add_ons_add_on_id_fkey FOREIGN KEY (add_on_id) REFERENCES add_ons(id) ON DELETE SET NULL;
alter table public.booking_add_ons add constraint booking_add_ons_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE;
alter table public.booking_communications add constraint booking_communications_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE;
alter table public.booking_photos add constraint booking_photos_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE;
alter table public.booking_staff add constraint booking_staff_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE;
alter table public.booking_staff add constraint booking_staff_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES staff(id);
alter table public.bookings add constraint bookings_booked_by_fkey FOREIGN KEY (booked_by) REFERENCES staff(id) ON DELETE SET NULL;
alter table public.bookings add constraint bookings_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT;
alter table public.bookings add constraint bookings_rescheduled_from_booking_id_fkey FOREIGN KEY (rescheduled_from_booking_id) REFERENCES bookings(id) ON DELETE SET NULL;
alter table public.bookings add constraint bookings_service_variant_id_fkey FOREIGN KEY (service_variant_id) REFERENCES service_variants(id) ON DELETE RESTRICT;
alter table public.bookings add constraint bookings_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE RESTRICT;
alter table public.crm_automation_runs add constraint crm_automation_runs_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;
alter table public.crm_automation_runs add constraint crm_automation_runs_task_id_fkey FOREIGN KEY (task_id) REFERENCES crm_follow_up_tasks(id) ON DELETE SET NULL;
alter table public.crm_customer_tags add constraint crm_customer_tags_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;
alter table public.crm_customer_tags add constraint crm_customer_tags_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES crm_tags(id) ON DELETE CASCADE;
alter table public.crm_follow_up_tasks add constraint crm_follow_up_tasks_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL;
alter table public.crm_follow_up_tasks add constraint crm_follow_up_tasks_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;
alter table public.crm_notes add constraint crm_notes_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;
alter table public.crm_outbound_messages add constraint crm_outbound_messages_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL;
alter table public.crm_outbound_messages add constraint crm_outbound_messages_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL;
alter table public.crm_outreach_logs add constraint crm_outreach_logs_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL;
alter table public.crm_outreach_logs add constraint crm_outreach_logs_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;
alter table public.crm_profiles add constraint crm_profiles_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;
alter table public.expenses add constraint expenses_payroll_run_id_fkey FOREIGN KEY (payroll_run_id) REFERENCES payroll_runs(id);
alter table public.expenses add constraint expenses_submitted_by_staff_id_fkey FOREIGN KEY (submitted_by_staff_id) REFERENCES staff(id);
alter table public.job_completions add constraint job_completions_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE;
alter table public.job_completions add constraint job_completions_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES staff(id);
alter table public.job_completions add constraint job_completions_started_by_fkey FOREIGN KEY (started_by) REFERENCES staff(id);
alter table public.job_payments add constraint job_payments_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE RESTRICT;
alter table public.job_photos add constraint job_photos_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE;
alter table public.job_photos add constraint job_photos_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES staff(id);
alter table public.payroll_lines add constraint payroll_lines_run_id_fkey FOREIGN KEY (run_id) REFERENCES payroll_runs(id) ON DELETE CASCADE;
alter table public.payroll_lines add constraint payroll_lines_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES staff(id);
alter table public.service_variants add constraint service_variants_service_id_fkey FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT;
alter table public.shifts add constraint shifts_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES staff(id);
alter table public.staff add constraint staff_created_by_fkey FOREIGN KEY (created_by) REFERENCES staff(id);
alter table public.staff_availability add constraint staff_availability_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE;
alter table public.subscription_cycle_audit add constraint subscription_cycle_audit_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL;
alter table public.subscription_cycle_audit add constraint subscription_cycle_audit_cycle_id_fkey FOREIGN KEY (cycle_id) REFERENCES subscription_cycles(id) ON DELETE SET NULL;
alter table public.subscription_cycle_audit add constraint subscription_cycle_audit_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE CASCADE;
alter table public.subscription_cycle_bookings add constraint subscription_cycle_bookings_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE;
alter table public.subscription_cycle_bookings add constraint subscription_cycle_bookings_cycle_id_fkey FOREIGN KEY (cycle_id) REFERENCES subscription_cycles(id) ON DELETE CASCADE;
alter table public.subscription_cycles add constraint subscription_cycles_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE CASCADE;
alter table public.subscriptions add constraint subscriptions_activation_booking_id_fkey FOREIGN KEY (activation_booking_id) REFERENCES bookings(id) ON DELETE SET NULL;
alter table public.subscriptions add constraint subscriptions_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT;
alter table public.subscriptions add constraint subscriptions_pending_service_variant_id_fkey FOREIGN KEY (pending_service_variant_id) REFERENCES service_variants(id) ON DELETE SET NULL;
alter table public.subscriptions add constraint subscriptions_service_variant_id_fkey FOREIGN KEY (service_variant_id) REFERENCES service_variants(id) ON DELETE RESTRICT;
alter table public.subscriptions add constraint subscriptions_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE RESTRICT;
alter table public.time_entries add constraint time_entries_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES staff(id);
alter table public.time_entries add constraint time_entries_verified_by_fkey FOREIGN KEY (verified_by) REFERENCES staff(id);
alter table public.time_entry_edits add constraint time_entry_edits_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES time_entries(id) ON DELETE CASCADE;
alter table public.time_off_requests add constraint time_off_requests_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE;
alter table public.vehicles add constraint vehicles_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT;

-- Exclusion constraint (no overlapping pending/confirmed bookings)
alter table public.bookings add constraint bookings_no_overlap EXCLUDE USING gist (tstzrange(scheduled_start, scheduled_end) WITH &&) WHERE ((status = ANY (ARRAY['pending'::text, 'confirmed'::text])));

-- Indexes
CREATE UNIQUE INDEX availability_overrides_unique_date_idx ON public.availability_overrides USING btree (override_date);
CREATE INDEX booking_add_ons_booking_idx ON public.booking_add_ons USING btree (booking_id);
CREATE INDEX booking_photos_booking_idx ON public.booking_photos USING btree (booking_id);
CREATE INDEX bookings_customer_id_idx ON public.bookings USING btree (customer_id);
CREATE INDEX bookings_discount_code_idx ON public.bookings USING btree (discount_code);
CREATE INDEX bookings_discounted_idx ON public.bookings USING btree (discount_amount) WHERE ((discount_amount IS NOT NULL) AND (discount_amount > (0)::numeric));
CREATE INDEX bookings_history_search_idx ON public.customers USING btree (lower(full_name));
CREATE UNIQUE INDEX bookings_manage_token_idx ON public.bookings USING btree (manage_token);
CREATE INDEX bookings_scheduled_start_idx ON public.bookings USING btree (scheduled_start);
CREATE UNIQUE INDEX crm_automation_runs_unique_rule ON public.crm_automation_runs USING btree (rule_key, source_type, source_id);
CREATE INDEX crm_notes_created_at_idx ON public.crm_notes USING btree (created_at);
CREATE INDEX crm_notes_customer_id_idx ON public.crm_notes USING btree (customer_id);
CREATE INDEX crm_notes_pinned_idx ON public.crm_notes USING btree (pinned);
CREATE INDEX crm_outbound_messages_channel_idx ON public.crm_outbound_messages USING btree (channel);
CREATE INDEX crm_outbound_messages_customer_id_idx ON public.crm_outbound_messages USING btree (customer_id);
CREATE INDEX crm_outbound_messages_sent_at_idx ON public.crm_outbound_messages USING btree (sent_at);
CREATE INDEX crm_outbound_messages_status_idx ON public.crm_outbound_messages USING btree (status);
CREATE INDEX customers_email_idx ON public.customers USING btree (email);
CREATE INDEX discount_codes_active_window_idx ON public.discount_codes USING btree (starts_at, ends_at, is_disabled);
CREATE INDEX discount_codes_code_normalized_idx ON public.discount_codes USING btree (code_normalized);
CREATE INDEX discount_codes_created_at_idx ON public.discount_codes USING btree (created_at DESC);
CREATE INDEX discount_codes_status_window_idx ON public.discount_codes USING btree (is_disabled, starts_at, ends_at);
CREATE INDEX expenses_expense_date_idx ON public.expenses USING btree (expense_date);
CREATE INDEX expenses_expense_type_idx ON public.expenses USING btree (expense_type);
CREATE INDEX idx_booking_staff_staff ON public.booking_staff USING btree (staff_id);
CREATE INDEX idx_bookings_status_start ON public.bookings USING btree (status, scheduled_start);
CREATE INDEX idx_expenses_status ON public.expenses USING btree (status);
CREATE INDEX idx_expenses_submitted_by ON public.expenses USING btree (submitted_by_staff_id);
CREATE INDEX idx_job_photos_booking ON public.job_photos USING btree (booking_id, kind);
CREATE INDEX idx_job_photos_shot ON public.job_photos USING btree (booking_id, kind, shot);
CREATE INDEX idx_payroll_lines_staff ON public.payroll_lines USING btree (staff_id);
CREATE INDEX idx_service_checklists_scope ON public.service_checklists USING btree (scope, active, step_order);
CREATE INDEX idx_shifts_date ON public.shifts USING btree (shift_date);
CREATE INDEX idx_shifts_staff_date ON public.shifts USING btree (staff_id, shift_date);
CREATE INDEX idx_staff_reset_token ON public.staff USING btree (reset_token_hash) WHERE (reset_token_hash IS NOT NULL);
CREATE INDEX idx_staff_role_active ON public.staff USING btree (role, active);
CREATE INDEX idx_subscription_cycle_audit_subscription ON public.subscription_cycle_audit USING btree (subscription_id, created_at);
CREATE INDEX idx_subscription_cycle_lookup ON public.subscription_cycles USING btree (subscription_id, status);
CREATE INDEX idx_time_entries_in ON public.time_entries USING btree (clock_in_at);
CREATE INDEX idx_time_entries_staff_in ON public.time_entries USING btree (staff_id, clock_in_at);
CREATE INDEX idx_time_entry_edits_entry ON public.time_entry_edits USING btree (entry_id);
CREATE INDEX idx_time_off_staff ON public.time_off_requests USING btree (staff_id, start_date);
CREATE INDEX idx_waitlist_contacted ON public.waitlist USING btree (contacted);
CREATE INDEX idx_waitlist_created_at ON public.waitlist USING btree (created_at);
CREATE UNIQUE INDEX job_payments_booking_id_idx ON public.job_payments USING btree (booking_id);
CREATE INDEX job_payments_recorded_at_idx ON public.job_payments USING btree (recorded_at);
CREATE INDEX service_variants_active_idx ON public.service_variants USING btree (active);
CREATE INDEX service_variants_vehicle_size_idx ON public.service_variants USING btree (vehicle_size);
CREATE UNIQUE INDEX staff_availability_date_key ON public.staff_availability USING btree (staff_id, on_date) WHERE (on_date IS NOT NULL);
CREATE UNIQUE INDEX staff_availability_weekly_key ON public.staff_availability USING btree (staff_id, weekday) WHERE (weekday IS NOT NULL);
CREATE UNIQUE INDEX staff_email_lower_key ON public.staff USING btree (lower(email));
CREATE INDEX subscription_cycle_booking_booking_idx ON public.subscription_cycle_bookings USING btree (booking_id);
CREATE INDEX subscription_cycle_booking_cycle_idx ON public.subscription_cycle_bookings USING btree (cycle_id);
CREATE UNIQUE INDEX subscription_cycle_bookings_active_booking ON public.subscription_cycle_bookings USING btree (booking_id) WHERE (released_at IS NULL);
CREATE UNIQUE INDEX subscription_cycle_bookings_active_cycle ON public.subscription_cycle_bookings USING btree (cycle_id) WHERE (released_at IS NULL);
CREATE UNIQUE INDEX subscription_cycles_one_active_cycle ON public.subscription_cycles USING btree (subscription_id) WHERE (status = ANY (ARRAY['open'::text, 'booked'::text]));
CREATE INDEX subscription_cycles_status_idx ON public.subscription_cycles USING btree (status);
CREATE INDEX subscription_cycles_subscription_idx ON public.subscription_cycles USING btree (subscription_id);
CREATE INDEX subscriptions_customer_idx ON public.subscriptions USING btree (customer_id);
CREATE INDEX subscriptions_status_idx ON public.subscriptions USING btree (status);
CREATE INDEX subscriptions_vehicle_idx ON public.subscriptions USING btree (vehicle_id);
CREATE UNIQUE INDEX time_entries_one_open_per_staff ON public.time_entries USING btree (staff_id) WHERE ((clock_out_at IS NULL) AND (voided_at IS NULL));
CREATE INDEX vehicles_customer_id_idx ON public.vehicles USING btree (customer_id);

-- Functions
CREATE OR REPLACE FUNCTION public.job_check_step(p_booking uuid, p_step text, p_on boolean, p_staff uuid)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'public'
AS $function$
  insert into public.job_completions as jc (booking_id, started_at, started_by, checklist, updated_at)
  values (p_booking, now(), p_staff, case when p_on then jsonb_build_object(p_step, true) else '{}'::jsonb end, now())
  on conflict (booking_id) do update
    set checklist = case when p_on then jc.checklist || jsonb_build_object(p_step, true) else jc.checklist - p_step end,
        started_at = coalesce(jc.started_at, now()),
        started_by = coalesce(jc.started_by, p_staff),
        updated_at = now()
  returning jc.checklist;
$function$
;

CREATE OR REPLACE FUNCTION public.mark_cycle_booked()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin

update public.subscription_cycles
set status = 'booked'
where id = new.cycle_id
and status = 'open';

return new;

end;
$function$
;

CREATE OR REPLACE FUNCTION public.set_staffing_overrides_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.update_timestamp()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
new.updated_at = now();
return new;
end;
$function$
;

-- Triggers
CREATE TRIGGER availability_overrides_set_updated_at BEFORE UPDATE ON public.availability_overrides FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER cycle_booked_trigger AFTER INSERT ON public.subscription_cycle_bookings FOR EACH ROW EXECUTE FUNCTION mark_cycle_booked();
CREATE TRIGGER cycles_update_timestamp BEFORE UPDATE ON public.subscription_cycles FOR EACH ROW EXECUTE FUNCTION update_timestamp();
CREATE TRIGGER set_discount_codes_updated_at BEFORE UPDATE ON public.discount_codes FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER staffing_overrides_set_updated_at BEFORE UPDATE ON public.staffing_overrides FOR EACH ROW EXECUTE FUNCTION set_staffing_overrides_updated_at();
CREATE TRIGGER subscriptions_update_timestamp BEFORE UPDATE ON public.subscriptions FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- Views
create view public.booking_time_windows with (security_invoker=off) as
 SELECT scheduled_start,
    scheduled_end
   FROM bookings;

create view public.crm_customer_summary as
 WITH booking_stats AS (
         SELECT b.customer_id,
            max(b.scheduled_start) FILTER (WHERE b.status = 'completed'::text) AS last_service_date,
            max(b.created_at) AS last_booking_created_at,
            count(*) AS total_bookings,
            count(*) FILTER (WHERE b.status = 'completed'::text) AS completed_bookings,
            COALESCE(sum(b.total_price) FILTER (WHERE b.status = 'completed'::text), 0::numeric) AS total_revenue,
            COALESCE(avg(b.total_price) FILTER (WHERE b.status = 'completed'::text), 0::numeric) AS average_ticket
           FROM bookings b
          GROUP BY b.customer_id
        ), last_completed_booking AS (
         SELECT DISTINCT ON (b.customer_id) b.customer_id,
            b.id AS last_booking_id,
            b.status AS last_booking_status,
            b.scheduled_start AS last_service_date,
            s.category AS last_service_category,
            s.level AS last_service_level,
            sv.vehicle_size AS last_vehicle_size
           FROM bookings b
             LEFT JOIN service_variants sv ON sv.id = b.service_variant_id
             LEFT JOIN services s ON s.id = sv.service_id
          WHERE b.status = 'completed'::text
          ORDER BY b.customer_id, b.scheduled_start DESC
        ), last_outreach AS (
         SELECT DISTINCT ON (o.customer_id) o.customer_id,
            o.contacted_at AS last_contacted_at,
            o.method AS last_contact_method,
            o.response_status AS last_response_status
           FROM crm_outreach_logs o
          ORDER BY o.customer_id, o.contacted_at DESC
        ), next_task AS (
         SELECT DISTINCT ON (t.customer_id) t.customer_id,
            t.id AS next_task_id,
            t.task_type AS next_task_type,
            t.due_at AS next_follow_up_at,
            t.priority AS next_task_priority,
            t.status AS next_task_status
           FROM crm_follow_up_tasks t
          WHERE t.status = 'open'::text
          ORDER BY t.customer_id, t.due_at
        )
 SELECT c.id AS customer_id,
    c.full_name,
    c.email,
    c.phone,
    c.address,
    c.created_at AS customer_created_at,
    cp.company_name,
    cp.customer_type,
    cp.lifecycle_stage,
    cp.lead_source,
    cp.preferred_contact_method,
    cp.status AS crm_status,
    cp.priority AS crm_priority,
    cp.do_not_contact,
    cp.crm_notes,
    bs.last_service_date,
    lcb.last_booking_id,
    lcb.last_booking_status,
    lcb.last_service_category,
    lcb.last_service_level,
    lcb.last_vehicle_size,
    COALESCE(bs.total_bookings, 0::bigint) AS total_bookings,
    COALESCE(bs.completed_bookings, 0::bigint) AS completed_bookings,
    COALESCE(bs.total_revenue, 0::numeric) AS total_revenue,
    COALESCE(bs.average_ticket, 0::numeric) AS average_ticket,
    lo.last_contacted_at,
    lo.last_contact_method,
    lo.last_response_status,
    nt.next_task_id,
    nt.next_task_type,
    nt.next_follow_up_at,
    nt.next_task_priority,
    nt.next_task_status,
        CASE
            WHEN bs.last_service_date IS NULL THEN NULL::integer
            ELSE EXTRACT(day FROM now() - bs.last_service_date)::integer
        END AS days_since_last_service,
        CASE
            WHEN lo.last_contacted_at IS NULL THEN NULL::integer
            ELSE EXTRACT(day FROM now() - lo.last_contacted_at)::integer
        END AS days_since_last_contact
   FROM customers c
     LEFT JOIN crm_profiles cp ON cp.customer_id = c.id
     LEFT JOIN booking_stats bs ON bs.customer_id = c.id
     LEFT JOIN last_completed_booking lcb ON lcb.customer_id = c.id
     LEFT JOIN last_outreach lo ON lo.customer_id = c.id
     LEFT JOIN next_task nt ON nt.customer_id = c.id;

-- View grants (match production: the public booking page may read time windows; the CRM summary is server-only)
revoke all on public.booking_time_windows from anon, authenticated;
grant select on public.booking_time_windows to anon, authenticated;
revoke all on public.crm_customer_summary from anon, authenticated;
-- expense_reports is server-only in production (no anon/authenticated access at all)
revoke all on public.expense_reports from anon, authenticated;

-- Row level security (enabled on every table)
alter table public.add_ons enable row level security;
alter table public.availability_overrides enable row level security;
alter table public.booking_add_ons enable row level security;
alter table public.booking_communications enable row level security;
alter table public.booking_photos enable row level security;
alter table public.booking_staff enable row level security;
alter table public.bookings enable row level security;
alter table public.crm_automation_runs enable row level security;
alter table public.crm_customer_tags enable row level security;
alter table public.crm_follow_up_tasks enable row level security;
alter table public.crm_notes enable row level security;
alter table public.crm_outbound_messages enable row level security;
alter table public.crm_outreach_logs enable row level security;
alter table public.crm_profiles enable row level security;
alter table public.crm_tags enable row level security;
alter table public.customers enable row level security;
alter table public.discount_codes enable row level security;
alter table public.expense_reports enable row level security;
alter table public.expenses enable row level security;
alter table public.geocode_cache enable row level security;
alter table public.job_completions enable row level security;
alter table public.job_payments enable row level security;
alter table public.job_photos enable row level security;
alter table public.payroll_lines enable row level security;
alter table public.payroll_runs enable row level security;
alter table public.service_checklists enable row level security;
alter table public.service_variants enable row level security;
alter table public.services enable row level security;
alter table public.shifts enable row level security;
alter table public.staff enable row level security;
alter table public.staff_availability enable row level security;
alter table public.staffing_overrides enable row level security;
alter table public.subscription_cycle_audit enable row level security;
alter table public.subscription_cycle_bookings enable row level security;
alter table public.subscription_cycles enable row level security;
alter table public.subscription_prices enable row level security;
alter table public.subscriptions enable row level security;
alter table public.system_logs enable row level security;
alter table public.time_entries enable row level security;
alter table public.time_entry_edits enable row level security;
alter table public.time_off_requests enable row level security;
alter table public.travel_cache enable row level security;
alter table public.vehicles enable row level security;
alter table public.waitlist enable row level security;

-- Policies
create policy bookings_insert_anon on public.bookings as PERMISSIVE for INSERT to anon with check (((customer_id IS NOT NULL) AND (vehicle_id IS NOT NULL) AND (service_variant_id IS NOT NULL) AND (status = 'pending'::text) AND (length(TRIM(BOTH FROM service_address)) > 0) AND (scheduled_end > scheduled_start)));
create policy customers_insert_anon on public.customers as PERMISSIVE for INSERT to anon with check (((id IS NOT NULL) AND (length(TRIM(BOTH FROM full_name)) > 0) AND (length(TRIM(BOTH FROM email)) > 0) AND (length(TRIM(BOTH FROM address)) > 0)));
create policy customers_select_by_email_header_anon on public.customers as PERMISSIVE for SELECT to anon using ((email = COALESCE(((current_setting('request.headers'::text, true))::json ->> 'x-customer-email'::text), ''::text)));
create policy "Public can read service_variants" on public.service_variants as PERMISSIVE for SELECT to public using (true);
create policy "public can read active service variants" on public.service_variants as PERMISSIVE for SELECT to public using ((active = true));
create policy service_variants_select_anon on public.service_variants as PERMISSIVE for SELECT to anon using ((active = true));
create policy "Public can read services" on public.services as PERMISSIVE for SELECT to public using (true);
create policy "public can read services" on public.services as PERMISSIVE for SELECT to public using (true);
create policy services_select_anon on public.services as PERMISSIVE for SELECT to anon using (true);
create policy vehicles_insert_anon on public.vehicles as PERMISSIVE for INSERT to anon with check (((id IS NOT NULL) AND (customer_id IS NOT NULL) AND (vehicle_size = ANY (ARRAY['compact'::text, 'midsized'::text, 'oversized'::text]))));
