// A record in Redis of the moments a background job has work, so the hourly timer can tell that
// nothing is due without querying the database. Every query wakes a scale-to-zero database for
// minutes, so the timer only runs the jobs in the hours next to one of these moments.

import process from "node:process";
import {
  ATTENDEE_REMINDER_OFFSET_OPTIONS_MINUTES,
  PENDING_BOOKING_REMINDER_INTERVALS_MINUTES,
} from "./cron-work-times";

const KEY = "cronslot:cron-work";
const SEEDED = "seeded";
const MINUTE = 60 * 1000;

// The run that handles a moment can be the hour before it (reminders go out on the last run before
// their send time) or the hour after it (tasks and pending reminders wait until their time has
// passed). The extra 10 minutes covers a late timer.
const LOOK_BACK_MS = 70 * MINUTE;
const LOOK_AHEAD_MS = 60 * MINUTE;

type Command = (string | number)[];

async function pipeline(commands: Command[]): Promise<unknown[] | null> {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;

  try {
    const response = await fetch(`${url}/pipeline`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) throw new Error(`Redis returned ${response.status}`);
    const results: { result?: unknown; error?: string }[] = await response.json();
    if (results.some((item) => item.error)) throw new Error("Redis command failed");
    return results.map((item) => item.result);
  } catch (error) {
    // Never fail a booking over this: the daily seed picks up anything missed.
    console.error("cron-work: Redis request failed", error instanceof Error ? error.message : error);
    return null;
  }
}

export type CronWorkBooking = { startTime?: Date | string; createdAt?: Date | string; pending?: boolean };

const toMs = (value: Date | string) => new Date(value).getTime();

/** Attendee reminder send times, and organizer reminders for a booking still awaiting approval. */
function bookingMoments({ startTime, createdAt, pending }: CronWorkBooking, now: number): number[] {
  const moments: number[] = [];
  if (startTime) {
    const startMs = toMs(startTime);
    for (const offset of ATTENDEE_REMINDER_OFFSET_OPTIONS_MINUTES) moments.push(startMs - offset * MINUTE);
  }
  if (pending && createdAt) {
    const createdMs = toMs(createdAt);
    for (const interval of PENDING_BOOKING_REMINDER_INTERVALS_MINUTES)
      moments.push(createdMs + interval * MINUTE);
  }
  return moments.filter((ms) => Number.isFinite(ms) && ms > now - LOOK_BACK_MS);
}

const addMoments = (moments: number[]): Command[] => moments.map((ms) => ["ZADD", KEY, ms, `at:${ms}`]);

export async function markBookingWork(booking: CronWorkBooking, now = Date.now()): Promise<void> {
  const commands = addMoments(bookingMoments(booking, now));
  if (commands.length) await pipeline(commands);
}

/** A task with no scheduled time runs on the next timer run. */
export async function markTaskWork(scheduledAt?: Date | string, now = Date.now()): Promise<void> {
  const ms = scheduledAt ? toMs(scheduledAt) : now;
  await pipeline(addMoments([Number.isFinite(ms) ? Math.max(ms, now) : now]));
}

export async function seedCronWork(
  { bookings, taskTimes }: { bookings: CronWorkBooking[]; taskTimes: Date[] },
  now = Date.now()
): Promise<boolean> {
  const results = await pipeline([
    ["ZREMRANGEBYSCORE", KEY, 1, now - LOOK_BACK_MS],
    // Score 0 keeps the marker outside every time window.
    ["ZADD", KEY, 0, SEEDED],
    ...addMoments(bookings.flatMap((booking) => bookingMoments(booking, now))),
    ...addMoments(taskTimes.map((time) => Math.max(toMs(time), now))),
  ]);
  return results !== null;
}

/** Answers true whenever it can't tell, so jobs are never skipped because Redis is missing. */
export async function isCronWorkDue(now = Date.now()): Promise<boolean> {
  const results = await pipeline([
    ["ZSCORE", KEY, SEEDED],
    ["ZCOUNT", KEY, now - LOOK_BACK_MS, now + LOOK_AHEAD_MS],
  ]);
  if (!results) return true;
  const [seeded, count] = results;
  return seeded === null || Number(count) > 0;
}
