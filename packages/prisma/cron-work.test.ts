import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isCronWorkDue, markCronWork } from "./cron-work";

const reply = (results: unknown[]) =>
  new Response(JSON.stringify(results.map((result) => ({ result }))), { status: 200 });

describe("cron-work", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("KV_REST_API_URL", "https://redis.test");
    vi.stubEnv("KV_REST_API_TOKEN", "test-token");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("is not due once seeded with nothing in the window", async () => {
    fetchMock.mockResolvedValue(reply(["0", 0]));
    expect(await isCronWorkDue()).toBe(false);
  });

  it("is due when a booking is in the window", async () => {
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

  it("records the write and the booking start, and swallows Redis errors", async () => {
    fetchMock.mockRejectedValue(new Error("down"));
    await expect(markCronWork(new Date(5000), 1000)).resolves.toBeUndefined();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual([
      ["ZADD", "cronslot:cron-work", 1000, "write"],
      ["ZADD", "cronslot:cron-work", 5000, "start:5000"],
    ]);
  });
});
