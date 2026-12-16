# ABL Boarding House Management System — Phase 1: Foundation

## What you will get

A premium, navy-and-blue property management app for one owner, with working sign-in, Rooms, Settings and a live dashboard. Every menu item opens a real page; the modules scheduled for later phases show an honest "coming in a later phase" screen rather than fake content. No sample business records are created anywhere.

## Look and feel

- Colours exactly as in your design file: Primary Navy #101B35, Deep Navy #172746, Royal Blue #356AE6, Accent Blue #5B8DEF, Background #F5F7FC, plus the success, warning and danger colours.
- Font: Plus Jakarta Sans.
- Soft gradients, selective glass effect, gentle shadows, consistent rounded corners.
- Subtle, fast motion: page transitions, card lift, button press, sidebar slide, dialog entrance, loading skeletons. Everything switches off for people who prefer reduced motion.
- Desktop first; laptop, tablet and phone remain fully usable.
- Peso formatting (₱1,234.56) and Asia/Manila time everywhere.

## Screens

1. Splash screen
   "ABL / BOARDING HOUSE / PROPERTY MANAGEMENT SYSTEM / SMART RENTAL. SIMPLIFIED." with a short fade-in, slow background motion and a slim loading indicator, then on to sign-in or the dashboard. Shown briefly, once per visit.

2. Sign-in area
   Full-screen navy gradient with slowly drifting abstract shapes and a glass panel.
   - First-time owner registration (shown only while no owner exists)
   - Email verification, with clear success and error states
   - Login and logout
   - Forgot password and set-new-password pages
   - Password show/hide button

3. App frame
   - Collapsible left sidebar, grouped:
     - Overview: Dashboard
     - Property: Rooms, Renters, Electricity Meters, Water Management
     - Finance: Billing, Payment Collection, Receipts, Reports
     - System: Notifications, Settings
   - Animated marker on the current page; the sidebar remembers whether it is collapsed; slide-in menu on phones.
   - Top bar: greeting, current Manila date and time, search (finds rooms in this phase), notification bell (reads the real notification log, empty for now), owner menu with logout.

4. Dashboard
   - Eight cards with count-up numbers: Total Rooms, Occupied Rooms, Vacant Rooms, Active Renters, Monthly Rental Income, Total Collections, Electricity Consumption, Outstanding Balances.
   - Five charts: Monthly Rental Collections, Electricity Consumption, Water Consumption, Occupancy Overview, Payment Performance.
   - All numbers come from your real records. Until records exist, cards show zero and charts show a clear "no data yet" state, never invented figures.

5. Rooms (fully working)
   - Table with search, sorting, status filter, pagination, status badges, loading skeletons and an empty state.
   - Add, edit and delete in a dialog, with inline validation and a confirmation before deleting.
   - Fields: Room Number, Description, Monthly Rent, Occupancy Status (Vacant, Occupied, Maintenance), Electricity Meter Number, Notes, and Maximum Occupants (defaults to 1).
   - Every room gets its own electricity meter, and a meter number cannot be reused.
   - A room cannot hold more active renters than its Maximum Occupants. This is enforced in the data itself, so it will hold when Renters arrives in a later phase.

6. Settings (fully working)
   Boarding House Name, Address, Owner Name, Owner Email, Owner Mobile Number, Electricity Rate, Water Billing Mode, Water Rate, Currency (PHP), Timezone (Asia/Manila), Receipt Footer.
   Water Billing Mode choices I will offer: Fixed per renter, Fixed per room, Metered, Included in rent. Tell me if yours differ.

7. Later-phase pages
   Renters, Electricity Meters, Water Management, Billing, Payment Collection, Receipts, Reports, Notifications: reachable, styled, and clearly marked as coming later, with no dummy buttons.

## The pull cord light switch

