import process from "node:process";
import { getAttendeeReminderRepository } from "@calcom/features/bookings/di/AttendeeReminderRepository.container";
import { Task } from "@calcom/features/tasker/repository";
import { isCronWorkDue, seedCronWork } from "@calcom/prisma/cron-work";
import { defaultResponderForAppDir } from "app/api/defaultResponderForAppDir";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

/**
 * The background-job timer asks this before running anything. Without `seed` it never touches the
 * database; with it (once a day) it reloads upcoming bookings and unfinished tasks in case a write was missed.
 */
async function handler(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ message: "Not authenticated" }, { status: 401 });
  }

  if (request.nextUrl.searchParams.has("seed")) {
    const [bookings, taskTimes] = await Promise.all([
      getAttendeeReminderRepository().findCronWorkSince(new Date()),
      Task.findUnfinishedScheduledTimes(),
    ]);
    return NextResponse.json({
      seeded: await seedCronWork({ bookings, taskTimes }),
      bookings: bookings.length,
      tasks: taskTimes.length,
    });
  }

  return NextResponse.json({ due: await isCronWorkDue() });
}

export const GET = defaultResponderForAppDir(handler);
