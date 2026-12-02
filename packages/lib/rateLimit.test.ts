import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { durationToMs, rateLimiter } from "./rateLimit";

const fetchMock = vi.fn();

describe("rateLimiter", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("UNKEY_ROOT_KEY", "");
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
    vi.stubEnv("KV_REST_API_URL", "");
    vi.stubEnv("KV_REST_API_TOKEN", "");
    vi.stubEnv("NEXT_PUBLIC_IS_E2E", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  describe("without a configured backend", () => {
    it("allows requests outside production", async () => {
      vi.stubEnv("NODE_ENV", "development");
      const result = await rateLimiter()({ identifier: "ip" });
      expect(result.success).toBe(true);
    });

    it("rejects requests in production", async () => {
      vi.stubEnv("NODE_ENV", "production");
      const result = await rateLimiter()({ identifier: "ip" });
      expect(result.success).toBe(false);
    });

    it("allows requests in production E2E runs", async () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("NEXT_PUBLIC_IS_E2E", "1");
      const result = await rateLimiter()({ identifier: "ip" });
      expect(result.success).toBe(true);
    });
  });

  describe("with Upstash", () => {
    beforeEach(() => {
      vi.stubEnv("KV_REST_API_URL", "https://example.upstash.io/");
      vi.stubEnv("KV_REST_API_TOKEN", "test-token");
    });

    const respondWithCount = (count: number) =>
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify([{ result: count }, { result: 1 }]), { status: 200 })
      );

    it("allows requests up to the core limit", async () => {
      respondWithCount(10);
      const result = await rateLimiter()({ identifier: "ip" });
      expect(result).toMatchObject({ success: true, limit: 10, remaining: 0 });

      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("https://example.upstash.io/pipeline");
      expect(init.headers.Authorization).toBe("Bearer test-token");
      const [incr, expire] = JSON.parse(init.body);
      expect(incr[0]).toBe("INCRBY");
      expect(incr[1]).toMatch(/^ratelimit:core:ip:\d+$/);
      expect(expire).toEqual(["PEXPIRE", incr[1], "60000"]);
    });

    it("rejects requests over the limit", async () => {
      respondWithCount(11);
      const result = await rateLimiter()({ identifier: "ip" });
      expect(result.success).toBe(false);
    });

    it("uses the forced slow mode namespace for banned identifiers", async () => {
      vi.stubEnv("IP_BANLIST", JSON.stringify(["1.2.3.4"]));
      respondWithCount(1);
      await rateLimiter()({ identifier: "1.2.3.4" });
      const [incr] = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(incr[1]).toMatch(/^ratelimit:forcedSlowMode:/);
    });

    it("fails closed in production when Upstash errors", async () => {
      vi.stubEnv("NODE_ENV", "production");
      fetchMock.mockRejectedValueOnce(new Error("network down"));
      const result = await rateLimiter()({ identifier: "ip" });
      expect(result.success).toBe(false);
    });

    it("fails open outside production when Upstash errors", async () => {
      vi.stubEnv("NODE_ENV", "development");
      fetchMock.mockResolvedValueOnce(new Response("nope", { status: 500 }));
      const result = await rateLimiter()({ identifier: "ip" });
      expect(result.success).toBe(true);
    });
  });
});

describe("durationToMs", () => {
  it("converts supported units", () => {
    expect(durationToMs("60s")).toBe(60_000);
    expect(durationToMs("10m")).toBe(600_000);
    expect(durationToMs("30d")).toBe(30 * 86_400_000);
    expect(durationToMs(500)).toBe(500);
  });
});