- A small cord with a capsule handle hangs from the top edge of the app, near the right side of the top bar, and also appears on the sign-in screen.
- Pull it down past the click point and let go, or simply click or tap it, to switch between Light and Dark. The handle flips, the cord swings, and the new look spreads out in a circle from where the cord hangs.
- The pull feel from your file is kept: the click point, the stiffer pull further down, the spring-back when released early, the sway when the pointer passes, and keyboard use (Enter or Space).
- Changed to fit ABL: two modes (Light and Dark) instead of Night, Dawn, Day and Dusk; ABL navy and blue instead of the lime and pink palettes; Plus Jakarta Sans instead of Outfit. The demo card with the dotted sun and moon, the self-playing demo and the page-wide number and arrow keys are left out, since they would get in the way of data entry.
- A full dark version of the navy design is added so the switch has something to switch to.
- Your choice is remembered on your account.

## Security

- Only the first person to register becomes the owner. After that, registration is closed: the registration screen disappears and the data layer itself refuses any second account.
- Every app page requires a signed-in owner; anyone else is sent to sign-in.
- All business records are readable and writable by the owner only.
- No private keys in the part of the app that runs in the browser.

## Build order

1. Turn on Lovable Cloud and email sign-in with verification.
2. Create all records and access rules.
3. Design foundations: colours, font, light and dark, shared buttons, tables, forms, dialogs, badges.
4. Splash and sign-in area.
5. App frame with sidebar and top bar, plus the pull cord.
6. Settings, then Rooms.
7. Dashboard cards and charts.
8. Later-phase pages.
9. Checks (below).

## Checks before I call it done

- Register the owner, confirm a second registration is refused, log in, log out, reset password.
- Signed-out visitors cannot open any app page or read any record.
- Add, edit and delete a room; duplicate room number and duplicate meter number are rejected.
- Automated test for the occupancy rule: a second active renter in a 1-person room is refused; allowed when Maximum Occupants is 2.
- Dashboard numbers match the rooms actually saved.
- Pull cord switches the look by pull, click and keyboard, and stays switched after reload.

## Technical details

- Stack: the project's existing TanStack Start + React + TypeScript + Tailwind v4 setup, with Lovable Cloud (PostgreSQL, authentication, row-level security). Motion via the `motion` library, charts via Recharts, shadcn components restyled through tokens in `src/styles.css`.
- Tables (UUID keys, foreign keys, indexes, `created_at`/`updated_at`, `numeric(12,2)` for money, `numeric(12,3)` for readings, check constraints): profiles, rooms, renters, room_assignments, electricity_meters, meter_readings, utility_rates, billing_records, billing_items, payments, receipts, notification_logs, system_settings, audit_logs.
- Additions beyond your list, each needed by a stated requirement:
  - `user_roles` table with an `owner` role and a `has_role()` security-definer function, so access rules never depend on a column in profiles.
  - `rooms.max_occupants` (default 1) for the occupancy rule.
  - `profiles.theme` for the remembered light/dark choice.
- Owner lock: the trigger that creates a profile and owner role on signup raises an error when an owner already exists, so signup fails at the database. A public, boolean-only `owner_exists()` function lets the sign-in screen decide whether to show registration.
- Row-level security on every table: all operations limited to `has_role(auth.uid(), 'owner')`; profiles also limited to the user's own row.
- Occupancy rule: trigger on room_assignments counting active assignments against `rooms.max_occupants`. Room status moves between Vacant and Occupied from assignments; Maintenance is set by hand.
- Room and its meter are created together in one database function, with a unique constraint on meter number and one meter per room.
- Protected pages live under an `_authenticated` layout route that checks the session; `/reset-password` stays public.
- Pull cord: the closed-form spring model, thresholds (64 / 90 / 132 px) and spring constants are ported from your file; the flood uses a circular reveal over the whole page with an instant switch as fallback and under reduced motion. The theme is applied before first paint to avoid a flash.
- Dashboard figures come from aggregate queries on rooms, room_assignments, billing_records, payments and meter_readings, in Asia/Manila month boundaries.

## Optional ideas

- Keep all four pull cord modes as four ABL colour moods instead of two.
- Audit log entries written automatically on every room and settings change.
