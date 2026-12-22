import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isCronWorkDue, markBookingWork, markTaskWork, seedCronWork } from "./cron-work";

const reply = (results: unknown[]) =>
  new Response(JSON.stringify(results.map((result) => ({ result }))), { status: 200 });

const HOUR = 60 * 60 * 1000;
const sentCommands = (call = 0) => JSON.parse(fetchMock.mock.calls[call][1].body);
const fetchMock = vi.fn();

describe("cron-work", () => {
  beforeEach(() => {
    // This repo's Vitest config doesn't clear mocks between tests.
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("KV_REST_API_URL", "https://redis.test");
    vi.stubEnv("KV_REST_API_TOKEN", "test-token");
    fetchMock.mockResolvedValue(reply([]));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("is not due once seeded with nothing in the window", async () => {
    fetchMock.mockResolvedValue(reply(["0", 0]));
    expect(await isCronWorkDue(10 * HOUR)).toBe(false);
    expect(sentCommands()[1]).toEqual(["ZCOUNT", "cronslot:cron-work", 10 * HOUR - 70 * 60_000, 11 * HOUR]);
  });

  it("is due when a moment is in the window", async () => {
    fetchMock.mockResolvedValue(reply(["0", 1]));
    expect(await isCronWorkDue()).toBe(true);
  });

  it("is due until it has been seeded", async () => {
    fetchMock.mockResolvedValue(reply([null, 0]));
    expect(await isCronWorkDue()).toBe(true);
  });

  it("is due when Redis fails or isn't configured", async () => {
    fetchMock.mockRejectedValue(new Error("down"));
    expect(await isCronWorkDue()).toBe(true);
    vi.stubEnv("KV_REST_API_URL", "");
    expect(await isCronWorkDue()).toBe(true);
  });

  it("records each reminder send time still ahead, and swallows Redis errors", async () => {
    fetchMock.mockRejectedValue(new Error("down"));
    await expect(markBookingWork({ startTime: new Date(10 * HOUR) }, 0)).resolves.toBeUndefined();
    const scores = sentCommands().map((command: unknown[]) => command[2]);
    // 12, 24 and 48 h before the start have already passed.
    expect(scores).toEqual([9.5 * HOUR, 9 * HOUR, 8 * HOUR, 6 * HOUR]);
  });

  it("records organizer reminders only for a new booking awaiting approval", async () => {
    await markBookingWork({ createdAt: new Date(0), pending: false }, 0);
    expect(fetchMock).not.toHaveBeenCalled();
    await markBookingWork({ createdAt: new Date(0), pending: true }, 0);
    expect(sentCommands().map((command: unknown[]) => command[2])).toEqual([48 * HOUR, 24 * HOUR, 3 * HOUR]);
  });

  it("records a task at its scheduled time, or now when it is already due", async () => {
    await markTaskWork(new Date(5 * HOUR), HOUR);
    await markTaskWork(undefined, HOUR);
    expect(sentCommands(0)).toEqual([["ZADD", "cronslot:cron-work", 5 * HOUR, `at:${5 * HOUR}`]]);
    expect(sentCommands(1)).toEqual([["ZADD", "cronslot:cron-work", HOUR, `at:${HOUR}`]]);
  });

  it("seeds bookings and overdue tasks, dropping moments already handled", async () => {
    fetchMock.mockResolvedValue(reply([0, 1, 1, 1]));
    const seeded = await seedCronWork(
      { bookings: [{ startTime: new Date(10 * HOUR + 30 * 60_000) }], taskTimes: [new Date(0)] },
      10 * HOUR
    );
    expect(seeded).toBe(true);
    const [prune, marker, ...moments] = sentCommands();
    expect(prune).toEqual(["ZREMRANGEBYSCORE", "cronslot:cron-work", 1, 10 * HOUR - 70 * 60_000]);
    expect(marker).toEqual(["ZADD", "cronslot:cron-work", 0, "seeded"]);
    expect(moments.map((command: unknown[]) => command[2])).toEqual([10 * HOUR, 9.5 * HOUR, 10 * HOUR]);
  });
});
