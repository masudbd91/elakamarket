# Firebase production deployment checklist

**Status:** preparation only. No Firebase rules, App Hosting backend, DNS, or application deployment has been changed.

## Runtime and hosting fit

- The Node/Express process mounts the active tRPC API and serves `web-dist` from the same origin. App Hosting can run this as one Node service with the checked-in build and run commands.
- Firebase documents Express apps with configured build/start scripts as generally working, but does not guarantee framework-adapter support for this custom Expo/Express arrangement. The first App Hosting build is still a required compatibility check.
- Production web requests use `EXPO_PUBLIC_API_BASE_URL=same-origin`, which compiles to relative/same-origin API routing. No production hostname is hardcoded.
- App Hosting supplies `PORT`; the server listens on that value.
- Android is a separate native build target and needs an Expo native development/release build. It does not use this web backend build.

## Firebase Console setup

- [x] Phone Authentication was read from the Firebase project configuration and is enabled.
- [ ] In **Build → Authentication → Sign-in method**, confirm Phone is enabled and review the authorized domains for the eventual App Hosting domain.
- [ ] Confirm Cloud Firestore is provisioned in the intended mode and region.
- [ ] Confirm Firebase Storage is provisioned and its bucket matches the configured project.
- [ ] Review `firestore.rules` and `storage.rules`; emulator tests pass locally, but rules have not been deployed.
- [ ] Ensure billing and the Firebase/Google Cloud APIs required by Auth, Firestore, Storage, and App Hosting are enabled.

## App Hosting environment checklist

Add the following through App Hosting backend environment settings. Do not place service-account JSON or private keys in the repository or browser bundle. Build-time Expo variables must be available during the build; server credentials must be runtime-only.

**Server/runtime**

- [ ] `FIREBASE_PROJECT_ID`
- [ ] `FIREBASE_STORAGE_BUCKET`
- [ ] Firebase Admin identity: prefer the App Hosting runtime service identity with Application Default Credentials. Do not set `GOOGLE_APPLICATION_CREDENTIALS` to a local path in App Hosting. If a service-account key is unavoidable, use Secret Manager and grant access only to the backend runtime.
- [ ] `GOOGLE_MAPS_SERVER_API_KEY` if live server-side nearby discovery is required.
- [ ] `ADMIN_ELAKA_USER_IDS` if moderation access is required.
- [ ] `REDIS_REST_URL` and `REDIS_REST_TOKEN` only if a shared distributed rate limiter is required; otherwise the bounded in-memory limiter is used.

**Build-time Expo web configuration**

- [x] `EXPO_PUBLIC_API_BASE_URL` is set to the non-URL marker `same-origin` by `apphosting.yaml`.
- [x] `EXPO_PUBLIC_ENV` is set to `production` by `apphosting.yaml`.
- [ ] `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` (restricted to the production web domain and required Maps APIs).
- [ ] `EXPO_PUBLIC_FIREBASE_API_KEY`
- [ ] `EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN`
- [ ] `EXPO_PUBLIC_FIREBASE_PROJECT_ID`
- [ ] `EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET`
- [ ] `EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`
- [ ] `EXPO_PUBLIC_FIREBASE_APP_ID`

Firebase web configuration is public client configuration, not server credentials. Keep Admin SDK credentials, service-account JSON, and private keys server-only.

## Before creating the backend

- [ ] Confirm the GitHub repository and live branch contain the intended files. This workspace is not currently a Git repository, so whether any existing commits contain secrets could not be verified.
- [ ] Ensure `.env`, service-account files, and private keys are excluded from version control. `.gitignore` excludes `.env` and `google-services.json`; this does not prove they were never committed.
- [ ] Ensure the App Hosting runtime service identity has only the required Firebase Auth, Firestore, and Storage permissions.
- [ ] Review the environment checklist above without pasting secrets into chat or terminal output.
- [ ] Choose the intended App Hosting region and confirm it is appropriate for the Firebase resources and users.

## Firebase Console steps still required

1. Open **Firebase Console → Build → Authentication → Sign-in method** and verify Phone is enabled; add the eventual App Hosting domain to Authorized domains when known.
2. Verify Firestore and Storage are provisioned in the intended project and region.
3. Open **Firebase Console → Hosting & Serverless → App Hosting → Create backend**. Connect the correct GitHub repository, choose its root directory and live branch, choose the region, and review automatic rollouts. Do not select **Finish & deploy** until the checklist and first-build plan are approved.
4. Configure the environment variable names above in the backend settings. Set the Firebase Admin runtime service identity; do not upload the local service-account JSON.
5. Before the first rollout, deploy/review Firestore and Storage rules through the intended controlled process, then verify the App Hosting build, `/api/health`, `/api/readiness`, Phone Auth sign-in, Storage access, and same-origin API calls.
6. Only after a successful controlled rollout should you configure a custom domain or DNS. No production hostname is specified here.

## Local evidence and remaining blockers

- Phone Authentication is enabled in the configured Firebase project.
- Firebase web configuration, the service-account project, the Storage bucket, and Android `google-services.json` were detected and matched the configured project without displaying values.
- `pnpm check`, `pnpm test` (79 passed, 15 skipped), `pnpm test:firebase:emulator` (13 passed), `pnpm build:server`, and `pnpm validate:config` passed.
- `pnpm build:web:local` passed. The production `pnpm build:web` was attempted with same-origin routing and stopped at the intended release guard because `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` is not configured in this workspace.
- Live Auth status does not prove authorized domains, rules deployment, App Hosting identity permissions, or production hosting compatibility.
- Secret-in-Git history cannot be checked until this workspace is available as a Git repository.
- A production web build requires `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` at build time. Firebase client values are available locally but still need to be configured in the App Hosting build environment.
