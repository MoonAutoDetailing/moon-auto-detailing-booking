# Add-ons: deploy steps

Branch: `feature/add-ons`. Nothing shows to customers until you set minutes and switch add-ons on.

## Order matters

1. **Run the migration first**: `supabase/migrations/20261215120000_add_ons.sql` (Supabase SQL editor, or ask Claude to apply it).
   It creates `add_ons`, `booking_add_ons` and `booking_photos`, adds `add_ons_total`, `add_ons_minutes` and `add_ons_quote_pending` to `bookings`,
   adds the "Paint Correction Quote" service (3 variants, $0, **inactive**), and seeds the 12 add-ons (**all off**).
   The new code reads those columns, so deploying before the migration breaks admin bookings, rescheduling and the crew app.
2. Merge `feature/add-ons` into `main` (Vercel deploys from GitHub).
3. In admin go to **Setup → Add-ons**. Enter minutes for each add-on, then tick **On**. The page won't let you switch an add-on on until its minutes are set.
4. Paint correction quote visit: set the real visit length on its 3 rows in `service_variants` (it's 30 min for now), then set `active = true`.

## What to check after deploy

- Book an Exterior L1 on the live page and add Paint decon + Hand wax. The slot list should get shorter (longer job), and the total should include both.
- Try Spot removal without a photo. "Next" should block until a photo is added.
- Open the booking in admin and expand **Add-ons & customer photos**. Photos and add-ons should show, and you can change them.
- Confirm it. The Google Calendar event should end later and list the add-ons at the bottom.
- In the crew app, the job should show an "Add-ons" panel.

## Notes

- Customer photos go to the private `job-media` bucket under `requests/<draft id>/`. A customer who uploads but never books leaves orphan files there. They're harmless, and you can clean them up later.
- Customer reschedules (`submit-reschedule`) still use the end time the browser sends. The browser now adds the add-on minutes, but the server doesn't re-check them. That's the same as before add-ons.
