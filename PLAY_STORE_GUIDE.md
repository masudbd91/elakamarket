# Elaka (এলাকা) — Google Play release guide

This guide describes the release configuration currently resolved by `app.config.ts` and the remaining Google Play Console steps. Do not commit credentials or put API keys in source control.

## Resolved app configuration

| Item | Release value / behavior |
| --- | --- |
| App name / slug | `Elaka` / `elaka` |
| Android package | `space.manus.elaka.t115047349680368` |
| iOS bundle identifier | `space.manus.elaka.t115047349680368` |
| URL scheme | `manus115047349680368` |
| App version | `1.0.0` |
| Android `versionCode` | `2` (increment for every subsequent Play upload) |
| Minimum Android SDK | 24 |
| Android ABIs | `armeabi-v7a`, `arm64-v8a` |
| Production API | `https://www.elakamarket.com` when no override is supplied; this is the canonical same-origin API documented in `architecture.md` |
| Release-only required variables | `EXPO_PUBLIC_API_BASE_URL` must be stable/non-ephemeral if supplied, and `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` must be non-empty |

The release validator runs when `EAS_BUILD_PROFILE=production`, `NODE_ENV=production`, `APP_ENV=production`, or `EXPO_PUBLIC_ENV=production`. It rejects localhost, loopback, sandbox/Manus computer, ngrok, and development-port API URLs. Local development is preserved: an unset API URL remains empty so web development can derive the local API hostname, and an unset Maps key is allowed.

Run the lightweight checks before a build:

```bash
pnpm validate:config
pnpm check
pnpm test
pnpm build
git diff --check
```

The validation script uses only dummy values and prints no credential values. For a real release, provide secrets through EAS environment variables or the Manus build environment, not `.env` committed to Git.

## Permissions and manifest expectations

The Android manifest intentionally contains exactly these permissions:

- `POST_NOTIFICATIONS`: notification permission used by the app's notification integration.
- `ACCESS_COARSE_LOCATION` and `ACCESS_FINE_LOCATION`: foreground location used by `expo-location` for nearby neighborhood and map discovery. The user-facing rationale is configured in both Android and iOS settings.

There are no microphone, audio playback, video, background-location, camera, contacts, storage, or phone permissions in the Expo config. `expo-audio` and `expo-video` were removed from dependencies and plugins because the source tree has no imports or usage of either package. Do not re-add their plugins unless the feature is implemented and the exact permission requirements are reviewed.

To inspect the resolved config without exposing secrets, use:

```bash
EAS_BUILD_PROFILE=production npx expo config --type public
```

Confirm that the generated Android manifest contains the package above and only the three permissions listed above (plus any platform-required permission emitted by Expo itself). After an Android build, verify the artifact directly:

```bash
apkanalyzer manifest permissions path/to/app-release.apk
apkanalyzer manifest application-id path/to/app-release.apk
```

If `apkanalyzer` is unavailable, use Android Studio's APK Analyzer or:

```bash
aapt dump permissions path/to/app-release.apk
aapt dump badging path/to/app-release.apk | grep package
```

## Build with EAS and signing

1. Create or select the EAS project associated with this app and authenticate with the intended Expo account:

   ```bash
   npx eas login
   npx eas project:init
   ```

2. Configure the production environment values in EAS Secrets/Environment Variables. Set `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` and, if overriding the canonical origin, set `EXPO_PUBLIC_API_BASE_URL=https://...` to the stable HTTPS API origin. Never paste values into this guide or commit them.

3. Run the production validation and build:

   ```bash
   EAS_BUILD_PROFILE=production NODE_ENV=production pnpm validate:config
   npx eas build --platform android --profile production
   ```

   If the project has no `eas.json` yet, use the EAS dashboard's production profile or create one that produces an Android App Bundle (`.aab`). Keep the EAS-managed Android keystore and signing credentials; do not generate a replacement keystore for an existing Play app.

4. Download the resulting `.aab`, verify its manifest as described above, and record the resolved `versionCode` before uploading. Google Play rejects an upload that reuses a previously published version code; the next source change must increment `android.versionCode` from `2` to `3`, and so on.

5. For a device smoke test, build an internal APK from the same commit/profile, install it on a physical Android device, and verify onboarding, location discovery, image upload, marketplace/community flows, chat, account deletion, and notification behavior.

## Google Play Console submission

1. Create the app in [Google Play Console](https://play.google.com/console) as a free app named `Elaka — Local Buy, Sell & Community` (or the approved Bengali/English store name).
2. Upload the signed `.aab` to Internal testing first. Confirm the package name and version code shown by Play Console match `space.manus.elaka.t115047349680368` and `2`.
3. Complete the store listing, app access instructions, content rating, target audience, privacy policy URL, account-deletion URL, and Data Safety form. The app uses phone identity, approximate/precise foreground location as requested by the platform permission, user-generated images/posts/messages, and encrypted network transport; review these declarations against the final product and privacy policy before submission.
4. Complete the required closed test if the developer account is subject to Google's testing requirement, then apply for production access and promote the tested artifact. Start with Bangladesh availability unless additional countries are intentionally selected.

## Release checklist

- [ ] `pnpm validate:config` passes with release variables supplied.
- [ ] `pnpm check`, `pnpm test`, `pnpm build`, and `git diff --check` pass.
- [ ] `versionCode` is new and greater than the last Play upload.
- [ ] Production API is stable HTTPS and Maps key is supplied through the build environment.
- [ ] APK/AAB package, version, and permissions were verified from the built artifact.
- [ ] EAS signing credentials are retained for future updates.
- [ ] Privacy policy, account deletion, Data Safety, content rating, and reviewer access details are complete.
