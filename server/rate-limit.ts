import { TRPCError } from "@trpc/server";
import type { Request, Response } from "express";

export type RateLimitConfig = {
  limit: number;
  windowMs: number;
};

type Bucket = { count: number; resetAt: number; lastSeenAt: number };

const MAX_BUCKETS = 20_000;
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

export function enforceRateLimit(
  req: Pick<Request, "headers" | "ip" | "socket">,
  res: Pick<Response, "setHeader">,
  scope: string,
  identifiers: { userId?: number | string; deviceId?: string },
  config: RateLimitConfig,
): void {
  const now = Date.now();
  cleanup(now);
  const dimensions = [`ip:${requestIp(req)}`];
  if (identifiers.userId !== undefined) dimensions.push(`user:${identifiers.userId}`);
  if (identifiers.deviceId) dimensions.push(`device:${identifiers.deviceId}`);
  const keys = dimensions.map((dimension) => `${scope}:${dimension}`);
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
