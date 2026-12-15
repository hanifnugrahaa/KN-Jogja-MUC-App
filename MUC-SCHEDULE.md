# MUC Schedule

Public home → **MUC Schedule** opens the dated weekly calendar. Choose a month, browse weeks, or use Today. Times are Asia/Jakarta (WIB), 09:00–19:00 in 15-minute increments.

## Roles

- Public: view slots, participant names, module, lesson and public status. No cancellation reasons, emails, passwords or Auth user IDs are returned.
- Schedule account: `teacher@knjogja.com`, managed through Supabase Auth. Its user UUID is allowlisted in `muc_schedule_editors`. It has no coordinator or student-directory privileges. Passwords belong only in Supabase Auth, never in source code.
- Coordinator: existing `muc_trainers` access. Open, move, resize and remove empty slots; review cancellations and mark past slots completed.

## Coordinator workflow

Dashboard → MUC → **MUC Schedule** → New slot, or drag across an empty day column. Choose date, start/end, allowed activities and optional supervisor. Empty future slots can be dragged to another day/time or resized from their top/bottom edge; saving the confirmation form commits the change. Touch users use New slot/Edit slot.

Available slots are deliberately created by the coordinator. Blank time is not automatically available. A slot supports MUC, Training, Self Learning, or any combination. Slots cannot overlap.

## Booking and cancellation

- Teacher login is inside the public schedule popup; the shared account also gets a schedule-only view at `/trainer`.
- Each slot holds at most two individual bookings. Each teacher chooses their own activity, module and lesson range (for example L1-L4).
- Zero bookings = green. One booking = blue with one place left. Two bookings = blue/full.
- The server serializes writes, validates capacity, blocks duplicate/overlapping teacher bookings, and checks dated academic sessions and recurring regular classes. Supervisor class conflicts are checked when opening or changing slots.
- Cancellation requires a reason. Pending requests retain capacity and remain visible on the calendar. Coordinator sees a pending badge and Cancellation requests tab.
- Approval cancels that individual booking and frees one place. Rejection restores Scheduled and keeps the place reserved. Decisions and requests have server timestamps and an audit trail.
- Shared-login users can submit requests for any booking. Names are selected explicitly; the system cannot identify the individual person behind a shared login.
- Booked slots cannot be moved. Resolve participant cancellations first. Removing a slot is an audited cancellation, not a hard delete.
- Complete past slots only after the end time. This changes schedule status only: attendance and part-time compensation continue through the separate academic workflow.

## Data and sync

Tables: `muc_schedule_slots`, `muc_schedule_bookings`, `muc_schedule_editors`, `muc_schedule_audit`. RLS denies direct client writes/reads; validated RPCs return only the payload appropriate to each role. Slot/booking revisions reject stale edits and decisions. A global transaction lock protects simultaneous bookings.

Public Broadcast events contain only a refresh marker. Browsers reread the current month after changes. Visibility/reconnect refresh and a 30-second fallback keep views current if WebSocket delivery is interrupted. Calendar data loads all weeks in the selected month together, including boundary dates; switching week reuses it.

## Verification

`npm test` includes date arithmetic and booking cutoff tests. Run transactional SQL checks with the linked Supabase CLI:

```
supabase db query --linked --file supabase/tests/muc_booking_schedule.sql
supabase db query --linked --file supabase/tests/muc_schedule_conflicts.sql
```

Real browser verification covered coordinator and shared-account sign-in, anonymous live updates, two participants/full capacity, cancellation rejection/re-request/approval, mobile overflow, weekly navigation, drag-create/move/resize, restricted shared-account dashboard, and sign-out. A real concurrent API check submitted three bookings and accepted exactly two. Temporary fixtures were removed afterward.
