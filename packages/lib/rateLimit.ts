import process from "node:process";
import { type LimitOptions, Ratelimit, type RatelimitResponse } from "@unkey/ratelimit";
import { isIpInBanListString } from "./getIP";
import logger from "./logger";

const log = logger.getSubLogger({ prefix: ["RateLimit"] });

export type { RatelimitResponse };

type RateLimitingType =
  | "core"
  | "forcedSlowMode"
  | "common"
  | "api"
  | "ai"
  | "sms"
  | "smsMonth"
  | "instantMeeting";

export type RateLimitHelper = {
  rateLimitingType?: RateLimitingType;
  identifier: string;
  opts?: LimitOptions;
  /**
   * Using a callback instead of a regular return to provide headers even
   * when the rate limit is reached and an error is thrown.
   **/
  onRateLimiterResponse?: (response: RatelimitResponse) => void;
};

export const API_KEY_RATE_LIMIT = 30;

type Duration = `${number}${"ms" | "s" | "m" | "h" | "d"}`;

const LIMITS: Record<RateLimitingType, { limit: number; duration: Duration }> = {
  core: { limit: 10, duration: "60s" },
  instantMeeting: { limit: 1, duration: "10m" },
  common: { limit: 200, duration: "60s" },
  forcedSlowMode: { limit: 1, duration: "30s" },
  api: { limit: API_KEY_RATE_LIMIT, duration: "60s" },
  ai: { limit: 20, duration: "1d" },
  sms: { limit: 50, duration: "5m" },
  smsMonth: { limit: 250, duration: "30d" },
};

const UNIT_MS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

export function durationToMs(duration: Duration | number): number {
  if (typeof duration === "number") return duration;
  const match = /^(\d+)\s*(ms|s|m|h|d)$/.exec(duration);
  if (!match) throw new Error(`Unsupported rate limit duration: ${duration}`);
  return Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS];
}

// Without a working limiter, public endpoints that send email (booking, verify-code,
// forgot-password) can be abused without bound, so production fails closed.
function shouldFailClosed() {
  return process.env.NODE_ENV === "production" && !process.env.NEXT_PUBLIC_IS_E2E;
}

const allowResponse = (): RatelimitResponse => ({ success: true, limit: 10, remaining: 999, reset: 0 });
const denyResponse = (): RatelimitResponse => ({
  success: false,
  limit: 0,
  remaining: 0,
  reset: Date.now() + 60_000,
});
const fallbackResponse = () => (shouldFailClosed() ? denyResponse() : allowResponse());

function getUpstashConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return { url: url.replace(/\/$/, ""), token };
}

type Limiter = (identifier: string, opts?: LimitOptions) => Promise<RatelimitResponse>;

function createUpstashLimiter(
  { url, token }: { url: string; token: string },
  namespace: RateLimitingType
): Limiter {
  return async (identifier, opts) => {
    const limit = opts?.limit?.limit ?? LIMITS[namespace].limit;
    const windowMs = durationToMs(opts?.limit?.duration ?? LIMITS[namespace].duration);
    const cost = opts?.cost ?? 1;
    const windowStart = Math.floor(Date.now() / windowMs) * windowMs;
    const reset = windowStart + windowMs;
    const key = `ratelimit:${namespace}:${identifier}:${windowStart}`;

    try {
      const response = await fetch(`${url}/pipeline`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify([
          ["INCRBY", key, String(cost)],
          ["PEXPIRE", key, String(windowMs)],
        ]),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error(`Upstash responded with ${response.status}`);
      const [incr] = (await response.json()) as [{ result?: number; error?: string }];
      if (typeof incr?.result !== "number") throw new Error(incr?.error ?? "Unexpected Upstash response");
      const used = incr.result;
      return { success: used <= limit, limit, remaining: Math.max(0, limit - used), reset };
    } catch (err) {
      log.error("Upstash rate limiter failed", {
        error: err instanceof Error ? err.message : String(err),
        namespace,
        identifier,
      });
      return fallbackResponse();
    }
  };
}

function createUnkeyLimiter(rootKey: string, namespace: RateLimitingType): Limiter {
  const ratelimit = new Ratelimit({
    rootKey,
    namespace,
    ...LIMITS[namespace],
    timeout: { fallback: fallbackResponse, ms: 5000 },
    onError: (err: Error, identifier: string) => {
      log.error("Unkey rate limiter encountered unknown error", {
        error: err.message,
        stack: err.stack,
        identifier,
        timestamp: new Date().toISOString(),
      });
      return fallbackResponse();
    },
  });
  return (identifier, opts) => ratelimit.limit(identifier, opts);
}

let warned = false;

export function rateLimiter() {
  const { UNKEY_ROOT_KEY } = process.env;
  const upstash = getUpstashConfig();

  if (!UNKEY_ROOT_KEY && !upstash) {
    if (!warned) {
      if (shouldFailClosed()) {
        log.error(
          "No rate limiter configured (set KV_REST_API_URL/KV_REST_API_TOKEN or UNKEY_ROOT_KEY); rejecting rate-limited requests."
        );
      } else {
        log.warn("Disabled because no UNKEY_ROOT_KEY or Upstash REST credentials were found.");
      }
      warned = true;
    }
    return async (_: RateLimitHelper) => fallbackResponse();
  }

  const limiters = new Map<RateLimitingType, Limiter>();
  const getLimiter = (namespace: RateLimitingType) => {
    let limiter = limiters.get(namespace);
    if (!limiter) {
      limiter = upstash
        ? createUpstashLimiter(upstash, namespace)
        : createUnkeyLimiter(UNKEY_ROOT_KEY as string, namespace);
      limiters.set(namespace, limiter);
    }
    return limiter;
  };

  async function rateLimit({ rateLimitingType = "core", identifier, opts }: RateLimitHelper) {
    if (isIpInBanListString(identifier)) {
      return await getLimiter("forcedSlowMode")(identifier, opts);
    }

    return await getLimiter(rateLimitingType)(identifier, opts);
  }

  return rateLimit;
}
