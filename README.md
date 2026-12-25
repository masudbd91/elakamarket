# Elaka (এলাকা)

Elaka is a Bangladesh-focused hyper-local marketplace and community app. The active runtime uses Firebase Phone Authentication, Cloud Firestore, and Firebase Storage. An Express/tRPC Node.js service serves both the API and the exported Expo web app.

## Runtime architecture

- **Authentication:** Firebase Phone Auth; the API verifies Firebase ID tokens. Server-side device binding enforces one phone per device and one device per phone.
- **Application data:** Active Elaka and moderation routers use Firestore through Firebase Admin SDK. Public user search omits full phone numbers.
- **Media:** Listing, community, and private chat media use Firebase Storage. Private chat media is streamed through an authenticated API route after checking thread participation.
- **Web hosting:** `pnpm build` creates the Express server in `dist` and the Expo static web export in `web-dist`. Express serves both from the same origin.
- **Android:** Firebase native modules are configured through Expo. A native development or release build is required; Expo Go does not include these native modules.

Legacy MySQL/Drizzle, S3, custom OTP, and migration files remain in the repository for now, but are not mounted as active Elaka routes. Do not run MySQL or Firebase migration scripts as part of the new-empty-project setup.

## Local development

Requirements: Node.js 22, pnpm 9, and the local environment variables listed in [DEPLOYMENT_CHECKLIST.md](DEPLOYMENT_CHECKLIST.md).

```sh
pnpm install
pnpm dev
```

The local API listens on port 3000 and the Expo web development server on port 8081. For a local static web build, use:

```sh
pnpm build:web:local
```

## Build and verification

```sh
pnpm check
pnpm test
pnpm test:firebase:emulator
pnpm build:server
pnpm build:web
```

App Hosting is configured to run `pnpm build` and start `pnpm start`. Its web build uses same-origin API routing; no production API URL is embedded. The Express-on-App-Hosting pattern is supported as a general Node/Express deployment path, but Firebase does not guarantee framework-adapter support for this custom Expo/Express arrangement.

## Firebase setup and production

Use the variable-name checklist, Firebase Console steps, and known validation limits in [DEPLOYMENT_CHECKLIST.md](DEPLOYMENT_CHECKLIST.md). Keep Firebase Admin credentials server-only; App Hosting should use its runtime service identity and Application Default Credentials rather than a checked-in service-account file.

No Firebase deployment, App Hosting deployment, database migration, or DNS change is performed by these local build and test commands.

## Health endpoints

- `GET /api/health` — process liveness.
- `GET /api/readiness` — Firebase Firestore and Storage connectivity.
