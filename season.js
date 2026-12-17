// THE season switch for Moon Auto Detailing. This one line controls everything:
//   - index.html shows the waitlist instead of the booking form (reschedule links still work)
//   - maintenance.html turns plan buttons into "Join Waitlist"
//   - the server refuses public bookings and new subscriptions (api/_seasonStatus.js reads this file)
// Maintenance members keep booking through member-booking.html either way.
//
// Closed for the season:  window.MAD_SEASON_CLOSED = true;
// Open for the season:    window.MAD_SEASON_CLOSED = false;
// Change it, commit, and push to main. The deploy updates the pages and the server together.
window.MAD_SEASON_CLOSED = false;
