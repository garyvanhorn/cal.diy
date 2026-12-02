import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkCfTurnstileToken, INVALID_CLOUDFLARE_TOKEN_ERROR } from "./checkCfTurnstileToken";

const fetchMock = vi.fn();

describe("checkCfTurnstileToken", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("CLOUDFLARE_TURNSTILE_SECRET", "");
    vi.stubEnv("NEXT_PUBLIC_IS_E2E", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it("skips the check outside production when no secret is set", async () => {
    vi.stubEnv("NODE_ENV", "development");
    await expect(checkCfTurnstileToken({ remoteIp: "1.1.1.1" })).resolves.toEqual({ success: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects requests in production when no secret is set", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await expect(checkCfTurnstileToken({ token: "t", remoteIp: "1.1.1.1" })).rejects.toMatchObject({
      statusCode: 503,
    });
  });

  it("skips the check in E2E runs", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_IS_E2E", "1");
    await expect(checkCfTurnstileToken({ remoteIp: "1.1.1.1" })).resolves.toEqual({ success: true });
  });

  describe("with a secret", () => {
    beforeEach(() => {
      vi.stubEnv("CLOUDFLARE_TURNSTILE_SECRET", "secret");
    });

    it("rejects a missing token", async () => {
      await expect(checkCfTurnstileToken({ remoteIp: "1.1.1.1" })).rejects.toMatchObject({
        statusCode: 401,
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("rejects a token Cloudflare does not accept", async () => {
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ success: false })));
      await expect(checkCfTurnstileToken({ token: "bad", remoteIp: "1.1.1.1" })).rejects.toMatchObject({
        statusCode: 401,
        message: INVALID_CLOUDFLARE_TOKEN_ERROR,
      });
    });

    it("rejects when Cloudflare cannot be reached", async () => {
      fetchMock.mockRejectedValueOnce(new Error("network down"));
      await expect(checkCfTurnstileToken({ token: "t", remoteIp: "1.1.1.1" })).rejects.toMatchObject({
        statusCode: 503,
      });
    });

    it("accepts a valid token", async () => {
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ success: true })));
      await expect(checkCfTurnstileToken({ token: "good", remoteIp: "1.1.1.1" })).resolves.toMatchObject({
        success: true,
      });
      const body = fetchMock.mock.calls[0][1].body as URLSearchParams;
      expect(body.get("secret")).toBe("secret");
      expect(body.get("response")).toBe("good");
    });
  });
});
