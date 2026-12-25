# Elaka Firebase Cutover Plan

## Status

**Stages 1–4 runtime cutover are implemented locally; cleanup and release validation remain.** Web and Android Firebase Phone Auth handle onboarding, Firebase ID tokens are verified on the server, and active Elaka/admin data routes use Firestore with Firebase Storage media. Numeric Elaka IDs and server-enforced phone/device bindings are retained. The legacy MySQL/Drizzle, S3, and custom OTP files remain in the repository but are not wired into the active application router. No data migration or deployment was performed. Android Firebase Auth requires a native development build and is not available in Expo Go.

The web Firebase configuration is present in local `.env`; the required production API URL and Google Maps public configuration are not, so `pnpm build:web` was not run. Firebase Emulator rule tests and App Hosting compatibility assessment remain outstanding. Confirm that Bangladesh is allowed for SMS in Firebase Auth settings. Do not paste credentials or config values into chat.

## Findings from the current project

- `README.md` describes the runtime as Express/tRPC + MySQL/TiDB through Drizzle + S3-compatible media + custom Bangladesh SMS OTP. Firebase is documented as a separate migration path, not the live source of truth.
- `package.json` includes Firebase client Auth/Firestore/Storage, React Native Firebase, and `firebase-admin` alongside MySQL/Drizzle and AWS S3. Firebase Emulator tooling and emulator test configuration are not present.
- `app.config.ts` configures the React Native Firebase app plugin and local Android services file; web output remains static (`web-dist`). No `firebase.json`, `.firebaserc`, `firestore.indexes.json`, or App Hosting config is present.
- `server/firebase-admin.ts` initializes Admin Auth, Firestore, and Storage from server credentials. Admin Auth verifies Firebase ID tokens for protected application routes.
- `server/firebase-listing-transaction.ts` exposes the Firebase Storage helpers used by active listing, community, and chat procedures.
- `firestore.rules` and `storage.rules` exist but are not deployed. They refer to the current numeric Elaka user IDs and should be tested against the new empty-project document model before any deployment.
- The current Expo web bundle is static and the API is a separate Express server. No App Hosting configuration will be added until a compatible build/runtime target is demonstrated.

## Existing MySQL/Drizzle query inventory

All live application query paths found are in:

- `server/elaka-router.ts`: authentication/device lookup and OTP records; account/session creation and revocation; account deletion; neighborhood reads/updates; listings and favorites; community posts, likes, and comments; local places; user blocks and reports; chat requests, threads, and messages. The handlers use `requireDb()` and Drizzle reads, writes, deletes, aggregates, and transactions.
- `server/admin-router.ts`: report list/detail/status updates, user lookups, and moderation audit-log transactions.
- `server/_core/context.ts`: custom cookie/header session lookup, user lookup, and legacy session-token upgrade.
- `server/db.ts`: MySQL pool/Drizzle initialization and generic `users` table upsert/lookup.
- `server/seed.ts`: MySQL-backed neighborhood, seed-account, demo listing/community/place data, and seed metadata.
- `server/readiness.ts`: MySQL readiness probe.
- `drizzle/schema.ts`: MySQL definitions for `users`, `seed_meta`, `neighborhoods`, `elaka_users`, `user_blocks`, `user_reports`, `moderation_audit_logs`, `chat_requests`, `phone_otps`, `elaka_sessions`, `listings`, `listing_favorites`, `community_posts`, `community_likes`, `community_comments`, `local_places`, `chat_threads`, and `chat_messages`.
- `scripts/firebase-migrate.ts` and `drizzle.config.ts` are migration/schema tooling, not runtime routers. The migration script is explicitly out of scope and must not be run.

## Existing S3 and custom OTP dependencies

- Legacy S3 access remains in `server/storage.ts` (`@aws-sdk/client-s3` and presigning), `server/_core/storageProxy.ts`, S3 settings in `server/_core/env.ts`, and the unused legacy `server/elaka-router.ts`. These are no longer registered by the active server router.
- `lib/elaka-media.ts` compresses images with Expo ImageManipulator, then uploads a base64 payload before the listing/post/chat record is created. Listing UI already permits one photo. This flow must be changed to bind uploads to the final resource ID and the required Firebase Storage path.
- Custom OTP is implemented in `server/elaka-router.ts`: `sendOtpSmsOrPreview`, Infobip request handling, `phone_otps` persistence, rate/attempt controls, `requestOtp`, and `verifyOtpAndBind`. `app/onboarding.tsx` directly uses those procedures and displays a returned preview code. The schema, `.env` documentation, and `tests/otp-safety.test.ts` also encode the old OTP path.
- Durable sessions are currently custom: `lib/elaka-device.ts`, `lib/_core/auth.ts`, `lib/trpc.ts`, `server/_core/context.ts`, `elaka_sessions`, and cookie helpers. Server context does not verify Firebase ID tokens.

## Staged implementation and validation

1. **Client configuration and optional token verification (completed)** — add fail-closed Firebase client config references, Expo web/native Firebase setup, server-side Firebase ID-token verification, and replace `npx expo` with `pnpm exec expo`. Keep the existing OTP/session authentication and phone/device uniqueness rules unchanged. Validate config handling, Expo integration, type-check, and focused tests. Emulator configuration and Firestore/Storage rule tests remain for a later stage. Do not deploy rules or create App Hosting/DNS resources.
2. **Phone Auth and identity binding (completed)** — use Firebase Phone Auth with web reCAPTCHA and Expo-compatible React Native Firebase Auth on Android. Send verified ID tokens to the server, enforce Bangladesh phone/device uniqueness using Firestore binding documents, require explicit transfer confirmation, and revoke prior Elaka sessions on transfer. The legacy custom OTP procedures remain unused by onboarding for a later removal stage. Test token validity, missing/invalid tokens, phone/device conflicts, first-time onboarding, and local CORS restrictions.
3. **Firestore runtime repositories (implemented locally)** — active Elaka and admin routes, authenticated context, neighborhood reference seeding, and Firebase readiness now use Firestore. No demo users or MySQL data are seeded/imported. Numeric IDs use transaction-backed counters. Focused route tests cover accepted chat requests, favorites/likes, reports/moderation, and account deletion.
4. **Firebase Storage runtime (implemented locally)** — active uploads, signed reads, and deletion use Firebase Storage. Client-side compression and one-image listing behavior are retained; listing/community/chat resources use their required Storage paths. Chat media access is checked against thread membership. Emulator-based Storage Rules tests remain outstanding.
5. **Cutover cleanup and hosting assessment** — remove obsolete MySQL/Drizzle, S3, custom SMS OTP, and migration-only runtime wiring only after all routers use Firebase and focused tests pass. Keep migration scripts untouched and unused unless separately requested. Assess App Hosting against the actual Expo static web output and separate API runtime; add no App Hosting config unless compatible.
6. **Final validation and report** — run `pnpm check`, `pnpm test`, and `pnpm build:server`; run `pnpm build:web` only when its required public config is available. Report each feature’s actual runtime source and any remaining MySQL/S3 usage. No deployment.

## Cutover invariants

- Firestore Admin SDK is server-only; service-account credentials never enter client bundles.
- Phone numbers and device identifiers are not exposed by search; use protected account documents and non-reversible uniqueness indexes where lookup is required.
- Firestore transactions enforce unique phone/device bindings, explicit device transfer, chat-request acceptance/thread creation, favorite/like idempotency, and single-image listing creation.
- Server routes fail closed when Firebase Auth/Admin configuration is unavailable. No fake OTP, implicit fallback, migration, database deletion, rule deployment, App Hosting deployment, or DNS change.
