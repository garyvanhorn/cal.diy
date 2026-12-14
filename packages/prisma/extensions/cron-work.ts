import { Prisma } from "../client";
import { markCronWork } from "../cron-work";

const asDate = (value: unknown) => (value instanceof Date || typeof value === "string" ? value : undefined);

export function cronWorkExtension() {
  return Prisma.defineExtension({
    query: {
      booking: {
        async create({ args, query }) {
          const result = await query(args);
          await markCronWork(asDate(args.data.startTime));
          return result;
        },
        async update({ args, query }) {
          const result = await query(args);
          await markCronWork(asDate(args.data.startTime));
          return result;
        },
        async upsert({ args, query }) {
          const result = await query(args);
          await markCronWork(asDate(args.create.startTime));
          return result;
        },
      },
    },
  });
}
