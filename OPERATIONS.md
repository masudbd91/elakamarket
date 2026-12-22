# Elaka production operations

This runbook covers the production Express container and the managed MySQL database. Keep credentials, connection strings, API keys, and backup credentials in the platform's secret/environment-variable store; do not put them in this repository.

## Release and migration sequence

1. Build and validate the candidate image from the intended commit. Run `pnpm check`, `pnpm test`, `pnpm build`, and `git diff --check` before publishing an image. The image starts with `NODE_ENV=production` and requires `DATABASE_URL` at runtime.
2. Apply database migrations as a controlled pre-deployment step with the same `DATABASE_URL` used by the application: `pnpm db:push`. Prefer additive, backward-compatible schema changes first (new nullable columns/tables and code that can read both shapes). Deploy the application only after the migration succeeds.
3. For destructive or incompatible changes, use expand/contract sequencing: deploy code that supports both schemas, migrate/backfill, verify reads and writes, then deploy the cleanup code and remove obsolete schema in a later release. Do not run migrations concurrently from every application replica.
4. Start the new revision and wait for readiness. `GET /api/health` is liveness only; `GET /api/readiness` (or `/api/ready`) is the traffic gate and returns `503` until the production database is configured and answers `SELECT 1`.
5. Confirm error rate, latency, database connectivity, and application logs before increasing traffic. Keep the previous image available until the observation window is complete.

## Probes and shutdown

- **Liveness:** `GET /api/health` verifies that the Node/Express process can answer and does not query MySQL. Use it to restart a wedged process, not to decide whether it can receive production traffic.
- **Readiness:** `GET /api/readiness` verifies the required MySQL dependency. It returns `200` with `{ "ready": true, "database": "connected" }` when usable and `503` with a safe failure state otherwise. It does not expose credentials or raw database errors.
- The Docker image healthcheck calls liveness on `127.0.0.1:3000` every 30 seconds, with a 20-second startup grace period and three retries. Configure the platform's traffic/readiness check separately against `/api/readiness`.
- The process runs as the unprivileged `node` user. It is launched directly with `node` so signals reach the application process. On `SIGTERM` or `SIGINT`, the server stops accepting new connections, drains existing HTTP requests, closes the MySQL pool, and exits; a ten-second safety timeout prevents a stuck shutdown from hanging indefinitely.

## Monitoring and alerts

Review structured request/error logs and the platform's container events after every deployment. Alert on any of the following:

- liveness failures or repeated container restarts;
- readiness `503` responses, especially sustained database `unavailable` states;
- elevated HTTP 5xx responses, request latency, or timeout rates;
- MySQL connection errors, saturation, lock/deadlock signals, storage growth, and backup failures;
- shutdowns that hit the ten-second timeout.

A liveness success with readiness failure means the process is alive but should not receive traffic. Do not silence readiness alerts merely because `/api/health` is green.

## Rollback

1. Stop or pause the rollout and capture the release identifier, migration status, timestamps, and relevant logs.
2. If the schema remains backward-compatible, redeploy the last known-good image and verify readiness before restoring traffic.
3. Never blindly roll back application code across an incompatible migration. If a migration was additive, leave it in place; if data was transformed or removed, restore into an isolated database first, validate the recovery plan, and follow the database provider's point-in-time recovery procedure.
4. After rollback, exercise health/readiness, authentication, listing creation, media access, and chat paths. Record whether the rollback is temporary and create a follow-up task for any required contract migration.

## Backup and restore

- Use the managed MySQL provider's automated backups and point-in-time recovery where available. Verify retention, encryption, access controls, and the recovery point objective/ recovery time objective with the platform owner.
- Back up before destructive schema/data work and retain an immutable copy according to the service's policy. Test restores on a separate database on a schedule; a backup that has never been restored is not a verified backup.
- Restore to an isolated database first, validate row counts, constraints, application migrations, and representative marketplace/community/chat flows, then use the provider-approved cutover procedure. Do not restore production over the live database without an explicit change window and approval.
- Database backups do not automatically cover files stored through Manus Storage (`/manus-storage/public/...`). Confirm the storage provider's retention/versioning/export capability and include media recovery in the disaster-recovery plan.

## Current limitations and fallback behavior

- The application currently depends on managed MySQL for production readiness and durable application data. Without `DATABASE_URL`, production readiness fails closed; local/test environments intentionally remain usable without it.
- A managed Redis service is not currently available in this deployment. There is no Redis-backed queue, cache, distributed rate-limit state, or cross-replica coordination fallback. Any in-process fallback is local to one container and is lost on restart, so do not treat it as durable or consistent across replicas. Add a managed Redis dependency and explicit failure/eviction semantics before relying on Redis features in production.
- SMS remains provider-configurable; without a Bangladesh SMS provider key the documented Preview OTP mode is for testing only and is not a production delivery solution.

## Routine operator checks

Before a release, confirm the image digest, runtime secrets are present in the deployment platform, migration state is known, and the previous image remains available. After a release, check `/api/health`, `/api/readiness`, logs, restart count, 5xx/latency dashboards, MySQL metrics, storage access, and one representative authenticated user flow. Never print or paste secret values while diagnosing a failed deployment.
