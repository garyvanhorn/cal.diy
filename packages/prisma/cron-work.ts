// A record in Redis of when bookings happen, so the background-job timer can tell that nothing is
// due without querying the database. Every query wakes a scale-to-zero database for minutes.

import process from "node:process";

const KEY = "cronslot:cron-work";
const SEEDED = "seeded";
const HOUR = 60 * 60 * 1000;
// Covers meeting-ended jobs, and pending-approval reminders sent up to 48 h after a booking is made.
const LOOK_BACK_MS = 72 * HOUR;
// The longest attendee reminder (48 h) plus the hourly timer and some slack.
const LOOK_AHEAD_MS = 50 * HOUR;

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

const addStartTimes = (startTimes: (Date | string)[]): Command[] =>
  startTimes.map((startTime) => {
    const ms = new Date(startTime).getTime();
    return ["ZADD", KEY, ms, `start:${ms}`];
  });

export async function markCronWork(startTime?: Date | string, now = Date.now()): Promise<void> {
  await pipeline([["ZADD", KEY, now, "write"], ...addStartTimes(startTime ? [startTime] : [])]);
}

export async function seedCronWork(startTimes: Date[], now = Date.now()): Promise<boolean> {
  const results = await pipeline([
    ["ZREMRANGEBYSCORE", KEY, 1, now - LOOK_BACK_MS],
    // Score 0 keeps the marker outside every time window.
    ["ZADD", KEY, 0, SEEDED],
    ...addStartTimes(startTimes),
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
