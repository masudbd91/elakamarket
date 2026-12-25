import crypto from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";

export type RequestMetrics = {
  requests: number;
  totalLatencyMs: number;
  statusCounts: Record<string, number>;
};

const metrics: RequestMetrics = {
  requests: 0,
  totalLatencyMs: 0,
  statusCounts: {},
};

const SENSITIVE_KEY = /(authorization|cookie|token|secret|password|otp|one.?time|phone|mobile|chat|message|body|content|text|code)/i;
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

export function sanitizeLogFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeLogFields);
  if (!value || typeof value !== "object") return value;

  const sanitized: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (SENSITIVE_KEY.test(key)) continue;
    sanitized[key] = sanitizeLogFields(child);
  }
  return sanitized;
}

function writeLog(event: string, fields: Record<string, unknown>): void {
  const payload = sanitizeLogFields({
    event,
    timestamp: new Date().toISOString(),
    ...fields,
  });
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

export function getRequestMetrics(): RequestMetrics {
  return {
    requests: metrics.requests,
    totalLatencyMs: metrics.totalLatencyMs,
    statusCounts: { ...metrics.statusCounts },
  };
}

export function resetRequestMetrics(): void {
  metrics.requests = 0;
  metrics.totalLatencyMs = 0;
  metrics.statusCounts = {};
}

export function requestLoggingMiddleware(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const candidate = req.header("x-request-id");
    const requestId = candidate && SAFE_REQUEST_ID.test(candidate) ? candidate : crypto.randomUUID();
    const startedAt = process.hrtime.bigint();
    res.setHeader("x-request-id", requestId);

    writeLog("request.started", {
      requestId,
      method: req.method,
      path: req.path,
    });

    res.once("finish", () => {
      const latencyMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      const status = res.statusCode;
      metrics.requests += 1;
      metrics.totalLatencyMs += latencyMs;
      const statusClass = `${Math.floor(status / 100)}xx`;
      metrics.statusCounts[statusClass] = (metrics.statusCounts[statusClass] ?? 0) + 1;
      writeLog("request.completed", {
        requestId,
        method: req.method,
        path: req.path,
        status,
        statusClass,
        latencyMs: Math.round(latencyMs * 100) / 100,
      });
    });

    next();
  };
}

export function requestErrorLoggingMiddleware(
  error: unknown,
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const requestId = res.getHeader("x-request-id");
  writeLog("request.error", {
    requestId: typeof requestId === "string" ? requestId : undefined,
    method: req.method,
    path: req.path,
    errorType: error instanceof Error ? error.name : "UnknownError",
  });
  next(error);
}
