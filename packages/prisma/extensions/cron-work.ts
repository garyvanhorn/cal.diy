import { Prisma } from "../client";
import { markBookingWork, markTaskWork } from "../cron-work";

const asDate = (value: unknown) => (value instanceof Date || typeof value === "string" ? value : undefined);

type BookingData = { startTime?: unknown; status?: unknown };

const bookingWork = (data: BookingData, isNew: boolean) => ({
  startTime: asDate(data.startTime),
  // Only a new booking's creation time is now; the daily seed covers bookings moved to pending later.
  createdAt: isNew ? new Date() : undefined,
  pending: isNew && data.status === "PENDING",
});

export function cronWorkExtension() {
  return Prisma.defineExtension({
    query: {
      booking: {
        async create({ args, query }) {
          const result = await query(args);
          await markBookingWork(bookingWork(args.data, true));
          return result;
        },
        async update({ args, query }) {
          const result = await query(args);
          await markBookingWork(bookingWork(args.data, false));
          return result;
        },
        async upsert({ args, query }) {
          const result = await query(args);
          await markBookingWork(bookingWork(args.create, true));
          return result;
        },
      },
      task: {
        async create({ args, query }) {
          const result = await query(args);
          await markTaskWork(asDate(args.data.scheduledAt));
          return result;
        },
        async update({ args, query }) {
          const result = await query(args);
          // A failed attempt is retried at its new time, or on the next run if it has none.
          if (args.data.lastFailedAttemptAt !== undefined) await markTaskWork(asDate(args.data.scheduledAt));
          return result;
        },
      },
    },
  });
}
