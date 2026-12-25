import { TRPCError } from "@trpc/server";
import type { Request, Response } from "express";

export type RateLimitConfig = {
  limit: number;
  windowMs: number;
};

type Bucket = { count: number; resetAt: number; lastSeenAt: number };
type RedisCommandResponse = { result?: unknown; error?: string };

const MAX_BUCKETS = 20_000;
const REDIS_TIMEOUT_MS = 350;
const buckets = new Map<string, Bucket>();

function requestIp(req: Pick<Request, "headers" | "ip" | "socket">): string {
  const forwarded = req.headers["x-forwarded-for"];
  const firstForwarded = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(",")[0];
  return (firstForwarded?.trim() || req.ip?.trim() || req.socket.remoteAddress?.trim() || "unknown");
}

function cleanup(now: number): void {
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
  while (buckets.size > MAX_BUCKETS) {
    const oldest = buckets.keys().next().value as string | undefined;
    if (!oldest) break;
    buckets.delete(oldest);
  }
}

function dimensionsFor(
  req: Pick<Request, "headers" | "ip" | "socket">,
  identifiers: { userId?: number | string; deviceId?: string },
  scope: string,
): string[] {
  const dimensions = [`ip:${requestIp(req)}`];
  if (identifiers.userId !== undefined) dimensions.push(`user:${identifiers.userId}`);
  if (identifiers.deviceId) dimensions.push(`device:${identifiers.deviceId}`);
  return dimensions.map((dimension) => `elaka:rate:${scope}:${dimension}`);
}

function fallbackRateLimit(
  keys: string[],
  res: Pick<Response, "setHeader">,
  config: RateLimitConfig,
): void {
  const now = Date.now();
  cleanup(now);
  let retryAfterSeconds = 0;

  for (const key of keys) {
    const previous = buckets.get(key);
    const bucket = previous && previous.resetAt > now
      ? previous
      : { count: 0, resetAt: now + config.windowMs, lastSeenAt: now };
    bucket.count += 1;
    bucket.lastSeenAt = now;
    buckets.delete(key);
    buckets.set(key, bucket);
    if (bucket.count > config.limit) {
      retryAfterSeconds = Math.max(retryAfterSeconds, Math.ceil((bucket.resetAt - now) / 1000));
    }
  }

  cleanup(now);
  if (retryAfterSeconds > 0) {
    res.setHeader("Retry-After", String(retryAfterSeconds));
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "Too many requests. Please try again later.",
    });
  }
}

async function redisIncrement(
  key: string,
  windowSeconds: number,
): Promise<{ count: number; resetAfterSeconds: number } | null> {
  const url = process.env.REDIS_REST_URL?.trim();
  const token = process.env.REDIS_REST_TOKEN?.trim();
  if (!url || !token) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REDIS_TIMEOUT_MS);
  try {
    // Upstash Redis REST supports EVAL, making INCR and first-write EXPIRE atomic.
    const script = "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]); end; return n";
    const response = await fetch(url.replace(/\/$/, ""), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(["EVAL", script, "1", key, String(windowSeconds)]),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as RedisCommandResponse;
    const count = Number(payload.result);
    if (!Number.isSafeInteger(count) || count < 1 || payload.error) return null;
    return { count, resetAfterSeconds: windowSeconds };
  } catch {
    // Redis is an optimization; never make a request fail merely because Redis is down.
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function enforceRateLimit(
  req: Pick<Request, "headers" | "ip" | "socket">,
  res: Pick<Response, "setHeader">,
  scope: string,
  identifiers: { userId?: number | string; deviceId?: string },
  config: RateLimitConfig,
): Promise<void> {
  const keys = dimensionsFor(req, identifiers, scope);
  const windowSeconds = Math.max(1, Math.ceil(config.windowMs / 1000));
  let retryAfterSeconds = 0;
  let redisAvailable = Boolean(process.env.REDIS_REST_URL?.trim() && process.env.REDIS_REST_TOKEN?.trim());

  if (redisAvailable) {
    for (const key of keys) {
      const result = await redisIncrement(key, windowSeconds);
      if (!result) {
        redisAvailable = false;
        break;
      }
      if (result.count > config.limit) {
        retryAfterSeconds = Math.max(retryAfterSeconds, result.resetAfterSeconds);
      }
    }
  }

  if (!redisAvailable) {
    fallbackRateLimit(keys, res, config);
    return;
  }

  if (retryAfterSeconds > 0) {
    res.setHeader("Retry-After", String(retryAfterSeconds));
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "Too many requests. Please try again later.",
    });
  }
}

/** Test-only state reset; does not affect Redis. */
export function resetRateLimitState(): void {
  buckets.clear();
}
