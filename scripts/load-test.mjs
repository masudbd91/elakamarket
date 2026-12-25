#!/usr/bin/env node

/**
 * Synthetic load test (safe by default):
 *   pnpm load:test                         # 30s, 5 workers, local health endpoint
 *   LOAD_TEST_DURATION_SECONDS=60 LOAD_TEST_CONCURRENCY=20 pnpm load:test
 *   LOAD_TEST_BASE_URL=http://127.0.0.1:3000 pnpm load:test
 *
 * Staged profiles:
 *   smoke:  2 workers for 10s
 *   baseline: 5 workers for 30s (default)
 *   stress:  20 workers for 60s
 *
 * This harness only calls GET /api/health. It refuses production-looking hosts and
 * NODE_ENV=production unless LOAD_TEST_ALLOW_PRODUCTION=true is explicitly supplied.
 * Never use that override without an approved test window and isolated test data.
 */

const profile = process.env.LOAD_TEST_PROFILE;
const profiles = {
  smoke: { concurrency: 2, duration: 10 },
  baseline: { concurrency: 5, duration: 30 },
  stress: { concurrency: 20, duration: 60 },
};
const selected = profiles[profile] ?? profiles.baseline;
const baseUrl = (process.env.LOAD_TEST_BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const concurrency = Number(process.env.LOAD_TEST_CONCURRENCY ?? selected.concurrency);
const durationSeconds = Number(process.env.LOAD_TEST_DURATION_SECONDS ?? selected.duration);
const allowProduction = process.env.LOAD_TEST_ALLOW_PRODUCTION === "true";

if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 500) {
  throw new Error("LOAD_TEST_CONCURRENCY must be an integer between 1 and 500");
}
if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 3600) {
  throw new Error("LOAD_TEST_DURATION_SECONDS must be between 0 and 3600");
}

const target = new URL(`${baseUrl}/api/health`);
const productionLooking = process.env.NODE_ENV === "production" ||
  /(^|\.)prod(uction)?([.-]|$)/i.test(target.hostname) ||
  /(^|\.)api\.elaka/i.test(target.hostname);
if (productionLooking && !allowProduction) {
  throw new Error("Refusing to run against a production-looking target. Set LOAD_TEST_ALLOW_PRODUCTION=true only for an approved test window.");
}

const latencies = [];
let total = 0;
let successes = 0;
let tooManyRequests = 0;
let serverErrors = 0;
let otherErrors = 0;
let stop = false;

async function worker() {
  while (!stop) {
    const started = performance.now();
    try {
      const response = await fetch(target, { signal: AbortSignal.timeout(10_000) });
      const elapsed = performance.now() - started;
      latencies.push(elapsed);
      total += 1;
      if (response.status >= 200 && response.status < 300) successes += 1;
      else if (response.status === 429) tooManyRequests += 1;
      else if (response.status >= 500) serverErrors += 1;
      else otherErrors += 1;
    } catch {
      total += 1;
      otherErrors += 1;
    }
  }
}

const endAt = Date.now() + durationSeconds * 1000;
console.log(JSON.stringify({ event: "load_test.started", target: target.origin, path: target.pathname, concurrency, durationSeconds, profile: profile ?? "baseline" }));
const workers = Array.from({ length: concurrency }, () => worker());
await new Promise((resolve) => setTimeout(resolve, Math.max(0, endAt - Date.now())));
stop = true;
await Promise.all(workers);

latencies.sort((a, b) => a - b);
const percentile = (p) => latencies.length === 0 ? null : latencies[Math.min(latencies.length - 1, Math.ceil(latencies.length * p) - 1)];
const elapsedSeconds = durationSeconds;
const rate = (count) => total === 0 ? 0 : (count / total) * 100;
console.log(JSON.stringify({
  event: "load_test.completed",
  target: target.origin,
  path: target.pathname,
  requests: total,
  throughputRps: Number((total / elapsedSeconds).toFixed(2)),
  successfulRequests: successes,
  p50Ms: percentile(0.5) === null ? null : Number(percentile(0.5).toFixed(2)),
  p95Ms: percentile(0.95) === null ? null : Number(percentile(0.95).toFixed(2)),
  p99Ms: percentile(0.99) === null ? null : Number(percentile(0.99).toFixed(2)),
  rate429Percent: Number(rate(tooManyRequests).toFixed(2)),
  rate5xxPercent: Number(rate(serverErrors).toFixed(2)),
  otherErrorRatePercent: Number(rate(otherErrors).toFixed(2)),
}));
