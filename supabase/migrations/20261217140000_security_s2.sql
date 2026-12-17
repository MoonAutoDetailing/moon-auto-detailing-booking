-- Security S2: no customer or vehicle data is readable or writable with the public anon key.
--
-- The booking page used to look up the customer by email (customers_select_by_email_header_anon,
-- which let anyone read any customer's phone and address by sending their email in a header)
-- and insert customers/vehicles from the browser. /api/create-booking now does this
-- server-side (api/_publicCustomer.js), so these policies are unused.
--
-- APPLY ONLY AFTER the S2 code (index.html + create-booking) is live: the old page code
-- needs these policies.

drop policy if exists customers_select_by_email_header_anon on public.customers;
drop policy if exists customers_insert_anon on public.customers;
drop policy if exists vehicles_insert_anon on public.vehicles;

revoke insert, select, update, delete on public.customers from anon, authenticated;
revoke insert, select, update, delete on public.vehicles from anon, authenticated;

-- To undo (only if the old index.html is ever restored): recreate the three policies from
-- supabase/baseline/schema.sql and
--   grant select, insert on public.customers to anon;
--   grant insert on public.vehicles to anon;
