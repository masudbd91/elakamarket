// Load environment variables with proper priority (system > .env)
import "./scripts/load-env.js";
import type { ExpoConfig } from "expo/config";

// Provider-neutral identifiers. Override these for an existing store identity.
const rawBundleId = process.env.ELAKA_ANDROID_PACKAGE || "com.elakamarket.elaka";
const bundleId =
  rawBundleId
    .replace(/[-_]/g, ".")
    .replace(/[^a-zA-Z0-9.]/g, "")
    .replace(/\.+/g, ".")
    .replace(/^\.+|\.+$/g, "")
    .toLowerCase()
    .split(".")
    .map((segment) => (/^[a-zA-Z]/.test(segment) ? segment : "x" + segment))
    .join(".") || "com.elakamarket.app";

const schemeFromBundleId = process.env.ELAKA_URL_SCHEME || "elaka";

const env = {
  appName: "Elaka",
  appSlug: "elaka",
  logoUrl: "./assets/images/icon.png",
  scheme: schemeFromBundleId,
  iosBundleId: bundleId,
  androidPackage: bundleId,
};

const productionApiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL?.trim() || "";
const isReleaseBuild =
  process.env.EAS_BUILD_PROFILE === "production" ||
  process.env.NODE_ENV === "production" ||
  process.env.APP_ENV === "production" ||
  process.env.EXPO_PUBLIC_ENV === "production";

const isEphemeralApiBaseUrl = (value: string) =>
  /(^|\/\/)(localhost|127\.0\.0\.1|0\.0\.0\.0)(:|\/|$)/i.test(value) ||
  /(^|\/\/)[^/]*(manus\.computer|ngrok|sandbox)[^/]*(\/|$)/i.test(value) ||
  /:\d{2,5}(\/|$)/.test(value);

const apiBaseUrl =
  process.env.EXPO_PUBLIC_API_BASE_URL?.trim() || productionApiBaseUrl;
const googleMapsApiKey = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY?.trim() ?? "";

if (isReleaseBuild) {
  const validationErrors: string[] = [];
  if (!apiBaseUrl || isEphemeralApiBaseUrl(apiBaseUrl)) {
    validationErrors.push(
      "EXPO_PUBLIC_API_BASE_URL must be a non-empty, stable production URL (not localhost, a sandbox, ngrok, or a development port)",
    );
  }
  if (!googleMapsApiKey) {
    validationErrors.push(
      "EXPO_PUBLIC_GOOGLE_MAPS_API_KEY must be set for production/release builds",
    );
  }
  if (validationErrors.length > 0) {
    throw new Error(
      `Release configuration validation failed:\n- ${validationErrors.join("\n- ")}`,
    );
  }
}

const publicRuntime = {
  apiBaseUrl,
  googleMapsApiKey,
};

const config: ExpoConfig = {
  name: env.appName,
  slug: env.appSlug,
  version: "1.0.0",
  extra: {
    ...publicRuntime,
    ...(process.env.EAS_PROJECT_ID ? { eas: { projectId: process.env.EAS_PROJECT_ID } } : {}),
  },
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  scheme: env.scheme,
  userInterfaceStyle: "light",
  ios: {
    supportsTablet: false,
    bundleIdentifier: env.iosBundleId,
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      NSLocationWhenInUseUsageDescription:
        "Elaka uses your current location to show nearby places on Google Maps and connect you with up to two nearby neighborhoods.",
    },
  },
  android: {
    versionCode: 2,
    adaptiveIcon: {
      backgroundColor: "#2C99D6",
      foregroundImage: "./assets/images/android-icon-foreground.png",
      backgroundImage: "./assets/images/android-icon-background.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
    predictiveBackGestureEnabled: false,
    package: env.androidPackage,
    permissions: [
      "POST_NOTIFICATIONS",
      "ACCESS_COARSE_LOCATION",
      "ACCESS_FINE_LOCATION",
    ],
    intentFilters: [
      {
        action: "VIEW",
        autoVerify: true,
        data: [
          {
            scheme: env.scheme,
            host: "*",
          },
        ],
        category: ["BROWSABLE", "DEFAULT"],
      },
    ],
  },
  web: {
    bundler: "metro",
    output: "static",
    favicon: "./assets/images/favicon.png",
  },
  plugins: [
    "expo-asset",
    "expo-router",
    [
      "expo-location",
      {
        locationWhenInUsePermission:
          "Allow Elaka to use your current location to show nearby places on Google Maps and detect your neighborhood.",
      },
    ],
    [
      "expo-splash-screen",
      {
        image: "./assets/images/splash-icon.png",
        imageWidth: 180,
        resizeMode: "contain",
        backgroundColor: "#F8FAFC",
        dark: {
          backgroundColor: "#0F172A",
        },
      },
    ],
    [
      "expo-build-properties",
      {
        android: {
          buildArchs: ["armeabi-v7a", "arm64-v8a"],
          minSdkVersion: 24,
        },
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
};

export default config;
