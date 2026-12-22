// Shared by the reminder jobs and the cron-work record in Redis, which must agree on when each job has
// work. Kept free of imports so the event-type settings page can use it too.

export const ATTENDEE_REMINDER_OFFSET_OPTIONS_MINUTES = [30, 60, 2 * 60, 4 * 60, 12 * 60, 24 * 60, 48 * 60];

export const PENDING_BOOKING_REMINDER_INTERVALS_MINUTES = [48 * 60, 24 * 60, 3 * 60];
