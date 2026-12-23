# Elaka (এলাকা) — standalone deployment

Elaka is a Bangladesh-focused hyper-local marketplace and community app. This export runs outside Manus using Expo/React Native, an Express+tRPC API, MySQL/TiDB-compatible storage through Drizzle, and an S3-compatible object store for media.

## What was removed

The export no longer requires Manus OAuth, Manus Forge storage, Manus storage proxy URLs, Manus sandbox/preview URLs, or Manus runtime initialization. The existing phone OTP, device binding, Elaka session cookie, neighborhood authorization, marketplace, community, chat, moderation, and account deletion flows remain application-owned.

## Prerequisites

- Node.js 22 or newer
- pnpm 9 or newer (`corepack enable`)
- MySQL 8/TiDB-compatible database
- S3-compatible object storage: AWS S3, Cloudflare R2, MinIO, or another compatible service
- A real SMS provider with Bangladesh delivery for production OTP
- A restricted Google Maps browser key and a private Google Maps server key if live nearby discovery is enabled
- Android Studio/SDK and an Expo-compatible native build toolchain for Android builds

## Quick start

```bash
corepack enable
pnpm install
cp .env.example .env
# Edit .env; do not commit it.
pnpm db:push
pnpm exec tsx server/seed.ts
pnpm dev
```

The web client is served by Metro at `http://localhost:8081` and the API at `http://localhost:3000`. For a production-like local run:

```bash
pnpm build
NODE_ENV=production pnpm start
```

## Required environment variables

| Variable | Required | Purpose |
|---|---:|---|
| `DATABASE_URL` | Yes | MySQL/TiDB connection string used by Drizzle. |
| `JWT_SECRET` | Yes | At least 32 random characters; used for cookie/session compatibility. |
| `CORS_ORIGINS` | Yes in production | Comma-separated browser origins allowed to call the API. |
| `STORAGE_BUCKET` | Yes | S3-compatible bucket for uploaded media. |
| `STORAGE_REGION` | Yes | S3 region, or `auto` for compatible providers. |
| `STORAGE_ACCESS_KEY_ID` | Yes | Server-only object-storage credential. |
| `STORAGE_SECRET_ACCESS_KEY` | Yes | Server-only object-storage credential. |
| `STORAGE_ENDPOINT` | Provider-dependent | Required for R2, MinIO, or non-AWS S3 endpoints; blank for AWS. |
| `STORAGE_PUBLIC_BASE_URL` | Optional | Public CDN/object URL prefix. If blank, the API serves `/media/...` redirects using signed URLs. |
| `BANGLADESH_SMS_API_URL` | Yes in production | Base URL for the SMS provider. Infobip format is `https://REGION.api.infobip.com`; the app appends `/sms/3/messages`. |
| `BANGLADESH_SMS_API_KEY` | Yes in production | Active SMS API key with send permission. Never expose it in the client. |
| `BANGLADESH_SMS_SENDER` | Provider-dependent | Approved SMS sender ID or number. |
| `EXPO_PUBLIC_API_BASE_URL` | Yes for native/release | Stable public API URL, such as `https://api.example.com`. |
| `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` | For maps | Browser/mobile-restricted Google Maps key. This is public by design but must be restricted. |
| `GOOGLE_MAPS_SERVER_API_KEY` | For live discovery | Server-only key for geocoding and Places requests. |
| `ADMIN_ELAKA_USER_IDS` | For moderation | Comma-separated Elaka user IDs allowed to use admin procedures. |

Optional variables are `REDIS_REST_URL` and `REDIS_REST_TOKEN` for the distributed rate limiter. Without them, the bounded in-memory limiter is used. `STORAGE_FORCE_PATH_STYLE=true` is useful for MinIO and some S3-compatible providers.

## Database migrations

```bash
pnpm db:push
pnpm exec tsx server/seed.ts
```

For production, take a database backup before applying migrations and verify `/api/readiness` after the deployment.

## Object storage setup

Create a private bucket and an access key restricted to that bucket. The API uploads objects under `public/elaka/user_<id>_...`, returns `/media/<key>`, and signs reads for 15 minutes. Do not put S3 secret credentials in Expo variables. Configure CORS on the bucket only if direct browser access is needed; the default API redirect flow does not require public bucket reads.

## SMS production requirements

Production is fail-closed: if the provider credentials are missing or rejected, the API does not reveal a preview OTP. Test with a real authorized Bangladesh number after configuring the provider. A provider dashboard login password is never the same thing as the API key; generate an active API key with SMS permission and verify the sender ID and regional endpoint.

## Expo and Android

Set `ELAKA_ANDROID_PACKAGE` and `ELAKA_URL_SCHEME` before generating a new standalone native identity. The default package is `com.elakamarket.elaka`. If the Play Store package from the Manus build must be preserved, set `ELAKA_ANDROID_PACKAGE` to that existing package instead of changing it. Set `EAS_PROJECT_ID` only when using your own EAS project; it is not required for local builds.

```bash
EXPO_PUBLIC_API_BASE_URL=https://api.example.com \
EXPO_PUBLIC_GOOGLE_MAPS_API_KEY=your-restricted-key \
ELAKA_ANDROID_PACKAGE=com.elakamarket.elaka \
pnpm exec expo prebuild
pnpm exec expo run:android
```

For an Android App Bundle, use your own signing credentials and build service. Never commit keystores, service-account JSON, `.env`, or API secrets.

## Firebase rules

`firestore.rules` and `storage.rules` are included for a future or parallel Firebase data/media migration. The current standalone runtime is still authoritative on MySQL plus S3-compatible storage, so deploying these rules alone does not migrate application data or switch authentication to Firebase. If Firebase Phone Auth is adopted later, verify the Firebase ID token on the server and preserve Elaka's one-phone-per-device checks before issuing an Elaka session.

Deploy rules with the Firebase CLI after selecting your own project:

```bash
npm install --global firebase-tools
firebase login
firebase use YOUR_FIREBASE_PROJECT_ID
firebase deploy --only firestore:rules,storage
```

The Firebase rules intentionally deny unknown collections/paths by default. Review the claims and document shapes against your final Firebase schema before production use.

## Checks

```bash
pnpm check
pnpm test
pnpm build
pnpm validate:config
```

Health endpoints:

- `GET /api/health` — process liveness
- `GET /api/readiness` — database readiness

## Docker

```bash
docker build -t elaka-api .
docker run --env-file .env -p 3000:3000 elaka-api
```

The image contains the built server and web export. Put it behind HTTPS and a reverse proxy that forwards WebSocket/HTTP requests and sends the correct `X-Forwarded-Proto` header.

## Security checklist

Use HTTPS everywhere, rotate SMS/S3/Google/Redis keys, restrict Google keys by package/domain/API, keep the S3 bucket private, configure backups, set `ADMIN_ELAKA_USER_IDS` deliberately, inspect moderation audit logs, and test account deletion and media cleanup before public release.
