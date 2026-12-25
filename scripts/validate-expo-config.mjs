import { spawnSync } from "node:child_process";
import process from "node:process";

const projectDir = process.cwd();
function runCase(name, environment, shouldPass) {
  const result = spawnSync(
    process.platform === "win32" ? "pnpm.cmd" : "pnpm",
    ["exec", "expo", "config", "--type", "public", "--json"],
    {
      cwd: projectDir,
      env: { ...process.env, ...environment },
      encoding: "utf8",
      shell: process.platform === "win32",
    },
  );
  const passed = result.status === 0;
  if (passed !== shouldPass) {
    const details = (result.error?.message || result.stderr || result.stdout || "").trim();
    throw new Error(`${name} behaved unexpectedly${details ? `: ${details}` : ""}`);
  }
  console.log(`${name}: ${passed ? "pass" : "expected failure"}`);
  return result;
}

runCase(
  "development allows an unset API URL and Maps key",
  {
    NODE_ENV: "development",
    EAS_BUILD_PROFILE: "",
    EXPO_PUBLIC_API_BASE_URL: "",
    EXPO_PUBLIC_GOOGLE_MAPS_API_KEY: "",
  },
  true,
);
runCase(
  "release rejects an ephemeral API URL",
  {
    NODE_ENV: "production",
    EAS_BUILD_PROFILE: "production",
    EXPO_PUBLIC_API_BASE_URL: "http://localhost:3000",
    EXPO_PUBLIC_GOOGLE_MAPS_API_KEY: "test-key",
  },
  false,
);
runCase(
  "release rejects a missing Maps key",
  {
    NODE_ENV: "production",
    EAS_BUILD_PROFILE: "production",
    EXPO_PUBLIC_API_BASE_URL: "https://www.elakamarket.com",
    EXPO_PUBLIC_GOOGLE_MAPS_API_KEY: "",
  },
  false,
);
runCase(
  "release accepts stable API and Maps configuration",
  {
    NODE_ENV: "production",
    EAS_BUILD_PROFILE: "production",
    EXPO_PUBLIC_API_BASE_URL: "https://www.elakamarket.com",
    EXPO_PUBLIC_GOOGLE_MAPS_API_KEY: "test-key",
  },
  true,
);

const sameOriginResult = runCase(
  "release accepts same-origin web routing",
  {
    NODE_ENV: "production",
    EAS_BUILD_PROFILE: "",
    EXPO_PUBLIC_ENV: "production",
    ELAKA_APP_HOSTING_WEB_BUILD: "true",
    EXPO_PUBLIC_API_BASE_URL: "same-origin",
    EXPO_PUBLIC_GOOGLE_MAPS_API_KEY: "test-key",
  },
  true,
);
runCase(
  "release rejects same-origin routing outside the App Hosting web build",
  {
    NODE_ENV: "production",
    EAS_BUILD_PROFILE: "production",
    EXPO_PUBLIC_API_BASE_URL: "same-origin",
    EXPO_PUBLIC_GOOGLE_MAPS_API_KEY: "test-key",
  },
  false,
);
const sameOriginConfig = JSON.parse(sameOriginResult.stdout);
if (sameOriginConfig.extra?.apiBaseUrl !== "") {
  throw new Error("same-origin API routing was not compiled to an empty API base URL");
}
