import { spawnSync } from "node:child_process";
import process from "node:process";

const projectDir = process.cwd();
function runCase(name, environment, shouldPass) {
  const result = spawnSync(
    "pnpm",
    ["exec", "expo", "config", "--type", "public", "--json"],
    {
      cwd: projectDir,
      env: { ...process.env, ...environment },
      encoding: "utf8",
    },
  );
  const passed = result.status === 0;
  if (passed !== shouldPass) {
    const details = (result.stderr || result.stdout || "").trim();
    throw new Error(`${name} behaved unexpectedly${details ? `: ${details}` : ""}`);
  }
  console.log(`${name}: ${passed ? "pass" : "expected failure"}`);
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
